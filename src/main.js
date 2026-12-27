import '../styles/main.css';

import { DAY_COLORS } from './config/constants.js';
import {
  getState,
  getActiveTrip,
  getWorkspace,
  saveState,
  setGlobalQuotaErrorHandler,
  hydrateFromIndexedDBIfNeeded,
  createNewTrip,
  switchTrip,
  serializeStateForExport,
  parseImportedState,
} from './state/store.js';
import { getActiveDay } from './state/selectors.js';
import { resolvePendingSegments } from './services/routeManager.js';
import { initDriveSync } from './services/driveSync.js';
import { fetchPlaceDetailsById, reverseGeocode } from './services/geocoder.js';
import {
  initMap,
  getMapZoom,
  getOverlayGroup,
  invalidateMapSize,
  fitBoundsToPoints,
  flyToPoint,
  isMapAnimatingZoom,
  onNextMapZoomEnd,
  showBasemapPoiPopover,
  hideBasemapPoiPopover,
  showUserLocationMarker,
  applyMapTheme,
  is3DMode,
  set3DMode,
  sync3DMapTripData,
  unlock3DPin,
  clear3DUnlockedState,
} from './map/mapInit.js';
import {
  clearUnlockedPinState,
  isPinRepositioning,
  renderVisibleDaysPinsOnMap,
  unlockPinOnMap,
  wasPinRecentlyDragged,
} from './map/pinRenderer.js';
import { drawRouteSegmentOnMap } from './map/routeRenderer.js';
import { renderLeftPanel } from './ui/leftPanel.js';
import { renderRightPanel, closeDesktopExpenseSheet } from './ui/rightPanel.js';
import { openPinDetailModal, bindPinModalEvents } from './ui/pinModal.js';
import { openTransportModal, bindTransportModalEvents } from './ui/transportModal.js';
import { openExportModal, bindExportModalEvents } from './ui/exportModal.js';
import { bindSearchBarEvents } from './ui/searchBar.js';
import { bindTripsDrawerEvents, closeTripsDrawer, renderTripsDrawer } from './ui/tripsDrawer.js';
import { bindDriveSyncUI } from './ui/driveSyncUI.js';
import {
  setMobileTab,
  bindMobileNav,
  renderMobileHud,
  closeAllMobileOverlays,
  hasOpenMobileOverlay,
  getMobileFitBoundsOptions,
} from './ui/mobileNav.js';
import { initTheme } from './ui/theme.js';
import { initNightSky, syncNightSkyActive } from './ui/nightSky.js';
import { isCustomDialogOpen, openCustomDialog, showToast } from './ui/dialog.js';
import { bindImageLightboxEvents, isImageLightboxOpen, openImageLightbox } from './ui/imageLightbox.js';
import { findDensePinClusters } from './utils/clusterZoom.js';
import { buildGoogleMapsPlaceUrl } from './utils/geo.js';
import { slimWorkspaceUploadedImages } from './utils/imageOptimizer.js';
import {
  bindGlobalImageFallback,
  refreshIcons,
  renderImageContent,
  sanitizeHexColor,
  uid,
} from './utils/format.js';

const MAX_IMPORT_FILE_BYTES = 25 * 1024 * 1024;

let isLeftCollapsed = false;
let isRightCollapsed = false;

function getDesktopFitBoundsOptions(maxZoom = 15) {
  if (typeof window === 'undefined' || window.innerWidth < 1024) {
    return { padding: [70, 70], maxZoom };
  }
  const leftEl = document.getElementById('panel-left');
  const rightEl = document.getElementById('panel-right');
  const leftW = !isLeftCollapsed && leftEl ? leftEl.getBoundingClientRect().width : 0;
  const rightW = !isRightCollapsed && rightEl ? rightEl.getBoundingClientRect().width : 0;
  return {
    paddingTopLeft: [Math.round(leftW + 46), 72],
    paddingBottomRight: [Math.round(rightW + 46), 88],
    maxZoom,
  };
}

function syncDesktopSidebarCollapseUI() {
  const appMain = document.getElementById('app-main');
  const leftPanel = document.getElementById('panel-left');
  const rightPanel = document.getElementById('panel-right');
  const btnLeft = document.getElementById('btn-collapse-left');
  const btnRight = document.getElementById('btn-collapse-right');
  const iconLeft = document.getElementById('icon-collapse-left');
  const iconRight = document.getElementById('icon-collapse-right');
  const btnFs = document.getElementById('btn-toggle-map-fullscreen');
  const iconFs = document.getElementById('icon-map-fullscreen');

  appMain?.classList.toggle('desktop-left-collapsed', isLeftCollapsed);
  appMain?.classList.toggle('desktop-right-collapsed', isRightCollapsed);
  leftPanel?.classList.toggle('desktop-collapsed', isLeftCollapsed);
  rightPanel?.classList.toggle('desktop-collapsed', isRightCollapsed);

  const replaceLucideIcon = (el, nextName) => {
    if (!el || el.getAttribute('data-lucide') === nextName) return;
    el.setAttribute('data-lucide', nextName);
    el.removeAttribute('data-lucide-rendered');
    refreshIcons(el.parentElement || document);
  };

  if (btnLeft) {
    btnLeft.setAttribute('aria-expanded', String(!isLeftCollapsed));
    btnLeft.title = isLeftCollapsed ? '展開左側行程清單' : '收合左側行程清單';
  }
  replaceLucideIcon(iconLeft, isLeftCollapsed ? 'chevron-right' : 'chevron-left');

  if (btnRight) {
    btnRight.setAttribute('aria-expanded', String(!isRightCollapsed));
    btnRight.title = isRightCollapsed ? '展開右側天數圖層' : '收合右側天數圖層';
  }
  replaceLucideIcon(iconRight, isRightCollapsed ? 'chevron-left' : 'chevron-right');

  const isFullscreenMap = isLeftCollapsed && isRightCollapsed;
  if (btnFs) {
    btnFs.setAttribute('aria-pressed', String(isFullscreenMap));
    btnFs.title = isFullscreenMap ? '還原左右側欄' : '全螢幕地圖（收合左右側欄）';
  }
  replaceLucideIcon(iconFs, isFullscreenMap ? 'minimize-2' : 'maximize-2');

  invalidateMapSize();
  setTimeout(() => invalidateMapSize(), 260);
}

function updateMapHeaderUI() {
  const state = getState();
  const day = getActiveDay(state);
  const activeTrip = getActiveTrip();
  if (!day) return;

  document.getElementById('map-active-day-dot').style.backgroundColor = sanitizeHexColor(day.color);
  document.getElementById('map-active-day-name').textContent = day.name;

  const tripBadge = document.getElementById('header-active-trip-badge');
  if (tripBadge && activeTrip) {
    tripBadge.textContent = activeTrip.name;
    tripBadge.title = `目前計畫：${activeTrip.name}（點左側選單切換或新增計畫）`;
  }
}

const pinResolveSeq = new Map();
const pinResolveControllers = new Map();

function abortPinResolve(pinId) {
  const prevCtrl = pinResolveControllers.get(pinId);
  if (prevCtrl) {
    prevCtrl.abort();
    pinResolveControllers.delete(pinId);
  }
}

function invalidateAdjacentAutoRoutes(day, pinIdx) {
  const invalidateAutoSegment = (seg) => {
    if (!seg) return;
    if (seg.status === 'manual') {
      // 手動貼路公車在鄰近標點移動後需重新貼合新馬路，保留使用者填寫的路線名、時間與費用
      if (seg.mode === 'transit' && seg.roadSnapped) {
        seg.encodedPolyline = '';
      }
      return;
    }
    seg.encodedPolyline = '';
    seg.status = 'pending';
    if (seg.mode === 'transit') {
      seg.segments = [];
    }
  };
  if (pinIdx > 0) invalidateAutoSegment(day.pins[pinIdx - 1]?.transportToNext);
  if (pinIdx < day.pins.length - 1) invalidateAutoSegment(day.pins[pinIdx]?.transportToNext);
}

function resolvePinPlaceAndSnap(dayId, pinId, lat, lng, { isMove = false } = {}) {
  abortPinResolve(pinId);
  const seq = (pinResolveSeq.get(pinId) || 0) + 1;
  pinResolveSeq.set(pinId, seq);

  const ctrl = new AbortController();
  pinResolveControllers.set(pinId, ctrl);
  const targetTripId = getActiveTrip()?.id;

  reverseGeocode(lat, lng, { zoom: getMapZoom(), signal: ctrl.signal })
    .then((resolved) => {
      if (pinResolveControllers.get(pinId) === ctrl) {
        pinResolveControllers.delete(pinId);
      }
      if (pinResolveSeq.get(pinId) !== seq || getActiveTrip()?.id !== targetTripId) return;
      const niceName = typeof resolved === 'string' ? resolved : resolved?.name;
      if (!niceName) return;

      const placeId = typeof resolved === 'object' ? resolved?.placeId || '' : '';
      const countryCode = typeof resolved === 'object' ? resolved?.countryCode || '' : '';
      const candidates =
        typeof resolved === 'object' && Array.isArray(resolved?.candidates) ? resolved.candidates : [];
      const snapped = typeof resolved === 'object' && resolved?.snapped === true;
      const snapLat = typeof resolved === 'object' ? Number(resolved?.lat) : NaN;
      const snapLng = typeof resolved === 'object' ? Number(resolved?.lng) : NaN;

      const latestDay = getState().days.find((d) => d.id === dayId);
      const pinIdx = latestDay?.pins.findIndex((p) => p.id === pinId) ?? -1;
      if (!latestDay || pinIdx === -1) return;
      const pin = latestDay.pins[pinIdx];

      // 即使已自訂名稱，仍可補記尚未紀錄的國家代碼供後續搜尋排序參考
      if (countryCode && !pin.countryCode) {
        pin.countryCode = countryCode;
      }

      // 若使用者已手動自訂名稱，移動或異步解析皆不得覆蓋
      if (pin.nameCustomized === true) return;

      pin.name = niceName;
      if (placeId) pin.placeId = placeId;
      else delete pin.placeId;
      if (countryCode) pin.countryCode = countryCode;

      if (candidates.length > 1) pin.nearbyCandidates = candidates;
      else delete pin.nearbyCandidates;

      let didSnap = false;
      if (snapped && Number.isFinite(snapLat) && Number.isFinite(snapLng)) {
        const nextLat = Number(snapLat.toFixed(6));
        const nextLng = Number(snapLng.toFixed(6));
        if (Math.abs(pin.lat - nextLat) > 1e-6 || Math.abs(pin.lng - nextLng) > 1e-6) {
          pin.lat = nextLat;
          pin.lng = nextLng;
          invalidateAdjacentAutoRoutes(latestDay, pinIdx);
          didSnap = true;
        } else {
          didSnap = true;
        }
      }

      saveState((msg) => showToast(msg, 'error'));
      renderLeft();
      renderMapLayers();
      if (didSnap) {
        triggerBackgroundResolve(true);
      }

      if (isMove) {
        showToast(didSnap ? `已吸附至「${pin.name}」` : `已更新地標名稱為「${pin.name}」`, 'success');
      } else if (didSnap) {
        showToast(`已自動吸附至「${pin.name}」`, 'success');
      }
    })
    .catch((err) => {
      if (pinResolveControllers.get(pinId) === ctrl) {
        pinResolveControllers.delete(pinId);
      }
      if (err?.name !== 'AbortError') {
        console.warn('[TripCanvas] reverseGeocode error:', err);
      }
    });
}

function movePinToCoordinate(dayId, pinId, lat, lng) {
  mapRenderDeferredForDrag = false;
  const state = getState();
  const day = state.days.find((d) => d.id === dayId);
  if (!day) return;
  const idx = day.pins.findIndex((p) => p.id === pinId);
  if (idx === -1) return;

  const pin = day.pins[idx];
  pin.lat = Number(lat.toFixed(6));
  pin.lng = Number(lng.toFixed(6));
  delete pin.placeId;
  delete pin.nearbyCandidates;

  // 將相連的自動路線標記為待重算，讓路徑自動貼合新座標（保留手動紀錄與交通支出）
  invalidateAdjacentAutoRoutes(day, idx);

  saveState((msg) => showToast(msg, 'error'));
  renderAll();
  triggerBackgroundResolve(true);

  if (pin.nameCustomized === true) {
    // 已手動更改過名稱：取消任何尚未回傳的舊地標查詢，並保留使用者自訂名稱與精準落點
    abortPinResolve(pin.id);
    pinResolveSeq.set(pin.id, (pinResolveSeq.get(pin.id) || 0) + 1);
    showToast(`已調整「${pin.name}」地圖位置`, 'success');
    return;
  }

  // 尚未手動改名：依新落點重新辨識並吸附至鄰近地標，自動更新預設名稱
  showToast('已調整位置，更新地標名稱中…', 'info');
  resolvePinPlaceAndSnap(dayId, pin.id, pin.lat, pin.lng, { isMove: true });
}

let mapRenderDeferred = false;
let mapRenderDeferredForDrag = false;

function flushDeferredDragRender() {
  if (!mapRenderDeferredForDrag) return;
  queueMicrotask(() => {
    if (mapRenderDeferredForDrag && !isPinRepositioning()) {
      mapRenderDeferredForDrag = false;
      renderMapLayers();
    }
  });
}

let activeChildSpotPreviewCtx = null;
let activeChildPickRequest = null;

function closeChildSpotPreviewModal() {
  document.getElementById('modal-childspot-preview')?.classList.add('hidden');
  activeChildSpotPreviewCtx = null;
}

function previewPinOrChildImage(dayId, pinId, childId = null) {
  const state = getState();
  const day = state.days.find((d) => d.id === dayId);
  const pin = day?.pins.find((p) => p.id === pinId);
  if (!pin) return;

  if (childId) {
    const child = (pin.childSpots || []).find((c) => c.id === childId);
    if (!child?.image) return;
    openImageLightbox(child.image, {
      title: `${pin.name} · ${child.name}`,
      onEdit: () => openPinDetailModal(dayId, pinId, { focusChildId: childId }),
    });
    return;
  }

  if (!pin.image) return;
  openImageLightbox(pin.image, {
    title: pin.name,
    onEdit: () => openPinDetailModal(dayId, pinId),
  });
}

function openChildSpotPreviewModal(dayId, pinId, childId) {
  const state = getState();
  const day = state.days.find((d) => d.id === dayId);
  const pin = day?.pins.find((p) => p.id === pinId);
  const child = (pin?.childSpots || []).find((c) => c.id === childId);
  if (!day || !pin || !child) return;

  activeChildSpotPreviewCtx = { dayId, pinId, childId };
  const modal = document.getElementById('modal-childspot-preview');
  const thumbEl = document.getElementById('childspot-preview-thumb');
  const parentEl = document.getElementById('childspot-preview-parent');
  const titleEl = document.getElementById('childspot-preview-title');
  const notesEl = document.getElementById('childspot-preview-notes');
  const posBadgeEl = document.getElementById('childspot-preview-pos-badge');
  const resetBtn = document.getElementById('btn-childspot-preview-reset-pos');
  const gmapsLink = document.getElementById('btn-childspot-preview-gmaps');
  if (!modal) return;

  const safeColor = sanitizeHexColor(day.color);
  if (thumbEl) {
    if (child.image) {
      thumbEl.innerHTML = renderImageContent(child.image, 'w-full h-full');
      thumbEl.classList.add('cursor-zoom-in');
      thumbEl.setAttribute('title', '點擊查看完整圖案');
      thumbEl.onclick = () => previewPinOrChildImage(dayId, pinId, childId);
    } else {
      thumbEl.innerHTML = `<span class="w-8 h-8 rounded-full flex items-center justify-center text-white shadow-xs" style="background:${safeColor};"><i data-lucide="sparkles" class="w-4 h-4"></i></span>`;
      thumbEl.classList.remove('cursor-zoom-in');
      thumbEl.removeAttribute('title');
      thumbEl.onclick = null;
    }
  }

  if (parentEl) parentEl.textContent = `${day.name} · ${pin.name} 的子景點`;
  if (titleEl) titleEl.textContent = child.name;
  if (notesEl) {
    notesEl.textContent = child.notes || '尚未填寫備註，可點右下角「編輯子景點」補充說明或更換圖示。';
    notesEl.classList.toggle('text-owl-muted', !child.notes);
  }

  const hasCustom = Boolean(child.customPosition && Number.isFinite(child.lat) && Number.isFinite(child.lng));
  if (posBadgeEl) {
    posBadgeEl.textContent = hasCustom
      ? `📍 自訂展開位置（${child.lat.toFixed(5)}, ${child.lng.toFixed(5)}）· 可在地圖直接拖曳調整`
      : '✨ 預設於母景點旁展開（在地圖拖曳氣泡即可自訂彈開位置）';
  }
  resetBtn?.classList.toggle('hidden', !hasCustom);

  if (gmapsLink) {
    gmapsLink.href = buildGoogleMapsPlaceUrl({
      name: `${pin.name} ${child.name}`,
      lat: hasCustom ? child.lat : pin.lat,
      lng: hasCustom ? child.lng : pin.lng,
    });
  }

  modal.classList.remove('hidden');
  refreshIcons(modal);
}

function moveChildSpotToCoordinate(dayId, pinId, childId, lat, lng) {
  mapRenderDeferredForDrag = false;
  const state = getState();
  const day = state.days.find((d) => d.id === dayId);
  const pin = day?.pins.find((p) => p.id === pinId);
  const child = (pin?.childSpots || []).find((c) => c.id === childId);
  if (!child) return;

  child.customPosition = true;
  child.lat = Number(lat.toFixed(6));
  child.lng = Number(lng.toFixed(6));
  saveState((msg) => showToast(msg, 'error'));
  unlockPinOnMap(dayId, pinId, { animate: false });
  renderAll();
  showToast(`已將子景點「${child.name}」定點至新位置（可於設定恢復預設）`, 'success');
}

function startChildSpotMapPick({ childName, parentLat, parentLng, onPicked, onCancel }) {
  cancelChildSpotMapPick(false);
  activeChildPickRequest = { onPicked, onCancel };
  const banner = document.getElementById('child-spot-pick-banner');
  const textEl = document.getElementById('child-spot-pick-text');
  const panelMap = document.getElementById('panel-map');
  if (textEl) {
    textEl.textContent = `請點擊地圖指定子景點「${childName || '子景點'}」的彈開位置`;
  }
  banner?.classList.remove('hidden');
  panelMap?.classList.add('child-pick-mode');
  refreshIcons(banner);

  if (Number.isFinite(parentLat) && Number.isFinite(parentLng)) {
    const z = getMapZoom();
    flyToPoint(parentLat, parentLng, Math.max(16, Number.isFinite(z) ? z : 16));
  }
}

function cancelChildSpotMapPick(notifyCancel = true) {
  const req = activeChildPickRequest;
  activeChildPickRequest = null;
  document.getElementById('child-spot-pick-banner')?.classList.add('hidden');
  document.getElementById('panel-map')?.classList.remove('child-pick-mode');
  if (notifyCancel && typeof req?.onCancel === 'function') {
    req.onCancel();
  }
}

function consumeChildSpotMapPick(lat, lng) {
  if (!activeChildPickRequest) return false;
  const req = activeChildPickRequest;
  activeChildPickRequest = null;
  document.getElementById('child-spot-pick-banner')?.classList.add('hidden');
  document.getElementById('panel-map')?.classList.remove('child-pick-mode');
  if (typeof req.onPicked === 'function') {
    req.onPicked(lat, lng);
  }
  return true;
}

function build3DTripSyncPayload() {
  const state = getState();
  const visibleDays = state.days.filter((day) => day.visible);
  return {
    visibleDays,
    activeDayId: state.activeDayId,
    handlers: {
      onPinClick: (dId, pinId) => openPinDetailModal(dId, pinId),
      onPinImagePreview: (dId, pinId, childId) => previewPinOrChildImage(dId, pinId, childId || null),
      onChildSpotClick: (dId, pinId, childId) => openChildSpotPreviewModal(dId, pinId, childId),
      onRouteClick: (dId, pIdx) => openTransportModal(dId, pIdx),
    },
  };
}

async function toggle3DMapView() {
  const btn = document.getElementById('btn-toggle-map-3d');
  if (btn?.dataset.loading === 'true') return;
  const nextEnabled = !is3DMode();

  if (btn) {
    btn.dataset.loading = 'true';
    btn.classList.add('opacity-70', 'pointer-events-none');
  }
  try {
    if (nextEnabled) {
      if (window.innerWidth < 1024 && hasOpenMobileOverlay()) {
        closeAllMobileOverlays();
      }
      closeDesktopExpenseSheet();
      await set3DMode(true, build3DTripSyncPayload());
      refreshIcons();
      showToast('已開啟 3D 實景模式：拖曳旋轉、雙指／右鍵傾斜檢視立體建築與空中航線', 'success');
    } else {
      await set3DMode(false);
      renderMapLayers();
      showToast('已切換回 2D 平面地圖', 'info');
    }
  } catch (err) {
    console.warn('[TripCanvas] toggle3DMapView error:', err);
    if (err?.message === 'WEBGL_UNSUPPORTED') {
      showToast('目前裝置或瀏覽器未啟用 WebGL，無法開啟 3D 實景模式', 'error');
    } else {
      showToast('開啟 3D 模式時發生異常，已維持 2D 地圖', 'error');
    }
  } finally {
    if (btn) {
      delete btn.dataset.loading;
      btn.classList.remove('opacity-70', 'pointer-events-none');
    }
  }
}

function renderMapLayers() {
  const overlayGroup = getOverlayGroup();
  if (!overlayGroup) return;
  if (isPinRepositioning()) {
    mapRenderDeferredForDrag = true;
    return;
  }
  if (isMapAnimatingZoom()) {
    if (!mapRenderDeferred) {
      mapRenderDeferred = true;
      onNextMapZoomEnd(() => {
        mapRenderDeferred = false;
        renderMapLayers();
      });
    }
    return;
  }
  overlayGroup.clearLayers();

  const state = getState();
  const activeDayId = state.activeDayId;

  const visibleDays = state.days.filter((day) => day.visible);

  // 1. 繪製貼合道路的陸路路徑與分段大眾運輸路徑
  visibleDays.forEach((day) => {
    const isActive = day.id === activeDayId;
    day.pins.forEach((pin, idx) => {
      const nextPin = day.pins[idx + 1];
      if (!nextPin || !pin.transportToNext) return;
      drawRouteSegmentOnMap(overlayGroup, day, pin, nextPin, idx, isActive, (dId, pIdx) => {
        openTransportModal(dId, pIdx);
      });
    });
  });

  // 2. 跨可見天數繪製所有標點氣泡（點擊跳動解鎖防誤拖曳、同地點多天並列色圈、母景點點擊展開子景點）
  renderVisibleDaysPinsOnMap(
    overlayGroup,
    visibleDays,
    activeDayId,
    (dId, pinId) => {
      openPinDetailModal(dId, pinId);
    },
    (dId, pinId, nextLat, nextLng) => {
      movePinToCoordinate(dId, pinId, nextLat, nextLng);
    },
    {
      onPinImagePreview: (dId, pinId, childId) => {
        previewPinOrChildImage(dId, pinId, childId || null);
      },
      onChildSpotClick: (dId, pinId, childId) => {
        openChildSpotPreviewModal(dId, pinId, childId);
      },
      onChildSpotMove: (dId, pinId, childId, nextLat, nextLng) => {
        moveChildSpotToCoordinate(dId, pinId, childId, nextLat, nextLng);
      },
    }
  );

  // 3. 若目前處於 3D 實景模式，同步刷新寶可夢懸停地標與空中動態弧線
  if (is3DMode()) {
    sync3DMapTripData(build3DTripSyncPayload());
  }
}

function selectDayAndFocus(dayId) {
  const state = getState();
  const chosen = state.days.find((d) => d.id === dayId);
  if (!chosen) return;

  state.activeDayId = chosen.id;
  saveState((msg) => showToast(msg, 'error'));
  renderAll();

  if (chosen.visible && chosen.pins.length > 0) {
    const opts =
      window.innerWidth < 1024 && hasOpenMobileOverlay()
        ? getMobileFitBoundsOptions({ daysPopupOpen: false })
        : getDesktopFitBoundsOptions(14);
    fitBoundsToPoints(
      chosen.pins.map((p) => [p.lat, p.lng]),
      opts
    );
  }
}

function createAndAddNewDay() {
  const state = getState();
  const nextNum = state.days.length + 1;
  const newDay = {
    id: uid('day'),
    name: `Day ${nextNum} · 新旅程`,
    color: DAY_COLORS[(nextNum - 1) % DAY_COLORS.length],
    visible: true,
    pins: [],
  };
  state.days.push(newDay);
  state.activeDayId = newDay.id;
  saveState((msg) => showToast(msg, 'error'));
  renderAll();
  showToast(`已新增「${newDay.name}」圖層`, 'success');
}

async function deletePinWithUndo(dayId, pinId) {
  const state = getState();
  const day = state.days.find((d) => d.id === dayId);
  const idx = day?.pins.findIndex((p) => p.id === pinId);
  if (!day || idx === -1) return false;
  const target = day.pins[idx];

  const ok = await openCustomDialog({
    title: '刪除此景點標點？',
    message: `確定要從「${day.name}」移除「${target.name}」及其小景點支出與相連路徑嗎？`,
    confirmText: '確定刪除',
    danger: true,
  });
  if (!ok) return false;

  const latestTripId = getActiveTrip()?.id;
  const latestState = getState();
  const latestDay = latestState.days.find((d) => d.id === dayId);
  const latestIdx = latestDay?.pins.findIndex((p) => p.id === pinId);
  if (!latestDay || latestIdx === -1) return false;

  abortPinResolve(pinId);
  const prevPin = latestIdx > 0 ? latestDay.pins[latestIdx - 1] : null;
  const prevPinId = prevPin?.id || null;
  const prevTransportBackup = prevPin?.transportToNext ? structuredClone(prevPin.transportToNext) : null;
  const [removed] = latestDay.pins.splice(latestIdx, 1);
  const removedSnapshot = structuredClone(removed);

  // 移除節點後清除前一點原本連向已刪除節點的交通快取
  if (prevPin) {
    prevPin.transportToNext = null;
  }
  saveState((msg) => showToast(msg, 'error'));
  renderAll();

  showToast(`已刪除景點「${removed.name}」`, 'info', {
    actionLabel: '復原',
    onAction: () => {
      if (getActiveTrip()?.id !== latestTripId) return;
      const curDay = getState().days.find((d) => d.id === dayId);
      if (!curDay || curDay.pins.some((p) => p.id === removedSnapshot.id)) return;
      const insertAt = Math.min(latestIdx, curDay.pins.length);
      curDay.pins.splice(insertAt, 0, removedSnapshot);
      if (prevPinId && insertAt > 0 && curDay.pins[insertAt - 1]?.id === prevPinId && prevTransportBackup) {
        curDay.pins[insertAt - 1].transportToNext = prevTransportBackup;
      }
      saveState((msg) => showToast(msg, 'error'));
      renderAll();
      showToast(`已復原景點「${removedSnapshot.name}」`, 'success');
    },
  });
  return true;
}

function renderLeft() {
  renderLeftPanel({
    onOpenPinDetail: (dayId, pinId) => openPinDetailModal(dayId, pinId),
    onPreviewPinImage: (dayId, pinId) => previewPinOrChildImage(dayId, pinId),
    onOpenTransport: (dayId, pinIdx) => openTransportModal(dayId, pinIdx),
    onSelectDay: (dayId) => selectDayAndFocus(dayId),
    onAddDay: () => createAndAddNewDay(),
    onDeletePin: (dayId, pinId) => {
      void deletePinWithUndo(dayId, pinId);
    },
    onReorderPins: (dayId, fromIdx, toIdx) => {
      const state = getState();
      const day = state.days.find((d) => d.id === dayId);
      if (!day || fromIdx === toIdx) return;

      // 保留順序調整後仍維持相鄰的標點交通設定，僅清除受影響的新配對
      const prevTransportByPair = new Map();
      for (let i = 0; i < day.pins.length - 1; i++) {
        if (day.pins[i].transportToNext) {
          prevTransportByPair.set(`${day.pins[i].id}->${day.pins[i + 1].id}`, day.pins[i].transportToNext);
        }
      }

      const [moved] = day.pins.splice(fromIdx, 1);
      day.pins.splice(toIdx, 0, moved);

      for (let i = 0; i < day.pins.length; i++) {
        const nextPin = day.pins[i + 1];
        day.pins[i].transportToNext = nextPin
          ? prevTransportByPair.get(`${day.pins[i].id}->${nextPin.id}`) || null
          : null;
      }

      saveState((msg) => showToast(msg, 'error'));
      renderAll();
      showToast(`已調整標點順序：${moved.name}`, 'success');
    },
  });
}

function renderRight() {
  renderRightPanel({
    onStateChanged: () => renderAll(),
    onVisibilityChanged: () => {
      renderRight();
      renderMapLayers();
    },
    getFitBoundsOptions: (maxZoom) => getDesktopFitBoundsOptions(maxZoom),
  });
  renderMobileHud();
}

function renderAll() {
  updateMapHeaderUI();
  renderLeft();
  renderRight();
  renderMapLayers();
}

function triggerBackgroundResolve(retryNetworkErrors = false) {
  resolvePendingSegments({
    retryNetworkErrors,
    onUpdated: () => {
      renderLeft();
      renderRight();
      renderMapLayers();
    },
  });
}

function fitMapToVisiblePins(silentIfEmpty = false) {
  const state = getState();
  const pts = [];
  state.days.forEach((d) => {
    if (!d.visible) return;
    d.pins.forEach((p) => pts.push([p.lat, p.lng]));
  });
  if (pts.length === 0) {
    if (!silentIfEmpty) showToast('目前地圖上沒有可見的標點', 'info');
    return;
  }
  const opts =
    window.innerWidth < 1024 && hasOpenMobileOverlay()
      ? getMobileFitBoundsOptions({ daysPopupOpen: false })
      : getDesktopFitBoundsOptions(15);
  fitBoundsToPoints(pts, opts);
}

let denseClusterCycle = { signature: '', step: 0 };

function focusNextDenseCluster() {
  const state = getState();
  const activeDay = getActiveDay(state);
  let sourcePins = [];
  let scopeLabel = '';

  if (activeDay && activeDay.visible && activeDay.pins.length >= 2) {
    sourcePins = activeDay.pins;
    scopeLabel = activeDay.name || '目前天數';
  } else {
    state.days.forEach((d) => {
      if (!d.visible) return;
      sourcePins.push(...d.pins);
    });
    scopeLabel = '所有可見圖層';
  }

  if (sourcePins.length === 0) {
    showToast('目前地圖上沒有可供放大的標點', 'info');
    return;
  }

  const clusters = findDensePinClusters(sourcePins);
  if (clusters.length === 0) {
    fitMapToVisiblePins(false);
    return;
  }

  const signature = `${scopeLabel}|${sourcePins.map((p) => `${p.id}:${p.lat.toFixed(4)},${p.lng.toFixed(4)}`).join(';')}`;
  if (denseClusterCycle.signature !== signature) {
    denseClusterCycle = { signature, step: 0 };
  }

  // 當密集區只涵蓋部分標點或存在多個密集區時，輪巡完各密集區後最後一步切回全景
  const hasSubsetOrMultiple = clusters.length > 1 || clusters[0].totalPinCount < sourcePins.length;
  const totalSteps = hasSubsetOrMultiple ? clusters.length + 1 : 1;
  const currentStep = denseClusterCycle.step % totalSteps;
  denseClusterCycle.step = (currentStep + 1) % totalSteps;

  const getFitOpts = (maxZoom) =>
    window.innerWidth < 1024 && hasOpenMobileOverlay()
      ? { ...getMobileFitBoundsOptions({ daysPopupOpen: false }), maxZoom }
      : getDesktopFitBoundsOptions(maxZoom);

  if (hasSubsetOrMultiple && currentStep === clusters.length) {
    fitBoundsToPoints(
      sourcePins.map((p) => [p.lat, p.lng]),
      getFitOpts(15)
    );
    showToast(`已切回「${scopeLabel}」完整範圍`, 'info');
    return;
  }

  const target = clusters[currentStep];
  const targetMaxZoom = target.diameterMeters <= 900 ? 17 : 16;
  fitBoundsToPoints(target.points, getFitOpts(targetMaxZoom));

  const indexTag = clusters.length > 1 ? `（${currentStep + 1}/${clusters.length}）` : '';
  const nextHint = hasSubsetOrMultiple ? '，再點可切換下一區或全景' : '';
  showToast(
    `已局部放大密集區${indexTag}：「${target.anchorName}」周邊共 ${target.totalPinCount} 個標點${nextHint}`,
    'success'
  );
}

let isLocatingUser = false;

function requestBrowserPosition(options) {
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject, options);
  });
}

async function locateCurrentUser() {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    showToast('目前瀏覽器不支援定位功能', 'warn');
    return;
  }
  if (isLocatingUser) return;

  const btn = document.getElementById('btn-locate-user');
  const setLocatingUI = (busy, located = false) => {
    if (!btn) return;
    btn.setAttribute('aria-busy', busy ? 'true' : 'false');
    btn.classList.toggle('animate-pulse', busy);
    btn.classList.toggle('text-[#2563EB]', !busy && located);
    btn.classList.toggle('border-[#93C5FD]', !busy && located);
  };

  isLocatingUser = true;
  setLocatingUI(true);

  try {
    let pos;
    try {
      pos = await requestBrowserPosition({
        enableHighAccuracy: true,
        timeout: 9000,
        maximumAge: 15000,
      });
    } catch (firstErr) {
      // 使用者明確拒絕權限時直接回報，不重試
      if (firstErr?.code === 1) throw firstErr;
      // 室內／純 Wi-Fi 平板與電腦若高精度 GPS 逾時，自動改用一般網路定位重試一次
      pos = await requestBrowserPosition({
        enableHighAccuracy: false,
        timeout: 8000,
        maximumAge: 60000,
      });
    }

    const lat = Number(pos?.coords?.latitude);
    const lng = Number(pos?.coords?.longitude);
    const accuracy = Number(pos?.coords?.accuracy) || 0;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      throw new Error('INVALID_COORDS');
    }

    showUserLocationMarker(lat, lng, accuracy);

    const targetZoom =
      accuracy > 0 && accuracy <= 80
        ? 16
        : accuracy <= 400
          ? 15
          : accuracy <= 1500
            ? 14
            : 13;
    const opts =
      window.innerWidth < 1024 && hasOpenMobileOverlay()
        ? { ...getMobileFitBoundsOptions({ daysPopupOpen: false }), maxZoom: targetZoom }
        : getDesktopFitBoundsOptions(targetZoom);
    fitBoundsToPoints([[lat, lng]], opts);

    setLocatingUI(false, true);
    if (accuracy > 0 && accuracy <= 500) {
      showToast(`已定位至目前位置（精度約 ${Math.round(accuracy)} 公尺）`, 'success');
    } else {
      showToast('已定位至目前位置', 'success');
    }
  } catch (err) {
    setLocatingUI(false, false);
    if (err?.code === 1) {
      showToast('尚未允許定位權限，請至瀏覽器或裝置設定開啟「漫旅」的位置權限', 'warn');
    } else if (err?.code === 3) {
      showToast('定位逾時，請確認裝置已開啟定位服務後再試一次', 'warn');
    } else {
      showToast('目前無法取得您的位置，請確認定位服務已開啟後再試', 'warn');
    }
  } finally {
    isLocatingUser = false;
  }
}

function addPinAtCoordinate(lat, lng, customName = null, meta = {}) {
  const state = getState();
  const activeDay = getActiveDay(state);
  if (!activeDay) return;

  if (!activeDay.visible) {
    activeDay.visible = true;
    showToast(`已自動開啟「${activeDay.name}」圖層顯示`, 'info');
  }

  const pinNum = activeDay.pins.length + 1;
  const newPin = {
    id: uid('pin'),
    name: customName || `自訂景點 ${pinNum}`,
    lat: Number(lat.toFixed(6)),
    lng: Number(lng.toFixed(6)),
    image: null,
    notes: '',
    subSpots: [],
    transportToNext: null,
  };
  if (meta?.placeId) newPin.placeId = meta.placeId;
  if (meta?.countryCode) newPin.countryCode = meta.countryCode;
  activeDay.pins.push(newPin);
  saveState((msg) => showToast(msg, 'error'));
  renderAll();
  showToast(`已於「${activeDay.name}」新增標點 #${pinNum}`, 'success');

  if (!customName) {
    resolvePinPlaceAndSnap(activeDay.id, newPin.id, newPin.lat, newPin.lng, { isMove: false });
  }
}

function exportJSON() {
  const activeTrip = getActiveTrip();
  const safeName = (activeTrip?.name || 'itinerary')
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, '-')
    .slice(0, 32);
  const blob = new Blob([serializeStateForExport()], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `tripcanvas-${safeName}-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  showToast('已匯出目前旅遊計畫 JSON 檔案', 'success');
}

function importJSON(file) {
  if (!file) return;
  if (file.size > MAX_IMPORT_FILE_BYTES) {
    showToast('匯入檔案超過 25 MB 上限，請確認為漫旅匯出的 JSON 檔', 'error');
    return;
  }
  const reader = new FileReader();
  reader.onerror = () => {
    showToast('讀取檔案失敗，請再試一次', 'error');
  };
  reader.onload = (e) => {
    try {
      const parsed = parseImportedState(e.target.result);
      if (parsed.isWorkspace && Array.isArray(parsed.workspace?.trips) && parsed.workspace.trips.length > 0) {
        let primaryCreatedId = null;
        const sourceActiveId = parsed.workspace.activeTripId;
        parsed.workspace.trips.forEach((trip, idx) => {
          const created = createNewTrip(trip.name || `匯入計畫 ${idx + 1}`, { initialData: trip.data });
          if (trip.id === sourceActiveId || primaryCreatedId === null) {
            primaryCreatedId = created.id;
          }
        });
        if (primaryCreatedId) switchTrip(primaryCreatedId);
        renderAll();
        renderTripsDrawer();
        triggerBackgroundResolve(true);
        fitMapToVisiblePins(true);
        showToast(`已從完整備份檔匯入 ${parsed.workspace.trips.length} 個旅遊計畫（原計畫皆已保留）`, 'success');
        void runAutoWorkspaceImageSlimming({ markEdited: true, skipCloudSync: false });
        return;
      }

      const fallbackName = file.name.replace(/\.json$/i, '') || '匯入的旅遊計畫';
      const created = createNewTrip(parsed.tripName || fallbackName, { initialData: parsed.data });
      renderAll();
      renderTripsDrawer();
      triggerBackgroundResolve(true);
      fitMapToVisiblePins(true);
      showToast(`已匯入為新旅遊計畫「${created.name}」（原計畫皆已保留）`, 'success');
      void runAutoWorkspaceImageSlimming({ markEdited: true, skipCloudSync: false });
    } catch {
      showToast('匯入失敗：請確認選擇正確的 JSON 行程檔', 'error');
    }
  };
  reader.readAsText(file);
}

function bindGlobalEvents() {
  document.getElementById('btn-toggle-map-3d')?.addEventListener('click', () => {
    void toggle3DMapView();
  });
  document.getElementById('btn-locate-user')?.addEventListener('click', locateCurrentUser);
  document.getElementById('btn-focus-cluster')?.addEventListener('click', focusNextDenseCluster);
  document.getElementById('btn-cancel-child-pick')?.addEventListener('click', () => cancelChildSpotMapPick(true));
  document.getElementById('btn-add-day')?.addEventListener('click', createAndAddNewDay);

  // 子景點快速預覽卡按鈕
  const childPreviewModal = document.getElementById('modal-childspot-preview');
  childPreviewModal?.addEventListener('click', (e) => {
    if (e.target === childPreviewModal) closeChildSpotPreviewModal();
  });
  document.getElementById('btn-close-childspot-preview')?.addEventListener('click', closeChildSpotPreviewModal);
  document.getElementById('btn-childspot-preview-edit')?.addEventListener('click', () => {
    const ctx = activeChildSpotPreviewCtx;
    closeChildSpotPreviewModal();
    if (ctx) {
      openPinDetailModal(ctx.dayId, ctx.pinId, { focusChildId: ctx.childId });
    }
  });
  document.getElementById('btn-childspot-preview-reset-pos')?.addEventListener('click', () => {
    const ctx = activeChildSpotPreviewCtx;
    if (!ctx) return;
    const state = getState();
    const day = state.days.find((d) => d.id === ctx.dayId);
    const pin = day?.pins.find((p) => p.id === ctx.pinId);
    const child = (pin?.childSpots || []).find((c) => c.id === ctx.childId);
    if (!child) return;
    delete child.customPosition;
    delete child.lat;
    delete child.lng;
    saveState((msg) => showToast(msg, 'error'));
    closeChildSpotPreviewModal();
    unlockPinOnMap(ctx.dayId, ctx.pinId, { animate: false });
    unlock3DPin(ctx.dayId, ctx.pinId);
    renderAll();
    showToast(`已將子景點「${child.name}」恢復為預設旁側排列`, 'success');
  });

  // 電腦版左右欄獨立收合／展開箭頭 ＋ 全螢幕地圖切換
  document.getElementById('btn-collapse-left')?.addEventListener('click', () => {
    isLeftCollapsed = !isLeftCollapsed;
    syncDesktopSidebarCollapseUI();
  });
  document.getElementById('btn-collapse-right')?.addEventListener('click', () => {
    isRightCollapsed = !isRightCollapsed;
    syncDesktopSidebarCollapseUI();
  });
  document.getElementById('btn-toggle-map-fullscreen')?.addEventListener('click', () => {
    const enterFullscreen = !(isLeftCollapsed && isRightCollapsed);
    isLeftCollapsed = enterFullscreen;
    isRightCollapsed = enterFullscreen;
    syncDesktopSidebarCollapseUI();
  });

  document.getElementById('btn-export-json')?.addEventListener('click', openExportModal);
  document.getElementById('btn-export-json-mobile')?.addEventListener('click', () => {
    closeTripsDrawer();
    openExportModal();
  });

  const handleImportChange = (e) => {
    const file = e.target.files?.[0];
    if (file) {
      closeTripsDrawer();
      importJSON(file);
    }
    e.target.value = '';
  };
  document.getElementById('input-import-json')?.addEventListener('change', handleImportChange);
  document.getElementById('input-import-json-mobile')?.addEventListener('change', handleImportChange);

  bindTripsDrawerEvents({
    onTripSwitched: (shouldRefit) => {
      cancelChildSpotMapPick(false);
      closeChildSpotPreviewModal();
      clearUnlockedPinState({ resetSelection: true });
      clear3DUnlockedState();
      renderAll();
      if (shouldRefit) {
        triggerBackgroundResolve(true);
        fitMapToVisiblePins(true);
      }
    },
  });

  bindSearchBarEvents({ onAddPinAtCoordinate: addPinAtCoordinate });
  bindImageLightboxEvents();
  bindPinModalEvents({
    onStateChanged: () => {
      renderAll();
      triggerBackgroundResolve(false);
    },
    onDeletePin: (dayId, pinId) => deletePinWithUndo(dayId, pinId),
    onRequestPickChildPosition: (req) => startChildSpotMapPick(req),
  });
  bindTransportModalEvents({ onStateChanged: renderAll });
  bindExportModalEvents({ onExportJson: exportJSON });
  bindDriveSyncUI();
  bindMobileNav({
    onStateChanged: renderAll,
    onVisibilityChanged: () => {
      renderRight();
      renderMapLayers();
    },
    onAddDay: createAndAddNewDay,
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (isImageLightboxOpen() || isCustomDialogOpen()) return;
    if (activeChildPickRequest) {
      cancelChildSpotMapPick(true);
      return;
    }
    if (activeChildSpotPreviewCtx) {
      closeChildSpotPreviewModal();
      return;
    }
    clearUnlockedPinState();
    clear3DUnlockedState();
  });

  window.addEventListener('resize', () => invalidateMapSize());
  window.addEventListener('pointerup', flushDeferredDragRender, { capture: true });
  window.addEventListener('pointercancel', flushDeferredDragRender, { capture: true });
  window.addEventListener('blur', flushDeferredDragRender);
}

let imageSlimmingInProgress = false;

async function runAutoWorkspaceImageSlimming({ markEdited = false, skipCloudSync = false } = {}) {
  if (imageSlimmingInProgress) return { changedCount: 0, savedBytes: 0 };
  const ws = getWorkspace();
  if (!ws || ws.isPristineDemo) return { changedCount: 0, savedBytes: 0 };

  imageSlimmingInProgress = true;
  try {
    const res = await slimWorkspaceUploadedImages(ws);
    if (res.changedCount > 0) {
      saveState((msg) => showToast(msg, 'error'), { markEdited, skipCloudSync });
      renderAll();
      const savedText =
        res.savedBytes >= 1024 * 1024
          ? `${(res.savedBytes / (1024 * 1024)).toFixed(1)} MB`
          : `${Math.max(1, Math.round(res.savedBytes / 1024))} KB`;
      showToast(`已自動幫 ${res.changedCount} 張行程照片無痛瘦身（節省約 ${savedText}）`, 'success');
    }
    return res;
  } catch (err) {
    console.warn('[TripCanvas] auto image slimming warning:', err);
    return { changedCount: 0, savedBytes: 0 };
  } finally {
    imageSlimmingInProgress = false;
  }
}

async function hydratePersistedWorkspace() {
  try {
    const restoredFromIdb = await hydrateFromIndexedDBIfNeeded();
    if (restoredFromIdb) {
      renderAll();
      renderTripsDrawer();
      fitMapToVisiblePins(true);
    }

    // 先把本機既有的大型舊照片無痛瘦身（不竄改 updatedAt，避免誤覆蓋他裝置較新的雲端修改）
    const preSyncSlim = await runAutoWorkspaceImageSlimming({ markEdited: false, skipCloudSync: true });
    let cloudUpdatedDuringInit = false;

    await initDriveSync({
      onWorkspaceUpdated: (shouldRefit) => {
        cloudUpdatedDuringInit = true;
        renderAll();
        renderTripsDrawer();
        if (shouldRefit) {
          triggerBackgroundResolve(true);
          fitMapToVisiblePins(true);
        }
        // 若從雲端拉回來的行程仍含未壓縮的舊圖，自動補做一次瘦身並回寫雲端
        void runAutoWorkspaceImageSlimming({ markEdited: true, skipCloudSync: false });
      },
      onToast: (msg, type) => showToast(msg, type),
    });

    // 若本機在同步前剛完成照片瘦身且雲端未比本機新，將瘦身後版本同步回雲端
    if (preSyncSlim.changedCount > 0 && !cloudUpdatedDuringInit) {
      saveState((msg) => showToast(msg, 'error'), { markEdited: true, skipCloudSync: false });
    }
  } catch (err) {
    console.warn('[TripCanvas] hydratePersistedWorkspace warning:', err);
  } finally {
    triggerBackgroundResolve(true);
  }
}

let basemapPoiSeq = 0;
let basemapPoiAbortCtrl = null;

function cancelBasemapPoiLookup() {
  basemapPoiSeq++;
  if (basemapPoiAbortCtrl) {
    basemapPoiAbortCtrl.abort();
    basemapPoiAbortCtrl = null;
  }
}

async function handleBasemapPoiClick({ placeId, lat, lng }) {
  if (consumeChildSpotMapPick(lat, lng)) return;
  if (wasPinRecentlyDragged()) return;
  clearUnlockedPinState();
  if (window.innerWidth < 1024 && hasOpenMobileOverlay()) {
    closeAllMobileOverlays();
    return;
  }
  closeDesktopExpenseSheet();

  cancelBasemapPoiLookup();
  const seq = basemapPoiSeq;
  const ctrl = new AbortController();
  basemapPoiAbortCtrl = ctrl;

  showBasemapPoiPopover({
    lat,
    lng,
    loading: true,
    onClose: () => {
      if (basemapPoiSeq === seq) {
        cancelBasemapPoiLookup();
      }
    },
  });

  try {
    const place = await fetchPlaceDetailsById(placeId, { signal: ctrl.signal });
    if (basemapPoiSeq !== seq || ctrl.signal.aborted) return;

    if (place?.name) {
      const finalLat = Number.isFinite(place.lat) ? place.lat : lat;
      const finalLng = Number.isFinite(place.lng) ? place.lng : lng;
      showBasemapPoiPopover({
        lat: finalLat,
        lng: finalLng,
        name: place.name,
        address: place.address || '',
        categoryLabel: place.categoryLabel || '',
        onAdd: () => {
          hideBasemapPoiPopover();
          addPinAtCoordinate(finalLat, finalLng, place.name, {
            placeId: place.placeId || placeId,
            countryCode: place.countryCode || '',
          });
        },
        onClose: () => {
          if (basemapPoiSeq === seq) cancelBasemapPoiLookup();
        },
      });
      return;
    }

    // 若 Places 詳情暫時查無資料，仍提供備援辨識與加入按鈕不卡死
    const fallback = await reverseGeocode(lat, lng, { zoom: getMapZoom(), signal: ctrl.signal });
    if (basemapPoiSeq !== seq || ctrl.signal.aborted) return;
    const fallbackName = (typeof fallback === 'string' ? fallback : fallback?.name) || 'Google 地圖標點';
    const fallbackCountry = typeof fallback === 'object' ? fallback?.countryCode || '' : '';
    showBasemapPoiPopover({
      lat,
      lng,
      name: fallbackName,
      address: '可先加入行程，點擊標點即可微調名稱與座標',
      onAdd: () => {
        hideBasemapPoiPopover();
        addPinAtCoordinate(lat, lng, fallbackName, { placeId, countryCode: fallbackCountry });
      },
      onClose: () => {
        if (basemapPoiSeq === seq) cancelBasemapPoiLookup();
      },
    });
  } catch (err) {
    if (err?.name !== 'AbortError') {
      console.warn('[TripCanvas] handleBasemapPoiClick error:', err);
    }
  } finally {
    if (basemapPoiAbortCtrl === ctrl) {
      basemapPoiAbortCtrl = null;
    }
  }
}

function bindGlobalErrorHandlers() {
  window.addEventListener('error', (event) => {
    console.error('[TripCanvas] Uncaught error:', event.error || event.message);
  });
  window.addEventListener('unhandledrejection', (event) => {
    if (event.reason?.name === 'AbortError') return;
    console.error('[TripCanvas] Unhandled rejection:', event.reason);
  });
}

async function boot() {
  try {
    bindGlobalErrorHandlers();
    bindGlobalImageFallback();
    setGlobalQuotaErrorHandler((msg) => showToast(msg, 'error'));

    if (window.innerWidth < 1024) {
      setMobileTab('map');
    }

    bindGlobalEvents();
    initTheme({
      onChange: (dark) => {
        applyMapTheme(dark);
        renderMapLayers();
        syncNightSkyActive(dark);
      },
    });
    initNightSky();
    syncDesktopSidebarCollapseUI();
    updateMapHeaderUI();
    renderLeft();
    renderRight();
    refreshIcons();

    await initMap({
      onMapClick: (lat, lng) => {
        if (consumeChildSpotMapPick(lat, lng)) return;
        if (wasPinRecentlyDragged()) return;
        hideBasemapPoiPopover();
        clearUnlockedPinState();
        // 單點地圖空處永不誤加標點：僅優先收合展開中的手機浮動面板或桌機支出明細
        if (window.innerWidth < 1024 && hasOpenMobileOverlay()) {
          closeAllMobileOverlays();
          return;
        }
        closeDesktopExpenseSheet();
      },
      onMapRightClick: (lat, lng) => {
        // 電腦統一右鍵新增、手機統一長按地圖空處新增
        if (activeChildPickRequest) return;
        if (wasPinRecentlyDragged()) return;
        if (window.innerWidth < 1024 && hasOpenMobileOverlay()) return;
        hideBasemapPoiPopover();
        clearUnlockedPinState();
        addPinAtCoordinate(lat, lng);
      },
      onBasemapPoiClick: (poi) => {
        void handleBasemapPoiClick(poi);
      },
      onAddBasemapPoi3D: (lat, lng, name) => {
        if (consumeChildSpotMapPick(lat, lng)) return;
        addPinAtCoordinate(lat, lng, name || '');
      },
      onEngineChanged: (_nextEngine, reason) => {
        renderMapLayers();
        setTimeout(() => fitMapToVisiblePins(true), 240);
        if (reason === 'GOOGLE_MAPS_AUTH_FAILURE') {
          showToast('Google 地圖載入受限，已自動切換為備援底圖', 'error');
        }
      },
    });

    renderMapLayers();
    setTimeout(() => fitMapToVisiblePins(true), 280);
    void hydratePersistedWorkspace();
  } catch (err) {
    console.error('[TripCanvas] Boot failure:', err);
    showToast('載入頁面時發生異常，請重新整理再試', 'error');
  }
}

if (document.readyState === 'loading') {
  window.addEventListener('DOMContentLoaded', () => {
    void boot();
  });
} else {
  void boot();
}
