/**
 * 地圖覆蓋物互動防護模組：
 * 1) 嚴格限定標點的可觸控範圍僅包含可見圖標／編號圈／已解鎖操作鈕與子景點卡片
 * 2) 於地圖容器 capture 階段追蹤覆蓋物輕點，阻擋 Google Maps／Leaflet 底層延遲觸發的
 *    底圖 POI 卡片（Google 底圖標點）與空地點擊穿透，同時不干擾鎖定標點上的平滑拖曳與雙指縮放
 */

const OVERLAY_TAP_GUARD_MS = 520;
const OVERLAY_TAP_IMMEDIATE_MS = 140;
const OVERLAY_TAP_PROXIMITY_PX = 48;
const OVERLAY_TAP_MAX_DRIFT_PX = 24;

export const PIN_HIT_TARGET_SELECTOR = [
  '.pin-bubble-frame',
  '.pin-visit-badge',
  '.pin-unlock-bar',
  '.pin-image-zoom-corner',
].join(', ');

export const INTERACTIVE_MAP_TARGET_SELECTOR = [
  '.pin-bubble-frame',
  '.pin-visit-badge',
  '.pin-unlock-bar',
  '.pin-image-zoom-corner',
  '.pin3d-medallion-hit',
  '.pin3d-child-card',
  '.route3d-apex-pill',
  '.poi3d-card',
  '#map-3d-controls',
  '.maplibregl-ctrl',
  '.child-spot-card',
  '#child-spot-pick-banner',
  '.route-pill-marker',
  '.basemap-poi-card',
  '.leaflet-control',
  '#google-zoom-controls',
  '#map-top-left-hud',
  '#map-top-right-hud',
  '#desktop-expense-corridor',
  'button',
  'a',
].join(', ');

let lastOverlayTap = null;

function resolveDomElement(target) {
  if (!target) return null;
  if (typeof target.closest === 'function') return target;
  if (target.parentElement && typeof target.parentElement.closest === 'function') {
    return target.parentElement;
  }
  return null;
}

export function isPinHitTarget(target) {
  const el = resolveDomElement(target);
  return Boolean(el && el.closest(PIN_HIT_TARGET_SELECTOR));
}

export function isInteractiveMapTarget(target) {
  const el = resolveDomElement(target);
  return Boolean(el && el.closest(INTERACTIVE_MAP_TARGET_SELECTOR));
}

export function extractEventClientPoint(ev) {
  if (!ev) return null;
  if (Number.isFinite(ev.clientX) && Number.isFinite(ev.clientY)) {
    return { x: ev.clientX, y: ev.clientY };
  }
  const touch = ev.changedTouches?.[0] || ev.touches?.[0];
  if (touch && Number.isFinite(touch.clientX) && Number.isFinite(touch.clientY)) {
    return { x: touch.clientX, y: touch.clientY };
  }
  return null;
}

export function recordOverlayTap(x = null, y = null, now = Date.now()) {
  lastOverlayTap = {
    at: now,
    x: Number.isFinite(x) ? x : null,
    y: Number.isFinite(y) ? y : null,
  };
}

export function clearOverlayTapGuard() {
  lastOverlayTap = null;
}

/**
 * 判斷底圖（Google Maps／Leaflet）收到的點擊是否源自剛發生的自訂標點／覆蓋物點擊穿透：
 * - 涵蓋 Google Maps 約 250~350ms 延遲補發的合成 click（含 ev.placeId 底圖 POI）
 * - 若使用者緊接著點選遠離原標點（> 48px）的空白地圖，仍可立即響應收合不卡頓
 */
export function shouldBlockMapSurfaceClick({
  domEvent = null,
  now = Date.now(),
  isRepositioning = false,
  recentlyDragged = false,
} = {}) {
  if (isRepositioning || recentlyDragged) return true;
  if (domEvent && isInteractiveMapTarget(domEvent.target)) return true;

  if (!lastOverlayTap) return false;
  const elapsed = now - lastOverlayTap.at;
  if (elapsed < 0 || elapsed >= OVERLAY_TAP_GUARD_MS) return false;
  if (elapsed < OVERLAY_TAP_IMMEDIATE_MS) return true;

  const pt = extractEventClientPoint(domEvent);
  if (!pt || lastOverlayTap.x === null || lastOverlayTap.y === null) return true;

  return Math.hypot(pt.x - lastOverlayTap.x, pt.y - lastOverlayTap.y) <= OVERLAY_TAP_PROXIMITY_PX;
}

/**
 * 在地圖根容器的 capture 階段監控互動覆蓋物的輕點手勢（執行順序嚴格早於 Google Maps 內部監聽器），
 * 確保點擊標點圖標時絕不穿透觸發底圖 POI 或空地事件，同時讓手指滑動平移與雙指縮放完全不受阻。
 */
export function attachOverlayTapCaptureGuard(container) {
  if (!container || typeof container.addEventListener !== 'function') {
    return () => {};
  }

  let downOnOverlay = false;
  let downX = null;
  let downY = null;
  let maxDrift = 0;

  const onDown = (ev) => {
    const pt = extractEventClientPoint(ev);
    if (isInteractiveMapTarget(ev.target)) {
      downOnOverlay = true;
      downX = pt ? pt.x : null;
      downY = pt ? pt.y : null;
      maxDrift = 0;
    } else {
      downOnOverlay = false;
      downX = null;
      downY = null;
      maxDrift = 0;
    }
  };

  const onMove = (ev) => {
    if (!downOnOverlay || downX === null || downY === null) return;
    const pt = extractEventClientPoint(ev);
    if (!pt) return;
    const dist = Math.hypot(pt.x - downX, pt.y - downY);
    if (dist > maxDrift) maxDrift = dist;
  };

  const onUp = (ev) => {
    if (maxDrift <= OVERLAY_TAP_MAX_DRIFT_PX && (downOnOverlay || isInteractiveMapTarget(ev.target))) {
      const pt = extractEventClientPoint(ev);
      recordOverlayTap(pt ? pt.x : downX, pt ? pt.y : downY);
    }
  };

  const onCancel = () => {
    downOnOverlay = false;
    downX = null;
    downY = null;
    maxDrift = 0;
  };

  const onClick = (ev) => {
    if (isInteractiveMapTarget(ev.target)) {
      const pt = extractEventClientPoint(ev);
      recordOverlayTap(pt ? pt.x : downX, pt ? pt.y : downY);
    }
  };

  const bindings = [
    ['pointerdown', onDown, { capture: true, passive: true }],
    ['touchstart', onDown, { capture: true, passive: true }],
    ['mousedown', onDown, { capture: true, passive: true }],
    ['pointermove', onMove, { capture: true, passive: true }],
    ['touchmove', onMove, { capture: true, passive: true }],
    ['pointerup', onUp, { capture: true, passive: true }],
    ['touchend', onUp, { capture: true, passive: true }],
    ['mouseup', onUp, { capture: true, passive: true }],
    ['pointercancel', onCancel, { capture: true, passive: true }],
    ['touchcancel', onCancel, { capture: true, passive: true }],
    ['click', onClick, { capture: true, passive: true }],
  ];

  bindings.forEach(([evt, fn, opts]) => container.addEventListener(evt, fn, opts));

  return () => {
    bindings.forEach(([evt, fn, opts]) => container.removeEventListener(evt, fn, opts));
  };
}
