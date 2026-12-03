export class PerformanceChart {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.fps = [];
    this.frameTime = [];
  }

  setData(history) {
    this.fps = [...(history.fps || [])];
    this.frameTime = [...(history.frameTime || [])];
    this.draw();
  }

  draw() {
    const { canvas, ctx } = this;
    const width = canvas.clientWidth || 900;
    const height = canvas.clientHeight || 80;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const pad = { left: 28, right: 34, top: 5, bottom: 13 };
    const plotW = width - pad.left - pad.right;
    const plotH = height - pad.top - pad.bottom;
    ctx.font = '8px Manrope, sans-serif';
    ctx.fillStyle = 'rgba(147,171,187,.68)';
    ctx.strokeStyle = 'rgba(154,188,211,.13)';
    ctx.lineWidth = 1;

    const fpsMax = Math.max(60, Math.ceil(Math.max(...this.fps, 60) / 30) * 30);
    const frameMax = Math.max(24, Math.ceil(Math.max(...this.frameTime, 20) / 8) * 8);
    for (let i = 0; i <= 3; i++) {
      const y = pad.top + (plotH / 3) * i;
      ctx.beginPath(); ctx.moveTo(pad.left, y); ctx.lineTo(width - pad.right, y); ctx.stroke();
      const value = Math.round(fpsMax - (fpsMax / 3) * i);
      ctx.fillText(String(value), 2, y + 3);
      const frameValue = Math.max(0, frameMax - (frameMax / 3) * i);
      ctx.textAlign = 'right';
      ctx.fillText(`${frameValue.toFixed(0)} ms`, width - 2, y + 3);
      ctx.textAlign = 'left';
    }
    ctx.fillStyle = 'rgba(147,171,187,.5)';
    ctx.fillText('FPS', 2, height - 1);
    ctx.textAlign = 'right';
    ctx.fillText('мс', width - 2, height - 1);
    ctx.textAlign = 'left';

    const drawLine = (values, max, color, dashed = false) => {
      if (values.length < 2) return;
      ctx.beginPath();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.8;
      ctx.setLineDash(dashed ? [4, 3] : []);
      values.forEach((value, index) => {
        const x = pad.left + (index / Math.max(1, values.length - 1)) * plotW;
        const y = pad.top + plotH - Math.max(0, Math.min(1, value / max)) * plotH;
        if (index === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      ctx.stroke();
      ctx.setLineDash([]);
    };
    drawLine(this.fps, fpsMax, '#54d4cb');
    // Frame Time is mapped to the same chart height with an independent scale.
    drawLine(this.frameTime, frameMax, '#e7b36d', true);

    if (this.fps.length < 2) {
      ctx.fillStyle = 'rgba(157,181,196,.65)';
      ctx.font = '9px Manrope, sans-serif';
      ctx.fillText('Собираем историю измерений...', pad.left + 8, pad.top + plotH / 2);
    }
  }
}
