create extension if not exists pgcrypto with schema extensions;

create type public.app_role as enum ('member', 'coach', 'admin');

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique
    check (username ~ '^[a-z0-9_][a-z0-9_. -]{2,39}$'),
  display_name text not null,
  role public.app_role not null default 'member',
  requested_role public.app_role,
  approval_status text
    check (approval_status is null or approval_status in ('pending', 'approved', 'rejected')),
  disabled boolean not null default false,
  created_at timestamptz not null default now(),
  check (requested_role is null or requested_role in ('member', 'coach'))
);

create table public.member_profiles (
  owner uuid primary key references public.profiles(id) on delete cascade,
  name text not null,
  role_title text not null default '',
  location text not null default '',
  goal text not null default '',
  bio text not null default '',
  photo_path text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.member_goals (
  owner uuid primary key references public.profiles(id) on delete cascade,
  goal_race jsonb,
  updated_at timestamptz not null default now(),
  check (goal_race is null or jsonb_typeof(goal_race) = 'object')
);

create table public.training_plans (
  owner uuid primary key references public.profiles(id) on delete cascade,
  plan jsonb not null check (jsonb_typeof(plan) = 'object'),
  saved_at timestamptz not null default now()
);

create table public.race_events (
  id text primary key default gen_random_uuid()::text,
  owner uuid not null references public.profiles(id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 120),
  event_date date not null,
  distance_km numeric(8, 3) not null check (distance_km > 0),
  time_seconds integer not null check (time_seconds > 0),
  created_at timestamptz not null default now()
);

create index race_events_owner_date_idx
  on public.race_events (owner, event_date desc);

create table public.coach_notes (
  owner uuid primary key references public.profiles(id) on delete cascade,
  actor uuid references public.profiles(id) on delete set null,
  note text not null check (length(note) <= 4000),
  updated_at timestamptz not null default now()
);

create table public.admin_audit (
  id uuid primary key default gen_random_uuid(),
  actor uuid references public.profiles(id) on delete set null,
  action text not null check (length(trim(action)) between 1 and 120),
  details text not null default '' check (length(details) <= 2000),
  occurred_at timestamptz not null default now()
);

create index admin_audit_occurred_at_idx
  on public.admin_audit (occurred_at desc);

create table public.singlet_designs (
  id text primary key,
  title text not null check (length(trim(title)) between 1 and 60),
  object_path text not null unique,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.singlet_names (
  design_id text primary key,
  title text not null check (length(trim(title)) between 1 and 60),
  updated_at timestamptz not null default now()
);

create table public.singlet_metadata (
  design_id text primary key,
  category text check (
    category is null or category in ('Team kit', 'Race day', 'Training', 'Special edition')
  ),
  featured boolean not null default false,
  updated_at timestamptz not null default now()
);

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = (select auth.uid())
      and p.role = 'admin'
      and p.disabled = false
  );
$$;

create or replace function public.is_active_user()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = (select auth.uid())
      and p.disabled = false
  );
$$;

revoke all on function public.is_admin() from public, anon;
revoke all on function public.is_active_user() from public, anon;
grant execute on function public.is_admin() to authenticated;
grant execute on function public.is_active_user() to authenticated;

create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_username text;
  requested public.app_role;
begin
  new_username := lower(coalesce(
    nullif(new.raw_user_meta_data ->> 'username', ''),
    split_part(coalesce(new.email, ''), '@', 1)
  ));
  new_username := regexp_replace(new_username, '[^a-z0-9_. -]', '', 'g');
  if new_username !~ '^[a-z0-9_][a-z0-9_. -]{2,39}$' then
    new_username := 'runner_' || substring(replace(new.id::text, '-', ''), 1, 12);
  end if;

  requested := case
    when new.raw_user_meta_data ->> 'requested_role' = 'coach' then 'coach'::public.app_role
    else null
  end;

  insert into public.profiles (id, username, display_name, role, requested_role, approval_status)
  values (
    new.id,
    new_username,
    coalesce(nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''), new_username),
    'member',
    requested,
    case when requested = 'coach' then 'pending' else null end
  );
  return new;
end;
$$;

revoke all on function public.handle_new_auth_user() from public, anon, authenticated;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_auth_user();

create or replace function public.admin_update_profile_access(
  target_user uuid,
  new_role public.app_role,
  is_disabled boolean,
  coach_status text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;
  if new_role = 'admin' then
    raise exception 'Admin roles must be provisioned by a trusted operator' using errcode = '42501';
  end if;
  if coach_status is not null and coach_status not in ('pending', 'approved', 'rejected') then
    raise exception 'Invalid coach status' using errcode = '22023';
  end if;

  update public.profiles
  set role = new_role,
      disabled = is_disabled,
      approval_status = coach_status
  where id = target_user
    and role <> 'admin';
end;
$$;

revoke all on function public.admin_update_profile_access(uuid, public.app_role, boolean, text)
  from public, anon;
grant execute on function public.admin_update_profile_access(uuid, public.app_role, boolean, text)
  to authenticated;

alter table public.profiles enable row level security;
alter table public.member_profiles enable row level security;
alter table public.member_goals enable row level security;
alter table public.training_plans enable row level security;
alter table public.race_events enable row level security;
alter table public.coach_notes enable row level security;
alter table public.admin_audit enable row level security;
alter table public.singlet_designs enable row level security;
alter table public.singlet_names enable row level security;
alter table public.singlet_metadata enable row level security;

revoke all on public.profiles, public.member_profiles, public.member_goals, public.training_plans,
  public.race_events, public.coach_notes, public.admin_audit,
  public.singlet_designs, public.singlet_names, public.singlet_metadata
  from anon, authenticated;

grant select on public.profiles to authenticated;
grant select on public.member_profiles to anon, authenticated;
grant insert, update, delete on public.member_profiles to authenticated;
grant select, insert, update, delete on public.member_goals to authenticated;
grant select, insert, update, delete on public.training_plans to authenticated;
grant select, insert, update, delete on public.race_events to authenticated;
grant select, insert, update, delete on public.coach_notes to authenticated;
grant select, insert on public.admin_audit to authenticated;
grant select, insert, update, delete on public.singlet_designs to anon, authenticated;
grant select, insert, update, delete on public.singlet_names to anon, authenticated;
grant select, insert, update, delete on public.singlet_metadata to anon, authenticated;

create policy "Users read their own profile and admins read all"
  on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select public.is_admin()));

create policy "Team profiles are publicly readable"
  on public.member_profiles for select to anon, authenticated
  using (true);
create policy "Members create their own profile"
  on public.member_profiles for insert to authenticated
  with check (
    (owner = (select auth.uid()) and (select public.is_active_user()))
    or (select public.is_admin())
  );
create policy "Members update their own profile"
  on public.member_profiles for update to authenticated
  using (
    (owner = (select auth.uid()) and (select public.is_active_user()))
    or (select public.is_admin())
  )
  with check (
    (owner = (select auth.uid()) and (select public.is_active_user()))
    or (select public.is_admin())
  );
create policy "Members delete their own profile"
  on public.member_profiles for delete to authenticated
  using ((owner = (select auth.uid()) and (select public.is_active_user())) or (select public.is_admin()));

create policy "Owners read their race goal and admins read all"
  on public.member_goals for select to authenticated
  using ((owner = (select auth.uid()) and (select public.is_active_user())) or (select public.is_admin()));
create policy "Owners save their race goal"
  on public.member_goals for insert to authenticated
  with check ((owner = (select auth.uid()) and (select public.is_active_user())) or (select public.is_admin()));
create policy "Owners update their race goal"
  on public.member_goals for update to authenticated
  using ((owner = (select auth.uid()) and (select public.is_active_user())) or (select public.is_admin()))
  with check ((owner = (select auth.uid()) and (select public.is_active_user())) or (select public.is_admin()));
create policy "Owners delete their race goal"
  on public.member_goals for delete to authenticated
  using ((owner = (select auth.uid()) and (select public.is_active_user())) or (select public.is_admin()));

create policy "Users read their own plan and admins read all"
  on public.training_plans for select to authenticated
  using ((owner = (select auth.uid()) and (select public.is_active_user())) or (select public.is_admin()));
create policy "Users create their own plan"
  on public.training_plans for insert to authenticated
  with check ((owner = (select auth.uid()) and (select public.is_active_user())) or (select public.is_admin()));
create policy "Users update their own plan"
  on public.training_plans for update to authenticated
  using ((owner = (select auth.uid()) and (select public.is_active_user())) or (select public.is_admin()))
  with check ((owner = (select auth.uid()) and (select public.is_active_user())) or (select public.is_admin()));
create policy "Users delete their own plan"
  on public.training_plans for delete to authenticated
  using ((owner = (select auth.uid()) and (select public.is_active_user())) or (select public.is_admin()));

create policy "Users read their own race events and admins read all"
  on public.race_events for select to authenticated
  using ((owner = (select auth.uid()) and (select public.is_active_user())) or (select public.is_admin()));
create policy "Users create their own race events"
  on public.race_events for insert to authenticated
  with check ((owner = (select auth.uid()) and (select public.is_active_user())) or (select public.is_admin()));
create policy "Users update their own race events"
  on public.race_events for update to authenticated
  using ((owner = (select auth.uid()) and (select public.is_active_user())) or (select public.is_admin()))
  with check ((owner = (select auth.uid()) and (select public.is_active_user())) or (select public.is_admin()));
create policy "Users delete their own race events"
  on public.race_events for delete to authenticated
  using ((owner = (select auth.uid()) and (select public.is_active_user())) or (select public.is_admin()));

create policy "Owners read their coach note and admins read all"
  on public.coach_notes for select to authenticated
  using ((owner = (select auth.uid()) and (select public.is_active_user())) or (select public.is_admin()));
create policy "Admins create coach notes"
  on public.coach_notes for insert to authenticated
  with check ((select public.is_admin()));
create policy "Admins update coach notes"
  on public.coach_notes for update to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));
create policy "Admins delete coach notes"
  on public.coach_notes for delete to authenticated
  using ((select public.is_admin()));

create policy "Admins read audit records"
  on public.admin_audit for select to authenticated
  using ((select public.is_admin()));
create policy "Admins add audit records"
  on public.admin_audit for insert to authenticated
  with check ((select public.is_admin()));

create policy "Singlet designs are publicly readable"
  on public.singlet_designs for select to anon, authenticated
  using (true);
create policy "Admins manage singlet designs"
  on public.singlet_designs for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

create policy "Singlet names are publicly readable"
  on public.singlet_names for select to anon, authenticated
  using (true);
create policy "Admins manage singlet names"
  on public.singlet_names for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

create policy "Singlet metadata is publicly readable"
  on public.singlet_metadata for select to anon, authenticated
  using (true);
create policy "Admins manage singlet metadata"
  on public.singlet_metadata for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

insert into storage.buckets (id, name, public)
values ('singlet-designs', 'singlet-designs', true)
on conflict (id) do update set public = excluded.public;

insert into storage.buckets (id, name, public)
values ('member-photos', 'member-photos', true)
on conflict (id) do update set public = excluded.public;

create policy "Singlet images are publicly readable"
  on storage.objects for select to anon, authenticated
  using (bucket_id = 'singlet-designs');
create policy "Admins upload singlet images"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'singlet-designs' and (select public.is_admin()));
create policy "Admins update singlet images"
  on storage.objects for update to authenticated
  using (bucket_id = 'singlet-designs' and (select public.is_admin()))
  with check (bucket_id = 'singlet-designs' and (select public.is_admin()));
create policy "Admins delete singlet images"
  on storage.objects for delete to authenticated
  using (bucket_id = 'singlet-designs' and (select public.is_admin()));

create policy "Member photos are publicly readable"
  on storage.objects for select to anon, authenticated
  using (bucket_id = 'member-photos');
create policy "Users upload their own member photo"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'member-photos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
create policy "Users update their own member photo"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'member-photos'
    and ((storage.foldername(name))[1] = (select auth.uid())::text or (select public.is_admin()))
  )
  with check (
    bucket_id = 'member-photos'
    and ((storage.foldername(name))[1] = (select auth.uid())::text or (select public.is_admin()))
  );
create policy "Users delete their own member photo"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'member-photos'
    and ((storage.foldername(name))[1] = (select auth.uid())::text or (select public.is_admin()))
  );
