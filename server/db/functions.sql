-- iikoto Supabase DB 함수와 트리거 — 2026-11-16 배포 상태 그대로.
-- fire_morning_briefing의 예약 실행 주소(trigger id)는 공개 저장소라 가림. 토큰 자체는 vault('briefing_fire_token')에만 있음.

CREATE OR REPLACE FUNCTION public.briefing_due(at timestamp with time zone DEFAULT now())
 RETURNS TABLE(due boolean, reason text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  kst timestamp := at at time zone 'Asia/Seoul';
  d date := kst::date;
  m int := extract(hour from kst)::int * 60 + extract(minute from kst)::int;
  slot int;
  slot_end timestamptz;
  win_start timestamptz;
  seen timestamptz;
begin
  -- 실행 격자: 08:04, 09:04, 10:04 (1시간 간격). 10:04가 마지막(기상 기록 없으면 폴백)
  if m < 484 then
    return query select false, 'before_window'::text; return;
  end if;
  slot := least(484 + ((m - 484) / 60) * 60, 604);
  if m - slot > 20 then
    return query select false, 'off_slot'::text; return;
  end if;
  slot_end := (d + make_interval(mins => slot)) at time zone 'Asia/Seoul';
  win_start := case when slot = 484
                    then (d + time '04:00') at time zone 'Asia/Seoul'
                    else slot_end - interval '60 minutes' end;
  select w.seen_at into seen from public.briefing_wake_log w where w.date_key = to_char(d, 'YYYY-MM-DD');
  if seen is not null and seen > win_start and seen <= slot_end then
    return query select true, 'wake'::text;
  elsif slot = 604 and (seen is null or seen > slot_end) then
    return query select true, 'fallback'::text;
  else
    return query select false, 'not_due'::text;
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.fire_morning_briefing()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'vault'
AS $function$
declare
  kst timestamp := now() at time zone 'Asia/Seoul';
  today text := to_char(kst, 'YYYY-MM-DD');
  t time := kst::time;
  has_wake boolean;
  tok text;
  why text;
begin
  -- 08:30~12:00 사이에만 동작
  if t < time '08:30' or t >= time '12:00' then return; end if;

  select exists(
    select 1 from public.sleep
    where date_key = today and coalesce(wake_time, '') <> ''
  ) into has_wake;

  -- 기상 등록이 없으면 10:30까지 기다렸다가 폴백
  if not has_wake and t < time '10:30' then return; end if;

  -- 오늘 이미 호출했으면 종료
  if exists(select 1 from public.briefing_fire_log where date_key = today) then return; end if;

  -- 토큰이 아직 없으면 아무것도 하지 않음(기록도 남기지 않음)
  select decrypted_secret into tok from vault.decrypted_secrets where name = 'briefing_fire_token';
  if tok is null then return; end if;

  why := case when has_wake then 'wake' else 'fallback' end;
  insert into public.briefing_fire_log(date_key, reason) values (today, why) on conflict do nothing;
  if not found then return; end if;

  perform net.http_post(
    url := 'https://api.anthropic.com/v1/claude_code/routines/<ROUTINE_TRIGGER_ID>/fire',
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || tok,
      'anthropic-version', '2026-10-21',
      'Content-Type', 'application/json'
    ),
    body := jsonb_build_object(
      'text',
      case when has_wake
        then '기상 시각이 등록되어 시작된 실행이에요. 오늘 기상 기록을 반영해 수면 리뷰까지 작성해요.'
        else '10:30까지 기상 기록이 없어 시작된 실행이에요. 기상 기록 전 기준으로 작성해요.'
      end
    )
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.note_wake_registered()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  kst timestamp := now() at time zone 'Asia/Seoul';
  today text := to_char(kst, 'YYYY-MM-DD');
begin
  if kst::time < time '04:00' or kst::time >= time '12:00' then return; end if;
  insert into public.briefing_wake_log(date_key)
  select today
  where exists (
    select 1 from public.sleep
    where date_key = today and coalesce(wake_time, '') <> ''
  )
  on conflict do nothing;
end;
$function$;

CREATE OR REPLACE FUNCTION public.search_records(p_q text, p_kinds text[] DEFAULT NULL::text[], p_from text DEFAULT NULL::text, p_to text DEFAULT NULL::text, p_limit integer DEFAULT 10, p_offset integer DEFAULT 0)
 RETURNS TABLE(src text, sub text, date_key text, txt text, memo_time text, event_time text, event_end_date text, done boolean, cid text, grp_total bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with q as (select lower(trim(coalesce(p_q, ''))) as s),
  m as (
    select 'memo'::text as src, 'memo'::text as sub, mm.date_key, mm.text as txt,
           mm.memo_time, null::text as event_time, null::text as event_end_date,
           null::boolean as done, mm.client_id as cid, coalesce(mm.created, 0) as created
    from memos mm, q
    where length(q.s) >= 2 and position(q.s in lower(coalesce(mm.text, ''))) > 0
  ),
  t as (
    select 'todo'::text as src,
           case when tt.date_key = 'reserve' then 'reserve'
                when coalesce(tt.is_event, false) then 'event'
                when tt.text ~ '^\s*\d{1,2}:\d{2}\s' then 'timetable'
                else 'todo' end as sub,
           tt.date_key, tt.text as txt,
           null::text as memo_time, tt.event_time, tt.event_end_date,
           tt.done, tt.client_id as cid, coalesce(tt.created, 0) as created
    from todos tt, q
    where length(q.s) >= 2 and position(q.s in lower(coalesce(tt.text, ''))) > 0
  ),
  sc as (
    select 'scrap'::text as src, 'scrap'::text as sub,
           to_char(to_timestamp(ss.created / 1000.0) at time zone 'Asia/Seoul', 'YYYY-MM-DD') as date_key,
           concat_ws(' · ', nullif(ss.title, ''), nullif(ss.body, ''), nullif(ss.note, ''), case when ss.title is null then ss.url end, nullif(ss.site, '')) as txt,
           null::text as memo_time, null::text as event_time, null::text as event_end_date,
           null::boolean as done, ss.cid, ss.created
    from scraps ss
  ),
  u as (select * from m union all select * from t
        union all select sc.* from sc, q where length(q.s) >= 2 and position(q.s in lower(sc.txt)) > 0),
  f as (
    select * from u
    where (p_kinds is null or sub = any(p_kinds))
      and (p_from is null or (date_key ~ '^\d{4}-\d{2}-\d{2}$' and date_key >= p_from))
      and (p_to is null or (date_key ~ '^\d{4}-\d{2}-\d{2}$' and date_key <= p_to))
  ),
  r as (
    select f.*,
           count(*) over (partition by src) as grp_total,
           row_number() over (partition by src order by (date_key = 'reserve'), date_key desc, created desc) as rn
    from f
  )
  select src, sub, date_key, txt, memo_time, event_time, event_end_date, done, cid, grp_total
  from r
  where rn > greatest(coalesce(p_offset, 0), 0)
    and rn <= greatest(coalesce(p_offset, 0), 0) + greatest(coalesce(p_limit, 10), 1)
  order by src, rn;
$function$;

CREATE OR REPLACE FUNCTION public.set_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.trip_items_touch()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
begin
  new.updated_at := now();
  return new;
end $function$;

-- 예약 작업 전용 비밀값 대조(2026-11-18, 감사 P1-12) — service_role만 실행 가능. 서버 함수가 x-cron-secret 헤더 값을 넘겨 확인.
create or replace function public.check_cron_secret(s text)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(s,'') <> '' and exists(select 1 from vault.decrypted_secrets where name='cron_secret' and decrypted_secret = s);
$$;
revoke all on function public.check_cron_secret(text) from public, anon, authenticated;
grant execute on function public.check_cron_secret(text) to service_role;

-- 앱 키 대조(2026-11-20, 감사 P0-1 3단계) — service_role만 실행. compare-calendars가 x-client-info 마지막 '|' 조각을 넘겨 확인.
create or replace function public.check_app_key(k text)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(k,'') <> '' and exists(select 1 from vault.decrypted_secrets where name='app_key_hash'
         and decrypted_secret = encode(extensions.digest(k, 'sha256'), 'hex'));
$$;
revoke all on function public.check_app_key(text) from public, anon, authenticated;
grant execute on function public.check_app_key(text) to service_role;

-- 요청 헤더에 유효한 앱 키가 있는지(최종 잠금용, 아직 미사용). 실행 권한은 public·anon·authenticated에서 회수.
create or replace function public.request_has_app_key()
returns boolean language plpgsql stable security definer set search_path = '' as $function$
declare
  ci text := coalesce((current_setting('request.headers', true))::json ->> 'x-client-info', '');
  k text;
begin
  if position('|' in ci) = 0 then return false; end if;
  k := regexp_replace(ci, '^.*\|', '');
  if k = '' then return false; end if;
  return exists(select 1 from vault.decrypted_secrets where name = 'app_key_hash'
                and decrypted_secret = encode(extensions.digest(k, 'sha256'), 'hex'));
end $function$;
revoke all on function public.request_has_app_key() from public, anon, authenticated;

-- ── 트리거 ──
CREATE TRIGGER trg_contents_updated_at BEFORE INSERT OR UPDATE ON public.contents FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trip_items_touch_trg BEFORE UPDATE ON public.trip_items FOR EACH ROW EXECUTE FUNCTION trip_items_touch();

-- 서버 전체 잠금(2026-11-20, 감사 P0-1 3단계 완료) — PostgREST가 모든 요청 전에 실행. service_role(서버 함수)은 통과,
-- 그 외에는 x-client-info 마지막 '|' 조각의 앱 키가 맞아야 함. 틀리면 빈 결과가 아니라 401 오류를 돌려줌(로컬 캐시 보호).
create or replace function public.require_app_key() returns void
language plpgsql stable security definer set search_path = '' as $$
declare r text := coalesce(nullif(current_setting('request.jwt.claims', true),'')::json ->> 'role', '');
begin
  if r = 'service_role' then return; end if;
  if not public.request_has_app_key() then
    raise sqlstate 'PGRST' using
      message = '{"code":"APPKEY","message":"app key required"}',
      detail  = '{"status":401,"headers":{}}';
  end if;
end $$;
revoke all on function public.require_app_key() from public;
grant execute on function public.require_app_key() to anon, authenticated, service_role;
grant execute on function public.request_has_app_key() to anon, authenticated;
alter role authenticator set pgrst.db_pre_request = 'public.require_app_key';
notify pgrst, 'reload config';
-- 되돌리기(비상시): alter role authenticator reset pgrst.db_pre_request; notify pgrst, 'reload config';

-- 자동 백업(2026-11-20, 감사 4단계) — weekly-backup 함수가 사용. 모두 service_role 전용.
create table if not exists public.backup_log(
  id bigserial primary key, created_at timestamptz not null default now(), ok boolean not null,
  source text not null default 'auto', file text, bytes int, row_total int, manifest jsonb, error text
);
alter table public.backup_log enable row level security;
create policy backup_log_read on public.backup_log for select to anon, authenticated using (true);
grant select on public.backup_log to anon, authenticated;
-- 백업 대상 표 목록(public, backup* 제외)과 기본키 — 새 표가 생겨도 자동 포함
create or replace function public.backup_tables() returns table(t text, pk text)
language sql stable security definer set search_path = '' as $$
  select c.relname::text,
         coalesce((select string_agg(a.attname::text, ',' order by a.attnum)
                   from pg_index i join pg_attribute a on a.attrelid=i.indrelid and a.attnum = any(i.indkey)
                   where i.indrelid=c.oid and i.indisprimary), '')
  from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='public' and c.relkind='r' and c.relname not like 'backup%'
  order by 1;
$$;
revoke all on function public.backup_tables() from public, anon, authenticated;
grant execute on function public.backup_tables() to service_role;
-- 워커 업로드 비밀값(vault backup_secret = 워커 BACKUP_SECRET). 복원 시 새로 만들고 워커에도 같은 값을 넣으면 됨.
create or replace function public.get_backup_secret() returns text
language sql stable security definer set search_path = '' as $$
  select decrypted_secret from vault.decrypted_secrets where name='backup_secret';
$$;
revoke all on function public.get_backup_secret() from public, anon, authenticated;
grant execute on function public.get_backup_secret() to service_role;

-- ── 동기화 번호표 (2026-12-29) ──
-- 기록이 바뀔 때마다 표가 스스로 "무엇이(표·날짜 등) 몇 번째로 바뀌었는지"를 남김. 앱은 sync_changes(마지막으로 받은 번호) 한 번으로 바뀐 것만 알아내 그것만 받음.
-- 어디서 고치든(앱·이이타비·맥 위젯·단축어·예약 작업) 표에 달린 트리거라 빠지지 않음. 번호는 sync_state 한 줄을 잠그고 올려서, 저장이 끝난 순서와 번호 순서가 늘 같음(늦게 끝난 저장이 앞 번호를 받아 놓치는 일 방지).
create table if not exists public.sync_state(id int primary key default 1 check(id=1), ver bigint not null default 1);
insert into public.sync_state(id) values(1) on conflict do nothing;
create table if not exists public.sync_marks(tbl text not null, scope text not null, ver bigint not null, primary key(tbl,scope));
create index if not exists sync_marks_ver on public.sync_marks(ver);
alter table public.sync_state enable row level security;
alter table public.sync_marks enable row level security;
drop policy if exists read_all on public.sync_state; create policy read_all on public.sync_state for select to anon,authenticated using(true);
drop policy if exists read_all on public.sync_marks; create policy read_all on public.sync_marks for select to anon,authenticated using(true);
grant select on public.sync_state,public.sync_marks to anon,authenticated;
revoke insert,update,delete,truncate on public.sync_state,public.sync_marks from anon,authenticated;

-- tg_argv[0] = 나누는 기준 칸(date_key·month_key·note_key), 없으면 표 전체를 '*' 하나로. 내용이 그대로인 다시 저장은 세지 않음
create or replace function public.sync_mark() returns trigger language plpgsql security definer set search_path='' as $$
declare s text[]; v bigint; c text := case when tg_nargs>0 then format('x.%I::text',tg_argv[0]) else '''*''::text' end;
begin
  if tg_op='INSERT' then execute format('select array_agg(distinct %s) from new_rows x',c) into s;
  elsif tg_op='DELETE' then execute format('select array_agg(distinct %s) from old_rows x',c) into s;
  else execute format('select array_agg(distinct k) from (select %1$s k from new_rows x join old_rows o on o.id=x.id where x.* is distinct from o.* union select %1$s from old_rows x join new_rows n on n.id=x.id where x.* is distinct from n.*) q',c) into s;
  end if;
  if s is null then return null; end if;
  update public.sync_state set ver=ver+1 where id=1 returning ver into v;
  insert into public.sync_marks(tbl,scope,ver) select tg_table_name,k,v from unnest(s) k where k is not null on conflict(tbl,scope) do update set ver=excluded.ver;
  return null;
end $$;
revoke all on function public.sync_mark() from public,anon,authenticated;

do $$ declare r record; a text; begin
  for r in select * from (values('todos','date_key'),('memos','date_key'),('rhythm_blocks','date_key'),('sleep','date_key'),('meal_entries','date_key'),('habit_checks','date_key'),('recurring_exceptions','date_key'),('contents','month_key'),('goal_notes','note_key'),
    ('reading_quotes',null),('habits',null),('recurring_items',null),('body_records',null),('pantry_items',null),('menu_library',null),('workout_notes',null),('scraps',null)) t(t,c) loop
    a := coalesce(quote_literal(r.c),'');
    execute format('drop trigger if exists sync_mark_i on public.%1$I; drop trigger if exists sync_mark_u on public.%1$I; drop trigger if exists sync_mark_d on public.%1$I;',r.t);
    execute format('create trigger sync_mark_i after insert on public.%I referencing new table as new_rows for each statement execute function public.sync_mark(%s)',r.t,a);
    execute format('create trigger sync_mark_u after update on public.%I referencing old table as old_rows new table as new_rows for each statement execute function public.sync_mark(%s)',r.t,a);
    execute format('create trigger sync_mark_d after delete on public.%I referencing old table as old_rows for each statement execute function public.sync_mark(%s)',r.t,a);
  end loop;
end $$;

-- 번호와 목록을 한 문장으로 읽어 같은 순간의 값. p_since가 서버 번호보다 크면(서버를 되돌린 경우) reset
create or replace function public.sync_changes(p_since bigint default null) returns jsonb language sql stable security invoker set search_path='' as $$
  select jsonb_build_object('ver',s.ver,'reset',coalesce(p_since>s.ver,false),'changes',
    coalesce((select jsonb_agg(jsonb_build_array(m.tbl,m.scope) order by m.ver) from public.sync_marks m where p_since is not null and m.ver>p_since),'[]'))
  from public.sync_state s where s.id=1 $$;
revoke all on function public.sync_changes(bigint) from public;
grant execute on function public.sync_changes(bigint) to anon,authenticated;
notify pgrst,'reload schema';

-- ── 아이폰·맥 단축어용 함수(2026-12-29) — 메모·리듬·할 일·스크랩. 원본은 배포된 서버 ──
create extension if not exists http with schema extensions; -- scrap_title이 웹페이지 제목을 읽을 때 씀
-- 단축어 '리듬'의 대화 흐름. 단축어는 "보여주고 고른 값을 되돌려주기"만 하고, 목록·순서·단계·저장은 전부 여기서 정함
-- (그래서 이 함수만 고치면 단축어를 다시 추가하지 않아도 바뀜).
-- 응답: {type: list|time|done, title, items, state, message}. state는 다음 요청에 그대로 되돌아오는 진행 상태.
-- 규칙은 본앱과 같음: 새벽 4시 경계, 콘텐츠 막대 자동 종료, 업무·외출은 겹침을 묻지 않음, 해빗 자동 체크, 운동 통계 알림.
create or replace function public.quick_step(p_state text default '', p_input text default '')
returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
declare
  c_cats constant jsonb := '[["exercise","운동",["홈트","헬스장","바레","러닝"]],["rest","휴식",["낮잠","빈둥빈둥"]],["groom","단장",[]],["work","업무",["재택","외근"]],["appointment","외출",[]],["note","작업",["일기","노트정리","개인작업","콘텐츠"]],["enjoy","감상",[]],["home","살림",["정리","세탁","주방"]],["sleep","수면",[]]]';
  c_skip constant text := '세부 항목 없이';
  v_tz text := coalesce((select nullif(timezone,'') from public.user_settings limit 1), 'Asia/Seoul');
  v_now timestamp := now() at time zone v_tz;
  v_today date := (v_now - interval '4 hours')::date;
  v_dk text := to_char(v_today, 'YYYY-MM-DD');
  v_prev text := to_char(v_today - 1, 'YYYY-MM-DD');
  v_nowhm text := to_char(v_now, 'HH24:MI');
  -- 논리적 하루 안에서의 분(00~04시는 24시 이후로)
  v_nm int := extract(epoch from v_now - v_today::timestamp)::int / 60;
  s text[] := string_to_array(coalesce(p_state,''), '|');
  v_step text := coalesce(s[1], '');
  v_in text := btrim(coalesce(p_input,''), E' \t\r\n');
  v_mode text; v_cat text; v_sub text; v_ccid text; v_hm text; v_m int; v_min int; v_e int;
  v_label text; v_items jsonb; r record; o record; v_h int; v_mi int;
  v_cid text; v_ms bigint := floor(extract(epoch from clock_timestamp()) * 1000);
  v_msg text; v_odk text; v_ost text; v_habit text; v_ask boolean := false;
  v_mon date; v_from date; v_streak int := 0; v_wk int; v_mc int; v_n int; i int;
begin
  -- ── 첫 목록 ──
  if v_step = '' then
    select coalesce(jsonb_agg(x.t), '[]') into v_items from (
      select public.quick_block_name(b.cat, b.text) || ' 종료 (' || b.start_time || '부터)' t
      from public.rhythm_blocks b where b.date_key in (v_dk, v_prev) and b.end_time = '' and b.start_time <> '' and b.client_id is not null
      order by b.date_key desc, b.created desc limit 3) x;
    v_items := v_items || jsonb_build_array(case when jsonb_array_length(v_items) > 0 then '다른 리듬 시작' else '리듬 시작' end, '시간 정해서 시작', '지난 리듬 기록');
    return jsonb_build_object('type','list','title','리듬','items',v_items,'state','main');
  end if;

  if v_step = 'main' then
    select * into o from public.rhythm_blocks b where b.date_key in (v_dk, v_prev) and b.end_time = '' and b.client_id is not null
      and v_in = public.quick_block_name(b.cat, b.text) || ' 종료 (' || b.start_time || '부터)' order by b.date_key desc, b.created desc limit 1;
    if found then
      v_step := 'when'; v_mode := 'stop'; v_cat := o.cat; v_sub := ''; v_ccid := o.client_id; v_hm := o.date_key;
    else
      v_mode := case when v_in like '%지난 리듬%' then 'past' when v_in like '%시간 정해서%' then 'at' when v_in like '%시작' then 'now' end;
      if v_mode is null then return jsonb_build_object('type','done','message','다시 한 번 눌러 주세요'); end if;
      select jsonb_agg(c->>1) into v_items from jsonb_array_elements(c_cats) c where v_mode <> 'past' or c->>0 <> 'sleep';
      return jsonb_build_object('type','list','title',case v_mode when 'past' then '어떤 리듬이었나요?' else '어떤 리듬을 시작할까요?' end,'items',v_items,'state','cat|'||v_mode);
    end if;

  -- ── 종류 → 세부 항목 ──
  elsif v_step in ('cat','sub') then
    v_mode := s[2];
    if v_step = 'cat' then select c->>0 into v_cat from jsonb_array_elements(c_cats) c where v_in = c->>1; else v_cat := s[3]; end if;
    if v_cat is null then return jsonb_build_object('type','done','message','다시 한 번 눌러 주세요'); end if;
    if v_step = 'cat' then
      select c->>1, c->2 into v_label, v_items from jsonb_array_elements(c_cats) c where c->>0 = v_cat;
      if v_cat = 'enjoy' then
        select coalesce(jsonb_agg(x.t),'[]') into v_items from (select case content_cat when 'drama' then '드라마' else '영화' end || ' - ' || title t
          from public.contents where status = 'watching' and content_cat in ('drama','movie') order by last_activity_at desc nulls last limit 6) x;
      elsif v_cat in ('work','appointment') then
        -- 오늘 일정 제목을 앞에(본앱 칩과 같음: 업무=업무 일정, 외출=시각 있는 다른 일정)
        select coalesce(jsonb_agg(distinct btrim(t.text)),'[]') || v_items into v_items from public.todos t where t.is_event
          and (t.date_key = v_dk or (v_cat = 'work' and t.date_key < v_dk and t.event_end_date >= v_dk))
          and ((v_cat = 'work' and t.event_cat = 'work') or (v_cat = 'appointment' and coalesce(t.event_time,'') <> '' and t.event_cat is distinct from 'work'));
      end if;
      if jsonb_array_length(v_items) > 0 then
        return jsonb_build_object('type','list','title',v_label || ' — 세부 항목','items',v_items || to_jsonb(c_skip),'state','sub|'||v_mode||'|'||v_cat);
      end if;
      v_sub := '';
    else
      v_sub := case when v_in = c_skip then '' else replace(v_in,'|','/') end;
      if v_cat = 'enjoy' and v_in <> c_skip then
        select client_id into v_ccid from public.contents where status = 'watching' and content_cat in ('drama','movie')
          and v_in = case content_cat when 'drama' then '드라마' else '영화' end || ' - ' || title order by last_activity_at desc nulls last limit 1;
      end if;
    end if;
    v_ccid := coalesce(v_ccid,'');
    if v_mode = 'now' then v_step := 'save'; v_hm := v_nowhm;
    elsif v_mode = 'past' then
      return jsonb_build_object('type','time','title','언제 시작했나요?','state','start|past|'||v_cat||'|'||v_sub||'|'||v_ccid);
    else v_step := 'when'; v_hm := ''; end if;

  else
    v_mode := s[2]; v_cat := s[3]; v_sub := coalesce(s[4],''); v_ccid := coalesce(s[5],''); v_hm := coalesce(s[6],'');
  end if;

  -- 종료라면 대상 막대를 다시 읽음(그 사이 다른 기기에서 끝났을 수 있음)
  if v_mode = 'stop' then
    select * into o from public.rhythm_blocks b where b.client_id = v_ccid and b.date_key = v_hm;
    if not found or o.end_time <> '' then return jsonb_build_object('type','done','message','이미 끝난 리듬이에요'); end if;
    v_odk := o.date_key; v_ost := o.start_time;
    v_min := public.quick_min(v_ost) - case when v_odk = v_prev then 1440 else 0 end;
  end if;

  -- ── 언제? 목록 ──
  if v_step = 'when' then
    v_items := jsonb_build_array('지금 (' || v_nowhm || ')');
    foreach i in array array[10,30] loop
      if v_nm - i >= 0 and (v_min is null or v_nm - i > v_min) then
        v_items := v_items || to_jsonb(i || '분 전 (' || to_char(v_now - make_interval(mins => i), 'HH24:MI') || ')');
      end if;
    end loop;
    return jsonb_build_object('type','list','title',case when v_mode = 'stop' then '언제 끝났나요?' when v_cat = 'sleep' then '언제 잠자리에 들었나요?' else '언제 시작했나요?' end,
      'items',v_items || to_jsonb('직접 고르기'::text),'state','pick|'||v_mode||'|'||v_cat||'|'||v_sub||'|'||v_ccid||'|'||v_hm);
  end if;

  if v_step in ('pick','start','end') then
    if v_step = 'pick' and v_in = '직접 고르기' then
      return jsonb_build_object('type','time','title',case v_mode when 'stop' then '언제 끝났나요?' else '언제 시작했나요?' end,'state',p_state);
    end if;
    -- "14:30", "지금 (14:30)", "오후 2:30", "2:30 PM" 모두 읽음
    select m[1]::int, m[2]::int into v_h, v_mi from regexp_match(v_in, '(\d{1,2}):(\d{2})') m;
    if v_h is not null then
      if v_in ~* '(오후|PM)' and v_h < 12 then v_h := v_h + 12; elsif v_in ~* '(오전|AM)' and v_h = 12 then v_h := 0; end if;
    end if;
    if v_h is null or v_h > 23 or v_mi > 59 then
      return jsonb_build_object('type','time','title','시각을 다시 골라 주세요','state',p_state);
    end if;
    v_label := lpad(v_h::text,2,'0') || ':' || lpad(v_mi::text,2,'0');
    v_m := public.quick_min(v_label);
    if v_step = 'end' then v_min := public.quick_min(v_hm); end if;
    -- 어제 켜 둔 막대는 어젯밤 시각으로도 끝낼 수 있음
    if v_odk = v_prev and v_m > v_nm then v_m := v_m - 1440; end if;
    if v_m > v_nm then return jsonb_build_object('type','time','title','아직 오지 않은 시각이에요. 다시 골라 주세요','state',p_state); end if;
    if v_min is not null and v_m < v_min or v_step = 'end' and v_m = v_min then
      return jsonb_build_object('type','time','title',coalesce(v_ost, v_hm) || ' 뒤의 시각을 골라 주세요','state',p_state);
    end if;
    if v_step = 'start' then
      return jsonb_build_object('type','time','title',v_label || '에 시작해서 언제 끝났나요?','state','end|past|'||v_cat||'|'||v_sub||'|'||v_ccid||'|'||v_label);
    elsif v_step = 'end' then v_step := 'save';
    elsif v_mode = 'stop' then v_step := 'stop';
    else v_step := 'save'; v_hm := v_label; end if;
  end if;

  -- ── 종료 저장 ──
  if v_step = 'stop' then
    update public.rhythm_blocks set end_time = v_label, auto_closed = false where client_id = o.client_id and date_key = o.date_key and end_time = '';
    if not found then return jsonb_build_object('type','done','message','이미 끝난 리듬이에요'); end if;
    v_msg := public.quick_block_name(o.cat, o.text) || ' 종료 · ' || o.start_time || '–' || v_label;
    if o.cat = 'exercise' and coalesce((select exercise_stat_enabled from public.user_settings limit 1), true) then
      -- 10분 뒤 운동 통계 알림(본앱 scheduleExerciseStatAlert와 같은 문구·기준, 오프 날은 세지 않음)
      v_mon := date_trunc('week', v_now)::date; v_from := date_trunc('month', v_now)::date;
      select count(*) filter (where d >= v_from and d <= v_now::date), count(*) filter (where d between v_mon and v_mon + 6) into v_mc, v_wk
        from (select b.date_key::date d from public.rhythm_blocks b where b.cat = 'exercise' and b.end_time <> '' and b.date_key >= to_char(least(v_mon, v_from),'YYYY-MM-DD')
          and not exists (select 1 from public.todos t where t.is_vacation and t.date_key <= b.date_key and t.event_end_date >= b.date_key)) q;
      for i in 1..4 loop
        exit when exists (select 1 from public.todos t where t.is_vacation and t.date_key <= to_char(v_mon - 7*i + 6,'YYYY-MM-DD') and t.event_end_date >= to_char(v_mon - 7*i,'YYYY-MM-DD'));
        select count(*) into v_n from public.rhythm_blocks b where b.cat = 'exercise' and b.end_time <> '' and b.date_key between to_char(v_mon - 7*i,'YYYY-MM-DD') and to_char(v_mon - 7*i + 6,'YYYY-MM-DD');
        exit when v_n < 3; v_streak := v_streak + 1;
      end loop;
      v_label := '이번달 ' || v_mc || '번째 운동이에요.' || case
        when v_wk >= 3 and v_streak > 0 then ' 이번주도 목표 달성! ' || (v_streak + 1) || '주 연속이에요.'
        when v_wk >= 3 then ' 이번주 목표 달성이에요!'
        when v_streak > 0 then ' 이번주 ' || v_wk || '번째, 벌써 ' || v_streak || '주째 꾸준히 이어가고 있어요.' else '' end;
      insert into public.alerts(source_type, source_cid, alert_at, title, body, sent) values ('exercise_stat', o.client_id, now() + interval '10 minutes', '운동 완료 🏃', v_label, false)
        on conflict (source_type, source_cid) do update set alert_at = excluded.alert_at, title = excluded.title, body = excluded.body, sent = false;
    end if;
    return jsonb_build_object('type','done','message',v_msg);
  end if;

  -- ── 수면: 취침 시각만(기상은 점수·해빗까지 이어져서 앱에서). 본앱 applySleepTime('sleep')과 같은 규칙 ──
  -- 기록은 일어나는 날에, 안 끝난 리듬(또는 취침으로 자동 종료됐던 것)은 취침 1분 전으로 닫음
  if v_step = 'save' and v_cat = 'sleep' then
    v_m := public.quick_min(v_hm);
    if v_m >= 600 and v_m < 1080 then return jsonb_build_object('type','done','message','낮에는 휴식 · 낮잠으로 기록해 주세요'); end if;
    v_odk := to_char(case when v_m >= 1080 then v_today + 1 else v_today end, 'YYYY-MM-DD');
    if exists (select 1 from public.sleep where date_key = v_odk and coalesce(wake_time,'') <> '') then
      return jsonb_build_object('type','done','message','이미 기상까지 기록된 날이에요. 앱에서 고쳐 주세요');
    end if;
    insert into public.sleep(date_key, sleep_time) values (v_odk, v_hm) on conflict (date_key) do update set sleep_time = excluded.sleep_time;
    v_label := to_char(time '00:00' + make_interval(mins => (v_m - 1) % 1440), 'HH24:MI');
    for r in select * from public.rhythm_blocks b where b.start_time <> '' and (b.end_time = '' or b.auto_closed)
      and ((b.date_key = v_dk and public.quick_min(b.start_time) < v_m) or (v_m < 600 and b.date_key = v_prev)) order by b.created loop
      update public.rhythm_blocks set end_time = v_label, auto_closed = true where id = r.id;
      if r.end_time = '' then v_msg := coalesce(v_msg || ', ', '') || public.quick_block_name(r.cat, r.text); end if;
    end loop;
    return jsonb_build_object('type','done','message','취침 ' || v_hm || ' · 잘 자요' || coalesce(' (' || v_msg || ' 종료)', ''));
  end if;

  -- ── 시작·지난 기록 저장 ──
  if v_step = 'overlap' then v_ask := true; v_step := 'save'; end if;
  if v_step = 'save' then
    v_m := public.quick_min(v_hm);
    if v_mode <> 'past' and not v_ask then
      -- 업무·외출·콘텐츠가 아닌 다른 막대가 켜져 있으면 먼저 물어봄
      select * into o from public.rhythm_blocks b where b.date_key in (v_dk, v_prev) and b.end_time = '' and b.start_time <> '' and b.client_id is not null
        and b.cat not in ('work','appointment') and not (b.cat = 'enjoy' and coalesce(b.content_cid,'') <> '') order by b.date_key desc, b.created desc limit 1;
      if found then
        return jsonb_build_object('type','list','title',public.quick_block_name(o.cat,o.text) || '도 진행 중이에요 (' || o.start_time || '부터)',
          'items',jsonb_build_array(public.quick_block_name(o.cat,o.text) || ' 종료하고 시작','둘 다 유지'),
          'state','overlap|'||v_mode||'|'||v_cat||'|'||v_sub||'|'||v_ccid||'|'||v_hm||'|'||o.client_id||'|'||o.date_key);
      end if;
    end if;
    if v_mode <> 'past' then
      -- 콘텐츠 막대(와 종료를 고른 막대)는 새 막대가 시작한 시각에 끝냄. 새 시작이 더 이르면 지금 시각으로
      for r in select * from public.rhythm_blocks b where b.date_key in (v_dk, v_prev) and b.end_time = '' and b.start_time <> ''
        and ((b.cat = 'enjoy' and coalesce(b.content_cid,'') <> '') or (v_ask and v_in like '%종료하고 시작' and b.client_id = s[7] and b.date_key = s[8])) loop
        update public.rhythm_blocks set auto_closed = false,
          end_time = case when v_m > public.quick_min(r.start_time) - case when r.date_key = v_prev then 1440 else 0 end then v_hm else v_nowhm end where id = r.id;
      end loop;
    end if;
    v_cid := 'sc' || v_ms::text || substr(md5(random()::text), 1, 6);
    insert into public.rhythm_blocks(date_key, cat, start_time, end_time, text, created, client_id, auto_closed, content_cid)
      values (v_dk, v_cat, v_hm, case when v_mode = 'past' then v_label else '' end, v_sub, v_ms, v_cid, false, nullif(v_ccid,''));
    v_habit := case when v_cat = 'exercise' then 'exercise' when v_cat = 'groom' then 'care' when v_cat = 'home' and v_sub = '정리' then 'tidy' when v_cat = 'note' and v_sub = '일기' then 'diary' end;
    if v_habit is not null and exists (select 1 from public.habits h where h.habit_id = v_habit and coalesce(h.periods->-1->>'end','') = '') then
      insert into public.habit_checks(habit_name, date_key, checked_time) values (v_habit, v_dk, v_hm)
        on conflict (habit_name, date_key) do update set checked_time = coalesce(public.habit_checks.checked_time, excluded.checked_time);
    end if;
    return jsonb_build_object('type','done','message',public.quick_block_name(v_cat, v_sub) || case when v_mode = 'past' then ' 기록 · ' || v_hm || '–' || v_label else ' 시작 · ' || v_hm end);
  end if;
  return jsonb_build_object('type','done','message','다시 한 번 눌러 주세요');
end $$;
-- "작업 · 개인작업" 형태의 표시 이름
create or replace function public.quick_block_name(p_cat text, p_text text) returns text language sql immutable set search_path = '' as $$
  select l || case when coalesce(btrim(p_text),'') in ('', l) then '' else ' · ' || regexp_replace(btrim(p_text), '^(드라마|영화|독서) - ', '') end
  from (select coalesce('{"exercise":"운동","rest":"휴식","groom":"단장","work":"업무","appointment":"외출","note":"작업","enjoy":"감상","home":"살림"}'::jsonb ->> p_cat, '리듬') l) q $$;
-- HH:MM → 새벽 4시 경계 기준 분(00~04시는 24시 이후)
create or replace function public.quick_min(p text) returns int language sql immutable set search_path = '' as $$
  select m + case when m < 240 then 1440 else 0 end from (select split_part(p,':',1)::int * 60 + split_part(p,':',2)::int m) q $$;
revoke all on function public.quick_step(text,text), public.quick_block_name(text,text), public.quick_min(text) from public;
grant execute on function public.quick_step(text,text), public.quick_block_name(text,text), public.quick_min(text) to anon, authenticated;

create or replace function public.quick_add(p_kind text, p_text text default '')
returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
declare
  v_tz text := coalesce((select nullif(timezone,'') from public.user_settings limit 1), 'Asia/Seoul');
  v_now timestamp := now() at time zone v_tz;
  v_dk text := to_char(v_now - interval '4 hours', 'YYYY-MM-DD');
  v_hm text := to_char(v_now, 'HH24:MI');
  v_ms bigint := floor(extract(epoch from clock_timestamp()) * 1000);
  v_cid text := 'sc' || v_ms::text || substr(md5(random()::text), 1, 6);
  v_text text := btrim(coalesce(p_text, ''), E' \t\r\n');
begin
  if v_text = '' then return jsonb_build_object('ok', false, 'message', '내용이 없어서 저장하지 않았어요'); end if;
  if length(v_text) > 5000 then return jsonb_build_object('ok', false, 'message', '글이 너무 길어서 저장하지 않았어요'); end if;
  if p_kind = 'memo' then
    insert into public.memos(date_key, memo_time, text, created, client_id) values (v_dk, v_hm, v_text, v_ms, v_cid);
    return jsonb_build_object('ok', true, 'message', '메모를 저장했어요 · ' || v_hm);
  elsif p_kind = 'todo' then
    -- 본앱 새 할 일의 기본값과 같음(오후 칸, 알림 없음)
    insert into public.todos(date_key, text, done, created, time_section, client_id, strike_parts, strike_times, cat)
      values (v_dk, regexp_replace(v_text, '\s*[\r\n]+\s*', ' ', 'g'), false, v_ms, 'afternoon', v_cid, '[]', '{}', 'todo');
    return jsonb_build_object('ok', true, 'message', '할 일을 추가했어요');
  end if;
  return jsonb_build_object('ok', false, 'message', '알 수 없는 종류예요');
end $$;

-- 스크랩 제목: 웹페이지 글에서 제목 뽑기. server/functions/scrap-title의 titleOf·tidyInsta와 같은 규칙(바꿀 때 둘 다)
create or replace function public.scrap_title_parse(p_html text, p_host text)
returns text language plpgsql immutable set search_path = '' as $$
declare
  h text := left(p_html, 400000); k text; m text; t text; e text; n text; ln text; x text[];
begin
  foreach k in array array['og','twitter'] loop
    for m in select r[1] from regexp_matches(h, '(<meta\M[^>]*>)', 'gi') r loop
      if m ~* ('(property|name)\s*=\s*["'']?' || k || ':title["''\s/>]') then
        t := coalesce(substring(m from 'content\s*=\s*"([^"]*)"'), substring(m from 'content\s*=\s*''([^'']*)'''));
        exit when btrim(coalesce(t,'')) <> '';
      end if;
    end loop;
    exit when btrim(coalesce(t,'')) <> '';
  end loop;
  if btrim(coalesce(t,'')) = '' then t := (regexp_match(h, '<title[^>]*>([^<]*)', 'i'))[1]; end if;
  if t is null then return null; end if;
  for e in select distinct r[1] from regexp_matches(t, '(&#x?[0-9a-fA-F]+;)', 'g') r loop
    begin
      t := replace(t, e, chr(case when e ~* '^&#x' then ('x' || lpad(substring(e from 4 for length(e) - 4), 8, '0'))::bit(32)::int else substring(e from 3 for length(e) - 3)::int end));
    exception when others then t := replace(t, e, ''); end;
  end loop;
  t := replace(replace(replace(replace(replace(replace(t, '&quot;', '"'), '&apos;', ''''), '&lt;', '<'), '&gt;', '>'), '&nbsp;', ' '), '&amp;', '&');
  if p_host ~ '(^|\.)instagram\.com$' then
    -- "Instagram의 이름님 : "본문 전체"" → "이름 · 본문 첫 줄"
    x := regexp_match(btrim(t), '^Instagram의\s*([^\n]+?)님\s*[:：]\s*["“]?(.*)$');
    if x is null then x := regexp_match(btrim(t), '^([^\n]+?)\s+on Instagram\s*[:：]\s*["“]?(.*)$'); end if;
    if x is not null then
      n := btrim(x[1]);
      for ln in select regexp_split_to_table(regexp_replace(x[2], '["”]\s*$', ''), '\n') loop
        ln := regexp_replace(ln, '#[^\s#]+', ' ', 'g');
        ln := regexp_replace(ln, '[\U0001F000-\U0001FAFF\u2300-\u23FF\u2600-\u27BF\u2B00-\u2BFF\u200D\uFE0F\u20E3]', '', 'g');
        ln := btrim(regexp_replace(ln, '\s+', ' ', 'g'));
        if ln ~ '[[:alnum:]가-힣]{2}' then
          return n || ' · ' || case when length(ln) > 60 then btrim(left(ln, 60)) || '…' else ln end;
        end if;
      end loop;
      return n || '님의 인스타그램';
    elsif btrim(t) ~* '^instagram$' then return null;
    end if;
  end if;
  return nullif(left(btrim(regexp_replace(t, '\s+', ' ', 'g')), 300), '');
end $$;

-- 링크 하나의 제목을 바로 읽어 옴. 2.2초 안에 못 읽으면 빈 값(저장은 그대로, 앱이 나중에 scrap-title로 다시 시도)
create or replace function public.scrap_title(p_url text)
returns text language plpgsql volatile security invoker set search_path = '' as $$
declare
  v_host text := lower(substring(p_url from '^https?://([^/:?#@]+)(?:[/?#]|$)')); v_url text := p_url; r record;
begin
  -- 바깥 웹사이트 주소만 — 내부 주소·숫자 주소·다른 포트는 읽지 않음
  if v_host is null or v_host !~ '\.' or v_host ~ '^[0-9.]+$' or v_host ~ '(^|\.)(localhost|local|internal|lan|home|arpa)$' then return null; end if;
  if v_host = 'blog.naver.com' then v_url := regexp_replace(p_url, '^https?://blog\.', 'https://m.blog.', 'i'); end if;
  perform extensions.http_set_curlopt('CURLOPT_TIMEOUT_MS', '2200');
  if v_host ~ '(^|\.)(youtube\.com|youtu\.be)$' then
    select status, content into r from extensions.http_get('https://www.youtube.com/oembed?format=json&url=' || extensions.urlencode(p_url::varchar));
    if r.status = 200 then return nullif(left(btrim(r.content::jsonb->>'title'), 300), ''); end if;
    return null;
  end if;
  select status, content into r from extensions.http(('GET', v_url, array[
    extensions.http_header('User-Agent', 'Mozilla/5.0 (compatible; iikoto-scrap/1.0)'),
    extensions.http_header('Accept', 'text/html,*/*;q=0.5'),
    extensions.http_header('Accept-Language', 'ko,en;q=0.8')], null, null)::extensions.http_request);
  if r.status <> 200 then return null; end if;
  return public.scrap_title_parse(r.content, v_host);
exception when others then return null;
end $$;
revoke all on function public.scrap_title(text), public.scrap_title_parse(text,text) from public;
grant execute on function public.scrap_title(text), public.scrap_title_parse(text,text) to anon, authenticated;

-- 단축어 '이이코토 스크랩'(공유 시트). 순서: 제목 확인·수정(글은 첫 줄이 기본) → 저장 → 분류. 첫 창에서 취소하면 아무것도 저장하지 않음. 분류에서 닫으면 미분류로 남음.
-- 단축어는 매번 공유 내용(p_text·p_name)을 함께 보내므로 저장은 두 번째 호출에서 함. state: 'new|t' 새 링크·글 제목 / 'cid|t' 이미 모은 링크 제목 / 'cid' 분류 ('new'는 예전 방식 글 분류).
-- 응답: {type: list|text|done, title, items, default, state, message}. 분류 이름은 앱 SCRAP_CATS와 같게.
create or replace function public.quick_scrap(p_state text default '', p_input text default '', p_text text default '', p_name text default '')
returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
declare
  c_cats constant jsonb := '[["idea","글감"],["shoot","촬영"],["place","장소"],["recipe","레시피"],["shop","쇼핑"],["move","운동"],["ref","참고"]]';
  c_later constant text := '나중에 정하기';
  v_ms bigint := floor(extract(epoch from clock_timestamp()) * 1000);
  v_t text := btrim(coalesce(p_text,''), E' \t\r\n'); v_name text := btrim(regexp_replace(coalesce(p_name,''), '\s+', ' ', 'g'));
  v_in text := left(btrim(regexp_replace(coalesce(p_input,''), '\s+', ' ', 'g')), 300);
  v_st text := split_part(coalesce(p_state,''), '|', 1); v_step text := split_part(coalesce(p_state,''), '|', 2);
  v_url text; v_rest text; v_site text; v_title text; v_cid text; v_cat text; v_lab text; v_old boolean; v_first text;
begin
  if v_st in ('', 'new') then
    if v_t = '' then return jsonb_build_object('type','done','message','저장할 링크나 글이 없어요'); end if;
    v_url := regexp_replace(substring(v_t from 'https?://[^\s<>"'']+'), '[,.\]]+$', '');
    if position('(' in v_url) = 0 then v_url := regexp_replace(v_url, '[),.]+$', ''); end if; -- 위키처럼 주소에 괄호가 있는 경우는 그대로
    if v_url is not null then
      v_site := regexp_replace(lower(substring(v_url from '^https?://([^/:?#]+)')), '^(www|m)\.', '');
      v_rest := btrim(regexp_replace(replace(v_t, v_url, ' '), '(https?://\S+|\s)+', ' ', 'g'));
      -- 공유 시트가 넘겨준 이름을 제목으로. 주소나 사이트 이름뿐이면 쓰지 않음
      if v_name <> '' and v_name !~* '^(https?://|www\.)' and position(lower(v_name) in lower(v_url)) = 0 and v_name !~* '^[a-z0-9.-]+\.[a-z]{2,}$' then v_title := left(v_name, 300); end if;
      if v_rest !~ '[[:alnum:]가-힣]' then v_rest := ''; end if;
      if v_title is null and v_rest <> '' then v_title := left(v_rest, 300); v_rest := ''; end if;
      if v_rest = v_title or length(v_rest) > 500 then v_rest := ''; end if;
      select cid into v_cid from public.scraps where url = v_url order by created desc limit 1;
    end if;
    v_old := v_cid is not null;
    -- 글은 첫 줄이 기본 제목. 고치지 않았으면 제목 칸은 비워 둠(앱이 첫 줄을 제목으로 보여 줌)
    if v_url is null then
      v_first := btrim(left(btrim(regexp_replace(split_part(v_t, E'\n', 1), '\s+', ' ', 'g')), 300));
      if v_step = 't' and v_in = v_first then v_in := ''; end if;
    end if;
    -- 같은 글이 2분 안에 또 오면(응답이 끊겨 다시 누름) 새로 만들지 않음
    if v_url is null and v_st = 'new' then select cid into v_cid from public.scraps where kind = 'text' and body = v_t and created > v_ms - 120000 order by created desc limit 1; end if;
  else v_cid := v_st; end if;

  -- 1) 첫 호출: 아직 저장하지 않고 묻기만 함
  if v_st = '' then
    if v_url is null then return jsonb_build_object('type','text','state','new|t','default',v_first,'title','이 제목으로 저장할까요?');
    else
      if v_old then select coalesce(nullif(title,''), v_title) into v_title from public.scraps where cid = v_cid; end if;
      if coalesce(v_title,'') = '' then v_title := public.scrap_title(v_url); end if; -- 이름이 안 넘어온 링크(인스타그램 등)는 바로 읽어 채움
      return jsonb_build_object('type','text','state',coalesce(v_cid,'new') || '|t','default',coalesce(v_title,''),
        'title', case when v_old then '이미 모은 링크예요. ' else '' end || case when coalesce(v_title,'') = '' then '제목을 적어 주세요 (비워 두면 자동으로 채워요)' else '이 제목으로 저장할까요?' end);
    end if;
  -- 2) 제목을 완료함: 여기서 저장
  elsif v_st = 'new' and v_cid is null then
    v_cid := 'q' || to_hex(v_ms) || substr(md5(random()::text), 1, 6);
    insert into public.scraps(cid, kind, url, title, body, site, note, created)
      values (v_cid, case when v_url is null then 'text' else 'link' end, v_url, case when v_step = 't' then nullif(v_in,'') end, case when v_url is null then v_t end, v_site, nullif(v_rest,''), v_ms);
  elsif v_step = 't' and v_in <> '' then update public.scraps set title = v_in, updated_at = now() where cid = v_cid;
  end if;

  -- 3) 분류: 고르면 끝
  if v_st <> '' and v_step <> 't' then
    select c->>0, c->>1 into v_cat, v_lab from jsonb_array_elements(c_cats) c where c->>1 = v_in;
    if v_cat is null then
      select coalesce((select c->>1 from jsonb_array_elements(c_cats) c where c->>0 = x.cat), '미분류') into v_lab from public.scraps x where cid = v_cid;
    else update public.scraps set cat = v_cat, updated_at = now() where cid = v_cid; end if;
    return jsonb_build_object('type','done','message','스크랩했어요 · ' || coalesce(v_lab,'미분류'));
  end if;
  return jsonb_build_object('type','list','state',v_cid,'title','어디에 모을까요?',
    'items',(select jsonb_agg(c->1) from jsonb_array_elements(c_cats) c) || jsonb_build_array(c_later));
end $$;
revoke all on function public.quick_scrap(text,text,text,text) from public;
grant execute on function public.quick_scrap(text,text,text,text) to anon, authenticated;
notify pgrst, 'reload schema';

-- 단축어 '할 일'의 대화 흐름(추가·체크·방금 체크 취소). quick_step과 같은 방식: 목록·순서·저장을 모두 여기서 정함.
-- 응답: {type: list|text|done, title, items, state, message}
-- state: 'list' 또는 'list|cid|조각번호|원래 시각' — 뒤쪽은 방금 체크한 항목(취소용). 조각번호 -1은 조각 없는 할 일.
-- 완료 규칙은 본앱과 같음: 조각은 조각별 완료 시각, 마지막 조각까지 끝나면 전체 완료, "18:30 …"은 실제 체크 시각으로 교체, 알림 정리.
create or replace function public.quick_todo(p_state text default '', p_input text default '')
returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
declare
  c_add constant text := '새 할 일 추가';
  c_undo constant text := '방금 체크 취소';
  v_tz text := coalesce((select nullif(timezone,'') from public.user_settings limit 1), 'Asia/Seoul');
  v_now timestamp := now() at time zone v_tz;
  v_dk text := to_char(v_now - interval '4 hours', 'YYYY-MM-DD');
  v_ms bigint := floor(extract(epoch from now()) * 1000);
  s text[] := string_to_array(coalesce(p_state,''), '|');
  v_in text := btrim(coalesce(p_input,''), E' \t\r\n');
  t record; h record; v_title text; v_undo text := ''; v_items jsonb; v_sp jsonb; v_st jsonb; v_done boolean; v_n int; v_idx int; v_orig text;
begin
  if coalesce(s[1],'') = 'add' then return public.quick_add('todo', p_input) || '{"type":"done"}'; end if;

  if s[1] = 'list' and v_in <> '' then
    if v_in = c_add then return jsonb_build_object('type','text','title','할 일을 적어 주세요','state','add'); end if;

    if v_in = c_undo and coalesce(s[2],'') <> '' then
      select * into t from public.todos where date_key = v_dk and client_id = s[2];
      if found then
        v_idx := s[3]::int; v_sp := coalesce(t.strike_parts,'[]'); v_st := coalesce(t.strike_times,'{}');
        if v_idx >= 0 then
          select coalesce(jsonb_agg(e),'[]') into v_sp from jsonb_array_elements(v_sp) e where e <> to_jsonb(v_idx);
          v_st := v_st - v_idx::text;
        end if;
        update public.todos set done = false, completed_at = null, strike_parts = v_sp, strike_times = v_st,
          text = case when coalesce(s[4],'') <> '' then regexp_replace(text, '^\d{1,2}:\d{2}', s[4]) else text end where id = t.id;
        -- 아직 오지 않은 알림이면 다시 걸어 둠
        if t.done and t.todo_alert_on and t.alert_time ~ '^\d{1,2}:\d{2}$' and (t.date_key || ' ' || t.alert_time)::timestamp > v_now then
          insert into public.alerts(source_type, source_cid, alert_at, title, sent)
            values ('todo', t.client_id, (t.date_key || ' ' || t.alert_time)::timestamp at time zone v_tz, case when coalesce(s[4],'') <> '' then regexp_replace(t.text, '^\d{1,2}:\d{2}', s[4]) else t.text end, false)
            on conflict (source_type, source_cid) do update set alert_at = excluded.alert_at, title = excluded.title, sent = false;
        end if;
        v_title := '체크를 취소했어요';
      end if;
    else
      -- 고른 글과 같은 첫 번째 남은 항목을 완료
      select q.* into h from public.quick_todo_open(v_dk) q where q.label = v_in order by q.ord limit 1;
      if found then
        select * into t from public.todos where date_key = v_dk and client_id = h.cid;
        v_sp := coalesce(t.strike_parts,'[]'); v_st := coalesce(t.strike_times,'{}'); v_done := true;
        if h.idx >= 0 then
          v_sp := v_sp || to_jsonb(h.idx); v_st := v_st || jsonb_build_object(h.idx::text, v_ms);
          select count(*) into v_n from public.quick_todo_parts(t.text) p where not v_sp @> to_jsonb(p.idx);
          v_done := v_n = 0;
        end if;
        if v_done then v_orig := (regexp_match(t.text, '^(\d{1,2}:\d{2})\s+\S'))[1]; end if;
        update public.todos set strike_parts = v_sp, strike_times = v_st, done = v_done, completed_at = case when v_done then v_ms end,
          text = case when v_orig is not null then regexp_replace(text, '^\d{1,2}:\d{2}', to_char(v_now,'HH24:MI')) else text end where id = t.id;
        if v_done then delete from public.alerts where source_type in ('todo','todo_snooze') and source_cid = t.client_id; end if;
        v_title := h.label || ' 완료'; v_undo := '|' || t.client_id || '|' || h.idx || '|' || coalesce(v_orig,'');
      else v_title := '이미 끝났거나 바뀐 항목이에요'; end if;
    end if;
  end if;

  select coalesce(jsonb_agg(q.label order by q.ord),'[]') into v_items from public.quick_todo_open(v_dk) q;
  return jsonb_build_object('type','list','state','list' || v_undo,
    'title', coalesce(v_title, case when jsonb_array_length(v_items) > 0 then '남은 할 일 ' || jsonb_array_length(v_items) else '남은 할 일이 없어요' end),
    'items', jsonb_build_array(c_add) || case when v_undo <> '' then jsonb_build_array(c_undo) else '[]' end || v_items);
end $$;
-- "묶음 > 조각 / 조각"을 나눔(본앱 parseTodoTextParts). "->" 화살표는 묶음 표시가 아님
create or replace function public.quick_todo_parts(p_text text) returns table(idx int, prefix text, part text) language sql immutable set search_path = '' as $$
  with a as (select regexp_instr(p_text, '(?<!-)>') i),
  b as (select case when i > 0 then btrim(left(p_text, i - 1)) else '' end pre, case when i > 0 then substr(p_text, i + 1) else p_text end rest from a)
  select (row_number() over (order by u.n) - 1)::int, b.pre, btrim(u.x) from b, unnest(string_to_array(b.rest, '/')) with ordinality u(x, n) where btrim(u.x) <> '' $$;
-- 그날 남은 할 일(조각이 여러 개면 조각별 한 줄). 순서는 본앱 목록과 같음: 시간대 → 고정 → 직접 정한 순서 → 앞머리 시각
create or replace function public.quick_todo_open(p_dk text) returns table(ord bigint, cid text, idx int, label text) language sql stable set search_path = '' as $$
  select row_number() over (order by case t.time_section when 'morning' then 0 when 'afternoon' then 1 when 'night' then 2 else 3 end, coalesce(t.pinned,false) desc,
      t.sort_order nulls last, coalesce(lpad(substring(t.text from '^\d{1,2}:\d{2}'),5,'0'),'99'), t.created, p.idx),
    t.client_id, case when c.n > 1 then p.idx else -1 end,
    case when c.n > 1 then case when p.prefix <> '' then p.prefix || ' > ' else '' end || p.part else btrim(t.text) end
  from public.todos t cross join lateral (select count(*) n from public.quick_todo_parts(t.text)) c
    cross join lateral (select * from public.quick_todo_parts(t.text) q where c.n > 1 or q.idx = 0) p
  where t.date_key = p_dk and not coalesce(t.is_event,false) and not coalesce(t.done,false) and t.client_id is not null
    and (c.n = 1 or not coalesce(t.strike_parts,'[]') @> to_jsonb(p.idx)) $$;
revoke all on function public.quick_todo(text,text), public.quick_todo_parts(text), public.quick_todo_open(text) from public;
grant execute on function public.quick_todo(text,text), public.quick_todo_parts(text), public.quick_todo_open(text) to anon, authenticated;
notify pgrst, 'reload schema';
