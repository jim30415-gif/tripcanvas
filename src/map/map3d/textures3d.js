import * as THREE from 'three';

/**
 * 零網路成本程序化 PBR 建築貼圖產生器（CanvasTexture）
 *
 * 透過極輕量的瀏覽器原生 Canvas 在記憶體內即時生成可無縫拼貼的日式與現代建築紋理：
 * - 和風瓦頂（kawara）、合掌造茅草（thatch）、城堡亂石石垣（ishigaki）
 * - 漆喰白壁木構（shikkui）、古街町家千本格子（machiya）、神社檜木（shrine_timber）
 * - 紅磚／現代帷幕立面（brick / modern_glass）、木板與石造橋面（bridge_deck）
 * 並在夜間模式自動帶出溫潤燈籠／窗格微光貼圖，讓 3D 建築告別單調塑膠方塊。
 */

const textureCache = new Map();

function createCanvas(size = 256) {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  return c;
}

function finalizeTexture(canvas, { repeatX = 1, repeatY = 1, srgb = true } = {}) {
  if (!canvas) return null;
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  if (srgb && THREE.SRGBColorSpace) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function makeKawaraTexture(baseHex = '#535F6D', dark = false) {
  const c = createCanvas(256);
  if (!c) return null;
  const ctx = c.getContext('2d');
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 256, 256);

  // 繪製一排排日式燻瓦波浪陰影與瓦脊高光
  const cols = 8;
  const rows = 8;
  const cw = 256 / cols;
  const rh = 256 / rows;

  for (let r = 0; r < rows; r++) {
    const y = r * rh;
    for (let col = 0; col < cols; col++) {
      const x = col * cw;
      const grad = ctx.createLinearGradient(x, y, x + cw, y);
      grad.addColorStop(0, dark ? 'rgba(10,14,20,0.42)' : 'rgba(18,22,28,0.34)');
      grad.addColorStop(0.35, 'rgba(255,255,255,0.12)');
      grad.addColorStop(0.7, 'rgba(0,0,0,0.06)');
      grad.addColorStop(1, dark ? 'rgba(10,14,20,0.45)' : 'rgba(18,22,28,0.36)');
      ctx.fillStyle = grad;
      ctx.fillRect(x, y, cw, rh);

      // 瓦片下緣陰影線
      ctx.fillStyle = 'rgba(0,0,0,0.28)';
      ctx.fillRect(x, y + rh - 3, cw, 3);
      ctx.fillStyle = 'rgba(255,255,255,0.09)';
      ctx.fillRect(x + 2, y + 1, cw - 4, 2);
    }
  }
  return finalizeTexture(c, { repeatX: 2, repeatY: 2 });
}

function makeThatchTexture(dark = false) {
  const c = createCanvas(256);
  if (!c) return null;
  const ctx = c.getContext('2d');
  ctx.fillStyle = dark ? '#6B5842' : '#9B8260';
  ctx.fillRect(0, 0, 256, 256);

  // 多層厚實茅草縱向纖維與橫向葺草層次（白川鄉合掌造質感）
  const bands = 10;
  const bh = 256 / bands;
  for (let b = 0; b < bands; b++) {
    const y = b * bh;
    ctx.fillStyle = b % 2 === 0 ? 'rgba(42,30,18,0.16)' : 'rgba(235,212,174,0.12)';
    ctx.fillRect(0, y, 256, bh);
    ctx.fillStyle = 'rgba(30,20,10,0.28)';
    ctx.fillRect(0, y + bh - 2.5, 256, 2.5);
  }

  for (let i = 0; i < 420; i++) {
    const x = (i * 37) % 256;
    const y = (i * 53) % 256;
    const len = 14 + (i % 22);
    ctx.strokeStyle =
      i % 3 === 0
        ? dark
          ? 'rgba(218,195,158,0.18)'
          : 'rgba(244,225,188,0.28)'
        : 'rgba(54,39,24,0.24)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + ((i % 3) - 1) * 1.4, y + len);
    ctx.stroke();
  }
  return finalizeTexture(c, { repeatX: 2, repeatY: 2 });
}

function makeIshigakiTexture(dark = false) {
  const c = createCanvas(256);
  if (!c) return null;
  const ctx = c.getContext('2d');
  ctx.fillStyle = dark ? '#3D444E' : '#585E66';
  ctx.fillRect(0, 0, 256, 256);

  // 野面積み／打込接ぎ花崗岩石垣塊狀拼砌
  const rows = 8;
  const rh = 256 / rows;
  const tones = dark
    ? ['#59616C', '#67707C', '#4D5560', '#727B87']
    : ['#848A92', '#959BA3', '#757B84', '#A2A6AC'];

  for (let r = 0; r < rows; r++) {
    let x = (r % 2) * -18;
    const y = r * rh;
    let idx = r * 7;
    while (x < 256) {
      const w = 28 + ((idx * 17) % 28);
      ctx.fillStyle = tones[idx % tones.length];
      ctx.fillRect(x + 2, y + 2, w - 4, rh - 4);
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fillRect(x + 2, y + 2, w - 4, 3);
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      ctx.fillRect(x + 2, y + rh - 5, w - 4, 3);
      x += w;
      idx++;
    }
  }
  return finalizeTexture(c, { repeatX: 3, repeatY: 1.5 });
}

function makeShikkuiWallTexture(dark = false) {
  const c = createCanvas(256);
  if (!c) return null;
  const ctx = c.getContext('2d');
  ctx.fillStyle = dark ? '#CFCAC0' : '#F6F2E9';
  ctx.fillRect(0, 0, 256, 256);

  // 橫向木樑與海鼠壁基座裝飾
  ctx.fillStyle = '#4B372A';
  ctx.fillRect(0, 0, 256, 12);
  ctx.fillRect(0, 124, 256, 10);
  ctx.fillRect(0, 244, 256, 12);

  // 日式格子窗（夜間散發溫潤金橘燈光）
  for (let col = 0; col < 4; col++) {
    const wx = 18 + col * 60;
    for (let row = 0; row < 2; row++) {
      const wy = 32 + row * 124;
      ctx.fillStyle = '#3B2B20';
      ctx.fillRect(wx - 3, wy - 3, 38, 54);
      ctx.fillStyle = dark ? '#F7B955' : '#4E5863';
      ctx.fillRect(wx, wy, 32, 48);
      // 格子木條
      ctx.fillStyle = '#3B2B20';
      ctx.fillRect(wx + 15, wy, 2, 48);
      ctx.fillRect(wx, wy + 16, 32, 2);
      ctx.fillRect(wx, wy + 32, 32, 2);
    }
  }
  return finalizeTexture(c, { repeatX: 2, repeatY: 1 });
}

function makeMachiyaFacadeTexture(dark = false) {
  const c = createCanvas(256);
  if (!c) return null;
  const ctx = c.getContext('2d');
  // 上層土壁、下層深色檜木千本格子
  ctx.fillStyle = dark ? '#7E6D5B' : '#B9A389';
  ctx.fillRect(0, 0, 256, 118);
  ctx.fillStyle = dark ? '#38271D' : '#53392A';
  ctx.fillRect(0, 118, 256, 138);

  // 上層格子窗
  for (let col = 0; col < 3; col++) {
    const x = 22 + col * 78;
    ctx.fillStyle = '#2F1F16';
    ctx.fillRect(x - 3, 28, 56, 54);
    ctx.fillStyle = dark ? '#FFBE62' : '#4D423A';
    ctx.fillRect(x, 31, 50, 48);
    ctx.fillStyle = '#2F1F16';
    for (let k = 8; k < 50; k += 10) {
      ctx.fillRect(x + k, 31, 2, 48);
    }
  }

  // 一樓障子門暖光＋千本格子
  ctx.fillStyle = dark ? '#FFAE47' : '#C8B08E';
  ctx.fillRect(18, 138, 220, 96);
  ctx.fillStyle = '#2E1E15';
  for (let x = 14; x <= 242; x += 9) {
    ctx.fillRect(x, 132, 3.5, 112);
  }
  ctx.fillRect(0, 118, 256, 12);
  ctx.fillRect(0, 184, 256, 5);
  return finalizeTexture(c, { repeatX: 2, repeatY: 1 });
}

function makeShrineTimberTexture(dark = false) {
  const c = createCanvas(256);
  if (!c) return null;
  const ctx = c.getContext('2d');
  ctx.fillStyle = dark ? '#D6CEBF' : '#F7F1E5';
  ctx.fillRect(0, 0, 256, 256);

  // 檜木／朱木柱與橫貫結構
  const wood = '#8E5333';
  ctx.fillStyle = wood;
  ctx.fillRect(0, 0, 256, 26);
  ctx.fillRect(0, 118, 256, 18);
  ctx.fillRect(0, 226, 256, 30);
  for (let x = 0; x <= 256; x += 64) {
    ctx.fillRect(x - 7, 0, 14, 256);
  }

  // 中央神殿暖色燈籠光與格子扉
  ctx.fillStyle = dark ? '#FFB752' : '#C98A52';
  ctx.fillRect(74, 144, 108, 76);
  ctx.fillStyle = '#5D3520';
  for (let x = 86; x < 182; x += 14) {
    ctx.fillRect(x, 144, 3, 76);
  }
  for (let y = 162; y < 220; y += 18) {
    ctx.fillRect(74, y, 108, 3);
  }
  return finalizeTexture(c, { repeatX: 1, repeatY: 1 });
}

function makeBrickTexture(baseHex = '#A84E3C', dark = false) {
  const c = createCanvas(256);
  if (!c) return null;
  const ctx = c.getContext('2d');
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 256, 256);

  ctx.fillStyle = 'rgba(255,245,230,0.22)';
  for (let y = 0; y < 256; y += 16) {
    ctx.fillRect(0, y, 256, 2);
    const off = (y / 16) % 2 === 0 ? 0 : 16;
    for (let x = off; x < 256; x += 32) {
      ctx.fillRect(x, y, 2, 16);
    }
  }
  // 拱形窗格
  for (let col = 0; col < 4; col++) {
    const wx = 18 + col * 60;
    ctx.fillStyle = dark ? '#FFCB74' : '#3E4C5E';
    ctx.fillRect(wx, 44, 28, 66);
    ctx.fillRect(wx, 152, 28, 66);
    ctx.strokeStyle = '#EFE6D8';
    ctx.lineWidth = 3;
    ctx.strokeRect(wx, 44, 28, 66);
    ctx.strokeRect(wx, 152, 28, 66);
  }
  return finalizeTexture(c, { repeatX: 2, repeatY: 1 });
}

function makeBridgeDeckTexture(isWood = false) {
  const c = createCanvas(256);
  if (!c) return null;
  const ctx = c.getContext('2d');
  ctx.fillStyle = isWood ? '#B89671' : '#B9B6B0';
  ctx.fillRect(0, 0, 256, 256);

  if (isWood) {
    for (let x = 0; x < 256; x += 16) {
      ctx.fillStyle = x % 32 === 0 ? 'rgba(65,42,24,0.14)' : 'rgba(255,235,205,0.1)';
      ctx.fillRect(x, 0, 14, 256);
      ctx.fillStyle = 'rgba(42,26,14,0.28)';
      ctx.fillRect(x + 14, 0, 2, 256);
    }
  } else {
    // 步道邊線與中央標線
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.fillRect(0, 20, 256, 5);
    ctx.fillRect(0, 231, 256, 5);
    ctx.fillStyle = 'rgba(60,65,72,0.14)';
    for (let x = 0; x < 256; x += 32) {
      ctx.fillRect(x, 0, 2, 256);
    }
  }
  return finalizeTexture(c, { repeatX: 4, repeatY: 1 });
}

/**
 * 依主題與類型取得快取的程序化建築貼圖
 */
export function getArchitecturalTexture(kind, { dark = false, color = null } = {}) {
  const key = `${kind}:${dark ? 'dark' : 'day'}:${color || ''}`;
  if (textureCache.has(key)) {
    return textureCache.get(key);
  }
  let tex = null;
  if (kind === 'kawara') tex = makeKawaraTexture(color || (dark ? '#4B5766' : '#586472'), dark);
  else if (kind === 'copper_roof') tex = makeKawaraTexture(color || (dark ? '#387060' : '#438471'), dark);
  else if (kind === 'thatch') tex = makeThatchTexture(dark);
  else if (kind === 'ishigaki') tex = makeIshigakiTexture(dark);
  else if (kind === 'shikkui') tex = makeShikkuiWallTexture(dark);
  else if (kind === 'machiya') tex = makeMachiyaFacadeTexture(dark);
  else if (kind === 'shrine_timber') tex = makeShrineTimberTexture(dark);
  else if (kind === 'brick') tex = makeBrickTexture(color || '#A84E3C', dark);
  else if (kind === 'bridge_wood') tex = makeBridgeDeckTexture(true);
  else if (kind === 'bridge_stone') tex = makeBridgeDeckTexture(false);

  if (tex) {
    textureCache.set(key, tex);
  }
  return tex;
}

export function disposeArchitecturalTextures() {
  for (const tex of textureCache.values()) {
    try {
      tex?.dispose?.();
    } catch {
      // ignore
    }
  }
  textureCache.clear();
}
