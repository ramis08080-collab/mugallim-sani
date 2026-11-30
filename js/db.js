// Библиотека supabase-js (MIT) лежит в js/vendor и подключается в index.html
const { createClient } = window.supabase;
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

export const sb = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
});

export const session = { user: null, profile: null };

export async function loadSession() {
  const { data } = await sb.auth.getSession();
  session.user = data.session?.user ?? null;
  session.profile = null;
  if (session.user) {
    const cached = localStorage.getItem('ms:profile:' + session.user.id);
    if (cached) session.profile = JSON.parse(cached);
    try {
      const { data: p, error } = await sb.from('profiles').select('*').eq('id', session.user.id).single();
      if (!error && p) {
        session.profile = p;
        localStorage.setItem('ms:profile:' + p.id, JSON.stringify(p));
      }
    } catch (_) { /* офлайн — используем кэш */ }
    if (!session.profile) session.profile = { id: session.user.id, full_name: '', role: 'student' };
  }
  return session;
}

export const isStaff = () => ['teacher', 'admin'].includes(session.profile?.role);
export const isAdmin = () => session.profile?.role === 'admin';
