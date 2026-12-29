-- Each employee's choice of how /dashboard/tickets looks, set on My Profile.
-- Run BEFORE deploying the code that reads it. Safe to run twice.

alter table public.profiles
  add column if not exists ticket_view text not null default 'table';

alter table public.profiles drop constraint if exists profiles_ticket_view_check;
alter table public.profiles
  add constraint profiles_ticket_view_check check (ticket_view in ('table', 'inbox'));

-- Only matters if this table's privileges are granted per column; the existing
-- RLS policies still decide which rows a user can read or update.
grant select (ticket_view), update (ticket_view) on public.profiles to authenticated;

notify pgrst, 'reload schema';
