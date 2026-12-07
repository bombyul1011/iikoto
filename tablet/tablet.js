// ══════════════════════════════════════════════════════════
// iikoto 아카이브앱 — 기록을 모아 보는 읽기 전용 대시보드(iPad·PC 가로 우선, 세로·모바일 화면도 지원)
// - 기록 입력 기능 없음(설정의 앱 키 입력만). iikoto 본 Supabase 프로젝트를 그대로 읽기만 함.
// - 유지보수: 주요 기능 변경 시 수동으로 반영(자동 동기화 없음)
// ══════════════════════════════════════════════════════════

const SUPA_URL='https://vqvpzrxmtpryzhontlxc.supabase.co';
const SUPA_KEY='eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZxdnB6cnhtdHByeXpob250bHhjIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODEwNTgxMjksImV4cCI6MjA5NjYzNDEyOX0.pbtq1UMPC7ylYM1H2xVa19C1TFlceLmEfEtkz3WK2VI';

// ── 앱 키(감사 P0-1 3단계) — 본앱과 같은 localStorage 키(iikoto_app_key, JSON 문자열)를 읽어 x-client-info로 실어 보냄.
// 같은 브라우저에서는 본앱 설정과 공유되고, 홈 화면 앱처럼 저장소가 따로인 경우엔 이 앱 설정탭에서 따로 입력.
const APP_KEY_LS='iikoto_app_key';
function getAppKey(){
  try{const raw=localStorage.getItem(APP_KEY_LS);if(!raw)return '';let v=raw;try{v=JSON.parse(raw);}catch(e){}return typeof v==='string'?v.trim():'';}catch(e){return '';}
}
function supaHeaders(extra){
  const h={'apikey':SUPA_KEY,'Authorization':'Bearer '+SUPA_KEY,...(extra||{})};
  const k=getAppKey();
  if(k)h['x-client-info']='iikoto|'+k;
  return h;
}
async function _appKeyCode(k){
  const buf=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(k));
  return Array.from(new Uint8Array(buf)).map(b=>b.toString(16).padStart(2,'0')).join('');
}
function saveAppKeyTablet(){
  const input=document.getElementById('app-key-input');
  const statusEl=document.getElementById('app-key-status');
  const val=(input.value||'').trim().toLowerCase();
  if(!/^[0-9a-f]{64}$/.test(val)){statusEl.textContent='본앱에서 만든 64자리 앱 키를 그대로 붙여 넣어주세요';statusEl.classList.remove('saved');return;}
  localStorage.setItem(APP_KEY_LS,JSON.stringify(val));
  input.value='';
  _loadAppKeyStatus();
}
async function _loadAppKeyStatus(){
  const statusEl=document.getElementById('app-key-status');if(!statusEl)return;
  const k=getAppKey();
  if(!k){statusEl.textContent='이 기기에는 아직 앱 키가 없어요';statusEl.classList.remove('saved');return;}
  statusEl.textContent=`저장됨 · 등록 코드 ${(await _appKeyCode(k)).slice(0,8)}…`;
  statusEl.classList.add('saved');
}
async function supaFetch(path){
  try{
    const res=await fetch(SUPA_URL+'/rest/v1/'+path,{headers:supaHeaders()});
    if(!res.ok)return null;
    return await res.json();
  }catch(e){return null;}
}

// ── 날짜 유틸 (iikoto와 동일 규칙) ──
function pad(n){return String(n).padStart(2,'0');}
// 연속일정(오프 포함) 시작일을 거슬러 찾는 최대 일수 — 본앱 app.js의 MULTIDAY_LOOKBACK_DAYS와 같은 값으로 유지(이보다 긴 일정의 뒷부분은 인식되지 않음).
const MULTIDAY_LOOKBACK_DAYS=45;
// [2026-09-25] 오프 기간(is_vacation=true인 연속일정) — 본앱 isVacationDate와 동일 개념을 읽기 전용 구조에 맞게 이식.
// 본앱은 로컬 캐시를 순회하지만, 아카이브는 서버 쿼리 기반이라 "그 탭이 보는 날짜 범위" 하나로 한 번만 조회해
// 결과 배열(vacationRanges)을 각 통계 함수가 인자로 받아 판정하는 방식으로 통일(_isHabitActiveOn과 동일 패턴).
// startDk~endDk 범위와 겹치는 연속일정만 가져오면 되므로, 시작일이 (endDk 이전)이고 종료일이 (startDk 이후)인 것만 필터.
async function fetchVacationRanges(startDk,endDk){
  const lookbackStartDk=dateKey(new Date(new Date(startDk+'T00:00:00').getTime()-(MULTIDAY_LOOKBACK_DAYS-1)*86400000));
  // date_key<=endDk는 서버 쿼리에서 이미 걸렀으므로, 클라이언트에서는 "종료일이 조회 시작일 이후"만 추가로 확인하면 됨
  // (서버 쿼리만으론 event_end_date>=startDk를 함께 표현하기 번거로워 룩백으로 넓게 가져온 뒤 여기서 정밀하게 거름).
  const rows=await supaFetch(`todos?date_key=gte.${lookbackStartDk}&date_key=lte.${endDk}&is_event=eq.true&event_end_date=not.is.null&is_vacation=eq.true&select=date_key,event_end_date`);
  return (rows||[]).filter(r=>r.event_end_date>=startDk)
    .map(r=>({start:r.date_key,end:r.event_end_date}));
}
// dk가 오프 범위(vacationRanges, {start,end} 배열) 안에 있는지 판정하는 순수 함수 — _isHabitActiveOn과 동일 스타일.
function _isVacationOn(dk,vacationRanges){
  return (vacationRanges||[]).some(v=>dk>=v.start&&dk<=v.end);
}
// [2026-09-06] 본앱이 습관 카탈로그 체계로 개편되며(운동/독서/일기/정리/케어/아침기상/영양제, 고유 id 부여),
// habit_checks.habit_name 컬럼의 실제 저장값이 한글 이름("운동")에서 카탈로그 id("exercise")로 전면 교체됨.
// habits 테이블의 name 컬럼 자체는 그대로 한글이라, "habits.name === habit_checks.habit_name"로 비교하던
// 기존 방식은 더 이상 매칭되지 않음(항상 false) — 반드시 이 헬퍼로 h.habit_id 우선, 없으면 h.name으로 비교.
// (habit_id가 없는 경우는 본앱 마이그레이션 이전 옛 데이터를 가리키는 극히 드문 경우에 대한 안전장치.)
function _habitCheckKeyOf(h){return h.habit_id||h.name;}
function _isHabitChecked(h,checksArr){
  const key=_habitCheckKeyOf(h);
  return (checksArr||[]).some(c=>c.habit_name===key);
}
function _habitCheckCountOf(h,checksArr){
  const key=_habitCheckKeyOf(h);
  return (checksArr||[]).filter(c=>c.habit_name===key).length;
}
// 습관 활성 구간은 periods(jsonb 배열, [{start,end}], end:null=진행중)만 봄 — 본앱과 같은 규칙.
// 온오프를 여러 번 반복해도 각 활성 구간이 독립적으로 남음. periods가 비어 있으면(구간 이력 도입 전부터 쓰던 습관) 항상 활성.
// (예전 단일값 칸 created_at_key/archived_at 예비 읽기는 두 값이 periods에 이미 옮겨져 있어 2026-12-07 제거)
function _habitPeriods(h){
  return (h.periods&&h.periods.length)?h.periods:[];
}
function _isHabitCurrentlyOn(h){
  const p=_habitPeriods(h);
  if(!p.length)return true;
  const last=p[p.length-1];
  return !!last&&!last.end;
}
// [2026-09-06] 본앱과 동일한 "활성 기간만 정확히 표시" 원칙 — periods 배열 중 dk가 포함되는 구간이
// 하나라도 있으면 활성. 온오프를 여러 번 반복해도 각 구간이 독립적으로 판정되므로 정확함.
// periods가 비어 있는 습관(구간 이력 도입 이전부터 있던 데이터)은 항상 활성으로 간주.
function _isHabitActiveOn(h,dk){
  const periods=_habitPeriods(h);
  if(!periods.length)return true;
  // [2026-09-06 경계 수정] 본앱과 동일 — end는 "비활성화 당일"이 저장되므로 그 날부터는 비활성(dk<p.end).
  return periods.some(p=>(!p.start||dk>=p.start)&&(!p.end||dk<p.end));
}
// [2026-09-06] 습관 달성률 분모 계산 — "습관 개수 × 기간 일수" 대신, 그 기간 동안 각 습관이
// 실제로 활성이었던 일수만 합산. 월 중간에 습관을 켜거나 archive해도 달성률이 왜곡되지 않음.
// [2026-09-25] vacationRanges(선택): 넘기면 오프 기간에 해당하는 날짜를 분모에서 제외(본앱 isVacationDate와 동일 원칙).
// 넘기지 않으면(undefined) 기존과 완전히 동일하게 동작 — 오프 대응이 필요 없는 호출부는 그대로 둬도 안전함.
function _activeHabitDayCount(habits,startDk,endDk,vacationRanges){
  let total=0;
  const start=new Date(startDk+'T00:00:00'),end=new Date(endDk+'T00:00:00');
  (habits||[]).forEach(h=>{
    for(let d=new Date(start);d<=end;d.setDate(d.getDate()+1)){
      const dk=dateKey(d);
      if(_isHabitActiveOn(h,dk)&&!_isVacationOn(dk,vacationRanges))total++;
    }
  });
  return total;
}
// 습관 목록에서 "특정 날짜(dk) 기준으로 활성"인 것만 걸러냄 — 현재 시점 기준과 달리
// 아직 시작 전(미래 예정)이거나 그 날짜 이후 archive된 습관까지 날짜별로 정확히 구분함.
// 오늘탭 습관배너(renderTimelineHabitBanner)와 사이드바 오늘진행률(renderSideProgress)이 공유(2026-09-06).
function _getHabitsActiveOnDate(habits,dk){
  return (habits||[]).filter(h=>_isHabitActiveOn(h,dk));
}
// 습관 목록에서 "기간(startDk~endDk) 안에 하루라도 활성이었던" 것만 걸러냄 — 주간/월간 카드처럼
// "그 기간을 보고 있을 때 표시할 행/카드 목록"을 정할 때 사용. 현재 시점(archive 여부) 대신 그 기간
// 자체의 실제 상태를 기준으로 하므로, 과거/미래 기간으로 이동해도 그 시점 기준 정확한 습관만 표시됨
// (renderWeekHabitMatrix, renderMonthHabits가 공유, 2026-09-06).
function _getHabitsActiveInRange(habits,startDk,endDk){
  return (habits||[]).filter(h=>{
    for(let d=new Date(startDk+'T00:00:00'),end=new Date(endDk+'T00:00:00');d<=end;d.setDate(d.getDate()+1)){
      if(_isHabitActiveOn(h,dateKey(d)))return true;
    }
    return false;
  });
}
// ── 별점 표시 헬퍼 (본앱과 동일 — 0.5단위, tabler 아이콘 기반. 읽기전용이라 표시만 필요, 클릭 위젯 없음) ──
function _starIconClass(val,n){
  if(val>=n)return 'ti-star-filled';
  if(val>=n-0.5)return 'ti-star-half-filled';
  return 'ti-star';
}
function renderStarDisplayHtml(stars,sizeClass){
  if(!stars||stars<=0)return '';
  const cls=sizeClass?` ${sizeClass}`:'';
  return [1,2,3,4,5].map(n=>`<i class="ti ${_starIconClass(stars,n)}${cls}" aria-hidden="true"></i>`).join('');
}
function dateKey(d){return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;}
// 일정 카테고리 — 본앱 EVENT_CATS와 동일(라벨/아이콘/색), 오늘탭 일정 목록 아이콘 표시용(2026-09-25).
const EVENT_CATS={
  schedule:{label:'약속',textColor:'var(--ev-schedule-text)',bg:'var(--ev-schedule-bg)',icon:'ti-confetti'},
  personal:{label:'개인',textColor:'var(--ev-personal-text)',bg:'var(--ev-personal-bg)',icon:'ti-plant'},
  work:{label:'업무',textColor:'var(--ev-work-text)',bg:'var(--ev-work-bg)',icon:'ti-moneybag-heart'},
  etc:{label:'기타',textColor:'var(--ev-etc-text)',bg:'var(--ev-etc-bg)',icon:'ti-calendar-smile'}
};
function getEventCat(key){return EVENT_CATS[key]||EVENT_CATS.etc;}
// 본앱과 동일한 논리적 하루(새벽 4시 컷) 정렬 기준. 00:00~03:59 기록은 전날 늦은 시간대로 보고 +1440분 밀어서 맨 뒤로 정렬.
const DAWN_CUTOFF_MIN=4*60;
// 오늘탭이 보여줄 "논리적 오늘" 날짜. 자정을 넘겨도 04:00 이전이고 아직 잠들기 전이면 전날 그대로 유지.
function logicalTodayDate(){
  const now=new Date();
  if(now.getHours()*60+now.getMinutes()<DAWN_CUTOFF_MIN){
    const d=new Date(now);
    d.setDate(d.getDate()-1);
    return d;
  }
  return now;
}
function _dawnTimeToMin(t){if(!t)return null;const p=t.split(':');return parseInt(p[0],10)*60+parseInt(p[1],10);}
function toDawnAdjustedMin(min,cutoffMin){
  if(min==null)return null;
  const c=cutoffMin!=null?cutoffMin:DAWN_CUTOFF_MIN;
  return min<c?min+1440:min;
}
// 취침시각 → 평균·규칙성 계산용 분값. 정오(12:00) 이전 취침은 전날 밤에 이어진 것으로 보고 +1440 —
// 본앱 sleepStatsOf(SLEEP_CUTOFF_MIN)와 같은 기준(2026-12-07 통일, 예전엔 22시 기준이라 21시대 취침이 하루 밀렸음).
const SLEEP_BED_CUTOFF_MIN=12*60;
function _bedAdjMin(t){return toDawnAdjustedMin(_dawnTimeToMin(t),SLEEP_BED_CUTOFF_MIN);}
function toSortKey(t){
  if(!t)return 9999;
  const min=_dawnTimeToMin(t);
  if(min==null)return 9999;
  return toDawnAdjustedMin(min);
}
function weekKeyOf(d){const m=new Date(d);m.setDate(d.getDate()-((d.getDay()+6)%7));return dateKey(m);}
function monthKeyOf(d){return `${d.getFullYear()}-${pad(d.getMonth()+1)}`;}
// 주(월~일)의 소속 월 — 본앱(iikoto)과 동일하게 ISO 8601 방식: 그 주의 목요일이 속한 달을 그 주의 소속 월로 본다.
// 8/31~9/6 같은 월 경계 주는 월요일이 8월이어도 목요일(9/3)이 9월이라 9월 소속으로 계산.
// baseDate로 아무 날짜나 넘겨도 됨(주 안의 어느 요일이든 같은 결과) — 내부에서 그 주의 월요일을 구하고 +3일로 목요일을 잡음.
function weekMonthKey(baseDate){
  const monday=new Date(weekKeyOf(baseDate)+'T00:00:00');
  const thu=new Date(monday);thu.setDate(monday.getDate()+3);
  return monthKeyOf(thu);
}
const DOW=['일','월','화','수','목','금','토'];
const DOW_MON_START=['월','화','수','목','금','토','일']; // 월요일 시작 캘린더(사이드바 미니캘린더, 감상달력)용
// 따옴표도 바꿈(11/26 3차 점검) — title="…" 같은 속성 안에 넣을 때 " 가 들어간 제목이 속성을 깨뜨리지 않게
function escapeHtml(s){const d=document.createElement('div');d.textContent=s==null?'':s;return d.innerHTML.replace(/"/g,'&quot;').replace(/'/g,'&#39;');}
// AI 리포트 HTML 정리(본앱 sanitizeAiHtml과 같은 규칙, 11/26 3차 점검) — 허용 태그와 class/style만 남기고 나머지는 글자로.
const _AI_ALLOWED_TAGS=new Set(['DIV','P','SPAN','B','STRONG','I','EM','BR','UL','OL','LI','SMALL']);
function sanitizeAiHtml(html){
  const tpl=document.createElement('template');tpl.innerHTML=String(html==null?'':html);
  const walk=node=>{
    Array.from(node.children).forEach(el=>{
      if(!_AI_ALLOWED_TAGS.has(el.tagName)){el.replaceWith(document.createTextNode(el.textContent));return;}
      Array.from(el.attributes).forEach(a=>{
        const n=a.name.toLowerCase();
        if(n==='class'||n==='aria-hidden'||n.startsWith('data-'))return;
        if(n==='style'&&!/url\s*\(|expression|javascript:/i.test(a.value))return;
        el.removeAttribute(a.name);
      });
      walk(el);
    });
  };
  walk(tpl.content);
  return tpl.innerHTML;
}

// sleep_time/wake_time 쌍 배열에서 평균 수면시간(시간 단위, 문자열)을 계산 — 오늘/주간/월간탭 공통
function avgSleepHoursFromRows(sleepRows){
  let sleepMin=0,sleepCnt=0;
  (sleepRows||[]).forEach(s=>{
    const m=_sleepDurMinOf(s);
    if(m!=null){sleepMin+=m;sleepCnt++;}
  });
  return sleepCnt>0?(sleepMin/sleepCnt/60).toFixed(1):'-';
}

// 목표 수면시간(2026-08-22 확정, 고정값) — 관련 통계(부족/초과, 달성률 등) 전부 이 상수 기준.
const SLEEP_GOAL_MIN=7*60+30; // 7시간 30분

// 표준편차(분) 계산 — 취침/기상 규칙성 점수용 공통 유틸
function _stdDevMin(valuesMin){
  const valid=valuesMin.filter(v=>v!=null&&!isNaN(v));
  if(valid.length<2)return null;
  const mean=valid.reduce((a,b)=>a+b,0)/valid.length;
  const variance=valid.reduce((a,b)=>a+Math.pow(b-mean,2),0)/valid.length;
  return Math.sqrt(variance);
}
// 수면 규칙성 점수(2026-08-22 확정): 취침/기상 각각의 표준편차(분) 평균을 100점 만점으로 환산.
// 편차 0분=100점, 계수 1.2 적용(편차 30분≈64점, 60분≈28점, 83분 이상=0점).
// sleepTimes/wakeTimes는 이미 _dawnTimeToMin(취침은 toDawnAdjustedMin 22시컷 보정)된 분단위 배열이어야 함.
function calcSleepRegularity(sleepTimesMin,wakeTimesMin){
  const sleepSd=_stdDevMin(sleepTimesMin);
  const wakeSd=_stdDevMin(wakeTimesMin);
  if(sleepSd==null&&wakeSd==null)return null;
  const avgSd=(sleepSd!=null&&wakeSd!=null)?(sleepSd+wakeSd)/2:(sleepSd!=null?sleepSd:wakeSd);
  const score=Math.max(0,Math.round(100-Math.min(100,avgSd*1.2)));
  let label,color;
  if(score>=85){label='매우 규칙적';color='#4a8f6a';}
  else if(score>=65){label='규칙적';color='#5a9a7a';}
  else if(score>=40){label='보통';color='#a3897c';}
  else{label='불규칙';color='#c0788a';}
  return {score,label,color,avgSd:Math.round(avgSd)};
}

// 콘텐츠 완료 집계 공통 규칙 — music은 등록일(start_date) 기준, 그 외는 완료(done/stopped) 상태이면서 종료일(end_date)이 기간 내일 때만 카운트
function countContentsCompletedInRange(contents,startDk,endDk){
  return (contents||[]).filter(c=>{
    if(c.content_cat==='music')return c.start_date&&c.start_date>=startDk&&c.start_date<=endDk;
    if(c.status!=='done'&&c.status!=='stopped')return false;
    if(!c.end_date)return false;
    return c.end_date>=startDk&&c.end_date<=endDk;
  }).length;
}

// 주간탭/월간탭 공통 미니 통계바(메모/완료투두/습관%/콘텐츠완결/평균수면) — habitDenominator만 다름(주간:7, 월간:daysInMonth)
// [2026-09-06] habitDenominator의 의미를 "일수"에서 "활성 습관-일수 총합"(_activeHabitDayCount)으로 변경.
// 이전엔 habitCount*habitDenominator로 분모를 만들었으나, 이러면 archive/월중 신규습관을 반영 못 함 —
// 이제 호출부가 이미 정확한 분모를 계산해 넘기므로 여기선 곱셈 없이 그대로 사용.
// 주간탭/월간탭 공통 미니 통계바(메모/완료투두/습관%/콘텐츠완결/평균수면) — renderWeekDelta와 동일 원칙:
// cur/prev 각각 {memos,todos,sleepRows,contents,habits,checks,startDk,endDk,vacationRanges}를 받아 증감 화살표까지 표시.
// habits는 cur에만 필요(활성습관 분모 계산용, prev 습관율은 cur.habits 기준으로 prev 기간만 다시 판정).
// vacationRanges는 각 기간(cur/prev)마다 다를 수 있어 각자 따로 받음(없으면 오프 필터 없이 기존과 동일 동작).
function renderStatBar(elId,cur,prev){
  const el=document.getElementById(elId);
  const curActiveDays=_activeHabitDayCount(cur.habits,cur.startDk,cur.endDk,cur.vacationRanges);
  const prevActiveDays=_activeHabitDayCount(cur.habits,prev.startDk,prev.endDk,prev.vacationRanges);
  const curHabitPct=curActiveDays?Math.round(_uniqueHabitCheckCount(cur.checks,cur.vacationRanges)/curActiveDays*100):0;
  const prevHabitPct=prevActiveDays?Math.round(_uniqueHabitCheckCount(prev.checks,prev.vacationRanges)/prevActiveDays*100):0;
  const curDone=(cur.todos||[]).filter(t=>t.done).length;
  const prevDone=(prev.todos||[]).filter(t=>t.done).length;
  const curContent=countContentsCompletedInRange(cur.contents,cur.startDk,cur.endDk);
  const prevContent=countContentsCompletedInRange(prev.contents,prev.startDk,prev.endDk);
  const curSleep=parseFloat(avgSleepHoursFromRows(cur.sleepRows))||0;
  const prevSleep=parseFloat(avgSleepHoursFromRows(prev.sleepRows))||0;

  const items=[
    {icon:'ti-notes',cur:(cur.memos||[]).length,prev:(prev.memos||[]).length,fmt:v=>v},
    {icon:'ti-checkbox',cur:curDone,prev:prevDone,fmt:v=>v},
    {icon:'ti-chart-donut',cur:curHabitPct,prev:prevHabitPct,fmt:v=>v+'%'},
    {icon:'ti-stack-2',cur:curContent,prev:prevContent,fmt:v=>v},
    {icon:'ti-moon-stars',cur:curSleep,prev:prevSleep,fmt:v=>v+'h'}
  ];

  el.innerHTML=items.map(it=>{
    const diff=Math.round((it.cur-it.prev)*10)/10;
    const dir=diff>0?'up':(diff<0?'down':'flat');
    const arrow=dir==='up'?'ti-arrow-up':(dir==='down'?'ti-arrow-down':'ti-minus');
    const sign=diff>0?'+':'';
    return `<div class="wd-item">
      <div class="wd-item-top"><i class="ti ${it.icon}" aria-hidden="true"></i><span class="wd-num">${it.fmt(it.cur)}</span></div>
      <div class="wd-delta ${dir}"><i class="ti ${arrow}" style="font-size:10px;"></i>${sign}${it.fmt(diff)}</div>
    </div>`;
  }).join('');
}

// 수면 점수 → 표정 아이콘 매핑 (본앱 SLEEP_SCORE_LEVELS 원본과 동일)
const SLEEP_SCORE_LEVELS=[
  {max:50,  key:'verylow',  icon:'ti-mood-angry',      label:'매우낮음'},
  {max:65,  key:'low',      icon:'ti-mood-sad',        label:'낮음'},
  {max:78,  key:'normal',   icon:'ti-mood-empty',      label:'보통'},
  {max:89,  key:'high',     icon:'ti-mood-smile',      label:'높음'},
  {max:101, key:'veryhigh', icon:'ti-mood-smile-beam', label:'매우높음'}
];
function getSleepScoreLevel(score){
  return SLEEP_SCORE_LEVELS.find(l=>score<=l.max) || SLEEP_SCORE_LEVELS[SLEEP_SCORE_LEVELS.length-1];
}

// sleep 테이블 row 하나의 수면시간(분) — sleep_time~wake_time, 자정 넘김 자동 보정.
function _sleepDurMinOf(r){
  if(!r||!r.sleep_time||!r.wake_time)return null;
  const sv=r.sleep_time.split(':').map(Number),wv=r.wake_time.split(':').map(Number);
  let m=(wv[0]*60+wv[1])-(sv[0]*60+sv[1]);if(m<0)m+=1440;
  return m;
}
// sleep rows에서 평균 컨디션 점수만 계산(sleep_time/wake_time 유무와 무관, score만 있으면 됨) —
// 궤적 카드처럼 수면시간이 아닌 컨디션만 필요한 곳에서 사용.
function _avgSleepScoreOf(rows){
  const scored=(rows||[]).filter(r=>r.score!=null&&!isNaN(r.score));
  return scored.length?Math.round(scored.reduce((a,r)=>a+r.score,0)/scored.length):null;
}
// sleep rows 배열 하나에서 평균 수면시간/평균 컨디션/규칙성을 한 번에 계산 — 주간(renderWeekSleepReport)과
// 월간(renderMrpSleep) 리포트에 거의 동일한 로직이 각각 중복돼 있던 것을 통합(2026-08-22).
// validRows: sleep_time/wake_time이 있는 유효 기록만 걸러서 넘겨야 함(호출부에서 필터링).
function _sleepStatsOf(validRows){
  if(!validRows.length)return {avgMin:null,avgScore:null,reg:null,validCount:0};
  const avgMin=Math.round(validRows.reduce((a,r)=>a+_sleepDurMinOf(r),0)/validRows.length);
  const avgScore=_avgSleepScoreOf(validRows);
  const sleepMinArr=validRows.map(r=>_bedAdjMin(r.sleep_time));
  const wakeMinArr=validRows.map(r=>_dawnTimeToMin(r.wake_time));
  const reg=calcSleepRegularity(sleepMinArr,wakeMinArr);
  return {avgMin,avgScore,reg,validCount:validRows.length};
}

// ── 리듬 카테고리 (RHYTHM_CATS 원본과 동일) ──
const RHYTHM_CATS={
  exercise:{label:'운동',color:'rgba(var(--pal-pink-rgb),0.80)',icon:'ti-run'},
  rest:{label:'휴식',color:'rgba(var(--pal-mint-rgb),0.55)',icon:'ti-armchair'},
  groom:{label:'단장',color:'rgba(var(--pal-orange-rgb),0.82)',icon:'ti-mood-spark'},
  work:{label:'업무',color:'rgba(var(--pal-sky-rgb),0.45)',icon:'ti-keyboard'},
  appointment:{label:'외출',color:'rgba(var(--pal-rose-rgb),0.25)',icon:'ti-bus'},
  note:{label:'작업',color:'rgba(var(--pal-yellow-rgb),0.82)',icon:'ti-palette'},
  enjoy:{label:'감상',color:'rgba(var(--pal-lavender-rgb),0.80)',icon:'ti-stack-2'},
  home:{label:'살림',color:'rgba(var(--pal-lime-rgb),0.82)',icon:'ti-home'} // 본앱과 같은 이름(9/25 '정리'→'살림', 습관 '정리'와 구분)
};

// 앱 출시 첫 달(6월, 0-indexed=5) — 월 중순 시작이라 반달치 데이터라 연간탭 통계 비교에서 왜곡 요인.
// 습관탭 전체통계(_yrHabitOverallStats)와 리듬탭 GROWING/SHRINKING(renderYrRhythmChangeInsights) 양쪽에서
// "시작달(비교 기준점)로 6월을 쓰지 않기" 위해 공유(2027-01, 봄이님 결정). 트랙 그래프 등 시각적 표시에는
// 계속 6월이 남아있고, 오직 통계 계산의 시작점에서만 제외됨.
// TODO: 다음 해로 넘어가면(연간탭이 calendar-year로 리셋되는 시점) 이 하드코딩 제거할 것 — 그때는
// 새해 첫 달부터가 정상적인 전체 기록 달이 됨.
const YR_FIRST_LAUNCH_MONTH_IDX=5;

const CAT_ICON_META={
  drama:{icon:'ti-device-tv',bg:'rgba(var(--pal-pink-rgb),1)',iconColor:'#fff',label:'드라마'},
  book:{icon:'ti-book',bg:'rgba(var(--pal-yellow-rgb),1)',iconColor:'#fff',label:'책'},
  movie:{icon:'ti-movie',bg:'rgba(var(--pal-sky-rgb),1)',iconColor:'#fff',label:'영화'},
  music:{icon:'ti-music',bg:'rgba(var(--pal-lime-rgb),1)',iconColor:'#fff',label:'음악'}
};

// ── 상태 ──
let _selectedDate=logicalTodayDate();
let _currentTab='today';
let _wcalDate=new Date();

// ══════════════════════════════════════════════════════════
// 사이드바 접기/펼치기 (아이패드 미니처럼 화면이 좁을 때 메인 영역을 넓혀줌)
// ══════════════════════════════════════════════════════════
const SIDEBAR_COLLAPSE_KEY='tablet_sidebar_collapsed';
const ARCHIVE_THEME_KEY='tablet_theme';
function toggleSidebar(){
  const side=document.getElementById('side');
  const btn=document.getElementById('side-toggle-btn');
  const collapsed=side.classList.toggle('collapsed');
  btn.classList.toggle('collapsed',collapsed);
  try{localStorage.setItem(SIDEBAR_COLLAPSE_KEY,collapsed?'1':'0');}catch(e){}
  // 타임라인탭은 사이드바 펼침 여부에 따라 좌우반반/세로스택 레이아웃이 바뀌므로(CSS) 트랙도 재계산.
  // CSS 트랜지션(.32s)이 끝난 뒤 실제 폭이 안정된 시점에 측정해야 정확함.
  if(_currentTab==='timeline')setTimeout(loadTimelineTab,340);
}
// ══════════════════════════════════════════════════════════
// top-row(감상 달력 / 콘텐츠 모아보기) 높이 동기화
// ──────────────────────────────────────────────────────────
// 과거 시도 1(JS로 매번 측정+고정)과 시도 2(CSS grid align-items:stretch에 위임)가
// 번갈아 재발했던 이유:
//   - CSS stretch만으로는 "감상 달력 높이에 맞춰 콘텐츠 모아보기를 자르고 스크롤"이 불가능함.
//     stretch는 두 칸을 "더 큰 쪽" 기준으로 서로 늘릴 뿐, 어느 한쪽에 상한을 주지 못한다.
//     콘텐츠 모아보기는 항목 수가 달마다 달라 원래도 감상 달력보다 쉽게 길어지므로,
//     stretch 하에서는 감상 달력이 오히려 콘텐츠 쪽 길이를 따라가며 "무한정 길어짐" 현상으로 보였음.
//   - 예전 JS 동기화는 사이드바 접기/펼치기 트랜지션(0.32s) 중 한 번만 측정해서 반영이 어긋났음.
// 이번 구현은 ResizeObserver로 wcal-card의 실제 렌더 높이를 프레임 단위로 계속 관찰하다가
// 바뀔 때마다 cgrid-card 높이에 그대로 반영한다 — 사이드바 트랜지션 중에도, 폰트 크기 변경으로
// 주차 행 수가 바뀌어도, 달이 바뀌어 주차 수(4~6주)가 바뀌어도 항상 자동으로 따라간다.
// 모바일(≤760px)에서는 .top-row가 1열 스택으로 바뀌어 높이를 맞출 필요가 없으므로 개입하지 않는다.
let _cgridHeightRO=null;
function syncCgridHeightToWcal(){
  const wcal=document.querySelector('.wcal-card');
  const cgrid=document.querySelector('.cgrid-card');
  if(!wcal||!cgrid)return;
  const isDesktop=window.matchMedia('(min-width:761px)').matches;
  if(!isDesktop){
    cgrid.style.height='';
    return;
  }
  const h=wcal.getBoundingClientRect().height;
  if(h>0)cgrid.style.height=h+'px';
}
function initCgridHeightSync(){
  const wcal=document.querySelector('.wcal-card');
  if(!wcal)return;
  if(_cgridHeightRO)_cgridHeightRO.disconnect();
  _cgridHeightRO=new ResizeObserver(()=>syncCgridHeightToWcal());
  _cgridHeightRO.observe(wcal);
  // ResizeObserver 자체가 wcal-card 폭이 바뀌는 매 프레임마다(aspect-ratio로 셀이 커지고 작아지는
  // 진행 과정 포함) 콜백을 태우므로 트랜지션 도중에도 이미 실시간으로 계속 따라간다.
  // transitionend는 트랜지션이 끝난 마지막 프레임까지 오차 없이 딱 맞추기 위한 보정용 안전망일 뿐.
  const side=document.getElementById('side');
  if(side){
    side.addEventListener('transitionend',(e)=>{
      if(e.propertyName==='width')syncCgridHeightToWcal();
    });
  }
  syncCgridHeightToWcal();
}
window.addEventListener('resize',()=>{if(_cgridHeightRO)syncCgridHeightToWcal();});

// ══════════════════════════════════════════════════════════
// 연간탭 콘텐츠 — 올해의 감상 아카이브(기준) / 월별 감상 그리드(따라감) 높이 동기화
// syncCgridHeightToWcal/initCgridHeightSync(월간탭)와 완전히 동일한 패턴 — 기준 카드는 자연 높이,
// 따라가는 카드는 ResizeObserver로 실측 높이를 실시간 반영, transitionend는 사이드바 트랜지션 종료 보정용.
// ══════════════════════════════════════════════════════════
let _yrContentHeightRO=null;
function syncYrContentHeight(){
  const ref=document.querySelector('.yr-cgrid-refcard');
  const follow=document.querySelector('.yr-mgrid-card');
  if(!ref||!follow)return;
  const isDesktop=window.matchMedia('(min-width:761px)').matches;
  if(!isDesktop){
    follow.style.height='';
    return;
  }
  const h=ref.getBoundingClientRect().height;
  if(h>0)follow.style.height=h+'px';
}
function initYrContentHeightSync(){
  const ref=document.querySelector('.yr-cgrid-refcard');
  if(!ref)return;
  if(_yrContentHeightRO)_yrContentHeightRO.disconnect();
  _yrContentHeightRO=new ResizeObserver(()=>syncYrContentHeight());
  _yrContentHeightRO.observe(ref);
  const side=document.getElementById('side');
  if(side){
    side.addEventListener('transitionend',(e)=>{
      if(e.propertyName==='width')syncYrContentHeight();
    });
  }
  syncYrContentHeight();
}
window.addEventListener('resize',()=>{if(_yrContentHeightRO)syncYrContentHeight();});

// 라이트/글라스 두 테마만 지원 — 본앱(index.html)의 data-theme 토글을 최소 구성으로 이식.
// 저장은 localStorage 하나(ARCHIVE_THEME_KEY)로 통일, 미저장 시 기본값 'light'.
// 설정탭의 라이트/글라스 두 버튼에서 직접 선택하는 방식(자주 바꾸는 설정이 아니라 별도 토글 버튼 없이 설정 안에만 둠).
function initArchiveTheme(){
  let t='light';
  try{t=localStorage.getItem(ARCHIVE_THEME_KEY)||'light';}catch(e){}
  document.documentElement.setAttribute('data-theme',t);
  _updateThemeOptBtns(t);
}
function setArchiveTheme(theme){
  document.documentElement.setAttribute('data-theme',theme);
  try{localStorage.setItem(ARCHIVE_THEME_KEY,theme);}catch(e){}
  _updateThemeOptBtns(theme);
}
function _updateThemeOptBtns(theme){
  const light=document.getElementById('theme-opt-light');
  const glass=document.getElementById('theme-opt-glass');
  if(light)light.classList.toggle('on',theme==='light');
  if(glass)glass.classList.toggle('on',theme==='glass');
}
function initSidebarCollapse(){
  let collapsed=false;
  try{collapsed=localStorage.getItem(SIDEBAR_COLLAPSE_KEY)==='1';}catch(e){}
  if(collapsed){
    const side=document.getElementById('side');
    const btn=document.getElementById('side-toggle-btn');
    side.style.transition='none';
    btn.style.transition='none';
    side.classList.add('collapsed');
    btn.classList.add('collapsed');
    // 강제 리플로우 후 트랜지션 복구 — 이후 사용자가 토글할 때만 부드럽게 움직이도록
    void side.offsetWidth;
    requestAnimationFrame(()=>{side.style.transition='';btn.style.transition='';});
  }
}

// ══════════════════════════════════════════════════════════
// 탭 전환
// ══════════════════════════════════════════════════════════
function switchTab(tab){
  _currentTab=tab;
  document.querySelectorAll('.main-body').forEach(el=>el.classList.remove('on'));
  document.querySelectorAll('.float-tab').forEach(el=>el.classList.remove('on'));
  document.getElementById('tab-'+tab).classList.add('on');
  document.getElementById('ft-'+tab).classList.add('on');
  document.getElementById('tab-'+tab).scrollTop=0;
  const mainWrap=document.querySelector('.main-wrap');
  if(mainWrap)mainWrap.scrollTop=0;
  closeFloatMenu();
  // 오늘탭으로 돌아올 때는 논리적 오늘 날짜로 재설정(04시 이전엔 자정을 넘겨도 전날 유지)
  if(tab==='today'){_selectedDate=logicalTodayDate();loadTimelineTab();}
  else if(tab==='week'){
    // 주간탭은 카드 수가 많아 loadWeekTab() 완료(=innerHTML 삽입) 시점에도 사진/책표지 등 <img>가
    // 아직 로딩 중이라, 그 로드가 끝나며 요소 높이가 늘어나 scrollTop=0 보정 이후에도 스크롤이 다시 밀리는
    // 현상이 있었다(2026-09-06 1차 보정으론 불충분). tab-week 안의 모든 img가 로드/에러로 완전히 끝날
    // 때까지 기다린 뒤 마지막으로 한 번 더 보정한다(2026-09-07).
    loadWeekTab().then(()=>{
      const weekEl=document.getElementById('tab-week');
      weekEl.scrollTop=0;
      if(mainWrap)mainWrap.scrollTop=0;
      const imgs=Array.from(weekEl.querySelectorAll('img'));
      const pending=imgs.filter(img=>!img.complete);
      if(!pending.length)return;
      Promise.all(pending.map(img=>new Promise(res=>{
        img.addEventListener('load',res,{once:true});
        img.addEventListener('error',res,{once:true});
      }))).then(()=>{
        // 로딩 중 다른 탭으로 이미 이동했다면 되돌리지 않음
        if(_currentTab!=='week')return;
        weekEl.scrollTop=0;
        if(mainWrap)mainWrap.scrollTop=0;
      });
    }).catch(()=>{});
  }
  else if(tab==='month'){loadMonthTab();initCgridHeightSync();}
  else if(tab==='reports'){resetReportsView();loadReportsTab();}
  else if(tab==='yearly')loadYearlyTab();
  else if(tab==='settings'){_loadClaudeKeyStatus();_loadAppKeyStatus();}
}

// ══════════════════════════════════════════════════════════
// 좌하단 → 우하단 플로팅 원형 버튼 + 탭 메뉴
// ══════════════════════════════════════════════════════════
let _floatMenuOpen=false;
function toggleFloatMenu(){
  _floatMenuOpen=!_floatMenuOpen;
  document.getElementById('float-tab-menu').classList.toggle('on',_floatMenuOpen);
  document.getElementById('float-fab').classList.toggle('open',_floatMenuOpen);
  document.getElementById('float-fab-icon').className=_floatMenuOpen?'ti ti-x':'ti ti-menu-2';
}
function closeFloatMenu(){
  _floatMenuOpen=false;
  document.getElementById('float-tab-menu').classList.remove('on');
  document.getElementById('float-fab').classList.remove('open');
  document.getElementById('float-fab-icon').className='ti ti-menu-2';
}

// ══════════════════════════════════════════════════════════
// 플로팅 FAB — 짧은 탭: 기존 펼침/닫힘 / 길게 누름: 누른 채 이동→하이라이트→손 떼면 이동
// ══════════════════════════════════════════════════════════
(function initFloatFabGesture(){
  const LONGPRESS_MS=380;   // 이 시간 이상 누르고 있으면 롱프레스로 판정
  const MOVE_CANCEL_PX=10;  // 롱프레스 판정 전 이 거리 이상 움직이면 탭으로 취급하지 않음(스크롤 등과 충돌 방지)
  const fab=document.getElementById('float-fab');
  if(!fab)return;

  let pressTimer=null,startX=0,startY=0,isLongPress=false,hoveredTab=null,pointerId=null;

  function clearHoverStyles(){
    document.querySelectorAll('.float-tab.drag-hover').forEach(el=>el.classList.remove('drag-hover'));
  }

  function tabElAt(x,y){
    // 메뉴가 펼쳐진 상태에서 현재 좌표 아래 있는 .float-tab 요소를 찾음(드래그 중이라 pointer capture 상태이므로 elementFromPoint 사용)
    const el=document.elementFromPoint(x,y);
    if(!el)return null;
    return el.closest('.float-tab');
  }

  function beginLongPress(){
    isLongPress=true;
    fab.classList.add('longpress');
    if(navigator.vibrate)navigator.vibrate(12); // 지원 기기에서만 짧은 촉각 피드백, 미지원이어도 무해
    _floatMenuOpen=true;
    document.getElementById('float-tab-menu').classList.add('on');
    document.getElementById('float-fab').classList.add('open');
    document.getElementById('float-fab-icon').className='ti ti-x';
  }

  function endGesture(clientX,clientY){
    fab.classList.remove('longpress');
    clearHoverStyles();
    if(isLongPress){
      const el=(clientX!=null)?tabElAt(clientX,clientY):hoveredTab;
      if(el&&el.dataset.tab){
        switchTab(el.dataset.tab); // 손을 뗀 지점의 탭으로 스무스하게 전환(switchTab이 알아서 closeFloatMenu까지 처리)
      }else{
        closeFloatMenu();
      }
    }
    isLongPress=false;
    hoveredTab=null;
  }

  fab.addEventListener('contextmenu',e=>e.preventDefault()); // iOS 롱프레스 시 뜨는 텍스트선택/복사 팝업 차단

  fab.addEventListener('pointerdown',e=>{
    e.preventDefault();
    startX=e.clientX;startY=e.clientY;isLongPress=false;hoveredTab=null;
    pointerId=e.pointerId;
    clearTimeout(pressTimer);
    pressTimer=setTimeout(()=>{
      beginLongPress();
      try{fab.setPointerCapture(pointerId);}catch(err){}
    },LONGPRESS_MS);
  });

  fab.addEventListener('pointermove',e=>{
    if(!isLongPress){
      const dx=e.clientX-startX,dy=e.clientY-startY;
      if(Math.hypot(dx,dy)>MOVE_CANCEL_PX)clearTimeout(pressTimer); // 롱프레스 되기 전에 손가락이 많이 움직이면 취소(스크롤 등과 충돌 방지)
      return;
    }
    const el=tabElAt(e.clientX,e.clientY);
    if(el!==hoveredTab){
      clearHoverStyles();
      hoveredTab=el;
      if(el)el.classList.add('drag-hover');
    }
  });

  function onUp(e){
    clearTimeout(pressTimer);
    if(isLongPress){
      try{fab.releasePointerCapture(pointerId);}catch(err){}
      endGesture(e.clientX,e.clientY);
    }else{
      // 짧은 탭 — 기존 토글 동작 유지
      toggleFloatMenu();
    }
  }
  fab.addEventListener('pointerup',onUp);
  fab.addEventListener('pointercancel',()=>{
    clearTimeout(pressTimer);
    fab.classList.remove('longpress');
    clearHoverStyles();
    if(isLongPress)closeFloatMenu();
    isLongPress=false;hoveredTab=null;
  });

  // 메뉴가 펼쳐진 상태에서 항목을 일반 클릭(탭)하는 경우 — 기존 onclick 방식을 위임 리스너로 대체
  document.getElementById('float-tab-menu').addEventListener('click',e=>{
    const el=e.target.closest('.float-tab');
    if(el&&el.dataset.tab)switchTab(el.dataset.tab);
  });

  // [2026-09-06] PC(마우스+hover 지원 환경) 전용 — 아이패드/터치에선 펼치기 클릭 한 번이 부담 없지만,
  // PC에서는 "펼치기 클릭 → 탭 클릭" 2단계가 번거롭다는 피드백에 따라, 마우스를 올리기만 해도
  // 클릭 없이 자동으로 펼쳐지도록 함. 터치 기기는 hover 개념이 없어 이 로직이 아예 걸리지 않으므로
  // 기존 롱프레스/탭 제스처는 그대로 유지됨(서로 다른 입력 방식이라 충돌하지 않음).
  const supportsHover=window.matchMedia('(hover:hover) and (pointer:fine)').matches;
  if(supportsHover){
    const menu=document.getElementById('float-tab-menu');
    const wrap=fab.closest('.float-tabs')||fab.parentElement; // 버튼+메뉴를 함께 감싸는 실제 컨테이너 기준으로 hover 판정
    let hoverCloseTimer=null;
    function openByHover(){
      clearTimeout(hoverCloseTimer);
      if(_floatMenuOpen)return;
      _floatMenuOpen=true;
      menu.classList.add('on');
      fab.classList.add('open');
      document.getElementById('float-fab-icon').className='ti ti-x';
    }
    function scheduleHoverClose(){
      clearTimeout(hoverCloseTimer);
      // 버튼→메뉴 사이를 이동하는 짧은 순간에 바로 닫히지 않도록 약간의 유예를 둠
      hoverCloseTimer=setTimeout(()=>{closeFloatMenu();},150);
    }
    if(wrap){
      wrap.addEventListener('mouseenter',openByHover);
      wrap.addEventListener('mouseleave',scheduleHoverClose);
    }
  }
})();

// ══════════════════════════════════════════════════════════
// 좌측 사이드 (미니 캘린더 + 주간요약)
// ══════════════════════════════════════════════════════════
let _sideCalDate=new Date();
let _sideCalExpanded=false; // 월 라벨 클릭으로 월간 그리드가 펼쳐진 상태인지(기본은 주간뷰만)
function _mrpCalDayCell(dk,d,todayDk,selDk){
  let cls='mini-cal-day';
  if(dk===todayDk)cls+=' today';
  else if(dk===selDk)cls+=' sel'; // 오늘이 선택된 상태에선 today색을 유지 — sel은 오늘이 아닌 날짜를 골랐을 때만
  return `<div class="${cls}" onclick="selectDate('${dk}')">${d}</div>`;
}
async function renderMiniCal(){
  const y=_sideCalDate.getFullYear(),m=_sideCalDate.getMonth();
  const first=new Date(y,m,1);
  const startWeekday=(first.getDay()+6)%7; // 월요일 시작 기준으로 보정(일요일=0 → 6칸 밀림)
  const daysInMonth=new Date(y,m+1,0).getDate();
  const todayDk=dateKey(new Date());
  const selDk=dateKey(_selectedDate);

  // 주간뷰 — 선택된 날짜(_selectedDate)가 속한 주(월~일)를 항상 한 줄로 보여줌. 캘린더 접힘/펼침과 무관하게 기준점 역할.
  const weekDates=getWeekDates(_selectedDate);
  const weekRowHtml=weekDates.map(dk=>{
    const d=parseInt(dk.slice(8,10),10);
    return _mrpCalDayCell(dk,d,todayDk,selDk);
  }).join('');

  // 월간 그리드 — 펼쳤을 때만(그리드 자체는 항상 그려두고 CSS max-height로 접음, 펼칠 때 다시 계산할 필요 없게)
  let monthGridHtml='';
  for(let i=0;i<startWeekday;i++)monthGridHtml+='<div class="mini-cal-day empty"></div>';
  for(let d=1;d<=daysInMonth;d++){
    const dk=`${y}-${pad(m+1)}-${pad(d)}`;
    monthGridHtml+=_mrpCalDayCell(dk,d,todayDk,selDk);
  }

  const html=`<div class="mini-cal-hdr">
      <div class="mini-cal-month-toggle${_sideCalExpanded?' expanded':''}" onclick="toggleSideCalExpand()"><span>${y}년 ${m+1}월</span><i class="ti ti-chevron-down expand-arrow" aria-hidden="true"></i></div>
      <div><i class="ti ti-chevron-left" onclick="sideCalShift(-1)" aria-hidden="true"></i><i class="ti ti-chevron-right" onclick="sideCalShift(1)" aria-hidden="true"></i></div>
    </div>
    <div class="mini-cal-dow-row">${DOW_MON_START.map(d=>`<div class="dow">${d}</div>`).join('')}</div>
    <div class="mini-cal-week-row${_sideCalExpanded?' hidden':''}"><div class="mini-cal-grid">${weekRowHtml}</div></div>
    <div class="mini-cal-month-grid${_sideCalExpanded?' on':''}"><div>
      <div class="mini-cal-grid">${monthGridHtml}</div>
    </div></div>`;
  // 데스크탑/태블릿 사이드바용(#mini-cal)과, 세로(모바일) 상단 스트립에서 펼치는 오버레이용
  // (#mini-cal-overlay-inner) 둘 다 같은 마크업을 공유 — 후자는 CSS로 월간뷰만 노출.
  const el=document.getElementById('mini-cal');
  if(el)el.innerHTML=html;
  const elOverlay=document.getElementById('mini-cal-overlay-inner');
  if(elOverlay)elOverlay.innerHTML=html;
}
function toggleSideCalExpand(){
  _sideCalExpanded=!_sideCalExpanded;
  renderMiniCal();
}
function sideCalShift(delta){
  _sideCalDate.setMonth(_sideCalDate.getMonth()+delta);
  renderMiniCal();
}
// 세로(모바일) 전용 — 상단 스트립엔 요일/주간 한 줄만 보이므로, 월 라벨·월간 그리드를
// 보고 싶을 때 오버레이로 펼쳐서 보여줌. 가로 화면에선 버튼 자체가 숨겨져 있어 호출되지 않음.
function openMobileCalOverlay(){
  document.getElementById('mobile-cal-overlay').classList.add('on');
}
function closeMobileCalOverlay(){
  document.getElementById('mobile-cal-overlay').classList.remove('on');
}
// 사이드바 미니캘린더에서 날짜를 고르면 항상 오늘탭으로 이동해서 그 날짜를 보여줌
function selectDate(dk){
  _selectedDate=new Date(dk+'T00:00:00');
  renderMiniCal();
  closeMobileCalOverlay(); // 세로 모드 오버레이에서 날짜를 골랐으면 자동으로 닫아줌(가로에선 오버레이가 안 열려 있으니 무해)
  if(_currentTab!=='today'){
    _currentTab='today';
    document.querySelectorAll('.main-body').forEach(el=>el.classList.remove('on'));
    document.querySelectorAll('.float-tab').forEach(el=>el.classList.remove('on'));
    document.getElementById('tab-today').classList.add('on');
    document.getElementById('ft-today').classList.add('on');
    closeFloatMenu();
  }
  loadTimelineTab();
}

// ── 사이드바 인사배너 (본앱 홈탭 인사카드 이식) ──
// 태블릿엔 Claude API 키가 없으므로 생성은 하지 않고, 모바일이 생성해 ai_cache에 저장한 문구를 조회만 함.
// 본앱 getHomeTimeSlot과 동일한 7분류 → 5개 섹션(morning/day/afternoon/night/dawn) 매핑.
// day(12-16시, 오후1)는 "해 떠있는 낮"으로 afternoon(16-19시, 오후2, 저물녘)과 톤을 구분(2026-08-22 확정).
function getHomeTimeSlot(){
  const h=new Date().getHours();
  if(h<4)return 'dawn';
  if(h<9)return 'morning_1';
  if(h<12)return 'morning_2';
  if(h<16)return 'afternoon_1';
  if(h<19)return 'afternoon_2';
  if(h<22)return 'night_1';
  return 'night_2';
}
function getHomeSection(){
  const slot=getHomeTimeSlot();
  if(slot==='dawn')return 'dawn';
  if(slot==='morning_1'||slot==='morning_2')return 'morning';
  if(slot==='afternoon_1')return 'day';
  if(slot==='afternoon_2')return 'afternoon';
  return 'night';
}
const SIDE_GREETING_POOL={
  morning:['좋은 아침이에요','오늘도 좋은 하루예요','활기찬 하루 보내요','상쾌한 아침이에요'],
  day:['한창인 하루예요','오늘도 순항 중이에요','해가 좋은 시간이에요','잘 하고 있어요'],
  afternoon:['잘 하고 있어요','오늘도 순항 중이에요','좋은 흐름이에요','노을이 예쁜 시간이에요'],
  night:['오늘도 수고했어요','오늘 하루도 애쓰셨어요','하루를 잘 마무리해요','편안한 저녁 되세요'],
  dawn:['오늘 하루도 잘 보내셨어요','하루를 잘 채워내셨어요','오늘도 무사히 지나갔어요','편안한 밤 되세요']
};
async function renderSideGreeting(){
  const card=document.getElementById('side-greeting-card');
  const timeEl=document.getElementById('side-greeting-time');
  const greetEl=document.getElementById('side-greeting-text');
  const subEl=document.getElementById('side-greeting-sub');
  if(!card)return;

  const section=getHomeSection();
  const subSec=getHomeTimeSlot();
  card.className='side-hcard '+section;
  // 사이드바 배경 워터마크와 접기 탭 모두 인사카드와 같은 시간대(section) 톤을 그대로 따라가도록 클래스 동기화.
  const sideEl=document.getElementById('side');
  if(sideEl){
    sideEl.classList.remove('tod-morning','tod-day','tod-afternoon','tod-night','tod-dawn');
    sideEl.classList.add('tod-'+section);
  }
  const toggleBtn=document.getElementById('side-toggle-btn');
  if(toggleBtn){
    toggleBtn.classList.remove('tod-morning','tod-day','tod-afternoon','tod-night','tod-dawn');
    toggleBtn.classList.add('tod-'+section);
  }

  const now=new Date();
  if(timeEl)timeEl.textContent=`${DOW[now.getDay()]}요일`;

  const pool=SIDE_GREETING_POOL[section]||['좋은 하루예요'];
  if(greetEl)greetEl.textContent=pool[Math.floor(Math.random()*pool.length)];

  if(subEl){
    const cacheKey=`greeting_${dateKey(now)}_${subSec}`;
    const rows=await supaFetch(`ai_cache?cache_key=eq.${encodeURIComponent(cacheKey)}&select=content,expires_at`);
    const row=rows&&rows[0];
    const valid=row&&(row.expires_at==null||row.expires_at>Date.now());
    subEl.textContent=valid?row.content:'곧 준비될 거예요';
  }
}
// 다음 시간대 경계(4/9/12/16/19/22/24시)까지 남은 ms 계산 — 그 시점에 정확히 한 번만 갱신.
// 1분 폴링 대신 이 방식을 쓰면 불필요한 반복 실행 없이 슬롯 전환 시점만 정확히 잡아낼 수 있음.
const SIDE_GREETING_BOUNDARY_HOURS=[4,9,12,16,19,22,24];
function _msUntilNextGreetingBoundary(){
  const now=new Date();
  const h=now.getHours(),m=now.getMinutes(),s=now.getSeconds(),ms=now.getMilliseconds();
  const nowMin=h*60+m;
  let nextH=SIDE_GREETING_BOUNDARY_HOURS.find(b=>b*60>nowMin);
  if(nextH===undefined)nextH=24+SIDE_GREETING_BOUNDARY_HOURS[0]; // 오늘 마지막 경계(24시) 이후 → 다음날 4시
  const target=new Date(now);
  target.setHours(0,0,0,0);
  target.setTime(target.getTime()+nextH*60*60*1000);
  return target.getTime()-now.getTime()+500; // 경계 직후로 500ms 여유
}
// 사이드바 오늘 진행률 카드 — 항상 "진짜 오늘" 기준(오늘탭에서 다른 날짜를 보고 있어도 무관하게 고정).
// 도넛은 오늘 할일 완료율, 옆 텍스트에 할일/습관 개수를 함께 표기.
async function renderSideProgress(){
  const el=document.getElementById('side-progress');
  if(!el)return;
  const todayDk=dateKey(new Date());
  const [todos,habits,habitChecks]=await Promise.all([
    supaFetch(`todos?date_key=eq.${todayDk}&is_event=eq.false&select=done`),
    supaFetch(`habits?order=sort_order.asc`),
    supaFetch(`habit_checks?date_key=eq.${todayDk}`)
  ]);
  const todoList=todos||[];
  const doneCount=todoList.filter(t=>t.done).length;
  const totalTodo=todoList.length;
  const pct=totalTodo?Math.round(doneCount/totalTodo*100):0;
  const activeHabits=_getHabitsActiveOnDate(habits,todayDk);
  const habitCount=activeHabits.length;
  const habitDone=activeHabits.filter(h=>_isHabitChecked(h,habitChecks)).length;

  const r=17,circumference=2*Math.PI*r;
  const dashOffset=circumference*(1-pct/100);
  const ringSvg=`<svg width="42" height="42" viewBox="0 0 42 42" class="side-progress-ring">
    <circle cx="21" cy="21" r="${r}" fill="none" stroke="rgba(145,210,175,0.18)" stroke-width="5"/>
    <circle cx="21" cy="21" r="${r}" fill="none" stroke="rgba(145,210,175,0.9)" stroke-width="5" stroke-linecap="round" stroke-dasharray="${circumference.toFixed(1)}" stroke-dashoffset="${dashOffset.toFixed(1)}" transform="rotate(-90 21 21)"/>
    <text x="21" y="25" text-anchor="middle" font-size="11" font-weight="700" fill="var(--tp)" font-family="'DM Sans',sans-serif">${totalTodo?pct+'%':'-'}</text>
  </svg>`;

  const subMsg=totalTodo===0?'오늘 등록된 할일이 없어요':(pct>=100?'오늘 할일을 모두 마쳤어요':(pct>=50?'잘 하고 있어요':'천천히 시작해봐요'));

  el.innerHTML=`${ringSvg}<div class="side-progress-txt">
    <div class="side-progress-main">오늘 할일 ${doneCount}/${totalTodo} · 습관 ${habitDone}/${habitCount}</div>
    <div class="side-progress-sub">${subMsg}</div>
  </div>`;
}
function scheduleSideGreetingRefresh(){
  renderSideGreeting();
  renderSideProgress();
  const wait=_msUntilNextGreetingBoundary();
  setTimeout(function tick(){
    renderSideGreeting();
    renderSideProgress();
    setTimeout(tick,_msUntilNextGreetingBoundary());
  },wait);
}



// ══════════════════════════════════════════════════════════
// 오늘탭 공용 유틸(정렬/파싱) — loadTimelineTab 등 여러 렌더 함수가 공유
// ══════════════════════════════════════════════════════════
// 본앱과 동일한 투두 정렬 규칙: 미완료 우선 → 시간대(아침/오후/밤/없음) → 강조(pinned) → sort_order → 텍스트 앞머리 시:분
const TODO_TS_ORDER={morning:0,afternoon:1,night:2,none:3};
function parseTodoLeadingTime(text){
  const m=(text||'').match(/^(\d{1,2}):(\d{2})/);
  return m?parseInt(m[1],10)*60+parseInt(m[2],10):9999;
}
function compareTodoOrder(a,b){
  const ta=TODO_TS_ORDER[a.time_section||'none']??3;
  const tb=TODO_TS_ORDER[b.time_section||'none']??3;
  if(ta!==tb)return ta-tb;
  const pa=a.pinned?0:1,pb=b.pinned?0:1;
  if(pa!==pb)return pa-pb;
  if(typeof a.sort_order==='number'&&typeof b.sort_order==='number')return a.sort_order-b.sort_order;
  return parseTodoLeadingTime(a.text)-parseTodoLeadingTime(b.text);
}
// 본앱 SCHEDULE_TIME_RE와 동일 — 투두 텍스트 맨 앞이 "HH:MM 텍스트" 형식이면 타임테이블 항목으로 분류.
const SCHEDULE_TIME_RE=/^(\d{1,2}):(\d{2})\s+(.+)/;
// 본앱 parseScheduleTodos와 동일 로직(체크박스 토글 없는 읽기전용이라 done만 반영, i/cid는 불필요).
function parseTabletScheduleTodos(todos){
  const nowMin=new Date().getHours()*60+new Date().getMinutes();
  const items=[];
  todos.forEach(t=>{
    const m=(t.text||'').match(SCHEDULE_TIME_RE);
    if(!m)return;
    const hh=parseInt(m[1],10),mm=parseInt(m[2],10);
    if(hh>23||mm>59)return;
    items.push({time:m[1].padStart(2,'0')+':'+m[2],min:hh*60+mm,label:m[3],done:t.done});
  });
  // 정렬 우선순위: ①지연(시각이 이미 지났는데 미완료 — 가장 급함) → ②아직 안 온 시각(가까운 순) → ③완료(맨 뒤).
  // 본앱(index.html) 2026-09-01 수정과 동일 — 기존엔 지난 시각도 "다음날 것"으로 계산해 지연 항목이 뒤로 밀리는 버그가 있었음.
  items.sort((a,b)=>{
    if(a.done!==b.done)return a.done?1:-1;
    if(!a.done){
      const aOverdue=a.min<nowMin,bOverdue=b.min<nowMin;
      if(aOverdue!==bOverdue)return aOverdue?-1:1;
      return a.min-b.min;
    }
    return a.min-b.min;
  });
  return items;
}
// 조각조각모드 파싱 — "범위 > 조각1 / 조각2 / 조각3" 형태, strike_parts에 완료된 조각 인덱스가 담김
function parseTodoParts(t){
  const raw=t.text||'';
  const arrowIdx=raw.indexOf('>');
  if(arrowIdx<0)return null;
  const scope=raw.slice(0,arrowIdx).trim();
  const partsStr=raw.slice(arrowIdx+1);
  if(!partsStr.includes('/'))return null;
  const parts=partsStr.split('/').map(s=>s.trim()).filter(Boolean);
  if(parts.length<2)return null;
  const strikeSet=new Set((t.strike_parts||[]).map(n=>Number(n)));
  return {scope,parts,strikeSet};
}

function renderTodoPartsRow(t){
  const parsed=parseTodoParts(t);
  if(!parsed)return null;
  const ts=t.time_section||'none';
  const allDone=parsed.parts.length>0&&parsed.parts.every((_,i)=>parsed.strikeSet.has(i));
  const partsHtml=parsed.parts.map((p,i)=>{
    const on=parsed.strikeSet.has(i)||t.done;
    return `${i>0?'<span class="todo-parts-sep">/</span>':''}<span class="todo-part${on?' on':''}">${escapeHtml(p)}</span>`;
  }).join('');
  const chkHtml=(!allDone&&!t.done&&t.pinned)
    ?`<div class="pinned-ico"><i class="ti ti-bolt-filled" aria-hidden="true"></i></div>`
    :`<div class="chk ts-${ts}${allDone||t.done?' on':''}"></div>`;
  const recurIconHtml=t.recur_rule_cid?'<i class="ti ti-repeat" style="font-size:11px;color:var(--tm);flex-shrink:0;margin-left:auto;" aria-hidden="true" title="반복"></i>':'';
  return `<div class="todo-row-parts${allDone||t.done?' done':''}">${chkHtml}<div class="todo-parts-body"><span class="todo-parts-scope">${escapeHtml(parsed.scope)} &gt;</span>${partsHtml}</div>${recurIconHtml}</div>`;
}

// ── 사진메모 뷰어(조회 전용) — 본앱 openPhotoViewer와 동일 톤(폴라로이드), 아카이브는 삭제/스와이프 없이 보기만 ──
function openPhotoViewerArchive(src,text,dk,time){
  document.getElementById('pv-img').src=src;
  document.getElementById('pv-text').textContent=text||'';
  const d=new Date(dk+'T00:00:00');
  document.getElementById('pv-date').textContent=`${d.getMonth()+1}월 ${d.getDate()}일 ${DOW[d.getDay()]}요일 · ${time||''}`;
  document.getElementById('pv-ov').classList.add('on');
}
function closePhotoViewerArchive(){
  document.getElementById('pv-ov').classList.remove('on');
}
// 2026-09-13: 일반 메모(memos 테이블)와 콘텐츠 감상메모(contents.notes[])를 합쳐 시간순으로 함께 보여줌 —
// "오늘의 감상" 카드가 이미 진행률·감상시간을 보여주므로, 여기서는 코멘트 텍스트만 작품 이름표와 함께 노출.
// contents는 loadTimelineTab에서 이미 조회한 배열을 그대로 받아 재사용(별도 쿼리 없음).
async function renderTodayMemos(dk,contents,finalReviews){
  const el=document.getElementById('today-memos');
  const memosRaw=await supaFetch(`memos?date_key=eq.${dk}&order=memo_time.asc`);
  const contentNotes=[];
  (contents||[]).forEach(c=>{
    (c.notes||[]).forEach(n=>{
      if(n.dk!==dk||!n.text)return;
      contentNotes.push({memo_time:n.time||'',text:n.text,isContentNote:true,contentTitle:c.title||n.title||'',contentCat:c.content_cat,contentPoster:c.poster||null});
    });
  });
  // 완결 총평(review) — 본앱 getContentMemoItemsForDate와 동일하게 감상메모와 함께 통합 표시(음악 제외는 조회 시점에 이미 필터링됨, 2026-09-25).
  (finalReviews||[]).forEach(c=>{
    if(!c.review)return;
    contentNotes.push({memo_time:c.review_saved_time||'',text:c.review,isContentNote:true,contentTitle:c.title||'',contentCat:c.content_cat,contentPoster:c.poster||null});
  });
  if((!memosRaw||!memosRaw.length)&&!contentNotes.length){el.innerHTML='<div class="empty-msg">오늘 남긴 메모가 없어요</div>';return;}
  // DB order는 단순 문자열순이라 00:00~03:59 기록이 맨 앞으로 와버림 — 새벽 4시 컷 기준으로 재정렬(본앱과 동일 규칙).
  // 콘텐츠 메모도 같은 정렬 기준(toSortKey)으로 섞어서 전체를 하나의 시간순 목록으로 만듦.
  const memos=[...(memosRaw||[]),...contentNotes].sort((a,b)=>toSortKey(a.memo_time)-toSortKey(b.memo_time));
  el.innerHTML=memos.map(m=>{
    let todClass='';
    if(m.memo_time){
      const h=parseInt(m.memo_time.split(':')[0],10);
      todClass=h>=5&&h<12?' tod-morning':h>=12&&h<18?' tod-afternoon':' tod-night';
    }
    const timeHtml=m.memo_time||'';
    if(m.isContentNote){
      const meta=WCAL_CAT_META[m.contentCat]||{icon:'ti-stack-2',color:'rgba(150,150,150,1)'};
      const posterStyle=m.contentPoster?`background-image:url('${m.contentPoster}');`:`background:${meta.color};display:flex;align-items:center;justify-content:center;`;
      const posterIcon=m.contentPoster?'':`<i class="ti ${meta.icon}" style="color:#fff;font-size:15px;" aria-hidden="true"></i>`;
      return `<div class="memo-item${todClass}"><div class="memo-time-col"><div class="memo-time">${timeHtml}</div><div class="memo-content-poster" style="${posterStyle}">${posterIcon}</div></div><div class="memo-txt memo-txt-content"><div class="memo-content-title">${escapeHtml(m.contentTitle)}</div><div class="memo-content-txt">${escapeHtml(m.text)}</div></div></div>`;
    }
    // 사진메모 — 본앱 renderMemos와 동일 조건(photo_url 존재)·마크업(52px 썸네일+텍스트, placeholder→로드 시 페이드인, 텍스트 없으면 "사진")
    if(m.photo_url){
      const txt=escapeHtml(m.text||'');
      return `<div class="memo-item${todClass}"><div class="memo-time">${timeHtml}</div><div class="memo-txt memo-txt-photo"><div class="memo-photo-wrap"><div class="memo-photo-placeholder"><i class="ti ti-photo" aria-hidden="true"></i></div><img class="memo-photo-thumb memo-photo-thumb-static" src="${m.photo_url}" alt="" loading="lazy" onload="this.classList.add('loaded');this.previousElementSibling.classList.add('hide');" onerror="this.previousElementSibling.classList.add('hide');"></div><span class="memo-photo-text">${txt}</span></div></div>`;
    }
    return `<div class="memo-item${todClass}"><div class="memo-time">${timeHtml}</div><div class="memo-txt">${escapeHtml(m.text)}</div></div>`;
  }).join('');
  // 정렬 순서는 그대로(시간순) 두고, 첫 화면 노출은 최신(마지막) 메모가 보이도록 스크롤을 맨 아래로
  el.scrollTop=el.scrollHeight;
}
// ── 오늘의 메모 카드 — 검색 ──
function toggleMemoSearch(){
  const box=document.getElementById('memo-search-box');
  const toggle=document.getElementById('memo-search-toggle');
  const on=box.classList.toggle('on');
  toggle.classList.toggle('on',on);
  if(on){
    document.getElementById('memo-search-input').focus();
  }else{
    document.getElementById('memo-search-input').value='';
    document.getElementById('memo-search-results').innerHTML='';
  }
}
let _memoSearchTimer=null;
function onMemoSearchInput(){
  clearTimeout(_memoSearchTimer);
  const q=document.getElementById('memo-search-input').value.trim();
  const resultsEl=document.getElementById('memo-search-results');
  if(!q){resultsEl.innerHTML='';return;}
  _memoSearchTimer=setTimeout(()=>_runMemoSearch(q),300);
}
async function _runMemoSearch(q){
  const resultsEl=document.getElementById('memo-search-results');
  resultsEl.innerHTML='<div class="memo-search-empty">검색 중...</div>';
  const encoded=encodeURIComponent(q.replace(/[%*]/g,''));
  const rows=await supaFetch(`memos?text=ilike.*${encoded}*&order=date_key.desc,memo_time.desc&limit=50`);
  if(!rows||!rows.length){resultsEl.innerHTML='<div class="memo-search-empty">검색 결과가 없어요</div>';return;}
  resultsEl.innerHTML=rows.map(m=>{
    const dateLabel=m.date_key?`${m.date_key.slice(5,7)}.${m.date_key.slice(8,10)}${m.memo_time?' · '+m.memo_time:''}`:'';
    return `<div class="memo-search-result-item"><div class="memo-search-result-date">${dateLabel}</div><div class="memo-search-result-txt">${escapeHtml(m.text)}</div></div>`;
  }).join('');
}

const MEAL_KEYS=['breakfast','lunch','snack','dinner'];
// meal_entries(끼니당 1행) → 렌더 코드가 쓰는 하루 1객체 모양. 행이 하나도 없으면 null(식사 기록 없음).
function mealEntriesToRow(rows){
  if(!rows||!rows.length)return null;
  const o={};
  rows.forEach(r=>{if(!MEAL_KEYS.includes(r.slot))return;o[r.slot]=r.menu||'';o[r.slot+'_time']=r.meal_time||'';
    // 끼니 표시(본앱 meal-flag와 같은 키 이름: _shoot/_out/_al) — 오늘탭 끼니 알약 끝의 작은 표시용
    o[r.slot+'_shoot']=!!r.shoot;o[r.slot+'_out']=!!r.eating_out;o[r.slot+'_al']=!!r.alcohol;});
  return o;
}
const MEAL_LABELS={breakfast:'아침',lunch:'점심',snack:'간식',dinner:'저녁'};
// 끼니 알약 끝 작은 표시 — 본앱 웰니스 이번 주 탭(.wl-tg)과 같은 모양·색·순서(촬영 → 외식 → 음주)
function _tlMealFlagTags(f){
  if(!f)return '';
  return (f.shoot?'<span class="tl-meal-tg sh"><i class="ti ti-camera" aria-hidden="true"></i></span>':'')
    +(f.out?'<span class="tl-meal-tg out"><i class="ti ti-tools-kitchen-2" aria-hidden="true"></i></span>':'')
    +(f.al?'<span class="tl-meal-tg al"><i class="ti ti-glass-full" aria-hidden="true"></i></span>':'');
}

// habit_checks를 "날짜+습관명" 조합 기준으로 중복 제거해서 세는 통합 헬퍼.
// 네트워크 재시도나 동시 클릭 등으로 실수로 중복 삽입되면 length 기준 집계는 100%를 넘는 왜곡된 비율을 만들 수 있어
// 모든 습관 카운트 계산을 이 고유매칭 방식으로 통일함(2026-08-22, 봄이님 결정).
// [2026-09-25] vacationRanges(선택): 넘기면 오프 기간의 체크는 카운트에서 제외(본앱과 동일 원칙 — 체크 기록 자체는
// 서버에 그대로 남아있고, 여기서는 통계 집계에서만 뺌). 넘기지 않으면 기존과 동일하게 전부 카운트.
function _uniqueHabitCheckCount(checks,vacationRanges){
  const filtered=vacationRanges?(checks||[]).filter(c=>!_isVacationOn(c.date_key,vacationRanges)):(checks||[]);
  return new Set(filtered.map(c=>c.date_key+'|'+c.habit_name)).size;
}
function _paceParseHM(hm){const p=(hm||'').split(':');return parseInt(p[0],10)*60+parseInt(p[1],10);}
// enjoy 리듬블록(cat='enjoy')에서 콘텐츠 카테고리/제목을 식별하는 공통 파서 — 2026-08-31 이후 생성된 블록엔
// content_cid(contents.client_id 참조)가 있어 그걸로 정확히 매칭하고, 그 이전 구버전 블록(content_cid 없음)은
// 텍스트 접두어("드라마 - "/"독서 - "/"영화 - ") 파싱으로 폴백함(하위호환). 제목이 같은 작품이 둘 이상이거나
// 제목이 수정된 경우, content_cid 매칭 쪽이 텍스트 매칭보다 항상 정확함.
// contentsByCid: {client_id: contentRow} 맵 — 호출부에서 미리 만들어 넘김(매 블록마다 배열 탐색 방지).
// 반환: {cat, title} 또는 식별 불가 시 null.
function _parseEnjoyBlock(b,contentsByCid){
  if(!b||b.cat!=='enjoy'||!b.text)return null;
  if(b.content_cid&&contentsByCid&&contentsByCid[b.content_cid]){
    const c=contentsByCid[b.content_cid];
    if(c.content_cat==='drama'||c.content_cat==='book'||c.content_cat==='movie'){
      return {cat:c.content_cat,title:c.title||'',cid:b.content_cid};
    }
  }
  if(b.text.startsWith('드라마 - '))return {cat:'drama',title:b.text.slice(6),cid:null};
  if(b.text.startsWith('독서 - '))return {cat:'book',title:b.text.slice(5),cid:null};
  if(b.text.startsWith('영화 - '))return {cat:'movie',title:b.text.slice(5),cid:null};
  return null;
}
// contents 배열 → {client_id: row} 맵. 위 파서에 넘길 때 공용으로 사용.
function _contentsByCidMap(contents){
  const m={};
  (contents||[]).forEach(c=>{if(c.client_id)m[c.client_id]=c;});
  return m;
}
// rhythm_blocks(cat='enjoy')에서 "dk+cid" 기준 감상 세션(시작~끝 시각, 총분)을 뽑는 공용 헬퍼.
// 본앱 renderWatchCalDetail의 sessionRanges/totalMin 로직과 동일 규칙 — 콘텐츠 모아보기 상세(_cgridDetailHtml)와
// 로그 모아보기(_chCollectNoteSource) 양쪽에서 공용으로 사용(2026-09-12, 중복 제거 통합).
// 반환: {byKey:{'{dk}|{cid}':{ranges:[{start,end}],totalMin}}, noCid:[{dk,cat,title,ranges,totalMin}]}
// noCid는 content_cid 없이 텍스트로만 남은 구버전 리듬블록(수동추가분 등) — cid 매칭 실패해도 시간은 표시되어야 함.
// 2026-09-13: 한때 content_cid 없는 블록을 제목으로 역매칭하는 폴백을 넣었었으나, 본앱 등록 구조 수정으로
// 신규 블록은 항상 cid가 채워지고, 과거 null 데이터도 서버 확인 결과 텍스트조차 없는 완전 유실 2건뿐이라
// (역매칭으로도 복구 불가능) 폴백을 제거하고 원래의 단순 형태로 되돌림.
function _enjoySessionsByDkCid(rblocks,contentsByCid){
  const byKey={};
  const noCidMap={}; // "{dk}|{cat}|{title}" → 세션 누적(구버전 폴백용)
  (rblocks||[]).forEach(b=>{
    if(!b.start_time||!b.end_time)return;
    const parsed=_parseEnjoyBlock(b,contentsByCid);
    if(!parsed)return;
    let m=_paceParseHM(b.end_time)-_paceParseHM(b.start_time);if(m<0)m+=1440;
    m=Math.max(0,m);
    const range={start:b.start_time,end:b.end_time};
    if(parsed.cid){
      const key=b.date_key+'|'+parsed.cid;
      if(!byKey[key])byKey[key]={ranges:[],totalMin:0};
      byKey[key].ranges.push(range);
      byKey[key].totalMin+=m;
    }else{
      const key=b.date_key+'|'+parsed.cat+'|'+parsed.title;
      if(!noCidMap[key])noCidMap[key]={dk:b.date_key,cat:parsed.cat,title:parsed.title,ranges:[],totalMin:0};
      noCidMap[key].ranges.push(range);
      noCidMap[key].totalMin+=m;
    }
  });
  return {byKey,noCid:Object.values(noCidMap)};
}
// 세션 배열(ranges)+총분을 본앱과 동일한 "HH:MM-HH:MM, ... (총 N분)" 텍스트로 조립.
function _sessionRangesText(sess){
  if(!sess||!sess.ranges||!sess.ranges.length)return '';
  const rangesText=sess.ranges.map(r=>`${r.start}-${r.end}`).join(', ');
  return `${rangesText} (총 ${sess.totalMin}분)`;
}
// ── 콘텐츠 통합 로그(진행률+감상시간) 공용 조회 헬퍼 (2026-09-12 구조 개편) ──
// "콘텐츠 모아보기 상세"와 "로그 모아보기" 양쪽이 각자 content_daily_log/rhythm_blocks를 따로 조회하고
// 날짜범위도 각자 계산하던 것을 하나로 통합. 범위 계산 실수(예: watching 콘텐츠의 end_date=null로 인한
// 조회범위 누락, 2026-09-12 골드 선셋 버그)가 재발해도 이 함수 한 곳만 고치면 되도록 함.
//
// 호출부는 두 종류의 범위 요구가 있어 rangeMode로 구분:
//  - 'cid'  : 날짜 범위 없이 cid 목록 전체 이력을 가져옴(콘텐츠 상세뷰용). 내부적으로 실제 데이터가
//             존재하는 날짜(로그/메모/오늘)까지 자동으로 rhythm_blocks 범위를 넓혀 절대 놓치지 않음.
//  - 'range': 호출부가 지정한 startDk~endDk 범위로 양쪽 다 조회(달력 월 등 고정 기간 뷰용).
//
// cidContents: 조회 대상 cid를 뽑아낼 콘텐츠 배열(화면 필터링된 목록이어도 됨 — 이 목록의 client_id들만 조회).
// matchContents: cid→콘텐츠 매칭(카테고리 판정 등)에 쓸 원본 배열. 화면 필터링 이전의 전체 목록을 넘길 것 —
//   필터링된 목록만 넘기면 지난달 등록돼 이번달까지 진행중인 콘텐츠가 매칭 실패하는 문제가 재발함
//   (2026-09-12, 골드 선셋 사례). 생략 시 cidContents로 폴백.
// 반환: {logsByCid:{cid:[content_daily_log row,...]}, sessByDkCid:{'{dk}|{cid}':{ranges,totalMin}}, sessNoCid:[...]}
async function _loadContentLogsAndSessions(cidContents,rangeMode,startDk,endDk,matchContents){
  const cids=[...new Set((cidContents||[]).map(c=>c.client_id).filter(Boolean))];
  const empty={logsByCid:{},sessByDkCid:{},sessNoCid:[]};
  if(!cids.length)return empty;
  const cidFilter=cids.map(c=>`"${c}"`).join(',');
  const logQuery=rangeMode==='range'
    ?`content_daily_log?content_cid=in.(${cidFilter})&date_key=gte.${startDk}&date_key=lte.${endDk}&order=date_key.asc`
    :`content_daily_log?content_cid=in.(${cidFilter})&order=date_key.asc`;
  const rows=(await supaFetch(logQuery))||[];
  const logsByCid={};
  rows.forEach(r=>{
    if(!logsByCid[r.content_cid])logsByCid[r.content_cid]=[];
    logsByCid[r.content_cid].push(r);
  });
  let rbStartDk=startDk,rbEndDk=endDk;
  if(rangeMode!=='range'){
    // 'cid' 모드 — 콘텐츠의 start_date/end_date만으로 범위를 잡으면 status='watching'(진행중, end_date=null)
    // 콘텐츠는 등록일 하루로 범위가 고정돼 그 이후 여러 날~수개월치 감상시간이 통째로 누락됨. 실제 데이터가
    // 존재하는 날짜(로그/메모/오늘)를 모두 반영해 범위를 넓혀야 진행 기간에 관계없이 항상 정확함.
    const todayDk=dateKey(new Date());
    const dks=[...new Set([
      ...(cidContents||[]).flatMap(c=>[c.start_date,c.end_date]).filter(Boolean),
      ...(cidContents||[]).filter(c=>c.status==='watching').map(()=>todayDk),
      ...rows.map(r=>r.date_key).filter(Boolean),
      ...(cidContents||[]).flatMap(c=>(c.notes||[]).map(n=>n.dk)).filter(Boolean)
    ])].sort();
    rbStartDk=dks.length?dks[0]:null;
    rbEndDk=dks.length?dks[dks.length-1]:null;
  }
  const rblocks=rbStartDk?((await supaFetch(`rhythm_blocks?date_key=gte.${rbStartDk}&date_key=lte.${rbEndDk}&cat=eq.enjoy`))||[]):[];
  const contentsByCid=_contentsByCidMap(matchContents||cidContents);
  const {byKey,noCid}=_enjoySessionsByDkCid(rblocks,contentsByCid);
  return {logsByCid,sessByDkCid:byKey,sessNoCid:noCid};
}
// rhythm_blocks에서 start_time/end_time을 분 단위로 파싱해 카테고리별로 합산(자정 넘김 자동 보정) — 공통 헬퍼.
// 기존에 renderWeekRhythmFlow/renderMrpTrajectory/renderMrpMilestones 세 곳에 거의 동일한 로직이 각각
// 로컬 함수로 중복 정의돼 있던 것을 하나로 통합함(2026-08-22). renderMrpRhythm은 카테고리별 dayCount(일평균 분모)까지
// 추가로 계산하는 별도 요구사항이 있어 이 헬퍼로 흡수하지 않고 그대로 둠.
// days를 주면 그 날짜(date_key)들만 필터링, 생략하면 전달된 blocks 전체를 사용.
function _rhythmDurByCat(rblocks,days){
  const d={};let total=0;
  (rblocks||[]).forEach(b=>{
    if(days&&!days.includes(b.date_key))return;
    if(!b.start_time||!b.end_time)return;
    const s=_paceParseHM(b.start_time),e=_paceParseHM(b.end_time);
    if(isNaN(s)||isNaN(e))return;
    let dur=e-s;if(dur<0)dur+=1440;
    if(dur<=0)return;
    d[b.cat]=(d[b.cat]||0)+dur;total+=dur;
  });
  return {d,total};
}
// _rhythmDurByCat + 카테고리별 실제 발생일수(dayCount) — renderMrpRhythm(월간리포트)과 동일 기준.
// 카테고리 일평균의 분모는 전체 기록일수가 아니라 "그 카테고리가 실제로 기록된 날짜 수"여야 함
// (외출이 한 달 중 3일만, 총 12시간이면 12시간÷3일이지 12시간÷30일이 아님) — 연간탭 8대 카테고리
// 밸런스에서 이 기준이 빠져 있던 걸 발견, 여기에 추가(2026-08).
function _rhythmDurByCatWithDays(rblocks,days){
  const d={};let total=0;const daysSeen={};
  (rblocks||[]).forEach(b=>{
    if(days&&!days.includes(b.date_key))return;
    if(!b.start_time||!b.end_time)return;
    const s=_paceParseHM(b.start_time),e=_paceParseHM(b.end_time);
    if(isNaN(s)||isNaN(e))return;
    let dur=e-s;if(dur<0)dur+=1440;
    if(dur<=0)return;
    d[b.cat]=(d[b.cat]||0)+dur;total+=dur;
    daysSeen[b.cat]=daysSeen[b.cat]||new Set();
    daysSeen[b.cat].add(b.date_key);
  });
  const dayCount={};
  Object.keys(daysSeen).forEach(k=>{dayCount[k]=daysSeen[k].size;});
  return {d,total,dayCount};
}
// 특정 카테고리 하나만의 합산 분(分) — 생활밸런스(업무/작업 비율) 계산처럼 카테고리 하나만 필요할 때.
function _rhythmSumCatMin(rblocks,cat,days){
  return _rhythmDurByCat(rblocks,days).d[cat]||0;
}
// ── 리듬 합성 유틸(수면/식사/수기 리듬블록을 하나의 흐름으로) — renderTimelineTrack이 계속 사용 ──
const RHYTHM_SLEEP_COLOR='rgba(var(--pal-warmgray-rgb),0.30)';
const RHYTHM_MEAL_COLOR='rgba(var(--pal-green-rgb),0.90)';
const RHYTHM_MEAL_ICON='ti-tools-kitchen-2';
// 본앱 computeRhythmBlocksRaw와 동일 로직(수면/식사/수기 리듬블록을 하나의 흐름으로 합성) — 태블릿용 이식.
// contentsByCid: {client_id: contents row} — 감상(enjoy) 블록의 콘텐츠 카테고리별 아이콘 치환에 사용(선택).
function computeRhythmBlocksRawTablet(sleep,meals,manual,contentsByCid){
  sleep=sleep||{};meals=meals||{};manual=manual||[];
  const blocks=[];
  const wakeMin=_dawnTimeToMin(sleep.wake_time),sleepMin=_dawnTimeToMin(sleep.sleep_time);
  if(wakeMin!=null&&sleepMin!=null&&sleepMin<=wakeMin){
    blocks.push({start:sleepMin,end:wakeMin,color:RHYTHM_SLEEP_COLOR,label:'수면',kind:'sleep'});
  }else{
    if(wakeMin!=null)blocks.push({start:0,end:wakeMin,color:RHYTHM_SLEEP_COLOR,label:'수면',kind:'sleep'});
    if(sleepMin!=null&&wakeMin==null){
      blocks.push({start:sleepMin,end:null,color:RHYTHM_SLEEP_COLOR,label:'수면',ongoing:true,kind:'sleep'});
    }
  }
  MEAL_KEYS.forEach(k=>{
    const t=meals[k+'_time'];
    if(!t)return;
    const start=_dawnTimeToMin(t);
    blocks.push({start,end:Math.min(start+30,1440),color:RHYTHM_MEAL_COLOR,label:meals[k]||MEAL_LABELS[k],icon:RHYTHM_MEAL_ICON,kind:'meal',
      flags:{shoot:!!meals[k+'_shoot'],out:!!meals[k+'_out'],al:!!meals[k+'_al']}});
  });
  let latestManualMin=-1;
  manual.forEach(b=>{
    const s=_dawnTimeToMin(b.start_time);if(s==null)return;
    const e=b.end_time?_dawnTimeToMin(b.end_time):s;
    const ref=(e!=null&&e>s)?e:s;
    if(ref>latestManualMin)latestManualMin=ref;
  });
  manual.forEach(b=>{
    const cat=RHYTHM_CATS[b.cat];if(!cat)return;
    const sMin=_dawnTimeToMin(b.start_time);if(sMin==null)return;
    const eMin=b.end_time?_dawnTimeToMin(b.end_time):null;
    const isLateNightNew=sMin<DAWN_CUTOFF_MIN&&latestManualMin>=DAWN_CUTOFF_MIN&&sMin<latestManualMin;
    let sortKey=sMin;
    if(isLateNightNew)sortKey+=1440;
    // 감상(enjoy) 블록은 카테고리 공통 아이콘 대신, 콘텐츠 종류(드라마/영화/책)별 지정 아이콘으로 대체 —
    // 분류는 이미 텍스트(제목)에 담겨 있으니 아이콘만 종류를 알려주는 용도(CAT_ICON_META 재사용, 월간탭과 동일).
    let icon=cat.icon,label=b.text||cat.label;
    if(b.cat==='enjoy'){
      const parsed=_parseEnjoyBlock(b,contentsByCid);
      if(parsed){
        icon=(CAT_ICON_META[parsed.cat]&&CAT_ICON_META[parsed.cat].icon)||icon;
        label=parsed.title||label;
      }
    }
    blocks.push({start:sMin,end:eMin,sortKey,color:cat.color,label,icon,ongoing:!b.end_time,kind:'manual',cid:b.client_id});
  });
  return blocks;
}
function toHHMMFromMin(min){
  const m=((min%1440)+1440)%1440;
  return String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0');
}

// 오늘의 감상 — "오늘 진행중 상태"가 아니라 감상달력과 동일한 기준(오늘 날짜에 실제로 감상 기록이 찍힌 항목:
// 드라마/영화/책은 rhythm_blocks, 음악은 contents.start_date, 그 외 수동추가분은 wcal_manual)으로 수집.
// 최근 것부터 최대 2개까지 절반씩 나눠 보여주고, 3개 이상이면 존재감 낮은 작은 배지(+N)로만 표시.
function _todayReadingItemHtml(item){
  const meta=WCAL_CAT_META[item.cat]||{icon:'ti-stack-2',color:'rgba(150,150,150,1)',label:''};
  const coverStyle=item.poster?`background-image:url('${item.poster}');`:`background:${meta.color};`;
  const coverIcon=item.poster?'':`<i class="ti ${meta.icon}" style="color:#fff;font-size:16px;" aria-hidden="true"></i>`;
  // 드라마/독서/영화 모두 "오늘 이만큼 봤어요"를 시간으로 통일 표기(2026-08-27) — 퍼센트 진행률은
  // 감상달력·콘텐츠 모아보기 등 다른 곳에서 이미 볼 수 있어 여기서는 시간이 더 직관적이라는 판단.
  // durationMin이 없는 경우(리듬 기록도 없고 완결 러닝타임도 없는 영화, 음악 등)는 기존처럼 카테고리 라벨만.
  const subLine=item.durationMin?_fmtDur(item.durationMin):(meta.label||'');
  return `<div class="rd-cur-book-sm">
    <div class="rd-cur-cover-sm" style="${coverStyle}display:flex;align-items:center;justify-content:center;">${coverIcon}</div>
    <div class="rd-cur-info-sm"><div class="rd-cur-title-sm">${escapeHtml(item.title||'')}</div><div class="rd-cur-pct-sm">${subLine}</div></div>
  </div>`;
}
function renderTodayReading(dk,rblocks,contents,manualItems){
  const el=document.getElementById('today-reading');
  const items=[];
  const seen=new Set();
  const push=(cat,title,poster)=>{
    const key=cat+'|'+title;
    if(seen.has(key)||!title)return;
    seen.add(key);
    items.push({cat,title,poster:poster||null});
  };
  const contentsByCid=_contentsByCidMap(contents);
  // 드라마/독서/영화는 오늘 기록된 리듬 블록(시작~종료 시각)을 같은 작품끼리 합산해 "오늘 실제로 쓴 시간"을 구함.
  // 하루에 나눠서 여러 번 기록해도(오전에 좀 보고 저녁에 이어보고) 전부 더해서 하나의 총 시간으로 보여줌.
  // content_cid가 있으면 정확히 매칭, 없는 구버전 블록은 텍스트 파싱으로 폴백(_parseEnjoyBlock 참고).
  const durMinByKey={};
  (rblocks||[]).forEach(b=>{
    if(!b.start_time||!b.end_time)return;
    const parsed=_parseEnjoyBlock(b,contentsByCid);
    if(!parsed)return;
    const {cat,title}=parsed;
    const s=_paceParseHM(b.start_time),e=_paceParseHM(b.end_time);
    let mins=e-s;if(mins<0)mins+=1440;
    const key=cat+'|'+title;
    durMinByKey[key]=(durMinByKey[key]||0)+mins;
    if(cat==='drama'||cat==='book'||cat==='movie')push(cat,title);
  });
  (contents||[]).filter(c=>c.content_cat==='music'&&c.start_date===dk).forEach(c=>push('music',c.title,c.poster));
  // 영화 — 오늘 실제 감상 기록(리듬 블록)이 있으면 위 루프에서 이미 push됐으므로, 여기서는 리듬 기록이 없는 경우만 추가:
  // 하루짜리(당일 시작~종료) 또는 완결일이 오늘인 경우. status==='watching'만으로는 추가하지 않음 —
  // 시청을 시작해두고 며칠간 이어보지 않아도 status가 계속 watching으로 남아있어, 실제로 오늘 안 본 영화까지
  // 매일 "오늘의 감상"에 잡혀 콘텐츠가 1개뿐인데도 점 인디케이터가 뜨는 버그가 있었음(2026-09-11 수정).
  (contents||[]).filter(c=>c.content_cat==='movie').forEach(c=>{
    const key='movie|'+(c.title||'');
    if(durMinByKey[key])return; // 이미 오늘 리듬 기록으로 push됨
    const isToday=c.start_date===dk||c.end_date===dk;
    if(isToday)push('movie',c.title,c.poster);
  });
  (manualItems||[]).forEach(it=>push(it.cat,it.title));
  // 포스터/상태 매칭 — 오늘 넘어온 contents 목록에서 같은 제목의 poster·status·total_unit(영화 완결 러닝타임)을 찾아 붙임
  const posterByTitle={},statusByTitle={},totalUnitByTitle={};
  (contents||[]).forEach(c=>{
    if(c.content_cat==='music'||!c.title)return;
    posterByTitle[c.title]=c.poster||null;
    statusByTitle[c.title]=c.status||null;
    if(c.total_unit)totalUnitByTitle[c.title]=c.total_unit;
  });
  items.forEach(it=>{
    if(it.cat==='music')return;
    if(!it.poster)it.poster=posterByTitle[it.title]||null;
    const key=it.cat+'|'+it.title;
    if(durMinByKey[key]){
      it.durationMin=durMinByKey[key]; // 드라마/독서/(리듬기록 있는)영화 — 오늘 실제로 쓴 시간
    }else if(it.cat==='movie'&&statusByTitle[it.title]==='done'&&totalUnitByTitle[it.title]){
      it.durationMin=totalUnitByTitle[it.title]; // 완결 영화 — 리듬 기록이 없으면 러닝타임(total_unit=분)을 그대로 감상시간으로
    }
  });

  if(!items.length){el.innerHTML='<div class="empty-msg">오늘 감상한 콘텐츠가 없어요</div>';return;}
  const lblEl=el.previousElementSibling; // .card-lbl — "오늘의 감상" 제목, 점 인디케이터를 그 옆에 붙임
  if(items.length===1){
    el.innerHTML=`<div class="rd-cur-row">${_todayReadingItemHtml(items[0])}</div>`;
    if(lblEl)lblEl.querySelectorAll('.tl-reading-dots').forEach(d=>d.remove());
    return;
  }
  // 2개 이상 — 카드를 클릭하면 다음 항목으로 전환(가로스크롤은 다른 카드의 flex 제약과 계속 충돌해 포기),
  // 점 인디케이터는 카드 하단이 아니라 "오늘의 감상" 제목 옆 오른쪽 끝에 표시(하단은 카드 경계에 잘려 잘 안 보였음).
  const slidesHtml=items.map((it,i)=>`<div class="tl-reading-slide${i===0?' on':''}">${_todayReadingItemHtml(it)}</div>`).join('');
  const dotsHtml=items.map((_,i)=>`<span class="tl-reading-dot${i===0?' on':''}"></span>`).join('');
  el.innerHTML=`<div class="tl-reading-slider" onclick="advanceTodayReadingSlide(this)" data-idx="0" data-count="${items.length}">${slidesHtml}</div>`;
  if(lblEl){
    lblEl.querySelectorAll('.tl-reading-dots').forEach(d=>d.remove());
    lblEl.insertAdjacentHTML('beforeend',`<span class="tl-reading-dots">${dotsHtml}</span>`);
  }
}
function advanceTodayReadingSlide(sliderEl){
  const count=parseInt(sliderEl.dataset.count,10);
  let idx=parseInt(sliderEl.dataset.idx,10);
  idx=(idx+1)%count;
  sliderEl.dataset.idx=idx;
  sliderEl.querySelectorAll('.tl-reading-slide').forEach((el,i)=>el.classList.toggle('on',i===idx));
  const lblEl=sliderEl.parentElement&&sliderEl.parentElement.previousElementSibling;
  const dotsEl=lblEl&&lblEl.querySelector('.tl-reading-dots');
  if(dotsEl)dotsEl.querySelectorAll('.tl-reading-dot').forEach((el,i)=>el.classList.toggle('on',i===idx));
}

function closeReportPanel(){
  document.getElementById('report-overlay').classList.remove('on');
}
// ══════════════════════════════════════════════════════════
// 주간탭
// ══════════════════════════════════════════════════════════
const WC_COLORS_BG=['var(--pal-pink-bg)','var(--pal-orange-bg)','var(--pal-yellow-bg)','var(--pal-mint-bg)','var(--pal-sky-bg)','var(--pal-lavender-bg)','var(--pal-rose-bg)'];
const WC_COLORS_TXT=['var(--pal-pink-text)','var(--pal-orange-text)','var(--pal-yellow-text)','var(--pal-mint-text)','var(--pal-sky-text)','var(--pal-lavender-text)','var(--pal-rose-text)'];
const WC_COLORS_BORDER=['var(--pal-pink-border)','var(--pal-orange-border)','var(--pal-yellow-border)','var(--pal-mint-border)','var(--pal-sky-border)','var(--pal-lavender-border)','var(--pal-rose-border)'];
const WC_DAYS=['M','T','W','T','F','S','S']; // 본앱 이니셜 표기(월요일 시작)
const WC_DOW=['월','화','수','목','금','토','일'];

function shiftSelectedWeek(delta){
  const d=new Date(_selectedDate);
  d.setDate(d.getDate()+delta*7);
  _selectedDate=d;
  _sideCalDate=new Date(d);
  renderMiniCal();
  loadWeekTab();
}
function goToCurrentWeek(){
  const d=new Date();
  _selectedDate=d;
  _sideCalDate=new Date(d);
  renderMiniCal();
  loadWeekTab();
}
function jumpTimelineToToday(){
  const d=new Date();
  _selectedDate=d;
  _sideCalDate=new Date(d);
  renderMiniCal();
  loadTimelineTab();
}
function shiftSelectedMonth(delta){
  const d=new Date(_selectedDate);
  const day=d.getDate();
  d.setDate(1); // 말일 넘어가는 오버플로 방지(예: 1/31 +1개월 → 3/3 되는 문제)
  d.setMonth(d.getMonth()+delta);
  const lastDay=new Date(d.getFullYear(),d.getMonth()+1,0).getDate();
  d.setDate(Math.min(day,lastDay));
  _selectedDate=d;
  _sideCalDate=new Date(d);
  renderMiniCal();
  loadMonthTab();
}
// 목요일(ISO 8601) 기준 소속 월 + 그 달 안에서 몇 번째 주인지로 "N주차" 계산(weekMonthKey/getReportWeeksOfMonth와 동일 규칙, 본앱과 통일)
function getWeekOfMonthLabel(baseDate){
  const monday=new Date(weekKeyOf(baseDate)+'T00:00:00');
  const mk=weekMonthKey(baseDate);
  const [y,mo0]=mk.split('-').map(Number);
  const mo=mo0-1;
  const weekNo=_weekNoInMonth(dateKey(monday));
  return `${mo+1}월 ${weekNo}주차`;
}

function getWeekDates(baseDate){
  const wk=weekKeyOf(baseDate);
  const monday=new Date(wk+'T00:00:00');
  const arr=[];
  for(let i=0;i<7;i++){const d=new Date(monday);d.setDate(monday.getDate()+i);arr.push(dateKey(d));}
  return arr;
}

async function loadWeekTab(){
  const weekDates=getWeekDates(_selectedDate);
  const wk='week:'+weekDates[0];
  const startDk=weekDates[0],endDk=weekDates[6];
  document.getElementById('week-range').textContent=getWeekOfMonthLabel(_selectedDate);

  // 지난주 대비 계산 시 "오늘이 속한 요일까지"만 비교 대상으로 삼기 위한 범위.
  // 이번주가 현재 진행 중인 주(오늘이 weekDates 안에 있음)일 때만 절단하고,
  // 과거/미래 주로 이동한 경우엔 이 로직을 적용하지 않고 7일 전체로 비교한다.
  const todayDk=dateKey(new Date());
  const todayIdx=weekDates.indexOf(todayDk);
  const isCurrentWeek=todayIdx!==-1;
  const cmpEndDk=isCurrentWeek?todayDk:endDk; // 이번주 비교 종료일(포함)
  const cmpDayCount=isCurrentWeek?(todayIdx+1):7;

  const lastWeekDates=getWeekDates(new Date(new Date(weekDates[0]+'T00:00:00').getTime()-7*24*60*60*1000));
  const lastStartDk=lastWeekDates[0];
  const lastCmpEndDk=isCurrentWeek?lastWeekDates[todayIdx]:lastWeekDates[6];

  // 수면 리포트 카드용 최근 2주(캘린더 주와 무관하게 오늘 포함 롤링 14일)
  const slEnd=new Date();
  const slStart=new Date(slEnd);slStart.setDate(slStart.getDate()-13);
  const slEndDk=dateKey(slEnd),slStartDk=dateKey(slStart);

  // 이번 주 독서 스트릭용 — 연속 일수가 여러 주에 걸쳐 이어질 수 있어 이번 주 범위만으론 부족하지만,
  // 한 책을 90일씩 읽는 경우는 드물어 30일 롤링 정도면 스트릭 계산에 충분함(2026-08-26 축소 확정).
  const rdStreakStart=new Date();rdStreakStart.setDate(rdStreakStart.getDate()-30);
  const rdStreakStartDk=dateKey(rdStreakStart);

  const [goalRows,habits,habitChecks,memos,todos,sleepRows,onelineRows,contents,
    lwMemos,lwTodos,lwSleepRows,lwHabitChecks,rblocksFull,sleepReportRows,
    rblocksLast,readingLogRows,
    rdaThisWeek,rdaLastWeek,weekPhotoRows,vacationRanges,lwVacationRanges]=await Promise.all([
    supaFetch(`goal_notes?note_key=eq.wchallenge_${encodeURIComponent(wk)}`),
    supaFetch(`habits?order=sort_order.asc`),
    supaFetch(`habit_checks?date_key=gte.${startDk}&date_key=lte.${endDk}`),
    supaFetch(`memos?date_key=gte.${startDk}&date_key=lte.${endDk}&select=id`),
    supaFetch(`todos?date_key=gte.${startDk}&date_key=lte.${endDk}&select=done`),
    supaFetch(`sleep?date_key=gte.${startDk}&date_key=lte.${endDk}&select=date_key,score,sleep_time,wake_time`),
    supaFetch(`goal_notes?note_key=gte.oneline:${startDk}&note_key=lte.oneline:${endDk}`),
    // 콘텐츠는 이번주/지난주가 항상 동일한 쿼리(status/카테고리 조건만 있고 날짜 범위가 없음)라
    // renderWeekDelta 안에서 countContentsCompletedInRange(contents,startDk,endDk)로 각자 날짜만
    // 다르게 필터링함 — 한 번만 조회해서 cur/prev 양쪽에 같은 배열을 넘기면 됨(구 lwContents 제거).
    // 이번 주 독서 카드(진행중/완독 책 판별)에도 이 같은 배열을 재사용 — 책만 watching 상태도 포함하도록
    // 조건을 넓혀서, 별도 쿼리 없이 여기서 표지/제목/상태를 모두 가져옴. 책 진행률(total_unit/current_unit/unit_label)도
    // contents에 통합됐으므로(2026-08-29 본앱 통합) 더 이상 reading_books 보조 조회가 필요 없음.
    supaFetch(`contents?or=(status.in.(done,stopped),content_cat.eq.music,and(content_cat.eq.book,status.eq.watching))&order=created.desc&limit=100`),
    // 지난주 대비 비교용(오늘 요일까지로 절단된 범위)
    supaFetch(`memos?date_key=gte.${lastStartDk}&date_key=lte.${lastCmpEndDk}&select=id`),
    supaFetch(`todos?date_key=gte.${lastStartDk}&date_key=lte.${lastCmpEndDk}&select=done`),
    supaFetch(`sleep?date_key=gte.${lastStartDk}&date_key=lte.${lastCmpEndDk}&select=date_key,score,sleep_time,wake_time`),
    supaFetch(`habit_checks?date_key=gte.${lastStartDk}&date_key=lte.${lastCmpEndDk}`),
    // 이번 주 리듬 블록(월~일 7일 전체) — "리듬 흐름 비교용(오늘까지 절단)"과 "감상 스트립용(7일 전체)"이
    // 예전엔 각각 따로 조회됐으나, 절단 범위가 7일 전체의 부분집합이라 한 번만 가져와 흐름 비교 쪽은
    // cmpEndDk 기준으로 아래에서 JS로 잘라 쓰고, 감상 스트립은 이 전체 배열을 그대로 씀.
    supaFetch(`rhythm_blocks?date_key=gte.${startDk}&date_key=lte.${endDk}`),
    // 수면 리포트 최근 2주
    supaFetch(`sleep?date_key=gte.${slStartDk}&date_key=lte.${slEndDk}&select=date_key,score,sleep_time,wake_time`),
    supaFetch(`rhythm_blocks?date_key=gte.${lastStartDk}&date_key=lte.${lastCmpEndDk}`),
    // 이번 주 독서용 — 스트릭 계산은 여전히 content_daily_log 기준(현재 읽는 책 자체는 위 contents에서 파생).
    // 2026-09-11: reading_daily_log→content_daily_log로 통합(책/드라마/영화 공용), book_cid→content_cid.
    supaFetch(`content_daily_log?date_key=gte.${rdStreakStartDk}&select=date_key`),
    // 이번 주 독서 활동(탭 전환용) — 이번 주/지난주 각각의 독서 로그(권별 진행량 계산용)
    supaFetch(`content_daily_log?date_key=gte.${startDk}&date_key=lte.${cmpEndDk}&select=date_key,content_cid,unit,amount_read,seconds&order=date_key.asc`),
    supaFetch(`content_daily_log?date_key=gte.${lastStartDk}&date_key=lte.${lastCmpEndDk}&select=date_key,content_cid,unit,amount_read,seconds&order=date_key.asc`),
    // 이번주 사진 기록 필름스트립용 — 캘린더 주(월~일) 범위 사진메모(photo_url 있는 것만)
    supaFetch(`memos?date_key=gte.${startDk}&date_key=lte.${endDk}&photo_url=not.is.null&order=date_key.asc,memo_time.asc`),
    // 오프 기간(습관율 계산에서 제외용) — 이번주/지난주 각각 별도 조회
    fetchVacationRanges(startDk,cmpEndDk),
    fetchVacationRanges(lastStartDk,lastCmpEndDk)
  ]);
  // 현재 읽는 책 1권 + 전체 책 목록 — 이제 contents(content_cat='book')에서 직접 파생(2026-08-29, reading_books 제거로 별도 쿼리 불필요)
  const weekBooks=(contents||[]).filter(c=>c.content_cat==='book');
  const readingBook=weekBooks.find(c=>c.status==='watching');
  const readingBooksAll=weekBooks;

  const rblocksThis=(rblocksFull||[]).filter(b=>b.date_key<=cmpEndDk);

  renderWeekGoals(goalRows&&goalRows[0]);
  renderWeekHabitMatrix(habits||[],habitChecks||[],weekDates);
  renderWeekSleepReport(sleepReportRows||[]);
  renderWeekDelta({
    memos:memos||[],todos:todos||[],sleepRows:sleepRows||[],habits:habits||[],checks:habitChecks||[],contents:contents||[],
    startDk,endDk:cmpEndDk,cmpDayCount,vacationRanges
  },{
    memos:lwMemos||[],todos:lwTodos||[],sleepRows:lwSleepRows||[],checks:lwHabitChecks||[],contents:contents||[],
    startDk:lastStartDk,endDk:lastCmpEndDk,vacationRanges:lwVacationRanges
  });
  renderWeekRhythmFlow(rblocksThis||[],rblocksLast||[],cmpDayCount);
  renderWeekPhotos(weekPhotoRows||[],weekDates);
  renderWeekOneline(onelineRows||[],weekDates);
  renderWeekReading(contents||[],readingBook,readingLogRows||[],startDk,endDk);
  renderWeekReadingActivity(rdaThisWeek||[],rdaLastWeek||[],readingBooksAll||[],contents||[],startDk,cmpEndDk,lastStartDk,lastCmpEndDk);
}

// ── 몸 · 식사(본앱 웰니스 허브 연동, 2026-12-07) — 월간 카드·연간 '몸 · 식사' 서브탭 공용 ──
// meal_entries(eating_out·alcohol 표시), rhythm_blocks(cat='exercise'), body_records(측정)만 읽음. 집계 규칙은 본앱과 같음:
// 외식=외식 표시 끼니 수, 음주=음주 표시가 있는 날 수(외식·음주 표시는 메뉴 글자가 비어 있어도 셈),
// 운동=끝난(end_time 있는) 운동 막대 수 — 본앱 _countExerciseInWeek와 같은 기준. days=메뉴가 하나라도 적힌 날 수.
// 주간탭엔 두지 않고(2026-12-07 봄이님 결정), '거른 아침'은 본앱처럼 쓰지 않음.
const WL_EXERCISE_SELECT='rhythm_blocks?cat=eq.exercise&select=date_key,end_time';
function _wellnessFlowOf(mealRows,exRows,fromDk,toDk,toExclusive){
  const inR=dk=>dk>=fromDk&&(toExclusive?dk<toDk:dk<=toDk);
  const by={};
  (mealRows||[]).forEach(r=>{
    if(!inR(r.date_key))return;
    const o=by[r.date_key]=by[r.date_key]||{out:0,al:false,has:false};
    if(r.eating_out)o.out++;if(r.alcohol)o.al=true;if(r.menu)o.has=true;
  });
  const all=Object.values(by);
  const ex=(exRows||[]).filter(b=>inR(b.date_key)&&b.end_time).length;
  return {out:all.reduce((a,o)=>a+o.out,0),al:all.filter(o=>o.al).length,ex,days:all.filter(o=>o.has).length};
}
function _bodyMd(dk){return `${+dk.slice(5,7)}/${+dk.slice(8,10)}`;}
function _bodyChangeText(cur,prev){
  if(!prev)return '';
  const d=(a,b)=>a==null||b==null?0:Math.round((a-b)*10)/10,sg=v=>(v>0?'+':'−')+Math.abs(v);
  const f=d(cur.fat_pct,prev.fat_pct),m=d(cur.muscle,prev.muscle),parts=[];
  if(f)parts.push('체지방 '+sg(f));if(m)parts.push('근육 '+sg(m));
  return parts.join(' · ');
}
// 월간 '몸 · 식사' 카드 — 외식·음주·운동(지난달 비교) + 그달 마지막 측정. cur/prev는 _wellnessFlowOf 결과
function renderMonthWellnessCard(cur,prev,body,bodyPrev,lastBody){
  const el=document.getElementById('month-wellness');if(!el)return;
  const item=(ic,bg,col,label,val,unit,sub)=>`<div class="wsleep2-item">
      <div class="wsleep2-icon-box" style="background:${bg};"><i class="ti ${ic}" style="color:${col};" aria-hidden="true"></i></div>
      <div class="wsleep2-label">${label}</div>
      <div class="wsleep2-val">${val}<span class="unit">${unit}</span></div>
      <div class="wsleep2-sub">${sub}</div></div>`;
  const bodyItem=body
    ?item('ti-scale','rgba(190,225,205,0.4)','rgba(90,155,120,0.9)',`체지방률 · ${_bodyMd(body.date_key)}`,body.fat_pct!=null?(+body.fat_pct).toFixed(1):'-',body.fat_pct!=null?'%':'',_bodyChangeText(body,bodyPrev)||'변화 없음')
    :item('ti-scale','rgba(190,225,205,0.4)','rgba(90,155,120,0.9)','측정','-','',lastBody?`마지막 ${_bodyMd(lastBody.date_key)}`:'기록 없음');
  el.innerHTML=`<div class="wsleep2-grid">
    ${item('ti-tools-kitchen-2','rgba(190,220,240,0.35)','rgba(80,130,170,0.9)','외식',cur.out,'끼',`지난달 ${prev.out}`)}
    ${item('ti-glass-full','rgba(216,190,225,0.4)','rgba(150,100,170,0.9)','음주',cur.al,'일',`지난달 ${prev.al}`)}
    ${item('ti-run','rgba(255,175,200,0.3)','rgba(178,60,105,0.85)','운동',cur.ex,'회',`지난달 ${prev.ex}`)}
    ${bodyItem}
  </div>`;
}
// 기간 안 마지막 측정과 그 직전 측정, 기간 끝까지의 마지막 측정
function _bodyInRange(recs,fromDk,toDk){
  const upto=(recs||[]).filter(r=>r.date_key<=toDk);
  const last=upto[upto.length-1]||null;
  const inR=last&&last.date_key>=fromDk?last:null;
  return {body:inR,bodyPrev:inR?upto[upto.length-2]||null:null,lastBody:last};
}

// 반올림·음수/1440초과 정규화까지 포함 — 평균 계산 등 소수분·범위 밖 값이 들어올 수 있는 모든 호출부에서 안전하게 사용(2026-08, 기존엔 연간탭에 _yrMinToHHMM으로 중복 존재했음).
function _minToHHMM(min){const m=Math.round(((min%1440)+1440)%1440);return pad(Math.floor(m/60))+':'+pad(m%60);}

// 이번 주 수면 리포트 — 최근 2주 롤링 기준, 목표(SLEEP_GOAL_MIN) 대비/평균컨디션/달성률/규칙성 4지표 풀와이드 카드.
function renderWeekSleepReport(rows){
  const el=document.getElementById('week-sleep-report');
  if(!el)return;
  const validSleep=(rows||[]).filter(r=>r.sleep_time&&r.wake_time);
  const {avgMin,avgScore,reg}=_sleepStatsOf(validSleep);

  const avgSleepHtml=avgMin!=null?`${Math.floor(avgMin/60)}<span class="unit">시간</span> ${avgMin%60}<span class="unit">분</span>`:'-';
  const diffMin=avgMin!=null?avgMin-SLEEP_GOAL_MIN:null;
  const diffHtml=diffMin!=null
    ?`목표 대비 <b style="color:${diffMin<0?'#c0788a':'#5a9a7a'};">${diffMin>0?'+':''}${diffMin}분</b>`
    :'데이터 없음';

  const scoreLevel=avgScore!=null?getSleepScoreLevel(avgScore):null;

  // 목표 달성률 — 목표 대비 근접도 평균(초과 수면은 100%로 인정, 부족한 만큼만 감점)
  const goalPct=validSleep.length
    ?Math.round(validSleep.reduce((sum,r)=>{
        const durMin=_sleepDurMinOf(r);
        const pct=durMin>=SLEEP_GOAL_MIN?100:Math.max(0,100-(SLEEP_GOAL_MIN-durMin)/SLEEP_GOAL_MIN*100);
        return sum+pct;
      },0)/validSleep.length)
    :0;

  el.innerHTML=`<div class="wsleep2-grid">
    <div class="wsleep2-item">
      <div class="wsleep2-icon-box" style="background:rgba(190,220,240,0.35);"><i class="ti ti-bed" style="color:rgba(80,130,170,0.9);" aria-hidden="true"></i></div>
      <div class="wsleep2-label">평균 수면시간</div>
      <div class="wsleep2-val">${avgSleepHtml}</div>
      <div class="wsleep2-sub">${diffHtml}</div>
    </div>
    <div class="wsleep2-item">
      <div class="wsleep2-icon-box" style="background:rgba(190,225,205,0.4);"><i class="ti ti-heart" style="color:rgba(90,155,120,0.9);" aria-hidden="true"></i></div>
      <div class="wsleep2-label">평균 수면 컨디션</div>
      <div class="wsleep2-val">${avgScore!=null?avgScore:'-'}<span class="unit">${avgScore!=null?'점':''}</span></div>
      ${scoreLevel?`<div class="wsleep2-badge" style="background:rgba(190,225,205,0.35);color:#4a8f6a;">${scoreLevel.label}</div>`:'<div class="wsleep2-sub">데이터 없음</div>'}
    </div>
    <div class="wsleep2-item">
      <div class="wsleep2-icon-box" style="background:rgba(255,222,170,0.4);"><i class="ti ti-target-arrow" style="color:rgba(200,150,60,0.9);" aria-hidden="true"></i></div>
      <div class="wsleep2-label">목표 달성률</div>
      <div class="wsleep2-val">${goalPct}<span class="unit">%</span></div>
      <div class="wsleep2-sub">7시간 30분 기준</div>
    </div>
    <div class="wsleep2-item">
      <div class="wsleep2-icon-box" style="background:rgba(216,190,225,0.4);"><i class="ti ti-activity" style="color:rgba(150,100,170,0.9);" aria-hidden="true"></i></div>
      <div class="wsleep2-label">수면 규칙성</div>
      <div class="wsleep2-val">${reg?reg.score:'-'}<span class="unit">${reg?'점':''}</span></div>
      ${reg?`<div class="wsleep2-badge" style="background:rgba(216,190,225,0.35);color:${reg.color};">${reg.label}</div>`:'<div class="wsleep2-sub">데이터 없음</div>'}
    </div>
  </div>
  <div class="wsleep2-foot">최근 2주 기준</div>`;
}

// 지난주 대비 — 오늘 요일까지로 절단된 동일 범위끼리 비교(주 진행 중엔 항상 마이너스로 왜곡되는 문제 방지)
// cur/prev 각각 vacationRanges(선택)를 받아 습관율 계산에서 오프 기간을 제외(renderStatBar와 동일 원칙).
function renderWeekDelta(cur,prev){
  const el=document.getElementById('week-delta');
  const curDone=cur.todos.filter(t=>t.done).length;
  const prevDone=prev.todos.filter(t=>t.done).length;
  // [2026-09-06] 분모를 "습관 개수×기간일수"에서 "실제 활성 일수 합"으로 변경 — 활성 습관 목록은
  // 이번주/지난주 모두 cur.habits(현재 등록된 습관)를 기준으로 하되, 각 기간 내 활성 여부는
  // 그 기간의 날짜로 따로 판정(예: 이번주엔 활성, 지난주엔 아직 시작 전이었으면 지난주 분모에서 제외).
  const curActiveDays=_activeHabitDayCount(cur.habits,cur.startDk,cur.endDk,cur.vacationRanges);
  const prevActiveDays=_activeHabitDayCount(cur.habits,prev.startDk,prev.endDk,prev.vacationRanges);
  const curHabitPct=curActiveDays?Math.round(_uniqueHabitCheckCount(cur.checks,cur.vacationRanges)/curActiveDays*100):0;
  const prevHabitPct=prevActiveDays?Math.round(_uniqueHabitCheckCount(prev.checks,prev.vacationRanges)/prevActiveDays*100):0;
  const curContent=countContentsCompletedInRange(cur.contents,cur.startDk,cur.endDk);
  const prevContent=countContentsCompletedInRange(prev.contents,prev.startDk,prev.endDk);
  const curSleep=parseFloat(avgSleepHoursFromRows(cur.sleepRows))||0;
  const prevSleep=parseFloat(avgSleepHoursFromRows(prev.sleepRows))||0;

  const items=[
    {icon:'ti-notes',cur:cur.memos.length,prev:prev.memos.length,label:'메모',fmt:v=>v},
    {icon:'ti-checkbox',cur:curDone,prev:prevDone,label:'완료투두',fmt:v=>v},
    {icon:'ti-chart-donut',cur:curHabitPct,prev:prevHabitPct,label:'습관율',fmt:v=>v+'%'},
    {icon:'ti-stack-2',cur:curContent,prev:prevContent,label:'콘텐츠',fmt:v=>v},
    {icon:'ti-moon-stars',cur:curSleep,prev:prevSleep,label:'평균수면',fmt:v=>v+'h'}
  ];

  el.innerHTML=items.map(it=>{
    const diff=Math.round((it.cur-it.prev)*10)/10;
    const dir=diff>0?'up':(diff<0?'down':'flat');
    const arrow=dir==='up'?'ti-arrow-up':(dir==='down'?'ti-arrow-down':'ti-minus');
    const sign=diff>0?'+':'';
    return `<div class="wd-item">
      <div class="wd-item-top"><i class="ti ${it.icon}" aria-hidden="true"></i><span class="wd-num">${it.fmt(it.cur)}</span></div>
      <div class="wd-delta ${dir}"><i class="ti ${arrow}" style="font-size:10px;"></i>${sign}${it.fmt(diff)}</div>
    </div>`;
  }).join('');
}

// 리듬 흐름 비교 — 본앱 recap-rhythm-bar-chart를 두 줄(지난주 7일 평균 / 이번주 현재까지)로 이식
// 본앱 fmtDur과 동일한 형식(N시간 M분 / N시간 / M분)
function _fmtDur(min){
  const h=Math.floor(min/60),m=Math.round(min%60);
  if(h>0&&m>0)return h+'시간 '+m+'분';
  if(h>0)return h+'시간';
  return m+'분';
}
function renderWeekRhythmFlow(rblocksThis,rblocksLast,cmpDayCount){
  const el=document.getElementById('week-rhythm-flow');
  const curD=_rhythmDurByCat(rblocksThis);
  const lastD=_rhythmDurByCat(rblocksLast);

  // 세로(모바일) 화면은 막대 폭이 좁아 시간 텍스트가 겹치기 쉬워, 표기 개수를 4개→3개, 최소 비중도 9%→13%로 더 보수적으로 잡음.
  // 매 렌더 시점의 실제 뷰포트 폭을 그때그때 확인 — 리사이즈 이벤트까지 구독할 필요는 없음(이 앱은 로드 시 뷰포트가 사실상 고정).
  const isNarrow=window.innerWidth<=760;
  const maxTimeCount=isNarrow?3:4;
  const minPctForTime=isNarrow?13:9;

  // 막대는 그 줄의 총합 중 비중이 큰 카테고리부터 이어지도록 시간이 긴 순으로 정렬(들쑥날쑥함 방지)
  // 상위 N개 세그먼트는 아이콘 옆에 그 줄 기준 일평균 시간을 함께 표기(누계/dayCount)
  const barRow=(tick,d,total,dayCount)=>{
    if(total<=0)return `<div class="rf-row"><span class="rf-tick">${tick}</span><div class="rf-bar-chart"></div></div>`;
    const sorted=Object.keys(d).filter(k=>d[k]>0).sort((a,b)=>d[b]-d[a]);
    let segs='';
    sorted.forEach((k,i)=>{
      const c=RHYTHM_CATS[k];if(!c)return;
      const pct=d[k]/total*100;
      const showTime=i<maxTimeCount&&pct>=minPctForTime; // 상위 N개 + 텍스트가 들어갈 최소 폭 확보되는 경우만 표기
      const avgMin=d[k]/(dayCount||1);
      segs+=`<div class="rf-bar-seg" style="width:${pct}%;background:${c.color};"><i class="ti ${c.icon}"></i>${showTime?`<span class="rf-seg-time">${_fmtDur(avgMin)}</span>`:''}</div>`;
    });
    return `<div class="rf-row"><span class="rf-tick">${tick}</span><div class="rf-bar-chart">${segs}</div></div>`;
  };

  const usedCats=new Set([...Object.keys(lastD.d),...Object.keys(curD.d)]);
  if(!usedCats.size){
    el.innerHTML='<div class="empty-msg">기록된 리듬이 없어요</div>';
    return;
  }

  // 지난주 평균/이번주 현재 모두 동일 진행일수(cmpDayCount) 기준 일평균 — 과거 완결 주끼리 비교할 땐 cmpDayCount가 7이라 기존과 동일.
  el.innerHTML=barRow('지난주 평균',lastD.d,lastD.total,cmpDayCount)+barRow('이번주 현재',curD.d,curD.total,cmpDayCount);
}

function renderWeekGoals(row){
  const el=document.getElementById('week-goals');
  const lines=(row&&Array.isArray(row.lines))?row.lines.filter(l=>l&&l.text&&l.text.trim()):[];
  if(!lines.length){el.innerHTML='<div class="empty-msg">등록된 목표가 없어요</div>';return;}
  el.innerHTML=lines.map(item=>{
    const daysHtml=WC_DAYS.map((d,i)=>{
      const on=item.days&&item.days[i];
      const style=on?`background:${WC_COLORS_BG[i]};border-color:${WC_COLORS_BORDER[i]};color:${WC_COLORS_TXT[i]};border-style:solid;`:'';
      return `<div class="wgoal-day" style="${style}">${d}</div>`;
    }).join('');
    return `<div class="wgoal-item"><div class="wgoal-text">${escapeHtml(item.text)}</div><div class="wgoal-days">${daysHtml}</div></div>`;
  }).join('');
}

function renderWeekHabitMatrix(habits,checks,weekDates){
  const el=document.getElementById('week-habit-matrix');
  // [2026-09-06] 기존엔 현재 시점 기준 활성 필터로 행을 걸러 지난주/다음주로 이동해도
  // "오늘 활성인 습관"이 그대로 반영되는 문제가 있었음(이번주 새로 만든 습관이 지난주에도 빈 줄로 뜨거나,
  // 이번주 archive한 습관이 지난주에서도 사라짐). weekDates 범위 안에 하루라도 활성이었던 습관만 행으로
  // 표시하도록 변경 — 그 주 자체의 실제 상태를 반영(각 날짜 점의 _isHabitActiveOn과 동일 기준으로 통일).
  const activeHabits=_getHabitsActiveInRange(habits,weekDates[0],weekDates[weekDates.length-1]);
  if(!activeHabits.length){el.innerHTML='<div class="empty-msg">등록된 습관 없음</div>';return;}
  const colorMap={mint:'var(--pal-mint-rgb)',pink:'var(--pal-pink-rgb)',sky:'var(--pal-sky-rgb)',yellow:'var(--pal-yellow-rgb)',lavender:'var(--pal-lavender-rgb)',orange:'var(--pal-orange-rgb)',warmgray:'var(--pal-warmgray-rgb)',lime:'var(--pal-lime-rgb)'};
  let html=`<div class="habit-matrix">`;
  activeHabits.forEach(h=>{
    html+=`<div class="rowlbl">${escapeHtml(h.name)}</div>`;
    const c=colorMap[h.color]||'var(--pal-warmgray-rgb)';
    weekDates.forEach(dk=>{
      const isActive=_isHabitActiveOn(h,dk); // 아직 시작 전/이미 종료된 날짜는 비활성 칸으로 구분(본앱 월간그리드와 동일 원칙)
      const done=isActive&&checks.some(ch=>ch.habit_name===_habitCheckKeyOf(h)&&ch.date_key===dk);
      html+=`<div class="dot${isActive?'':' inactive'}" style="${done?`background:rgba(${c},1);`:''}"></div>`;
    });
  });
  html+='</div>';
  el.innerHTML=html;
}


// 이번주 사진 기록 — 요일(월~일) 7칸 그리드. 하루에 여러 장이면 최신 1장만 대표로, 사진 없는 요일은 빈 칸.
function renderWeekPhotos(rows,weekDates){
  const el=document.getElementById('week-photos');
  const byDate={};
  (rows||[]).forEach(m=>{
    const prev=byDate[m.date_key];
    if(!prev||(m.memo_time||'')>=(prev.memo_time||''))byDate[m.date_key]=m; // 같은 날짜 중 가장 늦은 시각(최신) 1장
  });
  const cells=weekDates.map((dk,i)=>({dk,dow:WC_DOW[i],m:byDate[dk]}));
  el.innerHTML=`<div class="wk-photo-grid">${cells.map(c=>{
    if(!c.m)return `<div class="wk-photo-cell wk-photo-cell-empty"><span class="wk-photo-cell-dow">${c.dow}</span></div>`;
    // 텍스트에 줄바꿈이 섞여 있으면 onclick 속성 문자열이 중간에 끊겨 SyntaxError(Unexpected EOF)가 나므로 함께 이스케이프.
    const txt=escapeHtml(c.m.text||'').replace(/'/g,"\\'").replace(/\r?\n/g,' ');
    const photoUrl=(c.m.photo_url||'').replace(/'/g,"\\'");
    return `<div class="wk-photo-cell" onclick="openPhotoViewerArchive('${photoUrl}','${txt}','${c.dk}','${c.m.memo_time||''}')"><div class="wk-photo-thumb-ph"><i class="ti ti-photo" aria-hidden="true"></i></div><img src="${c.m.photo_url}" alt="" loading="lazy" onload="this.classList.add('loaded');this.previousElementSibling.classList.add('hide');" onerror="this.previousElementSibling.classList.add('hide');"><span class="wk-photo-cell-dow">${c.dow}</span></div>`;
  }).join('')}</div>`;
}

// 하루한줄 — 절반너비 카드, 요일 전체를 세로 스크롤 리스트로. 초기 진입 시 오늘 요일이 보이는 위치로 스크롤.
// 바른바탕체 로딩 깜빡임(FOUT) 방지 — 폰트 로딩 완료를 기다린 뒤에야 텍스트를 채움
let _bareonbatangLoaded=false;
async function _ensureBareonbatangLoaded(){
  if(_bareonbatangLoaded)return;
  try{
    await document.fonts.load('400 40px HakgyoansimBareonbatangR');
    _bareonbatangLoaded=true;
  }catch(e){}
}

// 오늘탭 날짜 네비게이터 줄 — 당일 하루한줄만 형광펜 스타일로 표시(읽기전용, 없으면 빈 채로 숨김)
async function renderTodayOnelineHl(row){
  const el=document.getElementById('today-oneline-hl');
  if(!el)return;
  const text=row?(Array.isArray(row.lines)?(row.lines[0]||''):row.lines):'';
  if(!text||!text.trim()){el.textContent='';return;}
  await _ensureBareonbatangLoaded();
  el.textContent=text;
}

function renderWeekOneline(rows,weekDates){
  const el=document.getElementById('week-oneline-half');
  const byDate={};
  rows.forEach(r=>{
    const dk=r.note_key.replace('oneline:','');
    const text=Array.isArray(r.lines)?(r.lines[0]||''):r.lines;
    if(text&&text.trim())byDate[dk]=text;
  });
  const todayDk=dateKey(new Date());
  const entries=weekDates.map((dk,i)=>({dk,dow:WC_DOW[i],text:byDate[dk]||'',isToday:dk===todayDk}));
  el.innerHTML=entries.map(e=>`<div class="oneline-row${e.isToday?' oneline-row-today':''}" id="${e.isToday?'week-oneline-today':''}"><div class="oneline-dow">${e.dow}</div>${e.text?escapeHtml(e.text):'<span class="oneline-row-empty">기록 없음</span>'}</div>`).join('');
  const todayRow=document.getElementById('week-oneline-today');
  if(todayRow)todayRow.scrollIntoView({block:'center'});
}

// 주간 키워드 — 최근 2주(오늘 제외)에 남긴 메모+하루한줄 원문에서 자주 등장한 단어 상위 6개를 뽑아 워드클라우드로 표시.
// AI 요약이 아니라 순수 프론트엔드 빈도 집계라 매일 갱신해도 비용 부담이 없음(2026-08-26, 진단용 키워드_test.html로 검증 후 확정).
// 완벽한 형태소 분석이 아닌 규칙 기반 근사치 — "감 잡기용" 정도의 정확도를 목표로 함.
const WEEK_KW_STOPWORDS=new Set([
  '오늘','내일','어제','그리고','그런데','근데','너무','너무너무','정말','진짜','조금','약간','다시','이제','그냥','아직',
  '했다','했어','했음','한다','하다','해야','해서','하고','했는데','같다','같아','같음','있다','있어','있음',
  '없다','없어','없음','되다','됐다','됐어','것','거','수','때','것같다','이거','저거','그거','우리','나는',
  '내가','나도','그래서','하지만','그리고나서','좀','약간의','매우','아주','완전','진짜로','이렇게','저렇게',
  '그렇게','하는','하는데','한테','에서','으로','에게','까지','부터','이랑','랑','한','할','하며','했지만',
  '아침','오후','저녁','새벽','점심','밤','낮', // 매일 습관처럼 시간대로 문장을 시작해 키워드로서 의미 없음
  '이번주','지난주','다음주','이번달','지난달','다음달','오늘부터','요즘','최근', // 시간대와 같은 이유로 매번 습관적으로 붙는 기간 표현
  '많이','조금씩','살짝','잠깐','잠시','계속','자꾸','거의','늘','항상','가끔','종종','벌써','이미','아마',
  '일찍','한번','한번씩','다시한번','좀더','조금더', // 빈도부사/횟수표현 — 문장 어디에나 붙는 습관적 수식어
  '하루','하루씩','하루하루','매일','매번','주말','평일','요일','시간','분','초','시','일주일','한달','한주', // 시간 단위 표현 — 아침/오후 등과 같은 이유로 의미 없음
  '되게','엄청','완전히','확실히','일단','우선','제법','꽤','상당히', // 문장 어디에나 습관적으로 붙어 키워드로서 의미 없는 부사류
  '1월','2월','3월','4월','5월','6월','7월','8월','9월','10월','11월','12월', // 날짜 표현 — 하루/아침과 같은 이유로 의미 없음
  '월요일','화요일','수요일','목요일','금요일','토요일','일요일',
  '한시간','두시간','세시간','네시간','반나절','한나절', // "시간"은 이미 불용어지만 숫자와 붙은 형태는 별도 토큰이라 추가
  '열심히','쉬엄쉬엄','부지런히','천천히','느긋하게','성실히','꾸준히', // 태도/정도를 나타내는 습관적 부사 — 내용보다 형식적으로 자주 붙음
  '완료','진행중','시작','종료','예정','완성', // 콘텐츠/할일 상태를 나타내는 시스템성 용어 — 실제 내용보다 형식적 표현
  '어느정도' // "도"가 조사로 오인식돼 "어느정"으로 잘못 잘리던 문제 — 원본 형태를 조사 제거 전에 먼저 걸러 방지(2026-08-27)
]);
// 접속부사류 — 조사 제거 규칙보다 먼저 원본 형태로 걸러야 함. 예: "그래도"가 조사 "도"만 벗겨지면
// "그래"라는 의미 없는 조각이 남아버림(2026-08-26 실사용 데이터에서 발견, 순서를 먼저로 확정).
const WEEK_KW_CONJUNCTIONS=new Set([
  '그래도','그래서','그러니까','그러므로','그치만','그렇지만','그럼에도','그런데도','근데도',
  '하지만','그러나','따라서','또한','게다가','더군다나','아무튼','어쨌든','아무래도','어차피',
  '그러면','그럼','그리하여','그러다가','그러다','그렇다면','한편'
]);
const WEEK_KW_PARTICLE_SUFFIXES=[
  '으로부터','에서부터','까지도','하고는','한테서','이라는','라는','이라도','라도',
  '에서는','에게는','으로는','에는','에도','엔','에서','에게','으로','까지','부터','마저','조차','밖에',
  '이랑','랑','와','과','도','만','만큼','처럼','같이','보다',
  '이라','라','인데','였는데','했는데','한데',
  '을','를','이','가','은','는','의','에'
];
const WEEK_KW_VERB_ENDING_RE=/(했다|했어|했음|한다|하다가|하다|해서|하고|했는데|되다|됐다|됐어|있다|있어|없다|없어|같다|같아|같음|이다|였다|였음|였다가|해봤다|해봤어|해봄|해야지|해야겠다|해야겠어|한대|한대요|했네|했네요|하네|하네요|이네|이네요|다네|다네요|겠다|좋겠다|좋겠어|좋겠네|좋다|좋아|좋네)$/;
// 자주 쓰일 법한 일상 동사 어간(먹다/자다/보다/가다/오다 등)의 흔한 활용형 — "~고"류 연결어미는 "친구/학교"
// 같은 멀쩡한 명사까지 통째로 걸러버릴 위험이 있어 어미 패턴으로 일반화하지 않고, 실제로 자주 나올 법한
// 어간+어미 조합만 명시적으로 나열(2026-08-27, "먹고"가 안 걸러지던 문제 계기로 추가).
const WEEK_KW_COMMON_VERBS=['먹','자','보','가','오','하','쉬','걷','씻','마시','만나','듣','읽','쓰','놀','웃','울','타','사','팔','주','받','넣','빼','열','닫','켜','끄'];
const WEEK_KW_VERB_ENDINGS=['고','다가','었다','었어','었음','으니까','니까','면서','는데','고는','고서','아서','어서','았다','았어'];
const WEEK_KW_VERB_COMBOS=new Set();
WEEK_KW_COMMON_VERBS.forEach(stem=>WEEK_KW_VERB_ENDINGS.forEach(end=>WEEK_KW_VERB_COMBOS.add(stem+end)));
function _weekKwStripParticle(w){
  for(const suf of WEEK_KW_PARTICLE_SUFFIXES){
    // 조사를 떼고 남는 부분이 최소 1글자만 되면 됨(예: "잠이"→"잠"). 기존엔 +1을 잘못 걸어 2글자 이상만
    // 허용하는 바람에 "잠","밥","꿈" 같은 1글자 명사+조사가 안 벗겨지는 문제가 있었음(2026-08-27 수정).
    if(w.length>suf.length&&w.endsWith(suf))return w.slice(0,-suf.length);
  }
  return w;
}
function _weekKwTokenize(text){
  const words=(text||'')
    .replace(/[.,!?~^;:()\[\]"'‘’“”·…]/g,' ')
    .split(/\s+/)
    .map(w=>w.trim())
    .filter(w=>w.length>=2);
  return words.map(w=>{
    if(WEEK_KW_CONJUNCTIONS.has(w))return null; // 접속부사는 조사 제거 전에 원본 형태로 먼저 제외
    if(WEEK_KW_STOPWORDS.has(w))return null; // 불용어도 조사 제거 전에 원본 형태로 먼저 확인 — "어느정도"가 "도"만 떼여 "어느정"으로 남는 문제 방지
    if(WEEK_KW_VERB_ENDING_RE.test(w))return null; // 동사/형용사류 어미로 끝나면 명사 후보 아님
    if(WEEK_KW_VERB_COMBOS.has(w))return null; // "먹고/자고/보고"처럼 흔한 동사 어간+어미 조합 원본 형태로 매칭되는 경우
    const stripped=_weekKwStripParticle(w);
    if(WEEK_KW_VERB_COMBOS.has(stripped))return null; // 조사까지 떼고 나서야 동사 조합과 일치하는 경우(드묾) 대비
    return stripped;
  }).filter(Boolean)
    .filter(w=>w.length>=2)
    .filter(w=>!WEEK_KW_STOPWORDS.has(w))
    .filter(w=>!/^\d+$/.test(w));
}
// 워드클라우드처럼 불규칙하게 배치 — 완전 랜덤 좌표는 겹침 검사가 비싸고 실패율이 높아,
// 카드 영역을 단어 개수만큼 칸으로 나눈 뒤 각 칸 안에서만 무작위 오프셋을 주는 방식(카드형 배치가 자연스럽게 불규칙해 보임).
// 빈도 1위일수록 글자 크기를 크게, 팔레트 색상을 순환시켜 단조롭지 않게 함.
const WEEK_KW_COLORS=['var(--pal-pink-text)','var(--pal-orange-text)','var(--pal-mint-text)','var(--pal-sky-text)','var(--pal-lavender-text)'];
// renderWeekKeywords(주간탭 "주간 키워드" 카드용)는 2026-09-04 주간탭 정리로 제거됨.
// 아래 토크나이저·색상 상수는 연간탭 renderYrKeywordCloud("올해의 키워드")가 그대로 재사용하므로 유지.

// 이번 주 독서 — 이이코토 본앱 rd-top-*/rd-progress-* 스타일 그대로 이식(2026-08-26).
// ── 독서 관련 카드(week-reading/week-reading-activity) 공용 헬퍼 (2026-09-13 중복 통합) ──
// content_daily_log가 책/드라마/영화 테이블을 공유하면서(2026-09-11) "책 로그만 걸러내기"와
// "이번 범위 내 완독 도서 판별"이 renderWeekReading/renderWeekReadingActivity 양쪽에 각각
// 토씨 하나 안 틀리고 중복 구현돼 있던 것을 여기로 모음 — 이후 조건이 바뀌어도 한 곳만 고치면 됨.
function _bookCidSetOf(contents){
  return new Set((contents||[]).filter(c=>c.content_cat==='book').map(c=>c.client_id));
}
function _bookFinishedInRange(contents,startDk,endDk){
  return (contents||[]).filter(c=>c.content_cat==='book'&&_isContentFinished(c)&&c.end_date&&c.end_date>=startDk&&c.end_date<=endDk);
}
// 현재 읽고 있는 책의 표지+진행률 바(무지개 구슬 포함)와, content_daily_log 기준 연속 독서일(스트릭)을 함께 보여줌.
// 스트릭 계산은 본앱 getReadingStreak()과 동일한 로직(어제부터 거슬러 올라가며 기록이 끊기는 지점까지 카운트)을
// content_daily_log(서버 기준 실제 독서 로그, 2026-09-11 reading_daily_log에서 통합) 데이터로 재구현.
function _readingStreakOf(logRows){
  const dates=new Set((logRows||[]).map(r=>r.date_key));
  let streak=0;
  const cur=new Date();
  for(let i=0;i<dates.size+1;i++){
    const dk=dateKey(cur);
    if(dates.has(dk)){streak++;cur.setDate(cur.getDate()-1);}
    else break;
  }
  return streak;
}
function renderWeekReading(contents,book,streakLogRows,startDk,endDk){
  const el=document.getElementById('week-reading');
  if(!el)return;
  // 이번 주 완독한 책 — contents(content_cat='book')에서 done/stopped이고 종료일이 이번 주 범위인 것.
  // 2026-08-29 통합 이후 book(진행중 1권)도 이 contents 배열에서 파생되므로 완독작 판별도 동일 배열로 처리.
  const doneThisWeek=_bookFinishedInRange(contents,startDk,endDk)[0];

  if(!book&&!doneThisWeek){
    el.innerHTML=`<div class="week-reading-inner"><div class="week-reading-title" style="color:var(--tm);">지금 읽는 책이 없어요</div></div>`;
    return;
  }

  let pct=0;
  if(book){
    // 2026-08-29 통합: book은 이제 contents 로우(unit_label/current_unit/total_unit)
    if(book.unit_label==='percent')pct=book.current_unit||0;
    else if(book.total_unit)pct=Math.min(100,Math.round((book.current_unit/book.total_unit)*100));
  }
  // 2026-09-13 버그수정: content_daily_log는 책/드라마/영화가 테이블을 공유하므로(2026-09-11 통합),
  // streakLogRows에 책이 아닌 콘텐츠(드라마 등) 기록도 섞여 있으면 그날 책을 안 읽었어도 스트릭에
  // 잘못 포함됨(골드 선셋(드라마)만 본 날이 독서 연속일수에 끼어든 사례). book cid로 한정한 뒤 스트릭 계산.
  const bookCidSet=_bookCidSetOf(contents);
  const streak=_readingStreakOf((streakLogRows||[]).filter(r=>bookCidSet.has(r.content_cid)));
  const streakText=streak>0?`연속 <b>${streak}일째</b> 읽고 있어요`:'오늘부터 다시 시작해볼까요?';

  const bookCoverHtml=(b,badge)=>{
    const cover=b.poster
      ?`<img class="week-reading-cover" src="${b.poster}" alt="">`
      :`<div class="week-reading-cover-empty"></div>`;
    return `<div class="week-reading-cover-wrap">${cover}${badge?`<span class="week-reading-badge${badge==='완독'?' done':''}">${badge}</span>`:''}</div>`;
  };

  // 진행중+완독 두 권이 함께 있는 주 — 표지 두 개를 나란히, 완독 쪽엔 배지만(그래프 없음). 진행률 그래프는 진행중 책 기준으로만 아래에 표시.
  if(book&&doneThisWeek){
    el.innerHTML=`<div class="week-reading-inner">
      <div class="week-reading-main week-reading-main-dual">
        ${bookCoverHtml(doneThisWeek,'완독')}
        ${bookCoverHtml(book,'진행중')}
        <div class="week-reading-info">
          <div class="week-reading-title">${escapeHtml(book.title||'')}</div>
          <div class="week-reading-author">${escapeHtml(book.author||'')}</div>
        </div>
        <div class="week-reading-pct-num">${pct}%</div>
      </div>
      <div class="week-reading-progress-bar">
        <div class="week-reading-progress-track"><div class="week-reading-progress-fill" style="width:${pct}%;"></div></div>
        <div class="week-reading-progress-bead" style="left:${pct}%;"></div>
      </div>
      <div class="week-reading-streak">${streakText}</div>
    </div>`;
    return;
  }

  // 완독 직후라 진행중인 책이 아직 없는 경우 — 완독 책만 배지로 보여주고, 그래프 대신 축하 문구로 대체.
  if(!book&&doneThisWeek){
    el.innerHTML=`<div class="week-reading-inner">
      <div class="week-reading-main">
        ${bookCoverHtml(doneThisWeek,'완독')}
        <div class="week-reading-info">
          <div class="week-reading-title">${escapeHtml(doneThisWeek.title||'')}</div>
          <div class="week-reading-author">${escapeHtml(doneThisWeek.author||'')}</div>
        </div>
      </div>
      <div class="week-reading-streak">이번 주 한 권 완독했어요 🎉</div>
    </div>`;
    return;
  }

  // 진행중인 책만 있는 일반적인 경우
  el.innerHTML=`<div class="week-reading-inner">
    <div class="week-reading-main">
      ${bookCoverHtml(book,null)}
      <div class="week-reading-info">
        <div class="week-reading-title">${escapeHtml(book.title||'')}</div>
        <div class="week-reading-author">${escapeHtml(book.author||'')}</div>
      </div>
      <div class="week-reading-pct-num">${pct}%</div>
    </div>
    <div class="week-reading-progress-bar">
      <div class="week-reading-progress-track"><div class="week-reading-progress-fill" style="width:${pct}%;"></div></div>
      <div class="week-reading-progress-bead" style="left:${pct}%;"></div>
    </div>
    <div class="week-reading-streak">${streakText}</div>
  </div>`;
}

// 이번 주 독서 활동(탭 전환용) — "지금 읽는 책 1권" 스냅샷과 달리, 이번 주에 실제 기록이 있었던
// 주간 독서 활동 배너(week-reading-activity) — 책별 진행 기록 + 하단 요약(독서시간/독서일 2줄).
// 2026-09-13 전면 재구성. 이전 구조의 문제:
//  1) content_daily_log는 책/드라마/영화가 테이블을 공유하는데(2026-09-11 통합), 이 카드로 넘어오는
//     로그가 날짜범위로만 걸러져 있어 책이 아닌 콘텐츠 로그가 섞여 들어옴(골드 선셋(드라마) 사례) —
//     진행률이 null로 남아 "+null%"인 빈 줄이 뜨고, 독서시간(합산초)에도 드라마 시청시간이 얹혔었음.
//  2) 하단 "진행량"이 서로 다른 책의 진행률(%)을 단순 합산한 값이라(예: 41%+49%=90%) 의미가 불분명했음.
// 수정: ① _wraBookLogsOf에서 book인 cid의 로그만 걸러 이후 모든 계산의 유일한 소스로 삼음(재발 방지),
// ② 하단 요약에서 진행량을 제거하고 독서시간/독서일 2줄만 표시, ③ 책별 목록은 unit_label 그대로
// 페이지면 p, percent면 %로 표기(서로 다른 단위를 %로 뭉뚱그려 합산하지 않음 — 리스트/하단 모두 동일 원칙).
function _wraBookLogsOf(logRows,bookCidSet){
  return (logRows||[]).filter(r=>bookCidSet.has(r.content_cid));
}
// 책별 이번 범위 내 기록 합산 — 단위(pages/percent)별로 표기 텍스트만 만들고, 서로 다른 단위끼리는
// 절대 합산하지 않는다(위 설계 원칙 ③).
function _wraBookRowsOf(bookLogRows,booksByCid){
  const byBook={};
  bookLogRows.forEach(r=>{
    if(!byBook[r.content_cid])byBook[r.content_cid]=[];
    byBook[r.content_cid].push(r);
  });
  return Object.keys(byBook).map(cid=>{
    const logs=byBook[cid];
    const book=booksByCid[cid]||{};
    const amountSum=logs.reduce((s,r)=>s+(r.amount_read||0),0);
    let deltaText=null; // 표시용 텍스트("+41%" 또는 "+73p") — 단위 그대로, 절대 서로 변환/합산하지 않음
    if(book.unit_label==='percent'){
      deltaText=`+${amountSum}%`;
    }else if(book.unit_label==='pages'){
      deltaText=`+${amountSum}p`;
    }
    return {cid,title:book.title||'',deltaText};
  });
}
function toggleWeekReadingView(){
  const a=document.getElementById('week-reading'),b=document.getElementById('week-reading-activity'),txt=document.getElementById('week-reading-title-text');
  if(!a||!b)return;
  const showActivity=a.style.display!=='none';
  a.style.display=showActivity?'none':'';
  b.style.display=showActivity?'':'none';
  if(txt)txt.textContent=showActivity?'이번 주 활동':'이번 주 독서';
}
function renderWeekReadingActivity(logsThis,logsLast,booksAll,contents,startDk,endDk,lastStartDk,lastEndDk){
  const el=document.getElementById('week-reading-activity');
  if(!el)return;
  const booksByCid={};
  // 2026-08-29 통합: book은 이제 contents 로우이므로 client_id가 곧 cid
  (booksAll||[]).forEach(b=>{booksByCid[b.client_id]=b;});
  const bookCidSet=_bookCidSetOf(booksAll);

  const bookLogsThis=_wraBookLogsOf(logsThis,bookCidSet);
  const bookLogsLast=_wraBookLogsOf(logsLast,bookCidSet);
  const rows=_wraBookRowsOf(bookLogsThis,booksByCid);

  const activeDays=new Set(bookLogsThis.map(r=>r.date_key)).size;
  const activeDaysLast=new Set(bookLogsLast.map(r=>r.date_key)).size;
  const totalSeconds=bookLogsThis.reduce((s,r)=>s+(r.seconds||0),0);
  const totalSecondsLast=bookLogsLast.reduce((s,r)=>s+(r.seconds||0),0);

  const doneThis=_bookFinishedInRange(contents,startDk,endDk);
  // 2026-08-29 통합 이후 content_cid(content_daily_log, 구 book_cid/reading_daily_log)와 contents.client_id가 동일한 ID 체계이므로
  // cid로 직접 매칭 가능 — 예전 title 매칭 우회(동명이서 오매칭 리스크 있었음)를 제거.
  const doneCidSet=new Set(doneThis.map(c=>c.client_id));

  const rowsHtml=rows.length?rows.map(r=>{
    const isDone=doneCidSet.has(r.cid);
    const badge=isDone?`<span class="wra-row-badge">완독</span>`:'';
    if(r.deltaText==null)return `<div class="wra-row"><span class="wra-row-title">${escapeHtml(r.title)}</span>${badge}<span class="wra-row-flag">기록됨</span></div>`;
    return `<div class="wra-row"><span class="wra-row-title">${escapeHtml(r.title)}</span>${badge}<span class="wra-row-delta">${r.deltaText}</span></div>`;
  }).join(''):'';
  // 진행 로그가 아예 없이 완독만 된 책(예: 지난주 전에 다 읽고 이번 주에 상태만 done으로 바뀐 경우) 별도 표기
  const doneOnlyHtml=doneThis.filter(c=>!rows.some(r=>r.cid===c.client_id)).map(c=>`<div class="wra-row"><span class="wra-row-title">${escapeHtml(c.title||'')}</span><span class="wra-row-badge">완독</span></div>`).join('');
  const bodyHtml=(rowsHtml+doneOnlyHtml)||`<div class="wra-empty">이번 주엔 독서 기록이 없어요</div>`;

  const deltaDays=activeDays-activeDaysLast;
  const deltaSeconds=totalSeconds-totalSecondsLast;
  const deltaHtml=(d,suffix='')=>d>0?`<span class="wra-stat-delta up">+${d}${suffix}</span>`:d<0?`<span class="wra-stat-delta down">${d}${suffix}</span>`:`<span class="wra-stat-delta flat">-</span>`;
  const fmtHM=(sec)=>{const h=Math.floor(sec/3600),m=Math.round((sec%3600)/60);return h>0?`${h}시간${m>0?' '+m+'분':''}`:`${m}분`;};
  const deltaMinHtml=(dSec)=>{const dm=Math.round(dSec/60);return deltaHtml(dm,'분');};

  el.innerHTML=`<div class="week-reading-inner">
    <div class="wra-list">${bodyHtml}</div>
    <div class="wra-summary wra-summary-2col">
      <div class="wra-stat"><div class="wra-stat-num">${fmtHM(totalSeconds)}</div><div class="wra-stat-lbl">독서시간</div>${deltaMinHtml(deltaSeconds)}</div>
      <div class="wra-stat"><div class="wra-stat-num">${activeDays}</div><div class="wra-stat-lbl">독서일</div>${deltaHtml(deltaDays)}</div>
    </div>
  </div>`;
}

// ══════════════════════════════════════════════════════════
// 월간탭
// ══════════════════════════════════════════════════════════
let _monthCalDate=new Date();
async function loadMonthTab(){
  _monthCalDate=new Date(_selectedDate);
  const y=_monthCalDate.getFullYear(),mo=_monthCalDate.getMonth();
  document.getElementById('month-title').textContent=`${y}년 ${mo+1}월`;
  const mk=monthKeyOf(_monthCalDate);
  const prevMk=monthKeyOf(new Date(y,mo-1,1));
  _wcalDate=new Date(_monthCalDate);

  // 감상달력/콘텐츠모아보기/콘텐츠타임라인 세 배너가 공통으로 쓰는 당월·전월 contents,
  // 습관모아보기/월통계바가 공통으로 쓰는 습관목록+체크기록을 각각 한 번만 조회해서 공유
  // — 예전엔 각 함수가 자기 몫만큼 동일한 쿼리를 따로 날려 중복 요청했음.
  const [goalRows,curContents,prevContents,habitsList,habitChecksMonth,mMealRows,mExRows,bodyRecs]=await Promise.all([
    supaFetch(`goal_notes?note_key=eq.${encodeURIComponent('mgoal:'+mk)}`),
    supaFetch(`contents?month_key=eq.${mk}`),
    supaFetch(`contents?month_key=eq.${prevMk}`),
    supaFetch(`habits?order=sort_order.asc`),
    supaFetch(`habit_checks?date_key=gte.${mk}-01&date_key=lte.${mk}-31`),
    supaFetch(`meal_entries?date_key=gte.${prevMk}-01&date_key=lte.${mk}-31&select=date_key,menu,eating_out,alcohol`),
    supaFetch(`${WL_EXERCISE_SELECT}&date_key=gte.${prevMk}-01&date_key=lte.${mk}-31`),
    supaFetch(`body_records?order=date_key.asc&select=date_key,fat_pct,muscle`)
  ]);
  const mb=_bodyInRange(bodyRecs,mk+'-01',mk+'-31');
  renderMonthWellnessCard(_wellnessFlowOf(mMealRows,mExRows,mk+'-01',mk+'-31'),_wellnessFlowOf(mMealRows,mExRows,prevMk+'-01',prevMk+'-31'),mb.body,mb.bodyPrev,mb.lastBody);
  const contentsData={cur:curContents||[],prev:prevContents||[]};
  const habitsData={habits:habitsList||[],checks:habitChecksMonth||[]};
  renderMonthGoals(goalRows&&goalRows[0]);

  // 서로 의존관계 없는 배너 렌더는 병렬로 처리
  await Promise.all([
    renderMonthTimetable(y,mo,contentsData),
    renderMonthHabits(y,mo,habitsData),
    renderMonthStatBar(y,mo,habitsData),
    renderMonthQuotes(y,mo),
    renderMonthContentGrid(y,mo,contentsData),
    renderWatchCal(contentsData),
    _cgridMode==='timeline'?renderContentNoteTimeline(contentsData):Promise.resolve()
  ]);
  // 감상 달력(wcal-card) 렌더가 끝나 실제 높이가 확정된 직후 한 번 더 동기화 —
  // ResizeObserver도 이후 변화를 계속 잡아주지만, 최초 렌더 프레임에서 한 박자 밀리는 걸 방지.
  syncCgridHeightToWcal();
}

function renderMonthGoals(row){
  const el=document.getElementById('month-goals');
  const lines=(row&&Array.isArray(row.lines))?row.lines.filter(l=>l&&l.trim()):[];
  if(!lines.length){el.innerHTML='<div class="empty-msg">등록된 목표가 없어요</div>';return;}
  el.innerHTML=lines.map(l=>`<div class="mgoal-row"><span>${escapeHtml(l)}</span></div>`).join('');
}

// ── 콘텐츠 타임라인 — 전체 폭 한줄(%기반), 스와이프 불필요하게 31일치를 카드 폭에 맞춰 표시 ──
// 콘텐츠 완결 여부 판정(done 또는 stopped) — 6곳에 흩어져 있던 동일 조건을 통합(2026-08-31).
// 음악은 이 판정 대상이 아님(진행/완결 개념 자체가 없음, 항상 등록일만 사용).
function _isContentFinished(c){return c.status==='done'||c.status==='stopped';}
function isContentCarryOverTablet(c,mk){
  if(c.content_cat==='music')return false;
  if(c.status==='watching')return true;
  if(_isContentFinished(c)&&c.end_date&&c.end_date.slice(0,7)>=mk)return true;
  return false;
}
function isContentEndedInMonthTablet(c,targetMk){
  return (c.end_date||c.start_date||'').slice(0,7)===targetMk;
}
// 본앱 computeContentMonthlyList와 동일 규칙: 완결은 종료월에 한 번, 진행중은 오늘이 속한 달에서만 노출
// ── 콘텐츠 아카이브(그리드형) ──
let _cgridFilter='all';
let _cgridStatusFilter='all'; // 'all'|'watching'|'done' — 카테고리 필터와 별개 축, AND로 함께 적용
let _cgridContents=[]; // 현재 달(또는 연간) 콘텐츠 원본 캐시(필터 전환 시 재조회 없이 재사용)
let _cgridYearMode=false;
// 카테고리 필터 칩도 상태필터와 동일한 순환 배지 방식 — 탭할 때마다 전체→도서→드라마→영화→음악→전체 순환.
const CGRID_CAT_CYCLE=['all','book','drama','movie','music'];
const CGRID_CAT_META={
  all:{label:'전체',icon:'ti-stack-2'},
  book:{label:'도서',icon:'ti-book'},
  drama:{label:'드라마',icon:'ti-device-tv'},
  movie:{label:'영화',icon:'ti-movie'},
  music:{label:'음악',icon:'ti-music'}
};
function cycleCgridFilter(){
  const idx=CGRID_CAT_CYCLE.indexOf(_cgridFilter);
  _cgridFilter=CGRID_CAT_CYCLE[(idx+1)%CGRID_CAT_CYCLE.length];
  _updateCgridFilterChipUI();
  _renderCgridFromCache();
}
function _updateCgridFilterChipUI(){
  const el=document.getElementById('cgrid-cat-chip');if(!el)return;
  const meta=CGRID_CAT_META[_cgridFilter];
  el.className=`cgrid-status-chip cat-${_cgridFilter}`;
  el.innerHTML=`<i class="ti ${meta.icon}" aria-hidden="true"></i>${_cgridFilter==='all'?'':meta.label}`;
}
// 상태필터 칩 하나를 탭할 때마다 전체→진행중→완결→전체 순환. 칩 자체가 현재 상태를 표시(라벨+색)하는 토글 배지.
const CGRID_STATUS_CYCLE=['all','watching','done'];
const CGRID_STATUS_META={all:{label:'전체',icon:'ti-apps'},watching:{label:'진행중',icon:'ti-player-play'},done:{label:'완결',icon:'ti-check'}};
function cycleCgridStatusFilter(){
  const idx=CGRID_STATUS_CYCLE.indexOf(_cgridStatusFilter);
  _cgridStatusFilter=CGRID_STATUS_CYCLE[(idx+1)%CGRID_STATUS_CYCLE.length];
  _updateCgridStatusChipUI();
  _renderCgridFromCache();
}
function _updateCgridStatusChipUI(){
  const el=document.getElementById('cgrid-status-chip');if(!el)return;
  const meta=CGRID_STATUS_META[_cgridStatusFilter];
  el.className=`cgrid-status-chip status-${_cgridStatusFilter}`;
  el.innerHTML=`<i class="ti ${meta.icon}" aria-hidden="true"></i>${_cgridStatusFilter==='all'?'':meta.label}`;
}
// 제목 옆 "연간모아보기" 토글 — 켜면 그 순간 보고 있던 연도 전체를, 끄면 다시 이번 월로 복귀
async function toggleCgridYearMode(){
  _cgridYearMode=!_cgridYearMode;
  document.getElementById('cgrid-year-toggle').classList.toggle('on',_cgridYearMode);
  if(_cgridYearMode){
    await _loadCgridYearly(_monthCalDate.getFullYear());
  }else{
    await renderMonthContentGrid(_monthCalDate.getFullYear(),_monthCalDate.getMonth());
  }
}
async function _loadCgridYearly(y){
  const rows=await supaFetch(`contents?month_key=like.${y}-*`);
  const belongsHere=c=>{
    if(_isContentFinished(c))return true;
    return c.status==='watching'&&y===new Date().getFullYear();
  };
  // 정렬 기준: last_activity_at(스톱워치 최근 활동, 2026-09-11 본앱과 동일 기준 통일) 우선, 없으면 created로 폴백.
  _cgridContents=(rows||[]).filter(belongsHere).sort((a,b)=>(b.last_activity_at||b.created||0)-(a.last_activity_at||a.created||0));
  await _loadCgridLogsFor(_cgridContents,rows||[]);
  _cgridFilter='all';
  _cgridStatusFilter='all';
  _updateCgridFilterChipUI();
  _updateCgridStatusChipUI();
  _renderCgridFromCache();
}
async function renderMonthContentGrid(y,mo,contentsData){
  const mk=`${y}-${pad(mo+1)}`;
  const prevMk=monthKeyOf(new Date(y,mo-1,1));
  const isSameMonth=mk===monthKeyOf(new Date());
  _cgridFilter='all';
  _cgridStatusFilter='all';
  _cgridYearMode=false;
  const yearToggleEl=document.getElementById('cgrid-year-toggle');
  if(yearToggleEl)yearToggleEl.classList.remove('on');
  _updateCgridFilterChipUI();
  _updateCgridStatusChipUI();
  const curRows=contentsData?contentsData.cur:await supaFetch(`contents?month_key=eq.${mk}`);
  const prevRows=contentsData?contentsData.prev:await supaFetch(`contents?month_key=eq.${prevMk}`);
  const belongsHere=c=>{
    if(_isContentFinished(c))return isContentEndedInMonthTablet(c,mk);
    return c.status==='watching'&&isSameMonth;
  };
  _cgridContents=[...(curRows||[]).filter(belongsHere),...(prevRows||[]).filter(belongsHere)]
    .sort((a,b)=>(b.last_activity_at||b.created||0)-(a.last_activity_at||a.created||0));
  // 2026-09-12: 리듬블록 cid 매칭용 contentsByCid는 화면 카드 필터링(belongsHere) 이전의 원본 전체를 써야 함 —
  // belongsHere로 걸러진 목록만 넘기면, 지난달 등록돼 아직 진행중인 콘텐츠가 이번 달 카드 목록엔 없어서
  // 그 콘텐츠의 리듬블록 content_cid가 매칭 실패하고 시간이 아예 안 뜨는 버그가 있었음(골드 선셋 사례).
  await _loadCgridLogsFor(_cgridContents,[...(curRows||[]),...(prevRows||[])]);
  _renderCgridFromCache();
}
// 콘텐츠 모아보기 상세(Timeline)에 감상로그(그날 진행률·시간)를 코멘트와 함께 병합해 보여주기 위한 캐시.
// 실제 조회/병합은 공용 헬퍼 _loadContentLogsAndSessions('cid' 모드)가 담당(2026-09-12 통합).
let _cgridLogsByCid={};
// 감상 세션(시작~끝 시각) 캐시 — "{cid}|{dk}" 키. 진행률 로그와 별개 소스(rhythm_blocks)라 별도 캐시로 관리.
let _cgridSessionsByCidDk={};
async function _loadCgridLogsFor(contents,cidSource){
  // cid 매칭은 화면 필터링 이전의 원본(cidSource, 없으면 contents로 폴백)을 사용 — belongsHere로 걸러진
  // contents만 쓰면 지난달 등록돼 진행중인 콘텐츠가 매칭 실패하는 문제가 있었음(2026-09-12 수정).
  const {logsByCid,sessByDkCid}=await _loadContentLogsAndSessions(contents,'cid',null,null,cidSource||contents);
  _cgridLogsByCid=logsByCid;
  _cgridSessionsByCidDk={};
  Object.keys(sessByDkCid).forEach(key=>{
    const [dk,cid]=key.split('|');
    _cgridSessionsByCidDk[cid+'|'+dk]=sessByDkCid[key];
  });
}
// 카테고리+상태 필터를 함께 적용 — _renderCgridFromCache/toggleCgridDetail에서 공용
function _cgridFilteredList(){
  let list=_cgridFilter==='all'?_cgridContents:_cgridContents.filter(c=>c.content_cat===_cgridFilter);
  if(_cgridStatusFilter==='watching')list=list.filter(c=>c.status==='watching');
  else if(_cgridStatusFilter==='done')list=list.filter(c=>_isContentFinished(c));
  return list;
}
function _renderCgridFromCache(){
  const el=document.getElementById('month-content-grid');
  if(!el)return;
  const list=_cgridFilteredList();
  _cgridActiveId=null;
  if(!list.length){el.innerHTML='<div class="empty-msg">이 달엔 해당하는 콘텐츠가 없어요</div>';return;}
  el.innerHTML=`<div class="cgrid-grid" id="cgrid-grid-inner">${_cgridRowsHtml(list)}</div>`;
}
// 3개씩 행 단위로 렌더 — 펼침 영역을 그 행 바로 뒤에 3칸 전체폭으로 삽입하기 위해 행 경계를 알아야 함
function _cgridRowsHtml(list){
  let html='';
  for(let i=0;i<list.length;i+=3){
    const row=list.slice(i,i+3);
    html+=row.map(c=>_cgridItemHtml(c)).join('');
    const activeInRow=row.find(c=>c.id===_cgridActiveId);
    html+=`<div class="cgrid-detail-row-wrap${activeInRow?' on':''}" id="cgrid-detail-wrap-${i}">${activeInRow?_cgridDetailHtml(activeInRow):''}</div>`;
  }
  return html;
}
let _cgridActiveId=null;
function _cgridPeriodLabel(c){
  const s=c.start_date,e=c.end_date;
  if(s&&e&&s!==e)return `${s.slice(5).replace('-','.')}~${e.slice(5).replace('-','.')}`;
  return (e||s||'').slice(5).replace('-','.');
}
// 본앱 _cmrDetailBodyHtml과 동일한 구조 — 진행률 바, 완결 총평(Comment), 감상 메모(Timeline)를 함께 표시.
// (본앱의 "시청 시작" 스톱워치 버튼은 태블릿 상세뷰 성격상 제외.)
// 감상 요약 한 줄 포맷 — 본앱 formatWatchSummary와 동일 규칙(snake_case 필드만 다름, 서버 원본 그대로 사용).
function formatWatchSummaryTablet(c){
  if(!c||!c.watched_days_count)return null; // 데이터 없으면 표시 안 함(리듬 기록 없이 등록/완결된 경우 등)
  const h=Math.floor((c.watched_seconds||0)/3600),m=Math.floor(((c.watched_seconds||0)%3600)/60);
  const timeStr=h>0?`${h}시간 ${m}분`:`${m}분`;
  return `${c.watch_span_days||c.watched_days_count}일 중 ${c.watched_days_count}일 감상 · 총 ${timeStr}`;
}
function _cgridDetailHtml(c){
  const period=_cgridPeriodLabel(c);
  const stars=c.stars>0?`<span class="cgrid-detail-stars">${renderStarDisplayHtml(c.stars)}</span>`:'';
  const isMusic=c.content_cat==='music';
  // 재생 — 음악만, music_url이 등록돼 있을 때만. 본앱 _cmrDetailBodyHtml의 musicPlayBtnHtml과 동일 로직/스타일.
  const musicPlayBtnHtml=isMusic&&c.music_url?`<span class="pl-item-play music-play-btn" style="background:rgba(160,105,180,.18);border:1px solid rgba(160,105,180,.45);" onclick="event.stopPropagation();window.location.href='${c.music_url.replace(/'/g,"\\'")}'"><i class="ti ti-player-play-filled" style="color:rgba(160,105,180,1);" aria-hidden="true"></i></span>`:'';
  // 음악 상세 헤더는 좌측 가수명 / 우측 날짜+재생버튼 구조(요청 반영, 2026-08-27). 그 외 카테고리는 기존 날짜+별점 구조 유지.
  const artistDetailHtml=isMusic&&c.author?`<span class="cgrid-detail-artist">${escapeHtml(c.author)}</span>`:'';
  const dateWithPlayHtml=`<span class="cgrid-detail-date-play">${period?`<span class="cgrid-detail-row-date"><i class="ti ti-calendar" style="font-size:12px;" aria-hidden="true"></i>${period}</span>`:''}${musicPlayBtnHtml}</span>`;
  const topRow=isMusic
    ?((artistDetailHtml||period||musicPlayBtnHtml)?`<div class="cgrid-detail-row">${artistDetailHtml||'<span></span>'}${dateWithPlayHtml}</div>`:'')
    :((period||stars)?`<div class="cgrid-detail-row"><span class="cgrid-detail-row-date">${period?`<i class="ti ti-calendar" style="font-size:12px;" aria-hidden="true"></i>${period}`:''}</span>${stars}</div>`:'');
  // 음악 — 앨범명/발매연도, 가수명 아래 별도 줄로 표시.
  const musicMetaHtml=isMusic&&(c.album||c.release_year)?`<div class="cgrid-detail-music-meta">${escapeHtml(c.album||'')}${c.album&&c.release_year?' · ':''}${c.release_year||''}</div>`:'';
  // 진행률 바 — 드라마/영화 모두 진행중(watching)일 때만 표시. 완결 시엔 회차/러닝타임을 끝까지
  // 갱신했다는 보장이 없어(특히 영화는 애초에 회차 개념이 없어 current_unit이 항상 0으로 남음) 완결
  // 콘텐츠에 0%로 잘못 노출되는 문제가 있었음 — 독서와 동일 기준으로 통일(2026-08-27).
  let progressHtml='';
  if((c.content_cat==='drama'||c.content_cat==='movie')&&c.status==='watching'&&c.total_unit){
    const cur=Math.min(c.current_unit||0,c.total_unit);
    const pct=Math.round((cur/c.total_unit)*100);
    const unitLabel=c.content_cat==='drama'?'화':'분';
    progressHtml=`<div class="cgrid-progress-bar">
      <div class="cgrid-progress-track"><div class="cgrid-progress-fill" style="width:${pct}%;"></div></div>
      <div class="cgrid-progress-label">${cur}/${c.total_unit}${unitLabel}</div>
    </div>`;
  }else if(c.content_cat==='book'&&c.status==='watching'){
    // 2026-08-29 통합: 책 진행률도 이제 c 자체(total_unit/current_unit/unit_label)에 있음 — drama/movie와 동일 패턴.
    if(c.unit_label==='percent'&&c.current_unit!=null){
      const pct=Math.round(Math.min(c.current_unit||0,100));
      progressHtml=`<div class="cgrid-progress-bar">
        <div class="cgrid-progress-track"><div class="cgrid-progress-fill" style="width:${pct}%;"></div></div>
        <div class="cgrid-progress-label">${pct}%</div>
      </div>`;
    }else if(c.unit_label==='pages'&&c.total_unit){
      const cur=Math.min(c.current_unit||0,c.total_unit);
      const pct=Math.round((cur/c.total_unit)*100);
      progressHtml=`<div class="cgrid-progress-bar">
        <div class="cgrid-progress-track"><div class="cgrid-progress-fill" style="width:${pct}%;"></div></div>
        <div class="cgrid-progress-label">${cur}/${c.total_unit}쪽</div>
      </div>`;
    }
  }
  // 감상 요약(본앱에서 완결 확정 시점에 계산해 저장한 스냅샷) — 값 없으면 표시 안 함(2026-09-26, 본앱과 동일).
  const watchSummary=formatWatchSummaryTablet(c);
  const watchSummaryHtml=watchSummary?`<div class="cgrid-watch-summary"><i class="ti ti-clock" aria-hidden="true"></i> ${escapeHtml(watchSummary)}</div>`:'';
  const finalHtml=c.review?`<div class="cgrid-detail-final"><span class="cgrid-detail-final-lbl">Comment :</span> ${escapeHtml(c.review)}</div>`:'';
  // 2026-09-12: 진행률(content_daily_log)과 감상세션 시각(rhythm_blocks)을 같은 날짜(dk) 기준으로 병합해 표시.
  // 시간 표시는 본앱 renderWatchCalDetail과 동일 규칙(HH:MM-HH:MM, ... (총 N분)) — 드라마/영화/책 공통.
  // 같은 날 로그와 코멘트가 모두 있으면 로그(진행률) 줄이 위, 코멘트가 아래로 오도록 한 항목에 합쳐서 표시.
  const notesByDk={};
  (c.notes||[]).forEach(n=>{if(n.dk)notesByDk[n.dk]=n;});
  const logsByDk={};
  (_cgridLogsByCid[c.client_id]||[]).forEach(r=>{logsByDk[r.date_key]=r;});
  const sessDks=Object.keys(_cgridSessionsByCidDk).filter(k=>k.startsWith(c.client_id+'|')).map(k=>k.split('|')[1]);
  const allDks=[...new Set([...Object.keys(notesByDk),...Object.keys(logsByDk),...sessDks])].sort((a,b)=>b.localeCompare(a));
  const tlUnitLabel=c.content_cat==='drama'?'화':(c.content_cat==='movie'?'분':'p');
  const notesHtml=allDks.length?`<div class="cgrid-detail-notes${c.review?' with-final':''}">
    <div class="cgrid-detail-notes-lbl">Timeline</div>
    <div class="cgrid-detail-notes-tl">
      ${allDks.map(dk=>{
        const dispDate=parseInt(dk.slice(5,7),10)+'/'+parseInt(dk.slice(8,10),10);
        const r=logsByDk[dk];
        const n=notesByDk[dk];
        const sess=_cgridSessionsByCidDk[c.client_id+'|'+dk];
        let logLine='';
        if(r&&c.content_cat!=='drama'){ // 드라마는 회차 진행률 표기 생략(시간만 표시) — 요청 반영, 2026-09-12
          const progText=r.unit==='percent'?`${r.percent_after!=null?r.percent_after:0}%`:(r.unit_after!=null?`${r.unit_after}${tlUnitLabel}`:'');
          const amountText=r.amount_read>0?(r.unit==='percent'?`+${r.amount_read}%`:`+${r.amount_read}${tlUnitLabel}`):'';
          logLine=[progText,amountText].filter(Boolean).join(' · ');
        }
        const timeText=_sessionRangesText(sess);
        logLine=[logLine,timeText].filter(Boolean).join(' · ');
        const logHtml=logLine?`<div class="cgrid-detail-note-log">${logLine}</div>`:'';
        const noteHtml=n?`<span>${escapeHtml(n.text||'')}</span>`:'';
        return `<div class="cgrid-detail-note-item"><span class="cgrid-detail-note-date">${dispDate}</span><div>${logHtml}${noteHtml}</div></div>`;
      }).join('')}
    </div>
  </div>`:'';
  return `<div class="cgrid-detail">${topRow}${musicMetaHtml}${progressHtml}${watchSummaryHtml}${finalHtml}${notesHtml}</div>`;
}
function _cgridItemHtml(c){
  const meta=CAT_ICON_META[c.content_cat]||{icon:'ti-stack-2',bg:'rgba(150,150,150,1)'};
  const thumb=c.poster
    ?`<img class="cgrid-thumb" src="${c.poster}" />`
    :`<div class="cgrid-thumb-fallback" style="background:${meta.bg};"><i class="ti ${meta.icon}" aria-hidden="true"></i></div>`;
  const statusDot=c.status==='watching'?'<span class="status-badge dot">진행중</span>':'';
  const icons=[];
  if(c.stars>0)icons.push('<i class="ti ti-star" aria-hidden="true"></i>');
  if(c.review||(c.notes&&c.notes.length))icons.push('<i class="ti ti-message-circle" aria-hidden="true"></i>');
  const thumbIcons=icons.length?`<div class="cgrid-thumb-icons">${icons.join('')}</div>`:'';
  const active=c.id===_cgridActiveId;
  return `<div class="cgrid-item${active?' active':''}" data-cid="${c.id}" onclick="toggleCgridDetail('${c.id}')">
    <div class="cgrid-thumb-wrap">${thumb}${statusDot}${thumbIcons}</div>
    <div class="cgrid-title">${escapeHtml(c.title||'')}</div>
  </div>`;
}
function toggleCgridDetail(id){
  _cgridActiveId=(_cgridActiveId===id)?null:id;
  const el=document.getElementById('cgrid-grid-inner');
  if(el)el.innerHTML=_cgridRowsHtml(_cgridFilteredList());
}
async function renderMonthTimetable(y,mo,contentsData){
  const el=document.getElementById('month-tt');
  const mk=`${y}-${pad(mo+1)}`;
  const prevMk=monthKeyOf(new Date(y,mo-1,1));
  const contents=contentsData?contentsData.cur:(await supaFetch(`contents?month_key=eq.${mk}`))||[];
  const prevContents=contentsData?contentsData.prev:(await supaFetch(`contents?month_key=eq.${prevMk}`))||[];
  const daysInMonth=new Date(y,mo+1,0).getDate();
  const CATS=['drama','book','movie','music'];

  // 진행중(watching, 음악 제외) 콘텐츠의 세그먼트 렌더링용 — 이번 달 범위 rhythm_blocks를 한 번만 조회해
  // (cid,cat)별 실제 감상일(day 숫자) 셋을 만들어둠. isAiring 개념 폐기, 모든 watching에 동일 적용(2026-09-26, 본앱과 동일).
  const hasWatching=[...contents,...prevContents].some(c=>c.status==='watching'&&c.content_cat!=='music');
  let watchedDaysByCid=null;
  if(hasWatching){
    const startDk=`${mk}-01`,endDk=`${mk}-31`;
    const rblocks=(await supaFetch(`rhythm_blocks?date_key=gte.${startDk}&date_key=lte.${endDk}&cat=eq.enjoy`))||[];
    const cidMap=_contentsByCidMap([...contents,...prevContents]);
    watchedDaysByCid={};
    rblocks.forEach(b=>{
      const parsed=_parseEnjoyBlock(b,cidMap);
      if(!parsed)return;
      const day=parseInt((b.date_key||'').slice(8,10),10);
      if(!day)return;
      const key=(parsed.cid||'')+'|'+parsed.title;
      (watchedDaysByCid[key]=watchedDaysByCid[key]||new Set()).add(day);
    });
  }
  // 연속된 날짜(숫자 배열)를 [{from,to}] 구간 배열로 묶음 — 본앱 groupConsecutiveDays와 동일.
  function groupConsecutiveDaysTablet(days){
    if(!days.length)return[];
    const sorted=[...days].sort((a,b)=>a-b);
    const groups=[{from:sorted[0],to:sorted[0]}];
    for(let i=1;i<sorted.length;i++){
      const g=groups[groups.length-1];
      if(sorted[i]===g.to+1)g.to=sorted[i];else groups.push({from:sorted[i],to:sorted[i]});
    }
    return groups;
  }

  let headHtml='';
  // tt-cell/tt-block과 폭을 정확히 맞추기 위해 헤더도 1일=1칸(flex:1) 구조로 만들고, 5의 배수일에만 숫자를 표기
  for(let i=1;i<=daysInMonth;i++)headHtml+=`<span>${i%5===0?i:''}</span>`;

  let rowsHtml='';
  CATS.forEach(cat=>{
    const items=contents.filter(c=>c.content_cat===cat);
    const carry=prevContents.filter(c=>c.content_cat===cat&&isContentCarryOverTablet(c,mk)).map(c=>({...c,_carried:true}));
    const all=[...carry,...items];
    // watching(진행중, 음악 제외)은 실제 감상일 기준 세그먼트 여러 개로 펼침. done/stopped는 기존과 동일하게
    // 시작일~종료일 통짜 하나(2026-09-26, 본앱과 동일 개편).
    let laid=[];
    all.forEach(item=>{
      const isWatching=item.status==='watching'&&cat!=='music';
      if(isWatching){
        const key=(item.client_id||'')+'|'+item.title;
        const watchedDays=[...((watchedDaysByCid&&watchedDaysByCid[key])||[])];
        const segments=groupConsecutiveDaysTablet(watchedDays);
        if(!segments.length)return; // 이번 달엔 아직 실제 감상 기록 없음 — 그릴 것 없음.
        segments.forEach(seg=>laid.push({item,startD:seg.from,endD:seg.to}));
        return;
      }
      const sStr=item.start_date||(mk+'-01');
      const eStr=item.end_date;
      const startD=item._carried?1:Math.max(1,parseInt((sStr||'').slice(8,10),10)||1);
      let endD;
      if(!eStr){endD=startD;} // music은 항상 하루짜리 점
      else{const eMonth=eStr.slice(0,7);endD=eMonth===mk?Math.max(parseInt(eStr.slice(8,10),10)||startD,startD):daysInMonth;}
      endD=Math.min(Math.max(endD,startD),31);
      laid.push({item,startD,endD});
    });
    laid.sort((a,b)=>a.startD-b.startD);

    let tracks;
    if(cat==='music'){tracks=[laid];}
    else{
      const trackEnds=[];tracks=[];
      laid.forEach(c=>{
        let placed=false;
        for(let i=0;i<trackEnds.length;i++){
          const prevItem=tracks[i][tracks[i].length-1].item;
          const prevDone=_isContentFinished(prevItem);
          const canFollow=prevDone?(c.startD>=trackEnds[i]):(c.startD>trackEnds[i]);
          if(canFollow){trackEnds[i]=c.endD;tracks[i].push(c);placed=true;break;}
        }
        if(!placed){trackEnds.push(c.endD);tracks.push([c]);}
      });
    }
    if(!tracks.length)tracks.push([]);
    const meta=CAT_ICON_META[cat];
    tracks.forEach((trackItems,tIdx)=>{
      const catLabel=tIdx===0?`<span class="tt-cat-badge" style="background:${meta.bg};"><i class="ti ${meta.icon}" style="color:${meta.iconColor};" aria-hidden="true"></i></span><span class="tt-cat-label-txt">${meta.label}</span>`:'';
      // 본앱과 동일하게 커서를 하루씩 진행하며, 콘텐츠 없는 날은 점선 네모칸(tt-cell), 있는 구간은 카테고리색 블록(tt-block)으로 채움
      // 음악은 같은 시작일끼리 그룹핑해서 2곡 이상이면 곡 제목 대신 숫자 개수로 표시(본앱 동일 규칙)
      const sortedGroups=cat==='music'
        ?Object.values(trackItems.reduce((acc,c)=>{(acc[c.startD]=acc[c.startD]||[]).push(c);return acc;},{})).sort((a,b)=>a[0].startD-b[0].startD)
        :trackItems.slice().sort((a,b)=>a.startD-b.startD).map(c=>[c]);
      let cellsHtml='';
      let cursor=1;
      sortedGroups.forEach(group=>{
        const c=group[0];
        const dispStart=Math.max(c.startD,cursor);
        for(let d=cursor;d<dispStart;d++)cellsHtml+=`<div class="tt-cell"></div>`;
        const dispEnd=Math.max(c.endD,dispStart);
        const span=dispEnd-dispStart+1;
        const w=span*22+(span-1)*1.5;
        const isWatching=c.item.status==='watching'&&cat!=='music';
        const isStopped=c.item.status==='stopped';
        let label,titleAttr;
        if(cat==='music'&&group.length>1){
          label=String(group.length);
          titleAttr=group.map(g=>g.item.title).join(', ');
        }else{
          label=escapeHtml(cat==='music'?(c.item.title||'').slice(0,1):(c.item.title||''));
          titleAttr=(c.item._carried?c.item.title+' (전월부터 이어짐)':c.item.title)+(c.item.status==='stopped'?' · 중단':'');
        }
        cellsHtml+=`<div class="tt-block ${cat}${isWatching?' watching':''}${isStopped?' stopped':''}" style="width:${w}px;min-width:${w}px;" title="${escapeHtml(titleAttr||'')}">${label}</div>`;
        cursor=dispEnd+1;
      });
      for(let d=cursor;d<=daysInMonth;d++)cellsHtml+=`<div class="tt-cell"></div>`;
      rowsHtml+=`<div class="tt-row"><div class="tt-cat-fixed">${catLabel}</div><div class="tt-date-scroll" data-tt="1"><div class="tt-date-inner">${cellsHtml}</div></div></div>`;
    });
  });

  el.innerHTML=`<div class="tt-head-row"><div class="tt-cat-fixed-sp"></div><div class="tt-head-scroll" data-tt="1"><div class="tt-head-dates">${headHtml}</div></div></div><div>${rowsHtml}</div>`;

  // 여러 행(카테고리별 트랙)과 헤더가 각각 독립 스크롤 컨테이너라 가로 스크롤을 서로 동기화
  const allScrolls=el.querySelectorAll('[data-tt]');
  allScrolls.forEach(s=>{
    s.addEventListener('scroll',()=>{
      allScrolls.forEach(o=>{if(o!==s)o.scrollLeft=s.scrollLeft;});
    });
  });
}

// 습관명 키워드 매칭 아이콘 규칙 — 본앱(iikoto app.js HABIT_CATALOG) 색상 재배정(2026-09-06, 리듬 카테고리와 통일)에 맞춤.
const HABIT_ICON_RULES=[
  {keywords:['운동','헬스','필라테스','런닝','러닝','조깅'],icon:'ti-run',color:'var(--pal-pink-border)'},
  {keywords:['독서','책'],icon:'ti-book',color:'var(--pal-lavender-border)'},
  {keywords:['일기','다이어리','글쓰기'],icon:'ti-pencil-heart',color:'var(--pal-yellow-border)'},
  {keywords:['정리','청소','빨래'],icon:'ti-sparkles',color:'var(--pal-lime-border)'},
  {keywords:['케어','단장','스킨케어','세안'],icon:'ti-mood-spark',color:'var(--pal-orange-border)'},
  {keywords:['아침기상','기상'],icon:'ti-sunrise',color:'var(--pal-sky-border)'},
  {keywords:['영양제','비타민','약'],icon:'ti-pill',color:'var(--pal-warmgray-border)'}
];
function getHabitIcon(name){
  if(!name)return null;
  const rule=HABIT_ICON_RULES.find(r=>r.keywords.some(k=>name.includes(k)));
  return rule?rule.icon:null;
}
const HABIT_COLOR_BORDER_MAP={mint:'var(--pal-mint-border)',pink:'var(--pal-pink-border)',sky:'var(--pal-sky-border)',yellow:'var(--pal-yellow-border)',lavender:'var(--pal-lavender-border)',orange:'var(--pal-orange-border)',warmgray:'var(--pal-warmgray-border)',lime:'var(--pal-lime-border)'};
function getHabitIconColor(name,habitColor){
  if(habitColor&&HABIT_COLOR_BORDER_MAP[habitColor])return HABIT_COLOR_BORDER_MAP[habitColor];
  const rule=HABIT_ICON_RULES.find(r=>name&&r.keywords.some(k=>name.includes(k)));
  return rule?rule.color:'var(--tm)';
}
async function renderMonthHabits(y,mo,habitsData){
  const el=document.getElementById('month-habits');
  const mk=`${y}-${pad(mo+1)}`;
  const daysInMonth=new Date(y,mo+1,0).getDate();
  const monthStartDk=`${mk}-01`,monthEndDk=`${mk}-${pad(daysInMonth)}`;
  const habitsRaw=habitsData?habitsData.habits:(await supaFetch(`habits?order=sort_order.asc`))||[];
  // [2026-09-06] renderWeekHabitMatrix와 동일 원칙 — 현재 시점 기준 활성 필터 대신
  // "이 달(monthStartDk~monthEndDk) 범위 안에 하루라도 활성이었는지"로 판정. 과거/미래 달로 이동해도
  // 그 달 기준 정확한 습관 카드만 표시됨(이번 달 새 습관이 지난 달에 뜨거나, 이번 달 archive한 습관이
  // 지난 달에서 사라지는 문제 방지).
  const habits=_getHabitsActiveInRange(habitsRaw,monthStartDk,monthEndDk);
  const checks=habitsData?habitsData.checks:(await supaFetch(`habit_checks?date_key=gte.${mk}-01&date_key=lte.${mk}-${pad(daysInMonth)}`))||[];
  if(!habits||!habits.length){el.innerHTML='<div class="empty-msg">등록된 습관 없음</div>';return;}
  // [2026-09-06] 세로 높이가 좁아(.month-top-grid 270px 고정) 4개(1줄) 넘는 습관은 가려지고
  // 스크롤도 부모의 overflow:hidden에 막혀 있었음 — 가로 스크롤로 전환하고, 지금 시점 기준
  // 활성 습관을 앞에, archive된(지금은 안 하는) 습관을 뒤로 보내 처음 열었을 때 화면(4개분)엔
  // 활성 습관만 보이고 나머지는 옆으로 스크롤해서 확인하도록 함.
  const sortedHabits=[...habits].sort((a,b)=>{
    const aOn=_isHabitCurrentlyOn(a)?0:1,bOn=_isHabitCurrentlyOn(b)?0:1;
    return aOn-bOn;
  });
  el.innerHTML=`<div class="habit-numbox-grid habit-numbox-hscroll">${sortedHabits.map(h=>{
    const count=_habitCheckCountOf(h,checks);
    const hIcon=getHabitIcon(h.name);
    const iconColor=getHabitIconColor(h.name,h.color);
    const inner=hIcon
      ?`<i class="ti ${hIcon} habit-numbox-icon" style="color:${iconColor};" aria-hidden="true"></i>`
      :`<div class="habit-numbox-name">${escapeHtml(h.name)}</div>`;
    return `<div class="habit-numbox-card">${inner}<div class="habit-numbox-num">${count}</div></div>`;
  }).join('')}</div>`;
}

// 이번 달 미니 통계바 — 주간탭(renderWeekDelta)과 동일 원칙: 전월 대비 증감을 "오늘과 같은 날짜까지"만 잘라서 비교.
// 당월이 진행 중(오늘이 이 달 안)이면 이번달/전달 모두 1일~오늘 날짜(day)까지만 반영. 과거 달을 보고 있으면 절단 없이 해당 달 전체 vs 전달 전체.
async function renderMonthStatBar(y,mo,habitsData){
  const mk=`${y}-${pad(mo+1)}`;
  const daysInMonth=new Date(y,mo+1,0).getDate();
  const realEndDk=`${mk}-${pad(daysInMonth)}`;
  const today=new Date();
  const isCurMonth=(y===today.getFullYear()&&mo===today.getMonth());
  const cmpEndDk=isCurMonth?dateKey(today):realEndDk; // 이번 달 비교 종료일(포함)
  const startDk=`${mk}-01`;

  // 전월 범위 — 같은 "일(day)"까지만 절단(예: 이번달 9/1~9/6이면 전달도 8/1~8/6).
  // 전달 일수가 더 적어 그 날짜가 없는 경우(예: 이번달 3/1~3/31→전달 2월)는 전달 말일로 클램프.
  const prevMonthDate=new Date(y,mo-1,1);
  const py=prevMonthDate.getFullYear(),pmo=prevMonthDate.getMonth();
  const pmk=`${py}-${pad(pmo+1)}`;
  const daysInPrevMonth=new Date(py,pmo+1,0).getDate();
  const todayDay=isCurMonth?today.getDate():daysInMonth;
  const prevCmpDay=Math.min(todayDay,daysInPrevMonth);
  const prevStartDk=`${pmk}-01`,prevCmpEndDk=`${pmk}-${pad(prevCmpDay)}`;

  const [memos,todos,sleepRows,contents,habitsRaw0,checks,
    prevMemos,prevTodos,prevSleepRows,prevContents,prevChecks,vacationRanges,prevVacationRanges]=await Promise.all([
    supaFetch(`memos?date_key=gte.${startDk}&date_key=lte.${cmpEndDk}&select=id`),
    supaFetch(`todos?date_key=gte.${startDk}&date_key=lte.${cmpEndDk}&select=done`),
    supaFetch(`sleep?date_key=gte.${startDk}&date_key=lte.${cmpEndDk}&select=sleep_time,wake_time`),
    supaFetch(`contents?or=(status.in.(done,stopped),content_cat.eq.music)&month_key=eq.${mk}`),
    habitsData?Promise.resolve(habitsData.habits):supaFetch(`habits?order=sort_order.asc`),
    // habitsData.checks는 이 달 1일~31일 전체 범위라, cmpEndDk(오늘까지)로 절단해야 하므로 항상 새로 조회.
    supaFetch(`habit_checks?date_key=gte.${startDk}&date_key=lte.${cmpEndDk}`),
    // 전월 대비 비교용(오늘과 같은 날짜까지로 절단된 범위)
    supaFetch(`memos?date_key=gte.${prevStartDk}&date_key=lte.${prevCmpEndDk}&select=id`),
    supaFetch(`todos?date_key=gte.${prevStartDk}&date_key=lte.${prevCmpEndDk}&select=done`),
    supaFetch(`sleep?date_key=gte.${prevStartDk}&date_key=lte.${prevCmpEndDk}&select=sleep_time,wake_time`),
    supaFetch(`contents?or=(status.in.(done,stopped),content_cat.eq.music)&month_key=eq.${pmk}`),
    supaFetch(`habit_checks?date_key=gte.${prevStartDk}&date_key=lte.${prevCmpEndDk}`),
    fetchVacationRanges(startDk,cmpEndDk),
    fetchVacationRanges(prevStartDk,prevCmpEndDk)
  ]);
  const habits=_getHabitsActiveInRange(habitsRaw0||[],startDk,cmpEndDk); // 이 달(cmpEndDk까지) 범위 안에서 활성이었던 습관만 — 현재 시점 기준이 아니므로 과거 달 조회 시에도 정확

  renderStatBar('month-stat-bar',{
    memos:memos||[],todos:todos||[],sleepRows:sleepRows||[],contents:contents||[],
    habits,checks:checks||[],startDk,endDk:cmpEndDk,vacationRanges
  },{
    memos:prevMemos||[],todos:prevTodos||[],sleepRows:prevSleepRows||[],contents:prevContents||[],
    checks:prevChecks||[],startDk:prevStartDk,endDk:prevCmpEndDk,vacationRanges:prevVacationRanges
  });
}

// 이 달의 감상 시간 계산 — 드라마/독서는 리듬(enjoy) 기록만 합산, 영화는 작품 단위로 "이번 달 리듬 기록이
// 하나라도 있으면 실측 합산, 전혀 없으면(등록만 하고 감상 타이머를 안 쓴 경우) 완결 러닝타임(total_unit)을
// 그 한 번만 대체 가산" — 오늘탭(renderTodayReading)의 fallback 판단 기준을 월 단위로 그대로 확장한 것.
// 음악은 애초에 시간 데이터가 없어 집계에서 제외.
// 월간리포트 "이 달의 콘텐츠"(renderMrpContents)가 쓰는 계산 헬퍼.
function _calcWatchTimeByCat(rblocks,contents,allContents){
  // enjoy 블록을 content_cid(우선) 또는 텍스트 접두어(폴백)로 드라마/독서 재분류 후 작품별로 합산(하루에 나눠봐도 합쳐짐).
  // content_cid 매칭은 allContents(월 범위로 좁히기 전 전체 목록)를 우선 사용 — inRange(contents)만 쓰면 진행중이라
  // 아직 종료 안 된 작품의 리듬 블록이 매칭 실패해 텍스트 폴백으로 새는 경우가 생김. allContents 생략 시 contents로 매칭.
  // 영화는 리듬 기록을 참조하지 않고 항상 러닝타임(total_unit) 고정 집계 — 아래 movie 섹션 참고.
  const contentsByCid=_contentsByCidMap(allContents||contents);
  const durByTitle={drama:{},book:{}};
  (rblocks||[]).forEach(b=>{
    if(!b.start_time||!b.end_time)return;
    const parsed=_parseEnjoyBlock(b,contentsByCid);
    if(!parsed||(parsed.cat!=='drama'&&parsed.cat!=='book'))return;
    const {cat,title}=parsed;
    const s=_paceParseHM(b.start_time),e=_paceParseHM(b.end_time);
    if(isNaN(s)||isNaN(e))return;
    let mins=e-s;if(mins<0)mins+=1440;
    if(mins<=0)return;
    durByTitle[cat][title]=(durByTitle[cat][title]||0)+mins;
  });

  let dramaMin=0;
  Object.values(durByTitle.drama).forEach(m=>{dramaMin+=m;});
  let bookMin=0;
  Object.values(durByTitle.book).forEach(m=>{bookMin+=m;});

  // 영화 — 리듬 기록 유무로 실측/추정을 나누던 방식은 월 필터가 조금만 어긋나도 다른 달 러닝타임이
  // 새어 들어가는 버그를 반복적으로 만들어(2026-08-27), 완결된 영화는 항상 total_unit(러닝타임)만
  // 더하는 방식으로 단순화. 완결편수(_mrpContentsInRange)와 동일하게 done 상태만 집계 대상으로 삼음.
  let movieMin=0;
  const movieTitlesSeen=new Set();
  (contents||[]).filter(c=>c.content_cat==='movie'&&c.title&&c.status==='done'&&c.total_unit).forEach(c=>{
    if(movieTitlesSeen.has(c.title))return; // 같은 제목 중복 등록 방지(재감상 등은 현재 구조상 구분 안 함)
    movieTitlesSeen.add(c.title);
    movieMin+=c.total_unit;
  });

  return {
    drama:dramaMin,movie:movieMin,book:bookMin,
    total:dramaMin+movieMin+bookMin
  };
}

// 이번 달 수집한 문장(reading_quotes) — created 타임스탬프 기준, 책 단위로 그룹핑.
// book_cid는 2026-08-29 본앱 통합 이후 contents.client_id와 동일한 ID 체계이므로 contents에서 직접 조회.
async function renderMonthQuotes(y,mo){
  const el=document.getElementById('month-quotes');
  const startMs=new Date(y,mo,1,0,0,0,0).getTime();
  const daysInMonth=new Date(y,mo+1,0).getDate();
  const endMs=new Date(y,mo,daysInMonth,23,59,59,999).getTime();
  const [rows]=await Promise.all([
    supaFetch(`reading_quotes?created=gte.${startMs}&created=lte.${endMs}&order=created.desc&select=text,created,book_cid,comment`),
    _ensureBareonbatangLoaded()
  ]);
  if(!rows||!rows.length){el.innerHTML='<div class="empty-msg">이번 달 수집한 문장이 없어요</div>';return;}
  const bookCids=[...new Set(rows.map(r=>r.book_cid).filter(Boolean))];
  let bookMap={};
  if(bookCids.length){
    const cidFilter=bookCids.map(c=>`"${c}"`).join(',');
    const books=await supaFetch(`contents?client_id=in.(${cidFilter})&content_cat=eq.book&select=client_id,title,author,poster`);
    (books||[]).forEach(b=>{bookMap[b.client_id]={cid:b.client_id,title:b.title,author:b.author,poster:b.poster};});
  }
  const groups=[];
  const groupIdx={};
  rows.forEach(r=>{
    const key=r.book_cid||'_none';
    if(!(key in groupIdx)){groupIdx[key]=groups.length;groups.push({book_cid:r.book_cid,items:[]});}
    groups[groupIdx[key]].items.push(r);
  });
  // rows가 이미 created desc이므로 각 그룹의 items[0]이 그 책의 최신 문장 -> 그룹 자체도 이미 최신순 순서로 생성됨
  el.innerHTML=groups.map(g=>{
    const b=bookMap[g.book_cid];
    const title=b?.title||'책 미지정';
    const author=b?.author||'';
    const coverHtml=b?.poster?`<img class="mq-book-cover" src="${b.poster}" alt="">`:`<div class="mq-book-cover-fallback"><i class="ti ti-book" aria-hidden="true"></i></div>`;
    const quoteItems=g.items.map(r=>{
      const commentHtml=r.comment?`<div class="mq-quote-comment">${escapeHtml(r.comment)}</div>`:'';
      return `<div class="mq-quote-item">${escapeHtml(r.text||'')}${commentHtml}</div>`;
    }).join('');
    return `<div class="mq-book">${coverHtml}<div class="mq-book-info"><div class="mq-book-title">${escapeHtml(title)}</div>${author?`<div class="mq-book-author">${escapeHtml(author)}</div>`:''}<div class="mq-quote-list">${quoteItems}</div></div></div>`;
  }).join('');
}

// ── 감상 달력 (본앱 wcal 구조 이식, 조회 전용 — 월 이동만 가능, 등록/코멘트작성 없음) ──
const WCAL_CAT_META={
  drama:{label:'드라마',icon:'ti-device-tv',color:'rgba(var(--pal-pink-rgb),1)'},
  movie:{label:'영화',icon:'ti-movie',color:'rgba(var(--pal-sky-rgb),1)'},
  book:{label:'책',icon:'ti-book',color:'rgba(var(--pal-yellow-rgb),1)'},
  music:{label:'음악',icon:'ti-music',color:'rgba(var(--pal-lime-rgb),1)'}
};
let _wcalFilter='all';
let _wcalByDate={};
async function wcalMonthShift(delta){
  _wcalDate.setMonth(_wcalDate.getMonth()+delta);
  await renderWatchCal();
  syncCgridHeightToWcal(); // 주차 수(4~6주)가 달마다 달라 감상 달력 높이가 바뀌므로 즉시 재동기화
}
function wcalSetFilter(cat){
  _wcalFilter=cat;
  renderWatchCalGrid();
  renderWcalFilterChips();
}
// 드라마/영화/책은 rhythm_blocks(cat='enjoy')의 date_key가 감상일 — content_cid가 있으면 그 작품을 바로 매칭하고,
// 없는 구버전 블록은 텍스트 접두어("드라마 - 제목" 등) 파싱으로 폴백함(_parseEnjoyBlock 참고).
// 음악은 리듬 기록이 없어 contents(content_cat='music')의 start_date(=등록일)를 그 날의 기록으로 사용.
async function renderWatchCal(contentsData){
  const y=_wcalDate.getFullYear(),m=_wcalDate.getMonth();
  const mk=`${y}-${pad(m+1)}`;
  const prevMk=monthKeyOf(new Date(y,m-1,1));
  document.getElementById('wcal-month-label').textContent=`${y}년 ${pad(m+1)}월`;
  _wcalByDate={};
  const push=(dk,item)=>{if(!_wcalByDate[dk])_wcalByDate[dk]=[];_wcalByDate[dk].push(item);};

  // loadMonthTab에서 이미 조회한 당월/전월 contents가 있으면 재사용, 없으면(월 이동 등 단독 호출) 직접 조회
  const [rblocks,curContents,prevContents,manualRows]=await Promise.all([
    supaFetch(`rhythm_blocks?date_key=gte.${mk}-01&date_key=lte.${mk}-31`),
    contentsData?Promise.resolve(contentsData.cur):supaFetch(`contents?month_key=eq.${mk}`),
    contentsData?Promise.resolve(contentsData.prev):supaFetch(`contents?month_key=eq.${prevMk}`),
    supaFetch(`goal_notes?note_key=eq.${encodeURIComponent('wcal_manual_'+mk)}`)
  ]);

  const contents=curContents||[];
  // content_cid 매칭은 당월+전월 합쳐서 조회 — 월 경계에 걸쳐 시작된 작품의 리듬 블록도 놓치지 않기 위함.
  const contentsByCid=_contentsByCidMap([...contents,...(prevContents||[])]);
  (rblocks||[]).forEach(b=>{
    const parsed=_parseEnjoyBlock(b,contentsByCid);
    if(!parsed||(parsed.cat!=='drama'&&parsed.cat!=='book'))return;
    push(b.date_key,{cat:parsed.cat,title:parsed.title});
  });
  contents.filter(c=>c.content_cat==='music'&&c.start_date).forEach(c=>{
    push(c.start_date,{cat:'music',title:c.title,poster:c.poster,cid:c.client_id||null});
  });
  // 영화는 리듬 기록 유무와 무관하게 contents 하나만 기준으로 판단(2026-08-25 단순화, 오늘의 감상과 동일 규칙).
  // 달력엔 시작일 하루에만 찍음 — 하루짜리든 기간형이든 "언제부터 봤는지"가 감상 시작 지점으로 가장 명확한 기준.
  contents.filter(c=>c.content_cat==='movie'&&c.start_date).forEach(c=>{
    push(c.start_date,{cat:'movie',title:c.title,poster:c.poster,cid:c.client_id||null});
  });
  // 수동 추가분(드라마/책) — 자동 수집(리듬 기록)이 못 잡는 사각지대(오디오북 미등록, TV 감상탭 미입력 등) 보충용
  const manualLines=(manualRows&&manualRows[0]&&Array.isArray(manualRows[0].lines))?manualRows[0].lines:[];
  manualLines.forEach(it=>push(it.dk,{cat:it.cat,title:it.title}));

  // 제목 역매칭은 어디까지나 폴백 — cid/poster가 이미 붙어있는 항목(음악·영화·content_cid 매칭된 드라마/독서)은 건너뜀.
  // 남는 건 구버전 텍스트 파싱으로 들어온 항목(cid 없음)뿐이라, 동명이작 위험이 있는 지점이 이 폴백으로 국한됨.
  const posterByTitle={},cidByTitle={};
  [...contents,...(prevContents||[])].forEach(c=>{
    if(c.content_cat!=='music'&&c.title){posterByTitle[c.title]=c.poster||null;cidByTitle[c.title]=c.client_id||null;}
  });
  Object.values(_wcalByDate).forEach(list=>list.forEach(it=>{
    if(it.cat!=='music'&&!it.cid){it.poster=posterByTitle[it.title]||null;it.cid=cidByTitle[it.title]||null;}
  }));

  Object.keys(_wcalByDate).forEach(dk=>{
    const seen=new Set();
    _wcalByDate[dk]=_wcalByDate[dk].filter(it=>{
      const key=it.cat+'|'+it.title;
      if(seen.has(key))return false;
      seen.add(key);return true;
    });
  });

  renderWcalFilterChips();
  document.getElementById('wcal-weekday-row').innerHTML=DOW_MON_START.map(d=>`<span>${d}</span>`).join('');
  renderWatchCalGrid();
  renderWcalMonthSummary(contents,prevContents||[],mk);
}
// 감상달력 하단 — 이 달의 카테고리별 완결 누계(작품 단위, 중복 없음). countContentsCompletedInRange와 동일 기준(완결/종료월 only, 진행중 미포함).
// 음악은 완결 개념이 없어 등록 건수를 그대로 완결로 집계.
function renderWcalMonthSummary(curContents,prevContents,mk){
  const el=document.getElementById('wcal-month-summary');if(!el)return;
  const belongsHere=c=>{
    if(c.content_cat==='music')return c.start_date&&c.start_date.slice(0,7)===mk; // 등록월(mk)과 일치할 때만 카운트
    return _isContentFinished(c)&&isContentEndedInMonthTablet(c,mk);
  };
  const list=[...curContents,...prevContents].filter(belongsHere);
  const counts={drama:0,movie:0,book:0,music:0};
  list.forEach(c=>{if(counts[c.content_cat]!==undefined)counts[c.content_cat]++;});
  const parts=Object.keys(WCAL_CAT_META)
    .filter(k=>counts[k]>0)
    .map(k=>`<span class="wcal-summary-item"><i class="ti ${WCAL_CAT_META[k].icon}" aria-hidden="true"></i>${counts[k]}</span>`);
  el.innerHTML=parts.length?parts.join(''):'<div class="wcal-summary-empty">이 달엔 기록된 감상이 없어요</div>';
}
function renderWcalFilterChips(){
  const el=document.getElementById('wcal-filter-chips');if(!el)return;
  const cats=[{key:'all',label:'전체',icon:'ti-apps'},...Object.keys(WCAL_CAT_META).map(k=>({key:k,label:WCAL_CAT_META[k].label,icon:WCAL_CAT_META[k].icon}))];
  el.innerHTML=cats.map(c=>`<div class="wcal-filter-chip${c.key===_wcalFilter?' on':''}" data-cat="${c.key}" onclick="wcalSetFilter('${c.key}')"><i class="ti ${c.icon}" aria-hidden="true" style="font-size:12px;margin-right:3px;"></i>${c.label}</div>`).join('');
}
function _wcalFilteredItems(dk){
  const items=_wcalByDate[dk]||[];
  return _wcalFilter==='all'?items:items.filter(it=>it.cat===_wcalFilter);
}
function _wcalSwatch(it){
  const m=WCAL_CAT_META[it.cat];
  if(it.poster)return `<img src="${it.poster}" alt="">`;
  return `<div class="wcal-cat-fallback" style="background:${m.color};"><i class="ti ${m.icon}" aria-hidden="true"></i></div>`;
}
function _wcalBuildThumb(items){
  const n=items.length;
  if(n===1)return _wcalSwatch(items[0]);
  if(n===2)return `<div class="wcal-split2">${items.slice(0,2).map(_wcalSwatch).join('')}</div>`;
  if(n===3)return `<div class="wcal-split3">${_wcalSwatch(items[0])}<div class="wcal-split3-bottom">${items.slice(1,3).map(_wcalSwatch).join('')}</div></div>`;
  return `<div class="wcal-split4">${items.slice(0,4).map(_wcalSwatch).join('')}</div>${n>4?`<div class="wcal-more">+${n-4}</div>`:''}`;
}
function renderWatchCalGrid(){
  const el=document.getElementById('wcal-grid');if(!el)return;
  const y=_wcalDate.getFullYear(),m=_wcalDate.getMonth();
  const first=new Date(y,m,1);
  const startWeekday=(first.getDay()+6)%7;
  const daysInMonth=new Date(y,m+1,0).getDate();
  let html='';
  for(let i=0;i<startWeekday;i++)html+='<div class="wcal-cell"></div>';
  for(let d=1;d<=daysInMonth;d++){
    const dk=`${y}-${pad(m+1)}-${pad(d)}`;
    const items=_wcalFilteredItems(dk);
    if(!items.length){html+=`<div class="wcal-cell"><div class="wcal-date-plain">${d}</div></div>`;continue;}
    html+=`<div class="wcal-cell"><div class="wcal-thumb">${_wcalBuildThumb(items)}</div></div>`;
  }
  el.innerHTML=html;
}



// ══════════════════════════════════════════════════════════
// 설정탭 — 글자 크기 조절(작게/기본/크게 3단계, 본앱과 동일한 textScale 저장 키/step 체계)
// ══════════════════════════════════════════════════════════
const FS_STEPS={'-1':{title:16,body:15},'0':{title:17,body:16},'1':{title:18,body:17}};
function _loadFsStep(){
  try{
    const raw=localStorage.getItem('textScale');
    const n=raw?JSON.parse(raw):0;
    return(n===-1||n===0||n===1)?n:0;
  }catch(e){return 0;}
}
let _fsStep=_loadFsStep();
function _applyFontSizes(){
  const b=FS_STEPS[String(_fsStep)]||FS_STEPS['0'];
  document.documentElement.style.setProperty('--fs-title',b.title+'px');
  document.documentElement.style.setProperty('--fs-body',b.body+'px');
  // 본앱에서 생성된 리포트 HTML(메모리포트, 주간종합 등)은 --main-text-size/--dow-label-size 인라인 스타일을
  // 그대로 갖고 있어, 이 두 변수를 --fs-body/--fs-sm과 동기화해둬야 태블릿에서도 폰트 조절이 반영됨.
  document.documentElement.style.setProperty('--main-text-size',b.body+'px');
  document.documentElement.style.setProperty('--dow-label-size',(b.body-1.5)+'px');
}
function setFontScale(step){
  if(step!==-1&&step!==0&&step!==1)return;
  _fsStep=step;
  localStorage.setItem('textScale',JSON.stringify(step));
  _applyFontSizes();
}
function adjustFontSize(dir){
  const next=Math.max(-1,Math.min(1,_fsStep+dir));
  if(next===_fsStep)return;
  setFontScale(next);
}
function resetFontSize(){
  setFontScale(0);
}

// ══════════════════════════════════════════════════════════
// Claude API 키 — 본앱과 동일한 방식(브라우저 localStorage에만 저장, 서버 전송 없음).
// 2026-12-04 아카이브앱 자체 AI 호출을 멈춰 지금은 키 입력칸만 남음(같은 출처라 본앱과 같은 키를 공유).
// ══════════════════════════════════════════════════════════
function getClaudeKey(){return localStorage.getItem('claude_api_key')||'';}
function saveClaudeApiKey(){
  const input=document.getElementById('claude-api-key-input');
  const statusEl=document.getElementById('api-key-status');
  const key=(input.value||'').trim();
  if(!key){
    localStorage.removeItem('claude_api_key');
    statusEl.textContent='키를 비워서 저장했어요';
    statusEl.classList.remove('saved');
    return;
  }
  localStorage.setItem('claude_api_key',key);
  input.value='';
  input.placeholder='저장됨 (••••••••)';
  statusEl.textContent='저장했어요';
  statusEl.classList.add('saved');
}
function _loadClaudeKeyStatus(){
  const input=document.getElementById('claude-api-key-input');
  if(!input)return;
  if(getClaudeKey())input.placeholder='저장됨 (••••••••)';
}

// ══════════════════════════════════════════════════════════
// 리포트탭 — 월간종합/주간 리뷰(2026-11-30 주간종합·습관·메모 통합), 월 단위로 모아보기
// ══════════════════════════════════════════════════════════
let _reportMonthDate=new Date();
let _reportFilter=null;
const REPORT_READ_KEY='tablet_report_read'; // localStorage에 읽은 cache_key 집합 저장(빠른 표시용 로컬 캐시)
const REPORT_READ_PREFIX='report_read:'; // Supabase ai_cache에 저장할 때 쓰는 키 접두어(서버 동기화용)
let _readReportsServerSynced=false; // 이번 세션에서 서버 목록을 이미 한 번 받아왔는지

function _loadReadReports(){
  try{
    const raw=localStorage.getItem(REPORT_READ_KEY);
    if(!raw)return{};
    const parsed=JSON.parse(raw);
    return parsed&&typeof parsed==='object'&&!Array.isArray(parsed)?parsed:{}; // 다른 형식이면 비우고 서버 기록(report_read:)으로 다시 채움
  }catch(e){return{};}
}
function _saveReadReports(map){
  try{localStorage.setItem(REPORT_READ_KEY,JSON.stringify(map));}catch(e){}
}
// PWA를 재설치하면 localStorage가 초기화돼 이미 읽었던 리포트가 다시 "안읽음"으로 뜨는 문제가 있었음 —
// Supabase ai_cache에 report_read:{cacheKey} 형태로도 저장해두고, 앱 진입 시 그 목록을 한 번 받아와
// 로컬 Set과 합쳐두면 기기가 바뀌어도(재설치, 다른 기기) 읽음 상태가 유지됨(2026-08-22 확정).
// content 필드에 읽은 시점의 리포트 created_at을 저장 — 같은 cache_key라도 이후 재발행(created_at 갱신)되면
// 다시 "안읽음"으로 판정되도록 함(2026-08-31: 예전엔 키 이름만 보고 판정해 재발행된 리포트가 도트 없이 묻히는 문제가 있었음).
async function _syncReadReportsFromServer(){
  if(_readReportsServerSynced)return; // 세션당 한 번만 — 매 탭 진입마다 전체 목록을 다시 받을 필요는 없음
  try{
    const rows=await supaFetch(`ai_cache?cache_key=like.${encodeURIComponent(REPORT_READ_PREFIX)}*&select=cache_key,content`);
    const serverMap=_loadReadReports();
    (rows||[]).forEach(r=>{serverMap[r.cache_key.slice(REPORT_READ_PREFIX.length)]=r.content||'1';});
    _saveReadReports(serverMap);
    _readReportsServerSynced=true;
  }catch(e){/* 서버 동기화 실패해도 로컬 캐시만으로 계속 동작 */}
}
function _markReportRead(cacheKey,createdAt){
  const versionTag=createdAt||'1';
  const map=_loadReadReports();
  if(map[cacheKey]===versionTag)return;
  map[cacheKey]=versionTag;
  _saveReadReports(map);
  // 서버에도 기록 — 응답을 기다리지 않고 화면은 로컬 캐시로 즉시 갱신(fire-and-forget)
  supaUpsertAiCache(REPORT_READ_PREFIX+cacheKey,versionTag).catch(()=>{});
}
// createdAt을 넘기면 "그 버전을 읽었는지"까지 확인, 넘기지 않으면 기존처럼 "키가 한 번이라도 읽힌 적 있는지"만 확인(하위호환).
function _isReportRead(cacheKey,createdAt){
  const map=_loadReadReports();
  if(!(cacheKey in map))return false;
  if(!createdAt)return true;
  return map[cacheKey]===createdAt;
}

// 본앱과 동일한 "월 소속 주차" 판정: weekMonthKey(그 주 목요일 기준)와 동일 규칙.
// 예: 8/31~9/6 주는 목요일이 9/3이라 9월 소속(월요일만 8월이어도 9월로 잡힘).
function getReportWeeksOfMonth(y,mo){
  const mk=`${y}-${pad(mo+1)}`;
  const dim=new Date(y,mo+1,0).getDate();
  const weekSet={};
  for(let d=1;d<=dim;d++){
    const date=new Date(y,mo,d);
    if(weekMonthKey(date)===mk)weekSet[weekKeyOf(date)]=true;
  }
  return Object.keys(weekSet).sort();
}
function _weekRangeLabel(wk){
  const start=new Date(wk+'T00:00:00');
  const end=new Date(start);end.setDate(start.getDate()+6);
  return `${start.getMonth()+1}.${start.getDate()}~${end.getMonth()+1}.${end.getDate()}`;
}
// weeksInMonth는 각 주의 월요일 날짜(예:'2026-08-17'). 리포트 종류별로 본앱이 실제 쓰는 캐시 키 포맷이 다름:
// - weekly_summary_ : 그 주의 "일요일" 날짜(dateKey, 접두사 없음) — 예: weekly_summary_2026-08-23
// - challenge_review_ / weekly_memo_report_ : weekKey() 리턴값 그대로(월요일 날짜 + 'week:' 접두사) — 예: challenge_review_week:2026-08-17
function _mondayToSundayDk(mondayDk){
  const d=new Date(mondayDk+'T00:00:00');d.setDate(d.getDate()+6);
  return dateKey(d);
}
function shiftReportMonth(delta){
  _reportMonthDate.setMonth(_reportMonthDate.getMonth()+delta);
  loadReportsTab();
}
// 로고 클릭 등으로 리포트탭에 재진입할 때 — 어떤 페이지를 보고 있었든 무조건 이번 달 전체보기로 리셋
function resetReportsView(){
  _reportMonthDate=new Date();
  _reportFilter=null;
  document.querySelectorAll('.report-filter-chip').forEach(el=>el.classList.remove('on'));
}
// 그 주(wk, 월요일 날짜)가 속한 달 안에서 몇 번째 주인지 — weekMonthKey와 동일한 "목요일 소속" 규칙 사용
function _weekNoInMonth(wk){
  const start=new Date(wk+'T00:00:00');
  const mk=weekMonthKey(start);
  const [y,mo0]=mk.split('-').map(Number);
  const weeks=getReportWeeksOfMonth(y,mo0-1);
  const idx=weeks.indexOf(wk);
  return idx>=0?idx+1:1;
}
function setReportFilter(filter){
  // 같은 필터를 다시 누르면 해제(월 전체보기로 복귀), 아니면 해당 필터의 연간모아보기로 전환
  _reportFilter=(_reportFilter===filter)?null:filter;
  document.querySelectorAll('.report-filter-chip').forEach(el=>el.classList.toggle('on',el.dataset.filter===_reportFilter));
  loadReportsTab();
}
function _allWeeksOfYear(y){
  let weeks=[];
  for(let mo=0;mo<12;mo++)weeks=weeks.concat(getReportWeeksOfMonth(y,mo));
  return [...new Set(weeks)].sort();
}
async function loadReportsTab(){
  await _syncReadReportsFromServer();
  const filter=_reportFilter;
  // 필터가 지정돼 있으면(월간종합/주간 중 하나 클릭) 해당 섹션만 연간으로 모아보기,
  // 필터 없음(초기 진입/월 이동 직후)이면 그 달 전체를 보여줌.
  document.querySelectorAll('.report-sec').forEach(el=>{
    const sec=el.dataset.sec;
    const show=!filter||(filter==='monthly'&&sec==='summary')||(filter==='weekly'&&sec==='weekly');
    el.classList.toggle('hidden',!show);
  });
  const subEl=document.getElementById('report-page-sub');
  if(!filter){
    document.getElementById('report-month-nav').classList.remove('hidden');
    if(subEl)subEl.textContent='이 달에 발행된 리포트를 모아봤어요';
    await _loadReportsMonthly();
  }else{
    document.getElementById('report-month-nav').classList.add('hidden');
    if(subEl)subEl.textContent='올해 발행된 리포트를 모아봤어요';
    await _loadReportsYearly(filter);
  }
  _updateSideReportBadge();
}
// ── 주간 리뷰 (2026-11-30, 본앱 주간 리뷰 통합과 같은 구성) ──
// 예전 주간종합(weekly_summary_<일요일>)·습관 리뷰(challenge_review_week:)·메모 리포트(weekly_memo_report_week:)를
// 주마다 카드 하나로 묶음. 캐시 키는 본앱과 같아 지난 기록도 그대로 나옴.
function _wrKeysOf(wk){
  return {memo:'weekly_memo_report_week:'+wk,goal:'challenge_review_week:'+wk,old:'weekly_summary_'+_mondayToSundayDk(wk)};
}
// 예전 주간 요약의 fallback(AI 없이 기록만 나열한 버전)은 '지난 형식 요약'으로 보여주지 않음(본앱 _isWeeklyFallback과 동일)
function _wrIsOldFallback(html){return !!html&&(html.includes('data-wk-fallback')||html.includes('font-weight:600;color:rgba(80,140,200,0.9);">이번 주 기록 요약'));}
// 여러 주의 세 가지 캐시를 IN 쿼리 한 번으로 받아 주별 {memo,goal,old} 행으로 묶음
async function _fetchWeeklyReviewRows(weeks){
  const out={};weeks.forEach(wk=>{out[wk]={};});
  if(!weeks.length)return out;
  const keyToWk={};
  weeks.forEach(wk=>{const k=_wrKeysOf(wk);Object.keys(k).forEach(t=>{keyToWk[k[t]]=[wk,t];});});
  const keys=Object.keys(keyToWk);
  const rows=[];
  for(let i=0;i<keys.length;i+=60){ // URL 길이 제한 대비 나눠서 조회
    const chunk=keys.slice(i,i+60).map(k=>encodeURIComponent(k)).join(',');
    const r=await supaFetch(`ai_cache?cache_key=in.(${chunk})&select=cache_key,content,created_at`);
    if(r)rows.push(...r);
  }
  rows.forEach(r=>{
    const m=keyToWk[r.cache_key];if(!m||!r.content)return;
    if(m[1]==='old'&&_wrIsOldFallback(r.content))return;
    out[m[0]][m[1]]=r;
  });
  return out;
}
async function _loadReportsMonthly(){
  const y=_reportMonthDate.getFullYear(),mo=_reportMonthDate.getMonth();
  document.getElementById('report-page-title').textContent=`${y}년 ${mo+1}월`;
  const weeksInMonth=getReportWeeksOfMonth(y,mo);
  const mk=monthKeyOf(_reportMonthDate);
  const [monthlyRows,wrRows]=await Promise.all([
    supaFetch(`ai_cache?cache_key=in.(claude_monthly_${mk},monthly_report_${mk})&select=cache_key,created_at`),
    _fetchWeeklyReviewRows(weeksInMonth)
  ]);
  renderReportSummaryList(monthlyRows,mk);
  renderWeeklyReviewGrid(weeksInMonth,wrRows,false);
}
// filter별로 그 해에 필요한 캐시만 모아옴 (연간모드)
async function _loadReportsYearly(filter){
  const y=_reportMonthDate.getFullYear();
  document.getElementById('report-page-title').textContent=`${y}년 전체`;
  if(filter==='monthly'){
    const mkKeys=[];for(let mo=0;mo<12;mo++)mkKeys.push(`monthly_report_${y}-${pad(mo+1)}`,`claude_monthly_${y}-${pad(mo+1)}`);
    const rows=await supaFetch(`ai_cache?cache_key=in.(${mkKeys.join(',')})&select=cache_key,content,expires_at,created_at`);
    renderReportMonthlyYearList(rows||[],y);
  }else{
    const weeksInYear=_allWeeksOfYear(y);
    renderWeeklyReviewGrid(weeksInYear,await _fetchWeeklyReviewRows(weeksInYear),true);
  }
}
// 종합 리포트 칸 — 그 달 월간종합 리포트(주간은 아래 '주간 리뷰' 칸으로 옮김)
function renderReportSummaryList(monthlyRows,mk){
  const el=document.getElementById('report-summary-list');
  const mkYear=parseInt(mk.slice(0,4),10),mkMonth=parseInt(mk.slice(5,7),10)-1;
  // Claude 월간 리포트 요약(claude_monthly_)이 있으면 그걸, 없으면 예전 앱 월간 리포트(monthly_report_)를 기준으로(2026-12-04)
  const monthlyRow=(monthlyRows||[]).find(r=>r.cache_key.startsWith('claude_monthly_'))||(monthlyRows||[])[0];
  // 발행된 종합 리포트(캐시)가 없어도, 그 달이 오늘이거나 이미 지난 달이면 리포트 페이지 자체는 열람 가능
  // (진행 중인 달은 hero만 "이 달이 끝나면 정리해드려요"로 안내, 나머지 카드는 오늘까지 누계로 정상 표시됨).
  const now=new Date();
  const isPastOrCurrentMonth=(mkYear<now.getFullYear())||(mkYear===now.getFullYear()&&mkMonth<=now.getMonth());
  if(!monthlyRow&&!isPastOrCurrentMonth){el.innerHTML='<div class="empty-msg">이 달엔 아직 발행된 종합 리포트가 없어요</div>';return;}
  const cacheKey=monthlyRow?monthlyRow.cache_key:`monthly_report_${mk}`;
  const read=monthlyRow?_isReportRead(cacheKey,monthlyRow.created_at):true; // 미발행 상태는 "안 읽음" 배지를 굳이 띄우지 않음
  const mNum=mk.slice(5,7).replace(/^0/,'');
  el.innerHTML=`
    <div class="report-list-item${read?' read':''}" data-kind="monthly" onclick="openMonthlyReportPage(${mkYear},${mkMonth})">
      <div class="report-list-dot"></div>
      <div class="report-list-icon" style="background:rgba(255,225,120,0.55);"><i class="ti ti-calendar" style="color:var(--pal-yellow-border);" aria-hidden="true"></i></div>
      <div class="report-list-body">
        <div class="report-list-title">${escapeHtml(mNum+'월 월간종합 리포트')}</div>
        <div class="report-list-sub">${escapeHtml(mk.slice(0,4)+'년 '+mNum+'월 전체 흐름 정리')}</div>
      </div>
      <i class="ti ti-chevron-right" aria-hidden="true"></i>
    </div>`;
}
// 월간종합 필터의 연간모드 — 그 해 발행된 월간 리포트만 최신월 순으로 나열
function renderReportMonthlyYearList(rows,y){
  const el=document.getElementById('report-summary-list');
  const rowsByKey={};(rows||[]).forEach(r=>{rowsByKey[r.cache_key]=r;});
  const now=new Date();
  const items=[];
  for(let mo=11;mo>=0;mo--){
    const mk=`${y}-${pad(mo+1)}`;
    const isPastOrCurrentMonth=(y<now.getFullYear())||(y===now.getFullYear()&&mo<=now.getMonth());
    const row=rowsByKey[`claude_monthly_${mk}`]||rowsByKey[`monthly_report_${mk}`];
    if(!row&&!isPastOrCurrentMonth)continue; // 아직 오지 않은 미래 달은 건너뜀
    const cacheKey=row?row.cache_key:`monthly_report_${mk}`;
    const createdAt=row?row.created_at:null;
    const read=row?_isReportRead(cacheKey,createdAt):true;
    items.push({cacheKey,read,year:y,month:mo,
      title:`${mo+1}월 월간종합 리포트`,sub:`${y}년 ${mo+1}월 전체 흐름 정리`});
  }
  if(!items.length){el.innerHTML='<div class="empty-msg">올해 아직 발행된 월간종합 리포트가 없어요</div>';return;}
  el.innerHTML=items.map(it=>`
    <div class="report-list-item${it.read?' read':''}" data-kind="monthly" onclick="openMonthlyReportPage(${it.year},${it.month})">
      <div class="report-list-dot"></div>
      <div class="report-list-icon" style="background:rgba(255,225,120,0.55);"><i class="ti ti-calendar" style="color:var(--pal-yellow-border);" aria-hidden="true"></i></div>
      <div class="report-list-body">
        <div class="report-list-title">${escapeHtml(it.title)}</div>
        <div class="report-list-sub">${escapeHtml(it.sub)}</div>
      </div>
      <i class="ti ti-chevron-right" aria-hidden="true"></i>
    </div>`).join('');
}
// HTML 문자열에서 첫 굵은글씨(한줄요약) 블록과 나머지 본문을 분리
function _parseReportPreview(html){
  const div=document.createElement('div');
  div.innerHTML=html;
  const children=[...div.children];
  if(!children.length)return{headline:null,bodyText:div.textContent||''};
  const first=children[0];
  const isBold=first.style&&(first.style.fontWeight==='600'||first.style.fontWeight==='bold');
  if(isBold){
    const headline=first.textContent||'';
    const rest=children.slice(1).map(c=>c.textContent||'').join(' ').trim();
    return{headline,bodyText:rest};
  }
  return{headline:null,bodyText:div.textContent||''};
}
// 주간 리뷰 카드 한 장 — 미리보기는 메모 리포트 헤드라인(없으면 목표 돌아보기 → 예전 요약 순)
function _weeklyReviewCardHtml(wk,r,wkLabel){
  const rows=[r.memo,r.goal,r.old].filter(Boolean);
  if(!rows.length)return `<div class="report-box empty"><div class="report-box-empty-txt">아직 없어요</div></div>`;
  const read=rows.every(x=>_isReportRead(x.cache_key,x.created_at));
  const{headline,bodyText}=_parseReportPreview(rows[0].content);
  const bodyHtml=headline
    ?`<div class="report-box-body headline-only"><div class="report-box-headline">${escapeHtml(headline)}</div></div>`
    :`<div class="report-box-body text-preview"><div class="report-box-preview-txt">${escapeHtml(bodyText)}</div></div>`;
  return `<div class="report-box${read?' read':''}" onclick="openWeeklyReviewDetail('${wk}','${escapeHtml(wkLabel)}',this)">
    ${read?'':'<div class="report-box-dot"></div>'}
    <div class="report-box-hdr">
      <div class="report-box-icon" style="background:rgba(210,175,225,0.5);"><i class="ti ti-sparkles" style="color:var(--pal-lavender-border);" aria-hidden="true"></i></div>
      <div><div class="report-box-wk">${wkLabel}</div><div class="report-box-range">${_weekRangeLabel(wk)}</div></div>
    </div>
    ${bodyHtml}
    <div class="report-box-ellipsis">···</div>
  </div>`;
}
function renderWeeklyReviewGrid(weeks,rowsByWk,isYearly){
  const el=document.getElementById('report-weekly-grid');
  el.classList.toggle('report-box-grid',!isYearly);
  el.classList.toggle('report-box-year-stack',!!isYearly);
  if(!weeks.length){el.innerHTML=`<div class="empty-msg">${isYearly?'올해 해당 주차가 없어요':'이 달엔 해당 주차가 없어요'}</div>`;return;}
  const has=wk=>{const r=rowsByWk[wk]||{};return !!(r.memo||r.goal||r.old);};
  if(!isYearly){
    // 단일 월 뷰 — 한 줄 가로 스와이프(최신 주가 앞)
    el.innerHTML=weeks.slice().reverse().map(wk=>_weeklyReviewCardHtml(wk,rowsByWk[wk]||{},`${weeks.indexOf(wk)+1}주차`)).join('');
    return;
  }
  // 연간모드 — 발행된 주만 월별 줄로 묶어 최신월부터 세로로 쌓음(그룹핑은 weekMonthKey, 목요일 소속 기준)
  const entries=weeks.filter(has);
  if(!entries.length){el.innerHTML='<div class="empty-msg">올해 발행된 주간 리뷰가 없어요</div>';return;}
  const byMonth={};
  entries.forEach(wk=>{const mk=weekMonthKey(new Date(wk+'T00:00:00'));(byMonth[mk]=byMonth[mk]||[]).push(wk);});
  el.innerHTML=Object.keys(byMonth).sort().reverse().map(mk=>{
    const moNum=parseInt(mk.slice(5,7),10);
    const cards=byMonth[mk].slice().reverse().map(wk=>_weeklyReviewCardHtml(wk,rowsByWk[wk],`${moNum}월 ${_weekNoInMonth(wk)}주차`)).join('');
    return `<div class="report-box-month-row">
      <div class="report-box-month-label">${moNum}월 모음</div>
      <div class="report-box-grid">${cards}</div>
    </div>`;
  }).join('');
}
// 주간 리뷰 상세 — 본앱 주간 리뷰 시트와 같은 구성(기록 요약 → 한 주의 결 → 목표 돌아보기 → 지난 형식 요약)
let _wrDetailToken=0;
async function openWeeklyReviewDetail(wk,wkLabel,el){
  const token=++_wrDetailToken;
  document.getElementById('report-panel-title').innerHTML=`<i class="ti ti-sparkles" aria-hidden="true"></i>${escapeHtml(wkLabel+' 주간 리뷰')}`;
  const bodyEl=document.getElementById('report-panel-body');
  bodyEl.innerHTML='<div class="loading-msg">불러오는 중...</div>';
  document.getElementById('report-overlay').classList.add('on');
  const r=(await _fetchWeeklyReviewRows([wk]))[wk]||{};
  if(token!==_wrDetailToken)return;
  [r.memo,r.goal,r.old].forEach(x=>{if(x)_markReportRead(x.cache_key,x.created_at);});
  if(el){el.classList.add('read');const dot=el.querySelector('.report-box-dot');if(dot)dot.remove();}
  bodyEl.innerHTML=`<div class="wr-stats" id="wr-stats"><span style="color:var(--tm);">기록을 모으는 중이에요..</span></div>
    <div class="wr-sec"><i class="ti ti-feather" aria-hidden="true"></i> 한 주의 결</div>
    <div class="mr-ai-comment">${r.memo?sanitizeAiHtml(r.memo.content):'<div class="empty-msg">이 주는 기록된 리포트가 없어요</div>'}</div>
    ${r.goal?`<div class="wr-div"></div>
    <div class="wr-sec"><i class="ti ti-flag" aria-hidden="true"></i> 목표 돌아보기</div>
    <div class="mr-ai-comment">${sanitizeAiHtml(r.goal.content)}</div>`:''}
    ${r.old?`<div class="wr-old" onclick="toggleWeeklyReviewOld(this)"><i class="ti ti-chevron-down" aria-hidden="true"></i> 지난 형식 요약 보기</div>
    <div class="wr-old-body mr-ai-comment" style="display:none;">${sanitizeAiHtml(r.old.content)}</div>`:''}`;
  _updateSideReportBadge();
  const statsHtml=await _weeklyReviewStatsHtml(wk).catch(e=>{console.error('주간 리뷰 기록 요약',e);return null;});
  if(token!==_wrDetailToken)return;
  const st=document.getElementById('wr-stats');
  if(st)st.innerHTML=statsHtml||'<span style="color:var(--tm);">기록을 불러오지 못했어요</span>';
}
function toggleWeeklyReviewOld(btn){
  const body=btn.nextElementSibling;if(!body)return;
  const open=body.style.display==='none';
  body.style.display=open?'':'none';
  const ico=btn.querySelector('i');if(ico)ico.className='ti '+(open?'ti-chevron-up':'ti-chevron-down');
}
// 기록 요약 상자 — 본앱 makeWeeklySummaryCard와 같은 계산을 서버 기록으로(AI 없음)
async function _weeklyReviewStatsHtml(wk){
  const startDk=wk,endDk=_mondayToSundayDk(wk);
  const prevMon=new Date(wk+'T00:00:00');prevMon.setDate(prevMon.getDate()-7);
  const prevStartDk=dateKey(prevMon);
  const [todos,memos,sleepRows,habits,checks,rblocks,vacationRanges]=await Promise.all([
    supaFetch(`todos?date_key=gte.${startDk}&date_key=lte.${endDk}&is_event=not.is.true&select=done,text`),
    supaFetch(`memos?date_key=gte.${startDk}&date_key=lte.${endDk}&select=text`),
    supaFetch(`sleep?date_key=gte.${startDk}&date_key=lte.${endDk}&select=date_key,sleep_time,wake_time`),
    supaFetch(`habits?order=sort_order.asc`),
    supaFetch(`habit_checks?date_key=gte.${startDk}&date_key=lte.${endDk}`),
    supaFetch(`rhythm_blocks?date_key=gte.${prevStartDk}&date_key=lte.${endDk}`),
    fetchVacationRanges(prevStartDk,endDk)
  ]);
  if(!todos||!memos||!sleepRows)return null;
  const doneTodos=todos.filter(t=>t.done).length;
  const memoCount=memos.filter(m=>m.text&&m.text.trim()).length;
  const sleepMins=sleepRows.map(_sleepDurMinOf).filter(v=>v!=null);
  const avgSleep=sleepMins.length?Math.round(sleepMins.reduce((a,b)=>a+b,0)/sleepMins.length):null;
  // 가장 많이 한 습관 — 그 주에 켜져 있던 습관 중 체크가 가장 많은 것
  let topHabit=null;
  _getHabitsActiveInRange(habits||[],startDk,endDk).forEach(h=>{
    const n=_habitCheckCountOf(h,checks||[]);
    if(n>0&&(!topHabit||n>topHabit[1]))topHabit=[h.name,n];
  });
  // 자주 등장한 일 — 같은 텍스트가 2번 이상 등록된 투두
  const tally={};todos.forEach(t=>{if(t.text)tally[t.text]=(tally[t.text]||0)+1;});
  const frequentTodo=Object.entries(tally).filter(([,c])=>c>=2).sort((a,b)=>b[1]-a[1])[0];
  // 리듬 변화 — 진행 중(끝 시각 없음)·오프 기간 제외, 전주 대비 30분 이상 증감한 카테고리 최대 2개
  const dksOf=(from)=>{const out=[];const d=new Date(from+'T00:00:00');for(let i=0;i<7;i++){const dk=dateKey(d);if(!_isVacationOn(dk,vacationRanges))out.push(dk);d.setDate(d.getDate()+1);}return out;};
  const cur=_rhythmDurByCat(rblocks,dksOf(startDk)).d,prev=_rhythmDurByCat(rblocks,dksOf(prevStartDk)).d;
  const changes=Object.keys(RHYTHM_CATS).map(k=>({label:RHYTHM_CATS[k].label,diff:(cur[k]||0)-(prev[k]||0)}))
    .filter(c=>Math.abs(c.diff)>=30).sort((a,b)=>Math.abs(b.diff)-Math.abs(a.diff)).slice(0,2);
  const josa=w=>{const c=w.charCodeAt(w.length-1);return c>=0xAC00&&c<=0xD7A3&&(c-0xAC00)%28?'이':'가';};
  const rhythmSentence=changes.length?'지난주보다 '+changes.map((c,i)=>{
    const last=i===changes.length-1;
    return `${escapeHtml(c.label)}${josa(c.label)} ${c.diff>0?(last?'늘었어요':'늘고'):(last?'줄었어요':'줄고')}`;
  }).join(', '):'';
  const line1=[avgSleep?`◎ 평균 수면 <b>${_fmtDur(avgSleep)}</b>`:'',`✓ 투두 <b>${doneTodos}개</b>`,`✦ 메모 <b>${memoCount}건</b>`].filter(Boolean).join(' · ');
  const line2=[topHabit?`→ 가장 많이 한 습관 <b>${escapeHtml(topHabit[0])}</b>`:'',frequentTodo?`◇ 자주 등장한 일 <b>${escapeHtml(frequentTodo[0])}(${frequentTodo[1]}회)</b>`:''].filter(Boolean).join(' · ');
  return [line1,line2,rhythmSentence?'◈ '+rhythmSentence:''].filter(Boolean).join('<br>');
}
async function _updateSideReportBadge(){
  const dot=document.getElementById('side-logo-dot');
  if(!dot)return;
  await _syncReadReportsFromServer();
  const y=new Date().getFullYear(),mo=new Date().getMonth();
  const weeksInMonth=getReportWeeksOfMonth(y,mo);
  const mk=monthKeyOf(new Date());
  const keys=[`monthly_report_${mk}`,`claude_monthly_${mk}`,...weeksInMonth.map(wk=>`weekly_summary_${_mondayToSundayDk(wk)}`),...weeksInMonth.map(wk=>`challenge_review_week:${wk}`),...weeksInMonth.map(wk=>`weekly_memo_report_week:${wk}`)];
  const rows=await supaFetch(`ai_cache?cache_key=in.(${keys.map(encodeURIComponent).join(',')})&select=cache_key,created_at`);
  const readMap=_loadReadReports();
  // 키가 존재하는지가 아니라, 그 키의 "현재 버전(created_at)"이 읽은 버전과 같은지로 판정.
  // 같은 cache_key가 재발행(예: 아카이브앱이 추가 리포트 작업을 하며 upsert)돼도 created_at이 갱신되므로
  // 예전에 그 키를 읽은 기록이 있어도 새 버전은 다시 "안읽음"으로 잡힘(2026-08-31 구조 개선).
  const unreadCount=(rows||[]).filter(r=>readMap[r.cache_key]!==r.created_at).length;
  dot.classList.toggle('on',unreadCount>0);
}

// ══════════════════════════════════════════════════════════
// 초기화
// ══════════════════════════════════════════════════════════
async function init(){
  initArchiveTheme();
  initSidebarCollapse();
  _applyFontSizes();
  await renderMiniCal();
  scheduleSideGreetingRefresh();
  await loadTimelineTab();
  _updateSideReportBadge();
}
init();

// 태블릿을 오래 켜둔 채로 자정을 넘기는 경우를 위한 안전장치:
// 화면이 다시 포그라운드로 돌아왔을 때, 오늘탭을 보고 있고 날짜가 바뀌었으면 자동 갱신
document.addEventListener('visibilitychange',()=>{
  if(document.visibilityState!=='visible')return;
  renderSideGreeting();
  if(_currentTab!=='today')return;
  const now=new Date();
  if(dateKey(now)!==dateKey(_selectedDate)){
    _selectedDate=now;
    loadTimelineTab();
    renderMiniCal();
  }
});

// ══════════════════════════════════════════════════════════
// 월간리포트 전체페이지 — 리포트탭 "N월 월간종합 리포트" 클릭시에만 진입하는 아카이브 페이지.
// 팝업이 아니라 사이드바 제외한 전체 영역을 쓰는 신문형 레이아웃(AI 코멘트가 헤드라인, 나머지 섹션이 본문).
// 플로팅탭 메뉴엔 노출하지 않고, 진입/이탈을 별도 함수로 관리(switchTab의 float-tab 갱신 로직과 분리).
// ══════════════════════════════════════════════════════════
let _mrpDate=new Date();
let _mrpReturnTab='reports';
function openMonthlyReportPage(y,mo){
  _mrpReturnTab=_currentTab;
  _mrpDate=new Date(y,mo,1);
  const mk=monthKeyOf(_mrpDate);
  supaFetch(`ai_cache?cache_key=in.(claude_monthly_${mk},monthly_report_${mk})&select=cache_key,created_at`).then(rows=>{
    if(!rows||!rows.length){_markReportRead(`monthly_report_${mk}`,null);}
    else rows.forEach(r=>_markReportRead(r.cache_key,r.created_at||null));
    _updateSideReportBadge();
  });
  document.querySelectorAll('.main-body').forEach(el=>el.classList.remove('on'));
  document.getElementById('tab-monthly-report').classList.add('on');
  _currentTab='monthly-report';
  loadMonthlyReportPage();
}
function closeMonthlyReportPage(){
  document.querySelectorAll('.main-body').forEach(el=>el.classList.remove('on'));
  document.getElementById('tab-'+_mrpReturnTab).classList.add('on');
  document.getElementById('ft-'+_mrpReturnTab).classList.add('on');
  _currentTab=_mrpReturnTab;
  if(_mrpReturnTab==='reports')loadReportsTab();
}
function shiftMonthlyReportPage(delta){
  _mrpDate.setMonth(_mrpDate.getMonth()+delta);
  loadMonthlyReportPage();
}
// 콘텐츠 카테고리 도트 색상 — CAT_ICON_META의 배경색을 그대로 점 색으로 재사용
function _mrpCatDotColor(cat){
  const meta=CAT_ICON_META[cat];
  return meta?meta.bg:'rgba(var(--pal-warmgray-rgb),0.6)';
}
function _mrpStatusLabel(c){
  if(c._paused){const r=c._paused.resumedAt;return `멈춤 · ${parseInt(r.slice(5,7),10)}/${parseInt(r.slice(8,10),10)} 재개`;}
  if(c.status==='watching')return '진행중';
  if(c.status==='stopped')return '중단';
  return '완료';
}
async function loadMonthlyReportPage(){
  const y=_mrpDate.getFullYear(),mo=_mrpDate.getMonth();
  const mk=monthKeyOf(_mrpDate);
  document.getElementById('mrp-title').textContent=`${y}년 ${mo+1}월 리포트`;

  const startDk=`${mk}-01`;
  const lastDayOfThisMonth=new Date(y,mo+1,0).getDate();
  const now=new Date();
  // 조회 중인 달이 "진행 중인 이번 달"이면, 통계 분모를 월 전체 일수가 아니라 "오늘까지의 경과일수"로 절단.
  // 그래야 습관률(체크일수/분모)이나 전월 대비 증감률이 아직 지나지 않은 날짜까지 분모에 넣어 왜곡되는 문제를 막을 수 있음(2026-08-22 확정).
  // 과거(완결된) 달은 기존과 동일하게 그 달 전체 일수를 그대로 사용.
  const isViewingOngoingMonth=(y===now.getFullYear()&&mo===now.getMonth());
  const dim=isViewingOngoingMonth?now.getDate():lastDayOfThisMonth;
  const endDk=`${mk}-${pad(dim)}`;
  const weeksInMonth=getReportWeeksOfMonth(y,mo);

  // 전월 동기간(같은 일수)도 함께 가져와 리듬 비교에 사용 — dim이 절단됐으면 전월도 동일하게 절단된 일수만큼만 비교.
  const prevMonthDate=new Date(y,mo-1,1);
  const py=prevMonthDate.getFullYear(),pmo=prevMonthDate.getMonth();
  const prevMk=monthKeyOf(prevMonthDate);
  const prevDim=Math.min(dim,new Date(py,pmo+1,0).getDate());
  const prevStartDk=`${prevMk}-01`,prevEndDk=`${prevMk}-${pad(prevDim)}`;
  const prevWeeksInMonth=getReportWeeksOfMonth(py,pmo);

  const [monthlyRows,goalRows,todos,memosRows,sleepRows,habits,habitChecksAll,rblocks,prevRblocks,contents,wcRowsList,milestoneRows,prevWcRowsList,prevTodos,prevSleepRows,prevHabitChecksAll,trajectoryRows,sleepReportCacheRows,prevMemosRows,mrpVacationRanges,mrpPrevVacationRanges,claudeRows]=await Promise.all([
    supaFetch(`ai_cache?cache_key=eq.monthly_report_${mk}&select=content`),
    supaFetch(`goal_notes?note_key=eq.${encodeURIComponent('mgoal:'+mk)}`),
    supaFetch(`todos?date_key=gte.${startDk}&date_key=lte.${endDk}&select=done,date_key`),
    supaFetch(`memos?date_key=gte.${startDk}&date_key=lte.${endDk}&select=id`),
    supaFetch(`sleep?date_key=gte.${startDk}&date_key=lte.${endDk}&select=score,sleep_time,wake_time,date_key`),
    supaFetch(`habits?order=sort_order.asc`),
    supaFetch(`habit_checks?date_key=gte.${startDk}&date_key=lte.${endDk}`),
    supaFetch(`rhythm_blocks?date_key=gte.${startDk}&date_key=lte.${endDk}`),
    supaFetch(`rhythm_blocks?date_key=gte.${prevStartDk}&date_key=lte.${prevEndDk}`),
    // 이달의 콘텐츠(renderMrpContents) 전용 데이터 — done/stopped/music 전체(최근 200개)를 한 번만 가져와
    // 이번 달·전월 양쪽에서 공유. month_key(등록월)로 나눠 가져오면 진행중이다가 그 달에 완결된(등록은
    // 이전 달) 콘텐츠가 누락돼 완결편수가 본앱(종료월 기준 집계) 기준과 어긋남(2026-08-27 수정) —
    // 이제 _mrpContentsInRange가 이 동일 원본을 이번 달/전월 각자의 startDk~endDk로 나눠 필터링.
    // + 멈춤 이력이 있는 콘텐츠(중단했다가 다시 이어 본 작품) — 멈춘 달에 '멈춤'으로만 보여주기 위함(2026-12-04)
    supaFetch(`contents?or=(status.in.(done,stopped),content_cat.eq.music,pause_history.not.is.null)&order=created.desc&limit=200`),
    Promise.all(weeksInMonth.map(wk=>supaFetch(`goal_notes?note_key=eq.${encodeURIComponent('wchallenge_week:'+wk)}`))),
    supaFetch(`ai_cache?cache_key=eq.${encodeURIComponent('monthly_milestones_'+mk)}&select=content`),
    Promise.all(prevWeeksInMonth.map(wk=>supaFetch(`goal_notes?note_key=eq.${encodeURIComponent('wchallenge_week:'+wk)}`))),
    supaFetch(`todos?date_key=gte.${prevStartDk}&date_key=lte.${prevEndDk}&select=done,date_key`),
    supaFetch(`sleep?date_key=gte.${prevStartDk}&date_key=lte.${prevEndDk}&select=score,sleep_time,wake_time,date_key`),
    supaFetch(`habit_checks?date_key=gte.${prevStartDk}&date_key=lte.${prevEndDk}`),
    supaFetch(`ai_cache?cache_key=eq.${encodeURIComponent('monthly_trajectory_'+mk)}&select=content`),
    supaFetch(`ai_cache?cache_key=eq.${encodeURIComponent('monthly_sleep_'+mk)}&select=content`),
    supaFetch(`memos?date_key=gte.${prevStartDk}&date_key=lte.${prevEndDk}&select=id`),
    // 오프 기간(습관율 계산에서 제외용) — 이번달/전달 각각 별도 조회
    fetchVacationRanges(startDk,endDk),
    fetchVacationRanges(prevStartDk,prevEndDk),
    supaFetch(`ai_cache?cache_key=eq.claude_monthly_${mk}&select=content`)
  ]);
  _mrpClaude=_mrpParseClaude(claudeRows);


  renderMrpHero(monthlyRows&&monthlyRows[0]);
  const mrpActiveHabits=_getHabitsActiveInRange(habits,startDk,endDk); // 이 달(startDk~endDk) 범위 안에서 활성이었던 습관만 — 과거 달 리포트를 열어도 그 달 기준으로 정확
  const mrpHabitDenom=_activeHabitDayCount(mrpActiveHabits,startDk,endDk,mrpVacationRanges);
  const mrpPrevHabitDenom=_activeHabitDayCount(mrpActiveHabits,prevStartDk,prevEndDk,mrpPrevVacationRanges);
  renderMrpGoalsAndStats(goalRows&&goalRows[0],todos||[],memosRows||[],sleepRows||[],mrpActiveHabits,habitChecksAll||[],mrpHabitDenom,prevTodos||[],prevHabitChecksAll||[],prevMemosRows||[],mrpPrevHabitDenom,mrpVacationRanges,mrpPrevVacationRanges);
  const heroCommentText=_mrpExtractHeroComment(monthlyRows&&monthlyRows[0]);
  renderMrpTrajectory(mk,sleepRows||[],habits||[],habitChecksAll||[],rblocks||[],weeksInMonth,dim,
    {sleepRows:prevSleepRows||[],habitChecks:prevHabitChecksAll||[],rblocks:prevRblocks||[],weeksInMonth:prevWeeksInMonth,habits:habits||[]},
    trajectoryRows&&trajectoryRows[0],heroCommentText,'',mrpVacationRanges);
  renderMrpSleep(mk,sleepRows||[],prevSleepRows||[],sleepReportCacheRows&&sleepReportCacheRows[0],'',heroCommentText);
  renderMrpRhythm(rblocks||[],prevRblocks||[]);
  renderMrpMilestones(mk,rblocks||[],prevRblocks||[],weeksInMonth,wcRowsList||[],milestoneRows&&milestoneRows[0],prevWcRowsList||[],heroCommentText,'');
  renderMrpWeeklyMissions(weeksInMonth,wcRowsList||[]);
  renderMrpContents(contents||[],startDk,endDk,rblocks||[],contents||[],prevRblocks||[],prevStartDk,prevEndDk);
  renderMrpReportLinks(weeksInMonth,mk);
}

// "이 달 한눈에"(monthly_report_ 캐시)에서 순수 코멘트 텍스트만 뽑아옴 — 마디/궤적 AI가 맥락 참고용으로 사용
function _mrpExtractHeroComment(row){
  if(!row||!row.content)return '';
  try{
    const report=JSON.parse(row.content);
    return report&&report.comment?report.comment:'';
  }catch(e){
    return typeof row.content==='string'?row.content:'';
  }
}
// 세로(모바일) 화면 전용 — "이 달 한눈에" 카드를 절반 정도만 보이게 접었다가 펼치는 토글.
// 가로에서는 CSS가 이 버튼과 접힘 상태를 모두 무시하도록 되어 있어 클릭돼도 시각적 영향이 없음.
function toggleMrpHeroFold(){
  const slot=document.getElementById('mrp-hero-slot');
  const btn=document.getElementById('mrp-hero-fold-btn');
  if(!slot)return;
  const collapsed=slot.classList.toggle('folded');
  if(btn)btn.classList.toggle('open',!collapsed);
}
// ── Claude 월간 리포트 요약 연동(2026-12-04) ──
// 매월 1일 Claude 예약 작업이 리포트 페이지를 발행하며 ai_cache 'claude_monthly_YYYY-MM'에 요약 JSON을 저장함.
// 이 달 한눈에 = 그 요약, 궤적·수면·리듬 아래 해석 = 그 요약의 ins 문단. 앱 자체 AI 호출은 더 하지 않고,
// 요약이 없는 예전 달은 이미 저장된 AI 문장이 있으면 그대로 보여줌.
let _mrpClaude=null;
function _mrpParseClaude(rows){
  const r=rows&&rows[0];if(!r||!r.content)return null;
  try{const d=JSON.parse(r.content);return d&&typeof d==='object'?d:null;}catch(e){return null;}
}
async function _mrpShowClaudeIns(kind,el){
  const x=_mrpClaude&&_mrpClaude.ins&&_mrpClaude.ins[kind];
  if(!el||!x||!(x.head||x.body))return false;
  await _ensureBareonbatangLoaded();
  el.innerHTML=`<div class="mrp-cm-ins">${x.head?`<b>${escapeHtml(x.head)}</b>`:''}${escapeHtml(x.body||'')}<span class="mrp-cm-src">Claude 월간 리포트</span></div>`;
  return true;
}
function _mrpClaudeHeroHtml(d){
  const st=d.stats||{};
  const stat=(v,l,dd)=>`<div class="mrp-cm-stat"><div class="v">${escapeHtml(v==null?'-':String(v))}</div><div class="l">${l}</div>${dd?`<div class="d">${escapeHtml(String(dd))}</div>`:''}</div>`;
  const mNum=d.month?parseInt(d.month.slice(5,7),10):'';
  const dSign=v=>v==null||v===''?'':`${mNum?(mNum===1?12:mNum-1)+'월보다 ':''}${v}`;
  const ms=Array.isArray(d.missions)?d.missions:[];
  const nextM=mNum?(mNum%12)+1:'';
  return `<p class="mrp-cm-lead">${escapeHtml(d.lead||'')}</p>
    ${Array.isArray(d.keywords)&&d.keywords.length?`<div class="mrp-cm-kw">${d.keywords.map(k=>`<span>${escapeHtml(k)}</span>`).join('')}</div>`:''}
    <div class="mrp-cm-row">
      ${stat(st.sleep!=null?st.sleep+'점':null,'수면 평균',dSign(st.sleep_d))}
      ${stat(st.bed,'평균 취침',st.bed_d)}
      ${stat(st.memos!=null?st.memos+'개':null,'남긴 메모',dSign(st.memos_d))}
      ${d.finding&&d.finding.title?`<div class="mrp-cm-find"><b>💡 이달의 발견</b>${escapeHtml(d.finding.title)}</div>`:'<div></div>'}
    </div>
    ${ms.length?`<div class="mrp-cm-ms">${ms.map((m,i)=>`<div class="mrp-cm-mi"><div class="n">${i+1}</div><div><b>${escapeHtml(m.title||'')}</b><small>${escapeHtml(m.sub||'')}</small></div><span class="p">${escapeHtml(m.base||'')}</span></div>`).join('')}</div>`:''}
    <div class="mrp-cm-foot"><span>${nextM?nextM+'월 미션 · 오른쪽 숫자는 '+mNum+'월 기준값':''}</span>${d.url?`<a class="mrp-cm-open" href="${escapeHtml(d.url)}" target="_blank" rel="noopener">전체 리포트 열기 ↗</a>`:''}</div>`;
}
async function renderMrpHero(row){
  const el=document.getElementById('mrp-body');
  // 최초 렌더 시 전체 골격을 한 번에 잡고, 이후 각 render 함수가 자기 섹션의 innerHTML만 채움
  if(!document.getElementById('mrp-hero-slot')){
    el.innerHTML=`
      <div class="mrp-hero folded" id="mrp-hero-slot">
        <div class="mrp-hero-eyebrow"><i class="ti ti-sparkles" aria-hidden="true"></i>이 달 한눈에</div>
        <i class="ti ti-chevron-down mrp-hero-fold-btn" id="mrp-hero-fold-btn" onclick="toggleMrpHeroFold()" title="펼치기/접기" aria-hidden="true"></i>
        <div id="mrp-hero-body"></div>
      </div>
      <div class="mrp-grid2" style="margin-bottom:14px;">
        <div class="mrp-card"><div class="mrp-card-title"><i class="ti ti-flag-3" style="color:rgba(var(--pal-pink-text-rgb),0.85);" aria-hidden="true"></i>이 달의 목표</div><div id="mrp-goals"></div></div>
        <div class="mrp-card mrp-card-vcenter"><div class="mrp-card-title"><i class="ti ti-chart-donut" style="color:rgba(var(--pal-mint-rgb),1);" aria-hidden="true"></i>이 달의 숫자</div><div id="mrp-stats"></div></div>
      </div>
      <div class="mrp-card" style="margin-bottom:14px;"><div class="mrp-card-title"><i class="ti ti-chart-line" style="color:rgba(var(--pal-mint-rgb),1);" aria-hidden="true"></i>이 달의 궤적</div><div id="mrp-traj"></div></div>
      <div class="mrp-card" style="margin-bottom:14px;"><div class="mrp-card-title"><i class="ti ti-moon-stars" style="color:rgba(150,190,215,1);" aria-hidden="true"></i>이 달의 수면</div><div id="mrp-sleep"></div></div>
      <div class="mrp-card" style="margin-bottom:14px;">
        <div class="mrp-card-title"><i class="ti ti-rainbow" style="color:rgba(var(--pal-orange-rgb),1);" aria-hidden="true"></i>이 달의 리듬</div>
        <div id="mrp-rhythm"></div>
        <div id="mrp-milestones" style="margin-top:16px;"></div>
      </div>
      <div class="mrp-grid2">
        <div class="mrp-card"><div class="mrp-card-title"><i class="ti ti-flag-3" style="color:rgba(210,175,225,1);" aria-hidden="true"></i>주간 미션 모음</div><div id="mrp-missions"></div></div>
        <div class="mrp-card mrp-contents-card">
          <div class="mrp-card-title-row mrp-contents-title-row" id="mrp-contents-title-row" onclick="toggleMrpContentsView()">
            <div class="mrp-card-title"><i class="ti ti-book" id="mrp-contents-title-icon" style="color:rgba(var(--pal-pink-text-rgb),0.75);" aria-hidden="true"></i><span id="mrp-contents-title-text">이 달의 콘텐츠</span></div>
            <span class="mrp-card-title-total" id="mrp-contents-total"></span>
          </div>
          <div id="mrp-contents"></div>
          <div id="mrp-contents-cmp" style="display:none;"></div>
        </div>
      </div>
      <div class="mrp-links-wrap"><div id="mrp-report-links"></div></div>
    `;
  }
  const heroEl=document.getElementById('mrp-hero-body');
  const now=new Date();
  const lastDateOfThisMonth=new Date(_mrpDate.getFullYear(),_mrpDate.getMonth()+1,0).getDate();
  const isLastDayEvening=now.getDate()===lastDateOfThisMonth&&_mrpDate.getMonth()===now.getMonth()&&_mrpDate.getFullYear()===now.getFullYear()&&(now.getHours()>=19||now.getHours()<6);
  const isThisMonth=(_mrpDate.getFullYear()===now.getFullYear()&&_mrpDate.getMonth()===now.getMonth());
  const isOngoingMonth=isThisMonth&&!isLastDayEvening;
  if(isOngoingMonth){
    heroEl.innerHTML=`<div class="mrp-hero-comment" style="opacity:.6;">이 달이 끝나면 정리해드려요</div>`;
    return;
  }
  const heroSlot=document.getElementById('mrp-hero-slot');
  const heroEye=heroSlot&&heroSlot.querySelector('.mrp-hero-eyebrow');
  if(heroEye)heroEye.innerHTML=`<i class="ti ti-sparkles" aria-hidden="true"></i>이 달 한눈에${_mrpClaude?'<span class="mrp-cm-badge">Claude 월간 리포트</span>':''}`;
  if(_mrpClaude){
    await _ensureBareonbatangLoaded();
    heroEl.innerHTML=_mrpClaudeHeroHtml(_mrpClaude);
    return;
  }
  if(!row||!row.content){
    heroEl.innerHTML=`<div class="mrp-hero-comment" style="opacity:.6;">이 달의 종합 리포트가 아직 발행되지 않았어요</div>`;
    return;
  }
  try{
    const report=JSON.parse(row.content);
    await _ensureBareonbatangLoaded();
    heroEl.innerHTML=`<div class="mrp-hero-comment">${escapeHtml(report.comment||'')}</div>
      ${report.keywords&&report.keywords.length?`<div class="mr-tag-cloud">${report.keywords.map(k=>`<span class="mr-tag">${escapeHtml(k)}</span>`).join('')}</div>`:''}`;
  }catch(e){
    await _ensureBareonbatangLoaded();
    heroEl.innerHTML=`<div class="mrp-hero-comment">${sanitizeAiHtml(row.content)}</div>`;
  }
}

// 목표(왼쪽)와 숫자(오른쪽)를 반반 배치 — 목표만 두면 배너가 비어 보여 숫자 카드와 짝지음
// [2026-09-06] habitDenominator의 의미를 "일수"에서 "활성 습관-일수 총합"으로 변경(renderMonthStatBar와 동일 원칙).
// 호출부(loadMonthlyReportPage)가 _activeHabitDayCount로 미리 계산해 넘기므로, 여기선 habits.length 곱셈 없이 그대로 사용.
function renderMrpGoalsAndStats(goalRow,todos,memos,sleepRows,habits,habitChecks,habitDenominator,prevTodos,prevHabitChecks,prevMemos,prevHabitDenominator,vacationRanges,prevVacationRanges){
  const goalsEl=document.getElementById('mrp-goals');
  // mgoal: 캐시는 wchallenge_(주간챌린지)와 저장 구조가 다름 — lines가 {text,days}[] 객체 배열이 아니라 순수 문자열 배열(string[]).
  const lines=(goalRow&&Array.isArray(goalRow.lines))?goalRow.lines.filter(l=>l&&typeof l==='string'&&l.trim()):[];
  goalsEl.innerHTML=lines.length?lines.map(l=>`<div class="mrp-goal-line">${escapeHtml(l)}</div>`).join(''):'<div class="empty-msg">등록된 목표가 없어요</div>';

  const statsEl=document.getElementById('mrp-stats');
  const doneTodos=todos.filter(t=>t.done).length;
  const memoCount=(memos||[]).length;
  const habitPct=habitDenominator?Math.round(_uniqueHabitCheckCount(habitChecks,vacationRanges)/habitDenominator*100):0;

  // 전월 대비(각 통계 하단에 증감만 짧게) — 전월 분모(prevHabitDenominator)는 이번 달과 별개로, 진행 중인 달이면
  // 동일하게 "오늘까지의 경과일수"로 절단된 값이 상위(loadMonthlyReportPage)에서 넘어옴(2026-08-22 확정).
  const prevDoneTodos=(prevTodos||[]).filter(t=>t.done).length;
  const prevMemoCount=(prevMemos||[]).length;
  const prevDenom=prevHabitDenominator||habitDenominator;
  const prevHabitPct=prevDenom?Math.round(_uniqueHabitCheckCount(prevHabitChecks,prevVacationRanges)/prevDenom*100):0;
  const deltaOf=(cur,prev,fmt)=>{
    const diff=Math.round((cur-prev)*10)/10;
    const dir=diff>0?'up':(diff<0?'down':'flat');
    const arrow=dir==='up'?'ti-arrow-up':(dir==='down'?'ti-arrow-down':'ti-minus');
    const sign=diff>0?'+':'';
    return `<div class="mrp-stat-delta ${dir}"><i class="ti ${arrow}" style="font-size:10px;"></i>${sign}${fmt(diff)}</div>`;
  };

  statsEl.innerHTML=`<div class="mrp-stat-row">
    <div class="mrp-stat"><div class="v">${doneTodos}개</div><div class="l">투두 완료</div>${deltaOf(doneTodos,prevDoneTodos,v=>v+'개')}</div>
    <div class="mrp-stat"><div class="v">${memoCount}개</div><div class="l">메모 작성</div>${deltaOf(memoCount,prevMemoCount,v=>v+'개')}</div>
    <div class="mrp-stat"><div class="v">${habitPct}%</div><div class="l">습관 달성률</div>${deltaOf(habitPct,prevHabitPct,v=>v+'%')}</div>
  </div>`;
}

// 이 달의 궤적 — 주차별 값을 부드러운 곡선(spline)으로 이어 "월 안에서의 오르내림"을 보여줌.
// 꺾은선(polyline) 대신 Catmull-Rom 기반 3차 베지어로 부드럽게.
function _mrpSmoothPath(points){
  if(points.length<2)return '';
  if(points.length===2)return `M${points[0][0]},${points[0][1]} L${points[1][0]},${points[1][1]}`;
  let d=`M${points[0][0]},${points[0][1]}`;
  for(let i=0;i<points.length-1;i++){
    const p0=points[i===0?0:i-1],p1=points[i],p2=points[i+1],p3=points[i+2===points.length?i+1:i+2];
    const cp1x=p1[0]+(p2[0]-p0[0])/6,cp1y=p1[1]+(p2[1]-p0[1])/6;
    const cp2x=p2[0]-(p3[0]-p1[0])/6,cp2y=p2[1]-(p3[1]-p1[1])/6;
    d+=` C${cp1x},${cp1y} ${cp2x},${cp2y} ${p2[0]},${p2[1]}`;
  }
  return d;
}
// 세 지표를 하나의 웨이브 그래프에 겹쳐 표시 — 각 지표는 자기 자신의 이번 달 최소~최대 범위 안에서 정규화한
// "상대적 위치"이며 절대 눈금이 아님(단위가 %/시간으로 서로 다르기 때문). 절대값은 하단 tail-vals에 별도 표기.
// tailOverridesByKey: {key: value|null} — 주어지면 하단 tail 숫자를 "마지막 주차 값" 대신 이 값(보통 월 전체 평균)으로 표시.
// (2026-08-22: 생활밸런스 100% 절대기준선을 그렸었으나, 지표별 정규화 스케일이 서로 달라 같은 캔버스에 절대값 기준선을
//  그리면 다른 지표(수면 등)까지 그 높이가 "0 기준"인 것처럼 보이는 착시가 생겨 제거함. 절대 달성 여부는 하단 tail 숫자로 확인.)
// 주차 라벨을 누르면 그 주차의 세 지표 실제 수치를 라벨 아래에 펼쳐 보여줌(그래프 자체는 정규화된 상대값이라
// 오독 소지가 있어, 정확한 숫자가 궁금할 때 확인할 수 있게 함, 2026-08-22).
function _mrpWaveWeekDetailHtml(rows,weekIdx){
  return rows.map(r=>{
    const v=r.values[weekIdx];
    return `<div class="mrp-wave-detail-item"><i style="background:rgba(${r.color},0.95);"></i><span class="l">${r.label}</span><span class="v">${v!=null?r.fmt(v):'기록 없음'}</span></div>`;
  }).join('');
}
function _mrpToggleWeekDetail(weekIdx){
  const key=String(weekIdx);
  const target=document.querySelector(`.mrp-wave-detail[data-week="${key}"]`);
  const willOpen=target&&!target.classList.contains('on');
  document.querySelectorAll('.mrp-wave-detail').forEach(el=>el.classList.remove('on'));
  document.querySelectorAll('.mrp-wave-labels span').forEach(el=>el.classList.remove('active'));
  if(willOpen){
    target.classList.add('on');
    document.querySelector(`.mrp-wave-labels span[data-week="${key}"]`).classList.add('active');
  }
}
function _mrpWaveSvg(rows,weekCount,tailOverridesByKey){
  const H=110,padTop=8,padBottom=8,plotH=H-padTop-padBottom;
  const stepX=380/Math.max(1,weekCount-1);
  const legendHtml=`<div class="mrp-wave-legend">`+rows.map(r=>
    `<span><i style="background:rgba(${r.color},0.95);"></i>${r.label}</span>`
  ).join('')+`</div>`;

  let defsHtml='',pathsHtml='',dotsHtml='';
  const validRows=rows.filter(r=>r.values.some(v=>v!=null));
  if(!validRows.length){
    return legendHtml+'<div class="empty-msg" style="text-align:left;padding:8px 0;">이 달엔 표시할 기록이 없어요</div>';
  }
  validRows.forEach((r,idx)=>{
    const valid=r.values.map((v,i)=>({v,i})).filter(o=>o.v!=null);
    const vs=valid.map(o=>o.v);
    const min=Math.min(...vs),max=Math.max(...vs);
    const range=max-min||1;
    const pts=valid.map(o=>{
      const x=10+o.i*stepX;
      const y=padTop+plotH-((o.v-min)/range)*plotH;
      return [x,y];
    });
    if(pts.length<1)return;
    const gid=`mrpWave${idx}`;
    defsHtml+=`<linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="rgba(${r.color},0.36)"/><stop offset="100%" stop-color="rgba(${r.color},0)"/></linearGradient>`;
    if(pts.length>1){
      const linePath=_mrpSmoothPath(pts);
      const areaPath=`${linePath} L${pts[pts.length-1][0]},${H} L${pts[0][0]},${H} Z`;
      pathsHtml+=`<path d="${areaPath}" fill="url(#${gid})"/><path d="${linePath}" fill="none" stroke="rgba(${r.color},1)" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>`;
    }
    const last=pts[pts.length-1];
    dotsHtml+=`<circle cx="${last[0]}" cy="${last[1]}" r="4.2" fill="rgba(${r.color},1)"/>`;
  });

  // 주차 라벨 — 클릭하면 그 주차 바로 아래에 세 지표 실제 수치가 펼쳐짐(아코디언, 한 번에 하나만 열림)
  const weekLabels=Array.from({length:weekCount},(_,i)=>
    `<span data-week="${i}" onclick="_mrpToggleWeekDetail(${i})">${i+1}주차</span>`
  ).join('');
  const weekDetails=Array.from({length:weekCount},(_,i)=>
    `<div class="mrp-wave-detail" data-week="${i}">${_mrpWaveWeekDetailHtml(rows,i)}</div>`
  ).join('');

  const tailVals=rows.map(r=>{
    const override=tailOverridesByKey&&tailOverridesByKey[r.key];
    const val=(override!=null)?override:[...r.values].reverse().find(v=>v!=null);
    return `<div class="mrp-wave-tail-item"><div class="n">${val!=null?r.fmt(val):'-'}</div><div class="l">${r.label}</div></div>`;
  }).join('');

  return legendHtml+
    `<div class="mrp-wave-wrap"><svg viewBox="0 0 400 ${H}" preserveAspectRatio="none">${`<defs>${defsHtml}</defs>`}${pathsHtml}${dotsHtml}</svg></div>`+
    `<div class="mrp-wave-labels">${weekLabels}</div>`+
    weekDetails+
    `<div class="mrp-wave-tail">${tailVals}</div>`;
}
// 생활밸런스(업무 대비 개인작업) 목표 비율 — 업무 3시간당 개인작업(작업 카테고리) 2시간이 이상적이라는 기준(2026-08-22 확정).
const WORK_NOTE_TARGET_RATIO=2/3;
async function renderMrpTrajectory(mk,sleepRows,habits,habitChecks,rblocks,weeksInMonth,dim,prevData,cacheRow,heroComment,refContext,vacationRanges){
  const el=document.getElementById('mrp-traj');
  if(!weeksInMonth.length){el.innerHTML='<div class="empty-msg">이 달엔 표시할 주차가 없어요</div>';return;}

  // weeksInMonth는 그 달에 속하는 모든 주차(목요일 기준)를 담고 있는데, 진행 중인 달이면 아직 지나지 않은
  // 미래 주차도 포함돼있어 습관율이 "데이터 없음"이 아니라 "체크 0건→0%"로 계산되며 그래프가 미래까지 이어지는
  // 문제가 있었음 — dim(오늘까지 절단된 일수) 이후 시작하는 주차는 아예 제외(2026-08-22 확정).
  const validWeeksInMonth=weeksInMonth.filter(wk=>{
    const wkStartDay=parseInt(wk.slice(8,10),10);
    const wkMonth=wk.slice(0,7);
    return wkMonth!==mk||wkStartDay<=dim;
  });
  if(!validWeeksInMonth.length){el.innerHTML='<div class="empty-msg">이 달엔 표시할 주차가 없어요</div>';return;}

  const calcWeekly=(sleepRows,habits,habitChecks,rblocks,weeksInMonth)=>{
    const byWeekSleep=weeksInMonth.map(wk=>{
      const days=getWeekDates(new Date(wk+'T00:00:00'));
      const rows=sleepRows.filter(r=>days.includes(r.date_key)&&r.score!=null&&!isNaN(r.score));
      if(!rows.length)return null;
      return Math.round(rows.reduce((a,r)=>a+r.score,0)/rows.length);
    });
    const byWeekHabit=weeksInMonth.map(wk=>{
      const days=getWeekDates(new Date(wk+'T00:00:00'));
      if(!habits.length)return null;
      const checks=habitChecks.filter(c=>days.includes(c.date_key));
      if(!checks.length)return null;
      // 분모는 기존 간이식(습관수×7일) 유지 — 여기선 오프 기간의 체크만 분자에서 제외(완전한 정밀 분모 계산은 이 그래프 용도상 과함)
      return Math.round(_uniqueHabitCheckCount(checks,vacationRanges)/(habits.length*7)*100);
    });
    // 생활밸런스: 그 주 (작업/업무) 실제비율을 목표비율(2/3)로 나눈 달성률(%). 업무기록이 없는 주는 null.
    const byWeekBalance=weeksInMonth.map(wk=>{
      const days=getWeekDates(new Date(wk+'T00:00:00'));
      const workMin=_rhythmSumCatMin(rblocks,'work',days);
      const noteMin=_rhythmSumCatMin(rblocks,'note',days);
      if(!workMin)return null;
      return Math.round((noteMin/workMin)/WORK_NOTE_TARGET_RATIO*100);
    });
    return {byWeekSleep,byWeekHabit,byWeekBalance};
  };

  const {byWeekSleep,byWeekHabit,byWeekBalance}=calcWeekly(sleepRows,habits,habitChecks,rblocks,validWeeksInMonth);

  const rows=[
    {key:'habit',label:'습관율',values:byWeekHabit,color:'145,210,175',fmt:v=>v+'%'},
    {key:'sleep',label:'평균수면컨디션',values:byWeekSleep,color:'170,208,228',fmt:v=>v+'점'},
    {key:'balance',label:'생활밸런스',values:byWeekBalance,color:'210,175,225',fmt:v=>v+'%'}
  ];

  // 하단 tail 요약값 — 그래프는 주차별 오르내림이지만, tail 숫자만큼은 "이 달 전체 평균"으로 다시 계산해
  // 다른 카드(이달의 수면/습관 달성률)와 값이 일치하도록 함(2026-08-22, 마지막 주차 값 표시 문제 수정).
  // 수면 지표는 시간이 아니라 컨디션 점수 기준(2026-08-22, 시간과 컨디션이 항상 같이 움직이지 않아 해석에 혼선이 있어 변경).
  const monthAvgSleep=_avgSleepScoreOf(sleepRows);
  const monthAvgHabit=habits.length?Math.round(_uniqueHabitCheckCount(habitChecks,vacationRanges)/(habits.length*dim)*100):null;
  const monthWorkMin=_rhythmSumCatMin(rblocks,'work');
  const monthNoteMin=_rhythmSumCatMin(rblocks,'note');
  const monthAvgBalance=monthWorkMin?Math.round((monthNoteMin/monthWorkMin)/WORK_NOTE_TARGET_RATIO*100):null;
  const tailOverridesByKey={habit:monthAvgHabit,sleep:monthAvgSleep,balance:monthAvgBalance};

  el.innerHTML=_mrpWaveSvg(rows,validWeeksInMonth.length,tailOverridesByKey)+`<div id="mrp-traj-ai" style="margin-top:14px;"></div>`;

  // ── 궤적 해석 ── Claude 월간 리포트의 흐름 해석을 우선, 없으면 예전에 저장된 AI 문장만(새로 생성하지 않음, 2026-12-04)
  const aiEl=document.getElementById('mrp-traj-ai');
  if(await _mrpShowClaudeIns('trend',aiEl))return;
  if(cacheRow&&cacheRow.content){
    await _ensureBareonbatangLoaded();
    aiEl.innerHTML=`<div class="mrp-traj-ai-text">${escapeHtml(cacheRow.content)}</div>`;
    return;
  }
  aiEl.innerHTML='';
}

// 이 달의 수면 — 상단(분포 도넛+지난달 대비), 중단(숫자 요약), 하단(AI 분석: 취침시간대별 컨디션 포함).
// 도넛 중앙은 이 달 평균 컨디션에 대응하는 표정 아이콘(getSleepScoreLevel 재사용).
async function renderMrpSleep(mk,sleepRows,prevSleepRows,cacheRow,refContext,heroComment){
  const el=document.getElementById('mrp-sleep');
  const validCur=(sleepRows||[]).filter(r=>r.sleep_time&&r.wake_time);
  const validPrev=(prevSleepRows||[]).filter(r=>r.sleep_time&&r.wake_time);

  if(!validCur.length){el.innerHTML='<div class="empty-msg">이 달엔 기록된 수면이 없어요</div>';return;}

  // 분포 4구간
  const buckets=[
    {key:'u5',label:'5시간 미만',min:0,max:300,color:'rgba(255,205,150,0.85)'},
    {key:'5to6',label:'5~6시간',min:300,max:360,color:'rgba(190,225,205,0.85)'},
    {key:'6to7',label:'6~7시간',min:360,max:420,color:'rgba(150,190,215,0.85)'},
    {key:'o7',label:'7시간 이상',min:420,max:100000,color:'rgba(216,190,225,0.85)'}
  ];
  const counts=buckets.map(b=>validCur.filter(r=>{const m=_sleepDurMinOf(r);return m>=b.min&&m<b.max;}).length);
  const total=validCur.length;
  let cum=0,donutSegs='';
  const circ=2*Math.PI*42;
  const order=[3,2,1,0];
  order.forEach(i=>{
    const b=buckets[i];const c=counts[i];
    const len=total>0?(c/total*circ):0;
    donutSegs+=`<circle cx="50" cy="50" r="42" fill="none" stroke="${b.color}" stroke-width="13" stroke-dasharray="${len.toFixed(2)} ${(circ-len).toFixed(2)}" stroke-dashoffset="${-cum.toFixed(2)}" stroke-linecap="round"/>`;
    cum+=len;
  });

  const {avgMin,avgScore,reg}=_sleepStatsOf(validCur);
  const scoreLevel=avgScore!=null?getSleepScoreLevel(avgScore):null;

  let cmpHtml='<div class="empty-msg" style="text-align:left;">전월 기록이 적어 비교를 생략했어요</div>';
  if(validPrev.length>=7){
    const prevStats=_sleepStatsOf(validPrev);

    const mkCmpRow=(label,curV,prevV,unit)=>{
      if(curV==null||prevV==null)return `<div class="mrsl-cmp-row"><span class="mrsl-cmp-label">${label}</span><span class="mrsl-cmp-val flat">데이터 부족</span></div>`;
      const diff=curV-prevV;
      const dir=diff>0?'up':(diff<0?'down':'flat');
      const arrow=dir==='up'?'ti-arrow-up':(dir==='down'?'ti-arrow-down':'ti-minus');
      const sign=diff>0?'+':'';
      return `<div class="mrsl-cmp-row"><span class="mrsl-cmp-label">${label}</span><span class="mrsl-cmp-val ${dir}"><i class="ti ${arrow}" style="font-size:11px;"></i>${sign}${diff}${unit}</span></div>`;
    };
    cmpHtml=mkCmpRow('수면시간',avgMin,prevStats.avgMin,'분')
      +mkCmpRow('규칙성',reg?reg.score:null,prevStats.reg?prevStats.reg.score:null,'점')
      +mkCmpRow('컨디션',avgScore,prevStats.avgScore,'점');
  }

  el.innerHTML=`<div class="mrsl-top">
    <div class="mrsl-top-item">
      <div class="mrsl-top-label">수면시간 분포</div>
      <div class="mrsl-donut-wrap">
        <div class="mrsl-donut-box">
          <svg viewBox="0 0 100 100">${donutSegs}</svg>
          <div class="mrsl-donut-center">${scoreLevel?`<i class="ti ${scoreLevel.icon}" style="color:rgba(150,190,215,0.9);" aria-hidden="true"></i>`:''}</div>
        </div>
        <div class="mrsl-legend">
          <div class="mrsl-legend-row"><span class="mrsl-legend-dot" style="background:${buckets[3].color};"></span>7시간 이상 <span class="mrsl-legend-val">${counts[3]}일</span></div>
          <div class="mrsl-legend-row"><span class="mrsl-legend-dot" style="background:${buckets[2].color};"></span>6~7시간 <span class="mrsl-legend-val">${counts[2]}일</span></div>
          <div class="mrsl-legend-row"><span class="mrsl-legend-dot" style="background:${buckets[1].color};"></span>5~6시간 <span class="mrsl-legend-val">${counts[1]}일</span></div>
          <div class="mrsl-legend-row"><span class="mrsl-legend-dot" style="background:${buckets[0].color};"></span>5시간 미만 <span class="mrsl-legend-val">${counts[0]}일</span></div>
        </div>
      </div>
    </div>
    <div class="mrsl-top-item">
      <div class="mrsl-top-label">지난달 대비</div>
      <div class="mrsl-cmp">${cmpHtml}</div>
    </div>
  </div>
  <div class="mrsl-stat-row">
    <div class="mrsl-stat"><div class="v">${Math.floor(avgMin/60)}.${Math.round((avgMin%60)/60*10)}h</div><div class="l">평균 수면</div></div>
    <div class="mrsl-stat"><div class="v">${avgScore!=null?avgScore+'점':'-'}</div><div class="l">평균 컨디션</div></div>
    <div class="mrsl-stat"><div class="v">${reg?reg.score+'점':'-'}</div><div class="l">규칙성</div></div>
  </div>
  <div id="mrp-sleep-ai" style="margin-top:0;"></div>`;

  // 수면 해석 — Claude 월간 리포트 수면 카드 해석 우선, 없으면 예전에 저장된 AI 문장만(새로 생성하지 않음, 2026-12-04)
  const aiEl=document.getElementById('mrp-sleep-ai');
  if(await _mrpShowClaudeIns('sleep',aiEl)){aiEl.firstChild&&aiEl.firstChild.classList.add('mt');return;}
  if(cacheRow&&cacheRow.content){
    await _ensureBareonbatangLoaded();
    aiEl.innerHTML=`<div class="mrsl-ai-text">${escapeHtml(cacheRow.content)}</div>`;
    return;
  }
  aiEl.innerHTML='';
}

function renderMrpRhythm(rblocks,prevRblocks){
  const el=document.getElementById('mrp-rhythm');
  const durByCat=(blocks)=>{
    const d={};let total=0;const dayCount={};const daysSeen={};
    blocks.forEach(b=>{
      if(!b.start_time||!b.end_time)return;
      const s=_paceParseHM(b.start_time),e=_paceParseHM(b.end_time);
      if(isNaN(s)||isNaN(e))return;
      let dur=e-s;if(dur<0)dur+=1440;
      if(dur<=0)return;
      d[b.cat]=(d[b.cat]||0)+dur;total+=dur;
      // 본앱 월간리포트와 동일 기준: 일평균의 분모는 "그 카테고리가 실제로 기록된 날짜 수"(전체 월 일수 아님)
      daysSeen[b.cat]=daysSeen[b.cat]||new Set();
      daysSeen[b.cat].add(b.date_key);
    });
    Object.keys(daysSeen).forEach(k=>{dayCount[k]=daysSeen[k].size;});
    return {d,total,dayCount};
  };
  const cur=durByCat(rblocks);
  const prev=durByCat(prevRblocks);
  if(!cur.total){el.innerHTML='<div class="empty-msg">기록된 리듬이 없어요</div>';return;}

  // 전월 실제 기록일수가 너무 적으면(예: 그 달 사용을 늦게 시작한 경우) "전월 대비"가 왜곡되어 거의 모든 항목이
  // 폭증/폭감으로 보이는 문제가 있었음 — 전월 기록일수가 7일 미만이면 비교 자체를 생략.
  const prevRecordedDays=new Set(prevRblocks.map(b=>b.date_key)).size;
  const showCompare=prevRecordedDays>=7;

  const sorted=Object.keys(cur.d).filter(k=>cur.d[k]>0).sort((a,b)=>cur.d[b]-cur.d[a]);
  let barHtml=`<div class="mrp-rhythm-bar">`;
  sorted.forEach(k=>{
    const c=RHYTHM_CATS[k];if(!c)return;
    barHtml+=`<div class="mrp-rhythm-seg" style="width:${cur.d[k]/cur.total*100}%;background:${c.color};"><i class="ti ${c.icon}"></i></div>`;
  });
  barHtml+=`</div>`;

  // 누계와 일평균을 한 줄에, 2열 그리드로 배치(공간 절약)
  // 전월 대비는 "+3시간 20분"처럼 풀어쓰면 한 줄이 너무 길어져 "-39H"처럼 반올림 시간 단위로 축약.
  // 색상은 이달의 숫자 카드(mrp-stat-delta)와 동일한 up/down 팔레트 재사용.
  const listHtml=`<div class="mrp-rhythm-list">`+sorted.map(k=>{
    const c=RHYTHM_CATS[k];
    const diff=cur.d[k]-(prev.d[k]||0);
    const diffH=Math.round(diff/60);
    const diffTxt=(showCompare&&Math.abs(diff)>=60)?` · <span class="mrp-rhythm-delta ${diff>0?'up':'down'}">${diff>0?'+':'−'}${Math.abs(diffH)}H</span>`:'';
    const avgMin=cur.d[k]/(cur.dayCount[k]||1);
    return `<div class="mrp-rhythm-item"><span class="dot" style="background:${c.color};"></span><span class="lbl">${c.label}</span><span class="val">${_fmtDur(cur.d[k])} · 일${_fmtDur(avgMin)}${diffTxt}</span></div>`;
  }).join('')+`</div>`;

  el.innerHTML=barHtml+listHtml+(showCompare?'':'<div class="empty-msg" style="text-align:left;padding:8px 2px 0;">전월 기록이 적어 전월 대비 비교는 생략했어요</div>');
}

// 이 달의 리듬 분석 — 순수하게 카테고리별 시간 배분(리듬)의 이야기만 다룸. 목표/미션 연결이나 "마디(전환점)" 개념은
// 다루지 않음(이전엔 "마디"로 목표×리듬을 엮었으나, 각 프롬프트가 겹치지 않게 역할을 분리하며 리듬 전용으로 재정의함, 2026-08-22).
// 캐시가 있으면 그대로 쓰고, 없고 API 키가 있으면 그 자리에서 1회 생성(아카이브 페이지를 실제로 열었을 때만 생성 — 자동 발행 없음).
async function renderMrpMilestones(mk,rblocks,prevRblocks,weeksInMonth,wcRowsList,cacheRow,prevWcRowsList,heroComment,refContext){
  const el=document.getElementById('mrp-milestones');

  const renderText=async(text)=>{
    if(!text){el.innerHTML='';return;}
    await _ensureBareonbatangLoaded();
    el.innerHTML=`<div class="mrp-rhythm-ai-text">${escapeHtml(text)}</div>`;
  };

  // 리듬 해석 — Claude 월간 리포트 '하루의 시간 쓰임' 해석 우선, 없으면 예전에 저장된 AI 문장만(새로 생성하지 않음, 2026-12-04)
  if(await _mrpShowClaudeIns('rhythm',el))return;
  if(cacheRow&&cacheRow.content){
    try{
      const parsed=JSON.parse(cacheRow.content);
      renderText(typeof parsed==='string'?parsed:(parsed&&parsed.text)||'');
    }catch(e){renderText(cacheRow.content);}
    return;
  }
  el.innerHTML='';
}
// ai_cache 테이블 upsert — 본앱 aiCacheSet과 동일한 패턴(만료 없이 영구 보관, 그 달 데이터는 확정된 과거라 안 바뀜)
async function supaUpsertAiCache(cacheKey,content){
  try{
    await fetch(SUPA_URL+'/rest/v1/ai_cache',{
      method:'POST',
      headers:supaHeaders({'Content-Type':'application/json','Prefer':'resolution=merge-duplicates'}),
      body:JSON.stringify({cache_key:cacheKey,content})
    });
  }catch(e){/* 저장 실패해도 화면엔 이미 표시된 상태라 조용히 무시 */}
}

function renderMrpWeeklyMissions(weeksInMonth,wcRowsList){
  const el=document.getElementById('mrp-missions');
  const blocks=weeksInMonth.map((wk,idx)=>{
    const rows=wcRowsList[idx];
    const row=rows&&rows[0];
    const lines=(row&&Array.isArray(row.lines))?row.lines.filter(l=>l&&l.text&&l.text.trim()):[];
    if(!lines.length)return null;
    const wkStart=new Date(wk+'T00:00:00');
    const wkEnd=new Date(wkStart);wkEnd.setDate(wkStart.getDate()+6);
    const isOngoing=wkEnd>=new Date(new Date().toDateString());
    const lineHtml=lines.map(l=>{
      const days=Array.isArray(l.days)?l.days:[];
      const pct=Math.round(days.filter(Boolean).length/7*100);
      return `<div class="mrp-wc-line"><span class="txt">${escapeHtml(l.text)}</span><span class="pct">${pct}%</span></div>`;
    }).join('');
    return `<div class="mrp-week-block"><div class="mrp-week-head"><span class="wk">${idx+1}주차 · ${_weekRangeLabel(wk)}</span>${isOngoing?'<span class="mrp-week-ongoing">진행중</span>':''}</div>${lineHtml}</div>`;
  }).filter(Boolean);
  el.innerHTML=blocks.length?blocks.join(''):'<div class="empty-msg">이 달엔 작성한 주간 미션이 없어요</div>';
}

// 이 달의 콘텐츠 — 전월대비 뷰(A안). 제목 옆에 이미 이번 달 총 시간이 노출되므로 여기선 총량 증감만 짧게,
// 그 아래 ①카테고리별 시간 미니바+증감 ②완결 편수 비교. 시간·편수 모두 동일 기준(_mrpContentsInRange,
// end_date 기준 월 범위)으로 걸러진 inRange/inRangePrev를 그대로 재사용 — 영화는 러닝타임 고정 집계.
// 음악은 시청시간 데이터가 없어 시간 비교에서는 제외하고, 편수 비교에는 포함.
function renderMrpContentsCmp(t,prevRblocks,inRangePrev,inRange,prevContents){
  const el=document.getElementById('mrp-contents-cmp');
  if(!el)return;
  const prevT=_calcWatchTimeByCat(prevRblocks||[],inRangePrev||[],prevContents);
  if(prevT.total<=0&&t.total<=0){
    el.innerHTML='<div class="empty-msg" style="text-align:left;">이 달·지난달 모두 감상 기록이 없어요</div>';
    return;
  }
  // ① 총 시청시간 증감(제목 옆 총 시간과 중복되므로 큰 숫자 없이 증감만, 위로 바싹 붙임)
  const totalDiff=t.total-prevT.total;
  const totalDir=totalDiff>0?'up':(totalDiff<0?'down':'flat');
  const totalArrow=totalDir==='up'?'ti-arrow-up':(totalDir==='down'?'ti-arrow-down':'ti-minus');
  const totalSign=totalDiff>0?'+':(totalDiff<0?'-':'');
  const headlineHtml=prevT.total>0?`
    <div class="mrp-cc-headline">
      <span class="mrp-cc-headline-diff ${totalDir}"><i class="ti ${totalArrow}" style="font-size:12px;" aria-hidden="true"></i>${totalSign}${_fmtDur(Math.abs(totalDiff))}</span>
    </div>`:'';
  // ② 카테고리별 시간 미니바 + 증감(음악 제외 — 시간 데이터 없음)
  const CATS=[
    {cat:'drama',label:'드라마',icon:'ti-device-tv',color:'rgba(var(--pal-pink-rgb),1)',cur:t.drama,prev:prevT.drama},
    {cat:'movie',label:'영화',icon:'ti-movie',color:'rgba(var(--pal-sky-rgb),1)',cur:t.movie,prev:prevT.movie},
    {cat:'book',label:'독서',icon:'ti-book',color:'rgba(var(--pal-yellow-rgb),1)',cur:t.book,prev:prevT.book}
  ];
  const timeRows=CATS.filter(r=>r.cur>0||r.prev>0);
  const maxMin=Math.max(1,...timeRows.map(r=>Math.max(r.cur,r.prev)));
  const mkBarRow=(r)=>{
    const diff=r.cur-r.prev;
    const dir=diff>0?'up':(diff<0?'down':'flat');
    const arrow=dir==='up'?'ti-arrow-up':(dir==='down'?'ti-arrow-down':'ti-minus');
    const sign=diff>0?'+':(diff<0?'-':'');
    return `<div class="mrp-cc-row">
      <span class="mrp-cc-row-label"><i class="ti ${r.icon}" style="color:${r.color};font-size:13px;margin-right:4px;" aria-hidden="true"></i>${r.label}</span>
      <div class="mrp-cc-bars">
        <div class="mrp-cc-bar-track"><div class="mrp-cc-bar mrp-cc-bar-cur" style="width:${Math.round(r.cur/maxMin*100)}%;background:${r.color};"></div></div>
        <div class="mrp-cc-bar-track"><div class="mrp-cc-bar mrp-cc-bar-prev" style="width:${Math.round(r.prev/maxMin*100)}%;"></div></div>
      </div>
      <span class="mrp-cc-row-val ${dir}"><i class="ti ${arrow}" style="font-size:10px;" aria-hidden="true"></i>${sign}${_fmtDur(Math.abs(diff))}</span>
    </div>`;
  };
  const timeSectionHtml=timeRows.length?`
    <div class="mrp-cc-sec-title">감상 시간</div>
    ${timeRows.map(mkBarRow).join('')}
    <div class="mrp-cc-legend"><span><i class="mrp-cc-legend-dot cur"></i>이번 달</span><span><i class="mrp-cc-legend-dot prev"></i>지난달</span></div>`:'';
  // ③ 완결 편수 비교 — renderMrpContents 목록 뷰가 이미 월 범위로 판정해둔 inRange/inRangePrev를 그대로 셈(로직 이중화 방지).
  // 카테고리별 단위: 드라마=편, 영화=편, 독서=권, 음악=곡
  const countCat=(list,cat)=>(list||[]).filter(c=>c.content_cat===cat).length;
  const CAT_META4=[
    {cat:'drama',label:'드라마',icon:'ti-device-tv',color:'rgba(var(--pal-pink-rgb),1)',unit:'편'},
    {cat:'movie',label:'영화',icon:'ti-movie',color:'rgba(var(--pal-sky-rgb),1)',unit:'편'},
    {cat:'book',label:'독서',icon:'ti-book',color:'rgba(var(--pal-yellow-rgb),1)',unit:'권'},
    {cat:'music',label:'음악',icon:'ti-music',color:'rgba(210,175,225,1)',unit:'곡'}
  ];
  const countRows=CAT_META4.map(m=>({...m,cur:countCat(inRange,m.cat),prev:countCat(inRangePrev,m.cat)})).filter(r=>r.cur>0||r.prev>0);
  const countSectionHtml=countRows.length?`
    <div class="mrp-cc-sec-title">완결 편수</div>
    <div class="mrp-cc-count-grid">
      ${countRows.map(r=>{
        const diff=r.cur-r.prev;
        const dir=diff>0?'up':(diff<0?'down':'flat');
        const sign=diff>0?'+':(diff<0?'-':'');
        return `<div class="mrp-cc-count-cell">
          <i class="ti ${r.icon}" style="color:${r.color};font-size:14px;" aria-hidden="true"></i>
          <span class="mrp-cc-count-label">${r.label}</span>
          <span class="mrp-cc-count-val">${r.cur}${r.unit}</span>
          <span class="mrp-cc-count-diff ${dir}">${diff!==0?sign+Math.abs(diff):'-'}</span>
        </div>`;
      }).join('')}
    </div>`:'';
  if(prevT.total<=0){
    el.innerHTML=headlineHtml+timeSectionHtml+countSectionHtml+'<div class="empty-msg" style="text-align:left;margin-top:8px;">지난달 기록이 적어 시간 비교는 참고용이에요</div>';
    return;
  }
  el.innerHTML=headlineHtml+timeSectionHtml+countSectionHtml;
}

// 완결(또는 등록) 여부를 월 범위로 판정 — renderMrpContents 목록 뷰와 renderMrpContentsCmp 편수 비교가 공유
function _mrpContentsInRange(contents,startDk,endDk){
  return (contents||[]).filter(c=>{
    if(c.content_cat==='music')return c.start_date&&c.start_date>=startDk&&c.start_date<=endDk;
    if(!_isContentFinished(c))return false;
    return c.end_date&&c.end_date>=startDk&&c.end_date<=endDk;
  });
}
// 이 달에 멈췄다가 나중에 다시 이어 본 콘텐츠 — 목록엔 '멈춤 · 재개일'로 남기되 완결 편수·시간 집계엔 넣지 않음(본앱 월간 리포트와 같은 규칙)
function _mrpPausedInRange(contents,startDk,endDk,inRange){
  const seen=new Set((inRange||[]).map(c=>c.client_id||c.id));
  const out=[];
  (contents||[]).forEach(c=>{
    if(c.content_cat==='music'||seen.has(c.client_id||c.id))return;
    const p=(Array.isArray(c.pause_history)?c.pause_history:[]).find(x=>x&&x.stoppedAt&&x.resumedAt&&x.stoppedAt>=startDk&&x.stoppedAt<=endDk);
    if(p)out.push({...c,_paused:p});
  });
  return out;
}
function renderMrpContents(contents,startDk,endDk,rblocks,prevContents,prevRblocks,prevStartDk,prevEndDk){
  const el=document.getElementById('mrp-contents');
  const inRange=_mrpContentsInRange(contents,startDk,endDk);
  const pausedInRange=_mrpPausedInRange(contents,startDk,endDk,inRange);
  // 탭 행(카드 제목 옆) 총 감상 시간 — 드라마/독서는 리듬 기록, 영화는 러닝타임(total_unit) 고정 집계.
  // 영화의 월 소속은 완결편수와 동일하게 end_date 기준(_mrpContentsInRange)이라 inRange를 그대로 재사용 —
  // 등록월(month_key) 기준 별도 필터를 쓰던 예전 방식은 두 기준이 어긋나는 버그를 반복적으로 만들어 폐기(2026-08-27).
  const t=_calcWatchTimeByCat(rblocks||[],inRange,contents);
  const totalEl=document.getElementById('mrp-contents-total');
  if(totalEl)totalEl.textContent=t.total>0?_fmtDur(t.total):'';
  // 카드 진입/월 이동 시 뷰는 항상 '목록'으로 리셋 — 제목·표시 상태를 함께 맞춤
  _mrpContentsView='list';
  const titleTextEl=document.getElementById('mrp-contents-title-text');
  if(titleTextEl)titleTextEl.textContent='이 달의 콘텐츠';
  document.getElementById('mrp-contents').style.display='';
  const cmpElToggle=document.getElementById('mrp-contents-cmp');
  if(cmpElToggle)cmpElToggle.style.display='none';
  // 전월대비 뷰 — 완결 편수·시간 계산 모두 동일한 월 범위 판정(_mrpContentsInRange, end_date 기준) 하나로 통일.
  const inRangePrev=(prevStartDk&&prevEndDk)?_mrpContentsInRange(prevContents,prevStartDk,prevEndDk):[];
  renderMrpContentsCmp(t,prevRblocks,inRangePrev,inRange,prevContents);
  if(!inRange.length&&!pausedInRange.length){el.innerHTML='<div class="empty-msg">이 달엔 기록한 콘텐츠가 없어요</div>';return;}
  // 카테고리(드라마/책/영화/음악) 순서 고정 그룹핑 — 그룹 내부는 기존처럼 최신순 유지
  const CAT_ORDER=['drama','book','movie','music'];
  const groups={};
  inRange.forEach(c=>{(groups[c.content_cat]=groups[c.content_cat]||[]).push(c);});
  pausedInRange.forEach(c=>{(groups[c.content_cat]=groups[c.content_cat]||[]).push(c);}); // 목록 맨 아래에 붙고, 개수에선 빠짐
  const timeByCat={drama:t.drama,movie:t.movie,book:t.book};
  const maxCatMin=Math.max(t.drama,t.movie,t.book,1); // 그룹간 미니바 길이를 서로 비교 가능하게 같은 축(최댓값) 기준으로 정규화
  const html=CAT_ORDER.filter(cat=>groups[cat]&&groups[cat].length).map(cat=>{
    const meta=CAT_ICON_META[cat]||{icon:'ti-stack-2',bg:'rgba(150,150,150,1)',iconColor:'#fff',label:cat};
    const lines=groups[cat].slice(0,30).map(c=>`
      <div class="mrp-content-line">
        <span style="display:flex;align-items:center;min-width:0;overflow:hidden;"><span class="dot" style="background:${_mrpCatDotColor(c.content_cat)};"></span><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(c.title||'')}</span></span>
        <span class="st">${_mrpStatusLabel(c)}</span>
      </div>`).join('');
    const catMin=timeByCat[cat]||0;
    const timeHtml=catMin>0?`<div class="mrp-content-group-time-wrap"><div class="mrp-content-group-time-bar-wrap"><div class="mrp-content-group-time-bar" style="width:${Math.round(catMin/maxCatMin*100)}%;background:${meta.bg};"></div></div><span class="mrp-content-group-time-val">${_fmtDur(catMin)}</span></div>`:'';
    return `<div class="mrp-content-group">
      <div class="mrp-content-group-head"><i class="ti ${meta.icon}" style="color:${meta.bg};" aria-hidden="true"></i><span>${meta.label}</span><span class="mrp-content-group-count">${groups[cat].filter(c=>!c._paused).length}</span>${timeHtml}</div>
      ${lines}
    </div>`;
  }).join('');
  el.innerHTML=html;
}

function renderMrpReportLinks(weeksInMonth,mk){
  const el=document.getElementById('mrp-report-links');
  const cards=weeksInMonth.map((wk,idx)=>{
    return `<div class="mrp-link-card" onclick="openWeeklyReviewDetail('${wk}','${idx+1}주차')"><i class="ti ti-sparkles" style="font-size:12px;color:var(--pal-lavender-border);" aria-hidden="true"></i><span class="wk">${idx+1}주차</span><span class="range">${_weekRangeLabel(wk)}</span></div>`;
  });
  el.innerHTML=cards.length?`<div class="mrp-links-grid">${cards.join('')}</div>`:'<div class="empty-msg">이 달엔 발행된 주간 리포트가 없어요</div>';
}

// 이 달의 콘텐츠 카드 — 목록/전월대비 뷰 전환. 별도 배너 없이 카드 제목("이 달의 콘텐츠"/"전월 대비 감상 시간") 클릭으로 토글.
let _mrpContentsView='list';
function toggleMrpContentsView(){
  _mrpContentsView=_mrpContentsView==='list'?'cmp':'list';
  const titleTextEl=document.getElementById('mrp-contents-title-text');
  if(titleTextEl)titleTextEl.textContent=_mrpContentsView==='list'?'이 달의 콘텐츠':'전월 대비 감상 시간';
  document.getElementById('mrp-contents').style.display=_mrpContentsView==='list'?'':'none';
  document.getElementById('mrp-contents-cmp').style.display=_mrpContentsView==='cmp'?'':'none';
}

// ══════════════════════════════════════════════════════════
// 화면별 좌우 스와이프 이동 — 오늘 → 주간 → 월간 → 통계 → 연간 순으로 탭 자체를 순환 이동
// ══════════════════════════════════════════════════════════
(function setupSwipeNav(){
  const wrap=document.querySelector('.main-wrap');
  if(!wrap)return;
  const TAB_ORDER=['today','week','month','reports','yearly'];
  let startX=0,startY=0,tracking=false;
  const SWIPE_MIN_DIST=60; // 스와이프로 인정할 최소 가로 이동거리(px)
  const SWIPE_MAX_VERTICAL=50; // 이보다 세로로 많이 움직이면 스크롤 의도로 보고 무시
  wrap.addEventListener('touchstart',e=>{
    if(e.touches.length!==1)return;
    // 리포트탭의 습관/메모 그리드, 콘텐츠 타임라인의 날짜 트랙은 자체 가로 스크롤이 있어, 그 안에서 시작된 터치는 탭 이동 스와이프로 취급하지 않음
    if(e.target.closest&&e.target.closest('.report-box-grid, .tt-date-scroll, .tt-head-scroll')){tracking=false;return;}
    startX=e.touches[0].clientX;startY=e.touches[0].clientY;tracking=true;
  },{passive:true});
  wrap.addEventListener('touchend',e=>{
    if(!tracking)return;tracking=false;
    const endX=e.changedTouches[0].clientX,endY=e.changedTouches[0].clientY;
    const dx=endX-startX,dy=endY-startY;
    if(Math.abs(dx)<SWIPE_MIN_DIST||Math.abs(dy)>SWIPE_MAX_VERTICAL)return;
    const curIdx=TAB_ORDER.indexOf(_currentTab);
    if(curIdx===-1)return; // 설정탭 등 순환 대상 밖이면 무시
    const dir=dx<0?1:-1; // 왼쪽으로 스와이프 → 다음 탭, 오른쪽으로 스와이프 → 이전 탭
    const nextIdx=curIdx+dir;
    if(nextIdx<0||nextIdx>=TAB_ORDER.length)return; // 양 끝에서는 순환하지 않고 멈춤
    switchTab(TAB_ORDER[nextIdx]);
  },{passive:true});
})();

// ══════════════════════════════════════════════════════════
// 연간탭 내부 서브뷰(요약→습관→콘텐츠→리듬→수면) 좌우 스와이프 전환 — 위 setupSwipeNav와 동일 패턴,
// 대상만 상단 탭이 아니라 .yr-tab-chip 순서로. 연간탭이 열려있을 때만 동작(2026-08).
// ══════════════════════════════════════════════════════════
(function setupYrSwipeNav(){
  const wrap=document.getElementById('tab-yearly');
  if(!wrap)return;
  let startX=0,startY=0,tracking=false;
  const SWIPE_MIN_DIST=60;
  const SWIPE_MAX_VERTICAL=50;
  wrap.addEventListener('touchstart',e=>{
    if(e.touches.length!==1||_currentTab!=='yearly'){tracking=false;return;}
    // 감상 아카이브 갤러리, 코멘트 타임라인처럼 자체 가로 스크롤이 있는 영역은 뷰 전환 스와이프로 취급하지 않음
    if(e.target.closest&&e.target.closest('.yr-cgrid-scroll')){tracking=false;return;}
    startX=e.touches[0].clientX;startY=e.touches[0].clientY;tracking=true;
  },{passive:true});
  wrap.addEventListener('touchend',e=>{
    if(!tracking)return;tracking=false;
    const endX=e.changedTouches[0].clientX,endY=e.changedTouches[0].clientY;
    const dx=endX-startX,dy=endY-startY;
    if(Math.abs(dx)<SWIPE_MIN_DIST||Math.abs(dy)>SWIPE_MAX_VERTICAL)return;
    const chips=Array.from(document.querySelectorAll('.yr-tab-chip'));
    const curIdx=chips.findIndex(c=>c.classList.contains('on'));
    if(curIdx===-1)return;
    const dir=dx<0?1:-1; // 왼쪽으로 스와이프 → 다음 뷰, 오른쪽으로 스와이프 → 이전 뷰
    const nextIdx=curIdx+dir;
    if(nextIdx<0||nextIdx>=chips.length)return; // 양 끝에서는 순환하지 않고 멈춤
    const nextChip=chips[nextIdx];
    switchYrView(nextChip,nextChip.dataset.view);
  },{passive:true});
})();

// ══════════════════════════════════════════════════════════
// 코멘트 모아보기(타임라인, 읽기 전용) — 본앱 로직 이식, supaFetch 기반으로 재작성
// 완결 코멘트(contents.review+stars)와 감상 메모(contents.notes[], 2026-08-29 통합)를 함께 모아 보여줌.
// ══════════════════════════════════════════════════════════
let _chNoteTimelineView='date';
let _cgridMode='grid'; // 'grid'(콘텐츠 모아보기) | 'timeline'(로그 모아보기) — 제목을 눌러 전환
function toggleCgridMode(){
  _cgridMode=_cgridMode==='grid'?'timeline':'grid';
  const isTl=_cgridMode==='timeline';
  document.getElementById('cgrid-title-text').textContent=isTl?'로그 모아보기':'콘텐츠 모아보기';
  document.getElementById('cgrid-title-icon').className=`ti ${isTl?'ti-timeline':'ti-stack-2'}`;
  document.getElementById('cgrid-hdr-actions').style.display=isTl?'none':'';
  document.getElementById('note-tl-subtabs').style.display=isTl?'':'none';
  document.getElementById('ch-tl-type-chips').style.display=isTl?'':'none';
  document.getElementById('month-content-grid').style.display=isTl?'none':'';
  document.getElementById('content-note-timeline-list').style.display=isTl?'':'none';
  if(isTl)renderContentNoteTimeline();
}
function switchNoteTimelineView(btn,view){
  _chNoteTimelineView=view;
  document.querySelectorAll('#note-tl-subtabs .rd-tab').forEach(t=>t.classList.remove('on'));
  btn.classList.add('on');
  renderContentNoteTimeline();
}
// 로그 모아보기 타입 필터 — 코멘트(감상메모)/완결(완독·완결 코멘트)/감상로그(진행률·시간), 각각 독립 토글(다중 선택).
// 최소 1개는 항상 켜져 있어야 함(전부 꺼지면 아무것도 안 보이는 혼란 방지).
// 로그 모아보기 타입 필터 — 코멘트(감상메모)/완결(완독·완결 코멘트)/감상로그(진행률·시간), 각각 독립 토글(다중 선택).
// 기본은 전부 off(꺼짐=필터 없음, 전체 표시) — 칩을 누르면 그 타입만 켜져서(강조) 그것만 필터링되어 보임.
// 콘텐츠 모아보기 상태칩(전체→진행중→완결 순환)과 달리, "아무것도 안 누르면 전체"가 기본 화면이라는 게 핵심.
let _chTlTypeFilter={note:false,final:false,log:false};
function toggleChTlTypeFilter(type){
  _chTlTypeFilter[type]=!_chTlTypeFilter[type];
  document.querySelector(`.ch-tl-type-chip[data-type="${type}"]`).classList.toggle('on',_chTlTypeFilter[type]);
  renderContentNoteTimeline();
}
// 이번 달(_monthCalDate)에 속한 콘텐츠의 완결 코멘트/감상 메모/감상로그(그날 진행률·시간)를 함께 수집.
// 2026-09-12: 콘텐츠 모아보기와 동일하게 월단위로 전환(기존엔 최근 6개월을 한번에 로드) — 월간탭 상단 네비게이션과
// 함께 이동하도록 loadMonthTab이 넘겨주는 contentsData(당월+전월 contents)를 그대로 재사용, 없으면 자체 조회.
async function _chCollectNoteSource(contentsData){
  const mk=monthKeyOf(_monthCalDate);
  const startDk=mk+'-01';
  const endDk=mk+'-31';
  const prevMk=monthKeyOf(new Date(_monthCalDate.getFullYear(),_monthCalDate.getMonth()-1,1));
  let contents,prevContents;
  if(contentsData){
    contents=contentsData.cur||[];
    prevContents=contentsData.prev||[];
  }else{
    [contents,prevContents]=await Promise.all([
      supaFetch(`contents?month_key=eq.${mk}`),
      supaFetch(`contents?month_key=eq.${prevMk}`)
    ]);
    contents=contents||[];prevContents=prevContents||[];
  }
  const finals=[]; // {cid,cat,title,poster,stars,review,dk}
  const notes=[]; // {cid,cat,title,dk,text,time,updatedAt}
  // 2026-08-29 통합: 감상 메모는 이제 contents.notes[]에 직접 있음 — 별도 goal_notes 조회/cid 매칭(_resolveBookNoteCids) 불필요.
  contents.forEach(c=>{
    if(c.review&&c.review.trim()){
      finals.push({cid:c.client_id,cat:c.content_cat,title:c.title,poster:c.poster||null,stars:c.stars||0,review:c.review||'',dk:c.end_date||c.start_date||''});
    }
    (c.notes||[]).forEach(n=>{if(n.dk&&n.dk>=startDk&&n.dk<=endDk)notes.push({...n,cid:c.client_id,cat:c.content_cat,poster:c.poster||null});});
  });
  // 감상로그 — 감상시간(rhythm_blocks)과 진행률(content_daily_log)을 날짜+cid 기준으로 병합.
  // 공용 헬퍼(_loadContentLogsAndSessions, 'range' 모드)로 조회 — 콘텐츠 모아보기 상세와 동일 로직 재사용
  // (2026-09-12 통합, 중복 쿼리/범위계산 제거). cid 매칭용 원본은 이번 달+전월 콘텐츠를 함께 사용(전월 등록·
  // 이번달까지 진행중인 콘텐츠의 리듬블록 매칭 실패를 막기 위함) — 단, 실제로 타임라인에 표시되는 대상
  // (finals/notes/logs)은 위에서 이미 이번 달 contents만으로 만들어졌으므로 전월 콘텐츠가 화면에 새로 뜨는 일은 없음.
  const cids=[...new Set(contents.map(c=>c.client_id).filter(Boolean))];
  const {logsByCid,sessByDkCid,sessNoCid}=await _loadContentLogsAndSessions(contents,'range',startDk,endDk,[...contents,...prevContents]);
  const progressByDkCid={};
  Object.values(logsByCid).forEach(rows=>rows.forEach(r=>{progressByDkCid[r.date_key+'|'+r.content_cid]=r;}));
  const contentsByCid=_contentsByCidMap([...contents,...prevContents]);
  const catPrefix={drama:1,movie:1,book:1};
  const logs=[]; // {cid,cat,title,poster,dk,progText,amountText,timeText}
  const buildProgText=(log,cat)=>{
    if(!log||cat==='drama')return{progText:'',amountText:''}; // 드라마는 회차 진행률 표기 생략(시간만 표시) — 요청 반영, 2026-09-12
    const unitLabel=cat==='movie'?'분':'p';
    const progText=log.unit==='percent'?`${log.percent_after!=null?log.percent_after:0}%`:(log.unit_after!=null?`${log.unit_after}${unitLabel}`:'');
    const amountText=log.amount_read>0?(log.unit==='percent'?`+${log.amount_read}%`:`+${log.amount_read}${unitLabel}`):'';
    return{progText,amountText};
  };
  // cid로 확정된 항목 — dk+cid 기준으로 세션 시각(sessByDkCid)과 진행률(progressByDkCid)을 한 번에 합침.
  // 음악 등 리듬 기록 기반이 아닌 카테고리는 catPrefix 체크로 제외(진행률만 있고 시간 세션이 없는 경우 방지).
  // contentsByCid는 전월 콘텐츠까지 포함하지만, 여기서는 cids(=이번달 contents)에 있는 cid만 순회하므로
  // 전월에만 있고 이번달엔 없는 콘텐츠가 로그에 새로 섞여 들어가는 일은 없음.
  const cidSet=new Set(cids);
  const allDkCidKeys=new Set([...Object.keys(sessByDkCid),...Object.keys(progressByDkCid)]);
  allDkCidKeys.forEach(key=>{
    const [dk,cid]=key.split('|');
    if(!cidSet.has(cid))return;
    const c=contentsByCid[cid];
    if(!c||!catPrefix[c.content_cat])return;
    const timeText=_sessionRangesText(sessByDkCid[key]);
    const{progText,amountText}=buildProgText(progressByDkCid[key],c.content_cat);
    if(!timeText&&!progText&&!amountText)return;
    logs.push({cid,cat:c.content_cat,title:c.title,poster:c.poster||null,dk,progText,amountText,timeText});
  });
  // cid 매칭 실패한 리듬 기록(수동추가분 등, 진행률 로그는 애초에 cid 있어야만 저장되므로 시간만 표시)
  sessNoCid.forEach(sess=>{
    if(!catPrefix[sess.cat])return;
    const timeText=_sessionRangesText(sess);
    if(!timeText)return;
    logs.push({cid:null,cat:sess.cat,title:sess.title,poster:null,dk:sess.dk,progText:'',amountText:'',timeText});
  });
  return {finals,notes,logs};
}
async function renderContentNoteTimeline(contentsData){
  const el=document.getElementById('content-note-timeline-list');if(!el)return;
  el.innerHTML='<div class="loading-msg">불러오는 중...</div>';
  const {finals,notes,logs}=await _chCollectNoteSource(contentsData);
  if(!finals.length&&!notes.length&&!logs.length){el.innerHTML='<div class="ch-note-tl-empty">아직 남긴 기록이 없어요</div>';return;}
  // 전부 off(아무 칩도 안 눌린 기본 상태)면 전체 표시, 하나라도 on이면 켜진 타입만 필터링.
  const anyOn=_chTlTypeFilter.note||_chTlTypeFilter.final||_chTlTypeFilter.log;
  const f2=(!anyOn||_chTlTypeFilter.final)?finals:[];
  const n2=(!anyOn||_chTlTypeFilter.note)?notes:[];
  const l2=(!anyOn||_chTlTypeFilter.log)?logs:[];
  if(!f2.length&&!n2.length&&!l2.length){el.innerHTML='<div class="ch-note-tl-empty">선택한 항목이 없어요</div>';return;}
  el.innerHTML=_chNoteTimelineView==='work'?_chRenderNoteTimelineByWork(f2,n2,l2):_chRenderNoteTimelineByDate(f2,n2,l2);
}
// 날짜순 뷰 — 날짜별로 묶어 최신순 정렬, 완결 카드 먼저 + 감상로그·메모는 곁가지로
// 날짜순 뷰 — 날짜별로 묶어 최신순 정렬. 같은 날짜 안에서도 동일 작품(cid)의 로그·메모·완결은
// 하나의 카드로 병합해 보여줌(2026-09-12, 구조 개편) — "동일 콘텐츠의 감상기록과 감상평이 따로 노는" 문제 해결.
// cid 없는 항목(구버전 리듬블록 텍스트 폴백 등)은 병합 대상이 없으므로 기존처럼 개별 행 유지.
function _chRenderNoteTimelineByDate(finals,notes,logs){
  const byDate={};
  const push=(dk,item)=>{if(!dk)return;if(!byDate[dk])byDate[dk]=[];byDate[dk].push(item);};
  finals.forEach(f=>push(f.dk,{...f,__type:'final'}));
  notes.forEach(n=>push(n.dk,{...n,__type:'note'}));
  (logs||[]).forEach(l=>push(l.dk,{...l,__type:'log'}));
  const dks=Object.keys(byDate).sort((a,b)=>b.localeCompare(a));
  return dks.map(dk=>{
    const dispDate=parseInt(dk.slice(5,7),10)+'월 '+parseInt(dk.slice(8,10),10)+'일';
    const items=byDate[dk].slice().sort((a,b)=>(a.time||'').localeCompare(b.time||''));
    // cid 있는 항목은 작품 단위로 그룹핑, cid 없는 항목은 그대로 개별 유지 — 원래 순서(시간순) 보존.
    const groups=[]; // [{cid,items:[...]} | {solo:item}]
    const groupByCid={};
    items.forEach(it=>{
      if(it.cid){
        if(!groupByCid[it.cid]){
          const g={cid:it.cid,items:[]};
          groupByCid[it.cid]=g;
          groups.push(g);
        }
        groupByCid[it.cid].items.push(it);
      }else{
        groups.push({solo:it});
      }
    });
    const showTime=items.length>1;
    const rowsHtml=groups.map(g=>g.solo?_chSoloRowHtml(g.solo,showTime):_chMergedCidRowHtml(g.items)).join('');
    return `<div class="ch-tlA-day">
      <div class="ch-tlA-day-date">${dispDate}</div>
      ${rowsHtml}
    </div>`;
  }).join('');
}
function _chSoloRowHtml(it,showTime){
  return it.__type==='final'?_chFinalRowHtml(it):(it.__type==='log'?_chLogRowHtml(it):_chNoteRowHtml(it,showTime));
}
// 같은 날짜+같은 cid로 묶인 항목들(로그/메모/완결)을 한 행에 합쳐 렌더 — 완결이 있으면 제목줄에 완결뱃지+별점,
// 로그(시간·진행률) 줄이 위, 메모/완결평 텍스트가 아래로 오는 순서(작품별 뷰와 동일한 순서 규칙).
function _chMergedCidRowHtml(items){
  const final=items.find(it=>it.__type==='final');
  const log=items.find(it=>it.__type==='log');
  const note=items.find(it=>it.__type==='note');
  const base=final||log||note;
  const catColor=(WCAL_CAT_META[base.cat]||{}).color||'rgba(140,175,150,0.85)';
  const badgeHtml=final?`<span class="ch-tlA-badge-final">완</span>`:'';
  const starsHtml=(final&&final.stars>0)?`<span class="ch-tlA-stars">${renderStarDisplayHtml(final.stars)}</span>`:'';
  const catTagHtml=!final?`<span class="ch-tlA-cat-tag">${(WCAL_CAT_META[base.cat]||{}).label||''}</span>`:'';
  const titleRowHtml=`${badgeHtml}<span class="ch-tlA-title">${escapeHtml(base.title||'')}</span>${starsHtml}${catTagHtml}`;
  const logLine=log?[log.progText,log.amountText,log.timeText].filter(Boolean).join(' · '):'';
  const logHtml=logLine?`<div class="ch-tlA-text ch-tlA-log-text">${logLine}</div>`:'';
  const textSource=final?final.review:(note?note.text:'');
  const textHtml=textSource?`<div class="ch-tlA-text">${escapeHtml(textSource)}</div>`:'';
  return _chTlRowHtml(catColor,base.poster,titleRowHtml,logHtml+textHtml);
}
// 작품별 뷰 — cid 기준으로 묶음
function _chRenderNoteTimelineByWork(finals,notes,logs){
  const groups={};
  finals.forEach(f=>{
    if(!f.cid)return;
    groups[f.cid]=groups[f.cid]||{cat:f.cat,title:f.title,poster:f.poster,final:null,notes:[],logs:[]};
    groups[f.cid].final=f;
  });
  notes.forEach(n=>{
    if(!n.cid)return;
    groups[n.cid]=groups[n.cid]||{cat:n.cat,title:n.title,poster:n.poster||null,final:null,notes:[],logs:[]};
    if(!groups[n.cid].poster)groups[n.cid].poster=n.poster||null;
    groups[n.cid].notes.push(n);
  });
  (logs||[]).forEach(l=>{
    if(!l.cid)return;
    groups[l.cid]=groups[l.cid]||{cat:l.cat,title:l.title,poster:l.poster||null,final:null,notes:[],logs:[]};
    if(!groups[l.cid].poster)groups[l.cid].poster=l.poster||null;
    groups[l.cid].logs.push(l);
  });
  const cids=Object.keys(groups).sort((a,b)=>{
    const la=groups[a].notes.concat(groups[a].logs).concat(groups[a].final?[groups[a].final]:[]).map(x=>x.dk||x.updatedAt||0).sort().pop()||'';
    const lb=groups[b].notes.concat(groups[b].logs).concat(groups[b].final?[groups[b].final]:[]).map(x=>x.dk||x.updatedAt||0).sort().pop()||'';
    return String(lb).localeCompare(String(la));
  });
  return cids.map(cid=>{
    const g=groups[cid];
    const m=WCAL_CAT_META[g.cat]||{label:''};
    const posterHtml=_wcalPosterThumbHtml(g.cat,g.poster);
    const finalHtml=g.final?
      `<div class="ch-tlB-final-row">${g.final.stars>0?`<div class="ch-tlB-stars">${renderStarDisplayHtml(g.final.stars)}</div>`:''}</div>
       ${g.final.review?`<div class="ch-tlB-final-text">${escapeHtml(g.final.review)}</div>`:''}`
      :'';
    const progressBadgeHtml=g.final?'':'<span class="status-badge">진행중</span>';
    // 같은 날짜에 로그와 메모가 모두 있으면 한 항목에 합쳐서 표시 — 로그(진행률·시간) 줄이 위, 코멘트가 아래.
    const logsByDk={};g.logs.forEach(l=>{logsByDk[l.dk]=l;});
    const notesByDk={};g.notes.forEach(n=>{notesByDk[n.dk]=n;});
    const allDks=[...new Set([...Object.keys(logsByDk),...Object.keys(notesByDk)])].sort((a,b)=>b.localeCompare(a));
    const notesHtml=allDks.length?`<div class="ch-tlB-notes">${allDks.map(dk=>{
      const dispDate=parseInt(dk.slice(5,7),10)+'/'+parseInt(dk.slice(8,10),10);
      const l=logsByDk[dk],n=notesByDk[dk];
      const logLine=l?[l.progText,l.amountText,l.timeText].filter(Boolean).join(' · '):'';
      const logHtml=logLine?`<div class="ch-tlB-note-log">${logLine}</div>`:'';
      const noteHtml=n?`<div class="ch-tlB-note-text">${escapeHtml(n.text||'')}</div>`:'';
      return `<div class="ch-tlB-note-item"><div class="ch-tlB-note-date">${dispDate}</div><div>${logHtml}${noteHtml}</div></div>`;
    }).join('')}</div>`:'';
    return `<div class="ch-tlB-card">
      <div class="ch-tlB-top">
        ${posterHtml}
        <div class="ch-tlB-body">
          <div class="ch-tlB-title-row"><div class="ch-tlB-title">${escapeHtml(g.title||'')}</div><div class="ch-tlB-cat">${m.label}</div>${progressBadgeHtml}</div>
          ${finalHtml}
        </div>
      </div>
      ${notesHtml}
    </div>`;
  }).join('');
}
function _wcalPosterThumbHtml(cat,poster){
  const m=WCAL_CAT_META[cat]||{icon:'ti-stack-2'};
  if(poster)return `<img src="${poster}" style="width:32px;height:44px;border-radius:5px;object-fit:cover;flex-shrink:0;" />`;
  return `<div style="width:32px;height:44px;border-radius:5px;background:var(--card);flex-shrink:0;display:flex;align-items:center;justify-content:center;"><i class="ti ${m.icon}" style="color:var(--tm);font-size:13px;" aria-hidden="true"></i></div>`;
}
// 코멘트/완결/감상로그 3종 행이 공유하는 공통 wrapper(도트+포스터+본문 구조).
// titleRowHtml/bodyHtml만 타입별로 다르게 넣어 조립 — 2026-09-11 중복 제거 통합.
function _chTlRowHtml(catColor,poster,titleRowHtml,bodyHtml){
  const posterHtml=`<img class="ch-tlA-poster" src="${poster||''}" style="${poster?'':'background:var(--card);'}" alt="">`;
  return `<div class="ch-tlA-row">
    <div class="ch-tlA-dot" style="background:${catColor};"></div>
    <div class="ch-tlA-content">
      ${posterHtml}
      <div class="ch-tlA-main">
        <div class="ch-tlA-title-row">${titleRowHtml}</div>
        ${bodyHtml}
      </div>
    </div>
  </div>`;
}
function _chFinalRowHtml(f){
  const catColor=(WCAL_CAT_META[f.cat]||{}).color||'rgba(140,175,150,0.85)';
  const titleRowHtml=`<span class="ch-tlA-badge-final">완</span><span class="ch-tlA-title">${escapeHtml(f.title||'')}</span>${f.stars>0?`<span class="ch-tlA-stars">${renderStarDisplayHtml(f.stars)}</span>`:''}`;
  const bodyHtml=f.review?`<div class="ch-tlA-text">${escapeHtml(f.review)}</div>`:'';
  return _chTlRowHtml(catColor,f.poster,titleRowHtml,bodyHtml);
}
function _chNoteRowHtml(n,showTime){
  const m=WCAL_CAT_META[n.cat]||{label:'',color:'rgba(140,175,150,0.85)'};
  const timeHtml=(showTime&&n.time)?`<span class="ch-tlA-time">${n.time}</span>`:'';
  const titleRowHtml=`${timeHtml}<span class="ch-tlA-title">${escapeHtml(n.title||'')}</span><span class="ch-tlA-cat-tag">${m.label}</span>`;
  const bodyHtml=`<div class="ch-tlA-text">${escapeHtml(n.text||'')}</div>`;
  return _chTlRowHtml(m.color,n.poster,titleRowHtml,bodyHtml);
}
// 감상로그 행 — 코멘트/메모가 없는 순수 진행률·감상시간 기록. 도트는 다른 타입과 동일하게 카테고리색 사용(2026-09-11).
function _chLogRowHtml(l){
  const m=WCAL_CAT_META[l.cat]||{label:'',color:'rgba(140,175,150,0.85)'};
  const titleRowHtml=`<span class="ch-tlA-title">${escapeHtml(l.title||'')}</span><span class="ch-tlA-cat-tag">${m.label}</span>`;
  const metaLine=[l.progText,l.amountText,l.timeText].filter(Boolean).join(' · ');
  const bodyHtml=`<div class="ch-tlA-text ch-tlA-log-text">${metaLine}</div>`;
  return _chTlRowHtml(m.color,l.poster,titleRowHtml,bodyHtml);
}

// ══════════════════════════════════════════════════════════════════════════
// 연간탭 (Yearly Tab)
// 아래는 tablet.js 본체의 확장부로, 독립 모듈이 아니라 위 함수들과 동일한
// 전역 스코프에서 동작하며 supaFetch/escapeHtml/RHYTHM_CATS 등 본체 유틸을 그대로 재사용함.
// (기존 yearly-report.js 파일을 여기 병합 — 2026-08)
// ══════════════════════════════════════════════════════════════════════════

// ══════════════════════════════════════════════════════════
// 연간탭(yearly) 세부 함수 모음
// 기존 앱 헬퍼를 최대한 재사용하고, 신규 로직은 "연간탭 전용"으로 명시.
//
// 재사용하는 기존 함수/상수 (신규 작성 없음, 그대로 호출):
//   supaFetch, monthKeyOf, weekKeyOf, pad, dateKey, escapeHtml
//   RHYTHM_CATS, CAT_ICON_META, HABIT_ICON_RULES
//   getHabitIcon, getHabitIconColor
//   getSleepScoreLevel, calcSleepRegularity, _sleepStatsOf, _sleepDurMinOf
//   _rhythmDurByCat, _rhythmSumCatMin, _fmtDur
//   _mrpContentsInRange, countContentsCompletedInRange
//   SLEEP_GOAL_MIN, SLEEP_SCORE_LEVELS
//
// 신규로 만든 것 (연간탭에만 필요, 이 파일에 정의):
//   quarterRangeOf                              — 분기 개념(기존 앱엔 없었음)
//   _yrCoreWindowStat                           — 코어 회복구간(23~02시) 점유율
//   _yrSleepDurationBuckets                     — 수면시간 4구간 분포
//   _yrCoreVsDurationComment                    — 코어구간×수면시간, 룰 기반 3~4단계 코멘트(비-API)
// ══════════════════════════════════════════════════════════

// ── 분기 유틸 (기존 monthKeyOf/weekKeyOf와 동일한 스타일로 신규 추가) ──
function quarterRangeOf(y,q){
  // q: 1~4. 반환: {startMonth(0-index), endMonth(0-index), label}
  const startMonth=(q-1)*3;
  return {startMonth,endMonth:startMonth+2,label:`${startMonth+1}~${startMonth+3}월`};
}
// 연초부터 지금까지 존재하는 분기 목록(미래 분기는 제외) — 분기 카드 렌더링에 사용
function listQuartersUpTo(y,mo){
  const curQ=Math.floor(mo/3)+1;
  const qs=[];
  for(let q=1;q<=4;q++)qs.push({q,y,isFuture:q>curQ,isCurrent:q===curQ});
  return qs;
}

// ── 연간탭 진입/이탈 — switchTab('yearly')를 그대로 사용(기존 openYearlyTab 중복 제거, 2026-08) ──
let _yrDate=new Date();
function switchYrView(chipEl,view){
  document.querySelectorAll('.yr-tab-chip').forEach(c=>c.classList.remove('on'));
  document.querySelectorAll('.yr-view').forEach(v=>v.classList.remove('on'));
  chipEl.classList.add('on');
  document.getElementById('view-'+view).classList.add('on');
  window.scrollTo({top:0,behavior:'smooth'});
  // 콘텐츠뷰는 숨겨진 상태(display:none)에서는 아카이브 실측 높이가 0으로 잡히므로,
  // 뷰가 실제로 보이게 된 직후 한 번 더 동기화(2026-08, 서브탭 전환 시 월그리드 높이가 안 맞던 문제 수정).
  if(view==='content')requestAnimationFrame(()=>syncYrContentHeight());
}

// ── 데이터 로드 (기존 loadMonthlyReportPage와 동일하게 Promise.all 병렬 조회) ──
async function loadYearlyTab(){
  // 다른 탭(오늘/주간/월간)에 갔다가 돌아왔을 때 마지막으로 보던 서브뷰(습관/콘텐츠 등)가 아니라
  // 항상 전체요약부터 보이게 리셋 — switchYrView와 동일한 방식으로 chip/view의 on 상태를 되돌림(2026-08).
  const summaryChip=document.querySelector('.yr-tab-chip[data-view="summary"]');
  if(summaryChip){
    document.querySelectorAll('.yr-tab-chip').forEach(c=>c.classList.remove('on'));
    document.querySelectorAll('.yr-view').forEach(v=>v.classList.remove('on'));
    summaryChip.classList.add('on');
    document.getElementById('view-summary').classList.add('on');
  }
  window.scrollTo({top:0});

  const y=_yrDate.getFullYear();
  const now=new Date();
  const startDk=`${y}-01-01`;
  const endDk=dateKey(now.getFullYear()===y?now:new Date(y,11,31));
  const elapsedMonths=(now.getFullYear()===y?now.getMonth():11)+1;

  const [todos,memos,onelineRows,sleepRows,habits,habitChecks,rblocks,contents,goalRows,vacationRanges,bodyRecs]=await Promise.all([
    supaFetch(`todos?date_key=gte.${startDk}&date_key=lte.${endDk}&select=done,date_key`),
    supaFetch(`memos?date_key=gte.${startDk}&date_key=lte.${endDk}&select=id,text`),
    // 하루한줄(goal_notes, note_key='oneline:YYYY-MM-DD') — renderWeekKeywords와 동일하게 메모와 합쳐 집계
    supaFetch(`goal_notes?note_key=like.oneline:${y}*&select=lines`),
    supaFetch(`sleep?date_key=gte.${startDk}&date_key=lte.${endDk}&select=score,sleep_time,wake_time,date_key`),
    supaFetch(`habits?order=sort_order.asc`),
    supaFetch(`habit_checks?date_key=gte.${startDk}&date_key=lte.${endDk}`),
    supaFetch(`rhythm_blocks?date_key=gte.${startDk}&date_key=lte.${endDk}`),
    supaFetch(`contents?or=(status.in.(done,stopped),content_cat.eq.music)&order=created.desc&limit=500`),
    supaFetch(`ai_cache?cache_key=like.quarterly_summary_${y}*&select=cache_key,content`),
    fetchVacationRanges(startDk,endDk),
    // 몸 · 식사 서브탭 — 측정은 전체(작은 표, 올해 첫 측정 직전 기준점 찾기용)
    supaFetch(`body_records?order=date_key.asc&select=date_key,weight,fat_pct,fat_kg,muscle`)
  ]);

  const ctx={y,elapsedMonths,todos:todos||[],memos:memos||[],onelineRows:onelineRows||[],
    sleepRows:sleepRows||[],habits:habits||[],habitChecks:habitChecks||[],rblocks:rblocks||[],
    contents:contents||[],quarterlyCache:goalRows||[],vacationRanges:vacationRanges||[]};

  // 상단 페이지 라벨, 습관탭 인트로 텍스트(연도) — 정적 마크업의 빈 span을 채움
  const periodEl=document.getElementById('yr-period-label');
  if(periodEl)periodEl.textContent=`${y}.01 ~ 누계 (${elapsedMonths}개월)`;
  const habitYearEl=document.getElementById('yr-habit-year');
  if(habitYearEl)habitYearEl.textContent=y;
  const contentYearEl=document.getElementById('yr-content-year');
  if(contentYearEl)contentYearEl.textContent=y;


  renderYrHero(ctx);
  renderYrHabitTab(ctx);
  renderYrContentTab(ctx);
  renderYrRhythmTab(ctx);
  renderYrSleepTab(ctx);
  renderYrBodyTab(ctx,bodyRecs||[]);
}

// ══════════════════════════════════════════════════════════
// 몸 · 식사 (본앱 웰니스 허브 연동, 2026-12-07)
// 시작 이후 변화 + 측정 추세(체지방률·골격근량)와 월별 외식·음주·운동을 같은 달 축에 겹친 그래프.
// 측정 구간은 목록으로 늘어놓지 않고(1년이면 50줄 넘음), 그래프의 측정점을 누르면 아래 상세 칸 하나가 그 구간으로 바뀜.
// 구간 = 직전 측정일 ≤ 날짜 < 이번 측정일. 집계 규칙은 _wellnessFlowOf(월간 카드와 공용).
// ══════════════════════════════════════════════════════════
let _yrBodyIv=[];
async function renderYrBodyTab(ctx,allRecs){
  const y=ctx.y,el=document.getElementById('yr-body-body'),titleEl=document.getElementById('yr-body-title');
  const yrEl=document.getElementById('yr-body-year');if(yrEl)yrEl.textContent=y;
  if(!el)return;
  const ys=`${y}-01-01`,ye=`${y}-12-31`;
  const inYear=allRecs.filter(r=>r.date_key>=ys&&r.date_key<=ye);
  const baseline=[...allRecs].reverse().find(r=>r.date_key<ys)||null; // 작년 마지막 측정 — 있으면 올해 변화의 기준점
  if(!inYear.length){titleEl.innerHTML='';el.innerHTML='<div class="empty-msg">올해 측정 기록이 없어요</div>';return;}
  const series=baseline?[baseline,...inYear]:inYear;
  const fromDk=series[0].date_key;
  // 식사·운동은 기준점부터(작년 기준점이면 그 구간까지 포함되도록) 별도 조회
  const [mealRows,exRows]=await Promise.all([
    supaFetch(`meal_entries?date_key=gte.${fromDk}&date_key=lte.${ye}&select=date_key,menu,eating_out,alcohol`),
    supaFetch(`${WL_EXERCISE_SELECT}&date_key=gte.${fromDk}&date_key=lte.${ye}`)
  ]);

  const first=series[0],last=series[series.length-1];
  const df=k=>(first[k]==null||last[k]==null)?null:Math.round((last[k]-first[k])*10)/10;
  const f1=v=>v==null?'-':(+v).toFixed(1);
  const sg=(v,u='')=>v==null?'-':(!v?'±0'+u:(v>0?'+':'−')+Math.abs(v).toFixed(1)+u);
  const dnCls=v=>!v?'':(v<0?'wl-dn':'wl-up'), muCls=v=>!v?'':(v>0?'wl-good':'wl-bad');
  const mdOf=r=>(r.date_key<ys?`${r.date_key.slice(2,4)}.`:'')+_bodyMd(r.date_key);

  // 인트로 문장 — 체지방량(없으면 체지방률) 변화 + 근육 변화
  const dFk=df('fat_kg'),dFp=df('fat_pct'),dMu=df('muscle');
  const lead=baseline?'올해':'첫 측정 이후';
  let fatTxt;
  if(dFk!=null)fatTxt=dFk<0?`<b>체지방 ${Math.abs(dFk).toFixed(1)}kg</b>이 줄고,`:dFk>0?`<b>체지방 ${dFk.toFixed(1)}kg</b>이 늘고,`:'체지방은 그대로이고,';
  else if(dFp!=null)fatTxt=dFp<0?`<b>체지방률 ${Math.abs(dFp).toFixed(1)}%p</b>가 줄고,`:dFp>0?`<b>체지방률 ${dFp.toFixed(1)}%p</b>가 늘고,`:'체지방은 그대로이고,';
  const muTxt=dMu==null?'':Math.abs(dMu)<1?'근육은 거의 그대로 지켰어요':dMu>0?`근육은 ${dMu.toFixed(1)}kg 늘었어요`:`근육은 ${Math.abs(dMu).toFixed(1)}kg 줄었어요`;
  titleEl.innerHTML=(series.length>1&&fatTxt&&muTxt)?`${lead} ${fatTxt}<br>${muTxt}`:'몸의 변화를<br><b>측정 기록</b>으로 모아 봤어요';

  const heroCell=(lbl,k,unit,cls,dUnit)=>{const d=df(k);return `<div>${lbl}<b>${f1(last[k])}<small>${unit}</small></b>${series.length>1?`<span class="${cls(d)}">${sg(d,dUnit)}</span> · ${f1(first[k])}에서`:''}</div>`;};
  const heroHtml=`<div class="bento-item">
    <div class="card-lbl" style="margin-bottom:4px;"><i class="ti ti-flag" style="color:rgba(var(--pal-mint-rgb),1);" aria-hidden="true"></i>시작 이후 변화<span class="wl-hero-range">${mdOf(first)} → ${mdOf(last)} · 측정 ${inYear.length}회</span></div>
    <div class="wl-hero">
      ${heroCell('체중','weight','kg',dnCls,'')}
      ${heroCell('체지방률','fat_pct','%',dnCls,'%p')}
      ${heroCell('체지방량','fat_kg','kg',dnCls,'')}
      ${heroCell('골격근량','muscle','kg',muCls,'')}
    </div></div>`;

  // ── 그래프: x축은 올해 첫 데이터가 있는 달 1일 ~ 12/31 ──
  const now=new Date(),isCurYear=now.getFullYear()===y;
  const firstDataDk=[inYear[0].date_key,...(mealRows||[]).map(r=>r.date_key),...(exRows||[]).map(r=>r.date_key)].filter(d=>d>=ys).sort()[0];
  const m0=+firstDataDk.slice(5,7)-1;
  const W=760,L=40,R=20;
  const t0=new Date(y,m0,1),tSpan=(new Date(y,11,31)-t0)/864e5;
  const xOf=dk=>{if(dk<ys)return L;const t=(new Date(dk+'T00:00:00')-t0)/864e5;return L+Math.max(0,t)/tSpan*(W-L-R);};
  const mStartX=m=>xOf(`${y}-${pad(m+1)}-01`);
  const mEndX=m=>m<11?mStartX(m+1):xOf(ye);
  let svg='';
  // 선택 구간 띠(맨 아래 레이어)
  svg+='<rect id="wl-band" x="0" y="14" width="0" height="282" rx="6" style="fill:rgba(var(--pal-mint-rgb),0.16);stroke:rgba(var(--pal-mint-rgb),0.6);" stroke-dasharray="3 3"/>';
  const months=[];for(let m=m0;m<=11;m++)months.push(m);
  // 흐리게: 2026년 첫 달(앱 시작 반달치, YR_FIRST_LAUNCH_MONTH_IDX)·진행 중인 달
  const fadeLaunch=m=>y===2026&&m===YR_FIRST_LAUNCH_MONTH_IDX;
  const fadeCur=m=>isCurYear&&m===now.getMonth();
  months.forEach(m=>{
    const x=mStartX(m),x2=mEndX(m);
    svg+=`<line x1="${x.toFixed(1)}" y1="14" x2="${x.toFixed(1)}" y2="300" stroke="rgba(195,175,168,0.25)" stroke-dasharray="2 4"/>`;
    svg+=`<text x="${((x+x2)/2).toFixed(1)}" y="322" text-anchor="middle" class="wl-svg-ax">${m+1}월</text>`;
  });
  series.forEach(r=>{const x=xOf(r.date_key);svg+=`<line x1="${x.toFixed(1)}" y1="196" x2="${x.toFixed(1)}" y2="204" stroke="rgba(90,155,120,0.6)" stroke-width="1.5"/>`;});
  // 추세선 — 값 범위에 여유를 둔 자동 축
  const line=(k,y0,h,color,unit)=>{
    const pts=series.filter(r=>r[k]!=null);if(!pts.length)return '';
    const vs=pts.map(r=>+r[k]),mn=Math.min(...vs),mx=Math.max(...vs),padV=Math.max(0.5,(mx-mn)*0.15),lo=mn-padV,hi=mx+padV;
    const P=pts.map(r=>[xOf(r.date_key),y0+h-(+r[k]-lo)/(hi-lo)*h,+r[k]]);
    let o=`<path d="M${P.map(p=>p[0].toFixed(1)+','+p[1].toFixed(1)).join(' L')}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
    P.forEach((p,i)=>{
      o+=`<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="3.6" fill="#fffaf0" stroke="${color}" stroke-width="1.8"/>`;
      if(i===0||i===P.length-1)o+=`<text x="${(p[0]+(i===0?8:-8)).toFixed(1)}" y="${(p[1]-8).toFixed(1)}" text-anchor="${i===0?'start':'end'}" class="wl-svg-v" fill="${color}">${p[2].toFixed(1)}${unit}</text>`;
    });
    return o;
  };
  svg+='<text x="0" y="22" class="wl-svg-lg" fill="rgba(178,60,105,0.9)">체지방률</text>';
  svg+='<text x="0" y="118" class="wl-svg-lg" fill="rgba(40,120,80,0.95)">골격근량</text>';
  svg+=line('fat_pct',26,70,'rgba(205,95,95,0.85)','%');
  svg+=line('muscle',120,60,'rgba(70,155,110,0.85)','kg');
  // 월별 외식·음주·운동 막대
  svg+='<text x="0" y="222" class="wl-svg-lg" fill="rgba(45,105,140,0.95)">외식·음주·운동</text>';
  const mFlows=months.map(m=>_wellnessFlowOf(mealRows,exRows,`${y}-${pad(m+1)}-01`,`${y}-${pad(m+1)}-31`));
  const maxV=Math.max(1,...mFlows.map(f=>Math.max(f.out,f.al,f.ex)));
  const baseY=296,sc=Math.min(7,66/maxV),bw=11;
  months.forEach((m,i)=>{
    const f=mFlows[i],cx=(mStartX(m)+mEndX(m))/2;
    svg+=`<g opacity="${fadeLaunch(m)||fadeCur(m)?0.45:1}">`;
    [[f.out,'rgba(170,208,228,0.9)'],[f.al,'rgba(210,175,225,0.95)'],[f.ex,'rgba(255,175,200,0.85)']].forEach(([v,c],j)=>{
      const bx=cx-18+j*(bw+1.5);
      svg+=`<rect x="${bx.toFixed(1)}" y="${(baseY-v*sc).toFixed(1)}" width="${bw}" height="${(v*sc).toFixed(1)}" rx="3" fill="${c}"/><text x="${(bx+bw/2).toFixed(1)}" y="${(baseY-v*sc-4).toFixed(1)}" text-anchor="middle" class="wl-svg-n">${v}</text>`;
    });
    svg+='</g>';
  });
  svg+=`<line x1="${L}" y1="${baseY}" x2="${W-R}" y2="${baseY}" stroke="rgba(195,175,168,0.45)"/>`;
  // 측정점 터치 영역(이웃 측정점과의 중간까지)
  const xs=series.map(r=>xOf(r.date_key));
  xs.forEach((x,i)=>{
    const lo=i>0?(xs[i-1]+x)/2:x-14,hi=i<xs.length-1?(x+xs[i+1])/2:x+14;
    svg+=`<rect class="wl-hit" data-i="${i}" x="${lo.toFixed(1)}" y="14" width="${Math.max(hi-lo,1).toFixed(1)}" height="200" fill="transparent"/>`;
  });

  // 흐리게 표시한 달 안내
  const fadeParts=[];
  const launchFirstMeal=(mealRows||[]).find(r=>r.date_key>=ys);
  months.forEach(m=>{
    if(fadeLaunch(m))fadeParts.push(`${m+1}월${launchFirstMeal&&+launchFirstMeal.date_key.slice(5,7)===m+1?`(${_bodyMd(launchFirstMeal.date_key)}~)`:''}`);
    else if(fadeCur(m))fadeParts.push(`${m+1}월(진행 중)`);
  });
  const fadeNote=fadeParts.length?`<span class="wl-fade-note">${fadeParts.join('·')}은 흐리게</span>`:'';

  // 구간 데이터
  _yrBodyIv=series.map((r,i)=>{
    const d={r,x:xs[i],md:mdOf(r)};
    if(i>0){
      const p=series[i-1];
      const dd=(a,b)=>(a==null||b==null)?null:Math.round((a-b)*10)/10;
      Object.assign(d,{p,px:xs[i-1],pmd:mdOf(p),span:Math.round((new Date(r.date_key+'T00:00:00')-new Date(p.date_key+'T00:00:00'))/864e5),
        dw:dd(r.weight,p.weight),dfp:dd(r.fat_pct,p.fat_pct),dfk:dd(r.fat_kg,p.fat_kg),dmu:dd(r.muscle,p.muscle),
        flow:_wellnessFlowOf(mealRows,exRows,p.date_key,r.date_key,true)});
    }
    return d;
  });

  el.innerHTML=heroHtml+`<div class="bento-item">
    <div class="card-lbl"><i class="ti ti-chart-line" style="color:rgba(var(--pal-rose-rgb),1);" aria-hidden="true"></i>측정 추세와 생활 흐름</div>
    <svg viewBox="0 0 ${W} 330" class="wl-svg" xmlns="http://www.w3.org/2000/svg">${svg}</svg>
    <div class="wl-chart-legend">
      <span><i class="sw" style="background:rgba(170,208,228,0.9)"></i>외식(끼)</span>
      <span><i class="sw" style="background:rgba(210,175,225,0.95)"></i>음주(일)</span>
      <span><i class="sw" style="background:rgba(255,175,200,0.85)"></i>운동(회)</span>
      <span><i class="sw" style="background:rgba(90,155,120,0.6);width:2px;"></i>측정일</span>
      ${fadeNote}
    </div>
    <div class="wl-iv" id="wl-iv"></div>
  </div>`;
  el.querySelectorAll('.wl-hit').forEach(h=>h.addEventListener('click',()=>_yrBodyShowIv(+h.dataset.i)));
  _yrBodyShowIv(_yrBodyIv.length-1);
}
// 구간 상세 칸 — i번째 측정과 그 직전 측정 사이. 첫 측정이면 값만.
function _yrBodyShowIv(i){
  const d=_yrBodyIv[i],el=document.getElementById('wl-iv'),band=document.getElementById('wl-band');
  if(!d||!el||!band)return;
  const f1=v=>v==null?'-':(+v).toFixed(1);
  const sg=v=>v==null?'-':(!v?'±0':(v>0?'+':'−')+Math.abs(v).toFixed(1));
  const cls=(v,goodUp)=>!v?'':((v>0)===goodUp?'wl-good':'wl-bad');
  const r=d.r;
  if(!d.p){
    band.setAttribute('x',d.x-12);band.setAttribute('width',24);
    el.innerHTML=`<div class="wl-iv-hd"><b>${d.md}</b><span>첫 측정</span></div><div class="wl-iv-g">
      <div>체중<b>${f1(r.weight)}<small>kg</small></b></div><div>체지방률<b>${f1(r.fat_pct)}<small>%</small></b></div>
      <div>체지방량<b>${f1(r.fat_kg)}<small>kg</small></b></div><div>골격근량<b>${f1(r.muscle)}<small>kg</small></b></div></div>`;
    return;
  }
  band.setAttribute('x',d.px-6);band.setAttribute('width',Math.max(d.x-d.px+12,12));
  const f=d.flow;
  const thin=`<span class="thin">식사 기록 ${f.days}일${f.days<d.span*0.6?' · 기록이 적은 구간':''}</span>`;
  el.innerHTML=`<div class="wl-iv-hd"><b>${d.pmd} → ${d.md}</b><span>${d.span}일</span><em>지난 측정 대비</em></div>
    <div class="wl-iv-g">
      <div>체중<b>${sg(d.dw)}<small>kg</small></b><span>${f1(r.weight)}</span></div>
      <div>체지방률<b class="${cls(d.dfp,false)}">${sg(d.dfp)}<small>%p</small></b><span>${f1(r.fat_pct)}%</span></div>
      <div>체지방량<b class="${cls(d.dfk,false)}">${sg(d.dfk)}<small>kg</small></b><span>${f1(r.fat_kg)}</span></div>
      <div>골격근량<b class="${cls(d.dmu,true)}">${sg(d.dmu)}<small>kg</small></b><span>${f1(r.muscle)}</span></div>
    </div>
    <div class="wl-iv-ft"><span class="lb">그 사이</span>
      <span class="wl-pill out"><i class="ti ti-tools-kitchen-2" aria-hidden="true"></i>외식 ${f.out}끼</span>
      <span class="wl-pill al"><i class="ti ti-glass-full" aria-hidden="true"></i>음주 ${f.al}일</span>
      <span class="wl-pill ex"><i class="ti ti-run" aria-hidden="true"></i>운동 ${f.ex}회</span>${thin}</div>`;
}

// ══════════════════════════════════════════════════════════
// 전체요약
// ══════════════════════════════════════════════════════════
function renderYrHero(ctx){
  const el=document.getElementById('yr-summary-body');
  const doneTodos=ctx.todos.filter(t=>t.done).length;
  const memoCount=ctx.memos.length;
  const contentCount=countContentsCompletedInRange(ctx.contents,`${ctx.y}-01-01`,`${ctx.y}-12-31`);
  const totalRecords=doneTodos+memoCount+contentCount;

  el.innerHTML=`
    <div class="yr-hero-kw-row">
      <div class="yr-hero">
        <div class="yr-hero-top">
          <div class="yr-hero-period">${ctx.y} · 누적 ${ctx.elapsedMonths}개월째</div>
          <div class="yr-hero-line">올해 누적</div>
          <div class="yr-hero-line yr-hero-line-num"><b class="yr-hero-num">${totalRecords}</b><span class="yr-hero-num-unit">개</span>의 기록을 남겼어요</div>
        </div>
        <div class="yr-hero-tags">
          <span class="yr-hero-tag"><i class="ti ti-checkbox" aria-hidden="true"></i>할 일 ${doneTodos}개 완료</span>
          <span class="yr-hero-tag"><i class="ti ti-notes" aria-hidden="true"></i>메모 ${memoCount}개</span>
          <span class="yr-hero-tag"><i class="ti ti-movie" aria-hidden="true"></i>콘텐츠 ${contentCount}개 감상</span>
        </div>
      </div>
      <div class="card">
        <div class="card-lbl"><i class="ti ti-hash" style="color:rgba(var(--pal-pink-text-rgb),0.85);" aria-hidden="true"></i>올해의 키워드</div>
        <div id="yr-kw-cloud"></div>
      </div>
    </div>
    <div class="yr-sum-grid" id="yr-metric-grid"></div>
    <div class="bento-item bento-full" style="margin-top:13px;" id="yr-quarterly-reflection"></div>`;

  renderYrKeywordCloud(ctx);
  renderYrMetricGrid(ctx);
  renderYrQuarterlyReflection(ctx);
}

// "올해를 돌아보며" — 분기 마무리 시점(9월말 등)에만 API 호출로 채울 예정인 자리.
// 지금은 API를 붙이지 않고: ai_cache에 해당 분기 캐시(quarterly_summary_YYYY-Qn)가 있으면 그 문장을 그대로 쓰고,
// 없으면(=평소) 가장 최근 완결 분기와 진행중 분기의 기록량만으로 룰 기반 코멘트를 대신 채운다.
// 캐시 사용 여부는 ctx.quarterlyCache(loadYearlyTab에서 이미 조회해둔 ai_cache 행들)로 판단.
function renderYrQuarterlyReflection(ctx){
  const el=document.getElementById('yr-quarterly-reflection');
  if(!el)return;
  const curMonth=ctx.elapsedMonths-1;
  const curQ=Math.floor(curMonth/3)+1;
  const cacheKey=`quarterly_summary_${ctx.y}-Q${curQ}`;
  const cached=(ctx.quarterlyCache||[]).find(r=>r.cache_key===cacheKey);

  if(cached&&cached.content){
    el.innerHTML=`<div class="insight-box tone-reflect"><i class="ti ti-quote"></i><div><strong>올해를 돌아보며:</strong> ${escapeHtml(cached.content)}</div></div>`;
    return;
  }

  // 캐시 없음(평소 상태) — 룰 기반 대체 코멘트
  const doneTodos=ctx.todos.filter(t=>t.done).length;
  const contentCount=countContentsCompletedInRange(ctx.contents,`${ctx.y}-01-01`,`${ctx.y}-12-31`);
  const {d:rhythmByCat}=_rhythmDurByCat(ctx.rblocks);
  const topRhythm=Object.entries(rhythmByCat).sort((a,b)=>b[1]-a[1])[0];
  const topRhythmLabel=topRhythm&&RHYTHM_CATS[topRhythm[0]]?RHYTHM_CATS[topRhythm[0]].label:null;

  const text=`아직 ${ctx.elapsedMonths}개월째지만${topRhythmLabel?` ${topRhythmLabel} 중심으로 하루가 채워지는 흐름이 뚜렷해요.`:' 여러 기록이 쌓이고 있어요.'} 그 사이 할 일 ${doneTodos}개를 완료하고 콘텐츠 ${contentCount}개를 감상하는 등 다양한 기록을 놓치지 않았어요. 개월이 쌓이면 이 흐름이 어떻게 이어지는지 함께 지켜봐요.`;
  el.innerHTML=`<div class="insight-box tone-reflect"><i class="ti ti-quote"></i><div><strong>올해를 돌아보며:</strong> ${text}</div></div>`;
}

// 키워드 클라우드 — renderWeekKeywords와 완전히 동일한 방식(_weekKwTokenize, WEEK_KW_COLORS, week-kw-cloud 배치 재사용),
// 대상 범위만 최근 2주 → 연 누적으로 확장. 개수도 주간탭과 동일하게 6개로 통일(2026-08).
function renderYrKeywordCloud(ctx){
  const el=document.getElementById('yr-kw-cloud');
  const memoText=ctx.memos.map(m=>m.text||'').join(' ');
  const onelineText=ctx.onelineRows.map(r=>Array.isArray(r.lines)?(r.lines[0]||''):(r.lines||'')).join(' ');
  const allText=(memoText+' '+onelineText).trim();
  if(!allText){el.innerHTML='<div class="empty-msg">기록된 메모가 없어요</div>';return;}
  const tokens=_weekKwTokenize(allText);
  const freq={};
  tokens.forEach(t=>{freq[t]=(freq[t]||0)+1;});
  const top=Object.entries(freq).sort((a,b)=>b[1]-a[1]).slice(0,6);
  if(!top.length){el.innerHTML='<div class="empty-msg">추출된 키워드가 없어요</div>';return;}

  const maxCnt=top[0][1],minCnt=top[top.length-1][1];
  const n=top.length;
  // 주간탭 renderWeekKeywords와 동일한 격자+무작위 오프셋 배치 — 카드형으로 자연스럽게 불규칙해 보이도록.
  const gridCols=n<=2?n:Math.ceil(n/2);
  const gridRows=n<=2?1:2;
  const cellW=100/gridCols,cellH=100/gridRows;
  const wordsHtml=top.map(([w,c],i)=>{
    const ratio=maxCnt===minCnt?1:(c-minCnt)/(maxCnt-minCnt);
    const fontSize=18+ratio*16; // 18px~34px
    const col=i%gridCols,row=Math.floor(i/gridCols);
    const rawCx=col*cellW+cellW/2+(Math.random()-0.5)*cellW*0.5;
    const rawCy=row*cellH+cellH/2+(Math.random()-0.5)*cellH*0.45;
    const cx=Math.min(88,Math.max(12,rawCx));
    const cy=Math.min(85,Math.max(15,rawCy));
    const rotate=(Math.random()-0.5)*24;
    const color=WEEK_KW_COLORS[i%WEEK_KW_COLORS.length];
    return `<div class="week-kw-word" style="left:${cx}%;top:${cy}%;font-size:${fontSize}px;color:${color};transform:translate(-50%,-50%) rotate(${rotate}deg);">${escapeHtml(w)}<span class="week-kw-cnt">${c}</span></div>`;
  }).join('');

  el.innerHTML=`<div class="week-kw-cloud">${wordsHtml}</div>
    <div class="yr-kw-summary"><i class="ti ti-quote" aria-hidden="true"></i> ${top[0][1]?escapeHtml(top[0][0]):''}${top[1]?', '+escapeHtml(top[1][0]):''}${top[2]?', '+escapeHtml(top[2][0]):''} 같은 단어가 자주 등장했어요.</div>`;
}

// ── 습관별(카테고리 없음, 습관 자체가 4개 구분) 누적 달성률 계산 — 전체요약 요약카드용 독립 헬퍼.
// renderYrHabitTab의 habitStats 계산과 동일 기준(습관별 최초 기록월부터, 월간 달성률 평균)이지만
// 전체요약이 습관탭보다 먼저 렌더링되므로 별도로 값만 가볍게 계산.
// 습관별 월간 흐름 통계 — 요약탭(전체평균/습관별 %)과 습관탭 본문(흐름표/편차/증감)이 동일한 월별 집계
// 로직을 각자 중복 계산하고 있었던 것을 하나로 통합(2026-08). habitStats에 필요한 모든 필드(seq/stdev/delta
// 포함)를 여기서 한 번에 만들고, 요약탭은 이 중 overallPct/avgPct만 골라 쓰면 됨.
// ctx당 1회만 계산되도록 ctx 자체에 캐시(요약탭→습관탭 순으로 이 턴 안에서 두 번 불릴 때 재계산 방지).
// [2026-09-06] 습관 카탈로그 개편 반영 — 세 가지 개선:
// 1) daysInMonth(그 달 전체일수) 대신, 그 달 안에서 실제 활성이었던 일수로 나눔(월중 신규/archive 반영)
// 2) periods(구간 배열) 기준으로 월별 활성 여부(byMonth의 null 판정)를 정확히 계산 — 온오프를 여러 번
//    반복해도 각 활성 구간이 자연스럽게 반영됨(단일 시작월/종료월 추정 방식 폐기).
function _yrHabitOverallStats(ctx){
  if(ctx._habitStatsCache)return ctx._habitStatsCache;
  if(!ctx.habits.length)return {avgPct:0,perHabit:[],habitStats:[]};
  const byMonth={};
  for(let m=0;m<ctx.elapsedMonths;m++){
    const mk=`${ctx.y}-${pad(m+1)}`;
    const daysInMonth=new Date(ctx.y,m+1,0).getDate();
    const monthStartDk=`${mk}-01`,monthEndDk=`${mk}-${pad(daysInMonth)}`;
    const checksInMonth=ctx.habitChecks.filter(c=>c.date_key&&c.date_key.startsWith(mk));
    byMonth[m]={};
    ctx.habits.forEach(h=>{
      // [2026-09-25] 오프 기간(ctx.vacationRanges)에 해당하는 체크는 분자에서 제외 — 본앱 isVacationDate와 동일 원칙.
      const checksExcludingVacation=ctx.vacationRanges?checksInMonth.filter(c=>!_isVacationOn(c.date_key,ctx.vacationRanges)):checksInMonth;
      const cnt=_habitCheckCountOf(h,checksExcludingVacation);
      const activeDays=_activeHabitDayCount([h],monthStartDk,monthEndDk,ctx.vacationRanges); // 이 습관이 이 달에 실제 활성이었던 일수(오프 기간 제외)만 분모로
      byMonth[m][h.name]=activeDays>0?Math.round(cnt/activeDays*100):null; // null=이 달엔 아예 추적 대상이 아니었음(0%와 구분)
    });
  }
  // [2026-09-06 periods 전환] 기존엔 "시작월~종료월" 단일 구간만 계산했으나, 습관이 온오프를 여러 번
  // 반복(periods 여러 구간)할 수 있게 되면서 단일 구간 가정이 더 이상 맞지 않음. byMonth[m][h.name]은
  // 이미 _isHabitActiveOn(periods 기준)으로 정확히 계산돼 있으므로(null=그 달엔 비활성), 시작/종료월을
  // 따로 추정하지 않고 null이 아닌 달만 그대로 모으면 온오프를 몇 번 반복해도 정확한 activeSeq가 됨.
  const habitStats=ctx.habits.map(h=>{
    const seq=Array.from({length:ctx.elapsedMonths},(_,m)=>byMonth[m][h.name]); // null 유지(트랙 그래프에서 '추적 안 함' 표시용)
    // 앱 출시 첫 달(6월, 반달치)은 전체통계(activeSeq)에서 제외(2027-01 결정) — 그 뒤로는 활성인 달만 순서대로 모음.
    const activeSeq=[];
    for(let m=YR_FIRST_LAUNCH_MONTH_IDX+1;m<ctx.elapsedMonths;m++){if(byMonth[m][h.name]!=null)activeSeq.push(byMonth[m][h.name]);}
    const overallPct=activeSeq.length?Math.round(activeSeq.reduce((a,b)=>a+b,0)/activeSeq.length):0;
    const mean=activeSeq.length?activeSeq.reduce((a,b)=>a+b,0)/activeSeq.length:0;
    const variance=activeSeq.length?activeSeq.reduce((a,b)=>a+(b-mean)**2,0)/activeSeq.length:0;
    const stdev=Math.sqrt(variance);
    const delta=activeSeq.length>=2?activeSeq[activeSeq.length-1]-activeSeq[0]:0; // 실제 시작달 대비 최근달 증감(BEST FLOW용)
    return {name:h.name,color:h.color,seq,archived:!_isHabitCurrentlyOn(h),activeSeq,overallPct,stdev,delta};
  });
  const perHabit=habitStats.map(({name,color,overallPct,archived})=>({name,color,overallPct,archived}));
  const avgPct=perHabit.length?Math.round(perHabit.reduce((s,h)=>s+h.overallPct,0)/perHabit.length):0;
  const result={avgPct,perHabit,habitStats};
  ctx._habitStatsCache=result;
  return result;
}

// 습관 색상 — 카탈로그 개편(2026-09-06)으로 색상 종류가 4개→7개로 늘어남에 맞춰 확장.
// (본앱에서 'peach'로 잘못 명명됐던 것을 실제 존재하는 팔레트인 'orange'로 정정한 것과 동일하게 맞춤)
const YR_HABIT_COLOR_MAP={mint:'rgba(var(--pal-mint-rgb),1)',pink:'rgba(var(--pal-pink-rgb),1)',sky:'rgba(var(--pal-sky-rgb),1)',yellow:'rgba(var(--pal-yellow-rgb),1)',lavender:'rgba(var(--pal-lavender-rgb),1)',orange:'rgba(var(--pal-orange-rgb),1)',warmgray:'rgba(var(--pal-warmgray-rgb),1)',lime:'rgba(var(--pal-lime-rgb),1)'};

function renderYrMetricGrid(ctx){
  const el=document.getElementById('yr-metric-grid');
  if(!el)return;

  // 습관 — 전체평균 숫자(좌) + 습관별 4행(우)
  const {avgPct:habitAvgPct,perHabit}=_yrHabitOverallStats(ctx);
  const habitRowsHtml=perHabit.map(h=>{
    const color=YR_HABIT_COLOR_MAP[h.color]||'var(--tm)';
    return `<div class="yr-sum-habit-row"><span class="yr-sum-habit-dot" style="background:${color};"></span><span class="yr-sum-habit-name">${escapeHtml(h.name)}</span><span class="yr-sum-habit-pct">${h.overallPct}%</span></div>`;
  }).join('');

  // 콘텐츠 — 분기별 q-card 축소판(기존 renderYrContentTab의 분기 카드와 동일 계산)
  const curMonth=ctx.elapsedMonths-1;
  const quarters=listQuartersUpTo(ctx.y,curMonth);
  const countsByQ=quarters.map(({q,isFuture})=>{
    if(isFuture)return null;
    const {startMonth,endMonth}=quarterRangeOf(ctx.y,q);
    const sDk=`${ctx.y}-${pad(startMonth+1)}-01`;
    const eDk=`${ctx.y}-${pad(endMonth+1)}-${pad(new Date(ctx.y,endMonth+1,0).getDate())}`;
    return countContentsCompletedInRange(ctx.contents,sDk,eDk);
  });
  const contentCardsHtml=quarters.map(({q,isFuture,isCurrent},i)=>{
    const range=quarterRangeOf(ctx.y,q).label;
    const cnt=countsByQ[i];
    if(isFuture)return `<div class="q-card compact empty future"><div class="q-card-name">${range}</div><div class="q-card-val">–</div></div>`;
    if(cnt===null)return `<div class="q-card compact empty"><div class="q-card-name">${range}</div><div class="q-card-val">–</div></div>`;
    return `<div class="q-card compact${isCurrent?' active':''}"><div class="q-card-name">${range}</div><div class="q-card-val">${cnt}<span>개</span></div></div>`;
  }).join('');
  // 배너 길이를 늘리지 않고 하단 여백에 "현재 분기 누적량"만 텍스트 한 줄로(2026-08) — 카드 4칸이 이미 분기별 총량을 보여주므로,
  // 지금 서 있는 분기에 카테고리별로 뭘 얼마나 봤는지(드라마/영화/책/음악)를 짧게 짚어주는 용도.
  const curQIdx=quarters.findIndex(q=>q.isCurrent);
  let contentNoteHtml='';
  if(curQIdx>=0){
    const {startMonth,endMonth}=quarterRangeOf(ctx.y,quarters[curQIdx].q);
    const sDk=`${ctx.y}-${pad(startMonth+1)}-01`;
    const eDk=`${ctx.y}-${pad(endMonth+1)}-${pad(new Date(ctx.y,endMonth+1,0).getDate())}`;
    // countContentsCompletedInRange와 동일 판정(음악은 start_date=등록일, 나머지는 end_date=완결일)을 카테고리별로.
    const curQContents=(ctx.contents||[]).filter(c=>
      c.content_cat==='music'
        ?(c.start_date&&c.start_date>=sDk&&c.start_date<=eDk)
        :((_isContentFinished(c))&&c.end_date&&c.end_date>=sDk&&c.end_date<=eDk)
    );
    const catUnitLabel={drama:'편',movie:'편',book:'권',music:'곡'};
    const catOrder=['drama','movie','book','music'];
    const catParts=catOrder
      .map(cat=>({cat,cnt:curQContents.filter(c=>c.content_cat===cat).length}))
      .filter(({cnt})=>cnt>0)
      .map(({cat,cnt})=>`${CAT_ICON_META[cat].label} <b>${cnt}${catUnitLabel[cat]}</b>`);
    contentNoteHtml=catParts.length
      ?`<div class="yr-sum-content-note">이번 분기 ${catParts.join(', ')} 감상했어요.</div>`
      :`<div class="yr-sum-content-note">이번 분기엔 아직 감상 기록이 없어요.</div>`;
  }

  // 리듬 — 8대 카테고리 아이콘+시간 그리드(renderYrRhythm9Grid와 동일 계산)
  const {d:rhythmD,dayCount:rhythmDayCount}=_rhythmDurByCatWithDays(ctx.rblocks);
  const rhythmItemsHtml=Object.entries(RHYTHM_CATS).map(([k,c])=>{
    const catDays=rhythmDayCount[k]||0;
    const avgMin=catDays?Math.round((rhythmD[k]||0)/catDays):0;
    return `<div class="r9-item"><div class="r9-icon" style="background:${c.color};"><i class="ti ${c.icon}"></i></div><div class="r9-val">${_fmtDur(avgMin)}</div><div class="r9-lbl">${c.label}</div></div>`;
  }).join('');

  // 수면 — 좌: 총수면시간 평균, 우: 취침·기상 평균 시각, 하단: 수면시간 분포 도넛(수면탭에서 이동)
  const validSleepRows=ctx.sleepRows.filter(r=>r.sleep_time&&r.wake_time);
  const sleepStats=validSleepRows.length?_sleepStatsOf(validSleepRows):null;
  const avgSleepHtml=sleepStats?`${Math.floor(sleepStats.avgMin/60)}<span class="unit">시간</span> ${sleepStats.avgMin%60}<span class="unit">분</span>`:'-';
  let avgSleepTimeHtml='-',avgWakeTimeHtml='-';
  if(validSleepRows.length){
    const sleepMins=validSleepRows.map(r=>_bedAdjMin(r.sleep_time)).filter(v=>v!=null);
    const wakeMins=validSleepRows.map(r=>_dawnTimeToMin(r.wake_time)).filter(v=>v!=null);
    if(sleepMins.length)avgSleepTimeHtml=_minToHHMM(sleepMins.reduce((a,b)=>a+b,0)/sleepMins.length);
    if(wakeMins.length)avgWakeTimeHtml=_minToHHMM(wakeMins.reduce((a,b)=>a+b,0)/wakeMins.length);
  }
  let sleepDistHtml='';
  if(validSleepRows.length){
    const {buckets,counts,total:distTotal}=_yrSleepDurationBuckets(validSleepRows);
    const circ=2*Math.PI*32;let cum=0;
    const order=[3,2,1,0];
    let donutSegs='';
    order.forEach(i=>{
      const b=buckets[i];const len=distTotal?(counts[i]/distTotal*circ):0;
      donutSegs+=`<circle cx="40" cy="40" r="32" fill="none" stroke="${b.color}" stroke-width="10" stroke-dasharray="${len.toFixed(2)} ${(circ-len).toFixed(2)}" stroke-dashoffset="${-cum.toFixed(2)}" stroke-linecap="round"/>`;
      cum+=len;
    });
    // 시간대별 분배는 일수 대신 퍼센트로(2026-08) — 도넛 자체가 이미 비율을 보여주니 범례도 같은 단위로 맞춤.
    sleepDistHtml=`
      <div class="yr-sum-sleep-dist">
        <div class="mrsl-donut-box"><svg viewBox="0 0 80 80">${donutSegs}</svg></div>
        <div class="mrsl-legend">${buckets.map((b,i)=>`<div class="mrsl-legend-row"><span class="mrsl-legend-dot" style="background:${b.color};"></span>${b.label} <span class="mrsl-legend-val">${distTotal?Math.round(counts[i]/distTotal*100):0}%</span></div>`).join('')}</div>
      </div>`;
  }

  el.innerHTML=`
    <div class="card yr-sum-banner" data-banner="habit" onclick="switchYrView(document.querySelector('[data-view=habit]'),'habit')">
      <div class="yr-sum-banner-hdr"><i class="ti ti-chart-donut" aria-hidden="true"></i>습관</div>
      <div class="yr-sum-habit-split">
        <div class="yr-sum-habit-avg"><div class="yr-sum-habit-avg-num">${habitAvgPct}<span>%</span></div><div class="yr-sum-habit-avg-lbl">전체 평균</div></div>
        <div class="yr-sum-habit-list">${habitRowsHtml}</div>
      </div>
    </div>
    <div class="card yr-sum-banner" data-banner="content" onclick="switchYrView(document.querySelector('[data-view=content]'),'content')">
      <div class="yr-sum-banner-hdr"><i class="ti ti-stack-2" aria-hidden="true"></i>콘텐츠 · 분기별 소비량</div>
      <div class="yr-sum-content-quarters">${contentCardsHtml}</div>
      ${contentNoteHtml}
    </div>
    <div class="card yr-sum-banner" data-banner="rhythm" onclick="switchYrView(document.querySelector('[data-view=rhythm]'),'rhythm')">
      <div class="yr-sum-banner-hdr"><i class="ti ti-rainbow" aria-hidden="true"></i>리듬 · 8대 카테고리 일평균</div>
      <div class="rhythm-9grid">${rhythmItemsHtml}</div>
    </div>
    <div class="card yr-sum-banner" data-banner="sleep" onclick="switchYrView(document.querySelector('[data-view=sleep]'),'sleep')">
      <div class="yr-sum-banner-hdr"><i class="ti ti-moon-stars" aria-hidden="true"></i>수면</div>
      <div class="yr-sum-sleep-split">
        <div class="yr-sum-sleep-item"><div class="yr-sum-sleep-lbl">총 수면시간 평균</div><div class="yr-sum-sleep-val">${avgSleepHtml}</div></div>
        <div class="yr-sum-sleep-item"><div class="yr-sum-sleep-lbl">평균 취침 · 기상</div><div class="yr-sum-sleep-val small">${avgSleepTimeHtml} – ${avgWakeTimeHtml}</div></div>
      </div>
      ${sleepDistHtml}
    </div>`;
}

// ══════════════════════════════════════════════════════════
// 습관 — 12개월 흐름 그리드. 현재까지의 달만 값 채움, 이후는 .future
// ══════════════════════════════════════════════════════════
function renderYrHabitTab(ctx){
  const el=document.getElementById('yr-habit-body');
  if(!ctx.habits.length){el.innerHTML='<div class="empty-msg">등록된 습관이 없어요</div>';return;}

  // 월별 집계·통계는 _yrHabitOverallStats에서 한 번만 계산(요약탭과 공유, 2026-08 중복 제거)
  const {habitStats}=_yrHabitOverallStats(ctx);

  const rowsHtml=ctx.habits.map((h,i)=>{
    const {seq,overallPct}=habitStats[i];
    const dotColor=YR_HABIT_COLOR_MAP[h.color]||'var(--pal-mint-text)';
    const cells=[];
    for(let m=0;m<12;m++){
      if(m>=ctx.elapsedMonths){cells.push('<i class="future"></i>');continue;}
      const pct=seq[m];
      // pct===null: 이 달엔 습관이 아직 시작 전이었거나 archive 이후라 애초에 추적 대상이 아니었음(0%와 구분)
      if(pct==null){cells.push('<i class="inactive"></i>');continue;}
      cells.push(pct===0?'<i class="empty"></i>':`<i style="--v:${(pct/100).toFixed(2)};--dot-color:${dotColor};"></i>`);
    }
    const hIcon=getHabitIcon(h.name);
    return `<div class="yr-habit-row${!_isHabitCurrentlyOn(h)?' archived':''}">
      <div class="habit-name" style="--icon-color:${dotColor};">${hIcon?`<i class="ti ${hIcon}"></i>`:''}<span>${escapeHtml(h.name)}</span>${!_isHabitCurrentlyOn(h)?'<span class="habit-archived-tag">보관됨</span>':''}</div>
      <div class="habit-track">${cells.join('')}</div>
      <b>${overallPct}%</b>
    </div>`;
  }).join('');

  el.innerHTML=`<div class="habit-flow">${rowsHtml}</div>`;

  renderYrHabitScore(ctx,habitStats);
  renderYrHabitInsights(ctx,habitStats);
}

// 전체 평균 달성률 큰 숫자 + 가장 안정적인(표준편차 최소) 습관 — 습관탭 인트로 아래 첫 배너
function renderYrHabitScore(ctx,habitStats){
  const el=document.getElementById('yr-habit-score');
  if(!el)return;
  if(!habitStats.length){el.innerHTML='';return;}
  const avgPct=Math.round(habitStats.reduce((s,h)=>s+h.overallPct,0)/habitStats.length);
  const mostStable=[...habitStats].sort((a,b)=>a.stdev-b.stdev)[0];
  const stableNote=mostStable.stdev<8
    ?'월별 편차가 가장 적음'
    :`월별 편차 ${Math.round(mostStable.stdev)}%p로 가장 안정적`;

  el.innerHTML=`
    <div class="habit-score">
      <div class="habit-score-main">
        <div class="habit-overline">${ctx.elapsedMonths}-MONTH AVERAGE</div>
        <div class="habit-score-number">${avgPct}<span>%</span></div>
        <div class="habit-score-label">전체 평균 달성률</div>
      </div>
      <div class="habit-score-side">
        <div><span class="habit-dot" style="background:rgba(var(--pal-mint-rgb),.9)"></span> 가장 안정적</div>
        <strong>${escapeHtml(mostStable.name)}</strong>
        <small>${stableNote}</small>
      </div>
    </div>`;
}

// 미니 스파크라인 — 축/범례 없이 값 배열만으로 작은 SVG 라인을 그림(카드 안에 끼워 넣는 용도, 가볍게 별도 작성).
function _yrSparklineSVG(values,color){
  const valid=values.filter(v=>v!=null);
  if(valid.length<2)return '';
  const max=Math.max(...valid),min=Math.min(...valid),range=(max-min)||1;
  const xStep=100/(values.length-1);
  const pts=values.map((v,i)=>v==null?null:{x:i*xStep,y:30-((v-min)/range*24+3)}).filter(Boolean);
  const ptsStr=pts.map(p=>`${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  return `<svg class="habit-spark" viewBox="0 0 100 30" preserveAspectRatio="none"><polyline points="${ptsStr}" fill="none" stroke="${color}" stroke-width="2.5" vector-effect="non-scaling-stroke"/></svg>`;
}

// BEST FLOW(가장 크게 오른 습관) / NEEDS CARE(가장 낮은 습관) 2단 카드 — 12개월 흐름표 아래
function renderYrHabitInsights(ctx,habitStats){
  const el=document.getElementById('yr-habit-insights');
  if(!el)return;
  if(habitStats.length<2){el.innerHTML='';return;} // 습관이 1개뿐이면 비교 의미가 없어 생략

  const bestFlow=[...habitStats].sort((a,b)=>b.delta-a.delta)[0];
  const needsCare=[...habitStats].sort((a,b)=>a.overallPct-b.overallPct)[0];
  // [2026-09-06 periods 전환] startMonth 필드가 사라졌으므로(온오프 여러 구간 지원), activeSeq[0]에
  // 해당하는 실제 월을 seq(12개월 전체, null 포함) 안에서 첫 번째 non-null 인덱스로 역산.
  const firstActiveIdx=bestFlow.seq.findIndex(v=>v!=null);
  const firstMonthNum=(firstActiveIdx>=0?firstActiveIdx:0)+1;
  const lastMonthNum=ctx.elapsedMonths;
  const firstMonthPct=bestFlow.activeSeq[0]||0;
  const lastMonthPct=bestFlow.activeSeq[bestFlow.activeSeq.length-1]||0;
  const bestSpark=_yrSparklineSVG(bestFlow.activeSeq,'#4a8f6a');
  const careSpark=_yrSparklineSVG(needsCare.activeSeq,'#c08a2e');

  el.innerHTML=`
    <div class="habit-insights">
      <div class="habit-insight mint">
        <div class="habit-insight-tag">BEST FLOW</div>
        <div class="habit-insight-number">${bestFlow.delta>=0?'+':''}${bestFlow.delta}<span>%</span></div>
        <div class="habit-insight-title">${escapeHtml(bestFlow.name)}</div>
        <p>${firstMonthNum}월 ${firstMonthPct}%에서 ${lastMonthNum}월 ${lastMonthPct}%로, 가장 크게 ${bestFlow.delta>=0?'올랐어요':'변화했어요'}.</p>
        ${bestSpark}
      </div>
      <div class="habit-insight yellow">
        <div class="habit-insight-tag">NEEDS CARE</div>
        <div class="habit-insight-number">${needsCare.overallPct}<span>%</span></div>
        <div class="habit-insight-title">${escapeHtml(needsCare.name)}</div>
        <p>${ctx.habits.length}개 습관 중 가장 낮은 달성률이에요. 조금 더 관심이 필요해 보여요.</p>
        ${careSpark}
      </div>
    </div>`;
}

// ══════════════════════════════════════════════════════════
// 콘텐츠 — 갤러리(완결 콘텐츠 포스터 모음), 분기(Q1~Q4)별 소비량, 전분기 대비
// ══════════════════════════════════════════════════════════

// 연간탭 전용 갤러리 상태 — 월간탭 cgrid(_cgridActiveId 등)와 완전히 분리(동시에 열려있을 때 서로 간섭 방지).
let _yrCgridActiveId=null;
let _yrCgridList=[]; // 필터 이전 전체 완결 목록(전체 수량 표시·필터 재계산에 사용)
let _yrCgridCatFilter='all'; // 'all'|'drama'|'book'|'movie' — 월간탭 wcal-filter-chip과 동일한 카테고리 필터 패턴

// 갤러리 카드 1개 — 월간탭 cgrid와 같은 CSS 클래스 재사용, 로직만 연간탭 전용으로 새로 작성(가볍게: 진행률·메모 타임라인 없음, 완결작만 다루므로).
function _yrCgridItemHtml(c){
  const meta=CAT_ICON_META[c.content_cat]||{icon:'ti-stack-2',bg:'rgba(150,150,150,1)'};
  const thumb=c.poster
    ?`<img class="cgrid-thumb" src="${c.poster}" />`
    :`<div class="cgrid-thumb-fallback" style="background:${meta.bg};"><i class="ti ${meta.icon}" aria-hidden="true"></i></div>`;
  const icons=[];
  if(c.stars>0)icons.push('<i class="ti ti-star" aria-hidden="true"></i>');
  if(c.review)icons.push('<i class="ti ti-message-circle" aria-hidden="true"></i>');
  const thumbIcons=icons.length?`<div class="cgrid-thumb-icons">${icons.join('')}</div>`:'';
  const active=c.id===_yrCgridActiveId;
  return `<div class="cgrid-item${active?' active':''}" data-cid="${c.id}" onclick="toggleYrCgridDetail('${c.id}')">
    <div class="cgrid-thumb-wrap">${thumb}${thumbIcons}</div>
    <div class="cgrid-title">${escapeHtml(c.title||'')}</div>
  </div>`;
}

// 갤러리 상세 — 완결작 전용(진행중 상태·진행률바·감상메모 타임라인 없음). 기간+별점, 완결 총평만.
function _yrCgridDetailHtml(c){
  const period=_cgridPeriodLabel(c);
  const stars=c.stars>0?`<span class="cgrid-detail-stars">${renderStarDisplayHtml(c.stars)}</span>`:'';
  const topRow=(period||stars)?`<div class="cgrid-detail-row"><span class="cgrid-detail-row-date">${period?`<i class="ti ti-calendar" style="font-size:12px;" aria-hidden="true"></i>${period}`:''}</span>${stars}</div>`:'';
  const finalHtml=c.review?`<div class="cgrid-detail-final"><span class="cgrid-detail-final-lbl">Comment :</span> ${escapeHtml(c.review)}</div>`:'';
  return `<div class="cgrid-detail">${topRow}${finalHtml}</div>`;
}

// 4개씩 행 단위 렌더(2026-08: 3→4→5→4, 최종적으로 4로 축소 — 옆에 월별 그리드 배너를 위한 공간 확보) —
// 월간탭 _cgridRowsHtml과 동일 패턴(펼침 영역을 해당 행 바로 뒤에 4칸 전체폭으로 삽입)
function _yrCgridRowsHtml(list){
  let html='';
  for(let i=0;i<list.length;i+=4){
    const row=list.slice(i,i+4);
    html+=row.map(c=>_yrCgridItemHtml(c)).join('');
    const activeInRow=row.find(c=>c.id===_yrCgridActiveId);
    html+=`<div class="cgrid-detail-row-wrap${activeInRow?' on':''}" id="yr-cgrid-detail-wrap-${i}">${activeInRow?_yrCgridDetailHtml(activeInRow):''}</div>`;
  }
  return html;
}
function toggleYrCgridDetail(id){
  _yrCgridActiveId=(_yrCgridActiveId===id)?null:id;
  const el=document.getElementById('yr-cgrid-grid-inner');
  if(el)el.innerHTML=_yrCgridRowsHtml(_yrCgridFilteredList());
}

// 카테고리 필터칩 — 월간탭 renderWcalFilterChips와 동일 패턴(전체+카테고리별, CAT_ICON_META 재사용).
// 음악은 갤러리 대상에서 애초에 제외(감상기간 개념 없음, renderYrContentGallery 방침과 동일)라 필터에도 넣지 않음.
const YR_CGRID_FILTER_CATS=['drama','book','movie','music'];
function renderYrCgridFilterChips(){
  const el=document.getElementById('yr-cgrid-filter-chips');
  if(!el)return;
  const chips=[{key:'all',label:'전체',icon:'ti-apps'},...YR_CGRID_FILTER_CATS.map(k=>({key:k,label:CAT_ICON_META[k].label,icon:CAT_ICON_META[k].icon}))];
  el.innerHTML=chips.map(c=>`<div class="wcal-filter-chip${c.key===_yrCgridCatFilter?' on':''}" data-cat="${c.key}" onclick="yrCgridSetFilter('${c.key}')"><i class="ti ${c.icon}" aria-hidden="true" style="font-size:12px;margin-right:3px;"></i>${c.label}</div>`).join('');
}
function _yrCgridFilteredList(){
  return _yrCgridCatFilter==='all'?_yrCgridList:_yrCgridList.filter(c=>c.content_cat===_yrCgridCatFilter);
}
function yrCgridSetFilter(cat){
  _yrCgridCatFilter=cat;
  _yrCgridActiveId=null; // 필터 전환 시 펼쳐진 상세는 접어서 행 인덱스 꼬임 방지
  renderYrCgridFilterChips();
  const gridEl=document.getElementById('yr-cgrid-grid-inner');
  if(gridEl)gridEl.innerHTML=_yrCgridRowsHtml(_yrCgridFilteredList());
  const countEl=document.getElementById('yr-cgrid-count');
  if(countEl)countEl.textContent=_yrCgridFilteredList().length;
}

// 올해 완결된 콘텐츠(book/drama/movie, done/stopped) + 올해 등록된 음악을 최근순으로 전부 — 배너 높이를
// 고정하고 내부 스크롤을 넣어(2026-08) 개수 제한 없이 다 보여줌. 연말결산 성격의 배너라 음악도 포함(2026-08):
// 음악은 완결 개념이 없어(등록일만 존재) 다른 콘텐츠 비교 전반에서는 계속 제외하지만, 이 아카이브만은
// countContentsCompletedInRange와 동일하게 등록일(start_date) 기준으로 넣음 — 정렬용 날짜도 그 기준을 따름.
function renderYrContentGallery(ctx){
  const el=document.getElementById('yr-content-gallery');
  if(!el)return;
  const startDk=`${ctx.y}-01-01`,endDk=`${ctx.y}-12-31`;
  const completed=(ctx.contents||[]).filter(c=>{
    if(c.content_cat==='music')return c.start_date&&c.start_date>=startDk&&c.start_date<=endDk;
    return(_isContentFinished(c))&&c.end_date&&c.end_date>=startDk&&c.end_date<=endDk;
  }).sort((a,b)=>{
    const aDate=a.content_cat==='music'?a.start_date:a.end_date;
    const bDate=b.content_cat==='music'?b.start_date:b.end_date;
    return (bDate||'').localeCompare(aDate||'');
  });

  if(!completed.length){
    el.innerHTML=`<div class="bento-item bento-half yr-cgrid-refcard"><div class="bento-lbl">올해의 감상 아카이브</div><div class="empty-msg">아직 완결한 콘텐츠가 없어요</div></div>`;
    return;
  }

  _yrCgridList=completed;
  _yrCgridActiveId=null;
  _yrCgridCatFilter='all';

  el.innerHTML=`
    <div class="bento-item bento-half yr-cgrid-refcard">
      <div class="bento-lbl-row">
        <div class="bento-lbl">올해의 감상 아카이브</div>
        <div class="yr-cgrid-count-tag"><span id="yr-cgrid-count">${completed.length}</span>개</div>
      </div>
      <div class="bento-sub" style="margin-top:0;margin-bottom:10px;">완결한 콘텐츠를 최근 순으로 모아봤어요. 눌러보면 평점과 총평을 볼 수 있어요.</div>
      <div class="wcal-filter-chips" id="yr-cgrid-filter-chips"></div>
      <div class="yr-cgrid-scroll">
        <div class="cgrid-grid yr-cgrid-grid-4col" id="yr-cgrid-grid-inner">${_yrCgridRowsHtml(_yrCgridList)}</div>
      </div>
    </div>`;
  renderYrCgridFilterChips();
}

// ══════════════════════════════════════════════════════════
// 콘텐츠탭 — 월별 감상 그리드 (연력 스타일 3x4 타일, 아카이브 배너 옆 1:1 분할)
// 각 달 타일: 그 달 완결/등록 콘텐츠 총 개수를 중앙에 크게 표시, 배경은 월별 고정 파스텔색(12색, 앱 내
// 기존 팔레트 재사용 — 리듬 8색 우선 + 팔레트에서 4색 보충)으로 다채롭게. 클릭하면 아카이브 배너와 동일한
// 패턴으로, 클릭한 달이 속한 행 바로 아래에 그 달의 목록(포스터+제목)이 펼쳐짐(2026-08).
// 높이는 아카이브(.yr-cgrid-refcard)를 기준 카드로 삼아 initCgridHeightSync가 실시간 동기화 — 별도 로직 없음.
// ══════════════════════════════════════════════════════════

// 월별 고정 파스텔 12색 — 리듬 8색(RHYTHM_CATS 순서, 앱에서 가장 많이 쓰이는 팔레트)을 우선 사용하고,
// 리듬 8색과 톤이 겹치지 않는 --pal-* 4색(warmgray/lavender/rose/pink)으로 나머지를 보충해 12개월에 1:1 고정 배정.
// 콘텐츠 카테고리(3~4종)로는 색이 다양해지지 않아서 "그 달"에 색을 고정 배정하는 방식을 택함(2026-08).
const YR_MGRID_MONTH_COLORS=[
  'rgba(var(--pal-pink-rgb),0.80)','rgba(var(--pal-mint-rgb),0.55)','rgba(var(--pal-orange-rgb),0.82)','rgba(var(--pal-sky-rgb),0.30)',
  'rgba(var(--pal-rose-rgb),0.25)','rgba(var(--pal-yellow-rgb),0.82)','rgba(var(--pal-lavender-rgb),0.80)','rgba(var(--pal-lime-rgb),0.82)',
  'rgba(var(--pal-warmgray-rgb),0.75)','rgba(var(--pal-lavender-rgb),0.75)',
  'rgba(var(--pal-rose-rgb),0.75)','rgba(var(--pal-pink-text-rgb),0.75)'
];
const YR_MGRID_COLS=4; // 한 줄 4개(1~4/5~8/9~12) — 펼침 삽입 위치 계산에도 사용

// 월 타일 하나 — 배경은 월별 고정 파스텔색, 총 개수는 타일 정중앙에 크게.
function _yrMonthGridTileHtml(m,monthItems,isFuture){
  const color=YR_MGRID_MONTH_COLORS[m];
  if(isFuture)return `<div class="yr-mgrid-tile future"><div class="yr-mgrid-month">${m+1}월</div></div>`;
  if(!monthItems.length)return `<div class="yr-mgrid-tile empty"><div class="yr-mgrid-month">${m+1}월</div><div class="yr-mgrid-count-empty">-</div></div>`;
  const active=_yrMonthGridActiveM===m;
  return `<div class="yr-mgrid-tile${active?' active':''}" style="border-color:${color};" onclick="toggleYrMonthGrid(${m})">
    <div class="yr-mgrid-month">${m+1}월</div>
    <div class="yr-mgrid-count">${monthItems.length}</div>
  </div>`;
}

// 그 달 목록 아이템 — 그리드형이 아닌 목록형(작은 정사각 포스터+제목 한 줄), 클릭 시 그 항목 바로 아래 상세(별점/총평) 펼침(2026-08).
let _yrMonthGridItemActiveId=null;
function _yrMgridItemHtml(c){
  const meta=CAT_ICON_META[c.content_cat]||{icon:'ti-stack-2',bg:'rgba(150,150,150,1)'};
  const thumb=c.poster
    ?`<img class="yr-mgrid-list-thumb" src="${c.poster}" />`
    :`<div class="yr-mgrid-list-thumb yr-mgrid-list-thumb-fallback" style="background:${meta.bg};"><i class="ti ${meta.icon}" aria-hidden="true"></i></div>`;
  const icons=[];
  if(c.stars>0)icons.push('<i class="ti ti-star" aria-hidden="true"></i>');
  if(c.review)icons.push('<i class="ti ti-message-circle" aria-hidden="true"></i>');
  const active=c.id===_yrMonthGridItemActiveId;
  return `<div class="yr-mgrid-list-item">
    <div class="yr-mgrid-list-row${active?' active':''}" onclick="_yrMgridToggleItem('${c.id}')">
      ${thumb}
      <div class="yr-mgrid-list-title">${escapeHtml(c.title||'')}</div>
      <div class="yr-mgrid-list-icons">${icons.join('')}</div>
    </div>
    <div class="yr-mgrid-list-detail-wrap${active?' on':''}">${active?_yrCgridDetailHtml(c):''}</div>
  </div>`;
}
function _yrMgridToggleItem(id){
  _yrMonthGridItemActiveId=(_yrMonthGridItemActiveId===id)?null:id;
  _yrMgridRenderExpandedRow();
}
// 클릭한 달이 속한 행(row) 바로 아래에 그 달의 목록을 렌더 — 아카이브의 _yrCgridRowsHtml과 동일 패턴(탭 전환 아님).
function _yrMgridRenderExpandedRow(){
  const rowIdx=_yrMonthGridActiveM==null?null:Math.floor(_yrMonthGridActiveM/YR_MGRID_COLS)*YR_MGRID_COLS;
  const wrapEl=rowIdx==null?null:document.getElementById('yr-mgrid-row-wrap-'+rowIdx);
  if(!wrapEl)return;
  if(_yrMonthGridActiveM==null||!_yrMonthGridData[_yrMonthGridActiveM]){wrapEl.innerHTML='';wrapEl.classList.remove('on');return;}
  const {items}=_yrMonthGridData[_yrMonthGridActiveM];
  wrapEl.classList.add('on');
  wrapEl.innerHTML=`
    <div class="yr-mgrid-detail-title">${_yrMonthGridActiveM+1}월 감상 목록</div>
    <div class="yr-mgrid-list">${items.map(c=>_yrMgridItemHtml(c)).join('')}</div>`;
}
// 월 타일 클릭 — 아카이브와 동일하게 그리드 자체는 그대로 두고, 클릭한 달이 속한 행 바로 아래에 목록을 펼침(탭 전환 아님).
// 배너 높이는 initCgridHeightSync가 아카이브(.yr-cgrid-refcard) 실측 높이를 그대로 따라가므로 여기선 건드리지 않음.
function toggleYrMonthGrid(m){
  const prevActive=_yrMonthGridActiveM;
  _yrMonthGridActiveM=(_yrMonthGridActiveM===m)?null:m;
  _yrMonthGridItemActiveId=null;
  const gridEl=document.getElementById('yr-mgrid-grid');
  if(gridEl)gridEl.innerHTML=_yrMgridGridHtml();
  _yrMgridRenderExpandedRow();
}
function _yrMgridGridHtml(){
  let html='';
  for(let m=0;m<12;m+=YR_MGRID_COLS){
    const rowMonths=Array.from({length:YR_MGRID_COLS},(_,k)=>m+k).filter(mm=>mm<12);
    html+=rowMonths.map(mm=>_yrMonthGridTileHtml(mm,_yrMonthGridData[mm]?_yrMonthGridData[mm].items:[],!_yrMonthGridData[mm])).join('');
    const activeInRow=rowMonths.includes(_yrMonthGridActiveM);
    html+=`<div class="yr-mgrid-row-wrap${activeInRow?' on':''}" id="yr-mgrid-row-wrap-${m}"></div>`;
  }
  return html;
}

// 카테고리별 총감상량 텍스트 — 월그리드 하단 남는 공간에 배치. 드라마/영화/책은 시간(분→시간 표기),
// 음악은 시간 데이터가 없어 곡 수로 표기(기존 콘텐츠 비교 전반의 방침과 동일).
const YR_MGRID_SUMMARY_CATS=[
  {key:'drama',label:'드라마',icon:'ti-device-tv',color:'rgba(var(--pal-pink-rgb),1)'},
  {key:'movie',label:'영화',icon:'ti-movie',color:'rgba(var(--pal-sky-rgb),1)'},
  {key:'book',label:'독서',icon:'ti-book',color:'rgba(var(--pal-yellow-rgb),1)'},
  {key:'music',label:'음악',icon:'ti-music',color:'rgba(var(--pal-lime-rgb),1)'}
];
function _yrMgridCatSummaryHtml(ctx){
  const startDk=`${ctx.y}-01-01`,endDk=`${ctx.y}-12-31`;
  const inRange=_mrpContentsInRange(ctx.contents,startDk,endDk);
  const t=_calcWatchTimeByCat(ctx.rblocks||[],inRange,ctx.contents);
  const musicCount=inRange.filter(c=>c.content_cat==='music').length;
  const rowsHtml=YR_MGRID_SUMMARY_CATS.map(({key,label,icon,color})=>{
    const valText=key==='music'?`${musicCount}곡`:(t[key]>0?_fmtDur(t[key]):'0분');
    return `<div class="yr-mgrid-catsum-row">
      <span class="yr-mgrid-catsum-label"><i class="ti ${icon}" style="color:${color};" aria-hidden="true"></i>${label}</span>
      <span class="yr-mgrid-catsum-val">${valText}</span>
    </div>`;
  }).join('');
  return `<div class="yr-mgrid-catsum"><div class="yr-mgrid-catsum-title">카테고리별 총 감상량</div>${rowsHtml}</div>`;
}

function renderYrContentMonthGrid(ctx){
  const el=document.getElementById('yr-content-monthgrid');
  if(!el)return;
  const monthlyByM=Array.from({length:12},()=>[]);
  (ctx.contents||[]).forEach(c=>{
    let mk=null;
    if(c.content_cat==='music'){if(c.start_date)mk=c.start_date.slice(0,7);}
    else if((_isContentFinished(c))&&c.end_date)mk=c.end_date.slice(0,7);
    if(!mk||!mk.startsWith(String(ctx.y)))return;
    const m=parseInt(mk.slice(5,7),10)-1;
    monthlyByM[m].push(c);
  });
  _yrMonthGridData=monthlyByM.map((items,m)=>m>=ctx.elapsedMonths?null:{items});
  _yrMonthGridActiveM=null;
  _yrMonthGridItemActiveId=null;

  el.innerHTML=`
    <div class="bento-item bento-half yr-mgrid-card">
      <div class="bento-lbl">월별 감상 그리드</div>
      <div class="bento-sub" style="margin-top:0;margin-bottom:10px;">달마다 얼마나 감상했는지 한눈에 볼 수 있어요. 눌러보면 그 달 목록이 나와요.</div>
      <div class="yr-mgrid-scroll">
        <div class="yr-mgrid-grid" id="yr-mgrid-grid">${_yrMgridGridHtml()}</div>
        ${_yrMgridCatSummaryHtml(ctx)}
      </div>
    </div>`;
  initYrContentHeightSync();
}

// rhythm_blocks에서 드라마/독서/영화 감상시간(분)을 월별로 집계 — renderTodayReading(오늘탭)과 동일 기준:
// cat==='enjoy' 블록을 content_cid(우선) 또는 텍스트 접두어(폴백)로 식별해 start~end 차이를 합산(_parseEnjoyBlock).
// 영화는 오늘탭과 동일한 이중 규칙 적용 — 리듬 기록이 있으면 그 시간 우선, 없으면(리듬 기록 없이 콘텐츠탭에만
// 등록·완결한 영화) contents.total_unit(러닝타임, 분)을 종료월(end_date 기준)에 대체로 카운트.
// 음악은 감상시간 개념이 없어(등록일만 존재) 애초에 제외 — 기존 콘텐츠 비교 전반의 규칙과 동일.
function _yrContentMinutesByMonth(rblocks,contents,mk){
  const sums={drama:0,book:0,movie:0};
  const movieTitlesWithRhythm=new Set();
  const contentsByCid=_contentsByCidMap(contents);
  (rblocks||[]).forEach(b=>{
    if(!b.start_time||!b.end_time)return;
    if(!b.date_key||!b.date_key.startsWith(mk))return;
    const parsed=_parseEnjoyBlock(b,contentsByCid);
    if(!parsed)return;
    const {cat,title}=parsed;
    if(cat==='movie')movieTitlesWithRhythm.add(title);
    const s=_paceParseHM(b.start_time),e=_paceParseHM(b.end_time);
    let mins=e-s;if(mins<0)mins+=1440;
    sums[cat]+=mins;
  });
  // 완결 영화 중 이 달에 종료됐고, 같은 달 리듬 기록이 없는 것만 러닝타임으로 대체(오늘탭과 동일 우선순위)
  (contents||[]).forEach(c=>{
    if(c.content_cat!=='movie'||c.status!=='done'||!c.total_unit)return;
    if(!c.end_date||!c.end_date.startsWith(mk))return;
    if(movieTitlesWithRhythm.has(c.title))return;
    sums.movie+=c.total_unit;
  });
  return sums;
}

const YR_CONTENT_TIME_CATS=[
  {key:'book',label:'책',color:'rgba(var(--pal-yellow-rgb),0.85)'},
  {key:'drama',label:'드라마',color:'rgba(var(--pal-pink-rgb),0.85)'},
  {key:'movie',label:'영화',color:'rgba(var(--pal-sky-rgb),0.85)'}
];

// 이번달 / 지난달 / 그 이전 평균(전전월~시작월) — 3줄 고정, 개월이 아무리 쌓여도 화면 폭이 늘지 않음.
// "지난달과 비교해 지금 뭘 더 보고 있나"를 즉시 보여주는 목적이라 라인차트 대신 가로 비중 막대 선택(2026-08).
function renderYrContentTimeCompare(ctx){
  const el=document.getElementById('yr-content-time-compare');
  if(!el)return;
  const curM=ctx.elapsedMonths-1; // 0-indexed 이번 달
  if(curM<0){el.innerHTML='';return;}

  const mkOf=m=>`${ctx.y}-${pad(m+1)}`;
  const curSums=_yrContentMinutesByMonth(ctx.rblocks,ctx.contents,mkOf(curM));
  const prevSums=curM>=1?_yrContentMinutesByMonth(ctx.rblocks,ctx.contents,mkOf(curM-1)):null;

  let earlierSums=null;
  if(curM>=2){
    earlierSums={drama:0,book:0,movie:0};
    let monthCount=0;
    for(let m=0;m<=curM-2;m++){
      const s=_yrContentMinutesByMonth(ctx.rblocks,ctx.contents,mkOf(m));
      YR_CONTENT_TIME_CATS.forEach(({key})=>{earlierSums[key]+=s[key];});
      monthCount++;
    }
    if(monthCount>0)YR_CONTENT_TIME_CATS.forEach(({key})=>{earlierSums[key]=earlierSums[key]/monthCount;});
  }

  const rowOf=(label,sums,sub)=>{
    if(!sums)return '';
    const total=YR_CONTENT_TIME_CATS.reduce((s,{key})=>s+sums[key],0);
    if(!total)return `<div class="yr-ctc-row"><div class="yr-ctc-row-lbl">${label}${sub?`<span class="yr-ctc-row-sub">${sub}</span>`:''}</div><div class="yr-ctc-empty">기록 없음</div></div>`;
    const segsHtml=YR_CONTENT_TIME_CATS.map(({key,color})=>{
      const pct=Math.round(sums[key]/total*100);
      return pct>0?`<div class="yr-ctc-seg" style="width:${pct}%;background:${color};"></div>`:'';
    }).join('');
    return `<div class="yr-ctc-row">
      <div class="yr-ctc-row-lbl">${label}${sub?`<span class="yr-ctc-row-sub">${sub}</span>`:''}</div>
      <div class="yr-ctc-bar">${segsHtml}</div>
    </div>`;
  };

  const rowsHtml=[
    rowOf('이번달',curSums),
    prevSums?rowOf('지난달',prevSums):'',
    earlierSums?rowOf('이전 평균',earlierSums,`${curM-1}개월 평균`):''
  ].join('');

  const legendHtml=YR_CONTENT_TIME_CATS.map(({label,color})=>
    `<div class="chart-legend-item"><span class="chart-legend-dot" style="background:${color}"></span>${label}</div>`
  ).join('');

  // 이번달·지난달·이전평균 전부 감상시간 0이면 빈 상태 문구로 대체
  const allEmpty=YR_CONTENT_TIME_CATS.every(({key})=>!curSums[key])
    &&(!prevSums||YR_CONTENT_TIME_CATS.every(({key})=>!prevSums[key]))
    &&(!earlierSums||YR_CONTENT_TIME_CATS.every(({key})=>!earlierSums[key]));
  if(allEmpty){
    el.innerHTML='<div class="empty-msg">감상 시간 기록이 부족해요</div>';
    return;
  }

  el.innerHTML=`
    <div class="bento-item bento-full">
      <div class="bento-lbl">월별 콘텐츠 시간 비중</div>
      <div class="bento-sub" style="margin-top:0;margin-bottom:12px;">책·드라마·영화에 쓴 시간의 비중을 비교해요.</div>
      <div class="yr-ctc-wrap">${rowsHtml}</div>
      <div class="chart-legend" style="margin-top:10px;">${legendHtml}</div>
    </div>`;
}

function renderYrContentTab(ctx){
  const inRange=_mrpContentsInRange(ctx.contents,`${ctx.y}-01-01`,`${ctx.y}-12-31`);
  const totalCount=countContentsCompletedInRange(ctx.contents,`${ctx.y}-01-01`,`${ctx.y}-12-31`);

  const introSubEl=document.getElementById('yr-content-intro-sub');
  if(introSubEl)introSubEl.textContent=`누적 ${totalCount}개의 콘텐츠, 그 흐름을 분석합니다.`;

  renderYrContentGallery(ctx);
  renderYrContentMonthGrid(ctx);
  renderYrContentTimeCompare(ctx);
  renderYrContentCumul(ctx,inRange);
}

// 평점/코멘트 요약 — contents 테이블의 실제 필드(stars: 0~5 별점, review: 완결 총평 텍스트) 기준.
// 카테고리별 누적 감상량 — 드라마/도서/영화 3개 장편 카테고리만 비교(음악은 소비 단위가 달라 제외, 전체요약의 방침과 동일)
function renderYrContentCumul(ctx,inRange){
  const el=document.getElementById('yr-content-cumul');
  if(!el)return;
  const cats=['drama','book','movie'];
  const unitLabel={drama:'편',book:'권',movie:'편'};
  const counts=cats.map(cat=>inRange.filter(c=>c.content_cat===cat).length);
  const maxCnt=Math.max(...counts,1);
  if(counts.every(c=>c===0)){el.innerHTML='';return;}

  const rowsHtml=cats.map((cat,i)=>{
    const cnt=counts[i];
    const pct=Math.round(cnt/maxCnt*100);
    const meta=CAT_ICON_META[cat];
    return `<div class="cumul-row"><div class="cumul-lbl">${meta.label}</div><div class="cumul-bar-bg"><div class="cumul-bar-fill" style="width:${pct}%; background:${meta.bg};"></div></div><div class="cumul-val">${cnt}${unitLabel[cat]}</div></div>`;
  }).join('');

  el.innerHTML=`
    <div class="bento-lbl">카테고리별 누적 감상량</div>
    <div class="cumul-list">${rowsHtml}</div>`;
}

// ══════════════════════════════════════════════════════════
// 리듬 — 표준하루밸런스 → 8대카테고리그리드 → 핵심리듬 월별흐름 → 늘고/줄어든 리듬
// ══════════════════════════════════════════════════════════

// ── 연간탭 공용 그룹핑 헬퍼 (2026-08 정리: 리듬/수면 렌더 함수들에 흩어져 있던 반복 로직 통합) ──

// ctx.rblocks를 연초~elapsedMonths까지 월별로 순회하며 각 달의 rows를 콜백에 넘긴다.
// 반환값은 콜백 결과를 모은 배열(길이=elapsedMonths) — 월별 라인차트/막대차트 데이터 조립에 공용 사용.
// rowsOverride를 주면 ctx.rblocks 대신 그 배열을 월별로 나눔(예: validRows만 대상인 수면 차트).
function _yrByMonth(ctx,mapFn,rowsOverride){
  const source=rowsOverride||ctx.rblocks;
  const out=[];
  for(let m=0;m<ctx.elapsedMonths;m++){
    const mk=`${ctx.y}-${pad(m+1)}`;
    const rowsInMonth=source.filter(r=>r.date_key&&r.date_key.startsWith(mk));
    out.push(mapFn(rowsInMonth,m));
  }
  return out;
}

function renderYrRhythmTab(ctx){
  renderYrRhythmStandardDay(ctx);
  renderYrRhythm9Grid(ctx);
  renderYrRhythmMonthlyFlow(ctx);
  renderYrRhythmChangeInsights(ctx);
}

// 표준 하루 밸런스 — 누적 평균 기준 상위 5개 카테고리를 24시간 막대로. 기존 timeline-24h-bar(월간탭) 재사용.
function renderYrRhythmStandardDay(ctx){
  const el=document.getElementById('yr-rhythm-standard-day');
  if(!el)return;
  const {d,dayCount}=_rhythmDurByCatWithDays(ctx.rblocks);
  if(!Object.keys(d).length){el.innerHTML='<div class="empty-msg">기록된 리듬이 없어요</div>';return;}
  const top5=Object.entries(d).sort((a,b)=>b[1]-a[1]).slice(0,5);
  const dayTotal=top5.reduce((s,[,min])=>s+min,0);
  const segsHtml=top5.map(([k,min])=>{
    const c=RHYTHM_CATS[k];if(!c)return'';
    const pct=dayTotal?Math.round(min/dayTotal*100):0;
    const catDays=dayCount[k]||1;
    const avgMin=Math.round(min/catDays);
    return `<div class="tl-seg" style="width:${pct}%;background:${c.color};">${_fmtDur(avgMin)}</div>`;
  }).join('');
  const legendHtml=top5.map(([k])=>{
    const c=RHYTHM_CATS[k];if(!c)return'';
    return `<div class="chart-legend-item"><span class="chart-legend-dot" style="background:${c.color}"></span>${c.label}</div>`;
  }).join('');
  el.innerHTML=`
    <div class="timeline-24h-wrap" style="padding-bottom:0;">
      <div class="timeline-24h-bar">${segsHtml}</div>
    </div>
    <div class="chart-legend" style="margin-top:14px;">${legendHtml}</div>`;
}

// 8대 카테고리 일평균 밸런스 — RHYTHM_CATS 8개 전부, 아이콘/색 그대로 재사용.
// 일평균의 분모는 카테고리별 실제 발생일수(월간리포트와 동일 기준) — 전체 기록일수로 나누면
// 어쩌다 한 번 한 활동이 실제보다 훨씬 낮게 희석되어 보이는 문제가 있었음.
function renderYrRhythm9Grid(ctx){
  const el=document.getElementById('yr-rhythm-9grid');
  if(!el)return;
  const {d,dayCount}=_rhythmDurByCatWithDays(ctx.rblocks);
  if(!Object.keys(d).length){el.innerHTML='<div class="empty-msg">기록된 리듬이 없어요</div>';return;}
  const itemsHtml=Object.entries(RHYTHM_CATS).map(([k,c])=>{
    const catDays=dayCount[k]||0;
    const avgMin=catDays?Math.round((d[k]||0)/catDays):0;
    return `<div class="r9-item"><div class="r9-icon" style="background:${c.color};"><i class="ti ${c.icon}"></i></div><div class="r9-val">${_fmtDur(avgMin)}</div><div class="r9-lbl">${c.label}</div></div>`;
  }).join('');
  el.innerHTML=`<div class="rhythm-9grid">${itemsHtml}</div>`;
}

// 핵심 리듬 4가지의 누적 월별 흐름 — 전체 기간 합산 상위 4개 카테고리를 월별 막대로.
// 각 카테고리 내에서 최댓값 월을 100%로 정규화(목업과 동일 방식).
function renderYrRhythmMonthlyFlow(ctx){
  const el=document.getElementById('yr-rhythm-monthly-flow');
  if(!el)return;
  if(!ctx.rblocks.length){el.innerHTML='<div class="empty-msg">기록된 리듬이 없어요</div>';return;}
  const {d:totalByCat}=_rhythmDurByCat(ctx.rblocks);
  // 외출(appointment)은 이동·약속처럼 예외적 성격이라 이 배너의 top4 후보에서만 제외(수면·식사가 별도 관리되는 것과 같은 맥락, 2026-08).
  const top4=Object.entries(totalByCat).filter(([k])=>k!=='appointment').sort((a,b)=>b[1]-a[1]).slice(0,4).map(([k])=>k);

  const byMonth=_yrByMonth(ctx,blocksInMonth=>_rhythmDurByCat(blocksInMonth).d);

  const cardsHtml=top4.map(k=>{
    const c=RHYTHM_CATS[k];
    const monthVals=byMonth.map(d=>d[k]||0);
    const maxVal=Math.max(...monthVals)||1;
    const barsHtml=monthVals.map((v,i)=>{
      const pct=Math.round(v/maxVal*100);
      return `<div class="r-sm-bar-col"><div class="r-sm-bar" style="height:${pct}%;background:${c.color}"></div><div class="r-sm-lbl">${i+1}월</div></div>`;
    }).join('');
    return `<div class="r-sm-card">
      <div class="r-sm-hdr"><div class="r-sm-title"><i class="ti ${c.icon}" style="color:${c.color}"></i>${c.label}</div></div>
      <div class="r-sm-bars">${barsHtml}</div>
    </div>`;
  }).join('');

  // 인사이트 — 마지막 달이 그 전달보다 늘어난 카테고리가 있으면 언급
  const lastIdx=ctx.elapsedMonths-1;
  const risingCats=top4.filter(k=>lastIdx>0&&(byMonth[lastIdx][k]||0)>(byMonth[lastIdx-1][k]||0));
  const risingText=risingCats.length
    ?`${risingCats.map(k=>RHYTHM_CATS[k].label).join('·')}${risingCats.length>1?'는':'은'} 최근 달에도 계속 늘어나는 중이라, 최근 들어 자리잡은 흐름으로 보여요.`
    :'월별로 큰 변화 없이 비슷한 패턴이 이어지고 있어요.';

  el.innerHTML=`
    <div class="rhythm-sm-grid">${cardsHtml}</div>
    <div class="insight-box tone-observe" style="margin-top:14px;">
      <i class="ti ti-chart-line"></i>
      <div><strong>추세:</strong> ${risingText}</div>
    </div>`;
}

// 가장 늘어난 리듬 / 가장 줄어든 리듬 — 습관탭 BEST FLOW/NEEDS CARE와 동일 원칙(전월 대비 아님, 시작달 대비
// 최근달 증감). 연간탭은 전체 흐름을 다루는 자리이고 전월 비교는 월간리포트의 역할이라 그 기준을 그대로 따름(2026-08).
// 외출(appointment)은 이동·약속 성격이라 후보에서 제외(renderYrRhythmMonthlyFlow의 top4 선정과 동일 방침).
// 2026-08 수정: 월 총합(분) 그대로 비교하면 "그 달에 며칠 기록했는지"에 따라 착시가 생김(기록을 늦게 시작한 달은
// 총합 자체가 작게 나와 증감폭이 실제보다 과장됨). 일평균(그 카테고리가 실제 기록된 날 기준)으로 바꾸고,
// "시간이 늘었다"와 "빈도(기록일수)가 늘었다"를 구분할 수 있도록 기록일수 변화도 함께 계산해 문구에 반영.
function renderYrRhythmChangeInsights(ctx){
  const el=document.getElementById('yr-rhythm-change-insights');
  if(!el)return;
  if(ctx.elapsedMonths<2||!ctx.rblocks.length){el.innerHTML='';return;}

  // 월별로 {avgMin(그 카테고리가 기록된 날 기준 일평균), days(그 카테고리가 실제 기록된 일수)}를 함께 계산
  const byMonth=_yrByMonth(ctx,blocksInMonth=>{
    const {d,dayCount}=_rhythmDurByCatWithDays(blocksInMonth);
    const out={};
    Object.keys(d).forEach(k=>{out[k]={avgMin:Math.round(d[k]/dayCount[k]),days:dayCount[k]};});
    return out;
  });
  const cats=Object.keys(RHYTHM_CATS).filter(k=>k!=='appointment');

  const stats=cats.map(k=>{
    const seq=byMonth.map(m=>m[k]?m[k].avgMin:null); // 기록 없는 달은 null(0으로 두면 "그 달엔 0분씩 했다"는 것과 헷갈림)
    const daysSeq=byMonth.map(m=>m[k]?m[k].days:0);
    let firstIdx=seq.findIndex(v=>v!=null);
    if(firstIdx===-1)return null; // 기록이 아예 없는 카테고리는 후보에서 제외
    // 앱 출시 첫 달(6월, 반달치)은 표본이 적어 우연히 튄 값이 "추세의 시작점"으로 오인될 수 있어
    // 비교 기준점에서 제외 — 습관탭 전체통계와 동일 원칙(2027-01, 봄이님 결정). YR_FIRST_LAUNCH_MONTH_IDX 참고.
    if(firstIdx<=YR_FIRST_LAUNCH_MONTH_IDX)firstIdx=YR_FIRST_LAUNCH_MONTH_IDX+1;
    if(firstIdx>=seq.length)return null; // 7월 이후 데이터가 아직 없으면(예: 6월까지만 경과) 후보에서 제외
    const activeSeq=seq.slice(firstIdx);
    const activeDaysSeq=daysSeq.slice(firstIdx);
    const validActive=activeSeq.filter(v=>v!=null);
    if(validActive.length<2)return null; // 비교할 달이 1개뿐이면 증감 의미 없음
    const firstAvg=validActive[0],lastAvg=validActive[validActive.length-1];
    const delta=lastAvg-firstAvg; // 일평균 기준 증감(분)
    const firstDays=activeDaysSeq[0],lastDays=activeDaysSeq[activeDaysSeq.length-1];
    const daysDelta=lastDays-firstDays; // 기록일수 증감(빈도 변화 참고용)
    return {key:k,label:RHYTHM_CATS[k].label,icon:RHYTHM_CATS[k].icon,color:RHYTHM_CATS[k].color,
      activeSeq,firstIdx,delta,firstDays,lastDays,daysDelta};
  }).filter(Boolean);

  if(stats.length<2){el.innerHTML='';return;} // 비교할 카테고리가 1개 이하면 의미 없어 생략

  const grown=[...stats].sort((a,b)=>b.delta-a.delta)[0];
  const shrunk=[...stats].sort((a,b)=>a.delta-b.delta)[0];
  if(grown.key===shrunk.key){el.innerHTML='';return;} // 카테고리가 1개뿐이라 같은 게 뽑히는 경우 방지

  const fmtDelta=mins=>{
    const sign=mins>=0?'+':'-';
    const abs=Math.abs(mins);
    return abs<60?`${sign}${abs}분`:`${sign}${_fmtDur(abs)}`;
  };
  // 빈도(기록일수) 변화가 함께 뚜렷할 때만 문구에 덧붙임 — 하루평균은 비슷한데 기록하는 날 자체가
  // 늘거나(예: 주1회→주3회) 줄었다면, "시간이 늘었다"보다 "더 자주/덜 자주 하게 됐다"는 설명이 더 정확함.
  const freqNote=daysDelta=>{
    if(daysDelta>=3)return ` 그만큼 기록하는 날도 늘었어요(+${daysDelta}일).`;
    if(daysDelta<=-3)return ` 기록하는 날 자체도 줄었어요(${daysDelta}일).`;
    return '';
  };
  const grownSpark=_yrSparklineSVG(grown.activeSeq,'#4a8f6a');
  const shrunkSpark=_yrSparklineSVG(shrunk.activeSeq,'#c08a2e');
  const firstMonthLabel=idx=>`${idx+1}월`;

  el.innerHTML=`
    <div class="habit-insights">
      <div class="habit-insight mint">
        <div class="habit-insight-tag">GROWING</div>
        <div class="habit-insight-number">${fmtDelta(grown.delta)}<span> /일</span></div>
        <div class="habit-insight-title"><i class="ti ${grown.icon}" style="color:${grown.color};margin-right:4px;" aria-hidden="true"></i>${escapeHtml(grown.label)}</div>
        <p>${firstMonthLabel(grown.firstIdx)}부터 지금까지 하루 평균이 가장 크게 늘어난 리듬이에요.${freqNote(grown.daysDelta)}</p>
        ${grownSpark}
      </div>
      <div class="habit-insight yellow">
        <div class="habit-insight-tag">SHRINKING</div>
        <div class="habit-insight-number">${fmtDelta(shrunk.delta)}<span> /일</span></div>
        <div class="habit-insight-title"><i class="ti ${shrunk.icon}" style="color:${shrunk.color};margin-right:4px;" aria-hidden="true"></i>${escapeHtml(shrunk.label)}</div>
        <p>${firstMonthLabel(shrunk.firstIdx)}부터 지금까지 하루 평균이 가장 크게 줄어든 리듬이에요.${freqNote(shrunk.daysDelta)}</p>
        ${shrunkSpark}
      </div>
    </div>`;
}

// ══════════════════════════════════════════════════════════
// 수면 — 목표 달성률, 수면시간 분포, 코어 회복구간
// ══════════════════════════════════════════════════════════
function _yrSleepDurationBuckets(validRows){
  const buckets=[
    {key:'u5',label:'5시간 미만',min:0,max:300,color:'rgba(255,205,150,0.85)'},
    {key:'5to6',label:'5~6시간',min:300,max:360,color:'rgba(190,225,205,0.85)'},
    {key:'6to7',label:'6~7시간',min:360,max:420,color:'rgba(150,190,215,0.85)'},
    {key:'o7',label:'7시간 이상',min:420,max:100000,color:'rgba(216,190,225,0.85)'}
  ];
  const counts=buckets.map(b=>validRows.filter(r=>{const m=_sleepDurMinOf(r);return m>=b.min&&m<b.max;}).length);
  return {buckets,counts,total:validRows.length};
}
function _yrCoreWindowStat(validRows){
  // 코어 회복구간 23:00~02:00 — sleep_time을 새벽 4시 컷 기준으로 보정(toDawnAdjustedMin, 기존 DAWN_CUTOFF_MIN 관례와 동일)한 뒤 판정.
  // cutoff=240(04:00) 기준: 00:00~03:59는 +1440(1440~1679)으로, 04:00~23:59는 그대로(240~1439)로 이동.
  // → 23:00(1380) 이후 ~ 02:00(다음날, 1440+120=1560) 이전이 코어 구간.
  let inCore=0;
  validRows.forEach(r=>{
    if(!r.sleep_time)return;
    const min=_dawnTimeToMin(r.sleep_time);
    const adjusted=toDawnAdjustedMin(min,4*60);
    if(adjusted>=1380&&adjusted<1560)inCore++;
  });
  return {inCore,outCore:validRows.length-inCore,pct:validRows.length?Math.round(inCore/validRows.length*100):0};
}
// 룰 기반 3~4단계 코멘트(비-API) — 코어구간 사수율 구간에 따라 표현 강도만 다르게.
// 실제 상관계수 계산 없이 흉내: ≥85% 뚜렷하게 / 70~84% 안정적인 편 / 55~69% 약한 경향 / <55%(또는 표본부족) 상관관계 언급 생략
// 룰 기반 코멘트(비-API) — 코어구간 사수율에 수면 규칙성 점수를 더해 교차 판단.
// 코어구간(언제 잤는지)만으론 "이른 시각에 잤다"까지만 알 수 있고, 매일 그 시각이 들쭉날쭉했는지는
// 규칙성 점수가 있어야 판단 가능해 함께 반영(2026-08). 실제 상관계수 계산 없이 두 지표의 조합만으로 표현 강도를 다르게.
function _yrCoreVsDurationComment(corePct,sampleSize,reg){
  if(sampleSize<20)return null; // 표본 부족 — 분포 사실만 서술, 상관관계는 언급하지 않음
  const regScore=reg?reg.score:null;
  if(corePct>=85){
    if(regScore!=null&&regScore>=65)return '사수율도 규칙성도 모두 높아요. 이 구간을 지킨 날일수록 수면시간도 뚜렷하게 안정적으로 이어졌어요.';
    if(regScore!=null&&regScore<40)return '사수율은 높지만 취침·기상 시각 자체는 들쭉날쭉한 편이라, 코어구간을 지킨 날에도 리듬이 완전히 안정적이진 않았어요.';
    return '사수율이 매우 높아요. 이 구간을 지킨 날일수록 수면시간도 뚜렷하게 안정적으로 이어졌어요.';
  }
  if(corePct>=70){
    if(regScore!=null&&regScore>=65)return '사수율이 높은 편이고 규칙성도 함께 좋아서, 전반적으로 안정적인 수면 리듬을 유지했어요.';
    return '사수율이 높은 편이라, 이 구간을 지킨 날일수록 수면시간도 안정적으로 이어지는 편이었어요.';
  }
  if(corePct>=55){
    if(regScore!=null&&regScore<40)return '이 구간을 지킨 날일수록 수면시간이 조금 더 안정적인 경향이 있었지만, 취침·기상 시각 자체의 편차는 큰 편이었어요.';
    return '이 구간을 지킨 날일수록 수면시간이 조금 더 안정적인 경향이 있었어요.';
  }
  if(regScore!=null&&regScore>=65)return '코어구간 사수율은 낮은 편이지만, 취침·기상 시각 자체는 비교적 일정하게 유지했어요.';
  return null;
}
function renderYrSleepTab(ctx){
  const validRows=ctx.sleepRows.filter(r=>r.sleep_time&&r.wake_time);
  if(!validRows.length){document.getElementById('yr-sleep-summary').innerHTML='<div class="empty-msg">기록된 수면이 없어요</div>';return;}

  const {avgMin,avgScore,reg}=_sleepStatsOf(validRows);
  const goalPct=Math.round(validRows.reduce((sum,r)=>{
    const durMin=_sleepDurMinOf(r);
    const pct=durMin>=SLEEP_GOAL_MIN?100:Math.max(0,100-(SLEEP_GOAL_MIN-durMin)/SLEEP_GOAL_MIN*100);
    return sum+pct;
  },0)/validRows.length);

  document.getElementById('yr-sleep-summary').innerHTML=`
    <div class="bento-grid-3 compact-3">
      <div class="bento-item"><div class="bento-lbl">평균 수면시간</div><div class="bento-val">${Math.floor(avgMin/60)}.${Math.round((avgMin%60)/60*10)}<span>h</span></div></div>
      <div class="bento-item"><div class="bento-lbl">평균 컨디션</div><div class="bento-val">${avgScore!=null?avgScore:'-'}<span>점</span></div></div>
      <div class="bento-item"><div class="bento-lbl">목표 달성률</div><div class="bento-val">${goalPct}<span>%</span></div></div>
    </div>`;

  const core=_yrCoreWindowStat(validRows);
  const coreCirc=2*Math.PI*40;
  const coreComment=_yrCoreVsDurationComment(core.pct,validRows.length,reg);

  // 수면 규칙성 — 취침/기상 시각의 표준편차를 100점 만점으로 환산(calcSleepRegularity, 주간/월간 리포트와 동일 계산).
  // 코어구간(언제 잤는지) 옆에 나란히 두어 "얼마나 일정하게 잤는지"를 함께 보여줌(2026-08, 여백 채움 겸 신규 배너).
  const regHtml=reg?`
    <div class="mrsl-half-card">
      <div class="mrsl-half-title">수면 규칙성</div>
      <div class="yr-reg-score-row">
        <div class="yr-reg-score-num" style="color:${reg.color};">${reg.score}<span>점</span></div>
        <div class="yr-reg-badge" style="background:${reg.color};">${reg.label}</div>
      </div>
      <div class="yr-reg-detail">
        <div class="yr-reg-detail-row"><span class="yr-reg-detail-dot" style="background:var(--pal-lavender-text);"></span>취침·기상 평균 편차 ±${reg.avgSd}분</div>
      </div>
    </div>`:'<div class="mrsl-half-card"><div class="mrsl-half-title">수면 규칙성</div><div class="empty-msg" style="padding:20px 0;">계산할 데이터가 부족해요</div></div>';

  document.getElementById('yr-sleep-distribution').innerHTML=`
    <div class="yr-sleep-half-row">
      <div class="mrsl-half-card">
        <div class="mrsl-half-title">코어 구간 점유율</div>
        <div class="donut-stat-wrap" style="margin-top:10px;gap:10px;">
          <div class="donut-svg-box" style="width:76px;height:76px;">
            <svg viewBox="0 0 100 100">
              <circle cx="50" cy="50" r="40" fill="none" stroke="var(--graph-track-color)" stroke-width="12"></circle>
              <circle cx="50" cy="50" r="40" fill="none" stroke="var(--pal-sky-text)" stroke-width="12" stroke-dasharray="${(core.pct/100*coreCirc).toFixed(2)} ${coreCirc.toFixed(2)}" stroke-dashoffset="0"></circle>
            </svg>
            <div class="donut-svg-center"><b>${core.pct}<span style="font-size:12px;">%</span></b></div>
          </div>
          <div style="flex:1;">
            <div style="display:flex;gap:8px;flex-direction:column;">
              <div style="display:flex;align-items:center;gap:6px;font-size:12px;color:var(--tp);font-weight:600;"><span style="width:10px;height:10px;border-radius:50%;background:var(--pal-sky-text);"></span>사수 ${core.inCore}일</div>
              <div style="display:flex;align-items:center;gap:6px;font-size:12px;color:var(--tm);font-weight:600;"><span style="width:10px;height:10px;border-radius:50%;background:var(--graph-track-color);"></span>이탈 ${core.outCore}일</div>
            </div>
          </div>
        </div>
      </div>
      ${regHtml}
    </div>
    <div class="insight-box tone-observe" style="margin-top:16px;">
      <i class="ti ti-moon-stars"></i>
      <div><strong>추세:</strong> 취침 시각으로 보면 ${validRows.length}일 중 ${core.inCore}일(${core.pct}%)이 코어 회복 구간(23:00~02:00) 안에 들어왔어요.${coreComment?' '+coreComment:''}</div>
    </div>`;

  renderYrSleepQuarterTime(ctx,validRows);
  renderYrSleepConditionFlow(ctx,validRows);
  renderYrSleepConditionTrace(ctx,validRows);
}

// 분기별 평균 취침·기상 시각 — 완결된 분기까지만(진행중 분기는 그 시점까지 데이터로 계산해 포함).
// 총 수면시간은 이미 상단 요약(전체 평균)에서 다루므로 여기선 시각의 변화에만 집중.
function renderYrSleepQuarterTime(ctx,validRows){
  const el=document.getElementById('yr-sleep-quarter-time');
  if(!el)return;
  const curMonth=ctx.elapsedMonths-1;
  const quarters=listQuartersUpTo(ctx.y,curMonth);
  if(quarters.length<1){el.innerHTML='';return;}

  const cardsHtml=quarters.map(({q,isFuture})=>{
    const range=quarterRangeOf(ctx.y,q).label;
    if(isFuture)return `<div class="ysqt-card empty"><div class="ysqt-range">${range}</div><div class="ysqt-empty">–</div></div>`;
    const {startMonth,endMonth}=quarterRangeOf(ctx.y,q);
    const sDk=`${ctx.y}-${pad(startMonth+1)}-01`;
    const eDk=`${ctx.y}-${pad(Math.min(endMonth,curMonth)+1)}-${pad(new Date(ctx.y,Math.min(endMonth,curMonth)+1,0).getDate())}`;
    const rowsInQ=validRows.filter(r=>r.date_key&&r.date_key>=sDk&&r.date_key<=eDk);
    if(!rowsInQ.length)return `<div class="ysqt-card empty"><div class="ysqt-range">${range}</div><div class="ysqt-empty">기록 없음</div></div>`;

    const sleepMins=rowsInQ.map(r=>_bedAdjMin(r.sleep_time)).filter(v=>v!=null);
    const wakeMins=rowsInQ.map(r=>_dawnTimeToMin(r.wake_time)).filter(v=>v!=null);
    const sleepAvg=sleepMins.length?sleepMins.reduce((a,b)=>a+b,0)/sleepMins.length:null;
    const wakeAvg=wakeMins.length?wakeMins.reduce((a,b)=>a+b,0)/wakeMins.length:null;

    // 24시간 축 위 점 — 22시~다음날14시 범위(16시간 폭)로 그려 취침·기상이 한 화면에 자연스럽게 들어오게 함.
    const axisStart=22*60,axisSpan=16*60; // 22:00 시작, 16시간 폭(22:00~14:00)
    const posOf=min=>{
      if(min==null)return null;
      const adjusted=min>=axisStart?min-axisStart:min+(1440-axisStart);
      return Math.min(100,Math.max(0,adjusted/axisSpan*100));
    };
    const sleepPos=posOf(sleepAvg),wakePos=posOf(wakeAvg);
    const dotsHtml=(sleepPos!=null?`<div class="ysqt-dot sleep" style="left:${sleepPos}%;"></div>`:'')
      +(wakePos!=null?`<div class="ysqt-dot wake" style="left:${wakePos}%;"></div>`:'');

    return `<div class="ysqt-card">
      <div class="ysqt-range">${range}</div>
      <div class="ysqt-axis">${dotsHtml}</div>
      <div class="ysqt-times">
        <span class="ysqt-time sleep">${sleepAvg!=null?_minToHHMM(sleepAvg):'-'}</span>
        <span class="ysqt-time wake">${wakeAvg!=null?_minToHHMM(wakeAvg):'-'}</span>
      </div>
    </div>`;
  }).join('');

  el.innerHTML=`
    <div class="bento-item bento-full">
      <div class="bento-lbl">분기별 취침 · 기상 시각</div>
      <div class="bento-sub" style="margin-top:0;margin-bottom:12px;">분기가 바뀌며 잠들고 일어나는 시각이 어떻게 움직였는지예요.</div>
      <div class="ysqt-grid">${cardsHtml}</div>
      <div class="chart-legend" style="margin-top:12px;">
        <div class="chart-legend-item"><span class="chart-legend-dot" style="background:var(--pal-lavender-text);border-radius:50%;"></span>취침</div>
        <div class="chart-legend-item"><span class="chart-legend-dot" style="background:var(--pal-orange-border);border-radius:50%;"></span>기상</div>
      </div>
    </div>`;
}

// 월별 수면 컨디션 흐름 — 컨디션 점수(sleep.score)만 단독으로. 콤보차트(수면시간+컨디션 결합, 삭제됨)와
// 달리 컨디션 자체의 흐름에만 집중. 라인차트 대신 막대(앱 톤 유지 원칙)로 표현.
function renderYrSleepConditionFlow(ctx,validRows){
  const el=document.getElementById('yr-sleep-condition-flow');
  if(!el)return;
  const scoredRows=validRows.filter(r=>r.score!=null&&!isNaN(r.score));
  if(scoredRows.length<2){el.innerHTML='';return;}

  const monthly=_yrByMonth(ctx,rowsInMonth=>{
    const scored=rowsInMonth.filter(r=>r.score!=null&&!isNaN(r.score));
    return scored.length?Math.round(scored.reduce((a,r)=>a+r.score,0)/scored.length):null;
  },scoredRows);

  const validMonthly=monthly.filter(v=>v!=null);
  if(validMonthly.length<2){el.innerHTML='';return;}

  const maxScore=Math.max(...validMonthly,1);
  const barsHtml=monthly.map((v,i)=>{
    if(v==null)return `<div class="c-bar-col"><div class="c-val">-</div><div class="c-bar" style="height:0%"></div></div>`;
    const pct=Math.round(v/maxScore*100);
    return `<div class="c-bar-col"><div class="c-val">${v}점</div><div class="c-bar" style="height:${pct}%;background:rgba(190,225,205,0.75);"></div></div>`;
  }).join('');
  const labelsHtml=monthly.map((_,i)=>`<span>${i+1}월</span>`).join('');

  el.innerHTML=`
    <div class="bento-item bento-full">
      <div class="bento-lbl">월별 수면 컨디션 흐름</div>
      <div class="bento-sub" style="margin-top:0;">그달의 평균 컨디션 점수예요.</div>
      <div class="combo-wrap" style="height:120px;">
        <div class="combo-bars">${barsHtml}</div>
        <div class="combo-labels">${labelsHtml}</div>
      </div>
    </div>`;
}

// 컨디션 낮은 날, 전날의 공통점 — 단일 원인으로 단정하지 않고 여러 요인(업무·외출·휴식시간, 취침시각,
// 전날 컨디션)을 동시에 계산해 유의미하게 차이나는 것만 전부 나열. 하나만 골라 "이것 때문"이라고 말하는 건
// 성급한 단정이라는 피드백 반영(2026-08) — 복합 요인을 있는 그대로 보여주는 게 정직하다는 원칙.
// 대상 날짜는 "전날"(date_key-1) — sleep.date_key는 기상일 기준이라 그 전날이 실제로 깨어있던 낮 시간대.
function renderYrSleepConditionTrace(ctx,validRows){
  const el=document.getElementById('yr-sleep-condition-trace');
  if(!el)return;
  const scoredRows=validRows.filter(r=>r.score!=null&&!isNaN(r.score)&&r.date_key);
  if(scoredRows.length<20){el.innerHTML='';return;} // 표본 부족 — 하위 30%를 나눠도 의미있는 비교가 안 됨

  const sorted=[...scoredRows].sort((a,b)=>a.score-b.score);
  const lowCount=Math.max(10,Math.round(sorted.length*0.3));
  if(lowCount>=sorted.length){el.innerHTML='';return;}
  const lowRows=sorted.slice(0,lowCount),restRows=sorted.slice(lowCount);
  const lowDates=new Set(lowRows.map(r=>r.date_key));
  const restDates=new Set(restRows.map(r=>r.date_key));

  const prevDateKeyOf=dk=>{
    const d=new Date(dk+'T00:00:00');
    d.setDate(d.getDate()-1);
    return dateKey(d);
  };
  const lowPrevDates=[...lowDates].map(prevDateKeyOf);
  const restPrevDates=[...restDates].map(prevDateKeyOf);
  const lowPrevSet=new Set(lowPrevDates),restPrevSet=new Set(restPrevDates);

  // 요인1~3: 업무/외출/휴식 — 전날 rblocks 카테고리별 일평균(분)
  const avgByCat=(prevDateSet)=>{
    const byDate={};
    ctx.rblocks.forEach(b=>{
      if(!b.date_key||!prevDateSet.has(b.date_key))return;
      (byDate[b.date_key]=byDate[b.date_key]||[]).push(b);
    });
    const dateList=Object.keys(byDate);
    if(!dateList.length)return {};
    const agg={};
    dateList.forEach(dk=>{
      const {d}=_rhythmDurByCat(byDate[dk]);
      Object.entries(d).forEach(([k,v])=>{agg[k]=(agg[k]||0)+v;});
    });
    const avg={};
    Object.keys(agg).forEach(k=>{avg[k]=agg[k]/dateList.length;});
    return avg;
  };
  const lowCatAvg=avgByCat(lowPrevSet),restCatAvg=avgByCat(restPrevSet);

  // 요인4: 취침시각 — 전날 밤 취침시각(정오 기준 보정, _bedAdjMin). 전날 자체가 sleep row로 존재해야 계산 가능
  // (연속된 이틀치 sleep 기록이 필요 — 전날에 기록이 없으면 그 날짜는 자연히 제외됨).
  const sleepByDk={};
  validRows.forEach(r=>{if(r.date_key&&r.sleep_time)sleepByDk[r.date_key]=_bedAdjMin(r.sleep_time);});
  const avgSleepTimeOf=dateList=>{
    const vals=dateList.map(dk=>sleepByDk[dk]).filter(v=>v!=null);
    return vals.length?vals.reduce((a,b)=>a+b,0)/vals.length:null;
  };
  const lowSleepTimeAvg=avgSleepTimeOf(lowPrevDates),restSleepTimeAvg=avgSleepTimeOf(restPrevDates);

  // 요인5: 전날 컨디션 — 전날 자체의 sleep.score(컨디션 자기상관 — 컨디션 저하가 며칠 이어지는지)
  const scoreByDk={};
  scoredRows.forEach(r=>{scoreByDk[r.date_key]=r.score;});
  const avgScoreOf=dateList=>{
    const vals=dateList.map(dk=>scoreByDk[dk]).filter(v=>v!=null);
    return vals.length?vals.reduce((a,b)=>a+b,0)/vals.length:null;
  };
  const lowPrevScoreAvg=avgScoreOf(lowPrevDates),restPrevScoreAvg=avgScoreOf(restPrevDates);

  // 5개 요인을 같은 형식으로 모아서 유의미한 차이(임계값 이상)만 필터링, 차이가 큰 순으로 정렬
  const factors=[];
  ['work','appointment','rest'].forEach(k=>{
    const low=lowCatAvg[k]||0,rest=restCatAvg[k]||0;
    if(low===0&&rest===0)return;
    factors.push({type:'duration',key:k,label:RHYTHM_CATS[k].label,icon:RHYTHM_CATS[k].icon,color:RHYTHM_CATS[k].color,diff:low-rest,low,rest,thresholdMin:10});
  });
  if(lowSleepTimeAvg!=null&&restSleepTimeAvg!=null){
    factors.push({type:'time',key:'sleeptime',label:'취침시각',icon:'ti-moon',color:'var(--pal-lavender-text)',diff:lowSleepTimeAvg-restSleepTimeAvg,low:lowSleepTimeAvg,rest:restSleepTimeAvg,thresholdMin:15});
  }
  if(lowPrevScoreAvg!=null&&restPrevScoreAvg!=null){
    factors.push({type:'score',key:'prevscore',label:'전날 컨디션',icon:'ti-mood-empty',color:'var(--pal-sky-text)',diff:lowPrevScoreAvg-restPrevScoreAvg,low:lowPrevScoreAvg,rest:restPrevScoreAvg,thresholdMin:8});
  }

  const significant=factors.filter(f=>Math.abs(f.diff)>=f.thresholdMin).sort((a,b)=>Math.abs(b.diff)-Math.abs(a.diff));

  if(!significant.length){
    el.innerHTML=`
      <div class="bento-item bento-full">
        <div class="bento-lbl">컨디션 낮은 날, 전날의 공통점</div>
        <div class="insight-box tone-observe" style="margin-top:8px;"><i class="ti ti-search"></i><div><strong>관찰:</strong> 컨디션이 낮았던 날의 전날에서 뚜렷한 공통점은 아직 보이지 않아요.</div></div>
      </div>`;
    return;
  }

  const rowsHtml=significant.map(f=>{
    let descText;
    if(f.type==='duration'){
      const moreOrLess=f.diff>0?'더 많았어요':'더 적었어요';
      descText=`전날 평균 ${_fmtDur(Math.round(f.low))} <span class="yr-ctrace-diff">(평소보다 ${f.diff>0?'+':''}${_fmtDur(Math.round(Math.abs(f.diff)))})</span> — 평소보다 ${moreOrLess}`;
    }else if(f.type==='time'){
      const laterOrEarlier=f.diff>0?'늦음':'이름';
      descText=`평균 ${_minToHHMM(f.low)} <span class="yr-ctrace-diff">(평소보다 ${_fmtDur(Math.round(Math.abs(f.diff)))} ${laterOrEarlier})</span>`;
    }else{
      const higherOrLower=f.diff>0?'높음':'낮음';
      descText=`평균 ${Math.round(f.low)}점 <span class="yr-ctrace-diff">(평소보다 ${f.diff>0?'+':''}${Math.round(f.diff)}점 ${higherOrLower})</span>`;
    }
    return `<div class="yr-ctrace-row">
      <div class="yr-ctrace-icon" style="background:${f.color};"><i class="ti ${f.icon}" aria-hidden="true"></i></div>
      <div class="yr-ctrace-body">
        <div class="yr-ctrace-title">${escapeHtml(f.label)}</div>
        <div class="yr-ctrace-desc">${descText}</div>
      </div>
    </div>`;
  }).join('');

  // 관찰 문장 — 걸린 요인 조합에 따라 톤만 다르게(비-API, 템플릿 조합)
  const hitKeys=new Set(significant.map(f=>f.key));
  let observeText;
  if((hitKeys.has('work')||hitKeys.has('appointment'))&&hitKeys.has('sleeptime')){
    observeText='활동(업무·외출)이 길었던 날일수록 취침도 늦어지는 경향이 함께 나타났어요.';
  }else if(hitKeys.has('prevscore')){
    observeText='컨디션이 하루이틀 이어서 낮게 나타나는 흐름도 보여요.';
  }else{
    observeText='컨디션이 낮았던 날의 전날엔 몇 가지 특징이 함께 나타났어요.';
  }

  el.innerHTML=`
    <div class="bento-item bento-full">
      <div class="bento-lbl">컨디션 낮은 날, 전날의 공통점</div>
      <div class="bento-sub" style="margin-top:0;margin-bottom:12px;">컨디션 하위 ${lowCount}일의 전날을, 그 외 날의 전날과 비교했어요.</div>
      <div class="yr-ctrace-list">${rowsHtml}</div>
      <div class="insight-box tone-observe" style="margin-top:12px;">
        <i class="ti ti-search"></i>
        <div><strong>관찰:</strong> ${observeText} 하나가 직접적인 원인이라 단정할 순 없지만, 여러 요인이 겹쳐 나타난다는 점은 참고할 만해요.</div>
      </div>
    </div>`;
}

// ══════════════════════════════════════════════════════════
// 오늘탭 — 좌: 상단 수면/습관 배너(1:1)+하루한줄+리듬세로바(일정 도트 포함, 07시부터)+시간표/완료투두(같은 시간축 정렬)
// 우: 오늘일정+타임테이블(나란히) → 메모 → 오늘 할 일 → 감상+비교
// 날짜 상태는 사이드바/주간/월간탭과 동일하게 전역 _selectedDate를 공유(shiftTimelineDate로 이동).
// ══════════════════════════════════════════════════════════

function shiftTimelineDate(delta){
  _selectedDate.setDate(_selectedDate.getDate()+delta);
  loadTimelineTab();
}

// 날짜 이동 시 경쟁상태(race condition) 방지용 세대 토큰. loadTimelineTab이 매 호출마다 값을 올리고
// 자신의 세대를 캡처해둔 뒤, 비동기 조회가 끝난 시점과 지연 재동기화(syncTimelineTrackHeight의
// requestAnimationFrame/setTimeout/ResizeObserver 콜백) 시점 모두에서 여전히 최신 세대인지 검사한다.
// 2026-09-12 버그수정: 화살표를 빠르게 눌러 날짜를 연속 이동하면, 먼저 시작된 이전 날짜의 조회/지연
// 렌더가 최신 날짜 렌더보다 늦게 끝나 화면을 다시 덮어쓰는 문제가 있었음(특히 타임라인 트랙만 유독
// 심했던 이유는 syncTimelineTrackHeight의 2차 renderTimelineTrack 호출이 rAF로 한 박자 늦게 실행되기
// 때문 — 그 사이 다음 날짜 이동이 끼어들면 이전 dk로 지연 실행된 렌더가 마지막에 승리해버림).
let _tlLoadGen=0;

async function loadTimelineTab(){
  const myGen=++_tlLoadGen;
  const dk=dateKey(_selectedDate);
  document.getElementById('tl-date').textContent=`${_selectedDate.getMonth()+1}월 ${_selectedDate.getDate()}일`;
  document.getElementById('tl-dow').textContent=DOW[_selectedDate.getDay()]+'요일';

  // 연속일정(며칠짜리 일정)은 시작일의 date_key에만 저장되므로, 오늘 하루치 조회로는 잡히지 않는다.
  // 본앱 getActiveMultiDayEvents와 동일 원칙(최근 MULTIDAY_LOOKBACK_DAYS일 lookback) — 여기선 로컬 캐시가 없어 날짜별 순회 대신
  // 범위 쿼리 한 번으로 가져온 뒤 JS에서 "오늘을 포함하는 것"만 걸러 dayIndex/totalDays를 계산한다(2026-09-25).
  const lookbackStartDk=dateKey(new Date(new Date(dk+'T00:00:00').getTime()-(MULTIDAY_LOOKBACK_DAYS-1)*86400000));

  const [todos,sleepRows,habits,habitChecks,meals,contents,rblocks,todayManualRows,onelineRows,multidayRows,finalReviewRows]=await Promise.all([
    supaFetch(`todos?date_key=eq.${dk}&order=created.asc`),
    supaFetch(`sleep?date_key=eq.${dk}`),
    supaFetch(`habits?order=sort_order.asc`),
    supaFetch(`habit_checks?date_key=eq.${dk}`),
    supaFetch(`meal_entries?date_key=eq.${dk}`),
    supaFetch(`contents?or=(status.eq.watching,and(status.eq.done,end_date.eq.${dk}),start_date.eq.${dk})&order=created.desc&limit=10`),
    supaFetch(`rhythm_blocks?date_key=eq.${dk}&order=start_time.asc`),
    supaFetch(`goal_notes?note_key=eq.${encodeURIComponent('wcal_manual_'+dk.slice(0,7))}`),
    supaFetch(`goal_notes?note_key=eq.${encodeURIComponent('oneline:'+dk)}`),
    supaFetch(`todos?date_key=gte.${lookbackStartDk}&date_key=lte.${dk}&is_event=eq.true&event_end_date=not.is.null&order=date_key.asc`),
    // 완결 총평(review) — 저장 시각(review_saved_dk)이 완결일(end_date)과 다를 수 있어(예: 완결 며칠 뒤 총평 작성)
    // 위 contents 조회(watching/오늘완결/오늘시작 좁은 조건)로는 놓칠 수 있음. 본앱 getContentMemoItemsForDate와
    // 동일하게 review_saved_dk를 직접 서버 필터링(음악 제외)해서 정확히 가져온다(2026-09-25).
    supaFetch(`contents?content_cat=neq.music&review_saved_dk=eq.${dk}&select=client_id,content_cat,title,poster,review,review_saved_time`)
  ]);
  // 오늘(dk)이 [시작일, 종료일] 범위 안에 있는 연속일정만 남기고, 표시에 필요한 dayIndex/totalDays를 계산.
  // 시작=종료(=오늘)면 실질적으로 하루짜리이므로 제외(본앱 getActiveMultiDayEvents와 동일 방어).
  const multidayEvents=(multidayRows||[]).filter(e=>e.date_key<=dk&&e.event_end_date>=dk&&!(e.date_key===dk&&e.event_end_date===dk))
    .map(e=>{
      const startD=new Date(e.date_key+'T00:00:00'),endD=new Date(e.event_end_date+'T00:00:00'),todayD=new Date(dk+'T00:00:00');
      return {...e,_startDk:e.date_key,dayIndex:Math.round((todayD-startD)/86400000)+1,totalDays:Math.round((endD-startD)/86400000)+1};
    });
  // 조회가 끝난 시점에 이미 더 최신 날짜 이동이 일어났다면, 이 결과로 렌더하지 않고 여기서 중단.
  // (여러 날짜를 빠르게 이동해도 각 요청은 끝까지 실행되지만, 화면 반영은 마지막 요청 결과만 함.)
  if(myGen!==_tlLoadGen)return;

  const sleep=sleepRows&&sleepRows[0];
  const mealsRow=mealEntriesToRow(meals); // 끼니당 1행(meal_entries) → 예전 하루 1객체 모양(breakfast/breakfast_time…)

  // 할일/메모/감상/하루한줄 렌더 — 일정과 타임테이블은 토글 없이 나란히 동시 노출.
  // renderTodayOnelineHl/renderTodayMemos는 async(내부에서 supaFetch로 추가 조회)라 await 없이 그냥 호출하면
  // 완료 시점이 들쭉날쭉해져, 그 결과로 오른쪽 영역 높이가 나중에 바뀌어도 이미 지나간 동기화 타이밍(아래
  // syncTimelineTrackHeight의 rAF×2/폰트로드/400ms 타이밍)이 그 변화를 놓칠 수 있었음 — 특히 메모가 길어
  // memo-txt-photo 등으로 줄바꿈이 늘어나는 경우 우측이 나중에 커지면서 좌측 트랙과 안 맞는 원인이었음
  // (2026-09-11). 이제 Promise.all로 실제 완료를 기다린 뒤에만 아래 높이 동기화를 시작한다.
  const rightRenderDone=Promise.all([
    renderTodayOnelineHl(onelineRows&&onelineRows[0]),
    renderTodayMemos(dk,contents,finalReviewRows)
  ]);
  renderTimelineTodos(todos||[]);
  renderTimelineEventsAndSchedule(todos||[],multidayEvents);
  const todayManual=((todayManualRows&&todayManualRows[0]&&todayManualRows[0].lines)||[]).filter(it=>it.dk===dk);
  renderTodayReading(dk,rblocks||[],contents||[],todayManual);


  // 좌측 상단 — 수면배너 + 습관배너(아이콘만)
  renderTimelineSleepBanner(sleep);
  renderTimelineHabitBanner(dk,habits||[],habitChecks||[]);
  renderTimelineTrack(dk,todos||[],sleep,mealsRow,rblocks||[],undefined,contents||[],habits||[],habitChecks||[]);
  const compareCardDone=renderTimelineCompareCard(dk,todos||[],sleep,rblocks||[],habits||[],habitChecks||[]);

  // 좌우 높이 동기화 — 오른쪽 영역(도넛~감상/습관까지) 실제 렌더 높이를 측정해, 그 값을 트랙 전체 높이(TOTAL_H)로
  // 다시 사용해 트랙을 재렌더링. 이렇게 하면 0~24시 전체가 스크롤 없이 오른쪽 높이 안에 정확히 들어맞는다.
  // (기존에는 트랙을 고정 900px로 그린 뒤 컨테이너만 잘라서 스크롤을 만들었는데, 그러면 24시가 항상 스크롤 밖으로
  // 밀려나 있었음 — 트랙 콘텐츠 자체를 오른쪽 실측 높이 기준으로 다시 그리는 방식으로 수정.)
  // 우측 비동기 렌더(메모·하루한줄·비교카드)가 실제로 끝난 뒤에 동기화를 시작 — 그 전에는 오른쪽 높이가
  // 아직 최종값이 아니므로 이르게 측정하면 어긋난다.
  Promise.all([rightRenderDone,compareCardDone]).then(()=>{
    if(myGen!==_tlLoadGen)return; // 대기하는 동안 더 최신 날짜 이동이 있었으면 동기화 자체를 시작하지 않음
    syncTimelineTrackHeight(dk,todos,sleep,mealsRow,rblocks,contents||[],habits||[],habitChecks||[],myGen);
  });
}

// 좌우 높이 동기화를 별도 함수로 분리 — 첫 탭 진입 시 폰트/레이아웃이 아직 자리잡기 전에 offsetHeight를 측정해
// 실제보다 낮게 나오는 문제(재방문 시에만 정확해지던 현상)를 보정하기 위해, 두 프레임 뒤에 측정하고
// 웹폰트 로딩 완료 후에도 한 번 더 재동기화한다.
let _isFirstTimelineLoad=true; // 앱 최초 로딩 시에는 사이드바 캘린더/인사배너 등 다른 초기화가 동시에 돌면서
// 레이아웃이 계속 바뀌는 중이라 rAF 두 번만으로는 최종 높이가 잡히기 전에 측정되는 경우가 있어, 이 경우에만
// 넉넉한 지연을 둔 추가 재동기화를 한 번 더 건다(재방문 시에는 이미 안정적이라 불필요).
function syncTimelineTrackHeight(dk,todos,sleep,mealsRow,rblocks,contents,habits,habitChecks,gen){
  const doSync=()=>{
    if(gen!==_tlLoadGen)return; // 이 동기화가 예약된 뒤 더 최신 날짜 이동이 있었으면 건너뜀(경쟁상태 방지, 2026-09-12)
    const sideEl=document.getElementById('side');
    const sidebarOpen=sideEl&&!sideEl.classList.contains('collapsed');
    const trackCardEl=document.querySelector('.tl-track-card');
    // 세로모드(760px 이하) 또는 사이드바 펼침으로 좌측 폭이 좁아지는 경우: 우측 실측 동기화 대신
    // .tl-track-card의 고정 max-height(CSS 지정)+내부 스크롤에 맡기고, 대신 스크롤 위치를 현재시각이
    // 카드 중앙에 오도록 맞춰준다(트랙 자체 높이는 기본 TOTAL_H=900 그대로 렌더됨).
    const isNarrow=window.innerWidth<=760;
    if(sidebarOpen||isNarrow){
      if(trackCardEl){
        trackCardEl.classList.add('tl-ready'); // 이 분기는 재렌더가 없으므로(TOTAL_H 그대로) 바로 노출
        requestAnimationFrame(()=>{
          const nowDot=trackCardEl.querySelector('.tl-now-dot');
          if(nowDot){
            const targetTop=nowDot.offsetTop-(trackCardEl.clientHeight/2);
            trackCardEl.scrollTop=Math.max(targetTop,0);
          }
        });
      }
      return;
    }
    const rightEl=document.querySelector('.tl-half-right');
    if(!rightEl||!trackCardEl){if(trackCardEl)trackCardEl.classList.add('tl-ready');return;}
    const cardPadding=46; // .tl-track-card의 상하 padding(20px+26px) 근사값
    // 우측 전체 높이(일정/타임테이블+메모+할일+감상)에 맞춰 트랙 높이 결정 — 좌측 상단 배너(수면+습관)는 트랙 밖에
    // 별도로 있으므로 그 높이만큼 빼서 트랙 카드 자체의 목표 높이를 우측과 맞춤.
    const bannersEl=document.querySelector('.tl-top-banners');
    const bannersH=(bannersEl?bannersEl.offsetHeight:0)+12; // 배너와 트랙카드 사이 margin-bottom(12px) 포함
    const targetH=Math.max(rightEl.offsetHeight-cardPadding-bannersH,400);
    renderTimelineTrack(dk,todos||[],sleep,mealsRow,rblocks||[],targetH,contents||[],habits||[],habitChecks||[]);
    // 카드 외곽 높이(max-height)는 컨텐츠 높이(targetH)에 패딩을 더한 값이어야 우측과 정확히 맞음 —
    // 이전에는 패딩을 빼지 않고 rightEl 전체 높이를 그대로 넣어 트랙 카드가 우측보다 패딩만큼 더 커 보였음.
    trackCardEl.style.maxHeight=(targetH+cardPadding)+'px';
    trackCardEl.style.overflowY='auto';
    trackCardEl.classList.add('tl-ready'); // 실측 기준 재렌더(정확한 텍스트 위치)가 끝난 뒤에만 노출
  };
  if(gen!==_tlLoadGen)return; // 진입 시점에 이미 낡은 세대면 예약조차 하지 않음
  // [2026-09-06] 탭/날짜 전환 시 이전 트랙이 잠깐 남아있다 깜빡이지 않도록, 재렌더 시작 전 매번 숨김 처리.
  const existingCard=document.querySelector('.tl-track-card');
  if(existingCard)existingCard.classList.remove('tl-ready');
  // 1차: 두 프레임 뒤(레이아웃이 한 번 더 안정된 시점)에 측정 — 모든 로드에 항상 필요.
  requestAnimationFrame(()=>requestAnimationFrame(doSync));
  // 2차/3차 재동기화(웹폰트 로딩 대기, 400ms 지연 재확인)는 앱 최초 로딩 때만 필요한 보정 —
  // 이후 날짜 이동이나 탭 재방문 시에는 폰트도 이미 로드돼 있고 레이아웃도 안정적이라 1차만으로 충분한데,
  // 이전엔 매번 걸려서 renderTimelineTrack(및 그 안의 computeRhythmBlocksRawTablet)이 불필요하게 추가 실행됐음.
  if(_isFirstTimelineLoad){
    _isFirstTimelineLoad=false;
    // 웹폰트 로딩이 늦게 끝나 카드 높이가 뒤늦게 바뀌는 경우를 대비한 재동기화
    if(document.fonts&&document.fonts.ready){
      document.fonts.ready.then(()=>requestAnimationFrame(doSync));
    }
    // 다른 초기화(사이드바 캘린더 렌더 등)까지 다 끝난 뒤 최종적으로 한 번 더 재확인
    setTimeout(doSync,400);
  }
  // 안전망: 위 고정 타이밍들 이후에도 오른쪽 영역 높이가 바뀌는 경우(사진메모 썸네일·콘텐츠 포스터 등
  // <img>가 뒤늦게 로드돼 늘어나는 경우, 메모가 길어 줄바꿈이 늘어나는 경우 등)를 모두 커버하기 위해
  // ResizeObserver로 우측 영역을 계속 감시하다가 높이가 바뀌면 자동 재동기화한다. doSync 자신이
  // trackCardEl의 max-height를 바꾸므로, 좌측 트랙 카드 자체는 감시 대상에서 제외해 무한루프를 막는다(2026-09-11).
  // ResizeObserver는 탭 최초 진입 시 한 번만 등록되는 영구 콜백이라 gen을 클로저로 캡처하지 않고, 매번 실행
  // 시점의 doSync 내부 검사(gen!==_tlLoadGen)에 맡긴다 — 단, doSync 자체가 이 gen을 캡처하므로, 날짜 이동
  // 후 첫 리사이즈 콜백은 이전 gen의 doSync를 참조하지만 그 안의 가드가 걸러내므로 안전함.
  const rightElForObserve=document.querySelector('.tl-half-right');
  if(rightElForObserve&&!rightElForObserve._tlResizeObserverAttached&&window.ResizeObserver){
    rightElForObserve._tlResizeObserverAttached=true;
    let lastH=null;
    const ro=new ResizeObserver(()=>{
      const h=rightElForObserve.offsetHeight;
      if(h===lastH)return;
      lastH=h;
      requestAnimationFrame(doSync);
    });
    ro.observe(rightElForObserve);
  }
}

// ── 좌측 상단 수면배너 — 본앱 sleep-card.collapsed 상태(sleep-collapsed-row)를 그대로 이식.
// 점수 얼굴 아이콘은 본앱과 동일하게 getSleepScoreLevel(score).icon을 그대로 사용(오늘탭 평균비교 배지는 없음 — 얼굴 아이콘만 필요).
function renderTimelineSleepBanner(sleep){
  const scoreEl=document.getElementById('tl-sleep-score');
  const sEl=document.getElementById('tl-sleep-sleep'),wEl=document.getElementById('tl-sleep-wake'),dEl=document.getElementById('tl-sleep-dur');
  const s=sleep&&sleep.sleep_time,w=sleep&&sleep.wake_time;
  if(scoreEl){
    scoreEl.innerHTML=(sleep&&sleep.score!=null)
      ?`<i class="ti ${getSleepScoreLevel(sleep.score).icon}" style="color:var(--sleep-warmgray);" aria-hidden="true"></i>`
      :`<i class="ti ti-moon" style="opacity:.35;color:var(--sleep-warmgray);" aria-hidden="true"></i>`;
  }
  if(sEl)sEl.textContent=s||'--:--';
  if(wEl)wEl.textContent=w||'--:--';
  if(dEl){
    if(s&&w){
      const m=_sleepDurMinOf({sleep_time:s,wake_time:w});
      dEl.textContent=Math.floor(m/60)+'h'+(m%60?' '+(m%60)+'m':'');
    }else{
      dEl.textContent='';
    }
  }
}

// ── 좌측 상단 습관배너 — 제목 없이 아이콘만, 체크된 것만 색이 들어옴(오늘탭 habit-row 마크업 재사용, 텍스트만 숨김).
// 그 날짜(dk) 기준으로 아직 생성 전이거나 이미 archive된 습관은 표기하지 않음(_isHabitActiveOn 재사용).
function renderTimelineHabitBanner(dk,habits,checks){
  const el=document.getElementById('tl-habits');
  const activeHabits=_getHabitsActiveOnDate(habits,dk);
  if(!activeHabits.length){el.innerHTML='<div class="empty-msg">등록된 습관 없음</div>';return;}
  const colorMap={mint:'var(--pal-mint-rgb)',pink:'var(--pal-pink-rgb)',sky:'var(--pal-sky-rgb)',yellow:'var(--pal-yellow-rgb)',lavender:'var(--pal-lavender-rgb)',orange:'var(--pal-orange-rgb)',warmgray:'var(--pal-warmgray-rgb)',lime:'var(--pal-lime-rgb)'};
  el.innerHTML=`<div class="habit-grid">${activeHabits.map(h=>{
    const done=_isHabitChecked(h,checks);
    const c=done?(colorMap[h.color]||'var(--pal-warmgray-rgb)'):'var(--pal-warmgray-rgb)';
    const hIcon=getHabitIcon(h.name);
    const iconHtml=hIcon?`<i class="ti ${hIcon} habit-row-icon" style="color:rgba(${c},${done?1:0.35});" aria-hidden="true"></i>`:'';
    return `<div class="habit-row${done?' done':''}">${iconHtml}</div>`;
  }).join('')}</div>`;
}

// ── 감상 옆: 오늘 vs 어제·지난달 비교 카드 — 두 줄로, 서로 다른 지표에서 가장 특징적인 것 2개를 뽑아 보여줌.
// 본앱 오후홈탭에 곧 추가될 예정인 동일 컨셉의 아카이브 버전(우선순위 규칙은 독립 설계 — _paceWeekInsight와는
// 비교 기준(최근7일 vs 어제/같은요일)이 달라 그대로 이식하지 않음).
const TL_COMPARE_CAT_PHRASE={work:'업무',exercise:'운동',home:'살림',rest:'휴식',note:'작업',enjoy:'감상',groom:'단장'};
function _tlRhythmCatDurations(rblocks){
  const dur={};
  (rblocks||[]).forEach(b=>{
    if(!b.start_time||!b.end_time||!b.cat)return;
    const sv=b.start_time.split(':').map(Number),ev=b.end_time.split(':').map(Number);
    let m=(ev[0]*60+ev[1])-(sv[0]*60+sv[1]);if(m<0)m+=1440;
    dur[b.cat]=(dur[b.cat]||0)+m;
  });
  return dur;
}
// 카테고리 안에서 세부 텍스트별 시간을 합산해, 오늘 그 카테고리를 대표하는 텍스트(가장 오래 쓴 것) 1개를 뽑음.
// "작업 시간이 길어요"보다 "개인작업 시간이 길어요"처럼 실제 활동명으로 안내하기 위한 용도 — 텍스트가 없으면 null(카테고리명 폴백).
function _tlDominantTextInCat(rblocks,cat){
  const dur={};
  (rblocks||[]).forEach(b=>{
    if(b.cat!==cat||!b.start_time||!b.end_time||!b.text)return;
    const sv=b.start_time.split(':').map(Number),ev=b.end_time.split(':').map(Number);
    let m=(ev[0]*60+ev[1])-(sv[0]*60+sv[1]);if(m<0)m+=1440;
    dur[b.text]=(dur[b.text]||0)+m;
  });
  let best=null,bestMin=0;
  Object.entries(dur).forEach(([t,m])=>{if(m>bestMin){bestMin=m;best=t;}});
  return best;
}
async function renderTimelineCompareCard(dk,todayTodos,todaySleep,todayRblocks,todayHabits,todayHabitChecks){
  const el=document.getElementById('tl-compare');
  if(!el)return;
  el.innerHTML='<div class="empty-msg">비교 데이터를 불러오는 중...</div>';

  // 비교 대상 날짜: 어제 1개 + 지난 4주 같은 요일(오늘 제외) 최대 4개
  const baseDate=new Date(dk+'T00:00:00');
  const yesterdayDk=dateKey(new Date(baseDate.getTime()-86400000));
  const sameWeekdayDks=[];
  for(let i=1;i<=4;i++){
    const d=new Date(baseDate);d.setDate(d.getDate()-7*i);
    sameWeekdayDks.push(dateKey(d));
  }
  const compareDks=Array.from(new Set([yesterdayDk,...sameWeekdayDks]));
  const dkFilter=compareDks.map(d=>`"${d}"`).join(',');

  const [pastTodos,pastSleep,pastRblocks,pastHabitChecks]=await Promise.all([
    supaFetch(`todos?date_key=in.(${dkFilter})&order=created.asc`),
    supaFetch(`sleep?date_key=in.(${dkFilter})`),
    supaFetch(`rhythm_blocks?date_key=in.(${dkFilter})&order=start_time.asc`),
    supaFetch(`habit_checks?date_key=in.(${dkFilter})`)
  ]);

  const byDk=(rows)=>{
    const map={};
    (rows||[]).forEach(r=>{(map[r.date_key]=map[r.date_key]||[]).push(r);});
    return map;
  };
  const todosByDk=byDk(pastTodos),rblocksByDk=byDk(pastRblocks),habitChecksByDk=byDk(pastHabitChecks);
  const sleepByDk={};(pastSleep||[]).forEach(s=>{sleepByDk[s.date_key]=s;});
  const dowLabel=DOW[baseDate.getDay()]+'요일';

  const candidatesYesterday=[]; // {score, icon, text} — "어제 대비" 후보만
  const candidatesAvg=[]; // {score, icon, text} — "같은요일 평균 대비" 후보만

  // ① 할일 완료 — 어제 대비 / 같은요일 평균 대비 각각 판단
  const countDoneTodos=(todos)=>(todos||[]).filter(t=>t.done).length;
  const todayDoneCount=countDoneTodos(todayTodos);
  const yesterdayDoneCount=countDoneTodos(todosByDk[yesterdayDk]);
  const sameWeekdayDoneCounts=sameWeekdayDks.map(d=>countDoneTodos(todosByDk[d]));
  const sameWeekdayAvgDone=sameWeekdayDoneCounts.length?sameWeekdayDoneCounts.reduce((a,b)=>a+b,0)/sameWeekdayDoneCounts.length:0;
  if(todayDoneCount>0&&todayDoneCount>yesterdayDoneCount){
    candidatesYesterday.push({score:todayDoneCount-yesterdayDoneCount,icon:'ti-sparkles',text:'어제보다 할 일을 더 완료했어요'});
  }
  if(todayDoneCount>0&&todayDoneCount>sameWeekdayAvgDone){
    candidatesAvg.push({score:todayDoneCount-sameWeekdayAvgDone,icon:'ti-sparkles',text:`${dowLabel} 평균보다 할 일을 더 완료했어요`});
  }

  // ② 수면시간 — 어제 대비 / 같은요일 평균 대비 각각 판단
  const todaySleepMin=_sleepDurMinOf(todaySleep);
  const yesterdaySleepMin=_sleepDurMinOf(sleepByDk[yesterdayDk]);
  if(todaySleepMin!=null&&yesterdaySleepMin!=null){
    const diff=todaySleepMin-yesterdaySleepMin;
    if(Math.abs(diff)>=45){
      const h=Math.round(Math.abs(diff)/60*10)/10;
      candidatesYesterday.push({score:Math.abs(diff),icon:'ti-moon-stars',text:`어제보다 ${h}시간 ${diff>0?'더 잤어요':'적게 잤어요'}`});
    }
  }
  const sameWeekdaySleepMins=sameWeekdayDks.map(d=>_sleepDurMinOf(sleepByDk[d])).filter(m=>m!=null);
  if(todaySleepMin!=null&&sameWeekdaySleepMins.length){
    const avgSleep=sameWeekdaySleepMins.reduce((a,b)=>a+b,0)/sameWeekdaySleepMins.length;
    const diff=todaySleepMin-avgSleep;
    if(Math.abs(diff)>=45){
      const h=Math.round(Math.abs(diff)/60*10)/10;
      candidatesAvg.push({score:Math.abs(diff),icon:'ti-moon-stars',text:`${dowLabel} 평균보다 ${h}시간 ${diff>0?'더 잤어요':'적게 잤어요'}`});
    }
  }

  // ③ 리듬 카테고리 — 어제 대비 / 같은요일 평균 대비 각각 가장 크게 초과한 카테고리(20분 이상 차이일 때만 후보)
  const todayCatDur=_tlRhythmCatDurations(todayRblocks);
  const yesterdayCatDur=_tlRhythmCatDurations(rblocksByDk[yesterdayDk]);
  let bestCatY=null,bestCatYScore=0;
  let bestCatAvg=null,bestCatAvgScore=0;
  for(const cat of Object.keys(TL_COMPARE_CAT_PHRASE)){
    const todayVal=todayCatDur[cat]||0;
    if(todayVal<=0)continue;
    const yVal=yesterdayCatDur[cat]||0;
    const marginY=todayVal-yVal;
    if(marginY>=20&&marginY>bestCatYScore){bestCatYScore=marginY;bestCatY=cat;}
    const sameWeekdayVals=sameWeekdayDks.map(d=>(_tlRhythmCatDurations(rblocksByDk[d])[cat])||0);
    const avgVal=sameWeekdayVals.length?sameWeekdayVals.reduce((a,b)=>a+b,0)/sameWeekdayVals.length:0;
    const marginAvg=todayVal-avgVal;
    if(marginAvg>=20&&marginAvg>bestCatAvgScore){bestCatAvgScore=marginAvg;bestCatAvg=cat;}
  }
  if(bestCatY){
    const label=_tlDominantTextInCat(todayRblocks,bestCatY)||TL_COMPARE_CAT_PHRASE[bestCatY];
    candidatesYesterday.push({score:bestCatYScore,icon:'ti-flame',text:`어제보다 ${label} 시간이 길어요`});
  }
  if(bestCatAvg){
    const label=_tlDominantTextInCat(todayRblocks,bestCatAvg)||TL_COMPARE_CAT_PHRASE[bestCatAvg];
    candidatesAvg.push({score:bestCatAvgScore,icon:'ti-flame',text:`${dowLabel} 평균보다 ${label} 시간이 길어요`});
  }

  // ④ 습관 — 어제 대비 / 같은요일 평균 대비 각각 판단
  const todayHabitDone=new Set((todayHabitChecks||[]).map(c=>c.habit_name)).size;
  const yesterdayHabitDone=new Set((habitChecksByDk[yesterdayDk]||[]).map(c=>c.habit_name)).size;
  if(todayHabitDone>0&&todayHabitDone>yesterdayHabitDone){
    candidatesYesterday.push({score:(todayHabitDone-yesterdayHabitDone)*10,icon:'ti-target-arrow',text:'어제보다 습관을 더 챙겼어요'});
  }
  const sameWeekdayHabitCounts=sameWeekdayDks.map(d=>new Set((habitChecksByDk[d]||[]).map(c=>c.habit_name)).size);
  const sameWeekdayAvgHabit=sameWeekdayHabitCounts.length?sameWeekdayHabitCounts.reduce((a,b)=>a+b,0)/sameWeekdayHabitCounts.length:0;
  if(todayHabitDone>0&&todayHabitDone>sameWeekdayAvgHabit){
    candidatesAvg.push({score:(todayHabitDone-sameWeekdayAvgHabit)*10,icon:'ti-target-arrow',text:`${dowLabel} 평균보다 습관을 더 챙겼어요`});
  }

  // ⑤ 기본값(항상 채워지는 여유/알참 판단) — 평균 그룹이 비었을 때만 안전망으로 채움(어제 그룹은 위 후보로 대개 채워짐)
  const todayTotalActive=Object.values(todayCatDur).reduce((a,b)=>a+b,0);
  const sameWeekdayTotals=sameWeekdayDks.map(d=>Object.values(_tlRhythmCatDurations(rblocksByDk[d])).reduce((a,b)=>a+b,0));
  const avgTotal=sameWeekdayTotals.length?sameWeekdayTotals.reduce((a,b)=>a+b,0)/sameWeekdayTotals.length:null;
  if(avgTotal!=null&&todayTotalActive<avgTotal*0.7){
    candidatesAvg.push({score:1,icon:'ti-droplet',text:`${dowLabel} 평균보다 여유로운 흐름이에요`});
  }else{
    candidatesAvg.push({score:0.5,icon:'ti-droplet',text:'평소와 비슷한 흐름으로 흘러가고 있어요'});
  }
  if(!candidatesYesterday.length){
    candidatesYesterday.push({score:0.5,icon:'ti-droplet',text:'어제와 비슷한 흐름으로 흘러가고 있어요'});
  }

  candidatesYesterday.sort((a,b)=>b.score-a.score);
  candidatesAvg.sort((a,b)=>b.score-a.score);
  const picked=[candidatesYesterday[0],candidatesAvg[0]];
  el.innerHTML=picked.map(c=>_tlCompareHtml(c.icon,c.text)).join('');
}
function _tlCompareHtml(icon,text){
  return `<div class="tl-compare-row"><i class="ti ${icon} tl-compare-icon" aria-hidden="true"></i><span class="tl-compare-text">${escapeHtml(text)}</span></div>`;
}
function renderTimelineTodos(todos){
  const plainTodos=todos.filter(t=>!t.is_event&&!SCHEDULE_TIME_RE.test(t.text||'')).slice().sort((a,b)=>{
    if(!!a.done!==!!b.done)return a.done?1:-1;
    return compareTodoOrder(a,b);
  });
  const todoEl=document.getElementById('today-todos');
  todoEl.innerHTML=plainTodos.length?plainTodos.slice(0,8).map(t=>{
    const partsRow=renderTodoPartsRow(t);
    if(partsRow)return partsRow;
    const ts=t.time_section||'none';
    const chkHtml=(!t.done&&t.pinned)
      ?`<div class="pinned-ico"><i class="ti ti-bolt-filled" aria-hidden="true"></i></div>`
      :`<div class="chk ts-${ts}${t.done?' on':''}"></div>`;
    const recurIconHtml=t.recur_rule_cid?'<i class="ti ti-repeat" style="font-size:11px;color:var(--tm);flex-shrink:0;margin-left:auto;" aria-hidden="true" title="반복"></i>':'';
    return `<div class="todo-row${t.done?' done':''}">${chkHtml}${escapeHtml(t.text)}${recurIconHtml}</div>`;
  }).join(''):'<div class="empty-msg">오늘 할 일이 없어요</div>';
}

// ── 우측 상단: 오늘 일정 + 타임테이블을 토글 없이 나란히 동시 렌더(tl-events / tl-timetable) ──
// 일정 ↔ 타임테이블 전환(좁은 화면 전용: 세로모드/사이드바 펼침) — 넓은 화면에서는 CSS가 둘 다 항상 보이게 하므로
// 이 상태는 좁은 화면에서만 의미가 있음. null=자동판단, 'event'|'schedule'=사용자가 수동전환한 값(날짜 이동 시 리셋).
let _tlEventMode=null;
let _tlEventModeDk=null;
function toggleTimelineEventMode(){
  const evCard=document.getElementById('tl-event-card');
  const curShowsEvent=evCard&&evCard.classList.contains('on');
  _tlEventMode=curShowsEvent?'schedule':'event';
  _applyTimelineEventMode();
}
function _applyTimelineEventMode(){
  const evCard=document.getElementById('tl-event-card');
  const ttCard=document.getElementById('tl-timetable-card');
  if(!evCard||!ttCard)return;
  const mode=_tlEventMode||'event';
  evCard.classList.toggle('on',mode==='event');
  ttCard.classList.toggle('on',mode==='schedule');
}
function renderTimelineEventsAndSchedule(todos,multidayEvents){
  const isToday=dateKey(_selectedDate)===dateKey(logicalTodayDate());
  let nowMin=new Date().getHours()*60+new Date().getMinutes();
  if(isToday&&nowMin<DAWN_CUTOFF_MIN)nowMin+=1440;
  const scheduleItems=parseTabletScheduleTodos(todos.filter(t=>!t.is_event));
  // 하루짜리 일정 — 연속일정(event_end_date 있음)은 여기서 제외하고 별도 인자(multidayEvents)로 병합(2026-09-25, 본앱 getActiveMultiDayEvents와 동일 원칙).
  const events=todos.filter(t=>t.is_event&&!t.event_end_date);
  const all=[...events,...(multidayEvents||[])];
  // 본앱 renderEventList와 동일한 정렬 규칙: 연속일정은 시간유무와 무관하게 시간있는 하루짜리 바로 다음, 시간없는 하루짜리보다는 앞.
  const sorted=all.slice().sort((a,b)=>{
    const aM=!!a.event_end_date,bM=!!b.event_end_date;
    if(aM!==bM){
      if(!aM&&a.event_time)return -1;
      if(!bM&&b.event_time)return 1;
      return aM?-1:1;
    }
    if(aM&&bM)return a.dayIndex-b.dayIndex;
    if(!!a.event_time!==!!b.event_time)return a.event_time?-1:1;
    if(a.event_time&&b.event_time)return a.event_time.localeCompare(b.event_time);
    return 0;
  });

  const evEl=document.getElementById('tl-events');
  if(evEl){
    evEl.innerHTML=sorted.length?sorted.map(e=>{
      let isPast=false;
      if(isToday&&e.event_time&&!e.event_end_date){
        const m=e.event_time.match(/^(\d{1,2}):(\d{2})/);
        if(m){const evMin=parseInt(m[1],10)*60+parseInt(m[2],10);isPast=nowMin>=evMin+60;}
      }
      const recurIconHtml=e.recur_rule_cid?'<i class="ti ti-repeat" style="font-size:11px;color:var(--tm);flex-shrink:0;margin-right:2px;" aria-hidden="true" title="반복"></i>':'';
      // 연속일정은 기존 .event-time 자리(왼쪽, width:42px 고정)에 시간 대신 "Day n" 표기 — 레이아웃(폭 고정) 그대로 유지하기 위해 순서는 안 바꿈(2026-09-25).
      // 오프 기간(e.is_vacation)이면 "Off n"으로 텍스트만 교체, 색은 본앱과 동일한 --off-badge-text 참조(2026-09-25).
      const dayLabel=e.is_vacation?'Off':'Day';
      const timeHtml=e.event_end_date?(e.is_vacation?`<span style="color:var(--off-badge-text);">${dayLabel} ${e.dayIndex}</span>`:`${dayLabel} ${e.dayIndex}`):(e.event_time||'');
      const ec=getEventCat(e.event_cat);
      const catIconHtml=`<i class="ti ${ec.icon}" style="font-size:13px;color:${ec.textColor};flex-shrink:0;margin-right:1px;" title="${ec.label}" aria-hidden="true"></i>`;
      return `<div class="event-row${isPast?' past':''}">${recurIconHtml}<span class="event-time">${timeHtml}</span>${catIconHtml}${escapeHtml(e.text)}</div>`;
    }).join(''):'<div class="empty-msg">오늘 일정이 없어요</div>';
  }

  const ttEl=document.getElementById('tl-timetable');
  if(ttEl){
    ttEl.innerHTML=scheduleItems.length?scheduleItems.map(it=>{
      return `<div class="event-row${it.done?' past':''}"><span class="event-time">${it.time}</span>${escapeHtml(it.label)}</div>`;
    }).join(''):'<div class="empty-msg">오늘 등록된 시간표가 없어요</div>';
  }

  // 좁은 화면(세로모드/사이드바 펼침) 전용 — 어느 쪽을 먼저 보여줄지 자동판단 + 전환 아이콘 표시.
  // 날짜가 바뀌었으면 수동전환 기록을 리셋해서 다시 자동판단하게 함(오늘탭 원래 로직과 동일한 방식).
  const dk=dateKey(_selectedDate);
  if(_tlEventModeDk!==dk){_tlEventMode=null;_tlEventModeDk=dk;}
  const hasEvent=sorted.length>0,hasSchedule=scheduleItems.length>0;
  if(!_tlEventMode){
    if(!hasEvent)_tlEventMode='schedule';
    else if(!hasSchedule)_tlEventMode='event';
    else{
      const hasOverdueSchedule=isToday&&scheduleItems.some(it=>!it.done&&it.min<nowMin);
      if(hasOverdueSchedule)_tlEventMode='schedule';
      else{
        const nextUpcoming=(mins)=>{const up=mins.filter(m=>m>=nowMin);return up.length?Math.min(...up):null;};
        const eventMins=isToday?sorted.filter(e=>e.event_time).map(e=>{const m=e.event_time.match(/^(\d{1,2}):(\d{2})/);return m?parseInt(m[1],10)*60+parseInt(m[2],10):null;}).filter(m=>m!=null):[];
        const scheduleMins=isToday?scheduleItems.filter(it=>!it.done).map(it=>it.min):[];
        const nextEvent=nextUpcoming(eventMins),nextSchedule=nextUpcoming(scheduleMins);
        _tlEventMode=(nextSchedule!=null&&(nextEvent==null||nextSchedule<nextEvent))?'schedule':'event';
      }
    }
  }
  const showSwitch=hasEvent&&hasSchedule;
  const evLabelEl=document.getElementById('tl-event-label');
  const ttLabelEl=document.getElementById('tl-timetable-label');
  const switchIconHtml=showSwitch?' <i class="ti ti-switch-horizontal" aria-hidden="true"></i>':'';
  if(evLabelEl)evLabelEl.innerHTML=`<i class="ti ti-calendar-heart" style="color:rgba(var(--pal-lavender-rgb),1);" aria-hidden="true"></i>오늘 일정${switchIconHtml}`;
  if(ttLabelEl)ttLabelEl.innerHTML=`<i class="ti ti-table" style="color:rgba(var(--pal-lavender-rgb),1);" aria-hidden="true"></i>타임테이블${switchIconHtml}`;
  _applyTimelineEventMode();
}

// 0~6시: 본앱보다 더 강하게 압축(전체 높이의 1/14 정도만 사용) — 사용자 요청으로 체감상 더 좁게.
// 6~8시: 압축 없이 정상 비율(다른 2시간 구간과 동일한 시간당 높이) — 다만 시각 눈금은 8시부터만 표기.
// 8~24시: 정상 비율.
// 수면배너가 상단에 별도로 생겨 취침~기상 구간을 이미 보여주므로, 트랙 자체는 07시를 시작점(y=0)으로 표기.
// 다만 07시 이전(자정 넘김 새벽 활동 등)이 실제로 있을 수 있어 완전히 잘라내지는 않고, 07시 위쪽으로 아주 살짝만
// 압축된 여백 구간을 남겨 그 활동들이 표시는 되게 하되(트랙 시작 지점 바로 위, 눈금 라벨 없음) 시각적 비중은 최소화.
function _tlTimeToY(min,TOTAL_H){
  const DAY_START=420; // 07:00(분) — 트랙의 실질적 시작점(y=0)
  const PRE_COMPRESS_H=14; // 07시 이전 구간이 차지하는 고정 여백(px) — 07시 시작점을 조금 더 위로 당김(기존 26px)
  const SCALE=0.93; // 시간대별 간격을 아주 살짝 줄여서(기존 대비 93%) 07~24시 전체가 TOTAL_H 안에 확실히 들어오게 함
  const normalPerMin=(TOTAL_H/(1440-DAY_START))*SCALE; // 07시~24시(정상구간) 분당 높이
  if(min>=DAY_START)return Math.round(PRE_COMPRESS_H+(min-DAY_START)*normalPerMin);
  if(min>1440)return Math.round(PRE_COMPRESS_H+TOTAL_H+(min-1440)*normalPerMin); // 자정 넘겨 이어지는 활동(절대값 1440+)
  // 0~07시(min<DAY_START) 구간 — PRE_COMPRESS_H 안에 압축해서 표시
  return Math.round(min/DAY_START*PRE_COMPRESS_H);
}

// 좌측 리듬트랙 — 리듬 막대(rt-fill 스타일) + 일정(도트+점선) + 시간표/완료투두를 같은 세로축에 정렬해 함께 렌더.
// 스크롤 없이 전체 24시간을 다 보여주는 고정 높이(TOTAL_H) — 우측 카드 분량과 균형은 추후 조정 예정.
function renderTimelineTrack(dk,todos,sleep,meals,rblocks,totalHOverride,contents,habits,habitChecks){
  const MEAL_PILL_H=24; // 식사 알약(.tl-meal-pill) 실제 렌더 높이 — 밀어내기(labelTopFix) 계산에 동일하게 사용
  const gridEl=document.getElementById('tl-track-grid');
  const TOTAL_H=totalHOverride||900;
  const isToday=dk===dateKey(logicalTodayDate());
  const contentsByCid=_contentsByCidMap(contents||[]);

  // 본앱과 동일: 그 날짜(dk)에 저장된 데이터만 사용. "전날 것을 오늘 화면에 끌어와 추가로 보여주는" 방식은
  // 쓰지 않음 — 논리적 하루(자정을 넘겨도 아직 안 잤으면 전날의 연장) 개념상, 자정 넘겨 이어지는 활동은
  // 애초에 그 전날 dk로 저장되고, 그 안에서 새벽 활동은 isLateNightNew 판정으로 정렬만 맨 뒤로 밀린다
  // (computeRhythmBlocksRawTablet의 sortKey 계산 참고). 날짜를 넘나드는 조회는 필요하지 않았음.
  // 자정을 넘겨 끝나는 활동(예: 23:00~02:07)은 그 하루(dk)의 일과 전체이므로 24시에서 잘라내지 않고,
  // 실제 종료시각까지(다음날 새벽이면 +1440분한 절대값으로) 그대로 이어서 그린다. 다음날 화면에는 이
  // 활동이 다시 나타나지 않음(computeRhythmBlocksRawTablet은 dk 데이터만 다루므로 자연히 하루에 한 번만 등장).
  const blocks=computeRhythmBlocksRawTablet(sleep,meals,rblocks,contentsByCid).filter(bk=>bk.kind!=='sleep').map(bk=>{
    let eMin=bk.end;
    if(eMin!=null&&eMin<=bk.start)eMin+=1440;
    return Object.assign({},bk,{end:eMin});
  });
  // 렌더 순서는 지속시간 내림차순(긴 블록을 먼저 그려 짧은 블록이 위에 얹히게)만 필요하므로 여기서 바로 정렬.
  const blocksSorted=blocks.slice().sort((a,b)=>{
    const durA=(a.end!=null&&a.start!=null)?a.end-a.start:1440;
    const durB=(b.end!=null&&b.start!=null)?b.end-b.start:1440;
    return durB-durA;
  });

  // 눈금 — 07시부터 2시간 간격으로 다음날 01시(자정 넘김 구간)까지(수면배너가 취침~기상을 이미 보여주므로 0~7시는 눈금 없이 압축 여백만).
  let axisHtml='';
  for(let h=7;h<=26;h+=2){
    const min=h*60;
    const y=_tlTimeToY(min,TOTAL_H);
    const label=String(h>24?h-24:h).padStart(2,'0');
    axisHtml+=`<div class="tl-gridline" style="top:${y}px;"></div><div class="tl-hourlabel" style="top:${y}px;">${label}</div>`;
  }

  // 기상이 07시 이후일 경우, 07시~기상시각 구간을 텍스트/시간 표기 없이 웜그레이 배경만 연하게 채워
  // "아직 자고 있었다"는 느낌만 은은하게 남김(수면배너가 이미 취침~기상 정보를 보여주므로 여기선 색상만).
  let sleepFillHtml='';
  const wakeMin=sleep&&sleep.wake_time?_dawnTimeToMin(sleep.wake_time):null;
  if(wakeMin!=null&&wakeMin>420){
    const fillTop=_tlTimeToY(420,TOTAL_H);
    const fillBottom=_tlTimeToY(Math.min(wakeMin,1440),TOTAL_H);
    if(fillBottom>fillTop){
      sleepFillHtml=`<div class="tl-sleep-fill" style="top:${fillTop}px;height:${fillBottom-fillTop}px;"></div>`;
    }
  }

  // 리듬 막대 — 겹침 처리 없이 각자 실제 시간 위치에 그대로 렌더(막대 자체는 겹쳐도 되고, 라벨도 원칙적으로 제자리).
  // 예외: 짧은 블록(식사 등)이 긴 블록 시작 지점과 겹칠 때만, 긴 블록의 라벨을 짧은 블록 아래로 밀어서 텍스트 가림을 방지.
  let maxBottom=_tlTimeToY(1560,TOTAL_H); // 01시(다음날) 눈금까지는 항상 보이도록 최소 하한을 잡음
  // 트랙 전체가 "확장 좌표계"(자정 넘김을 +1440으로 표현)를 쓰므로, 실제 시계 시각도 같은 좌표계로 변환해야 함.
  // 자정~04시(DAWN_CUTOFF_MIN) 사이는 논리적 하루상 전날의 연장 구간이므로 +1440 보정.
  let nowMin=new Date().getHours()*60+new Date().getMinutes();
  if(nowMin<DAWN_CUTOFF_MIN)nowMin+=1440;
  const renderBlocks=blocksSorted.map((bk,bi)=>{
    const offset=(bk.sortKey!=null)?(bk.sortKey-bk.start):0;
    const by=_tlTimeToY(bk.start+offset,TOTAL_H);
    if(bk.kind==='meal'){
      return {bk,bi,by,bh:MEAL_PILL_H,durMin:30,isShort:true,canTwoLine:false};
    }
    const stubEnd=bk.end!=null?bk.end:(isToday?nowMin:Math.min(bk.start+20,1440));
    const bh=Math.max(_tlTimeToY(stubEnd+offset,TOTAL_H)-by,22);
    const durMin=(bk.end!=null&&bk.start!=null)?(stubEnd-bk.start):9999;
    // 두 줄(라벨+시간) 표기 가능 여부 — TOTAL_H가 날짜마다 우측 컬럼 높이에 맞춰 변동되므로,
    // 분(durMin) 고정값이 아니라 실제 렌더 높이(bh) 기준으로 판정해야 정확함. 두 줄 모드는
    // 상단 패딩을 줄여(tl-fill-two-line) 공간을 조금 더 확보했으므로 임계값도 소폭 낮춤.
    const canTwoLine=bh>=46;
    return {bk,bi,by,bh,durMin,isShort:durMin<=60,canTwoLine};
  });
  renderBlocks.forEach(r=>{if(r.by+r.bh>maxBottom)maxBottom=r.by+r.bh;});
  // 라벨 배치 판정 — 긴 블록(long) 내부에서 다른 항목(식사 알약 등)이 걸치는 구간을 뺀 "빈 구간"들을 구하고,
  // 그중 라벨이 들어갈 수 있는 가장 넓은 구간의 상단에 라벨을 배치한다(무조건 아래로 미는 게 아니라 위/아래
  // 중 더 넓은 쪽을 선택). BUFFER_PX는 반올림 오차 및 시각적으로 맞닿는 것까지 겹침으로 취급하기 위한 여유.
  const BUFFER_PX=3;
  const labelTopFix={};
  renderBlocks.forEach(long=>{
    if(long.isShort)return;
    // long 범위(by~by+bh) 안에서, 다른 항목이 걸치는 [start,end] 구간들을 BUFFER_PX만큼 넓혀 수집.
    const obstacles=[];
    renderBlocks.forEach(other=>{
      if(other===long)return;
      const otherTop=other.by-BUFFER_PX,otherBottom=other.by+other.bh+BUFFER_PX;
      if(otherBottom<=long.by||otherTop>=long.by+long.bh)return; // long 범위와 아예 무관하면 제외
      obstacles.push({top:Math.max(otherTop,long.by),bottom:Math.min(otherBottom,long.by+long.bh)});
    });
    if(!obstacles.length)return; // 걸치는 게 없으면 원래 위치(블록 시작점) 그대로
    obstacles.sort((a,b)=>a.top-b.top);
    // 병합(겹치는 장애물끼리 하나로 합침)
    const merged=[];
    obstacles.forEach(o=>{
      const last=merged[merged.length-1];
      if(last&&o.top<=last.bottom)last.bottom=Math.max(last.bottom,o.bottom);
      else merged.push({...o});
    });
    // 장애물 사이사이의 빈 구간(gap) 후보 산출 — long 시작~첫 장애물, 장애물 사이, 마지막 장애물~long 끝.
    const gaps=[];
    let cursor=long.by;
    merged.forEach(m=>{
      if(m.top>cursor)gaps.push({top:cursor,bottom:m.top});
      cursor=Math.max(cursor,m.bottom);
    });
    if(long.by+long.bh>cursor)gaps.push({top:cursor,bottom:long.by+long.bh});
    if(!gaps.length){labelTopFix[long.bi]=0;return;} // 장애물이 블록 전체를 덮는 극단적 케이스 — 안전장치
    // 가장 넓은 gap 선택. 그 gap 높이가 두줄모드(46px) 라벨을 못 담으면 두줄모드부터 해제.
    let best=gaps[0];
    gaps.forEach(g=>{if(g.bottom-g.top>best.bottom-best.top)best=g;});
    const gapH=best.bottom-best.top;
    if(long.canTwoLine&&gapH<46)long.canTwoLine=false;
    labelTopFix[long.bi]=Math.max(best.top-long.by,0);
  });
  renderBlocks.forEach(r=>{
    const {bk,bi,by,bh,isShort,canTwoLine}=r;
    if(bk.kind==='meal'){
      const iconHtml=bk.icon?`<i class="ti ${bk.icon} tl-meal-pill-icon" aria-hidden="true"></i>`:'';
      axisHtml+=`<div class="tl-meal-pill" style="top:${by}px;z-index:${20+bi};">${iconHtml}<span class="tl-meal-pill-label">${escapeHtml(bk.label)}</span>${_tlMealFlagTags(bk.flags)}</div>`;
      return;
    }
    const labelFix=labelTopFix[bi];
    const marginStyle=labelFix?` style="margin-top:${labelFix}px;"`:'';
    const timeHtml=(!bk.ongoing&&bk.start!=null&&bk.end!=null)?`<span class="tl-fill-time">${toHHMMFromMin(bk.start)}-${toHHMMFromMin(bk.end)}</span>`:'';
    const iconHtml=bk.icon?`<i class="ti ${bk.icon} tl-fill-icon" aria-hidden="true"></i>`:'';
    const labelHtml=`<span class="tl-fill-label">${iconHtml}${escapeHtml(bk.label)}</span>`;
    const textWrapHtml=`<div class="tl-fill-text"${marginStyle}>${labelHtml}${timeHtml}</div>`;
    axisHtml+=`<div class="tl-fill${isShort?' tl-fill-short':''}${canTwoLine?' tl-fill-two-line':''}${bk.ongoing?' ongoing':''}" style="top:${by}px;height:${bh}px;background-color:${bk.color};z-index:${10+bi};">${textWrapHtml}</div>`;
  });

  if(isToday){
    const nowY=_tlTimeToY(nowMin,TOTAL_H);
    axisHtml+=`<div class="tl-now-line" style="top:${nowY}px;"></div><div class="tl-now-dot" style="top:${nowY}px;"></div>`;
    if(nowY>maxBottom)maxBottom=nowY;
  }

  // 오른쪽 컬럼 — 일정 + 시간표 + 완료투두 + 조각모드(완료된 조각만)를 시간순으로 통합.
  // 겹치면 러프하게 아래로 밀어냄(식사 리듬처럼 정교한 제자리 배치는 필요 없는 영역이라 단순하게 처리).
  const events=(todos||[]).filter(t=>t.is_event&&t.event_time);
  const scheduleItems=parseTabletScheduleTodos((todos||[]).filter(t=>!t.is_event));
  const plainDoneTodos=(todos||[]).filter(t=>!t.is_event&&t.done&&!SCHEDULE_TIME_RE.test(t.text||'')&&t.completed_at&&!parseTodoParts(t));
  const todoEntries=[];
  events.forEach(e=>{
    const m=(e.event_time||'').match(/^(\d{1,2}):(\d{2})/);
    if(!m)return;
    const min=parseInt(m[1],10)*60+parseInt(m[2],10);
    todoEntries.push({min,label:e.text,kind:'event',timeText:e.event_time});
  });
  scheduleItems.forEach(it=>todoEntries.push({min:it.min,label:it.label,kind:'schedule',timeText:it.time,done:it.done}));
  plainDoneTodos.forEach(t=>{
    const d=new Date(t.completed_at);
    const min=d.getHours()*60+d.getMinutes();
    todoEntries.push({min,label:t.text,kind:'done',timeText:toHHMMFromMin(min)});
  });
  // 습관체크 — checked_time("HH:MM")이 있는 항목만 하늘색 도트로 오른쪽 타임라인에 병합.
  (habitChecks||[]).forEach(c=>{
    if(!c.checked_time)return;
    const m=c.checked_time.match(/^(\d{1,2}):(\d{2})/);
    if(!m)return;
    const min=parseInt(m[1],10)*60+parseInt(m[2],10);
    const h=(habits||[]).find(hh=>_habitCheckKeyOf(hh)===c.habit_name);
    const label=h?h.name:c.habit_name;
    todoEntries.push({min,label,kind:'habit',timeText:c.checked_time});
  });
  // 조각모드 — "말머리 > 조각1 / 조각2" 형식. 완료된 조각(strike_parts)마다 완료시각(strike_times[인덱스])을 읽어
  // "말머리 > 조각명" 형태로 각각 별도 항목으로 추가.
  (todos||[]).filter(t=>!t.is_event&&!SCHEDULE_TIME_RE.test(t.text||'')).forEach(t=>{
    const parsed=parseTodoParts(t);
    if(!parsed)return;
    const strikeTimes=t.strike_times||{};
    parsed.parts.forEach((partText,idx)=>{
      if(!parsed.strikeSet.has(idx))return;
      const ts=strikeTimes[idx]!=null?strikeTimes[idx]:strikeTimes[String(idx)];
      if(ts==null)return;
      const d=new Date(ts);
      const min=d.getHours()*60+d.getMinutes();
      todoEntries.push({min,label:`${parsed.scope} > ${partText}`,kind:'done',timeText:toHHMMFromMin(min)});
    });
  });
  todoEntries.sort((a,b)=>a.min-b.min);

  // 겹침 방지 — 각 항목의 최소 높이(ROW_H)를 기준으로, 이전 항목과 겹치면 그만큼 아래로 밀어냄(누적).
  const ROW_H=34;
  let prevBottom=-Infinity;
  const positioned=todoEntries.map(it=>{
    let y=_tlTimeToY(it.min,TOTAL_H)-8;
    if(y<prevBottom)y=prevBottom;
    prevBottom=y+ROW_H;
    return Object.assign({},it,{y});
  });
  positioned.forEach(it=>{if(it.y+ROW_H>maxBottom)maxBottom=it.y+ROW_H;});

  // 채움로그식 연결선 — 각 마커(위에서 8px, 마커 중심 대략 위치)를 시간순으로 세로선 하나씩 이어 그림.
  // absolute 배치라 flex의 ::before처럼 자동으로 이어지지 않으므로, 이전 항목 마커 중심 → 현재 항목 마커 중심까지의
  // 선분 높이를 직접 계산해서 각 항목 앞에 별도 라인 div로 추가.
  const MARKER_CY=8.5; // .tl-todo-marker의 top:1px + 15px/2 = 8.5px, 마커(도트/체크) 실제 세로 중심
  let todoHtml='';
  positioned.forEach((it,idx)=>{
    let markerHtml,doneCls='';
    if(it.kind==='event'){
      markerHtml='<span class="tl-schedule-dot tl-event-dot-sm"></span>';
    }else if(it.kind==='done'){
      markerHtml='<span class="tl-todo-check"><i class="ti ti-check" aria-hidden="true"></i></span>';
      doneCls=' done';
    }else if(it.kind==='habit'){
      markerHtml='<span class="tl-habit-dot"></span>';
    }else{
      markerHtml='<span class="tl-schedule-dot"></span>';
      if(it.done)doneCls=' done';
    }
    let lineHtml='';
    if(idx>0){
      const prevCy=positioned[idx-1].y+MARKER_CY;
      const curCy=it.y+MARKER_CY;
      const lineH=Math.max(curCy-prevCy,0);
      if(lineH>0)lineHtml=`<div class="tl-todo-line" style="top:${prevCy}px;height:${lineH}px;"></div>`;
    }
    todoHtml+=`${lineHtml}<div class="tl-todo-item${doneCls}" style="top:${it.y}px;"><span class="tl-todo-marker">${markerHtml}</span><div class="tl-todo-body"><div class="tl-todo-text">${escapeHtml(it.label)}</div><span class="tl-todo-time">${it.timeText}</span></div></div>`;
  });

  const trackHeight=Math.max(TOTAL_H+14+10,maxBottom+10); // +14는 _tlTimeToY의 07시 이전 압축 여백(PRE_COMPRESS_H)
  gridEl.style.height=trackHeight+'px';
  gridEl.innerHTML=`<div class="tl-axis-col" style="height:${trackHeight}px;">${sleepFillHtml}${axisHtml}</div><div class="tl-todo-col" style="height:${trackHeight}px;">${todoHtml||'<div class="tl-empty" style="padding:12px 0;font-size:var(--fs-sm);">등록된 시간표가 없어요</div>'}</div>`;
}
