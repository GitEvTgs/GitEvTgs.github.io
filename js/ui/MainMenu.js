import { LESSONS } from './LessonData.js';

export class MainMenu {
  constructor(root, onStart, onPreview) {
    this.root = root;
    this.onStart = onStart;
    this.onPreview = onPreview;
    this.grid = root.querySelector('#lesson-cards');
    this.grid.innerHTML = LESSONS.map(lesson => `
      <button class="lesson-card" type="button" data-lesson="${lesson.id}">
        <div class="lesson-card-top"><span class="lesson-number">УРОК ${lesson.number}</span><span class="lesson-arrow">↗</span></div>
        <h3>${lesson.title}</h3>
        <p>${lesson.short}</p>
        <span class="lesson-ru">${lesson.ru}</span>
      </button>
    `).join('');
    this.grid.addEventListener('click', event => {
      const button = event.target.closest('[data-lesson]');
      if (button) this.onPreview(button.dataset.lesson);
    });
    root.querySelector('#start-free').addEventListener('click', () => this.onStart());
  }

  show() { this.root.classList.remove('is-hidden'); }
  hide() { this.root.classList.add('is-hidden'); }
}
