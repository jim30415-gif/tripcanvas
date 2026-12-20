import { PRESET_ARTWORKS } from '../config/presets.js';
import { getPinImageSrc, refreshIcons, sanitizePinImage } from '../utils/format.js';

let isOpen = false;
let currentOnEdit = null;
let eventsBound = false;

export function isImageLightboxOpen() {
  return isOpen;
}

export function closeImageLightbox() {
  const modal = document.getElementById('modal-image-lightbox');
  if (!modal) return;
  modal.classList.add('hidden');
  modal.classList.remove('is-open');
  isOpen = false;
  currentOnEdit = null;
}

export function openImageLightbox(imgObj, { title = '', subtitle = '', onEdit = null } = {}) {
  const safeImg = sanitizePinImage(imgObj);
  if (!safeImg) return false;

  const src = getPinImageSrc(safeImg);
  if (!src) return false;

  const modal = document.getElementById('modal-image-lightbox');
  const imgEl = document.getElementById('lightbox-image');
  const titleEl = document.getElementById('lightbox-title');
  const subEl = document.getElementById('lightbox-subtitle');
  const editBtn = document.getElementById('btn-lightbox-edit');
  if (!modal || !imgEl) return false;

  const isPreset = safeImg.type === 'preset';
  const presetName = isPreset ? PRESET_ARTWORKS[safeImg.value]?.name || '內建旅遊插畫' : '';
  const resolvedSub =
    subtitle || (isPreset ? `內建旅遊插畫 · ${presetName}` : safeImg.type === 'upload' ? '自訂上傳圖片' : '網路圖片');

  imgEl.src = src;
  imgEl.alt = title || presetName || '景點完整圖案';
  imgEl.dataset.fallbackImg = isPreset ? '0' : '1';
  delete imgEl.dataset.fallbackApplied;
  // 內建 SVG 向量插畫在高解析度放大時鎖定清晰正方形展示
  imgEl.classList.toggle('lightbox-svg-art', isPreset);

  if (titleEl) titleEl.textContent = title || presetName || '景點圖片';
  if (subEl) subEl.textContent = resolvedSub;

  currentOnEdit = typeof onEdit === 'function' ? onEdit : null;
  if (editBtn) {
    editBtn.classList.toggle('hidden', !currentOnEdit);
  }

  isOpen = true;
  modal.classList.remove('hidden');
  // 強制重排以順暢播放開啟淡入與縮放過渡
  void modal.offsetWidth;
  modal.classList.add('is-open');
  refreshIcons(modal);
  return true;
}

export function bindImageLightboxEvents() {
  if (eventsBound) return;
  eventsBound = true;

  const modal = document.getElementById('modal-image-lightbox');
  const closeBtn = document.getElementById('btn-close-image-lightbox');
  const editBtn = document.getElementById('btn-lightbox-edit');

  modal?.addEventListener('click', (e) => {
    if (e.target === modal || e.target.id === 'lightbox-backdrop-zone') {
      closeImageLightbox();
    }
  });
  closeBtn?.addEventListener('click', closeImageLightbox);
  editBtn?.addEventListener('click', () => {
    const fn = currentOnEdit;
    closeImageLightbox();
    if (typeof fn === 'function') fn();
  });

  document.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape' && isOpen) {
        e.preventDefault();
        e.stopImmediatePropagation();
        closeImageLightbox();
      }
    },
    true
  );
}
