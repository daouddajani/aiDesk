-- Agent badges ---------------------------------------------------------------

alter table public.companies
  add column if not exists badges_enabled boolean not null default false;

create table public.badges (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  name text not null,
  description text,
  emoji text not null,
  color text not null,
  kind text not null check (kind in ('closed_milestone', 'fastest_responder', 'quickest_closer', 'manual_monthly')),
  threshold int check (threshold is null or threshold > 0),
  archived_at timestamptz,
  created_at timestamptz not null default now()
);
create index badges_company_idx on public.badges (company_id);

create table public.agent_badges (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  badge_id uuid not null references public.badges(id) on delete cascade,
  agent_id uuid not null references public.profiles(id) on delete cascade,
  period_month date,
  awarded_by uuid references public.profiles(id) on delete set null,
  awarded_at timestamptz not null default now()
);
-- A milestone is earned once per agent; a monthly badge has one winner per month.
create unique index agent_badges_milestone_once
  on public.agent_badges (badge_id, agent_id) where period_month is null;
create unique index agent_badges_one_winner_per_month
  on public.agent_badges (badge_id, period_month) where period_month is not null;
create index agent_badges_company_agent_idx on public.agent_badges (company_id, agent_id);

-- RLS ------------------------------------------------------------------------

alter table public.badges enable row level security;
alter table public.agent_badges enable row level security;

create policy badges_select on public.badges for select to authenticated
  using (company_id = public.current_user_company_id());

create policy badges_insert on public.badges for insert to authenticated
  with check (company_id = public.current_user_company_id()
              and public.current_user_role() = 'company_admin');

create policy badges_update on public.badges for update to authenticated
  using (company_id = public.current_user_company_id()
         and public.current_user_role() = 'company_admin')
  with check (company_id = public.current_user_company_id());

-- Agents see their own awards; admins and supervisors see the whole company's.
create policy agent_badges_select on public.agent_badges for select to authenticated
  using (company_id = public.current_user_company_id()
         and (agent_id = auth.uid()
              or public.current_user_role() in ('company_admin', 'supervisor')));

-- Admins only hand out manual monthly badges; everything else is awarded by
-- the service role (closeTicket hook / monthly cron).
create policy agent_badges_insert on public.agent_badges for insert to authenticated
  with check (company_id = public.current_user_company_id()
              and public.current_user_role() = 'company_admin'
              and exists (select 1 from public.badges b
                          where b.id = badge_id
                            and b.company_id = agent_badges.company_id
                            and b.kind = 'manual_monthly'));

create policy agent_badges_delete on public.agent_badges for delete to authenticated
  using (company_id = public.current_user_company_id()
         and public.current_user_role() = 'company_admin');

-- Badge notifications reuse the ticket_notifications inbox -------------------

alter table public.ticket_notifications alter column ticket_id drop not null;
alter table public.ticket_notifications
  add column if not exists badge_award_id uuid references public.agent_badges(id) on delete cascade;

create or replace function public.notify_agent_on_badge()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  b record;
begin
  select name, emoji, description into b from public.badges where id = new.badge_id;
  insert into public.ticket_notifications
    (company_id, ticket_id, agent_id, ticket_subject, is_internal, is_mention,
     author_label, comment_preview, badge_award_id)
  values
    (new.company_id, null, new.agent_id, b.emoji || ' ' || b.name, false, false,
     'AiDesk', coalesce(b.description, ''), new.id);
  return new;
end;
$$;

create trigger agent_badges_notify
  after insert on public.agent_badges
  for each row execute function public.notify_agent_on_badge();

-- Stats RPCs (service role only) ---------------------------------------------
-- An archive force-close stamps archived_at = closed_at (same instant), so
-- "archived_at is distinct from closed_at" keeps real closes, including
-- tickets closed normally and archived later.

create or replace function public.badge_closed_ticket_count(p_company uuid, p_agent uuid)
returns bigint
language sql stable security definer set search_path = public
as $$
  select count(*) from public.tickets
  where company_id = p_company and assigned_agent_id = p_agent
    and status = 'closed' and archived_at is distinct from closed_at;
$$;

create or replace function public.badge_quickest_closer_stats(p_company uuid, p_from timestamptz, p_to timestamptz)
returns table (agent_id uuid, avg_seconds double precision, ticket_count bigint)
language sql stable security definer set search_path = public
as $$
  select assigned_agent_id,
         avg(extract(epoch from closed_at - received_at))::double precision,
         count(*)
  from public.tickets
  where company_id = p_company and assigned_agent_id is not null
    and status = 'closed' and closed_at >= p_from and closed_at < p_to
    and archived_at is distinct from closed_at
  group by assigned_agent_id;
$$;

-- Time from a ticket arriving to its first customer-facing agent reply,
-- credited to whoever wrote that reply.
create or replace function public.badge_fastest_responder_stats(p_company uuid, p_from timestamptz, p_to timestamptz)
returns table (agent_id uuid, avg_seconds double precision, ticket_count bigint)
language sql stable security definer set search_path = public
as $$
  select fr.author_id,
         avg(extract(epoch from fr.created_at - fr.received_at))::double precision,
         count(*)
  from (
    select distinct on (t.id) t.id, t.received_at, c.author_id, c.created_at
    from public.tickets t
    join public.ticket_comments c on c.ticket_id = t.id
    where t.company_id = p_company
      and t.received_at >= p_from and t.received_at < p_to
      and c.is_internal = false and c.author_id is not null
    order by t.id, c.created_at
  ) fr
  group by fr.author_id;
$$;

revoke execute on function public.badge_closed_ticket_count(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.badge_quickest_closer_stats(uuid, timestamptz, timestamptz) from public, anon, authenticated;
revoke execute on function public.badge_fastest_responder_stats(uuid, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.badge_closed_ticket_count(uuid, uuid) to service_role;
grant execute on function public.badge_quickest_closer_stats(uuid, timestamptz, timestamptz) to service_role;
grant execute on function public.badge_fastest_responder_stats(uuid, timestamptz, timestamptz) to service_role;
