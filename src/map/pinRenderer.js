import { escapeHTML, renderImageContent, sanitizeHexColor } from '../utils/format.js';
import { getGoogleProjection, getLeafletLib, getMap } from './mapInit.js';
import { createGoogleHtmlOverlay } from './googleEngine.js';

const LONG_PRESS_MOUSE_MS = 280;
const LONG_PRESS_TOUCH_MS = 420;
const COLOCATED_EXACT_METERS = 18;
const COLOCATED_SAME_NAME_METERS = 45;
const COLOCATED_SAME_PLACE_ID_METERS = 120;

let lastPinDragEndedAt = 0;
let activeRepositionCount = 0;

export function wasPinRecentlyDragged() {
  return Date.now() - lastPinDragEndedAt < 450;
}

export function isPinRepositioning() {
  return activeRepositionCount > 0;
}

function haversineMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

function normalizePinNameKey(name = '') {
  return String(name || '')
    .trim()
    .toLowerCase()
    .replace(/[\s・·\-－—–_（）()【】\[\]「」『』]/g, '');
}

function arePinsColocated(a, b) {
  const dist = haversineMeters(a.pin.lat, a.pin.lng, b.pin.lat, b.pin.lng);
  if (!Number.isFinite(dist)) return false;

  const pidA = typeof a.pin.placeId === 'string' ? a.pin.placeId.trim() : '';
  const pidB = typeof b.pin.placeId === 'string' ? b.pin.placeId.trim() : '';
  if (pidA && pidB && pidA === pidB && dist <= COLOCATED_SAME_PLACE_ID_METERS) {
    return true;
  }

  if (dist <= COLOCATED_EXACT_METERS) {
    return true;
  }

  if (dist <= COLOCATED_SAME_NAME_METERS) {
    const nameA = normalizePinNameKey(a.pin.name);
    const nameB = normalizePinNameKey(b.pin.name);
    if (nameA && nameB && nameA === nameB) {
      return true;
    }
  }

  return false;
}

/**
 * 將所有可見天數中「相同地點（同 placeId、距離 <= 18m、或 45m 內同名）」的標點彙整成群組，
 * 以便在地圖標點上方並列顯示各次造訪的編號圈圈，不同天以各自天數代表色區分。
 */
export function groupColocatedVisiblePins(visibleDays, activeDayId = '') {
  const groups = [];

  (visibleDays || []).forEach((day, dayIndex) => {
    if (!day || day.visible === false) return;
    const color = sanitizeHexColor(day.color);
    const isActive = day.id === activeDayId;

    (day.pins || []).forEach((pin, pinIndex) => {
      const entry = { day, dayIndex, pin, pinIndex, isActive, color };
      const matched = groups.find((g) => g.entries.some((existing) => arePinsColocated(existing, entry)));
      if (matched) {
        matched.entries.push(entry);
      } else {
        groups.push({ entries: [entry] });
      }
    });
  });

  return groups.map((group) => {
    group.entries.sort((a, b) => a.dayIndex - b.dayIndex || a.pinIndex - b.pinIndex);
    const primary = group.entries.find((e) => e.isActive) || group.entries[0];
    const imageHolder =
      group.entries.find((e) => e.isActive && e.pin.image) ||
      group.entries.find((e) => e.pin.image) ||
      null;
    const hasActive = group.entries.some((e) => e.isActive);
    const maxPinIdx = group.entries.reduce((m, e) => Math.max(m, e.pinIndex), 0);

    return {
      entries: group.entries,
      primary,
      displayImage: imageHolder?.pin?.image || null,
      primaryColor: primary.color,
      hasActive,
      lat: primary.pin.lat,
      lng: primary.pin.lng,
      baseZIndex: (hasActive ? 500 : 100) + maxPinIdx + (group.entries.length > 1 ? 20 : 0),
    };
  });
}

function buildVisitBadgeHtml(entry, { sizeClass = 'w-6 h-6', ringClass = 'ring-2 ring-owl-card shadow-md' } = {}) {
  const dayLabel = entry.day?.name || `Day ${entry.dayIndex + 1}`;
  const tooltip = `${dayLabel} · 第 ${entry.pinIndex + 1} 站 · ${entry.pin.name}`;
  return `
    <button
      type="button"
      data-pin-day-id="${escapeHTML(entry.day.id)}"
      data-pin-id="${escapeHTML(entry.pin.id)}"
      title="${escapeHTML(tooltip)}"
      aria-label="${escapeHTML(`編輯 ${tooltip}`)}"
      class="pin-visit-badge ${sizeClass} rounded-full text-white text-xs font-extrabold flex items-center justify-center ${ringClass} cursor-pointer shrink-0"
      style="background:${entry.color};"
    >
      ${entry.pinIndex + 1}
    </button>
  `;
}

export function buildPinMarkerHtml(group) {
  const entries = group.entries;
  const primary = group.primary;
  const color = group.primaryColor;
  const displayImage = group.displayImage;
  const hasImg = Boolean(displayImage);
  const isMulti = entries.length > 1;

  if (isMulti) {
    const badgesHtml = entries
      .map((entry) =>
        buildVisitBadgeHtml(entry, {
          sizeClass: hasImg ? 'w-6 h-6' : 'w-7 h-7',
          ringClass: hasImg ? 'ring-2 ring-owl-card shadow-md' : 'shadow-xs',
        })
      )
      .join('');
    const wraps = entries.length > 5;
    const imgRowLayout = wraps
      ? 'flex flex-wrap items-center justify-center gap-1 w-[148px]'
      : 'flex flex-nowrap items-center justify-center gap-1 whitespace-nowrap';
    const pillRowLayout = wraps
      ? 'flex flex-wrap items-center justify-center gap-1 w-[168px] rounded-2xl'
      : 'flex flex-nowrap items-center justify-center gap-1 whitespace-nowrap rounded-full';

    return hasImg
      ? `
        <div class="pin-marker-wrap w-max select-none flex flex-col items-center cursor-pointer" style="transform: translate(-50%, -88%);">
          <span class="pin-drag-hint hidden mb-1 px-2.5 py-0.5 rounded-full bg-owl-darkTop/95 text-owl-cream text-[11px] font-bold shadow-md whitespace-nowrap">拖曳調整位置</span>
          <div class="pin-badge-row relative z-10 ${imgRowLayout} -mb-2.5 px-1">
            ${badgesHtml}
          </div>
          <div class="pin-bubble-frame relative p-1 rounded-2xl bg-owl-card shadow-float" style="border: 3px solid ${color};">
            <div class="w-12 h-12 rounded-xl overflow-hidden bg-owl-canvas">
              ${renderImageContent(displayImage, 'w-full h-full')}
            </div>
          </div>
          <div class="w-0 h-0 border-l-[6px] border-l-transparent border-r-[6px] border-r-transparent border-t-[7px] -mt-[1px]" style="border-top-color:${color};"></div>
          <div class="mt-0.5 px-2.5 py-0.5 rounded-lg bg-owl-panel/95 backdrop-blur-xs border border-owl-border shadow-sm text-xs font-extrabold text-owl-text whitespace-nowrap max-w-[165px] truncate">
            ${escapeHTML(primary.pin.name)}
          </div>
        </div>
      `
      : `
        <div class="pin-marker-wrap w-max select-none flex flex-col items-center cursor-pointer" style="transform: translate(-50%, -88%);">
          <span class="pin-drag-hint hidden mb-1 px-2.5 py-0.5 rounded-full bg-owl-darkTop/95 text-owl-cream text-[11px] font-bold shadow-md whitespace-nowrap">拖曳調整位置</span>
          <div class="pin-bubble-frame pin-badge-row relative ${pillRowLayout} p-1 bg-owl-card shadow-float border-2" style="border-color:${color};">
            ${badgesHtml}
          </div>
          <div class="w-0 h-0 border-l-[6px] border-l-transparent border-r-[6px] border-r-transparent border-t-[8px] -mt-[1px]" style="border-top-color:${color};"></div>
          <div class="mt-0.5 px-2.5 py-0.5 rounded-lg bg-owl-panel/95 backdrop-blur-xs border border-owl-border shadow-sm text-xs font-extrabold text-owl-text whitespace-nowrap max-w-[165px] truncate">
            ${escapeHTML(primary.pin.name)}
          </div>
        </div>
      `;
  }

  return hasImg
    ? `
      <div class="pin-marker-wrap w-max select-none flex flex-col items-center cursor-pointer" style="transform: translate(-50%, -88%);">
        <span class="pin-drag-hint hidden mb-1 px-2.5 py-0.5 rounded-full bg-owl-darkTop/95 text-owl-cream text-[11px] font-bold shadow-md whitespace-nowrap">拖曳調整位置</span>
        <div class="pin-bubble-frame relative p-1 rounded-2xl bg-owl-card shadow-float" style="border: 3px solid ${color};">
          <div class="w-12 h-12 rounded-xl overflow-hidden bg-owl-canvas">
            ${renderImageContent(displayImage, 'w-full h-full')}
          </div>
          <span class="absolute -top-2.5 -left-2.5 w-6 h-6 rounded-full text-white text-xs font-extrabold flex items-center justify-center shadow-md ring-2 ring-owl-card" style="background:${color};">
            ${primary.pinIndex + 1}
          </span>
        </div>
        <div class="w-0 h-0 border-l-[6px] border-l-transparent border-r-[6px] border-r-transparent border-t-[7px] -mt-[1px]" style="border-top-color:${color};"></div>
        <div class="mt-0.5 px-2.5 py-0.5 rounded-lg bg-owl-panel/95 backdrop-blur-xs border border-owl-border shadow-sm text-xs font-extrabold text-owl-text whitespace-nowrap max-w-[165px] truncate">
          ${escapeHTML(primary.pin.name)}
        </div>
      </div>
    `
    : `
      <div class="pin-marker-wrap w-max select-none flex flex-col items-center cursor-pointer" style="transform: translate(-50%, -88%);">
        <span class="pin-drag-hint hidden mb-1 px-2.5 py-0.5 rounded-full bg-owl-darkTop/95 text-owl-cream text-[11px] font-bold shadow-md whitespace-nowrap">拖曳調整位置</span>
        <div class="pin-bubble-frame relative w-9 h-9 rounded-full text-white text-xs font-extrabold flex items-center justify-center shadow-float ring-[2.5px] ring-owl-card" style="background:${color};">
          ${primary.pinIndex + 1}
        </div>
        <div class="w-0 h-0 border-l-[6px] border-l-transparent border-r-[6px] border-r-transparent border-t-[8px] -mt-[1px]" style="border-top-color:${color};"></div>
        <div class="mt-0.5 px-2.5 py-0.5 rounded-lg bg-owl-panel/95 backdrop-blur-xs border border-owl-border shadow-sm text-xs font-extrabold text-owl-text whitespace-nowrap max-w-[165px] truncate">
          ${escapeHTML(primary.pin.name)}
        </div>
      </div>
    `;
}

function resolveTargetEntryFromDomTarget(domTarget, group) {
  const badge = domTarget?.closest?.('.pin-visit-badge');
  if (badge) {
    const dayId = badge.dataset?.pinDayId;
    const pinId = badge.dataset?.pinId;
    const found = group.entries.find((e) => e.day.id === dayId && e.pin.id === pinId);
    if (found) return found;
  }
  return group.primary;
}

/**
 * 跨引擎通用的長按標點拖曳移位互動（電腦滑鼠 280ms／手機觸控 420ms，防圖片原生拖放與地圖誤移）
 */
function bindPinInteractions(el, adapter, { group, baseZIndex, bindDomClick, onPinClick, onPinMove }) {
  if (!el) return null;

  let suppressNextClick = false;
  let dragTargetEntry = group.primary;

  const handleTapClick = (ev) => {
    if (ev?.stopPropagation) ev.stopPropagation();
    if (suppressNextClick || wasPinRecentlyDragged()) {
      suppressNextClick = false;
      return;
    }
    if (typeof onPinClick === 'function') {
      const target = resolveTargetEntryFromDomTarget(ev?.target, group);
      onPinClick(target.day.id, target.pin.id);
    }
  };

  if (bindDomClick) {
    el.addEventListener('click', handleTapClick);
  }

  // 阻止瀏覽器原生圖片拖放、文字反白、雙擊縮放與右鍵選單干擾標點長按移位
  el.addEventListener('contextmenu', (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
  });
  el.addEventListener('dblclick', (ev) => {
    ev.stopPropagation();
  });
  el.addEventListener('dragstart', (ev) => {
    ev.preventDefault();
  });
  el.addEventListener('selectstart', (ev) => {
    ev.preventDefault();
  });
  el.addEventListener('mousedown', (ev) => {
    if (ev.button === 0) {
      ev.stopPropagation();
    }
  });

  if (typeof onPinMove !== 'function') {
    return {
      shouldSuppressClick: () => suppressNextClick,
      clearSuppress: () => (suppressNextClick = false),
      resolveClickTarget: (domTarget) => resolveTargetEntryFromDomTarget(domTarget, group),
      destroy: () => {},
    };
  }

  let pressTimer = null;
  let isRepositioning = false;
  let activePointerId = null;
  let activePointerType = 'mouse';
  let startX = 0;
  let startY = 0;
  let mapRect = null;
  let dragOffsetX = 0;
  let dragOffsetY = 0;
  let movedDuringDrag = false;
  let prevBodyUserSelect = '';
  let prevBodyCursor = '';

  const blockTouchScroll = (ev) => {
    if (isRepositioning && ev.cancelable) ev.preventDefault();
  };

  const clearPressTimer = () => {
    if (pressTimer) {
      clearTimeout(pressTimer);
      pressTimer = null;
    }
  };

  const detachWindowListeners = () => {
    window.removeEventListener('pointermove', onPointerMove, { capture: true });
    window.removeEventListener('pointerup', onPointerUp, { capture: true });
    window.removeEventListener('pointercancel', onPointerCancel, { capture: true });
    window.removeEventListener('blur', onWindowBlur);
    window.removeEventListener('touchmove', blockTouchScroll);
  };

  const finishReposition = (commit, { skipResetPos = false } = {}) => {
    clearPressTimer();
    detachWindowListeners();

    if (!isRepositioning) {
      activePointerId = null;
      return;
    }
    isRepositioning = false;
    activeRepositionCount = Math.max(0, activeRepositionCount - 1);
    activePointerId = null;
    lastPinDragEndedAt = Date.now();
    suppressNextClick = true;

    const wrap = el.querySelector('.pin-marker-wrap');
    wrap?.classList.remove('pin-repositioning');
    el.querySelector('.pin-drag-hint')?.classList.add('hidden');
    el.style.touchAction = '';
    document.body.style.userSelect = prevBodyUserSelect;
    document.body.style.cursor = prevBodyCursor;
    adapter.setZIndex(baseZIndex);
    adapter.setMapDraggable(true);

    if (commit && movedDuringDrag) {
      const finalLatLng = adapter.getLatLng();
      onPinMove(dragTargetEntry.day.id, dragTargetEntry.pin.id, finalLatLng.lat, finalLatLng.lng);
    } else if (!commit && !skipResetPos) {
      adapter.setLatLng(group.lat, group.lng);
    }
  };

  const onWindowBlur = () => {
    finishReposition(false);
  };

  const onPointerMove = (e) => {
    if (e.pointerId !== activePointerId) return;
    if (!isRepositioning) {
      const jitterLimit = activePointerType === 'mouse' ? 14 : 9;
      if (Math.hypot(e.clientX - startX, e.clientY - startY) > jitterLimit) {
        clearPressTimer();
        detachWindowListeners();
        activePointerId = null;
      }
      return;
    }

    e.preventDefault();
    movedDuringDrag = true;
    const x = e.clientX - mapRect.left + dragOffsetX;
    const y = e.clientY - mapRect.top + dragOffsetY;
    const nextLatLng = adapter.containerPointToLatLng(x, y);
    if (nextLatLng) {
      adapter.setLatLng(nextLatLng.lat, nextLatLng.lng);
    }
  };

  const onPointerUp = (e) => {
    if (e.pointerId !== activePointerId) return;
    finishReposition(true);
  };

  const onPointerCancel = (e) => {
    if (e.pointerId !== activePointerId) return;
    finishReposition(false);
  };

  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    // 防多指重複覆寫 activePointerId 導致拖曳與 body 鎖死
    if (activePointerId !== null || isRepositioning) return;
    if (e.pointerType === 'mouse') {
      e.stopPropagation();
    }
    dragTargetEntry = resolveTargetEntryFromDomTarget(e.target, group);
    activePointerId = e.pointerId;
    activePointerType = e.pointerType || 'mouse';
    startX = e.clientX;
    startY = e.clientY;
    movedDuringDrag = false;
    suppressNextClick = false;

    const holdDelay = activePointerType === 'mouse' ? LONG_PRESS_MOUSE_MS : LONG_PRESS_TOUCH_MS;

    clearPressTimer();
    pressTimer = setTimeout(() => {
      pressTimer = null;
      mapRect = adapter.getMapRect();
      const cur = adapter.getLatLng();
      const pinPt = adapter.latLngToContainerPoint(cur.lat, cur.lng);
      if (!mapRect || !pinPt) {
        detachWindowListeners();
        activePointerId = null;
        return;
      }

      isRepositioning = true;
      activeRepositionCount++;
      if (navigator.vibrate) navigator.vibrate(35);

      dragOffsetX = pinPt.x - (startX - mapRect.left);
      dragOffsetY = pinPt.y - (startY - mapRect.top);

      adapter.setMapDraggable(false);
      prevBodyUserSelect = document.body.style.userSelect;
      prevBodyCursor = document.body.style.cursor;
      document.body.style.userSelect = 'none';
      document.body.style.cursor = 'grabbing';
      window.addEventListener('touchmove', blockTouchScroll, { passive: false });
      el.style.touchAction = 'none';
      adapter.setZIndex(2400);
      const wrap = el.querySelector('.pin-marker-wrap');
      wrap?.classList.add('pin-repositioning');
      el.querySelector('.pin-drag-hint')?.classList.remove('hidden');
    }, holdDelay);

    window.addEventListener('pointermove', onPointerMove, { capture: true, passive: false });
    window.addEventListener('pointerup', onPointerUp, { capture: true });
    window.addEventListener('pointercancel', onPointerCancel, { capture: true });
    window.addEventListener('blur', onWindowBlur);
  });

  return {
    shouldSuppressClick: () => suppressNextClick,
    clearSuppress: () => {
      suppressNextClick = false;
    },
    resolveClickTarget: (domTarget) => resolveTargetEntryFromDomTarget(domTarget, group),
    destroy: () => {
      finishReposition(false, { skipResetPos: true });
    },
  };
}

function renderPinGroupOnMap(overlayGroup, group, onPinClick, onPinMove) {
  const map = getMap();
  const isGoogle = Boolean(overlayGroup?.isGoogle);
  const L = isGoogle ? null : getLeafletLib();
  if (!isGoogle && !L) return;

  const markerHtml = buildPinMarkerHtml(group);
  const baseZIndex = group.baseZIndex;

  if (isGoogle) {
    const gMap = overlayGroup.map;
    const proj = getGoogleProjection();
    const overlay = overlayGroup.add(
      createGoogleHtmlOverlay(gMap, {
        lat: group.lat,
        lng: group.lng,
        html: markerHtml,
        className: 'custom-pin-icon',
        zIndex: baseZIndex,
        pane: 'overlayMouseTarget',
      })
    );
    const el = overlay.getElement();
    window.google?.maps?.OverlayView?.preventMapHitsFrom?.(el);

    const dragState = bindPinInteractions(
      el,
      {
        getMapRect: () => gMap.getDiv()?.getBoundingClientRect() || null,
        getLatLng: () => overlay.getLatLng(),
        setLatLng: (la, ln) => overlay.setPosition(la, ln),
        latLngToContainerPoint: (la, ln) => proj?.latLngToContainerPoint(la, ln) || null,
        containerPointToLatLng: (x, y) => proj?.containerPointToLatLng(x, y) || null,
        setMapDraggable: (enabled) => gMap.setOptions({ draggable: enabled }),
        setZIndex: (z) => overlay.setZIndex(z),
      },
      { group, baseZIndex, bindDomClick: true, onPinClick, onPinMove }
    );
    if (typeof overlay.setOnRemove === 'function') {
      overlay.setOnRemove(() => dragState?.destroy?.());
    }
    return;
  }

  // Leaflet 分支
  const icon = L.divIcon({
    html: markerHtml,
    className: 'custom-pin-icon',
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });

  const marker = L.marker([group.lat, group.lng], {
    icon,
    zIndexOffset: baseZIndex,
  });
  marker.addTo(overlayGroup);

  const el = marker.getElement();
  const dragState = bindPinInteractions(
    el,
    {
      getMapRect: () => map?.getContainer()?.getBoundingClientRect() || null,
      getLatLng: () => marker.getLatLng(),
      setLatLng: (la, ln) => marker.setLatLng([la, ln]),
      latLngToContainerPoint: (la, ln) => map?.latLngToContainerPoint([la, ln]) || null,
      containerPointToLatLng: (x, y) => map?.containerPointToLatLng(L.point(x, y)) || null,
      setMapDraggable: (enabled) => {
        if (!map?.dragging) return;
        if (enabled && !map.dragging.enabled()) map.dragging.enable();
        if (!enabled && map.dragging.enabled()) map.dragging.disable();
      },
      setZIndex: (z) => marker.setZIndexOffset(z),
    },
    { group, baseZIndex, bindDomClick: true, onPinClick, onPinMove }
  );

  marker.on('remove', () => {
    dragState?.destroy?.();
  });
}

/**
 * 跨可見天數統一繪製地圖標點，並自動合併同地點多次造訪的編號圈圈（不同天採各自代表色並列顯示）
 */
export function renderVisibleDaysPinsOnMap(overlayGroup, visibleDays, activeDayId, onPinClick, onPinMove) {
  const groups = groupColocatedVisiblePins(visibleDays, activeDayId);
  groups.forEach((group) => {
    renderPinGroupOnMap(overlayGroup, group, onPinClick, onPinMove);
  });
}

export function renderDayPinsOnMap(overlayGroup, day, isActive, onPinClick, onPinMove) {
  if (!day) return;
  renderVisibleDaysPinsOnMap(overlayGroup, [day], isActive ? day.id : '', onPinClick, onPinMove);
}
