-- AI tagging that learns from admins' corrections, and tag rename/merge.
-- Run BEFORE deploying the code that reads it. Safe to run twice.

-- When an admin last saved this ticket's tag. Null = the AI's own guess,
-- which is never used as an example for later tickets.
alter table public.tickets
  add column if not exists category_confirmed_at timestamptz;

create index if not exists tickets_category_confirmed_idx
  on public.tickets (company_id, category_confirmed_at desc)
  where category_confirmed_at is not null;

-- Only matters if this table's privileges are granted per column; the existing
-- RLS policies still decide which rows a user can read or update.
grant select (category_confirmed_at), update (category_confirmed_at)
  on public.tickets to authenticated;

-- One row per tag, ignoring case and outer spaces, labelled with its most used
-- spelling. ticket_count leaves archived tickets out, total_count includes them.
create or replace function public.company_ticket_tags(p_company_id uuid)
returns table (tag text, ticket_count bigint, total_count bigint)
language sql
stable
security invoker
set search_path = public
as $$
  select
    mode() within group (order by btrim(t.category, E' \t\r\n')),
    count(*) filter (where t.archived_at is null),
    count(*)
  from public.tickets t
  where t.company_id = p_company_id
    and btrim(t.category, E' \t\r\n') <> ''
  group by lower(btrim(t.category, E' \t\r\n'));
$$;

-- Renames a tag on all of the caller's company's tickets. Tickets already
-- using the new name are included, so a merge ends with a single spelling.
create or replace function public.rename_ticket_category(p_from text, p_to text)
returns bigint
language sql
volatile
security invoker
set search_path = public
as $$
  with changed as (
    update public.tickets t
    set category = btrim(p_to, E' \t\r\n')
    where t.company_id = public.current_user_company_id()
      and public.current_user_role()::text = 'company_admin'
      and btrim(p_to, E' \t\r\n') <> ''
      and lower(btrim(t.category, E' \t\r\n')) in (
        lower(btrim(p_from, E' \t\r\n')),
        lower(btrim(p_to, E' \t\r\n'))
      )
      and t.category <> btrim(p_to, E' \t\r\n')
    returning 1
  )
  select count(*) from changed;
$$;

revoke execute on function public.company_ticket_tags(uuid) from public, anon;
revoke execute on function public.rename_ticket_category(text, text) from public, anon;
grant execute on function public.company_ticket_tags(uuid) to authenticated, service_role;
grant execute on function public.rename_ticket_category(text, text) to authenticated;

notify pgrst, 'reload schema';
