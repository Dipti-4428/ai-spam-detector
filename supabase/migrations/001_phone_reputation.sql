-- Community Phone Reputation Schema (HMAC-only, zero raw phone numbers)
-- Run this migration in your Supabase SQL Editor.

create extension if not exists pgcrypto;

create table if not exists public.phone_reputation (
  phone_hmac text primary key,
  total_reports integer not null default 0 check (total_reports >= 0),
  spam_reports integer not null default 0 check (spam_reports >= 0),
  safe_reports integer not null default 0 check (safe_reports >= 0),
  scam_count integer not null default 0 check (scam_count >= 0),
  fraud_count integer not null default 0 check (fraud_count >= 0),
  telemarketing_count integer not null default 0 check (telemarketing_count >= 0),
  robocall_count integer not null default 0 check (robocall_count >= 0),
  unknown_count integer not null default 0 check (unknown_count >= 0),
  last_reported_at timestamptz not null default now()
);

create table if not exists public.phone_reports (
  id uuid primary key default gen_random_uuid(),
  phone_hmac text not null,
  verdict text not null check (verdict in ('spam', 'safe')),
  category text null check (
    category is null or category in ('Scam', 'Fraud', 'Telemarketing', 'Robocall', 'Unknown')
  ),
  reporter_hash text not null,
  ip_hash text not null,
  report_day date not null default (timezone('utc', now()))::date,
  created_at timestamptz not null default now(),
  constraint phone_reports_verdict_category_chk check (
    (verdict = 'safe' and category is null) or
    (verdict = 'spam' and category is not null)
  )
);

-- Shared persistent rate-limit buckets (replaces per-isolate in-memory rate limiting)
create table if not exists public.phone_rate_limits (
  bucket_key text not null,
  window_start timestamptz not null,
  request_count integer not null default 1 check (request_count >= 1),
  primary key (bucket_key, window_start)
);

create index if not exists idx_phone_rate_limits_window_start
  on public.phone_rate_limits (window_start);

-- Prevent duplicate reports per number per UTC day by EITHER server-issued cookie OR client IP
create unique index if not exists idx_phone_reports_unique_daily
  on public.phone_reports (phone_hmac, reporter_hash, report_day);

create unique index if not exists idx_phone_reports_unique_ip_daily
  on public.phone_reports (phone_hmac, ip_hash, report_day);

-- Indexes to support sliding-window rate limiting
create index if not exists idx_phone_reports_reporter_created
  on public.phone_reports (reporter_hash, created_at desc);

create index if not exists idx_phone_reports_ip_created
  on public.phone_reports (ip_hash, created_at desc);

-- Lock down direct client access: all reads/writes go through server functions using service_role
alter table public.phone_reputation enable row level security;
alter table public.phone_reports enable row level security;
alter table public.phone_rate_limits enable row level security;

revoke all on table public.phone_reputation from public, anon, authenticated;
revoke all on table public.phone_reports from public, anon, authenticated;
revoke all on table public.phone_rate_limits from public, anon, authenticated;

grant select on table public.phone_reputation to service_role;

-- Shared persistent fixed-window rate-limit check (safe across Cloudflare Workers / serverless)
create or replace function public.check_rate_limit_tx(
  p_bucket_key text,
  p_max_requests integer,
  p_window_seconds integer
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_epoch bigint := floor(extract(epoch from now()))::bigint;
  v_window_epoch bigint := (v_epoch / greatest(1, p_window_seconds)) * greatest(1, p_window_seconds);
  v_window_start timestamptz := to_timestamp(v_window_epoch);
  v_count integer;
begin
  -- Opportunistic cleanup of expired windows older than 2 days
  delete from public.phone_rate_limits
  where window_start < now() - interval '2 days';

  insert into public.phone_rate_limits (bucket_key, window_start, request_count)
  values (p_bucket_key, v_window_start, 1)
  on conflict (bucket_key, window_start) do update set
    request_count = public.phone_rate_limits.request_count + 1
  returning request_count into v_count;

  return v_count <= p_max_requests;
end;
$$;

revoke all on function public.check_rate_limit_tx(text, integer, integer) from public, anon, authenticated;
grant execute on function public.check_rate_limit_tx(text, integer, integer) to service_role;

-- Atomic server-only RPC for rate-limited, duplicate-safe anonymous report submission
create or replace function public.submit_phone_report_tx(
  p_phone_hmac text,
  p_verdict text,
  p_category text,
  p_reporter_hash text,
  p_ip_hash text
)
returns table (
  ok boolean,
  error_code text,
  phone_hmac text,
  total_reports integer,
  spam_reports integer,
  safe_reports integer,
  scam_count integer,
  fraud_count integer,
  telemarketing_count integer,
  robocall_count integer,
  unknown_count integer,
  last_reported_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := (timezone('utc', now()))::date;
  v_recent_10m integer;
  v_recent_24h integer;
  v_rep public.phone_reputation%rowtype;
begin
  if p_verdict not in ('spam', 'safe') then
    return query select false, 'INVALID_VERDICT', p_phone_hmac, 0, 0, 0, 0, 0, 0, 0, 0, null::timestamptz;
    return;
  end if;

  if p_verdict = 'spam' and (p_category is null or p_category not in ('Scam', 'Fraud', 'Telemarketing', 'Robocall', 'Unknown')) then
    return query select false, 'INVALID_CATEGORY', p_phone_hmac, 0, 0, 0, 0, 0, 0, 0, 0, null::timestamptz;
    return;
  end if;

  if p_verdict = 'safe' and p_category is not null then
    return query select false, 'INVALID_CATEGORY', p_phone_hmac, 0, 0, 0, 0, 0, 0, 0, 0, null::timestamptz;
    return;
  end if;

  -- Sliding-window rate limiting across both IP hash and server-signed reporter cookie hash
  select count(*) into v_recent_10m
  from public.phone_reports
  where created_at >= now() - interval '10 minutes'
    and (ip_hash = p_ip_hash or reporter_hash = p_reporter_hash);

  if v_recent_10m >= 5 then
    return query select false, 'RATE_LIMITED_SHORT', p_phone_hmac, 0, 0, 0, 0, 0, 0, 0, 0, null::timestamptz;
    return;
  end if;

  select count(*) into v_recent_24h
  from public.phone_reports
  where created_at >= now() - interval '24 hours'
    and (ip_hash = p_ip_hash or reporter_hash = p_reporter_hash);

  if v_recent_24h >= 20 then
    return query select false, 'RATE_LIMITED_DAILY', p_phone_hmac, 0, 0, 0, 0, 0, 0, 0, 0, null::timestamptz;
    return;
  end if;

  begin
    insert into public.phone_reports (phone_hmac, verdict, category, reporter_hash, ip_hash, report_day)
    values (p_phone_hmac, p_verdict, p_category, p_reporter_hash, p_ip_hash, v_today);
  exception when unique_violation then
    return query select false, 'DUPLICATE_REPORT', p_phone_hmac, 0, 0, 0, 0, 0, 0, 0, 0, null::timestamptz;
    return;
  end;

  insert into public.phone_reputation (
    phone_hmac,
    total_reports,
    spam_reports,
    safe_reports,
    scam_count,
    fraud_count,
    telemarketing_count,
    robocall_count,
    unknown_count,
    last_reported_at
  )
  values (
    p_phone_hmac,
    1,
    case when p_verdict = 'spam' then 1 else 0 end,
    case when p_verdict = 'safe' then 1 else 0 end,
    case when p_verdict = 'spam' and p_category = 'Scam' then 1 else 0 end,
    case when p_verdict = 'spam' and p_category = 'Fraud' then 1 else 0 end,
    case when p_verdict = 'spam' and p_category = 'Telemarketing' then 1 else 0 end,
    case when p_verdict = 'spam' and p_category = 'Robocall' then 1 else 0 end,
    case when p_verdict = 'spam' and p_category = 'Unknown' then 1 else 0 end,
    now()
  )
  ON CONFLICT ON CONSTRAINT phone_reputation_pkey DO UPDATE SET
    total_reports = public.phone_reputation.total_reports + 1,
    spam_reports = public.phone_reputation.spam_reports + (case when p_verdict = 'spam' then 1 else 0 end),
    safe_reports = public.phone_reputation.safe_reports + (case when p_verdict = 'safe' then 1 else 0 end),
    scam_count = public.phone_reputation.scam_count + (case when p_verdict = 'spam' and p_category = 'Scam' then 1 else 0 end),
    fraud_count = public.phone_reputation.fraud_count + (case when p_verdict = 'spam' and p_category = 'Fraud' then 1 else 0 end),
    telemarketing_count = public.phone_reputation.telemarketing_count + (case when p_verdict = 'spam' and p_category = 'Telemarketing' then 1 else 0 end),
    robocall_count = public.phone_reputation.robocall_count + (case when p_verdict = 'spam' and p_category = 'Robocall' then 1 else 0 end),
    unknown_count = public.phone_reputation.unknown_count + (case when p_verdict = 'spam' and p_category = 'Unknown' then 1 else 0 end),
    last_reported_at = now()
  returning * into v_rep;

  return query select
    true,
    null::text,
    v_rep.phone_hmac,
    v_rep.total_reports,
    v_rep.spam_reports,
    v_rep.safe_reports,
    v_rep.scam_count,
    v_rep.fraud_count,
    v_rep.telemarketing_count,
    v_rep.robocall_count,
    v_rep.unknown_count,
    v_rep.last_reported_at;
end;
$$;

revoke all on function public.submit_phone_report_tx(text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.submit_phone_report_tx(text, text, text, text, text) to service_role;
