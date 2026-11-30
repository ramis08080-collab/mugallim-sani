create table public.synth_audio (
  element_id text primary key,
  path text not null,
  voice text not null,
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.synth_audio enable row level security;
create policy "synth read anon" on public.synth_audio for select to anon using (enabled);
create policy "synth read auth" on public.synth_audio for select to authenticated using (enabled or private.is_staff());
create policy "synth staff update" on public.synth_audio for update to authenticated using (private.is_staff()) with check (private.is_staff());
create policy "synth staff delete" on public.synth_audio for delete to authenticated using (private.is_staff());
-- вставку делает только серверная функция (service role)
