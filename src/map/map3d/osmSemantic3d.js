/**
 * 3D 地圖語意建築與地景分類器 ＋ 免費 OpenStreetMap Overpass API 查詢模組
 *
 * 目標：
 * - 識別神社、鳥居、寺廟、五重塔、城堡、城牆／石垣、橋樑、具標誌性色彩／屋頂形狀的建築、公園樹木與水體
 * - 產生對應的語意 3D 描述物件供 Three.js 建構還原造型，並回傳需於底圖隱藏的 osm_id 避免公寓方塊穿模
 * - 若離線或 Overpass 暫時限流，依行程標點名稱／插畫提供無痛語意備援
 */

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

const NAMED_OSM_COLORS = {
  white: '#F7F5F0',
  ivory: '#FBF7EC',
  cream: '#F3E8D2',
  beige: '#E6D6BC',
  sand: '#DFC9A6',
  khaki: '#C9B896',
  tan: '#C8A57E',
  brown: '#8D6346',
  darkbrown: '#5C3D2E',
  'dark_brown': '#5C3D2E',
  lightbrown: '#B78966',
  'light_brown': '#B78966',
  brick: '#A84E3C',
  terracotta: '#C25B41',
  red: '#C43E32',
  darkred: '#8B2622',
  'dark_red': '#8B2622',
  vermilion: '#D93B2B',
  cinnabar: '#D43D2C',
  crimson: '#A82633',
  maroon: '#6F262C',
  pink: '#D88D9A',
  salmon: '#DF8B78',
  orange: '#D87D3C',
  ochre: '#C78A3B',
  gold: '#D4A843',
  yellow: '#E2C35B',
  lightyellow: '#F1E1A6',
  green: '#4C8B5C',
  darkgreen: '#2B5B3F',
  'dark_green': '#2B5B3F',
  lightgreen: '#79B473',
  'light_green': '#79B473',
  olive: '#76824B',
  copper: '#4B8E7E',
  verdigris: '#4F9A8A',
  teal: '#3B7E84',
  turquoise: '#489BA0',
  cyan: '#4F9DB8',
  blue: '#4676A8',
  darkblue: '#2B4A6F',
  'dark_blue': '#2B4A6F',
  lightblue: '#7BA6D1',
  'light_blue': '#7BA6D1',
  navy: '#253A59',
  indigo: '#3C4A7A',
  purple: '#735687',
  violet: '#7D6094',
  grey: '#8C929A',
  gray: '#8C929A',
  lightgrey: '#C6CCD2',
  lightgray: '#C6CCD2',
  'light_grey': '#C6CCD2',
  'light_gray': '#C6CCD2',
  darkgrey: '#545B64',
  darkgray: '#545B64',
  'dark_grey': '#545B64',
  'dark_gray': '#545B64',
  silver: '#BCC3CB',
  slate: '#505B66',
  charcoal: '#3A4047',
  black: '#2A2E34',
};

const PITCHED_ROOF_SHAPES = new Set([
  'gabled',
  'hipped',
  'half-hipped',
  'pyramidal',
  'dome',
  'onion',
  'gambrel',
  'mansard',
  'round',
  'skillion',
  'saltbox',
  'double_saltbox',
  'quadruple_saltbox',
  'cone',
]);

const cellCache = new Map();
const MAX_CELL_CACHE = 48;
let lastOverpassFetchAt = 0;

/**
 * 將 OSM colour / building:colour / roof:colour 解析為標準 #RRGGBB 色碼
 */
export function parseOsmColor(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return null;

  if (/^#[0-9a-f]{6}$/i.test(trimmed)) {
    return trimmed.toUpperCase();
  }
  if (/^#[0-9a-f]{3}$/i.test(trimmed)) {
    const r = trimmed[1];
    const g = trimmed[2];
    const b = trimmed[3];
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }

  const normalized = trimmed.replace(/[\s-]+/g, '_');
  if (NAMED_OSM_COLORS[normalized]) return NAMED_OSM_COLORS[normalized];
  const compact = trimmed.replace(/[\s_-]+/g, '');
  if (NAMED_OSM_COLORS[compact]) return NAMED_OSM_COLORS[compact];

  // 支援 "light red"、"dark grey" 等組合描述的末段主色退路
  const lastWord = normalized.split('_').pop();
  if (lastWord && NAMED_OSM_COLORS[lastWord]) {
    return NAMED_OSM_COLORS[lastWord];
  }
  return null;
}

/**
 * 解析 OSM 高度（支援 height、building:levels、英尺轉換）並套用安全上下限
 */
export function parseOsmHeightMeters(tags = {}, fallback = 9) {
  const rawHeight = tags.height || tags['building:height'] || '';
  if (typeof rawHeight === 'string' && rawHeight.trim()) {
    const cleaned = rawHeight.trim().toLowerCase();
    const numMatch = cleaned.match(/-?\d+(?:\.\d+)?/);
    if (numMatch) {
      let val = Number(numMatch[0]);
      if (Number.isFinite(val) && val > 0) {
        if (cleaned.includes('ft') || cleaned.includes("'")) {
          val *= 0.3048;
        }
        return Math.min(260, Math.max(2, val));
      }
    }
  }

  const levels = Number(tags['building:levels'] || tags.levels);
  if (Number.isFinite(levels) && levels > 0) {
    return Math.min(220, Math.max(3, levels * 3.2));
  }

  return fallback;
}

function normalizeRoofShape(raw) {
  if (typeof raw !== 'string') return 'flat';
  const s = raw.trim().toLowerCase();
  if (s === 'dome' || s === 'onion' || s === 'round') return 'dome';
  if (s === 'pyramidal' || s === 'cone') return 'pyramidal';
  if (s === 'hipped' || s === 'half-hipped' || s === 'mansard' || s === 'gambrel') return 'hipped';
  if (s === 'gabled' || s === 'skillion' || s === 'saltbox' || s === 'double_saltbox') return 'gabled';
  return 'flat';
}

function extractGeometryFromElement(el) {
  if (!el) return { lat: null, lng: null, coords: [] };

  let coords = [];
  if (Array.isArray(el.geometry) && el.geometry.length > 0) {
    coords = el.geometry
      .filter((pt) => Number.isFinite(pt?.lat) && Number.isFinite(pt?.lon))
      .map((pt) => [pt.lat, pt.lon]);
  } else if (Array.isArray(el.members)) {
    const outer = el.members.find(
      (m) => (m.role === 'outer' || !m.role) && Array.isArray(m.geometry) && m.geometry.length >= 3
    );
    if (outer) {
      coords = outer.geometry
        .filter((pt) => Number.isFinite(pt?.lat) && Number.isFinite(pt?.lon))
        .map((pt) => [pt.lat, pt.lon]);
    }
  }

  let lat = Number.isFinite(el.lat) ? el.lat : el.center?.lat ?? null;
  let lng = Number.isFinite(el.lon) ? el.lon : el.center?.lon ?? null;

  if ((!Number.isFinite(lat) || !Number.isFinite(lng)) && coords.length > 0) {
    let sumLat = 0;
    let sumLng = 0;
    const isClosed =
      coords.length > 3 &&
      coords[0][0] === coords[coords.length - 1][0] &&
      coords[0][1] === coords[coords.length - 1][1];
    const count = isClosed ? coords.length - 1 : coords.length;
    for (let i = 0; i < count; i++) {
      sumLat += coords[i][0];
      sumLng += coords[i][1];
    }
    lat = sumLat / Math.max(1, count);
    lng = sumLng / Math.max(1, count);
  }

  return { lat, lng, coords };
}

function estimateFootprintSpanMeters(coords, centerLat) {
  if (!Array.isArray(coords) || coords.length < 2) {
    return { widthMeters: 12, depthMeters: 10, angleRad: 0 };
  }
  const cosLat = Math.cos(((centerLat || 35) * Math.PI) / 180);
  const mPerDegLat = 111320;
  const mPerDegLng = 111320 * Math.max(0.2, cosLat);

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [la, ln] of coords) {
    const x = ln * mPerDegLng;
    const y = la * mPerDegLat;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }

  // 取最長邊方向作為建築或橋樑的朝向角
  let longestLen = 0;
  let angleRad = 0;
  for (let i = 0; i < coords.length - 1; i++) {
    const dx = (coords[i + 1][1] - coords[i][1]) * mPerDegLng;
    const dy = (coords[i + 1][0] - coords[i][0]) * mPerDegLat;
    const len = Math.hypot(dx, dy);
    if (len > longestLen) {
      longestLen = len;
      angleRad = Math.atan2(-dy, dx);
    }
  }

  return {
    widthMeters: Math.max(4, Math.min(180, maxX - minX)),
    depthMeters: Math.max(4, Math.min(180, maxY - minY)),
    angleRad,
  };
}

/**
 * 將單一 OSM 元素分類為語意 3D 地標描述物件；若無需特殊 3D 建構則回傳 null
 */
export function classifyOsmElement(el) {
  if (!el || !el.tags) return null;
  const tags = el.tags;
  const { lat, lng, coords } = extractGeometryFromElement(el);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  const osmId = el.id != null ? String(el.id) : null;
  const name = tags['name:zh-Hant'] || tags['name:zh'] || tags.name || tags['name:en'] || '';
  const nameLower = name.toLowerCase();
  const building = String(tags.building || '').toLowerCase();
  const historic = String(tags.historic || '').toLowerCase();
  const amenity = String(tags.amenity || '').toLowerCase();
  const religion = String(tags.religion || '').toLowerCase();
  const manMade = String(tags.man_made || '').toLowerCase();
  const barrier = String(tags.barrier || '').toLowerCase();
  const bridge = String(tags.bridge || '').toLowerCase();
  const natural = String(tags.natural || '').toLowerCase();

  const buildingColour = parseOsmColor(tags['building:colour'] || tags.colour || '');
  const roofColour = parseOsmColor(tags['roof:colour'] || '');
  const roofShape = normalizeRoofShape(tags['roof:shape'] || '');
  const span = estimateFootprintSpanMeters(coords, lat);

  // 1. 鳥居
  if (
    manMade === 'torii' ||
    historic === 'torii' ||
    building === 'torii' ||
    (tags.memorial === 'torii') ||
    (!building && /鳥居|torii/i.test(name))
  ) {
    return {
      id: `torii:${osmId || `${lat.toFixed(5)},${lng.toFixed(5)}`}`,
      osmId,
      kind: 'torii',
      name,
      lat,
      lng,
      coords,
      height: Math.min(18, Math.max(4.5, parseOsmHeightMeters(tags, 7.5))),
      width: Math.min(16, Math.max(5, span.widthMeters)),
      angleRad: span.angleRad,
      primaryColor: buildingColour || '#D63B2F',
      replaceBaseBuilding: Boolean(building),
    };
  }

  // 2. 城牆／石垣（嚴格建構梯形斜坡石牆，永不建成公寓方塊）
  if (
    historic === 'castle_wall' ||
    historic === 'citywalls' ||
    barrier === 'city_wall' ||
    manMade === 'fortification' ||
    building === 'castle_wall'
  ) {
    return {
      id: `wall:${osmId || `${lat.toFixed(5)},${lng.toFixed(5)}`}`,
      osmId,
      kind: 'castle_wall',
      name,
      lat,
      lng,
      coords,
      height: Math.min(18, Math.max(4.5, parseOsmHeightMeters(tags, 7.2))),
      width: span.widthMeters,
      depth: span.depthMeters,
      angleRad: span.angleRad,
      primaryColor: buildingColour || '#85898E',
      roofColor: roofColour || '#424852',
      replaceBaseBuilding: true,
    };
  }

  // 3. 城堡／天守閣
  if (
    historic === 'castle' ||
    building === 'castle' ||
    tags.castle_type === 'shiro' ||
    tags.castle_type === 'defensive' ||
    tags.castle_type === 'fortress'
  ) {
    return {
      id: `castle:${osmId || `${lat.toFixed(5)},${lng.toFixed(5)}`}`,
      osmId,
      kind: 'castle',
      name,
      lat,
      lng,
      coords,
      height: Math.min(46, Math.max(14, parseOsmHeightMeters(tags, 24))),
      width: Math.min(48, Math.max(14, span.widthMeters)),
      depth: Math.min(48, Math.max(14, span.depthMeters)),
      angleRad: span.angleRad,
      primaryColor: buildingColour || '#F4F1EA',
      roofColor: roofColour || '#394652',
      replaceBaseBuilding: true,
    };
  }

  // 4. 五重塔／佛塔
  if (
    building === 'pagoda' ||
    (manMade === 'tower' && String(tags['tower:type'] || '').toLowerCase() === 'pagoda') ||
    (building && /五重塔|三重塔|多寶塔|pagoda/i.test(name))
  ) {
    return {
      id: `pagoda:${osmId || `${lat.toFixed(5)},${lng.toFixed(5)}`}`,
      osmId,
      kind: 'pagoda',
      name,
      lat,
      lng,
      coords,
      height: Math.min(55, Math.max(16, parseOsmHeightMeters(tags, 28))),
      width: Math.min(18, Math.max(7, Math.min(span.widthMeters, span.depthMeters))),
      angleRad: span.angleRad,
      primaryColor: buildingColour || '#B93E30',
      roofColor: roofColour || '#3E464E',
      replaceBaseBuilding: true,
    };
  }

  // 5. 神社（低矮木構社殿＋飛簷瓦頂，永不建成現代高樓）
  if (
    building === 'shrine' ||
    historic === 'shrine' ||
    religion === 'shinto' ||
    (amenity === 'place_of_worship' && /神社|神宮|大社|稻荷|八幡|天滿宮|shrine/i.test(name))
  ) {
    return {
      id: `shrine:${osmId || `${lat.toFixed(5)},${lng.toFixed(5)}`}`,
      osmId,
      kind: 'shrine',
      name,
      lat,
      lng,
      coords,
      height: Math.min(13, Math.max(5.5, parseOsmHeightMeters(tags, 7.8))),
      width: Math.min(34, Math.max(10, span.widthMeters)),
      depth: Math.min(26, Math.max(8, span.depthMeters)),
      angleRad: span.angleRad,
      primaryColor: buildingColour || '#D44234',
      roofColor: roofColour || '#36584E',
      replaceBaseBuilding: true,
    };
  }

  // 6. 寺廟
  if (
    building === 'temple' ||
    religion === 'buddhist' ||
    (amenity === 'place_of_worship' && /寺|院|堂|禪|temple/i.test(name))
  ) {
    return {
      id: `temple:${osmId || `${lat.toFixed(5)},${lng.toFixed(5)}`}`,
      osmId,
      kind: 'temple',
      name,
      lat,
      lng,
      coords,
      height: Math.min(18, Math.max(7, parseOsmHeightMeters(tags, 10.5))),
      width: Math.min(38, Math.max(12, span.widthMeters)),
      depth: Math.min(30, Math.max(10, span.depthMeters)),
      angleRad: span.angleRad,
      primaryColor: buildingColour || '#8E583B',
      roofColor: roofColour || '#3B424B',
      replaceBaseBuilding: true,
    };
  }

  // 7. 橋樑（真實立體橋面、拱肋／橋墩與雙側護欄）
  if (
    (bridge && bridge !== 'no' && coords.length >= 2) ||
    (manMade === 'bridge' && coords.length >= 2)
  ) {
    const isRedHistoricBridge =
      buildingColour === '#D93B2B' ||
      buildingColour === '#C43E32' ||
      /中橋|朱橋|神橋|紅橋|太鼓橋/i.test(name);
    const bridgeColor = buildingColour || (isRedHistoricBridge ? '#CF3A2C' : '#C8C1B6');
    const highway = String(tags.highway || '').toLowerCase();
    const railway = String(tags.railway || '').toLowerCase();
    const deckWidth =
      highway === 'footway' || highway === 'path' || highway === 'pedestrian'
        ? 4.2
        : highway === 'motorway' || highway === 'trunk'
          ? 12
          : railway
            ? 7.5
            : 8.2;
    return {
      id: `bridge:${osmId || `${lat.toFixed(5)},${lng.toFixed(5)}`}`,
      osmId,
      kind: 'bridge',
      name,
      lat,
      lng,
      coords,
      deckWidth,
      bridgeStructure: String(tags['bridge:structure'] || bridge || 'arch').toLowerCase(),
      primaryColor: bridgeColor,
      isHistoricRed: isRedHistoricBridge,
      replaceBaseBuilding: false,
    };
  }

  // 8. 單棵樹木（供 InstancedMesh 批次建構 3D 綠意樹冠）
  if (natural === 'tree') {
    return {
      id: `tree:${osmId || `${lat.toFixed(5)},${lng.toFixed(5)}`}`,
      osmId,
      kind: 'tree',
      name,
      lat,
      lng,
      height: Math.min(16, Math.max(4, parseOsmHeightMeters(tags, 7.5))),
      replaceBaseBuilding: false,
    };
  }

  // 9. 具標誌性色彩、屋頂造型或文化地標建築
  const isDistinctiveBuilding =
    Boolean(building) &&
    coords.length >= 4 &&
    (Boolean(buildingColour) ||
      Boolean(roofColour) ||
      PITCHED_ROOF_SHAPES.has(roofShape) ||
      building === 'cathedral' ||
      building === 'church' ||
      building === 'museum' ||
      building === 'train_station' ||
      building === 'stadium' ||
      tags.tourism === 'museum');

  if (isDistinctiveBuilding) {
    const height = parseOsmHeightMeters(tags, building === 'cathedral' ? 24 : 11);
    const fallbackRoof =
      building === 'cathedral' || building === 'church'
        ? 'gabled'
        : roofShape !== 'flat'
          ? roofShape
          : 'flat';
    return {
      id: `landmark:${osmId || `${lat.toFixed(5)},${lng.toFixed(5)}`}`,
      osmId,
      kind: 'landmark_building',
      name,
      lat,
      lng,
      coords,
      height,
      width: span.widthMeters,
      depth: span.depthMeters,
      angleRad: span.angleRad,
      primaryColor: buildingColour || (nameLower.includes('brick') ? '#A84E3C' : '#E7DEC9'),
      roofColor: roofColour || (fallbackRoof !== 'flat' ? '#6D4F43' : null),
      roofShape: fallbackRoof,
      replaceBaseBuilding: true,
    };
  }

  return null;
}

/**
 * 行程標點名稱／預設插畫語意推斷（在 Overpass 尚未回應或離線時，仍讓關鍵景點有專屬 3D 造型點綴）
 */
export function classifyPinSemanticHint(pin) {
  if (!pin || !Number.isFinite(pin.lat) || !Number.isFinite(pin.lng)) return null;
  const name = String(pin.name || '');
  const presetKey =
    typeof pin.image === 'object' && pin.image?.type === 'preset'
      ? String(pin.image.value || '')
      : typeof pin.image === 'string'
        ? pin.image.replace(/^preset:/, '')
        : '';

  if (/鳥居|torii/i.test(name)) {
    return {
      id: `hint:torii:${pin.id}`,
      kind: 'torii',
      name,
      lat: pin.lat,
      lng: pin.lng,
      coords: [],
      height: 8.5,
      width: 7.5,
      angleRad: 0,
      primaryColor: '#D63B2F',
      isHint: true,
    };
  }
  if (/神社|神宮|大社|稻荷|八幡|天滿宮|shrine/i.test(name) || presetKey === 'shrine') {
    return {
      id: `hint:shrine:${pin.id}`,
      kind: 'shrine',
      name,
      lat: pin.lat,
      lng: pin.lng,
      coords: [],
      height: 8.2,
      width: 14,
      depth: 10,
      angleRad: 0,
      primaryColor: '#D44234',
      roofColor: '#36584E',
      isHint: true,
    };
  }
  if (/五重塔|三重塔|多寶塔|pagoda/i.test(name)) {
    return {
      id: `hint:pagoda:${pin.id}`,
      kind: 'pagoda',
      name,
      lat: pin.lat,
      lng: pin.lng,
      coords: [],
      height: 26,
      width: 9,
      angleRad: 0,
      primaryColor: '#B93E30',
      roofColor: '#3E464E',
      isHint: true,
    };
  }
  if (/寺|院|佛堂|大佛|temple/i.test(name) || presetKey === 'temple') {
    return {
      id: `hint:temple:${pin.id}`,
      kind: 'temple',
      name,
      lat: pin.lat,
      lng: pin.lng,
      coords: [],
      height: 11,
      width: 16,
      depth: 12,
      angleRad: 0,
      primaryColor: '#8E583B',
      roofColor: '#3B424B',
      isHint: true,
    };
  }
  if (/城牆|城壁|石垣|城跡|castle wall/i.test(name)) {
    return {
      id: `hint:wall:${pin.id}`,
      kind: 'castle_wall',
      name,
      lat: pin.lat,
      lng: pin.lng,
      coords: [
        [pin.lat, pin.lng - 0.00022],
        [pin.lat, pin.lng + 0.00022],
      ],
      height: 7.5,
      width: 38,
      depth: 5.5,
      angleRad: 0,
      primaryColor: '#85898E',
      roofColor: '#424852',
      isHint: true,
    };
  }
  if (/天守|城堡|城$|城公園|城址|castle/i.test(name) || presetKey === 'castle') {
    return {
      id: `hint:castle:${pin.id}`,
      kind: 'castle',
      name,
      lat: pin.lat,
      lng: pin.lng,
      coords: [],
      height: 24,
      width: 18,
      depth: 18,
      angleRad: 0,
      primaryColor: '#F4F1EA',
      roofColor: '#394652',
      isHint: true,
    };
  }
  if (/橋|bridge/i.test(name)) {
    const isRed = /中橋|神橋|朱橋|紅橋|太鼓橋/i.test(name);
    return {
      id: `hint:bridge:${pin.id}`,
      kind: 'bridge',
      name,
      lat: pin.lat,
      lng: pin.lng,
      coords: [
        [pin.lat, pin.lng - 0.00024],
        [pin.lat, pin.lng + 0.00024],
      ],
      deckWidth: 7.2,
      bridgeStructure: 'arch',
      primaryColor: isRed ? '#CF3A2C' : '#C8C1B6',
      isHistoricRed: isRed,
      isHint: true,
    };
  }
  return null;
}

/**
 * 建構輕量且節制的 Overpass QL 查詢（限定單次小範圍視口，避免超載或逾時）
 */
export function buildOverpassQuery(bounds) {
  const south = Math.max(-85, Math.min(85, Number(bounds.south)));
  const west = Math.max(-180, Math.min(180, Number(bounds.west)));
  const north = Math.max(-85, Math.min(85, Number(bounds.north)));
  const east = Math.max(-180, Math.min(180, Number(bounds.east)));

  // 限制單次最大查詢半徑約 2.2 km，確保快速回應與免費額度友善
  const midLat = (south + north) / 2;
  const midLng = (west + east) / 2;
  const maxHalfLat = 0.014;
  const maxHalfLng = 0.018;
  const s = Math.max(south, midLat - maxHalfLat).toFixed(5);
  const n = Math.min(north, midLat + maxHalfLat).toFixed(5);
  const w = Math.max(west, midLng - maxHalfLng).toFixed(5);
  const e = Math.min(east, midLng + maxHalfLng).toFixed(5);
  const bb = `${s},${w},${n},${e}`;

  return [
    '[out:json][timeout:10];',
    '(',
    `  nwr["man_made"="torii"](${bb});`,
    `  nwr["building"~"^(shrine|temple|pagoda|castle|cathedral|church|museum|stadium|train_station)$"](${bb});`,
    `  nwr["religion"~"^(shinto|buddhist)$"]["amenity"="place_of_worship"](${bb});`,
    `  nwr["historic"~"^(castle|castle_wall|citywalls|shrine|torii)$"](${bb});`,
    `  way["barrier"="city_wall"](${bb});`,
    `  way["bridge"]["bridge"!="no"]["highway"](${bb});`,
    `  way["bridge"]["bridge"!="no"]["railway"](${bb});`,
    `  way["man_made"="bridge"](${bb});`,
    `  way["building"]["building:colour"](${bb});`,
    `  way["building"]["roof:colour"](${bb});`,
    `  way["building"]["roof:shape"~"^(gabled|hipped|pyramidal|dome|onion|round|gambrel|mansard)$"](${bb});`,
    `  node["natural"="tree"](${bb});`,
    ');',
    'out body geom 180;',
  ].join('\n');
}

/**
 * 解析 Overpass JSON 回應，產出分類後的語意地標與需於底圖遮罩的 osm_id 清單
 */
export function parseOverpassResponse(json) {
  const elements = Array.isArray(json?.elements) ? json.elements : [];
  const features = [];
  const excludedOsmIds = new Set();
  const seenIds = new Set();
  let treeCount = 0;

  for (const el of elements) {
    const classified = classifyOsmElement(el);
    if (!classified || seenIds.has(classified.id)) continue;
    if (classified.kind === 'tree') {
      if (treeCount >= 180) continue;
      treeCount++;
    }
    seenIds.add(classified.id);
    features.push(classified);
    if (classified.replaceBaseBuilding && classified.osmId) {
      const numericId = Number(classified.osmId);
      if (Number.isFinite(numericId)) {
        excludedOsmIds.add(numericId);
      }
      excludedOsmIds.add(classified.osmId);
    }
  }

  return {
    features,
    excludedOsmIds: Array.from(excludedOsmIds),
  };
}

function getCacheKey(bounds) {
  const midLat = ((bounds.south + bounds.north) / 2).toFixed(2);
  const midLng = ((bounds.west + bounds.east) / 2).toFixed(2);
  return `${midLat},${midLng}`;
}

/**
 * 查詢視口範圍的 OSM 語意地標（內建格網快取、鏡像站備援與靜默降級）
 */
export async function fetchOsmSemanticFeatures(bounds, { signal } = {}) {
  if (!bounds || !Number.isFinite(bounds.south) || !Number.isFinite(bounds.north)) {
    return { features: [], excludedOsmIds: [], fromCache: false };
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { features: [], excludedOsmIds: [], fromCache: false };
  }

  const cacheKey = getCacheKey(bounds);
  if (cellCache.has(cacheKey)) {
    return { ...cellCache.get(cacheKey), fromCache: true };
  }

  // 溫和節流，避免快速滑動地圖時頻繁請求公開 Overpass 伺服器
  const now = Date.now();
  if (now - lastOverpassFetchAt < 1400) {
    return { features: [], excludedOsmIds: [], skippedThrottle: true };
  }
  lastOverpassFetchAt = now;

  const query = buildOverpassQuery(bounds);

  for (const endpoint of OVERPASS_ENDPOINTS) {
    if (signal?.aborted) break;
    const timeoutCtrl = new AbortController();
    const timer = setTimeout(() => timeoutCtrl.abort(), 8500);
    const onParentAbort = () => timeoutCtrl.abort();
    signal?.addEventListener('abort', onParentAbort, { once: true });

    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
        body: `data=${encodeURIComponent(query)}`,
        signal: timeoutCtrl.signal,
      });
      if (!res.ok) continue;
      const json = await res.json();
      const parsed = parseOverpassResponse(json);

      if (cellCache.size >= MAX_CELL_CACHE) {
        const firstKey = cellCache.keys().next().value;
        cellCache.delete(firstKey);
      }
      cellCache.set(cacheKey, parsed);
      return { ...parsed, fromCache: false };
    } catch {
      // 靜默切換下一個鏡像或降級使用底圖與行程標點語意推斷
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onParentAbort);
    }
  }

  return { features: [], excludedOsmIds: [], fromCache: false };
}

export function clearOsmSemanticCache() {
  cellCache.clear();
}
