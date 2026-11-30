import { sb, session } from './db.js';
import { SUBMISSIONS_BUCKET } from './config.js';

export async function sendSubmission(lessonId, elementId, blob) {
  if (!session.user) throw new Error('нужно войти');
  if (!navigator.onLine) throw new Error('нет сети');
  const ext = (blob.type.split('/')[1] || 'webm').split(';')[0];
  const path = `${session.user.id}/${Date.now()}-${elementId}.${ext}`;
  const up = await sb.storage.from(SUBMISSIONS_BUCKET).upload(path, blob, { contentType: blob.type.split(';')[0] || 'audio/webm' });
  if (up.error) throw up.error;
  const ins = await sb.from('submissions').insert({ lesson_id: lessonId, element_id: elementId, audio_path: path });
  if (ins.error) throw ins.error;
}
