-- 가계부 v2.18 — 안드로이드 MacroDroid 카드 결제 알림 자동 입력
-- Supabase 대시보드 › SQL Editor 에 이 파일 전체를 붙여넣고 Run 하세요. 여러 번 실행해도 안전합니다.
-- 만드는 것: public.ledger_webhook_tokens(개인 토큰) · public.ledger_inbox(받은 알림) · public.ingest_card_notification(웹훅)

create table if not exists public.ledger_webhook_tokens (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  token      text not null unique,
  created_at timestamptz not null default now()
);
alter table public.ledger_webhook_tokens enable row level security;
grant select, insert, update, delete on public.ledger_webhook_tokens to authenticated;

drop policy if exists ledger_webhook_tokens_own_select on public.ledger_webhook_tokens;
create policy ledger_webhook_tokens_own_select on public.ledger_webhook_tokens
  for select to authenticated using (auth.uid() = user_id);
drop policy if exists ledger_webhook_tokens_own_insert on public.ledger_webhook_tokens;
create policy ledger_webhook_tokens_own_insert on public.ledger_webhook_tokens
  for insert to authenticated with check (auth.uid() = user_id);
drop policy if exists ledger_webhook_tokens_own_update on public.ledger_webhook_tokens;
create policy ledger_webhook_tokens_own_update on public.ledger_webhook_tokens
  for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists ledger_webhook_tokens_own_delete on public.ledger_webhook_tokens;
create policy ledger_webhook_tokens_own_delete on public.ledger_webhook_tokens
  for delete to authenticated using (auth.uid() = user_id);

create table if not exists public.ledger_inbox (
  id          bigserial primary key,
  user_id     uuid not null references auth.users(id) on delete cascade,
  app_name    text,
  title       text,
  body        text,
  received_at timestamptz not null default now(),
  processed   boolean not null default false
);
create index if not exists ledger_inbox_pending_idx on public.ledger_inbox (user_id, processed, id);
alter table public.ledger_inbox enable row level security;
grant select, update, delete on public.ledger_inbox to authenticated;

drop policy if exists ledger_inbox_own_select on public.ledger_inbox;
create policy ledger_inbox_own_select on public.ledger_inbox
  for select to authenticated using (auth.uid() = user_id);
drop policy if exists ledger_inbox_own_update on public.ledger_inbox;
create policy ledger_inbox_own_update on public.ledger_inbox
  for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists ledger_inbox_own_delete on public.ledger_inbox;
create policy ledger_inbox_own_delete on public.ledger_inbox
  for delete to authenticated using (auth.uid() = user_id);

create or replace function public.ingest_card_notification(
  p_token text,
  p_app   text default null,
  p_title text default null,
  p_body  text default null
) returns jsonb
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_user uuid;
begin
  if p_token is null or p_token = '' then
    return jsonb_build_object('ok', false, 'error', 'invalid_token');
  end if;
  select t.user_id into v_user from public.ledger_webhook_tokens t where t.token = p_token;
  if v_user is null then
    return jsonb_build_object('ok', false, 'error', 'invalid_token');
  end if;
  insert into public.ledger_inbox (user_id, app_name, title, body)
  values (v_user, left(coalesce(p_app, ''), 120), left(coalesce(p_title, ''), 300), left(coalesce(p_body, ''), 2000));
  return jsonb_build_object('ok', true);
end;
$fn$;

revoke all on function public.ingest_card_notification(text, text, text, text) from public;
grant execute on function public.ingest_card_notification(text, text, text, text) to anon, authenticated;
