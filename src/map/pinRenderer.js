import { escapeHTML, refreshIcons, renderImageContent, sanitizeHexColor } from '../utils/format.js';
import { getGoogleProjection, getLeafletLib, getMap, hideBasemapPoiPopover } from './mapInit.js';
import { createGoogleHtmlOverlay } from './googleEngine.js';
import { isPinHitTarget, recordOverlayTap } from './mapInteractionGuard.js';

const LONG_PRESS_MOUSE_MS = 250;
const LONG_PRESS_TOUCH_MS = 360;
const CHILD_DRAG_TOUCH_HOLD_MS = 240;
const COLOCATED_EXACT_METERS = 18;
const COLOCATED_SAME_NAME_METERS = 45;
const COLOCATED_SAME_PLACE_ID_METERS = 120;

let lastPinDragEndedAt = 0;
let activeRepositionCount = 0;
let unlockedPinKey = null;
let justUnlockedPinKey = null;
let activeUnlockedController = null;
const selectedPinKeyByGroup = new Map();
const renderedControllers = [];

export function wasPinRecentlyDragged() {
  return Date.now() - lastPinDragEndedAt < 450;
}

export function isPinRepositioning() {
  return activeRepositionCount > 0;
}

export function getUnlockedPinKey() {
  return unlockedPinKey;
}

export function makePinKey(dayId, pinId) {
  return `${dayId || ''}:${pinId || ''}`;
}

function makeGroupSignature(entries) {
  return (entries || [])
    .map((e) => makePinKey(e.day?.id, e.pin?.id))
    .sort()
    .join('|');
}

function groupMatchesPinKey(group, pinKey) {
  if (!pinKey || !group?.entries?.length) return false;
  return group.entries.some((e) => makePinKey(e.day?.id, e.pin?.id) === pinKey);
}

export function clearSelectedColocatedPinEntries() {
  selectedPinKeyByGroup.clear();
}

export function clearUnlockedPinState({ resetSelection = false } = {}) {
  unlockedPinKey = null;
  justUnlockedPinKey = null;
  if (resetSelection) {
    selectedPinKeyByGroup.clear();
  }
  if (activeUnlockedController) {
    const prev = activeUnlockedController;
    activeUnlockedController = null;
    prev.setUnlocked(false, { animate: false });
  }
}

export function unlockPinOnMap(dayId, pinId, { animate = true } = {}) {
  const key = makePinKey(dayId, pinId);
  unlockedPinKey = key;
  justUnlockedPinKey = animate ? key : null;

  const targetCtrl = renderedControllers.find((c) => groupMatchesPinKey(c.group, key));
  if (targetCtrl) {
    const matchedEntry = targetCtrl.group.entries.find((e) => makePinKey(e.day?.id, e.pin?.id) === key);
    if (matchedEntry && targetCtrl.group.entries.length > 1) {
      targetCtrl.selectEntry(matchedEntry, { animateSwitch: false });
    }
    if (activeUnlockedController && activeUnlockedController !== targetCtrl) {
      activeUnlockedController.setUnlocked(false, { animate: false });
    }
    activeUnlockedController = targetCtrl;
    targetCtrl.setUnlocked(true, { animate });
    justUnlockedPinKey = null;
  }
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
 * 計算母景點展開「預設排列子景點」的相對螢幕像素偏移與遞減交錯延遲（總時長壓在 300ms 內）。
 * 座標基準為母景點錨點 (0, 0)（拍立得中心約在 y = -44，名稱標籤在 y = +4）。
 */
export function computeDefaultChildOffsets(count) {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  if (n === 0) return [];
  if (n === 1) {
    return [{ dx: 0, dy: -136, delayMs: 25 }];
  }
  if (n === 2) {
    return [
      { dx: -94, dy: -124, delayMs: 25 },
      { dx: 94, dy: -124, delayMs: 65 },
    ];
  }
  if (n === 3) {
    return [
      { dx: -116, dy: -102, delayMs: 25 },
      { dx: 0, dy: -150, delayMs: 62 },
      { dx: 116, dy: -102, delayMs: 92 },
    ];
  }
  if (n === 4) {
    return [
      { dx: -128, dy: -76, delayMs: 25 },
      { dx: -54, dy: -140, delayMs: 58 },
      { dx: 54, dy: -140, delayMs: 88 },
      { dx: 128, dy: -76, delayMs: 112 },
    ];
  }

  // 5 個以上採優雅扇形展開，保留與母景點拍立得框及下方操作條的舒適間距
  const offsets = [];
  const startDeg = -172;
  const endDeg = -8;
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 0.5 : i / (n - 1);
    const deg = startDeg + t * (endDeg - startDeg);
    const rad = (deg * Math.PI) / 180;
    const radius = n > 6 && i % 2 === 1 ? 168 : 138;
    const dx = Math.round(Math.cos(rad) * radius);
    const dy = Math.round(-48 + Math.sin(rad) * (radius * 0.88));
    // 遞減交錯節奏，尾端上限 145ms
    const delayMs = Math.min(145, Math.round(25 + i * (36 - Math.min(20, i * 3))));
    offsets.push({ dx, dy, delayMs });
  }
  return offsets;
}

function buildChildEntriesForEntry(entry) {
  const list = Array.isArray(entry?.pin?.childSpots) ? entry.pin.childSpots : [];
  const result = [];
  const seen = new Set();
  list.forEach((child, childIndex) => {
    if (!child || !child.name || seen.has(child.id)) return;
    seen.add(child.id);
    result.push({
      day: entry.day,
      pin: entry.pin,
      color: entry.color,
      child,
      childIndex,
    });
  });
  return result;
}

/**
 * 將群組目前的顯示焦點切換至指定的造訪節點（同步更新拍立得圖片、代表色、名稱與所屬子景點）
 */
export function applySelectedEntryToGroup(group, targetEntry) {
  if (!group || !targetEntry) return group;
  const fallbackImgHolder =
    group.entries.find((e) => e.isActive && e.pin.image) ||
    group.entries.find((e) => e.pin.image) ||
    null;
  const imageOwner = targetEntry.pin.image ? targetEntry : fallbackImgHolder || targetEntry;
  const childEntries = buildChildEntriesForEntry(targetEntry);

  group.primary = targetEntry;
  group.primaryKey = makePinKey(targetEntry.day?.id, targetEntry.pin?.id);
  group.primaryColor = targetEntry.color;
  group.displayImage = imageOwner?.pin?.image || null;
  group.imageOwnerEntry = imageOwner;
  group.childEntries = childEntries;
  group.hasChildren = childEntries.length > 0;
  group.lat = targetEntry.pin.lat;
  group.lng = targetEntry.pin.lng;
  return group;
}

/**
 * 將所有可見天數中「相同地點（同 placeId、距離 <= 18m、或 45m 內同名）」的標點彙整成群組，
 * 並支援記憶同地點目前切換檢視的節點與該節點專屬子景點。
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
    const groupSignature = makeGroupSignature(group.entries);
    const savedKey = selectedPinKeyByGroup.get(groupSignature);
    const selectedEntry =
      (savedKey && group.entries.find((e) => makePinKey(e.day?.id, e.pin?.id) === savedKey)) ||
      group.entries.find((e) => e.isActive) ||
      group.entries[0];

    const hasActive = group.entries.some((e) => e.isActive);
    const maxPinIdx = group.entries.reduce((m, e) => Math.max(m, e.pinIndex), 0);
    const anyHasChildren = group.entries.some((e) => Array.isArray(e.pin?.childSpots) && e.pin.childSpots.length > 0);

    const built = {
      groupSignature,
      entries: group.entries,
      hasActive,
      baseZIndex:
        (hasActive ? 520 : 360) +
        maxPinIdx +
        (group.entries.length > 1 ? 20 : 0) +
        (anyHasChildren ? 10 : 0),
    };
    return applySelectedEntryToGroup(built, selectedEntry);
  });
}

function buildVisitBadgeHtml(
  entry,
  { sizeClass = 'w-6 h-6', ringClass = 'ring-2 ring-owl-card shadow-md', isSelected = false } = {}
) {
  const dayLabel = entry.day?.name || `Day ${entry.dayIndex + 1}`;
  const childLen = Array.isArray(entry.pin?.childSpots) ? entry.pin.childSpots.length : 0;
  const childSuffix = childLen > 0 ? `（含 ${childLen} 個子景點）` : '';
  const actionHint = isSelected ? '目前檢視中，點下方「編輯」修改、再點可收合' : '點擊切換至此節點';
  const tooltip = `${dayLabel} · 第 ${entry.pinIndex + 1} 站 · ${entry.pin.name}${childSuffix}（${actionHint}）`;
  const activeClass = isSelected ? 'pin-visit-badge-active' : '';
  return `
    <button
      type="button"
      data-pin-day-id="${escapeHTML(entry.day.id)}"
      data-pin-id="${escapeHTML(entry.pin.id)}"
      aria-pressed="${isSelected ? 'true' : 'false'}"
      title="${escapeHTML(tooltip)}"
      aria-label="${escapeHTML(`切換至 ${dayLabel} 第 ${entry.pinIndex + 1} 站 ${entry.pin.name}`)}"
      class="pin-visit-badge ${activeClass} ${sizeClass} rounded-full text-white text-xs font-extrabold flex items-center justify-center ${ringClass} cursor-pointer shrink-0"
      style="background:${entry.color};"
    >
      ${entry.pinIndex + 1}
    </button>
  `;
}

function buildUnlockActionBarHtml({ hasImg, hasChildren, isMulti = false, primary = null }) {
  let nodeTagHtml = '';
  if (isMulti && primary) {
    const shortDay = (primary.day?.name || `Day ${primary.dayIndex + 1}`).split(/[·•]/)[0].trim();
    nodeTagHtml = `
      <span class="pin-unlock-node-tag" title="目前顯示：${escapeHTML(primary.day?.name || '')} 第 ${primary.pinIndex + 1} 站">
        <span class="pin-unlock-node-dot" style="background:${primary.color};"></span>
        <span>${escapeHTML(shortDay)} #${primary.pinIndex + 1}</span>
      </span>
    `;
  }
  return `
    <div class="pin-unlock-bar" role="toolbar" aria-label="已解鎖標點操作">
      ${nodeTagHtml}
      <button type="button" class="btn-pin-edit pin-unlock-action pin-unlock-action-primary" title="開啟標點詳細設定">
        <i data-lucide="pencil" class="w-3 h-3 shrink-0"></i>
        <span>編輯</span>
      </button>
      ${
        hasImg
          ? `<button type="button" class="btn-pin-view-image pin-unlock-action" title="查看完整景點圖案">
              <i data-lucide="zoom-in" class="w-3 h-3 shrink-0"></i>
              <span>大圖</span>
            </button>`
          : ''
      }
      <span class="pin-unlock-drag-hint" title="按住標點不放即可拖曳微調位置">長按移位</span>
      ${
        hasChildren
          ? `<button type="button" class="btn-pin-collapse pin-unlock-close" title="收合子景點並鎖定" aria-label="收合子景點並鎖定">
              <i data-lucide="x" class="w-3 h-3 shrink-0"></i>
            </button>`
          : ''
      }
    </div>
  `;
}

function buildMotherBadgeHtml(childCount, color) {
  if (!childCount || childCount <= 0) return '';
  return `
    <span
      class="pin-mother-badge absolute -bottom-2 -right-2 px-1.5 h-5 min-w-[24px] rounded-full text-white text-[10px] font-extrabold flex items-center justify-center gap-0.5 shadow-md ring-2 ring-owl-card pointer-events-none"
      style="background:${color};"
      title="母景點：含 ${childCount} 個子景點，點擊展開"
    >
      <i data-lucide="git-fork" class="w-2.5 h-2.5 shrink-0"></i>
      <span>${childCount}</span>
    </span>
  `;
}

export function buildPinMarkerHtml(group, { unlocked = false, justUnlocked = false, switched = false } = {}) {
  const entries = group.entries;
  const primary = group.primary;
  const primaryKey = makePinKey(primary?.day?.id, primary?.pin?.id);
  const color = group.primaryColor;
  const displayImage = group.displayImage;
  const hasImg = Boolean(displayImage);
  const isMulti = entries.length > 1;
  const childCount = (group.childEntries || []).length;
  const hasChildren = childCount > 0;

  const stateClasses = [
    unlocked ? 'pin-unlocked' : '',
    justUnlocked ? 'pin-just-unlocked' : '',
    switched ? 'pin-switched-node' : '',
    isMulti ? 'pin-is-multi' : '',
    hasChildren ? 'pin-is-mother' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const unlockBarHtml = buildUnlockActionBarHtml({ hasImg, hasChildren, isMulti, primary });
  const motherBadgeHtml = buildMotherBadgeHtml(childCount, color);
  const imgZoomCornerHtml = hasImg
    ? `<button type="button" class="btn-pin-view-image pin-image-zoom-corner" title="點擊查看完整圖案" aria-label="查看 ${escapeHTML(primary.pin.name)} 完整圖案">
        <i data-lucide="zoom-in" class="w-3 h-3"></i>
      </button>`
    : '';

  if (isMulti) {
    const badgesHtml = entries
      .map((entry) =>
        buildVisitBadgeHtml(entry, {
          sizeClass: hasImg ? 'w-6 h-6' : 'w-7 h-7',
          ringClass: hasImg ? 'ring-2 ring-owl-card shadow-md' : 'shadow-xs',
          isSelected: makePinKey(entry.day?.id, entry.pin?.id) === primaryKey,
        })
      )
      .join('');
    const wraps = entries.length > 5;
    const imgRowLayout = wraps
      ? 'flex flex-wrap items-center justify-center gap-1.5 w-[156px]'
      : 'flex flex-nowrap items-center justify-center gap-1.5 whitespace-nowrap';
    const pillRowLayout = wraps
      ? 'flex flex-wrap items-center justify-center gap-1.5 w-[176px] rounded-2xl'
      : 'flex flex-nowrap items-center justify-center gap-1.5 whitespace-nowrap rounded-full';

    return hasImg
      ? `
        <div class="pin-marker-wrap w-max select-none flex flex-col items-center ${stateClasses}" style="transform: translate(-50%, -88%);">
          <span class="pin-drag-hint hidden mb-1 px-2.5 py-0.5 rounded-full bg-owl-darkTop/95 text-owl-cream text-[11px] font-bold shadow-md whitespace-nowrap pointer-events-none">拖曳調整位置</span>
          <div class="pin-badge-row relative z-10 ${imgRowLayout} -mb-2.5 px-1 pointer-events-none">
            ${badgesHtml}
          </div>
          <div class="pin-bubble-frame relative p-1 rounded-2xl bg-owl-card shadow-float cursor-pointer" style="border: 3px solid ${color};">
            <div class="w-12 h-12 rounded-xl overflow-hidden bg-owl-canvas pointer-events-none">
              ${renderImageContent(displayImage, 'w-full h-full')}
            </div>
            ${imgZoomCornerHtml}
            ${motherBadgeHtml}
          </div>
          <div class="pin-pointer-tip w-0 h-0 border-l-[6px] border-l-transparent border-r-[6px] border-r-transparent border-t-[7px] -mt-[1px] pointer-events-none" style="border-top-color:${color};"></div>
          <div class="pin-name-label mt-0.5 px-2.5 py-0.5 rounded-lg bg-owl-panel/95 backdrop-blur-xs border border-owl-border shadow-sm text-xs font-extrabold text-owl-text whitespace-nowrap max-w-[165px] truncate pointer-events-none">
            ${escapeHTML(primary.pin.name)}
          </div>
          ${unlockBarHtml}
        </div>
      `
      : `
        <div class="pin-marker-wrap w-max select-none flex flex-col items-center ${stateClasses}" style="transform: translate(-50%, -88%);">
          <span class="pin-drag-hint hidden mb-1 px-2.5 py-0.5 rounded-full bg-owl-darkTop/95 text-owl-cream text-[11px] font-bold shadow-md whitespace-nowrap pointer-events-none">拖曳調整位置</span>
          <div class="pin-bubble-frame pin-badge-row relative ${pillRowLayout} p-1.5 bg-owl-card shadow-float border-2 cursor-pointer" style="border-color:${color};">
            ${badgesHtml}
            ${motherBadgeHtml}
          </div>
          <div class="pin-pointer-tip w-0 h-0 border-l-[6px] border-l-transparent border-r-[6px] border-r-transparent border-t-[8px] -mt-[1px] pointer-events-none" style="border-top-color:${color};"></div>
          <div class="pin-name-label mt-0.5 px-2.5 py-0.5 rounded-lg bg-owl-panel/95 backdrop-blur-xs border border-owl-border shadow-sm text-xs font-extrabold text-owl-text whitespace-nowrap max-w-[165px] truncate pointer-events-none">
            ${escapeHTML(primary.pin.name)}
          </div>
          ${unlockBarHtml}
        </div>
      `;
  }

  return hasImg
    ? `
      <div class="pin-marker-wrap w-max select-none flex flex-col items-center ${stateClasses}" style="transform: translate(-50%, -88%);">
        <span class="pin-drag-hint hidden mb-1 px-2.5 py-0.5 rounded-full bg-owl-darkTop/95 text-owl-cream text-[11px] font-bold shadow-md whitespace-nowrap pointer-events-none">拖曳調整位置</span>
        <div class="pin-bubble-frame relative p-1 rounded-2xl bg-owl-card shadow-float cursor-pointer" style="border: 3px solid ${color};">
          <div class="w-12 h-12 rounded-xl overflow-hidden bg-owl-canvas pointer-events-none">
            ${renderImageContent(displayImage, 'w-full h-full')}
          </div>
          <span class="absolute -top-2.5 -left-2.5 w-6 h-6 rounded-full text-white text-xs font-extrabold flex items-center justify-center shadow-md ring-2 ring-owl-card" style="background:${color};">
            ${primary.pinIndex + 1}
          </span>
          ${imgZoomCornerHtml}
          ${motherBadgeHtml}
        </div>
        <div class="pin-pointer-tip w-0 h-0 border-l-[6px] border-l-transparent border-r-[6px] border-r-transparent border-t-[7px] -mt-[1px] pointer-events-none" style="border-top-color:${color};"></div>
        <div class="pin-name-label mt-0.5 px-2.5 py-0.5 rounded-lg bg-owl-panel/95 backdrop-blur-xs border border-owl-border shadow-sm text-xs font-extrabold text-owl-text whitespace-nowrap max-w-[165px] truncate pointer-events-none">
          ${escapeHTML(primary.pin.name)}
        </div>
        ${unlockBarHtml}
      </div>
    `
    : `
      <div class="pin-marker-wrap w-max select-none flex flex-col items-center ${stateClasses}" style="transform: translate(-50%, -88%);">
        <span class="pin-drag-hint hidden mb-1 px-2.5 py-0.5 rounded-full bg-owl-darkTop/95 text-owl-cream text-[11px] font-bold shadow-md whitespace-nowrap pointer-events-none">拖曳調整位置</span>
        <div class="pin-bubble-frame relative w-9 h-9 rounded-full text-white text-xs font-extrabold flex items-center justify-center shadow-float ring-[2.5px] ring-owl-card cursor-pointer" style="background:${color};">
          ${primary.pinIndex + 1}
          ${motherBadgeHtml}
        </div>
        <div class="pin-pointer-tip w-0 h-0 border-l-[6px] border-l-transparent border-r-[6px] border-r-transparent border-t-[8px] -mt-[1px] pointer-events-none" style="border-top-color:${color};"></div>
        <div class="pin-name-label mt-0.5 px-2.5 py-0.5 rounded-lg bg-owl-panel/95 backdrop-blur-xs border border-owl-border shadow-sm text-xs font-extrabold text-owl-text whitespace-nowrap max-w-[165px] truncate pointer-events-none">
          ${escapeHTML(primary.pin.name)}
        </div>
        ${unlockBarHtml}
      </div>
    `;
}

export function buildChildSpotMarkerHtml(childEntry, { delayMs = 30, fromX = 0, fromY = 18 } = {}) {
  const { day, pin, color, child } = childEntry;
  const safeColor = sanitizeHexColor(color);
  const hasImg = Boolean(child.image);
  const isCustom = Boolean(child.customPosition && Number.isFinite(child.lat) && Number.isFinite(child.lng));

  return `
    <div
      class="child-spot-card select-none"
      data-child-id="${escapeHTML(child.id)}"
      data-parent-day-id="${escapeHTML(day.id)}"
      data-parent-pin-id="${escapeHTML(pin.id)}"
      style="--child-delay:${delayMs}ms; --pop-from-x:${Math.round(fromX)}px; --pop-from-y:${Math.round(fromY)}px; border-color:${safeColor};"
      title="${escapeHTML(child.name)}（點擊檢視・拖曳可設定彈開位置）"
    >
      ${
        hasImg
          ? `<button type="button" class="btn-child-view-image child-spot-thumb" title="點擊查看完整圖案" aria-label="查看 ${escapeHTML(child.name)} 完整圖案">
              ${renderImageContent(child.image, 'w-full h-full')}
            </button>`
          : `<span class="child-spot-dot" style="background:${safeColor};">
              <i data-lucide="sparkles" class="w-3 h-3 text-white"></i>
            </span>`
      }
      <div class="child-spot-body">
        <div class="child-spot-name">${escapeHTML(child.name)}</div>
        ${
          child.notes
            ? `<div class="child-spot-note">${escapeHTML(child.notes)}</div>`
            : `<div class="child-spot-meta">${isCustom ? '📍 自訂位置' : '拖曳可定點'}</div>`
        }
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
 * 綁定單個彈出子景點卡片的點擊（看詳情／看大圖）與拖曳定點（拖曳後存為自訂地圖座標）
 */
function bindChildCardInteractions(cardEl, childEntry, adapter, { onChildSpotClick, onChildSpotMove, onPinImagePreview }) {
  if (!cardEl) return () => {};

  let activePointerId = null;
  let activePointerType = 'mouse';
  let startX = 0;
  let startY = 0;
  let isDragging = false;
  let movedDuringDrag = false;
  let holdTimer = null;
  let ghostEl = null;
  let suppressClick = false;
  let prevBodyUserSelect = '';
  let prevBodyCursor = '';

  const clearHold = () => {
    if (holdTimer) {
      clearTimeout(holdTimer);
      holdTimer = null;
    }
  };

  const blockTouchScroll = (ev) => {
    if (isDragging && ev.cancelable) ev.preventDefault();
  };

  const detach = () => {
    window.removeEventListener('pointermove', onPointerMove, { capture: true });
    window.removeEventListener('pointerup', onPointerUp, { capture: true });
    window.removeEventListener('pointercancel', onPointerCancel, { capture: true });
    window.removeEventListener('blur', onBlur);
    window.removeEventListener('touchmove', blockTouchScroll);
  };

  const beginDrag = (clientX, clientY) => {
    if (isDragging) return;
    isDragging = true;
    activeRepositionCount++;
    if (navigator.vibrate) navigator.vibrate(25);
    adapter.setMapDraggable(false);
    prevBodyUserSelect = document.body.style.userSelect;
    prevBodyCursor = document.body.style.cursor;
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'grabbing';
    window.addEventListener('touchmove', blockTouchScroll, { passive: false });

    cardEl.classList.add('child-spot-dragging');
    const rect = cardEl.getBoundingClientRect();
    ghostEl = cardEl.cloneNode(true);
    ghostEl.classList.remove('child-spot-dragging');
    ghostEl.classList.add('child-spot-drag-ghost');
    ghostEl.style.left = `${clientX}px`;
    ghostEl.style.top = `${clientY}px`;
    ghostEl.style.minWidth = `${Math.round(rect.width)}px`;
    document.body.appendChild(ghostEl);
  };

  const endDrag = (commit, clientX, clientY) => {
    clearHold();
    detach();

    if (!isDragging) {
      activePointerId = null;
      return;
    }

    isDragging = false;
    activeRepositionCount = Math.max(0, activeRepositionCount - 1);
    activePointerId = null;
    lastPinDragEndedAt = Date.now();
    suppressClick = true;

    cardEl.classList.remove('child-spot-dragging');
    if (ghostEl) {
      ghostEl.remove();
      ghostEl = null;
    }
    document.body.style.userSelect = prevBodyUserSelect;
    document.body.style.cursor = prevBodyCursor;
    adapter.setMapDraggable(true);

    if (commit && movedDuringDrag && typeof onChildSpotMove === 'function') {
      const mapRect = adapter.getMapRect();
      if (mapRect && Number.isFinite(clientX) && Number.isFinite(clientY)) {
        const ll = adapter.containerPointToLatLng(clientX - mapRect.left, clientY - mapRect.top);
        if (ll && Number.isFinite(ll.lat) && Number.isFinite(ll.lng)) {
          onChildSpotMove(childEntry.day.id, childEntry.pin.id, childEntry.child.id, ll.lat, ll.lng);
        }
      }
    }
  };

  const onBlur = () => endDrag(false);

  const onPointerMove = (e) => {
    if (e.pointerId !== activePointerId) return;
    const dist = Math.hypot(e.clientX - startX, e.clientY - startY);

    if (!isDragging) {
      if (activePointerType === 'mouse' && dist > 7) {
        clearHold();
        beginDrag(e.clientX, e.clientY);
        movedDuringDrag = true;
      } else if (activePointerType !== 'mouse' && dist > 9) {
        clearHold();
        detach();
        activePointerId = null;
      }
      return;
    }

    e.preventDefault();
    movedDuringDrag = true;
    if (ghostEl) {
      ghostEl.style.left = `${e.clientX}px`;
      ghostEl.style.top = `${e.clientY}px`;
    }
  };

  const onPointerUp = (e) => {
    if (e.pointerId !== activePointerId) return;
    endDrag(true, e.clientX, e.clientY);
  };

  const onPointerCancel = (e) => {
    if (e.pointerId !== activePointerId) return;
    endDrag(false);
  };

  cardEl.addEventListener('mousedown', (ev) => {
    if (ev.button === 0) ev.stopPropagation();
  });
  cardEl.addEventListener('contextmenu', (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
  });
  cardEl.addEventListener('dblclick', (ev) => ev.stopPropagation());
  cardEl.addEventListener('dragstart', (ev) => ev.preventDefault());

  cardEl.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (e.target.closest('.btn-child-view-image')) {
      e.stopPropagation();
      return;
    }
    if (activePointerId !== null || isDragging) return;
    e.stopPropagation();
    activePointerId = e.pointerId;
    activePointerType = e.pointerType || 'mouse';
    startX = e.clientX;
    startY = e.clientY;
    movedDuringDrag = false;
    suppressClick = false;

    if (activePointerType !== 'mouse') {
      clearHold();
      holdTimer = setTimeout(() => {
        holdTimer = null;
        beginDrag(startX, startY);
      }, CHILD_DRAG_TOUCH_HOLD_MS);
    }

    window.addEventListener('pointermove', onPointerMove, { capture: true, passive: false });
    window.addEventListener('pointerup', onPointerUp, { capture: true });
    window.addEventListener('pointercancel', onPointerCancel, { capture: true });
    window.addEventListener('blur', onBlur);
  });

  cardEl.addEventListener('click', (ev) => {
    ev.stopPropagation();
    recordOverlayTap(ev.clientX, ev.clientY);
    hideBasemapPoiPopover();
    if (suppressClick || wasPinRecentlyDragged()) {
      suppressClick = false;
      return;
    }
    if (ev.target.closest('.btn-child-view-image') && childEntry.child.image) {
      if (typeof onPinImagePreview === 'function') {
        onPinImagePreview(childEntry.day.id, childEntry.pin.id, childEntry.child.id);
      }
      return;
    }
    if (typeof onChildSpotClick === 'function') {
      onChildSpotClick(childEntry.day.id, childEntry.pin.id, childEntry.child.id);
    }
  });

  return () => {
    endDrag(false);
  };
}

/**
 * 掛載母景點展開後的子景點：
 * - 預設位置子景點：以螢幕像素扇形＋SVG 虛線連結緊貼母景點展開（縮放時永不擠成一團）
 * - 自訂位置子景點：精準錨定於地圖指定 (lat, lng)＋地圖虛線連線至母景點
 */
function mountExpandedChildren(overlayGroup, parentEl, group, adapter, callbacks) {
  const childEntries = group.childEntries || [];
  if (childEntries.length === 0) return () => {};

  const isGoogle = Boolean(overlayGroup?.isGoogle);
  const L = isGoogle ? null : getLeafletLib();
  const map = getMap();

  const defaultChildren = [];
  const customChildren = [];
  childEntries.forEach((ce) => {
    if (ce.child.customPosition && Number.isFinite(ce.child.lat) && Number.isFinite(ce.child.lng)) {
      customChildren.push(ce);
    } else {
      defaultChildren.push(ce);
    }
  });

  const cleanups = [];

  // 1) 預設排列子景點（畫面空間扇形掛載於母景點錨點上）
  if (defaultChildren.length > 0 && parentEl) {
    const offsets = computeDefaultChildOffsets(defaultChildren.length);
    const fanLayer = document.createElement('div');
    fanLayer.className = 'pin-children-fan';

    const parentCenterY = -44;
    const svgLines = offsets
      .map(
        ({ dx, dy, delayMs }) =>
          `<line x1="0" y1="${parentCenterY}" x2="${dx}" y2="${dy}" stroke="${group.primaryColor}" stroke-width="2" stroke-dasharray="4 4" stroke-linecap="round" class="child-tether-svg-line" style="animation-delay:${delayMs}ms;" />`
      )
      .join('');

    fanLayer.innerHTML = `<svg class="pin-children-tether-svg" viewBox="-220 -220 440 440" width="440" height="440" aria-hidden="true">${svgLines}</svg>`;

    defaultChildren.forEach((ce, idx) => {
      const { dx, dy, delayMs } = offsets[idx];
      const slot = document.createElement('div');
      slot.className = 'child-spot-marker child-spot-fan-slot';
      slot.style.left = `${dx}px`;
      slot.style.top = `${dy}px`;
      // 從母景點方向向外彈出（限制起點位移，流暢自然不突兀）
      const fromX = Math.max(-46, Math.min(46, -dx * 0.42));
      const fromY = Math.max(-46, Math.min(46, (parentCenterY - dy) * 0.42));
      slot.innerHTML = buildChildSpotMarkerHtml(ce, { delayMs, fromX, fromY });
      fanLayer.appendChild(slot);

      const cardEl = slot.querySelector('.child-spot-card');
      refreshIcons(slot);
      cleanups.push(bindChildCardInteractions(cardEl, ce, adapter, callbacks));
    });

    parentEl.appendChild(fanLayer);
    cleanups.push(() => {
      fanLayer.remove();
    });
  }

  // 2) 自訂地圖座標子景點（實際地理座標錨點＋虛線連線至母景點）
  if (customChildren.length > 0) {
    const parentPt = adapter.latLngToContainerPoint(group.lat, group.lng);

    customChildren.forEach((ce, idx) => {
      const delayMs = Math.min(130, 30 + (defaultChildren.length + idx) * 32);
      const childPt = adapter.latLngToContainerPoint(ce.child.lat, ce.child.lng);
      let fromX = 0;
      let fromY = 18;
      if (parentPt && childPt) {
        fromX = Math.max(-52, Math.min(52, (parentPt.x - childPt.x) * 0.35));
        fromY = Math.max(-52, Math.min(52, (parentPt.y - childPt.y) * 0.35));
      }
      const html = `<div class="w-max pointer-events-none" style="transform: translate(-50%, -50%);">${buildChildSpotMarkerHtml(ce, { delayMs, fromX, fromY })}</div>`;

      if (isGoogle) {
        const gMap = overlayGroup.map;
        const gmaps = window.google?.maps;
        let tetherLine = null;
        if (gmaps?.Polyline) {
          tetherLine = new gmaps.Polyline({
            map: gMap,
            path: [
              { lat: group.lat, lng: group.lng },
              { lat: ce.child.lat, lng: ce.child.lng },
            ],
            clickable: false,
            geodesic: false,
            strokeOpacity: 0,
            zIndex: 980,
            icons: [
              {
                icon: {
                  path: 'M 0,-1 0,1',
                  strokeOpacity: 0.78,
                  strokeColor: group.primaryColor,
                  strokeWeight: 2.4,
                  scale: 3,
                },
                offset: '0',
                repeat: '12px',
              },
            ],
          });
        }

        const childOverlay = createGoogleHtmlOverlay(gMap, {
          lat: ce.child.lat,
          lng: ce.child.lng,
          html,
          className: 'child-spot-marker',
          zIndex: 1350 + idx,
          pane: 'overlayMouseTarget',
        });
        const childEl = childOverlay.getElement();
        refreshIcons(childEl);
        const cardEl = childEl.querySelector('.child-spot-card');
        if (cardEl) {
          window.google?.maps?.OverlayView?.preventMapHitsFrom?.(cardEl);
        }
        const unbind = bindChildCardInteractions(cardEl, ce, adapter, callbacks);

        cleanups.push(() => {
          unbind();
          try {
            childOverlay.setMap(null);
          } catch {
            // ignore
          }
          try {
            tetherLine?.setMap(null);
          } catch {
            // ignore
          }
        });
      } else if (L && map) {
        const tetherLine = L.polyline(
          [
            [group.lat, group.lng],
            [ce.child.lat, ce.child.lng],
          ],
          {
            color: group.primaryColor,
            weight: 2.4,
            opacity: 0.78,
            dashArray: '5 6',
            interactive: false,
          }
        ).addTo(map);

        const icon = L.divIcon({
          html,
          className: 'child-spot-marker',
          iconSize: [0, 0],
          iconAnchor: [0, 0],
        });
        const childMarker = L.marker([ce.child.lat, ce.child.lng], {
          icon,
          zIndexOffset: 1350 + idx,
        }).addTo(map);

        const childEl = childMarker.getElement();
        refreshIcons(childEl);
        const cardEl = childEl?.querySelector('.child-spot-card');
        const unbind = bindChildCardInteractions(cardEl, ce, adapter, callbacks);

        cleanups.push(() => {
          unbind();
          try {
            map.removeLayer(childMarker);
          } catch {
            // ignore
          }
          try {
            map.removeLayer(tetherLine);
          } catch {
            // ignore
          }
        });
      }
    });
  }

  return () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      try {
        fn();
      } catch {
        // ignore
      }
    }
  };
}

/**
 * 兩段式標點互動（防縮放／平移誤拖曳）：
 * 1) 鎖定狀態：不阻擋地圖拖曳、不啟動長按；單點（移動 <= 8px）跳動解鎖（母景點同時展開子景點）
 * 2) 已解鎖狀態：再點擊標點或編輯鈕開啟詳情、點大圖鈕看完整圖案、長按標點才啟動拖曳調整位置
 */
function bindPinInteractions(
  el,
  adapter,
  {
    overlayGroup,
    group,
    baseZIndex,
    initialUnlocked,
    initialAnimate,
    onPinClick,
    onPinMove,
    onPinImagePreview,
    onChildSpotClick,
    onChildSpotMove,
  }
) {
  if (!el) return null;

  let isUnlocked = Boolean(initialUnlocked);
  let suppressNextClick = false;
  let dragTargetEntry = group.primary;
  let cleanupChildren = null;

  // 追蹤鎖定狀態下的指標是否真的滑動過（避免平移／縮放地圖時放手誤解鎖）
  let tapPointerId = null;
  let tapStartX = 0;
  let tapStartY = 0;
  let tapMovedTooFar = false;
  const activeTouches = new Set();

  const collapseChildren = () => {
    if (typeof cleanupChildren === 'function') {
      const fn = cleanupChildren;
      cleanupChildren = null;
      fn();
    }
  };

  const expandChildrenIfMother = () => {
    collapseChildren();
    if (!group.hasChildren) return;
    cleanupChildren = mountExpandedChildren(overlayGroup, el, group, adapter, {
      onChildSpotClick,
      onChildSpotMove,
      onPinImagePreview,
    });
  };

  const replaceMarkerWrap = ({ unlocked, justUnlocked = false, switched = false }) => {
    const oldWrap = el.querySelector('.pin-marker-wrap');
    const html = buildPinMarkerHtml(group, { unlocked, justUnlocked, switched }).trim();
    const tpl = document.createElement('template');
    tpl.innerHTML = html;
    const nextWrap = tpl.content.firstElementChild;
    if (!nextWrap) return null;
    if (oldWrap) {
      oldWrap.replaceWith(nextWrap);
    } else {
      el.prepend(nextWrap);
    }
    refreshIcons(nextWrap);
    if (justUnlocked || switched) {
      nextWrap.addEventListener(
        'animationend',
        () => {
          nextWrap.classList.remove('pin-just-unlocked', 'pin-switched-node');
        },
        { once: true }
      );
    }
    return nextWrap;
  };

  const selectEntry = (nextEntry, { animateSwitch = true } = {}) => {
    if (!nextEntry) return;
    const nextKey = makePinKey(nextEntry.day?.id, nextEntry.pin?.id);
    if (group.groupSignature) {
      selectedPinKeyByGroup.set(group.groupSignature, nextKey);
    }
    applySelectedEntryToGroup(group, nextEntry);
    dragTargetEntry = nextEntry;
    if (isUnlocked) {
      unlockedPinKey = nextKey;
    }
    replaceMarkerWrap({ unlocked: isUnlocked, switched: animateSwitch && isUnlocked });
    if (isUnlocked) {
      expandChildrenIfMother();
    }
  };

  const setUnlocked = (nextUnlocked, { animate = false } = {}) => {
    isUnlocked = Boolean(nextUnlocked);
    const wrap = el.querySelector('.pin-marker-wrap');
    if (wrap) {
      wrap.classList.toggle('pin-unlocked', isUnlocked);
      wrap.classList.remove('pin-just-unlocked', 'pin-switched-node');
      if (isUnlocked && animate) {
        // 強制重排確保跳動解鎖動畫俐落觸發
        void wrap.offsetWidth;
        wrap.classList.add('pin-just-unlocked');
        const onAnimEnd = () => {
          wrap.classList.remove('pin-just-unlocked');
        };
        wrap.addEventListener('animationend', onAnimEnd, { once: true });
      }
    }

    if (isUnlocked) {
      adapter.setZIndex(Math.max(baseZIndex + 700, 1200));
      expandChildrenIfMother();
    } else {
      collapseChildren();
      adapter.setZIndex(baseZIndex);
    }
  };

  const controller = {
    group,
    selectEntry,
    setUnlocked,
    destroy: () => {
      finishReposition(false, { skipResetPos: true });
      collapseChildren();
      if (activeUnlockedController === controller) {
        activeUnlockedController = null;
      }
    },
  };

  const handleTapClick = (ev) => {
    // 子景點卡片有自己的獨立點擊邏輯，不往母景點冒泡
    if (ev?.target?.closest?.('.child-spot-marker')) return;
    // 嚴格限定僅可見圖標／編號圈／操作鈕觸發，避免外層透明區或寬標籤誤觸
    if (!isPinHitTarget(ev?.target)) return;
    if (ev?.stopPropagation) ev.stopPropagation();
    recordOverlayTap(ev?.clientX, ev?.clientY);
    hideBasemapPoiPopover();

    if (suppressNextClick || wasPinRecentlyDragged() || tapMovedTooFar) {
      suppressNextClick = false;
      tapMovedTooFar = false;
      return;
    }

    const clickedBadge = ev?.target?.closest?.('.pin-visit-badge');
    const clickedEntry = resolveTargetEntryFromDomTarget(ev?.target, group);
    const currentKey = makePinKey(group.primary?.day?.id, group.primary?.pin?.id);
    const clickedKey = makePinKey(clickedEntry?.day?.id, clickedEntry?.pin?.id);

    // 1) 尚未解鎖：若點選上方不同編號圈圈，同步切換至該節點並播放跳動解鎖動畫（母景點亦同步展開對應子景點）
    if (!isUnlocked) {
      if (clickedBadge && clickedKey !== currentKey) {
        selectEntry(clickedEntry, { animateSwitch: false });
      }
      if (activeUnlockedController && activeUnlockedController !== controller) {
        activeUnlockedController.setUnlocked(false, { animate: false });
      }
      unlockedPinKey = clickedKey;
      activeUnlockedController = controller;
      setUnlocked(true, { animate: true });
      return;
    }

    // 2) 已解鎖狀態：僅明確點擊「編輯」鈕才開啟詳細設定，避免瀏覽其他景點時誤觸本體彈出設定視窗
    if (ev?.target?.closest?.('.btn-pin-collapse')) {
      clearUnlockedPinState();
      return;
    }

    if (ev?.target?.closest?.('.btn-pin-view-image')) {
      if (typeof onPinImagePreview === 'function') {
        const owner = group.imageOwnerEntry || group.primary;
        onPinImagePreview(owner.day.id, owner.pin.id);
      }
      return;
    }

    if (ev?.target?.closest?.('.btn-pin-edit')) {
      if (typeof onPinClick === 'function') {
        onPinClick(group.primary.day.id, group.primary.pin.id);
      }
      return;
    }

    // 點擊操作微條的空白／文字提示區不誤觸收合或開設定
    if (ev?.target?.closest?.('.pin-unlock-bar')) {
      return;
    }

    // 同地點多節點：點擊非目前檢視中的編號圈圈，於原地即時切換節點卡片、代表色與專屬子景點
    if (clickedBadge && group.entries.length > 1 && clickedKey !== currentKey) {
      selectEntry(clickedEntry, { animateSwitch: true });
      return;
    }

    // 再次點擊已選中標點圖標／已選中圓圈：直接收合鎖定，方便檢視周邊其他景點
    clearUnlockedPinState();
  };

  el.addEventListener('click', handleTapClick);

  el.addEventListener('contextmenu', (ev) => {
    if (ev.target?.closest?.('.child-spot-marker')) return;
    if (!isPinHitTarget(ev.target)) return;
    ev.preventDefault();
    ev.stopPropagation();
  });
  el.addEventListener('dblclick', (ev) => {
    if (isPinHitTarget(ev.target)) ev.stopPropagation();
  });
  el.addEventListener('dragstart', (ev) => {
    ev.preventDefault();
  });
  el.addEventListener('selectstart', (ev) => {
    ev.preventDefault();
  });
  // 關鍵防誤觸：僅於「已解鎖」狀態才阻止滑鼠 mousedown 傳遞給底圖，讓鎖定標點上方可直接順暢平移地圖
  el.addEventListener('mousedown', (ev) => {
    if (ev.target?.closest?.('.child-spot-marker')) return;
    if (!isPinHitTarget(ev.target)) return;
    if (ev.button === 0 && isUnlocked) {
      ev.stopPropagation();
    }
  });

  // 追蹤鎖定狀態下的輕點 vs 平移／雙指縮放
  let tapPointerType = 'mouse';
  el.addEventListener('pointerdown', (e) => {
    if (e.target?.closest?.('.child-spot-marker')) return;
    if (!isPinHitTarget(e.target)) return;
    activeTouches.add(e.pointerId);
    if (activeTouches.size > 1) {
      tapMovedTooFar = true;
      return;
    }
    tapPointerId = e.pointerId;
    tapPointerType = e.pointerType || 'mouse';
    tapStartX = e.clientX;
    tapStartY = e.clientY;
    tapMovedTooFar = false;
  });
  const onGlobalTapMove = (e) => {
    if (e.pointerId === tapPointerId && !isRepositioning) {
      const moveLimit = tapPointerType === 'mouse' ? 8 : 10;
      if (Math.hypot(e.clientX - tapStartX, e.clientY - tapStartY) > moveLimit) {
        tapMovedTooFar = true;
      }
    }
  };
  window.addEventListener('pointermove', onGlobalTapMove, { passive: true });
  const onGlobalPointerEnd = (e) => {
    activeTouches.delete(e.pointerId);
    if (e.pointerId === tapPointerId) {
      tapPointerId = null;
    }
  };
  const onGlobalTapBlur = () => {
    activeTouches.clear();
    tapPointerId = null;
  };
  window.addEventListener('pointerup', onGlobalPointerEnd, { passive: true });
  window.addEventListener('pointercancel', onGlobalPointerEnd, { passive: true });
  window.addEventListener('blur', onGlobalTapBlur);

  // ==================== 長按拖曳移位（嚴格限定僅在「已解鎖」狀態啟動） ====================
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

  function finishReposition(commit, { skipResetPos = false } = {}) {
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
    const frame = el.querySelector('.pin-bubble-frame');
    if (frame) frame.style.touchAction = '';
    document.body.style.userSelect = prevBodyUserSelect;
    document.body.style.cursor = prevBodyCursor;
    adapter.setZIndex(isUnlocked ? Math.max(baseZIndex + 700, 1200) : baseZIndex);
    adapter.setMapDraggable(true);

    if (commit && movedDuringDrag && typeof onPinMove === 'function') {
      const finalLatLng = adapter.getLatLng();
      onPinMove(dragTargetEntry.day.id, dragTargetEntry.pin.id, finalLatLng.lat, finalLatLng.lng);
    } else if (!commit && !skipResetPos) {
      adapter.setLatLng(group.lat, group.lng);
      if (isUnlocked && group.hasChildren) {
        expandChildrenIfMother();
      }
    }
  }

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

  if (typeof onPinMove === 'function') {
    el.addEventListener('pointerdown', (e) => {
      if (e.target?.closest?.('.child-spot-marker')) return;
      if (!isPinHitTarget(e.target)) return;
      if (e.target?.closest?.('.pin-unlock-bar') || e.target?.closest?.('.btn-pin-view-image')) return;
      // 鎖定狀態絕不啟動長按拖曳，徹底防止縮放／平移誤拉標點
      if (!isUnlocked) return;
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      if (activePointerId !== null || isRepositioning || activeTouches.size > 1) return;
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
        if (!isUnlocked) return;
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
        collapseChildren();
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
        const frame = el.querySelector('.pin-bubble-frame');
        if (frame) frame.style.touchAction = 'none';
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
  }

  // 若重建圖層前此標點原已解鎖，無縫維持解鎖狀態與展開中的子景點
  if (initialUnlocked) {
    activeUnlockedController = controller;
    setUnlocked(true, { animate: Boolean(initialAnimate) });
  }

  const origDestroy = controller.destroy;
  controller.destroy = () => {
    window.removeEventListener('pointermove', onGlobalTapMove, { passive: true });
    window.removeEventListener('pointerup', onGlobalPointerEnd, { passive: true });
    window.removeEventListener('pointercancel', onGlobalPointerEnd, { passive: true });
    window.removeEventListener('blur', onGlobalTapBlur);
    origDestroy();
  };

  renderedControllers.push(controller);
  return controller;
}

function renderPinGroupOnMap(overlayGroup, group, onPinClick, onPinMove, extraCallbacks = {}) {
  const map = getMap();
  const isGoogle = Boolean(overlayGroup?.isGoogle);
  const L = isGoogle ? null : getLeafletLib();
  if (!isGoogle && !L) return;

  const initialUnlocked = groupMatchesPinKey(group, unlockedPinKey);
  const initialAnimate = initialUnlocked && groupMatchesPinKey(group, justUnlockedPinKey);
  if (initialAnimate) {
    justUnlockedPinKey = null;
  }

  const markerHtml = buildPinMarkerHtml(group, {
    unlocked: initialUnlocked,
    justUnlocked: initialAnimate,
  });
  const baseZIndex = group.baseZIndex;
  const zIndex = initialUnlocked ? Math.max(baseZIndex + 700, 1200) : baseZIndex;

  if (isGoogle) {
    const gMap = overlayGroup.map;
    const proj = getGoogleProjection();
    const overlay = overlayGroup.add(
      createGoogleHtmlOverlay(gMap, {
        lat: group.lat,
        lng: group.lng,
        html: markerHtml,
        className: 'custom-pin-icon',
        zIndex,
        pane: 'overlayMouseTarget',
      })
    );
    const el = overlay.getElement();
    refreshIcons(el);

    const ctrl = bindPinInteractions(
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
      {
        overlayGroup,
        group,
        baseZIndex,
        initialUnlocked,
        initialAnimate,
        onPinClick,
        onPinMove,
        onPinImagePreview: extraCallbacks.onPinImagePreview,
        onChildSpotClick: extraCallbacks.onChildSpotClick,
        onChildSpotMove: extraCallbacks.onChildSpotMove,
      }
    );
    if (typeof overlay.setOnRemove === 'function') {
      overlay.setOnRemove(() => ctrl?.destroy?.());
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
    zIndexOffset: zIndex,
  });
  marker.addTo(overlayGroup);

  const el = marker.getElement();
  refreshIcons(el);

  const ctrl = bindPinInteractions(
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
    {
      overlayGroup,
      group,
      baseZIndex,
      initialUnlocked,
      initialAnimate,
      onPinClick,
      onPinMove,
      onPinImagePreview: extraCallbacks.onPinImagePreview,
      onChildSpotClick: extraCallbacks.onChildSpotClick,
      onChildSpotMove: extraCallbacks.onChildSpotMove,
    }
  );

  marker.on('remove', () => {
    ctrl?.destroy?.();
  });
}

/**
 * 跨可見天數統一繪製地圖標點，支援：
 * - 同地點多次造訪並列天數色圈
 * - 點擊跳動解鎖防誤觸拖曳（再點編輯、長按移動）
 * - 母子節點點擊展開子景點（預設扇形排列或自訂地圖位置）
 */
export function renderVisibleDaysPinsOnMap(
  overlayGroup,
  visibleDays,
  activeDayId,
  onPinClick,
  onPinMove,
  extraCallbacks = {}
) {
  while (renderedControllers.length > 0) {
    const old = renderedControllers.pop();
    try {
      old.destroy();
    } catch {
      // ignore
    }
  }
  activeUnlockedController = null;

  const groups = groupColocatedVisiblePins(visibleDays, activeDayId);
  // 若先前解鎖的標點已不在目前可見圖層內，自動清除解鎖狀態
  if (unlockedPinKey && !groups.some((g) => groupMatchesPinKey(g, unlockedPinKey))) {
    unlockedPinKey = null;
    justUnlockedPinKey = null;
  }

  groups.forEach((group) => {
    renderPinGroupOnMap(overlayGroup, group, onPinClick, onPinMove, extraCallbacks);
  });
}

export function renderDayPinsOnMap(overlayGroup, day, isActive, onPinClick, onPinMove, extraCallbacks = {}) {
  if (!day) return;
  renderVisibleDaysPinsOnMap(overlayGroup, [day], isActive ? day.id : '', onPinClick, onPinMove, extraCallbacks);
}
