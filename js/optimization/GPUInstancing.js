import * as THREE from 'three';

export function createGPUInstancingOptimizer({ scene, treeRecords, geometries, materials }) {
  let enabled = false;
  let batches = [];
  const dummy = new THREE.Object3D();

  function build() {
    const trunk = new THREE.InstancedMesh(geometries.trunk, materials.trunk, treeRecords.length);
    trunk.name = 'GPU Instancing | tree trunks';
    // Trees do not cast or receive shadows in the source-scene fast path.
    // Keep that policy for the instanced representation as well.
    trunk.castShadow = false;
    trunk.receiveShadow = false;

    const crownGroups = new Map();
    for (const record of treeRecords) {
      const key = `${record.variant % 3}-${record.variant % 2}`;
      if (!crownGroups.has(key)) crownGroups.set(key, []);
      crownGroups.get(key).push(record);
    }

    treeRecords.forEach((record, index) => {
      dummy.position.set(record.x, 1.35 * record.scale, record.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(record.scale);
      dummy.updateMatrix();
      trunk.setMatrixAt(index, dummy.matrix);
    });
    trunk.instanceMatrix.needsUpdate = true;
    batches.push(trunk);

    for (const records of crownGroups.values()) {
      const first = records[0];
      const variant = first.variant;
      const geometry = variant % 3 === 0 ? geometries.smallCrown : (variant % 3 === 1 ? geometries.crown : geometries.broadCrown);
      const material = variant % 2 ? materials.leavesA : materials.leavesB;
      const instances = new THREE.InstancedMesh(geometry, material, records.length);
      instances.name = 'GPU Instancing | tree crowns';
      instances.castShadow = false;
      instances.receiveShadow = false;
      records.forEach((record, index) => {
        const y = variant % 3 === 0 ? 3.7 : 3.5;
        dummy.position.set(record.x, y * record.scale, record.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(record.scale, record.scale * (variant % 3 === 0 ? 1 : 0.92), record.scale);
        dummy.updateMatrix();
        instances.setMatrixAt(index, dummy.matrix);
      });
      instances.instanceMatrix.needsUpdate = true;
      batches.push(instances);
    }

    for (const record of treeRecords) record.group.visible = false;
    for (const batch of batches) scene.add(batch);
  }

  function clear() {
    for (const batch of batches) {
      scene.remove(batch);
      batch.dispose?.();
    }
    batches = [];
    for (const record of treeRecords) record.group.visible = true;
  }

  function setEnabled(value) {
    const next = Boolean(value);
    if (next === enabled) return;
    enabled = next;
    if (enabled) build();
    else clear();
  }

  return {
    setEnabled,
    getStats() {
      return {
        enabled,
        treeCount: treeRecords.length,
        batchCount: batches.length,
        instances: enabled ? treeRecords.length * 2 : 0
      };
    }
  };
}
