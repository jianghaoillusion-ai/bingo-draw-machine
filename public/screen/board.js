// 號碼牆：本場全部號碼，開過的亮起來。
import { colorOf } from './balls.js';

const $ = id => document.getElementById(id);
let range = '';

export function renderBoard({ min, max, drawn }, highlight) {
  const total = max - min + 1;
  if (range !== `${min}-${max}`) {
    range = `${min}-${max}`;
    const cols = total <= 30 ? Math.ceil(Math.sqrt(total * 1.6)) : 10;
    $('grid').style.setProperty('--cols', cols);
    $('grid').style.setProperty('--rows', Math.ceil(total / cols));
    $('grid').replaceChildren(...Array.from({ length: total }, (_, i) => {
      const s = document.createElement('span'); s.textContent = min + i; s.style.setProperty('--ball', colorOf(min + i)); return s;
    }));
  }
  const on = new Set(drawn);
  for (const s of $('grid').children) {
    const n = Number(s.textContent);
    s.classList.toggle('on', on.has(n));
    s.classList.toggle('new', n === highlight);
  }
  $('count').textContent = `已開 ${drawn.length} 顆`;
  if (highlight) {
    $('latestBall').dataset.n = highlight;
    $('latestBall').style.setProperty('--ball', colorOf(highlight));
    $('latestSeq').textContent = `第 ${drawn.length} 顆`;
  }
}

export function renderBrand({ title, logo }) {
  $('title').textContent = title;
  $('logo').hidden = !logo;
  if (logo) $('logo').src = logo;
}
