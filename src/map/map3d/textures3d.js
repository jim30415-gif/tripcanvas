import * as THREE from 'three';

/**
 * 麥塊現實世界風格（Minecraft Voxel）程序化像素貼圖引擎（CanvasTexture ＋ NearestFilter）
 *
 * 零網路成本，於瀏覽器記憶體即時繪製 16×16 / 32×32 銳利像素格紋理（無模糊漸層）：
 * - 一般都市建築立面（奶油石材窗格、紅磚窗格、現代灰藍帷幕、日式木造町家）— 夜間自動亮起暖黃像素窗燈！
 * - 麥塊自然方塊（橡木葉、松杉針葉、櫻花葉、原木樹皮、螢光燈籠石）
 * - 特色古蹟方塊（和風燻瓦、銅綠社殿瓦、合掌造乾草捆、城堡石磚石垣、白壁漆喰、木板與石造橋面）
 */

const textureCache = new Map();

function createPixelCanvas(size = 32) {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  return c;
}

function finalizePixelTexture(canvas, { repeatX = 1, repeatY = 1, srgb = true, crisp = true } = {}) {
  if (!canvas) return null;
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  // 麥塊銳利像素風格：雙向 NearestFilter 確保手機斜視角下窗格依然清脆方正不糊成一團
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = crisp ? THREE.NearestFilter : THREE.LinearMipmapLinearFilter;
  if (crisp) {
    tex.generateMipmaps = false;
  }
  if (srgb && THREE.SRGBColorSpace) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  tex.anisotropy = 1;
  tex.needsUpdate = true;
  return tex;
}

function hash2d(x, y, seed = 1) {
  const n = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453;
  return n - Math.floor(n);
}

/**
 * 繪製 16×16 麥塊樹葉方塊（帶像素點陣明暗變化，像開了柔和光影包的 Minecraft 樹葉）
 */
function makeVoxelLeavesTexture(palette, seed = 1) {
  const size = 16;
  const c = createPixelCanvas(size);
  if (!c) return null;
  const ctx = c.getContext('2d');

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const r = hash2d(x, y, seed);
      const idx = Math.min(palette.length - 1, Math.floor(r * palette.length));
      ctx.fillStyle = palette[idx];
      ctx.fillRect(x, y, 1, 1);
    }
  }
  ctx.fillStyle = 'rgba(0, 0, 0, 0.12)';
  ctx.fillRect(0, 0, size, 1);
  ctx.fillRect(0, size - 1, size, 1);
  ctx.fillRect(0, 0, 1, size);
  ctx.fillRect(size - 1, 0, 1, size);

  return finalizePixelTexture(c, { repeatX: 1, repeatY: 1, crisp: true });
}

/**
 * 繪製 16×16 麥塊原木樹皮
 */
function makeVoxelBarkTexture(dark = false) {
  const size = 16;
  const c = createPixelCanvas(size);
  if (!c) return null;
  const ctx = c.getContext('2d');
  const tones = dark ? ['#3F2E21', '#4C3828', '#332419', '#57412F'] : ['#6B4C35', '#7B593F', '#5A3E2A', '#876348'];

  for (let x = 0; x < size; x++) {
    const colTone = tones[x % tones.length];
    ctx.fillStyle = colTone;
    ctx.fillRect(x, 0, 1, size);
    for (let y = 0; y < size; y++) {
      const r = hash2d(x, y, 13);
      if (r > 0.72) {
        ctx.fillStyle = tones[(x + 2) % tones.length];
        ctx.fillRect(x, y, 1, 1);
      }
    }
  }
  return finalizePixelTexture(c, { repeatX: 1, repeatY: 1, crisp: true });
}

/**
 * 繪製 64×64 麥塊都市建築立面（支援 2 層矮房版與 4 層高樓版，避免矮房窗戶被壓扁拉糊！）
 */
function makeVoxelCityFacadeTexture({
  wallMain,
  wallAlt,
  trimColor,
  windowDay,
  windowHighlight,
  windowNightLit,
  windowNightOff,
  dark = false,
  floors = 4,
  cols = 5,
  seed = 1,
}) {
  const size = 64;
  const c = createPixelCanvas(size);
  if (!c) return null;
  const ctx = c.getContext('2d');

  // 1. 2×2 像素方塊肌理
  for (let y = 0; y < size; y += 2) {
    for (let x = 0; x < size; x += 2) {
      const r = hash2d(x, y, seed);
      ctx.fillStyle = r > 0.62 ? wallAlt : wallMain;
      ctx.fillRect(x, y, 2, 2);
    }
  }

  // 2. 樓層水平腰線與轉角柱線
  const floorH = Math.floor(size / floors);
  ctx.fillStyle = trimColor;
  for (let f = 0; f < floors; f++) {
    ctx.fillRect(0, f * floorH, size, 2);
  }
  ctx.fillRect(0, 0, 2, size);
  ctx.fillRect(size - 2, 0, 2, size);

  // 3. 銳利方正像素玻璃窗
  const colStep = Math.floor((size - 6) / cols);
  const winW = Math.max(5, colStep - 5);
  const winH = Math.max(7, Math.floor(floorH * 0.54));
  const winYOff = Math.floor((floorH - winH) / 2) + 1;

  for (let floor = 0; floor < floors; floor++) {
    const wy = floor * floorH + winYOff;
    for (let col = 0; col < cols; col++) {
      const wx = 4 + col * colStep;
      ctx.fillStyle = trimColor;
      ctx.fillRect(wx - 1, wy - 1, winW + 2, winH + 2);

      if (dark) {
        const lit = hash2d(col, floor, seed + 41) > 0.3;
        ctx.fillStyle = lit ? windowNightLit : windowNightOff;
        ctx.fillRect(wx, wy, winW, winH);
        if (lit) {
          ctx.fillStyle = '#FFF7D4';
          ctx.fillRect(wx, wy, Math.max(2, Math.floor(winW * 0.45)), Math.max(2, Math.floor(winH * 0.4)));
        }
      } else {
        ctx.fillStyle = windowDay;
        ctx.fillRect(wx, wy, winW, winH);
        ctx.fillStyle = windowHighlight;
        ctx.fillRect(wx, wy, Math.max(2, Math.floor(winW * 0.5)), 2);
        ctx.fillRect(wx, wy + 2, 2, 2);
      }
    }
  }

  return finalizePixelTexture(c, { repeatX: 1, repeatY: 1, crisp: true });
}

/**
 * 繪製 32×32 麥塊石磚（Minecraft Stone Bricks — 城牆／橋墩／神社石基專用）
 */
function makeVoxelStoneBrickTexture(dark = false) {
  const size = 32;
  const c = createPixelCanvas(size);
  if (!c) return null;
  const ctx = c.getContext('2d');
  const mortar = dark ? '#2D3540' : '#58606A';
  const tones = dark
    ? ['#4E5866', '#5A6574', '#46505D', '#626D7D']
    : ['#88909A', '#979FA8', '#7B838D', '#A3AAB2'];

  ctx.fillStyle = mortar;
  ctx.fillRect(0, 0, size, size);

  for (let row = 0; row < 4; row++) {
    const y = row * 8;
    const offset = row % 2 === 0 ? 0 : 8;
    for (let col = -1; col < 3; col++) {
      const x = col * 16 + offset;
      const tone = tones[(row * 3 + col + 4) % tones.length];
      ctx.fillStyle = tone;
      ctx.fillRect(x + 1, y + 1, 14, 6);
      // 磚塊上緣像素高光
      ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.fillRect(x + 1, y + 1, 14, 1);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.16)';
      ctx.fillRect(x + 1, y + 6, 14, 1);
    }
  }
  return finalizePixelTexture(c, { repeatX: 2, repeatY: 2 });
}

/**
 * 繪製 32×32 麥塊瓦頂方塊（燻瓦／銅綠瓦）
 */
function makeVoxelRoofTileTexture(baseHex = '#4F5C6B', dark = false) {
  const size = 32;
  const c = createPixelCanvas(size);
  if (!c) return null;
  const ctx = c.getContext('2d');
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, size, size);

  for (let y = 0; y < size; y += 4) {
    for (let x = 0; x < size; x += 4) {
      const r = hash2d(x, y, 21);
      ctx.fillStyle = r > 0.55 ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.12)';
      ctx.fillRect(x, y, 4, 3);
      ctx.fillStyle = dark ? 'rgba(8,12,18,0.4)' : 'rgba(15,20,28,0.3)';
      ctx.fillRect(x, y + 3, 4, 1);
      ctx.fillRect(x + 3, y, 1, 4);
    }
  }
  return finalizePixelTexture(c, { repeatX: 2, repeatY: 2 });
}

/**
 * 繪製 32×32 麥塊乾草捆茅草（白川鄉合掌造專用）
 */
function makeVoxelThatchTexture(dark = false) {
  const size = 32;
  const c = createPixelCanvas(size);
  if (!c) return null;
  const ctx = c.getContext('2d');
  const tones = dark
    ? ['#7D6649', '#8E7555', '#6C573E', '#9B8260']
    : ['#C8A772', '#D8B982', '#B5935E', '#E3C794'];

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const band = Math.floor(y / 8);
      const r = hash2d(x, Math.floor(y / 2), 9 + band);
      ctx.fillStyle = tones[Math.floor(r * tones.length) % tones.length];
      ctx.fillRect(x, y, 1, 1);
    }
    if (y % 8 === 7) {
      ctx.fillStyle = 'rgba(40, 26, 12, 0.34)';
      ctx.fillRect(0, y, size, 1);
    }
  }
  return finalizePixelTexture(c, { repeatX: 2, repeatY: 2 });
}

/**
 * 繪製 32×32 漆喰白壁木構（城堡／茶屋專用）
 */
function makeVoxelShikkuiTexture(dark = false) {
  const size = 32;
  const c = createPixelCanvas(size);
  if (!c) return null;
  const ctx = c.getContext('2d');
  ctx.fillStyle = dark ? '#D4CEC3' : '#F8F4EC';
  ctx.fillRect(0, 0, size, size);

  // 像素木樑
  ctx.fillStyle = '#4B3629';
  ctx.fillRect(0, 0, size, 2);
  ctx.fillRect(0, 15, size, 2);
  ctx.fillRect(0, 30, size, 2);
  ctx.fillRect(0, 0, 2, size);
  ctx.fillRect(15, 0, 2, size);

  // 像素格子窗
  for (const wy of [4, 19]) {
    for (const wx of [4, 20]) {
      ctx.fillStyle = '#38261B';
      ctx.fillRect(wx - 1, wy - 1, 9, 9);
      ctx.fillStyle = dark ? '#FFC45E' : '#4E5C6B';
      ctx.fillRect(wx, wy, 7, 7);
      ctx.fillStyle = '#38261B';
      ctx.fillRect(wx + 3, wy, 1, 7);
      ctx.fillRect(wx, wy + 3, 7, 1);
    }
  }
  return finalizePixelTexture(c, { repeatX: 2, repeatY: 1 });
}

/**
 * 繪製 32×32 日式町家木格子立面
 */
function makeVoxelMachiyaTexture(dark = false) {
  const size = 32;
  const c = createPixelCanvas(size);
  if (!c) return null;
  const ctx = c.getContext('2d');
  ctx.fillStyle = dark ? '#8C7A66' : '#CBB599';
  ctx.fillRect(0, 0, size, 15);
  ctx.fillStyle = dark ? '#3B281E' : '#5E402E';
  ctx.fillRect(0, 15, size, 17);

  // 二樓窗
  for (const wx of [4, 19]) {
    ctx.fillStyle = '#2F1F16';
    ctx.fillRect(wx - 1, 4, 10, 8);
    ctx.fillStyle = dark ? '#FFC15E' : '#50463E';
    ctx.fillRect(wx, 5, 8, 6);
    ctx.fillStyle = '#2F1F16';
    ctx.fillRect(wx + 4, 5, 1, 6);
  }

  // 一樓千本格子暖光
  ctx.fillStyle = dark ? '#FFB046' : '#D4BA94';
  ctx.fillRect(3, 18, 26, 11);
  ctx.fillStyle = '#2D1D14';
  for (let x = 3; x <= 29; x += 3) {
    ctx.fillRect(x, 17, 1, 13);
  }
  ctx.fillRect(0, 15, size, 2);
  return finalizePixelTexture(c, { repeatX: 2, repeatY: 1 });
}

/**
 * 繪製 32×32 神社檜木社殿立面
 */
function makeVoxelShrineTimberTexture(dark = false) {
  const size = 32;
  const c = createPixelCanvas(size);
  if (!c) return null;
  const ctx = c.getContext('2d');
  ctx.fillStyle = dark ? '#DED6C8' : '#FAF3E6';
  ctx.fillRect(0, 0, size, size);

  ctx.fillStyle = '#9C5432';
  ctx.fillRect(0, 0, size, 4);
  ctx.fillRect(0, 14, size, 3);
  ctx.fillRect(0, 28, size, 4);
  for (let x = 0; x < size; x += 8) {
    ctx.fillRect(x, 0, 2, size);
  }

  ctx.fillStyle = dark ? '#FFC25C' : '#D19056';
  ctx.fillRect(9, 18, 14, 9);
  ctx.fillStyle = '#5D3520';
  for (let x = 11; x < 23; x += 3) {
    ctx.fillRect(x, 18, 1, 9);
  }
  ctx.fillRect(9, 22, 14, 1);
  return finalizePixelTexture(c, { repeatX: 1, repeatY: 1 });
}

/**
 * 繪製 32×32 麥塊紅磚立面
 */
function makeVoxelBrickTexture(baseHex = '#B55742', dark = false) {
  return makeVoxelCityFacadeTexture({
    wallMain: baseHex,
    wallAlt: dark ? '#8C4131' : '#9E4936',
    trimColor: dark ? '#5A3229' : '#DFD3C3',
    windowDay: '#6FA9CE',
    windowHighlight: '#D4EEFF',
    windowNightLit: '#FFD06A',
    windowNightOff: '#2C394A',
    dark,
    seed: 7,
  });
}

/**
 * 繪製 32×32 麥塊橋面木板／石板
 */
function makeVoxelBridgeDeckTexture(isWood = false) {
  const size = 32;
  const c = createPixelCanvas(size);
  if (!c) return null;
  const ctx = c.getContext('2d');

  if (isWood) {
    const tones = ['#C9A477', '#BA9366', '#D4B084', '#AE875B'];
    for (let x = 0; x < size; x += 4) {
      ctx.fillStyle = tones[(x / 4) % tones.length];
      ctx.fillRect(x, 0, 3, size);
      ctx.fillStyle = '#6B4C30';
      ctx.fillRect(x + 3, 0, 1, size);
    }
  } else {
    ctx.fillStyle = '#B7BDC4';
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = '#E8EDF2';
    ctx.fillRect(0, 2, size, 2);
    ctx.fillRect(0, 28, size, 2);
    ctx.fillStyle = '#8F97A1';
    for (let x = 0; x < size; x += 8) {
      ctx.fillRect(x, 0, 1, size);
    }
  }
  return finalizePixelTexture(c, { repeatX: 4, repeatY: 1 });
}

/**
 * 依主題與類型取得快取的麥塊像素建築貼圖
 */
export function getArchitecturalTexture(kind, { dark = false, color = null } = {}) {
  const key = `${kind}:${dark ? 'dark' : 'day'}:${color || ''}`;
  if (textureCache.has(key)) {
    return textureCache.get(key);
  }
  let tex = null;
  if (kind === 'kawara') tex = makeVoxelRoofTileTexture(color || (dark ? '#4B5868' : '#596778'), dark);
  else if (kind === 'voxel_roof_tile_neutral') tex = makeVoxelRoofTileTexture(color || '#DCE3EC', dark);
  else if (kind === 'copper_roof') tex = makeVoxelRoofTileTexture(color || (dark ? '#387A68' : '#43967E'), dark);
  else if (kind === 'thatch') tex = makeVoxelThatchTexture(dark);
  else if (kind === 'ishigaki') tex = makeVoxelStoneBrickTexture(dark);
  else if (kind === 'shikkui') tex = makeVoxelShikkuiTexture(dark);
  else if (kind === 'machiya') tex = makeVoxelMachiyaTexture(dark);
  else if (kind === 'shrine_timber') tex = makeVoxelShrineTimberTexture(dark);
  else if (kind === 'brick') tex = makeVoxelBrickTexture(color || '#B55742', dark);
  else if (kind === 'bridge_wood') tex = makeVoxelBridgeDeckTexture(true);
  else if (kind === 'bridge_stone') tex = makeVoxelBridgeDeckTexture(false);
  else if (kind === 'voxel_oak_leaves') {
    tex = makeVoxelLeavesTexture(
      dark ? ['#2B7B4D', '#358E5B', '#22653E', '#3FA168'] : ['#52B249', '#66C756', '#429B3F', '#78D464'],
      3
    );
  } else if (kind === 'voxel_spruce_leaves') {
    tex = makeVoxelLeavesTexture(
      dark ? ['#1D5F43', '#257050', '#164D36', '#2D7E5B'] : ['#2D7D4B', '#389057', '#23683E', '#439D62'],
      9
    );
  } else if (kind === 'voxel_sakura_leaves') {
    tex = makeVoxelLeavesTexture(
      dark ? ['#C77492', '#D989A6', '#AD5E7B', '#E59DB8'] : ['#F7A8C4', '#FFBBD3', '#EB91B2', '#FFD0E0'],
      15
    );
  } else if (kind === 'voxel_oak_bark') {
    tex = makeVoxelBarkTexture(dark);
  } else if (kind === 'voxel_facade_cream' || kind === 'voxel_facade_low_cream') {
    const isLow = kind === 'voxel_facade_low_cream';
    tex = makeVoxelCityFacadeTexture({
      wallMain: dark ? '#45546D' : '#F0E6D4',
      wallAlt: dark ? '#3C4A62' : '#E5D8C2',
      trimColor: dark ? '#2B374B' : '#C9BAA2',
      windowDay: '#6BA9D4',
      windowHighlight: '#CBEBFF',
      windowNightLit: '#FFD068',
      windowNightOff: '#232F42',
      dark,
      floors: isLow ? 2 : 4,
      cols: isLow ? 4 : 5,
      seed: isLow ? 11 : 1,
    });
  } else if (kind === 'voxel_facade_slate' || kind === 'voxel_facade_low_slate') {
    const isLow = kind === 'voxel_facade_low_slate';
    tex = makeVoxelCityFacadeTexture({
      wallMain: dark ? '#3A4B65' : '#CFD7E2',
      wallAlt: dark ? '#314058' : '#C1CBD8',
      trimColor: dark ? '#243145' : '#9AA6B6',
      windowDay: '#5C98C4',
      windowHighlight: '#BCE5FF',
      windowNightLit: '#FFDC80',
      windowNightOff: '#1F2B3D',
      dark,
      floors: isLow ? 2 : 4,
      cols: isLow ? 4 : 5,
      seed: isLow ? 12 : 2,
    });
  } else if (kind === 'voxel_facade_brick' || kind === 'voxel_facade_low_brick') {
    const isLow = kind === 'voxel_facade_low_brick';
    tex = makeVoxelCityFacadeTexture({
      wallMain: dark ? '#694746' : '#D99477',
      wallAlt: dark ? '#5B3B3B' : '#CC8466',
      trimColor: dark ? '#3F2A2B' : '#E8D9C5',
      windowDay: '#649BC4',
      windowHighlight: '#C9E8FF',
      windowNightLit: '#FFC95E',
      windowNightOff: '#2A2B3A',
      dark,
      floors: isLow ? 2 : 4,
      cols: isLow ? 4 : 5,
      seed: isLow ? 13 : 3,
    });
  } else if (kind === 'voxel_facade_wood' || kind === 'voxel_facade_low_wood') {
    const isLow = kind === 'voxel_facade_low_wood';
    tex = makeVoxelCityFacadeTexture({
      wallMain: dark ? '#55473F' : '#DEC3A1',
      wallAlt: dark ? '#493C35' : '#CFAF89',
      trimColor: dark ? '#322823' : '#856044',
      windowDay: '#5B88A8',
      windowHighlight: '#BBDDF2',
      windowNightLit: '#FFBD52',
      windowNightOff: '#26242C',
      dark,
      floors: isLow ? 2 : 4,
      cols: isLow ? 4 : 5,
      seed: isLow ? 14 : 4,
    });
  }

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
