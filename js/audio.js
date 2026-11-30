// Эталонные записи чтеца. Синтезированная речь не используется.
import { sb } from './db.js';
import { SUPABASE_URL, AUDIO_BUCKET } from './config.js';

export const audio = { index: {}, el: new Audio(), stopFlag: false };
audio.el.preload = 'auto';

export const settings = {
  get speed() { return Number(localStorage.getItem('ms:speed') || 1); },
  set speed(v) { localStorage.setItem('ms:speed', String(v)); },
  get repeat() { return localStorage.getItem('ms:repeat') || '1'; },   // '1' | '3' | 'loop'
  set repeat(v) { localStorage.setItem('ms:repeat', v); },
  get translit() { return localStorage.getItem('ms:translit') === '1'; },
  set translit(v) { localStorage.setItem('ms:translit', v ? '1' : '0'); },
};

export async function loadAudioIndex() {
  audio.index = JSON.parse(localStorage.getItem('ms:audio') || '{}');
  try {
    const { data, error } = await sb.from('reference_audio').select('*');
    if (!error && data) {
      audio.index = Object.fromEntries(data.map((r) => [r.element_id, r]));
      localStorage.setItem('ms:audio', JSON.stringify(audio.index));
    }
  } catch (_) { /* офлайн */ }
}

export const publicUrl = (path) => `${SUPABASE_URL}/storage/v1/object/public/${AUDIO_BUCKET}/${path.split('/').map(encodeURIComponent).join('/')}`;

// Для учеников есть только принятые записи (так отдаёт база). Преподаватель видит и непринятые.
export const hasAudio = (id) => !!audio.index[id];
export const isApproved = (id) => !!audio.index[id]?.approved;

function urlFor(id, slow) {
  const r = audio.index[id];
  if (!r) return null;
  return publicUrl(slow && r.slow_path ? r.slow_path : r.path);
}

function playOnce(src, rate) {
  return new Promise((resolve) => {
    const a = audio.el;
    a.pause();
    a.src = src;
    a.playbackRate = rate;
    a.preservesPitch = true; a.mozPreservesPitch = true; a.webkitPreservesPitch = true;
    const done = () => { a.onended = a.onerror = null; resolve(); };
    a.onended = done; a.onerror = done;
    a.play().catch(done);
  });
}

// Воспроизвести элемент с учётом настроек повтора и скорости
export async function play(id, { slow = false, times } = {}) {
  const src = urlFor(id, slow);
  if (!src) return false;
  stop(); audio.stopFlag = false;
  const r = audio.index[id];
  // если есть отдельная медленная запись — играем её с обычной скоростью
  const rate = slow && r.slow_path ? 1 : settings.speed;
  const rep = times ?? (settings.repeat === 'loop' ? Infinity : Number(settings.repeat));
  for (let i = 0; i < rep && !audio.stopFlag; i++) {
    await playOnce(src, rate);
    if (rep > 1) await new Promise((r) => setTimeout(r, 600));
  }
  return true;
}

export async function playSequence(ids, onItem) {
  stop(); audio.stopFlag = false;
  for (const id of ids) {
    if (audio.stopFlag) break;
    if (!hasAudio(id)) continue;
    onItem?.(id);
    await playOnce(urlFor(id), settings.speed);
    await new Promise((r) => setTimeout(r, 700));
  }
  onItem?.(null);
}

export function stop() { audio.stopFlag = true; audio.el.pause(); }

export function playBlob(blob) {
  return playOnce(URL.createObjectURL(blob), 1);
}

// ---- запись голоса ученика ----
export async function startRecording() {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find((m) => window.MediaRecorder?.isTypeSupported?.(m)) || '';
  const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  const chunks = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  rec.start();
  return {
    stop: () => new Promise((resolve) => {
      rec.onstop = () => { stream.getTracks().forEach((t) => t.stop()); resolve(new Blob(chunks, { type: rec.mimeType || 'audio/webm' })); };
      rec.stop();
    }),
  };
}
