import * as THREE from 'three';

/**
 * Conservative city LOD switcher.
 *
 * Buildings use plain THREE.Group containers. The two child representations
 * are switched explicitly so no renderer-owned LOD updater can race the lesson
 * controls or leave both representations hidden.
 */
export function createLODOptimizer({ buildingLods = [], camera } = {}) {
  const buildings = Array.isArray(buildingLods) ? buildingLods : [];
  const cameraPosition = new THREE.Vector3();
  const buildingPosition = new THREE.Vector3();
  let enabled = false;
  let lowDetailCount = 0;
  let highDetailCount = buildings.length;
  const defaultDistance = 560;

  function selectLevel(lod, useLow) {
    const levels = lod?.userData?.optimizationLOD;
    if (!levels?.high || !levels?.low) return;

    // Parent remains visible; exactly one child representation is shown.
    lod.visible = true;
    levels.high.visible = !useLow;
    levels.low.visible = Boolean(useLow);
  }

  function update() {
    if (!enabled || !camera) {
      lowDetailCount = 0;
      highDetailCount = buildings.length;
      return;
    }

    camera.getWorldPosition(cameraPosition);
    lowDetailCount = 0;
    highDetailCount = 0;

    for (const lod of buildings) {
      const levels = lod?.userData?.optimizationLOD;
      if (!levels?.high || !levels?.low) continue;

      lod.getWorldPosition(buildingPosition);
      const distance = cameraPosition.distanceTo(buildingPosition);
      const threshold = Number.isFinite(levels.threshold) ? levels.threshold : defaultDistance;
      const hysteresis = Number.isFinite(levels.hysteresis) ? levels.hysteresis : 12;
      const wasLow = levels.low.visible;
      // Small hysteresis prevents rapid switching when camera hovers near the boundary.
      const useLow = wasLow
        ? distance > threshold - hysteresis
        : distance >= threshold + hysteresis;

      selectLevel(lod, useLow);
      if (useLow) lowDetailCount++;
      else highDetailCount++;
    }
  }

  function setEnabled(value) {
    enabled = Boolean(value);
    for (const lod of buildings) {
      const levels = lod?.userData?.optimizationLOD;
      if (!levels?.high || !levels?.low) continue;
      selectLevel(lod, false);
    }
    lowDetailCount = 0;
    highDetailCount = buildings.length;
    if (enabled) update();
  }

  return {
    setEnabled,
    update,
    getStats() {
      return {
        enabled,
        affected: buildings.length,
        highDetail: highDetailCount,
        lowDetail: lowDetailCount,
        detailDistance: defaultDistance
      };
    }
  };
}
