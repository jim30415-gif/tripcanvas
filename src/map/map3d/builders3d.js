import * as THREE from 'three';
import { getArchitecturalTexture } from './textures3d.js';

function makeMat(hex, opts = {}) {
  const matOpts = {
    // 程序化 CanvasTexture 已內含真實色彩，若再乘上深色 color 會二次變暗；故帶貼圖時預設使用純白乘數還原清晰紋理
    color: new THREE.Color(opts.map && !opts.tintWithColor ? '#FFFFFF' : hex),
    roughness: opts.roughness ?? 0.72,
    metalness: opts.metalness ?? 0.08,
    emissive: opts.emissive ? new THREE.Color(opts.emissive) : new THREE.Color(0x000000),
    emissiveIntensity: opts.emissiveIntensity ?? 0,
    transparent: Boolean(opts.transparent),
    opacity: opts.opacity ?? 1,
    side: opts.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
  };
  if (opts.map) {
    matOpts.map = opts.map;
  }
  return new THREE.MeshStandardMaterial(matOpts);
}

/**
 * 建立對齊真實兩端座標的精緻橋樑（修正 Euler 順序為 'YXZ'，徹底杜絕任何歪斜翻轉）
 * 支援 4 種造型：
 * - suspension：懸索吊橋（雙鋼塔＋真實拋物主鋼纜＋垂吊鋼索＋行人護欄，例：白川鄉であい橋、富山天門橋）
 * - vermilion_arch：朱紅拱橋（橋底弧拱肋＋朱紅雙欄杆＋金色擬寶珠，例：高山中橋）
 * - traditional_wood：和風木橋（石橋墩＋檜木欄杆＋可選三之間觀景台，例：嵐山渡月橋、宇治橋）
 * - modern_girder：現代鋼桁橋（鋼構大梁＋橋墩＋夜間橋燈，例：長良橋、四條大橋）
 */
export function buildBridgeMesh(feature, toLocalMeters, dark) {
  const group = new THREE.Group();
  const rawCoords = Array.isArray(feature.coords) && feature.coords.length >= 2 ? feature.coords : [];
  if (rawCoords.length < 2) return group;

  const pts = rawCoords.map(([la, ln]) => toLocalMeters(la, ln, 0));
  let totalLen = 0;
  const cumLengths = [0];
  for (let i = 0; i < pts.length - 1; i++) {
    totalLen += Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].z - pts[i].z);
    cumLengths.push(totalLen);
  }
  if (totalLen < 4) return group;

  const style = feature.bridgeStyle || (feature.isHistoricRed ? 'vermilion_arch' : 'modern_girder');
  const isGardenFoot = style === 'garden_footbridge';
  const isSuspension = style === 'suspension' || feature.bridgeStructure === 'suspension';
  const isVermilion = style === 'vermilion_arch' || Boolean(feature.isHistoricRed);
  const isWood = style === 'traditional_wood' || isGardenFoot;

  const deckW = isGardenFoot
    ? Math.max(2.1, Math.min(3.4, feature.deckWidth || 2.5))
    : Math.max(3.6, Math.min(18, feature.deckWidth || (isSuspension ? 4.8 : isVermilion ? 7.6 : 10)));
  const baseClearance = isGardenFoot ? 0.35 : isSuspension ? 4.4 : isVermilion ? 2.4 : 2.8;
  const crownH = isGardenFoot
    ? Math.min(1.1, Math.max(0.45, totalLen * 0.04))
    : isSuspension
      ? 1.8
      : isVermilion
        ? Math.min(3.8, Math.max(1.8, totalLen * 0.055))
        : 1.1;

  const deckTex = getArchitecturalTexture(isWood || isVermilion ? 'bridge_wood' : 'bridge_stone', { dark });
  const deckMat = makeMat(isWood ? '#C9A882' : isVermilion ? '#C5AD91' : '#CFCBC4', {
    map: deckTex,
    roughness: 0.78,
  });
  const railColor = isVermilion
    ? feature.primaryColor || '#D23B2D'
    : isWood
      ? '#8F6340'
      : isSuspension
        ? '#8D98A6'
        : '#7C8794';
  const railMat = makeMat(railColor, {
    roughness: 0.48,
    metalness: isSuspension ? 0.35 : 0.1,
    emissive: dark && isVermilion ? '#58150E' : '#000000',
    emissiveIntensity: dark && isVermilion ? 0.35 : 0,
  });
  const steelMat = makeMat(feature.towerColor || '#D2D8DF', { roughness: 0.38, metalness: 0.55 });
  const cableMat = makeMat('#667180', { roughness: 0.35, metalness: 0.65 });
  const stoneMat = makeMat('#7B818A', {
    map: getArchitecturalTexture('ishigaki', { dark }),
    roughness: 0.88,
  });
  const goldMat = makeMat('#E4BC52', {
    roughness: 0.28,
    metalness: 0.68,
    emissive: dark ? '#6B5012' : '#000000',
    emissiveIntensity: dark ? 0.45 : 0,
  });
  const lampGlowMat = makeMat('#FFE2A8', {
    emissive: '#FFC15E',
    emissiveIntensity: dark ? 1.4 : 0.25,
    roughness: 0.2,
  });

  // 沿橋樑真實折線平滑取樣
  const segCount = isGardenFoot ? Math.min(10, Math.max(5, Math.round(totalLen / 2.8))) : Math.min(28, Math.max(10, Math.round(totalLen / 5.5)));
  const sampled = [];
  for (let s = 0; s <= segCount; s++) {
    const t = s / segCount;
    const targetDist = t * totalLen;
    let segIdx = 0;
    while (segIdx < cumLengths.length - 2 && cumLengths[segIdx + 1] < targetDist) {
      segIdx++;
    }
    const segStart = cumLengths[segIdx];
    const segSpan = Math.max(1e-4, cumLengths[segIdx + 1] - segStart);
    const localT = (targetDist - segStart) / segSpan;
    const x = pts[segIdx].x + (pts[segIdx + 1].x - pts[segIdx].x) * localT;
    const z = pts[segIdx].z + (pts[segIdx + 1].z - pts[segIdx].z) * localT;
    const archY = baseClearance + Math.sin(t * Math.PI) * crownH;
    sampled.push({ x, y: archY, z, t });
  }

  // 兩端橋台（大型跨河橋採厚實石橋台，庭園小步橋不加厚重方塊避免突兀）
  if (!isGardenFoot) {
    [sampled[0], sampled[sampled.length - 1]].forEach((endPt, idx) => {
      const neighbor = idx === 0 ? sampled[1] : sampled[sampled.length - 2];
      const yaw = Math.atan2(-(neighbor.z - endPt.z), neighbor.x - endPt.x);
      const abutH = endPt.y + 1.2;
      const abut = new THREE.Mesh(new THREE.BoxGeometry(2.6, abutH, deckW * 1.12), stoneMat);
      abut.position.set(endPt.x, abutH / 2 - 0.6, endPt.z);
      abut.rotation.y = yaw;
      group.add(abut);
    });
  }

  // 繪製橋面、側梁與雙側護欄（嚴格採用 rotation.order = 'YXZ' 杜絕任何側向傾斜！）
  for (let i = 0; i < sampled.length - 1; i++) {
    const a = sampled[i];
    const b = sampled[i + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dz = b.z - a.z;
    const horiz = Math.hypot(dx, dz);
    const len = Math.hypot(horiz, dy);
    if (len < 0.3) continue;

    const spanGroup = new THREE.Group();
    spanGroup.position.set((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
    spanGroup.rotation.order = 'YXZ';
    spanGroup.rotation.y = Math.atan2(-dz, dx);
    spanGroup.rotation.z = Math.atan2(dy, horiz);

    // 橋面主體
    const deck = new THREE.Mesh(new THREE.BoxGeometry(len + 0.25, isGardenFoot ? 0.34 : 0.56, deckW), deckMat);
    spanGroup.add(deck);

    // 橋底縱向大梁（庭園小步橋省略厚重鋼梁）
    if (!isGardenFoot) {
      const girder = new THREE.Mesh(
        new THREE.BoxGeometry(len + 0.25, isVermilion ? 0.72 : 0.85, deckW * 0.9),
        isSuspension ? steelMat : railMat
      );
      girder.position.y = -0.58;
      spanGroup.add(girder);
    }

    // 朱紅拱橋橋底弧形拱肋
    if (isVermilion) {
      const archDip = Math.sin(((a.t + b.t) / 2) * Math.PI);
      const ribDepth = Math.max(0.55, (1 - archDip) * crownH * 0.95 + 0.55);
      [-1, 1].forEach((side) => {
        const rib = new THREE.Mesh(new THREE.BoxGeometry(len + 0.2, ribDepth, 0.42), railMat);
        rib.position.set(0, -0.55 - ribDepth / 2, side * (deckW * 0.4));
        spanGroup.add(rib);
      });
    }

    // 雙側護欄（上欄、中欄）
    const railH = isGardenFoot ? 0.85 : 1.24;
    [-1, 1].forEach((side) => {
      const zOff = side * (deckW / 2 - 0.18);
      const topRail = new THREE.Mesh(new THREE.BoxGeometry(len + 0.2, isGardenFoot ? 0.16 : 0.24, isGardenFoot ? 0.16 : 0.26), railMat);
      topRail.position.set(0, railH, zOff);
      spanGroup.add(topRail);

      if (!isGardenFoot) {
        const midRail = new THREE.Mesh(new THREE.BoxGeometry(len + 0.2, 0.14, 0.18), railMat);
        midRail.position.set(0, 0.68, zOff);
        spanGroup.add(midRail);
      }
    });

    group.add(spanGroup);

    // 欄柱、橋墩與夜間橋燈
    const yaw = Math.atan2(-dz, dx);
    const nx = Math.sin(yaw);
    const nz = Math.cos(yaw);

    if (!isSuspension && !isGardenFoot && i > 0 && i < sampled.length - 1 && i % 3 === 0) {
      const pierH = a.y + 1.4;
      const pier = new THREE.Mesh(new THREE.BoxGeometry(1.4, pierH, deckW * 0.76), stoneMat);
      pier.position.set(a.x, a.y - pierH / 2 - 0.3, a.z);
      pier.rotation.y = yaw;
      group.add(pier);
    }

    if (i % 2 === 0 || i === sampled.length - 2) {
      [-1, 1].forEach((side) => {
        const px = a.x + nx * side * (deckW / 2 - 0.18);
        const pz = a.z + nz * side * (deckW / 2 - 0.18);
        const postH = isGardenFoot ? 1.0 : 1.5;
        const post = new THREE.Mesh(new THREE.BoxGeometry(isGardenFoot ? 0.2 : 0.32, postH, isGardenFoot ? 0.2 : 0.32), railMat);
        post.position.set(px, a.y + postH / 2, pz);
        group.add(post);

        if (isVermilion) {
          const giboshi = new THREE.Mesh(new THREE.SphereGeometry(0.24, 8, 6), goldMat);
          giboshi.position.set(px, a.y + 1.65, pz);
          group.add(giboshi);
        } else if (dark && !isGardenFoot && i % 4 === 0) {
          const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.22, 6, 6), lampGlowMat);
          lamp.position.set(px, a.y + 1.95, pz);
          group.add(lamp);
        }
      });
    }
  }

  // 宇治橋專屬「三之間」中央突出觀景露台
  if (feature.hasSanNoMa) {
    const mid = sampled[Math.floor(sampled.length / 2)];
    const midNext = sampled[Math.min(sampled.length - 1, Math.floor(sampled.length / 2) + 1)];
    const yaw = Math.atan2(-(midNext.z - mid.z), midNext.x - mid.x);
    const balcony = new THREE.Group();
    balcony.position.set(mid.x, mid.y, mid.z);
    balcony.rotation.y = yaw;
    const plat = new THREE.Mesh(new THREE.BoxGeometry(6.5, 0.56, 4.2), deckMat);
    plat.position.set(0, 0, -(deckW / 2 + 1.8));
    balcony.add(plat);
    const frontRail = new THREE.Mesh(new THREE.BoxGeometry(6.5, 1.15, 0.24), railMat);
    frontRail.position.set(0, 0.65, -(deckW / 2 + 3.75));
    balcony.add(frontRail);
    group.add(balcony);
  }

  // 懸索吊橋專屬：雙鋼塔（H-Frame）＋ 真實拋物線主鋼纜 ＋ 密集垂直吊索（例：白川鄉 であい橋、富山天門橋）
  if (isSuspension) {
    const towerHeight = Math.min(22, Math.max(11, totalLen * 0.145));
    const idx1 = Math.max(1, Math.round(sampled.length * 0.16));
    const idx2 = Math.min(sampled.length - 2, Math.round(sampled.length * 0.84));
    const towerIndices = [idx1, idx2];
    const towerTopsLeft = [];
    const towerTopsRight = [];

    towerIndices.forEach((tIdx) => {
      const p = sampled[tIdx];
      const pNext = sampled[Math.min(sampled.length - 1, tIdx + 1)];
      const yaw = Math.atan2(-(pNext.z - p.z), pNext.x - p.x);
      const nx = Math.sin(yaw);
      const nz = Math.cos(yaw);

      const towerGroup = new THREE.Group();
      towerGroup.position.set(p.x, 0, p.z);
      towerGroup.rotation.y = yaw;

      const halfSpan = deckW / 2 + 0.55;
      const totalH = p.y + towerHeight;
      [-1, 1].forEach((side) => {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.82, totalH, 0.82), steelMat);
        leg.position.set(0, totalH / 2 - 0.5, side * halfSpan);
        towerGroup.add(leg);
      });
      // 上橫梁與中橫梁（經典吊橋門架造型）
      const topCross = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.85, halfSpan * 2 + 0.8), steelMat);
      topCross.position.set(0, totalH - 0.9, 0);
      towerGroup.add(topCross);

      const midCross = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.65, halfSpan * 2 + 0.4), steelMat);
      midCross.position.set(0, p.y + towerHeight * 0.52, 0);
      towerGroup.add(midCross);

      if (dark) {
        [-1, 1].forEach((side) => {
          const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.32, 8, 8), lampGlowMat);
          beacon.position.set(0, totalH + 0.25, side * halfSpan);
          towerGroup.add(beacon);
        });
      }
      group.add(towerGroup);

      towerTopsLeft.push(new THREE.Vector3(p.x - nx * halfSpan, totalH - 0.4, p.z - nz * halfSpan));
      towerTopsRight.push(new THREE.Vector3(p.x + nx * halfSpan, totalH - 0.4, p.z + nz * halfSpan));
    });

    // 左右兩條真實懸垂主鋼纜（兩岸錨錠 → 塔頂 → 中跨拋物懸垂 → 另側塔頂 → 另側錨錠）
    const pStart = sampled[0];
    const pEnd = sampled[sampled.length - 1];
    const yawStart = Math.atan2(-(sampled[1].z - pStart.z), sampled[1].x - pStart.x);
    const yawEnd = Math.atan2(-(pEnd.z - sampled[sampled.length - 2].z), pEnd.x - sampled[sampled.length - 2].x);
    const halfSpan = deckW / 2 + 0.55;

    [-1, 1].forEach((side) => {
      const tops = side === -1 ? towerTopsLeft : towerTopsRight;
      const anchorA = new THREE.Vector3(
        pStart.x + Math.sin(yawStart) * side * halfSpan,
        pStart.y + 0.8,
        pStart.z + Math.cos(yawStart) * side * halfSpan
      );
      const anchorB = new THREE.Vector3(
        pEnd.x + Math.sin(yawEnd) * side * halfSpan,
        pEnd.y + 0.8,
        pEnd.z + Math.cos(yawEnd) * side * halfSpan
      );

      // 兩段邊跨直斜鋼纜
      [
        [anchorA, tops[0]],
        [tops[1], anchorB],
      ].forEach(([cA, cB]) => {
        const segCurve = new THREE.LineCurve3(cA, cB);
        group.add(new THREE.Mesh(new THREE.TubeGeometry(segCurve, 8, 0.18, 6, false), cableMat));
      });

      // 中跨拋物線懸垂主鋼纜＋垂直吊索
      const sagPts = [];
      const midSagY = Math.min(tops[0].y, tops[1].y) - towerHeight * 0.72;
      const steps = 16;
      for (let k = 0; k <= steps; k++) {
        const u = k / steps;
        const cx = tops[0].x + (tops[1].x - tops[0].x) * u;
        const cz = tops[0].z + (tops[1].z - tops[0].z) * u;
        const parabola = 4 * u * (1 - u); // 0 at towers, 1 at center
        const cy = tops[0].y + (tops[1].y - tops[0].y) * u - parabola * (tops[0].y - midSagY);
        sagPts.push(new THREE.Vector3(cx, cy, cz));

        // 每步放下垂直細鋼索連接橋面
        if (k > 0 && k < steps) {
          const sampleIdx = Math.round(idx1 + (idx2 - idx1) * u);
          const deckY = sampled[Math.min(sampled.length - 1, sampleIdx)].y + 0.4;
          const rodH = Math.max(0.6, cy - deckY);
          const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, rodH, 5), cableMat);
          rod.position.set(cx, deckY + rodH / 2, cz);
          group.add(rod);
        }
      }
      const mainCableCurve = new THREE.CatmullRomCurve3(sagPts);
      group.add(new THREE.Mesh(new THREE.TubeGeometry(mainCableCurve, 24, 0.21, 6, false), cableMat));
    });
  }

  return group;
}

/**
 * 1. 白川鄉合掌造茅草屋（陡峭 60° 人字茅草屋頂＋木造三角破風＋多層格子障子窗＋夜間暖燈）
 */
export function buildGasshoMesh(feature, dark) {
  const group = new THREE.Group();
  const w = Math.max(7.5, Math.min(26, feature.width || 11.5)); // 屋脊方向長度
  const d = Math.max(6.2, Math.min(18, feature.depth || 9.2));  // 屋頂跨距寬度
  const totalH = Math.max(7.5, Math.min(16, feature.height || 10.6));
  const wallH = totalH * 0.26;
  const roofH = totalH * 0.74;

  const stoneMat = makeMat('#737982', { map: getArchitecturalTexture('ishigaki', { dark }), roughness: 0.92 });
  const wallMat = makeMat('#EFE6D5', { map: getArchitecturalTexture('machiya', { dark }), roughness: 0.8 });
  const thatchMat = makeMat(dark ? '#947B5B' : '#B89B73', {
    map: getArchitecturalTexture('thatch', { dark }),
    roughness: 0.92,
  });
  const timberMat = makeMat('#473222', { roughness: 0.76 });
  const warmWindowMat = makeMat(dark ? '#FFBD59' : '#4C433B', {
    emissive: dark ? '#FF9D2E' : '#000000',
    emissiveIntensity: dark ? 0.9 : 0,
    roughness: 0.4,
  });

  // 石砌地基
  const base = new THREE.Mesh(new THREE.BoxGeometry(w * 1.03, 0.9, d * 1.04), stoneMat);
  base.position.y = 0.45;
  group.add(base);

  // 一樓木造土壁屋身
  const body = new THREE.Mesh(new THREE.BoxGeometry(w * 0.94, wallH, d * 0.86), wallMat);
  body.position.y = 0.9 + wallH / 2;
  group.add(body);

  // 正宗 60° 陡峭合掌造人字茅草屋頂（以 ExtrudeGeometry 擠出三角形屋頂，沿 X 軸伸展）
  const halfSpan = d * 0.62;
  const roofShape = new THREE.Shape();
  roofShape.moveTo(-halfSpan, 0);
  roofShape.lineTo(halfSpan, 0);
  roofShape.lineTo(0.35, roofH);
  roofShape.lineTo(-0.35, roofH);
  roofShape.closePath();

  const roofLen = w * 1.08;
  const roofGeo = new THREE.ExtrudeGeometry(roofShape, { depth: roofLen, bevelEnabled: false });
  roofGeo.translate(0, 0, -roofLen / 2);
  roofGeo.rotateY(Math.PI / 2);
  const roofMesh = new THREE.Mesh(roofGeo, thatchMat);
  roofMesh.position.y = 0.9 + wallH * 0.82;
  group.add(roofMesh);

  // 屋脊防雪壓木（棟押え）
  const ridge = new THREE.Mesh(new THREE.BoxGeometry(roofLen + 0.5, 0.72, 1.05), timberMat);
  ridge.position.y = 0.9 + wallH * 0.82 + roofH + 0.12;
  group.add(ridge);

  // 前後山牆閣樓格子窗（白川鄉合掌造招牌特徵，夜間散發溫馨琥珀暖光）
  [-1, 1].forEach((endSide) => {
    const xEnd = endSide * (roofLen / 2 + 0.06);
    const atticWin1 = new THREE.Mesh(new THREE.BoxGeometry(0.16, roofH * 0.22, d * 0.42), warmWindowMat);
    atticWin1.position.set(xEnd, 0.9 + wallH + roofH * 0.22, 0);
    group.add(atticWin1);

    const atticWin2 = new THREE.Mesh(new THREE.BoxGeometry(0.16, roofH * 0.16, d * 0.24), warmWindowMat);
    atticWin2.position.set(xEnd, 0.9 + wallH + roofH * 0.54, 0);
    group.add(atticWin2);

    // 切妻人字木邊框
    const beamLen = Math.hypot(halfSpan, roofH);
    const beamAngle = Math.atan2(roofH, halfSpan);
    [-1, 1].forEach((slopeSide) => {
      const barge = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.36, beamLen), timberMat);
      barge.position.set(xEnd, 0.9 + wallH * 0.82 + roofH / 2, slopeSide * (halfSpan / 2));
      barge.rotation.x = -slopeSide * beamAngle;
      group.add(barge);
    });
  });

  return group;
}

/**
 * 2. 明神鳥居（微傾朱紅柱＋石基＋貫＋黑帽微翹笠木＋金字額束）
 */
export function buildToriiMesh(feature, dark) {
  const group = new THREE.Group();
  const h = Math.max(4.5, Math.min(26, feature.height || 8.5));
  const w = Math.max(4.5, Math.min(22, feature.width || h * 0.96));
  const pillarR = Math.max(0.26, h * 0.048);

  const vermilion = makeMat(feature.primaryColor || '#D93B2B', {
    roughness: 0.45,
    emissive: dark ? '#631810' : '#000000',
    emissiveIntensity: dark ? 0.38 : 0,
  });
  const capMat = makeMat('#21272F', { roughness: 0.62 });
  const stoneMat = makeMat('#4A5058', { roughness: 0.88 });
  const goldMat = makeMat('#E2B94D', { roughness: 0.3, metalness: 0.55 });

  const spanHalf = w * 0.34;
  [-1, 1].forEach((side) => {
    const base = new THREE.Mesh(new THREE.CylinderGeometry(pillarR * 1.25, pillarR * 1.55, h * 0.14, 10), stoneMat);
    base.position.set(side * spanHalf, h * 0.07, 0);
    group.add(base);

    const pillar = new THREE.Mesh(new THREE.CylinderGeometry(pillarR * 0.86, pillarR * 1.06, h * 0.88, 10), vermilion);
    pillar.position.set(side * spanHalf * 0.96, h * 0.52, 0);
    pillar.rotation.z = side * 0.04;
    group.add(pillar);
  });

  const nuki = new THREE.Mesh(new THREE.BoxGeometry(w * 0.96, pillarR * 1.15, pillarR * 0.9), vermilion);
  nuki.position.set(0, h * 0.74, 0);
  group.add(nuki);

  const shimaki = new THREE.Mesh(new THREE.BoxGeometry(w * 1.14, pillarR * 1.35, pillarR * 1.45), vermilion);
  shimaki.position.set(0, h * 0.92, 0);
  group.add(shimaki);

  const kasagi = new THREE.Mesh(new THREE.BoxGeometry(w * 1.24, pillarR * 0.88, pillarR * 1.8), capMat);
  kasagi.position.set(0, h * 0.99, 0);
  group.add(kasagi);

  [-1, 1].forEach((side) => {
    const tip = new THREE.Mesh(new THREE.BoxGeometry(w * 0.17, pillarR * 0.72, pillarR * 1.7), capMat);
    tip.position.set(side * w * 0.59, h * 1.03, 0);
    tip.rotation.z = side * 0.24;
    group.add(tip);
  });

  const tablet = new THREE.Mesh(new THREE.BoxGeometry(pillarR * 1.7, h * 0.18, pillarR * 1.25), capMat);
  tablet.position.set(0, h * 0.83, 0);
  group.add(tablet);
  const plaque = new THREE.Mesh(new THREE.BoxGeometry(pillarR * 1.1, h * 0.12, pillarR * 1.35), goldMat);
  plaque.position.set(0, h * 0.83, 0);
  group.add(plaque);

  return group;
}

/**
 * 3. 伏見稻荷千本鳥居迴廊（連綿朱紅鳥居列＋夜間暖光石燈籠）
 */
export function buildToriiAvenueMesh(feature, dark) {
  const group = new THREE.Group();
  const count = Math.min(24, Math.max(8, feature.count || 16));
  const spacing = feature.spacing || 3.4;

  for (let i = 0; i < count; i++) {
    const gate = buildToriiMesh({ height: 5.8, width: 5.2, primaryColor: '#DC3B2B' }, dark);
    const curveOffset = Math.sin(i * 0.28) * 3.2;
    gate.position.set(curveOffset, i * 0.18, -i * spacing);
    gate.rotation.y = Math.cos(i * 0.28) * 0.14;
    group.add(gate);
  }
  return group;
}

/**
 * 4. 正宗日式神社境內（石造參道基台＋成對發光石燈籠＋檜木社殿＋飛簷入母屋銅綠／燻瓦屋頂＋千木鰹木＋朱紅入口鳥居）
 */
export function buildShrineMesh(feature, dark) {
  const group = new THREE.Group();
  const w = Math.max(12, Math.min(34, feature.width || 18));
  const d = Math.max(9.5, Math.min(26, feature.depth || 13));
  const h = Math.max(7.2, Math.min(15, feature.height || 10.2));

  const courtyardMat = makeMat(dark ? '#38414C' : '#CFC7B8', { roughness: 0.92 });
  const stoneMat = makeMat('#7B818A', { map: getArchitecturalTexture('ishigaki', { dark }), roughness: 0.9 });
  const timberMat = makeMat('#9B5E36', { roughness: 0.7 });
  const wallMat = makeMat('#F7F1E5', { map: getArchitecturalTexture('shrine_timber', { dark }), roughness: 0.78 });
  const roofTexKind = feature.roofTone === 'kawara' ? 'kawara' : 'copper_roof';
  const roofMat = makeMat(feature.roofColor || (roofTexKind === 'kawara' ? '#39424D' : '#396E5F'), {
    map: getArchitecturalTexture(roofTexKind, { dark, color: feature.roofColor }),
    roughness: 0.56,
    metalness: 0.2,
  });
  const goldMat = makeMat('#E4BC52', {
    roughness: 0.28,
    metalness: 0.65,
    emissive: dark ? '#765712' : '#000000',
    emissiveIntensity: dark ? 0.45 : 0,
  });
  const lanternGlow = makeMat('#FFD580', {
    emissive: '#FFAA3B',
    emissiveIntensity: dark ? 1.5 : 0.2,
    roughness: 0.25,
  });

  // 境內碎石參道與石階基壇
  const plinthH = h * 0.16;
  const yard = new THREE.Mesh(new THREE.BoxGeometry(w * 1.24, 0.6, d * 1.48), courtyardMat);
  yard.position.set(0, 0.3, d * 0.12);
  group.add(yard);

  const plinth = new THREE.Mesh(new THREE.BoxGeometry(w * 1.04, plinthH, d * 1.04), stoneMat);
  plinth.position.y = 0.5 + plinthH / 2;
  group.add(plinth);

  // 正面石階
  const stairs = new THREE.Mesh(new THREE.BoxGeometry(w * 0.34, plinthH * 0.85, d * 0.26), stoneMat);
  stairs.position.set(0, 0.4 + plinthH * 0.42, d * 0.58);
  group.add(stairs);

  // 社殿主體（檜木白壁＋迴廊緣側＋入口向拝雨庇）
  const bodyH = h * 0.38;
  const body = new THREE.Mesh(new THREE.BoxGeometry(w * 0.84, bodyH, d * 0.74), wallMat);
  body.position.y = 0.5 + plinthH + bodyH / 2;
  group.add(body);

  const veranda = new THREE.Mesh(new THREE.BoxGeometry(w * 0.94, bodyH * 0.18, d * 0.86), timberMat);
  veranda.position.y = 0.5 + plinthH + bodyH * 0.1;
  group.add(veranda);

  // 入母屋重簷飛翼屋頂（兩段坡度營造柔和反翹曲線）
  const lowerRoofH = h * 0.22;
  const lowerRoof = new THREE.Mesh(new THREE.ConeGeometry(1, lowerRoofH, 4), roofMat);
  lowerRoof.rotation.y = Math.PI / 4;
  lowerRoof.scale.set(w * 0.9, 1, d * 0.9);
  lowerRoof.position.y = 0.5 + plinthH + bodyH + lowerRoofH * 0.4;
  group.add(lowerRoof);

  const upperRoofH = h * 0.32;
  const upperRoof = new THREE.Mesh(new THREE.ConeGeometry(1, upperRoofH, 4), roofMat);
  upperRoof.rotation.y = Math.PI / 4;
  upperRoof.scale.set(w * 0.68, 1, d * 0.64);
  upperRoof.position.y = 0.5 + plinthH + bodyH + lowerRoofH * 0.52 + upperRoofH * 0.48;
  group.add(upperRoof);

  // 大棟屋脊、金色鰹木與標誌性交叉千木（X 形神明造裝飾）
  const ridgeY = 0.5 + plinthH + bodyH + lowerRoofH * 0.52 + upperRoofH * 0.94;
  const ridge = new THREE.Mesh(new THREE.BoxGeometry(w * 0.6, h * 0.075, d * 0.09), goldMat);
  ridge.position.y = ridgeY;
  group.add(ridge);

  for (let i = -2; i <= 2; i++) {
    const katsuogi = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, d * 0.2, 8), goldMat);
    katsuogi.rotation.x = Math.PI / 2;
    katsuogi.position.set(i * w * 0.1, ridgeY + 0.36, 0);
    group.add(katsuogi);
  }
  [-1, 1].forEach((side) => {
    [-1, 1].forEach((tilt) => {
      const chigi = new THREE.Mesh(new THREE.BoxGeometry(0.22, h * 0.24, 0.24), goldMat);
      chigi.position.set(side * w * 0.26, ridgeY + 0.55, 0);
      chigi.rotation.x = tilt * 0.45;
      group.add(chigi);
    });
  });

  // 成對石燈籠（夜間散發溫潤燈火）
  [-1, 1].forEach((side) => {
    const lx = side * w * 0.3;
    const lz = d * 0.72;
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.32, 2.2, 6), stoneMat);
    post.position.set(lx, 1.4, lz);
    const fireBox = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.62, 0.62), lanternGlow);
    fireBox.position.set(lx, 2.75, lz);
    const cap = new THREE.Mesh(new THREE.ConeGeometry(0.68, 0.55, 6), stoneMat);
    cap.position.set(lx, 3.3, lz);
    group.add(post, fireBox, cap);
  });

  // 入口大鳥居
  const frontTorii = buildToriiMesh(
    {
      height: Math.min(9.2, h * 0.84),
      width: Math.min(8.6, w * 0.58),
      primaryColor: feature.primaryColor || '#D93B2B',
    },
    dark
  );
  frontTorii.position.set(0, 0.4, d * 0.96);
  group.add(frontTorii);

  // 境內四周神木杉林元素（讓神社自帶參天古木氛圍）
  const trunkMat = makeMat(dark ? '#4B392B' : '#6A4C36', { roughness: 0.9 });
  const cedarMat = makeMat(dark ? '#235E42' : '#2E7047', { roughness: 0.82 });
  [
    [-w * 0.56, -d * 0.44, 1.1],
    [w * 0.56, -d * 0.44, 1.0],
    [-w * 0.58, d * 0.42, 0.92],
    [w * 0.58, d * 0.42, 0.96],
  ].forEach(([tx, tz, sc]) => {
    const tr = new THREE.Mesh(new THREE.CylinderGeometry(0.26 * sc, 0.42 * sc, 3.4 * sc, 6), trunkMat);
    tr.position.set(tx, 1.7 * sc, tz);
    const c1 = new THREE.Mesh(new THREE.ConeGeometry(2.3 * sc, 5.2 * sc, 7), cedarMat);
    c1.position.set(tx, 4.8 * sc, tz);
    const c2 = new THREE.Mesh(new THREE.ConeGeometry(1.7 * sc, 4.2 * sc, 7), cedarMat);
    c2.position.set(tx, 7.2 * sc, tz);
    group.add(tr, c1, c2);
  });

  return group;
}

/**
 * 5. 京都清水寺懸空木造舞台（高聳懸造り檜木交錯柱架＋大跨距觀景木舞台＋入母屋重簷本堂）
 */
export function buildKiyomizuStageMesh(feature, dark) {
  const group = new THREE.Group();
  const w = feature.width || 30;
  const d = feature.depth || 22;
  const stiltH = 12;

  const cypressMat = makeMat('#7B4E2D', { roughness: 0.76 });
  const deckMat = makeMat('#B99268', { map: getArchitecturalTexture('bridge_wood', { dark }), roughness: 0.78 });
  const wallMat = makeMat('#F2E9DB', { map: getArchitecturalTexture('shrine_timber', { dark }), roughness: 0.8 });
  const roofMat = makeMat('#3B3F47', { map: getArchitecturalTexture('kawara', { dark }), roughness: 0.65 });

  // 標誌性懸空木造柱陣（縱橫貫木交錯）
  const cols = 6;
  const rows = 4;
  for (let c = 0; c < cols; c++) {
    const px = -w * 0.44 + (c / (cols - 1)) * (w * 0.88);
    for (let r = 0; r < rows; r++) {
      const pz = -d * 0.3 + (r / (rows - 1)) * (d * 0.78);
      const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.38, stiltH, 8), cypressMat);
      pillar.position.set(px, stiltH / 2, pz);
      group.add(pillar);
    }
  }
  // 橫向貫木層（3層交錯結構）
  for (let lv = 1; lv <= 3; lv++) {
    const ly = lv * (stiltH * 0.26);
    const beamX = new THREE.Mesh(new THREE.BoxGeometry(w * 0.92, 0.42, 0.42), cypressMat);
    beamX.position.set(0, ly, d * 0.46);
    const beamX2 = new THREE.Mesh(new THREE.BoxGeometry(w * 0.92, 0.42, 0.42), cypressMat);
    beamX2.position.set(0, ly, d * 0.14);
    group.add(beamX, beamX2);
  }

  // 清水舞台木平台＋護欄
  const stage = new THREE.Mesh(new THREE.BoxGeometry(w * 0.98, 0.8, d * 0.94), deckMat);
  stage.position.set(0, stiltH + 0.4, d * 0.08);
  group.add(stage);

  const frontRail = new THREE.Mesh(new THREE.BoxGeometry(w * 0.96, 1.1, 0.35), cypressMat);
  frontRail.position.set(0, stiltH + 1.3, d * 0.53);
  group.add(frontRail);

  // 本堂屋身與超大檜皮葺重簷屋頂
  const hallH = 7.5;
  const hall = new THREE.Mesh(new THREE.BoxGeometry(w * 0.86, hallH, d * 0.56), wallMat);
  hall.position.set(0, stiltH + 0.8 + hallH / 2, -d * 0.14);
  group.add(hall);

  const mainRoof = new THREE.Mesh(new THREE.ConeGeometry(1, 9.5, 4), roofMat);
  mainRoof.rotation.y = Math.PI / 4;
  mainRoof.scale.set(w * 0.86, 1, d * 0.72);
  mainRoof.position.set(0, stiltH + 0.8 + hallH + 4.1, -d * 0.12);
  group.add(mainRoof);

  return group;
}

/**
 * 6. 京都金閣寺鹿苑寺（鏡湖池石基＋一層白壁寢殿造＋二／三層璀璨金箔閣樓＋金鳳凰寶頂）
 */
export function buildKinkakuMesh(feature, dark) {
  const group = new THREE.Group();
  const w = feature.width || 15;
  const d = feature.depth || 12;

  const stoneMat = makeMat('#7E848C', { map: getArchitecturalTexture('ishigaki', { dark }), roughness: 0.88 });
  const plasterMat = makeMat('#F6F2E9', { map: getArchitecturalTexture('shikkui', { dark }), roughness: 0.78 });
  const goldLeafMat = makeMat('#F2C546', {
    roughness: 0.24,
    metalness: 0.76,
    emissive: dark ? '#8C6214' : '#3B2804',
    emissiveIntensity: dark ? 0.55 : 0.14,
  });
  const roofMat = makeMat('#323840', { map: getArchitecturalTexture('kawara', { dark }), roughness: 0.62 });

  // 鏡湖池畔石台
  const base = new THREE.Mesh(new THREE.BoxGeometry(w * 1.12, 1.4, d * 1.12), stoneMat);
  base.position.y = 0.7;
  group.add(base);

  // 一層：法水院（白壁＋木緣廊）
  const f1 = new THREE.Mesh(new THREE.BoxGeometry(w * 0.88, 3.6, d * 0.86), plasterMat);
  f1.position.y = 1.4 + 1.8;
  const r1 = new THREE.Mesh(new THREE.ConeGeometry(1, 2.2, 4), roofMat);
  r1.rotation.y = Math.PI / 4;
  r1.scale.set(w * 0.86, 1, d * 0.86);
  r1.position.y = 5.0 + 0.8;
  group.add(f1, r1);

  // 二層：潮音洞（純金箔外牆）
  const f2 = new THREE.Mesh(new THREE.BoxGeometry(w * 0.74, 3.4, d * 0.72), goldLeafMat);
  f2.position.y = 5.9 + 1.7;
  const r2 = new THREE.Mesh(new THREE.ConeGeometry(1, 2.3, 4), roofMat);
  r2.rotation.y = Math.PI / 4;
  r2.scale.set(w * 0.76, 1, d * 0.74);
  r2.position.y = 9.3 + 0.85;
  group.add(f2, r2);

  // 三層：究竟頂（純金箔禪宗方閣＋寶形瓦頂＋金鳳凰）
  const f3 = new THREE.Mesh(new THREE.BoxGeometry(w * 0.48, 3.2, d * 0.48), goldLeafMat);
  f3.position.y = 10.3 + 1.6;
  const r3 = new THREE.Mesh(new THREE.ConeGeometry(1, 3.8, 4), roofMat);
  r3.rotation.y = Math.PI / 4;
  r3.scale.set(w * 0.56, 1, d * 0.56);
  r3.position.y = 13.5 + 1.7;
  const phoenix = new THREE.Mesh(new THREE.OctahedronGeometry(0.95, 0), goldLeafMat);
  phoenix.position.y = 17.6;
  phoenix.scale.set(0.7, 1.4, 1.1);
  group.add(f3, r3, phoenix);

  return group;
}

/**
 * 7. 宇治平等院鳳凰堂（經典對稱展翼造型：中堂雙層重簷＋金鳳凰＋左右翼廊與角樓＋尾廊）
 */
export function buildPhoenixHallMesh(feature, dark) {
  const group = new THREE.Group();
  const scale = feature.scale || 1;

  const stoneMat = makeMat('#82878F', { map: getArchitecturalTexture('ishigaki', { dark }), roughness: 0.9 });
  const vermilionMat = makeMat('#BA4032', { roughness: 0.55 });
  const plasterMat = makeMat('#F5EFE3', { map: getArchitecturalTexture('shrine_timber', { dark }), roughness: 0.78 });
  const roofMat = makeMat('#383F48', { map: getArchitecturalTexture('kawara', { dark }), roughness: 0.62 });
  const goldMat = makeMat('#E6BE52', {
    roughness: 0.25,
    metalness: 0.72,
    emissive: dark ? '#7B5A12' : '#000000',
    emissiveIntensity: dark ? 0.48 : 0,
  });

  // 中堂基台與主殿
  const podium = new THREE.Mesh(new THREE.BoxGeometry(16, 1.8, 12), stoneMat);
  podium.position.y = 0.9;
  const centerBody = new THREE.Mesh(new THREE.BoxGeometry(13.5, 5.2, 9.6), plasterMat);
  centerBody.position.y = 1.8 + 2.6;
  const lowerRoof = new THREE.Mesh(new THREE.ConeGeometry(1, 2.8, 4), roofMat);
  lowerRoof.rotation.y = Math.PI / 4;
  lowerRoof.scale.set(12.2, 1, 9.5);
  lowerRoof.position.y = 7.4;

  const upperBody = new THREE.Mesh(new THREE.BoxGeometry(10.2, 2.8, 7.2), vermilionMat);
  upperBody.position.y = 8.4;
  const upperRoof = new THREE.Mesh(new THREE.ConeGeometry(1, 4.4, 4), roofMat);
  upperRoof.rotation.y = Math.PI / 4;
  upperRoof.scale.set(10.5, 1, 7.8);
  upperRoof.position.y = 11.4;
  group.add(podium, centerBody, lowerRoof, upperBody, upperRoof);

  // 一對金色鳳凰
  [-3.8, 3.8].forEach((fx) => {
    const bird = new THREE.Mesh(new THREE.ConeGeometry(0.5, 1.5, 5), goldMat);
    bird.position.set(fx, 14.1, 0);
    group.add(bird);
  });

  // 左右對稱展翼長廊（翼廊）＋ 前伸角樓
  [-1, 1].forEach((side) => {
    const wing = new THREE.Mesh(new THREE.BoxGeometry(14, 3.6, 3.8), vermilionMat);
    wing.position.set(side * 14.5, 3.4, 0.6);
    const wingRoof = new THREE.Mesh(new THREE.ConeGeometry(1, 2.2, 4), roofMat);
    wingRoof.rotation.y = Math.PI / 4;
    wingRoof.scale.set(11, 1, 3.8);
    wingRoof.position.set(side * 14.5, 6.1, 0.6);

    // 末端折向前方的小角樓
    const corner = new THREE.Mesh(new THREE.BoxGeometry(4.4, 4.8, 5.4), plasterMat);
    corner.position.set(side * 20.5, 3.6, 4.2);
    const cornerRoof = new THREE.Mesh(new THREE.ConeGeometry(1, 2.8, 4), roofMat);
    cornerRoof.rotation.y = Math.PI / 4;
    cornerRoof.scale.set(4.5, 1, 5.2);
    cornerRoof.position.set(side * 20.5, 7.1, 4.2);

    group.add(wing, wingRoof, corner, cornerRoof);
  });

  // 後方尾廊
  const tail = new THREE.Mesh(new THREE.BoxGeometry(4.4, 3.6, 12), vermilionMat);
  tail.position.set(0, 3.2, -10.5);
  const tailRoof = new THREE.Mesh(new THREE.ConeGeometry(1, 2.2, 4), roofMat);
  tailRoof.rotation.y = Math.PI / 4;
  tailRoof.scale.set(4.4, 1, 9.6);
  tailRoof.position.set(0, 5.9, -10.5);
  group.add(tail, tailRoof);

  group.scale.setScalar(scale);
  return group;
}

/**
 * 8. 奈良東大寺大佛殿（宏偉重層入母屋大殿＋中央唐破風觀相窗＋巨大金色鴟尾）
 */
export function buildDaibutsudenMesh(feature, dark) {
  const group = new THREE.Group();
  const w = feature.width || 46;
  const d = feature.depth || 36;
  const h = feature.height || 34;

  const stoneMat = makeMat('#838890', { map: getArchitecturalTexture('ishigaki', { dark }), roughness: 0.9 });
  const wallMat = makeMat('#EFE7DA', { map: getArchitecturalTexture('shikkui', { dark }), roughness: 0.82 });
  const woodMat = makeMat('#6F3E28', { roughness: 0.72 });
  const roofMat = makeMat('#353C46', { map: getArchitecturalTexture('kawara', { dark }), roughness: 0.6 });
  const goldMat = makeMat('#E5BE52', {
    roughness: 0.25,
    metalness: 0.72,
    emissive: dark ? '#7E5D12' : '#000000',
    emissiveIntensity: dark ? 0.5 : 0,
  });

  const base = new THREE.Mesh(new THREE.BoxGeometry(w * 1.06, 2.4, d * 1.06), stoneMat);
  base.position.y = 1.2;
  const lowerBody = new THREE.Mesh(new THREE.BoxGeometry(w * 0.92, h * 0.34, d * 0.86), wallMat);
  lowerBody.position.y = 2.4 + h * 0.17;
  const colonnade = new THREE.Mesh(new THREE.BoxGeometry(w * 0.96, h * 0.12, d * 0.9), woodMat);
  colonnade.position.y = 2.4 + h * 0.28;

  const lowerRoof = new THREE.Mesh(new THREE.ConeGeometry(1, h * 0.2, 4), roofMat);
  lowerRoof.rotation.y = Math.PI / 4;
  lowerRoof.scale.set(w * 0.82, 1, d * 0.82);
  lowerRoof.position.y = 2.4 + h * 0.4;

  const upperBody = new THREE.Mesh(new THREE.BoxGeometry(w * 0.68, h * 0.2, d * 0.62), woodMat);
  upperBody.position.y = 2.4 + h * 0.52;
  const upperRoof = new THREE.Mesh(new THREE.ConeGeometry(1, h * 0.36, 4), roofMat);
  upperRoof.rotation.y = Math.PI / 4;
  upperRoof.scale.set(w * 0.72, 1, d * 0.68);
  upperRoof.position.y = 2.4 + h * 0.76;

  // 正面標誌性「唐破風」觀相窗
  const karahafu = new THREE.Mesh(new THREE.CylinderGeometry(w * 0.12, w * 0.12, 4.5, 14, 1, false, 0, Math.PI), roofMat);
  karahafu.rotation.z = Math.PI / 2;
  karahafu.rotation.y = Math.PI / 2;
  karahafu.position.set(0, 2.4 + h * 0.58, d * 0.36);

  // 屋脊與一對金色鴟尾
  const ridgeY = 2.4 + h * 0.93;
  const ridge = new THREE.Mesh(new THREE.BoxGeometry(w * 0.46, 1.8, 2.2), goldMat);
  ridge.position.y = ridgeY;
  group.add(base, lowerBody, colonnade, lowerRoof, upperBody, upperRoof, karahafu, ridge);

  [-1, 1].forEach((side) => {
    const shibi = new THREE.Mesh(new THREE.ConeGeometry(1.4, 3.8, 5), goldMat);
    shibi.position.set(side * w * 0.22, ridgeY + 2.1, 0);
    shibi.rotation.z = -side * 0.22;
    group.add(shibi);
  });

  return group;
}

/**
 * 9. 寺廟本堂（雙層重簷瓦頂＋深褐木構＋白壁）
 */
export function buildTempleMesh(feature, dark) {
  const group = new THREE.Group();
  const w = Math.max(10, Math.min(34, feature.width || 16));
  const d = Math.max(8, Math.min(26, feature.depth || 12));
  const h = Math.max(7.5, Math.min(18, feature.height || 11));

  const stoneMat = makeMat('#82878E', { map: getArchitecturalTexture('ishigaki', { dark }), roughness: 0.9 });
  const woodMat = makeMat(feature.primaryColor || '#7E4A32', { roughness: 0.72 });
  const wallMat = makeMat('#EFE7DA', { map: getArchitecturalTexture('shikkui', { dark }), roughness: 0.84 });
  const roofMat = makeMat(feature.roofColor || '#363D47', {
    map: getArchitecturalTexture('kawara', { dark, color: feature.roofColor }),
    roughness: 0.62,
  });
  const ridgeMat = makeMat('#D2BA8A', { roughness: 0.45 });

  const baseH = h * 0.14;
  const base = new THREE.Mesh(new THREE.BoxGeometry(w * 1.05, baseH, d * 1.05), stoneMat);
  base.position.y = baseH / 2;
  const lowerH = h * 0.34;
  const lowerBody = new THREE.Mesh(new THREE.BoxGeometry(w * 0.84, lowerH, d * 0.8), wallMat);
  lowerBody.position.y = baseH + lowerH / 2;
  const colonnade = new THREE.Mesh(new THREE.BoxGeometry(w * 0.9, lowerH * 0.3, d * 0.86), woodMat);
  colonnade.position.y = baseH + lowerH * 0.75;

  const lowerRoofH = h * 0.22;
  const lowerRoof = new THREE.Mesh(new THREE.ConeGeometry(1, lowerRoofH, 4), roofMat);
  lowerRoof.rotation.y = Math.PI / 4;
  lowerRoof.scale.set(w * 0.88, 1, d * 0.88);
  lowerRoof.position.y = baseH + lowerH + lowerRoofH * 0.4;

  const upperH = h * 0.16;
  const upperBody = new THREE.Mesh(new THREE.BoxGeometry(w * 0.58, upperH, d * 0.54), woodMat);
  upperBody.position.y = baseH + lowerH + lowerRoofH * 0.55 + upperH / 2;

  const upperRoofH = h * 0.34;
  const upperRoof = new THREE.Mesh(new THREE.ConeGeometry(1, upperRoofH, 4), roofMat);
  upperRoof.rotation.y = Math.PI / 4;
  upperRoof.scale.set(w * 0.66, 1, d * 0.64);
  upperRoof.position.y = baseH + lowerH + lowerRoofH * 0.55 + upperH + upperRoofH * 0.45;

  const ridge = new THREE.Mesh(new THREE.BoxGeometry(w * 0.45, h * 0.06, d * 0.09), ridgeMat);
  ridge.position.y = baseH + lowerH + lowerRoofH * 0.55 + upperH + upperRoofH * 0.9;

  group.add(base, lowerBody, colonnade, lowerRoof, upperBody, upperRoof, ridge);
  return group;
}

/**
 * 10. 五重塔／三重塔（逐層收窄朱木塔身＋多層燻瓦飛簷＋金銅相輪）
 */
export function buildPagodaMesh(feature, dark) {
  const group = new THREE.Group();
  const tiers = feature.tiers === 3 ? 3 : 5;
  const h = Math.max(14, Math.min(56, feature.height || (tiers === 3 ? 20 : 34)));
  const baseW = Math.max(6.5, Math.min(16, feature.width || 9.5));
  const tierH = (h * 0.76) / tiers;

  const stoneMat = makeMat('#80858D', { map: getArchitecturalTexture('ishigaki', { dark }), roughness: 0.9 });
  const bodyMat = makeMat(feature.primaryColor || '#B83C2E', { roughness: 0.58 });
  const roofMat = makeMat(feature.roofColor || '#38404A', {
    map: getArchitecturalTexture('kawara', { dark }),
    roughness: 0.6,
  });
  const spireMat = makeMat('#E4BD52', {
    roughness: 0.28,
    metalness: 0.68,
    emissive: dark ? '#785A14' : '#000000',
    emissiveIntensity: dark ? 0.45 : 0,
  });

  const plinth = new THREE.Mesh(new THREE.BoxGeometry(baseW * 1.18, h * 0.08, baseW * 1.18), stoneMat);
  plinth.position.y = h * 0.04;
  group.add(plinth);

  let y = h * 0.08;
  for (let i = 0; i < tiers; i++) {
    const scale = 1 - i * (tiers === 3 ? 0.14 : 0.11);
    const w = baseW * scale;
    const wallH = tierH * 0.54;
    const roofH = tierH * 0.58;

    const wall = new THREE.Mesh(new THREE.BoxGeometry(w * 0.62, wallH, w * 0.62), bodyMat);
    wall.position.y = y + wallH / 2;
    const roof = new THREE.Mesh(new THREE.ConeGeometry(1, roofH, 4), roofMat);
    roof.rotation.y = Math.PI / 4;
    roof.scale.set(w * 0.84, 1, w * 0.84);
    roof.position.y = y + wallH + roofH * 0.42;
    group.add(wall, roof);
    y += tierH;
  }

  const spireH = h * 0.2;
  const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.36, spireH, 8), spireMat);
  spire.position.y = y + spireH / 2;
  group.add(spire);
  return group;
}

/**
 * 11. 城牆／石垣（真實梯形斜坡花崗岩亂石砌＋頂部白壁瓦簷女牆）
 */
export function buildCastleWallMesh(feature, toLocalMeters, dark) {
  const group = new THREE.Group();
  const h = Math.max(4.5, Math.min(18, feature.height || 7.6));
  const stoneH = h * 0.72;
  const parapetH = h * 0.28;
  const bottomHalfW = Math.max(2.6, h * 0.44);
  const topHalfW = Math.max(1.4, bottomHalfW * 0.56);

  const stoneMat = makeMat(feature.primaryColor || '#858A92', {
    map: getArchitecturalTexture('ishigaki', { dark }),
    roughness: 0.92,
  });
  const plasterMat = makeMat('#F5F1E8', { map: getArchitecturalTexture('shikkui', { dark }), roughness: 0.8 });
  const tileMat = makeMat(feature.roofColor || '#3B424D', {
    map: getArchitecturalTexture('kawara', { dark }),
    roughness: 0.62,
  });

  const pts =
    Array.isArray(feature.coords) && feature.coords.length >= 2
      ? feature.coords.map(([la, ln]) => toLocalMeters(la, ln, 0))
      : [
          { x: -18, y: 0, z: 0 },
          { x: 18, y: 0, z: 0 },
        ];
  const isLocalRelative = !(Array.isArray(feature.coords) && feature.coords.length >= 2);
  const centerLocal = toLocalMeters(feature.lat, feature.lng, 0);

  for (let i = 0; i < pts.length - 1; i++) {
    const a = isLocalRelative ? { x: centerLocal.x + pts[i].x, z: centerLocal.z + pts[i].z } : pts[i];
    const b = isLocalRelative ? { x: centerLocal.x + pts[i + 1].x, z: centerLocal.z + pts[i + 1].z } : pts[i + 1];
    const segDx = b.x - a.x;
    const segDz = b.z - a.z;
    const segLen = Math.hypot(segDx, segDz);
    if (segLen < 1.2) continue;

    const segGroup = new THREE.Group();
    segGroup.position.set((a.x + b.x) / 2, 0, (a.z + b.z) / 2);
    segGroup.rotation.y = Math.atan2(-segDz, segDx);

    const trapShape = new THREE.Shape();
    trapShape.moveTo(-bottomHalfW, 0);
    trapShape.lineTo(bottomHalfW, 0);
    trapShape.lineTo(topHalfW, stoneH);
    trapShape.lineTo(-topHalfW, stoneH);
    trapShape.closePath();

    const wallGeo = new THREE.ExtrudeGeometry(trapShape, { depth: segLen + 0.8, bevelEnabled: false });
    wallGeo.translate(0, 0, -(segLen + 0.8) / 2);
    wallGeo.rotateY(Math.PI / 2);
    segGroup.add(new THREE.Mesh(wallGeo, stoneMat));

    const parapet = new THREE.Mesh(new THREE.BoxGeometry(segLen + 0.4, parapetH, topHalfW * 1.18), plasterMat);
    parapet.position.y = stoneH + parapetH / 2;
    segGroup.add(parapet);

    const coping = new THREE.Mesh(
      new THREE.BoxGeometry(segLen + 0.6, Math.max(0.55, parapetH * 0.34), topHalfW * 1.54),
      tileMat
    );
    coping.position.y = stoneH + parapetH + Math.max(0.28, parapetH * 0.17);
    segGroup.add(coping);

    group.add(segGroup);
  }
  return group;
}

/**
 * 12. 城堡天守閣（斜坡花崗岩石垣＋多層白壁漆喰＋重疊燻瓦飛簷＋金鯱）
 */
export function buildCastleKeepMesh(feature, dark) {
  const group = new THREE.Group();
  const w = Math.max(14, Math.min(36, feature.width || 22));
  const d = Math.max(14, Math.min(36, feature.depth || 22));
  const h = Math.max(18, Math.min(44, feature.height || 28));

  const stoneMat = makeMat('#80868F', { map: getArchitecturalTexture('ishigaki', { dark }), roughness: 0.92 });
  const plasterMat = makeMat(feature.primaryColor || '#F6F3EC', {
    map: getArchitecturalTexture('shikkui', { dark }),
    roughness: 0.78,
  });
  const roofMat = makeMat(feature.roofColor || '#33404D', {
    map: getArchitecturalTexture('kawara', { dark, color: feature.roofColor }),
    roughness: 0.58,
  });
  const goldMat = makeMat('#E5BC4E', {
    roughness: 0.26,
    metalness: 0.7,
    emissive: dark ? '#7A5B12' : '#000000',
    emissiveIntensity: dark ? 0.48 : 0,
  });

  const baseH = h * 0.32;
  const ishigaki = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 1.0, baseH, 4), stoneMat);
  ishigaki.rotation.y = Math.PI / 4;
  ishigaki.scale.set(w * 0.8, 1, d * 0.8);
  ishigaki.position.y = baseH / 2;
  group.add(ishigaki);

  let curY = baseH;
  const tiers = [
    { scale: 0.78, wallRatio: 0.16, roofRatio: 0.11 },
    { scale: 0.6, wallRatio: 0.14, roofRatio: 0.1 },
    { scale: 0.44, wallRatio: 0.12, roofRatio: 0.14 },
  ];

  tiers.forEach((tier) => {
    const tw = w * tier.scale;
    const td = d * tier.scale;
    const wallH = h * tier.wallRatio;
    const roofH = h * tier.roofRatio;

    const wall = new THREE.Mesh(new THREE.BoxGeometry(tw, wallH, td), plasterMat);
    wall.position.y = curY + wallH / 2;
    const roof = new THREE.Mesh(new THREE.ConeGeometry(1, roofH, 4), roofMat);
    roof.rotation.y = Math.PI / 4;
    roof.scale.set(tw * 0.94, 1, td * 0.94);
    roof.position.y = curY + wallH + roofH * 0.46;
    group.add(wall, roof);
    curY += wallH + roofH * 0.58;
  });

  const ridge = new THREE.Mesh(new THREE.BoxGeometry(w * 0.28, h * 0.04, d * 0.07), goldMat);
  ridge.position.y = curY + h * 0.04;
  group.add(ridge);

  [-1, 1].forEach((side) => {
    const shachi = new THREE.Mesh(new THREE.ConeGeometry(0.48, h * 0.085, 6), goldMat);
    shachi.position.set(side * w * 0.13, curY + h * 0.085, 0);
    group.add(shachi);
  });

  return group;
}

/**
 * 13. 金澤站鼓門＋款待圓頂（經典雙曲木格鼓柱＋大弧形木簷＋後方玻璃鋼構圓頂）
 */
export function buildTsuzumiMonMesh(feature, dark) {
  const group = new THREE.Group();
  const cedarMat = makeMat('#A96C3E', {
    roughness: 0.62,
    emissive: dark ? '#4F2C10' : '#000000',
    emissiveIntensity: dark ? 0.35 : 0,
  });
  const glassMat = makeMat(dark ? '#6CA7E8' : '#C8E2F8', {
    roughness: 0.18,
    metalness: 0.25,
    transparent: true,
    opacity: 0.62,
    emissive: dark ? '#2D609E' : '#000000',
    emissiveIntensity: dark ? 0.5 : 0,
  });
  const steelMat = makeMat('#BFC8D2', { roughness: 0.35, metalness: 0.65 });

  // 左右兩座螺旋木格鼓柱
  [-7.5, 7.5].forEach((px) => {
    const col = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 2.2, 13.5, 10), cedarMat);
    col.position.set(px, 6.75, 0);
    group.add(col);
    const collar = new THREE.Mesh(new THREE.TorusGeometry(1.75, 0.24, 6, 12), cedarMat);
    collar.rotation.x = Math.PI / 2;
    collar.position.set(px, 6.5, 0);
    group.add(collar);
  });

  // 宏偉曲線木構屋簷
  const canopy = new THREE.Mesh(new THREE.CylinderGeometry(12, 12, 5.2, 18, 1, true, -0.75, 1.5), cedarMat);
  canopy.rotation.x = Math.PI / 2;
  canopy.position.set(0, 3.6, 0);
  group.add(canopy);

  const beamTop = new THREE.Mesh(new THREE.BoxGeometry(20, 1.4, 5.4), cedarMat);
  beamTop.position.set(0, 14.2, 0);
  group.add(beamTop);

  // 後方款待玻璃圓頂（もてなしドーム）
  const dome = new THREE.Mesh(new THREE.SphereGeometry(14, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.42), glassMat);
  dome.scale.set(1.3, 0.72, 0.95);
  dome.position.set(0, 2, -16);
  group.add(dome);

  const domeArch = new THREE.Mesh(new THREE.TorusGeometry(14, 0.38, 6, 20, Math.PI), steelMat);
  domeArch.scale.set(1.3, 0.72, 1);
  domeArch.position.set(0, 2, -16);
  group.add(domeArch);

  return group;
}

/**
 * 14. 京都塔（白色細長燈塔造型＋發光觀景環＋紅白塔尖）
 */
export function buildKyotoTowerMesh(feature, dark) {
  const group = new THREE.Group();
  const podiumMat = makeMat(dark ? '#2B3544' : '#DCE1E8', { roughness: 0.7 });
  const whiteMat = makeMat('#F8FAFC', {
    roughness: 0.35,
    emissive: dark ? '#B8D4F6' : '#000000',
    emissiveIntensity: dark ? 0.32 : 0,
  });
  const obsGlassMat = makeMat('#B5E6FF', {
    emissive: '#7FD4FF',
    emissiveIntensity: dark ? 1.15 : 0.35,
    roughness: 0.15,
  });
  const redMat = makeMat('#D94032', { roughness: 0.45 });

  const base = new THREE.Mesh(new THREE.BoxGeometry(26, 18, 22), podiumMat);
  base.position.y = 9;
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 4.2, 54, 16), whiteMat);
  shaft.position.y = 18 + 27;
  const obs1 = new THREE.Mesh(new THREE.CylinderGeometry(6.2, 4.5, 5.5, 18), obsGlassMat);
  obs1.position.y = 74;
  const obs2 = new THREE.Mesh(new THREE.CylinderGeometry(4.8, 6.2, 4.5, 18), whiteMat);
  obs2.position.y = 79;
  const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.85, 22, 8), redMat);
  spire.position.y = 92;

  group.add(base, shaft, obs1, obs2, spire);
  return group;
}

/**
 * 15. 傳統木造町家（高山三町古街／金澤東茶屋街／祇園花見小路）
 */
export function buildMachiyaMesh(feature, dark) {
  const group = new THREE.Group();
  const w = Math.max(6.5, Math.min(22, feature.width || 10));
  const d = Math.max(5.5, Math.min(16, feature.depth || 7.5));
  const h = Math.max(6.2, Math.min(10.5, feature.height || 7.6));
  const wallH = h * 0.62;
  const roofH = h * 0.38;

  const facadeMat = makeMat('#EFE6D8', { map: getArchitecturalTexture('machiya', { dark }), roughness: 0.8 });
  const roofMat = makeMat('#353C45', { map: getArchitecturalTexture('kawara', { dark }), roughness: 0.62 });

  const body = new THREE.Mesh(new THREE.BoxGeometry(w, wallH, d), facadeMat);
  body.position.y = wallH / 2;
  group.add(body);

  // 切妻二坡燻瓦屋頂
  const roofShape = new THREE.Shape();
  roofShape.moveTo(-d * 0.58, 0);
  roofShape.lineTo(d * 0.58, 0);
  roofShape.lineTo(0, roofH);
  roofShape.closePath();

  const roofGeo = new THREE.ExtrudeGeometry(roofShape, { depth: w * 1.06, bevelEnabled: false });
  roofGeo.translate(0, 0, -(w * 1.06) / 2);
  roofGeo.rotateY(Math.PI / 2);
  const roof = new THREE.Mesh(roofGeo, roofMat);
  roof.position.y = wallH;
  group.add(roof);

  return group;
}

/**
 * 16. 現代圓形玻璃美術館（金澤21世紀美術館）與羅馬式雙塔圓頂公會堂（豐橋市公會堂）
 */
export function buildRoundMuseumMesh(feature, dark) {
  const group = new THREE.Group();
  const r = feature.radius || 28;
  const glassMat = makeMat(dark ? '#7FB4EA' : '#D9ECFB', {
    roughness: 0.16,
    metalness: 0.2,
    transparent: true,
    opacity: 0.72,
    emissive: dark ? '#274E7D' : '#000000',
    emissiveIntensity: dark ? 0.55 : 0,
  });
  const roofMat = makeMat(dark ? '#9CA8B8' : '#F4F6F9', { roughness: 0.45 });

  const ring = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 5.2, 32), glassMat);
  ring.position.y = 2.6;
  const roof = new THREE.Mesh(new THREE.CylinderGeometry(r * 1.01, r * 1.01, 0.6, 32), roofMat);
  roof.position.y = 5.4;
  const core1 = new THREE.Mesh(new THREE.BoxGeometry(r * 0.42, 9.2, r * 0.34), roofMat);
  core1.position.set(-r * 0.18, 4.6, 0);
  const core2 = new THREE.Mesh(new THREE.BoxGeometry(r * 0.3, 7.6, r * 0.28), roofMat);
  core2.position.set(r * 0.24, 3.8, r * 0.12);
  group.add(ring, roof, core1, core2);
  return group;
}

export function buildCivicDomeMesh(feature, dark) {
  const group = new THREE.Group();
  const w = feature.width || 24;
  const d = feature.depth || 18;
  const brickMat = makeMat(feature.primaryColor || '#A85642', {
    map: getArchitecturalTexture('brick', { dark, color: feature.primaryColor || '#A85642' }),
    roughness: 0.74,
  });
  const domeMat = makeMat('#42786A', { roughness: 0.48, metalness: 0.28 });

  const body = new THREE.Mesh(new THREE.BoxGeometry(w, 11, d), brickMat);
  body.position.y = 5.5;
  const mainDome = new THREE.Mesh(new THREE.SphereGeometry(w * 0.26, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), domeMat);
  mainDome.position.y = 11;
  group.add(body, mainDome);

  [-1, 1].forEach((side) => {
    const tower = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.5, 16, 10), brickMat);
    tower.position.set(side * (w * 0.42), 8, d * 0.36);
    const cap = new THREE.Mesh(new THREE.SphereGeometry(2.3, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), domeMat);
    cap.position.set(side * (w * 0.42), 16, d * 0.36);
    group.add(tower, cap);
  });
  return group;
}

/**
 * 17. OSM 實測多邊形特色建築（含真實色彩與屋頂造型）
 */
export function buildLandmarkBuildingMesh(feature, toLocalMeters, dark) {
  const group = new THREE.Group();
  const coords = Array.isArray(feature.coords) ? feature.coords : [];
  if (coords.length < 3) return group;

  const center = toLocalMeters(feature.lat, feature.lng, 0);
  const localPts = coords.map(([la, ln]) => {
    const p = toLocalMeters(la, ln, 0);
    return new THREE.Vector2(p.x - center.x, -(p.z - center.z));
  });
  if (localPts.length > 3 && localPts[0].distanceTo(localPts[localPts.length - 1]) < 0.05) {
    localPts.pop();
  }
  if (localPts.length < 3) return group;

  const h = Math.max(4, Math.min(180, feature.height || 11));
  const hasPitchedRoof = feature.roofShape && feature.roofShape !== 'flat';
  const roofH = hasPitchedRoof ? Math.min(14, Math.max(2.6, h * 0.28)) : 0;
  const wallH = Math.max(3, h - roofH * 0.6);

  const wallMat = makeMat(feature.primaryColor || '#E5DAC5', {
    roughness: 0.72,
    emissive: dark ? feature.primaryColor || '#2B3748' : '#000000',
    emissiveIntensity: dark ? 0.14 : 0,
  });

  try {
    const shape = new THREE.Shape(localPts);
    const bodyGeo = new THREE.ExtrudeGeometry(shape, { depth: wallH, bevelEnabled: false });
    bodyGeo.rotateX(-Math.PI / 2);
    group.add(new THREE.Mesh(bodyGeo, wallMat));
  } catch {
    const fallbackBox = new THREE.Mesh(
      new THREE.BoxGeometry(feature.width || 12, wallH, feature.depth || 10),
      wallMat
    );
    fallbackBox.position.y = wallH / 2;
    group.add(fallbackBox);
  }

  if (hasPitchedRoof) {
    const roofMat = makeMat(feature.roofColor || '#5B4940', {
      map: getArchitecturalTexture('kawara', { dark, color: feature.roofColor }),
      roughness: 0.62,
    });
    const rw = Math.max(5, Math.min(60, feature.width || 12));
    const rd = Math.max(5, Math.min(60, feature.depth || 10));

    let roofMesh = null;
    if (feature.roofShape === 'dome') {
      const r = Math.min(rw, rd) * 0.44;
      roofMesh = new THREE.Mesh(
        new THREE.SphereGeometry(r, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2),
        roofMat
      );
      roofMesh.position.y = wallH;
    } else {
      roofMesh = new THREE.Mesh(new THREE.ConeGeometry(1, roofH, 4), roofMat);
      roofMesh.rotation.y = (feature.angleRad || 0) + Math.PI / 4;
      roofMesh.scale.set(rw * 0.74, 1, rd * 0.74);
      roofMesh.position.y = wallH + roofH / 2;
    }
    if (roofMesh) group.add(roofMesh);
  }

  group.position.set(center.x, 0, center.z);
  return group;
}

/**
 * 18. 歷史古鎮實測建築足跡自動加裝正宗屋頂（直接讀取 MapLibre 已載入的向量建築多邊形！）
 * - 白川鄉合掌村區域：為每一棟真實建築加裝陡峭 60° 茅草合掌造屋頂＋暖燈閣樓窗
 * - 高山古街／金澤東茶屋／京都祇園／宇治／奈良老街：為每一棟真實建築加裝日式燻瓦斜坡屋頂
 */
export function buildHistoricRoofOverlay(footprint, toLocalMeters, dark) {
  const { lat, lng, widthMeters, depthMeters, angleRad, baseHeight, districtStyle } = footprint;
  const pos = toLocalMeters(lat, lng, 0);
  const w = Math.max(5.5, Math.min(28, widthMeters || 10));
  const d = Math.max(4.8, Math.min(20, depthMeters || 8));
  const baseY = Math.max(2.6, Math.min(14, baseHeight || 5.5));

  const group = new THREE.Group();
  group.position.set(pos.x, 0, pos.z);
  group.rotation.y = angleRad || 0;

  if (districtStyle === 'gassho') {
    const roofH = Math.min(9.5, Math.max(4.8, d * 0.78));
    const thatchMat = makeMat(dark ? '#937B5C' : '#B89B73', {
      map: getArchitecturalTexture('thatch', { dark }),
      roughness: 0.92,
    });
    const timberMat = makeMat('#473222', { roughness: 0.78 });
    const winMat = makeMat(dark ? '#FFBD59' : '#4E443C', {
      emissive: dark ? '#FF9D2E' : '#000000',
      emissiveIntensity: dark ? 0.85 : 0,
    });

    const roofShape = new THREE.Shape();
    roofShape.moveTo(-d * 0.6, 0);
    roofShape.lineTo(d * 0.6, 0);
    roofShape.lineTo(0.3, roofH);
    roofShape.lineTo(-0.3, roofH);
    roofShape.closePath();

    const len = w * 1.06;
    const geo = new THREE.ExtrudeGeometry(roofShape, { depth: len, bevelEnabled: false });
    geo.translate(0, 0, -len / 2);
    geo.rotateY(Math.PI / 2);
    const roof = new THREE.Mesh(geo, thatchMat);
    roof.position.y = Math.max(2.2, baseY - 1.2);
    group.add(roof);

    const ridge = new THREE.Mesh(new THREE.BoxGeometry(len + 0.4, 0.55, 0.85), timberMat);
    ridge.position.y = roof.position.y + roofH + 0.1;
    group.add(ridge);

    [-1, 1].forEach((side) => {
      const win = new THREE.Mesh(new THREE.BoxGeometry(0.16, roofH * 0.24, d * 0.34), winMat);
      win.position.set(side * (len / 2 + 0.05), roof.position.y + roofH * 0.34, 0);
      group.add(win);
    });
    return group;
  }

  // 日式燻瓦町家屋頂
  const roofH = Math.min(4.8, Math.max(2.0, d * 0.34));
  const kawaraMat = makeMat(dark ? '#3A4452' : '#3A414A', {
    map: getArchitecturalTexture('kawara', { dark }),
    roughness: 0.64,
  });
  const roofShape = new THREE.Shape();
  roofShape.moveTo(-d * 0.56, 0);
  roofShape.lineTo(d * 0.56, 0);
  roofShape.lineTo(0, roofH);
  roofShape.closePath();

  const len = w * 1.04;
  const geo = new THREE.ExtrudeGeometry(roofShape, { depth: len, bevelEnabled: false });
  geo.translate(0, 0, -len / 2);
  geo.rotateY(Math.PI / 2);
  const roof = new THREE.Mesh(geo, kawaraMat);
  roof.position.y = baseY - 0.3;
  group.add(roof);

  return group;
}

/**
 * 公園與庭園 3D 綠意樹冠（單一 InstancedMesh 高效能繪製）
 */
export function buildTreesInstancedGroup(treeFeatures, toLocalMeters, dark) {
  const group = new THREE.Group();
  if (!treeFeatures.length) return group;

  const trunkGeo = new THREE.CylinderGeometry(0.24, 0.36, 2.8, 6);
  const crownGeo = new THREE.DodecahedronGeometry(2.3, 0);
  const trunkMat = makeMat(dark ? '#4B3A2E' : '#6F4E37', { roughness: 0.9 });
  const crownMat = makeMat(dark ? '#2D7E54' : '#56A950', {
    roughness: 0.78,
    emissive: dark ? '#113A24' : '#000000',
    emissiveIntensity: dark ? 0.25 : 0,
  });

  const count = treeFeatures.length;
  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, count);
  const crowns = new THREE.InstancedMesh(crownGeo, crownMat, count);
  const dummy = new THREE.Object3D();

  treeFeatures.forEach((tree, idx) => {
    const pos = toLocalMeters(tree.lat, tree.lng, 0);
    const h = Math.max(4.5, Math.min(14, tree.height || 7.5));
    const scale = h / 7.5;

    dummy.position.set(pos.x, 1.4 * scale, pos.z);
    dummy.scale.set(scale, scale, scale);
    dummy.rotation.set(0, (idx * 1.17) % (Math.PI * 2), 0);
    dummy.updateMatrix();
    trunks.setMatrixAt(idx, dummy.matrix);

    dummy.position.set(pos.x, (2.6 + 1.9) * scale, pos.z);
    dummy.scale.set(scale * 1.05, scale * 1.2, scale * 1.05);
    dummy.updateMatrix();
    crowns.setMatrixAt(idx, dummy.matrix);
  });

  trunks.instanceMatrix.needsUpdate = true;
  crowns.instanceMatrix.needsUpdate = true;
  group.add(trunks, crowns);
  return group;
}

/**
 * 19. 日式庭園水畔茶亭（如兼六園內橋亭、時雨亭：木造緣側柱廊＋溫潤和風瓦頂＋夜間暖窗）
 */
export function buildGardenPavilionMesh(feature, dark) {
  const group = new THREE.Group();
  const w = Math.max(7, Math.min(18, feature.width || 11));
  const d = Math.max(6, Math.min(14, feature.depth || 8.5));
  const h = Math.max(5.2, Math.min(9.5, feature.height || 6.6));

  const stoneMat = makeMat('#7E848C', { map: getArchitecturalTexture('ishigaki', { dark }), roughness: 0.9 });
  const woodMat = makeMat('#8B5B3A', { roughness: 0.74 });
  const wallMat = makeMat('#F5EFE4', { map: getArchitecturalTexture('machiya', { dark }), roughness: 0.8 });
  const roofMat = makeMat('#586472', { map: getArchitecturalTexture('kawara', { dark }), roughness: 0.62 });

  const base = new THREE.Mesh(new THREE.BoxGeometry(w * 1.08, 0.9, d * 1.08), stoneMat);
  base.position.y = 0.45;
  const deck = new THREE.Mesh(new THREE.BoxGeometry(w * 1.04, 0.42, d * 1.04), woodMat);
  deck.position.y = 1.1;
  const bodyH = h * 0.42;
  const body = new THREE.Mesh(new THREE.BoxGeometry(w * 0.78, bodyH, d * 0.74), wallMat);
  body.position.y = 1.3 + bodyH / 2;
  const roofH = h * 0.46;
  const roof = new THREE.Mesh(new THREE.ConeGeometry(1, roofH, 4), roofMat);
  roof.rotation.y = Math.PI / 4;
  roof.scale.set(w * 0.88, 1, d * 0.88);
  roof.position.y = 1.3 + bodyH + roofH * 0.45;

  group.add(base, deck, body, roof);
  return group;
}

/**
 * 20. 公園立體綠樹、日式松杉、石燈籠、庭石、灌木與道路街燈批次 InstancedMesh 建構器（極少 Draw Calls 維持 60fps）
 */
export function buildParkSceneryInstancedGroup(scenery, toLocalMeters, dark) {
  const group = new THREE.Group();
  if (!scenery) return group;

  const {
    broadleafTrees = [],
    conifers = [],
    lanterns = [],
    rocks = [],
    shrubs = [],
    streetlamps = [],
  } = scenery;

  const dummy = new THREE.Object3D();

  // 1. 闊葉公園樹（多層柔和翠綠／橄欖綠／春葉綠，樹冠飽滿立體）
  if (broadleafTrees.length > 0) {
    const trunkGeo = new THREE.CylinderGeometry(0.28, 0.44, 3.6, 6);
    const crownGeo = new THREE.DodecahedronGeometry(3.2, 1);
    const trunkMat = makeMat(dark ? '#4B3A2C' : '#6E4F38', { roughness: 0.9 });
    const crownMat = new THREE.MeshStandardMaterial({
      color: '#FFFFFF',
      roughness: 0.78,
      metalness: 0.02,
      emissive: dark ? new THREE.Color('#0E3622') : new THREE.Color('#000000'),
      emissiveIntensity: dark ? 0.34 : 0,
    });

    const n = broadleafTrees.length;
    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, n);
    const crowns = new THREE.InstancedMesh(crownGeo, crownMat, n);
    const palette = dark
      ? [new THREE.Color('#2F8358'), new THREE.Color('#3C9A69'), new THREE.Color('#276F4B')]
      : [new THREE.Color('#479E4C'), new THREE.Color('#5DB358'), new THREE.Color('#358242')];

    broadleafTrees.forEach((t, idx) => {
      const pos = toLocalMeters(t.lat, t.lng, 0);
      const s = t.scale || 1;
      dummy.position.set(pos.x, 1.8 * s, pos.z);
      dummy.scale.set(s, s, s);
      dummy.rotation.set(0, (idx * 1.13) % (Math.PI * 2), 0);
      dummy.updateMatrix();
      trunks.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(pos.x, 5.2 * s, pos.z);
      dummy.scale.set(s * 1.08, s * 0.96, s * 1.08);
      dummy.updateMatrix();
      crowns.setMatrixAt(idx, dummy.matrix);
      crowns.setColorAt(idx, palette[(t.tintIdx ?? idx) % palette.length]);
    });

    trunks.instanceMatrix.needsUpdate = true;
    crowns.instanceMatrix.needsUpdate = true;
    if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true;
    group.add(trunks, crowns);
  }

  // 2. 日式松杉針葉樹（雙層圓錐樹冠：兼六園松林／神社杉木／合掌村山林）
  if (conifers.length > 0) {
    const trunkGeo = new THREE.CylinderGeometry(0.26, 0.42, 3.8, 6);
    const lowerGeo = new THREE.ConeGeometry(2.65, 5.6, 7);
    const upperGeo = new THREE.ConeGeometry(1.9, 4.5, 7);
    const trunkMat = makeMat(dark ? '#463529' : '#634631', { roughness: 0.9 });
    const pineMat = makeMat(dark ? '#1F6847' : '#2A6F45', {
      roughness: 0.82,
      emissive: dark ? '#0B2D1E' : '#000000',
      emissiveIntensity: dark ? 0.32 : 0,
    });

    const n = conifers.length;
    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, n);
    const lowers = new THREE.InstancedMesh(lowerGeo, pineMat, n);
    const uppers = new THREE.InstancedMesh(upperGeo, pineMat, n);

    conifers.forEach((t, idx) => {
      const pos = toLocalMeters(t.lat, t.lng, 0);
      const s = t.scale || 1;
      dummy.rotation.set(0, (idx * 0.9) % (Math.PI * 2), 0);

      dummy.position.set(pos.x, 1.9 * s, pos.z);
      dummy.scale.set(s, s, s);
      dummy.updateMatrix();
      trunks.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(pos.x, 5.1 * s, pos.z);
      dummy.updateMatrix();
      lowers.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(pos.x, 7.8 * s, pos.z);
      dummy.updateMatrix();
      uppers.setMatrixAt(idx, dummy.matrix);
    });

    trunks.instanceMatrix.needsUpdate = true;
    lowers.instanceMatrix.needsUpdate = true;
    uppers.instanceMatrix.needsUpdate = true;
    group.add(trunks, lowers, uppers);
  }

  // 3. 日式庭園石燈籠（夜間自動點亮暖橘燈火）
  if (lanterns.length > 0) {
    const stoneMat = makeMat(dark ? '#89929E' : '#B5B0A4', { roughness: 0.86 });
    const glowMat = makeMat('#FFE2A6', {
      emissive: '#FFAE42',
      emissiveIntensity: dark ? 1.75 : 0.22,
      roughness: 0.25,
    });
    const postGeo = new THREE.CylinderGeometry(0.28, 0.42, 2.3, 6);
    const boxGeo = new THREE.BoxGeometry(0.72, 0.72, 0.72);
    const capGeo = new THREE.ConeGeometry(0.88, 0.62, 6);

    const n = lanterns.length;
    const posts = new THREE.InstancedMesh(postGeo, stoneMat, n);
    const boxes = new THREE.InstancedMesh(boxGeo, glowMat, n);
    const caps = new THREE.InstancedMesh(capGeo, stoneMat, n);

    lanterns.forEach((l, idx) => {
      const pos = toLocalMeters(l.lat, l.lng, 0);
      const s = l.scale || 1;
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(s, s, s);

      dummy.position.set(pos.x, 1.15 * s, pos.z);
      dummy.updateMatrix();
      posts.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(pos.x, 2.6 * s, pos.z);
      dummy.updateMatrix();
      boxes.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(pos.x, 3.22 * s, pos.z);
      dummy.updateMatrix();
      caps.setMatrixAt(idx, dummy.matrix);
    });

    posts.instanceMatrix.needsUpdate = true;
    boxes.instanceMatrix.needsUpdate = true;
    caps.instanceMatrix.needsUpdate = true;
    group.add(posts, boxes, caps);
  }

  // 4. 庭園景石（庭石造景）
  if (rocks.length > 0) {
    const rockGeo = new THREE.DodecahedronGeometry(1.35, 0);
    const rockMat = makeMat(dark ? '#6E7784' : '#949699', { roughness: 0.94 });
    const mesh = new THREE.InstancedMesh(rockGeo, rockMat, rocks.length);
    rocks.forEach((r, idx) => {
      const pos = toLocalMeters(r.lat, r.lng, 0);
      const s = r.scale || 1;
      dummy.position.set(pos.x, 0.65 * s, pos.z);
      dummy.rotation.set(0.15, r.rot || 0, 0.1);
      dummy.scale.set(s * 1.3, s * 0.75, s * 1.05);
      dummy.updateMatrix();
      mesh.setMatrixAt(idx, dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    group.add(mesh);
  }

  // 5. 修剪玉造り灌木叢
  if (shrubs.length > 0) {
    const shrubGeo = new THREE.SphereGeometry(1.7, 8, 6);
    const shrubMat = makeMat(dark ? '#2B7A50' : '#4FA34E', { roughness: 0.85 });
    const mesh = new THREE.InstancedMesh(shrubGeo, shrubMat, shrubs.length);
    shrubs.forEach((sh, idx) => {
      const pos = toLocalMeters(sh.lat, sh.lng, 0);
      const s = sh.scale || 1;
      dummy.position.set(pos.x, 0.9 * s, pos.z);
      dummy.rotation.set(0, idx * 0.5, 0);
      dummy.scale.set(s * 1.25, s * 0.68, s * 1.1);
      dummy.updateMatrix();
      mesh.setMatrixAt(idx, dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    group.add(mesh);
  }

  // 6. 主要馬路街燈（夜間點亮溫馨街景路燈）
  if (streetlamps.length > 0) {
    const poleGeo = new THREE.CylinderGeometry(0.1, 0.14, 5.4, 5);
    const bulbGeo = new THREE.SphereGeometry(0.32, 6, 6);
    const poleMat = makeMat(dark ? '#5D6878' : '#6A727C', { roughness: 0.5, metalness: 0.45 });
    const bulbMat = makeMat('#FFF0C8', {
      emissive: '#FFC766',
      emissiveIntensity: dark ? 1.8 : 0.1,
      roughness: 0.2,
    });
    const n = streetlamps.length;
    const poles = new THREE.InstancedMesh(poleGeo, poleMat, n);
    const bulbs = new THREE.InstancedMesh(bulbGeo, bulbMat, n);

    streetlamps.forEach((sl, idx) => {
      const pos = toLocalMeters(sl.lat, sl.lng, 0);
      dummy.rotation.set(0, sl.yaw || 0, 0);
      dummy.scale.set(1, 1, 1);

      dummy.position.set(pos.x, 2.7, pos.z);
      dummy.updateMatrix();
      poles.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(pos.x, 5.55, pos.z);
      dummy.updateMatrix();
      bulbs.setMatrixAt(idx, dummy.matrix);
    });
    poles.instanceMatrix.needsUpdate = true;
    bulbs.instanceMatrix.needsUpdate = true;
    group.add(poles, bulbs);
  }

  return group;
}

/**
 * 統一模型分派入口
 */
export function buildSemanticFeatureMesh(feat, toLocalMeters, dark) {
  if (!feat) return null;
  if (feat.kind === 'castle_wall') return buildCastleWallMesh(feat, toLocalMeters, dark);
  if (feat.kind === 'bridge') return buildBridgeMesh(feat, toLocalMeters, dark);
  if (feat.kind === 'landmark_building') return buildLandmarkBuildingMesh(feat, toLocalMeters, dark);

  const pos = toLocalMeters(feat.lat, feat.lng, 0);
  let mesh = null;
  switch (feat.kind) {
    case 'gassho':
      mesh = buildGasshoMesh(feat, dark);
      break;
    case 'torii':
      mesh = buildToriiMesh(feat, dark);
      break;
    case 'torii_avenue':
      mesh = buildToriiAvenueMesh(feat, dark);
      break;
    case 'shrine':
      mesh = buildShrineMesh(feat, dark);
      break;
    case 'kiyomizu_stage':
      mesh = buildKiyomizuStageMesh(feat, dark);
      break;
    case 'kinkaku':
      mesh = buildKinkakuMesh(feat, dark);
      break;
    case 'phoenix_hall':
      mesh = buildPhoenixHallMesh(feat, dark);
      break;
    case 'daibutsuden':
      mesh = buildDaibutsudenMesh(feat, dark);
      break;
    case 'temple':
      mesh = buildTempleMesh(feat, dark);
      break;
    case 'pagoda':
      mesh = buildPagodaMesh(feat, dark);
      break;
    case 'castle':
      mesh = buildCastleKeepMesh(feat, dark);
      break;
    case 'tsuzumi_mon':
      mesh = buildTsuzumiMonMesh(feat, dark);
      break;
    case 'kyoto_tower':
      mesh = buildKyotoTowerMesh(feat, dark);
      break;
    case 'machiya':
      mesh = buildMachiyaMesh(feat, dark);
      break;
    case 'round_museum':
      mesh = buildRoundMuseumMesh(feat, dark);
      break;
    case 'civic_dome':
      mesh = buildCivicDomeMesh(feat, dark);
      break;
    case 'garden_pavilion':
      mesh = buildGardenPavilionMesh(feat, dark);
      break;
    default:
      return null;
  }

  if (mesh) {
    mesh.position.set(pos.x, 0, pos.z);
    if (Number.isFinite(feat.angleRad)) {
      mesh.rotation.y = feat.angleRad;
    }
  }
  return mesh;
}
