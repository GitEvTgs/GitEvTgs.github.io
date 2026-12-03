import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const STATIC_CHUNK_SIZE = 256;

function hasDynamicOrSpecialParent(object) {
  let current = object;
  while (current) {
    if (current.userData?.dynamicTraffic || current.userData?.treeRoot || current.userData?.isBuildingLOD || current.isLOD) return true;
    current = current.parent;
  }
  return false;
}

function geometrySignature(geometry) {
  return Object.keys(geometry.attributes).sort().map(key => {
    const attribute = geometry.attributes[key];
    return `${key}:${attribute.itemSize}:${attribute.normalized ? 1 : 0}`;
  }).join('|');
}

function toNonIndexedWorldGeometry(mesh) {
  let geometry = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
  geometry.clearGroups();
  geometry.applyMatrix4(mesh.matrixWorld);
  return geometry;
}

function toNonIndexedLocalGeometry(mesh) {
  let geometry = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
  geometry.clearGroups();
  geometry.applyMatrix4(mesh.matrix);
  return geometry;
}

function ancestorsVisible(object) {
  let current = object;
  while (current) {
    if (current.visible === false) return false;
    current = current.parent;
  }
  return true;
}

export function createBatchingOptimizer({ scene, dynamicBatchGroups = [], isFrustumCullingEnabled = () => false }) {
  let enabled = false;
  let staticBatches = [];
  let dynamicBatches = [];
  let staticOriginals = [];
  let staticMergedObjects = 0;
  let dynamicMergedObjects = 0;

  function buildStaticBatches() {
    scene.updateMatrixWorld(true);
    const groups = new Map();
    const worldPosition = new THREE.Vector3();

    scene.traverse(mesh => {
      if (!mesh.isMesh || mesh.isInstancedMesh || mesh.isSkinnedMesh || mesh.morphTargetInfluences) return;
      if (hasDynamicOrSpecialParent(mesh) || !mesh.visible || !ancestorsVisible(mesh)) return;
      if (Array.isArray(mesh.material) || !mesh.material?.uuid || mesh.material.transparent) return;
      if (!mesh.geometry?.attributes?.position || mesh.geometry.attributes.position.count > 6000) return;

      mesh.getWorldPosition(worldPosition);
      const tileX = Math.floor((worldPosition.x + 512) / STATIC_CHUNK_SIZE);
      const tileZ = Math.floor((worldPosition.z + 512) / STATIC_CHUNK_SIZE);
      const signature = [
        mesh.material.uuid,
        geometrySignature(mesh.geometry),
        mesh.castShadow ? 1 : 0,
        mesh.receiveShadow ? 1 : 0,
        tileX,
        tileZ
      ].join('|');
      if (!groups.has(signature)) {
        groups.set(signature, {
          material: mesh.material,
          castShadow: mesh.castShadow,
          receiveShadow: mesh.receiveShadow,
          meshes: []
        });
      }
      groups.get(signature).meshes.push(mesh);
    });

    for (const group of groups.values()) {
      if (group.meshes.length < 3) continue;
      const geometries = [];
      for (const mesh of group.meshes) {
        mesh.updateWorldMatrix(true, false);
        geometries.push(toNonIndexedWorldGeometry(mesh));
      }
      const merged = mergeGeometries(geometries, false);
      geometries.forEach(geometry => geometry.dispose());
      if (!merged) continue;

      merged.computeBoundingSphere();
      const batchMesh = new THREE.Mesh(merged, group.material);
      batchMesh.name = 'Static Batch | spatial chunk';
      batchMesh.castShadow = group.castShadow;
      batchMesh.receiveShadow = group.receiveShadow;
      batchMesh.frustumCulled = Boolean(isFrustumCullingEnabled());
      batchMesh.userData.optimizationBatch = 'static';

      for (const mesh of group.meshes) {
        staticOriginals.push({ mesh, visible: mesh.visible });
        mesh.visible = false;
      }
      scene.add(batchMesh);
      staticBatches.push(batchMesh);
      staticMergedObjects += group.meshes.length;
    }
  }

  function buildDynamicBatches() {
    dynamicMergedObjects = 0;
    for (const record of dynamicBatchGroups) {
      if (!record?.group || !Array.isArray(record.meshes)) continue;
      const meshes = record.meshes.filter(mesh => mesh?.isMesh && mesh.geometry && !Array.isArray(mesh.material));
      if (meshes.length < 2) continue;
      const material = meshes[0].material;
      if (meshes.some(mesh => mesh.material !== material)) continue;

      record.group.updateMatrixWorld(true);
      const geometries = meshes.map(mesh => {
        mesh.updateMatrix();
        return toNonIndexedLocalGeometry(mesh);
      });
      const merged = mergeGeometries(geometries, false);
      geometries.forEach(geometry => geometry.dispose());
      if (!merged) continue;

      merged.computeBoundingSphere();
      const batchMesh = new THREE.Mesh(merged, material);
      batchMesh.name = 'Dynamic Batch | vehicle';
      batchMesh.castShadow = false;
      batchMesh.receiveShadow = false;
      batchMesh.frustumCulled = Boolean(isFrustumCullingEnabled());
      batchMesh.userData.optimizationBatch = 'dynamic';
      record.group.add(batchMesh);

      const originals = meshes.map(mesh => ({ mesh, visible: mesh.visible }));
      for (const entry of originals) entry.mesh.visible = false;
      dynamicBatches.push({ group: record.group, mesh: batchMesh, originals });
      dynamicMergedObjects += meshes.length;
    }
  }

  function clearDynamicBatches() {
    for (const entry of dynamicBatches) {
      entry.group.remove(entry.mesh);
      entry.mesh.geometry?.dispose();
      for (const original of entry.originals) original.mesh.visible = original.visible;
    }
    dynamicBatches = [];
  }

  function setEnabled(value) {
    const next = Boolean(value);
    if (next === enabled) return;
    enabled = next;

    if (enabled) {
      staticOriginals = [];
      staticMergedObjects = 0;
      dynamicMergedObjects = 0;
      buildStaticBatches();
      buildDynamicBatches();
    } else {
      for (const batch of staticBatches) {
        scene.remove(batch);
        batch.geometry?.dispose();
      }
      staticBatches = [];
      clearDynamicBatches();
      for (const entry of staticOriginals) entry.mesh.visible = entry.visible;
      staticOriginals = [];
      dynamicMergedObjects = 0;
      staticMergedObjects = 0;
    }
  }

  return {
    setEnabled,
    update() {},
    getStats() {
      return {
        enabled,
        staticBatchCount: staticBatches.length,
        dynamicBatchCount: dynamicBatches.length,
        staticObjectsMerged: staticMergedObjects,
        dynamicObjectsMerged: dynamicMergedObjects,
        dynamicMode: 'per-vehicle local geometry merge'
      };
    }
  };
}
