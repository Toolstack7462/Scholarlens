-- ScholarLens enterprise migration (v2)
-- Run AFTER the base supabase/schema.sql. Idempotent.
-- Adds: organizations, roles, invites, shared projects, usage metering,
-- audit log, subscriptions, and a full RLS rework for team access.

-- ============================================================ organizations
create table if not exists public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  plan text not null default 'free' check (plan in ('free','pro','enterprise')),
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.organization_members (
  org_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member' check (role in ('owner','admin','member')),
  email text,
  created_at timestamptz not null default now(),
  primary key (org_id, user_id)
);

create index if not exists org_members_user_idx on public.organization_members (user_id);

create table if not exists public.org_invites (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  email text not null,
  role text not null default 'member' check (role in ('admin','member')),
  invited_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  unique (org_id, email)
);

alter table public.projects
  add column if not exists org_id uuid references public.organizations(id) on delete set null;

create index if not exists projects_org_idx on public.projects (org_id);

-- ============================================================ metering & audit
create table if not exists public.usage_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  org_id uuid references public.organizations(id) on delete set null,
  project_id uuid references public.projects(id) on delete set null,
  kind text not null check (kind in ('chat','tool','document')),
  created_at timestamptz not null default now()
);

create index if not exists usage_events_user_month_idx
  on public.usage_events (user_id, kind, created_at);

create table if not exists public.audit_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  actor_email text,
  org_id uuid references public.organizations(id) on delete cascade,
  project_id uuid,
  action text not null,
  details jsonb,
  created_at timestamptz not null default now()
);

create index if not exists audit_log_org_idx on public.audit_log (org_id, created_at desc);
create index if not exists audit_log_user_idx on public.audit_log (user_id, created_at desc);

create table if not exists public.subscriptions (
  user_id uuid primary key references auth.users(id) on delete cascade,
  plan text not null default 'free' check (plan in ('free','pro','enterprise')),
  updated_at timestamptz not null default now()
);

-- ============================================================ helper functions
-- security definer: these bypass RLS internally so policies can call them
-- without recursion. They only ever expose booleans / the caller's own org ids.

create or replace function public.user_org_ids()
returns setof uuid
language sql stable security definer set search_path = public
as $$
  select org_id from public.organization_members where user_id = auth.uid();
$$;

create or replace function public.is_org_admin(p_org uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.organization_members
    where org_id = p_org and user_id = auth.uid() and role in ('owner','admin')
  );
$$;

create or replace function public.is_org_owner(p_org uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.organization_members
    where org_id = p_org and user_id = auth.uid() and role = 'owner'
  );
$$;

create or replace function public.has_project_access(p_project uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.projects p
    where p.id = p_project
      and (
        p.user_id = auth.uid()
        or (p.org_id is not null and exists (
          select 1 from public.organization_members m
          where m.org_id = p.org_id and m.user_id = auth.uid()
        ))
      )
  );
$$;

create or replace function public.can_manage_project(p_project uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.projects p
    where p.id = p_project
      and (
        p.user_id = auth.uid()
        or (p.org_id is not null and exists (
          select 1 from public.organization_members m
          where m.org_id = p.org_id and m.user_id = auth.uid()
            and m.role in ('owner','admin')
        ))
      )
  );
$$;

create or replace function public.has_conversation_access(p_conv uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.conversations c
    join public.projects p on p.id = c.project_id
    where c.id = p_conv
      and (
        p.user_id = auth.uid()
        or (p.org_id is not null and exists (
          select 1 from public.organization_members m
          where m.org_id = p.org_id and m.user_id = auth.uid()
        ))
      )
  );
$$;

-- ============================================================ RPCs
-- Org creation and invite acceptance run as definer so no direct-insert
-- policies are needed on organizations / organization_members.

create or replace function public.create_organization(p_name text)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_org uuid;
  v_name text := trim(coalesce(p_name, ''));
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;
  if length(v_name) < 2 or length(v_name) > 120 then
    raise exception 'Organization name must be 2-120 characters';
  end if;

  insert into public.organizations (name, created_by)
  values (v_name, auth.uid())
  returning id into v_org;

  insert into public.organization_members (org_id, user_id, role, email)
  values (v_org, auth.uid(), 'owner', auth.jwt() ->> 'email');

  return v_org;
end;
$$;

create or replace function public.accept_invite(p_invite uuid)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_invite record;
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  select * into v_invite
  from public.org_invites
  where id = p_invite and accepted_at is null and lower(email) = v_email;

  if not found then
    raise exception 'Invite not found or not addressed to this account';
  end if;

  insert into public.organization_members (org_id, user_id, role, email)
  values (v_invite.org_id, auth.uid(), v_invite.role, v_email)
  on conflict (org_id, user_id) do nothing;

  update public.org_invites set accepted_at = now() where id = p_invite;

  return v_invite.org_id;
end;
$$;

-- ============================================================ RLS
alter table public.organizations        enable row level security;
alter table public.organization_members enable row level security;
alter table public.org_invites          enable row level security;
alter table public.usage_events         enable row level security;
alter table public.audit_log            enable row level security;
alter table public.subscriptions       enable row level security;

-- organizations: members can see; admins update; owners delete.
drop policy if exists "org select" on public.organizations;
create policy "org select" on public.organizations for select
  using (created_by = auth.uid() or id in (select public.user_org_ids()));

drop policy if exists "org update" on public.organizations;
create policy "org update" on public.organizations for update
  using (public.is_org_admin(id)) with check (public.is_org_admin(id));

drop policy if exists "org delete" on public.organizations;
create policy "org delete" on public.organizations for delete
  using (public.is_org_owner(id));

-- organization_members: visible to fellow members; admins manage
-- (but never the owner row); anyone may remove themselves (leave).
drop policy if exists "members select" on public.organization_members;
create policy "members select" on public.organization_members for select
  using (user_id = auth.uid() or org_id in (select public.user_org_ids()));

drop policy if exists "members update" on public.organization_members;
create policy "members update" on public.organization_members for update
  using (public.is_org_admin(org_id) and role <> 'owner')
  with check (role in ('admin','member'));

drop policy if exists "members delete" on public.organization_members;
create policy "members delete" on public.organization_members for delete
  using (
    (user_id = auth.uid() and role <> 'owner')
    or (public.is_org_admin(org_id) and role <> 'owner')
  );

-- org_invites: admins manage; invitee sees invites addressed to their email.
drop policy if exists "invites select" on public.org_invites;
create policy "invites select" on public.org_invites for select
  using (
    public.is_org_admin(org_id)
    or lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );

drop policy if exists "invites insert" on public.org_invites;
create policy "invites insert" on public.org_invites for insert
  with check (public.is_org_admin(org_id) and invited_by = auth.uid());

drop policy if exists "invites delete" on public.org_invites;
create policy "invites delete" on public.org_invites for delete
  using (public.is_org_admin(org_id));

-- usage_events: own rows only.
drop policy if exists "usage select" on public.usage_events;
create policy "usage select" on public.usage_events for select
  using (user_id = auth.uid());

drop policy if exists "usage insert" on public.usage_events;
create policy "usage insert" on public.usage_events for insert
  with check (user_id = auth.uid());

-- audit_log: actors see their own entries; org admins see their org's.
drop policy if exists "audit select" on public.audit_log;
create policy "audit select" on public.audit_log for select
  using (user_id = auth.uid() or (org_id is not null and public.is_org_admin(org_id)));

drop policy if exists "audit insert" on public.audit_log;
create policy "audit insert" on public.audit_log for insert
  with check (user_id = auth.uid());

-- subscriptions: read own; writes happen via billing backend (service role).
drop policy if exists "subscription select" on public.subscriptions;
create policy "subscription select" on public.subscriptions for select
  using (user_id = auth.uid());

-- ============================================================ RLS rework on core tables
-- Replace owner-only policies with team-aware access.

drop policy if exists "own projects" on public.projects;
drop policy if exists "projects select" on public.projects;
create policy "projects select" on public.projects for select
  using (user_id = auth.uid() or (org_id is not null and org_id in (select public.user_org_ids())));

drop policy if exists "projects insert" on public.projects;
create policy "projects insert" on public.projects for insert
  with check (
    user_id = auth.uid()
    and (org_id is null or org_id in (select public.user_org_ids()))
  );

drop policy if exists "projects update" on public.projects;
create policy "projects update" on public.projects for update
  using (user_id = auth.uid() or (org_id is not null and public.is_org_admin(org_id)));

drop policy if exists "projects delete" on public.projects;
create policy "projects delete" on public.projects for delete
  using (user_id = auth.uid() or (org_id is not null and public.is_org_admin(org_id)));

drop policy if exists "own documents" on public.documents;
drop policy if exists "documents select" on public.documents;
create policy "documents select" on public.documents for select
  using (public.has_project_access(project_id));

drop policy if exists "documents insert" on public.documents;
create policy "documents insert" on public.documents for insert
  with check (user_id = auth.uid() and public.has_project_access(project_id));

drop policy if exists "documents update" on public.documents;
create policy "documents update" on public.documents for update
  using (user_id = auth.uid() or public.can_manage_project(project_id));

drop policy if exists "documents delete" on public.documents;
create policy "documents delete" on public.documents for delete
  using (user_id = auth.uid() or public.can_manage_project(project_id));

drop policy if exists "own chunks" on public.chunks;
drop policy if exists "chunks select" on public.chunks;
create policy "chunks select" on public.chunks for select
  using (public.has_project_access(project_id));

drop policy if exists "chunks insert" on public.chunks;
create policy "chunks insert" on public.chunks for insert
  with check (user_id = auth.uid() and public.has_project_access(project_id));

drop policy if exists "chunks delete" on public.chunks;
create policy "chunks delete" on public.chunks for delete
  using (user_id = auth.uid() or public.can_manage_project(project_id));

drop policy if exists "own conversations" on public.conversations;
drop policy if exists "conversations select" on public.conversations;
create policy "conversations select" on public.conversations for select
  using (public.has_project_access(project_id));

drop policy if exists "conversations insert" on public.conversations;
create policy "conversations insert" on public.conversations for insert
  with check (user_id = auth.uid() and public.has_project_access(project_id));

drop policy if exists "conversations delete" on public.conversations;
create policy "conversations delete" on public.conversations for delete
  using (user_id = auth.uid() or public.can_manage_project(project_id));

drop policy if exists "own messages" on public.messages;
drop policy if exists "messages select" on public.messages;
create policy "messages select" on public.messages for select
  using (public.has_conversation_access(conversation_id));

drop policy if exists "messages insert" on public.messages;
create policy "messages insert" on public.messages for insert
  with check (user_id = auth.uid() and public.has_conversation_access(conversation_id));

drop policy if exists "own tool_runs" on public.tool_runs;
drop policy if exists "tool_runs select" on public.tool_runs;
create policy "tool_runs select" on public.tool_runs for select
  using (public.has_project_access(project_id));

drop policy if exists "tool_runs insert" on public.tool_runs;
create policy "tool_runs insert" on public.tool_runs for insert
  with check (user_id = auth.uid() and public.has_project_access(project_id));
