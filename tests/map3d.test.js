import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildOverpassQuery,
  classifyOsmElement,
  classifyPinSemanticHint,
  parseOsmColor,
  parseOsmHeightMeters,
  parseOverpassResponse,
} from '../src/map/map3d/osmSemantic3d.js';
import {
  buildSemantic3DStyle,
  createOfflineFallback3DStyle,
  to2dZoom,
  toMapLibreZoom,
} from '../src/map/map3d/style3d.js';
import { computeAerialArcSpec } from '../src/map/map3d/threeLayer3d.js';

test('parseOsmColor parses hex and named OSM architectural colors', () => {
  assert.equal(parseOsmColor('#c93'), '#CC9933');
  assert.equal(parseOsmColor('#a84e3c'), '#A84E3C');
  assert.equal(parseOsmColor('vermilion'), '#D93B2B');
  assert.equal(parseOsmColor('red brick'), '#A84E3C');
  assert.equal(parseOsmColor(''), null);
});

test('parseOsmHeightMeters handles meters, feet, and building:levels', () => {
  assert.equal(parseOsmHeightMeters({ height: '14.5 m' }), 14.5);
  assert.ok(Math.abs(parseOsmHeightMeters({ height: '30 ft' }) - 9.144) < 0.01);
  assert.equal(parseOsmHeightMeters({ 'building:levels': '5' }), 16);
  assert.equal(parseOsmHeightMeters({}, 8.5), 8.5);
});

test('classifyOsmElement distinguishes shrines, torii, castle walls, bridges, and colored landmarks', () => {
  const shrine = classifyOsmElement({
    id: 101,
    lat: 35.6764,
    lon: 139.6993,
    tags: { building: 'shrine', religion: 'shinto', name: '明治神宮', height: '25' },
  });
  assert.equal(shrine.kind, 'shrine');
  assert.equal(shrine.replaceBaseBuilding, true);
  assert.ok(shrine.height <= 13, '神社應維持低矮社殿高度，不可拉成高樓');

  const torii = classifyOsmElement({
    id: 102,
    lat: 35.676,
    lon: 139.699,
    tags: { man_made: 'torii', colour: 'vermilion' },
  });
  assert.equal(torii.kind, 'torii');
  assert.equal(torii.primaryColor, '#D93B2B');

  const wall = classifyOsmElement({
    id: 103,
    geometry: [
      { lat: 34.839, lon: 134.693 },
      { lat: 34.839, lon: 134.694 },
    ],
    tags: { historic: 'castle_wall', name: '姫路城石垣' },
  });
  assert.equal(wall.kind, 'castle_wall');
  assert.equal(wall.replaceBaseBuilding, true);

  const bridge = classifyOsmElement({
    id: 104,
    geometry: [
      { lat: 36.1408, lon: 137.2591 },
      { lat: 36.1408, lon: 137.2599 },
    ],
    tags: { highway: 'secondary', bridge: 'yes', name: '中橋' },
  });
  assert.equal(bridge.kind, 'bridge');
  assert.equal(bridge.isHistoricRed, true);
  assert.equal(bridge.primaryColor, '#CF3A2C');

  const station = classifyOsmElement({
    id: 105,
    geometry: [
      { lat: 35.681, lon: 139.766 },
      { lat: 35.681, lon: 139.767 },
      { lat: 35.682, lon: 139.767 },
      { lat: 35.682, lon: 139.766 },
      { lat: 35.681, lon: 139.766 },
    ],
    tags: {
      building: 'train_station',
      name: '東京駅',
      'building:colour': 'brick',
      'roof:colour': 'slate',
      'roof:shape': 'dome',
    },
  });
  assert.equal(station.kind, 'landmark_building');
  assert.equal(station.primaryColor, '#A84E3C');
  assert.equal(station.roofColor, '#505B66');
  assert.equal(station.roofShape, 'dome');
  assert.equal(station.replaceBaseBuilding, true);
});

test('classifyPinSemanticHint provides authentic 3D fallbacks from trip pin names and presets', () => {
  assert.equal(classifyPinSemanticHint({ id: 'p1', name: '伏見稻荷大社', lat: 34.967, lng: 135.772 })?.kind, 'shrine');
  assert.equal(classifyPinSemanticHint({ id: 'p2', name: '淺草寺', lat: 35.714, lng: 139.796 })?.kind, 'temple');
  assert.equal(classifyPinSemanticHint({ id: 'p3', name: '大阪城', lat: 34.687, lng: 135.526 })?.kind, 'castle');
  assert.equal(classifyPinSemanticHint({ id: 'p4', name: '高山中橋', lat: 36.1408, lng: 137.259 })?.kind, 'bridge');
  assert.equal(classifyPinSemanticHint({ id: 'p5', name: '某間咖啡館', lat: 35.68, lng: 139.76 }), null);
});

test('parseOverpassResponse collects excludedOsmIds for replaced landmarks and caps trees', () => {
  const elements = [
    { id: 9001, lat: 35.7, lon: 139.7, tags: { building: 'shrine', name: '測試神社' } },
    { id: 9002, lat: 35.7, lon: 139.71, tags: { natural: 'tree' } },
  ];
  const parsed = parseOverpassResponse({ elements });
  assert.equal(parsed.features.length, 2);
  assert.ok(parsed.excludedOsmIds.includes(9001));
  assert.ok(!parsed.excludedOsmIds.includes(9002));

  const q = buildOverpassQuery({ south: 35.67, west: 139.75, north: 35.69, east: 139.78 });
  assert.ok(q.includes('"man_made"="torii"'));
  assert.ok(q.includes('"bridge"'));
  assert.ok(q.includes('castle_wall'));
});

test('buildSemantic3DStyle enforces green parks, blue water, OSM building colours, and landmark exclusion', () => {
  const mockLibertyStyle = {
    version: 8,
    sources: { openmaptiles: { type: 'vector' } },
    layers: [
      { id: 'background', type: 'background', paint: { 'background-color': '#eee' } },
      { id: 'park', type: 'fill', source: 'openmaptiles', 'source-layer': 'park', paint: { 'fill-color': '#ddd' } },
      { id: 'water', type: 'fill', source: 'openmaptiles', 'source-layer': 'water', paint: { 'fill-color': '#aaa' } },
      { id: 'building', type: 'fill', source: 'openmaptiles', 'source-layer': 'building', paint: {} },
    ],
  };

  const dayStyle = buildSemantic3DStyle(mockLibertyStyle, { dark: false, excludedOsmIds: [9001] });
  const parkLayer = dayStyle.layers.find((l) => l.id === 'park');
  const waterLayer = dayStyle.layers.find((l) => l.id === 'water');
  const b3dLayer = dayStyle.layers.find((l) => l.id === 'building-3d');

  assert.equal(parkLayer.paint['fill-color'], '#74C757');
  assert.equal(waterLayer.paint['fill-color'], '#3A9DE8');
  assert.ok(dayStyle.sky && dayStyle.sky['sky-color'], '應包含 MapLibre v6 天空穹頂配色');
  assert.ok(b3dLayer, '應自動補齊 building-3d 立體擠出圖層');
  assert.deepEqual(b3dLayer.paint['fill-extrusion-color'][0], 'coalesce');
  assert.deepEqual(b3dLayer.paint['fill-extrusion-color'][1], ['get', 'colour']);
  assert.ok(JSON.stringify(b3dLayer.filter).includes('9001'));

  const nightStyle = buildSemantic3DStyle(mockLibertyStyle, { dark: true });
  assert.equal(nightStyle.layers.find((l) => l.id === 'park').paint['fill-color'], '#1E6141');
  assert.equal(nightStyle.layers.find((l) => l.id === 'water').paint['fill-color'], '#165291');
  assert.ok(nightStyle.sky && nightStyle.sky['sky-color'], '夜間模式應包含深藍夜空穹頂');

  const offline = createOfflineFallback3DStyle({ dark: true });
  assert.equal(offline.version, 8);
  assert.equal(offline.layers[0].type, 'background');
});

test('2D <-> MapLibre zoom conversion stays consistent', () => {
  assert.equal(toMapLibreZoom(16), 15);
  assert.equal(to2dZoom(15), 16);
  assert.equal(toMapLibreZoom(2), 2);
});

import {
  findCuratedLandmarkNear,
  loadRegionalPacksForViewport,
  matchCuratedBridgeProfile,
  matchHistoricDistrict,
  REGIONAL_PACKS,
} from '../src/map/map3d/regions/index.js';
import { extractBasemapPoiFromFeature } from '../src/map/map3d/poi3d.js';
import {
  extractParkSceneryFromVectorTiles,
  extractRoadStreetlampsFromVectorTiles,
  extractSemanticPoisFromVectorTiles,
  pointInRing,
} from '../src/map/map3d/scenery3d.js';

test('computeAerialArcSpec produces elevated sky apex, bounded height on long hops, and accurate origin->destination unit tangent', () => {
  const spec = computeAerialArcSpec({ x: 0, y: 0, z: 0 }, { x: 400, y: 0, z: 300 });
  assert.equal(spec.horizontalDist, 500);
  assert.ok(spec.apexHeightMeters > spec.startHeightMeters + 40, '空中弧線頂點需明顯高於兩端浮空標點');
  assert.ok(Math.abs(spec.directionUnit.x - 0.8) < 1e-6);
  assert.ok(Math.abs(spec.directionUnit.z - 0.6) < 1e-6);

  // 50km 跨城巴士路線（如金澤→白川鄉）弧頂高度應保持優雅纖細不破屏
  const longHop = computeAerialArcSpec({ x: 0, y: 0, z: 0 }, { x: 50000, y: 0, z: 0 });
  assert.ok(longHop.apexHeightMeters <= 120, `長距弧線高度應克制於 120m 內，實得 ${longHop.apexHeightMeters}`);
});

test('regional 3D packs lazy-load strictly intersecting regions across all 9 target cities', async () => {
  assert.equal(REGIONAL_PACKS.length, 5);

  // 1. 白川鄉＆高山：僅載入白川鄉高山包，含 であい橋懸索吊橋、高山中橋朱紅拱橋與合掌造風貌區
  const shirakawaRes = await loadRegionalPacksForViewport({
    south: 36.13,
    west: 136.89,
    north: 36.27,
    east: 137.27,
  });
  assert.deepEqual(shirakawaRes.loadedRegionIds, ['shirakawa-takayama']);
  const deai = matchCuratedBridgeProfile(36.2564, 136.9041, shirakawaRes.bridgeProfiles);
  assert.equal(deai?.bridgeStyle, 'suspension');
  const nakabashi = matchCuratedBridgeProfile(36.1408, 137.2591, shirakawaRes.bridgeProfiles);
  assert.equal(nakabashi?.bridgeStyle, 'vermilion_arch');
  const gasshoZone = matchHistoricDistrict(36.2585, 136.906, shirakawaRes.historicDistricts);
  assert.equal(gasshoZone?.style, 'gassho');
  const hie = findCuratedLandmarkNear(36.1328, 137.2611, shirakawaRes.landmarks, 30);
  assert.equal(hie?.kind, 'shrine');

  // 2. 金澤＆富山（含兼六園時雨亭／內橋亭茶屋與金澤神社）
  const kanazawaRes = await loadRegionalPacksForViewport({
    south: 36.55,
    west: 136.64,
    north: 36.72,
    east: 137.22,
  });
  assert.deepEqual(kanazawaRes.loadedRegionIds, ['kanazawa-toyama']);
  assert.ok(kanazawaRes.landmarks.some((l) => l.kind === 'tsuzumi_mon'));
  assert.ok(kanazawaRes.landmarks.some((l) => l.kind === 'garden_pavilion'));
  assert.ok(kanazawaRes.landmarks.some((l) => l.id === 'kanazawa-jinja' && l.kind === 'shrine'));
  assert.ok(kanazawaRes.landmarks.some((l) => l.id === 'toyama-castle'));

  // 3. 岐阜＆豐橋
  const gifuRes = await loadRegionalPacksForViewport({
    south: 34.75,
    west: 136.76,
    north: 35.45,
    east: 137.41,
  });
  assert.deepEqual(gifuRes.loadedRegionIds, ['gifu-toyohashi']);
  assert.ok(gifuRes.landmarks.some((l) => l.id === 'gifu-castle-keep'));
  assert.ok(gifuRes.landmarks.some((l) => l.id === 'toyohashi-yoshida-castle'));

  // 4. 京都
  const kyotoRes = await loadRegionalPacksForViewport({
    south: 34.96,
    west: 135.67,
    north: 35.05,
    east: 135.81,
  });
  assert.deepEqual(kyotoRes.loadedRegionIds, ['kyoto']);
  assert.ok(kyotoRes.landmarks.some((l) => l.kind === 'kiyomizu_stage'));
  assert.ok(kyotoRes.landmarks.some((l) => l.kind === 'kinkaku'));
  assert.ok(kyotoRes.landmarks.some((l) => l.kind === 'torii_avenue'));

  // 5. 宇治＆奈良
  const ujiNaraRes = await loadRegionalPacksForViewport({
    south: 34.67,
    west: 135.8,
    north: 34.9,
    east: 135.85,
  });
  assert.deepEqual(ujiNaraRes.loadedRegionIds, ['uji-nara']);
  assert.ok(ujiNaraRes.landmarks.some((l) => l.kind === 'phoenix_hall'));
  assert.ok(ujiNaraRes.landmarks.some((l) => l.kind === 'daibutsuden'));
});

test('extractBasemapPoiFromFeature resolves localized names and Traditional Chinese categories for 3D basemap POIs', () => {
  const poi = extractBasemapPoiFromFeature(
    {
      geometry: { type: 'Point', coordinates: [136.9073, 36.2547] },
      properties: {
        'name:zh-Hant': '白川八幡神社',
        'name:en': 'Shirakawa Hachiman Shrine',
        class: 'place_of_worship',
      },
    },
    null
  );
  assert.equal(poi.name, '白川八幡神社');
  assert.equal(poi.category, '神社');
  assert.equal(poi.subtitle, 'Shirakawa Hachiman Shrine');
  assert.equal(poi.lat, 36.2547);
  assert.equal(poi.lng, 136.9073);
});

test('scenery3d populates park trees/lanterns/rocks while strictly avoiding ponds and buildings', () => {
  const parkRing = [
    [136.660, 36.560],
    [136.664, 36.560],
    [136.664, 36.564],
    [136.660, 36.564],
    [136.660, 36.560],
  ];
  const pondRing = [
    [136.6615, 36.5615],
    [136.6625, 36.5615],
    [136.6625, 36.5625],
    [136.6615, 36.5625],
    [136.6615, 36.5615],
  ];
  assert.equal(pointInRing(136.662, 36.562, parkRing), true);
  assert.equal(pointInRing(136.670, 36.570, parkRing), false);

  const scenery = extractParkSceneryFromVectorTiles({
    parkRings: [parkRing],
    waterRings: [pondRing],
    buildingCenters: [{ lat: 36.5632, lng: 136.6632, radius: 18 }],
  });

  assert.ok(scenery.broadleafTrees.length + scenery.conifers.length >= 25, '公園應自動佈滿立體闊葉與松杉樹群');
  assert.ok(scenery.lanterns.length >= 2, '水池岸邊與庭園應自動點綴日式石燈籠');
  assert.ok(scenery.rocks.length + scenery.shrubs.length >= 4, '公園應自動配置庭石與灌木造景');

  for (const t of [...scenery.broadleafTrees, ...scenery.conifers]) {
    assert.equal(pointInRing(t.lng, t.lat, pondRing), false, '樹木不應長在池塘水面上');
  }
});

test('scenery3d places roadside streetlamps and auto-generates semantic kits for uncurated POIs', () => {
  const lamps = extractRoadStreetlampsFromVectorTiles([
    [
      [136.658, 36.560],
      [136.662, 36.560],
    ],
  ]);
  assert.ok(lamps.length >= 4, '主要道路應沿線配置 3D 街燈');

  const autoPois = extractSemanticPoisFromVectorTiles(
    [
      {
        geometry: { type: 'Point', coordinates: [136.6602, 36.5603] },
        properties: { 'name:ja': '石浦神社', class: 'place_of_worship' },
      },
      {
        geometry: { type: 'Point', coordinates: [136.6635, 36.5628] },
        properties: { 'name:ja': '夕顔亭', class: 'historic' },
      },
      {
        geometry: { type: 'Point', coordinates: [136.6634, 36.5608] },
        properties: { 'name:ja': '金澤神社', class: 'place_of_worship' },
      },
    ],
    [{ lat: 36.5608, lng: 136.6634, name: '金澤神社' }]
  );

  assert.equal(autoPois.length, 2, '已手雕的金澤神社應被去重，僅自動補齊石浦神社與夕顔亭');
  assert.equal(autoPois[0].kind, 'shrine');
  assert.equal(autoPois[1].kind, 'garden_pavilion');
});

import { classifyVoxelBuildingStyle } from '../src/map/map3d/voxelCity3d.js';

test('buildSemantic3DStyle styles paved asphalt roads and removes white dashes from park footpaths', () => {
  const mockStyle = {
    version: 8,
    sources: { openmaptiles: { type: 'vector' } },
    layers: [
      { id: 'road_primary', type: 'line', source: 'openmaptiles', 'source-layer': 'transportation', paint: {} },
      {
        id: 'road_path_pedestrian',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        paint: { 'line-color': '#ffffff', 'line-dasharray': [2, 2] },
      },
    ],
  };
  const day = buildSemantic3DStyle(mockStyle, { dark: false });
  const primary = day.layers.find((l) => l.id === 'road_primary');
  const footpath = day.layers.find((l) => l.id === 'road_path_pedestrian');
  assert.equal(primary.paint['line-color'], '#606975');
  assert.equal(footpath.paint['line-color'], '#D6C39E');
  assert.equal(footpath.paint['line-dasharray'], undefined, '公園步道不應殘留雜亂白虛線');
});

test('classifyVoxelBuildingStyle picks realistic architectural facade palettes', () => {
  assert.equal(classifyVoxelBuildingStyle({ colour: 'red brick', height: 10, lat: 36.56, lng: 136.66 }), 'brick');
  assert.equal(classifyVoxelBuildingStyle({ colour: 'slate blue', height: 18, lat: 36.56, lng: 136.66 }), 'slate');
  const lowStyle = classifyVoxelBuildingStyle({ height: 7, widthMeters: 9, lat: 36.561, lng: 136.662 });
  assert.ok(['wood', 'cream', 'brick', 'slate'].includes(lowStyle));
});
