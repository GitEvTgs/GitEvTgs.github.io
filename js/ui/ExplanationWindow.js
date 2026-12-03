import { LESSON_MAP } from './LessonData.js';

export class ExplanationWindow {
  constructor(root, onPractice = () => {}) {
    this.root = root;
    this.current = null;
    this.onPractice = onPractice;
    this.fromMenu = false;
    this.root.querySelector('#close-modal').addEventListener('click', () => this.close());
    this.root.querySelector('#modal-done').addEventListener('click', () => this.close());
    this.root.querySelector('#modal-open-practice').addEventListener('click', () => {
      if (!this.current) return;
      const id = this.current.id;
      this.close();
      this.onPractice(id);
    });
    this.root.addEventListener('click', event => {
      if (event.target === this.root) this.close();
    });
    this.root.querySelector('#copy-unity-code').addEventListener('click', async () => {
      if (!this.current) return;
      try {
        await navigator.clipboard.writeText(this.current.unity);
        this.root.querySelector('#copy-unity-code').textContent = 'Скопировано';
      } catch {
        this.root.querySelector('#copy-unity-code').textContent = 'Не удалось';
      }
      setTimeout(() => { this.root.querySelector('#copy-unity-code').textContent = 'Копировать'; }, 1400);
    });
  }

  open(id, enabled = false, { fromMenu = false } = {}) {
    const lesson = LESSON_MAP[id];
    if (!lesson) return;
    this.current = lesson;
    this.fromMenu = fromMenu;
    this.root.querySelector('#modal-number').textContent = lesson.number;
    this.root.querySelector('#modal-title').textContent = lesson.title;
    this.root.querySelector('#modal-subtitle').textContent = `${lesson.full} · ${lesson.ru}`;
    this.root.querySelector('#modal-summary').textContent = lesson.summary;
    this.root.querySelector('#modal-changes').innerHTML = lesson.changes.map(item => `<li>${item}</li>`).join('');
    this.root.querySelector('#modal-code').textContent = lesson.unity;
    this.root.querySelector('#modal-note').textContent = lesson.note;
    this.root.querySelector('#modal-status').textContent = enabled ? 'ВКЛЮЧЕНО В СЦЕНЕ' : (fromMenu ? 'ПРЕДПРОСМОТР УРОКА' : 'МЕТОД ВЫКЛЮЧЕН');
    this.root.querySelector('#modal-done').textContent = fromMenu ? 'Вернуться к урокам' : 'Закрыть';
    this.root.querySelector('#modal-open-practice').classList.toggle('is-hidden', !fromMenu);
    this.root.querySelector('#copy-unity-code').textContent = 'Копировать';
    this.root.classList.remove('is-hidden');
  }

  close() { this.root.classList.add('is-hidden'); }
}
