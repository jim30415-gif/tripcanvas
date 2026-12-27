import { escapeHTML } from '../../utils/format.js';
import { recordOverlayTap } from '../mapInteractionGuard.js';

export const POI_LAYER_CANDIDATES = [
  'poi_r1',
  'poi_r7',
  'poi_r20',
  'poi_transit',
  'airport',
];

const CATEGORY_ZH_MAP = {
  place_of_worship: '神社・寺廟',
  shrine: '神社',
  temple: '寺廟',
  castle: '城堡古蹟',
  monument: '歷史紀念',
  memorial: '歷史紀念',
  attraction: '觀光景點',
  viewpoint: '觀景台',
  museum: '美術館・博物館',
  gallery: '藝廊',
  park: '公園綠地',
  garden: '庭園',
  railway: '車站',
  station: '車站',
  bus: '公車站',
  ferry_terminal: '渡輪碼頭',
  aerodrome: '機場',
  restaurant: '餐廳美食',
  cafe: '咖啡廳',
  fast_food: '小吃美食',
  bar: '酒吧',
  bakery: '烘焙甜點',
  lodging: '住宿飯店',
  hotel: '飯店住宿',
  guest_house: '民宿',
  shop: '商店',
  department_store: '百貨商場',
  mall: '購物中心',
  supermarket: '超市',
  convenience: '便利商店',
  information: '遊客中心',
  hospital: '醫療院所',
  school: '學校',
  bridge: '橋樑',
};

/**
 * 從 MapLibre 向量底圖 POI Feature 萃取在地化名稱、分類與座標（純函式，方便單元測試）
 */
export function extractBasemapPoiFromFeature(feature, fallbackLngLat = null) {
  if (!feature || !feature.properties) return null;
  const props = feature.properties;

  const rawName =
    props['name:zh-Hant'] ||
    props['name:zh'] ||
    props['name:ja'] ||
    props.name ||
    props['name:en'] ||
    props.name_en ||
    '';
  const name = String(rawName || '').trim();
  if (!name) return null;

  const sub = String(props.subclass || '').toLowerCase();
  const cls = String(props.class || '').toLowerCase();

  let category = CATEGORY_ZH_MAP[sub] || CATEGORY_ZH_MAP[cls] || '地圖景點';
  if (/神社|神宮|大社|八幡|稻荷|鳥居|shrine/i.test(name)) category = '神社';
  else if (/寺|院|堂|塔|temple/i.test(name)) category = '寺廟';
  else if (/城|天守|castle/i.test(name)) category = '城堡古蹟';
  else if (/橋|bridge/i.test(name)) category = '橋樑';

  let lat = fallbackLngLat?.lat ?? null;
  let lng = fallbackLngLat?.lng ?? null;
  if (feature.geometry?.type === 'Point' && Array.isArray(feature.geometry.coordinates)) {
    const [gLng, gLat] = feature.geometry.coordinates;
    if (Number.isFinite(gLat) && Number.isFinite(gLng)) {
      lat = gLat;
      lng = gLng;
    }
  }
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  return {
    name,
    category,
    subtitle: props['name:en'] && props['name:en'] !== name ? String(props['name:en']).trim() : '',
    lat,
    lng,
    source: 'basemap_poi',
  };
}

/**
 * 3D 底圖 POI 與精雕地標互動卡片管理器
 */
export function createPoi3DCardManager({ map, maplibregl }) {
  let activeMarker = null;

  function hide() {
    if (activeMarker) {
      try {
        activeMarker.remove();
      } catch {
        // ignore
      }
      activeMarker = null;
    }
  }

  function show(poi, { onAdd } = {}) {
    hide();
    if (!poi || !Number.isFinite(poi.lat) || !Number.isFinite(poi.lng)) return;

    const root = document.createElement('div');
    root.className = 'poi3d-card-anchor';

    const nameHtml = escapeHTML(poi.name || '地圖景點');
    const catHtml = escapeHTML(poi.category || '地圖景點');
    const subHtml = poi.subtitle ? `<p class="poi3d-card-sub">${escapeHTML(poi.subtitle)}</p>` : '';

    root.innerHTML = `
      <div class="basemap-poi-card poi3d-card" role="dialog" aria-label="${nameHtml}">
        <div class="poi3d-card-header">
          <span class="poi3d-card-badge">${catHtml}</span>
          <button type="button" class="poi3d-card-close" aria-label="關閉地點資訊卡" title="關閉">✕</button>
        </div>
        <div class="poi3d-card-title">${nameHtml}</div>
        ${subHtml}
        <div class="poi3d-card-actions">
          <button type="button" class="poi3d-card-add-btn">＋ 加入目前天數行程</button>
        </div>
      </div>
    `;

    const closeBtn = root.querySelector('.poi3d-card-close');
    closeBtn?.addEventListener('click', (ev) => {
      ev.stopPropagation();
      recordOverlayTap(ev.clientX, ev.clientY);
      hide();
    });

    const addBtn = root.querySelector('.poi3d-card-add-btn');
    addBtn?.addEventListener('click', (ev) => {
      ev.stopPropagation();
      recordOverlayTap(ev.clientX, ev.clientY);
      hide();
      onAdd?.({ lat: poi.lat, lng: poi.lng, name: poi.name });
    });

    // 防止點擊卡片本體穿透至底圖
    root.querySelector('.poi3d-card')?.addEventListener('click', (ev) => {
      ev.stopPropagation();
      recordOverlayTap(ev.clientX, ev.clientY);
    });

    activeMarker = new maplibregl.Marker({
      element: root,
      anchor: 'bottom',
    })
      .setLngLat([poi.lng, poi.lat])
      .addTo(map);
  }

  function getActivePoiLayerIds() {
    return POI_LAYER_CANDIDATES.filter((id) => {
      try {
        return Boolean(map.getLayer(id));
      } catch {
        return false;
      }
    });
  }

  function queryPoiAtPoint(point, fallbackLngLat) {
    const layers = getActivePoiLayerIds();
    if (!layers.length) return null;
    try {
      // 略微擴展 6px 點擊緩衝，讓手機／滑鼠點選底圖 POI 圖示更順手
      const bbox = [
        [point.x - 6, point.y - 6],
        [point.x + 6, point.y + 6],
      ];
      const features = map.queryRenderedFeatures(bbox, { layers });
      for (const f of features) {
        const extracted = extractBasemapPoiFromFeature(f, fallbackLngLat);
        if (extracted) return extracted;
      }
    } catch {
      // ignore
    }
    return null;
  }

  return {
    show,
    hide,
    queryPoiAtPoint,
    destroy: hide,
  };
}
