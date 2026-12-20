import test from 'node:test';
import assert from 'node:assert/strict';
import { findDensePinClusters } from '../src/utils/clusterZoom.js';

function pin(id, name, lat, lng) {
  return { id, name, lat, lng };
}

test('findDensePinClusters isolates downtown dense cluster from distant airport outlier', () => {
  const dayPins = [
    pin('p1', '成田機場', 35.772, 140.3929), // ~60km east of Tokyo
    pin('p2', '淺草寺', 35.7148, 139.7967),
    pin('p3', '仲見世通', 35.7122, 139.7965),
    pin('p4', '淺草今半', 35.7136, 139.7918),
    pin('p5', '晴空塔', 35.7101, 139.8107),
  ];

  const clusters = findDensePinClusters(dayPins);
  assert.equal(clusters.length, 1);
  assert.equal(clusters[0].totalPinCount, 4);
  assert.equal(clusters[0].distinctCount, 4);
  assert.ok(!clusters[0].pins.some((p) => p.id === 'p1'), 'distant airport outlier must be excluded');
});

test('findDensePinClusters ranks multiple dense intercity clusters by pin count descending', () => {
  const intercityPins = [
    // Tokyo cluster (3 pins)
    pin('t1', '東京站', 35.6812, 139.7671),
    pin('t2', '皇居', 35.6852, 139.7528),
    pin('t3', '銀座', 35.6717, 139.7649),
    // Kyoto cluster (4 pins)
    pin('k1', '京都站', 34.9858, 135.7588),
    pin('k2', '清水寺', 34.9949, 135.785),
    pin('k3', '二年坂', 34.9977, 135.7808),
    pin('k4', '八坂神社', 35.0037, 135.7785),
  ];

  const clusters = findDensePinClusters(intercityPins);
  assert.equal(clusters.length, 2);
  assert.equal(clusters[0].totalPinCount, 4, 'larger Kyoto cluster should rank first');
  assert.equal(clusters[1].totalPinCount, 3, 'Tokyo cluster should rank second');
});

test('findDensePinClusters drills into tight street pocket when all pins fall inside one city district', () => {
  const cityPins = [
    // Tight 200m pocket (3 pins)
    pin('a1', '一蘭拉麵', 35.6612, 139.7005),
    pin('a2', '澀谷十字路口', 35.6595, 139.7004),
    pin('a3', 'SHIBUYA SKY', 35.6584, 139.7022),
    // Further away (~2.2km)
    pin('b1', '代代木公園北側', 35.6752, 139.6949),
  ];

  const clusters = findDensePinClusters(cityPins);
  assert.ok(clusters.length >= 1);
  assert.equal(clusters[0].totalPinCount, 3);
  assert.ok(clusters[0].pins.every((p) => p.id.startsWith('a')));
});

test('findDensePinClusters handles empty, single-pin, and co-located repeat pins gracefully', () => {
  assert.deepEqual(findDensePinClusters([]), []);

  const repeatedSingle = [
    pin('h1', '飯店早出', 36.576, 136.646),
    pin('h2', '飯店晚歸', 36.57602, 136.64601),
  ];
  const clusters = findDensePinClusters(repeatedSingle);
  assert.equal(clusters.length, 1);
  assert.equal(clusters[0].distinctCount, 1);
  assert.equal(clusters[0].totalPinCount, 2);
});
