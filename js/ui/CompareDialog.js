function formatValue(value, digits = 1) {
  if (!Number.isFinite(value)) return '—';
  return value.toLocaleString('ru-RU', { maximumFractionDigits: digits, minimumFractionDigits: digits });
}

export class CompareDialog {
  constructor(root, onClose) {
    this.root = root;
    this.onClose = onClose;
    this.baseline = null;
    this.capturedAt = null;
    root.querySelector('#close-compare').addEventListener('click', () => this.close());
    root.querySelector('#compare-done').addEventListener('click', () => this.close());
    root.addEventListener('click', event => { if (event.target === root) this.close(); });
  }

  capture(stats) {
    this.baseline = { ...stats };
    this.capturedAt = new Date();
    return this.baseline;
  }

  open(current) {
    const host = this.root.querySelector('#comparison-content');
    const timeLabel = this.root.querySelector('#baseline-time');
    if (!this.baseline) {
      host.innerHTML = '<div class="empty-baseline">Базовый замер ещё не сохранён. Сначала нажмите «Снять базу · 5 с». Затем примените методы и запустите сравнение.</div>';
      timeLabel.textContent = 'Базовый замер ещё не создан.';
    } else {
      const rows = [
        ['Средний FPS', this.baseline.fps, current.fps, true],
        ['Frame Time (ms)', this.baseline.frameTime, current.frameTime, false],
        ['Draw Calls', this.baseline.drawCalls, current.drawCalls, false],
        ['Triangles', this.baseline.triangles, current.triangles, false],
        ['Geometries', this.baseline.geometries, current.geometries, false],
        ['Textures', this.baseline.textures, current.textures, false]
      ];
      host.innerHTML = `
        <table class="comparison-table">
          <thead><tr><th>ПОКАЗАТЕЛЬ</th><th>БАЗА</th><th>ТЕКУЩЕЕ</th><th>ИЗМЕНЕНИЕ</th></tr></thead>
          <tbody>${rows.map(([name, before, after, higherBetter]) => {
            const change = before ? ((after - before) / before) * 100 : 0;
            const improvement = higherBetter ? change : -change;
            const cls = improvement > 0.5 ? 'positive' : improvement < -0.5 ? 'negative' : '';
            const sign = change > 0 ? '+' : '';
            const digits = name === 'Triangles' || name === 'Draw Calls' || name === 'Geometries' || name === 'Textures' ? 0 : 1;
            return `<tr><td>${name}</td><td>${formatValue(before, digits)}</td><td>${formatValue(after, digits)}</td><td class="${cls}">${before ? `${sign}${formatValue(change, 1)}%` : '—'}</td></tr>`;
          }).join('')}</tbody>
        </table>`;
      timeLabel.textContent = `Базовый замер: ${this.capturedAt.toLocaleTimeString('ru-RU')} · 5 секунд · ${formatValue(this.baseline.frameCount || 0, 0)} кадров`; 
    }
    this.root.classList.remove('is-hidden');
  }

  close() { this.root.classList.add('is-hidden'); }
}
