import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildPinMarkerHtml, groupColocatedVisiblePins } from '../src/map/pinRenderer.js';

function makeDay(id, name, color, pins, visible = true) {
  return { id, name, color, visible, pins };
}

function makePin(id, name, lat, lng, extra = {}) {
  return { id, name, lat, lng, ...extra };
}

test('groupColocatedVisiblePins merges repeated visits on the same day in pinIndex order', () => {
  const day1 = makeDay('day-1', 'Day 1', '#9A7B5C', [
    makePin('p1', '金澤站', 36.57808, 136.64782),
    makePin('p2', '近江町市場', 36.5718, 136.6566),
    makePin('p3', '金澤站', 36.5781, 136.64784), // ~3m away
  ]);

  const groups = groupColocatedVisiblePins([day1], 'day-1');
  assert.equal(groups.length, 2);

  const stationGroup = groups.find((g) => g.entries.length === 2);
  assert.ok(stationGroup, 'repeated station visits should be grouped');
  assert.deepEqual(
    stationGroup.entries.map((e) => e.pinIndex + 1),
    [1, 3]
  );
  assert.deepEqual(
    stationGroup.entries.map((e) => e.color),
    ['#9A7B5C', '#9A7B5C']
  );

  const marketGroup = groups.find((g) => g.entries.length === 1);
  assert.ok(marketGroup, 'distinct distant pin should remain separate');
  assert.equal(marketGroup.primary.pin.id, 'p2');
});

test('groupColocatedVisiblePins merges cross-day co-located pins with distinct day colors and ignores hidden days', () => {
  const day1 = makeDay('day-1', 'Day 1', '#9A7B5C', [
    makePin('p1', 'MYSTAYS 飯店', 36.576, 136.646, {
      image: { type: 'preset', value: 'hotel' },
    }),
  ]);
  const day2 = makeDay('day-2', 'Day 2', '#4F6F57', [
    makePin('p2', '兼六園', 36.5621, 136.6626),
    makePin('p3', 'MYSTAYS 飯店', 36.57605, 136.64602), // ~6m away, no image on day 2
  ]);
  const day3Hidden = makeDay(
    'day-3',
    'Day 3',
    '#6B5B95',
    [makePin('p4', 'MYSTAYS 飯店', 36.576, 136.646)],
    false
  );

  const groups = groupColocatedVisiblePins([day1, day2, day3Hidden], 'day-2');
  assert.equal(groups.length, 2);

  const hotelGroup = groups.find((g) => g.entries.length === 2);
  assert.ok(hotelGroup, 'Day 1 and Day 2 hotel pins should merge, excluding hidden Day 3');
  assert.deepEqual(
    hotelGroup.entries.map((e) => ({ dayId: e.day.id, stop: e.pinIndex + 1, color: e.color })),
    [
      { dayId: 'day-1', stop: 1, color: '#9A7B5C' },
      { dayId: 'day-2', stop: 2, color: '#4F6F57' },
    ]
  );
  assert.equal(hotelGroup.primary.day.id, 'day-2', 'primary entry should prefer active day');
  assert.equal(hotelGroup.primaryColor, '#4F6F57');
  assert.deepEqual(
    hotelGroup.displayImage,
    { type: 'preset', value: 'hotel' },
    'displayImage should fall back to non-active member image when active entry has none'
  );
});

test('groupColocatedVisiblePins matches same placeId within 120m and same normalized name within 45m', () => {
  const day1 = makeDay('day-1', 'Day 1', '#9A7B5C', [
    makePin('p1', '金澤車站（東口）', 36.578, 136.648, { placeId: 'ChIJ_KANAZAWA' }),
    makePin('p2', '東茶屋街', 36.5724, 136.6665),
  ]);
  const day2 = makeDay('day-2', 'Day 2', '#C27D48', [
    // ~78m away with same placeId -> should merge
    makePin('p3', 'JR 金澤站', 36.5787, 136.648, { placeId: 'ChIJ_KANAZAWA' }),
    // ~33m away with same normalized name -> should merge
    makePin('p4', '東 茶 屋 街', 36.5727, 136.6665),
    // ~80m away with same name but no shared placeId -> should stay separate
    makePin('p5', '東茶屋街', 36.57315, 136.6665),
  ]);

  const groups = groupColocatedVisiblePins([day1, day2], 'day-1');
  assert.equal(groups.length, 3);

  const stationGroup = groups.find((g) => g.entries.some((e) => e.pin.id === 'p1'));
  assert.deepEqual(
    stationGroup.entries.map((e) => e.pin.id),
    ['p1', 'p3']
  );

  const chayaGroup = groups.find((g) => g.entries.some((e) => e.pin.id === 'p2'));
  assert.deepEqual(
    chayaGroup.entries.map((e) => e.pin.id),
    ['p2', 'p4']
  );

  const farGroup = groups.find((g) => g.entries.some((e) => e.pin.id === 'p5'));
  assert.equal(farGroup.entries.length, 1);
});

test('buildPinMarkerHtml renders side-by-side day-colored circle buttons for multi-visit groups (with and without image)', () => {
  const day1 = makeDay('day-1', 'Day 1', '#9A7B5C', [
    makePin('p1', '金澤站', 36.578, 136.648, { image: { type: 'preset', value: 'station' } }),
    makePin('p2', '無圖重複點', 36.565, 136.655),
  ]);
  const day2 = makeDay('day-2', 'Day 2', '#4F6F57', [
    makePin('p3', '金澤站', 36.578, 136.648),
    makePin('p4', '無圖重複點', 36.565, 136.655),
  ]);

  const groups = groupColocatedVisiblePins([day1, day2], 'day-1');
  const imgGroup = groups.find((g) => g.primary.pin.name === '金澤站');
  const noImgGroup = groups.find((g) => g.primary.pin.name === '無圖重複點');

  const imgHtml = buildPinMarkerHtml(imgGroup);
  assert.match(imgHtml, /pin-marker-wrap w-max/);
  assert.match(imgHtml, /pin-badge-row[^>]*flex-nowrap/);
  assert.match(imgHtml, /data-pin-day-id="day-1"[\s\S]*data-pin-id="p1"[\s\S]*background:#9A7B5C;/);
  assert.match(imgHtml, /data-pin-day-id="day-2"[\s\S]*data-pin-id="p3"[\s\S]*background:#4F6F57;/);

  const noImgHtml = buildPinMarkerHtml(noImgGroup);
  assert.match(noImgHtml, /pin-marker-wrap w-max/);
  assert.match(noImgHtml, /pin-badge-row[^>]*rounded-full/);
  assert.match(noImgHtml, /data-pin-day-id="day-1"[\s\S]*data-pin-id="p2"[\s\S]*background:#9A7B5C;/);
  assert.match(noImgHtml, /data-pin-day-id="day-2"[\s\S]*data-pin-id="p4"[\s\S]*background:#4F6F57;/);
});

test('buildPinMarkerHtml renders clean single-visit marker and wraps safely when 6+ visits share a spot', () => {
  const singleDay = makeDay('day-1', 'Day 1', '#9A7B5C', [makePin('p1', '單次<景點>', 36.57, 136.65)]);
  const [singleGroup] = groupColocatedVisiblePins([singleDay], 'day-1');
  const singleHtml = buildPinMarkerHtml(singleGroup);

  assert.doesNotMatch(singleHtml, /pin-badge-row/);
  assert.doesNotMatch(singleHtml, /pin-visit-badge/);
  assert.match(singleHtml, /單次&lt;景點&gt;/, 'pin name should be HTML-escaped');

  const sixDays = Array.from({ length: 6 }, (_, i) =>
    makeDay(`d-${i + 1}`, `Day ${i + 1}`, `#${String(i + 3).repeat(6)}`, [
      makePin(`p-${i + 1}`, '連住飯店', 36.57, 136.65),
    ])
  );
  const [sixGroup] = groupColocatedVisiblePins(sixDays, 'd-1');
  const sixHtml = buildPinMarkerHtml(sixGroup);
  assert.match(sixHtml, /pin-badge-row[^>]*flex-wrap[^>]*rounded-2xl/);
  assert.equal((sixHtml.match(/pin-visit-badge/g) || []).length, 6);
});

test('leftPanel places reorder drag-handle on the far right and disables mobile touch drag on card body', () => {
  const src = readFileSync(resolve(process.cwd(), 'src/ui/leftPanel.js'), 'utf8');
  const deleteIdx = src.indexOf('btn-card-delete');
  const handleIdx = src.lastIndexOf('class="drag-handle');
  assert.ok(deleteIdx > 0 && handleIdx > deleteIdx, '.drag-handle should render on the far right after quick actions');
  assert.match(
    src,
    /const canDragFromHere = startedOnHandle \|\| e\.pointerType === 'mouse';/,
    'touch drag on mobile must only initiate from .drag-handle'
  );
});
