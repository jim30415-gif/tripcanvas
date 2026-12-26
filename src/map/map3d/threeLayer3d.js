import * as THREE from 'three';

/**
 * 計算空中 3D 弧線的幾何規格（純函式，方便單元測試與精確計算航線頂點高度與方向切線）
 * 座標採用 Three.js 本地公尺空間：x = 東、y = 高度（上）、z = 南
 */
export function computeAerialArcSpec(startMeters, endMeters, options = {}) {
  const dx = endMeters.x - startMeters.x;
  const dz = endMeters.z - startMeters.z;
  const horizontalDist = Math.hypot(dx, dz);

  const startY = Number.isFinite(options.startHeightMeters) ? options.startHeightMeters : 22;
  const endY = Number.isFinite(options.endHeightMeters) ? options.endHeightMeters : 22;

  // 依水平距離平滑調整弧頂高度：短距離優雅越過建築物屋頂，長距離拉出有氣勢的空中航線弧度
  const dynamicLift = Math.min(580, Math.max(26, horizontalDist * 0.24));
  const apexY = Math.max(startY, endY) + dynamicLift;

  const p0 = { x: startMeters.x, y: startY, z: startMeters.z };
  const p1 = {
    x: startMeters.x + dx * 0.28,
    y: startY + dynamicLift * 0.86,
    z: startMeters.z + dz * 0.28,
  };
  const p2 = {
    x: startMeters.x + dx * 0.72,
    y: endY + dynamicLift * 0.86,
    z: startMeters.z + dz * 0.72,
  };
  const p3 = { x: endMeters.x, y: endY, z: endMeters.z };

  // 三次貝茲曲線在 t=0.5 的精確中點與方向切向量
  const apex = {
    x: 0.125 * p0.x + 0.375 * p1.x + 0.375 * p2.x + 0.125 * p3.x,
    y: 0.125 * p0.y + 0.375 * p1.y + 0.375 * p2.y + 0.125 * p3.y,
    z: 0.125 * p0.z + 0.375 * p1.z + 0.375 * p2.z + 0.125 * p3.z,
  };

  const tanLen = Math.max(1e-6, horizontalDist);
  const directionUnit = {
    x: dx / tanLen,
    y: 0,
    z: dz / tanLen,
  };

  return {
    horizontalDist,
    startHeightMeters: startY,
    endHeightMeters: endY,
    apexHeightMeters: apex.y,
    controlPoints: [p0, p1, p2, p3],
    apex,
    directionUnit,
  };
}

function prefersReducedMotion() {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function disposeObject3D(root) {
  if (!root) return;
  root.traverse((child) => {
    if (child.geometry && typeof child.geometry.dispose === 'function') {
      child.geometry.dispose();
    }
    if (child.material) {
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      mats.forEach((m) => {
        if (m && typeof m.dispose === 'function') m.dispose();
      });
    }
  });
}

function makeMat(hex, opts = {}) {
  return new THREE.MeshStandardMaterial({
    color: new THREE.Color(hex),
    roughness: opts.roughness ?? 0.72,
    metalness: opts.metalness ?? 0.08,
    emissive: opts.emissive ? new THREE.Color(opts.emissive) : new THREE.Color(0x000000),
    emissiveIntensity: opts.emissiveIntensity ?? 0,
    transparent: Boolean(opts.transparent),
    opacity: opts.opacity ?? 1,
    side: opts.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
  });
}

/**
 * 1. 鳥居（明神鳥居造型：微傾朱紅柱＋石基＋貫＋黑帽反翹笠木＋額束）
 */
function buildToriiMesh(feature, dark) {
  const group = new THREE.Group();
  const h = Math.max(4.5, Math.min(18, feature.height || 7.8));
  const w = Math.max(4.5, Math.min(16, feature.width || h * 0.96));
  const pillarR = Math.max(0.24, h * 0.048);

  const vermilion = makeMat(feature.primaryColor || '#D63B2F', {
    roughness: 0.48,
    emissive: dark ? '#5A1610' : '#000000',
    emissiveIntensity: dark ? 0.32 : 0,
  });
  const capMat = makeMat('#242A32', { roughness: 0.65 });
  const stoneMat = makeMat('#4A5058', { roughness: 0.88 });
  const goldMat = makeMat('#D9AF4A', { roughness: 0.35, metalness: 0.45 });

  const spanHalf = w * 0.34;
  [-1, 1].forEach((side) => {
    const base = new THREE.Mesh(new THREE.CylinderGeometry(pillarR * 1.25, pillarR * 1.5, h * 0.14, 10), stoneMat);
    base.position.set(side * spanHalf, h * 0.07, 0);
    group.add(base);

    const pillar = new THREE.Mesh(new THREE.CylinderGeometry(pillarR * 0.88, pillarR * 1.06, h * 0.88, 10), vermilion);
    pillar.position.set(side * spanHalf * 0.96, h * 0.52, 0);
    pillar.rotation.z = side * 0.04;
    group.add(pillar);
  });

  // 下橫樑（貫）
  const nuki = new THREE.Mesh(new THREE.BoxGeometry(w * 0.94, pillarR * 1.15, pillarR * 0.9), vermilion);
  nuki.position.set(0, h * 0.74, 0);
  group.add(nuki);

  // 上橫樑（島木）＋ 黑色微翹笠木
  const shimaki = new THREE.Mesh(new THREE.BoxGeometry(w * 1.12, pillarR * 1.35, pillarR * 1.4), vermilion);
  shimaki.position.set(0, h * 0.92, 0);
  group.add(shimaki);

  const kasagi = new THREE.Mesh(new THREE.BoxGeometry(w * 1.22, pillarR * 0.85, pillarR * 1.75), capMat);
  kasagi.position.set(0, h * 0.99, 0);
  group.add(kasagi);

  // 兩端微翹尾翼
  [-1, 1].forEach((side) => {
    const tip = new THREE.Mesh(new THREE.BoxGeometry(w * 0.16, pillarR * 0.7, pillarR * 1.65), capMat);
    tip.position.set(side * w * 0.58, h * 1.025, 0);
    tip.rotation.z = side * 0.22;
    group.add(tip);
  });

  // 中央額束牌匾
  const tablet = new THREE.Mesh(new THREE.BoxGeometry(pillarR * 1.7, h * 0.18, pillarR * 1.2), capMat);
  tablet.position.set(0, h * 0.83, 0);
  group.add(tablet);

  const plaque = new THREE.Mesh(new THREE.BoxGeometry(pillarR * 1.1, h * 0.12, pillarR * 1.3), goldMat);
  plaque.position.set(0, h * 0.83, 0);
  group.add(plaque);

  return group;
}

/**
 * 2. 神社社殿（低矮檜木＋白壁＋入母屋銅綠／深瓦飛簷＋金飾鰹木＋入口小鳥居，絕不成公寓大樓）
 */
function buildShrineMesh(feature, dark) {
  const group = new THREE.Group();
  const w = Math.max(8, Math.min(28, feature.width || 13));
  const d = Math.max(6.5, Math.min(22, feature.depth || 9.5));
  const h = Math.max(5.5, Math.min(12.5, feature.height || 7.8));

  const stoneMat = makeMat('#8E939A', { roughness: 0.9 });
  const timberMat = makeMat('#B57947', { roughness: 0.72 });
  const plasterMat = makeMat('#F5EFE4', { roughness: 0.82 });
  const roofMat = makeMat(feature.roofColor || '#335B50', { roughness: 0.58, metalness: 0.18 });
  const goldMat = makeMat('#D9B14C', {
    roughness: 0.3,
    metalness: 0.6,
    emissive: dark ? '#634A14' : '#000000',
    emissiveIntensity: dark ? 0.35 : 0,
  });

  // 石造基壇
  const plinthH = h * 0.16;
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(w * 1.04, plinthH, d * 1.06), stoneMat);
  plinth.position.y = plinthH / 2;
  group.add(plinth);

  // 社殿主體（低矮白壁與木柱廊）
  const bodyH = h * 0.42;
  const body = new THREE.Mesh(new THREE.BoxGeometry(w * 0.84, bodyH, d * 0.78), plasterMat);
  body.position.y = plinthH + bodyH / 2;
  group.add(body);

  // 迴廊朱木／檜木緣側柱框
  const trim = new THREE.Mesh(new THREE.BoxGeometry(w * 0.9, bodyH * 0.22, d * 0.86), timberMat);
  trim.position.y = plinthH + bodyH * 0.14;
  group.add(trim);

  // 飛簷四坡大屋頂（Pyramid / Hip）
  const roofH = h * 0.46;
  const roof = new THREE.Mesh(new THREE.ConeGeometry(1, roofH, 4), roofMat);
  roof.rotation.y = Math.PI / 4;
  roof.scale.set(w * 0.84, 1, d * 0.86);
  roof.position.y = plinthH + bodyH + roofH * 0.46;
  group.add(roof);

  // 大棟屋脊與金色鰹木
  const ridge = new THREE.Mesh(new THREE.BoxGeometry(w * 0.62, h * 0.08, d * 0.1), goldMat);
  ridge.position.y = plinthH + bodyH + roofH * 0.92;
  group.add(ridge);

  for (let i = -2; i <= 2; i++) {
    const katsuogi = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, d * 0.22, 8), goldMat);
    katsuogi.rotation.x = Math.PI / 2;
    katsuogi.position.set(i * w * 0.11, plinthH + bodyH + roofH * 0.99, 0);
    group.add(katsuogi);
  }

  // 參道入口小鳥居（即時辨識神社語意）
  const frontTorii = buildToriiMesh(
    { height: Math.min(7.5, h * 0.78), width: Math.min(7.2, w * 0.56), primaryColor: feature.primaryColor || '#D63B2F' },
    dark
  );
  frontTorii.position.set(0, 0, d * 0.78);
  group.add(frontTorii);

  return group;
}

/**
 * 3. 寺廟本堂（雙層飛簷深色瓦頂＋深褐木構＋白壁）
 */
function buildTempleMesh(feature, dark) {
  const group = new THREE.Group();
  const w = Math.max(10, Math.min(34, feature.width || 16));
  const d = Math.max(8, Math.min(26, feature.depth || 12));
  const h = Math.max(7, Math.min(18, feature.height || 10.5));

  const stoneMat = makeMat('#82878E', { roughness: 0.9 });
  const woodMat = makeMat(feature.primaryColor || '#7E4A32', { roughness: 0.72 });
  const wallMat = makeMat('#EFE7DA', { roughness: 0.84 });
  const roofMat = makeMat(feature.roofColor || '#363D47', {
    roughness: 0.62,
    emissive: dark ? '#161C24' : '#000000',
    emissiveIntensity: dark ? 0.22 : 0,
  });
  const ridgeMat = makeMat('#C8B48A', { roughness: 0.45 });

  const baseH = h * 0.14;
  const base = new THREE.Mesh(new THREE.BoxGeometry(w * 1.05, baseH, d * 1.05), stoneMat);
  base.position.y = baseH / 2;
  group.add(base);

  const lowerH = h * 0.34;
  const lowerBody = new THREE.Mesh(new THREE.BoxGeometry(w * 0.84, lowerH, d * 0.8), wallMat);
  lowerBody.position.y = baseH + lowerH / 2;
  group.add(lowerBody);

  const colonnade = new THREE.Mesh(new THREE.BoxGeometry(w * 0.9, lowerH * 0.3, d * 0.86), woodMat);
  colonnade.position.y = baseH + lowerH * 0.75;
  group.add(colonnade);

  // 下層重簷
  const lowerRoofH = h * 0.22;
  const lowerRoof = new THREE.Mesh(new THREE.ConeGeometry(1, lowerRoofH, 4), roofMat);
  lowerRoof.rotation.y = Math.PI / 4;
  lowerRoof.scale.set(w * 0.88, 1, d * 0.88);
  lowerRoof.position.y = baseH + lowerH + lowerRoofH * 0.4;
  group.add(lowerRoof);

  // 上層重閣與大瓦頂
  const upperH = h * 0.16;
  const upperBody = new THREE.Mesh(new THREE.BoxGeometry(w * 0.58, upperH, d * 0.54), woodMat);
  upperBody.position.y = baseH + lowerH + lowerRoofH * 0.55 + upperH / 2;
  group.add(upperBody);

  const upperRoofH = h * 0.34;
  const upperRoof = new THREE.Mesh(new THREE.ConeGeometry(1, upperRoofH, 4), roofMat);
  upperRoof.rotation.y = Math.PI / 4;
  upperRoof.scale.set(w * 0.66, 1, d * 0.64);
  upperRoof.position.y = baseH + lowerH + lowerRoofH * 0.55 + upperH + upperRoofH * 0.45;
  group.add(upperRoof);

  const ridge = new THREE.Mesh(new THREE.BoxGeometry(w * 0.45, h * 0.06, d * 0.09), ridgeMat);
  ridge.position.y = baseH + lowerH + lowerRoofH * 0.55 + upperH + upperRoofH * 0.9;
  group.add(ridge);

  return group;
}

/**
 * 4. 五重塔（逐層收窄的朱紅塔身＋五層深瓦飛簷＋金銅相輪塔尖）
 */
function buildPagodaMesh(feature, dark) {
  const group = new THREE.Group();
  const h = Math.max(16, Math.min(50, feature.height || 26));
  const baseW = Math.max(6.5, Math.min(15, feature.width || 9));
  const tiers = 5;
  const tierH = (h * 0.78) / tiers;

  const stoneMat = makeMat('#80858D', { roughness: 0.9 });
  const bodyMat = makeMat(feature.primaryColor || '#B83C2E', { roughness: 0.58 });
  const roofMat = makeMat(feature.roofColor || '#38404A', { roughness: 0.6 });
  const spireMat = makeMat('#D9B24C', {
    roughness: 0.3,
    metalness: 0.65,
    emissive: dark ? '#6E551A' : '#000000',
    emissiveIntensity: dark ? 0.35 : 0,
  });

  const plinth = new THREE.Mesh(new THREE.BoxGeometry(baseW * 1.15, h * 0.08, baseW * 1.15), stoneMat);
  plinth.position.y = h * 0.04;
  group.add(plinth);

  let y = h * 0.08;
  for (let i = 0; i < tiers; i++) {
    const scale = 1 - i * 0.12;
    const w = baseW * scale;
    const wallH = tierH * 0.54;
    const roofH = tierH * 0.56;

    const wall = new THREE.Mesh(new THREE.BoxGeometry(w * 0.64, wallH, w * 0.64), bodyMat);
    wall.position.y = y + wallH / 2;
    group.add(wall);

    const roof = new THREE.Mesh(new THREE.ConeGeometry(1, roofH, 4), roofMat);
    roof.rotation.y = Math.PI / 4;
    roof.scale.set(w * 0.82, 1, w * 0.82);
    roof.position.y = y + wallH + roofH * 0.42;
    group.add(roof);

    y += tierH;
  }

  const spireH = h * 0.18;
  const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.34, spireH, 8), spireMat);
  spire.position.y = y + spireH / 2;
  group.add(spire);

  return group;
}

/**
 * 5. 城牆／石垣（真實梯形斜坡花崗岩石牆＋頂部白壁瓦簷女牆，沿 OSM 折線延展，絕非公寓方塊）
 */
function buildCastleWallMesh(feature, toLocalMeters, dark) {
  const group = new THREE.Group();
  const h = Math.max(4.5, Math.min(16, feature.height || 7.2));
  const stoneH = h * 0.72;
  const parapetH = h * 0.28;
  const bottomHalfW = Math.max(2.6, h * 0.42);
  const topHalfW = Math.max(1.4, bottomHalfW * 0.58);

  const stoneMat = makeMat(feature.primaryColor || '#7E838A', { roughness: 0.92 });
  const plasterMat = makeMat('#F3EFE6', { roughness: 0.8 });
  const tileMat = makeMat(feature.roofColor || '#3D444E', {
    roughness: 0.62,
    emissive: dark ? '#161C24' : '#000000',
    emissiveIntensity: dark ? 0.2 : 0,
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

    // 梯形斜坡石垣截面（沿 X 軸伸展）
    const trapShape = new THREE.Shape();
    trapShape.moveTo(-bottomHalfW, 0);
    trapShape.lineTo(bottomHalfW, 0);
    trapShape.lineTo(topHalfW, stoneH);
    trapShape.lineTo(-topHalfW, stoneH);
    trapShape.closePath();

    const wallGeo = new THREE.ExtrudeGeometry(trapShape, {
      depth: segLen + 0.8,
      bevelEnabled: false,
    });
    // ExtrudeGeometry 預設沿 +Z 擠出；轉至沿 X 軸居中
    wallGeo.translate(0, 0, -(segLen + 0.8) / 2);
    wallGeo.rotateY(Math.PI / 2);
    const stoneMesh = new THREE.Mesh(wallGeo, stoneMat);
    segGroup.add(stoneMesh);

    // 頂部白壁女牆（狹間白壁）
    const parapet = new THREE.Mesh(new THREE.BoxGeometry(segLen + 0.4, parapetH, topHalfW * 1.18), plasterMat);
    parapet.position.y = stoneH + parapetH / 2;
    segGroup.add(parapet);

    // 女牆深瓦屋頂帽
    const coping = new THREE.Mesh(new THREE.BoxGeometry(segLen + 0.6, Math.max(0.55, parapetH * 0.34), topHalfW * 1.5), tileMat);
    coping.position.y = stoneH + parapetH + Math.max(0.28, parapetH * 0.17);
    segGroup.add(coping);

    group.add(segGroup);
  }

  return group;
}

/**
 * 6. 城堡／天守閣（厚實斜坡石垣基座＋多層白壁漆喰＋重疊飛簷深瓦屋頂＋金鯱脊飾）
 */
function buildCastleKeepMesh(feature, dark) {
  const group = new THREE.Group();
  const w = Math.max(14, Math.min(34, feature.width || 20));
  const d = Math.max(14, Math.min(34, feature.depth || 20));
  const h = Math.max(16, Math.min(44, feature.height || 26));

  const stoneMat = makeMat('#7B8088', { roughness: 0.92 });
  const plasterMat = makeMat(feature.primaryColor || '#F6F3EC', { roughness: 0.78 });
  const roofMat = makeMat(feature.roofColor || '#33404D', { roughness: 0.58 });
  const goldMat = makeMat('#E0B64B', {
    roughness: 0.28,
    metalness: 0.65,
    emissive: dark ? '#705514' : '#000000',
    emissiveIntensity: dark ? 0.4 : 0,
  });

  // 1. 高聳斜坡石垣基台
  const baseH = h * 0.32;
  const ishigaki = new THREE.Mesh(new THREE.CylinderGeometry(0.76, 1.0, baseH, 4), stoneMat);
  ishigaki.rotation.y = Math.PI / 4;
  ishigaki.scale.set(w * 0.78, 1, d * 0.78);
  ishigaki.position.y = baseH / 2;
  group.add(ishigaki);

  // 2. 三層遞縮天守閣樓＋深色大瓦飛簷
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
    group.add(wall);

    const roof = new THREE.Mesh(new THREE.ConeGeometry(1, roofH, 4), roofMat);
    roof.rotation.y = Math.PI / 4;
    roof.scale.set(tw * 0.92, 1, td * 0.92);
    roof.position.y = curY + wallH + roofH * 0.46;
    group.add(roof);

    curY += wallH + roofH * 0.58;
  });

  // 3. 屋脊與一對金色鯱鉾
  const ridge = new THREE.Mesh(new THREE.BoxGeometry(w * 0.28, h * 0.04, d * 0.07), goldMat);
  ridge.position.y = curY + h * 0.04;
  group.add(ridge);

  [-1, 1].forEach((side) => {
    const shachi = new THREE.Mesh(new THREE.ConeGeometry(0.45, h * 0.08, 6), goldMat);
    shachi.position.set(side * w * 0.13, curY + h * 0.08, 0);
    group.add(shachi);
  });

  return group;
}

/**
 * 7. 橋樑（微拱立體橋面＋橋墩／拱肋＋雙側護欄與朱紅擬寶珠欄柱，絕非貼地色線）
 */
function buildBridgeMesh(feature, toLocalMeters, dark) {
  const group = new THREE.Group();
  const rawCoords = Array.isArray(feature.coords) && feature.coords.length >= 2 ? feature.coords : [];
  if (rawCoords.length < 2) return group;

  const pts = rawCoords.map(([la, ln]) => toLocalMeters(la, ln, 0));
  let totalLen = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    totalLen += Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].z - pts[i].z);
  }
  if (totalLen < 4) return group;

  const deckW = Math.max(3.8, Math.min(14, feature.deckWidth || 7.4));
  const crownH = Math.min(5.2, Math.max(2.2, totalLen * 0.065));
  const isRed = Boolean(feature.isHistoricRed);

  const deckMat = makeMat(isRed ? '#BFA98E' : '#C9C4BA', { roughness: 0.78 });
  const railMat = makeMat(feature.primaryColor || (isRed ? '#CF3A2C' : '#8E97A3'), {
    roughness: 0.48,
    emissive: dark && isRed ? '#5B140E' : '#000000',
    emissiveIntensity: dark && isRed ? 0.35 : 0,
  });
  const pierMat = makeMat('#6F757D', { roughness: 0.88 });
  const goldMat = makeMat('#D9B14C', { roughness: 0.32, metalness: 0.55 });

  // 沿橋樑全段細分取樣，產生平滑微拱橋面與雙側欄杆
  const segCount = Math.min(20, Math.max(6, Math.round(totalLen / 8)));
  const sampled = [];
  let accum = 0;
  const cumLengths = [0];
  for (let i = 0; i < pts.length - 1; i++) {
    accum += Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].z - pts[i].z);
    cumLengths.push(accum);
  }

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
    const archY = 1.4 + Math.sin(t * Math.PI) * crownH;
    sampled.push({ x, y: archY, z, t });
  }

  for (let i = 0; i < sampled.length - 1; i++) {
    const a = sampled[i];
    const b = sampled[i + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dz = b.z - a.z;
    const horiz = Math.hypot(dx, dz);
    const len = Math.hypot(horiz, dy);
    if (len < 0.4) continue;

    const spanGroup = new THREE.Group();
    spanGroup.position.set((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
    spanGroup.rotation.y = Math.atan2(-dz, dx);
    spanGroup.rotation.z = Math.atan2(dy, horiz);

    // 橋面主體與側梁
    const deck = new THREE.Mesh(new THREE.BoxGeometry(len + 0.35, 0.72, deckW), deckMat);
    spanGroup.add(deck);

    const beam = new THREE.Mesh(new THREE.BoxGeometry(len + 0.35, 0.9, deckW * 0.92), railMat);
    beam.position.y = -0.68;
    spanGroup.add(beam);

    // 左右兩側護欄
    [-1, 1].forEach((side) => {
      const topRail = new THREE.Mesh(new THREE.BoxGeometry(len + 0.3, 0.28, 0.32), railMat);
      topRail.position.set(0, 1.32, side * (deckW / 2 - 0.22));
      spanGroup.add(topRail);

      const midRail = new THREE.Mesh(new THREE.BoxGeometry(len + 0.25, 0.18, 0.22), railMat);
      midRail.position.set(0, 0.74, side * (deckW / 2 - 0.22));
      spanGroup.add(midRail);
    });

    group.add(spanGroup);

    // 每隔兩段架設橋墩與欄杆立柱（若為傳統朱紅橋加上金色擬寶珠）
    if (i % 2 === 0 || i === sampled.length - 2) {
      const yaw = Math.atan2(-dz, dx);
      const nx = Math.sin(yaw);
      const nz = Math.cos(yaw);

      if (i > 0 && i < sampled.length - 1) {
        const pierH = Math.max(2, a.y + 1.5);
        const pier = new THREE.Mesh(new THREE.BoxGeometry(1.1, pierH, deckW * 0.72), pierMat);
        pier.position.set(a.x, a.y - pierH / 2 - 0.3, a.z);
        pier.rotation.y = yaw;
        group.add(pier);
      }

      [-1, 1].forEach((side) => {
        const postX = a.x + nx * side * (deckW / 2 - 0.22);
        const postZ = a.z + nz * side * (deckW / 2 - 0.22);
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.36, 1.65, 0.36), railMat);
        post.position.set(postX, a.y + 0.85, postZ);
        group.add(post);
        if (isRed) {
          const cap = new THREE.Mesh(new THREE.SphereGeometry(0.24, 8, 6), goldMat);
          cap.position.set(postX, a.y + 1.78, postZ);
          group.add(cap);
        }
      });
    }
  }

  return group;
}

/**
 * 8. 具標誌性建築色彩或真實屋頂造型的地標建築（依實際多邊形底圖擠出＋山牆／四坡／穹頂屋頂）
 */
function buildLandmarkBuildingMesh(feature, toLocalMeters, dark) {
  const group = new THREE.Group();
  const coords = Array.isArray(feature.coords) ? feature.coords : [];
  if (coords.length < 3) return group;

  const center = toLocalMeters(feature.lat, feature.lng, 0);
  const localPts = coords.map(([la, ln]) => {
    const p = toLocalMeters(la, ln, 0);
    return new THREE.Vector2(p.x - center.x, -(p.z - center.z));
  });

  // 移除首尾重複點避免 ExtrudeGeometry 退化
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
    // Shape 在 XY 平面，沿 +Z 擠出 → rotateX(-PI/2) 後：Shape X→+X、Shape Y→-Z（北）、Extrude Z→+Y（上）
    bodyGeo.rotateX(-Math.PI / 2);
    const bodyMesh = new THREE.Mesh(bodyGeo, wallMat);
    group.add(bodyMesh);
  } catch {
    const fallbackBox = new THREE.Mesh(
      new THREE.BoxGeometry(feature.width || 12, wallH, feature.depth || 10),
      wallMat
    );
    fallbackBox.position.y = wallH / 2;
    group.add(fallbackBox);
  }

  // 真實 3D 屋頂（穹頂、金字塔頂、四坡頂、山牆頂）
  if (hasPitchedRoof) {
    const roofMat = makeMat(feature.roofColor || '#6B4D42', { roughness: 0.62 });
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
    } else if (feature.roofShape === 'pyramidal') {
      roofMesh = new THREE.Mesh(new THREE.ConeGeometry(1, roofH, 4), roofMat);
      roofMesh.rotation.y = (feature.angleRad || 0) + Math.PI / 4;
      roofMesh.scale.set(rw * 0.72, 1, rd * 0.72);
      roofMesh.position.y = wallH + roofH / 2;
    } else {
      // gabled / hipped：三角柱山牆屋頂
      const prism = new THREE.ConeGeometry(1, roofH, 4);
      roofMesh = new THREE.Mesh(prism, roofMat);
      roofMesh.rotation.y = (feature.angleRad || 0) + Math.PI / 4;
      roofMesh.scale.set(rw * 0.74, 1, rd * 0.74);
      roofMesh.position.y = wallH + roofH / 2;
    }

    if (roofMesh) {
      group.add(roofMesh);
    }
  }

  group.position.set(center.x, 0, center.z);
  return group;
}

/**
 * 9. 公園與行道樹 3D 綠意樹冠（單一 InstancedMesh 高效能繪製，零掉幀）
 */
function buildTreesInstancedGroup(treeFeatures, toLocalMeters, dark) {
  const group = new THREE.Group();
  if (!treeFeatures.length) return group;

  const trunkGeo = new THREE.CylinderGeometry(0.24, 0.36, 2.8, 6);
  const crownGeo = new THREE.DodecahedronGeometry(2.3, 0);
  const trunkMat = makeMat(dark ? '#4B3A2E' : '#6F4E37', { roughness: 0.9 });
  const crownMat = makeMat(dark ? '#2E7D54' : '#58A852', {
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
 * 建立 MapLibre GL JS v6 CustomLayerInterface（renderingMode: '3d'）
 * 共享深度緩衝區，同框繪製「語意 3D 地標建築」與「空中指向性流動弧線」
 */
export function createTrip3DCustomLayer({ maplibregl, initialCenter = [139.767, 35.681], dark = false }) {
  let map = null;
  let renderer = null;
  let scene = null;
  let camera = null;
  let ambientLight = null;
  let dirLight = null;
  let hemiLight = null;

  let originLng = initialCenter[0];
  let originLat = initialCenter[1];
  let originMerc = maplibregl.MercatorCoordinate.fromLngLat([originLng, originLat], 0);
  let meterScale = originMerc.meterInMercatorCoordinateUnits();

  const modelTransform = new THREE.Matrix4();
  const rotX = new THREE.Matrix4().makeRotationAxis(new THREE.Vector3(1, 0, 0), Math.PI / 2);

  function rebuildOrigin(lng, lat) {
    originLng = lng;
    originLat = lat;
    originMerc = maplibregl.MercatorCoordinate.fromLngLat([originLng, originLat], 0);
    meterScale = originMerc.meterInMercatorCoordinateUnits();
    modelTransform
      .makeTranslation(originMerc.x, originMerc.y, originMerc.z)
      .scale(new THREE.Vector3(meterScale, -meterScale, meterScale))
      .multiply(rotX);
  }
  rebuildOrigin(originLng, originLat);

  function toLocalMeters(lat, lng, altMeters = 0) {
    const m = maplibregl.MercatorCoordinate.fromLngLat([lng, lat], altMeters);
    return {
      x: (m.x - originMerc.x) / meterScale,
      y: altMeters,
      z: (m.y - originMerc.y) / meterScale,
    };
  }

  let isDark = Boolean(dark);
  let landmarksGroup = null;
  let arcsGroup = null;
  let currentFeatures = [];
  let currentRouteSegments = [];
  let animatedArcItems = [];
  let isDisposed = false;
  const startTimeMs = performance.now();

  function applyLightingTheme() {
    if (!ambientLight || !dirLight || !hemiLight) return;
    if (isDark) {
      ambientLight.color.set('#9DBBE8');
      ambientLight.intensity = 0.78;
      dirLight.color.set('#D2E4FF');
      dirLight.intensity = 0.85;
      hemiLight.color.set('#6E9BD4');
      hemiLight.groundColor.set('#18212E');
      hemiLight.intensity = 0.55;
    } else {
      ambientLight.color.set('#FFF9F0');
      ambientLight.intensity = 0.78;
      dirLight.color.set('#FFF2DB');
      dirLight.intensity = 1.05;
      hemiLight.color.set('#CBE4FF');
      hemiLight.groundColor.set('#7C6F5C');
      hemiLight.intensity = 0.52;
    }
  }

  function rebuildLandmarks() {
    if (!scene) return;
    if (landmarksGroup) {
      scene.remove(landmarksGroup);
      disposeObject3D(landmarksGroup);
      landmarksGroup = null;
    }
    landmarksGroup = new THREE.Group();

    const trees = [];
    for (const feat of currentFeatures) {
      if (!feat || !Number.isFinite(feat.lat) || !Number.isFinite(feat.lng)) continue;
      if (feat.kind === 'tree') {
        trees.push(feat);
        continue;
      }

      if (feat.kind === 'castle_wall') {
        const wallMesh = buildCastleWallMesh(feat, toLocalMeters, isDark);
        landmarksGroup.add(wallMesh);
        continue;
      }

      if (feat.kind === 'bridge') {
        const bridgeMesh = buildBridgeMesh(feat, toLocalMeters, isDark);
        landmarksGroup.add(bridgeMesh);
        continue;
      }

      if (feat.kind === 'landmark_building') {
        const bMesh = buildLandmarkBuildingMesh(feat, toLocalMeters, isDark);
        landmarksGroup.add(bMesh);
        continue;
      }

      const pos = toLocalMeters(feat.lat, feat.lng, 0);
      let mesh = null;
      if (feat.kind === 'torii') mesh = buildToriiMesh(feat, isDark);
      else if (feat.kind === 'shrine') mesh = buildShrineMesh(feat, isDark);
      else if (feat.kind === 'temple') mesh = buildTempleMesh(feat, isDark);
      else if (feat.kind === 'pagoda') mesh = buildPagodaMesh(feat, isDark);
      else if (feat.kind === 'castle') mesh = buildCastleKeepMesh(feat, isDark);

      if (mesh) {
        mesh.position.set(pos.x, 0, pos.z);
        if (Number.isFinite(feat.angleRad)) {
          mesh.rotation.y = feat.angleRad;
        }
        landmarksGroup.add(mesh);
      }
    }

    if (trees.length > 0) {
      landmarksGroup.add(buildTreesInstancedGroup(trees, toLocalMeters, isDark));
    }

    scene.add(landmarksGroup);
    map?.triggerRepaint?.();
  }

  function rebuildRouteArcs() {
    if (!scene) return;
    if (arcsGroup) {
      scene.remove(arcsGroup);
      disposeObject3D(arcsGroup);
      arcsGroup = null;
    }
    animatedArcItems = [];
    arcsGroup = new THREE.Group();

    const reducedMotion = prefersReducedMotion();
    const upAxis = new THREE.Vector3(0, 1, 0);

    for (const seg of currentRouteSegments) {
      if (!seg?.from || !seg?.to) continue;
      const startM = toLocalMeters(seg.from.lat, seg.from.lng, 0);
      const endM = toLocalMeters(seg.to.lat, seg.to.lng, 0);
      const spec = computeAerialArcSpec(startM, endM, {
        startHeightMeters: 20,
        endHeightMeters: 20,
      });
      if (spec.horizontalDist < 4) continue;

      const curve = new THREE.CubicBezierCurve3(
        new THREE.Vector3(spec.controlPoints[0].x, spec.controlPoints[0].y, spec.controlPoints[0].z),
        new THREE.Vector3(spec.controlPoints[1].x, spec.controlPoints[1].y, spec.controlPoints[1].z),
        new THREE.Vector3(spec.controlPoints[2].x, spec.controlPoints[2].y, spec.controlPoints[2].z),
        new THREE.Vector3(spec.controlPoints[3].x, spec.controlPoints[3].y, spec.controlPoints[3].z)
      );

      const baseColor = new THREE.Color(seg.color || '#A46C49');
      if (isDark) {
        baseColor.offsetHSL(0, 0.08, 0.14);
      }
      const isActive = seg.isActive !== false;
      const arcOpacity = isActive ? 0.94 : 0.52;
      const tubeRadius = Math.min(7.5, Math.max(1.5, spec.horizontalDist * 0.0042)) * (isActive ? 1.0 : 0.78);

      // 1. 地面投影輔助虛跡（讓空中弧線的高低起伏與起終點位置一眼清晰）
      const groundPts = [];
      for (let i = 0; i <= 24; i++) {
        const pt = curve.getPointAt(i / 24);
        groundPts.push(new THREE.Vector3(pt.x, 1.5, pt.z));
      }
      const groundCurve = new THREE.CatmullRomCurve3(groundPts);
      const groundTube = new THREE.Mesh(
        new THREE.TubeGeometry(groundCurve, 28, Math.max(0.8, tubeRadius * 0.45), 6, false),
        new THREE.MeshBasicMaterial({
          color: baseColor,
          transparent: true,
          opacity: isActive ? (isDark ? 0.28 : 0.22) : 0.12,
          depthWrite: false,
        })
      );
      arcsGroup.add(groundTube);

      // 2. 空中主發光弧線管體
      const tubeGeo = new THREE.TubeGeometry(curve, 52, tubeRadius, 10, false);
      const tubeMat = new THREE.MeshStandardMaterial({
        color: baseColor,
        emissive: baseColor,
        emissiveIntensity: isDark ? 0.58 : 0.28,
        roughness: 0.3,
        metalness: 0.1,
        transparent: true,
        opacity: arcOpacity,
      });
      arcsGroup.add(new THREE.Mesh(tubeGeo, tubeMat));

      // 外層柔和光暈管（呈現寶可夢／航線空中光軌質感）
      const haloGeo = new THREE.TubeGeometry(curve, 44, tubeRadius * 2.05, 8, false);
      const haloMat = new THREE.MeshBasicMaterial({
        color: baseColor,
        transparent: true,
        opacity: isActive ? (isDark ? 0.24 : 0.16) : 0.07,
        depthWrite: false,
      });
      arcsGroup.add(new THREE.Mesh(haloGeo, haloMat));

      // 3. 沿弧線方向前進的立體指向箭頭群（明確呈現「從 A 往 B 移動」的方向）
      const arrowCount = Math.min(6, Math.max(3, Math.round(spec.horizontalDist / 260) + 2));
      const arrowScale = Math.min(18, Math.max(4.4, tubeRadius * 3.1));
      const arrowGeo = new THREE.ConeGeometry(arrowScale * 0.58, arrowScale * 1.6, 4);
      const arrows = [];

      for (let k = 0; k < arrowCount; k++) {
        const arrowMat = new THREE.MeshStandardMaterial({
          color: '#FFFFFF',
          emissive: baseColor,
          emissiveIntensity: isDark ? 0.85 : 0.55,
          roughness: 0.2,
          metalness: 0.1,
          transparent: true,
          opacity: isActive ? 0.96 : 0.65,
        });
        const arrowMesh = new THREE.Mesh(arrowGeo, arrowMat);
        const phase = (k + 0.5) / arrowCount;

        // 預先放置於靜態位置（prefers-reduced-motion 時直接呈現清晰方向）
        const pt = curve.getPointAt(phase);
        const tan = curve.getTangentAt(phase).normalize();
        arrowMesh.position.copy(pt);
        arrowMesh.quaternion.setFromUnitVectors(upAxis, tan);
        arcsGroup.add(arrowMesh);
        arrows.push({ mesh: arrowMesh, phase });
      }

      // 4. 流動光球脈衝（強化方向動態感）
      let pulseOrb = null;
      if (!reducedMotion && isActive) {
        pulseOrb = new THREE.Mesh(
          new THREE.SphereGeometry(tubeRadius * 1.9, 10, 10),
          new THREE.MeshBasicMaterial({
            color: '#FFFDF7',
            transparent: true,
            opacity: 0.92,
          })
        );
        arcsGroup.add(pulseOrb);
      }

      animatedArcItems.push({
        curve,
        arrows,
        pulseOrb,
        speed: isActive ? 0.22 : 0.13,
        isActive,
        reducedMotion,
      });
    }

    scene.add(arcsGroup);
    map?.triggerRepaint?.();
  }

  const upVec = new THREE.Vector3(0, 1, 0);
  const tmpPt = new THREE.Vector3();
  const tmpTan = new THREE.Vector3();

  function tickArcAnimations(elapsedSec) {
    let needsNextFrame = false;
    for (const item of animatedArcItems) {
      if (item.reducedMotion) continue;
      needsNextFrame = true;
      for (const arrow of item.arrows) {
        const t = (arrow.phase + elapsedSec * item.speed) % 1;
        item.curve.getPointAt(t, tmpPt);
        item.curve.getTangentAt(t, tmpTan).normalize();
        arrow.mesh.position.copy(tmpPt);
        arrow.mesh.quaternion.setFromUnitVectors(upVec, tmpTan);

        // 靠近起終點柔和淡入淡出，避免瞬間閃現
        const edgeFade = Math.min(1, Math.min(t / 0.12, (1 - t) / 0.12));
        arrow.mesh.material.opacity = (item.isActive ? 0.96 : 0.6) * edgeFade;
      }

      if (item.pulseOrb) {
        const t = (elapsedSec * (item.speed * 1.35)) % 1;
        item.curve.getPointAt(t, tmpPt);
        item.pulseOrb.position.copy(tmpPt);
        const edgeFade = Math.min(1, Math.min(t / 0.1, (1 - t) / 0.1));
        item.pulseOrb.material.opacity = 0.9 * edgeFade;
      }
    }
    return needsNextFrame;
  }

  let animTimerId = null;

  function stopAnimLoop() {
    if (animTimerId !== null) {
      clearTimeout(animTimerId);
      animTimerId = null;
    }
  }

  function scheduleNextAnimFrame() {
    if (isDisposed || animTimerId !== null) return;
    const hasAnimated = animatedArcItems.some((item) => !item.reducedMotion);
    if (!hasAnimated) return;
    if (typeof document !== 'undefined' && document.hidden) {
      animTimerId = setTimeout(() => {
        animTimerId = null;
        scheduleNextAnimFrame();
      }, 400);
      return;
    }
    // 每次 render 完成後保留 33ms 視窗給主執行緒處理點擊／捲動，高速 GPU 維持流暢 30fps、低階裝置永不卡頓
    animTimerId = setTimeout(() => {
      animTimerId = null;
      if (!isDisposed) {
        map?.triggerRepaint?.();
      }
    }, 33);
  }

  function ensureAnimLoop() {
    scheduleNextAnimFrame();
  }

  const customLayer = {
    id: 'tripcanvas-three-3d-layer',
    type: 'custom',
    renderingMode: '3d',

    onAdd(mapInstance, gl) {
      map = mapInstance;
      camera = new THREE.Camera();
      scene = new THREE.Scene();

      ambientLight = new THREE.AmbientLight('#FFF9F0', 0.78);
      dirLight = new THREE.DirectionalLight('#FFF2DB', 1.05);
      dirLight.position.set(140, 260, 180);
      hemiLight = new THREE.HemisphereLight('#CBE4FF', '#7C6F5C', 0.52);
      scene.add(ambientLight, dirLight, hemiLight);
      applyLightingTheme();

      renderer = new THREE.WebGLRenderer({
        canvas: map.getCanvas(),
        context: gl,
        antialias: true,
      });
      renderer.autoClear = false;

      rebuildLandmarks();
      rebuildRouteArcs();
      ensureAnimLoop();
    },

    render(_gl, options) {
      if (isDisposed || !renderer || !scene || !camera) return;
      const matrixArr = options?.defaultProjectionData?.mainMatrix;
      if (!matrixArr) return;

      const elapsedSec = (performance.now() - startTimeMs) / 1000;
      const keepAnimating = tickArcAnimations(elapsedSec);

      const m = new THREE.Matrix4().fromArray(matrixArr);
      camera.projectionMatrix = m.multiply(modelTransform);

      renderer.resetState();
      renderer.render(scene, camera);
      if (typeof _gl?.bindVertexArray === 'function') {
        _gl.bindVertexArray(null);
      }

      if (keepAnimating && !isDisposed) {
        scheduleNextAnimFrame();
      }
    },

    onRemove() {
      isDisposed = true;
      stopAnimLoop();
      if (landmarksGroup) {
        scene?.remove(landmarksGroup);
        disposeObject3D(landmarksGroup);
        landmarksGroup = null;
      }
      if (arcsGroup) {
        scene?.remove(arcsGroup);
        disposeObject3D(arcsGroup);
        arcsGroup = null;
      }
      animatedArcItems = [];
      renderer = null;
      scene = null;
      camera = null;
      map = null;
    },
  };

  return {
    layer: customLayer,
    setOrigin(lng, lat) {
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) return;
      // 僅在視口移動超過約 25km 時重設本地原點，確保 Float32 精度零抖動
      const distDeg = Math.hypot(lng - originLng, lat - originLat);
      if (distDeg < 0.22) return;
      rebuildOrigin(lng, lat);
      rebuildLandmarks();
      rebuildRouteArcs();
      ensureAnimLoop();
    },
    setTheme(nextDark) {
      isDark = Boolean(nextDark);
      applyLightingTheme();
      rebuildLandmarks();
      rebuildRouteArcs();
      ensureAnimLoop();
    },
    setSemanticFeatures(features) {
      currentFeatures = Array.isArray(features) ? features : [];
      rebuildLandmarks();
    },
    setRouteSegments(segments) {
      currentRouteSegments = Array.isArray(segments) ? segments : [];
      rebuildRouteArcs();
      ensureAnimLoop();
    },
    dispose() {
      isDisposed = true;
      stopAnimLoop();
      if (landmarksGroup && scene) {
        scene.remove(landmarksGroup);
        disposeObject3D(landmarksGroup);
        landmarksGroup = null;
      }
      if (arcsGroup && scene) {
        scene.remove(arcsGroup);
        disposeObject3D(arcsGroup);
        arcsGroup = null;
      }
      animatedArcItems = [];
    },
  };
}
