create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '',
  role text not null default 'student' check (role in ('student','teacher','admin')),
  created_at timestamptz not null default now()
);

create table public.groups (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  teacher_id uuid not null references public.profiles(id) on delete cascade,
  join_code text not null unique default upper(substr(md5(random()::text),1,6)),
  created_at timestamptz not null default now()
);

create table public.group_members (
  group_id uuid not null references public.groups(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (group_id, student_id)
);
create index on public.group_members(student_id);

create table public.attempts (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  lesson_id text not null,
  exercise_type text not null,
  element_id text,
  correct boolean not null,
  is_test boolean not null default false,
  created_at timestamptz not null default now()
);
create index on public.attempts(user_id, created_at desc);

create table public.mastery (
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  element_id text not null,
  correct_count int not null default 0,
  wrong_count int not null default 0,
  streak int not null default 0,
  next_review timestamptz,
  updated_at timestamptz not null default now(),
  primary key (user_id, element_id)
);

create table public.lesson_progress (
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  lesson_id text not null,
  status text not null default 'started' check (status in ('started','passed')),
  best_score int not null default 0,
  passed_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (user_id, lesson_id)
);

create table public.reference_audio (
  element_id text primary key,
  path text not null,
  slow_path text,
  reciter text,
  approved boolean not null default false,
  uploaded_by uuid references public.profiles(id) on delete set null,
  approved_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);

create table public.submissions (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  lesson_id text not null,
  element_id text not null,
  audio_path text not null,
  status text not null default 'pending' check (status in ('pending','reviewed')),
  verdict text check (verdict in ('correct','minor','error')),
  error_type text,
  comment text,
  reviewer_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz
);
create index on public.submissions(student_id, created_at desc);

-- helper functions (перенесены в схему private следующей миграцией)
create or replace function public.my_role() returns text
language sql stable security definer set search_path = '' as $$
  select role from public.profiles where id = auth.uid()
$$;

create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select role in ('teacher','admin') from public.profiles where id = auth.uid()), false)
$$;

create or replace function public.teaches(student uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.group_members gm join public.groups g on g.id = gm.group_id
    where gm.student_id = student and g.teacher_id = auth.uid()
  ) or coalesce((select role = 'admin' from public.profiles where id = auth.uid()), false)
$$;

-- new user -> profile; very first user becomes admin
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, full_name, role)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'full_name', ''),
    case when exists (select 1 from public.profiles where role = 'admin') then 'student' else 'admin' end
  );
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- RPCs
create or replace function public.join_group(code text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare gid uuid;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  select id into gid from public.groups where join_code = upper(trim(code));
  if gid is null then raise exception 'Группа с таким кодом не найдена'; end if;
  insert into public.group_members(group_id, student_id) values (gid, auth.uid()) on conflict do nothing;
  return gid;
end $$;

create or replace function public.set_role(target uuid, new_role text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce((select role = 'admin' from public.profiles where id = auth.uid()), false) then
    raise exception 'Только администратор может менять роли';
  end if;
  if new_role not in ('student','teacher','admin') then raise exception 'bad role'; end if;
  update public.profiles set role = new_role where id = target;
end $$;

create or replace function public.find_user_by_email(mail text) returns table(id uuid, full_name text, role text)
language sql stable security definer set search_path = '' as $$
  select p.id, p.full_name, p.role from public.profiles p join auth.users u on u.id = p.id
  where lower(u.email) = lower(trim(mail))
    and coalesce((select role = 'admin' from public.profiles where id = auth.uid()), false)
$$;

revoke execute on function public.find_user_by_email(text) from anon, public;
revoke execute on function public.set_role(uuid,text) from anon, public;
revoke execute on function public.join_group(text) from anon, public;
grant execute on function public.find_user_by_email(text), public.set_role(uuid,text), public.join_group(text) to authenticated;
revoke execute on function public.handle_new_user() from anon, authenticated, public;

-- RLS
alter table public.profiles enable row level security;
alter table public.groups enable row level security;
alter table public.group_members enable row level security;
alter table public.attempts enable row level security;
alter table public.mastery enable row level security;
alter table public.lesson_progress enable row level security;
alter table public.reference_audio enable row level security;
alter table public.submissions enable row level security;

create policy "profiles read" on public.profiles for select to authenticated
  using (id = (select auth.uid()) or public.teaches(id));
create policy "profiles update own" on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));
revoke update on public.profiles from authenticated, anon;
grant update (full_name) on public.profiles to authenticated;

create policy "groups read" on public.groups for select to authenticated
  using (teacher_id = (select auth.uid())
         or exists (select 1 from public.group_members gm where gm.group_id = id and gm.student_id = (select auth.uid()))
         or public.my_role() = 'admin');
create policy "groups insert" on public.groups for insert to authenticated
  with check (teacher_id = (select auth.uid()) and public.is_staff());
create policy "groups update" on public.groups for update to authenticated
  using (teacher_id = (select auth.uid())) with check (teacher_id = (select auth.uid()));
create policy "groups delete" on public.groups for delete to authenticated
  using (teacher_id = (select auth.uid()));

create policy "members read" on public.group_members for select to authenticated
  using (student_id = (select auth.uid())
         or exists (select 1 from public.groups g where g.id = group_id and g.teacher_id = (select auth.uid()))
         or public.my_role() = 'admin');
create policy "members delete" on public.group_members for delete to authenticated
  using (student_id = (select auth.uid())
         or exists (select 1 from public.groups g where g.id = group_id and g.teacher_id = (select auth.uid())));

create policy "attempts own insert" on public.attempts for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy "attempts read" on public.attempts for select to authenticated
  using (user_id = (select auth.uid()) or public.teaches(user_id));

create policy "mastery own" on public.mastery for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "mastery teacher read" on public.mastery for select to authenticated
  using (public.teaches(user_id));

create policy "progress own" on public.lesson_progress for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "progress teacher read" on public.lesson_progress for select to authenticated
  using (public.teaches(user_id));

create policy "audio read" on public.reference_audio for select to anon, authenticated
  using (approved or public.is_staff());
create policy "audio staff insert" on public.reference_audio for insert to authenticated
  with check (public.is_staff());
create policy "audio staff update" on public.reference_audio for update to authenticated
  using (public.is_staff()) with check (public.is_staff());
create policy "audio staff delete" on public.reference_audio for delete to authenticated
  using (public.is_staff());

create policy "subm own insert" on public.submissions for insert to authenticated
  with check (student_id = (select auth.uid()) and status = 'pending' and verdict is null);
create policy "subm read" on public.submissions for select to authenticated
  using (student_id = (select auth.uid()) or public.teaches(student_id));
create policy "subm teacher review" on public.submissions for update to authenticated
  using (public.teaches(student_id)) with check (public.teaches(student_id));

-- storage
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('reference-audio','reference-audio', true, 20971520, array['audio/mpeg','audio/mp4','audio/aac','audio/ogg','audio/webm','audio/wav','audio/x-wav','audio/x-m4a']),
       ('submissions','submissions', false, 10485760, array['audio/webm','audio/ogg','audio/mp4','audio/mpeg','audio/wav','audio/aac'])
on conflict (id) do nothing;

create policy "ref audio staff write" on storage.objects for insert to authenticated
  with check (bucket_id = 'reference-audio' and public.is_staff());
create policy "ref audio staff update" on storage.objects for update to authenticated
  using (bucket_id = 'reference-audio' and public.is_staff());
create policy "ref audio staff delete" on storage.objects for delete to authenticated
  using (bucket_id = 'reference-audio' and public.is_staff());

create policy "subm upload own" on storage.objects for insert to authenticated
  with check (bucket_id = 'submissions' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "subm read own or teacher" on storage.objects for select to authenticated
  using (bucket_id = 'submissions' and (
    (storage.foldername(name))[1] = (select auth.uid())::text
    or public.teaches(((storage.foldername(name))[1])::uuid)));
