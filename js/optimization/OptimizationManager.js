import { createLODOptimizer } from './LOD.js';
import { createOcclusionCullingOptimizer } from './OcclusionCulling.js';
import { createFrustumCullingOptimizer } from './FrustumCulling.js';
import { createBatchingOptimizer } from './Batching.js';
import { createGPUInstancingOptimizer } from './GPUInstancing.js';
import { createShadowOptimizationOptimizer } from './ShadowOptimization.js';
import { createLightBakingOptimizer } from './LightBaking.js';

export const OPTIMIZATION_IDS = [
  'lod', 'occlusion', 'frustum', 'batching', 'instancing', 'shadows', 'baking'
];

export function createOptimizationManager(context = {}) {
  // Every optimization starts disabled. The learner enables methods manually,
  // so the first state is a genuine baseline for performance comparisons.
  const state = Object.fromEntries(OPTIMIZATION_IDS.map(id => [id, false]));

  // MetroCityScene uses the descriptive names `occlusionTargets` and
  // `occlusionProxies`; the optimizer consumes `targets` and
  // `occluderProxies`. Normalize them here so a missing alias can never
  // break getStats() during the very first animation frame.
  const targets = Array.isArray(context.occlusionTargets)
    ? context.occlusionTargets
    : (Array.isArray(context.targets) ? context.targets : []);
  const occluderProxies = Array.isArray(context.occlusionProxies)
    ? context.occlusionProxies
    : (Array.isArray(context.occluderProxies) ? context.occluderProxies : []);

  const optimizerContext = {
    ...context,
    targets,
    occluderProxies,
    buildingLods: Array.isArray(context.buildingLods) ? context.buildingLods : [],
    renderMeshes: Array.isArray(context.renderMeshes) ? context.renderMeshes : [],
    treeRecords: Array.isArray(context.treeRecords) ? context.treeRecords : [],
    staticMeshes: Array.isArray(context.staticMeshes) ? context.staticMeshes : [],
    dynamicBatchGroups: Array.isArray(context.dynamicBatchGroups) ? context.dynamicBatchGroups : [],
    isFrustumCullingEnabled: () => state.frustum
  };
  const optimizers = {
    lod: createLODOptimizer(optimizerContext),
    occlusion: createOcclusionCullingOptimizer(optimizerContext),
    frustum: createFrustumCullingOptimizer(optimizerContext),
    batching: createBatchingOptimizer(optimizerContext),
    instancing: createGPUInstancingOptimizer(optimizerContext),
    shadows: createShadowOptimizationOptimizer(optimizerContext),
    baking: createLightBakingOptimizer(optimizerContext)
  };

  // Three.js enables Mesh.frustumCulled by default. Explicitly turn that
  // renderer feature off so the disabled checkbox matches the real baseline.
  optimizers.frustum.setEnabled(false);
  optimizers.lod.setEnabled(false);

  function setEnabled(id, enabled) {
    if (!Object.prototype.hasOwnProperty.call(optimizers, id)) {
      throw new Error(`Unknown optimization: ${id}`);
    }

    const value = Boolean(enabled);
    const previous = state[id];
    if (value === previous) return getState();

    const rebake = state.baking
      && id !== 'baking'
      && ['batching', 'instancing'].includes(id);
    let bakingSuspended = false;

    try {
      // Some structural changes replace source geometry/materials. Restore
      // the original objects first, apply the change, then bake the new state.
      if (rebake) {
        optimizers.baking.setEnabled(false);
        bakingSuspended = true;
      }

      optimizers[id].setEnabled(value);
      state[id] = value;
      optimizers.frustum.refresh?.();
    } catch (error) {
      state[id] = previous;
      try {
        optimizers[id].setEnabled(previous);
      } catch (rollbackError) {
        console.error(`[OptimizationManager] Не удалось откатить ${id}:`, rollbackError);
      }
      throw error;
    } finally {
      if (bakingSuspended) {
        optimizers.baking.setEnabled(true);
      }
    }

    return getState();
  }

  const reportedErrors = new Set();

  function safelyRun(label, callback) {
    try {
      return callback();
    } catch (error) {
      if (!reportedErrors.has(label)) {
        reportedErrors.add(label);
        console.error(`[OptimizationManager] Ошибка в модуле ${label}:`, error);
      }
      return undefined;
    }
  }

  function update(delta) {
    safelyRun('lod.update', () => optimizers.lod.update?.(delta));
    safelyRun('frustum.update', () => optimizers.frustum.update?.(delta));
    safelyRun('occlusion.update', () => optimizers.occlusion.update?.(delta));
    safelyRun('batching.update', () => optimizers.batching.update?.(delta));
  }

  function getStats() {
    const result = {};
    for (const id of OPTIMIZATION_IDS) {
      result[id] = safelyRun(`${id}.getStats`, () => optimizers[id].getStats())
        ?? { enabled: state[id], error: true };
    }
    return result;
  }

  function getState() {
    return { ...state };
  }

  function setAll(enabled) {
    const order = enabled
      ? OPTIMIZATION_IDS
      : [...OPTIMIZATION_IDS].reverse();
    for (const id of order) setEnabled(id, enabled);
    return getState();
  }

  function rebake() {
    if (!state.baking) return false;
    return optimizers.baking.rebake?.() ?? false;
  }

  function reset() {
    // Return to the unoptimized baseline.
    setAll(false);
  }

  return { setEnabled, setAll, rebake, update, getStats, getState, reset };
}
