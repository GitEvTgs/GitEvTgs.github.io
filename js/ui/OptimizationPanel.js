import { LESSONS } from './LessonData.js';

export class OptimizationPanel {
  constructor(root, { onToggle, onExplain, onToggleAll }) {
    this.root = root;
    this.onToggle = onToggle;
    this.onExplain = onExplain;
    this.onToggleAll = onToggleAll;
    this.list = root.querySelector('#method-list');
    this.inputs = new Map();
    this.render();
  }

  render() {
    this.list.innerHTML = LESSONS.map(lesson => `
      <div class="method-item" data-method-item="${lesson.id}">
        <input class="method-check" type="checkbox" data-method="${lesson.id}" aria-label="Включить ${lesson.title}">
        <span>
          <span class="method-name">${lesson.title}</span>
          <span class="method-description">${lesson.ru}</span>
        </span>
        <button class="method-info" type="button" data-explain="${lesson.id}" aria-label="Объяснение метода: ${lesson.title}" title="Объяснение метода"><span class="material-symbols-outlined" aria-hidden="true">?</span></button>
      </div>
    `).join('');

    this.list.querySelectorAll('[data-method]').forEach(input => {
      this.inputs.set(input.dataset.method, input);
      input.addEventListener('change', () => this.onToggle(input.dataset.method, input.checked));
      input.addEventListener('click', event => event.stopPropagation());
      const item = input.closest('.method-item');
      item.addEventListener('click', event => {
        if (event.target.closest('button') || event.target === input) return;
        input.checked = !input.checked;
        input.dispatchEvent(new Event('change', { bubbles: true }));
      });
    });

    this.list.querySelectorAll('[data-explain]').forEach(button => {
      button.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        this.onExplain(button.dataset.explain);
      });
    });

    this.root.querySelector('#toggle-all-methods').addEventListener('click', () => {
      const allEnabled = [...this.inputs.values()].every(input => input.checked);
      this.onToggleAll(!allEnabled);
    });
  }

  setState(state) {
    let active = 0;
    for (const [id, input] of this.inputs) {
      input.checked = Boolean(state[id]);
      input.closest('.method-item').classList.toggle('is-active', input.checked);
      if (input.checked) active++;
    }
    this.root.querySelector('#active-count').textContent = `${active} / 7`;
    const allEnabled = active === this.inputs.size;
    const toggleAll = this.root.querySelector('#toggle-all-methods');
    toggleAll.textContent = allEnabled ? 'Выключить все' : 'Включить все';
    toggleAll.setAttribute('aria-pressed', String(allEnabled));
    const rebake = this.root.querySelector('#rebake-lighting');
    rebake.classList.toggle('is-hidden', !state.baking);
    rebake.disabled = !state.baking;
  }
}
