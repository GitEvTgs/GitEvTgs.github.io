import * as THREE from 'three';

/**
 * A lightweight, browser-side demonstration of baked vertex lighting.
 * It stores a subtle, precomputed light tint in vertex colors and disables
 * realtime shadow-map rendering for static geometry. The main sun intensity
 * is deliberately preserved so enabling this lesson does not darken the city.
 */
export function createLightBakingOptimizer({ scene, staticMeshes, renderer, sun, setDynamicLighting }) {
  let enabled = false;
  const backups = [];
  const materialCache = new Map();
  let bakedCount = 0;

  function getBakedMaterial(material) {
    if (!materialCache.has(material.uuid)) {
      const clone = material.clone();
      clone.vertexColors = true;
      clone.needsUpdate = true;
      materialCache.set(material.uuid, clone);
    }
    return materialCache.get(material.uuid);
  }

  function bake() {
    backups.length = 0;
    bakedCount = 0;
    scene.updateMatrixWorld(true);
    const sunPosition = sun.position.clone();
    const candidates = new Set(Array.isArray(staticMeshes) ? staticMeshes : []);

    scene.traverse(object => {
      if (!object.isMesh || object.isInstancedMesh) return;
      if (object.userData.optimizationBatch === 'static') candidates.add(object);
    });

    for (const mesh of candidates) {
      if (!mesh?.isMesh || mesh.isInstancedMesh) continue;
      if (mesh.userData.optimizationBatch === 'dynamic' || mesh.userData.dynamicBatchMember) continue;
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      if (!materials.length || materials.some(material => !material || material.isMeshBasicMaterial)) continue;

      let dynamicAncestor = false;
      for (let parent = mesh; parent; parent = parent.parent) {
        if (parent.userData?.dynamicTraffic) { dynamicAncestor = true; break; }
      }
      if (dynamicAncestor) continue;

      const sourceGeometry = mesh.geometry;
      if (!sourceGeometry?.attributes?.position) continue;

      const geometry = sourceGeometry.clone();
      if (!geometry.attributes.normal) geometry.computeVertexNormals();
      const position = geometry.attributes.position;
      const normal = geometry.attributes.normal;
      const originalColors = geometry.attributes.color;
      const colors = new Float32Array(position.count * 3);
      const normalMatrix = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);
      const worldPosition = new THREE.Vector3();
      const worldNormal = new THREE.Vector3();
      const toSun = new THREE.Vector3();
      const baseColor = new THREE.Color();

      for (let i = 0; i < position.count; i++) {
        worldPosition.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld);
        worldNormal.fromBufferAttribute(normal, i).applyMatrix3(normalMatrix).normalize();
        toSun.copy(sunPosition).sub(worldPosition).normalize();
        const diffuse = Math.max(0, worldNormal.dot(toSun));
        const heightFill = THREE.MathUtils.clamp(worldPosition.y / 180, 0, 0.025);

        // Keep the baked multiplier close to 1.0. The previous 0.48..0.98
        // range multiplied the live Lambert lighting and visibly darkened
        // most faces. This subtle tint preserves the source scene's exposure.
        const bakedShade = 0.94 + diffuse * 0.06 + heightFill;
        if (originalColors) baseColor.fromBufferAttribute(originalColors, i);
        else baseColor.setRGB(1, 1, 1);

        colors[i * 3] = baseColor.r * bakedShade;
        colors[i * 3 + 1] = baseColor.g * bakedShade;
        colors[i * 3 + 2] = baseColor.b * bakedShade;
      }

      geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      backups.push({ mesh, geometry: sourceGeometry, material: mesh.material });
      mesh.geometry = geometry;
      mesh.material = Array.isArray(mesh.material)
        ? mesh.material.map(getBakedMaterial)
        : getBakedMaterial(mesh.material);
      bakedCount++;
    }

    // Only the dynamic shadow pass is removed. Directional, ambient and
    // hemisphere light intensities remain unchanged.
    setDynamicLighting(true);
  }

  function restore() {
    for (const entry of backups) {
      entry.mesh.geometry.dispose();
      entry.mesh.geometry = entry.geometry;
      entry.mesh.material = entry.material;
    }
    backups.length = 0;
    for (const bakedMaterial of materialCache.values()) bakedMaterial.dispose();
    materialCache.clear();
    bakedCount = 0;
    setDynamicLighting(false);
  }

  function setEnabled(value) {
    const next = Boolean(value);
    if (next === enabled) return;
    enabled = next;
    if (enabled) bake();
    else restore();
  }

  function rebake() {
    if (!enabled) return false;
    restore();
    bake();
    return true;
  }

  return {
    setEnabled,
    rebake,
    getStats() {
      return { enabled, bakedMeshes: bakedCount, mode: 'baked vertex-light tint' };
    }
  };
}
