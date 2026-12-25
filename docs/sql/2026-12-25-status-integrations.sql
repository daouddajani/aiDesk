-- Status page updates from Telegram and from external agents (API keys) -------
-- Run after 2026-12-24-status-page.sql.

create table public.status_telegram_bots (
  company_id uuid primary key references public.companies(id) on delete cascade,
  bot_username text not null,
  secret_id uuid not null, -- bot token, in Vault
  webhook_secret_hash text not null, -- sha256 of the secret Telegram sends back
  created_at timestamptz not null default now()
);

-- One row per admin: the Telegram account they linked and/or a pending
-- one-time link code (stored hashed).
create table public.status_telegram_links (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  telegram_user_id bigint,
  code_hash text,
  code_expires_at timestamptz,
  created_at timestamptz not null default now(),
  unique (company_id, profile_id),
  unique (company_id, telegram_user_id)
);

-- What the bot last answered: either a draft waiting for Publish (action) or a
-- question it asked back. source_message keeps the admin's words so a
-- follow-up message can be understood.
create table public.status_telegram_drafts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  source_message text not null,
  action jsonb,
  question text,
  created_at timestamptz not null default now(),
  consumed_at timestamptz,
  check ((action is null) <> (question is null))
);
create index status_telegram_drafts_open_idx
  on public.status_telegram_drafts (company_id, profile_id, created_at desc)
  where consumed_at is null;

create table public.status_api_keys (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  name text not null,
  key_hash text not null unique,
  key_prefix text not null,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);
create index status_api_keys_company_idx on public.status_api_keys (company_id);

-- RLS on with no policies: these hold credentials, so only the service-role
-- client can touch them.
alter table public.status_telegram_bots enable row level security;
alter table public.status_telegram_links enable row level security;
alter table public.status_telegram_drafts enable row level security;
alter table public.status_api_keys enable row level security;

-- Bot token in Vault ----------------------------------------------------------

create or replace function public.set_company_telegram_secret(
  p_company_id uuid, p_secret text, p_bot_username text, p_webhook_secret_hash text
) returns void language plpgsql security definer set search_path = '' as $$
declare
  v_secret_id uuid;
begin
  select secret_id into v_secret_id
  from public.status_telegram_bots where company_id = p_company_id;

  if v_secret_id is null then
    v_secret_id := vault.create_secret(p_secret, 'company_telegram_' || p_company_id::text);
  else
    perform vault.update_secret(v_secret_id, p_secret);
  end if;

  insert into public.status_telegram_bots (company_id, bot_username, secret_id, webhook_secret_hash)
  values (p_company_id, p_bot_username, v_secret_id, p_webhook_secret_hash)
  on conflict (company_id) do update
    set bot_username = excluded.bot_username,
        webhook_secret_hash = excluded.webhook_secret_hash;
end;
$$;

create or replace function public.get_company_telegram_secret(p_company_id uuid)
returns text language sql security definer set search_path = '' as $$
  select s.decrypted_secret
  from public.status_telegram_bots b
  join vault.decrypted_secrets s on s.id = b.secret_id
  where b.company_id = p_company_id;
$$;

create or replace function public.clear_company_telegram_secret(p_company_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from vault.secrets
  where id = (select secret_id from public.status_telegram_bots where company_id = p_company_id);
  delete from public.status_telegram_bots where company_id = p_company_id;
  delete from public.status_telegram_links where company_id = p_company_id;
  delete from public.status_telegram_drafts where company_id = p_company_id;
end;
$$;

revoke all on function public.set_company_telegram_secret(uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.get_company_telegram_secret(uuid) from public, anon, authenticated;
revoke all on function public.clear_company_telegram_secret(uuid) from public, anon, authenticated;
grant execute on function public.set_company_telegram_secret(uuid, text, text, text) to service_role;
grant execute on function public.get_company_telegram_secret(uuid) to service_role;
grant execute on function public.clear_company_telegram_secret(uuid) to service_role;

-- AI usage log: allow the new 'status_draft' operation, only if the column has
-- a CHECK constraint today.
do $$
declare
  c record;
  v_found boolean := false;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.ai_usage_log'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%operation%'
  loop
    execute format('alter table public.ai_usage_log drop constraint %I', c.conname);
    v_found := true;
  end loop;
  if v_found then
    alter table public.ai_usage_log add constraint ai_usage_log_operation_check
      check (operation in ('classify', 'embed', 'status_draft'));
  end if;
end;
$$;
