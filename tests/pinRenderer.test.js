import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  applySelectedEntryToGroup,
  buildChildSpotMarkerHtml,
  buildPinMarkerHtml,
  clearSelectedColocatedPinEntries,
  computeDefaultChildOffsets,
  groupColocatedVisiblePins,
} from '../src/map/pinRenderer.js';
import { normalizeState } from '../src/state/store.js';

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
  assert.equal((sixHtml.match(/data-pin-day-id="/g) || []).length, 6);
  assert.equal((sixHtml.match(/pin-visit-badge-active/g) || []).length, 1);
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

test('computeDefaultChildOffsets fans 3 child spots cleanly in a balanced crown with diminishing stagger', () => {
  const three = computeDefaultChildOffsets(3);
  assert.equal(three.length, 3);
  assert.ok(three[0].dx < 0 && three[1].dx === 0 && three[2].dx > 0, '3 children should fan left, center, right');
  assert.ok(three.every((o) => o.dy < -60), 'all 3 children should sit cleanly above parent label');
  const gap1 = three[1].delayMs - three[0].delayMs;
  const gap2 = three[2].delayMs - three[1].delayMs;
  assert.ok(gap1 > 0 && gap2 > 0 && gap2 <= gap1, 'stagger should be positive and diminishing');

  const seven = computeDefaultChildOffsets(7);
  assert.equal(seven.length, 7);
  assert.ok(seven.every((o) => o.delayMs <= 145), 'stagger delays must stay within UI responsiveness budget');
});

test('mother pin aggregates childSpots, renders mother badge and unlock action bar with full-image trigger', () => {
  const parkDay = makeDay('day-1', 'Day 1', '#4F6F57', [
    makePin('p-park', '大安森林公園', 25.0297, 121.5356, {
      image: { type: 'preset', value: 'lake' },
      childSpots: [
        { id: 'c1', name: '生態水池', notes: '白鷺鷥與落羽松', image: { type: 'preset', value: 'lake' } },
        { id: 'c2', name: '兒童遊樂區', notes: '大型溜滑梯', image: null },
        {
          id: 'c3',
          name: '觀景台<北側>',
          notes: '',
          image: { type: 'preset', value: 'observatory' },
          customPosition: true,
          lat: 25.0312,
          lng: 121.5364,
        },
      ],
    }),
  ]);

  const [group] = groupColocatedVisiblePins([parkDay], 'day-1');
  assert.equal(group.hasChildren, true);
  assert.equal(group.childEntries.length, 3);

  const lockedHtml = buildPinMarkerHtml(group, { unlocked: false });
  assert.match(lockedHtml, /pin-is-mother/);
  assert.match(lockedHtml, /pin-mother-badge[\s\S]*3/);
  assert.doesNotMatch(lockedHtml, /pin-unlocked/);

  const unlockedHtml = buildPinMarkerHtml(group, { unlocked: true, justUnlocked: true });
  assert.match(unlockedHtml, /pin-unlocked/);
  assert.match(unlockedHtml, /pin-just-unlocked/);
  assert.match(unlockedHtml, /btn-pin-edit/);
  assert.match(unlockedHtml, /btn-pin-view-image/);
  assert.match(unlockedHtml, /btn-pin-collapse/);

  const childHtml = buildChildSpotMarkerHtml(group.childEntries[2], { delayMs: 60, fromX: -12, fromY: 16 });
  assert.match(childHtml, /觀景台&lt;北側&gt;/, 'child spot name must be HTML-escaped');
  assert.match(childHtml, /btn-child-view-image/);
  assert.match(childHtml, /📍 自訂位置/);
});

test('normalizeState sanitizes and persists pin.childSpots with custom coordinates and safe images', () => {
  const tinyUpload = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';
  const normalized = normalizeState({
    activeDayId: 'd1',
    days: [
      {
        id: 'd1',
        name: 'Day 1',
        color: '#9A7B5C',
        visible: true,
        pins: [
          {
            id: 'p1',
            name: '大安森林公園',
            lat: 25.0297,
            lng: 121.5356,
            childSpots: [
              { id: 'c1', name: '  生態水池  ', notes: '水鳥區', image: { type: 'upload', value: tinyUpload } },
              {
                id: 'c2',
                name: '兒童遊戲區',
                notes: '',
                image: { type: 'url', value: 'javascript:alert(1)' },
                customPosition: true,
                lat: 25.031,
                lng: 121.536,
              },
              { id: 'c3', name: '   ' }, // empty name filtered out
            ],
          },
        ],
      },
    ],
  });

  const children = normalized.days[0].pins[0].childSpots;
  assert.equal(children.length, 2);
  assert.equal(children[0].name, '生態水池');
  assert.deepEqual(children[0].image, { type: 'upload', value: tinyUpload });
  assert.equal(children[0].customPosition, undefined);

  assert.equal(children[1].name, '兒童遊戲區');
  assert.equal(children[1].image, null, 'unsafe javascript: image URL must be stripped');
  assert.equal(children[1].customPosition, true);
  assert.equal(children[1].lat, 25.031);
  assert.equal(children[1].lng, 121.536);
});

test('applySelectedEntryToGroup switches co-located pin node color, image, title, active badge, and childSpots', () => {
  clearSelectedColocatedPinEntries();
  const day1 = makeDay('day-1', 'Day 1 · 抵達', '#9A7B5C', [
    makePin('p1', '金澤站（寄放行李）', 36.578, 136.648, {
      image: { type: 'preset', value: 'station' },
      childSpots: [{ id: 'c-lockers', name: '置物櫃區', notes: '' }],
    }),
    makePin('p2', '金澤站（吃拉麵）', 36.57801, 136.64801, {
      image: { type: 'preset', value: 'ramen' },
      childSpots: [],
    }),
  ]);
  const day2 = makeDay('day-2', 'Day 2 · 搭車', '#4F6F57', [
    makePin('p3', '金澤站（東口搭巴士）', 36.578, 136.648, {
      image: null,
      childSpots: [
        { id: 'c-bus1', name: '7號乘車處', notes: '' },
        { id: 'c-coffee', name: '站前咖啡', notes: '' },
      ],
    }),
  ]);

  const [group] = groupColocatedVisiblePins([day1, day2], 'day-1');
  assert.equal(group.entries.length, 3);
  assert.equal(group.primary.pin.id, 'p1');
  assert.equal(group.primaryColor, '#9A7B5C');
  assert.deepEqual(group.displayImage, { type: 'preset', value: 'station' });
  assert.equal(group.childEntries.length, 1);

  // 切換至同一天第 2 站（不同圖片、無子景點）
  applySelectedEntryToGroup(group, group.entries[1]);
  assert.equal(group.primary.pin.id, 'p2');
  assert.deepEqual(group.displayImage, { type: 'preset', value: 'ramen' });
  assert.equal(group.childEntries.length, 0);
  const htmlP2 = buildPinMarkerHtml(group, { unlocked: true, switched: true });
  assert.match(htmlP2, /pin-switched-node/);
  assert.match(htmlP2, /金澤站（吃拉麵）/);
  assert.match(htmlP2, /data-pin-id="p2"[\s\S]*aria-pressed="true"[\s\S]*pin-visit-badge-active/);
  assert.match(htmlP2, /Day 1 #2/);

  // 切換至不同天 Day 2 第 1 站（綠框、保留群組拍立得底圖、切換為 Day 2 專屬 2 個子景點）
  applySelectedEntryToGroup(group, group.entries[2]);
  assert.equal(group.primary.pin.id, 'p3');
  assert.equal(group.primaryColor, '#4F6F57');
  assert.deepEqual(group.displayImage, { type: 'preset', value: 'station' });
  assert.equal(group.childEntries.length, 2);
  const htmlP3 = buildPinMarkerHtml(group, { unlocked: true });
  assert.match(htmlP3, /金澤站（東口搭巴士）/);
  assert.match(htmlP3, /border: 3px solid #4F6F57;/);
  assert.match(htmlP3, /data-pin-id="p3"[\s\S]*aria-pressed="true"[\s\S]*pin-visit-badge-active/);
  assert.match(htmlP3, /Day 2 #1/);
  assert.match(htmlP3, /pin-mother-badge[\s\S]*2/);
});

test('mapInteractionGuard blocks delayed Google Maps surface clicks from pin taps while allowing far intentional map clicks', async () => {
  const {
    clearOverlayTapGuard,
    isInteractiveMapTarget,
    isPinHitTarget,
    recordOverlayTap,
    shouldBlockMapSurfaceClick,
  } = await import('../src/map/mapInteractionGuard.js');

  const makeMockNode = (matchedSelectors = []) => ({
    closest(selectorList) {
      const parts = selectorList.split(',').map((s) => s.trim());
      return parts.some((sel) => matchedSelectors.includes(sel)) ? {} : null;
    },
  });

  // 僅可見圖標／編號圈／解鎖操作鈕屬於標點點擊區，外框與寬名稱標籤絕不命中
  assert.equal(isPinHitTarget(makeMockNode(['.pin-bubble-frame'])), true);
  assert.equal(isPinHitTarget(makeMockNode(['.pin-visit-badge'])), true);
  assert.equal(isPinHitTarget(makeMockNode(['.pin-unlock-bar'])), true);
  assert.equal(isPinHitTarget(makeMockNode(['.pin-image-zoom-corner'])), true);
  assert.equal(isPinHitTarget(makeMockNode(['.pin-name-label'])), false);
  assert.equal(isPinHitTarget(makeMockNode(['.pin-marker-wrap'])), false);
  assert.equal(isPinHitTarget(makeMockNode(['.custom-pin-icon'])), false);

  assert.equal(isInteractiveMapTarget(makeMockNode(['.route-pill-marker'])), true);
  assert.equal(isInteractiveMapTarget(makeMockNode(['.child-spot-card'])), true);
  assert.equal(isInteractiveMapTarget(makeMockNode(['.pin-name-label'])), false);

  clearOverlayTapGuard();
  assert.equal(shouldBlockMapSurfaceClick({ now: 1000 }), false);

  // 模擬點擊標點圖標於 (410, 305)，320ms 後 Google Maps 延遲補發同一位置的底圖 POI / 地圖點擊
  recordOverlayTap(410, 305, 1000);
  assert.equal(
    shouldBlockMapSurfaceClick({ domEvent: { clientX: 414, clientY: 309 }, now: 1320 }),
    true,
    'delayed synthetic Google Maps click near tapped pin must be blocked'
  );
  // 若合成事件未提供座標，於保護視窗內亦須阻擋
  assert.equal(
    shouldBlockMapSurfaceClick({ domEvent: null, now: 1360 }),
    true,
    'delayed click without coordinates within guard window must be blocked'
  );
  // 若使用者於 220ms 後主動點擊遠處空白地圖（距離 > 48px），應立即允許收合鎖定
  assert.equal(
    shouldBlockMapSurfaceClick({ domEvent: { clientX: 620, clientY: 480 }, now: 1220 }),
    false,
    'intentional tap far away from previous pin tap should pass through'
  );
  // 超過保護視窗（>= 520ms）後即便是同區域也不阻擋
  assert.equal(
    shouldBlockMapSurfaceClick({ domEvent: { clientX: 410, clientY: 305 }, now: 1600 }),
    false
  );
  // 若 domEvent.target 本身就在互動覆蓋物上，無論時間多久都阻擋
  assert.equal(
    shouldBlockMapSurfaceClick({ domEvent: { target: makeMockNode(['.pin-bubble-frame']) }, now: 5000 }),
    true
  );

  clearOverlayTapGuard();
});

test('pin hit-area, zero-size Google HTML overlays, POI ev.stop(), and non-clickable route polylines are enforced', () => {
  const day = makeDay('day-1', 'Day 1', '#9A7B5C', [
    makePin('p1', '精文館書店 豊橋本店', 34.764, 137.386, { image: { type: 'preset', value: 'shop' } }),
    makePin('p2', '精文館店內', 34.76401, 137.38601, { image: { type: 'preset', value: 'shop' } }),
  ]);
  const [group] = groupColocatedVisiblePins([day], 'day-1');
  const html = buildPinMarkerHtml(group);

  assert.doesNotMatch(html, /pin-marker-wrap[^"]*cursor-pointer/, 'outer pin-marker-wrap should not claim cursor-pointer');
  assert.match(html, /pin-bubble-frame[^"]*cursor-pointer/, 'visible icon frame should be clickable');
  assert.match(html, /pin-name-label[^"]*pointer-events-none/, 'wide name label must be pointer-events-none');
  assert.match(html, /pin-pointer-tip[^"]*pointer-events-none/, 'pointer triangle must be pointer-events-none');

  const css = readFileSync(resolve(process.cwd(), 'styles/main.css'), 'utf8');
  assert.match(css, /\.custom-pin-icon,\s*\.route-label-icon,\s*\.child-spot-marker,\s*\.basemap-poi-overlay\s*\{[^}]*pointer-events:\s*none\s*!important;/);
  assert.match(css, /\.pin-marker-wrap\s*\{[^}]*pointer-events:\s*none;/);
  assert.match(css, /\.pin-bubble-frame,\s*\.pin-visit-badge\s*\{[^}]*pointer-events:\s*auto;/);

  const googleEngineSrc = readFileSync(resolve(process.cwd(), 'src/map/googleEngine.js'), 'utf8');
  assert.match(googleEngineSrc, /div\.style\.width\s*=\s*'0px';[\s\S]*div\.style\.height\s*=\s*'0px';[\s\S]*div\.style\.pointerEvents\s*=\s*'none';/);
  assert.match(googleEngineSrc, /basemap-poi-card w-max pointer-events-auto/);

  const mapInitSrc = readFileSync(resolve(process.cwd(), 'src/map/mapInit.js'), 'utf8');
  assert.match(mapInitSrc, /attachOverlayTapCaptureGuard\(mapDiv\)/);
  assert.match(mapInitSrc, /shouldBlockMapSurfaceClick\([\s\S]*if \(ev\?\.placeId && typeof ev\.stop === 'function'\)\s*\{\s*ev\.stop\(\);/);

  const routeSrc = readFileSync(resolve(process.cwd(), 'src/map/routeRenderer.js'), 'utf8');
  assert.match(routeSrc, /clickable:\s*false,/);
  assert.doesNotMatch(routeSrc, /line\.addListener\('click'/);
  assert.doesNotMatch(routeSrc, /line\.on\('click'/);
  assert.match(routeSrc, /route-pill-marker w-max pointer-events-auto/);
});

