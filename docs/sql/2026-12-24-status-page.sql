-- Public status page per company ---------------------------------------------

alter table public.companies
  add column if not exists status_page_enabled boolean not null default false,
  add column if not exists status_slug text unique
    check (status_slug ~ '^[a-z0-9]([a-z0-9-]{1,38}[a-z0-9])$');

-- The "services" shown on the page.
create table public.status_components (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  name text not null,
  description text,
  status text not null default 'operational'
    check (status in ('operational', 'degraded', 'partial_outage', 'major_outage', 'maintenance')),
  position int not null default 0,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index status_components_company_idx on public.status_components (company_id, position);

create table public.status_incidents (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  kind text not null check (kind in ('incident', 'maintenance')),
  title text not null,
  impact text check (impact in ('minor', 'major', 'critical')),
  status text not null check (status in (
    'investigating', 'identified', 'monitoring', 'resolved',
    'scheduled', 'in_progress', 'completed')),
  component_ids uuid[] not null default '{}',
  scheduled_start timestamptz,
  scheduled_end timestamptz,
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);
create index status_incidents_company_created_idx on public.status_incidents (company_id, created_at desc);

-- The public timeline of each incident.
create table public.status_incident_updates (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  incident_id uuid not null references public.status_incidents(id) on delete cascade,
  status text not null,
  message text not null,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index status_incident_updates_incident_idx on public.status_incident_updates (incident_id, created_at);

-- RLS: staff of the company can read; only company admins write. The public
-- /status/<slug> page reads through the service-role client, so there is no
-- anon access at all.

alter table public.status_components enable row level security;
alter table public.status_incidents enable row level security;
alter table public.status_incident_updates enable row level security;

create policy status_components_select on public.status_components for select to authenticated
  using (company_id = public.current_user_company_id());
create policy status_components_write on public.status_components for all to authenticated
  using (company_id = public.current_user_company_id() and public.current_user_role() = 'company_admin')
  with check (company_id = public.current_user_company_id() and public.current_user_role() = 'company_admin');

create policy status_incidents_select on public.status_incidents for select to authenticated
  using (company_id = public.current_user_company_id());
create policy status_incidents_write on public.status_incidents for all to authenticated
  using (company_id = public.current_user_company_id() and public.current_user_role() = 'company_admin')
  with check (company_id = public.current_user_company_id() and public.current_user_role() = 'company_admin');

create policy status_incident_updates_select on public.status_incident_updates for select to authenticated
  using (company_id = public.current_user_company_id());
create policy status_incident_updates_write on public.status_incident_updates for all to authenticated
  using (company_id = public.current_user_company_id() and public.current_user_role() = 'company_admin')
  with check (company_id = public.current_user_company_id() and public.current_user_role() = 'company_admin'
              and exists (select 1 from public.status_incidents i
                          where i.id = incident_id and i.company_id = status_incident_updates.company_id));
