/**
 * 漫旅 3D 地圖語意樣式建構器（免費 OpenFreeMap Liberty 向量底圖 ＋ 日／夜雙主題 ＋ 離線備援樣式）
 *
 * 色彩與地貌忠實還原原則：
 * - 公園、森林、草地與庭園：清晰自然綠意（日／夜皆一眼可辨為綠地）
 * - 水池、湖泊、河川與護城河：清澈明亮水藍（夜間為深邃微光藍）
 * - 3D 建築物：優先還原 OSM 原生 colour 欄位，隱藏 hide_3d，並排除已由 Three.js 建模替換的神社／城牆／古蹟
 */

export const OPENFREEMAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';

let cachedBaseLibertyStyle = null;
let pendingStyleFetch = null;
let lastStyleFetchFailedAt = 0;

/**
 * 將 Google Maps / Leaflet（256px 瓦片）縮放等級換算為 MapLibre GL JS（512px 向量瓦片）等效等級
 */
export function toMapLibreZoom(zoom2d = 15) {
  const z = Number.isFinite(zoom2d) ? zoom2d : 15;
  return Math.max(2, Math.min(19.5, z - 1));
}

/**
 * 將 MapLibre GL JS 縮放等級換算回 Google Maps / Leaflet 縮放等級
 */
export function to2dZoom(zoom3d = 14) {
  const z = Number.isFinite(zoom3d) ? zoom3d : 14;
  return Math.max(3, Math.min(20, Math.round(z + 1)));
}

const DAY_PALETTE = {
  background: '#E7E0D0',
  landResidential: '#DED7C8',
  park: '#74C757',
  wood: '#5AAE46',
  grass: '#8CD669',
  water: '#3A9DE8',
  waterOutline: '#247DC2',
  waterway: '#298AD6',
  roadMajor: '#606975',
  roadMinor: '#858E9B',
  roadCasing: '#CBC3B4',
  footpath: '#D6C39E',
  bridgeRoad: '#7C8591',
  rail: '#7E7266',
  labelText: '#2E261E',
  labelHalo: 'rgba(255, 253, 248, 0.94)',
  buildingLow: '#ECE2CE',
  buildingMid: '#DFD2BC',
  buildingHigh: '#CBD4DF',
  buildingTall: '#B9C6D6',
};

const NIGHT_PALETTE = {
  background: '#0F1724',
  landResidential: '#172130',
  park: '#1E6141',
  wood: '#174E35',
  grass: '#26734D',
  water: '#165291',
  waterOutline: '#246DB8',
  waterway: '#2570BA',
  roadMajor: '#34455E',
  roadMinor: '#253244',
  roadCasing: '#0D131D',
  footpath: '#354558',
  bridgeRoad: '#435775',
  rail: '#4E607A',
  labelText: '#E6EFFA',
  labelHalo: 'rgba(12, 18, 28, 0.94)',
  buildingLow: '#2A374C',
  buildingMid: '#344560',
  buildingHigh: '#405678',
  buildingTall: '#4E688F',
};

function matchesAny(str, keywords) {
  const s = String(str || '').toLowerCase();
  return keywords.some((kw) => s.includes(kw));
}

function buildBuildingFilter(excludedOsmIds = []) {
  const clauses = [['!=', ['get', 'hide_3d'], true]];
  if (Array.isArray(excludedOsmIds) && excludedOsmIds.length > 0) {
    // 同時比對 osm_id 與 feature id，避免不同切片版本漏過
    clauses.push(['!', ['in', ['get', 'osm_id'], ['literal', excludedOsmIds]]]);
    clauses.push(['!', ['in', ['id'], ['literal', excludedOsmIds]]]);
  }
  return ['all', ...clauses];
}

function buildBuildingColorExpression(palette) {
  return [
    'coalesce',
    ['get', 'colour'],
    [
      'interpolate',
      ['linear'],
      ['coalesce', ['get', 'render_height'], 10],
      0,
      palette.buildingLow,
      14,
      palette.buildingMid,
      36,
      palette.buildingHigh,
      90,
      palette.buildingTall,
    ],
  ];
}

/**
 * 將 OpenFreeMap Liberty 基礎樣式轉換為「漫旅 3D 語意日／夜樣式」
 * 純函式，不修改原始傳入物件，方便單元測試與快速切換主題
 */
export function buildSemantic3DStyle(baseStyle, { dark = false, excludedOsmIds = [] } = {}) {
  const palette = dark ? NIGHT_PALETTE : DAY_PALETTE;
  const style = structuredClone(baseStyle);
  const layers = Array.isArray(style.layers) ? style.layers : [];

  let hasBuilding3dLayer = false;
  let buildingSourceName = null;
  let buildingSourceLayer = 'building';

  style.layers = layers.map((layer) => {
    const id = String(layer.id || '').toLowerCase();
    const srcLayer = String(layer['source-layer'] || '').toLowerCase();
    const type = layer.type;

    if (srcLayer === 'building' && layer.source) {
      buildingSourceName = layer.source;
      buildingSourceLayer = layer['source-layer'];
    }

    // 1. 背景色與夜間隱藏日光衛星地形圖
    if (type === 'background') {
      return {
        ...layer,
        paint: {
          ...(layer.paint || {}),
          'background-color': palette.background,
        },
      };
    }

    if (dark && type === 'raster' && matchesAny(id, ['natural_earth', 'hillshade'])) {
      return {
        ...layer,
        paint: {
          ...(layer.paint || {}),
          'raster-opacity': 0,
        },
      };
    }

    // 2. 公園、森林、草地、綠地（強制鮮明自然綠）
    if (
      type === 'fill' &&
      (srcLayer === 'park' ||
        matchesAny(id, ['park', 'forest', 'wood', 'grass', 'garden', 'green', 'meadow', 'golf', 'cemetery']))
    ) {
      const greenColor = matchesAny(id, ['wood', 'forest'])
        ? palette.wood
        : matchesAny(id, ['grass', 'meadow', 'golf'])
          ? palette.grass
          : palette.park;
      return {
        ...layer,
        paint: {
          ...(layer.paint || {}),
          'fill-color': greenColor,
          'fill-opacity': dark ? 0.9 : 0.88,
        },
      };
    }

    // 3. 水體（湖泊、水池、河川、海洋、護城河：強制清晰水藍＋微細水岸邊線）
    if (type === 'fill' && (srcLayer === 'water' || matchesAny(id, ['water', 'lake', 'pond', 'ocean', 'river']))) {
      return {
        ...layer,
        paint: {
          ...(layer.paint || {}),
          'fill-color': palette.water,
          'fill-outline-color': palette.waterOutline,
          'fill-opacity': 1,
        },
      };
    }

    if (type === 'line' && (srcLayer === 'waterway' || matchesAny(id, ['waterway', 'river', 'stream', 'canal']))) {
      return {
        ...layer,
        paint: {
          ...(layer.paint || {}),
          'line-color': palette.waterway,
        },
      };
    }

    // 4. 一般建成區土地底色（夜間轉為沉穩深藍灰，避免咖啡色感）
    if (type === 'fill' && (srcLayer === 'landuse' || srcLayer === 'landcover') && !matchesAny(id, ['water', 'ice', 'glacier'])) {
      return {
        ...layer,
        paint: {
          ...(layer.paint || {}),
          'fill-color': palette.landResidential,
        },
      };
    }

    // 5. 道路、人行廣場、公園步道、鐵路與橋樑（日夜皆整齊鋪設柏油路面；移除亮白斑馬紋 fill-pattern 與粗重鐵路斜線）
    if (type === 'fill' && srcLayer === 'transportation') {
      const cleanAreaPaint = { ...(layer.paint || {}) };
      delete cleanAreaPaint['fill-pattern'];
      return {
        ...layer,
        paint: {
          ...cleanAreaPaint,
          'fill-color': palette.footpath,
          'fill-opacity': dark ? 0.58 : 0.82,
        },
      };
    }

    if (type === 'line' && srcLayer === 'transportation') {
      if (matchesAny(id, ['rail', 'transit'])) {
        const cleanRailPaint = { ...(layer.paint || {}) };
        delete cleanRailPaint['line-dasharray'];
        const isHatching = id.includes('hatching');
        return {
          ...layer,
          paint: {
            ...cleanRailPaint,
            'line-color': palette.rail,
            'line-opacity': isHatching ? 0 : dark ? 0.58 : 0.68,
          },
        };
      }
      if (matchesAny(id, ['path', 'footway', 'pedestrian', 'steps', 'track', 'cycleway'])) {
        const cleanPaint = { ...(layer.paint || {}) };
        delete cleanPaint['line-dasharray'];
        return {
          ...layer,
          paint: {
            ...cleanPaint,
            'line-color': palette.footpath,
            'line-opacity': dark ? 0.62 : 0.78,
          },
        };
      }
      if (matchesAny(id, ['casing'])) {
        return {
          ...layer,
          paint: {
            ...(layer.paint || {}),
            'line-color': palette.roadCasing,
          },
        };
      }
      if (matchesAny(id, ['bridge'])) {
        return {
          ...layer,
          paint: {
            ...(layer.paint || {}),
            'line-color': palette.bridgeRoad,
          },
        };
      }
      return {
        ...layer,
        paint: {
          ...(layer.paint || {}),
          'line-color': matchesAny(id, ['motorway', 'trunk', 'primary', 'secondary', 'tertiary'])
            ? palette.roadMajor
            : palette.roadMinor,
        },
      };
    }

    // 6. 3D 建築物擠出圖層（中距離城市天際線；拉近至街道級 zoom >= 15.05 時高度歸零平滑交棒給 Three.js 麥塊像素建築，同時維持向量資料載入）
    if (type === 'fill-extrusion' && (srcLayer === 'building' || matchesAny(id, ['building']))) {
      hasBuilding3dLayer = true;
      return {
        ...layer,
        id: 'building-3d',
        minzoom: 12.5,
        filter: buildBuildingFilter(excludedOsmIds),
        paint: {
          ...(layer.paint || {}),
          'fill-extrusion-color': buildBuildingColorExpression(palette),
          'fill-extrusion-height': [
            'interpolate',
            ['linear'],
            ['zoom'],
            14.5,
            [
              'case',
              ['boolean', ['feature-state', 'hidden3d'], false],
              0,
              ['coalesce', ['get', 'render_height'], 8],
            ],
            15.05,
            0,
          ],
          'fill-extrusion-base': [
            'interpolate',
            ['linear'],
            ['zoom'],
            14.5,
            [
              'case',
              ['boolean', ['feature-state', 'hidden3d'], false],
              0,
              ['coalesce', ['get', 'render_min_height'], 0],
            ],
            15.05,
            0,
          ],
          'fill-extrusion-opacity': [
            'interpolate',
            ['linear'],
            ['zoom'],
            14.5,
            dark ? 0.88 : 0.92,
            15.05,
            0.01,
          ],
          'fill-extrusion-vertical-gradient': true,
        },
      };
    }

    // 7. 2D 建築底影（在低縮放與麥塊建築底座顯示柔和輪廓）
    if (type === 'fill' && srcLayer === 'building') {
      return {
        ...layer,
        paint: {
          ...(layer.paint || {}),
          'fill-color': dark ? '#1B2535' : '#D3C9B7',
          'fill-outline-color': dark ? '#29374D' : '#C2B6A1',
        },
      };
    }

    // 8. 夜間模式文字標籤配色強化可讀性
    if (dark && type === 'symbol') {
      return {
        ...layer,
        paint: {
          ...(layer.paint || {}),
          'text-color': palette.labelText,
          'text-halo-color': palette.labelHalo,
          'text-halo-width': 1.4,
        },
      };
    }

    return layer;
  });

  // 若基礎樣式沒有內建 fill-extrusion 圖層且存在 building 向量來源，主動補上 building-3d
  if (!hasBuilding3dLayer && buildingSourceName) {
    const firstSymbolIdx = style.layers.findIndex((l) => l.type === 'symbol');
    const buildingLayer = {
      id: 'building-3d',
      type: 'fill-extrusion',
      source: buildingSourceName,
      'source-layer': buildingSourceLayer,
      minzoom: 12.5,
      filter: buildBuildingFilter(excludedOsmIds),
      paint: {
        'fill-extrusion-color': buildBuildingColorExpression(palette),
        'fill-extrusion-height': [
          'interpolate',
          ['linear'],
          ['zoom'],
          14.5,
          [
            'case',
            ['boolean', ['feature-state', 'hidden3d'], false],
            0,
            ['coalesce', ['get', 'render_height'], 8],
          ],
          15.05,
          0,
        ],
        'fill-extrusion-base': [
          'interpolate',
          ['linear'],
          ['zoom'],
          14.5,
          [
            'case',
            ['boolean', ['feature-state', 'hidden3d'], false],
            0,
            ['coalesce', ['get', 'render_min_height'], 0],
          ],
          15.05,
          0,
        ],
        'fill-extrusion-opacity': [
          'interpolate',
          ['linear'],
          ['zoom'],
          14.5,
          dark ? 0.88 : 0.92,
          15.05,
          0.01,
        ],
        'fill-extrusion-vertical-gradient': true,
      },
    };
    if (firstSymbolIdx >= 0) {
      style.layers.splice(firstSymbolIdx, 0, buildingLayer);
    } else {
      style.layers.push(buildingLayer);
    }
  }

  // 全域環境光與方向光（強化麥塊方塊立體明暗層次）
  style.light = dark
    ? {
        anchor: 'viewport',
        color: '#A9C8F5',
        intensity: 0.44,
        position: [1.3, 210, 38],
      }
    : {
        anchor: 'viewport',
        color: '#FFF8EC',
        intensity: 0.5,
        position: [1.35, 195, 48],
      };

  // MapLibre v6 天空穹頂與柔和地平線霧化（讓麥塊現實世界有晴朗藍天／深藍夜空氛圍）
  style.sky = dark
    ? {
        'sky-color': '#091121',
        'sky-horizon-blend': 0.55,
        'horizon-color': '#1A2D4A',
        'horizon-fog-blend': 0.65,
        'fog-color': '#132036',
        'fog-ground-blend': 0.55,
      }
    : {
        'sky-color': '#6CB4FA',
        'sky-horizon-blend': 0.5,
        'horizon-color': '#DCEEFF',
        'horizon-fog-blend': 0.6,
        'fog-color': '#E8F2FC',
        'fog-ground-blend': 0.5,
      };

  return style;
}

/**
 * 離線或向量底圖暫時無法連線時的極簡 3D 備援樣式（確保 Three.js 建築、懸停標點與空中弧線永不中斷）
 */
export function createOfflineFallback3DStyle({ dark = false } = {}) {
  const palette = dark ? NIGHT_PALETTE : DAY_PALETTE;
  return {
    version: 8,
    name: dark ? '漫旅 3D 離線深色底圖' : '漫旅 3D 離線日光底圖',
    sources: {},
    light: dark
      ? { anchor: 'viewport', color: '#A9C8F5', intensity: 0.42, position: [1.3, 210, 38] }
      : { anchor: 'viewport', color: '#FFF6E8', intensity: 0.46, position: [1.35, 195, 48] },
    layers: [
      {
        id: 'background',
        type: 'background',
        paint: {
          'background-color': palette.background,
        },
      },
    ],
  };
}

/**
 * 載入並快取 OpenFreeMap Liberty 基礎樣式，套用漫旅 3D 語意配色後回傳
 */
export async function loadSemantic3DStyle({ dark = false, excludedOsmIds = [], signal } = {}) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return createOfflineFallback3DStyle({ dark });
  }

  if (!cachedBaseLibertyStyle) {
    if (lastStyleFetchFailedAt > 0 && Date.now() - lastStyleFetchFailedAt < 60000) {
      return createOfflineFallback3DStyle({ dark });
    }
    if (!pendingStyleFetch) {
      pendingStyleFetch = (async () => {
        const timeoutCtrl = new AbortController();
        const timer = setTimeout(() => timeoutCtrl.abort(), 7000);
        try {
          const res = await fetch(OPENFREEMAP_STYLE_URL, {
            signal: timeoutCtrl.signal,
            mode: 'cors',
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const json = await res.json();
          if (json && Array.isArray(json.layers)) {
            cachedBaseLibertyStyle = json;
            lastStyleFetchFailedAt = 0;
            return json;
          }
          throw new Error('Invalid style payload');
        } catch (err) {
          lastStyleFetchFailedAt = Date.now();
          throw err;
        } finally {
          clearTimeout(timer);
          pendingStyleFetch = null;
        }
      })();
    }

    try {
      await pendingStyleFetch;
    } catch {
      return createOfflineFallback3DStyle({ dark });
    }
  }

  if (signal?.aborted) {
    return createOfflineFallback3DStyle({ dark });
  }

  return buildSemantic3DStyle(cachedBaseLibertyStyle, { dark, excludedOsmIds });
}

/**
 * 即時更新已掛載地圖的 building-3d 遮罩（當 Overpass 抓到神社／城堡／城牆後立即隱藏下方公寓方塊）
 */
export function updateBuildingExclusionFilter(map, excludedOsmIds = []) {
  if (!map || typeof map.getLayer !== 'function') return;
  if (!map.getLayer('building-3d')) return;
  try {
    map.setFilter('building-3d', buildBuildingFilter(excludedOsmIds));
  } catch {
    // 樣式切換過渡中靜默忽略
  }
}
