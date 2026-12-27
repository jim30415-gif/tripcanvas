import * as THREE from 'three';
import { getArchitecturalTexture } from './textures3d.js';

/**
 * 麥塊現實世界（Minecraft Voxel）都市建築生成器
 *
 * 將鏡頭周邊真實 OSM 建築足跡轉換為統一的「麥塊體素方塊建築」：
 * - 一般矩形建築：InstancedMesh 批次繪製，含銳利 64×64 像素窗格立面（夜間自動亮起暖黃像素窗燈）、
 *   低矮民宅「三層麥塊階梯斜屋頂」、中高層「女兒牆邊框＋屋頂機房方塊」與柔和地面接觸陰影
 * - 大型／L 型館舍（如美術館、學校、商場）：保留真實多邊形輪廓 ExtrudeGeometry，
 *   搭配同樣銳利的麥塊像素窗格立面與清爽石材平屋頂，絕不缺失或變形！
 */

const FACADE_STYLES = [
  { key: 'cream', texture: 'voxel_facade_cream', topDay: '#DDD4C3', topDark: '#2E3A4D' },
  { key: 'slate', texture: 'voxel_facade_slate', topDay: '#BFC9D6', topDark: '#273447' },
  { key: 'brick', texture: 'voxel_facade_brick', topDay: '#C78E74', topDark: '#47302E' },
  { key: 'wood', texture: 'voxel_facade_wood', topDay: '#C7AE8D', topDark: '#3A302B' },
];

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
 * 將大型或非矩形多邊形建築依真實輪廓擠出為麥塊像素立面建築（含等比公尺 UV 與石材屋頂）
 */
function buildComplexPolygonVoxelMesh(b, toLocalMeters, wallMat, topMat) {
  if (!Array.isArray(b.ring) || b.ring.length < 4) return null;
  const pts = [];
  for (let i = 0; i < b.ring.length - 1; i++) {
    const [lng, lat] = b.ring[i];
    const p = toLocalMeters(lat, lng, 0);
    // Shape 在 XY 平面繪製後會繞 X 軸旋轉 -90° 落到 XZ 地面（shape.y 對應 -z）
    pts.push(new THREE.Vector2(p.x, -p.z));
  }
  if (pts.length < 3) return null;

  const shape = new THREE.Shape(pts);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: b.h,
    bevelEnabled: false,
  });
  geo.rotateX(-Math.PI / 2);

  // 將 ExtrudeGeometry 側面 UV 依公尺換算（約 16m 一組像素窗格），避免大建築貼圖拉糊
  const uv = geo.attributes.uv;
  if (uv) {
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, uv.getX(i) / 18, uv.getY(i) / 14);
    }
    uv.needsUpdate = true;
  }

  // ExtrudeGeometry material group 0 = 屋頂／底面、group 1 = 側面牆身
  return new THREE.Mesh(geo, [topMat, wallMat]);
}

/**
 * 建立整個前景＋中景都市的麥塊體素建築群組
 */
export function buildVoxelCityBuildingsGroup(buildings = [], toLocalMeters, dark = false) {
  const group = new THREE.Group();
  if (!Array.isArray(buildings) || buildings.length === 0) return group;

  const buckets = {
    cream: [],
    slate: [],
    brick: [],
    wood: [],
  };
  const complexBuildings = [];
  const gableRoofs = [];
  const flatTopTrims = [];
  const shadows = [];

  for (const b of buildings) {
    if (!b || !Number.isFinite(b.lat) || !Number.isFinite(b.lng)) continue;
    const w = Math.max(4.0, Math.min(120, b.widthMeters || 10));
    const d = Math.max(4.0, Math.min(120, b.depthMeters || 8));
    const h = Math.max(4.0, Math.min(72, b.height || 8));
    const styleKey = classifyVoxelBuildingStyle(b);

    const entry = {
      ...b,
      w,
      d,
      h,
      styleKey,
      angleRad: Number.isFinite(b.angleRad) ? b.angleRad : 0,
    };

    const isLargeOrComplex =
      Array.isArray(b.ring) &&
      b.ring.length >= 6 &&
      (w > 34 || d > 34 || (b.ring.length >= 8 && w * d > 360));

    if (isLargeOrComplex) {
      complexBuildings.push(entry);
      continue;
    }

    buckets[styleKey].push(entry);
    shadows.push(entry);

    // 歷史區已由專用合掌造／町家屋頂覆蓋者不重複蓋屋頂
    if (!b.hasHistoricRoof) {
      if (h <= 11.5 && w <= 24 && d <= 22) {
        gableRoofs.push(entry);
      } else {
        flatTopTrims.push(entry);
      }
    }
  }

  const dummy = new THREE.Object3D();

  // 共用立面與平屋頂材質（帶夜間像素窗燈發光！）
  const wallMats = {};
  const topMats = {};
  for (const style of FACADE_STYLES) {
    const tex = getArchitecturalTexture(style.texture, { dark });
    wallMats[style.key] = new THREE.MeshStandardMaterial({
      color: '#FFFFFF',
      map: tex,
      roughness: 0.8,
      metalness: 0.04,
      emissive: dark ? new THREE.Color('#FFF0C8') : new THREE.Color('#000000'),
      emissiveMap: dark ? tex : null,
      emissiveIntensity: dark ? 0.58 : 0,
    });
    topMats[style.key] = new THREE.MeshStandardMaterial({
      color: dark ? style.topDark : style.topDay,
      roughness: 0.86,
      metalness: 0.04,
    });
  }

  // 1. 麥塊柔和接觸陰影板（像開了柔和光影包，讓每棟方塊屋穩穩踩在地面上）
  if (shadows.length > 0) {
    const shadowGeo = new THREE.PlaneGeometry(1, 1);
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = new THREE.MeshBasicMaterial({
      color: '#0B1220',
      transparent: true,
      opacity: dark ? 0.3 : 0.16,
      depthWrite: false,
    });
    const shadowMesh = new THREE.InstancedMesh(shadowGeo, shadowMat, shadows.length);
    shadows.forEach((b, idx) => {
      const pos = toLocalMeters(b.lat, b.lng, 0);
      dummy.position.set(pos.x + 1.1, 0.08, pos.z + 1.2);
      dummy.rotation.set(0, b.angleRad, 0);
      dummy.scale.set(b.w + 1.4, 1, b.d + 1.4);
      dummy.updateMatrix();
      shadowMesh.setMatrixAt(idx, dummy.matrix);
    });
    shadowMesh.instanceMatrix.needsUpdate = true;
    group.add(shadowMesh);
  }

  // 2. 四種麥塊像素窗格立面建築主體（側面窗格、頂部乾淨屋頂面）
  for (const style of FACADE_STYLES) {
    const list = buckets[style.key];
    if (list.length === 0) continue;

    const geo = new THREE.BoxGeometry(1, 1, 1);
    const wMat = wallMats[style.key];
    const tMat = topMats[style.key];
    // BoxGeometry 6 面材質順序：+x, -x, +y(頂面), -y(底面), +z, -z
    const mesh = new THREE.InstancedMesh(geo, [wMat, wMat, tMat, tMat, wMat, wMat], list.length);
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

  // 3. 大型／L 型館舍精準多邊形麥塊建築（美術館、博物館、大型公設絕不漏掉）
  for (const cb of complexBuildings.slice(0, 64)) {
    const mesh = buildComplexPolygonVoxelMesh(cb, toLocalMeters, wallMats[cb.styleKey], topMats[cb.styleKey]);
    if (mesh) group.add(mesh);
  }

  // 4. 低矮建築「麥塊三層階梯式方塊斜屋頂」（經典麥塊村莊與和風民宅方塊屋頂輪廓！）
  if (gableRoofs.length > 0) {
    const roofTex = getArchitecturalTexture('kawara', { dark });
    const roofMat = new THREE.MeshStandardMaterial({
      color: '#FFFFFF',
      map: roofTex,
      roughness: 0.72,
      metalness: 0.05,
    });

    const n = gableRoofs.length;
    const tier1 = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), roofMat, n);
    const tier2 = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), roofMat, n);
    const tier3 = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), roofMat, n);

    const roofColors = dark
      ? [new THREE.Color('#56687E'), new THREE.Color('#6D5649'), new THREE.Color('#475A70')]
      : [new THREE.Color('#6C7F96'), new THREE.Color('#AD6B4E'), new THREE.Color('#55718A'), new THREE.Color('#8C6E58')];

    gableRoofs.forEach((b, idx) => {
      const pos = toLocalMeters(b.lat, b.lng, 0);
      const stepH = Math.min(1.4, Math.max(0.85, Math.min(b.w, b.d) * 0.12));
      const col = roofColors[Math.floor(hashCoord(b.lat, b.lng, 11) * roofColors.length)];

      // 底層出簷方塊
      dummy.position.set(pos.x, b.h + stepH * 0.5, pos.z);
      dummy.rotation.set(0, b.angleRad, 0);
      dummy.scale.set(b.w + 1.0, stepH, b.d + 1.0);
      dummy.updateMatrix();
      tier1.setMatrixAt(idx, dummy.matrix);
      tier1.setColorAt(idx, col);

      // 中層收窄方塊
      dummy.position.set(pos.x, b.h + stepH * 1.45, pos.z);
      dummy.scale.set(b.w + 0.4, stepH, Math.max(2.0, b.d * 0.64));
      dummy.updateMatrix();
      tier2.setMatrixAt(idx, dummy.matrix);
      tier2.setColorAt(idx, col);

      // 屋脊頂層方塊
      dummy.position.set(pos.x, b.h + stepH * 2.35, pos.z);
      dummy.scale.set(b.w, stepH * 0.85, Math.max(1.2, b.d * 0.28));
      dummy.updateMatrix();
      tier3.setMatrixAt(idx, dummy.matrix);
      tier3.setColorAt(idx, col);
    });

    [tier1, tier2, tier3].forEach((m) => {
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
      group.add(m);
    });
  }

  // 5. 中高層現代建築「屋頂女兒牆邊框 ＋ 階梯樓頂機房方塊」
  if (flatTopTrims.length > 0) {
    const trimMat = new THREE.MeshStandardMaterial({
      color: dark ? '#4B607D' : '#DAE2EC',
      roughness: 0.7,
      metalness: 0.1,
    });
    const pentMat = new THREE.MeshStandardMaterial({
      color: dark ? '#3B4E69' : '#BAC5D4',
      roughness: 0.75,
      metalness: 0.12,
    });
    const n = flatTopTrims.length;
    const capMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), trimMat, n);
    const pentMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), pentMat, n);

    flatTopTrims.forEach((b, idx) => {
      const pos = toLocalMeters(b.lat, b.lng, 0);
      dummy.position.set(pos.x, b.h + 0.48, pos.z);
      dummy.rotation.set(0, b.angleRad, 0);
      dummy.scale.set(b.w + 0.55, 0.96, b.d + 0.55);
      dummy.updateMatrix();
      capMesh.setMatrixAt(idx, dummy.matrix);

      const pentH = Math.min(3.4, Math.max(1.6, b.h * 0.11));
      dummy.position.set(pos.x, b.h + 0.96 + pentH / 2, pos.z);
      dummy.scale.set(Math.max(2.6, b.w * 0.34), pentH, Math.max(2.6, b.d * 0.34));
      dummy.updateMatrix();
      pentMesh.setMatrixAt(idx, dummy.matrix);
    });

    capMesh.instanceMatrix.needsUpdate = true;
    pentMesh.instanceMatrix.needsUpdate = true;
    group.add(capMesh, pentMesh);
  }

  return group;
}
