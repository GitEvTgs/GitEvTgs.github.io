import * as THREE from 'three';

/**
 * Conservative CPU occlusion culling for axis-aligned building proxies.
 *
 * The culler tests a set of points around the full building bounds rather than
 * a single centre ray. A building is hidden only after every sample is blocked
 * on two consecutive checks. This favours false negatives (a hidden building
 * may stay visible) over false positives (a visible building disappearing).
 */
export function createOcclusionCullingOptimizer({
  camera,
  targets = [],
  occluderProxies = []
} = {}) {
  const targetList = Array.isArray(targets) ? targets : [];
  const proxyList = Array.isArray(occluderProxies) ? occluderProxies : [];
  const hiddenTargets = new Set();
  const occludedStreak = new Map();
  const cameraPosition = new THREE.Vector3();
  const cameraDirection = new THREE.Vector3();
  const previousCameraPosition = new THREE.Vector3();
  const previousCameraDirection = new THREE.Vector3();
  const worldPosition = new THREE.Vector3();
  let enabled = false;
  let cursor = 0;
  let tested = 0;
  let totalHidden = 0;
  let hiddenNow = 0;
  let batchCycles = 0;
  let cameraScanAccumulator = 0;
  let hasCameraSnapshot = false;
  const BATCH_SIZE = 3;
  const CAMERA_SCAN_INTERVAL = 0.20;
  const CAMERA_MOVE_DISTANCE = 2.0;
  const CAMERA_DIRECTION_DOT = 0.9997;
  const REQUIRED_BLOCKED_CHECKS = 2;
  const MIN_BLOCKER_MARGIN = 5.0;

  function worldPositionOf(object, fallback) {
    if (object?.getWorldPosition) {
      object.getWorldPosition(worldPosition);
      return worldPosition;
    }
    worldPosition.set(fallback.x, fallback.y, fallback.z);
    return worldPosition;
  }

  function rayBoxDistance(origin, direction, bounds, maxDistance) {
    if (!bounds) return Infinity;
    let tMin = 0;
    let tMax = maxDistance;

    for (const axis of ['x', 'y', 'z']) {
      const min = bounds[`min${axis.toUpperCase()}`];
      const max = bounds[`max${axis.toUpperCase()}`];
      const o = origin[axis];
      const d = direction[axis];
      if (Math.abs(d) < 1e-8) {
        if (o < min || o > max) return Infinity;
        continue;
      }
      let near = (min - o) / d;
      let far = (max - o) / d;
      if (near > far) [near, far] = [far, near];
      tMin = Math.max(tMin, near);
      tMax = Math.min(tMax, far);
      if (tMin > tMax) return Infinity;
    }

    if (tMax < 0 || tMin > maxDistance) return Infinity;
    return Math.max(0, tMin);
  }

  function isSampleOccluded(sample, targetObject) {
    const dx = sample.x - cameraPosition.x;
    const dy = sample.y - cameraPosition.y;
    const dz = sample.z - cameraPosition.z;
    const distance = Math.hypot(dx, dy, dz);
    if (distance < 2) return false;

    const direction = { x: dx / distance, y: dy / distance, z: dz / distance };
    const maxDistance = Math.max(0, distance - MIN_BLOCKER_MARGIN);
    if (maxDistance <= 0) return false;

    for (const proxy of proxyList) {
      if (!proxy) continue;
      const owner = proxy.userData?.occlusionOwner;
      const bounds = proxy.userData?.occlusionBounds;
      if (!bounds || owner === targetObject || owner?.visible === false) continue;

      // A camera inside a proxy must not be used to hide other buildings.
      const insideCamera = cameraPosition.x >= bounds.minX && cameraPosition.x <= bounds.maxX
        && cameraPosition.y >= bounds.minY && cameraPosition.y <= bounds.maxY
        && cameraPosition.z >= bounds.minZ && cameraPosition.z <= bounds.maxZ;
      if (insideCamera) continue;

      if (rayBoxDistance(cameraPosition, direction, bounds, maxDistance) < maxDistance) {
        return true;
      }
    }
    return false;
  }

  function getSamples(target, position) {
    const width = Math.max(1, Number(target.width) || Number(target.radius) || 4);
    const depth = Math.max(1, Number(target.depth) || Number(target.radius) || 4);
    const height = Math.max(3, Number(target.height) || 12);
    const x = position.x;
    const y = position.y;
    const z = position.z;
    const halfW = width * 0.43;
    const halfD = depth * 0.43;
    const lowY = y + height * 0.12;
    const highY = y + height * 0.92;
    const sideYs = [lowY, y + height * 0.52, highY];
    const across = [-0.72, 0, 0.72];
    const samples = [];

    // Sample a 3x3 grid on all four vertical faces. Sparse corner-only tests
    // were too optimistic for tall buildings: a narrow visible facade could
    // remain between rays and be incorrectly classified as fully hidden.
    for (const t of across) {
      for (const sampleY of sideYs) {
        samples.push({ x: x - halfW, y: sampleY, z: z + t * halfD });
        samples.push({ x: x + halfW, y: sampleY, z: z + t * halfD });
        samples.push({ x: x + t * halfW, y: sampleY, z: z - halfD });
        samples.push({ x: x + t * halfW, y: sampleY, z: z + halfD });
      }
    }

    // Also sample a 3x3 grid over the roof, since a building may be visible
    // above neighbouring roofs even when its lower facade is blocked.
    const roofY = y + height + 0.12;
    for (const tx of across) {
      for (const tz of across) {
        samples.push({ x: x + tx * halfW, y: roofY, z: z + tz * halfD });
      }
    }
    return samples;
  }

  function setTargetHidden(target, hidden) {
    if (!target?.object) return;
    target.object.visible = !hidden;
    if (hidden) hiddenTargets.add(target.object);
    else hiddenTargets.delete(target.object);
  }

  function setEnabled(value) {
    enabled = Boolean(value);
    cursor = 0;
    tested = 0;
    totalHidden = 0;
    batchCycles = 0;
    cameraScanAccumulator = 0;
    hasCameraSnapshot = false;
    occludedStreak.clear();
    if (!enabled) {
      for (const target of targetList) setTargetHidden(target, false);
      hiddenTargets.clear();
      hiddenNow = 0;
    }
  }

  function update(delta = 0.016) {
    if (!enabled || targetList.length === 0 || !camera) return;

    camera.updateMatrixWorld?.();
    camera.getWorldPosition(cameraPosition);
    if (camera.getWorldDirection) camera.getWorldDirection(cameraDirection);
    else cameraDirection.set(0, 0, -1);

    // Occlusion results become stale after the view changes. Clear previous
    // hidden states on noticeable camera movement, then rebuild them from the
    // new view in small batches. This prevents buildings staying absent after
    // the user rotates the city camera.
    cameraScanAccumulator += Math.max(0, Number(delta) || 0);
    if (cameraScanAccumulator >= CAMERA_SCAN_INTERVAL) {
      cameraScanAccumulator = 0;
      if (hasCameraSnapshot) {
        const moved = previousCameraPosition.distanceTo
          ? previousCameraPosition.distanceTo(cameraPosition)
          : Math.hypot(
              previousCameraPosition.x - cameraPosition.x,
              previousCameraPosition.y - cameraPosition.y,
              previousCameraPosition.z - cameraPosition.z
            );
        const directionDot = previousCameraDirection.x * cameraDirection.x
          + previousCameraDirection.y * cameraDirection.y
          + previousCameraDirection.z * cameraDirection.z;
        if (moved > CAMERA_MOVE_DISTANCE || directionDot < CAMERA_DIRECTION_DOT) {
          for (const target of targetList) {
            if (target?.object && hiddenTargets.has(target.object)) setTargetHidden(target, false);
          }
          hiddenTargets.clear();
          occludedStreak.clear();
          cursor = 0;
          hiddenNow = 0;
        }
      }
      previousCameraPosition.copy(cameraPosition);
      previousCameraDirection.copy(cameraDirection);
      hasCameraSnapshot = true;
    }

    const count = Math.min(BATCH_SIZE, targetList.length);
    for (let i = 0; i < count; i++) {
      const target = targetList[cursor];
      cursor = (cursor + 1) % targetList.length;
      if (!target?.object) continue;

      const position = worldPositionOf(target.object, { x: target.x || 0, y: 0, z: target.z || 0 });
      const samples = getSamples(target, position);
      let fullyOccluded = true;
      for (const sample of samples) {
        if (!isSampleOccluded(sample, target.object)) {
          fullyOccluded = false;
          break;
        }
      }

      const previousStreak = occludedStreak.get(target.object) || 0;
      const nextStreak = fullyOccluded ? previousStreak + 1 : 0;
      occludedStreak.set(target.object, nextStreak);
      // Require stable evidence twice before hiding; restore immediately when
      // even one sample becomes visible again.
      setTargetHidden(target, nextStreak >= REQUIRED_BLOCKED_CHECKS);
      tested++;
      if (fullyOccluded) totalHidden++;
    }
    batchCycles++;
    hiddenNow = hiddenTargets.size;
  }

  return {
    setEnabled,
    update,
    getStats() {
      return {
        enabled,
        targets: targetList.length,
        occluders: proxyList.length,
        tested,
        hidden: totalHidden,
        culledNow: hiddenNow,
        batchSize: BATCH_SIZE,
        samplesPerTarget: 45,
        requiredBlockedChecks: REQUIRED_BLOCKED_CHECKS,
        conservative: true
      };
    }
  };
}
