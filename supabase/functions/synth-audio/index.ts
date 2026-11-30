// Черновая озвучка через Azure Speech. Ключ хранится в секретах Supabase и в браузер не попадает.
// Вызов: POST { items: [{ id, ar }], voice? } от преподавателя или администратора.
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } });
const escXml = (s: string) => s.replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]!));

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  const key = Deno.env.get('AZURE_SPEECH_KEY');
  const region = Deno.env.get('AZURE_SPEECH_REGION');
  if (!key || !region) return json({ error: 'Не заданы секреты AZURE_SPEECH_KEY и AZURE_SPEECH_REGION' }, 500);

  const url = Deno.env.get('SUPABASE_URL')!;
  const userClient = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } });
  const { data: u } = await userClient.auth.getUser();
  if (!u?.user) return json({ error: 'Нужно войти' }, 401);
  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data: prof } = await admin.from('profiles').select('role').eq('id', u.user.id).single();
  if (!prof || !['teacher', 'admin'].includes(prof.role)) return json({ error: 'Только для преподавателей' }, 403);

  const body = await req.json().catch(() => ({}));
  const items: { id: string; ar: string }[] = (body.items || []).slice(0, 40);
  const voice = /^ar-[A-Z]{2}-[A-Za-z]+Neural$/.test(body.voice || '') ? body.voice : 'ar-SA-HamedNeural';
  const results: Record<string, string> = {};
  for (const it of items) {
    if (!/^[a-z]+-[a-z0-9-]+$/.test(it.id) || typeof it.ar !== 'string' || it.ar.length > 60) { results[it.id] = 'bad input'; continue; }
    const ssml = `<speak version="1.0" xml:lang="ar-SA"><voice name="${voice}"><prosody rate="-20%">${escXml(it.ar)}</prosody></voice></speak>`;
    const r = await fetch(`https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
      method: 'POST',
      headers: { 'Ocp-Apim-Subscription-Key': key, 'Content-Type': 'application/ssml+xml', 'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3', 'User-Agent': 'mugallim-sani' },
      body: ssml,
    });
    if (!r.ok) { results[it.id] = `azure ${r.status}: ${(await r.text()).slice(0, 120)}`; continue; }
    const audio = new Uint8Array(await r.arrayBuffer());
    const path = `synth/${it.id}.mp3`;
    const up = await admin.storage.from('reference-audio').upload(path, audio, { contentType: 'audio/mpeg', upsert: true });
    if (up.error) { results[it.id] = 'storage: ' + up.error.message; continue; }
    const { error } = await admin.from('synth_audio').upsert({ element_id: it.id, path, voice, enabled: true, created_at: new Date().toISOString() });
    results[it.id] = error ? 'db: ' + error.message : 'ok';
  }
  return json({ voice, results });
});
