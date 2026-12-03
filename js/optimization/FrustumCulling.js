import * as THREE from 'three';

export function createFrustumCullingOptimizer({ scene, camera, renderMeshes = [] }) {
  let enabled = false;
  const meshes = new Set(Array.isArray(renderMeshes) ? renderMeshes.filter(mesh => mesh?.isMesh) : []);
  const frustum = new THREE.Frustum();
  const projectionView = new THREE.Matrix4();
  let tested = 0;
  let outside = 0;
  let statsAccumulator = 0;

  function refresh() {
    if (!scene) return;
    // Remove detached batches/instances from earlier toggles so diagnostic
    // counts only describe meshes that are currently part of this scene.
    for (const mesh of meshes) {
      if (!mesh?.parent) meshes.delete(mesh);
    }
    scene.traverse(object => {
      if (!object.isMesh) return;
      meshes.add(object);
      // Explicitly switch the renderer's native object-level frustum test.
      object.frustumCulled = enabled;
    });
  }

  function update(delta = 0.016) {
    if (!enabled || !camera || !scene) {
      tested = 0;
      outside = 0;
      statsAccumulator = 0;
      return;
    }
    // Renderer performs the actual per-frame culling. We only sample counts
    // twice per second to avoid doing a second full scene traversal every frame.
    statsAccumulator += Math.max(0, Number(delta) || 0);
    if (statsAccumulator < 0.5) return;
    statsAccumulator = 0;
    scene.updateMatrixWorld?.(true);
    camera.updateMatrixWorld?.();
    projectionView.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(projectionView);
    tested = 0;
    outside = 0;

    for (const mesh of meshes) {
      if (!mesh?.isMesh || !mesh.parent || mesh.visible === false || !mesh.frustumCulled) continue;
      let parent = mesh.parent;
      let parentVisible = true;
      while (parent) {
        if (parent.visible === false) { parentVisible = false; break; }
        parent = parent.parent;
      }
      if (!parentVisible) continue;
      if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
      if (!mesh.geometry.boundingSphere) continue;
      tested++;
      if (!frustum.intersectsObject(mesh)) outside++;
    }
  }

  function setEnabled(value) {
    enabled = Boolean(value);
    refresh();
    if (!enabled) {
      tested = 0;
      outside = 0;
      statsAccumulator = 0;
    }
  }

  return {
    setEnabled,
    refresh,
    update,
    getStats() {
      return { enabled, affected: meshes.size, tested, outsideFrustum: outside };
    }
  };
}
