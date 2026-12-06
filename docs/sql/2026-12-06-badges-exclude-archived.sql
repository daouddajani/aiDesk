-- Badge stats: leave archived tickets out entirely (previously only archive
-- force-closes were excluded; tickets closed normally and archived later still
-- counted). Badges already awarded are kept.

create or replace function public.badge_closed_ticket_count(p_company uuid, p_agent uuid)
returns bigint
language sql stable security definer set search_path = public
as $$
  select count(*) from public.tickets
  where company_id = p_company and assigned_agent_id = p_agent
    and status = 'closed' and archived_at is null;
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
    and archived_at is null
  group by assigned_agent_id;
$$;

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
      and t.archived_at is null
      and t.received_at >= p_from and t.received_at < p_to
      and c.is_internal = false and c.author_id is not null
    order by t.id, c.created_at
  ) fr
  group by fr.author_id;
$$;

-- create or replace keeps existing grants, but restate them to be safe.
revoke execute on function public.badge_closed_ticket_count(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.badge_quickest_closer_stats(uuid, timestamptz, timestamptz) from public, anon, authenticated;
revoke execute on function public.badge_fastest_responder_stats(uuid, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.badge_closed_ticket_count(uuid, uuid) to service_role;
grant execute on function public.badge_quickest_closer_stats(uuid, timestamptz, timestamptz) to service_role;
grant execute on function public.badge_fastest_responder_stats(uuid, timestamptz, timestamptz) to service_role;
