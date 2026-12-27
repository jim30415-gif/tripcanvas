import * as THREE from 'three';
import { getArchitecturalTexture } from './textures3d.js';

/**
 * 麥塊現實世界（Minecraft Voxel）高效能都市建築生成器（極低 Draw Calls、零主執行緒卡頓）
 *
 * 效能架構：
 * - 全部建築共享靜態 UNIT_BOX_GEO / UNIT_PLANE_GEO（不重複分配／釋放 WebGL Buffer）
 * - 每種建築立面採單一 MeshLambertMaterial（取代多材質陣列與昂貴 PBR MeshStandardMaterial），
 *   將 160+ 次 Draw Call 壓縮至僅 ~10 次，徹底消除拖曳與縮放卡頓！
 * - 零 ExtrudeGeometry 主執行緒三角化開銷，同時保留銳利 64×64 像素窗格（夜間發光）、
 *   三層麥塊階梯斜屋頂、中高層屋頂女兒牆與柔和地面接觸陰影。
 */

const FACADE_BUCKETS = [
  { bucketKey: 'low_cream', texture: 'voxel_facade_low_cream' },
  { bucketKey: 'low_slate', texture: 'voxel_facade_low_slate' },
  { bucketKey: 'low_brick', texture: 'voxel_facade_low_brick' },
  { bucketKey: 'low_wood', texture: 'voxel_facade_low_wood' },
  { bucketKey: 'tall_cream', texture: 'voxel_facade_cream' },
  { bucketKey: 'tall_slate', texture: 'voxel_facade_slate' },
  { bucketKey: 'tall_brick', texture: 'voxel_facade_brick' },
  { bucketKey: 'tall_wood', texture: 'voxel_facade_wood' },
];

const SHARED_UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);
SHARED_UNIT_BOX.userData.sharedGeo = true;

const SHARED_UNIT_PLANE = new THREE.PlaneGeometry(1, 1);
SHARED_UNIT_PLANE.rotateX(-Math.PI / 2);
SHARED_UNIT_PLANE.userData.sharedGeo = true;

function hashCoord(lat, lng, salt = 0) {
  const x = Math.sin(lat * 18341.7 + lng * 29173.3 + salt * 51.3) * 43758.5453;
  return x - Math.floor(x);
}

/**
 * 依建築高度、寬度與 OSM colour 決定最適合的麥塊立面風格（避免不合常理的怪色）
 */
export function classifyVoxelBuildingStyle(fp) {
  const col = String(fp?.colour || '').toLowerCase();
  if (/red|brick|brown|orange|terracotta|#a|#b|#c8|#b8/i.test(col)) {
    return 'brick';
  }
  if (/blue|grey|gray|silver|slate|#7|#8|#9/i.test(col)) {
    return 'slate';
  }
  const h = Number(fp?.height) || 8;
  const w = Number(fp?.widthMeters) || 10;
  const rnd = hashCoord(fp?.lat || 0, fp?.lng || 0, 5);

  if (h >= 15 || w >= 22) {
    return rnd < 0.56 ? 'slate' : 'cream';
  }
  if (h <= 10) {
    if (rnd < 0.34) return 'wood';
    if (rnd < 0.66) return 'cream';
    if (rnd < 0.86) return 'brick';
    return 'slate';
  }
  if (rnd < 0.42) return 'cream';
  if (rnd < 0.72) return 'slate';
  return 'brick';
}

/**
 * 建立整個前景都市的高效能麥塊體素建築 InstancedMesh 群組（全場僅約 11 個 GPU Draw Calls）
 */
export function buildVoxelCityBuildingsGroup(buildings = [], toLocalMeters, dark = false) {
  const group = new THREE.Group();
  if (!Array.isArray(buildings) || buildings.length === 0) return group;

  const buckets = Object.fromEntries(FACADE_BUCKETS.map((b) => [b.bucketKey, []]));
  const gableRoofs = [];
  const flatTopTrims = [];
  const shadows = [];

  for (const b of buildings) {
    if (!b || !Number.isFinite(b.lat) || !Number.isFinite(b.lng)) continue;
    const w = Math.max(4.0, Math.min(72, b.widthMeters || 10));
    const d = Math.max(4.0, Math.min(72, b.depthMeters || 8));
    const h = Math.max(4.0, Math.min(72, b.height || 8));
    const styleKey = classifyVoxelBuildingStyle(b);
    const tier = h <= 10.5 ? 'low' : 'tall';

    const entry = {
      ...b,
      w,
      d,
      h,
      styleKey,
      angleRad: Number.isFinite(b.angleRad) ? b.angleRad : 0,
    };

    buckets[`${tier}_${styleKey}`].push(entry);
    shadows.push(entry);

    if (!b.hasHistoricRoof) {
      if (h <= 11.5 && w <= 24 && d <= 22) {
        gableRoofs.push(entry);
      } else {
        flatTopTrims.push(entry);
      }
    }
  }

  const dummy = new THREE.Object3D();

  // 1. 麥塊柔和接觸陰影板（單一 InstancedMesh，1 Draw Call）
  if (shadows.length > 0) {
    const shadowMat = new THREE.MeshBasicMaterial({
      color: '#0B1220',
      transparent: true,
      opacity: dark ? 0.28 : 0.15,
      depthWrite: false,
    });
    const shadowMesh = new THREE.InstancedMesh(SHARED_UNIT_PLANE, shadowMat, shadows.length);
    shadows.forEach((b, idx) => {
      const pos = toLocalMeters(b.lat, b.lng, 0);
      dummy.position.set(pos.x + 1.0, 0.08, pos.z + 1.1);
      dummy.rotation.set(0, b.angleRad, 0);
      dummy.scale.set(b.w + 1.3, 1, b.d + 1.3);
      dummy.updateMatrix();
      shadowMesh.setMatrixAt(idx, dummy.matrix);
    });
    shadowMesh.instanceMatrix.needsUpdate = true;
    group.add(shadowMesh);
  }

  // 2. 分樓層（2 層矮房／4 層高樓）四風格麥塊像素窗格立面主體，窗戶方正不壓扁拉糊！
  for (const style of FACADE_BUCKETS) {
    const list = buckets[style.bucketKey];
    if (list.length === 0) continue;

    const tex = getArchitecturalTexture(style.texture, { dark });
    const wallMat = new THREE.MeshLambertMaterial({
      color: '#FFFFFF',
      map: tex,
      emissive: dark ? new THREE.Color('#FFF0C8') : new THREE.Color('#000000'),
      emissiveMap: dark ? tex : null,
      emissiveIntensity: dark ? 0.56 : 0,
    });

    const mesh = new THREE.InstancedMesh(SHARED_UNIT_BOX, wallMat, list.length);
    list.forEach((b, idx) => {
      const pos = toLocalMeters(b.lat, b.lng, 0);
      dummy.position.set(pos.x, b.h / 2, pos.z);
      dummy.rotation.set(0, b.angleRad, 0);
      dummy.scale.set(b.w, b.h, b.d);
      dummy.updateMatrix();
      mesh.setMatrixAt(idx, dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    group.add(mesh);
  }

  // 3. 低矮建築「麥塊三層階梯式方塊斜屋頂」（使用明亮中性瓦片底圖＋instanceColor 著色，夜間絕不雙重壓暗成黑塊！）
  if (gableRoofs.length > 0) {
    const roofTex = getArchitecturalTexture('voxel_roof_tile_neutral', { dark });
    const roofMat = new THREE.MeshLambertMaterial({
      color: '#FFFFFF',
      map: roofTex,
      emissive: dark ? new THREE.Color('#1B293D') : new THREE.Color('#000000'),
      emissiveIntensity: dark ? 0.62 : 0,
    });

    const totalRoofSlabs = gableRoofs.length * 3;
    const roofMesh = new THREE.InstancedMesh(SHARED_UNIT_BOX, roofMat, totalRoofSlabs);
    const roofColors = dark
      ? [new THREE.Color('#7C96B4'), new THREE.Color('#A88268'), new THREE.Color('#6984A3')]
      : [new THREE.Color('#6C7F96'), new THREE.Color('#B56F50'), new THREE.Color('#56748E'), new THREE.Color('#94745D')];

    let cursor = 0;
    for (const b of gableRoofs) {
      const pos = toLocalMeters(b.lat, b.lng, 0);
      const stepH = Math.min(1.4, Math.max(0.85, Math.min(b.w, b.d) * 0.12));
      const col = roofColors[Math.floor(hashCoord(b.lat, b.lng, 11) * roofColors.length)];
      dummy.rotation.set(0, b.angleRad, 0);

      // 底層出簷
      dummy.position.set(pos.x, b.h + stepH * 0.5, pos.z);
      dummy.scale.set(b.w + 1.0, stepH, b.d + 1.0);
      dummy.updateMatrix();
      roofMesh.setMatrixAt(cursor, dummy.matrix);
      roofMesh.setColorAt(cursor, col);
      cursor++;

      // 中層收窄
      dummy.position.set(pos.x, b.h + stepH * 1.45, pos.z);
      dummy.scale.set(b.w + 0.4, stepH, Math.max(2.0, b.d * 0.64));
      dummy.updateMatrix();
      roofMesh.setMatrixAt(cursor, dummy.matrix);
      roofMesh.setColorAt(cursor, col);
      cursor++;

      // 屋脊頂層
      dummy.position.set(pos.x, b.h + stepH * 2.35, pos.z);
      dummy.scale.set(b.w, stepH * 0.85, Math.max(1.2, b.d * 0.28));
      dummy.updateMatrix();
      roofMesh.setMatrixAt(cursor, dummy.matrix);
      roofMesh.setColorAt(cursor, col);
      cursor++;
    }

    roofMesh.instanceMatrix.needsUpdate = true;
    if (roofMesh.instanceColor) roofMesh.instanceColor.needsUpdate = true;
    group.add(roofMesh);
  }

  // 4. 中高層現代建築「屋頂女兒牆蓋板 ＋ 機房方塊」（合併為單一 InstancedMesh：2*n 實例僅 1 Draw Call！）
  if (flatTopTrims.length > 0) {
    const trimMat = new THREE.MeshLambertMaterial({
      color: '#FFFFFF',
      emissive: dark ? new THREE.Color('#182436') : new THREE.Color('#000000'),
      emissiveIntensity: dark ? 0.5 : 0,
    });
    const capColor = new THREE.Color(dark ? '#587294' : '#D5DEE8');
    const pentColor = new THREE.Color(dark ? '#405776' : '#B5C1D0');
    const trimMesh = new THREE.InstancedMesh(SHARED_UNIT_BOX, trimMat, flatTopTrims.length * 2);

    let cursor = 0;
    for (const b of flatTopTrims) {
      const pos = toLocalMeters(b.lat, b.lng, 0);
      dummy.rotation.set(0, b.angleRad, 0);

      dummy.position.set(pos.x, b.h + 0.45, pos.z);
      dummy.scale.set(b.w + 0.5, 0.9, b.d + 0.5);
      dummy.updateMatrix();
      trimMesh.setMatrixAt(cursor, dummy.matrix);
      trimMesh.setColorAt(cursor, capColor);
      cursor++;

      const pentH = Math.min(3.2, Math.max(1.5, b.h * 0.1));
      dummy.position.set(pos.x, b.h + 0.9 + pentH / 2, pos.z);
      dummy.scale.set(Math.max(2.6, b.w * 0.34), pentH, Math.max(2.6, b.d * 0.34));
      dummy.updateMatrix();
      trimMesh.setMatrixAt(cursor, dummy.matrix);
      trimMesh.setColorAt(cursor, pentColor);
      cursor++;
    }

    trimMesh.instanceMatrix.needsUpdate = true;
    if (trimMesh.instanceColor) trimMesh.instanceColor.needsUpdate = true;
    group.add(trimMesh);
  }

  return group;
}
