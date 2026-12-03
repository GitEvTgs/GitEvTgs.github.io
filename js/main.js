import { createMetroCity } from './city/MetroCityScene.js';
import { Metrics } from './core/Metrics.js';
import { MainMenu } from './ui/MainMenu.js';
import { OptimizationPanel } from './ui/OptimizationPanel.js';
import { ExplanationWindow } from './ui/ExplanationWindow.js';
import { PerformanceChart } from './ui/Charts.js';
import { CompareDialog } from './ui/CompareDialog.js';
import { LESSON_MAP } from './ui/LessonData.js';

const $ = selector => document.querySelector(selector);
const loading = $('#loading-screen');
const loadingStatus = $('#loading-status');
const menuRoot = $('#main-menu');
const workspace = $('#workspace');
const canvas = $('#city-canvas');

const metrics = new Metrics({ sampleInterval: 0.25, historyLength: 72, windowSeconds: 5 });
let sceneApp = null;
let activeLesson = null;
let toastTimer = 0;
let measurementInProgress = false;

function formatNumber(value, digits = 0) {
  if (!Number.isFinite(value)) return '--';
  return value.toLocaleString('ru-RU', { maximumFractionDigits: digits, minimumFractionDigits: digits });
}

function showToast(message) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.classList.add('is-visible');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove('is-visible'), 1900);
}

function optimizationSummary(state) {
  const active = Object.values(state).filter(Boolean).length;
  if (active === 0) return 'Все методы выключены';
  if (active === 7) return 'Включены все методы';
  return `Включено методов: ${active} из 7`;
}

function updateWorkspaceStats(frame) {
  const state = frame.optimizationState;
  const stats = frame.optimizationStats;
  const activeCount = Object.values(state).filter(Boolean).length;
  $('#optimization-summary').textContent = optimizationSummary(state);
  $('#stat-buildings').textContent = formatNumber(frame.buildingCount - (stats.occlusion?.culledNow || 0));
  $('#stat-instances').textContent = formatNumber(stats.instancing?.instances || 0);
  $('#stat-batches').textContent = formatNumber((stats.batching?.staticBatchCount || 0) + (stats.batching?.dynamicBatchCount || 0));
  $('#stat-lod-low').textContent = formatNumber(stats.lod?.lowDetail || 0);
  $('#stat-frustum').textContent = formatNumber(stats.frustum?.outsideFrustum || 0);
  $('#stat-render-scale').textContent = `${Math.round((frame.renderScale || 0.70) * 100)}%`;
  $('#stat-baked').textContent = formatNumber(stats.baking?.bakedMeshes || 0);
  $('#stat-shadow-casters').textContent = formatNumber(stats.shadows?.reducedCasters || 0);
  $('#stat-shadow-map').textContent = `${formatNumber(stats.shadows?.shadowResolution || 1024)}²`;
  $('#active-count').textContent = `${activeCount} / 7`;

  if (activeLesson && !state[activeLesson]) activeLesson = null;
  const names = Object.entries(state).filter(([, value]) => value).map(([id]) => LESSON_MAP[id]?.title).filter(Boolean);
  $('#current-lesson-label').textContent = activeLesson
    ? `Урок ${LESSON_MAP[activeLesson].number}: ${LESSON_MAP[activeLesson].title}`
    : (names.length ? names.join(' + ') : 'Свободный режим');
}

function handleFrame(frame) {
  const instancing = frame.optimizationStats.instancing;
  const batching = frame.optimizationStats.batching;
  const sample = metrics.update(frame.delta, frame.renderInfo, {
    instances: instancing?.instances || 0,
    batchCount: (batching?.staticBatchCount || 0) + (batching?.dynamicBatchCount || 0),
    occluded: frame.optimizationStats.occlusion?.culledNow || 0,
    renderScale: frame.renderScale || 0.70
  });
  if (!sample || workspace.classList.contains('is-hidden')) return;

  $('#metric-fps').textContent = sample.ready ? formatNumber(sample.fps, 0) : '...';
  $('#metric-frame').innerHTML = sample.ready ? `${formatNumber(sample.frameTime, 1)} <i>ms</i>` : '...';
  $('#metric-calls').textContent = sample.ready ? formatNumber(sample.drawCalls) : '...';
  $('#metric-triangles').textContent = sample.ready ? formatNumber(sample.triangles) : '...';
  $('#metric-geometries').textContent = sample.ready ? formatNumber(sample.geometries) : '...';
  $('#metric-textures').textContent = sample.ready ? formatNumber(sample.textures) : '...';
  chart.setData(metrics.history);
  updateWorkspaceStats(frame);
}

const chart = new PerformanceChart($('#performance-chart'));
const compare = new CompareDialog($('#compare-modal'));
const explanation = new ExplanationWindow($('#lesson-modal'), id => startWorkspace(id));

function setupAboutDialog() {
  const modal = $('#about-modal');
  const open = () => modal.classList.remove('is-hidden');
  const close = () => modal.classList.add('is-hidden');
  $('#open-about').addEventListener('click', open);
  $('#close-about').addEventListener('click', close);
  modal.addEventListener('click', event => { if (event.target === modal) close(); });
  return { close };
}
const aboutDialog = setupAboutDialog();
const menu = new MainMenu(
  menuRoot,
  () => startWorkspace(null),
  id => explanation.open(id, Boolean(sceneApp?.optimizations.getState()[id]), { fromMenu: true })
);
const panel = new OptimizationPanel(workspace, {
  onToggle: (id, enabled) => toggleOptimization(id, enabled, true),
  onExplain: id => explanation.open(id, Boolean(sceneApp?.optimizations.getState()[id])),
  onToggleAll: enabled => toggleAllOptimizations(enabled)
});

function updateStatsFromScene() {
  if (!sceneApp) return;
  updateWorkspaceStats({
    optimizationState: sceneApp.optimizations.getState(),
    optimizationStats: sceneApp.optimizations.getStats(),
    buildingCount: sceneApp.getSceneStats().buildings,
    renderScale: sceneApp.renderer.getPixelRatio() / Math.min(window.devicePixelRatio || 1, 1)
  });
}

function toggleOptimization(id, enabled, openLesson = false) {
  if (!sceneApp) return;
  try {
    sceneApp.optimizations.setEnabled(id, enabled);
    panel.setState(sceneApp.optimizations.getState());
    const lesson = LESSON_MAP[id];
    if (enabled) {
      activeLesson = id;
      if (openLesson) explanation.open(id, true);
      showToast(`${lesson.title}: включено`);
    } else {
      if (activeLesson === id) activeLesson = null;
      showToast(`${lesson.title}: выключено`);
    }
    updateStatsFromScene();
  } catch (error) {
    console.error(`Не удалось переключить метод ${id}:`, error);
    showToast(`Не удалось применить: ${LESSON_MAP[id]?.title || id}`);
    panel.setState(sceneApp.optimizations.getState());
  }
}

function toggleAllOptimizations(enabled) {
  if (!sceneApp) return;
  try {
    sceneApp.optimizations.setAll(enabled);
    activeLesson = null;
    panel.setState(sceneApp.optimizations.getState());
    updateStatsFromScene();
    showToast(enabled ? 'Все оптимизации включены' : 'Все оптимизации выключены');
  } catch (error) {
    console.error('Не удалось изменить все оптимизации:', error);
    showToast('Не удалось изменить все методы');
    panel.setState(sceneApp.optimizations.getState());
    updateStatsFromScene();
  }
}

function startWorkspace(id = null) {
  if (!sceneApp) return;
  menu.hide();
  workspace.classList.remove('is-hidden');
  if (!id) {
    activeLesson = null;
    $('#current-lesson-label').textContent = 'Свободный режим';
    return;
  }

  try {
    if (!sceneApp.optimizations.getState()[id]) sceneApp.optimizations.setEnabled(id, true);
    activeLesson = id;
    panel.setState(sceneApp.optimizations.getState());
    updateStatsFromScene();
    showToast(`Урок открыт: ${LESSON_MAP[id].title}`);
  } catch (error) {
    console.error(`Не удалось открыть урок ${id}:`, error);
    showToast('Не удалось включить метод');
  }
}

async function runTimedMeasurement(button, onComplete) {
  if (measurementInProgress || !sceneApp) return;
  measurementInProgress = true;
  const originalText = button.textContent;
  const topButtons = [$('#capture-baseline'), $('#compare-results')];
  topButtons.forEach(item => { item.disabled = true; });
  button.classList.add('is-measuring');

  try {
    const result = await metrics.measureFor(5000, ({ remainingSeconds }) => {
      button.textContent = remainingSeconds > 0 ? `Замер: ${remainingSeconds} с` : 'Завершаем...';
    });
    onComplete(result);
  } catch (error) {
    console.error('Ошибка замера производительности:', error);
    showToast('Не удалось завершить замер');
  } finally {
    button.textContent = originalText;
    button.classList.remove('is-measuring');
    topButtons.forEach(item => { item.disabled = false; });
    measurementInProgress = false;
  }
}

function start() {
  loadingStatus.textContent = 'Готовим город...';
  sceneApp = createMetroCity(canvas, {
    onReady: api => {
      loading.classList.add('is-hidden');
      menu.show();
      panel.setState(api.optimizations.getState());
      const stats = api.getSceneStats();
      $('#stat-buildings').textContent = formatNumber(stats.buildings);
      $('#loading-status').textContent = 'Город готов';
    },
    onFrame: handleFrame,
    onError: error => {
      loadingStatus.textContent = `Ошибка загрузки: ${error.message}`;
    }
  });

  $('#back-to-menu').addEventListener('click', () => {
    workspace.classList.add('is-hidden');
    explanation.close();
    menu.show();
  });
  $('#toggle-time-of-day').addEventListener('click', event => {
    const mode = sceneApp.toggleTimeOfDay();
    const isNight = mode === 'night';
    $('#time-of-day-label').textContent = `Время суток: ${isNight ? 'ночь' : 'день'}`;
    event.currentTarget.setAttribute('aria-pressed', String(isNight));
    event.currentTarget.querySelector('kbd').textContent = isNight ? 'НОЧЬ' : 'ДЕНЬ';
    event.currentTarget.querySelector('.control-icon').textContent = isNight ? 'dark_mode' : 'brightness_5';
    if (sceneApp.optimizations.getState().baking) {
      showToast('Время изменено. Перезапеките освещение для нового времени суток.');
    } else {
      showToast(`Включено время суток: ${isNight ? 'ночь' : 'день'}`);
    }
  });
  $('#reset-camera').addEventListener('click', () => {
    sceneApp.resetCamera();
    showToast('Камера возвращена');
  });
  $('#reset-methods').addEventListener('click', () => {
    sceneApp.optimizations.reset();
    activeLesson = null;
    panel.setState(sceneApp.optimizations.getState());
    updateStatsFromScene();
    showToast('Все методы оптимизации выключены');
  });
  $('#rebake-lighting').addEventListener('click', () => {
    if (!sceneApp.optimizations.getState().baking) return;
    const result = sceneApp.optimizations.rebake();
    if (result) {
      updateStatsFromScene();
      showToast('Освещение пересчитано');
    }
  });
  $('#capture-baseline').addEventListener('click', event => {
    runTimedMeasurement(event.currentTarget, result => {
      compare.capture(result);
      showToast('Базовый замер за 5 секунд сохранён');
    });
  });
  $('#compare-results').addEventListener('click', event => {
    runTimedMeasurement(event.currentTarget, result => compare.open(result));
  });
  window.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      explanation.close();
      compare.close();
      aboutDialog.close();
    }
  });
}

requestAnimationFrame(start);
