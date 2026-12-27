import * as THREE from 'three';
import {
  buildHistoricRoofOverlay,
  buildParkSceneryInstancedGroup,
  buildSemanticFeatureMesh,
  buildTreesInstancedGroup,
} from './builders3d.js';
import { buildVoxelCityBuildingsGroup } from './voxelCity3d.js';

/**
 * 計算空中 3D 弧線的幾何規格（純函式，方便單元測試與精確計算航線頂點高度與方向切線）
 * 座標採用 Three.js 本地公尺空間：x = 東、y = 高度（上）、z = 南
 */
export function computeAerialArcSpec(startMeters, endMeters, options = {}) {
  const dx = endMeters.x - startMeters.x;
  const dz = endMeters.z - startMeters.z;
  const horizontalDist = Math.hypot(dx, dz);

  const startY = Number.isFinite(options.startHeightMeters) ? options.startHeightMeters : 18;
  const endY = Number.isFinite(options.endHeightMeters) ? options.endHeightMeters : 18;

  // 優雅柔和的空中弧度：短距離平穩越過屋頂，長距離也不在街景上方形成遮擋巨帶
  const dynamicLift = Math.min(110, Math.max(18, horizontalDist * 0.14));

  const p0 = { x: startMeters.x, y: startY, z: startMeters.z };
  const p1 = {
    x: startMeters.x + dx * 0.28,
    y: startY + dynamicLift * 0.85,
    z: startMeters.z + dz * 0.28,
  };
  const p2 = {
    x: startMeters.x + dx * 0.72,
    y: endY + dynamicLift * 0.85,
    z: startMeters.z + dz * 0.72,
  };
  const p3 = { x: endMeters.x, y: endY, z: endMeters.z };

  const apex = {
    x: 0.125 * p0.x + 0.375 * p1.x + 0.375 * p2.x + 0.125 * p3.x,
    y: 0.125 * p0.y + 0.375 * p1.y + 0.375 * p2.y + 0.125 * p3.y,
    z: 0.125 * p0.z + 0.375 * p1.z + 0.375 * p2.z + 0.125 * p3.z,
  };

  const tanLen = Math.max(1e-6, horizontalDist);
  const directionUnit = {
    x: dx / tanLen,
    y: 0,
    z: dz / tanLen,
  };

  return {
    horizontalDist,
    startHeightMeters: startY,
    endHeightMeters: endY,
    apexHeightMeters: apex.y,
    controlPoints: [p0, p1, p2, p3],
    apex,
    directionUnit,
  };
}

function prefersReducedMotion() {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function disposeObject3D(root) {
  if (!root) return;
  root.traverse((child) => {
    if (
      child.geometry &&
      !child.geometry.userData?.sharedGeo &&
      typeof child.geometry.dispose === 'function'
    ) {
      child.geometry.dispose();
    }
    if (child.material) {
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      mats.forEach((m) => {
        // 保留共享程序化 CanvasTexture 快取，僅釋放材質本身
        if (m && typeof m.dispose === 'function') m.dispose();
      });
    }
  });
}

/**
 * 建立 MapLibre GL JS v6 CustomLayerInterface（renderingMode: '3d'）
 * 同框共享深度繪製：
 * 1) 區域精雕地標建築、四種真實橋樑（懸索吊橋／朱紅拱橋／和風木橋／現代鋼橋）與公園 3D 綠樹
 * 2) 歷史古鎮實測向量足跡自動升級屋頂（白川鄉合掌造茅草頂、古街燻瓦頂）
 * 3) 精巧發光空中 3D 拋物弧線與沿切線流動的指向箭頭動畫
 */
export function createTrip3DCustomLayer({ maplibregl, initialCenter = [139.767, 35.681], dark = false }) {
  let map = null;
  let renderer = null;
  let scene = null;
  let camera = null;
  let ambientLight = null;
  let dirLight = null;
  let fillLight = null;
  let hemiLight = null;

  let originLng = initialCenter[0];
  let originLat = initialCenter[1];
  let originMerc = maplibregl.MercatorCoordinate.fromLngLat([originLng, originLat], 0);
  let meterScale = originMerc.meterInMercatorCoordinateUnits();

  const modelTransform = new THREE.Matrix4();
  const rotX = new THREE.Matrix4().makeRotationAxis(new THREE.Vector3(1, 0, 0), Math.PI / 2);

  function rebuildOrigin(lng, lat) {
    originLng = lng;
    originLat = lat;
    originMerc = maplibregl.MercatorCoordinate.fromLngLat([originLng, originLat], 0);
    meterScale = originMerc.meterInMercatorCoordinateUnits();
    modelTransform
      .makeTranslation(originMerc.x, originMerc.y, originMerc.z)
      .scale(new THREE.Vector3(meterScale, -meterScale, meterScale))
      .multiply(rotX);
  }
  rebuildOrigin(originLng, originLat);

  function toLocalMeters(lat, lng, altMeters = 0) {
    const m = maplibregl.MercatorCoordinate.fromLngLat([lng, lat], altMeters);
    return {
      x: (m.x - originMerc.x) / meterScale,
      y: altMeters,
      z: (m.y - originMerc.y) / meterScale,
    };
  }

  let isDark = Boolean(dark);
  let landmarksGroup = null;
  let historicRoofsGroup = null;
  let voxelCityGroup = null;
  let sceneryGroup = null;
  let arcsGroup = null;
  let currentFeatures = [];
  let currentHistoricFootprints = [];
  let currentVoxelBuildings = [];
  let currentSceneryData = null;
  let currentRouteSegments = [];
  let animatedArcItems = [];
  let isDisposed = false;
  const isTouchLike =
    typeof window !== 'undefined' &&
    (window.innerWidth <= 900 || (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0));
  const startTimeMs = performance.now();

  function applyLightingTheme() {
    if (!ambientLight || !dirLight || !hemiLight || !fillLight) return;
    if (isDark) {
      ambientLight.color.set('#A5C2EB');
      ambientLight.intensity = 0.85;
      dirLight.color.set('#D8E8FF');
      dirLight.intensity = 0.95;
      fillLight.color.set('#FFC985');
      fillLight.intensity = 0.35;
      hemiLight.color.set('#7AA8E0');
      hemiLight.groundColor.set('#1C2534');
      hemiLight.intensity = 0.6;
    } else {
      ambientLight.color.set('#FFF9F0');
      ambientLight.intensity = 0.85;
      dirLight.color.set('#FFF5E0');
      dirLight.intensity = 1.22;
      fillLight.color.set('#C6E2FF');
      fillLight.intensity = 0.36;
      hemiLight.color.set('#D6ECFF');
      hemiLight.groundColor.set('#7C705C');
      hemiLight.intensity = 0.58;
    }
  }

  function disableFrustumCulling(root) {
    if (!root) return;
    root.traverse((obj) => {
      obj.frustumCulled = false;
    });
  }

  function rebuildLandmarks() {
    if (!scene) return;
    if (landmarksGroup) {
      scene.remove(landmarksGroup);
      disposeObject3D(landmarksGroup);
      landmarksGroup = null;
    }
    landmarksGroup = new THREE.Group();

    const trees = [];
    for (const feat of currentFeatures) {
      if (!feat || !Number.isFinite(feat.lat) || !Number.isFinite(feat.lng)) continue;
      if (feat.kind === 'tree') {
        trees.push(feat);
        continue;
      }
      const mesh = buildSemanticFeatureMesh(feat, toLocalMeters, isDark);
      if (mesh) {
        landmarksGroup.add(mesh);
      }
    }

    if (trees.length > 0) {
      landmarksGroup.add(buildTreesInstancedGroup(trees, toLocalMeters, isDark));
    }

    disableFrustumCulling(landmarksGroup);
    scene.add(landmarksGroup);
    map?.triggerRepaint?.();
  }

  function rebuildHistoricRoofs() {
    if (!scene) return;
    if (historicRoofsGroup) {
      scene.remove(historicRoofsGroup);
      disposeObject3D(historicRoofsGroup);
      historicRoofsGroup = null;
    }
    historicRoofsGroup = new THREE.Group();

    for (const fp of currentHistoricFootprints) {
      const roof = buildHistoricRoofOverlay(fp, toLocalMeters, isDark);
      if (roof) {
        historicRoofsGroup.add(roof);
      }
    }

    disableFrustumCulling(historicRoofsGroup);
    scene.add(historicRoofsGroup);
    map?.triggerRepaint?.();
  }

  function rebuildVoxelBuildings() {
    if (!scene) return;
    if (voxelCityGroup) {
      scene.remove(voxelCityGroup);
      disposeObject3D(voxelCityGroup);
      voxelCityGroup = null;
    }
    if (currentVoxelBuildings.length > 0) {
      voxelCityGroup = buildVoxelCityBuildingsGroup(currentVoxelBuildings, toLocalMeters, isDark);
      disableFrustumCulling(voxelCityGroup);
      scene.add(voxelCityGroup);
    }
    map?.triggerRepaint?.();
  }

  function rebuildScenery() {
    if (!scene) return;
    if (sceneryGroup) {
      scene.remove(sceneryGroup);
      disposeObject3D(sceneryGroup);
      sceneryGroup = null;
    }
    if (currentSceneryData) {
      sceneryGroup = buildParkSceneryInstancedGroup(currentSceneryData, toLocalMeters, isDark);
      disableFrustumCulling(sceneryGroup);
      scene.add(sceneryGroup);
    }
    map?.triggerRepaint?.();
  }

  function rebuildRouteArcs() {
    if (!scene) return;
    if (arcsGroup) {
      scene.remove(arcsGroup);
      disposeObject3D(arcsGroup);
      arcsGroup = null;
    }
    animatedArcItems = [];
    arcsGroup = new THREE.Group();

    const staticArrowsOnly = prefersReducedMotion() || isTouchLike;
    const upAxis = new THREE.Vector3(0, 1, 0);

    for (const seg of currentRouteSegments) {
      if (!seg?.from || !seg?.to) continue;
      const startM = toLocalMeters(seg.from.lat, seg.from.lng, 0);
      const endM = toLocalMeters(seg.to.lat, seg.to.lng, 0);
      const spec = computeAerialArcSpec(startM, endM, {
        startHeightMeters: 16,
        endHeightMeters: 16,
      });
      if (spec.horizontalDist < 4) continue;

      const curve = new THREE.CubicBezierCurve3(
        new THREE.Vector3(spec.controlPoints[0].x, spec.controlPoints[0].y, spec.controlPoints[0].z),
        new THREE.Vector3(spec.controlPoints[1].x, spec.controlPoints[1].y, spec.controlPoints[1].z),
        new THREE.Vector3(spec.controlPoints[2].x, spec.controlPoints[2].y, spec.controlPoints[2].z),
        new THREE.Vector3(spec.controlPoints[3].x, spec.controlPoints[3].y, spec.controlPoints[3].z)
      );

      const baseColor = new THREE.Color(seg.color || '#A46C49');
      if (isDark) {
        baseColor.offsetHSL(0, 0.08, 0.14);
      }
      const isActive = seg.isActive !== false;
      const arcOpacity = isActive ? 0.9 : 0.44;

      // 輕盈纖細光軌管徑（嚴格限制上限 1.2m，街景近看也不遮蔽天空與庭園）
      const tubeRadius = Math.min(1.2, Math.max(0.55, spec.horizontalDist * 0.0009)) * (isActive ? 1.0 : 0.78);

      // 1. 細膩地面投影虛跡（精簡分段數省 GPU）
      const groundPts = [];
      for (let i = 0; i <= 14; i++) {
        const pt = curve.getPointAt(i / 14);
        groundPts.push(new THREE.Vector3(pt.x, 1.0, pt.z));
      }
      const groundCurve = new THREE.CatmullRomCurve3(groundPts);
      const groundTube = new THREE.Mesh(
        new THREE.TubeGeometry(groundCurve, 16, Math.max(0.35, tubeRadius * 0.45), 5, false),
        new THREE.MeshBasicMaterial({
          color: baseColor,
          transparent: true,
          opacity: isActive ? (isDark ? 0.2 : 0.14) : 0.08,
          depthWrite: false,
        })
      );
      arcsGroup.add(groundTube);

      // 2. 空中纖細發光主弧線（MeshLambertMaterial ＋ 28x6 精簡網格，與 52x10 視覺一致但效能省 65%）
      const tubeGeo = new THREE.TubeGeometry(curve, 28, tubeRadius, 6, false);
      const tubeMat = new THREE.MeshLambertMaterial({
        color: baseColor,
        emissive: baseColor,
        emissiveIntensity: isDark ? 0.6 : 0.28,
        transparent: true,
        opacity: arcOpacity,
      });
      arcsGroup.add(new THREE.Mesh(tubeGeo, tubeMat));

      // 柔光外暈（克制精緻比例）
      const haloGeo = new THREE.TubeGeometry(curve, 20, tubeRadius * 1.32, 5, false);
      const haloMat = new THREE.MeshBasicMaterial({
        color: baseColor,
        transparent: true,
        opacity: isActive ? (isDark ? 0.13 : 0.09) : 0.04,
        depthWrite: false,
      });
      arcsGroup.add(new THREE.Mesh(haloGeo, haloMat));

      // 3. 沿切線方向前進的俐落流線箭頭
      const arrowCount = Math.min(5, Math.max(3, Math.round(spec.horizontalDist / 360) + 2));
      const arrowScale = Math.min(3.6, Math.max(2.1, tubeRadius * 2.7));
      const arrowGeo = new THREE.ConeGeometry(arrowScale * 0.42, arrowScale * 1.45, 4);
      const arrows = [];

      for (let k = 0; k < arrowCount; k++) {
        const arrowMat = new THREE.MeshLambertMaterial({
          color: '#FFFFFF',
          emissive: baseColor,
          emissiveIntensity: isDark ? 0.88 : 0.55,
          transparent: true,
          opacity: isActive ? 0.96 : 0.62,
        });
        const arrowMesh = new THREE.Mesh(arrowGeo, arrowMat);
        const phase = (k + 0.5) / arrowCount;

        const pt = curve.getPointAt(phase);
        const tan = curve.getTangentAt(phase).normalize();
        arrowMesh.position.copy(pt);
        arrowMesh.quaternion.setFromUnitVectors(upAxis, tan);
        arcsGroup.add(arrowMesh);
        arrows.push({ mesh: arrowMesh, phase });
      }

      // 4. 精巧流動光點（僅桌機啟用，手機維持靜態清爽指向箭頭 0 待機耗電）
      let pulseOrb = null;
      if (!staticArrowsOnly && isActive) {
        pulseOrb = new THREE.Mesh(
          new THREE.BoxGeometry(tubeRadius * 1.9, tubeRadius * 1.9, tubeRadius * 1.9),
          new THREE.MeshBasicMaterial({
            color: '#FFFDF7',
            transparent: true,
            opacity: 0.9,
          })
        );
        arcsGroup.add(pulseOrb);
      }

      animatedArcItems.push({
        curve,
        arrows,
        pulseOrb,
        speed: isActive ? 0.2 : 0.12,
        isActive,
        reducedMotion: staticArrowsOnly,
      });
    }

    disableFrustumCulling(arcsGroup);
    scene.add(arcsGroup);
    map?.triggerRepaint?.();
  }

  const upVec = new THREE.Vector3(0, 1, 0);
  const tmpPt = new THREE.Vector3();
  const tmpTan = new THREE.Vector3();

  function tickArcAnimations(elapsedSec) {
    let needsNextFrame = false;
    for (const item of animatedArcItems) {
      if (item.reducedMotion) continue;
      needsNextFrame = true;
      for (const arrow of item.arrows) {
        const t = (arrow.phase + elapsedSec * item.speed) % 1;
        item.curve.getPointAt(t, tmpPt);
        item.curve.getTangentAt(t, tmpTan).normalize();
        arrow.mesh.position.copy(tmpPt);
        arrow.mesh.quaternion.setFromUnitVectors(upVec, tmpTan);

        const edgeFade = Math.min(1, Math.min(t / 0.12, (1 - t) / 0.12));
        arrow.mesh.material.opacity = (item.isActive ? 0.96 : 0.6) * edgeFade;
      }

      if (item.pulseOrb) {
        const t = (elapsedSec * (item.speed * 1.35)) % 1;
        item.curve.getPointAt(t, tmpPt);
        item.pulseOrb.position.copy(tmpPt);
        const edgeFade = Math.min(1, Math.min(t / 0.1, (1 - t) / 0.1));
        item.pulseOrb.material.opacity = 0.88 * edgeFade;
      }
    }
    return needsNextFrame;
  }

  let animTimerId = null;
  let isInteracting = false;
  const idleTickMs = 85;

  function stopAnimLoop() {
    if (animTimerId !== null) {
      clearTimeout(animTimerId);
      animTimerId = null;
    }
  }

  function scheduleNextAnimFrame() {
    // 手機／觸控裝置停用待機背景重繪，實現 0% 閒置 GPU 負載與極速觸控響應；
    // 桌機拖曳／縮放互動中由 MapLibre 原生 60fps 驅動重繪，絕不疊加額外計時器搶佔幀時間
    if (isDisposed || isInteracting || isTouchLike || animTimerId !== null) return;
    const hasAnimated = animatedArcItems.some((item) => !item.reducedMotion);
    if (!hasAnimated) return;
    if (typeof document !== 'undefined' && document.hidden) {
      animTimerId = setTimeout(() => {
        animTimerId = null;
        scheduleNextAnimFrame();
      }, 500);
      return;
    }
    animTimerId = setTimeout(() => {
      animTimerId = null;
      if (!isDisposed && !isInteracting) {
        map?.triggerRepaint?.();
      }
    }, idleTickMs);
  }

  const customLayer = {
    id: 'tripcanvas-three-3d-layer',
    type: 'custom',
    renderingMode: '3d',

    onAdd(mapInstance, gl) {
      map = mapInstance;
      camera = new THREE.Camera();
      scene = new THREE.Scene();

      ambientLight = new THREE.AmbientLight('#FFF9F0', 0.8);
      dirLight = new THREE.DirectionalLight('#FFF3DE', 1.12);
      dirLight.position.set(140, 260, 180);
      fillLight = new THREE.DirectionalLight('#C6DFFA', 0.32);
      fillLight.position.set(-160, 120, -140);
      hemiLight = new THREE.HemisphereLight('#D2E8FF', '#7C6F5C', 0.55);
      scene.add(ambientLight, dirLight, fillLight, hemiLight);
      applyLightingTheme();

      renderer = new THREE.WebGLRenderer({
        canvas: map.getCanvas(),
        context: gl,
        antialias: true,
      });
      renderer.autoClear = false;

      rebuildLandmarks();
      rebuildHistoricRoofs();
      rebuildVoxelBuildings();
      rebuildScenery();
      rebuildRouteArcs();
      scheduleNextAnimFrame();
    },

    render(_gl, options) {
      if (isDisposed || !renderer || !scene || !camera) return;
      const matrixArr = options?.defaultProjectionData?.mainMatrix;
      if (!matrixArr) return;

      const elapsedSec = (performance.now() - startTimeMs) / 1000;
      const keepAnimating = tickArcAnimations(elapsedSec);

      const m = new THREE.Matrix4().fromArray(matrixArr);
      camera.projectionMatrix = m.multiply(modelTransform);

      renderer.resetState();
      renderer.render(scene, camera);
      if (typeof _gl?.bindVertexArray === 'function') {
        _gl.bindVertexArray(null);
      }

      if (keepAnimating && !isDisposed) {
        scheduleNextAnimFrame();
      }
    },

    onRemove() {
      isDisposed = true;
      stopAnimLoop();
      [landmarksGroup, historicRoofsGroup, voxelCityGroup, sceneryGroup, arcsGroup].forEach((g) => {
        if (g) {
          scene?.remove(g);
          disposeObject3D(g);
        }
      });
      landmarksGroup = null;
      historicRoofsGroup = null;
      voxelCityGroup = null;
      sceneryGroup = null;
      arcsGroup = null;
      animatedArcItems = [];
      renderer = null;
      scene = null;
      camera = null;
      map = null;
    },
  };

  return {
    layer: customLayer,
    setOrigin(lng, lat) {
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) return;
      const distDeg = Math.hypot(lng - originLng, lat - originLat);
      if (distDeg < 0.02) return;
      rebuildOrigin(lng, lat);
      rebuildLandmarks();
      rebuildHistoricRoofs();
      rebuildVoxelBuildings();
      rebuildScenery();
      rebuildRouteArcs();
      scheduleNextAnimFrame();
    },
    setTheme(nextDark) {
      isDark = Boolean(nextDark);
      applyLightingTheme();
      rebuildLandmarks();
      rebuildHistoricRoofs();
      rebuildVoxelBuildings();
      rebuildScenery();
      rebuildRouteArcs();
      scheduleNextAnimFrame();
    },
    setSemanticFeatures(features) {
      currentFeatures = Array.isArray(features) ? features : [];
      rebuildLandmarks();
    },
    setHistoricRoofFootprints(footprints) {
      currentHistoricFootprints = Array.isArray(footprints) ? footprints : [];
      rebuildHistoricRoofs();
    },
    setVoxelBuildings(buildings) {
      currentVoxelBuildings = Array.isArray(buildings) ? buildings : [];
      rebuildVoxelBuildings();
    },
    setSceneryData(data) {
      currentSceneryData = data || null;
      rebuildScenery();
    },
    setRouteSegments(segments) {
      currentRouteSegments = Array.isArray(segments) ? segments : [];
      rebuildRouteArcs();
      scheduleNextAnimFrame();
    },
    setInteracting(active) {
      const next = Boolean(active);
      if (isInteracting === next) return;
      isInteracting = next;
      if (isInteracting) {
        stopAnimLoop();
      } else {
        scheduleNextAnimFrame();
      }
    },
    dispose() {
      isDisposed = true;
      stopAnimLoop();
      [landmarksGroup, historicRoofsGroup, voxelCityGroup, sceneryGroup, arcsGroup].forEach((g) => {
        if (g && scene) {
          scene.remove(g);
          disposeObject3D(g);
        }
      });
      landmarksGroup = null;
      historicRoofsGroup = null;
      voxelCityGroup = null;
      sceneryGroup = null;
      arcsGroup = null;
      animatedArcItems = [];
    },
  };
}
