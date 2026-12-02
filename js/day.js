// Дневная норма: 5 шагов (знакомство → произношение → практика → повторение → итоговая проверка).
// Алгоритм перенесён из «Класса арабского»; единица нормы — элемент урока (буква, слог, слово, пример правила, бейт).
import { h, ar, arHl, shuffle, toast } from './ui.js';
import { course, el, lessonElements, knownUpTo, quranRef } from './content.js';
import { state, saveState, syncDay, lessonStatus, dueNow, dayKey, streak, recordAnswer } from './store.js';
import { chooseSpec, runSequence, recorderWidget } from './exercises.js';
import { hasAudio, play } from './audio.js';
import { NORMS, DAY_STEPS } from './config.js';

export const normLevel = () => NORMS.find((n) => n.id === state.norm) || null;

// Текущий урок: первый открытый и ещё не пройденный
export function currentLesson() {
  return course.lessons.find((l) => l.kind !== 'entry' && ['current', 'open'].includes(lessonStatus(l))) || null;
}

// Новые элементы на сегодня: по порядку текущего урока, ещё не начатые; бейты — в пределах дневного лимита
function pickNew(norm) {
  const lesson = currentLesson();
  if (!lesson) return { lesson: null, ids: [] };
  const fresh = lessonElements(lesson).filter((e) => !state.mastery[e.id] && e.kind !== 'name');
  const bayts = fresh.filter((e) => e.kind === 'bayt').slice(0, norm.bayts);
  const rest = fresh.filter((e) => e.kind !== 'bayt').slice(0, Math.max(0, norm.fresh - bayts.length * 3));
  return { lesson, ids: [...bayts, ...rest].map((e) => e.id) };
}

// День создаётся один раз: повторный вход возвращает тот же набор
export function today() {
  const norm = normLevel();
  if (!norm) return null;
  const key = dayKey();
  if (state.day?.date === key && (state.day.fresh.length || state.day.review.length || state.day.done)) return state.day;
  const { lesson, ids } = pickNew(norm);
  const review = dueNow().filter((e) => !ids.includes(e.id)).slice(0, norm.review).map((e) => e.id);
  state.day = { date: key, lesson: lesson?.id || null, fresh: ids, review, steps: {}, done: false };
  saveState();
  return state.day;
}

// Какие шаги нужны сегодня: без новых элементов остаётся только повторение
export function neededSteps(day) {
  return DAY_STEPS.filter(([id]) => (id === 'review' ? day.review.length : day.fresh.length));
}
export const stepsDone = (day) => neededSteps(day).filter(([id]) => day.steps[id]).length;

function markStep(day, id) {
  day.steps[id] = true;
  if (neededSteps(day).every(([s]) => day.steps[s]) && !day.done) {
    day.done = true;
    state.days[day.date] = { ...(state.days[day.date] || {}), done: true };
  }
  saveState();
  syncDay();
}

// «Ещё порция» сверх нормы: новый набор на тот же день
export function extraPortion() {
  const norm = normLevel();
  const { lesson, ids } = pickNew(norm);
  if (!ids.length) return false;
  state.day = { date: dayKey(), lesson: lesson.id, fresh: ids, review: [], steps: {}, done: state.day?.done || false, extra: true };
  saveState();
  return true;
}

function showElement(e) {
  if (e.kind === 'bayt') return h('div', h('div.bayt-ar', { lang: 'ar', style: 'justify-content:center;font-size:30px' }, h('span', e.sadr), h('span.bayt-sep', '٭'), h('span', e.ajuz)),
    h('p', { style: 'text-align:center' }, e.tr || ''), h('p.muted.small', { style: 'text-align:center' }, e.label));
  if (e.kind === 'rule') { const ref = quranRef(e); return h('div.prompt.rule-q', arHl(e.ar, e.hl), h('p', h('b', e.label)), ref ? h('p.muted.small', 'Из Корана: ' + ref) : null); }
  return h('div.prompt', ar(e.ar), h('p', { style: 'font-size:22px;margin:6px 0 0' }, e.label ? `«${e.label}»` : ''));
}

// Шаг 1. Знакомство: каждый новый элемент крупно, с пояснением и звуком
function stepIntro(root, day, lesson, next) {
  const els = day.fresh.map(el).filter(Boolean);
  let i = 0;
  const draw = () => {
    root.innerHTML = '';
    const e = els[i];
    root.append(h('div.ex-head', h('b', 'Знакомство'), h('span.muted.small', `${i + 1} из ${els.length}`)),
      h('div.card', showElement(e),
        h('div.row', { style: 'justify-content:center;margin-top:10px' }, hasAudio(e.id) ? h('button.btn.secondary', { type: 'button', onclick: () => play(e.id) }, '▶ Слушать') : h('span.notice', 'Запись чтеца ещё не загружена.')),
        h('div.row', { style: 'margin-top:14px' }, h('button.btn', { type: 'button', onclick: () => { i++; i < els.length ? draw() : next(); } }, i + 1 < els.length ? 'Дальше' : 'К произношению →'),
          lesson ? h('a.btn.secondary', { href: `#/lesson/${lesson.id}/learn` }, 'Объяснение урока') : null)));
  };
  draw();
}

function run(root, specs, lesson, title, opts, next) {
  if (!specs.length) return next();
  runSequence(root, specs, { lesson, title, onDone: next, ...opts });
}

export function viewDay(root) {
  root.innerHTML = '';
  const day = today();
  if (!day) { location.hash = '#/'; return; }
  const lesson = (day.lesson && course.lessonById.get(day.lesson)) || currentLesson() || course.lessons[0];
  const fresh = day.fresh.map(el).filter(Boolean), review = day.review.map(el).filter(Boolean);
  const pool = [...new Set([...knownUpTo(lesson.id), ...lessonElements(lesson)])];
  const body = h('div');
  root.append(h('h1', day.extra ? 'Дополнительная порция' : 'Норма на сегодня'), body);
  const specsFor = (list, n) => list.map((e) => chooseSpec(e, pool, n)).filter(Boolean);
  const order = neededSteps(day).map(([id]) => id);
  const go = () => {
    const id = order.find((s) => !day.steps[s]);
    const done = (s) => () => { markStep(day, s); go(); };
    if (!id) return finish();
    if (id === 'intro') return stepIntro(body, day, lesson, done('intro'));
    if (id === 'pron') return run(body, fresh.map((e) => ({ type: 'read', target: e, srs: false })), lesson, 'Произношение', { srs: false }, done('pron'));
    if (id === 'practice') return run(body, [...specsFor(fresh, 2), ...specsFor(shuffle(fresh), 4)], lesson, 'Практика', { srs: false }, done('practice'));
    if (id === 'review') return run(body, specsFor(review, 4), lesson, 'Повторение', { rate: true }, done('review'));
    if (id === 'final') return run(body, specsFor(shuffle(fresh), 4), lesson, 'Итоговая проверка', { test: true }, () => {
      // элемент, для которого вопрос составить нельзя (например, первая буква — не с чем сравнить), входит в повторение без вопроса
      for (const e of fresh) if (!state.mastery[e.id]) recordAnswer({ lesson: lesson.id, type: 'seen', el: e.id, ok: true });
      done('final')();
    });
  };
  const finish = () => {
    body.innerHTML = '';
    const left = lessonElements(lesson).filter((e) => !state.mastery[e.id] && e.kind !== 'name').length;
    body.append(h('div.card.stack', h('h2', { style: 'margin:0' }, 'Норма выполнена'), h('p', `Серия: ${streak()} дн. подряд. Новые элементы вернутся на повторение завтра.`),
      left ? h('p.muted', `В текущем уроке осталось новых элементов: ${left}.`) : h('p', 'Все элементы текущего урока пройдены. Сдайте тест урока, чтобы открыть следующий.'),
      h('div.row', !left && lessonStatus(lesson) !== 'passed' ? h('a.btn', { href: `#/lesson/${lesson.id}/practice` }, 'К тесту урока →') : null,
        left ? h('button.btn.secondary', { type: 'button', onclick: () => { if (extraPortion()) viewDay(root); else toast('Новых элементов пока нет.'); } }, 'Ещё порция') : null,
        h('a.btn.secondary', { href: '#/' }, 'На главную'))));
  };
  go();
}
