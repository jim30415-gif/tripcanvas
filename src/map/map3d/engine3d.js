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

  let osmAbortCtrl = null;
  let moveEndTimer = null;
  let vectorSyncTimer = null;
  let currentRegionalLandmarks = [];
  let currentRegionalBridgeProfiles = [];
  let currentHistoricDistricts = [];
  let currentVectorBridges = [];
  let currentHistoricFootprints = [];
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
    pitch: PITCH_PRESETS[pitchPresetIdx],
    bearing: -14,
    maxPitch: 66,
    minZoom: 2,
    maxZoom: 19.5,
    antialias: true,
    dragRotate: true,
    touchPitch: true,
    attributionControl: { compact: true },
  });

  const hoverPins = createHoverPins3DManager({ map, maplibregl });
  const poiCards = createPoi3DCardManager({ map, maplibregl });

  /**
   * 合併各層語意模型（優先序：區域精雕地標 > 實測向量橋樑 > Overpass 語意建築 > 行程標點名稱備援）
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

    // 3. Overpass 補充地標（避開已精雕的區域地標與向量橋樑，杜絕重疊）
    for (const osmFeat of currentOsmFeatures) {
      if (osmFeat.kind === 'bridge') {
        const hasVectorBridge = currentVectorBridges.some(
          (vb) => approxMeters(vb.lat, vb.lng, osmFeat.lat, osmFeat.lng) < 45
        );
        if (hasVectorBridge) continue;
      }
      if (osmFeat.kind !== 'tree') {
        const hasCurated = currentRegionalLandmarks.some(
          (lm) => approxMeters(lm.lat, lm.lng, osmFeat.lat, osmFeat.lng) < 38
        );
        if (hasCurated) continue;
      }
      merged.push(osmFeat);
    }

    // 4. 行程標點名稱／插畫備援（僅於附近 48m 無精雕地標、實測橋樑或 Overpass 模型時補位）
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

  /**
   * 0 延遲讀取 MapLibre 已載入的向量瓦片：
   * 1) 擷取真實橋樑折線（brunnel=bridge）並套用名橋建築樣式（懸索吊橋／朱紅拱橋／和風木橋）
   * 2) 擷取白川鄉與古街區域內每一棟真實建築多邊形，自動加裝合掌造茅草頂或燻瓦屋頂
   * 3) 對與精雕地標重疊的底圖方塊嘗試以 feature-state 壓平隱藏
   */
  function syncVectorTileEnhancements() {
    if (destroyed || map.getZoom() < 12.6) {
      if (currentVectorBridges.length || currentHistoricFootprints.length) {
        currentVectorBridges = [];
        currentHistoricFootprints = [];
        threeLayerCtrl?.setSemanticFeatures(mergeSemanticFeatures());
        threeLayerCtrl?.setHistoricRoofFootprints([]);
      }
      return;
    }

    const vectorSourceName = map.getStyle()?.sources?.openmaptiles ? 'openmaptiles' : null;
    if (!vectorSourceName) return;

    // 1. 實測向量橋樑（100% 精準對齊河川與兩岸道路）
    const nextBridges = [];
    const seenBridgeKeys = new Set();
    try {
      const roadFeats = map.querySourceFeatures(vectorSourceName, {
        sourceLayer: 'transportation',
        filter: ['==', 'brunnel', 'bridge'],
      });
      for (const f of roadFeats) {
        const geom = f.geometry;
        if (!geom) continue;
        const lines =
          geom.type === 'LineString'
            ? [geom.coordinates]
            : geom.type === 'MultiLineString'
              ? geom.coordinates
              : [];
        const cls = String(f.properties?.class || '').toLowerCase();

        for (const line of lines) {
          if (!Array.isArray(line) || line.length < 2) continue;
          const coords = line.map(([ln, la]) => [la, ln]);
          const mid = coords[Math.floor(coords.length / 2)];
          const start = coords[0];
          const end = coords[coords.length - 1];
          const spanLen = approxMeters(start[0], start[1], end[0], end[1]);
          if (spanLen < 12) continue;

          // 以起終點對稱鍵去重（避免跨瓦片邊界重複繪製）
          const kA = `${start[0].toFixed(4)},${start[1].toFixed(4)}`;
          const kB = `${end[0].toFixed(4)},${end[1].toFixed(4)}`;
          const key = kA < kB ? `${kA}|${kB}` : `${kB}|${kA}`;
          if (seenBridgeKeys.has(key)) continue;
          seenBridgeKeys.add(key);

          const profile = matchCuratedBridgeProfile(mid[0], mid[1], currentRegionalBridgeProfiles);
          const defaultWidth =
            cls === 'path' || cls === 'footway'
              ? 4.4
              : cls === 'motorway' || cls === 'trunk'
                ? 13
                : cls === 'rail'
                  ? 7.5
                  : 8.8;

          nextBridges.push({
            id: `vbridge:${key}`,
            kind: 'bridge',
            name: profile?.name || '橋樑',
            subtitle: profile?.subtitle || '',
            lat: mid[0],
            lng: mid[1],
            coords,
            bridgeStyle: profile?.bridgeStyle || (cls === 'path' ? 'traditional_wood' : 'modern_girder'),
            isHistoricRed: Boolean(profile?.isHistoricRed),
            hasSanNoMa: Boolean(profile?.hasSanNoMa),
            deckWidth: profile?.deckWidth || defaultWidth,
            towerColor: profile?.towerColor,
            primaryColor: profile?.primaryColor,
          });
          if (nextBridges.length >= 60) break;
        }
        if (nextBridges.length >= 60) break;
      }
    } catch {
      // 瓦片載入中靜默略過
    }

    // 2. 歷史風貌區真實建築足跡自動升級合掌造／燻瓦屋頂 ＋ 精雕地標底下壓平
    const nextRoofs = [];
    const seenRoofKeys = new Set();
    if (currentHistoricDistricts.length > 0 || currentRegionalLandmarks.length > 0) {
      try {
        const bldFeats = map.querySourceFeatures(vectorSourceName, {
          sourceLayer: 'building',
        });
        for (const f of bldFeats) {
          const geom = f.geometry;
          if (!geom) continue;
          const rings =
            geom.type === 'Polygon'
              ? [geom.coordinates[0]]
              : geom.type === 'MultiPolygon'
                ? geom.coordinates.map((p) => p[0])
                : [];
          const renderH = Number(f.properties?.render_height) || 6.2;

          for (const ring of rings) {
            const analyzed = analyzeBuildingRing(ring);
            if (!analyzed) continue;

            // 若該底圖建築被我們的精雕地標取代，嘗試用 feature-state 隱藏平頂方塊
            const overlapsLandmark = currentRegionalLandmarks.some(
              (lm) => approxMeters(lm.lat, lm.lng, analyzed.lat, analyzed.lng) < Math.max(16, (lm.width || 18) * 0.65)
            );
            if (overlapsLandmark) {
              if (f.id != null) {
                try {
                  map.setFeatureState({ source: vectorSourceName, sourceLayer: 'building', id: f.id }, { hidden3d: true });
                } catch {
                  // ignore
                }
              }
              continue;
            }

            // 檢查是否位於白川鄉合掌村或傳統町家保護區
            const district = matchHistoricDistrict(analyzed.lat, analyzed.lng, currentHistoricDistricts);
            if (!district) continue;

            // 過濾過小棚架或超大現代建物
            if (analyzed.widthMeters < 4.5 || analyzed.depthMeters < 4.2 || analyzed.widthMeters > 32) continue;

            const rKey = `${analyzed.lat.toFixed(5)},${analyzed.lng.toFixed(5)}`;
            if (seenRoofKeys.has(rKey)) continue;
            seenRoofKeys.add(rKey);

            nextRoofs.push({
              ...analyzed,
              baseHeight: renderH,
              districtStyle: district.style,
            });
            if (nextRoofs.length >= 160) break;
          }
          if (nextRoofs.length >= 160) break;
        }
      } catch {
        // ignore
      }
    }

    currentVectorBridges = nextBridges;
    currentHistoricFootprints = nextRoofs;
    threeLayerCtrl?.setSemanticFeatures(mergeSemanticFeatures());
    threeLayerCtrl?.setHistoricRoofFootprints(currentHistoricFootprints);
  }

  function scheduleVectorSync(delayMs = 240) {
    if (destroyed) return;
    if (vectorSyncTimer) clearTimeout(vectorSyncTimer);
    vectorSyncTimer = setTimeout(() => {
      vectorSyncTimer = null;
      syncVectorTileEnhancements();
    }, delayMs);
  }

  function scheduleViewportEnrichment() {
    if (destroyed) return;
    if (moveEndTimer) clearTimeout(moveEndTimer);
    moveEndTimer = setTimeout(() => {
      moveEndTimer = null;
      void (async () => {
        const c = map.getCenter();
        threeLayerCtrl?.setOrigin(c.lng, c.lat);
        await refreshRegionalPacks();
        syncVectorTileEnhancements();
        await refreshOsmSemanticsForViewport();
      })();
    }, 420);
  }

  async function refreshOsmSemanticsForViewport() {
    if (destroyed) return;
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
    updateBuildingExclusionFilter(map, currentExcludedOsmIds);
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
      pitchPresetIdx = (pitchPresetIdx + 1) % PITCH_PRESETS.length;
      const targetPitch = PITCH_PRESETS[pitchPresetIdx];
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

  // 監聽 MapLibre 生命週期與互動
  map.on('style.load', () => {
    mountThreeLayer();
    updateBuildingExclusionFilter(map, currentExcludedOsmIds);
    scheduleViewportEnrichment();
    sync3DHudUI();
  });

  map.on('idle', () => {
    scheduleVectorSync(120);
  });

  map.on('moveend', () => {
    sync3DHudUI();
    scheduleViewportEnrichment();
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
              pitch: 60,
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
        pitch: Math.max(46, map.getPitch()),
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
          pitch: Math.max(50, map.getPitch()),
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
        pitch: Math.max(50, map.getPitch()),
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
