import * as maplibregl from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';

if (typeof maplibregl.setWorkerUrl === 'function' && maplibreWorkerUrl) {
  maplibregl.setWorkerUrl(maplibreWorkerUrl);
}
import {
  classifyPinSemanticHint,
  fetchOsmSemanticFeatures,
} from './osmSemantic3d.js';
import {
  loadSemantic3DStyle,
  to2dZoom,
  toMapLibreZoom,
  updateBuildingExclusionFilter,
} from './style3d.js';
import { createTrip3DCustomLayer } from './threeLayer3d.js';
import { createHoverPins3DManager } from './hoverPins3d.js';
import { createPoi3DCardManager } from './poi3d.js';
import {
  findCuratedLandmarkNear,
  loadRegionalPacksForViewport,
  matchCuratedBridgeProfile,
  matchHistoricDistrict,
} from './regions/index.js';
import {
  extractParkSceneryFromVectorTiles,
  extractRoadStreetlampsFromVectorTiles,
  extractSemanticPoisFromVectorTiles,
} from './scenery3d.js';
import { isInteractiveMapTarget } from '../mapInteractionGuard.js';
import { sanitizeHexColor } from '../../utils/format.js';

const PITCH_PRESETS = [38, 54, 64];

export function isWebGLSupported() {
  try {
    const canvas = document.createElement('canvas');
    const gl =
      canvas.getContext('webgl2', { failIfMajorPerformanceCaveat: false }) ||
      canvas.getContext('webgl', { failIfMajorPerformanceCaveat: false }) ||
      canvas.getContext('experimental-webgl');
    return Boolean(gl);
  } catch {
    return false;
  }
}

function approxMeters(lat1, lng1, lat2, lng2) {
  const cosLat = Math.cos((((lat1 + lat2) / 2) * Math.PI) / 180);
  return Math.hypot((lng2 - lng1) * 111320 * Math.max(0.2, cosLat), (lat2 - lat1) * 111320);
}

/**
 * 計算多邊形建築足跡的精準中心、主軸旋轉角（最長邊方向）與寬深公尺
 */
function analyzeBuildingRing(ring) {
  if (!Array.isArray(ring) || ring.length < 4) return null;
  const n = ring.length - 1;
  let sumLng = 0;
  let sumLat = 0;
  for (let i = 0; i < n; i++) {
    sumLng += ring[i][0];
    sumLat += ring[i][1];
  }
  const lat = sumLat / n;
  const lng = sumLng / n;
  const cosLat = Math.cos((lat * Math.PI) / 180);
  const mLng = 111320 * Math.max(0.2, cosLat);
  const mLat = 111320;

  let longestLen = 0;
  let angleRad = 0;
  for (let i = 0; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    const dx = (b[0] - a[0]) * mLng;
    const dz = -(b[1] - a[1]) * mLat; // Three.js +Z = 南
    const len = Math.hypot(dx, dz);
    if (len > longestLen) {
      longestLen = len;
      angleRad = Math.atan2(-dz, dx);
    }
  }

  // 將頂點投影至主軸與法軸，求得精準建築長寬（非軸對齊外框）
  const cosA = Math.cos(angleRad);
  const sinA = Math.sin(angleRad);
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (let i = 0; i < n; i++) {
    const dx = (ring[i][0] - lng) * mLng;
    const dz = -(ring[i][1] - lat) * mLat;
    const u = dx * cosA - dz * sinA;
    const v = dx * sinA + dz * cosA;
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }

  return {
    lat,
    lng,
    angleRad,
    widthMeters: Math.max(4, maxU - minU),
    depthMeters: Math.max(4, maxV - minV),
  };
}

/**
 * 漫旅 3D 實景地圖引擎控制器（按需動態載入 ＋ 分區精雕懶載入 ＋ 可互動底圖 POI）
 */
export async function createMap3DEngine({
  container,
  center = { lat: 35.6812, lng: 139.7671 },
  zoom2d = 15,
  dark = false,
  callbacks = {},
}) {
  if (!container) {
    throw new Error('找不到 3D 地圖容器 #map-3d');
  }
  if (!isWebGLSupported()) {
    throw new Error('WEBGL_UNSUPPORTED');
  }

  let isDark = Boolean(dark);
  let destroyed = false;
  let pitchPresetIdx = 1; // 預設 54° 電影感立體視角
  let orbitActive = false;
  let orbitRafId = null;
  let lastOrbitTs = 0;

  const isCompactDevice =
    typeof window !== 'undefined' &&
    (window.innerWidth <= 900 || (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0));
  const pitchPresets = isCompactDevice ? [34, 46, 56] : PITCH_PRESETS;
  const maxPitchLimit = isCompactDevice ? 56 : 66;
  const targetPixelRatio =
    typeof window !== 'undefined'
      ? isCompactDevice
        ? 1
        : Math.min(window.devicePixelRatio || 1, 1.5)
      : 1;

  let osmAbortCtrl = null;
  let moveEndTimer = null;
  let vectorSyncTimer = null;
  let isUserInteracting = false;
  let lastVectorSignature = '';
  let lastExcludedFilterKey = '';
  let currentRegionalLandmarks = [];
  let currentRegionalBridgeProfiles = [];
  let currentHistoricDistricts = [];
  let currentVectorBridges = [];
  let currentAutoPoiFeatures = [];
  let currentHistoricFootprints = [];
  let currentVoxelBuildings = [];
  let hiddenVoxelBuildingIds = new Set();
  let currentSceneryData = null;
  let currentOsmFeatures = [];
  let currentExcludedOsmIds = [];
  let currentPinHints = [];
  let currentTripPoints = [];
  let currentRouteSegments = [];
  let userLocationMarker = null;
  let threeLayerCtrl = null;
  let domCleanups = [];

  const initialLngLat = [
    Number.isFinite(center?.lng) ? center.lng : 139.7671,
    Number.isFinite(center?.lat) ? center.lat : 35.6812,
  ];
  const initialZoom = toMapLibreZoom(zoom2d);

  const initialStyle = await loadSemantic3DStyle({
    dark: isDark,
    excludedOsmIds: currentExcludedOsmIds,
  });

  const map = new maplibregl.Map({
    container,
    style: initialStyle,
    center: initialLngLat,
    zoom: initialZoom,
    pitch: pitchPresets[pitchPresetIdx],
    bearing: -14,
    maxPitch: maxPitchLimit,
    minZoom: 2,
    maxZoom: 19.5,
    pixelRatio: targetPixelRatio,
    antialias: !isCompactDevice,
    dragRotate: true,
    touchPitch: true,
    attributionControl: { compact: true },
  });

  const hoverPins = createHoverPins3DManager({ map, maplibregl });
  const poiCards = createPoi3DCardManager({ map, maplibregl });

  /**
   * 合併各層語意模型（優先序：區域精雕地標 > 實測向量橋樑 > 向量底圖 POI 自動套件 > Overpass 語意建築 > 行程標點名稱備援）
   */
  function mergeSemanticFeatures() {
    const merged = [];

    // 1. 區域精雕地標（最高精細度）
    for (const lm of currentRegionalLandmarks) {
      merged.push(lm);
    }

    // 2. 直接取自 MapLibre 向量底圖的真實兩岸橋樑（100% 貼合道路與河川不歪斜）
    for (const br of currentVectorBridges) {
      merged.push(br);
    }

    // 3. 向量底圖 POI 自動辨識出的神社／寺廟／鳥居／庭園茶屋基本元素套件
    for (const autoFeat of currentAutoPoiFeatures) {
      merged.push(autoFeat);
    }

    // 4. Overpass 補充地標（避開已精雕的區域地標、向量橋樑與自動 POI 套件，杜絕重疊）
    for (const osmFeat of currentOsmFeatures) {
      if (osmFeat.kind === 'bridge') {
        const hasVectorBridge = currentVectorBridges.some(
          (vb) => approxMeters(vb.lat, vb.lng, osmFeat.lat, osmFeat.lng) < 45
        );
        if (hasVectorBridge) continue;
      }
      if (osmFeat.kind !== 'tree') {
        const hasCuratedOrAuto =
          currentRegionalLandmarks.some((lm) => approxMeters(lm.lat, lm.lng, osmFeat.lat, osmFeat.lng) < 38) ||
          currentAutoPoiFeatures.some((ap) => approxMeters(ap.lat, ap.lng, osmFeat.lat, osmFeat.lng) < 36);
        if (hasCuratedOrAuto) continue;
      }
      merged.push(osmFeat);
    }

    // 5. 行程標點名稱／插畫備援（僅於附近 48m 無精雕地標、實測橋樑或自動／Overpass 模型時補位）
    for (const hint of currentPinHints) {
      if (hint.kind === 'bridge') {
        const hasRealBridge = merged.some(
          (f) => f.kind === 'bridge' && approxMeters(f.lat, f.lng, hint.lat, hint.lng) < 90
        );
        if (hasRealBridge) continue;
      }
      const hasNearby = merged.some((f) => {
        if (f.kind === 'tree') return false;
        return approxMeters(f.lat, f.lng, hint.lat, hint.lng) < 46;
      });
      if (!hasNearby) {
        merged.push(hint);
      }
    }

    return merged;
  }

  function mountThreeLayer() {
    if (destroyed) return;
    if (threeLayerCtrl) {
      try {
        if (map.getLayer(threeLayerCtrl.layer.id)) {
          map.removeLayer(threeLayerCtrl.layer.id);
        }
      } catch {
        // ignore
      }
      threeLayerCtrl.dispose();
      threeLayerCtrl = null;
    }

    const c = map.getCenter();
    threeLayerCtrl = createTrip3DCustomLayer({
      maplibregl,
      initialCenter: [c.lng, c.lat],
      dark: isDark,
    });
    threeLayerCtrl.setSemanticFeatures(mergeSemanticFeatures());
    threeLayerCtrl.setHistoricRoofFootprints(currentHistoricFootprints);
    threeLayerCtrl.setVoxelBuildings(currentVoxelBuildings);
    threeLayerCtrl.setSceneryData(currentSceneryData);
    threeLayerCtrl.setRouteSegments(currentRouteSegments);

    try {
      map.addLayer(threeLayerCtrl.layer);
    } catch (err) {
      console.warn('[TripCanvas 3D] addLayer warning:', err);
    }
  }

  /**
   * 依視口與行程座標按需載入 9 大區域精雕 3D 地標包（金澤／富山／白川鄉／高山／岐阜／豐橋／京都／宇治／奈良）
   */
  async function refreshRegionalPacks() {
    if (destroyed) return;
    const b = map.getBounds();
    const bounds = b
      ? { south: b.getSouth(), west: b.getWest(), north: b.getNorth(), east: b.getEast() }
      : null;

    try {
      const packData = await loadRegionalPacksForViewport(bounds, currentTripPoints);
      if (destroyed) return;
      currentRegionalLandmarks = packData.landmarks;
      currentRegionalBridgeProfiles = packData.bridgeProfiles;
      currentHistoricDistricts = packData.historicDistricts;
      threeLayerCtrl?.setSemanticFeatures(mergeSemanticFeatures());
    } catch (err) {
      console.warn('[TripCanvas 3D] regional pack load warning:', err);
    }
  }

  function collectPolygonRings(features, predicate = null) {
    const rings = [];
    for (const f of features) {
      if (predicate && !predicate(f.properties || {})) continue;
      const geom = f.geometry;
      if (!geom) continue;
      if (geom.type === 'Polygon' && Array.isArray(geom.coordinates?.[0])) {
        rings.push(geom.coordinates[0]);
      } else if (geom.type === 'MultiPolygon' && Array.isArray(geom.coordinates)) {
        for (const poly of geom.coordinates) {
          if (Array.isArray(poly?.[0])) rings.push(poly[0]);
        }
      }
    }
    return rings;
  }

  /**
   * 0 延遲讀取 MapLibre 已載入的向量瓦片：
   * 1) 擷取真實橋樑折線（brunnel=bridge）並依類型套用名橋樣式（含小巧庭園木橋 garden_footbridge）
   * 2) 掃描視口內底圖 POI，自動為未建立精雕模型的神社／寺廟／鳥居／庭園茶屋補上專屬 3D 元素套件
   * 3) 將鏡頭周邊一般建築自動升級為「麥塊像素窗格＋階梯屋頂」體素建築，歷史區加裝合掌造／町家屋頂
   * 4) 依公園／樹林／水體多邊形自動佈置麥塊方塊樹群、櫻花樹、石燈籠、庭石、花叢與街燈
   */
  function syncVectorTileEnhancements({ force = false } = {}) {
    if (destroyed || isUserInteracting) return;
    const zoom = map.getZoom();
    const vectorSourceName = map.getStyle()?.sources?.openmaptiles ? 'openmaptiles' : null;
    if (zoom < 12.6) {
      if (
        currentVectorBridges.length ||
        currentHistoricFootprints.length ||
        currentAutoPoiFeatures.length ||
        currentVoxelBuildings.length ||
        currentSceneryData
      ) {
        if (vectorSourceName && hiddenVoxelBuildingIds.size > 0) {
          for (const oldId of hiddenVoxelBuildingIds) {
            try {
              map.setFeatureState({ source: vectorSourceName, sourceLayer: 'building', id: oldId }, { hidden3d: false });
            } catch {
              // ignore
            }
          }
          hiddenVoxelBuildingIds.clear();
        }
        lastVectorSignature = '';
        currentVectorBridges = [];
        currentHistoricFootprints = [];
        currentAutoPoiFeatures = [];
        currentVoxelBuildings = [];
        currentSceneryData = null;
        threeLayerCtrl?.setSemanticFeatures(mergeSemanticFeatures());
        threeLayerCtrl?.setHistoricRoofFootprints([]);
        threeLayerCtrl?.setVoxelBuildings([]);
        threeLayerCtrl?.setSceneryData(null);
      }
      return;
    }

    if (!vectorSourceName) return;

    const boundsObj = map.getBounds();
    const viewportBounds = boundsObj
      ? {
          south: boundsObj.getSouth() - 0.0008,
          west: boundsObj.getWest() - 0.0008,
          north: boundsObj.getNorth() + 0.0008,
          east: boundsObj.getEast() + 0.0008,
        }
      : null;
    const cObj = map.getCenter();
    const centerPt = cObj ? { lat: cObj.lat, lng: cObj.lng } : null;

    // 傾斜視角下鏡頭實際注視點位於 center 前方約 70m，前移體素搜尋圓心可避免手機直螢幕遠處邊緣建築空缺
    let voxelSearchPt = centerPt;
    if (centerPt && map.getPitch() > 25) {
      const bearingRad = (map.getBearing() * Math.PI) / 180;
      const forwardMeters = isCompactDevice ? 78 : 65;
      const cosLat = Math.max(0.2, Math.cos((centerPt.lat * Math.PI) / 180));
      voxelSearchPt = {
        lat: centerPt.lat + (Math.cos(bearingRad) * forwardMeters) / 111320,
        lng: centerPt.lng + (Math.sin(bearingRad) * forwardMeters) / (111320 * cosLat),
      };
    }

    // 依裝置等級自適應體素與造景配額（手機極致流暢且視窗填滿、桌機細緻飽滿）
    const voxelRadiusMeters = isCompactDevice ? 460 : 560;
    const maxVoxelBuildings = isCompactDevice ? 220 : 300;
    const maxHistoricRoofs = isCompactDevice ? 90 : 130;
    const maxTrees = isCompactDevice ? 180 : 260;
    const maxLanterns = isCompactDevice ? 24 : 36;
    const maxRocks = isCompactDevice ? 32 : 48;
    const maxShrubs = isCompactDevice ? 40 : 60;
    const maxLamps = isCompactDevice ? 32 : 48;

    // 先查詢輕量計數並檢查快取指紋：若鏡頭在 ~55m 網格內、縮放未跨檔且已載入要素數未變，直接 0.05ms 跳過重建！
    let roadBridgeFeats = [];
    let poiFeats = [];
    let bldFeats = [];
    let parkFeats = [];
    let landuseFeats = [];
    let landcoverFeats = [];
    let waterFeats = [];
    let majorRoadFeats = [];

    try {
      roadBridgeFeats = map.querySourceFeatures(vectorSourceName, {
        sourceLayer: 'transportation',
        filter: ['==', 'brunnel', 'bridge'],
      });
      if (zoom >= 13.4) {
        poiFeats = map.querySourceFeatures(vectorSourceName, { sourceLayer: 'poi' });
      }
      if (zoom >= 13.4 || currentHistoricDistricts.length > 0 || currentRegionalLandmarks.length > 0) {
        bldFeats = map.querySourceFeatures(vectorSourceName, { sourceLayer: 'building' });
      }
      if (zoom >= 13.6) {
        parkFeats = map.querySourceFeatures(vectorSourceName, { sourceLayer: 'park' });
        landuseFeats = map.querySourceFeatures(vectorSourceName, { sourceLayer: 'landuse' });
        landcoverFeats = map.querySourceFeatures(vectorSourceName, { sourceLayer: 'landcover' });
        waterFeats = map.querySourceFeatures(vectorSourceName, { sourceLayer: 'water' });
        majorRoadFeats = map.querySourceFeatures(vectorSourceName, {
          sourceLayer: 'transportation',
          filter: ['in', 'class', 'primary', 'secondary', 'tertiary', 'trunk'],
        });
      }
    } catch {
      return;
    }

    const qLat = voxelSearchPt ? Math.round(voxelSearchPt.lat / 0.00055) : 0;
    const qLng = voxelSearchPt ? Math.round(voxelSearchPt.lng / 0.00065) : 0;
    const qZoom = Math.round(zoom * 2);
    const sig = `${qLat}:${qLng}:${qZoom}:${roadBridgeFeats.length}:${bldFeats.length}:${parkFeats.length}:${landcoverFeats.length}:${poiFeats.length}:${currentRegionalLandmarks.length}`;
    if (!force && sig === lastVectorSignature) {
      return;
    }
    lastVectorSignature = sig;

    // 1. 實測向量橋樑（100% 精準對齊河川與兩岸道路；庭園人行小橋採輕巧 garden_footbridge）
    const nextBridges = [];
    const seenBridgeKeys = new Set();
    for (const f of roadBridgeFeats) {
      const geom = f.geometry;
      if (!geom) continue;
      const lines =
        geom.type === 'LineString'
          ? [geom.coordinates]
          : geom.type === 'MultiLineString'
            ? geom.coordinates
            : [];
      const cls = String(f.properties?.class || '').toLowerCase();
      const isFootpath = cls === 'path' || cls === 'footway' || cls === 'pedestrian';

      for (const line of lines) {
        if (!Array.isArray(line) || line.length < 2) continue;
        if (centerPt) {
          const p0 = line[0];
          if (Math.abs(p0[1] - centerPt.lat) > 0.012 || Math.abs(p0[0] - centerPt.lng) > 0.015) continue;
        }
        const coords = line.map(([ln, la]) => [la, ln]);
        const mid = coords[Math.floor(coords.length / 2)];
        const start = coords[0];
        const end = coords[coords.length - 1];
        const spanLen = approxMeters(start[0], start[1], end[0], end[1]);
        if (spanLen < (isFootpath ? 6 : 12)) continue;

        const kA = `${start[0].toFixed(4)},${start[1].toFixed(4)}`;
        const kB = `${end[0].toFixed(4)},${end[1].toFixed(4)}`;
        const key = kA < kB ? `${kA}|${kB}` : `${kB}|${kA}`;
        if (seenBridgeKeys.has(key)) continue;
        seenBridgeKeys.add(key);

        const profile = matchCuratedBridgeProfile(mid[0], mid[1], currentRegionalBridgeProfiles);
        const isSmallGardenBridge = !profile && isFootpath && spanLen < 30;
        const defaultWidth = isSmallGardenBridge
          ? 2.6
          : isFootpath
            ? 4.4
            : cls === 'motorway' || cls === 'trunk'
              ? 13
              : cls === 'rail'
                ? 7.5
                : 8.8;

        const resolvedStyle =
          profile?.bridgeStyle ||
          (isSmallGardenBridge ? 'garden_footbridge' : isFootpath ? 'traditional_wood' : 'modern_girder');

        nextBridges.push({
          id: `vbridge:${key}`,
          kind: 'bridge',
          name: profile?.name || (isSmallGardenBridge ? '庭園木橋' : '橋樑'),
          subtitle: profile?.subtitle || '',
          lat: mid[0],
          lng: mid[1],
          coords,
          bridgeStyle: resolvedStyle,
          isHistoricRed: Boolean(profile?.isHistoricRed),
          hasSanNoMa: Boolean(profile?.hasSanNoMa),
          deckWidth: profile?.deckWidth || defaultWidth,
          towerColor: profile?.towerColor,
          primaryColor: profile?.primaryColor,
        });
        if (nextBridges.length >= 48) break;
      }
      if (nextBridges.length >= 48) break;
    }

    // 2. 掃描視口底圖 POI，自動為未手雕的神社／寺廟／鳥居／庭園茶屋補齊專屬 3D 基本元素
    let nextAutoPois = [];
    if (poiFeats.length > 0) {
      nextAutoPois = extractSemanticPoisFromVectorTiles(poiFeats, currentRegionalLandmarks, {
        maxAuto: isCompactDevice ? 18 : 26,
      });
    }

    // 3. 麥塊前景建築自動升級（先用首點座標極速粗篩，略過 90% 視窗外遠處建築，零卡頓！）
    const nextRoofs = [];
    const voxelCandidates = [];
    const buildingCenters = [];
    const seenRoofKeys = new Set();
    const seenVoxelKeys = new Set();
    const nextHiddenIds = new Set();
    const semanticReplacements = [...currentRegionalLandmarks, ...nextAutoPois];

    const degLatLimit = voxelRadiusMeters / 111320 + 0.0012;
    const degLngLimit = voxelRadiusMeters / 88000 + 0.0015;

    for (const f of bldFeats) {
      const geom = f.geometry;
      if (!geom) continue;
      const rings =
        geom.type === 'Polygon'
          ? [geom.coordinates[0]]
          : geom.type === 'MultiPolygon'
            ? geom.coordinates.map((p) => p[0])
            : [];
      const renderH = Number(f.properties?.render_height) || 8;
      const colour = f.properties?.colour || '';

      for (const ring of rings) {
        if (!Array.isArray(ring) || ring.length < 4) continue;
        // 0.0001ms 首點距離粗篩：不在鏡頭周邊與歷史區的建築直接跳過，不執行昂貴三角運算！
        if (voxelSearchPt) {
          const p0 = ring[0];
          if (Math.abs(p0[1] - voxelSearchPt.lat) > degLatLimit || Math.abs(p0[0] - voxelSearchPt.lng) > degLngLimit) {
            continue;
          }
        }

        const analyzed = analyzeBuildingRing(ring);
        if (!analyzed) continue;

        if (buildingCenters.length < 360) {
          buildingCenters.push({
            lat: analyzed.lat,
            lng: analyzed.lng,
            radius: Math.min(26, Math.max(9, Math.max(analyzed.widthMeters, analyzed.depthMeters) * 0.65)),
          });
        }

        const overlapsLandmark = semanticReplacements.some(
          (lm) => approxMeters(lm.lat, lm.lng, analyzed.lat, analyzed.lng) < Math.max(15, (lm.width || 16) * 0.65)
        );
        if (overlapsLandmark) {
          if (f.id != null) {
            nextHiddenIds.add(f.id);
          }
          continue;
        }

        const district = matchHistoricDistrict(analyzed.lat, analyzed.lng, currentHistoricDistricts);
        let hasHistoricRoof = false;
        if (district && analyzed.widthMeters >= 4.5 && analyzed.depthMeters >= 4.2 && analyzed.widthMeters <= 32) {
          const rKey = `${analyzed.lat.toFixed(5)},${analyzed.lng.toFixed(5)}`;
          if (!seenRoofKeys.has(rKey) && nextRoofs.length < maxHistoricRoofs) {
            seenRoofKeys.add(rKey);
            nextRoofs.push({
              ...analyzed,
              baseHeight: renderH,
              districtStyle: district.style,
            });
            hasHistoricRoof = true;
          }
        }

        if (zoom >= 14.5 && voxelSearchPt) {
          const distToCenter = approxMeters(voxelSearchPt.lat, voxelSearchPt.lng, analyzed.lat, analyzed.lng);
          if (
            distToCenter <= voxelRadiusMeters &&
            analyzed.widthMeters >= 4.0 &&
            analyzed.depthMeters >= 4.0 &&
            analyzed.widthMeters <= 72 &&
            analyzed.depthMeters <= 72
          ) {
            const vKey = `${analyzed.lat.toFixed(5)},${analyzed.lng.toFixed(5)}`;
            if (!seenVoxelKeys.has(vKey)) {
              seenVoxelKeys.add(vKey);
              voxelCandidates.push({
                ...analyzed,
                height: renderH,
                colour,
                hasHistoricRoof,
                distToCenter,
              });
            }
          }
        }
      }
    }

    voxelCandidates.sort((a, b) => a.distToCenter - b.distToCenter);
    const nextVoxelBuildings = voxelCandidates.slice(0, maxVoxelBuildings);

    let changedFeatureState = false;
    for (const oldId of hiddenVoxelBuildingIds) {
      if (!nextHiddenIds.has(oldId)) {
        changedFeatureState = true;
        try {
          map.setFeatureState({ source: vectorSourceName, sourceLayer: 'building', id: oldId }, { hidden3d: false });
        } catch {
          // ignore
        }
      }
    }
    for (const newId of nextHiddenIds) {
      if (!hiddenVoxelBuildingIds.has(newId)) {
        changedFeatureState = true;
        try {
          map.setFeatureState({ source: vectorSourceName, sourceLayer: 'building', id: newId }, { hidden3d: true });
        } catch {
          // ignore
        }
      }
    }
    if (changedFeatureState) {
      hiddenVoxelBuildingIds = nextHiddenIds;
    }

    // 4. 依地點分類自動生成麥塊公園／森林方塊樹、櫻花樹、石燈籠、庭石、花叢與街燈
    let nextScenery = null;
    if (zoom >= 13.6) {
      const parkRings = [
        ...collectPolygonRings(parkFeats),
        ...collectPolygonRings(landuseFeats, (p) =>
          ['park', 'garden', 'cemetery', 'recreation_ground', 'grass', 'meadow', 'village_green'].includes(
            String(p.class || '').toLowerCase()
          )
        ),
        ...collectPolygonRings(landcoverFeats, (p) =>
          ['grass', 'meadow', 'scrub'].includes(String(p.class || '').toLowerCase())
        ),
      ];
      const woodRings = collectPolygonRings(landcoverFeats, (p) =>
        ['wood', 'forest'].includes(String(p.class || '').toLowerCase())
      );
      const waterRings = collectPolygonRings(waterFeats);

      const roadLines = [];
      for (const f of majorRoadFeats) {
        if (f.properties?.brunnel === 'tunnel') continue;
        const geom = f.geometry;
        if (!geom) continue;
        const lines =
          geom.type === 'LineString'
            ? [geom.coordinates]
            : geom.type === 'MultiLineString'
              ? geom.coordinates
              : [];
        for (const line of lines) {
          if (!Array.isArray(line) || line.length < 2) continue;
          if (centerPt) {
            const mid = line[line.length >> 1];
            if (Math.abs(mid[1] - centerPt.lat) > 0.0055 || Math.abs(mid[0] - centerPt.lng) > 0.0068) continue;
          }
          roadLines.push(line);
          if (roadLines.length >= 60) break;
        }
        if (roadLines.length >= 60) break;
      }

      const parkScenery = extractParkSceneryFromVectorTiles({
        parkRings,
        woodRings,
        waterRings,
        buildingCenters,
        viewportBounds,
        center: centerPt,
        maxTrees,
        maxLanterns,
        maxRocks,
        maxShrubs,
      });
      const streetlamps = extractRoadStreetlampsFromVectorTiles(roadLines, {
        maxLamps,
        spacingMeters: isCompactDevice ? 66 : 56,
      });

      nextScenery = {
        ...parkScenery,
        streetlamps,
      };
    }

    currentVectorBridges = nextBridges;
    currentAutoPoiFeatures = nextAutoPois;
    currentHistoricFootprints = nextRoofs;
    currentVoxelBuildings = nextVoxelBuildings;
    currentSceneryData = nextScenery;
    threeLayerCtrl?.setSemanticFeatures(mergeSemanticFeatures());
    threeLayerCtrl?.setHistoricRoofFootprints(currentHistoricFootprints);
    threeLayerCtrl?.setVoxelBuildings(currentVoxelBuildings);
    threeLayerCtrl?.setSceneryData(currentSceneryData);
  }

  function scheduleVectorSync(delayMs = 260, options = {}) {
    if (destroyed || isUserInteracting) return;
    if (vectorSyncTimer) clearTimeout(vectorSyncTimer);
    vectorSyncTimer = setTimeout(() => {
      vectorSyncTimer = null;
      syncVectorTileEnhancements(options);
    }, delayMs);
  }

  let osmTimer = null;
  function scheduleViewportEnrichment() {
    if (destroyed || isUserInteracting) return;
    if (moveEndTimer) clearTimeout(moveEndTimer);
    moveEndTimer = setTimeout(() => {
      moveEndTimer = null;
      if (destroyed || isUserInteracting) return;
      void (async () => {
        const c = map.getCenter();
        threeLayerCtrl?.setOrigin(c.lng, c.lat);
        await refreshRegionalPacks();
        syncVectorTileEnhancements();
      })();
    }, 220);

    // Overpass 僅作補充並延後 1.4 秒防抖，不阻塞平移／縮放流暢度
    if (osmTimer) clearTimeout(osmTimer);
    osmTimer = setTimeout(() => {
      osmTimer = null;
      if (!destroyed && !isUserInteracting) {
        void refreshOsmSemanticsForViewport();
      }
    }, 1400);
  }

  async function refreshOsmSemanticsForViewport() {
    if (destroyed || isUserInteracting) return;
    if (map.getZoom() < 13.5) return;

    const b = map.getBounds();
    if (!b) return;

    if (osmAbortCtrl) {
      osmAbortCtrl.abort();
    }
    const ctrl = new AbortController();
    osmAbortCtrl = ctrl;

    const res = await fetchOsmSemanticFeatures(
      {
        south: b.getSouth(),
        west: b.getWest(),
        north: b.getNorth(),
        east: b.getEast(),
      },
      { signal: ctrl.signal }
    );

    if (destroyed || ctrl.signal.aborted || res.skippedThrottle) return;
    if (res.features.length === 0 && currentOsmFeatures.length > 0 && !res.fromCache) {
      return;
    }

    currentOsmFeatures = res.features;
    currentExcludedOsmIds = res.excludedOsmIds;
    const nextFilterKey = currentExcludedOsmIds.join(',');
    if (nextFilterKey !== lastExcludedFilterKey) {
      lastExcludedFilterKey = nextFilterKey;
      updateBuildingExclusionFilter(map, currentExcludedOsmIds);
    }
    threeLayerCtrl?.setSemanticFeatures(mergeSemanticFeatures());
  }

  // HUD 狀態同步（指南針旋轉、傾斜角度文字、環繞播放鈕）
  function sync3DHudUI() {
    const compassNeedle = document.getElementById('map-3d-compass-needle');
    if (compassNeedle) {
      const bearing = map.getBearing();
      compassNeedle.style.transform = `rotate(${-bearing}deg)`;
    }
    const tiltLabel = document.getElementById('map-3d-tilt-label');
    if (tiltLabel) {
      tiltLabel.textContent = `${Math.round(map.getPitch())}°`;
    }
    const orbitBtn = document.getElementById('btn-map-3d-orbit');
    if (orbitBtn) {
      orbitBtn.setAttribute('aria-pressed', orbitActive ? 'true' : 'false');
      orbitBtn.classList.toggle('is-active', orbitActive);
    }
  }

  function stopOrbit() {
    orbitActive = false;
    if (orbitRafId !== null) {
      cancelAnimationFrame(orbitRafId);
      orbitRafId = null;
    }
    sync3DHudUI();
  }

  function startOrbit() {
    if (destroyed || orbitActive) return;
    orbitActive = true;
    lastOrbitTs = performance.now();
    sync3DHudUI();

    const step = (ts) => {
      if (!orbitActive || destroyed) return;
      const dt = Math.min(0.08, (ts - lastOrbitTs) / 1000);
      lastOrbitTs = ts;
      map.setBearing((map.getBearing() + dt * 9.5) % 360);
      orbitRafId = requestAnimationFrame(step);
    };
    orbitRafId = requestAnimationFrame(step);
  }

  function bind3DHudControls() {
    const onTiltClick = () => {
      stopOrbit();
      pitchPresetIdx = (pitchPresetIdx + 1) % pitchPresets.length;
      const targetPitch = pitchPresets[pitchPresetIdx];
      const tiltLabel = document.getElementById('map-3d-tilt-label');
      if (tiltLabel) tiltLabel.textContent = `${targetPitch}°`;
      map.easeTo({ pitch: targetPitch, duration: 360, essential: true });
    };
    const onNorthClick = () => {
      stopOrbit();
      map.easeTo({ bearing: 0, duration: 360, essential: true });
    };
    const onOrbitClick = () => {
      if (orbitActive) stopOrbit();
      else startOrbit();
    };

    const btnTilt = document.getElementById('btn-map-3d-tilt');
    const btnNorth = document.getElementById('btn-map-3d-north');
    const btnOrbit = document.getElementById('btn-map-3d-orbit');

    btnTilt?.addEventListener('click', onTiltClick);
    btnNorth?.addEventListener('click', onNorthClick);
    btnOrbit?.addEventListener('click', onOrbitClick);

    domCleanups.push(() => {
      btnTilt?.removeEventListener('click', onTiltClick);
      btnNorth?.removeEventListener('click', onNorthClick);
      btnOrbit?.removeEventListener('click', onOrbitClick);
    });
  }

  // 手機／平板長按新增標點（與 2D 行為一致）
  function bindTouchLongPress() {
    let timer = null;
    let startX = 0;
    let startY = 0;

    const clear = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    };

    const onTouchStart = (ev) => {
      if (!ev.touches || ev.touches.length !== 1) {
        clear();
        return;
      }
      if (isInteractiveMapTarget(ev.target)) {
        clear();
        return;
      }
      const t = ev.touches[0];
      startX = t.clientX;
      startY = t.clientY;
      clear();
      timer = setTimeout(() => {
        timer = null;
        const rect = container.getBoundingClientRect();
        const lngLat = map.unproject([startX - rect.left, startY - rect.top]);
        if (lngLat && Number.isFinite(lngLat.lat) && Number.isFinite(lngLat.lng)) {
          if (navigator.vibrate) navigator.vibrate(30);
          poiCards.hide();
          callbacks.onMapRightClick?.(lngLat.lat, lngLat.lng);
        }
      }, 480);
    };

    const onTouchMove = (ev) => {
      if (!timer || !ev.touches || ev.touches.length !== 1) {
        clear();
        return;
      }
      const t = ev.touches[0];
      if (Math.hypot(t.clientX - startX, t.clientY - startY) > 12) {
        clear();
      }
    };

    container.addEventListener('touchstart', onTouchStart, { capture: true, passive: true });
    container.addEventListener('touchmove', onTouchMove, { capture: true, passive: true });
    container.addEventListener('touchend', clear, { capture: true, passive: true });
    container.addEventListener('touchcancel', clear, { capture: true, passive: true });

    domCleanups.push(() => {
      clear();
      container.removeEventListener('touchstart', onTouchStart, { capture: true });
      container.removeEventListener('touchmove', onTouchMove, { capture: true });
      container.removeEventListener('touchend', clear, { capture: true });
      container.removeEventListener('touchcancel', clear, { capture: true });
    });
  }

  // 監聽 MapLibre 生命週期與互動（拖曳／縮放中完全暫停重建與背景計時器，確保 60fps 絲滑手感！）
  map.on('style.load', () => {
    lastVectorSignature = '';
    mountThreeLayer();
    updateBuildingExclusionFilter(map, currentExcludedOsmIds);
    scheduleViewportEnrichment();
    sync3DHudUI();
  });

  map.on('movestart', () => {
    isUserInteracting = true;
    if (vectorSyncTimer) {
      clearTimeout(vectorSyncTimer);
      vectorSyncTimer = null;
    }
    if (moveEndTimer) {
      clearTimeout(moveEndTimer);
      moveEndTimer = null;
    }
    threeLayerCtrl?.setInteracting(true);
  });

  map.on('moveend', () => {
    isUserInteracting = false;
    threeLayerCtrl?.setInteracting(false);
    sync3DHudUI();
    scheduleViewportEnrichment();
  });

  map.on('idle', () => {
    if (!isUserInteracting) {
      scheduleVectorSync(140);
    }
  });

  let lastSourceDataSyncAt = 0;
  map.on('sourcedata', (ev) => {
    if (isUserInteracting || ev?.sourceId !== 'openmaptiles') return;
    if (ev?.dataType !== 'source' || ev?.sourceDataType === 'metadata' || ev?.sourceDataType === 'visibility') return;
    const now = performance.now();
    if (now - lastSourceDataSyncAt < 650) return;
    if (ev?.isSourceLoaded || ev?.tile) {
      lastSourceDataSyncAt = now;
      scheduleVectorSync(220);
    }
  });

  map.on('rotate', sync3DHudUI);
  map.on('pitch', sync3DHudUI);
  map.on('dragstart', stopOrbit);
  map.on('wheel', stopOrbit);
  map.on('touchstart', stopOrbit);

  // 桌機滑鼠移過底圖 POI 或精雕地標時切換手指游標，清楚回饋可點擊互動
  let lastHoverCheckAt = 0;
  map.on('mousemove', (ev) => {
    const now = performance.now();
    if (now - lastHoverCheckAt < 90) return;
    lastHoverCheckAt = now;
    const hitPoi = poiCards.queryPoiAtPoint(ev.point, ev.lngLat);
    const hitCurated =
      !hitPoi &&
      (findCuratedLandmarkNear(ev.lngLat.lat, ev.lngLat.lng, currentRegionalLandmarks, 28) ||
        findCuratedLandmarkNear(ev.lngLat.lat, ev.lngLat.lng, currentRegionalBridgeProfiles, 36));
    map.getCanvas().style.cursor = hitPoi || hitCurated ? 'pointer' : '';
  });

  // 點擊 3D 底圖：優先偵測底圖 POI 與精雕地標彈出互動加入卡片，空地則收合狀態
  map.on('click', (ev) => {
    if (ev.originalEvent && isInteractiveMapTarget(ev.originalEvent.target)) return;
    hoverPins.collapseUnlocked();

    // 1. 先檢查 OpenFreeMap 底圖 POI 圖示／文字（例：明善寺鐘樓門、白川八幡神社、社務所、餐廳等）
    const clickedPoi = poiCards.queryPoiAtPoint(ev.point, ev.lngLat);
    if (clickedPoi) {
      poiCards.show(clickedPoi, {
        onAdd: ({ lat, lng, name }) => {
          callbacks.onAddBasemapPoi?.(lat, lng, name);
        },
      });
      return;
    }

    // 2. 次順位檢查是否點中精雕區域地標或名橋（例：であい橋、日枝神社、金閣寺、清水寺、平等院等）
    const curatedHit =
      findCuratedLandmarkNear(ev.lngLat.lat, ev.lngLat.lng, currentRegionalLandmarks, 32) ||
      findCuratedLandmarkNear(ev.lngLat.lat, ev.lngLat.lng, currentRegionalBridgeProfiles, 42);
    if (curatedHit) {
      poiCards.show(
        {
          name: curatedHit.name,
          category: curatedHit.category || (curatedHit.bridgeStyle ? '特色名橋' : '精雕地標'),
          subtitle: curatedHit.subtitle || '',
          lat: curatedHit.lat,
          lng: curatedHit.lng,
        },
        {
          onAdd: ({ lat, lng, name }) => {
            callbacks.onAddBasemapPoi?.(lat, lng, name);
          },
        }
      );
      return;
    }

    poiCards.hide();
    callbacks.onMapClick?.(ev.lngLat.lat, ev.lngLat.lng);
  });

  map.on('contextmenu', (ev) => {
    if (ev.originalEvent && isInteractiveMapTarget(ev.originalEvent.target)) return;
    ev.preventDefault();
    hoverPins.collapseUnlocked();
    poiCards.hide();
    callbacks.onMapRightClick?.(ev.lngLat.lat, ev.lngLat.lng);
  });

  // WebGL context 丟失復原防護
  const canvasEl = map.getCanvas();
  const onContextLost = (ev) => {
    ev.preventDefault();
    stopOrbit();
  };
  const onContextRestored = () => {
    mountThreeLayer();
  };
  canvasEl?.addEventListener('webglcontextlost', onContextLost, false);
  canvasEl?.addEventListener('webglcontextrestored', onContextRestored, false);
  domCleanups.push(() => {
    canvasEl?.removeEventListener('webglcontextlost', onContextLost);
    canvasEl?.removeEventListener('webglcontextrestored', onContextRestored);
  });

  bind3DHudControls();
  bindTouchLongPress();
  sync3DHudUI();

  function buildPinHintsFromDays(visibleDays) {
    const hints = [];
    const pts = [];
    const seen = new Set();
    (visibleDays || []).forEach((day) => {
      if (!day || day.visible === false) return;
      (day.pins || []).forEach((pin) => {
        if (!pin || seen.has(pin.id)) return;
        seen.add(pin.id);
        if (Number.isFinite(pin.lat) && Number.isFinite(pin.lng)) {
          pts.push({ lat: pin.lat, lng: pin.lng });
        }
        const hint = classifyPinSemanticHint(pin);
        if (hint) {
          hints.push(hint);
        }
      });
    });
    return { hints, pts };
  }

  function buildRouteSegmentsFromDays(visibleDays, activeDayId) {
    const segs = [];
    (visibleDays || []).forEach((day) => {
      if (!day || day.visible === false) return;
      const isActive = day.id === activeDayId;
      const color = sanitizeHexColor(day.color);
      (day.pins || []).forEach((pin, idx) => {
        const nextPin = day.pins[idx + 1];
        if (!nextPin || !pin.transportToNext) return;
        segs.push({
          dayId: day.id,
          pinIndex: idx,
          color,
          isActive,
          from: { lat: pin.lat, lng: pin.lng },
          to: { lat: nextPin.lat, lng: nextPin.lng },
        });
      });
    });
    return segs;
  }

  return {
    getMap() {
      return map;
    },

    getViewState() {
      const c = map.getCenter();
      return {
        lat: c.lat,
        lng: c.lng,
        zoom2d: to2dZoom(map.getZoom()),
        zoom3d: map.getZoom(),
        pitch: map.getPitch(),
        bearing: map.getBearing(),
      };
    },

    syncTripData({ visibleDays = [], activeDayId = '', handlers = {} }) {
      if (destroyed) return;
      const { hints, pts } = buildPinHintsFromDays(visibleDays);
      currentPinHints = hints;
      currentTripPoints = pts;
      currentRouteSegments = buildRouteSegmentsFromDays(visibleDays, activeDayId);

      void refreshRegionalPacks();
      threeLayerCtrl?.setSemanticFeatures(mergeSemanticFeatures());
      threeLayerCtrl?.setRouteSegments(currentRouteSegments);

      hoverPins.sync({
        visibleDays,
        activeDayId,
        callbacks: {
          onPinClick: handlers.onPinClick,
          onPinImagePreview: handlers.onPinImagePreview,
          onChildSpotClick: handlers.onChildSpotClick,
          onRouteClick: handlers.onRouteClick,
          onFocusPin3D: (lat, lng) => {
            stopOrbit();
            poiCards.hide();
            map.flyTo({
              center: [lng, lat],
              zoom: Math.max(16.4, map.getZoom()),
              pitch: Math.min(maxPitchLimit, 60),
              duration: 720,
              essential: true,
            });
          },
        },
      });
    },

    async setTheme(nextDark) {
      const targetDark = Boolean(nextDark);
      if (destroyed || isDark === targetDark) return;
      isDark = targetDark;
      const nextStyle = await loadSemantic3DStyle({
        dark: isDark,
        excludedOsmIds: currentExcludedOsmIds,
      });
      if (destroyed) return;
      map.setStyle(nextStyle);
    },

    flyTo(lat, lng, zoom2dTarget = 16) {
      if (destroyed || !Number.isFinite(lat) || !Number.isFinite(lng)) return;
      stopOrbit();
      poiCards.hide();
      map.flyTo({
        center: [lng, lat],
        zoom: toMapLibreZoom(zoom2dTarget),
        pitch: Math.min(maxPitchLimit, Math.max(44, map.getPitch())),
        duration: 720,
        essential: true,
      });
    },

    fitBounds(pts, options = {}) {
      if (destroyed || !Array.isArray(pts) || pts.length === 0) return;
      stopOrbit();
      poiCards.hide();
      const maxZoom3d = toMapLibreZoom(options?.maxZoom || 16);
      const topPad = Array.isArray(options?.paddingTopLeft)
        ? options.paddingTopLeft[1] || 70
        : Array.isArray(options?.padding)
          ? options.padding[1] || 70
          : 70;
      const leftPad = Array.isArray(options?.paddingTopLeft)
        ? options.paddingTopLeft[0] || 60
        : Array.isArray(options?.padding)
          ? options.padding[0] || 60
          : 60;
      const bottomPad = Array.isArray(options?.paddingBottomRight)
        ? options.paddingBottomRight[1] || 90
        : Array.isArray(options?.padding)
          ? options.padding[1] || 90
          : 90;
      const rightPad = Array.isArray(options?.paddingBottomRight)
        ? options.paddingBottomRight[0] || 60
        : Array.isArray(options?.padding)
          ? options.padding[0] || 60
          : 60;

      if (pts.length === 1) {
        map.flyTo({
          center: [pts[0][1], pts[0][0]],
          zoom: Math.min(16.2, maxZoom3d),
          pitch: Math.min(maxPitchLimit, Math.max(46, map.getPitch())),
          duration: 720,
          essential: true,
        });
        return;
      }

      const bounds = new maplibregl.LngLatBounds();
      pts.forEach(([la, ln]) => {
        if (Number.isFinite(la) && Number.isFinite(ln)) {
          bounds.extend([ln, la]);
        }
      });
      map.fitBounds(bounds, {
        padding: {
          top: Math.max(48, topPad),
          right: Math.max(36, rightPad),
          bottom: Math.max(64, bottomPad),
          left: Math.max(36, leftPad),
        },
        maxZoom: Math.min(16.5, maxZoom3d),
        pitch: Math.min(maxPitchLimit, Math.max(46, map.getPitch())),
        duration: 720,
        essential: true,
      });
    },

    showUserLocation(lat, lng) {
      if (destroyed || !Number.isFinite(lat) || !Number.isFinite(lng)) return;
      if (userLocationMarker) {
        userLocationMarker.setLngLat([lng, lat]);
        return;
      }
      const el = document.createElement('div');
      el.className = 'user-loc-3d-dot';
      el.innerHTML = '<span class="user-loc-3d-pulse"></span><span class="user-loc-3d-core"></span>';
      userLocationMarker = new maplibregl.Marker({ element: el, anchor: 'center' })
        .setLngLat([lng, lat])
        .addTo(map);
    },

    clearUserLocation() {
      if (userLocationMarker) {
        userLocationMarker.remove();
        userLocationMarker = null;
      }
    },

    unlockPin(dayId, pinId) {
      hoverPins.unlockPin(dayId, pinId);
    },

    clearUnlocked() {
      hoverPins.collapseUnlocked();
      poiCards.hide();
    },

    resize() {
      if (!destroyed) {
        map.resize();
      }
    },

    destroy() {
      if (destroyed) return;
      destroyed = true;
      stopOrbit();
      if (moveEndTimer) {
        clearTimeout(moveEndTimer);
        moveEndTimer = null;
      }
      if (vectorSyncTimer) {
        clearTimeout(vectorSyncTimer);
        vectorSyncTimer = null;
      }
      if (osmTimer) {
        clearTimeout(osmTimer);
        osmTimer = null;
      }
      if (osmAbortCtrl) {
        osmAbortCtrl.abort();
        osmAbortCtrl = null;
      }
      domCleanups.forEach((fn) => {
        try {
          fn();
        } catch {
          // ignore
        }
      });
      domCleanups = [];
      if (userLocationMarker) {
        userLocationMarker.remove();
        userLocationMarker = null;
      }
      poiCards.destroy();
      hoverPins.destroy();
      threeLayerCtrl?.dispose();
      threeLayerCtrl = null;
      try {
        map.remove();
      } catch {
        // ignore
      }
    },
  };
}
