import { EXPENSE_CATEGORIES } from '../config/constants.js';
import { PRESET_ARTWORKS } from '../config/presets.js';
import { getState, saveState } from '../state/store.js';
import { collectCustomExpenseCategoryNames } from '../state/selectors.js';
import {
  buildCurrencyOptionsHTML,
  convertToTwdSync,
  ensureFxRatesLoaded,
  formatCurrencyAmount,
} from '../services/currencyClient.js';
import { buildGoogleMapsPlaceUrl, isJapanCoord } from '../utils/geo.js';
import {
  escapeHTML,
  formatTWD,
  refreshIcons,
  renderImageContent,
  sanitizeHexColor,
  sanitizePinImage,
  uid,
} from '../utils/format.js';
import { flyToPoint } from '../map/mapInit.js';
import { isCustomDialogOpen, showToast } from './dialog.js';
import { isImageLightboxOpen, openImageLightbox } from './imageLightbox.js';
import { setMobileTab } from './mobileNav.js';

let editingPinContext = null;
let onChangeCallback = null;
let onDeletePinCallback = null;
let onRequestPickChildPositionCallback = null;

function buildCategoryOptionsHTML(selectedId = 'other') {
  return EXPENSE_CATEGORIES.map(
    (c) => `<option value="${c.id}" ${selectedId === c.id ? 'selected' : ''}>${c.emoji} ${c.label}</option>`
  ).join('');
}

function buildChildPresetOptionsHTML(selectedKey = '', { hasUploadedPhoto = false } = {}) {
  const uploadedOpt = hasUploadedPhoto
    ? `<option value="__uploaded__" selected>📷 已上傳照片</option>`
    : '';
  const base = `<option value="" ${!selectedKey && !hasUploadedPhoto ? 'selected' : ''}>✨ 預設圓點</option>`;
  const arts = Object.entries(PRESET_ARTWORKS)
    .map(
      ([key, art]) =>
        `<option value="${escapeHTML(key)}" ${selectedKey === key ? 'selected' : ''}>${escapeHTML(art.name)}</option>`
    )
    .join('');
  return uploadedOpt + base + arts;
}

function populateNewChildPresetSelect() {
  const sel = document.getElementById('select-new-childspot-preset');
  if (!sel || sel.dataset.populated === '1') return;
  sel.innerHTML = buildChildPresetOptionsHTML('');
  sel.dataset.populated = '1';
}

function renderNewChildPhotoPreview() {
  const wrap = document.getElementById('new-childspot-photo-preview-wrap');
  const btn = document.getElementById('btn-preview-new-childspot-photo');
  const label = document.getElementById('label-new-childspot-photo');
  const img = editingPinContext?.draftNewChildImage;

  if (!wrap || !btn) return;
  if (img) {
    btn.innerHTML = renderImageContent(img, 'w-full h-full');
    wrap.classList.remove('hidden');
    if (label) label.textContent = '更換照片';
  } else {
    btn.innerHTML = '';
    wrap.classList.add('hidden');
    if (label) label.textContent = '上傳照片';
  }
}

function renderCustomCategorySuggestions() {
  const datalist = document.getElementById('custom-expense-category-suggestions');
  if (!datalist) return;
  const names = collectCustomExpenseCategoryNames(getState(), editingPinContext?.draftSubSpots || []);
  datalist.innerHTML = names.map((name) => `<option value="${escapeHTML(name)}"></option>`).join('');
}

function syncNewSubSpotCustomCategoryField({ focusOnShow = false } = {}) {
  const catSel = document.getElementById('select-new-subspot-category');
  const wrap = document.getElementById('wrap-new-subspot-custom-category');
  const inp = document.getElementById('input-new-subspot-custom-category');
  if (!catSel || !wrap || !inp) return;
  const isCustom = catSel.value === 'custom';
  wrap.classList.toggle('hidden', !isCustom);
  if (isCustom && focusOnShow) {
    inp.focus();
  }
}

function renderNewSubSpotFxPreview() {
  const previewEl = document.getElementById('new-subspot-fx-preview');
  const currencySel = document.getElementById('select-new-subspot-currency');
  const costInp = document.getElementById('input-new-subspot-cost');
  if (!previewEl || !currencySel || !costInp) return;

  const currency = currencySel.value || 'TWD';
  const rawVal = Number(costInp.value);
  if (currency === 'TWD' || !Number.isFinite(rawVal) || rawVal <= 0) {
    previewEl.classList.add('hidden');
    previewEl.innerHTML = '';
    return;
  }

  const conv = convertToTwdSync(rawVal, currency);
  const rateTag = conv.rateSource === 'live' ? '即時匯率' : '參考匯率';
  previewEl.innerHTML = `💱 <strong>${escapeHTML(formatCurrencyAmount(rawVal, currency))}</strong>（${escapeHTML(currency)}）≈ <strong>${formatTWD(conv.amountTwd)}</strong>（${rateTag}，新增後自動換算新台幣計入總支出）`;
  previewEl.classList.remove('hidden');
}

function renderDetailImagePreview() {
  const preview = document.getElementById('detail-image-preview');
  const removeBtn = document.getElementById('btn-remove-pin-image');
  const img = editingPinContext?.draftImage;

  if (img) {
    preview.innerHTML = `
      ${renderImageContent(img, 'w-full h-full')}
      <span class="pointer-events-none absolute bottom-1.5 right-1.5 w-6 h-6 rounded-full bg-owl-darkTop/80 text-white flex items-center justify-center shadow-sm opacity-85 group-hover:opacity-100 transition">
        <i data-lucide="zoom-in" class="w-3.5 h-3.5"></i>
      </span>
    `;
    preview.classList.remove('border-dashed');
    preview.classList.add('border-solid', 'border-owl-accentBorder', 'cursor-zoom-in');
    preview.setAttribute('title', '點擊查看完整圖案');
    removeBtn.classList.remove('hidden');
    refreshIcons(preview);
  } else {
    preview.innerHTML = `<span class="text-xs text-owl-muted text-center px-2">尚未設定圖片</span>`;
    preview.classList.add('border-dashed');
    preview.classList.remove('border-solid', 'border-owl-accentBorder', 'cursor-zoom-in');
    preview.removeAttribute('title');
    removeBtn.classList.add('hidden');
  }
}

function renderPresetGallery() {
  const gallery = document.getElementById('preset-gallery');
  const currentVal =
    editingPinContext?.draftImage?.type === 'preset' ? editingPinContext.draftImage.value : null;

  gallery.innerHTML = Object.entries(PRESET_ARTWORKS)
    .map(([key, art]) => {
      const selected = currentVal === key;
      const previewImg = renderImageContent({ type: 'preset', value: key }, 'w-full h-full');
      return `
        <button type="button" data-preset-key="${escapeHTML(key)}" title="${escapeHTML(art.name)}" class="btn-pick-preset flex flex-col items-center gap-1 p-1.5 rounded-xl border-2 transition ${selected ? 'border-owl-primary bg-owl-softBg scale-105' : 'border-owl-cardBorder bg-white dark:bg-owl-card hover:border-owl-accentBorder'}">
          <div class="w-full aspect-square rounded-lg overflow-hidden">${previewImg}</div>
          <span class="text-xs font-bold text-owl-subtext leading-none pb-0.5">${escapeHTML(art.name)}</span>
        </button>
      `;
    })
    .join('');

  gallery.querySelectorAll('.btn-pick-preset').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!editingPinContext) return;
      editingPinContext.draftImage = { type: 'preset', value: btn.dataset.presetKey };
      document.getElementById('input-pin-image-url').value = '';
      renderDetailImagePreview();
      renderPresetGallery();
    });
  });
}

function renderDetailChildSpots() {
  const listEl = document.getElementById('detail-childspots-list');
  const countEl = document.getElementById('detail-childspots-count');
  const spots = editingPinContext?.draftChildSpots || [];

  if (countEl) {
    countEl.textContent = `${spots.length} 個子景點`;
  }
  if (!listEl) return;

  if (spots.length === 0) {
    listEl.innerHTML = `<div class="text-xs sm:text-sm text-owl-muted text-center py-3 bg-owl-card rounded-xl border border-dashed border-owl-border">尚未新增子景點（新增後即成為母景點，地圖點擊可展開）</div>`;
    return;
  }

  listEl.innerHTML = spots
    .map((child, idx) => {
      const presetKey = child.image?.type === 'preset' ? child.image.value : '';
      const hasUploadedPhoto = Boolean(child.image && child.image.type !== 'preset');
      const hasCustomPos = Boolean(child.customPosition && Number.isFinite(child.lat) && Number.isFinite(child.lng));
      const posLabel = hasCustomPos
        ? `📍 自訂 (${Number(child.lat).toFixed(4)}, ${Number(child.lng).toFixed(4)})`
        : '預設旁側排列';

      return `
        <div class="childspot-row bg-owl-card border border-owl-cardBorder rounded-xl p-2.5 space-y-2" data-child-row-id="${escapeHTML(child.id)}">
          <div class="flex items-center gap-2">
            ${
              child.image
                ? `<button type="button" data-preview-child-idx="${idx}" title="點擊查看完整圖案" class="btn-preview-child-img w-10 h-10 rounded-xl overflow-hidden border border-owl-cardBorder bg-owl-canvas shrink-0 cursor-zoom-in">
                    ${renderImageContent(child.image, 'w-full h-full')}
                  </button>`
                : `<label title="點擊上傳此子景點照片" class="w-10 h-10 rounded-xl border border-dashed border-owl-border hover:border-owl-primary bg-owl-softBg/60 hover:bg-owl-softBg text-owl-subtext hover:text-owl-primaryDeep flex items-center justify-center shrink-0 cursor-pointer transition">
                    <i data-lucide="image-plus" class="w-4 h-4"></i>
                    <input type="file" accept="image/*" data-child-idx="${idx}" class="sr-only childspot-file-input" />
                  </label>`
            }
            <input type="text" maxlength="80" data-child-idx="${idx}" data-field="name" aria-label="子景點名稱" value="${escapeHTML(child.name)}" placeholder="子景點名稱" class="childspot-input flex-1 min-w-0 bg-white dark:bg-owl-canvas px-2.5 py-1.5 rounded-lg border border-owl-border text-sm font-bold text-owl-text focus:outline-none focus:ring-2 focus:ring-owl-primary/35" />
            <button type="button" data-del-child-idx="${idx}" aria-label="刪除此子景點" title="刪除此子景點" class="btn-del-childspot w-8 h-8 rounded-lg text-owl-muted hover:text-[#A65D57] dark:hover:text-[#E89B94] hover:bg-[#F9EDEC] dark:hover:bg-[#35201F] flex items-center justify-center shrink-0 transition">
              <i data-lucide="x" class="w-4 h-4"></i>
            </button>
          </div>
          <input type="text" maxlength="200" data-child-idx="${idx}" data-field="notes" aria-label="子景點備註" value="${escapeHTML(child.notes || '')}" placeholder="簡短備註（選填）" class="childspot-input w-full bg-white dark:bg-owl-canvas px-2.5 py-1.5 rounded-lg border border-owl-border text-xs text-owl-text placeholder-owl-muted focus:outline-none focus:ring-2 focus:ring-owl-primary/30" />
          <div class="flex flex-wrap items-center gap-1.5">
            <label class="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white dark:bg-owl-canvas hover:bg-owl-softBg border border-owl-border hover:border-owl-accentBorder text-xs font-bold text-owl-text hover:text-owl-primaryDeep cursor-pointer transition shrink-0">
              <i data-lucide="camera" class="w-3 h-3 text-owl-primary shrink-0"></i>
              <span>${hasUploadedPhoto ? '更換照片' : '上傳照片'}</span>
              <input type="file" accept="image/*" data-child-idx="${idx}" class="sr-only childspot-file-input" />
            </label>
            <select data-child-idx="${idx}" data-field="preset" title="或選擇子景點插畫" aria-label="子景點圖示" class="childspot-input bg-owl-softBg/70 hover:bg-owl-softBg px-2 py-1 rounded-lg border border-owl-border text-xs font-bold text-owl-text focus:outline-none shrink-0 max-w-[116px]">
              ${buildChildPresetOptionsHTML(presetKey, { hasUploadedPhoto })}
            </select>
            ${
              child.image
                ? `<button type="button" data-clear-img-idx="${idx}" title="移除此子景點圖片" class="btn-clear-child-img px-2 py-1 rounded-lg text-[11px] font-bold text-[#A65D57] dark:text-[#E89B94] hover:bg-[#F9EDEC] dark:hover:bg-[#35201F] transition shrink-0">移除圖片</button>`
                : ''
            }
            <span class="ml-auto text-[11px] font-bold px-2 py-1 rounded-lg border ${hasCustomPos ? 'bg-[#EBF2EC] dark:bg-[#1D2D22] border-[#C7DCCB] dark:border-[#32523C] text-[#3E5C45] dark:text-[#9FD0AB]' : 'bg-owl-softBg/70 border-owl-border text-owl-subtext'} shrink-0">
              ${escapeHTML(posLabel)}
            </span>
            <button type="button" data-pick-child-idx="${idx}" class="btn-pick-child-pos inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white dark:bg-owl-canvas hover:bg-owl-softBg border border-owl-border text-xs font-bold text-owl-primaryDeep transition shrink-0">
              <i data-lucide="map-pin" class="w-3 h-3"></i>
              <span>${hasCustomPos ? '改位置' : '指定位置'}</span>
            </button>
            ${
              hasCustomPos
                ? `<button type="button" data-reset-child-idx="${idx}" title="恢復預設於母景點旁展開" class="btn-reset-child-pos inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-bold text-owl-muted hover:text-owl-text hover:bg-owl-softBg border border-owl-border transition shrink-0">
                    <i data-lucide="rotate-ccw" class="w-3 h-3"></i>
                    <span>重設</span>
                  </button>`
                : ''
            }
          </div>
        </div>
      `;
    })
    .join('');

  refreshIcons(listEl);

  listEl.querySelectorAll('.childspot-input').forEach((inp) => {
    const evt = inp.tagName === 'SELECT' ? 'change' : 'input';
    inp.addEventListener(evt, () => {
      if (!editingPinContext) return;
      const idx = Number(inp.dataset.childIdx);
      const field = inp.dataset.field;
      const child = editingPinContext.draftChildSpots[idx];
      if (!child) return;
      if (field === 'name') {
        child.name = inp.value;
      } else if (field === 'notes') {
        child.notes = inp.value;
      } else if (field === 'preset') {
        const key = inp.value;
        if (key === '__uploaded__') return;
        child.image = key ? { type: 'preset', value: key } : null;
        renderDetailChildSpots();
      }
    });
  });

  listEl.querySelectorAll('.childspot-file-input').forEach((fileInp) => {
    fileInp.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      const idx = Number(fileInp.dataset.childIdx);
      e.target.value = '';
      if (!file || !editingPinContext) return;
      const ctx = editingPinContext;
      compressLocalImageFile(file, {
        maxDim: 640,
        onSuccess: (imgObj) => {
          if (!editingPinContext || editingPinContext !== ctx) return;
          const child = editingPinContext.draftChildSpots[idx];
          if (!child) return;
          child.image = imgObj;
          renderDetailChildSpots();
          showToast(`已為子景點「${child.name || '子景點'}」上傳照片`, 'success');
        },
      });
    });
  });

  listEl.querySelectorAll('.btn-clear-child-img').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.clearImgIdx);
      const child = editingPinContext?.draftChildSpots?.[idx];
      if (!child) return;
      child.image = null;
      renderDetailChildSpots();
    });
  });

  listEl.querySelectorAll('.btn-preview-child-img').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.previewChildIdx);
      const child = editingPinContext?.draftChildSpots?.[idx];
      if (!child?.image) return;
      openImageLightbox(child.image, { title: child.name || '子景點圖片' });
    });
  });

  listEl.querySelectorAll('.btn-del-childspot').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!editingPinContext) return;
      editingPinContext.draftChildSpots.splice(Number(btn.dataset.delChildIdx), 1);
      renderDetailChildSpots();
    });
  });

  listEl.querySelectorAll('.btn-reset-child-pos').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.resetChildIdx);
      const child = editingPinContext?.draftChildSpots?.[idx];
      if (!child) return;
      delete child.customPosition;
      delete child.lat;
      delete child.lng;
      renderDetailChildSpots();
      showToast(`已將「${child.name}」恢復為預設展開排列`, 'info');
    });
  });

  listEl.querySelectorAll('.btn-pick-child-pos').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.pickChildIdx);
      const ctx = editingPinContext;
      const child = ctx?.draftChildSpots?.[idx];
      if (!ctx || !child || typeof onRequestPickChildPositionCallback !== 'function') return;

      const state = getState();
      const day = state.days.find((d) => d.id === ctx.dayId);
      const pin = day?.pins.find((p) => p.id === ctx.pinId);
      const modalEl = document.getElementById('modal-pin-detail');
      modalEl?.classList.add('hidden');
      if (window.innerWidth < 1024) setMobileTab('map');

      onRequestPickChildPositionCallback({
        dayId: ctx.dayId,
        pinId: ctx.pinId,
        childName: child.name || '子景點',
        parentLat: ctx.draftLat ?? pin?.lat,
        parentLng: ctx.draftLng ?? pin?.lng,
        onPicked: (lat, lng) => {
          if (editingPinContext !== ctx) return;
          child.customPosition = true;
          child.lat = Number(lat.toFixed(6));
          child.lng = Number(lng.toFixed(6));
          modalEl?.classList.remove('hidden');
          renderDetailChildSpots();
          document.getElementById('section-childspots')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          showToast(`已指定「${child.name}」彈開位置，請記得點「完成儲存」`, 'success');
        },
        onCancel: () => {
          if (editingPinContext !== ctx) return;
          modalEl?.classList.remove('hidden');
        },
      });
    });
  });
}

function addChildSpotFromInput() {
  if (!editingPinContext) return;
  const nameInp = document.getElementById('input-new-childspot-name');
  const notesInp = document.getElementById('input-new-childspot-notes');
  const presetSel = document.getElementById('select-new-childspot-preset');
  const name = nameInp?.value?.trim() || '';
  const notes = notesInp?.value?.trim() || '';
  const presetKey = presetSel?.value || '';

  if (!name) {
    showToast('請輸入子景點名稱（例：生態水池、遊樂區）', 'error');
    nameInp?.focus();
    return;
  }
  if (editingPinContext.draftChildSpots.length >= 12) {
    showToast('單一母景點最多可設定 12 個子景點', 'warn');
    return;
  }

  const chosenImage = editingPinContext.draftNewChildImage
    ? { ...editingPinContext.draftNewChildImage }
    : presetKey
      ? { type: 'preset', value: presetKey }
      : null;

  editingPinContext.draftChildSpots.push({
    id: uid('child'),
    name: name.slice(0, 80),
    notes: notes.slice(0, 600),
    image: chosenImage,
  });

  editingPinContext.draftNewChildImage = null;
  if (nameInp) nameInp.value = '';
  if (notesInp) notesInp.value = '';
  if (presetSel) presetSel.value = '';
  renderNewChildPhotoPreview();
  renderDetailChildSpots();
  nameInp?.focus();
}

function updateSubSpotsSubtotalDisplay() {
  const spots = editingPinContext?.draftSubSpots || [];
  const subtotal = spots.reduce((sum, s) => sum + (Number(s.cost) || 0), 0);
  const el = document.getElementById('detail-subspots-subtotal');
  if (el) el.textContent = formatTWD(subtotal);
}

function renderDetailSubSpots() {
  const listEl = document.getElementById('detail-subspots-list');
  const spots = editingPinContext?.draftSubSpots || [];

  updateSubSpotsSubtotalDisplay();
  renderCustomCategorySuggestions();

  if (spots.length === 0) {
    listEl.innerHTML = `<div class="text-sm text-owl-muted text-center py-3 bg-owl-card rounded-xl border border-dashed border-owl-border">尚未新增小景點或支出項目</div>`;
    return;
  }

  listEl.innerHTML = spots
    .map((spot, i) => {
      const activeCurrency =
        spot.originalCurrency && spot.originalCurrency !== 'TWD'
          ? spot.originalCurrency.toUpperCase()
          : 'TWD';
      const displayAmount =
        activeCurrency !== 'TWD' && Number(spot.originalAmount) > 0
          ? Number(spot.originalAmount)
          : Number(spot.cost) || 0;
      const showFxBadge = activeCurrency !== 'TWD' && displayAmount > 0;
      const fxText = showFxBadge ? `≈ ${formatTWD(Number(spot.cost) || 0)}` : '';
      const isCustomCat = spot.category === 'custom';
      const customCatVal = typeof spot.customCategory === 'string' ? spot.customCategory : '';

      return `
      <div class="subspot-row bg-owl-card border border-owl-cardBorder rounded-xl p-2.5 space-y-1.5" data-row-idx="${i}">
        <div class="flex flex-wrap sm:flex-nowrap items-center gap-1.5 sm:gap-2">
          <select data-sub-idx="${i}" data-field="category" title="支出分類" aria-label="支出分類" class="subspot-input bg-owl-softBg/70 hover:bg-owl-softBg px-2 py-1.5 rounded-lg border border-owl-border text-xs font-bold text-owl-text focus:outline-none focus:ring-2 focus:ring-owl-primary/30 shrink-0">
            ${buildCategoryOptionsHTML(spot.category || 'other')}
          </select>
          <input type="text" data-sub-idx="${i}" data-field="name" aria-label="支出項目名稱" value="${escapeHTML(spot.name)}" class="subspot-input flex-1 min-w-[110px] bg-white dark:bg-owl-canvas px-2.5 py-1.5 rounded-lg border border-owl-border text-sm font-semibold text-owl-text focus:outline-none focus:ring-2 focus:ring-owl-primary/35" />
          <div class="flex items-center rounded-lg border border-owl-border bg-white dark:bg-owl-canvas overflow-hidden focus-within:ring-2 focus-within:ring-owl-primary/30 shrink-0">
            <select data-sub-idx="${i}" data-field="currency" title="選擇幣別（外幣自動換算新台幣）" aria-label="支出幣別" class="subspot-input bg-owl-softBg/80 hover:bg-owl-softBg px-1.5 py-1.5 border-r border-owl-border text-xs font-extrabold text-owl-primaryDeep focus:outline-none shrink-0">
              ${buildCurrencyOptionsHTML(activeCurrency)}
            </select>
            <input type="number" inputmode="decimal" min="0" step="any" data-sub-idx="${i}" data-field="amount" aria-label="支出金額" value="${displayAmount}" class="subspot-input w-20 sm:w-24 bg-white dark:bg-owl-canvas px-2 py-1.5 text-sm font-bold text-owl-primaryDeep tabular-nums-strict focus:outline-none" />
          </div>
          <button type="button" data-del-sub-idx="${i}" aria-label="刪除此項支出" title="刪除此項支出" class="btn-del-subspot w-8 h-8 rounded-lg text-owl-muted hover:text-[#A65D57] dark:hover:text-[#E89B94] hover:bg-[#F9EDEC] dark:hover:bg-[#35201F] flex items-center justify-center shrink-0 transition">
            <i data-lucide="x" class="w-4 h-4"></i>
          </button>
        </div>
        ${
          isCustomCat
            ? `<div class="flex items-center gap-2 pl-0.5">
                <span class="text-xs font-bold text-owl-subtext shrink-0">🏷️ 分類名稱</span>
                <input type="text" maxlength="20" list="custom-expense-category-suggestions" data-sub-idx="${i}" data-field="customCategory" aria-label="自訂支出分類名稱" placeholder="例：門票、保險、網卡（留空顯示「自訂」）" value="${escapeHTML(customCatVal)}" class="subspot-input flex-1 min-w-0 bg-white dark:bg-owl-canvas px-2.5 py-1 rounded-lg border border-owl-accentBorder/80 text-xs font-semibold text-owl-text placeholder-owl-muted focus:outline-none focus:ring-2 focus:ring-owl-primary/30" />
              </div>`
            : ''
        }
        <div data-fx-badge-idx="${i}" class="${showFxBadge ? '' : 'hidden '}text-right text-xs font-bold text-[#4F6F57] dark:text-[#9FD0AB] tabular-nums-strict pr-9">
          💱 自動換算新台幣：<span class="fx-twd-val">${escapeHTML(fxText)}</span>
        </div>
      </div>
    `;
    })
    .join('');

  refreshIcons(listEl);

  const recomputeRowFx = (rowIdx) => {
    const row = listEl.querySelector(`.subspot-row[data-row-idx="${rowIdx}"]`);
    const spot = editingPinContext?.draftSubSpots?.[rowIdx];
    if (!row || !spot) return;

    const curSel = row.querySelector('select[data-field="currency"]');
    const amtInp = row.querySelector('input[data-field="amount"]');
    const fxRow = row.querySelector(`[data-fx-badge-idx="${rowIdx}"]`);
    const fxValSpan = fxRow?.querySelector('.fx-twd-val');

    const currency = (curSel?.value || 'TWD').toUpperCase();
    const rawAmt = Math.max(0, Number(amtInp?.value) || 0);
    const conv = convertToTwdSync(rawAmt, currency);

    spot.cost = conv.amountTwd;
    if (currency !== 'TWD' && rawAmt > 0) {
      spot.originalCurrency = currency;
      spot.originalAmount = rawAmt;
      if (fxRow && fxValSpan) {
        fxValSpan.textContent = `≈ ${formatTWD(conv.amountTwd)}`;
        fxRow.classList.remove('hidden');
      }
    } else {
      delete spot.originalCurrency;
      delete spot.originalAmount;
      if (fxRow) fxRow.classList.add('hidden');
    }

    updateSubSpotsSubtotalDisplay();
  };

  listEl.querySelectorAll('.subspot-input').forEach((inp) => {
    const evt = inp.tagName === 'SELECT' ? 'change' : 'input';
    inp.addEventListener(evt, () => {
      if (!editingPinContext) return;
      const i = Number(inp.dataset.subIdx);
      const field = inp.dataset.field;
      const spot = editingPinContext.draftSubSpots[i];
      if (!spot) return;
      if (field === 'amount' || field === 'currency') {
        recomputeRowFx(i);
      } else if (field === 'category') {
        const prevCat = spot.category;
        const nextCat = inp.value || 'other';
        spot.category = nextCat;
        if (nextCat !== 'custom') {
          delete spot.customCategory;
        }
        if (prevCat === 'custom' || nextCat === 'custom') {
          renderDetailSubSpots();
          if (nextCat === 'custom') {
            listEl.querySelector(`input[data-sub-idx="${i}"][data-field="customCategory"]`)?.focus();
          }
        }
      } else if (field === 'customCategory') {
        const clean = inp.value.slice(0, 20);
        if (clean.trim()) {
          spot.customCategory = clean;
        } else {
          delete spot.customCategory;
        }
        renderCustomCategorySuggestions();
      } else {
        spot.name = inp.value;
      }
    });
  });

  listEl.querySelectorAll('.btn-del-subspot').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!editingPinContext) return;
      editingPinContext.draftSubSpots.splice(Number(btn.dataset.delSubIdx), 1);
      renderDetailSubSpots();
    });
  });
}

function addSubSpotFromInput() {
  if (!editingPinContext) return;
  const nameInp = document.getElementById('input-new-subspot-name');
  const costInp = document.getElementById('input-new-subspot-cost');
  const currencySel = document.getElementById('select-new-subspot-currency');
  const catSel = document.getElementById('select-new-subspot-category');
  const customCatInp = document.getElementById('input-new-subspot-custom-category');
  const name = nameInp.value.trim();
  const rawCost = Math.max(0, Number(costInp.value) || 0);
  const currency = currencySel?.value || 'TWD';
  const category = catSel?.value || 'other';
  const customCategory =
    category === 'custom' && customCatInp ? customCatInp.value.trim().slice(0, 20) : '';

  if (!name) {
    showToast('請輸入小景點或支出項目名稱', 'error');
    nameInp.focus();
    return;
  }

  const conv = convertToTwdSync(rawCost, currency);
  const entry = {
    id: uid('sub'),
    name,
    cost: conv.amountTwd,
    category,
  };
  if (customCategory) {
    entry.customCategory = customCategory;
  }
  if (currency !== 'TWD' && rawCost > 0) {
    entry.originalAmount = rawCost;
    entry.originalCurrency = currency;
  }

  editingPinContext.draftSubSpots.push(entry);
  nameInp.value = '';
  costInp.value = '';
  renderNewSubSpotFxPreview();
  renderDetailSubSpots();
  nameInp.focus();
}

function compressLocalImageFile(file, { maxDim = 720, onSuccess } = {}) {
  const ctx = editingPinContext;
  if (!ctx) return;
  if (!file || !file.type.startsWith('image/')) {
    showToast('請選擇有效的圖片檔案', 'error');
    return;
  }
  const reader = new FileReader();
  reader.onerror = () => {
    showToast('本機圖片檔案讀取失敗', 'error');
  };
  reader.onload = (e) => {
    if (!editingPinContext || editingPinContext !== ctx) return;
    const img = new Image();
    img.onload = () => {
      if (!editingPinContext || editingPinContext !== ctx) return;
      let w = img.naturalWidth || img.width;
      let h = img.naturalHeight || img.height;
      if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
        showToast('圖片尺寸無效，請改選其他圖片', 'error');
        return;
      }
      if (w > maxDim || h > maxDim) {
        if (w > h) {
          h = Math.max(1, Math.round(h * (maxDim / w)));
          w = maxDim;
        } else {
          w = Math.max(1, Math.round(w * (maxDim / h)));
          h = maxDim;
        }
      }
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx2d = canvas.getContext('2d');
      if (!ctx2d) {
        showToast('瀏覽器無法處理圖片壓縮', 'error');
        return;
      }
      // 透明 PNG / WebP 轉存 JPEG 前先填暖白底，避免出現黑底
      ctx2d.fillStyle = '#FFFDF9';
      ctx2d.fillRect(0, 0, w, h);
      ctx2d.drawImage(img, 0, 0, w, h);
      const compressed = canvas.toDataURL('image/jpeg', 0.78);
      if (typeof onSuccess === 'function') {
        onSuccess({ type: 'upload', value: compressed });
      }
    };
    img.onerror = () => {
      if (editingPinContext === ctx) showToast('圖片讀取失敗', 'error');
    };
    img.src = e.target.result;
  };
  reader.readAsDataURL(file);
}

function handleLocalImageUpload(file) {
  const ctx = editingPinContext;
  compressLocalImageFile(file, {
    maxDim: 720,
    onSuccess: (imgObj) => {
      if (!editingPinContext || editingPinContext !== ctx) return;
      editingPinContext.draftImage = imgObj;
      document.getElementById('input-pin-image-url').value = '';
      renderDetailImagePreview();
      renderPresetGallery();
      showToast('已完成本機圖片壓縮並載入', 'success');
    },
  });
}

export function openPinDetailModal(dayId, pinId, { focusChildId = null } = {}) {
  const state = getState();
  const day = state.days.find((d) => d.id === dayId);
  const pinIdx = day?.pins.findIndex((p) => p.id === pinId);
  if (!day || pinIdx === -1) return;
  const pin = day.pins[pinIdx];

  editingPinContext = {
    dayId,
    pinId,
    originalName: pin.name,
    userEditedName: false,
    draftImage: pin.image ? { ...pin.image } : null,
    draftSubSpots: (pin.subSpots || []).map((s) => ({ ...s })),
    draftChildSpots: (pin.childSpots || []).map((c) => ({
      ...c,
      image: c.image ? { ...c.image } : null,
    })),
    draftNewChildImage: null,
    pickedCandidatePlaceId: null, // null = 未改動；'' = 手動改名清除舊 placeId；string = 選用新候選 placeId
    draftLat: null,
    draftLng: null,
  };

  populateNewChildPresetSelect();

  const badge = document.getElementById('detail-pin-badge');
  badge.textContent = pinIdx + 1;
  badge.style.backgroundColor = sanitizeHexColor(day.color);

  document.getElementById('detail-pin-coords').textContent = `${pin.lat.toFixed(5)}, ${pin.lng.toFixed(5)}`;
  document.getElementById('detail-pin-name').value = pin.name;

  // 若放點位置附近偵測到多個鄰近地標／店家，提供一鍵快選切換名稱與精準吸附座標
  const candidatesEl = document.getElementById('detail-nearby-candidates');
  if (candidatesEl) {
    const candidates = Array.isArray(pin.nearbyCandidates) ? pin.nearbyCandidates : [];
    if (candidates.length > 1) {
      candidatesEl.innerHTML =
        `<span class="text-xs font-semibold text-owl-muted">鄰近地標快選：</span>` +
        candidates
          .map(
            (c, i) => `
          <button
            type="button"
            data-candidate-idx="${i}"
            class="btn-pick-nearby-name px-2.5 py-1 rounded-full border border-owl-border bg-owl-softBg/80 hover:bg-owl-softBg hover:border-owl-accentBorder text-xs font-bold text-owl-primaryDeep transition"
          >
            ${escapeHTML(c.name)}
          </button>
        `
          )
          .join('');
      candidatesEl.classList.remove('hidden');
      candidatesEl.querySelectorAll('.btn-pick-nearby-name').forEach((btn) => {
        btn.addEventListener('click', () => {
          const picked = candidates[Number(btn.dataset.candidateIdx)];
          if (!picked || !editingPinContext) return;
          document.getElementById('detail-pin-name').value = picked.name;
          editingPinContext.userEditedName = true;
          editingPinContext.pickedCandidatePlaceId = picked.placeId || '';
          if (Number.isFinite(Number(picked.lat)) && Number.isFinite(Number(picked.lng))) {
            editingPinContext.draftLat = Number(picked.lat);
            editingPinContext.draftLng = Number(picked.lng);
            document.getElementById('detail-pin-coords').textContent =
              `${editingPinContext.draftLat.toFixed(5)}, ${editingPinContext.draftLng.toFixed(5)}`;
          }
          const gLink = document.getElementById('btn-open-pin-gmaps');
          if (gLink) {
            gLink.href = buildGoogleMapsPlaceUrl({
              ...pin,
              lat: editingPinContext.draftLat ?? pin.lat,
              lng: editingPinContext.draftLng ?? pin.lng,
              name: picked.name,
              placeId: picked.placeId || '',
            });
          }
        });
      });
    } else {
      candidatesEl.innerHTML = '';
      candidatesEl.classList.add('hidden');
    }
  }
  document.getElementById('detail-pin-notes').value = pin.notes || '';
  document.getElementById('input-pin-image-url').value = pin.image?.type === 'url' ? pin.image.value : '';
  const gmapsLink = document.getElementById('btn-open-pin-gmaps');
  if (gmapsLink) {
    gmapsLink.href = buildGoogleMapsPlaceUrl(pin);
  }
  const newChildName = document.getElementById('input-new-childspot-name');
  const newChildNotes = document.getElementById('input-new-childspot-notes');
  const newChildPreset = document.getElementById('select-new-childspot-preset');
  const newChildFile = document.getElementById('input-new-childspot-file');
  if (newChildName) newChildName.value = '';
  if (newChildNotes) newChildNotes.value = '';
  if (newChildPreset) newChildPreset.value = '';
  if (newChildFile) newChildFile.value = '';
  renderNewChildPhotoPreview();

  document.getElementById('input-new-subspot-name').value = '';
  document.getElementById('input-new-subspot-cost').value = '';
  const newCatSel = document.getElementById('select-new-subspot-category');
  if (newCatSel) newCatSel.value = 'other';
  const customCatInp = document.getElementById('input-new-subspot-custom-category');
  if (customCatInp) customCatInp.value = '';
  syncNewSubSpotCustomCategoryField();
  const currencySel = document.getElementById('select-new-subspot-currency');
  if (currencySel) {
    currencySel.value = isJapanCoord(pin) ? 'JPY' : 'TWD';
  }
  renderNewSubSpotFxPreview();

  ensureFxRatesLoaded().then(() => {
    if (editingPinContext?.pinId === pinId) {
      renderNewSubSpotFxPreview();
    }
  });

  renderDetailImagePreview();
  renderPresetGallery();
  renderDetailChildSpots();
  renderDetailSubSpots();

  const modalEl = document.getElementById('modal-pin-detail');
  modalEl.classList.remove('hidden');
  refreshIcons(modalEl);

  if (focusChildId) {
    requestAnimationFrame(() => {
      const targetRow = modalEl.querySelector(`.childspot-row[data-child-row-id="${CSS.escape(focusChildId)}"]`);
      if (targetRow) {
        targetRow.scrollIntoView({ behavior: 'smooth', block: 'center' });
        targetRow.querySelector('input[data-field="name"]')?.focus();
      } else {
        document.getElementById('section-childspots')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    });
  }
}

export function closePinDetailModal() {
  document.getElementById('modal-pin-detail').classList.add('hidden');
  editingPinContext = null;
}

function savePinDetail() {
  if (!editingPinContext) return;
  const ctx = editingPinContext;
  const state = getState();
  const day = state.days.find((d) => d.id === ctx.dayId);
  const pinIdx = day?.pins.findIndex((p) => p.id === ctx.pinId);
  if (!day || pinIdx === -1) return;
  const pin = day.pins[pinIdx];

  const nextName = document.getElementById('detail-pin-name').value.trim() || '未命名景點';
  const nameChangedByUser = ctx.userEditedName && nextName !== ctx.originalName;
  if (nameChangedByUser || nextName !== ctx.originalName) {
    // 使用者已手動修改名稱（或主動改選指定地標），之後拖曳標點時保留此自訂名稱不覆蓋
    pin.name = nextName;
    pin.nameCustomized = true;
  }
  pin.notes = document.getElementById('detail-pin-notes').value.trim();
  pin.image = sanitizePinImage(ctx.draftImage);
  pin.childSpots = (ctx.draftChildSpots || [])
    .filter((c) => typeof c?.name === 'string' && c.name.trim() !== '')
    .slice(0, 12)
    .map((c) => {
      const cleaned = {
        id: c.id || uid('child'),
        name: c.name.trim().slice(0, 80),
        notes: typeof c.notes === 'string' ? c.notes.trim().slice(0, 600) : '',
        image: sanitizePinImage(c.image),
      };
      if (c.customPosition === true && Number.isFinite(Number(c.lat)) && Number.isFinite(Number(c.lng))) {
        cleaned.customPosition = true;
        cleaned.lat = Number(Number(c.lat).toFixed(6));
        cleaned.lng = Number(Number(c.lng).toFixed(6));
      }
      return cleaned;
    });
  pin.subSpots = ctx.draftSubSpots
    .filter((s) => s.name.trim() !== '')
    .map((s) => {
      const cleaned = { ...s, name: s.name.trim() };
      if (cleaned.category === 'custom' && typeof cleaned.customCategory === 'string' && cleaned.customCategory.trim()) {
        cleaned.customCategory = cleaned.customCategory.trim().slice(0, 20);
      } else {
        delete cleaned.customCategory;
      }
      return cleaned;
    });

  if (ctx.pickedCandidatePlaceId !== null) {
    if (ctx.pickedCandidatePlaceId) {
      pin.placeId = ctx.pickedCandidatePlaceId;
    } else {
      delete pin.placeId;
    }
  }

  // 若切換鄰近地標候選並帶有精確座標，同步吸附並重算相鄰自動路徑
  if (Number.isFinite(ctx.draftLat) && Number.isFinite(ctx.draftLng)) {
    const moved = Math.abs(pin.lat - ctx.draftLat) > 1e-6 || Math.abs(pin.lng - ctx.draftLng) > 1e-6;
    if (moved) {
      pin.lat = Number(ctx.draftLat.toFixed(6));
      pin.lng = Number(ctx.draftLng.toFixed(6));
      const invalidateAuto = (seg) => {
        if (!seg || seg.status === 'manual') return;
        seg.encodedPolyline = '';
        seg.status = 'pending';
        if (seg.mode === 'transit') seg.segments = [];
      };
      if (pinIdx > 0) invalidateAuto(day.pins[pinIdx - 1].transportToNext);
      if (pinIdx < day.pins.length - 1) invalidateAuto(pin.transportToNext);
    }
  }

  saveState((msg) => showToast(msg, 'error'));
  closePinDetailModal();
  if (typeof onChangeCallback === 'function') onChangeCallback();
  showToast('已儲存標點資訊與子景點設定', 'success');
}

export function bindPinModalEvents({ onStateChanged, onDeletePin, onRequestPickChildPosition }) {
  onChangeCallback = onStateChanged;
  onDeletePinCallback = onDeletePin;
  onRequestPickChildPositionCallback = onRequestPickChildPosition;

  const modalEl = document.getElementById('modal-pin-detail');
  modalEl?.addEventListener('click', (e) => {
    if (e.target === modalEl) closePinDetailModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && editingPinContext && !isCustomDialogOpen() && !isImageLightboxOpen()) {
      const modalVisible = !modalEl?.classList.contains('hidden');
      if (modalVisible) closePinDetailModal();
    }
  });

  document.getElementById('detail-pin-name')?.addEventListener('input', () => {
    if (!editingPinContext) return;
    editingPinContext.userEditedName = true;
    // 手動輸入新名稱時清除舊 placeId，避免 Google Maps 連結仍導向舊地標
    editingPinContext.pickedCandidatePlaceId = '';
  });

  const openDetailPreviewLightbox = () => {
    if (!editingPinContext?.draftImage) return;
    const title = document.getElementById('detail-pin-name')?.value?.trim() || '景點圖片';
    openImageLightbox(editingPinContext.draftImage, { title });
  };
  const previewBox = document.getElementById('detail-image-preview');
  previewBox?.addEventListener('click', openDetailPreviewLightbox);
  previewBox?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      if (editingPinContext?.draftImage) {
        e.preventDefault();
        openDetailPreviewLightbox();
      }
    }
  });

  document.getElementById('btn-close-pin-detail').addEventListener('click', closePinDetailModal);
  document.getElementById('btn-save-pin-detail').addEventListener('click', savePinDetail);

  document.getElementById('btn-remove-pin-image').addEventListener('click', () => {
    if (!editingPinContext) return;
    editingPinContext.draftImage = null;
    document.getElementById('input-pin-image-url').value = '';
    renderDetailImagePreview();
    renderPresetGallery();
  });

  document.getElementById('input-pin-image-file').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (file) handleLocalImageUpload(file);
    e.target.value = '';
  });

  document.getElementById('btn-apply-image-url').addEventListener('click', () => {
    if (!editingPinContext) return;
    const url = document.getElementById('input-pin-image-url').value.trim();
    if (!url) {
      showToast('請先輸入圖片網址', 'error');
      return;
    }
    const sanitized = sanitizePinImage({ type: 'url', value: url });
    if (!sanitized) {
      showToast('請輸入有效的 http:// 或 https:// 圖片網址', 'error');
      return;
    }
    editingPinContext.draftImage = sanitized;
    renderDetailImagePreview();
    renderPresetGallery();
    showToast('已套用圖片網址', 'success');
  });

  // 子景點（母子節點）新增與照片上傳綁定
  document.getElementById('input-new-childspot-file')?.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !editingPinContext) return;
    const ctx = editingPinContext;
    compressLocalImageFile(file, {
      maxDim: 640,
      onSuccess: (imgObj) => {
        if (!editingPinContext || editingPinContext !== ctx) return;
        editingPinContext.draftNewChildImage = imgObj;
        const presetSel = document.getElementById('select-new-childspot-preset');
        if (presetSel) presetSel.value = '';
        renderNewChildPhotoPreview();
        showToast('已載入子景點照片，點擊「新增子景點」即可加入', 'success');
      },
    });
  });
  document.getElementById('select-new-childspot-preset')?.addEventListener('change', (e) => {
    if (e.target.value && editingPinContext?.draftNewChildImage) {
      editingPinContext.draftNewChildImage = null;
      renderNewChildPhotoPreview();
    }
  });
  document.getElementById('btn-clear-new-childspot-photo')?.addEventListener('click', () => {
    if (!editingPinContext) return;
    editingPinContext.draftNewChildImage = null;
    renderNewChildPhotoPreview();
  });
  document.getElementById('btn-preview-new-childspot-photo')?.addEventListener('click', () => {
    if (!editingPinContext?.draftNewChildImage) return;
    const title = document.getElementById('input-new-childspot-name')?.value?.trim() || '新子景點照片';
    openImageLightbox(editingPinContext.draftNewChildImage, { title });
  });

  document.getElementById('btn-add-childspot')?.addEventListener('click', addChildSpotFromInput);
  const submitChildOnEnter = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addChildSpotFromInput();
    }
  };
  document.getElementById('input-new-childspot-name')?.addEventListener('keydown', submitChildOnEnter);
  document.getElementById('input-new-childspot-notes')?.addEventListener('keydown', submitChildOnEnter);

  document.getElementById('btn-add-subspot').addEventListener('click', addSubSpotFromInput);
  document.getElementById('select-new-subspot-category')?.addEventListener('change', () => {
    syncNewSubSpotCustomCategoryField({ focusOnShow: true });
  });
  document.getElementById('input-new-subspot-cost').addEventListener('input', renderNewSubSpotFxPreview);
  document.getElementById('select-new-subspot-currency')?.addEventListener('change', renderNewSubSpotFxPreview);
  const submitOnEnter = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addSubSpotFromInput();
    }
  };
  document.getElementById('input-new-subspot-name')?.addEventListener('keydown', submitOnEnter);
  document.getElementById('input-new-subspot-custom-category')?.addEventListener('keydown', submitOnEnter);
  document.getElementById('input-new-subspot-cost').addEventListener('keydown', submitOnEnter);

  document.getElementById('btn-locate-pin').addEventListener('click', () => {
    if (!editingPinContext) return;
    const state = getState();
    const day = state.days.find((d) => d.id === editingPinContext.dayId);
    const pin = day?.pins.find((p) => p.id === editingPinContext.pinId);
    if (!pin) return;
    if (!day.visible) {
      day.visible = true;
      saveState((msg) => showToast(msg, 'error'));
      if (typeof onChangeCallback === 'function') onChangeCallback();
    }
    closePinDetailModal();
    if (window.innerWidth < 1024) setMobileTab('map');
    setTimeout(() => flyToPoint(pin.lat, pin.lng, 16), 140);
  });

  document.getElementById('btn-delete-pin').addEventListener('click', async () => {
    if (!editingPinContext) return;
    const { dayId, pinId } = editingPinContext;
    if (typeof onDeletePinCallback === 'function') {
      const deleted = await onDeletePinCallback(dayId, pinId);
      if (deleted) closePinDetailModal();
    }
  });
}
