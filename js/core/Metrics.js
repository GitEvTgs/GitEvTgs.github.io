export class Metrics {
  constructor({ sampleInterval = 0.25, historyLength = 72, windowSeconds = 5 } = {}) {
    this.sampleInterval = sampleInterval;
    this.historyLength = historyLength;
    this.windowSeconds = windowSeconds;
    this.accumulator = 0;
    this.windowFrames = [];
    this.pendingMeasurements = new Set();
    this.history = { fps: [], frameTime: [] };
    this.latest = { fps: 0, frameTime: 0, drawCalls: 0, triangles: 0, geometries: 0, textures: 0 };
    this.lastSample = null;
  }

  update(delta, renderInfo, extras = {}) {
    if (Number.isFinite(delta) && delta > 0 && delta < 10) {
      const info = renderInfo || {};
      const render = info.render || {};
      const memory = info.memory || {};
      const frame = {
        delta,
        calls: Number(render.calls) || 0,
        triangles: Number(render.triangles) || 0,
        geometries: Number(memory.geometries) || 0,
        textures: Number(memory.textures) || 0,
        extras: { ...extras }
      };
      this.windowFrames.push(frame);

      let windowDuration = this.windowFrames.reduce((sum, item) => sum + item.delta, 0);
      while (this.windowFrames.length > 1 && windowDuration - this.windowFrames[0].delta >= this.windowSeconds) {
        windowDuration -= this.windowFrames[0].delta;
        this.windowFrames.shift();
      }

      this.#updatePendingMeasurements(frame);
      this.accumulator += delta;
    }

    if (this.accumulator < this.sampleInterval) return null;
    this.accumulator %= this.sampleInterval;

    const count = this.windowFrames.length;
    const elapsed = this.windowFrames.reduce((sum, item) => sum + item.delta, 0);
    const divisor = Math.max(1, count);
    const last = this.windowFrames.at(-1) || {};
    const average = key => this.windowFrames.reduce((sum, item) => sum + (Number(item[key]) || 0), 0) / divisor;

    this.latest = {
      fps: elapsed > 0 ? count / elapsed : 0,
      frameTime: count > 0 ? (elapsed / count) * 1000 : 0,
      drawCalls: average('calls'),
      triangles: average('triangles'),
      geometries: last.geometries || 0,
      textures: last.textures || 0,
      ready: elapsed >= this.windowSeconds,
      ...(last.extras || {})
    };

    this.history.fps.push(this.latest.fps);
    this.history.frameTime.push(this.latest.frameTime);
    for (const key of Object.keys(this.history)) {
      if (this.history[key].length > this.historyLength) this.history[key].shift();
    }
    this.lastSample = { ...this.latest };
    return this.lastSample;
  }

  measureFor(durationMs = 5000, onProgress = null) {
    const duration = Math.max(1, durationMs) / 1000;
    return new Promise(resolve => {
      this.pendingMeasurements.add({
        duration,
        elapsed: 0,
        frames: 0,
        calls: 0,
        triangles: 0,
        latest: null,
        lastProgressSecond: -1,
        onProgress,
        resolve
      });
    });
  }

  #updatePendingMeasurements(frame) {
    for (const measurement of [...this.pendingMeasurements]) {
      measurement.elapsed += frame.delta;
      measurement.frames++;
      measurement.calls += frame.calls;
      measurement.triangles += frame.triangles;
      measurement.latest = frame;

      const remaining = Math.max(0, measurement.duration - measurement.elapsed);
      const remainingSecond = Math.ceil(remaining);
      if (remainingSecond !== measurement.lastProgressSecond) {
        measurement.lastProgressSecond = remainingSecond;
        measurement.onProgress?.({
          elapsed: Math.min(measurement.elapsed, measurement.duration),
          remaining,
          remainingSeconds: remainingSecond
        });
      }

      if (measurement.elapsed < measurement.duration) continue;
      const last = measurement.latest || {};
      const divisor = Math.max(1, measurement.frames);
      const result = {
        fps: measurement.frames / measurement.elapsed,
        frameTime: (measurement.elapsed / divisor) * 1000,
        drawCalls: measurement.calls / divisor,
        triangles: measurement.triangles / divisor,
        geometries: last.geometries || 0,
        textures: last.textures || 0,
        ...(last.extras || {}),
        measuredSeconds: measurement.elapsed,
        frameCount: measurement.frames
      };
      this.pendingMeasurements.delete(measurement);
      measurement.resolve(result);
    }
  }

  snapshot() {
    return { ...this.latest };
  }
}
