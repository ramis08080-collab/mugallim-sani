// Сравнение синтезаторов: Azure, Google Chirp 3 HD, ElevenLabs.
// Ключи берутся только из секретов Supabase. Результат: MP3 в хранилище и строка в tts_samples.
// Приложение эти файлы не использует; голос по умолчанию не меняется.
// POST { set_version, engine: {id, provider, voice, model?, language?, rate?}, items: [{ id, ar }] } — только преподаватель/админ.
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } });
const escXml = (s: string) => s.replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]!));
const env = (k: string) => Deno.env.get(k) ?? '';

type Engine = { id: string; provider: 'azure' | 'google' | 'eleven'; voice: string; model?: string; language?: string; rate?: string | number };
type Out = { audio?: Uint8Array; error?: string; params: Record<string, unknown> };

async function azure(e: Engine, text: string): Promise<Out> {
  const key = env('AZURE_SPEECH_KEY'), region = env('AZURE_SPEECH_REGION');
  if (!key || !region) return { error: 'нет секретов AZURE_SPEECH_KEY / AZURE_SPEECH_REGION', params: {} };
  if (!/^ar-[A-Z]{2}-[A-Za-z]+Neural$/.test(e.voice)) return { error: 'недопустимый голос Azure', params: {} };
  const rate = /^-?\d{1,2}%$/.test(String(e.rate ?? '')) ? String(e.rate) : '0%';
  const ssml = `<speak version="1.0" xml:lang="ar-SA"><voice name="${e.voice}"><prosody rate="${rate}">${escXml(text)}</prosody></voice></speak>`;
  const r = await fetch(`https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
    method: 'POST', body: ssml,
    headers: { 'Ocp-Apim-Subscription-Key': key, 'Content-Type': 'application/ssml+xml', 'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3', 'User-Agent': 'mugallim-sani' },
  });
  const params = { provider: 'azure', voice: e.voice, rate, format: 'audio-24khz-48kbitrate-mono-mp3' };
  if (!r.ok) return { error: `azure ${r.status}: ${(await r.text()).slice(0, 160)}`, params };
  return { audio: new Uint8Array(await r.arrayBuffer()), params };
}

async function google(e: Engine, text: string): Promise<Out> {
  const key = env('GOOGLE_TTS_API_KEY');
  if (!key) return { error: 'нет секрета GOOGLE_TTS_API_KEY', params: {} };
  if (!/^ar-XA-Chirp3-HD-[A-Za-z]+$/.test(e.voice)) return { error: 'недопустимый голос Google', params: {} };
  const rate = typeof e.rate === 'number' && e.rate >= 0.5 && e.rate <= 2 ? e.rate : 1;
  const call = async (withRate: boolean) => fetch(`https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(key)}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ input: { text }, voice: { languageCode: 'ar-XA', name: e.voice }, audioConfig: { audioEncoding: 'MP3', ...(withRate ? { speakingRate: rate } : {}) } }),
  });
  let r = await call(true), usedRate: number | null = rate;
  if (!r.ok && r.status === 400) { const t = await r.text(); if (/speak(ing)?_?rate/i.test(t)) { r = await call(false); usedRate = null; } else return { error: `google 400: ${t.slice(0, 200)}`, params: {} }; }
  const params = { provider: 'google', voice: e.voice, languageCode: 'ar-XA', speakingRate: usedRate, format: 'MP3' };
  if (!r.ok) return { error: `google ${r.status}: ${(await r.text()).slice(0, 200)}`, params };
  const j = await r.json();
  const bin = atob(j.audioContent || '');
  return { audio: Uint8Array.from(bin, (c) => c.charCodeAt(0)), params };
}

async function eleven(e: Engine, text: string): Promise<Out> {
  const key = env('ELEVENLABS_API_KEY');
  if (!key) return { error: 'нет секрета ELEVENLABS_API_KEY', params: {} };
  const voice = e.voice === 'secret:ELEVENLABS_VOICE_ID' ? env('ELEVENLABS_VOICE_ID') : e.voice;
  if (!/^[A-Za-z0-9]{10,40}$/.test(voice)) return { error: 'не задан голос: секрет ELEVENLABS_VOICE_ID', params: {} };
  const model = ['eleven_v3', 'eleven_multilingual_v2'].includes(e.model ?? '') ? e.model! : 'eleven_multilingual_v2';
  const call = async (withLang: boolean) => fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voice}?output_format=mp3_44100_128`, {
    method: 'POST', headers: { 'xi-api-key': key, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
    body: JSON.stringify({ text, model_id: model, ...(withLang ? { language_code: 'ar' } : {}) }),
  });
  let r = await call(true), lang: string | null = 'ar';
  if (!r.ok && (r.status === 400 || r.status === 422)) { const t = await r.text(); if (/language/i.test(t)) { r = await call(false); lang = null; } else return { error: `eleven ${r.status}: ${t.slice(0, 200)}`, params: {} }; }
  const params = { provider: 'eleven', model, voice_id: voice, language_code: lang, format: 'mp3_44100_128' };
  if (!r.ok) return { error: `eleven ${r.status}: ${(await r.text()).slice(0, 200)}`, params };
  return { audio: new Uint8Array(await r.arrayBuffer()), params };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  const url = env('SUPABASE_URL');
  const userClient = createClient(url, env('SUPABASE_ANON_KEY'), { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } });
  const { data: u } = await userClient.auth.getUser();
  if (!u?.user) return json({ error: 'Нужно войти' }, 401);
  const admin = createClient(url, env('SUPABASE_SERVICE_ROLE_KEY'));
  const { data: prof } = await admin.from('profiles').select('role').eq('id', u.user.id).single();
  if (!prof || !['teacher', 'admin'].includes(prof.role)) return json({ error: 'Только для преподавателей' }, 403);

  const body = await req.json().catch(() => ({}));
  const e: Engine = body.engine || {};
  const setv = String(body.set_version || '');
  if (!/^v\d{1,3}$/.test(setv) || !/^[a-z0-9-]{3,40}$/.test(e.id || '')) return json({ error: 'bad input' }, 400);
  const fn = { azure, google, eleven }[e.provider];
  if (!fn) return json({ error: 'неизвестный провайдер' }, 400);
  if (body.check) { // проверка ключа одним коротким фрагментом без сохранения
    const o = await fn(e, 'بَ');
    return json({ ok: !!o.audio, error: o.error ?? null });
  }
  const items: { id: string; ar: string }[] = (body.items || []).slice(0, 12);
  const results: Record<string, string> = {};
  for (const it of items) {
    if (!/^[a-z0-9-]{2,40}$/.test(it.id) || typeof it.ar !== 'string' || it.ar.length > 40) { results[it.id] = 'bad input'; continue; }
    const o = await fn(e, it.ar);
    if (!o.audio) { results[it.id] = o.error || 'ошибка'; continue; }
    const path = `tts-compare/${setv}/${e.id}/${it.id}.mp3`;
    const up = await admin.storage.from('reference-audio').upload(path, o.audio, { contentType: 'audio/mpeg', upsert: true });
    if (up.error) { results[it.id] = 'storage: ' + up.error.message; continue; }
    const { error } = await admin.from('tts_samples').upsert({ set_version: setv, engine: e.id, fragment_id: it.id, text: it.ar, params: o.params, path, bytes: o.audio.length, created_at: new Date().toISOString() },
      { onConflict: 'set_version,engine,fragment_id' });
    results[it.id] = error ? 'db: ' + error.message : 'ok';
  }
  return json({ results });
});
