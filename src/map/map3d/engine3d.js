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

/**
 * 漫旅 3D 實景地圖引擎控制器（由 mapInit.js 動態 lazy import 載入，不影響 2D 首屏效能）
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
  let currentOsmFeatures = [];
  let currentExcludedOsmIds = [];
  let currentPinHints = [];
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

  function mergeSemanticFeatures() {
    // 若同一地點附近 40m 內 Overpass 已有實測語意模型，避免與行程名稱推斷模型重複疊加
    const merged = [...currentOsmFeatures];
    for (const hint of currentPinHints) {
      const hasNearbyOsm = currentOsmFeatures.some((f) => {
        if (f.kind === 'tree') return false;
        const dLat = (f.lat - hint.lat) * 111320;
        const dLng = (f.lng - hint.lng) * 111320 * Math.cos((hint.lat * Math.PI) / 180);
        return Math.hypot(dLat, dLng) < 42;
      });
      if (!hasNearbyOsm) {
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
    threeLayerCtrl.setRouteSegments(currentRouteSegments);

    try {
      // 放在地圖文字標籤之下或最頂層，確保立體模型與空中弧線不被建築遮擋且與 3D 建築正確深度測試
      map.addLayer(threeLayerCtrl.layer);
    } catch (err) {
      console.warn('[TripCanvas 3D] addLayer warning:', err);
    }
  }

  function scheduleOsmFetch() {
    if (destroyed) return;
    if (moveEndTimer) {
      clearTimeout(moveEndTimer);
    }
    moveEndTimer = setTimeout(() => {
      moveEndTimer = null;
      void refreshOsmSemanticsForViewport();
    }, 520);
  }

  async function refreshOsmSemanticsForViewport() {
    if (destroyed) return;
    if (map.getZoom() < 13.2) return;

    const c = map.getCenter();
    threeLayerCtrl?.setOrigin(c.lng, c.lat);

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
    scheduleOsmFetch();
    sync3DHudUI();
  });

  map.on('moveend', () => {
    sync3DHudUI();
    scheduleOsmFetch();
  });

  map.on('rotate', sync3DHudUI);
  map.on('pitch', sync3DHudUI);
  map.on('dragstart', stopOrbit);
  map.on('wheel', stopOrbit);
  map.on('touchstart', stopOrbit);

  map.on('click', (ev) => {
    if (ev.originalEvent && isInteractiveMapTarget(ev.originalEvent.target)) return;
    hoverPins.collapseUnlocked();
    callbacks.onMapClick?.(ev.lngLat.lat, ev.lngLat.lng);
  });

  map.on('contextmenu', (ev) => {
    if (ev.originalEvent && isInteractiveMapTarget(ev.originalEvent.target)) return;
    ev.preventDefault();
    hoverPins.collapseUnlocked();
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
    const seen = new Set();
    (visibleDays || []).forEach((day) => {
      if (!day || day.visible === false) return;
      (day.pins || []).forEach((pin) => {
        if (!pin || seen.has(pin.id)) return;
        const hint = classifyPinSemanticHint(pin);
        if (hint) {
          seen.add(pin.id);
          hints.push(hint);
        }
      });
    });
    return hints;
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
      currentPinHints = buildPinHintsFromDays(visibleDays);
      currentRouteSegments = buildRouteSegmentsFromDays(visibleDays, activeDayId);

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
            map.flyTo({
              center: [lng, lat],
              zoom: Math.max(16.4, map.getZoom()),
              pitch: 64,
              duration: 750,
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
      map.flyTo({
        center: [lng, lat],
        zoom: toMapLibreZoom(zoom2dTarget),
        pitch: Math.max(48, map.getPitch()),
        duration: 720,
      });
    },

    fitBounds(pts, options = {}) {
      if (destroyed || !Array.isArray(pts) || pts.length === 0) return;
      stopOrbit();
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
          pitch: Math.max(52, map.getPitch()),
          duration: 720,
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
        pitch: Math.max(52, map.getPitch()),
        duration: 720,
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
