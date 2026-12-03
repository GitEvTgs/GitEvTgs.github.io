import * as THREE from 'three';

/**
 * Reduces shadow-map cost without changing the number or placement of buildings.
 * It keeps large architectural shadow casters and drops tiny decorative casters.
 */
export function createShadowOptimizationOptimizer({ scene, renderer, sun }) {
  let enabled = false;
  let saved = null;
  let adjustedCasters = [];

  function refreshShadowMap() {
    if (sun.shadow.map) {
      sun.shadow.map.dispose();
      sun.shadow.map = null;
    }
    sun.shadow.camera.updateProjectionMatrix();
    sun.shadow.needsUpdate = true;
    renderer.shadowMap.needsUpdate = true;
  }

  function optimize() {
    saved = {
      mapSize: sun.shadow.mapSize.clone(),
      left: sun.shadow.camera.left,
      right: sun.shadow.camera.right,
      top: sun.shadow.camera.top,
      bottom: sun.shadow.camera.bottom,
      near: sun.shadow.camera.near,
      far: sun.shadow.camera.far,
      radius: sun.shadow.radius,
      bias: sun.shadow.bias,
      normalBias: sun.shadow.normalBias
    };

    // Keep major building bodies and landmarks as shadow casters. Small props
    // create many tiny shadow volumes but contribute little to the overview.
    scene.updateMatrixWorld(true);
    const size = new THREE.Vector3();
    for (const object of scene.children) {
      object.traverse?.(mesh => {
        if (!mesh.isMesh || !mesh.castShadow || mesh.isInstancedMesh) return;
        if (mesh.userData?.keepShadowCaster) return;
        const geometry = mesh.geometry;
        if (!geometry?.boundingBox) geometry?.computeBoundingBox?.();
        if (!geometry?.boundingBox) return;
        geometry.boundingBox.getSize(size);
        mesh.getWorldScale(_worldScale);
        const largestWorldSide = Math.max(
          size.x * Math.abs(_worldScale.x),
          size.y * Math.abs(_worldScale.y),
          size.z * Math.abs(_worldScale.z)
        );
        if (largestWorldSide < 12) {
          adjustedCasters.push({ mesh, castShadow: mesh.castShadow });
          mesh.castShadow = false;
        }
      });
    }

    sun.shadow.mapSize.set(512, 512);
    sun.shadow.camera.left = -330;
    sun.shadow.camera.right = 330;
    sun.shadow.camera.top = 330;
    sun.shadow.camera.bottom = -330;
    sun.shadow.camera.far = 980;
    sun.shadow.radius = 1.5;
    sun.shadow.bias = -0.00022;
    sun.shadow.normalBias = 0.03;
    refreshShadowMap();
  }

  const _worldScale = new THREE.Vector3();

  function restore() {
    if (!saved) return;
    for (const entry of adjustedCasters) {
      if (entry.mesh) entry.mesh.castShadow = entry.castShadow;
    }
    adjustedCasters = [];
    sun.shadow.mapSize.copy(saved.mapSize);
    sun.shadow.camera.left = saved.left;
    sun.shadow.camera.right = saved.right;
    sun.shadow.camera.top = saved.top;
    sun.shadow.camera.bottom = saved.bottom;
    sun.shadow.camera.near = saved.near;
    sun.shadow.camera.far = saved.far;
    sun.shadow.radius = saved.radius;
    sun.shadow.bias = saved.bias;
    sun.shadow.normalBias = saved.normalBias;
    saved = null;
    refreshShadowMap();
  }

  function setEnabled(value) {
    const next = Boolean(value);
    if (next === enabled) return;
    enabled = next;
    if (enabled) optimize();
    else restore();
  }

  return {
    setEnabled,
    getStats() {
      return {
        enabled,
        shadowResolution: sun.shadow.mapSize.x,
        reducedCasters: adjustedCasters.length
      };
    }
  };
}
