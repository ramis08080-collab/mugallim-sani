create schema if not exists private;
grant usage on schema private to authenticated, anon;

create or replace function private.my_role() returns text
language sql stable security definer set search_path = '' as $$
  select role from public.profiles where id = auth.uid()
$$;
create or replace function private.is_staff() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select role in ('teacher','admin') from public.profiles where id = auth.uid()), false)
$$;
create or replace function private.teaches(student uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.group_members gm join public.groups g on g.id = gm.group_id
    where gm.student_id = student and g.teacher_id = auth.uid()
  ) or coalesce((select role = 'admin' from public.profiles where id = auth.uid()), false)
$$;
create or replace function private.in_group(gid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.group_members where group_id = gid and student_id = auth.uid())
$$;
create or replace function private.owns_group(gid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.groups where id = gid and teacher_id = auth.uid())
$$;
revoke all on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated;

-- recreate policies with private helpers
drop policy "profiles read" on public.profiles;
create policy "profiles read" on public.profiles for select to authenticated
  using (id = (select auth.uid()) or private.teaches(id));

drop policy "groups read" on public.groups;
create policy "groups read" on public.groups for select to authenticated
  using (teacher_id = (select auth.uid()) or private.in_group(id) or private.my_role() = 'admin');
drop policy "groups insert" on public.groups;
create policy "groups insert" on public.groups for insert to authenticated
  with check (teacher_id = (select auth.uid()) and private.is_staff());

drop policy "members read" on public.group_members;
create policy "members read" on public.group_members for select to authenticated
  using (student_id = (select auth.uid()) or private.owns_group(group_id) or private.my_role() = 'admin');
drop policy "members delete" on public.group_members;
create policy "members delete" on public.group_members for delete to authenticated
  using (student_id = (select auth.uid()) or private.owns_group(group_id));

drop policy "attempts read" on public.attempts;
create policy "attempts read" on public.attempts for select to authenticated
  using (user_id = (select auth.uid()) or private.teaches(user_id));
drop policy "mastery teacher read" on public.mastery;
create policy "mastery teacher read" on public.mastery for select to authenticated using (private.teaches(user_id));
drop policy "progress teacher read" on public.lesson_progress;
create policy "progress teacher read" on public.lesson_progress for select to authenticated using (private.teaches(user_id));

drop policy "audio read" on public.reference_audio;
create policy "audio read anon" on public.reference_audio for select to anon using (approved);
create policy "audio read auth" on public.reference_audio for select to authenticated using (approved or private.is_staff());
drop policy "audio staff insert" on public.reference_audio;
create policy "audio staff insert" on public.reference_audio for insert to authenticated with check (private.is_staff());
drop policy "audio staff update" on public.reference_audio;
create policy "audio staff update" on public.reference_audio for update to authenticated using (private.is_staff()) with check (private.is_staff());
drop policy "audio staff delete" on public.reference_audio;
create policy "audio staff delete" on public.reference_audio for delete to authenticated using (private.is_staff());

drop policy "subm read" on public.submissions;
create policy "subm read" on public.submissions for select to authenticated
  using (student_id = (select auth.uid()) or private.teaches(student_id));
drop policy "subm teacher review" on public.submissions;
create policy "subm teacher review" on public.submissions for update to authenticated
  using (private.teaches(student_id)) with check (private.teaches(student_id));

drop policy "ref audio staff write" on storage.objects;
create policy "ref audio staff write" on storage.objects for insert to authenticated
  with check (bucket_id = 'reference-audio' and private.is_staff());
drop policy "ref audio staff update" on storage.objects;
create policy "ref audio staff update" on storage.objects for update to authenticated
  using (bucket_id = 'reference-audio' and private.is_staff());
drop policy "ref audio staff delete" on storage.objects;
create policy "ref audio staff delete" on storage.objects for delete to authenticated
  using (bucket_id = 'reference-audio' and private.is_staff());
drop policy "subm read own or teacher" on storage.objects;
create policy "subm read own or teacher" on storage.objects for select to authenticated
  using (bucket_id = 'submissions' and (
    (storage.foldername(name))[1] = (select auth.uid())::text
    or private.teaches(((storage.foldername(name))[1])::uuid)));

drop function public.my_role();
drop function public.is_staff();
drop function public.teaches(uuid);
