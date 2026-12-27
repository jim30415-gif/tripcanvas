/**
 * 3D 環境元素自動分類與佈景生成器（純函式、0 網路成本、直接驅動 InstancedMesh）
 *
 * 依照「地點分類 → 套用專屬基本元素」的核心設計：
 * - 公園／森林／庭園（park, landcover_wood, landcover_grass）：自動佈置立體闊葉樹、日式松杉針葉樹、庭園石燈籠、庭石與灌木（嚴格避開水體與建築）
 * - 一般道路（transportation）：沿主要幹道整齊佈置細長街燈（夜間點亮暖黃微光）
 * - 向量底圖 POI（poi）：自動辨識視口內任一神社、寺廟、鳥居，自動補齊其基本建築元素（鳥居＋石燈籠＋社殿／瓦頂本堂＋神木）
 */

function approxMeters(lat1, lng1, lat2, lng2) {
  const cosLat = Math.cos((((lat1 + lat2) / 2) * Math.PI) / 180);
  return Math.hypot((lng2 - lng1) * 111320 * Math.max(0.2, cosLat), (lat2 - lat1) * 111320);
}

/**
 * 確定性座標雜湊（0..1），確保同一公園每次載入樹木與造景都在穩定自然的位置，不會平移後閃爍跳動
 */
function hashCoord(lat, lng, salt = 0) {
  const x = Math.sin(lat * 12713.31 + lng * 31177.17 + salt * 74.7) * 43758.5453123;
  return x - Math.floor(x);
}

/**
 * 射線法判斷點 (lng, lat) 是否落在 GeoJSON Polygon 外環內
 */
export function pointInRing(lng, lat, ring) {
  if (!Array.isArray(ring) || ring.length < 4) return false;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersect =
      yi > lat !== yj > lat &&
      lng < ((xj - xi) * (lat - yi)) / (yj - yi || 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function ringBbox(ring) {
  let minLng = Infinity;
  let maxLng = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  for (const pt of ring) {
    if (pt[0] < minLng) minLng = pt[0];
    if (pt[0] > maxLng) maxLng = pt[0];
    if (pt[1] < minLat) minLat = pt[1];
    if (pt[1] > maxLat) maxLat = pt[1];
  }
  return { minLng, maxLng, minLat, maxLat };
}

function pointInsideAnyPolygon(lng, lat, polygonEntries) {
  for (const poly of polygonEntries) {
    const b = poly.bbox;
    if (lng < b.minLng || lng > b.maxLng || lat < b.minLat || lat > b.maxLat) continue;
    if (pointInRing(lng, lat, poly.ring)) return true;
  }
  return false;
}

/**
 * 依據視口內的公園／樹林／水體多邊形，自動佈置立體樹群、石燈籠、庭石與灌木造景
 */
export function extractParkSceneryFromVectorTiles({
  parkRings = [],
  woodRings = [],
  waterRings = [],
  buildingCenters = [],
  viewportBounds = null,
  center = null,
  maxTrees = 420,
  maxLanterns = 60,
  maxRocks = 85,
  maxShrubs = 110,
} = {}) {
  const broadleafTrees = [];
  const conifers = [];
  const lanterns = [];
  const rocks = [];
  const shrubs = [];

  // 在 60° 傾斜視角下，地圖遠景地平線可達數公里；將造景預算聚焦在鏡頭中心周邊約 650m 內，確保眼前公園綠意滿滿
  let activeBounds = viewportBounds;
  if (center && Number.isFinite(center.lat) && Number.isFinite(center.lng)) {
    const focusBounds = {
      south: center.lat - 0.0055,
      north: center.lat + 0.0055,
      west: center.lng - 0.0068,
      east: center.lng + 0.0068,
    };
    activeBounds = viewportBounds
      ? {
          south: Math.max(viewportBounds.south, focusBounds.south),
          north: Math.min(viewportBounds.north, focusBounds.north),
          west: Math.max(viewportBounds.west, focusBounds.west),
          east: Math.min(viewportBounds.east, focusBounds.east),
        }
      : focusBounds;
  }

  const isRingNearBounds = (ring) => {
    if (!activeBounds || !Array.isArray(ring) || ring.length < 4) return true;
    // 取首點與中點快速粗判，過濾數公里外毫無交集的多邊形（大幅降低大範圍瓦片 CPU 計算）
    const p0 = ring[0];
    const pMid = ring[ring.length >> 1];
    const padLat = 0.012;
    const padLng = 0.015;
    const far0 =
      p0[1] < activeBounds.south - padLat ||
      p0[1] > activeBounds.north + padLat ||
      p0[0] < activeBounds.west - padLng ||
      p0[0] > activeBounds.east + padLng;
    if (!far0) return true;
    const farMid =
      pMid[1] < activeBounds.south - padLat ||
      pMid[1] > activeBounds.north + padLat ||
      pMid[0] < activeBounds.west - padLng ||
      pMid[0] > activeBounds.east + padLng;
    return !farMid;
  };

  const waterEntries = [];
  for (const r of waterRings) {
    if (Array.isArray(r) && r.length >= 4 && isRingNearBounds(r)) {
      waterEntries.push({ ring: r, bbox: ringBbox(r) });
    }
  }

  const greenZones = [];
  // 優先處理城市公園／庭園（兼六園、城址公園等），再處理外圍山林，避免遠處大森林耗盡樹群配額
  for (const ring of parkRings) {
    if (Array.isArray(ring) && ring.length >= 4 && isRingNearBounds(ring)) {
      const bbox = ringBbox(ring);
      const midLat = (bbox.minLat + bbox.maxLat) / 2;
      const midLng = (bbox.minLng + bbox.maxLng) / 2;
      const dist = center ? approxMeters(center.lat, center.lng, midLat, midLng) : 0;
      greenZones.push({ ring, bbox, isWood: false, dist });
    }
  }
  for (const ring of woodRings) {
    if (Array.isArray(ring) && ring.length >= 4 && isRingNearBounds(ring)) {
      const bbox = ringBbox(ring);
      const midLat = (bbox.minLat + bbox.maxLat) / 2;
      const midLng = (bbox.minLng + bbox.maxLng) / 2;
      const dist = center ? approxMeters(center.lat, center.lng, midLat, midLng) : 0;
      greenZones.push({ ring, bbox, isWood: true, dist });
    }
  }

  if (greenZones.length === 0) {
    return { broadleafTrees, conifers, lanterns, rocks, shrubs };
  }

  if (center) {
    greenZones.sort((a, b) => {
      if (a.isWood !== b.isWood) return a.isWood ? 1 : -1;
      return a.dist - b.dist;
    });
  }

  // 以規則細微抖動網格採樣，避免過密或完全雜亂；樹木間距約 17–19 公尺（公園成林自然有層次）
  const stepLat = 0.00016; // 約 18m
  const stepLng = 0.00019; // 約 17.5m (中緯度)
  const seenCells = new Set();

  const isNearBuilding = (lat, lng) => {
    for (const bc of buildingCenters) {
      if (Math.abs(bc.lat - lat) > 0.00024 || Math.abs(bc.lng - lng) > 0.00028) continue;
      if (approxMeters(bc.lat, bc.lng, lat, lng) < (bc.radius || 13)) return true;
    }
    return false;
  };

  for (const zone of greenZones) {
    if (broadleafTrees.length + conifers.length >= maxTrees) break;
    const b = zone.bbox;

    const minLat = activeBounds ? Math.max(b.minLat, activeBounds.south) : b.minLat;
    const maxLat = activeBounds ? Math.min(b.maxLat, activeBounds.north) : b.maxLat;
    const minLng = activeBounds ? Math.max(b.minLng, activeBounds.west) : b.minLng;
    const maxLng = activeBounds ? Math.min(b.maxLng, activeBounds.east) : b.maxLng;
    if (minLat >= maxLat || minLng >= maxLng) continue;

    const startRow = Math.floor(minLat / stepLat);
    const endRow = Math.ceil(maxLat / stepLat);
    const startCol = Math.floor(minLng / stepLng);
    const endCol = Math.ceil(maxLng / stepLng);

    // 若單一大森林跨度太大，自動拉大步距確保樹群均勻覆蓋整個區域而非只擠在一角
    const rowSpan = endRow - startRow + 1;
    const colSpan = endCol - startCol + 1;
    const stride = rowSpan * colSpan > 750 ? 2 : 1;

    for (let r = startRow; r <= endRow; r += stride) {
      for (let c = startCol; c <= endCol; c += stride) {
        if (broadleafTrees.length + conifers.length >= maxTrees) break;
        const cellKey = `${r}:${c}`;
        if (seenCells.has(cellKey)) continue;

        const baseLat = (r + 0.5) * stepLat;
        const baseLng = (c + 0.5) * stepLng;
        const jLat = (hashCoord(baseLat, baseLng, 1) - 0.5) * stepLat * 0.78;
        const jLng = (hashCoord(baseLat, baseLng, 2) - 0.5) * stepLng * 0.78;
        const lat = baseLat + jLat;
        const lng = baseLng + jLng;

        if (!pointInRing(lng, lat, zone.ring)) continue;
        if (pointInsideAnyPolygon(lng, lat, waterEntries)) continue;
        if (isNearBuilding(lat, lng)) continue;

        seenCells.add(cellKey);
        const rnd = hashCoord(lat, lng, 3);
        const scale = 0.78 + hashCoord(lat, lng, 4) * 0.65;

        // 森林偏密、一般公園留出草坪呼吸空間並穿插庭園造景（灌木／庭石／石燈籠）
        if (!zone.isWood && rnd > 0.74) {
          if (rnd > 0.9 && lanterns.length < maxLanterns) {
            lanterns.push({ lat, lng, scale: 0.95 + (rnd - 0.9) * 2.5 });
          } else if (rnd > 0.82 && rocks.length < maxRocks) {
            rocks.push({ lat, lng, scale: 0.75 + hashCoord(lat, lng, 5) * 0.85, rot: rnd * Math.PI * 2 });
          } else if (shrubs.length < maxShrubs) {
            shrubs.push({ lat, lng, scale: 0.8 + hashCoord(lat, lng, 6) * 0.65 });
          }
          continue;
        }

        const treeTypeRnd = hashCoord(lat, lng, 7);
        if (zone.isWood ? treeTypeRnd < 0.6 : treeTypeRnd < 0.45) {
          conifers.push({ lat, lng, scale });
        } else {
          broadleafTrees.push({ lat, lng, scale, tintIdx: Math.floor(hashCoord(lat, lng, 8) * 3) });
        }
      }
    }
  }

  // 在公園池塘岸邊額外點綴日式石燈籠與庭石（讓兼六園霞ヶ池、瓢池等庭園水岸立刻有靈魂！）
  for (const wPoly of waterEntries) {
    if (lanterns.length >= maxLanterns && rocks.length >= maxRocks) break;
    const ring = wPoly.ring;
    const step = Math.max(2, Math.floor(ring.length / 8));
    for (let i = 0; i < ring.length - 1; i += step) {
      const [lng, lat] = ring[i];
      if (
        activeBounds &&
        (lat < activeBounds.south || lat > activeBounds.north || lng < activeBounds.west || lng > activeBounds.east)
      ) {
        continue;
      }
      const inPark = greenZones.some(
        (z) =>
          lng >= z.bbox.minLng &&
          lng <= z.bbox.maxLng &&
          lat >= z.bbox.minLat &&
          lat <= z.bbox.maxLat &&
          pointInRing(lng, lat, z.ring)
      );
      if (!inPark) continue;
      if (i % (step * 2) === 0 && lanterns.length < maxLanterns) {
        lanterns.push({ lat, lng, scale: 1.1 });
      } else if (rocks.length < maxRocks) {
        rocks.push({ lat, lng, scale: 1.15, rot: i * 0.8 });
      }
    }
  }

  return { broadleafTrees, conifers, lanterns, rocks, shrubs };
}

/**
 * 沿主要道路線段整齊間隔佈置 3D 街燈（夜間點亮柔和路燈微光）
 */
export function extractRoadStreetlampsFromVectorTiles(roadLines = [], { maxLamps = 72, spacingMeters = 58 } = {}) {
  const streetlamps = [];
  const seen = new Set();

  for (const line of roadLines) {
    if (streetlamps.length >= maxLamps) break;
    if (!Array.isArray(line) || line.length < 2) continue;

    let accum = spacingMeters * 0.5;
    for (let i = 0; i < line.length - 1; i++) {
      const [lngA, latA] = line[i];
      const [lngB, latB] = line[i + 1];
      const segLen = approxMeters(latA, lngA, latB, lngB);
      if (segLen < 8) continue;

      let dist = accum;
      while (dist < segLen && streetlamps.length < maxLamps) {
        const t = dist / segLen;
        const lat = latA + (latB - latA) * t;
        const lng = lngA + (lngB - lngA) * t;
        const key = `${lat.toFixed(4)},${lng.toFixed(4)}`;
        if (!seen.has(key)) {
          seen.add(key);
          // 略向路側偏移約 4.5m，避免插在馬路正中央
          const dx = lngB - lngA;
          const dy = latB - latA;
          const norm = Math.max(1e-8, Math.hypot(dx, dy));
          const sideSign = streetlamps.length % 2 === 0 ? 1 : -1;
          const offLat = (dx / norm) * 0.000042 * sideSign;
          const offLng = (-dy / norm) * 0.00005 * sideSign;
          streetlamps.push({
            lat: lat + offLat,
            lng: lng + offLng,
            yaw: Math.atan2(-(latB - latA), lngB - lngA),
          });
        }
        dist += spacingMeters;
      }
      accum = dist - segLen;
    }
  }

  return streetlamps;
}

/**
 * 自動掃描視口內 OpenFreeMap POI 標籤，為尚未建立精雕模型的「任何神社／寺廟／鳥居／茶室」補齊基本 3D 元素套件
 */
export function extractSemanticPoisFromVectorTiles(poiFeatures = [], existingLandmarks = [], { maxAuto = 28 } = {}) {
  const results = [];
  const seen = new Set();

  for (const f of poiFeatures) {
    if (results.length >= maxAuto) break;
    const props = f?.properties;
    const coords = f?.geometry?.type === 'Point' ? f.geometry.coordinates : null;
    if (!props || !Array.isArray(coords) || coords.length < 2) continue;

    const [lng, lat] = coords;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

    const name = String(
      props['name:zh-Hant'] || props['name:zh'] || props['name:ja'] || props.name || props['name:en'] || ''
    ).trim();
    const cls = String(props.class || '').toLowerCase();
    const sub = String(props.subclass || '').toLowerCase();
    if (!name && cls !== 'place_of_worship') continue;

    let kind = null;
    if (/鳥居|torii/i.test(name)) {
      kind = 'torii';
    } else if (
      /神社|神宮|大社|八幡|稻荷|天滿宮|天満宮|神明|shrine/i.test(name) ||
      sub === 'shinto'
    ) {
      kind = 'shrine';
    } else if (/五重塔|三重塔|pagoda/i.test(name)) {
      kind = 'pagoda';
    } else if (/寺|禪院|佛堂|本堂|temple/i.test(name) || sub === 'buddhist') {
      kind = 'temple';
    } else if (/茶屋|亭$|茶室|teahouse|uchihashi/i.test(name)) {
      kind = 'garden_pavilion';
    } else if (cls === 'place_of_worship') {
      kind = 'shrine';
    }

    if (!kind) continue;

    // 避免與既有的區域精雕地標重複疊加
    const nearExisting = existingLandmarks.some(
      (lm) => lm && Number.isFinite(lm.lat) && approxMeters(lm.lat, lm.lng, lat, lng) < 38
    );
    if (nearExisting) continue;

    const nearAdded = results.some((r) => approxMeters(r.lat, r.lng, lat, lng) < 34);
    if (nearAdded) continue;

    const key = `${kind}:${lat.toFixed(4)},${lng.toFixed(4)}`;
    if (seen.has(key)) continue;
    seen.add(key);

    if (kind === 'shrine') {
      results.push({
        id: `autopoi:${key}`,
        kind: 'shrine',
        name: name || '神社',
        category: '神社',
        lat,
        lng,
        width: 14,
        depth: 10.5,
        height: 8.8,
        roofTone: 'copper_roof',
        angleRad: 0,
        isAutoPoi: true,
      });
    } else if (kind === 'torii') {
      results.push({
        id: `autopoi:${key}`,
        kind: 'torii',
        name: name || '鳥居',
        category: '神社',
        lat,
        lng,
        width: 7.5,
        height: 8.2,
        primaryColor: '#D93B2B',
        angleRad: 0,
        isAutoPoi: true,
      });
    } else if (kind === 'pagoda') {
      results.push({
        id: `autopoi:${key}`,
        kind: 'pagoda',
        name: name || '佛塔',
        category: '寺廟',
        lat,
        lng,
        tiers: 3,
        width: 8.5,
        height: 20,
        isAutoPoi: true,
      });
    } else if (kind === 'temple') {
      results.push({
        id: `autopoi:${key}`,
        kind: 'temple',
        name: name || '寺廟',
        category: '寺廟',
        lat,
        lng,
        width: 15,
        depth: 11.5,
        height: 10,
        angleRad: 0,
        isAutoPoi: true,
      });
    } else if (kind === 'garden_pavilion') {
      results.push({
        id: `autopoi:${key}`,
        kind: 'garden_pavilion',
        name: name || '庭園茶亭',
        category: '庭園茶屋',
        lat,
        lng,
        width: 11,
        depth: 8.5,
        height: 6.4,
        angleRad: 0,
        isAutoPoi: true,
      });
    }
  }

  return results;
}
