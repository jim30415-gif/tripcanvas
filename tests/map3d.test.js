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

  assert.equal(parkLayer.paint['fill-color'], '#88C97B');
  assert.equal(waterLayer.paint['fill-color'], '#4EA8EB');
  assert.ok(b3dLayer, '應自動補齊 building-3d 立體擠出圖層');
  assert.deepEqual(b3dLayer.paint['fill-extrusion-color'][0], 'coalesce');
  assert.deepEqual(b3dLayer.paint['fill-extrusion-color'][1], ['get', 'colour']);
  assert.ok(JSON.stringify(b3dLayer.filter).includes('9001'));

  const nightStyle = buildSemantic3DStyle(mockLibertyStyle, { dark: true });
  assert.equal(nightStyle.layers.find((l) => l.id === 'park').paint['fill-color'], '#1E6346');
  assert.equal(nightStyle.layers.find((l) => l.id === 'water').paint['fill-color'], '#154E8A');

  const offline = createOfflineFallback3DStyle({ dark: true });
  assert.equal(offline.version, 8);
  assert.equal(offline.layers[0].type, 'background');
});

test('2D <-> MapLibre zoom conversion stays consistent', () => {
  assert.equal(toMapLibreZoom(16), 15);
  assert.equal(to2dZoom(15), 16);
  assert.equal(toMapLibreZoom(2), 2);
});

test('computeAerialArcSpec produces elevated sky apex and accurate origin->destination unit tangent', () => {
  const spec = computeAerialArcSpec({ x: 0, y: 0, z: 0 }, { x: 400, y: 0, z: 300 });
  assert.equal(spec.horizontalDist, 500);
  assert.ok(spec.apexHeightMeters > spec.startHeightMeters + 50, '空中弧線頂點需明顯高於兩端浮空標點');
  assert.ok(Math.abs(spec.directionUnit.x - 0.8) < 1e-6);
  assert.ok(Math.abs(spec.directionUnit.z - 0.6) < 1e-6);
});
