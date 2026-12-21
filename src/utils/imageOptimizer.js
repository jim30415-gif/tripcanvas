/**
 * 行程圖片智慧瘦身工具：
 * - 新上傳圖片與既有舊照片皆自動壓縮至「大圖檢視依然清晰、體積縮小 55~70%」的黃金平衡點
 * - 偵測瀏覽器是否原生支援 canvas WebP 編碼（避免 iOS/iPadOS Safari 靜默退回超大的 PNG），
 *   支援時自動比較 WebP 與 JPEG 擇優，不支援時以自適應品質 JPEG 輸出
 */

export const PIN_PHOTO_PRESET = {
  maxDim: 560,
  fallbackDim: 380,
  targetMaxDataUrlLen: 36_000, // 約 27 KB 原始圖檔，80 張僅約 2.1 MB
  slimThresholdLen: 44_000,
  qualities: [0.76, 0.68, 0.6, 0.52],
  fallbackQualities: [0.64, 0.52, 0.44],
};

export const CHILD_PHOTO_PRESET = {
  maxDim: 480,
  fallbackDim: 340,
  targetMaxDataUrlLen: 28_000, // 約 21 KB 原始圖檔
  slimThresholdLen: 34_000,
  qualities: [0.74, 0.66, 0.58, 0.5],
  fallbackQualities: [0.62, 0.5, 0.42],
};

let cachedCanvasWebpSupport = null;

function supportsCanvasWebpEncode() {
  if (cachedCanvasWebpSupport !== null) return cachedCanvasWebpSupport;
  if (typeof document === 'undefined') {
    cachedCanvasWebpSupport = false;
    return false;
  }
  try {
    const probeCanvas = document.createElement('canvas');
    probeCanvas.width = 2;
    probeCanvas.height = 2;
    const out = probeCanvas.toDataURL('image/webp', 0.7);
    cachedCanvasWebpSupport = typeof out === 'string' && out.startsWith('data:image/webp;base64,');
  } catch {
    cachedCanvasWebpSupport = false;
  }
  return cachedCanvasWebpSupport;
}

export function computeScaledDimensions(srcW, srcH, maxDim) {
  const w = Number(srcW) || 0;
  const h = Number(srcH) || 0;
  if (w <= 0 || h <= 0) return { width: 0, height: 0 };
  if (w <= maxDim && h <= maxDim) {
    return { width: Math.round(w), height: Math.round(h) };
  }
  if (w >= h) {
    return {
      width: maxDim,
      height: Math.max(1, Math.round(h * (maxDim / w))),
    };
  }
  return {
    width: Math.max(1, Math.round(w * (maxDim / h))),
    height: maxDim,
  };
}

function drawImageToCanvas(img, width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx2d = canvas.getContext('2d');
  if (!ctx2d) return null;
  // 透明 PNG / WebP 轉存前先填暖白底，避免出現黑底
  ctx2d.fillStyle = '#FFFDF9';
  ctx2d.fillRect(0, 0, width, height);
  ctx2d.imageSmoothingEnabled = true;
  ctx2d.imageSmoothingQuality = 'high';
  ctx2d.drawImage(img, 0, 0, width, height);
  return canvas;
}

function encodeCanvasAtQuality(canvas, quality, useWebp) {
  const jpegOut = canvas.toDataURL('image/jpeg', quality);
  if (!useWebp) return jpegOut;
  try {
    const webpOut = canvas.toDataURL('image/webp', quality);
    if (webpOut.startsWith('data:image/webp;base64,') && webpOut.length < jpegOut.length) {
      return webpOut;
    }
  } catch {
    // Safari／舊瀏覽器自動退回 JPEG
  }
  return jpegOut;
}

/**
 * 將已載入的 HTMLImageElement 以「解析度 + 自適應品質階梯」編碼為精巧 Data URL
 */
export function encodeImageElementOptimized(img, preset = PIN_PHOTO_PRESET) {
  const natW = img?.naturalWidth || img?.width || 0;
  const natH = img?.naturalHeight || img?.height || 0;
  if (natW <= 0 || natH <= 0) {
    throw new Error('INVALID_IMAGE_DIMENSIONS');
  }

  const useWebp = supportsCanvasWebpEncode();
  const primaryDim = computeScaledDimensions(natW, natH, preset.maxDim);
  const primaryCanvas = drawImageToCanvas(img, primaryDim.width, primaryDim.height);
  if (!primaryCanvas) {
    throw new Error('CANVAS_UNAVAILABLE');
  }

  let best = '';
  for (const q of preset.qualities) {
    const candidate = encodeCanvasAtQuality(primaryCanvas, q, useWebp);
    if (!best || candidate.length < best.length) {
      best = candidate;
    }
    if (candidate.length <= preset.targetMaxDataUrlLen) {
      return candidate;
    }
  }

  // 極高細節照片（如密葉、街景文字）若仍略超預算，輕微降一階尺寸再壓縮
  if (preset.fallbackDim && Math.max(primaryDim.width, primaryDim.height) > preset.fallbackDim) {
    const smallDim = computeScaledDimensions(natW, natH, preset.fallbackDim);
    const smallCanvas = drawImageToCanvas(img, smallDim.width, smallDim.height);
    if (smallCanvas) {
      for (const q of preset.fallbackQualities || [0.62, 0.52]) {
        const candidate = encodeCanvasAtQuality(smallCanvas, q, useWebp);
        if (candidate.length < best.length) {
          best = candidate;
        }
        if (candidate.length <= preset.targetMaxDataUrlLen) {
          return candidate;
        }
      }
    }
  }

  return best;
}

function loadImageFromSrc(src) {
  return new Promise((resolve, reject) => {
    if (typeof Image === 'undefined') {
      reject(new Error('IMAGE_API_UNAVAILABLE'));
      return;
    }
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('IMAGE_LOAD_FAILED'));
    img.src = src;
  });
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => resolve(e.target?.result || '');
    reader.onerror = () => reject(new Error('FILE_READ_FAILED'));
    reader.readAsDataURL(file);
  });
}

/**
 * 壓縮使用者從本機選擇的照片（支援主標點與子景點兩種規格）
 */
export async function compressLocalImageFileToDataUrl(file, { kind = 'pin' } = {}) {
  if (!file || !String(file.type || '').startsWith('image/')) {
    throw new Error('INVALID_IMAGE_FILE');
  }
  const preset = kind === 'child' ? CHILD_PHOTO_PRESET : PIN_PHOTO_PRESET;
  const rawDataUrl = await readFileAsDataUrl(file);
  const img = await loadImageFromSrc(rawDataUrl);
  return encodeImageElementOptimized(img, preset);
}

/**
 * 對單張既有的 Data URL 照片做無痛瘦身（僅於成功縮減 >= minSavingsRatio 時回傳新圖，否則原封保留）
 */
export async function optimizeDataUrlIfOversized(
  dataUrl,
  { preset = PIN_PHOTO_PRESET, force = false, minSavingsRatio = 0.12 } = {}
) {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
    return { changed: false, value: dataUrl, savedBytes: 0 };
  }
  if (!force && dataUrl.length <= preset.slimThresholdLen) {
    return { changed: false, value: dataUrl, savedBytes: 0 };
  }
  try {
    const img = await loadImageFromSrc(dataUrl);
    const next = encodeImageElementOptimized(img, preset);
    if (next && next.length < dataUrl.length * (1 - minSavingsRatio)) {
      return {
        changed: true,
        value: next,
        savedBytes: dataUrl.length - next.length,
      };
    }
  } catch {
    // 任一張圖片解碼失敗皆安全保留原圖，絕不遺失
  }
  return { changed: false, value: dataUrl, savedBytes: 0 };
}

export function estimateWorkspaceJsonBytes(workspace) {
  try {
    const str = JSON.stringify(workspace);
    if (typeof Blob !== 'undefined') return new Blob([str]).size;
    return str.length;
  } catch {
    return 0;
  }
}

export function countOversizedWorkspacePhotos(workspace) {
  let count = 0;
  for (const trip of workspace?.trips || []) {
    for (const day of trip?.data?.days || []) {
      for (const pin of day?.pins || []) {
        if (pin?.image?.type === 'upload' && typeof pin.image.value === 'string') {
          if (pin.image.value.length > PIN_PHOTO_PRESET.slimThresholdLen) count++;
        }
        for (const child of pin?.childSpots || []) {
          if (child?.image?.type === 'upload' && typeof child.image.value === 'string') {
            if (child.image.value.length > CHILD_PHOTO_PRESET.slimThresholdLen) count++;
          }
        }
      }
    }
  }
  return count;
}

/**
 * 自動掃描並瘦身工作區中既有的大型本機上傳照片（含主標點與子景點），
 * 採分批讓出主執行緒避免畫面卡頓，且只在確實縮減體積時就地替換。
 */
export async function slimWorkspaceUploadedImages(
  workspace,
  { forceAll = false, optimizeImpl = optimizeDataUrlIfOversized } = {}
) {
  if (!workspace || !Array.isArray(workspace.trips)) {
    return { changedCount: 0, savedBytes: 0 };
  }

  const targets = [];
  for (const trip of workspace.trips) {
    for (const day of trip?.data?.days || []) {
      for (const pin of day?.pins || []) {
        if (pin?.image?.type === 'upload' && typeof pin.image.value === 'string') {
          if (forceAll || pin.image.value.length > PIN_PHOTO_PRESET.slimThresholdLen) {
            targets.push({ holder: pin.image, preset: PIN_PHOTO_PRESET });
          }
        }
        for (const child of pin?.childSpots || []) {
          if (child?.image?.type === 'upload' && typeof child.image.value === 'string') {
            if (forceAll || child.image.value.length > CHILD_PHOTO_PRESET.slimThresholdLen) {
              targets.push({ holder: child.image, preset: CHILD_PHOTO_PRESET });
            }
          }
        }
      }
    }
  }

  if (targets.length === 0) {
    return { changedCount: 0, savedBytes: 0 };
  }

  let changedCount = 0;
  let savedBytes = 0;

  for (let i = 0; i < targets.length; i++) {
    const { holder, preset } = targets[i];
    const res = await optimizeImpl(holder.value, { preset, force: forceAll });
    if (res?.changed && typeof res.value === 'string' && res.value.length < holder.value.length) {
      savedBytes += holder.value.length - res.value.length;
      holder.value = res.value;
      changedCount++;
    }
    // 每處理 4 張短暫讓出主執行緒，保持 iPad／手機滑動流暢
    if ((i + 1) % 4 === 0 && typeof setTimeout === 'function') {
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  return { changedCount, savedBytes };
}
