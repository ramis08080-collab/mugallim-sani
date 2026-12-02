// Учебный материал хранится данными в content/course.json.
// Новый модуль добавляется в этот файл без изменения кода.
import { translateCourse } from './i18n.js';

export const course = { data: null, lessons: [], elements: new Map(), lessonById: new Map() };

export async function loadCourse() {
  const res = await fetch('content/course.json', { cache: 'no-cache' }).catch(() => null);
  const data = res && res.ok ? await res.json() : JSON.parse(localStorage.getItem('ms:course') || 'null');
  if (!data) throw new Error('Не удалось загрузить учебный материал');
  localStorage.setItem('ms:course', JSON.stringify(data));
  course.source = data;
  course.full = data;
  index({ ...data, modules: data.modules.filter((m) => m.status !== 'draft') });
  return course;
}

// Подставить перевод (или вернуть русский текст, если map пуст)
export function applyLanguage(map, staff) {
  course.full = translateCourse(course.source, map);
  applyVisibility(staff);
}

// Черновые модули (status: 'draft') видят только преподаватели — до проверки материала.
export function applyVisibility(staff) {
  if (!course.full) return;
  index({ ...course.full, modules: course.full.modules.filter((m) => staff || m.status !== 'draft') });
}

function index(data) {
  course.data = data;
  course.lessons = [];
  course.elements.clear();
  course.lessonById.clear();
  for (const a of data.alphabet) course.elements.set(a.id, { ...a, kind: 'name', lesson: null });
  for (const m of data.modules) {
    for (const l of m.lessons) {
      l.module = m.id;
      course.lessons.push(l);
      course.lessonById.set(l.id, l);
      for (const letter of l.letters || []) {
        const el = course.elements.get(letter.audio);
        course.elements.set(letter.audio, { ...el, id: letter.audio, ar: letter.ar, label: letter.label, kind: 'letter', group: letter.label, lesson: l.id });
      }
      for (const it of l.items || []) course.elements.set(it.id, { ...it, kind: it.kind || 'syllable', lesson: l.id });
      for (const r of l.recite || []) course.elements.set(r.id, { ...r, kind: 'recite', lesson: l.id });
      if (l.examRead) course.elements.set(l.examRead.id, { id: l.examRead.id, ar: l.examRead.name_ar, label: l.examRead.label, kind: 'recite', lesson: l.id });
      for (const b of l.suras || []) course.elements.set('sura-' + b.sura, { id: 'sura-' + b.sura, ar: b.name_ar, label: 'сура ' + b.name_ru, kind: 'sura', lesson: l.id });
    }
  }
}

export const levelOf = (lesson) => course.data.modules.find((m) => m.id === lesson.module)?.level || 1;

export const el = (id) => course.elements.get(id);

// Элементы, введённые в уроке (буквы + слоги/слова)
export function lessonElements(lesson) {
  const ids = [...(lesson.letters || []).map((x) => x.audio), ...(lesson.items || []).map((x) => x.id)];
  return ids.map(el);
}

// Всё, что ученик уже видел к концу урока (для вариантов ответа и повторения)
export function knownUpTo(lessonId) {
  const out = [];
  for (const l of course.lessons) {
    out.push(...lessonElements(l));
    if (l.id === lessonId) break;
  }
  return out;
}

// Все учебные элементы курса (для процента освоения)
export const courseElements = () => course.lessons.flatMap(lessonElements);

export function moduleElements(moduleId) {
  const m = course.data.modules.find((x) => x.id === moduleId);
  return m ? m.lessons.flatMap(lessonElements) : [];
}

export function moduleOf(lessonId) {
  return course.data.modules.find((m) => m.lessons.some((l) => l.id === lessonId));
}

export function nextLesson(lessonId) {
  const i = course.lessons.findIndex((l) => l.id === lessonId);
  return course.lessons[i + 1] || null;
}

export const lessonRules = (e) => course.lessonById.get(e.lesson)?.rules || [];

export function quranRef(e) {
  return e?.quran ? `сура «${e.quran.sura}», ${e.quran.number}:${e.quran.ayah}` : '';
}

// Все элементы уровня (для экзамена уровня)
export function levelElements(level) {
  return course.data.modules.filter((m) => (m.level || 1) === level).flatMap((m) => m.lessons.flatMap(lessonElements));
}
