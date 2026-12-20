function haversineMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

function computePointsDiameterMeters(points) {
  let maxDist = 0;
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      const d = haversineMeters(points[i].lat, points[i].lng, points[j].lat, points[j].lng);
      if (d > maxDist) maxDist = d;
    }
  }
  return maxDist;
}

function clusterDistinctNodes(nodes, epsMeters) {
  const n = nodes.length;
  const visited = new Array(n).fill(false);
  const clusters = [];

  for (let i = 0; i < n; i++) {
    if (visited[i]) continue;
    visited[i] = true;
    const queue = [i];
    const members = [];

    while (queue.length > 0) {
      const curr = queue.shift();
      members.push(nodes[curr]);
      for (let j = 0; j < n; j++) {
        if (visited[j]) continue;
        const d = haversineMeters(nodes[curr].lat, nodes[curr].lng, nodes[j].lat, nodes[j].lng);
        if (d <= epsMeters) {
          visited[j] = true;
          queue.push(j);
        }
      }
    }

    clusters.push(members);
  }

  return clusters;
}

function buildClusterSummary(memberNodes) {
  const pins = memberNodes.flatMap((m) => m.pins);
  const points = pins.map((p) => [p.lat, p.lng]);
  const latAvg = memberNodes.reduce((s, m) => s + m.lat, 0) / memberNodes.length;
  const lngAvg = memberNodes.reduce((s, m) => s + m.lng, 0) / memberNodes.length;
  const diameterMeters = Math.round(computePointsDiameterMeters(memberNodes));
  const earliestIdx = memberNodes.reduce((min, m) => Math.min(min, m.earliestIdx), Infinity);
  const anchorName = memberNodes[0]?.pins?.[0]?.name || '景點區';

  return {
    pins,
    points,
    distinctCount: memberNodes.length,
    totalPinCount: pins.length,
    center: { lat: latAvg, lng: lngAvg },
    diameterMeters,
    earliestIdx,
    anchorName,
  };
}

/**
 * 偵測並排序行程標點中的「局部密集區域」，解決單日跨度過大（例：機場＋市區、跨縣市移動）時
 * 鎖定整天導致市區密集標點全部擠在一起的問題。
 *
 * 回傳依「標點數多 → 分布較緊湊 → 行程順序較早」排序後的密集區清單。
 */
export function findDensePinClusters(rawPins) {
  const validPins = (rawPins || [])
    .map((pin, idx) => ({
      pin,
      idx,
      lat: Number(pin?.lat),
      lng: Number(pin?.lng),
    }))
    .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));

  if (validPins.length === 0) return [];

  // 先將幾乎重疊（<= 25m）的同地點標點合併成空間節點，避免單一重複點誤判為跨街區密集區
  const distinctNodes = [];
  for (const item of validPins) {
    const existing = distinctNodes.find(
      (node) => haversineMeters(node.lat, node.lng, item.lat, item.lng) <= 25
    );
    if (existing) {
      existing.pins.push(item.pin);
      existing.earliestIdx = Math.min(existing.earliestIdx, item.idx);
    } else {
      distinctNodes.push({
        lat: item.lat,
        lng: item.lng,
        pins: [item.pin],
        earliestIdx: item.idx,
      });
    }
  }

  if (distinctNodes.length === 1) {
    return [buildClusterSummary(distinctNodes)];
  }

  const totalDiameter = computePointsDiameterMeters(distinctNodes);
  // 依跨度自適應設定密集半徑：大跨度（機場/跨城）上限 4.5km，市區中跨度取 18%，最小 500m；極近區域則做更細微拆群
  const primaryEps =
    totalDiameter <= 800
      ? Math.max(120, Math.min(350, totalDiameter * 0.28))
      : Math.max(500, Math.min(4500, totalDiameter * 0.18));

  let rawClusters = clusterDistinctNodes(distinctNodes, primaryEps);
  let multiNodeClusters = rawClusters.filter((c) => c.length >= 2);

  // 若所有點都落在單一群組內（例如整天 5 點都在 3km 內），嘗試以更緊密半徑找出核心密集商圈
  if (multiNodeClusters.length === 1 && multiNodeClusters[0].length === distinctNodes.length && distinctNodes.length >= 3) {
    const tightEps = Math.max(150, Math.min(750, totalDiameter * 0.24));
    const subClusters = clusterDistinctNodes(distinctNodes, tightEps).filter((c) => c.length >= 2);
    if (subClusters.length >= 1 && subClusters.some((c) => c.length < distinctNodes.length)) {
      multiNodeClusters = subClusters;
    }
  }

  // 若每個點都相距極遠（無任何 >= 2 點落在 primaryEps 內），挑出最近相鄰的一組或改以重複造訪點優先
  if (multiNodeClusters.length === 0) {
    let bestPair = null;
    let bestDist = Infinity;
    for (let i = 0; i < distinctNodes.length; i++) {
      for (let j = i + 1; j < distinctNodes.length; j++) {
        const d = haversineMeters(
          distinctNodes[i].lat,
          distinctNodes[i].lng,
          distinctNodes[j].lat,
          distinctNodes[j].lng
        );
        if (d < bestDist) {
          bestDist = d;
          bestPair = [distinctNodes[i], distinctNodes[j]];
        }
      }
    }
    if (bestPair && bestDist < totalDiameter * 0.65) {
      multiNodeClusters = [bestPair];
    } else {
      // 每個地點都很分散時，回傳各單點依造訪次數排序，讓使用者可逐點局部放大
      return distinctNodes
        .map((node) => buildClusterSummary([node]))
        .sort((a, b) => b.totalPinCount - a.totalPinCount || a.earliestIdx - b.earliestIdx);
    }
  }

  return multiNodeClusters
    .map(buildClusterSummary)
    .sort(
      (a, b) =>
        b.totalPinCount - a.totalPinCount ||
        b.distinctCount - a.distinctCount ||
        a.diameterMeters - b.diameterMeters ||
        a.earliestIdx - b.earliestIdx
    );
}
