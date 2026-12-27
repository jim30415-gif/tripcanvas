/**
 * 分區懶載入 3D 地標包註冊表（零主程式膨脹）
 *
 * 覆蓋 9 大核心旅遊區：金澤、富山、白川鄉、高山、岐阜、豐橋、京都市、宇治、奈良。
 * 僅當 3D 鏡頭視口或行程座標進入某區域邊界時，才透過 dynamic import() 載入對應 ~4–6 KB 精雕地標包，
 * 其餘未瀏覽區域完全不下載、不佔 GPU 記憶體。
 */

export const REGIONAL_PACKS = [
  {
    id: 'shirakawa-takayama',
    label: '白川鄉・飛驒高山',
    bounds: { south: 36.08, west: 136.82, north: 36.32, east: 137.35 },
    loader: () => import('./shirakawaTakayama.js'),
  },
  {
    id: 'kanazawa-toyama',
    label: '金澤・富山',
    bounds: { south: 36.48, west: 136.55, north: 36.82, east: 137.34 },
    loader: () => import('./kanazawaToyama.js'),
  },
  {
    id: 'gifu-toyohashi',
    label: '岐阜・豐橋',
    bounds: { south: 34.68, west: 136.68, north: 35.52, east: 137.52 },
    loader: () => import('./gifuToyohashi.js'),
  },
  {
    id: 'kyoto',
    label: '京都市',
    bounds: { south: 34.93, west: 135.63, north: 35.09, east: 135.86 },
    loader: () => import('./kyoto.js'),
  },
  {
    id: 'uji-nara',
    label: '宇治・奈良',
    bounds: { south: 34.63, west: 135.75, north: 34.93, east: 135.91 },
    loader: () => import('./ujiNara.js'),
  },
];

const loadedPackCache = new Map();
const pendingPackPromises = new Map();

export function boundsIntersect(a, b) {
  if (!a || !b) return false;
  return !(a.east < b.west || a.west > b.east || a.north < b.south || a.south > b.north);
}

export function pointInBounds(lat, lng, b) {
  if (!b || !Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  return lat >= b.south && lat <= b.north && lng >= b.west && lng <= b.east;
}

/**
 * 依當前視口邊界（或景點座標）按需載入重疊的區域 3D 地標包
 */
export async function loadRegionalPacksForViewport(bounds, points = []) {
  const matched = REGIONAL_PACKS.filter((pack) => {
    if (bounds && boundsIntersect(bounds, pack.bounds)) return true;
    return (points || []).some((pt) => pointInBounds(pt.lat, pt.lng, pack.bounds));
  });

  if (matched.length === 0) {
    return { landmarks: [], bridgeProfiles: [], historicDistricts: [], loadedRegionIds: [] };
  }

  const mods = await Promise.all(
    matched.map(async (pack) => {
      if (loadedPackCache.has(pack.id)) {
        return loadedPackCache.get(pack.id);
      }
      if (!pendingPackPromises.has(pack.id)) {
        pendingPackPromises.set(
          pack.id,
          pack
            .loader()
            .then((mod) => {
              loadedPackCache.set(pack.id, mod);
              pendingPackPromises.delete(pack.id);
              return mod;
            })
            .catch((err) => {
              pendingPackPromises.delete(pack.id);
              throw err;
            })
        );
      }
      return pendingPackPromises.get(pack.id);
    })
  );

  const landmarks = [];
  const bridgeProfiles = [];
  const historicDistricts = [];
  const loadedRegionIds = [];

  for (const mod of mods) {
    if (!mod) continue;
    loadedRegionIds.push(mod.REGION_ID);
    if (Array.isArray(mod.LANDMARKS)) landmarks.push(...mod.LANDMARKS);
    if (Array.isArray(mod.BRIDGE_PROFILES)) bridgeProfiles.push(...mod.BRIDGE_PROFILES);
    if (Array.isArray(mod.HISTORIC_DISTRICTS)) historicDistricts.push(...mod.HISTORIC_DISTRICTS);
  }

  return { landmarks, bridgeProfiles, historicDistricts, loadedRegionIds };
}

function approxDistMeters(lat1, lng1, lat2, lng2) {
  const cosLat = Math.cos((((lat1 + lat2) / 2) * Math.PI) / 180);
  const dy = (lat2 - lat1) * 111320;
  const dx = (lng2 - lng1) * 111320 * Math.max(0.2, cosLat);
  return Math.hypot(dx, dy);
}

/**
 * 比對實測橋樑折線中點是否屬於已精雕的特色名橋（如白川鄉であい橋懸索吊橋、高山朱紅中橋、嵐山渡月橋、宇治橋三之間）
 */
export function matchCuratedBridgeProfile(lat, lng, bridgeProfiles = []) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || !bridgeProfiles.length) return null;
  let best = null;
  let bestDist = Infinity;
  for (const prof of bridgeProfiles) {
    const d = approxDistMeters(lat, lng, prof.lat, prof.lng);
    if (d <= (prof.radiusMeters || 80) && d < bestDist) {
      best = prof;
      bestDist = d;
    }
  }
  return best;
}

/**
 * 判斷建築座標是否落在白川鄉合掌村或傳統古街風貌保護區內
 */
export function matchHistoricDistrict(lat, lng, historicDistricts = []) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || !historicDistricts.length) return null;
  for (const dist of historicDistricts) {
    if (pointInBounds(lat, lng, dist.bounds)) {
      return dist;
    }
  }
  return null;
}

/**
 * 依點擊座標查找鄰近精雕地標（供 3D 底圖點擊彈出互動資訊卡）
 */
export function findCuratedLandmarkNear(lat, lng, landmarks = [], maxMeters = 36) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  let best = null;
  let bestDist = maxMeters;
  for (const lm of landmarks) {
    if (!lm || !Number.isFinite(lm.lat) || !Number.isFinite(lm.lng)) continue;
    const d = approxDistMeters(lat, lng, lm.lat, lm.lng);
    if (d <= bestDist) {
      best = lm;
      bestDist = d;
    }
  }
  return best;
}
