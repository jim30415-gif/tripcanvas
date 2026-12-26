import {
  applySelectedEntryToGroup,
  computeDefaultChildOffsets,
  groupColocatedVisiblePins,
  makePinKey,
} from '../pinRenderer.js';
import { getTransportDisplayInfo } from '../../state/selectors.js';
import { escapeHTML, pickReadableChipColor, renderImageContent, sanitizeHexColor } from '../../utils/format.js';
import { recordOverlayTap } from '../mapInteractionGuard.js';

/**
 * 3D 寶可夢風格懸停照片地標 ＋ 空中弧線交通膠囊管理器
 *
 * 100% 繼承 2D 所有可見天數標點（含照片、預設插畫、同地點多天彩色編號圈切換、
 * 點擊跳動解鎖、母子景點扇形展開、圖片大圖預覽與路線膠囊開啟交通視窗）。
 */
export function createHoverPins3DManager({ map, maplibregl }) {
  const pinMarkers = [];
  const routeMarkers = [];
  let unlockedKey = null;
  let activeController = null;
  const controllersByKey = new Map();

  function clearAllMarkers() {
    pinMarkers.forEach((m) => {
      try {
        m.remove();
      } catch {
        // ignore
      }
    });
    pinMarkers.length = 0;

    routeMarkers.forEach((m) => {
      try {
        m.remove();
      } catch {
        // ignore
      }
    });
    routeMarkers.length = 0;

    controllersByKey.clear();
    activeController = null;
  }

  function collapseUnlocked() {
    unlockedKey = null;
    if (activeController) {
      const prev = activeController;
      activeController = null;
      prev.setUnlocked(false);
    }
  }

  function buildBadgesHtml(group) {
    const multiple = group.entries.length > 1;
    const items = group.entries
      .map((entry) => {
        const key = makePinKey(entry.day?.id, entry.pin?.id);
        const selected = key === group.primaryKey;
        const num = entry.pinIndex + 1;
        const badgeColor = sanitizeHexColor(entry.color);
        const dayTitle = escapeHTML(entry.day?.name || `Day ${entry.dayIndex + 1}`);
        const pinTitle = escapeHTML(entry.pin?.name || '');
        return `
          <button
            type="button"
            class="pin-visit-badge pin3d-visit-badge ${multiple ? 'is-multi' : ''} ${selected ? 'is-selected' : ''}"
            data-entry-key="${escapeHTML(key)}"
            title="${dayTitle} · #${num} ${pinTitle}"
            aria-label="${dayTitle} 第 ${num} 站 ${pinTitle}"
            style="background:${badgeColor}"
          >${num}</button>
        `;
      })
      .join('');
    return `<div class="pin3d-visit-badges">${items}</div>`;
  }

  function buildChildFanHtml(group) {
    if (!group.hasChildren || !group.childEntries.length) return '';
    const offsets = computeDefaultChildOffsets(group.childEntries.length);
    const color = sanitizeHexColor(group.primaryColor);
    const cards = group.childEntries
      .map((ce, idx) => {
        const off = offsets[idx] || { dx: 0, dy: -115, delayMs: 30 };
        // 在 3D 浮空光柱上方展開時，將偏移略微收斂讓子景點緊貼母地標四周
        const dx = Math.round(off.dx * 0.88);
        const dy = Math.round(off.dy * 0.72 - 42);
        const imgHtml = renderImageContent(ce.child.image, ce.child.name, 'w-full h-full object-cover', {
          presetClass: 'w-full h-full',
        });
        return `
          <button
            type="button"
            class="pin3d-child-card"
            data-child-id="${escapeHTML(ce.child.id)}"
            style="--child-dx:${dx}px; --child-dy:${dy}px; --child-delay:${off.delayMs}ms; --pin-color:${color}"
            title="${escapeHTML(ce.child.name)}"
          >
            <span class="pin3d-child-thumb">${imgHtml}</span>
            <span class="pin3d-child-name">${escapeHTML(ce.child.name)}</span>
          </button>
        `;
      })
      .join('');
    return `<div class="pin3d-child-fan">${cards}</div>`;
  }

  function createPinMarker(group, callbacks) {
    const root = document.createElement('div');
    root.className = 'pin3d-beacon-root';
    if (!group.hasActive) {
      root.classList.add('is-inactive-day');
    }

    const renderContent = () => {
      const color = sanitizeHexColor(group.primaryColor);
      const pinName = escapeHTML(group.primary?.pin?.name || '未命名景點');
      const imgHtml = renderImageContent(group.displayImage, group.primary?.pin?.name || '', 'w-full h-full object-cover', {
        presetClass: 'w-full h-full',
      });
      const childCountBadge = group.hasChildren
        ? `<span class="pin3d-child-count" title="包含 ${group.childEntries.length} 個子景點">+${group.childEntries.length}</span>`
        : '';

      root.style.setProperty('--pin-color', color);
      root.innerHTML = `
        <div class="pin3d-ground-pad" aria-hidden="true">
          <span class="pin3d-ground-pulse"></span>
          <span class="pin3d-ground-core"></span>
        </div>
        <div class="pin3d-beam" aria-hidden="true"></div>
        <div class="pin3d-float-stage">
          ${buildChildFanHtml(group)}
          <div class="pin3d-medallion-wrap">
            ${buildBadgesHtml(group)}
            <div class="pin3d-orbit-ring" aria-hidden="true"></div>
            <button
              type="button"
              class="pin3d-medallion-hit"
              aria-label="${pinName}"
              title="${pinName}"
            >
              <span class="pin3d-photo-disc">
                ${imgHtml}
              </span>
              ${childCountBadge}
            </button>
          </div>
          <div class="pin3d-title-pill">${pinName}</div>
          <div class="pin3d-unlock-bar pin-unlock-bar">
            <button type="button" class="pin3d-action-btn" data-action="edit" title="編輯景點與支出">編輯</button>
            <button type="button" class="pin3d-action-btn" data-action="zoom-img" title="查看大圖">大圖</button>
            <button type="button" class="pin3d-action-btn" data-action="focus" title="拉近 3D 環景檢視">近看</button>
          </div>
        </div>
      `;

      // 1. 點擊照片圓盤：首次跳動解鎖，已解鎖再點擊開啟景點詳細視窗
      const medallionBtn = root.querySelector('.pin3d-medallion-hit');
      medallionBtn?.addEventListener('click', (ev) => {
        ev.stopPropagation();
        recordOverlayTap(ev.clientX, ev.clientY);
        const currentKey = group.primaryKey;
        if (unlockedKey === currentKey) {
          callbacks.onPinClick?.(group.primary.day.id, group.primary.pin.id);
          return;
        }
        if (activeController && activeController !== controller) {
          activeController.setUnlocked(false);
        }
        unlockedKey = currentKey;
        activeController = controller;
        controller.setUnlocked(true);
      });

      // 2. 同地點多天／多次造訪彩色編號圈：原地切換檢視節點
      root.querySelectorAll('.pin3d-visit-badge').forEach((badgeBtn) => {
        badgeBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          recordOverlayTap(ev.clientX, ev.clientY);
          const targetKey = badgeBtn.dataset.entryKey;
          const targetEntry = group.entries.find((e) => makePinKey(e.day?.id, e.pin?.id) === targetKey);
          if (!targetEntry) return;
          applySelectedEntryToGroup(group, targetEntry);
          if (activeController && activeController !== controller) {
            activeController.setUnlocked(false);
          }
          unlockedKey = group.primaryKey;
          activeController = controller;
          renderContent();
          controller.setUnlocked(true);
        });
      });

      // 3. 已解鎖動作列（編輯／大圖／3D 近看）
      root.querySelectorAll('.pin3d-action-btn').forEach((btn) => {
        btn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          recordOverlayTap(ev.clientX, ev.clientY);
          const act = btn.dataset.action;
          const p = group.primary;
          if (!p) return;
          if (act === 'edit') {
            callbacks.onPinClick?.(p.day.id, p.pin.id);
          } else if (act === 'zoom-img') {
            const imgOwner = group.imageOwnerEntry || p;
            callbacks.onPinImagePreview?.(imgOwner.day.id, imgOwner.pin.id, null);
          } else if (act === 'focus') {
            callbacks.onFocusPin3D?.(p.pin.lat, p.pin.lng);
          }
        });
      });

      // 4. 子景點卡片點擊開啟子景點預覽卡
      root.querySelectorAll('.pin3d-child-card').forEach((childBtn) => {
        childBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          recordOverlayTap(ev.clientX, ev.clientY);
          const childId = childBtn.dataset.childId;
          const p = group.primary;
          if (p && childId) {
            callbacks.onChildSpotClick?.(p.day.id, p.pin.id, childId);
          }
        });
      });
    };

    const controller = {
      group,
      root,
      setUnlocked(next) {
        root.classList.toggle('is-unlocked', Boolean(next));
        if (next) {
          root.style.zIndex = '60';
        } else {
          root.style.zIndex = group.hasActive ? '30' : '15';
        }
      },
    };

    renderContent();
    const isInitiallyUnlocked = Boolean(
      unlockedKey && group.entries.some((e) => makePinKey(e.day?.id, e.pin?.id) === unlockedKey)
    );
    if (isInitiallyUnlocked) {
      activeController = controller;
      controller.setUnlocked(true);
    } else {
      controller.setUnlocked(false);
    }

    const marker = new maplibregl.Marker({
      element: root,
      anchor: 'bottom',
    })
      .setLngLat([group.lng, group.lat])
      .addTo(map);

    pinMarkers.push(marker);
    group.entries.forEach((e) => {
      controllersByKey.set(makePinKey(e.day?.id, e.pin?.id), controller);
    });
  }

  function createRouteApexPill(day, pin, nextPin, pinIndex, isActive, onRouteClick) {
    if (!pin?.transportToNext || !nextPin) return;
    const info = getTransportDisplayInfo(pin.transportToNext);
    const dayColor = sanitizeHexColor(day.color);
    const chipColor = pickReadableChipColor(dayColor);
    const midLat = (pin.lat + nextPin.lat) / 2;
    const midLng = (pin.lng + nextPin.lng) / 2;

    const wrap = document.createElement('div');
    wrap.className = 'route3d-pill-anchor';
    if (!isActive) wrap.classList.add('is-inactive-day');

    const pill = document.createElement('button');
    pill.type = 'button';
    pill.className = 'route-pill-marker route3d-apex-pill';
    pill.style.setProperty('--route-color', dayColor);
    pill.style.setProperty('--route-text-color', chipColor);
    pill.title = `${day.name} · ${pin.name} → ${nextPin.name}（點擊設定交通方式）`;

    const pillLabel = info?.mapPill || `${info?.emoji || '🚆'} ${info?.leftTitle || '交通'}`;
    pill.innerHTML = `
      <span class="route3d-pill-text">${escapeHTML(pillLabel)}</span>
      <span class="route3d-pill-arrow" aria-hidden="true">➔</span>
    `;

    pill.addEventListener('click', (ev) => {
      ev.stopPropagation();
      recordOverlayTap(ev.clientX, ev.clientY);
      onRouteClick?.(day.id, pinIndex);
    });

    wrap.appendChild(pill);

    const marker = new maplibregl.Marker({
      element: wrap,
      anchor: 'center',
    })
      .setLngLat([midLng, midLat])
      .addTo(map);

    routeMarkers.push(marker);
  }

  return {
    /**
     * 依最新行程可見天數同步所有 3D 懸停標點與空中弧線交通膠囊
     */
    sync({ visibleDays = [], activeDayId = '', callbacks = {} }) {
      clearAllMarkers();

      // 1. 空中弧線中點交通摘要膠囊
      (visibleDays || []).forEach((day) => {
        if (!day || day.visible === false) return;
        const isActive = day.id === activeDayId;
        (day.pins || []).forEach((pin, idx) => {
          const nextPin = day.pins[idx + 1];
          if (!nextPin || !pin.transportToNext) return;
          createRouteApexPill(day, pin, nextPin, idx, isActive, callbacks.onRouteClick);
        });
      });

      // 2. 繼承 2D 群組演算法的寶可夢風格懸停照片地標
      const groups = groupColocatedVisiblePins(visibleDays, activeDayId);
      groups.forEach((group) => {
        createPinMarker(group, callbacks);
      });
    },

    unlockPin(dayId, pinId) {
      const key = makePinKey(dayId, pinId);
      const ctrl = controllersByKey.get(key);
      if (activeController && activeController !== ctrl) {
        activeController.setUnlocked(false);
      }
      unlockedKey = key;
      activeController = ctrl || null;
      ctrl?.setUnlocked(true);
    },

    collapseUnlocked,

    destroy() {
      clearAllMarkers();
      unlockedKey = null;
    },
  };
}
