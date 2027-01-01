

// 주간 리뷰(일요일 22시 배너·월요일 진입)가 기준으로 삼는 "그 주 일요일" 날짜키 — _reviewLatestSundayDk가 사용.
// getLogicalDate()는 새벽 4시 컷이라 월요일 저녁엔 그냥 "월요일"을 반환해서, 일요일 밤에 만든 주간 리뷰를
// 월요일 하루 동안 찾지 못하는 문제가 있었음. 그래서 "월요일(1)"이면 하루 전, 그 밖의 요일은 새벽 4시 컷만 적용.
function _thisWeekSundayDk(){
  const now=new Date();
  const d=new Date(now);
  if(now.getDay()===1)d.setDate(d.getDate()-1); // 월요일 전체(0~24시) → 어제(일요일)로 보정
  else if(now.getHours()<4)d.setDate(d.getDate()-1); // 그 외 요일은 기존 getLogicalDate와 동일한 새벽 4시 컷 유지
  return dateKey(d);
}
// 일요일 22시(생성 시점) 전용 배너 — 클릭 시 주간 리뷰 시트를 열고 AI 두 칸이 없으면 새로 생성(openWeeklyReviewSheet).
// 월요일 한정 — 지난주 주간 리뷰의 AI 두 칸(목표 돌아보기·메모 리포트) 중 없는 것을 한 흐름으로 조용히 생성.
// 일요일 밤 배너를 안 열었던 경우를 보완하며 완료 시 토스트만 띄움(조회는 주간 리뷰 시트/아카이브앱). 기록 요약은 AI 없이 그때그때 계산.
// 홈 화면을 열어야만 도는 구조가 아니라, 앱 시작 동기화(initSync) 직후와 화면 복귀 시에 호출됨 — 기본 화면이 오늘탭이라도 동작.
let _backfillReportsInFlight=false;
let _backfillReportsDoneWk=null;
let _backfillReportsRetryAt=0; // 실패 시 5분 뒤부터 재시도(API 반복 호출 방지)
async function _backfillReportCache(cacheKey,build){ // 'have'|'made'|'skip'|'fail'
  if(await _wrCached(cacheKey))return 'have'; // 다른 기기에서 이미 만든 경우 — 토스트 없이 캐싱만
  const html=await _buildReportOnce(cacheKey,build); // 주간 리뷰 시트가 같은 걸 만드는 중이면 그 결과를 함께 씀
  if(!html)return 'fail';
  if(html.includes('sheet-loading-msg'))return 'skip'; // 목표/메모 없음 안내문 — 캐시하지 않음
  return 'made';
}
async function maybeBackfillWeeklyReports(){
  if(_backfillReportsInFlight||!getClaudeKey()||Date.now()<_backfillReportsRetryAt)return;
  if(new Date().getDay()!==1||getLogicalDate().getDay()!==1)return; // 새벽 4시 이후의 월요일만(화요일 0~4시 등 경계 오작동 방지)
  const prev=getLogicalDate();prev.setDate(prev.getDate()-1);
  const wk=weekKey(prev); // 월요일의 전날(일요일) → 지난주 키
  if(_backfillReportsDoneWk===wk)return;
  _backfillReportsInFlight=true;
  try{
    await _probeLastWeekChallenge(); // 이 기기에 지난주 목표가 없을 때만 서버에서 받아 둠(목표 돌아보기 생성용)
    const jobs=[
      ['목표 돌아보기','challenge_review_'+wk,()=>buildChallengeReviewHtml(wk)],
      ['메모 리포트','weekly_memo_report_'+wk,()=>buildWeeklyMemoReportHtml(wk)]
    ];
    const made=[],failedNames=[];
    for(const [name,cacheKey,build] of jobs){
      let r;
      _lastAiError=''; // 이전 호출의 사유가 이번 실패 토스트에 섞이지 않게
      try{r=await _backfillReportCache(cacheKey,build);}
      catch(e){console.error('주간 리포트 자동 생성 오류',name,e);_lastAiError=String((e&&e.message)||e);r='fail';} // 한 건이 터져도 다음 건은 계속
      if(r==='made')made.push(name);else if(r==='fail')failedNames.push(name);
      else console.log('주간 리포트 자동 생성',name,r);
    }
    if(failedNames.length)_backfillReportsRetryAt=Date.now()+5*60*1000;else _backfillReportsDoneWk=wk;
    if(made.length)showToast('지난주 '+made.join('·')+'가 준비됐어요 🌿');
    if(failedNames.length)showToast('지난주 '+failedNames.join('·')+' 생성이 안 됐어요'+(_lastAiError?' ('+_lastAiError+')':''));
  }catch(e){console.error('주간 리포트 자동 생성 오류',e);}
  finally{_backfillReportsInFlight=false;}
}
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&_initSyncDone)setTimeout(maybeBackfillWeeklyReports,1500);}); // 앱을 켜둔 채 월요일이 된 경우 복귀 시 보완
function renderHomeBody(section){
  const body=document.getElementById('home-body');
  if(!body)return;
  body.innerHTML='';
  _aflStopTicker();
  const monthBanner=makeMonthlyReportBanner(); // 매월 1일, 지난달 리포트가 만들어진 뒤에만
  if(monthBanner)body.appendChild(monthBanner);
  if(section==='morning'){
    // 아침: 기상 등록 전엔 대기 카드, 등록 후엔 브리핑·오전 제안·식사·시간 배분·리듬 배너(makeMorningHome)
    const wr=makeWellnessRemind(); // 월요일, 이번 주 측정 전이면 한 줄
    if(wr)body.appendChild(wr);
    body.appendChild(makeMorningHome());
  } else if(section==='afternoon'){
    // 오후: 지금(진행 중일 때만) → 오늘의 흐름 → 하단 빠른입력 독. 리듬 입력은 독의 ＋가 대신하므로 무지개 배너는 두지 않음.
    const nowCard=makeAfternoonNowCard();
    if(nowCard){body.appendChild(makeLabel('지금'));body.appendChild(nowCard);}
    body.appendChild(makeLabel('오늘의 흐름'));
    body.appendChild(makeAfternoonFlowCard());
    const sp=document.createElement('div');sp.style.height='92px';body.appendChild(sp); // 독에 가려지지 않도록 여백
    body.appendChild(makeAfternoonDock());
    _aflStartTicker();
  } else if(section==='dawn'){
    const reportBanner=makeEveningReportBanner(); // 일요일 밤 리포트 배너가 자정 뒤에도 이어지게
    if(reportBanner)body.appendChild(reportBanner);
    body.appendChild(makeDawnPage());
    body.appendChild(makeTodayRhythmBanner());
  } else {
    // 저녁: [리포트 배너(일요일 22시 이후)] → 오늘의 꽃 → 오늘 저녁엔 → 습관 → 리듬 기록
    const reportBanner=makeEveningReportBanner();
    if(reportBanner)body.appendChild(reportBanner);
    body.appendChild(makeEveningFlowerCard());
    body.appendChild(makeEveningContentRow());
    body.appendChild(makeHabitMiniCheckRow());
    body.appendChild(makeTodayRhythmBanner());
  }
}

function makeLabel(txt){
  const d=document.createElement('div');
  d.className='slabel';d.textContent=txt;return d;
}
const RHYTHM_CATS={
  exercise:{label:'운동',color:'rgba(var(--pal-pink-rgb),0.80)',icon:'ti-run'},
  rest:{label:'휴식',color:'rgba(var(--pal-mint-rgb),0.55)',icon:'ti-armchair'},
  groom:{label:'단장',color:'rgba(var(--pal-orange-rgb),0.82)',icon:'ti-mood-spark'},
  work:{label:'업무',color:'rgba(var(--pal-sky-rgb),0.45)',icon:'ti-keyboard'}, // 업무 존재감 살짝 올림(식사 아이콘과 겹쳐도 시인성 확인 완료)
  appointment:{label:'외출',color:'rgba(var(--pal-rose-rgb),0.25)',icon:'ti-bus'}, // 알파만 낮춤(채도는 원색 그대로), 외출도 지속시간이 길어 존재감 조절
  note:{label:'작업',color:'rgba(var(--pal-yellow-rgb),0.82)',icon:'ti-palette'},
  enjoy:{label:'감상',color:'rgba(var(--pal-lavender-rgb),0.80)',icon:'ti-stack-2'},
  home:{label:'살림',color:'rgba(var(--pal-lime-rgb),0.82)',icon:'ti-home'}
};
const RHYTHM_SLEEP_COLOR='rgba(var(--pal-warmgray-rgb),0.30)'; // 알파만 낮춤(채도는 원색 그대로)
const RHYTHM_MEAL_COLOR='rgba(var(--pal-green-rgb),0.90)';
// 리듬 카테고리 분류 설명 — AI 프롬프트에서 시간 사용 데이터를 다룰 때 카테고리 오분류(예: 업무↔작업, 휴식↔감상)를 줄이기 위해 공통으로 붙이는 한 줄 설명.
const RHYTHM_CAT_GUIDE='(카테고리 참고: 운동=홈트/헬스장/러닝 등, 휴식=낮잠/멍때리기/게임 등 목적 없이 흘려보내는 시간, 단장=기상 후 스트레칭·씻기·스킨케어 등 몸을 준비하는 루틴이나 취침 전 씻고 정돈하는 루틴, 그리고 다음날/다음 일정을 위해 미리 손 써두는 시간(여행 짐 챙기기, 다음날 식사 미리 준비해두기 등)까지 포함 — 지금 당장이 아니라 다가올 시간을 위해 준비하는 행위 전반(휴식과 구분됨), 업무=주로 노트북으로 하는 작업(가끔 외근 포함), 외출=지인과의 약속이나 혼자 가는 카페/산책 등, 작업=일기·공부·앱 정비·노트정리·영상 촬영/편집 등 업무 외 개인 작업, 감상=드라마·독서·영화, 정리=청소·빨래 등 집안 정리)';
// 활동 카테고리 라벨 목록(수면·식사 제외) — 리듬 막대/집계가 "활동"을 가를 때 공통으로 씀.
function rhythmActivityLabels(){return Object.values(RHYTHM_CATS).map(function(c){return c.label;});}
function getRhythmColor(key){
  if(key==='_sleep')return RHYTHM_SLEEP_COLOR;
  if(key==='_meal')return RHYTHM_MEAL_COLOR;
  return RHYTHM_CATS[key]?RHYTHM_CATS[key].color:'var(--tm)';
}
// 투두 중 '일정'(isEvent:true)에 붙는 카테고리 — 애플 캘린더식 4분류(약속/개인/업무/기타).
// 색상 단일 소스는 CSS :root의 --ev-* 변수(위 THEME TOKENS 앞 EVENT CATEGORY COLORS 블록) —
// 값을 바꿀 땐 그 CSS 블록만 고치면 여기·모달버튼·캘린더배지에 자동 반영됨.
function _evVar(name){return getComputedStyle(document.documentElement).getPropertyValue(name).trim();}
const EVENT_CATS={
  schedule:{label:'약속',textColor:_evVar('--ev-schedule-border'),bg:_evVar('--ev-schedule-bg'),icon:'ti-confetti'},
  personal:{label:'개인',textColor:_evVar('--ev-personal-border'),bg:_evVar('--ev-personal-bg'),icon:'ti-plant'},
  work:{label:'업무',textColor:_evVar('--ev-work-border'),bg:_evVar('--ev-work-bg'),icon:'ti-moneybag-heart'},
  etc:{label:'기타',textColor:_evVar('--ev-etc-border'),bg:_evVar('--ev-etc-bg'),icon:'ti-calendar-smile'}
};
function getEventCat(key){return EVENT_CATS[key]||EVENT_CATS.etc;}
function getRhythmBlocks(dk){return S.get(S.key('rblocks',dk))||[];}
// 리듬 막대의 "종료 시각"을 쓰는 유일한 경로 — 종료 버튼·겹침 자동종료·6시간 안내·취침 자동종료가 모두 여기를 지난다.
// source==='sleep'(취침시각 기준 자동종료)만 autoClosed를 남겨 취침시각 수정 시 다시 계산되게 하고, 그 외(사용자/겹침/스톱워치)는 확정이라 표시를 지움.
// 저장까지 한 번에. 반환: 갱신된 막대 | null(대상 없음).
function setRhythmBlockEnd(dk,cid,endStr,source){
  const blocks=getRhythmBlocks(dk),b=blocks.find(function(x){return x&&x.cid===cid;});
  if(!b)return null;
  b.end=endStr;
  if(source==='sleep')b.autoClosed=true;else delete b.autoClosed;
  saveRhythmBlocks(dk,blocks);
  // 자동으로 닫힌(취침/겹침) 콘텐츠 막대가 6시간을 넘으면 잘못 기록됐을 가능성이 크므로 바로 알려 줌 — 리듬탭(과거 날짜 포함)에서 고칠 수 있음.
  if(source!=='user'&&_isContentBlock(b)){
    const dur=_rhythmDurationMin(b.start,endStr);
    if(dur>LONGRUN_MS/60000)showToast((_rhythmBlockDisplayTitle(b.text)||'콘텐츠')+' 기록이 '+Math.floor(dur/60)+'시간 넘게 잡혔어요. 리듬 기록에서 확인해 주세요');
  }
  return b;
}
function saveRhythmBlocks(dk,v){
  S.set(S.key('rblocks',dk),v);
  S.set(S.key('rblocks_pending',dk),true);
  autoSync('rblocks',dk);
}
// 취침 시각이 등록되면(화면이 보던 날짜 dk와 그 전날, 총 이틀) end가 비어있거나
// 이전에 자동종료로 채워진(autoClosed=true) 블록을 찾아 취침시각 기준으로 (재)완료 처리.
// - 사용자가 직접 "종료" 버튼으로 채운 end(finishRhythmBlock)는 autoClosed가 없으므로 절대 건드리지 않음.
// - 자동종료로 채운 end는 취침시각이 이후에 다시 수정되면(예: 08:26으로 잘못 입력 후 01:50으로 정정)
//   그때마다 다시 이 함수가 불려 최신 취침시각 기준으로 end가 재계산됨 — 몇 번을 고쳐도 계속 따라감.
function autoCloseUnfinishedRhythmBlocks(todayDk,sleepTime){
  if(!sleepTime)return;
  const sleepMin=dawnTimeToAdjustedMin(sleepTime);
  if(sleepMin==null)return;
  const yesterdayDk=dateKey(new Date(parseDk(todayDk).getTime()-86400000));
  [todayDk,yesterdayDk].forEach(dk=>{
    const blocks=getRhythmBlocks(dk);
    if(!blocks.length)return;
    blocks.slice().forEach(b=>{
      if(b.end&&!b.autoClosed)return; // 사용자가 직접 종료한 블록은 절대 건드리지 않음
      const startMin=dawnTimeToAdjustedMin(b.start);
      if(startMin==null)return;
      if(dk===todayDk){
        if(startMin>=sleepMin)return; // 시작시각이 취침시각 이후/동일이면 스킵(비정상 데이터 보호)
      }
      // dk===yesterdayDk인 경우: 전날 시작해 자정을 넘겨 오늘 새벽 취침시각까지 이어진 블록.
      // sleepMin은 항상 새벽보정(1440분 이상)된 값이므로 그 직전 시각을 그대로 종료시각으로 씀.
      const closeMin=(sleepMin-1)%1440;
      setRhythmBlockEnd(dk,b.cid,pad(Math.floor(closeMin/60))+':'+pad(closeMin%60),'sleep');
    });
  });
  // 시청/독서 스톱워치를 켠 채 잠들었으면 막대만 닫히고 스톱워치는 계속 '진행중'으로 남으므로, 같이 정리한다.
  try{reconcileStopwatchesWithBlocks();}catch(e){}
}
// row→local 매핑 공용화(memoRowToLocal 등과 동일 패턴) — syncRhythmBlocksDown/DownMany 양쪽에서 재사용, 중복 정의 제거
function rhythmBlockRowToLocal(r){return {cat:r.cat,start:r.start_time,end:r.end_time,text:r.text||'',created:r.created,cid:r.client_id||genCid(),autoClosed:!!r.auto_closed,contentCid:r.content_cid||null};}
function _rblockRow(dk,b){return {date_key:dk,cat:b.cat,start_time:b.start,end_time:b.end,text:b.text||'',created:b.created||Date.now(),client_id:b.cid,auto_closed:!!b.autoClosed,content_cid:b.contentCid||null};}
async function syncRhythmBlocksUp(dk){return _coalesceUp('rblocks|'+dk,()=>_syncRhythmBlocksUpInner(dk));}
async function _syncRhythmBlocksUpInner(dk){
  const blocks=getRhythmBlocks(dk);
  if(ensureItemCids(blocks))S.set(S.key('rblocks',dk),blocks);
  const delCids=getDelPendingCids('rblocks',dk);
  const ok=await syncListUpSafe('rhythm_blocks',`date_key=eq.${dk}`,'date_key,client_id',blocks,
    b=>_rblockRow(dk,b),
    delCids);
  if(ok)delCids.forEach(cid=>removeDelPending('rblocks',dk,cid));
  return ok;
}
// 하루치 내려받기는 여러 날짜용(…DownMany)을 그대로 씀 — 두 벌로 두면 규칙이 어긋나기 쉬움
async function syncRhythmBlocksDown(dk){return syncRhythmBlocksDownMany([dk]);}
// ── initSync 전용 범위 다운로드 — 날짜별로 따로 fetch하면 N일치면 N번 왕복이 그대로 쌓여
// (특히 LTE/콜드스타트에서) 로딩이 길어짐. date_key=in.(...) 한 번으로 묶어 왕복을 1회로 줄임.
// 매핑 로직은 각 syncXDown의 기존 rowToLocal/변환 그대로 재사용 — 중복 재구현 안 함.
// pending 있는 날짜는 덮어쓰지 않는 것도 syncXDown과 동일하게 유지.
// 돌려주는 값: 서버 내용을 제대로 반영한 날짜들(Set). 연결 실패면 빈 Set. 올릴 것이 남았거나 받는 사이 이 기기에서 고친 날짜는
// 빠지므로, 부른 쪽(_applySyncTodo)이 그 날짜를 '아직 안 받음'으로 남겨 두고 다음에 다시 받음 — 누락 방지의 핵심.
async function _syncManyDown(table,dks,lsKey,pendingKey,mapFn,setFn,orderCol='created'){
  const done=new Set();
  if(!dks.length)return done;
  const raw=dk=>localStorage.getItem(S.key(lsKey,dk)),before={};
  dks.forEach(dk=>{before[dk]=raw(dk);});
  const rows=await supaFetch(`${table}?date_key=in.(${dks.join(',')})&order=${orderCol}`);
  if(!rows)return done; // 연결 실패 — 로컬 유지
  const byDk={};
  dks.forEach(dk=>{byDk[dk]=[];});
  rows.forEach(r=>{if(byDk[r.date_key])byDk[r.date_key].push(r);});
  dks.forEach(dk=>{
    if(pendingKey&&S.get(S.key(pendingKey,dk)))return; // 업로드 대기중인 로컬 수정 있으면 덮어쓰지 않음
    if(raw(dk)!==before[dk])return; // 받는 사이에 이 기기에서 고침 — 받은 값은 이미 옛것이라 버림
    if(setFn(dk,byDk[dk].map(mapFn))!==false)done.add(dk);
  });
  return done;
}
// 서버에서 받은 목록이 기기 것과 내용이 같은지(순서·표기 차이는 무시) — 같으면 다시 저장하거나 화면을 다시 그리지 않음
function _sameAsLocal(type,dk,list){
  const cur=S.get(S.key(type,dk)),toRow=_UPSNAP_SPEC[type][2];
  if(!Array.isArray(cur)||cur.length!==list.length||cur.some(x=>!x.cid||x.photoLocalUrl||x.photoStatus))return false;
  const h=l=>l.map(x=>_rowHash(toRow(dk,x))).sort().join();
  return h(cur)===h(list);
}
// todos 서버 행 → 로컬 객체 매핑을 한 곳에 모은 공용 함수 — 다운로드 경로 3곳(syncTodosDown/syncTodosDownMany/syncMonthRange)이 모두 이걸 쓴다.
// todos 필드가 늘어나면 이 함수 하나만 고치면 되고, 한 경로만 놓쳐 필드가 누락된 채 로컬을 덮어쓰는 사고를 막는다.
function todoRowToLocal(r){
  return {text:r.text,done:r.done,created:r.created,timeSection:r.time_section||'none',cid:r.client_id||genCid(),strikeParts:r.strike_parts||[],strikeTimes:r.strike_times||{},completedAt:r.completed_at,sortOrder:(r.sort_order!=null?r.sort_order:undefined),isEvent:!!r.is_event,eventCat:r.event_cat||null,eventTime:r.event_time||null,eventEndDate:r.event_end_date||null,cat:r.cat||'todo',pinned:!!r.pinned,recurRuleCid:r.recur_rule_cid||undefined,alertTime:r.alert_time||null,eventAlertOn:!!r.event_alert_on,todoAlertOn:!!r.todo_alert_on,isVacation:!!r.is_vacation,...(r.link?{link:r.link}:{})};
}
// 반복 규칙cid가 같은 항목이 두 개 이상 섞여 있으면(과거 경합으로 생긴 서버측 중복 등) 먼저 것만 남김.
// syncTodosDown/syncTodosDownMany 두 곳에 각자 있던 동일 로직을 통합.
function dedupeRecurTodos(list){
  const seenRuleCids=new Set();
  return list.filter(t=>{
    if(!t.recurRuleCid)return true;
    if(seenRuleCids.has(t.recurRuleCid))return false;
    seenRuleCids.add(t.recurRuleCid);
    return true;
  });
}
// 캘린더 월간뷰 전용 캐시 — renderCalendar()의 칸 미리보기(배지/막대)가 오늘탭과 같은
// todos_* 저장소를 읽지 않도록 분리. syncMonthRange가 채워두며, 아직 한 번도 캐시되지 않은 날짜는
// (예: 이번 달로 막 진입해 아직 syncMonthRange가 안 끝난 순간) 정식 todos_*로 폴백해 빈 칸으로
// 보이는 것을 방지한다 — 캐시가 "더 부정확한" 상황은 없고, 기껏해야 "아직 없어서 정식 걸 대신 보여줌".
function getCalTodos(dk){
  const cached=S.get(S.key('cal_todos_cache',dk));
  return cached!==undefined&&cached!==null?cached:getTodos(dk);
}
// 캘린더에서 직접 등록/수정/삭제가 즉시 반영되도록, 저장 직후 해당 날짜의 캐시도 같이 갱신.
// confirmTodo 등 정식 todos_*를 saveTodos로 바꾼 직후 이 함수를 호출하면, 다음 renderCalendar()
// 호출(탭 전환 없이 바로 이어짐)에서 캐시가 아니라 방금 그 최신값을 그대로 보여준다.
function syncCalCacheFromTodos(dk){
  S.set(S.key('cal_todos_cache',dk),getTodos(dk));
}
async function syncTodosDownMany(dks){
  let hasMultidayChange=false,changed=false;
  const done=await _syncManyDown('todos',dks,'todos','todos_pending',
    todoRowToLocal,
    (dk,mapped)=>{
      const deduped=dedupeRecurTodos(mapped);
      if(!_sameAsLocal('todos',dk,deduped)){
        const multi=l=>(l||[]).some(t=>t.isEvent&&t.eventEndDate);
        if(multi(S.get(S.key('todos',dk)))||multi(deduped))hasMultidayChange=true; // 지워진 연속일정도 포함
        S.set(S.key('todos',dk),deduped);changed=true;
      }
      markSyncedFromServer('todos',dk);
      if(S.get(S.key('cal_todos_cache',dk)))syncCalCacheFromTodos(dk); // 월간 달력이 따로 들고 있는 사본도 함께
    });
  // 여러 날짜(최대 30여일)를 한 번에 받아오는 경로 — 다른 기기의 연속일정/오프 변경이 섞여 있을 수 있으므로
  // 루프 전체가 끝난 뒤 한 번만 캐시 무효화(다운로드 도중 여러 번 지우는 것보다 효율적, syncTodosDown과 동일 원칙).
  if(hasMultidayChange)_invalidateVacationCache();
  if(changed)renderTodos();
  return done;
}
async function syncMemosDownMany(dks){
  let changed=false;
  const done=await _syncManyDown('memos',dks,'memos','memos_pending',memoRowToLocal,(dk,mapped)=>{
    if(!_sameAsLocal('memos',dk,mapped)){S.set(S.key('memos',dk),mapped);changed=true;}
    markSyncedFromServer('memos',dk);
  });
  if(changed)renderMemos();
  return done;
}
async function syncSleepDownMany(dks){
  return _syncManyDown('sleep',dks,'sleep','sleep_pending',sleepRowToLocal,(dk,mapped)=>{if(mapped.length)S.set(S.key('sleep',dk),mapped[0]);},'date_key'); // sleep 표에는 created 칸이 없음 — 예전엔 created로 정렬을 요청해 여러 날짜 받기가 늘 거절됐음(2026-12-29)
}
async function syncMealsDownMany(dks){
  return _syncManyDown('meal_entries',dks,'meals',null,r=>r,(dk,rows)=>{
    if((S.get(S.key('meals_fields_pending',dk))||[]).length)return false; // 업로드 대기중인 필드 있으면 덮어쓰지 않음
    if(rows.length)S.set(S.key('meals',dk),mealRowsToLocal(rows));
  },'created_at');
}
// ── 옛 날짜 사본 채우기(감사 P2-11, 6단계 6-1) ──
// 감상 요약·독서 회차·감상달력·사진 모아보기는 기기에 있는 옛 날짜 사본을 훑어 계산해서, 그 날짜를 한 번도 열지 않은
// 기기(새 기기, 나중에 6-2 정리로 지운 날짜)에선 값이 빠졌음. 계산 전에 비어 있는 날짜만 서버에서 묶어 받아 채움.
// 한 세션에 같은 날짜는 한 번만 시도. 업로드 대기 중인 날짜는 _syncManyDown이 덮지 않음. 받은 날짜 수를 돌려줌.
const _filledDays=new Set();
function _dksBetween(from,to){
  const out=[];if(!from||!to||from>to)return out;
  const d=parseDk(from),end=parseDk(to);
  while(d<=end&&out.length<800){out.push(dateKey(d));d.setDate(d.getDate()+1);}
  return out;
}
async function ensureDaysCached(kind,fromDk,toDk){
  if(!navigator.onLine)return 0;
  const lsKey=kind==='memos'?'memos':'rblocks';
  const missing=_dksBetween(fromDk,toDk).filter(dk=>!_filledDays.has(kind+dk)&&localStorage.getItem(S.key(lsKey,dk))==null);
  if(!missing.length)return 0;
  missing.forEach(dk=>_filledDays.add(kind+dk));
  for(let i=0;i<missing.length;i+=60){
    const chunk=missing.slice(i,i+60);
    if(kind==='memos')await syncMemosDownMany(chunk);else await syncRhythmBlocksDownMany(chunk);
  }
  return missing.length;
}
async function syncRhythmBlocksDownMany(dks){
  const done=await _syncManyDown('rhythm_blocks',dks,'rblocks','rblocks_pending',rhythmBlockRowToLocal,
    (dk,mapped)=>{if(!_sameAsLocal('rblocks',dk,mapped))S.set(S.key('rblocks',dk),mapped);markSyncedFromServer('rblocks',dk);});
  reconcileAfterRhythmSync();
  return done;
}
// 다른 기기에서 막대가 종료·수정돼 내려왔을 때, 이 기기에서 돌던 시청·독서 스톱워치 상태를 막대(진실의 원천)에 맞춤.
function reconcileAfterRhythmSync(){
  try{reconcileStopwatchesWithBlocks();}catch(e){}
}
let _rhythmTrackEl=null,_rhythmDk=null,_rhythmFormOpen=false,_rhythmFormCat=null,_rhythmFormStart='',_rhythmFormEnd='',_rhythmFormText='',_rhythmFormCid=null,_rhythmEditIdx=null,_rhythmSubmitting=false;
// 홈탭 트랙과 주간탭 리듬바 양쪽에서 폼이 열려있을 수 있으므로, 저장/취소/편집 시 둘 다 안전하게 갱신.
// 홈탭 트랙이 화면에 없으면(주간탭에서 입력 중인 경우) 그 부분만 건너뛰고 주간탭만 갱신.
// 주간탭에서 폼을 열었다가 취소/저장으로 닫히면(_rhythmFormOpen=false) 바 아래 슬롯도 함께 접음.
function refreshRhythmTrack(){
  if(_rhythmTrackEl&&_rhythmDk){
    const old=_rhythmTrackEl; // buildDailyRhythmTrack이 _rhythmTrackEl을 새 노드로 덮어쓰기 전에 먼저 잡아둠
    const fresh=buildDailyRhythmTrack(_rhythmDk);
    if(old.parentNode)old.replaceWith(fresh);
  }
  if(_weeklyRhythmFormOpen&&!_rhythmFormOpen)_weeklyRhythmFormOpen=false;
  if(document.getElementById('v-weekly')&&document.getElementById('v-weekly').classList.contains('on'))renderWeeklyRhythmBars();
  refreshAfternoonHome(); // 오후 홈의 지금 카드·흐름 타임라인도 같이 갱신
}
function _resetRhythmForm(){
  _rhythmFormCat=null;_rhythmFormStart='';_rhythmFormEnd='';_rhythmFormText='';_rhythmFormCid=null;_rhythmEditIdx=null;
}
function toggleRhythmAddForm(){
  _rhythmFormOpen=!_rhythmFormOpen;
  if(!_rhythmFormOpen)_resetRhythmForm();
  refreshRhythmTrack();
}
// ── 순번 대신 cid로 대상 확인(감사 P2-3, 5단계 5-5) ──
// 시트·모달·입력칸이 열려 있는 동안 백그라운드 동기화가 목록을 바꾸면(다른 기기에서 추가·삭제·정렬), 열 때 저장한 순번이
// 다른 항목을 가리켜 엉뚱한 할일·메모·리듬을 고치거나 지울 수 있었음. 순번을 저장할 때 cid도 같이 기억해 두고,
// 실행 직전에 그 cid의 현재 순번을 다시 찾음. 이미 사라졌으면 -1(작업 취소, 안내 토스트).
const _pinnedCids={};
function pinTarget(slot,list,i){_pinnedCids[slot]=(list&&list[i]&&list[i].cid)||null;}
function resolveTarget(slot,list,i){
  const cid=_pinnedCids[slot];
  if(!cid||!list)return i; // cid 없는 옛 항목은 예전처럼 순번으로
  if(list[i]&&list[i].cid===cid)return i;
  const j=list.findIndex(x=>x&&x.cid===cid);
  if(j<0)showToast('다른 기기에서 바뀐 항목이라 이번 작업은 취소했어요');
  return j;
}
function openRhythmEditForm(idx){
  const b=getRhythmBlocks(_rhythmDk)[idx];if(!b)return;
  _rhythmEditIdx=idx;pinTarget('rhythmEdit',getRhythmBlocks(_rhythmDk),idx);_rhythmFormCat=b.cat;_rhythmFormStart=b.start;_rhythmFormEnd=b.end||'';_rhythmFormText=b.text||'';_rhythmFormCid=b.contentCid||null;
  _rhythmFormOpen=true;
  refreshRhythmTrack();
}
// 리듬바 감상 입력 폼에서 진행중 드라마/영화 칩을 누르면 한줄메모 인풋에 제목을 채움.
// 전체 폼을 다시 그리지 않고 인풋 값만 직접 갱신해 다른 입력값(시작/끝 시각 등) 유지.
// 작업 카테고리에서 '일기'를 선택하면 '일기' 습관이 있을 경우 자동으로 체크(습관 이름이 바뀌었거나 없으면 조용히 무시).
// rgba(r,g,b,a) 형태의 리듬색에서 배경용으로 알파값만 낮춘 옅은 버전을 만듦(color-mix() 미지원 브라우저 대비).
function _lightenRgba(rgbaStr,newAlpha){
  const m=rgbaStr.match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)/);
  if(!m)return rgbaStr;
  return 'rgba('+m[1]+','+m[2]+','+m[3]+','+newAlpha+')';
}
function pickRhythmContentTitle(fullTitle,chipEl,cid){
  _rhythmFormText=fullTitle;
  _rhythmFormCid=cid||null; // 콘텐츠 칩(감상)이 아닌 경우(외출/운동 등 고정문구 칩)는 cid 없이 null
  const inp=document.getElementById('rhythm-text-inp');
  if(inp)inp.value=fullTitle;
  document.querySelectorAll('.rhythm-content-chip').forEach(el=>el.classList.remove('sel'));
  if(chipEl)chipEl.classList.add('sel');
  // 일기 습관 자동체크는 실제 저장 시점(saveRhythmBlock)에서 처리 — 칩만 누르고 저장 안 하면 습관이 먼저 체크되는 걸 방지
}
function selectRhythmCatAndOpen(cat){
  if(_rhythmFormOpen&&_rhythmFormCat===cat&&_rhythmEditIdx==null){
    // 같은 카테고리를 다시 누르면 폼을 닫음
    _rhythmFormOpen=false;_resetRhythmForm();
    refreshRhythmTrack();
  }else{
    // 다른 카테고리를 누르면 폼이 열려있어도 그대로 이어서 카테고리만 전환(시간값은 유지, 메모 텍스트는 초기화)
    _rhythmFormCat=cat;
    _rhythmFormOpen=true;
    _rhythmFormText='';
    refreshRhythmTrack();
    setTimeout(()=>{
      const f=_rhythmTrackEl&&_rhythmTrackEl.querySelector('.rhythm-add-form');
      if(f)f.scrollIntoView({behavior:'smooth',block:'end'});
    },50);
  }
}
function setRhythmNow(which){
  const n=new Date(),v=pad(n.getHours())+':'+pad(n.getMinutes());
  if(which==='start')_rhythmFormStart=v;else _rhythmFormEnd=v;
  refreshRhythmTrack();
}
function openRhythmTimeModal(which){
  _sleepTarget='rblock-'+which;
  document.getElementById('time-inp').value=which==='start'?_rhythmFormStart:_rhythmFormEnd;
  openModal('time-modal');
  renderTimeWheel();
}
// 새 리듬 막대가 만들어진 직후의 습관 연결 — 리듬탭 입력(saveRhythmBlock)과 오전 홈 제안 시작(startMorningPick)이 공용.
function onRhythmBlockCreated(cat,text,dk,start){
  if(cat==='home'){
    if(text==='정리')checkHabitDirect('tidy',dk,start); // 살림 중 '정리' 칩 선택했을 때만 습관 연결 — 세탁/주방은 제외
  }else{
    autoCheckHabitFromRhythm(cat,dk,start);
  }
  if(cat==='note'&&text==='일기')checkHabitDirect('diary',dk,start);
}
function saveRhythmBlock(){
  if(_rhythmSubmitting)return;
  const cat=_rhythmFormCat;if(!cat)return;
  const t=document.getElementById('rhythm-text-inp');
  const start=_rhythmFormStart,end=_rhythmFormEnd;
  if(!start)return;
  _rhythmSubmitting=true;
  const text=t?t.value.trim():'';
  const blocks=getRhythmBlocks(_rhythmDk);
  if(_rhythmEditIdx!=null){const j=resolveTarget('rhythmEdit',blocks,_rhythmEditIdx);if(j<0){_rhythmSubmitting=false;return;}_rhythmEditIdx=j;}
  const isNew=_rhythmEditIdx==null;
  const wasOpen=!isNew&&blocks[_rhythmEditIdx]&&!blocks[_rhythmEditIdx].end; // 진행 중이던 막대에 종료 시각을 채우는지
  let newCid=null;
  // enjoy(감상) 카테고리이고 콘텐츠 칩으로 선택한 경우에만 contentCid를 붙임 — 직접입력/타 카테고리는 undefined 그대로(불필요한 null 남기지 않음)
  const contentCid=(cat==='enjoy'&&_rhythmFormCid)?_rhythmFormCid:undefined;
  if(_rhythmEditIdx!=null&&blocks[_rhythmEditIdx]){
    const old=blocks[_rhythmEditIdx];
    blocks[_rhythmEditIdx]={cat:cat,start:start,end:end||'',text:text,created:old.created,cid:old.cid||genCid(),contentCid:contentCid!==undefined?contentCid:old.contentCid};
  }else{
    newCid=genCid();
    blocks.push({cat:cat,start:start,end:end||'',text:text,created:Date.now(),cid:newCid,contentCid:contentCid});
  }
  saveRhythmBlocks(_rhythmDk,blocks);
  if(!isNew&&end){ // 열려 있던 막대에 폼으로 종료를 채운 경우 — 다른 종료 경로와 같이 스톱워치 상태를 막대에 맞춤
    const sb=blocks[_rhythmEditIdx];
    if(sb&&sb.cid)reconcileStopwatchesWithBlocks(true);
  }
  if(isNew)onRhythmBlockCreated(cat,text,_rhythmDk,start);
  // 운동을 폼으로 끝냈거나(종료 시각 채움) 끝난 운동을 새로 적었으면 강도·메모 창 — 종료 버튼과 같은 흐름(2026-12-24: 폼으로 끝낼 땐 안 떴음)
  if(cat==='exercise'&&end&&(isNew||wasOpen)){
    const wcid=isNew?newCid:(blocks[_rhythmEditIdx]&&blocks[_rhythmEditIdx].cid),wdk=_rhythmDk;
    if(wcid&&!rowFind('wnote',wcid))setTimeout(()=>openWorkoutNote(wcid,wdk),150);
  }
  _rhythmFormOpen=false;_resetRhythmForm();
  refreshRhythmTrack();
  if(isNew&&!end)checkRhythmOverlapOnStart(_rhythmDk,newCid); // 종료 시각 없이 "시작"으로 만든 새 막대만 겹침 확인(과거 구간 수기 입력은 제외)
  if(isNew&&!end)reconcileStopwatchesWithBlocks(); // 작품을 골라 시작했으면 콘텐츠 허브 스톱워치도 켬
  setTimeout(()=>{_rhythmSubmitting=false;},500);
}
// 리듬 블록 카테고리에 대응하는 습관(월간 결산용)을 자동으로 체크
// 매핑은 HABIT_AUTO_RHYTHM_MAP(카탈로그 도입)에 정의 — 운동/케어(단장) 2개 카테고리 지원
// (살림은 '정리' 칩 선택시에만 연결하는 별도 분기가 있어 이 공용 맵엔 포함하지 않음)
function autoCheckHabitFromRhythm(cat,dk,startTime){
  const habitId=HABIT_AUTO_RHYTHM_MAP[cat];if(!habitId)return;
  checkHabitDirect(habitId,dk,startTime);
}
// 습관 id를 지정해 직접 체크(이미 켜져 있으면 그대로 둠 - 수동으로 끈 걸 되돌리지 않기 위함).
// 체크 데이터는 습관 id 기준으로 저장 — 이름을 나중에 바꿔도 체크 기록이 끊기지 않음.
// timeStr('HH:MM')을 넘기면 그 시각(예: 리듬 블록의 시작시간)을 기록하고, 없으면 현재 시각을 씀.
// 이미 체크되어 있는 상태여도, 아직 시각 기록이 없다면 시각만은 보강해서 남긴다.
// habitId 습관을 dk(날짜)에 체크 — 이미 체크+시각이 모두 있으면(다른 경로로 이미 기록된 경우) 아무것도 안 함.
function checkHabitDirect(habitId,dk,timeStr){
  const habits=getHabits();
  if(!habits.some(h=>h.id===habitId&&_isHabitCurrentlyOn(h)))return;
  const d=parseDk(dk);
  const wk=weekKey(d),dow=monIdx(d);
  const key=habitId+'-'+dow;
  const checks=getHabitChecks(wk);
  const alreadyChecked=!!checks[key];
  const hcTimes=getHabitCheckTimes(wk);
  const alreadyHasTime=!!hcTimes[key];
  if(alreadyChecked&&alreadyHasTime)return; // 이미 체크+시각 둘 다 있으면 더 할 일 없음
  if(!alreadyChecked)checks[key]=true;
  if(!alreadyHasTime){
    if(timeStr)hcTimes[key]=timeStr;
    else hcTimes[key]=pad(new Date().getHours())+':'+pad(new Date().getMinutes());
  }
  // checks/hcTimes를 로컬에 먼저 반영한 뒤, 서버 동기화는 한 번만 트리거해 레이스 컨디션 방지
  // (이전엔 saveHabitChecks/saveHabitCheckTimes가 각각 autoSync→syncHCUp을 별도 호출해
  //  hcTimes 세팅 전에 나간 첫 호출이 checked_time:null로 서버를 덮어쓰는 경우가 있었음)
  S.set(S.key('hc',wk),checks);
  S.set(S.key('hcTime',wk),hcTimes);
  S.set('hc_pending_'+wk,true);
  autoSync('hc',wk);
  if(document.getElementById('daily-habit-box'))renderDailyHabitCheck();
}
// 리듬 블록의 종료 시각을 "지금"으로 채움 — 종료를 누르는 모든 경로(리듬탭 종료 버튼 / 겹침 토스트 / 오후 홈 진행중 카드)가 공용으로 사용.
// 종료 시각 기록, 자동종료 표시 해제(사용자가 직접 종료했으므로 이후 취침시각 재수정에 영향받지 않게 확정), 저장, 운동이면 종료 통계 알림 예약까지 한 번에.
// force=true면 이미 종료된 블록도 다시 종료 시각을 덮어씀(리듬탭 종료 버튼 기존 동작). 반환: {cid,cat,start,end} | 대상이 없거나 이미 종료됐으면 null.
function _fillRhythmBlockEndAt(dk,idx,force){
  const blocks=getRhythmBlocks(dk);
  const b=blocks[idx];
  if(!b||(b.end&&!force))return null;
  const n=new Date();
  setRhythmBlockEnd(dk,b.cid,pad(n.getHours())+':'+pad(n.getMinutes()),'user'); // 저장 포함
  if(b.cat==='exercise'&&b.cid){scheduleExerciseStatAlert(b.cid);setTimeout(()=>openWorkoutNote(b.cid,dk),120);} // 운동을 끝내면 강도·메모 창
  return {cid:b.cid,cat:b.cat,start:b.start,end:b.end,text:b.text};
}
// 진행 중인 막대(블록 index)를 종료 — 감상·독서 스톱워치가 돌고 있는 막대는 스톱워치 종료 로직(종료 기록·연동 정리)을 그대로 따르고,
// 나머지는 종료 시각을 채운 뒤 리듬바를 갱신. 반환: 'stopwatch' | 'ended' | null(대상 없음/이미 종료).
function endRhythmBlockNow(dk,idx){
  const b=getRhythmBlocks(dk)[idx];
  if(!b||b.end)return null;
  if(b.cid&&_cswRunning&&_cswBlockCid===b.cid){stopContentStopwatch();return 'stopwatch';}
  if(b.cid&&_swRunning&&_swBlockCid===b.cid){toggleStopwatch();return 'stopwatch';}
  const r=_fillRhythmBlockEndAt(dk,idx);
  if(!r)return null;
  refreshRhythmTrack();
  return 'ended';
}
function finishRhythmBlock(idx){
  const r=_fillRhythmBlockEndAt(_rhythmDk,idx,true);
  if(!r)return;
  refreshRhythmTrack();
  // 종료 시점 메모 제안 — 리듬블록에 입력된 텍스트(콘텐츠 제목 등)가 있으면 그걸 우선 표시,
  // 없으면 기존처럼 카테고리 라벨·지속시간으로 폴백(_buildRhythmMemoTitle 공용 로직).
  if(r.cat==='exercise')return; // 운동은 강도·메모 창이 대신 뜸(_fillRhythmBlockEndAt)
  const title=_buildRhythmMemoTitle(r.cat,r.start,r.end,r.text);
  if(title)openRhythmMemoModal(r.cat,_rhythmDk,title,'오늘 이 시간, 짧게 남겨볼까요?');
}
// 시작~종료(HH:MM) 사이 경과 분 — 자정 넘김 보정 포함. 리듬바 자정넘김 규칙과 동일 방식.
function _rhythmDurationMin(startStr,endStr){
  const [sh,sm]=startStr.split(':').map(Number),[eh,em]=endStr.split(':').map(Number);
  let dur=(eh*60+em)-(sh*60+sm);
  if(dur<0)dur+=1440;
  return dur;
}
// 리듬 블록의 소요 분 — 시작/종료 중 하나라도 없으면 0(진행 중 블록은 집계에서 제외).
function _blockDurMin(b){return b&&b.start&&b.end?_rhythmDurationMin(b.start,b.end):0;}
// 리듬블록 text에서 사람이 읽을 제목을 뽑는다 — "드라마 - 제목"/"영화 - 제목"/"독서 - 제목" 형태는
// 접두어를 떼고 제목만, 접두어 없는 자유입력(운동/휴식 등 직접 타이핑)은 그대로, text 자체가
// 없으면 null을 반환해 호출부가 카테고리 라벨로 폴백하게 한다.
function _rhythmBlockDisplayTitle(text){
  if(!text||!text.trim())return null;
  const catPrefix={'드라마 - ':6,'영화 - ':5,'독서 - ':5};
  for(const p in catPrefix){if(text.startsWith(p))return text.slice(catPrefix[p]);}
  return text;
}
// 감상(enjoy) 블록 text → {cat, label, title}. text는 "독서 - 책제목"/"드라마 - 제목"/"영화 - 제목"/"음악 - 제목" 형태이고,
// 제목 없이 "독서"만 있는 경우(스톱워치 제목 없음)도 같은 분류로 봄. 접두어를 모르는 text는 cat=null, 전체를 title로 돌려줌.
// 홈탭(저녁 독서 꽃잎·새벽 오늘 본 콘텐츠)이 같은 규칙을 쓰도록 한 곳에 둠.
const ENJOY_TEXT_LABELS={'독서':'book','드라마':'drama','영화':'movie','음악':'music'};
function parseEnjoyBlockText(text){
  const t=(text||'').trim();
  const m=t.match(/^(.+?)\s*-\s*(.+)$/);
  if(m)return {cat:ENJOY_TEXT_LABELS[m[1].trim()]||null,label:m[1].trim(),title:m[2].trim()};
  if(ENJOY_TEXT_LABELS[t])return {cat:ENJOY_TEXT_LABELS[t],label:t,title:''};
  return {cat:null,label:'',title:t};
}
// 리듬 메모 모달 제목 생성 — "카테고리 · 콘텐츠 제목"(text 있을 때) 또는 "카테고리 · 지속시간"(없을 때).
// 종료 시점(finishRhythmBlock)/1시간 알림(_openFromNotificationUrl) 양쪽에서 동일 로직이라
// 공용화. endStr을 안 넘기면 현재 시각까지의 경과로 계산(아직 진행 중인 블록용).
function _buildRhythmMemoTitle(cat,startStr,endStr,text){
  const catInfo=RHYTHM_CATS[cat];
  if(!catInfo||!startStr)return null;
  const actualEnd=endStr||(pad(new Date().getHours())+':'+pad(new Date().getMinutes()));
  const durMin=_rhythmDurationMin(startStr,actualEnd);
  const durLabel=durMin>=60?`${Math.floor(durMin/60)}시간${durMin%60?' '+(durMin%60)+'분':''}`:`${durMin}분`;
  const displayTitle=_rhythmBlockDisplayTitle(text);
  return displayTitle?`${catInfo.label} · ${displayTitle}`:`${catInfo.label} · ${durLabel}`;
}
// ── 운동 리듬바 종료 통계 알림 ──
// exercise 카테고리 블록을 종료할 때마다, 이번달 누적 횟수 + 주3회 목표 스트릭(완결된 주까지만 정확 계산,
// 진행중인 이번주는 자연어로 유연하게 언급)을 조합해 종료 10분 뒤 알림 예약.
// 로컬 캐시가 30일치라 스트릭 역산은 최대 4주(지난주부터)로 제한 — 그 이상은 서버 별도조회 필요해 범위 밖.
function _countExerciseInMonth(mk){
  // mk: 'YYYY-MM'. 로컬 캐시(dk별 rblocks)를 이번달 1일~오늘까지 순회해 exercise 블록 개수를 셈.
  const [y,m]=mk.split('-').map(Number);
  const today=new Date();
  const isCurMonth=(today.getFullYear()===y&&today.getMonth()+1===m);
  const lastDay=isCurMonth?today.getDate():new Date(y,m,0).getDate();
  let count=0;
  for(let day=1;day<=lastDay;day++){
    const dk=`${y}-${pad(m)}-${pad(day)}`;
    if(isVacationDate(dk))continue; // 오프 기간은 통계 집계에서 제외
    count+=getRhythmBlocks(dk).filter(b=>b.cat==='exercise'&&b.end).length;
  }
  return count;
}
// 특정 주(weekKey 형식 'week:YYYY-MM-DD', 월요일 시작)의 exercise 운동 횟수
function _countExerciseInWeek(wk){
  const wkStart=wk.replace('week:','');
  const d=parseDk(wkStart);
  let count=0;
  for(let i=0;i<7;i++){
    const dd=new Date(d);dd.setDate(d.getDate()+i);
    if(isVacationDate(dd))continue; // 오프 기간은 통계 집계에서 제외
    count+=getRhythmBlocks(dateKey(dd)).filter(b=>b.cat==='exercise'&&b.end).length;
  }
  return count;
}
// 완결된 주(지난주부터 역산, 최대 4주)를 훑어 "연속으로 주3회 이상 채운 주가 몇 주째인지" 계산.
// 한 주라도 3회 미만이면 그 지점에서 스트릭 종료. 그 주에 오프 기간이 하루라도 끼면 그 지점에서 스트릭 종료(습관 연속일과 같은 규칙).
function _exerciseWeekStreak(){
  const now=new Date();
  let streak=0;
  for(let i=1;i<=4;i++){
    const wkDate=new Date(now);wkDate.setDate(now.getDate()-7*i);
    const wk=weekKey(wkDate);
    const wkStart=parseDk(wk.replace('week:',''));
    let hasVacationDay=false;
    for(let d=0;d<7;d++){const dd=new Date(wkStart);dd.setDate(wkStart.getDate()+d);if(isVacationDate(dd)){hasVacationDay=true;break;}}
    if(hasVacationDay)break; // 오프가 낀 주에서 연속 종료 — 습관 연속일(getHabitStreak)과 같은 규칙
    if(_countExerciseInWeek(wk)>=3)streak++;
    else break;
  }
  return streak;
}
function _buildExerciseStatMessage(){
  const mk=monthKey(new Date());
  const monthCount=_countExerciseInMonth(mk);
  const thisWeekCount=_countExerciseInWeek(weekKey(new Date()));
  const streak=_exerciseWeekStreak();
  let body=`이번달 ${monthCount}번째 운동이에요.`;
  if(thisWeekCount>=3){
    body+=streak>0?` 이번주도 목표 달성! ${streak+1}주 연속이에요.`:' 이번주 목표 달성이에요!';
  }else if(streak>0){
    body+=` 이번주 ${thisWeekCount}번째, 벌써 ${streak}주째 꾸준히 이어가고 있어요.`;
  }
  return {title:'운동 완료 🏃',body};
}
async function scheduleExerciseStatAlert(blockCid){
  if(!blockCid)return;
  const settings=await getUserSettings();
  if(settings&&settings.exercise_stat_enabled===false)return; // 개별 온오프에서 꺼둔 경우 예약 자체를 생략
  const {title,body}=_buildExerciseStatMessage();
  const alertAt=new Date(Date.now()+10*60*1000); // 종료 10분 후
  scheduleAlertAt('exercise_stat',blockCid,alertAt,title,body);
}
// 리듬바 × — 지운 뒤 5초 동안 되돌리기 토스트(실수로 누른 경우 대비). 되돌리면 같은 cid로 같은 자리에 다시 넣음
// (서버에서 이미 지워졌어도 다음 업로드 때 같은 막대로 다시 만들어짐 — 메모 되돌리기와 같은 방식)
function deleteRhythmBlock(idx){
  const dk=_rhythmDk,blocks=getRhythmBlocks(dk);
  const b=blocks[idx];if(!b)return;
  addDelPending('rblocks',dk,b.cid);
  blocks.splice(idx,1);
  saveRhythmBlocks(dk,blocks);
  reconcileStopwatchesWithBlocks(); // 돌고 있던 감상 막대를 지웠으면 스톱워치도 끔(되돌리면 다시 이어짐)
  refreshRhythmTrack();
  const cat=RHYTHM_CATS[b.cat],what=[cat?cat.label:'막대',b.start&&b.end?b.start+'–'+b.end:b.start].filter(Boolean).join(' ');
  showUndoAction(`'${escapeHtml(what)}' 막대를 지웠어요`,()=>{
    removeDelPending('rblocks',dk,b.cid);
    const cur=getRhythmBlocks(dk);
    if(!cur.some(x=>x.cid===b.cid)){cur.splice(Math.min(idx,cur.length),0,b);saveRhythmBlocks(dk,cur);reconcileStopwatchesWithBlocks();}
    if(_rhythmDk===dk)refreshRhythmTrack();
  });
}

// ══════════════════════════════════════════════════════════
// ██ 공용 유틸 (1/3 — 나머지는 CONSTANTS~SUPABASE SYNC 부근, 별점위젯헬퍼 부근) ██
// ══════════════════════════════════════════════════════════
// ── 리듬 카테고리별 시간 집계 유틸 (월간/주간 등 여러 리포트에서 공용으로 사용)
function getDayCategoryDurations(dk){
  const sleep=getSleep(dk)||{},meals=getMeals(dk)||{},manual=getRhythmBlocks(dk);
  const dur={};
  const add=function(label,min){if(min>0)dur[label]=(dur[label]||0)+min;};
  const wakeMin=toMin(sleep.wake),sleepMin=toMin(sleep.sleep);
  // 수면은 '잠든 시각~기상 시각' 전체를 기상한 날에 집계(7단계 P3-9, 11/26 통일). 예전엔 자정 전에 잠든 날만
  // 자정 이후분(기상 시각)만 세어, 23시에 잔 날과 1시에 잔 날의 기준이 달랐음(자정 전 몫은 어느 날에도 안 잡힘).
  if(wakeMin!=null&&sleepMin!=null){add('수면',sleepMin<=wakeMin?wakeMin-sleepMin:1440-sleepMin+wakeMin);}
  else if(wakeMin!=null){add('수면',wakeMin);} // 잠든 시각 기록이 없으면 예전처럼 자정 이후분만
  // 기상을 아직 안 누른 경우(sleepMin만 있고 wakeMin 없음)는 진행중이라 누계에서 제외
  MEAL_KEYS.forEach(function(k){if(meals[k+'_time'])add('식사',MEAL_BLOCK_MIN);});
  manual.forEach(function(b){
    if(!b.end)return; // 진행중 블록은 누계에서 제외
    const cat=RHYTHM_CATS[b.cat];if(!cat)return;
    const s=toMin(b.start),e=toMin(b.end);
    if(s==null||e==null)return;
    add(cat.label,e>s?e-s:(1440-s+e)); // 자정을 넘기는 경우도 전체 길이로 집계
  });
  return dur;
}
// startDate부터 days일 동안의 카테고리(라벨)별 누적시간+발생일수 — 최근 7일 요약(computeWeeklyRhythmDur), 주간 리포트(이번주/지난주 비교),
// 다음주 제안이 공용으로 사용.
function sumCategoryDurations(startDate,days){
  const dur={},dayCount={};
  const actLabels=rhythmActivityLabels();
  let activeDays=0; // 활동 리듬(수면·식사 제외)이 한 건이라도 잡힌 날 수 — 오프 날은 아래서 건너뛰므로 자동으로 빠짐
  for(let i=0;i<days;i++){
    const d=new Date(startDate);d.setDate(startDate.getDate()+i);
    if(isVacationDate(d))continue; // 오프 기간은 리듬 집계(주간/월간 바)에서 제외 — buildMonthlyRhythmBar·computeWeeklyRhythmDur 공통 반영
    const dd=getDayCategoryDurations(dateKey(d));
    let hasActivity=false;
    Object.keys(dd).forEach(function(k){
      dur[k]=(dur[k]||0)+dd[k];
      if(dd[k]>0){
        dayCount[k]=(dayCount[k]||0)+1;
        if(actLabels.indexOf(k)>=0)hasActivity=true;
      }
    });
    if(hasActivity)activeDays++;
  }
  return {dur,dayCount,activeDays};
}
function fmtDur(min){
  const h=Math.floor(min/60),m=Math.round(min%60);
  if(h>0&&m>0)return h+'시간 '+m+'분';
  if(h>0)return h+'시간';
  return m+'분';
}
function durSummaryLine(dur){
  const keys=Object.keys(dur);
  if(!keys.length)return '';
  return keys.map(function(k){return k+' '+fmtDur(dur[k]);}).join(' · ');
}
function buildMonthlyRhythmBar(dur,dim,dayCount){
  // 막대는 활동 카테고리끼리만 비교 (수면은 이미 상단 통계에 평균값으로 따로 표시됨, 식사는 시간 기록 단위가 아니라 비교 의미가 적음)
  const order=rhythmActivityLabels();
  const colorMap={};
  Object.keys(RHYTHM_CATS).forEach(function(k){colorMap[RHYTHM_CATS[k].label]=getRhythmColor(k);});
  const total=order.reduce(function(s,k){return s+(dur[k]||0);},0);
  if(!total)return '';
  let barHtml='<div class="mr-rhythm-bar">';
  order.forEach(function(k){
    const v=dur[k]||0;if(v<=0)return;
    const pct=v/total*100;
    barHtml+='<div class="mr-rhythm-seg" style="width:'+pct+'%;background:'+colorMap[k]+';" title="'+k+' '+fmtDur(v)+'"></div>';
  });
  barHtml+='</div>';
  const listItems=order.filter(function(k){return (dur[k]||0)>0;})
    .sort(function(a,b){return dur[b]-dur[a];}); // 누계 많은 순 정렬
  const listHtml=listItems.length?'<div class="mr-rhythm-list">'+listItems.map(function(k){
    const v=dur[k],days=(dayCount&&dayCount[k])||1,avg=v/days;
    return '<div class="mr-rhythm-item"><span class="dot" style="background:'+colorMap[k]+';"></span><span class="lbl">'+k+'</span><span class="val">누계 '+fmtDur(v)+' · 일평균 '+fmtDur(avg)+'</span></div>';
  }).join('')+'</div>':'<div style="font-size:var(--dow-label-size);color:var(--tm);text-align:center;padding:4px 0;">기록된 리듬 항목이 없어요</div>';
  return barHtml+listHtml;
}
// 과거 날짜 리듬 열람·수정 — 오늘 기준 7일 전까지 이동할 수 있는지. 서버에서 그날 기록을 받아 한 번 맞춘 뒤 같은 트랙을 그 날짜로 다시 그림.
const RHYTHM_PAST_DAYS=7;
function _rhythmOldestDk(){return dateKey(new Date(parseDk(dateKey(getLogicalDate())).getTime()-RHYTHM_PAST_DAYS*86400000));}
async function openRhythmDay(dk){
  if(dk>dateKey(getLogicalDate())||dk<_rhythmOldestDk())return;
  _rhythmFormOpen=false;_resetRhythmForm();
  try{await Promise.all([syncRhythmBlocksDown(dk),syncSleepDown(dk),syncMealsDown(dk)]);}catch(e){}
  reconcileAfterRhythmSync();
  if(!_rhythmTrackEl)return;
  const old=_rhythmTrackEl,fresh=buildDailyRhythmTrack(dk);
  if(old.parentNode)old.replaceWith(fresh);
}
function buildDailyRhythmTrackFresh(dk){
  // 새로 화면에 들어올 때마다 입력폼은 항상 닫힌 상태로 시작 (열린 채로 남아있던 버그 수정)
  _rhythmFormOpen=false;_resetRhythmForm();
  return buildDailyRhythmTrack(dk);
}
// ── 리듬 구간(수면/식사/수기블록) 공통 계산 — 세로트랙/가로바/흐름목록 3곳에서 각자 재구현되던
// "자정 넘김 판단 + 수면·식사·수기블록을 구간으로 변환" 로직을 하나로 통일.
// 반환하는 각 구간: {start,end,color,label,time,ongoing,manualIdx,sortKey,ref} — end/ongoing 등은
// 그날(dk) 자체 기준(전날에서 이어지는 조각이나 다음날로 넘어가는 조각은 포함하지 않음. 그건 호출부가
// 필요시 prevDk/nextDk를 별도로 한번 더 호출해 직접 이어붙임).
function computeRhythmBlocksRaw(dk){
  const sleep=getSleep(dk)||{};
  const meals=getMeals(dk)||{};
  const manual=getRhythmBlocks(dk);
  const blocks=[];
  const wakeMin=toMin(sleep.wake),sleepMin=toMin(sleep.sleep);
  if(wakeMin!=null&&sleepMin!=null&&sleepMin<=wakeMin){
    blocks.push({start:sleepMin,end:wakeMin,color:getRhythmColor('_sleep'),label:'수면',time:sleep.sleep+' – '+sleep.wake,kind:'sleep'});
  }else{
    if(wakeMin!=null)blocks.push({start:0,end:wakeMin,color:getRhythmColor('_sleep'),label:'수면',time:'00:00 – '+sleep.wake,kind:'sleep'});
    if(sleepMin!=null&&wakeMin==null){
      blocks.push({start:sleepMin,end:null,color:getRhythmColor('_sleep'),label:'수면',time:sleep.sleep+' – 기상 전',ongoing:true,kind:'sleep'});
    }
  }
  MEAL_KEYS.forEach(function(k){
    const t=meals[k+'_time'];
    if(!t)return;
    const start=toMin(t);
    blocks.push({start:start,end:Math.min(start+MEAL_BLOCK_MIN,1440),color:getRhythmColor('_meal'),label:meals[k]||MEAL_LABELS[k],time:t,icon:true,kind:'meal'});
  });
  // 자정 넘어 새로 등록된 블록(예: 00:30 시작)을 그날 이른 새벽 활동과 구분하기 위한 기준시각.
  // 그날 이미 등록된 수기 블록들 중 가장 늦은 시각(끝났으면 end, 진행중이면 start)을 구해두고,
  // 이보다 훨씬 이른 새벽 시각(DAWN_CUTOFF_MIN, 04시 이전)에 시작하는 블록이 새로 추가되면
  // "자정을 넘겨 시작한 것"으로 보고 정렬 순서(sortKey)만 +1440분(다음날 취급) 적용.
  let latestManualMin=-1;
  manual.forEach(function(b){
    const s=toMin(b.start);if(s==null)return;
    const e=b.end?toMin(b.end):s;
    const ref=(e!=null&&e>s)?e:s;
    if(ref>latestManualMin)latestManualMin=ref;
  });
  manual.forEach(function(b,idx){
    const cat=RHYTHM_CATS[b.cat];if(!cat)return;
    const sMin=toMin(b.start);if(sMin==null)return;
    let eMin=b.end?toMin(b.end):null;
    const isLateNightNew=sMin<DAWN_CUTOFF_MIN&&latestManualMin>=DAWN_CUTOFF_MIN&&sMin<latestManualMin;
    let sortKey=sMin;
    if(isLateNightNew)sortKey+=1440;
    blocks.push({start:sMin,end:eMin,sortKey:sortKey,color:getRhythmColor(b.cat),label:b.text||cat.label,time:b.start+' – '+(b.end||'진행중'),manualIdx:idx,ongoing:!b.end,kind:'manual'});
  });
  return blocks;
}
function buildDailyRhythmTrack(dk){
  _rhythmDk=dk;
  const outer=document.createElement('div');
  const d=parseDk(dk);
  const todayDk=dateKey(getLogicalDate());
  const isToday=dk===todayDk;
  const oldestDk=_rhythmOldestDk();
  const dateRow=document.createElement('div');dateRow.className='rhythm-track-datelabel';
  const navBtn=function(delta,icon,off){return '<button type="button" class="rhythm-day-nav" '+(off?'disabled ':'')+'onclick="openRhythmDay(\''+dateKey(new Date(parseDk(dk).getTime()+delta*86400000))+'\')" aria-label="'+(delta<0?'전날':'다음날')+'"><i class="ti '+icon+'" aria-hidden="true"></i></button>';};
  dateRow.innerHTML='<span class="rhythm-day-title">'+navBtn(-1,'ti-chevron-left',dk<=oldestDk)+(d.getMonth()+1)+'월 '+d.getDate()+'일 '+DAYS[d.getDay()]+'요일'+navBtn(1,'ti-chevron-right',isToday)+'</span><span class="w">'+(isToday?'오늘':'')+'</span>';
  outer.appendChild(dateRow);
  const wrap=document.createElement('div');wrap.className='rhythm-track';
  const TOTAL_H=480; // 320→480으로 확대 — 시트 세로 공간을 넉넉히 써서 짧은 블록끼리 겹쳐 보이는 문제 완화
  // 0~8시(자는 시간)는 절반 크기로 압축하고, 줄어든 만큼을 나머지 8~24시 구간에 균일하게 더해줌
  const NIGHT_END=480; // 8시(분)
  const H1=TOTAL_H/8; // 0~8시 구간이 차지하는 높이 (원래 1/4 → 절반인 1/8로)
  const H2=TOTAL_H-H1; // 8~24시 구간이 차지하는 높이
  // 자정 넘겨 새로 시작한 블록(sortKey로 +1440 처리된 것)은 24시 지점을 그대로 고정한 채
  // 그 아래로 이어붙여서 그린다. EXTRA_RATE는 0~8시 구간과 동일한 압축비를 사용.
  const EXTRA_RATE=H1/NIGHT_END;
  const toY=function(min){
    if(min>1440){
      return Math.round(H1+H2+(min-1440)*EXTRA_RATE);
    }
    const m=Math.min(min,1440);
    if(m<=NIGHT_END)return Math.round(m/NIGHT_END*H1);
    return Math.round(H1+(m-NIGHT_END)/(1440-NIGHT_END)*H2);
  };

  // 시간 눈금 — 0~8시 압축구간은 눈금을 생략(그 구간엔 보통 수면만 있어 8시부터 표기해도 충분)하고 8시부터 2시간 간격으로.
  // 24시 이후로 넘어가는 블록은 실제 끝시각까지 그대로 이어서 그리되(강제절단 없음),
  // 새벽 구간 자체엔 숫자 눈금을 따로 두지 않기로 함 — 24시까지만 표기하고 그 아래는 눈금 없이 이어짐.
  let html='';
  [8,10,12,14,16,18,20,22,24].forEach(function(h){
    const y=toY(h*60);
    const label=String(h).padStart(2,'0');
    html+='<div class="rt-gridline" style="top:'+y+'px;"></div><div class="rt-hourlabel" data-h="'+h+'" style="top:'+y+'px;">'+label+'</div>';
  });

  // 블록 통합 목록: 수면(자동) + 식사(자동,30분) + 수기 블록 — 공통 함수 computeRhythmBlocksRaw로 통일.
  // 자정을 넘겨 끝나는 활동(예: 23:00~02:00)은 24시에서 잘라내지 않고 실제 종료시각까지
  // 그대로 이어서 그림(끝시각을 1440+분의 절대좌표로 확장) — 아카이브앱(renderTimelineTrack)과 동일 원칙.
  // 자정 넘김 판정은 eMin<start일 때만 — 시작~종료가 같은 분(1분 미만 스톱워치처럼 초 단위 차이만 있는 경우)이면
  // +1440을 적용하지 않고 최소 1분 길이로만 보정(안 그러면 블록이 거의 24시간 길이로 부풀려 그려짐).
  let blocks=computeRhythmBlocksRaw(dk).map(function(bk){
    let eMin=bk.end;
    if(eMin!=null){
      if(eMin<bk.start)eMin+=1440;
      else if(eMin===bk.start)eMin=bk.start+1; // 1분 미만 사용 등 시작=끝(분 단위)인 경우 최소 폭 보정
    }
    return Object.assign({},bk,{end:eMin});
  });
  blocks.sort(function(a,b){
    const ka=a.sortKey!=null?a.sortKey:a.start;
    const kb=b.sortKey!=null?b.sortKey:b.start;
    return ka-kb;
  });

  // 짧은 블록(끼어든 활동)이 긴 블록(외출/업무) 위로 보이도록 지속시간 내림차순 정렬 — 렌더 순서(z-index)에 그대로 반영.
  const blocksSorted=blocks.slice().sort(function(a,b){
    const durA=(a.end!=null&&a.start!=null)?a.end-a.start:1440;
    const durB=(b.end!=null&&b.start!=null)?b.end-b.start:1440;
    return durB-durA; // 긴 것 먼저 → 낮은 z-index → 뒤로, 짧은 것 나중 → 높은 z-index → 앞으로
  });
  let maxBottom=TOTAL_H;
  // 2026-12-28 시안: 식사는 오른쪽 레일(칩)로 빼서 활동 막대를 덮지 않게 — 식사와 시간이 겹치는 활동만 레일 폭만큼 비켜 줌.
  const mealSpans=blocks.filter(function(b){return b.kind==='meal';}).map(function(b){return [b.start-5,(b.end!=null?b.end:b.start+30)+5];});
  const overlapsMeal=function(s,e){return mealSpans.some(function(m){return s<m[1]&&e>m[0];});};
  blocksSorted.forEach(function(bk,bi){
    const offset=(bk.sortKey!=null)?(bk.sortKey-bk.start):0; // 자정 넘김 보정값(+1440 또는 0)
    const by=toY(bk.start+offset);
    const stubEnd=bk.end!=null?bk.end:(isToday?(function(){const n=new Date();return n.getHours()*60+n.getMinutes();})():Math.min(bk.start+20,1440));
    const bh=Math.max(toY(stubEnd+offset)-by,16); // 라벨 텍스트가 최소한은 들어갈 높이 확보
    if(by+bh>maxBottom)maxBottom=by+bh;
    // 텍스트 정렬 규칙 — 총 소요시간(진행중이면 현재까지 경과시간) 60분 이하는 중앙정렬(짧은
    // 블록에서 텍스트가 상/하단에 쏠려 보이는 문제 방지 목적, 기존과 동일), 61분 이상은 상단정렬로 전환.
    // 긴 블록일수록 텍스트가 블록 중앙(화면 스크롤상 한참 아래)에 있으면 블록 시작 지점과 눈에 안 들어와
    // 매칭이 어려웠던 문제와, 점심식사처럼 짧은 블록이 긴 블록 한가운데 걸치는 문제를 함께 해결.
    const durMin=stubEnd-bk.start;
    if(bk.kind==='meal'){
      html+=mealChipHtml(bk.label,minToHHMM(bk.start),'','top:'+by+'px;z-index:'+(60+bi)+';');
      return;
    }
    const alignCls=durMin>60?' rt-fill-top':'';
    const shortCls=bh<22?' rt-fill-short':''; // 한 줄이 안 들어가는 짧은 막대 — 작은 글씨, 시간 숨김
    const railCls=bk.kind==='manual'&&overlapsMeal(bk.start,stubEnd)?' rt-fill-rail':'';
    html+='<div class="rt-fill'+alignCls+shortCls+railCls+(bk.ongoing?' ongoing':'')+'" style="top:'+by+'px;height:'+bh+'px;background-color:'+bk.color+';z-index:'+(10+bi)+';">';
    if(!bk.noLabel){
      const iconHtml=bk.icon?'<i class="ti ti-tools-kitchen-3" aria-hidden="true"></i>':'';
      html+='<span class="rt-fill-label">'+iconHtml+escapeHtml(bk.label)+'</span>';
      const timeRangeHtml=(!shortCls&&!bk.ongoing&&bk.start!=null&&bk.end!=null)?'<span class="rt-fill-time">'+minToHHMM(bk.start)+'-'+minToHHMM(bk.end)+'</span>':'';
      if(timeRangeHtml)html+=timeRangeHtml;
      const delBtn=bk.manualIdx!=null?'<span class="rt-del" onclick="event.stopPropagation();deleteRhythmBlock('+bk.manualIdx+')"><i class="ti ti-x ico-sz-13" aria-hidden="true"></i></span>':'';
      const editBtn=bk.manualIdx!=null?'<span class="rt-edit" onclick="event.stopPropagation();openRhythmEditForm('+bk.manualIdx+')"><i class="ti ti-pencil ico-sz-13" aria-hidden="true"></i></span>':'';
      const finishBtn=(bk.ongoing&&bk.manualIdx!=null)?'<span class="rt-finish" onclick="event.stopPropagation();finishRhythmBlock('+bk.manualIdx+')"><i class="ti ti-player-stop ico-sz-13" aria-hidden="true"></i></span>':'';
      const actions=(finishBtn||editBtn||delBtn)?'<span class="rt-fill-actions">'+finishBtn+editBtn+delBtn+'</span>':'';
      if(actions)html+=actions;
    }
    html+='</div>';
  });

  // 현재시각 — 선+원 마커만(텍스트 라벨 없이 양옆 시간눈금으로 직관적으로 파악)
  if(isToday){
    const nowMin=new Date().getHours()*60+new Date().getMinutes();
    const nowY=toY(nowMin);
    html+='<div class="rt-now-line" style="top:'+nowY+'px;"></div><div class="rt-now-dot" style="top:'+nowY+'px;"></div>';
    if(nowY>maxBottom)maxBottom=nowY;
  }

  const trackHeight=Math.max(TOTAL_H+10,maxBottom+10);
  wrap.style.height=trackHeight+'px';
  wrap.innerHTML=blocks.length?html:'';
  if(!blocks.length){
    wrap.innerHTML='<div style="font-size:var(--dow-label-size);color:var(--tm);text-align:center;padding:24px 0;">오늘 기록된 수면·식사·블록이 없어요</div>';
  }
  outer.appendChild(wrap);
  outer.appendChild(buildRhythmFormEl(false));
  _rhythmTrackEl=outer;
  return outer;
}
// 오늘의 리듬 기록 시트 — 홈 하단 무지개 배너(아침·저녁·새벽)와 오후 독의 ＋ 버튼이 같은 시트를 연다.
function openTodayRhythmSheet(){
  const dk=dateKey(getLogicalDate());
  openHomeDetailSheet('오늘의 리듬 기록',function(){return buildDailyRhythmTrackFresh(dk);});
}
// "오늘의 리듬 기록" 무지개 배너 — 아침·저녁·새벽 홈 맨 아래에 공통으로 붙음(오후 홈은 독의 ＋가 대신하므로 없음).
function makeTodayRhythmBanner(){
  const b=document.createElement('div');b.className='report-banner rhythm-soft';
  b.innerHTML='<div class="report-banner-inner"><div class="report-banner-line" style="font-size:12.5px;"><i class="ti ti-rainbow ico-inline-13" aria-hidden="true"></i>오늘의 리듬 기록</div><div class="report-banner-arrow"><i class="ti ti-chevron-up ico-sz-15" aria-hidden="true"></i></div></div>';
  b.addEventListener('click',openTodayRhythmSheet);
  return b;
}
function openHomeDetailSheet(title,builderFn){
  const titleEl=document.getElementById('home-detail-sheet-title');
  if(titleEl)titleEl.textContent=title;
  const body=document.getElementById('home-detail-sheet-body');
  if(!body)return;
  body.innerHTML='<div style="font-size:var(--dow-label-size);color:var(--tm);padding:24px 0;text-align:center;">불러오는 중...</div>';
  openSheet('home-detail-sheet');
  const result=builderFn();
  if(result&&typeof result.then==='function'){
    result.then(function(el){body.innerHTML='';body.appendChild(el);})
      .catch(function(){body.innerHTML='<div style="font-size:var(--dow-label-size);color:var(--tm);padding:24px 0;text-align:center;">불러올 수 없어요</div>';});
  }else{
    body.innerHTML='';body.appendChild(result);
  }
}
// ══════════════════════════════════════════════════════════
// ██ HOME (1/1) ██
// ══════════════════════════════════════════════════════════
// ══ HOME ══

// localStorage 브리핑 캐시 헬퍼
function _bcGet(subSec){
  try{
    const key='iikoto_briefing_'+dateKey(getLogicalDate())+'_'+subSec;
    const v=localStorage.getItem(key);
    return v?JSON.parse(v):null;
  }catch(e){return null;}
}
function _bcSet(subSec,val){
  try{
    const key='iikoto_briefing_'+dateKey(getLogicalDate())+'_'+subSec;
    localStorage.setItem(key,JSON.stringify(val));
  }catch(e){}
}
// 오늘 이전 브리핑 캐시 자동 삭제 (자정~새벽엔 논리적 날짜=전날이라 그 캐시는 보존됨)
(function(){
  try{
    const today=dateKey(getLogicalDate());
    Object.keys(localStorage).forEach(k=>{
      if(k.startsWith('iikoto_briefing_')&&!k.includes(today))localStorage.removeItem(k);
    });
  }catch(e){}
})();

// 인사말 캐시(현재 슬롯 하나만 메모리에 보관, 같은 날 다른 슬롯은 localStorage 브리핑 캐시에서 복원).
// 시작 시점에 미리 채우지 않고 조회할 때 읽는 방식 — 파일 위쪽에서 실행되는 초기화 코드가 아래쪽 상수(생일 등)에 기대지 않게 하기 위함.
let _greetingCache=null;
function _greetingFromCache(key){
  if(_greetingCache&&_greetingCache.subSection===key)return _greetingCache;
  const c=_bcGet(key+'_greeting');
  if(c&&c.subSection===key&&c.text){_greetingCache=c;return c;}
  return null;
}
// 인사말 캐시 키 — renderHome(즉시 표시)과 인사 생성(loadHomeGreeting)이 같은 키를 쓰도록 한 곳에서 계산.
// 평소엔 7분류(슬롯), 생일 당일은 'bday_'+section(평소·오프 캐시와 섞이지 않게), 오프 기간엔 4분류(section)로 축소해 호출 횟수를 줄임.
function _greetingCacheKey(section){
  if(isTodayBirthday())return 'bday_'+section;
  const dk=dateKey(section==='dawn'?getLogicalDate():new Date()); // 새벽엔 방금 지나간 논리적 하루 기준
  return getActiveMultiDayEvents(dk).some(ev=>ev.isVacation)?section:getHomeTimeSlot();
}

// ── 홈탭 전용 시간대 판정 (단일 소스) ──
// 물리적 하루를 7구간으로: 아침1(기상~9시)→아침2(~12)→오후1(~16)→오후2(~19)→저녁1(~22)→저녁2(~24)→새벽(자정~기상, 마지막 구간).
// "잠들고 일어나야 하루가 시작된다"는 생활 개념과 맞춰, 새벽(dawn)이 하루의 끝에 오도록 배치.
// 이 값은 홈탭이 그때그때 어떤 카드/배너를 보여줄지 정하는 화면 판정 전용이며,
// 기록이 어느 날짜에 소속되는지는 별개 개념(DAWN_CUTOFF_MIN/getLogicalDate, 아래쪽 데이터 유틸 섹션 참고).
// getSection은 이 함수에서 파생되므로 어긋날 수 없고, 오후 '오늘의 흐름' 시간 범위(AFTERNOON_TL_*)도 아래 경계표에서 가져온다.
// 경계표 — [슬롯, 이 시각(시) 미만까지]. 새벽은 0~4시, 마지막 슬롯(night_2)은 24시까지.
const HOME_SLOT_BOUNDS=[['dawn',4],['morning_1',9],['morning_2',12],['afternoon_1',16],['afternoon_2',19],['night_1',22],['night_2',24]];
function _homeSlotStartHour(slot){ // 슬롯이 시작하는 시(경계표에서 바로 앞 슬롯의 끝)
  const i=HOME_SLOT_BOUNDS.findIndex(b=>b[0]===slot);
  return i>0?HOME_SLOT_BOUNDS[i-1][1]:0;
}
function getHomeTimeSlot(){
  const h=new Date().getHours();
  for(const [slot,end] of HOME_SLOT_BOUNDS)if(h<end)return slot;
  return 'night_2';
}


// ── HOME ACTION FUNCTIONS

// ─ Claude API 유틸
function getClaudeKey(){return S.get('claude_api_key')||'';}
// 설정에서 사용자가 직접 입력한 개인정보(성향, 상황 등) — 모든 AI 생성 프롬프트에 공통으로 참고시킴.
// 빈 값이면 빈 문자열 반환(dataContext 배열에서.filter(Boolean)으로 자연히 제외됨).
function getUserProfileContext(){
  const p=(S.get('user_profile')||'').trim();
  return p?`사용자에 대한 참고 정보(직접 입력함): ${p}`:'';
}
let _lastAiError=''; // 마지막 Claude 호출 실패 사유(성공하면 비움) — 리포트가 기록 요약만 나올 때 원인을 화면에 보여주기 위함
async function callClaude(systemPrompt, messages, maxTokens){
  const key=getClaudeKey();
  if(!key){_lastAiError='API 키 없음';return null;}
  try{
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),30000);
    const res=await fetch('https://api.anthropic.com/v1/messages',{
      method:'POST',
      signal:controller.signal,
      headers:{'Content-Type':'application/json','x-api-key':key,'anthropic-version':'2023-06-01','anthropic-dangerous-direct-browser-access':'true'},
      body:JSON.stringify({model:'claude-haiku-4-5',max_tokens:maxTokens||600,system:systemPrompt,messages})
    });
    clearTimeout(timer);
    if(!res.ok){const err=await res.json().catch(()=>({error:{message:res.status}}));console.error('Claude API err:',err);_lastAiError=String(err.error?.message||res.status);return '__ERR__'+(err.error?.message||res.status);}
    const data=await res.json();
    _lastAiError='';
    return data.content&&data.content[0]&&data.content[0].text||null;
  }catch(e){console.error('Claude fetch err:',e);_lastAiError=(e&&e.name==='AbortError')?'응답 시간 초과':String((e&&e.message)||e);return null;}
}




// ══════════════════════════════════════════════════════════
// ██ 월간탭 (1/3 — 나머지는 API SEARCH, HABIT MONTHLY~MONTHLY STAT BAR 부근) ██
// ══════════════════════════════════════════════════════════
// ── MONTHLY REPORT
let _reportYear=new Date().getFullYear();
let _reportMonth=new Date().getMonth();
function updateReportBannerLabel(){
  const el=document.getElementById('report-banner-month-lbl');if(!el)return;
  el.textContent=(getLogicalDate().getMonth()+1)+'월 리포트'; // 여는 달(openMonthlyReportSheet)과 같게 새벽 4시 기준
}
// ── DIARY MONTH (하루한줄 모아보기)
function updateDiaryBannerLabel(){
  const lblEl=document.getElementById('diary-banner-month-lbl');
  if(!lblEl)return;
  const now=new Date();
  lblEl.textContent=(now.getMonth()+1)+'월의 하루한줄';
}
async function syncOnelineMonthRange(y,mo){
  if(!navigator.onLine)return false;
  const start=`${y}-${pad(mo+1)}-01`;
  const daysInMonth=new Date(y,mo+1,0).getDate();
  const end=`${y}-${pad(mo+1)}-${pad(daysInMonth)}`;
  const rows=await supaFetch(`goal_notes?note_key=gte.oneline:${start}&note_key=lte.oneline:${end}`);
  if(!rows)return false;
  rows.forEach(r=>{
    const dk=r.note_key.replace('oneline:','');
    if(!isGPending(r.note_key)&&typeof r.lines==='string')S.set(S.key('oneline',dk),r.lines);
  });
  return true;
}
async function openDiaryMonthSheet(){
  const el=document.getElementById('diary-month-content');
  if(el){
    const now=new Date();
    el.innerHTML=`<div style="font-family:'Comfortaa',sans-serif;font-weight:700;font-size:17px;color:var(--tp);margin-bottom:2px;">${now.getMonth()+1}월의 하루한줄</div>
      <div style="font-size:var(--dow-label-size);color:var(--tm);margin-bottom:14px;">${now.getFullYear()}.${now.getMonth()+1}</div>
      <div style="font-size:var(--dow-label-size);color:var(--tm);text-align:center;padding:30px 0;">불러오는 중...</div>`;
  }
  openSheet('diary-month-sheet');
  await renderDiaryMonthSheet();
}
async function renderDiaryMonthSheet(){
  const el=document.getElementById('diary-month-content');if(!el)return;
  try{
    const now=new Date();
    const y=now.getFullYear(),mo=now.getMonth(),today=now.getDate();
    const daysInMonth=new Date(y,mo+1,0).getDate();
    await syncOnelineMonthRange(y,mo);
    let rowsHtml='';
    for(let d=1;d<=daysInMonth;d++){
      const dk=`${y}-${pad(mo+1)}-${pad(d)}`;
      const date=new Date(y,mo,d);
      const dow=date.getDay();
      const isHoliday=dow===0||dow===6;
      const isToday=d===today;
      const text=getDailyOneLine(dk).trim();
      rowsHtml+=`<div class="diary-row"${isToday?' id="diary-today-row"':''}>
        <div class="diary-date-chip${isHoliday?' holiday':''}${isToday?' today':''}">${pad(d)}</div>
        <div class="diary-line-text${text?'':' empty'}">${text?escapeHtml(text):'···'}</div>
      </div>`;
    }
    el.innerHTML=`<div style="font-family:'Comfortaa',sans-serif;font-weight:700;font-size:17px;color:var(--tp);margin-bottom:2px;">${mo+1}월의 하루한줄</div>
      <div style="font-size:var(--dow-label-size);color:var(--tm);margin-bottom:14px;">${y}.${mo+1}</div>
      <div id="diary-month-list-scroll" style="max-height:330px;overflow-y:auto;">
        <div class="card" style="padding:2px 14px;">${rowsHtml}</div>
      </div>`;
    const scrollEl=document.getElementById('diary-month-list-scroll');
    const todayEl=document.getElementById('diary-today-row');
    if(scrollEl&&todayEl){
      const top=todayEl.getBoundingClientRect().top-scrollEl.getBoundingClientRect().top+scrollEl.scrollTop;
      scrollEl.scrollTop=top-4;
    }
  }catch(e){
    console.warn('diary month sheet err:',e);
    el.innerHTML=`<div style="font-size:var(--dow-label-size);color:var(--tm);text-align:center;padding:30px 0;">불러오지 못했어요, 다시 시도해주세요</div>`;
  }
}
// 콘텐츠 완결 판정 — 2종. 조회/렌더링용은 콘텐츠 객체를 받고, 등록 모달의 저장 직전 로직처럼
// 아직 객체가 아닌 상태 문자열만 있는 지점은 문자열 버전을 씀.
// 음악은 이 판정 대상이 아님(진행/완결 개념 자체가 없음, 항상 status 없이 등록일만 사용).
// 리듬블록 하나가 특정 콘텐츠(cid+title+cat)의 감상 기록인지 판정하는 공용 헬퍼 — content_cid 매칭 우선,
// content_cid가 없는 과거 블록만 텍스트 매칭("{카테고리} - {title}")으로 폴백.
// getWatchedDaysInMonth/computeWatchSummary 양쪽이 공유.
function _isContentWatchBlock(b,cid,title,cat){
  if(b.cat!=='enjoy')return false;
  if(cid&&b.contentCid)return b.contentCid===cid;
  const catPrefix={drama:'드라마 - ',movie:'영화 - ',book:'독서 - '}[cat];
  return!!(catPrefix&&b.text&&b.text.startsWith(catPrefix)&&b.text.slice(catPrefix.length)===title);
}
// 진행중(watching) 콘텐츠의 세그먼트 렌더링용 — 해당 월(mk) 안에서 리듬 블록에 실제로 잡힌 감상일(day 숫자)만 추출.
function getWatchedDaysInMonth(cid,title,cat,mk){
  const [y,m]=mk.split('-').map(Number);
  const daysInMonth=new Date(y,m,0).getDate();
  const days=[];
  for(let d=1;d<=daysInMonth;d++){
    const dk=`${mk}-${String(d).padStart(2,'0')}`;
    if(getRhythmBlocks(dk).some(b=>_isContentWatchBlock(b,cid,title,cat)))days.push(d);
  }
  return days;
}
// 연속된 날짜(숫자 배열, 오름차순)를 [{from,to}] 구간 배열로 묶음 — 세그먼트 배치의 기본 단위.
function groupConsecutiveDays(days){
  if(!days.length)return[];
  const sorted=[...days].sort((a,b)=>a-b);
  const groups=[{from:sorted[0],to:sorted[0]}];
  for(let i=1;i<sorted.length;i++){
    const g=groups[groups.length-1];
    if(sorted[i]===g.to+1)g.to=sorted[i];
    else groups.push({from:sorted[i],to:sorted[i]});
  }
  return groups;
}
function isContentFinished(c){return c.status==='done'||c.status==='stopped';}
// 완결 확정 시점에 1회 계산하는 감상 요약 — watchedDaysCount(실제 감상일수)/
// watchSpanDays(시작~종료 전체일수)/watchedSeconds(총 감상시간) 3개를 리듬블록에서 스캔해 스냅샷으로 저장.
// 이후 리듬블록이 삭제/수정돼도 이 값은 그대로 유지됨(재계산은 다시 완결 처리할 때만). 음악은 대상 아님(호출부에서 이미 제외).
function computeWatchSummary(cat,cid,title,startDate,endDate){
  if(!startDate)return{};
  const spanEnd=endDate||startDate;
  const spanDays=Math.round((parseDk(spanEnd)-parseDk(startDate))/86400000)+1;
  let seconds=0;const daySet=new Set();
  let d=parseDk(startDate);
  const end=parseDk(spanEnd);
  while(d<=end){
    const dk=dateKey(d);
    getRhythmBlocks(dk).forEach(b=>{
      if(!_isContentWatchBlock(b,cid,title,cat))return;
      daySet.add(dk);
      if(b.start&&b.end){
        const[sh,sm]=b.start.split(':').map(Number),[eh,em]=b.end.split(':').map(Number);
        let sMin=sh*60+sm,eMin=eh*60+em;if(eMin<=sMin)eMin+=1440;
        seconds+=(eMin-sMin)*60;
      }
    });
    d.setDate(d.getDate()+1);
  }
  // 기기에 없는 날짜가 있으면 서버에서 채운 뒤 한 번 더 계산해 저장된 요약을 고침(6-1)
  ensureDaysCached('rblocks',startDate,spanEnd).then(n=>{
    if(!n||!cid)return;
    const again=computeWatchSummaryLocal(cat,cid,title,startDate,endDate);
    const found=_findContentByCidNearMkInRange(cid,_bookScanMonths());
    if(!found)return;
    const it=found.list[found.idx];
    if(it.watchedDaysCount===again.watchedDaysCount&&it.watchedSeconds===again.watchedSeconds)return;
    Object.assign(it,again);saveContents(found.mk,found.list);
  }).catch(()=>{});
  return{watchedDaysCount:daySet.size,watchSpanDays:spanDays,watchedSeconds:seconds};
}
function computeWatchSummaryLocal(cat,cid,title,startDate,endDate){
  const spanEnd=endDate||startDate;
  const spanDays=Math.round((parseDk(spanEnd)-parseDk(startDate))/86400000)+1;
  let seconds=0;const daySet=new Set();
  _dksBetween(startDate,spanEnd).forEach(dk=>{
    getRhythmBlocks(dk).forEach(b=>{
      if(!_isContentWatchBlock(b,cid,title,cat))return;
      daySet.add(dk);
      if(b.start&&b.end){
        const[sh,sm]=b.start.split(':').map(Number),[eh,em]=b.end.split(':').map(Number);
        let sMin=sh*60+sm,eMin=eh*60+em;if(eMin<=sMin)eMin+=1440;
        seconds+=(eMin-sMin)*60;
      }
    });
  });
  return{watchedDaysCount:daySet.size,watchSpanDays:spanDays,watchedSeconds:seconds};
}
function isFinishedStatus(status){return status==='done'||status==='stopped';}
// 콘텐츠가 이번 달(mk)로 이월되는지 판정하는 공통 조건.
// 진행중(watching)이거나, 완료/중단됐어도 종료월이 이번 달 이후면 이월 대상.
// getContentsForReport(리포트)와 renderContentTimeline(콘텐츠 타임라인) 양쪽에서 각자 재구현되던 로직을 통일.
// ── 멈춤 이력(2026-12-04) — 중단했다가 다시 이어 본 콘텐츠의 [{stoppedAt,resumedAt}] (서버 contents.pause_history)
// 멈춘 달: 리포트에 '멈춤 · 재개일'로만 남기고 완료·중단 수량에선 제외 / 멈춘 달과 재개한 달 사이의 달: 목록에서 제외
function _pauseStoppedIn(c,mk){return (c.pauseHistory||[]).find(p=>p&&p.stoppedAt&&p.resumedAt&&p.stoppedAt.slice(0,7)===mk)||null;}
function _inPauseGap(c,mk){return (c.pauseHistory||[]).some(p=>p&&p.stoppedAt&&p.resumedAt&&p.stoppedAt.slice(0,7)<mk&&mk<p.resumedAt.slice(0,7));}
// 중단(stopped)이던 항목이 다시 진행으로 바뀌는 순간 멈춤 이력 한 줄을 추가한 배열을 돌려줌(그 외엔 기존 이력 그대로).
// 등록창 '이어서'·수정창에서 중단 해제·독서 코너 상태 변경 — 세 경로가 모두 이 함수를 씀.
function _pauseHistoryOnResume(old,newStatus){
  const hist=Array.isArray(old&&old.pauseHistory)?old.pauseHistory:null;
  if(!old||old.status!=='stopped'||newStatus!=='watching')return hist;
  return [...(hist||[]),{stoppedAt:old.endDate||old.startDate,resumedAt:dateKey(getLogicalDate())}];
}
// 감상 요약(며칠 중 며칠)의 전체 기간에서 멈춰 있던 날수를 뺌 — 재개 후 완결할 때 쓰임
function _excludePauseDays(fields,hist){
  if(!fields||!fields.watchSpanDays||!Array.isArray(hist)||!hist.length)return fields;
  let gap=0;
  hist.forEach(p=>{if(p&&p.stoppedAt&&p.resumedAt){const d=Math.round((parseDk(p.resumedAt)-parseDk(p.stoppedAt))/86400000)-1;if(d>0)gap+=d;}});
  return {...fields,watchSpanDays:Math.max(fields.watchedDaysCount||1,fields.watchSpanDays-gap)};
}
function isContentCarryOver(c,mk){
  if(c.cat==='music')return false; // 음악은 등록일=완료일 개념이라 이월 대상이 아님(status가 항상 'watching'으로 저장되는 것과 무관하게 항상 false)
  if(_inPauseGap(c,mk))return false; // 멈춰 있던 달엔 이월하지 않음
  if(c.status==='watching')return true;
  if(isContentFinished(c)&&c.endDate&&c.endDate.slice(0,7)>=mk)return true;
  return false;
}
// ── 진행중 콘텐츠 이월 조회(월 경계 처리) ──
// 진행중 콘텐츠는 몇 달이 지나도 계속 노출돼야 한다. "이번 달+전월"만 보면 시작월+2개월부터 사라지므로(예: 8월 시작 → 10월부터 안 보임)
// 전월 전체 + 그 이전 달(최대 CONTENT_CARRY_LOOKBACK_MONTHS개월, 기기에 있는 분)에서 이월되는 항목까지 한 곳에서 모아 모든 조회가 같은 규칙을 쓰게 함.
var CONTENT_CARRY_LOOKBACK_MONTHS=12; // var: 스크립트 로딩 순서와 무관하게 안전(const는 선언 전 호출 시 오류)
// 실제로 거슬러 볼 개월 수 — 기본 12개월이지만, 기기에 더 오래된 콘텐츠 달이 있으면 거기까지(최대 36개월).
// 중단했다가 1년 넘게 지나 '이어서' 등록한 작품(시작월이 오래됨)도 월별 화면·리듬 감상 칩·진행 입력에서 빠지지 않게(2026-12-04).
// 독서 코너(getBooks)는 원래 _bookScanMonths로 기기에 있는 가장 오래된 달까지 보고 있어 같은 기준을 씀.
function _contentLookbackMonths(){return Math.min(36,Math.max(CONTENT_CARRY_LOOKBACK_MONTHS,_bookScanMonths()-1));}
function _contentKey(c){return c.cid||(c.cat+'|'+c.title+'|'+c.startDate);}
// mk 이전 달 n개의 월키(가까운 달부터). 예: ('2026-10',3) → ['2026-09','2026-08','2026-07']
function _monthKeysBack(mk,n){
  const [y,m]=mk.split('-').map(Number);
  return Array.from({length:n},(_,i)=>monthKey(new Date(y,m-2-i,1)));
}
// [{c,mk}] — 전월의 모든 콘텐츠 + 그 이전 달에서 mk로 이월되는 콘텐츠(중복 제거). mk는 해당 콘텐츠가 저장된 월.
function _prevAndCarriedContents(mk){
  const [prevMk,...older]=_monthKeysBack(mk,_contentLookbackMonths()+1);
  const seen=new Set(),out=[];
  const add=(c,m)=>{const k=_contentKey(c);if(seen.has(k))return;seen.add(k);out.push({c,mk:m});};
  getContents(prevMk).forEach(c=>add(c,prevMk));
  older.forEach(m=>getContents(m).forEach(c=>{if(isContentCarryOver(c,mk))add(c,m);}));
  return out;
}
function getPrevContentsWithCarry(mk){return _prevAndCarriedContents(mk).map(x=>x.c);}
// 월별 화면 공용 조회 — mk 달에 저장된 콘텐츠 + 전월 전체 + 그 이전 달에서 이월되는 콘텐츠(중복 제거).
// 콘텐츠는 시작한 달 버킷에 저장되므로, 월 단위로 읽는 화면은 이 함수를 써야 지난달에 시작해 이번 달에 끝난 작품이 빠지지 않음.
function getContentsWithCarry(mk){
  const seen=new Set(),out=[];
  [...getContents(mk),...getPrevContentsWithCarry(mk)].forEach(c=>{
    const k=_contentKey(c);if(seen.has(k))return;seen.add(k);out.push(c);
  });
  return out;
}
// 총평(review) 저장 시점 스탬프 — 논리적 날짜(새벽 4시 기준)와 HH:MM. 오늘탭 메모 배너가 그날 남긴 총평을 가려내는 기준값.
// 콘텐츠 등록/수정창, 진행 완결창, 독서 완독 경로 모두 이 함수 하나를 공유.
function _reviewStampNow(){
  const d=new Date();
  return {dk:dateKey(getLogicalDate()),time:String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0')};
}
function getContentsForReport(mk){
  // 음악: 등록일=완료일로 취급 — 시작월에만 노출/집계, 별도 상태표기 없음
  // 드라마/영화/책: 보는중인 동안은 관련된 모든 달에 노출되지만(상태:보는중), 집계(완료/중단 확정)는 끝난 달에서만 잡힘
  const cur=getContents(mk);
  const prev=getPrevContentsWithCarry(mk);
  const carry=prev.filter(c=>isContentCarryOver(c,mk)).map(c=>({...c,_carried:true}));
  // 멈춤 이력: 멈춰 있던 달은 빼고, 멈춘 달엔 _paused 표시('멈춤 · 재개일') — 완료·중단 수량은 status/endDate 기준이라 자동으로 제외됨
  const all=[...carry,...cur].filter(c=>!_inPauseGap(c,mk)).map(c=>{
    const p=_pauseStoppedIn(c,mk);
    return p&&!(isContentFinished(c)&&c.endDate&&c.endDate.slice(0,7)===mk)?{...c,_paused:p}:c;
  });
  // 콘텐츠 종류(드라마→책→영화→음악)별로 묶은 뒤, 그 안에서는 시작일 오름차순으로 정렬
  const catOrder={drama:0,book:1,movie:2,music:3};
  return all.sort((a,b)=>{
    const co=(catOrder[a.cat]??9)-(catOrder[b.cat]??9);
    if(co!==0)return co;
    return (a.startDate||'').localeCompare(b.startDate||'');
  });
}
// 한 달(y-mo, 1일~lastDay)치 기본 통계(투두/습관/수면/리듬시간)를 계산하는 공용 코어.
// light=true면 이번달 전용 계산(메모/원라인/주간챌린지/콘텐츠/rhythmDayCount)은 건너뛰고
// 전월 비교에 필요한 최소 항목(rhythmDur, todoPct, habitPct, avgSleep)만 반환.
function computeRawStatsForRange(y,mo,lastDay,light){
  const habits=getHabits();
  let memos=0,doneTodos=0,totalTodos=0,hc=0,ht=0,sleepMin=0,sleepCnt=0;
  const allMemoTexts=[];
  const onelineTexts=[];
  const weekSet={};
  const rhythmDur={};
  const rhythmDayCount={};
  for(let d=1;d<=lastDay;d++){
    const dk=`${y}-${pad(mo+1)}-${pad(d)}`;
    const isVac=isVacationDate(dk); // 오프 기간 — 습관/리듬 통계에서만 제외, 메모/투두/수면은 그대로 반영
    if(!light){
      const dayMemos=getMemos(dk);
      memos+=dayMemos.length;
      dayMemos.forEach(m=>{if(m.text)allMemoTexts.push(m.text);});
      const ol=getDailyOneLine(dk);
      if(ol&&ol.trim())onelineTexts.push(`${d}일: ${ol.trim()}`);
    }
    const dayTodos=getTodos(dk).filter(t=>!t.isEvent); // 일정은 완료 체크가 없어 완료율 분모에서 제외
    totalTodos+=dayTodos.length;doneTodos+=dayTodos.filter(t=>t.done).length;
    const sl=getSleep(dk);
    const slm=sleepDurMin(sl);if(slm!=null){sleepMin+=slm;sleepCnt++;}
    const date=new Date(y,mo,d);
    if(!light){const wk=weekKey(date);weekSet[wk]=true;}
    const dow=monIdx(date);
    const checks=getHabitChecks(weekKey(date));
    if(!isVac){
      habits.forEach(h=>{
        if(!_isHabitActiveOn(h,dk))return; // 비활성 기간(시작 전/archive 이후)은 달성률 분모에서 제외
        ht++;if(checks[`${h.id}-${dow}`])hc++;
      });
      const dd=getDayCategoryDurations(dk);
      Object.keys(dd).forEach(function(k){
        rhythmDur[k]=(rhythmDur[k]||0)+dd[k];
        if(!light&&dd[k]>0)rhythmDayCount[k]=(rhythmDayCount[k]||0)+1;
      });
    }
  }
  const habitPct=ht>0?Math.round(hc/ht*100):0;
  const todoPct=totalTodos>0?Math.round(doneTodos/totalTodos*100):0;
  const avgSleep=sleepCnt>0?(sleepMin/sleepCnt/60).toFixed(1):null;
  return {memos,doneTodos,totalTodos,todoPct,habitPct,avgSleep,allMemoTexts,onelineTexts,weekSet,rhythmDur,rhythmDayCount,habits};
}
function computeMonthStats(y,mo,endDay){
  const dim=new Date(y,mo+1,0).getDate();
  const lastDay=endDay?Math.min(endDay,dim):dim;
  const cur=computeRawStatsForRange(y,mo,lastDay,false);
  const {memos,doneTodos,totalTodos,todoPct,habitPct,avgSleep,allMemoTexts,onelineTexts,weekSet,rhythmDur,rhythmDayCount}=cur;
  const weeks=Object.keys(weekSet).sort();
  const wcByWeek=weeks.map(wk=>{
    const items=getWChallenge(wk).filter(c=>c.text&&c.text.trim());
    const wkStart=parseDk(wk.replace('week:',''));
    const wkEnd=new Date(wkStart);wkEnd.setDate(wkStart.getDate()+6);
    const label=`${wkStart.getMonth()+1}.${wkStart.getDate()}–${wkEnd.getMonth()+1}.${wkEnd.getDate()}`;
    const lines=items.map(c=>({text:c.text,pct:Math.round(c.days.filter(Boolean).length/7*100)}));
    const isOngoing=wkEnd>=new Date(new Date().toDateString()); // 그 주의 마지막 날(일요일)이 아직 안 지났으면 진행중
    return {wk,label,lines,isOngoing};
  }).filter(w=>w.lines.length>0);
  const mk=`${y}-${pad(mo+1)}`;
  const contentsList=getContentsForReport(mk);
  const goalLines=getGoal(S.key('mgoal',mk)).filter(l=>l&&l.trim());
  // 전월 같은 일수 구간의 카테고리별 시간 + 투두완료율/습관달성률/평균수면을 가볍게 뽑아 비교
  const prevMonthDate=new Date(y,mo-1,1);
  const py=prevMonthDate.getFullYear(),pmo=prevMonthDate.getMonth();
  const prev=computeRawStatsForRange(py,pmo,lastDay,true);
  const prevDur=prev.rhythmDur;
  const prevHt=lastDay*prev.habits.length;
  const prevTodoPct=prev.totalTodos>0?prev.todoPct:null;
  const prevHabitPct=prevHt>0?prev.habitPct:null;
  const prevAvgSleep=prev.avgSleep;
  // 의미 있는 변화만 텍스트로(투두완료율/습관달성률 10%p 이상, 수면 0.5시간 이상 차이)
  const monthCompareLines=[];
  if(prevTodoPct!=null&&Math.abs(todoPct-prevTodoPct)>=10)monthCompareLines.push(`투두 완료율 전월 ${prevTodoPct}% → 이번달 ${todoPct}%`);
  if(prevHabitPct!=null&&Math.abs(habitPct-prevHabitPct)>=10)monthCompareLines.push(`습관 달성률 전월 ${prevHabitPct}% → 이번달 ${habitPct}%`);
  if(prevAvgSleep!=null&&avgSleep!=null&&Math.abs(parseFloat(avgSleep)-parseFloat(prevAvgSleep))>=0.5)monthCompareLines.push(`평균 수면 전월 ${prevAvgSleep}h → 이번달 ${avgSleep}h`);
  const monthCompareText=monthCompareLines.join(' / ');
  const rhythmCompare=Object.keys(rhythmDur).filter(k=>k!=='수면'&&k!=='식사').map(k=>{
    const thisMin=rhythmDur[k]||0,lastMin=prevDur[k]||0;
    return {label:k,thisMin,lastMin,diff:thisMin-lastMin};
  }).filter(c=>Math.abs(c.diff)>=60).sort((a,b)=>Math.abs(b.diff)-Math.abs(a.diff)).slice(0,2);
  const rhythmCompareText=rhythmCompare.map(c=>{
    const dir=c.diff>0?'늘었어요':'줄었어요';
    const thisH=(c.thisMin/60).toFixed(1).replace(/\.0$/,''),lastH=(c.lastMin/60).toFixed(1).replace(/\.0$/,'');
    return `${c.label} 전월 ${lastH}h → 이번달 ${thisH}h, ${dir}`;
  }).join(' / ');
  const rhythmSummary=Object.keys(rhythmDur).length?durSummaryLine(rhythmDur):'';
  return {memos,doneTodos,totalTodos,todoPct,habitPct,avgSleep,allMemoTexts,onelineTexts,wcByWeek,contentsList,rhythmSummary,rhythmCompareText,monthCompareText,rhythmDur,rhythmDayCount,dim,goalLines};
}
// 콘텐츠 상태(watching/done/stopped)를 한글 라벨로 변환 — 월간 리포트 화면 표시와
// AI 프롬프트 두 곳에서 완전히 동일하게 재구현되던 것을 통일.
function cStatusLabel(c){
  if(c.cat==='music')return '';
  if(c._paused){const r=c._paused.resumedAt;return `멈춤 · ${parseInt(r.slice(5,7),10)}/${parseInt(r.slice(8,10),10)} 재개`;}
  if(c.cat==='book')return c.status==='stopped'?'중단':(c.status==='done'?'완료':'읽는중');
  return c.status==='stopped'?'중단':(c.status==='done'?'완료':'보는중');
}
// ── 콘텐츠 월별 집계 (콘텐츠 허브의 월별 아카이브가 사용하는 데이터 계산 로직) ──
// 원칙: 콘텐츠는 항상 "현재 상태가 속한 딱 한 달"에만 존재.
//  - 완결(done/stopped): 종료월(drama/book/movie는 endDate, music은 startDate — 음악은 등록=감상 시점)에 딱 한 번만.
//  - 진행중(watching): 오늘이 속한 달을 볼 때만 노출(화면이 비어 보이지 않게). 다른 달엔 절대 안 보임.
// 콘텐츠는 시작월(mk)에 저장되므로 대부분 당월 데이터만으로 충분함.
// 예외는 "전월에 시작해 이번 달에 끝난" 이월 콘텐츠뿐 — 전월 데이터에서 그 케이스만 추려서 합침.
// 음악은 등록과 동시에 status='done'으로 저장되므로(confirmContent 참고), endDate는 항상 null.
// 아래 계산에서 endDate||startDate로 자연스럽게 startDate(=감상월)를 종료월로 쓰게 됨 — 별도 분기 불필요.
// 원칙: 콘텐츠 월별 모아보기는 "종료일 기준 취합"이 기본 규칙.
//  - 완결(done/stopped): 종료월(drama/book/movie는 endDate, music은 등록 즉시 done 처리되어 endDate=null→startDate 사용)에 딱 한 번만.
//  - 진행중(watching): 종료되기 전까지는 시작월부터 지금까지 매달 노출(오늘 날짜 여부와 무관 — 타임테이블처럼 흐름을 보여줌).
//    종료되는 순간 이 규칙에서 빠지고 위 완결 규칙으로 넘어가 종료월 한 곳에만 남음.
function isContentEndedInMonth(c,targetMk){
  return (c.endDate||c.startDate||'').slice(0,7)===targetMk;
}
function computeContentMonthlyList(y,mo){
  const targetMk=`${y}-${pad(mo+1)}`;
  const belongsHere=c=>{
    if(_inPauseGap(c,targetMk))return false; // 멈춰 있던 달엔 안 보임
    if(isContentFinished(c))return isContentEndedInMonth(c,targetMk);
    return c.status==='watching';
  };
  return getContents(targetMk).filter(belongsHere).concat(getPrevContentsWithCarry(targetMk).filter(belongsHere));
}
function computeContentMonthlyByCat(y,mo){
  const list=computeContentMonthlyList(y,mo);
  const byCat={drama:[],book:[],movie:[],music:[]};
  list.forEach(c=>{if(byCat[c.cat])byCat[c.cat].push(c);});
  return byCat;
}
const CONTENT_CAT_LABEL={drama:'드라마',book:'책',movie:'영화',music:'음악'};
// 카테고리별 콘텐츠 카드 마크업 — 콘텐츠 허브의 월별 아카이브가 씀(리스트형/그리드형 공통 톤)
// 시작~종료 기간 라벨 — 태블릿 아카이브 앱과 동일 규칙
// 시작/종료가 다르면 범위로, 같으면(음악처럼 하루짜리) 단일 날짜만
function _cmrPeriodLabel(c){
  const s=c.startDate,e=c.endDate;
  if(s&&e&&s!==e)return `${parseInt(s.slice(5,7),10)}.${parseInt(s.slice(8,10),10)}~${parseInt(e.slice(5,7),10)}.${parseInt(e.slice(8,10),10)}`;
  const single=e||s||'';
  return single?`${parseInt(single.slice(5,7),10)}.${parseInt(single.slice(8,10),10)}`:'';
}
// 완결 총평(review)과 감상 중 메모(wcal_note)를 함께 담은 코멘트 본문 — 리스트형/그리드형 detail이 공통으로 씀
// flat=true면 완결 총평 안쪽 박스 스타일을 없앰(그리드형처럼 바깥이 이미 카드 배경일 때 이중 배너 방지)
// showHead=true면 상단에 기간+별점 헤더를 붙임(그리드형 전용 — 리스트형은 줄에 별점이 이미 있어 생략)
function _cmrDetailBodyHtml(c,wcalNotes,flat,showHead){
  const dispDate=_cmrPeriodLabel(c);
  const starsHtml=c.stars>0?`<span class="cmr-detail-stars">${renderStarDisplayHtml(c.stars)}</span>`:'';
  // 시청 시작/정지 — 진행중(watching) 상태의 드라마/영화만, 그리드 상세에서만(showHead 전용). 음악·책은 대상 아님(책은 독서코너 스톱워치가 별도로 있음).
  const canWatch=showHead&&c.status==='watching'&&(c.cat==='drama'||c.cat==='movie');
  const isWatchingNow=canWatch&&_cswRunning&&_cswCid===c.cid;
  const watchBtnHtml=canWatch?`<span class="cwatch-btn${isWatchingNow?' active':''}" onclick="event.stopPropagation();toggleContentStopwatch('${c.cid}')"><i class="ti ${isWatchingNow?'ti-player-stop-filled':'ti-player-play-filled'}" aria-hidden="true"></i>${isWatchingNow?'시청중':'시청 시작'}</span>`:'';
  // 재생 — 음악만, musicUrl이 등록돼 있을 때만(그리드 상세에서만). 날짜/별점 등 다른 정보가 없는 자리라 오른쪽 정렬(music-play-btn 클래스, margin-left:auto).
  const musicPlayBtnHtml=showHead&&c.cat==='music'&&c.musicUrl?`<span class="pl-item-play music-play-btn" style="background:rgba(160,105,180,.18);border:1px solid rgba(160,105,180,.45);" data-url="${safeUrl(c.musicUrl)}" onclick="event.stopPropagation();if(this.dataset.url)window.location.href=this.dataset.url"><i class="ti ti-player-play-filled" style="color:rgba(160,105,180,1);" aria-hidden="true"></i></span>`:'';
  // 음악 메타 — 아티스트명(위) / 앨범명 · 연도(아래) 두 줄로 표기(제목은 위 썸네일 라벨에 이미 있어 중복 생략). 그리드 상세에서만.
  const musicAlbumYearParts=[];
  if(showHead&&c.cat==='music'){
    if(c.album)musicAlbumYearParts.push(escapeHtml(c.album));
    if(c.releaseYear)musicAlbumYearParts.push(c.releaseYear);
  }
  const musicMetaHtml=(showHead&&c.cat==='music'&&(c.author||musicAlbumYearParts.length))?`<div class="cmr-music-meta">${c.author?`<div class="cmr-detail-date">${escapeHtml(c.author)}</div>`:''}${musicAlbumYearParts.length?`<div class="cmr-detail-date" style="opacity:.72;">${musicAlbumYearParts.join(' · ')}</div>`:''}</div>`:'';
  const headHtml=showHead&&(dispDate||starsHtml||watchBtnHtml||musicPlayBtnHtml||musicMetaHtml)?`<div class="cmr-detail-head">${musicMetaHtml||(dispDate?`<span class="cmr-detail-date"><i class="ti ti-calendar" style="font-size:11px;" aria-hidden="true"></i> ${dispDate}</span>`:'<span></span>')}${starsHtml}${watchBtnHtml}${musicPlayBtnHtml}</div>`:'';
  // 진행률 바 — 진행중인 항목에만 필요: 드라마/영화(watching)는 회차/러닝타임 총량 입력된 경우, 책(reading)은 reading_books 연동된 경우. 완결/중단 콘텐츠는 노출 안 함.
  let progressHtml='';
  if(showHead&&(c.cat==='drama'||c.cat==='movie')&&c.status==='watching'&&c.totalUnit){
    const cur=Math.min(c.currentUnit||0,c.totalUnit);
    const pct=Math.round((cur/c.totalUnit)*100);
    const unitLabel=c.cat==='drama'?'화':'분';
    progressHtml=`<div class="cmr-progress-bar" onclick="event.stopPropagation();openContentProgressModal('${c.cid}')">
      <div class="cmr-progress-track"><div class="cmr-progress-fill" style="width:${pct}%;"></div></div>
      <div class="cmr-progress-label">${cur}/${c.totalUnit}${unitLabel}</div>
    </div>`;
  }else if(showHead&&c.cat==='book'&&c.status==='watching'){
    // 통합 이후 책 진행률도 contents 항목 자체(totalUnit/currentUnit/unitLabel)에 있음 — drama/movie와 동일 패턴.
    if(c.unitLabel==='percent'&&c.currentUnit!=null){
      const pct=Math.min(100,Math.round(c.currentUnit||0));
      progressHtml=`<div class="cmr-progress-bar">
        <div class="cmr-progress-track"><div class="cmr-progress-fill" style="width:${pct}%;"></div></div>
        <div class="cmr-progress-label">${pct}%</div>
      </div>`;
    }else if(c.unitLabel==='pages'&&c.totalUnit){
      const cur=Math.min(c.currentUnit||0,c.totalUnit);
      const pct=Math.round((cur/c.totalUnit)*100);
      progressHtml=`<div class="cmr-progress-bar">
        <div class="cmr-progress-track"><div class="cmr-progress-fill" style="width:${pct}%;"></div></div>
        <div class="cmr-progress-label">${cur}/${c.totalUnit}페이지</div>
      </div>`;
    }
  }
  // 감상 요약(완결 확정 시점 스냅샷) — showHead(그리드 상세)에서만, 값 없으면 표시 안 함.
  const watchSummary=showHead?formatWatchSummary(c):null;
  const watchSummaryHtml=watchSummary?`<div class="cmr-watch-summary"><i class="ti ti-clock" aria-hidden="true"></i> ${escapeHtml(watchSummary)}</div>`:'';
  const finalPartHtml=c.review?`<div class="cmr-review-final${flat?' flat':''}"><span class="cmr-review-final-lbl">Comment :</span> ${escapeHtml(c.review)}</div>`:'';
  const notesPartHtml=wcalNotes.length?`<div class="cmr-review-notes${c.review?' with-final':''}">
    <div class="cmr-review-notes-lbl">Timeline</div>
    <div class="cmr-review-notes-tl">
      ${wcalNotes.map(n=>{
        const nDispDate=n.dk?(parseInt(n.dk.slice(5,7),10)+'/'+parseInt(n.dk.slice(8,10),10)):'';
        return `<div class="cmr-review-note-item"><span class="cmr-review-note-date">${nDispDate}</span><span class="cmr-review-note-text">${escapeHtml(n.text||'')}</span></div>`;
      }).join('')}
    </div>
  </div>`:'';
  return headHtml+progressHtml+watchSummaryHtml+finalPartHtml+notesPartHtml;
}
// 카테고리별 리스트형(제목+별점+코멘트 아이콘, 한 줄씩) — 드라마/영화/책의 기본 표시 형태
// 카테고리별 그리드형 — 음악(항상 그리드)과 드라마/영화/책(토글 시 그리드)이 공유하는 렌더러.
const CGRID_COLS=5; // 화면이 좁으면 CSS에서 4열로 줄어듦(auto-fit 미사용, 반응형 필요시 조정)
let _gridActiveCid=null;
function renderMusicGridSection(musicList){
  if(!musicList||!musicList.length)return '';
  return `<div class="mr-sec-title" style="margin-top:14px;"><i class="ti ${CAT_ICON_META.music.icon} ico-12" aria-hidden="true"></i> ${CONTENT_CAT_LABEL.music}</div>
    <div class="cgrid-grid" id="content-grid-inner-music">${_cgridRowsHtml(musicList,'music')}</div>`;
}
function _cgridRowsHtml(list,cat){
  let html='';
  for(let i=0;i<list.length;i+=CGRID_COLS){
    const row=list.slice(i,i+CGRID_COLS);
    html+=row.map(c=>_cgridItemHtml(c,cat)).join('');
    const activeInRow=row.find(c=>(c.cid||('t'+(c.created||0)))===_gridActiveCid);
    html+=`<div class="cgrid-detail-row-wrap${activeInRow?' on':''}">${activeInRow?_cgridDetailHtml(activeInRow):''}</div>`;
  }
  return html;
}
function _cgridItemHtml(c,cat){
  const meta=CAT_ICON_META[cat];
  const id=c.cid||('t'+(c.created||0));
  const thumb=c.poster?`<img class="cgrid-thumb" src="${safeUrl(c.poster)}" />`:`<div class="cgrid-thumb-fallback" style="background:${meta.color};"><i class="ti ${meta.icon}" aria-hidden="true"></i></div>`;
  const statusDot=cat!=='music'&&c.status==='watching'?'<span class="cgrid-status-dot">진행중</span>':'';
  const icons=[];
  if(c.stars>0)icons.push('<i class="ti ti-star" aria-hidden="true"></i>');
  if(c.review||(c.notes&&c.notes.length))icons.push('<i class="ti ti-message-circle" aria-hidden="true"></i>');
  const thumbIcons=icons.length?`<div class="cgrid-thumb-icons">${icons.join('')}</div>`:'';
  const active=id===_gridActiveCid;
  return `<div class="cgrid-item${active?' active':''}" onclick="toggleCgridDetail('${id}')">
    <div class="cgrid-thumb-wrap">${thumb}${statusDot}${thumbIcons}</div>
    <div class="cgrid-title">${escapeHtml(c.title||'')}</div>
  </div>`;
}
function _cgridDetailHtml(c){
  const wcalNotes=(c.notes||[]).slice().sort((a,b)=>(b.dk||'').localeCompare(a.dk||''));
  return `<div class="cgrid-detail">${_cmrDetailBodyHtml(c,wcalNotes,true,true)}</div>`;
}
// 그리드 항목 탭 — 활성 id만 바꾸고, 화면에 있는 모든 카테고리 그리드를 캐시 기준으로 다시 그림
function toggleCgridDetail(id){
  _gridActiveCid=(_gridActiveCid===id)?null:id;
  document.querySelectorAll('[id^="content-grid-inner-"]').forEach(el=>{
    const cat=el.id.replace('content-grid-inner-','');
    const list=_cmrByCatCache?_cmrByCatCache[cat]:null;
    if(list)el.innerHTML=_cgridRowsHtml(list,cat);
  });
}
// 카테고리별 그리드형 — 드라마/영화/책도 음악과 동일한 정사각 썸네일 그리드로. 탭 인터랙션은 리스트형과 동일하게 코멘트 펼침.
function renderContentAsGridHtml(byCat){
  const cats=['drama','book','movie'];
  const hasAny=cats.some(cat=>byCat[cat].length>0);
  if(!hasAny&&!byCat.music.length)return '<div style="text-align:center;color:var(--tm);padding:24px 0;">이 달엔 완료한 콘텐츠가 없어요</div>';
  _gridActiveCid=null;
  const sectionsHtml=cats.filter(cat=>byCat[cat].length>0).map((cat,i)=>{
    const meta=CAT_ICON_META[cat];
    return `<div class="mr-sec-title" style="margin-top:${i===0?'0':'14px'};"><i class="ti ${meta.icon} ico-12" aria-hidden="true"></i> ${CONTENT_CAT_LABEL[cat]}</div>
      <div class="cgrid-grid" id="content-grid-inner-${cat}">${_cgridRowsHtml(byCat[cat],cat)}</div>`;
  }).join('');
  return `<div class="mr-card" style="margin-bottom:10px;">${sectionsHtml}${renderMusicGridSection(byCat.music)}</div>`;
}

// ── 월 선택 칩 공용 렌더러 (주간목표 모아보기, 콘텐츠 모아보기 등에서 공유) ──
// wrapId: 칩을 그릴 컨테이너 id / curYear,curMonth: 현재 활성화된 (year, 0-based month)
// onSelect(y,m): 칩 클릭 시 호출되는 콜백(연도, 0-based month 전달) — 상태 갱신+재렌더+콘텐츠 로드는 콜백 쪽 책임
// (2026-08: 과거 무제한→최근 3개월로 축소. 그 이전 달은 아카이브앱에서 조회)
// (2027-01-01: 올해 1~12월 칩만 그려서 해가 바뀌면 지난해 12월을 고를 수 없었음 → 연도와 상관없이 최근 3개월을 차례로 보여줌)
function renderMonthChipsGeneric(wrapId,curYear,curMonth,onSelect){
  const wrap=document.getElementById(wrapId);if(!wrap)return;
  const now=new Date();
  wrap.innerHTML='';
  for(let i=2;i>=0;i--){
    const d=new Date(now.getFullYear(),now.getMonth()-i,1),y=d.getFullYear(),m=d.getMonth();
    const chip=document.createElement('div');
    chip.className='m-chip'+(y===curYear&&m===curMonth?' active':'');
    chip.textContent=(m+1)+'월';
    chip.addEventListener('click',()=>onSelect(y,m));
    wrap.appendChild(chip);
  }
  const activeChip=wrap.querySelector('.m-chip.active');
  if(activeChip)activeChip.scrollIntoView({behavior:'auto',block:'nearest',inline:'center'});
}

function openMonthlyReportSheet(y,mo){ // y,mo를 주면 그 달을 엶(1일 홈 배너)
  const _ld=getLogicalDate(); // 1일 새벽 4시 전엔 막 끝난 달을 엶
  _reportYear=y??_ld.getFullYear();_reportMonth=mo??_ld.getMonth();
  renderReportMonthChips();
  loadMonthlyReportContent();
  openSheet('monthly-report-sheet');
  // 시트 오픈 트랜지션/레이아웃 계산 이후 한 번 더 스크롤 위치 보정 (initial render 시점엔 요소 폭이 0으로 잡히는 경우 방지)
  setTimeout(()=>{
    const wrap=document.getElementById('mr-month-chips');
    const activeChip=wrap&&wrap.querySelector('.m-chip.active');
    if(activeChip)activeChip.scrollIntoView({behavior:'auto',block:'nearest',inline:'center'});
  },50);
}
function renderReportMonthChips(){
  renderMonthChipsGeneric('mr-month-chips',_reportYear,_reportMonth,(y,m)=>{_reportYear=y;_reportMonth=m;renderReportMonthChips();loadMonthlyReportContent();});
}
async function loadMonthlyReportContent(){
  const el=document.getElementById('mr-content');if(!el)return;
  const y=_reportYear,mo=_reportMonth;
  const mk=`${y}-${pad(mo+1)}`;
  const stats=computeMonthStats(y,mo);
  const goalHtml=stats.goalLines.length?`<div class="mr-card mr-goal-card">
    <div class="mr-sec-title"><i class="ti ti-flag-3 ico-12" aria-hidden="true"></i> 이번 달 목표</div>
    ${stats.goalLines.map(g=>`<div style="font-size:var(--main-text-size);color:var(--tp);line-height:1.7;padding:2px 0;">${escapeHtml(g)}</div>`).join('')}
  </div>` : '';
  const statsHtml=`<div class="mr-row2" style="margin-bottom:12px;">
    <div class="mr-stat"><div class="v">${stats.doneTodos}개</div><div class="l">투두 완료</div></div>
    <div class="mr-stat"><div class="v">${stats.habitPct}%</div><div class="l">습관 달성률</div></div>
    <div class="mr-stat"><div class="v">${stats.avgSleep?stats.avgSleep+'h':'-'}</div><div class="l">평균 수면</div></div>
  </div>`;
  const rhythmHtml=stats.rhythmDur&&Object.keys(stats.rhythmDur).length?`<div class="mr-card">
    <div class="mr-sec-title"><i class="ti ti-rainbow ico-13" aria-hidden="true"></i> 이번 달 리듬</div>
    ${buildMonthlyRhythmBar(stats.rhythmDur,stats.dim,stats.rhythmDayCount)}
  </div>` : '';
  const contentsHtml=stats.contentsList.length?`<div class="mr-card">
    <div class="mr-sec-title"><i class="ti ti-stack-2 ico-12" aria-hidden="true"></i> 콘텐츠 기록</div>
    ${stats.contentsList.map(c=>`<div class="mr-wc-line"><span class="txt"><span style="display:inline-block;width:7px;height:7px;border-radius:2px;background:${getCatDotColor(c.cat)};margin-right:6px;"></span>${escapeHtml(c.title)}</span><span class="pct" style="color:var(--tm);font-weight:400;">${cStatusLabel(c)}</span></div>`).join('')}
  </div>` : `<div class="mr-card"><div class="mr-sec-title"><i class="ti ti-stack-2 ico-12" aria-hidden="true"></i> 콘텐츠 기록</div><div style="font-size:var(--dow-label-size);color:var(--tm);text-align:center;padding:8px 0;">이 달엔 기록한 콘텐츠가 없어요</div></div>`;

  el.innerHTML=`<div id="mr-ai-slot"></div>${goalHtml}${statsHtml}${rhythmHtml}${contentsHtml}`;
  const slot=document.getElementById('mr-ai-slot');

  const now=new Date();
  const lastDateOfThisMonth=new Date(y,mo+1,0).getDate();
  const _lh=new Date().getHours();
  const isLastDayEvening=now.getDate()===lastDateOfThisMonth&&(_lh>=19||_lh<6);
  const isThisMonth=(y===now.getFullYear()&&mo===now.getMonth());
  const isOngoingMonth=isThisMonth&&!isLastDayEvening;

  if(isOngoingMonth){
    // 이 달이 아직 끝나지 않음: 말일 저녁까지는 종합 리포트 없이 안내만
    slot.innerHTML=`<div class="mr-ai-card"><div class="mr-sec-title"><i class="ti ti-sparkles ico-12" aria-hidden="true"></i> 이번 달 한눈에</div><div class="mr-ai-empty">이 달이 끝나면 전체를 정리해드릴게요</div></div>`;
    return;
  }
  slot.innerHTML=`<div class="mr-ai-card"><div class="mr-sec-title"><i class="ti ti-sparkles ico-12" aria-hidden="true"></i> 이번 달 한눈에</div><div class="mr-ai-empty">불러오는 중...</div></div>`;

  // 지난 달: 매월 1일 Claude 예약 작업이 저장한 월간 리포트 요약(claude_monthly_)을 보여줌(2026-12-04).
  // 앱 자체 AI 호출은 하지 않고, 요약이 없는 예전 달은 이미 저장된 앱 리포트(monthly_report_)가 있으면 그대로 보여줌.
  const cm=await _getClaudeMonthly(mk);
  let report=null;
  if(!cm){
    report=await aiCacheGetJson('monthly_report_'+mk);
  }
  // 그 사이에 다른 달로 넘어갔으면 적용하지 않음
  if(`${_reportYear}-${pad(_reportMonth+1)}`!==mk)return;
  const slot2=document.getElementById('mr-ai-slot');if(!slot2)return;
  if(cm){slot2.innerHTML=buildClaudeMonthlyHtml(cm);return;}
  if(report){
    slot2.innerHTML=`<div class="mr-ai-card">
      <div class="mr-sec-title"><i class="ti ti-sparkles ico-12" aria-hidden="true"></i> 이번 달 한눈에</div>
      <p style="font-size:var(--main-text-size);color:var(--tp);line-height:1.9;margin-bottom:${report.keywords&&report.keywords.length?'12px':'0'};">${escapeHtml(report.comment)}</p>
      ${report.keywords&&report.keywords.length?`<div class="mr-tag-cloud">${report.keywords.map(k=>`<span class="mr-tag">${escapeHtml(k)}</span>`).join('')}</div>`:''}
    </div>`;
  } else {
    const justEnded=now.getDate()===1&&now.getHours()<4&&mk===monthKey(getLogicalDate()); // 예약 작업이 1일 새벽(0시 30분 이후)에 만드는 동안
    slot2.innerHTML=`<div class="mr-ai-card"><div class="mr-sec-title"><i class="ti ti-sparkles ico-12" aria-hidden="true"></i> 이번 달 한눈에</div><div class="mr-ai-empty">${justEnded?'오늘 새벽에 리포트가 올라와요':'이 달의 리포트가 아직 발행되지 않았어요'}</div></div>`;
  }
}

// ── Claude 월간 리포트 요약 카드(2026-12-04) ──
// 매월 1일 Claude 예약 작업이 리포트 페이지(아티팩트)를 발행하고 ai_cache 'claude_monthly_YYYY-MM'에 요약 JSON을 저장.
// 앱은 그 한 행만 읽어 그림(API 호출 없음). 긴 해석은 '전체 리포트 열기'로 넘김.
function _getClaudeMonthly(mk){return aiCacheGetJson('claude_monthly_'+mk);}
function _cmrScoreBg(sc){
  if(sc==null)return 'transparent';
  if(sc<75)return 'rgba(var(--pal-rose-rgb),0.5)';
  if(sc<85)return 'rgba(var(--pal-yellow-rgb),0.6)';
  if(sc<92)return 'rgba(var(--pal-mint-rgb),0.6)';
  return 'rgba(var(--pal-green-rgb),0.62)';
}
function buildClaudeMonthlyHtml(d){
  const e=v=>escapeHtml(v==null?'':String(v));
  const st=d.stats||{};
  const mNum=d.month?parseInt(d.month.slice(5,7),10):0;
  const prevM=mNum?(mNum===1?12:mNum-1):0,nextM=mNum?(mNum%12)+1:0;
  const vs=v=>v==null||v===''?'':`${prevM}월보다 ${v}`;
  const stat=(v,l,dd)=>`<div class="cmr-stat"><div class="v">${e(v==null?'-':v)}</div><div class="l">${l}</div>${dd?`<div class="d">${e(dd)}</div>`:''}</div>`;
  const weeks=Array.isArray(d.weeks)?d.weeks:[];
  const trend=Array.isArray(d.sleep_trend)?d.sleep_trend.filter(t=>Array.isArray(t)&&t[1]!=null):[];
  const tVals=trend.map(t=>+t[1]),tMin=Math.min(...tVals),tMax=Math.max(...tVals);
  const tH=v=>tMax===tMin?60:Math.round(25+(v-tMin)/(tMax-tMin)*50);
  const habits=Array.isArray(d.habits)?d.habits:[];
  const ms=Array.isArray(d.missions)?d.missions:[];
  return `<section class="cmr-hero">
      <div class="cmr-top"><div class="cmr-big">${mNum||''}<small>${e(d.month?d.month.slice(0,4)+' '+['JANUARY','FEBRUARY','MARCH','APRIL','MAY','JUNE','JULY','AUGUST','SEPTEMBER','OCTOBER','NOVEMBER','DECEMBER'][mNum-1]:'')}</small></div></div>
      <p class="cmr-lead">${e(d.lead)}</p>
      ${Array.isArray(d.keywords)&&d.keywords.length?`<div class="cmr-kw">${d.keywords.map(k=>`<span>${e(k)}</span>`).join('')}</div>`:''}
    </section>
    <div class="cmr-trio">
      ${stat(st.sleep!=null?st.sleep+'점':null,'수면 평균',vs(st.sleep_d))}
      ${stat(st.bed,'평균 취침',st.bed_d)}
      ${stat(st.memos!=null?st.memos+'개':null,'남긴 메모',vs(st.memos_d))}
    </div>
    ${d.finding&&d.finding.title?`<section class="cmr-pull"><div class="cmr-st">💡 이달의 발견</div><h3>${e(d.finding.title)}</h3></section>`:''}
    ${weeks.length?`<section class="mr-card"><div class="mr-sec-title">주간 흐름</div>${weeks.map(w=>`<div class="cmr-wk"><div class="cmr-sc" style="background:${_cmrScoreBg(w.score)};"><b>${e(w.score==null?'–':w.score)}</b><small>${e(w.n)}주</small></div><span>${e(w.title)}${w.from?`<em>${e(w.from)}~</em>`:''}</span></div>`).join('')}</section>`:''}
    ${trend.length?`<section class="mr-card"><div class="mr-sec-title">수면 점수 · 최근 ${trend.length}개월</div><div class="cmr-tr">${trend.map((t,i)=>`<div class="${i===trend.length-1?'cur':''}"><em>${e(t[1])}</em><i style="height:${tH(+t[1])}%;"></i>${e(t[0])}</div>`).join('')}</div></section>`:''}
    ${habits.length?`<section class="mr-card"><div class="mr-sec-title">습관 체크</div><div class="cmr-hab">${habits.map(h=>`<div><b>${e(h[1])}</b><small>${e(h[0])}</small>${h[2]!=null?`<u>전월 ${e(h[2])}</u>`:''}</div>`).join('')}</div></section>`:''}
    ${ms.length?`<section class="cmr-mission"><div class="cmr-st">🚩 ${nextM?nextM+'월 ':''}미션</div>${ms.map((m,i)=>`<div class="cmr-mi"><div class="n">${i+1}</div><div><b>${e(m.title)}</b><small>${e(m.sub)}</small></div><span class="p">${e(m.base)}</span></div>`).join('')}</section>`:''}
    ${d.url?`<a class="cmr-open" href="${e(d.url)}" target="_blank" rel="noopener">전체 리포트 열기 ↗</a>`:''}
    <div style="height:12px;"></div>`;
}

// ── 주간 리뷰 (2026-11-26 통합) ──
// 일요일 리포트 3종(주간 요약·메모 리포트·목표 돌아보기)을 한 시트로 합침. 진입: 일요일 22시 저녁 배너, 월요일 주간목표 제목줄.
// - 기록 요약: AI 없이 앱이 계산(makeWeeklySummaryCard)
// - 한 주의 결: 메모 리포트 캐시(weekly_memo_report_<wk>) 그대로
// - 목표 돌아보기: 챌린지 회고 캐시(challenge_review_<wk>) 그대로 — 목표가 없던 주는 칸째로 숨김
// - 지난 형식 요약 보기: 예전 weekly_summary_<일요일> AI 문단이 있는 주(11/22 이전)에만 접어서 보여줌
// 캐시 키는 예전 그대로라 지난 기록이 새 화면에 그대로 나오고, 아카이브 월간 참고자료도 유지됨.
// 가장 최근 주(칩 '지난주')만 캐시가 없을 때 생성하고, 그 이전 주는 조회만 함(본앱 최근 4주, 그 이전은 아카이브앱).
function _reviewLatestSundayDk(){
  const d=parseDk(_thisWeekSundayDk());
  d.setDate(d.getDate()-d.getDay()); // 일·월요일은 그 주 일요일 그대로, 그 밖의 요일에 열면 직전 일요일
  return dateKey(d);
}
function _reviewWeekSundays(){
  const base=parseDk(_reviewLatestSundayDk());
  const out=[];
  for(let i=0;i<4;i++){const d=new Date(base);d.setDate(base.getDate()-7*i);out.push(dateKey(d));}
  return out; // [지난주, 2주전, 3주전, 4주전]의 일요일 날짜키
}
function renderWeekReviewChips(activeDk){
  const wrap=document.getElementById('wr-week-chips');if(!wrap)return;
  wrap.innerHTML='';
  _reviewWeekSundays().forEach((dk,i)=>{
    const chip=document.createElement('div');
    chip.className='m-chip'+(dk===activeDk?' active':'');
    chip.textContent=i===0?'지난주':(i+1)+'주전';
    chip.addEventListener('click',()=>loadWeeklyReviewFor(dk));
    wrap.appendChild(chip);
  });
}
// 같은 리포트를 시트와 월요일 자동 보충이 동시에 만들지 않게 키별로 한 번만 실행. 성공한 결과만 캐시(안내문은 저장 안 함).
const _reportBuilds={};
function _buildReportOnce(cacheKey,build){
  if(!_reportBuilds[cacheKey])_reportBuilds[cacheKey]=(async()=>{
    try{
      const html=await build();
      if(html&&!html.includes('sheet-loading-msg')){S.set(cacheKey,html);aiCacheSet(cacheKey,html);}
      return html;
    }finally{delete _reportBuilds[cacheKey];}
  })();
  return _reportBuilds[cacheKey];
}
async function _wrCached(cacheKey,isBad){
  const ok=h=>!!h&&!(isBad&&isBad(h));
  const local=S.get(cacheKey);
  if(ok(local))return local;
  const server=await aiCacheGet(cacheKey);
  if(ok(server)){S.set(cacheKey,server);return server;}
  return null;
}
const _WR_NOKEY_MSG='<div class="sheet-loading-msg">아직 준비 중이에요 🌿<br><span style="font-size:var(--dow-label-size);opacity:0.7;">다른 기기에서 먼저 열어보시면 여기서도 볼 수 있어요</span></div>';
const _WR_RETRY_MSG='<div class="sheet-loading-msg">잠시 후 다시 시도해주세요 🌿<br><span style="font-size:var(--dow-label-size);opacity:0.7;">네트워크 상태를 확인해보세요</span></div>';
let _wrActiveDk=null;
async function loadWeeklyReviewFor(dk){
  _wrActiveDk=dk;
  renderWeekReviewChips(dk);
  const content=document.getElementById('weekly-review-content');if(!content)return;
  const wk=weekKey(parseDk(dk));
  const isLatest=dk===_reviewLatestSundayDk();
  const stale=()=>_wrActiveDk!==dk;
  const $=id=>stale()?null:document.getElementById(id);
  content.innerHTML=`<div class="wr-stats" id="wr-stats">${makeWeeklySummaryCard(dk)}</div>
    <div class="wr-sec"><i class="ti ti-feather" aria-hidden="true"></i> 한 주의 결</div>
    <div id="wr-memo"><div class="sheet-loading-msg">불러오는 중이에요.. 🌿</div></div>
    <div id="wr-goal-wrap" style="display:none;">
      <div class="wr-div"></div>
      <div class="wr-sec"><i class="ti ti-flag" aria-hidden="true"></i> 목표 돌아보기</div>
      <div id="wr-goal"></div>
    </div>
    <div id="wr-old-wrap"></div>`;
  // 기록 요약 — 기기에 없는 날짜(메모·리듬, 지난주 비교분 포함)는 서버에서 채운 뒤 한 번 더 계산(6-1과 같은 방식)
  const mon=parseDk(dk);mon.setDate(mon.getDate()-6);
  const prevMon=new Date(mon);prevMon.setDate(mon.getDate()-7);
  Promise.all([ensureDaysCached('memos',dateKey(mon),dk),ensureDaysCached('rblocks',dateKey(prevMon),dk)]).then(([a,b])=>{
    const el=$('wr-stats');if((a||b)&&el)el.innerHTML=makeWeeklySummaryCard(dk);
  }).catch(()=>{});

  // 한 주의 결(메모 리포트)
  (async()=>{
    const key='weekly_memo_report_'+wk;
    const cached=await _wrCached(key);
    let el=$('wr-memo');if(!el)return;
    if(cached){el.innerHTML=sanitizeAiHtml(cached);return;}
    if(!isLatest){el.innerHTML='<div class="sheet-loading-msg">이 주는 아직 기록된 리포트가 없어요 🌿</div>';return;}
    if(!getClaudeKey()){el.innerHTML=_WR_NOKEY_MSG;return;}
    el.innerHTML='<div class="sheet-loading-msg">이번 주 메모를 살펴보는 중이에요.. 🌿<br><span style="font-size:var(--dow-label-size);opacity:0.7;">약 10-20초 소요돼요</span></div>';
    const html=await _buildReportOnce(key,()=>buildWeeklyMemoReportHtml(wk));
    el=$('wr-memo');if(!el)return;
    el.innerHTML=html?sanitizeAiHtml(html):_WR_RETRY_MSG;
  })().catch(e=>console.error('주간 리뷰 메모 리포트',e));

  // 목표 돌아보기(챌린지 회고) — 회고가 없고 만들 수도 없는 주(목표 없음·지난 주차)는 칸째로 숨김
  (async()=>{
    const key='challenge_review_'+wk;
    const cached=await _wrCached(key);
    const wrap=$('wr-goal-wrap');if(!wrap)return;
    const show=html=>{const el=$('wr-goal');if(!el)return;wrap.style.display='';el.innerHTML=html;};
    if(cached){show(sanitizeAiHtml(cached));return;}
    if(!isLatest||!getWChallenge(wk).some(it=>it&&it.text&&it.text.trim()))return;
    if(!getClaudeKey()){show(_WR_NOKEY_MSG);return;}
    show('<div class="sheet-loading-msg">이번 주 목표를 돌아보는 중이에요.. 🌿<br><span style="font-size:var(--dow-label-size);opacity:0.7;">약 10-20초 소요돼요</span></div>');
    const html=await _buildReportOnce(key,()=>buildChallengeReviewHtml(wk));
    show(html?sanitizeAiHtml(html):_WR_RETRY_MSG);
  })().catch(e=>console.error('주간 리뷰 목표 돌아보기',e));

  // 지난 형식 요약(예전 weekly_summary_ AI 문단) — 있는 주에만 접힌 채로
  (async()=>{
    const old=await _wrCached('weekly_summary_'+dk,_isWeeklyFallback);
    const wrap=$('wr-old-wrap');if(!wrap||!old)return;
    wrap.innerHTML=`<div class="wr-old" onclick="toggleWeeklyReviewOld(this)"><i class="ti ti-chevron-down" aria-hidden="true"></i> 지난 형식 요약 보기</div>
      <div class="wr-old-body" style="display:none;">${sanitizeAiHtml(old)}</div>`;
  })().catch(e=>console.error('주간 리뷰 지난 형식',e));
}
function toggleWeeklyReviewOld(btn){
  const body=btn.nextElementSibling;if(!body)return;
  const open=body.style.display==='none';
  body.style.display=open?'':'none';
  const ico=btn.querySelector('i');if(ico)ico.className='ti '+(open?'ti-chevron-up':'ti-chevron-down');
}
function openWeeklyReviewSheet(){
  openSheet('weekly-review-sheet');
  loadWeeklyReviewFor(_reviewLatestSundayDk());
}
// 예전 주간 요약의 fallback(AI 없이 기록만 나열한 버전) 판별 — '지난 형식 요약 보기'에 AI 문단이 아닌 옛 fallback이 끼지 않게 걸러냄.
function _isWeeklyFallback(html){return !!html&&(html.includes('data-wk-fallback')||html.includes('font-weight:600;color:rgba(80,140,200,0.9);">이번 주 기록 요약'));}
// 주간 리뷰 '기록 요약' 상자 내용(AI 없음) — sundayDk가 끝나는 주(월~일) 기준. 예전 주간 요약의 계산 로직을 그대로 씀.
function makeWeeklySummaryCard(sundayDk){
  const now=parseDk(sundayDk);
  const weekStart=new Date(now);
  weekStart.setDate(now.getDate()-6); // 그 주 일요일의 6일 전 = 월요일

  const allTodos=[],allMemos=[],allSleep=[];
  const habits=getHabits();
  const wk=weekKey(now);
  const checks=getHabitChecks(wk);
  const habitDoneCounts={};
  habits.forEach(h=>{habitDoneCounts[h.name]=0;});

  for(let i=0;i<7;i++){
    const d=new Date(weekStart);d.setDate(weekStart.getDate()+i);
    const dk=dateKey(d);
    allTodos.push(...getTodos(dk).filter(t=>!t.isEvent)); // 일정은 완료 체크가 없어 제외
    allMemos.push(...getMemos(dk).map(m=>m.text).filter(Boolean));
    const sleepMin=sleepDurMin(getSleep(dk));
    if(sleepMin!=null)allSleep.push(sleepMin);
    const dow=monIdx(d);
    habits.forEach(h=>{
      if(checks[h.id+'-'+dow])habitDoneCounts[h.name]=(habitDoneCounts[h.name]||0)+1;
    });
  }

  // 리듬 카테고리별 시간(이번 주 vs 지난 주) — 전주 대비 30분 이상 증감한 것 최대 2개
  const rhythmDurThis=sumCategoryDurations(weekStart,7).dur;
  const lastWeekStart=new Date(weekStart);lastWeekStart.setDate(weekStart.getDate()-7);
  const rhythmDurLast=sumCategoryDurations(lastWeekStart,7).dur;
  const rhythmChanges=Object.values(RHYTHM_CATS).map(c=>{
    const thisMin=rhythmDurThis[c.label]||0,lastMin=rhythmDurLast[c.label]||0;
    return {label:c.label,diff:thisMin-lastMin};
  }).filter(c=>Math.abs(c.diff)>=30).sort((a,b)=>Math.abs(b.diff)-Math.abs(a.diff)).slice(0,2);
  const josa=w=>{const c=w.charCodeAt(w.length-1);return c>=0xAC00&&c<=0xD7A3&&(c-0xAC00)%28?'이':'가';};
  const rhythmSentence=rhythmChanges.length?'지난주보다 '+rhythmChanges.map((c,i)=>{
    const last=i===rhythmChanges.length-1;
    return `${escapeHtml(c.label)}${josa(c.label)} ${c.diff>0?(last?'늘었어요':'늘고'):(last?'줄었어요':'줄고')}`;
  }).join(', '):'';

  const doneTodos=allTodos.filter(t=>t.done).length;
  const avgSleep=allSleep.length?Math.round(allSleep.reduce((a,b)=>a+b,0)/allSleep.length):null;
  const topHabit=Object.entries(habitDoneCounts).sort((a,b)=>b[1]-a[1])[0];
  // 자주 등장한 일 — 같은 텍스트가 여러 날 반복 등록된 투두. 매일 하는 DR 업무('DR >'로 시작)는 빼고 셈
  const routine=t=>/^\s*dr\s*>/i.test(t.text);
  const todoTextTally={};
  allTodos.forEach(t=>{if(t.text&&!routine(t))todoTextTally[t.text]=(todoTextTally[t.text]||0)+1;});
  const frequentTodo=Object.entries(todoTextTally).filter(([,c])=>c>=2).sort((a,b)=>b[1]-a[1])[0];

  const line1=[avgSleep?`◎ 평균 수면 <b>${fmtDur(avgSleep)}</b>`:'',`✓ 투두 <b>${doneTodos}개</b>`,`✦ 메모 <b>${allMemos.length}건</b>`].filter(Boolean).join(' · ');
  const line2=[topHabit&&topHabit[1]>0?`→ 가장 많이 한 습관 <b>${escapeHtml(topHabit[0])}</b>`:'',frequentTodo?`◇ 자주 등장한 일 <b>${escapeHtml(frequentTodo[0])}(${frequentTodo[1]}회)</b>`:''].filter(Boolean).join(' · ');
  return [line1,line2,rhythmSentence?'◈ '+rhythmSentence:''].filter(Boolean).join('<br>');
}
// ─ 날씨 + Claude 비서 브리핑
let _homeWeatherCache=null; // {icon, temp, code, fetchedAt}

// WMO 날씨 코드 → [이모지, 짧은 한글 표현] — 홈 날씨 배지(아이콘)에서 사용.
const WMO_INFO={
  0:['☀️','맑음'],1:['🌤️','대체로 맑음'],2:['⛅','구름 조금'],3:['☁️','흐림'],
  45:['🌫️','안개'],48:['🌫️','안개'],
  51:['🌦️','이슬비'],53:['🌦️','이슬비'],55:['🌧️','이슬비'],
  61:['🌧️','비'],63:['🌧️','비'],65:['🌧️','비'],
  71:['🌨️','눈'],73:['🌨️','눈'],75:['🌨️','눈'],
  80:['🌦️','소나기'],81:['🌧️','소나기'],82:['🌧️','소나기'],
  95:['⛈️','뇌우'],96:['⛈️','뇌우'],99:['⛈️','뇌우']
};

// 날씨 — 성공하면 60분 캐시. 동시에 여러 번 불려도 위치 요청은 하나만 보내고(_weatherInflight),
// 위치 거부·실패 시엔 5분간 다시 시도하지 않아(_weatherFailAt) 홈에 들어올 때마다 위치 대기(최대 8초)가 반복되지 않게 한다.
let _weatherInflight=null,_weatherFailAt=0;
const WEATHER_TTL_MS=60*60*1000,WEATHER_RETRY_MS=5*60*1000;
function fetchWeatherData(){
  if(_homeWeatherCache&&Date.now()-_homeWeatherCache.fetchedAt<WEATHER_TTL_MS)return Promise.resolve(_homeWeatherCache);
  if(_weatherInflight)return _weatherInflight;
  if(Date.now()-_weatherFailAt<WEATHER_RETRY_MS)return Promise.resolve(_homeWeatherCache||null); // 최근 실패 — 옛 값이 있으면 그대로 사용
  _weatherInflight=new Promise((resolve)=>{
    const fail=()=>{_weatherFailAt=Date.now();resolve(_homeWeatherCache||null);};
    if(!navigator.geolocation){fail();return;}
    navigator.geolocation.getCurrentPosition(async(pos)=>{
      try{
        const {latitude:lat,longitude:lon}=pos.coords;
        const url=`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,weathercode,apparent_temperature&timezone=auto`;
        const res=await fetch(url);
        if(!res.ok){fail();return;}
        const data=await res.json();
        const cur=data.current;
        const code=cur.weathercode;
        const temp=Math.round(cur.temperature_2m);
        const icon=(WMO_INFO[code]||[])[0]||'🌡️';
        _homeWeatherCache={icon,temp,code,fetchedAt:Date.now()};
        _weatherFailAt=0;
        resolve(_homeWeatherCache);
      }catch(e){fail();}
    },()=>fail(),{timeout:8000});
  }).finally(()=>{_weatherInflight=null;});
  return _weatherInflight;
}

// 인사말 프롬프트 공통 규칙 — loadHomeGreeting의 dawn/night/morning·afternoon 세 분기에서
// 토씨까지 동일하게 반복되던 블록을 하나로 통일. 말투/컨디션 대응 규칙을 바꿀 땐 여기 한 곳만 고치면 됨.
const GREETING_CONDITION_RULE=`- 메모에 담긴 컨디션(피곤함, 아픔, 특정 신체 상태 등)은 그 시점의 일시적 상황으로만 참고하고, 이를 근거로 "쉬어야 해요", "무리하지 마세요" 같은 조언이나 걱정을 반복적으로 얹지 말 것. 컨디션 언급이 여러 날 메모 조회 범위에 걸쳐 있어도 매번 다시 꺼내 강조하지 않기 — 특히 생리/월경처럼 주기적 신체 상태는 하루이틀 지나면 이미 지난 일로 간주하고 재언급하지 말 것.
- 메모 속 컨디션 정보는 "오늘 어떤 하루였는지" 분위기를 파악하는 참고 재료일 뿐, 매번 되짚어 걱정하거나 지속 상태로 단정하는 근거로 쓰지 말 것.`;
const GREETING_OUTPUT_RULE=`- 반드시 ~해요, ~이에요, ~어요 체의 정감있는 존댓말만 사용. 반말 절대 금지.
- "너", "당신" 등 호칭 절대 사용 금지.
- 스스로를 소개하거나 설명하는 표현 절대 금지. 곧바로 본문으로 시작.
- 오직 문장만 출력, 따옴표나 설명 없이`;
// night/morning·afternoon(비-dawn) 두 곳에서만 공통인 규칙(날씨·시각 재언급 금지 + 계절 참고) — dawn은 날씨 브리핑 성격이 아니라 제외
// 인사 프롬프트(평소/오프/생일 3종) 공용 조각 — 같은 문구가 세 빌더에 복붙돼 있던 것을 한 곳으로 모음.
const GREETING_LENGTH_RULE='- 최대 3-4문장, 전체 공백 포함 150자 이내.';
function _greetingWeatherDesc(weather){return weather?`(참고용, 수치 그대로 출력 금지) 날씨: ${weather.icon} ${weather.temp}도`:'날씨 정보 없음';}
function _greetingMemoLine(picked){return picked.length?`오늘 메모: ${picked.join(' / ')}`:'';}
const GREETING_WEATHER_SEASON_RULE=(extra)=>`- ${extra} 단, 날씨(온도, 맑음/흐림 등)와 현재 시각(몇 시, 오전/오후)은 화면 상단에 이미 별도로 표시되고 있으니, 본문에 숫자나 문장으로 다시 적지 말 것 — "26도", "오후 4시" 같은 표현 절대 금지.
- 현재 월(${new Date().getMonth()+1}월)을 반드시 참고해서 계절 언급 시 오류 없도록.`;

// ── 오프 기간 전용 인사배너 프롬프트 ──
// 평소 loadHomeGreeting의 dawn/morning/afternoon/night 4개 분기가 각자 할일완료/습관/리듬 비중 등
// "얼마나 했는지" 평가성 정보를 프롬프트에 넣는데, 오프 기간엔 그 정보 자체를 아예 배제해야 해서
// 별도 함수로 격리(자주 쓰이는 기능이 아니므로 기존 4개 분기 안에 흩어 넣지 않고 한 곳에 모음).
// section: 'dawn'|'morning'|'afternoon'|'night'. vacationEvent: {text,dayIndex,totalDays}(getActiveMultiDayEvents 반환 형식 그대로).
// allMemos: 호출부(loadHomeGreeting)가 이미 구해둔 그날 메모 텍스트 배열 — 중복 조회 방지를 위해 그대로 전달받음.
// 반환: {dataContext, sys} — 기존 dataContext/sys와 동일한 형식으로 loadHomeGreeting에 그대로 대입.
function buildVacationGreetingPrompt(section,vacationEvent,weather,dataDate,dk,allMemos){
  const pickedMemos=_pickRandom(allMemos,5); // 오프 기간은 세분화된 subSec 조회 범위 대신 단순하게 최대 5개
  const weatherDesc=_greetingWeatherDesc(weather);
  const {text:eventText,dayIndex,totalDays}=vacationEvent;
  const sectionLabel={dawn:'새벽',morning:'아침',afternoon:'오후',night:'저녁'};

  const dataContext=[
    `오늘은 ${DAYS[dataDate.getDay()]}요일이에요.`,
    weatherDesc,
    getUserProfileContext(),
    `(참고용, 출력 금지) 현재는 오프 기간(휴가/일시정지) 중이에요. 진행 중인 일정명: "${eventText}", ${dayIndex}일째 (총 ${totalDays}일). 지금 시점: ${sectionLabel[section]}`,
    _greetingMemoLine(pickedMemos)
  ].filter(Boolean).join('\n');

  const sys=`당신은 날씨와 하루의 결을 살필 줄 아는 따뜻한 하루 비서예요. 지금은 "${eventText}"라는 오프 기간(휴가/일시정지) 중 ${dayIndex}일째(총 ${totalDays}일)이고, ${sectionLabel[section]} 시점에 어울리는 인사를 건네요.

**분량 제한 (반드시 지킬 것):**
${GREETING_LENGTH_RULE}

**오프 기간 전용 절대 원칙:**
- 오늘 할일 완료/미완료, 습관 체크, 리듬(시간 기록) 비중 등 "얼마나 했는지"를 나타내는 정보는 절대 언급하지 말 것 — 이 기간은 평가·집계 대상이 아니에요.
- "쉬는 중이니 잘하고 있다" 같은 평가나 격려보다는, 그 시간의 결(여행/명절/출장 등 일정명에서 느껴지는 분위기)을 함께 지지하는 담담하고 다정한 톤으로.
- 일정명(${eventText})과 며칠째(${dayIndex}일째)라는 사실을 자연스럽게 한 번은 녹여낼 것 — 단, 기계적으로 "n일째입니다"라고 나열하듯 말하지 말고 문장 속에 자연스럽게.
- ${section==='dawn'?'하루를 마감하는 시점이니, 오늘 하루도 평소와는 다른 결로 흘러갔을 거라는 담담한 총평 톤으로.':'서두르거나 재촉하는 표현은 쓰지 말 것.'}

기타 규칙:
${GREETING_WEATHER_SEASON_RULE('날씨/계절/메모 등에서 느껴지는 분위기를 한 줄 정도 자연스럽게 녹여요.')}
- 메모가 있다면 그 내용을 가볍게 반영하되, 없어도 자연스럽게 흘러가는 문장으로.
${GREETING_CONDITION_RULE}
${GREETING_OUTPUT_RULE}
- 이모지 1-2개`;

  return {dataContext,sys};
}

// 인사말 + 날씨 배지 — 같은 슬롯에서 이미 생성 중이면 다시 부르지 않음(홈을 연달아 열어도 API 호출은 한 번).
// 생성이 실패하면 3분간은 같은 슬롯에서 다시 시도하지 않고 기본 문구를 보여줌(키 오류·오프라인일 때 매번 호출·대기하는 것 방지).
const _greetingBusy=new Set();
let _greetingFail={key:'',at:0};
const GREETING_RETRY_MS=3*60*1000;
async function loadHomeGreeting(section){
  const busyKey=getHomeTimeSlot()+'|'+section;
  if(_greetingBusy.has(busyKey))return;
  _greetingBusy.add(busyKey);
  try{await _loadHomeGreeting(section);}
  catch(e){console.error('인사말 생성 오류',e);}
  finally{_greetingBusy.delete(busyKey);}
}
function _greetingDefaultText(section,weather){
  const wStr=weather?weather.icon+' '+weather.temp+'° · ':'';
  return {morning:wStr+'오늘 하루도 잘 부탁해요 🌿',afternoon:wStr+'오늘도 잘 해내고 있어요 ✨',night:wStr+'오늘 하루 고생 많았어요 🌙',dawn:'오늘도 하루를 잘 채워내셨어요. 편안한 밤 되세요.'}[section];
}
// 인사말 본문 자리 — 새벽엔 같은 문장이 총평(#dw-summary)에도 들어간다
function _setGreetingText(t){
  const a=document.getElementById('home-greeting-sub');if(a)a.textContent=t;
  const b=document.getElementById('dw-summary');if(b)b.textContent=t;
}
async function _loadHomeGreeting(section){
  const weatherIconEl=document.getElementById('home-weather-icon');

  const key=getClaudeKey();

  // 캐시된 인사가 있으면 날씨를 기다리지 않고 먼저 보여줌(위치 응답이 늦어도 문구는 즉시 뜸)
  const subSec=_greetingCacheKey(section);
  const cachedGreeting=_greetingFromCache(subSec);
  if(cachedGreeting)_setGreetingText(cachedGreeting.text);

  // 날씨 가져오기(아이콘 + 프롬프트 재료) — 위치 거부 시에도 5분 쿨다운 덕에 오래 붙잡지 않음
  const weather=await fetchWeatherData();

  // 날씨 아이콘 topbar에 표시
  if(weatherIconEl&&weather){
    weatherIconEl.textContent=' '+weather.icon+' '+weather.temp+'°';
  }
  if(weather)_syncDawnMast(weather.icon+' '+weather.temp+'°');
  if(cachedGreeting)return;

  // 오늘 데이터 수집 — dawn(새벽)은 "방금 지나간 하루"를 돌아보는 시점이라 getLogicalDate() 기준(어제)으로 조회
  const now=new Date();
  const dataDate=section==='dawn'?getLogicalDate():now;
  const dk=dateKey(dataDate);

  // 오프 기간·생일 당일 여부 — 캐시 키(subSec)는 위의 _greetingCacheKey가 이미 정함
  const vacationEvent=getActiveMultiDayEvents(dk).find(ev=>ev.isVacation)||null;
  const isBdayGreet=isTodayBirthday();

  // Claude 키 없으면 서버 캐시 조회 → 있으면 그 문구 표시, 없으면 준비중 안내
  if(!key){
    const serverCacheKey='greeting_'+dateKey(new Date())+'_'+subSec;
    const cached=await aiCacheGet(serverCacheKey);
    if(cached&&_greetingCacheKey(section)===subSec){ // 기다리는 사이 슬롯이 바뀌었으면 옛 문구를 덮어쓰지 않음
      _setGreetingText(cached);
      _greetingCache={text:cached,subSection:subSec,fetchedAt:Date.now()};
      _bcSet(subSec+'_greeting',_greetingCache);
    }else if(!cached){
      _setGreetingText('곧 준비될 거예요');
    }
    return;
  }
  // 최근에 같은 키로 생성이 실패했다면 다시 부르지 않음
  if(_greetingFail.key===subSec&&Date.now()-_greetingFail.at<GREETING_RETRY_MS){
    _setGreetingText(_greetingDefaultText(section,weather));
    return;
  }

  const wk=weekKey(dataDate);
  const dow=monIdx(dataDate);
  const todos=getTodos(dk);
  const allMemos=getMemos(dk).map(m=>m.text).filter(Boolean);
  const sleep=getSleep(dk);
  const habits=getHabits();
  const checks=getHabitChecks(wk);
  const doneHabitsCount=habits.filter(h=>checks[h.id+'-'+dow]).length;
  const rblocks=getRhythmBlocks(dk);
  const weatherDesc=_greetingWeatherDesc(weather);
  // 참고: 아래 데이터 수집은 오프 기간이어도 그대로 실행됨(오프 분기는 결과를 쓰지 않을 뿐) — 전부 로컬 조회라
  // 비용이 낮아 조건부로 건너뛰게 만드는 리팩터링(여러 변수를 조건부 선언으로 바꿔야 함)은 하지 않기로 함.

  // 서브섹션별 메모 조회 범위
  let pickedMemos=[];
  if(subSec==='morning_1')pickedMemos=allMemos.slice(0,2);
  else if(subSec==='morning_2')pickedMemos=allMemos.slice(0,5);
  else if(subSec==='afternoon_1')pickedMemos=allMemos.slice(0,7);
  else if(subSec==='afternoon_2')pickedMemos=_pickRandom(allMemos,7);
  else if(subSec==='night_1')pickedMemos=allMemos.slice(-5);
  else if(subSec==='dawn')pickedMemos=allMemos.slice(0,8);
  else pickedMemos=_pickRandom(allMemos,10);

  // 리듬 블록 중 가장 비중 컸던 카테고리 1개 산출 (분 단위 합산)
  const rhythmSummary=(()=>{
    if(!rblocks||!rblocks.length)return '';
    const durByCat={};
    rblocks.forEach(b=>{
      if(!b.cat||!RHYTHM_CATS[b.cat])return;
      if(b.start==null||b.end==null)return;
      const s=toMin(b.start),e=toMin(b.end);
      if(s==null||e==null)return;
      const dur=Math.max(0,(e>s?e-s:(1440-s+e)));
      durByCat[b.cat]=(durByCat[b.cat]||0)+dur;
    });
    const top=Object.entries(durByCat).sort((a,b)=>b[1]-a[1])[0];
    if(!top)return '';
    return `오늘 리듬 중 비중이 컸던 카테고리: ${RHYTHM_CATS[top[0]].label}`;
  })();

  // 참고: 독서 시간은 책 단위 누적치만 있고 '오늘 하루치'를 분리할 수 없어 이번엔 제외

  const sectionLabel={morning:'오전',afternoon:'오후',night:'저녁',dawn:'새벽'};
  const subSecLabel={
    morning_1:'아침(하루가 막 시작된 시점)',morning_2:'오전(흘러가는 중)',
    afternoon_1:'낮(하루의 중반)',afternoon_2:'늦은 오후(하루가 저물어가는 시점)',
    night_1:'초저녁(하루 마무리를 시작하는 시점)',night_2:'밤(하루의 끝, 다음 하루로 넘어가는 문턱)',
    dawn:'새벽(하루를 마감하고 돌아보는 시점)'
  };

  // 할일 항목명 상세 (통합카드는 구체적 언급 허용)
  const bySection=(ts)=>todos.filter(t=>t.timeSection===ts&&!t.isEvent);
  const morningTodos=bySection('morning'),afternoonTodos=bySection('afternoon'),nightTodos=bySection('night');
  const noneTodos=bySection('none').concat(todos.filter(t=>!t.timeSection&&!t.isEvent));
  const todoLine=(arr,label)=>{
    const done=arr.filter(t=>t.done).map(t=>t.text);
    const pend=arr.filter(t=>!t.done).map(t=>t.text);
    const parts=[];
    if(pend.length)parts.push(`미완료: ${pend.join(', ')}`);
    if(done.length)parts.push(`완료: ${done.join(', ')}`);
    return parts.length?`${label} 할일 — ${parts.join(' / ')}`:null;
  };

  let dataContext,sys;

  if(isBdayGreet){
    // 생일 당일 — 오프 기간과 겹쳐도 생일 프롬프트가 우선(일정명은 프롬프트 안에서 한 번 녹임)
    ({dataContext,sys}=buildBirthdayGreetingPrompt(section,vacationEvent,weather,dataDate,dk,allMemos));
  } else if(vacationEvent){
    // 오프 기간 — 위에서 이미 계산된 데이터(todos/allMemos 등)는 쓰지 않고 전용 프롬프트로 대체
    ({dataContext,sys}=buildVacationGreetingPrompt(section,vacationEvent,weather,dataDate,dk,allMemos));
  } else if(section==='dawn'){
    // 새벽은 "방금 지나간 하루"를 담담히 돌아보는 총평 — 시간대별 사건 나열이 아니라
    // 하루 전체를 하나로 뭉뚱그려 "이런 결의 하루였다"는 인상 위주로 전달
    // 일정(isEvent)은 '했다/못했다'가 없는 항목이라 할일 목록에서 제외 — 안 거르면 완료 체크 안 한 일정이 "오늘 못한 일"로 들어감
    const realTodos=todos.filter(t=>!t.isEvent);
    const allDoneTodos=realTodos.filter(t=>t.done).map(t=>t.text);
    const allPendTodos=realTodos.filter(t=>!t.done).map(t=>t.text);
    const dawnEvents=todos.filter(t=>t.isEvent).slice(0,6).map(t=>(t.eventTime||'종일')+' '+(parseTodoTextParts(t.text).parts[0]||t.text));
    dataContext=[
      `지금은 새벽 시간대라 ${DAYS[dataDate.getDay()]}요일 하루를 마감하는 시점이에요. 이 하루는 아직 "오늘"이며 "어제"라고 부르면 안 돼요(자정이 지났어도 새벽 4시 전까지는 이 논리적 하루가 계속 "오늘"이에요).`,
      getUserProfileContext(),
      `(참고용, 출력 금지) 지금은 하루를 마감하는 새벽 시간대예요.`,
      allDoneTodos.length?`오늘 완료한 일: ${allDoneTodos.join(', ')}`:'',
      allPendTodos.length?`오늘 못한 일: ${allPendTodos.join(', ')}`:'',
      dawnEvents.length?`오늘 있었던 일정(완료 여부 없음, 다녀온 일정으로 다뤄요): ${dawnEvents.join(', ')}`:'',
      rhythmSummary,
      pickedMemos.length?`메모: ${pickedMemos.join(' / ')}`:'',
      sleep.sleep||sleep.wake?`수면: ${sleep.sleep||'?'} 취침 ${sleep.wake||'?'} 기상`:'',
      `오늘의 수치: ${_dawnRecapFacts(dk)}`
    ].filter(Boolean).join('\n');
    sys=`당신은 따뜻한 생활 코치예요. 방금 지나간 하루의 기록을 보고 "오늘은 이런 하루였다"는 총평을 써요. 신문 지면의 총평 칼럼처럼 담담하고 따뜻한 톤이에요.
기타 규칙:
${GREETING_WEATHER_SEASON_RULE('날씨/계절/메모 등에서 느껴지는 그 순간의 분위기를 한 줄 정도 자연스럽게 녹여요.')}
- 3-4문장, 공백 포함 200자 안팎. 수면 점수·기상 시각 차이·가장 오래 한 활동의 시간·식사처럼 기록에 있는 수치를 한두 개 자연스럽게 녹이고, 일정 변경·메모에서 읽히는 그날의 맥락을 한 문장 곁들여요.
- 오늘 할일은 구체적인 항목명을 언급해도 좋아요. 단, 나열식으로 딱딱하게 늘어놓지 말고 자연스러운 문장 속에 녹여내요.
- 이 총평은 지나간 하루를 돌아보는 글이에요. 내일의 일정·계획·할일은 데이터에 없으니 "내일은 ~" 식으로 예고하거나 지어내지 말고, "오늘 못한 일"도 내일로 넘기거나 계획으로 바꿔 말하지 말고 오늘 못 다 한 일로만 담담히 다뤄요. 마무리는 오늘 하루를 갈무리하는 문장으로 끝내요.
- 리듬 카테고리는 가장 비중 컸던 것 위주로만 언급해요.
- 메모에서 현재 상황(위치, 컨디션)을 자연스럽게 반영해요.
${GREETING_CONDITION_RULE}
${GREETING_OUTPUT_RULE}
- 이모지는 쓰지 않아요`;
  } else {
    const sectionTodos=section==='morning'?morningTodos:afternoonTodos;
    dataContext=[
      `오늘은 ${DAYS[now.getDay()]}요일이에요.`,
      weatherDesc,
      getUserProfileContext(),
      `(참고용, 출력 금지) 현재 시각: ${now.getHours()}시 · 지금 시점: ${subSecLabel[subSec]}`,
      todoLine(sectionTodos,section==='morning'?'오늘 오전':'오늘 오후'),
      todoLine(noneTodos,'시간지정없음'),
      doneHabitsCount?`오늘 완료한 습관: ${doneHabitsCount}개`:'',
      rhythmSummary,
      _greetingMemoLine(pickedMemos),
      sleep.sleep||sleep.wake?`수면: ${sleep.sleep||'?'} 취침 ${sleep.wake||'?'} 기상`:''
    ].filter(Boolean).join('\n');
    sys=`당신은 날씨와 하루의 결을 살필 줄 아는 따뜻한 하루 비서예요. 아래 데이터를 참고해서 ${sectionLabel[section]}(${subSecLabel[subSec]}) 시점에 맞는 브리핑을 작성해요.

**분량 제한 (반드시 지킬 것):**
${GREETING_LENGTH_RULE}

기타 규칙:
${GREETING_WEATHER_SEASON_RULE('날씨/계절/메모 등에서 느껴지는 그 순간의 분위기를 한 줄 정도 자연스럽게 녹여요.')}
- 오늘 할일은 구체적인 항목명을 언급해도 좋아요. 단, 나열식으로 딱딱하게 늘어놓지 말고 자연스러운 문장 속에 녹여내요.
- 리듬 카테고리를 언급할 땐 가장 비중 컸던 것 하나 정도만 은유적으로 녹여내요.
- morning_1(아침) 시점에는 수면 시간을 매번 안내하듯 말하지 말고, 계절감·할일 등과 섞어 다채롭게, 하루를 여는 희망찬 분위기로.
- 메모에서 현재 상황(위치, 컨디션)을 자연스럽게 반영해요.
${GREETING_CONDITION_RULE}
${GREETING_OUTPUT_RULE}
- 이모지 1-2개`;
  }

  _setGreetingText('잠깐만요...');

  const maxTok=section==='dawn'?420:section==='night'?320:280;
  const reply=await callClaude(sys,[{role:'user',content:dataContext}],maxTok);

  const ok=!!(reply&&!reply.startsWith('__ERR__')&&reply.trim());
  if(ok){
    const text=reply.trim();
    // 캐시는 생성한 슬롯 키로 저장(응답을 기다리는 사이 슬롯이 바뀌었어도 옛 슬롯 키에 정확히 남음)
    _greetingFail={key:'',at:0};
    _bcSet(subSec+'_greeting',{text,subSection:subSec,fetchedAt:Date.now()});
    aiCacheSet('greeting_'+dateKey(new Date())+'_'+subSec,text);
    if(_greetingCacheKey(section)===subSec){
      _greetingCache={text,subSection:subSec,fetchedAt:Date.now()};
      _setGreetingText(text);
    }
  }else{
    _greetingFail={key:subSec,at:Date.now()};
    if(_greetingCacheKey(section)===subSec)_setGreetingText(_greetingDefaultText(section,weather));
  }
}
function _pickRandom(arr,n){
  if(!arr||arr.length<=n)return arr||[];
  const copy=arr.slice();
  for(let i=copy.length-1;i>0;i--){
    const j=Math.floor(Math.random()*(i+1));
    [copy[i],copy[j]]=[copy[j],copy[i]];
  }
  return copy.slice(0,n);
}

function goHome(fromSwipe){
  document.querySelectorAll('.view').forEach(function(v){v.classList.remove('on');});
  const vh=document.getElementById('v-home');
  if(vh){
    vh.classList.add('on');
    if(fromSwipe){
      vh.classList.remove('tab-enter-from-left','tab-enter-from-right');
      void vh.offsetWidth;
      vh.classList.add('tab-enter-from-left');
      setTimeout(()=>{vh.classList.remove('tab-enter-from-left');},260);
    }
  }
  document.querySelectorAll('.vtab').forEach(t=>t.classList.remove('on'));
  _todoPartModeIdx=-1;
  renderHome();
  syncOnTabEnter();
}
let _todoPartModeIdx=-1;

// ── 생일 ──
// 생일은 설정탭에서 직접 입력(월/일만, 연도 없음). 앱 코드보다 먼저 도는 스플래시가 읽어야 해서 localStorage 사본이 필수이고,
// 서버(send-alerts 아침 브리핑)용으로 user_settings.birthday('MM-DD')에도 저장한다. 2/29생은 평년에 2/28에 축하.
const BIRTHDAY_LS_KEY='iikoto_birthday';
const BIRTHDAY_CALL_NAME='봄이님'; // 생일 인사에 쓰는 호칭 — 서버(send-alerts)의 생일 알림 문구에도 같은 호칭이 들어 있음
function getBirthdayMD(){try{return localStorage.getItem(BIRTHDAY_LS_KEY)||'';}catch(e){return '';}}
function isBirthdayDk(dk){
  const b=getBirthdayMD();if(!b||!dk)return false;
  const md=dk.slice(5);
  if(md===b)return true;
  if(b==='02-29'){const y=+dk.slice(0,4);const leap=(y%4===0&&y%100!==0)||y%400===0;return !leap&&md==='02-28';}
  return false;
}
function isTodayBirthday(){return isBirthdayDk(dateKey(new Date()));}
// 날짜 pill — 보고 있는 날짜가 생일이면 케이크 아이콘을 붙임(과거/미래로 넘겨도 생일 날짜면 표시)
function renderDatePill(){
  const d=currentDate;
  const el=document.getElementById('js-date');
  if(!el)return;
  el.textContent=`${d.getFullYear()}. ${d.getMonth()+1}. ${d.getDate()}. ${DAYS[d.getDay()]}`;
  if(isBirthdayDk(dateKey(d))){
    const i=document.createElement('i');
    i.className='ti ti-cake';i.setAttribute('aria-hidden','true');
    i.style.cssText='font-size:13px;margin-left:5px;color:#e0a0a0;vertical-align:-1px;';
    el.appendChild(i);
  }
}
// 설정탭 생일 입력 — 월/일 <select> 2개(iOS에선 휠 피커). 연도 없는 값이라 달력 대신 이 방식을 씀.
// 일 목록은 월에 맞춰 다시 만들고(2월은 29일까지 — 2/29생은 평년 2/28에 축하), 월·일이 둘 다 골라지면 바로 저장한다.
const _BDAY_MAX_DAYS=[0,31,29,31,30,31,30,31,31,30,31,30,31];
function _syncBirthdaySelects(){
  const ms=document.getElementById('birthday-month'),ds=document.getElementById('birthday-day');
  if(!ms||!ds)return;
  const md=getBirthdayMD();
  const m=md?+md.slice(0,2):0,d=md?+md.slice(3):0;
  if(!ms.options.length){
    ms.innerHTML='<option value="">월</option>'+Array.from({length:12},(_,i)=>`<option value="${i+1}">${i+1}월</option>`).join('');
  }
  _fillBirthdayDayOptions(m,d);
  ms.value=m?String(m):'';
  _markBdayEmpty();
  const clr=document.getElementById('birthday-clear');if(clr)clr.style.display=md?'inline-block':'none';
}
// 값이 비어 있는 선택칸은.empty(테두리 없는 글자만)로 표시
function _markBdayEmpty(){
  ['birthday-month','birthday-day'].forEach(id=>{const el=document.getElementById(id);if(el)el.classList.toggle('empty',!el.value);});
}
function _fillBirthdayDayOptions(m,selDay){
  const ds=document.getElementById('birthday-day');if(!ds)return;
  const max=m?_BDAY_MAX_DAYS[m]:31;
  ds.innerHTML='<option value="">일</option>'+Array.from({length:max},(_,i)=>`<option value="${i+1}">${i+1}일</option>`).join('');
  ds.value=(selDay&&selDay<=max)?String(selDay):'';
}
function onBirthdayMonthChange(){
  const m=+document.getElementById('birthday-month').value||0;
  const prevDay=+document.getElementById('birthday-day').value||0;
  _fillBirthdayDayOptions(m,prevDay); // 이전에 고른 일이 새 월의 말일을 넘으면 비워짐(예: 31일 → 4월)
  _markBdayEmpty();
  _commitBirthdaySelects();
}
function onBirthdayDayChange(){_markBdayEmpty();_commitBirthdaySelects();}
function _commitBirthdaySelects(){
  const m=+document.getElementById('birthday-month').value||0;
  const d=+document.getElementById('birthday-day').value||0;
  if(!m||!d)return; // 둘 다 골라졌을 때만 저장
  saveBirthdayMD(String(m).padStart(2,'0')+'-'+String(d).padStart(2,'0'));
}
function _refreshBirthdayUI(){
  _syncBirthdaySelects();
  renderDatePill();
  renderHome(); // 인사카드 배경·제목·AI 문구 즉시 반영(생일 당일이 아니면 평소 모습 그대로)
}
// 로컬 사본(스플래시가 앱 코드보다 먼저 읽음) 쓰기/지우기 — 저장·삭제·서버 동기화가 공용으로 사용
function _setBirthdayLocal(md){try{if(md)localStorage.setItem(BIRTHDAY_LS_KEY,md);else localStorage.removeItem(BIRTHDAY_LS_KEY);}catch(e){}}
async function _persistBirthday(md){ // md: 'MM-DD' | null(삭제) — 로컬 → 화면 → 서버 순으로 즉시 반영
  _setBirthdayLocal(md);
  _refreshBirthdayUI();
  try{await supaUpsert('user_settings','id',[{id:true,birthday:md}]);}catch(e){}
  if(_cachedUserSettings)_cachedUserSettings.birthday=md;
}
async function saveBirthdayMD(md){ // md: 'MM-DD'
  if(!/^\d\d-\d\d$/.test(md||'')||md===getBirthdayMD())return;
  await _persistBirthday(md);
}
function clearBirthday(){return _persistBirthday(null);}
// 앱 시작 시 서버 값으로 로컬 사본을 맞춤(다른 기기에서 입력했거나 새로 설치한 경우) — 달라졌을 때만 화면 갱신
async function syncBirthdayFromServer(){
  const st=await getUserSettings().catch(()=>null);
  if(!st)return;
  const sv=st.birthday||'';
  if(sv===getBirthdayMD())return;
  _setBirthdayLocal(sv);
  _refreshBirthdayUI();
}
// ── 생일 당일 인사배너 전용 프롬프트 ── 오프 전용 프롬프트(buildVacationGreetingPrompt)와 같은 형식의 {dataContext,sys} 반환.
// 평가성 정보(할일/습관/리듬)는 배제하고 축하만. 오프 기간(여행 등)과 겹치면 그 일정명을 한 번 녹임.
function buildBirthdayGreetingPrompt(section,vacationEvent,weather,dataDate,dk,allMemos){
  const weatherDesc=_greetingWeatherDesc(weather);
  const pickedMemos=section==='dawn'?[]:_pickRandom(allMemos,3); // 새벽엔 dk가 전날이라 메모 제외
  const now=new Date();
  const sectionLabel={dawn:'새벽(자정을 막 넘겨 생일이 시작된 시점)',morning:'아침',afternoon:'오후',night:'저녁'};
  const dataContext=[
    `오늘은 ${DAYS[now.getDay()]}요일이고, ${BIRTHDAY_CALL_NAME}의 생일이에요.`,
    weatherDesc,
    getUserProfileContext(),
    vacationEvent?`(참고용, 출력 금지) 지금은 "${vacationEvent.text}" 일정 중이에요(${vacationEvent.dayIndex}일째, 총 ${vacationEvent.totalDays}일).`:'',
    _greetingMemoLine(pickedMemos)
  ].filter(Boolean).join('\n');
  const sys=`당신은 날씨와 하루의 결을 살필 줄 아는 따뜻한 하루 비서예요. 오늘은 사용자의 생일이에요. ${sectionLabel[section]} 시점에 어울리는 짧은 생일 축하 인사를 건네요.

**분량 제한 (반드시 지킬 것):**
${GREETING_LENGTH_RULE}

**생일 전용 원칙:**
- 첫 문장은 생일을 진심으로 축하하는 말로 시작해요. 호칭은 "${BIRTHDAY_CALL_NAME}"을 쓰되 한 번만.
- 할일 완료/미완료, 습관 체크, 리듬(시간 기록) 등 "얼마나 했는지"를 나타내는 평가성 정보는 절대 언급하지 말 것 — 오늘은 평가 없이 축하만.
- 나이나 "몇 번째 생일"은 알 수 없으니 언급하지 말 것.
${vacationEvent?`- 일정명(${vacationEvent.text})과 지금 그 시간 속에 있다는 사실을 자연스럽게 한 번 녹여내요(기계적인 "n일째" 표현은 금지).\n`:''}- 오늘은 온전히 본인을 위한 날이라는 느긋하고 포근한 분위기로. 서두르거나 재촉하는 말은 금지.

기타 규칙:
${GREETING_WEATHER_SEASON_RULE('날씨/계절/메모 등에서 느껴지는 분위기를 한 줄 정도 자연스럽게 녹여요.')}
${GREETING_CONDITION_RULE}
${GREETING_OUTPUT_RULE}
- 이모지 1-2개 (🎂 🎉 같은 축하 이모지 가능)`;
  return {dataContext,sys};
}

function getSection(){
  const slot=getHomeTimeSlot();
  if(slot==='dawn')return 'dawn';
  if(slot==='morning_1'||slot==='morning_2')return 'morning';
  if(slot==='afternoon_1'||slot==='afternoon_2')return 'afternoon';
  return 'night';
}

// 시간대별 인사 제목 후보 — 같은 날 같은 슬롯에서는 항상 같은 제목이 나오도록 날짜+슬롯을 시드로 고름
// (홈을 다시 그릴 때마다 제목이 바뀌어 깜빡이는 것 방지. 슬롯이 바뀌면 새 제목).
const HOME_GREETING_POOL={
  morning:['좋은 아침이에요','오늘도 좋은 하루예요','활기찬 하루 보내요','상쾌한 아침이에요'],
  afternoon:['잘 하고 있어요','오늘도 순항 중이에요','좋은 흐름이에요','한창인 하루예요'],
  night:['오늘도 수고했어요','오늘 하루도 애쓰셨어요','하루를 잘 마무리해요','편안한 저녁 되세요'],
  dawn:['오늘 하루도 잘 보내셨어요','하루를 잘 채워내셨어요','오늘도 무사히 지나갔어요','편안한 밤 되세요']
};
function _homeGreetingTitle(section,isBday){
  const pool=isBday
    ?['생일 축하해요, '+BIRTHDAY_CALL_NAME,BIRTHDAY_CALL_NAME+', 생일 축하해요','오늘은 '+BIRTHDAY_CALL_NAME+'의 날이에요']
    :(HOME_GREETING_POOL[section]||['좋은 하루예요']);
  return pool[dateSeedIndex(dateKey(getLogicalDate())+'|'+getHomeTimeSlot(),pool.length)];
}
// 상단 시계 줄(오전/오후 시:분 · 요일 · 날씨 배지 자리) — 날씨 배지 span은 loadHomeGreeting이 채우므로 이미 채워진 값은 보존.
function _homeClockText(){
  const now=new Date(),h=now.getHours();
  return (h<12?'오전':'오후')+' '+(h%12||12)+':'+String(now.getMinutes()).padStart(2,'0');
}
// 새벽 페이지 마스트헤드의 시각·날씨(#dw-time/#dw-weather) — 상단 시계와 같은 값을 따라간다
function _syncDawnMast(weatherTxt){
  const t=document.getElementById('dw-time');if(t)t.textContent=_homeClockText();
  if(weatherTxt){const w=document.getElementById('dw-weather');if(w)w.textContent=weatherTxt.trim();}
}
function updateHomeClock(){
  _syncDawnMast();
  const timeEl=document.getElementById('home-time');
  if(!timeEl)return;
  const now=new Date();
  const ap=now.getHours()<12?'오전':'오후';
  const hh=now.getHours()%12||12;
  const keep=document.getElementById('home-weather-icon');
  const weatherTxt=keep?keep.textContent:'';
  timeEl.innerHTML=(getSection()==='morning'?'<i class="ti ti-sun" style="font-size:16px;vertical-align:-3px;margin-right:6px;" aria-hidden="true"></i>':'')+ap+' '+hh+':'+String(now.getMinutes()).padStart(2,'0')+' · '+DAYS[now.getDay()]+'요일 <span id="home-weather-icon"></span>';
  const fresh=document.getElementById('home-weather-icon');
  if(fresh)fresh.textContent=weatherTxt||(_homeWeatherCache?' '+_homeWeatherCache.icon+' '+_homeWeatherCache.temp+'°':'');
}
// 마지막으로 그린 슬롯 — 앱을 켜 둔 채 시간이 흘러 슬롯이 바뀐 걸 알아채기 위함
let _homeRenderedSlot='';
function renderHome(){
  const section=getSection();
  const isBday=isTodayBirthday();
  _homeRenderedSlot=getHomeTimeSlot();
  const hcard=document.getElementById('home-header-card');
  if(hcard){
    hcard.className='home-hcard '+(isBday?'birthday':section); // 생일엔 시간대별 배경 대신 생일 배경(index.html .home-hcard.birthday)
    hcard.style.display=(section==='dawn'&&!isBday)?'none':''; // 새벽엔 인사카드 대신 신문형 페이지(makeDawnPage)가 총평을 맡음
  }
  updateHomeClock();
  const termEl=document.getElementById('home-solar-term-line');
  if(termEl){
    const termInfo=getSolarTermLine();
    if(termInfo){
      termEl.textContent=termInfo.isEve
        ? `내일은 ${termInfo.term.name}(${termInfo.term.hanja})${_batchimSuffix(termInfo.term.name)} · ${termInfo.line}`
        : `${termInfo.term.name}(${termInfo.term.hanja}) · ${termInfo.line}`;
      termEl.style.display='block';
    }else{
      termEl.style.display='none';
    }
  }
  const greetEl=document.getElementById('home-greeting');
  if(greetEl)greetEl.textContent=_homeGreetingTitle(section,isBday);
  const subEl=document.getElementById('home-greeting-sub');
  // 캐시된 인사말이 있으면 로딩 문구 없이 바로 표시(깜빡임 방지), 없을 때만 로딩 문구
  if(subEl){
    const cached=_greetingFromCache(_greetingCacheKey(section));
    subEl.textContent=cached?cached.text:'잠깐만요...';
  }
  renderHomeHeaderExtra();
  renderHomeBody(section);
  loadHomeGreeting(section);
  const readingBtn=document.querySelector('.reading-icon-btn');
  if(readingBtn)readingBtn.classList.toggle('sw-active',_swRunning||_cswRunning);
}
// 홈이 화면에 열려 있을 때만 최신 상태로 다시 그림 — 동기화가 끝난 직후(syncAll)와 앱 복귀(visibilitychange)에서 호출.
// - 슬롯이 바뀌었으면(예: 오전에 켜 둔 앱을 오후에 다시 염) 인사카드·본문 전체를 새로 그림.
// - 같은 슬롯이면 시계와 본문만 갱신. 홈 안에서 입력 중(칩 입력창 등)이면 입력이 날아가지 않게 본문은 건드리지 않음.
function refreshHomeIfOpen(){
  const vh=document.getElementById('v-home');
  if(!vh||!vh.classList.contains('on'))return;
  if(getHomeTimeSlot()!==_homeRenderedSlot){renderHome();return;}
  updateHomeClock();
  const body=document.getElementById('home-body');
  const ae=document.activeElement;
  if(body&&ae&&body.contains(ae)&&/^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName))return;
  renderHomeBody(getSection());
}

// ══════════════════════════════════════════════════════════
// ██ 오전 홈 ██
// 기상 등록 → 헤더(기상/취침 칩·한 줄 메모) → 브리핑 카드 → 오전에 하면 좋은 일(3) → 아침 식사 → 시간 배분 → 리듬 배너.
// 기상 등록 전엔 대기 카드만 보이고, 10시가 넘으면 등록 없이도 열림. 브리핑은 예약 작업이 ai_cache(morning_brief_날짜)에 JSON으로 남김.
// 제안은 앱 안의 규칙(최근 4주 오전 기록·습관 공백) + 하루 한 번 API 추천 1개(ai_cache morning_picks_날짜 캐시).
// ══════════════════════════════════════════════════════════
const MORNING_FALLBACK_HOUR=10; // 기상 등록이 없어도 이 시각부터는 오전 홈을 열어 줌
let _mhPlanOpen=false; // 시간 배분 카드 펼침 상태(재렌더에도 유지)
let _mpsPick=null,_mpsChoices=[],_mpsSel=0,_mpsPal='orange'; // 제안 시작 시트 상태
function isMorningStarted(){
  return !!getSleep(dateKey(getLogicalDate())).wake||new Date().getHours()>=MORNING_FALLBACK_HOUR;
}
// 기상 시각이 저장된 직후 공통 후처리 — 아침기상 습관 자동체크 → 수면점수 입력 → 홈 갱신.
// "아침기상" 습관은 목표시각이 설정돼 있고 확정한 기상시각이 그 이내일 때만 자동 체크(늦게 일어난 날은 정직하게 체크 안 함).
// 이미 수기로 체크해 둔 걸 끄지는 않음 — checkHabitDirect의 "이미 켜져있으면 그대로 둠" 원칙.
function _onWakeSaved(dk,v){
  const goal=getHabitGoal('wake');
  if(goal&&goal.goalTime&&v<=goal.goalTime)checkHabitDirect('wake',dk,v);
  maybePromptSleepScoreAfterWake(dk);
  if(getSleepScore(dk)!=null)_offerHomeAfterWake(dk); // 점수 창이 뜨는 경우엔 점수 저장 뒤(confirmSleepScore)에 안내
  renderHomeHeaderExtra();
  refreshHomeIfOpen();
}
function registerWakeNow(){
  const n=new Date();
  applySleepTime(dateKey(getLogicalDate()),'wake',pad(n.getHours())+':'+pad(n.getMinutes()));
}
function openTimeFromHome(t){
  currentDate=getLogicalDate(); // 시각 모달은 currentDate 기준으로 저장 — 홈에선 항상 오늘로 맞춤
  openTimeModal(t);
}
// 홈이 아닌 화면에서 기상을 등록했을 때, 점수까지 끝난 뒤 "이동" 안내 토스트를 잠깐 띄움.
let _wakeHomeTimer=null;
function _offerHomeAfterWake(dk){
  if(dk!==dateKey(getLogicalDate())||getHomeTimeSlot().indexOf('morning')!==0)return;
  const vh=document.getElementById('v-home');
  if(vh&&vh.classList.contains('on'))return;
  const t=document.getElementById('wake-home-toast');if(!t)return;
  t.classList.add('on');
  clearTimeout(_wakeHomeTimer);
  _wakeHomeTimer=setTimeout(()=>t.classList.remove('on'),6000);
}
function goHomeFromWake(){
  clearTimeout(_wakeHomeTimer);
  const t=document.getElementById('wake-home-toast');if(t)t.classList.remove('on');
  goHome();
}

// ── 헤더 카드 보조 영역: 날짜 줄 오른쪽 아이콘 칩(기상 시각·수면 점수) + 한 줄 입력(메모 저장) + 오늘 메모 박스
function renderHomeHeaderExtra(){
  const el=document.getElementById('home-hcard-extra'),chips=document.getElementById('home-hcard-chips');
  if(!el||!chips)return;
  if(getSection()!=='morning'){el.innerHTML='';el.style.display='none';chips.innerHTML='';return;}
  const dk=dateKey(getLogicalDate()),sl=getSleep(dk);
  chips.innerHTML=`<button class="mh-chip" onclick="${sl.wake?"openTimeFromHome('wake')":'registerWakeNow()'}" aria-label="기상 시각"><i class="ti ti-sunrise" aria-hidden="true"></i>${sl.wake?escapeHtml(sl.wake):'--:--'}</button>`
    +`<button class="mh-chip mint" onclick="promptSleepScore('${dk}')" aria-label="수면 점수"><i class="ti ti-moon-stars" aria-hidden="true"></i>${sl.score!=null?sl.score:'--'}</button>`;
  const memos=getMemos(dk);
  let h='';
  if(memos.length)h+=`<div class="mh-memo-box"><i class="ti ti-pencil" aria-hidden="true"></i><span>${escapeHtml(memos[memos.length-1].text||'')}</span></div>`;
  if(!memos.length)h+='<div class="mh-memo-row"><input type="text" id="mh-memo-inp" class="mh-memo-inp" placeholder="오늘은 어떤 하루를 보내고 싶으세요?" maxlength="200" onkeydown="if(event.key===\'Enter\'&&!event.isComposing)submitMorningMemo()"><button class="mh-memo-send" onclick="submitMorningMemo()" aria-label="메모 저장"><i class="ti ti-send" aria-hidden="true"></i></button></div>';
  el.innerHTML=h;el.style.display='block';
}
function submitMorningMemo(){
  const inp=document.getElementById('mh-memo-inp');
  const text=inp?inp.value.trim():'';
  if(!text)return;
  const dk=dateKey(getLogicalDate()),memos=getMemos(dk);
  memos.push(newMemoItem(text));
  saveMemos(dk,memos);
  renderHomeHeaderExtra();
  showToast('메모를 저장했어요');
}

// ── 브리핑(JSON) 읽기 — {condition,one,meal,plan[]}
let _mbrief={dk:null,state:'idle',data:null,at:0};
const MH_CAT_PAL={exercise:'pink',rest:'mint',note:'yellow',home:'lime',work:'sky',enjoy:'lavender',meal:'mint',appointment:'orange',groom:'rose'};
function _mhGuessCat(t){
  if(/운동|바레|헬스|러닝|산책|홈트|스트레칭/.test(t))return 'exercise';
  if(/정리|청소|세탁|설거지/.test(t))return 'home';
  if(/독서|책|드라마|영화|일기/.test(t))return 'enjoy';
  if(/업무|DR|블로그|인스타|카페|촬영/.test(t))return 'work';
  if(/식사|점심|저녁|아침|간식/.test(t))return 'meal';
  return '';
}
function _mhParsePlanItem(x){
  if(typeof x==='string'){
    const m=x.trim().match(/^(\d{1,2}:\d{2})\s+(.+)$/);
    if(!m)return null;
    return {t:m[1],title:m[2],sub:'',cat:_mhGuessCat(m[2])};
  }
  if(x&&typeof x==='object'&&/^\d{1,2}:\d{2}$/.test(x.t||'')&&typeof x.title==='string'&&x.title.trim()){
    const title=x.title.trim();
    return {t:x.t,title,sub:typeof x.sub==='string'?x.sub.trim():'',cat:MH_CAT_PAL[x.cat]||x.cat==='meal'?x.cat:_mhGuessCat(title)};
  }
  return null;
}
// 브리핑 JSON: {mood,condition,one,one_sub,meal,plan:[{t,title,sub,cat}]} — 문자열 plan("09:30 바레")도 허용
function _mhParseBrief(raw){
  try{
    const o=typeof raw==='string'?JSON.parse(raw):raw;
    if(!o||typeof o!=='object')return null;
    const s=v=>typeof v==='string'&&v.trim()?v.trim():'';
    const out={mood:s(o.mood).slice(0,10),condition:s(o.condition),one:s(o.one),one_sub:s(o.one_sub),meal:s(o.meal),
      plan:Array.isArray(o.plan)?o.plan.map(_mhParsePlanItem).filter(Boolean).slice(0,8):[]};
    return (out.condition||out.one||out.meal||out.plan.length)?out:null;
  }catch(e){return null;}
}
async function loadMorningBrief(){
  const dk=dateKey(getLogicalDate());
  if(_mbrief.dk===dk&&(_mbrief.state==='ready'||_mbrief.state==='loading'))return;
  if(_mbrief.dk===dk&&_mbrief.state==='none'&&Date.now()-_mbrief.at<120000)return; // 아직 없으면 2분 간격으로만 다시 확인
  const cached=_mhParseBrief(_bcGet('mbrief2'));
  if(cached){_mbrief={dk,state:'ready',data:cached,at:Date.now()};return;}
  _mbrief={dk,state:'loading',data:null,at:Date.now()};
  let data=null;
  try{const raw=await aiCacheGet('morning_brief_'+dk);if(raw)data=_mhParseBrief(raw);}catch(e){}
  if(data){_bcSet('mbrief2',data);_mbrief={dk,state:'ready',data,at:Date.now()};}
  else _mbrief={dk,state:'none',data:null,at:Date.now()};
  if(data)refreshHomeIfOpen();
}

// ── 최근 4주 오전(12시 전 시작) 리듬 집계 — 하루에 한 번만 계산
let _mhHistCache=null;
function _morningHistory(){
  const today=dateKey(getLogicalDate());
  if(_mhHistCache&&_mhHistCache.dk===today)return _mhHistCache.v;
  const cats={},subs={},base=getLogicalDate();
  for(let i=1;i<=28;i++){
    const d=new Date(base);d.setDate(d.getDate()-i);
    getRhythmBlocks(dateKey(d)).forEach(b=>{
      if(!b||!b.start||b.start>='12:00'||b.start<'04:00')return;
      cats[b.cat]=(cats[b.cat]||0)+1;
      if(b.text){const k=b.cat+'|'+b.text;subs[k]=(subs[k]||0)+1;}
    });
  }
  const v={cats,subs};_mhHistCache={dk:today,v};return v;
}
function _topSub(hist,cat){
  let best=null;
  Object.keys(hist.subs).forEach(k=>{if(k.startsWith(cat+'|')&&(!best||hist.subs[k]>best.n))best={sub:k.slice(cat.length+1),n:hist.subs[k]};});
  return best;
}
// 습관이 마지막으로 체크된 뒤 지난 일수(오늘 체크했으면 0, max일 안에 없으면 max)
function _habitGapDays(habitId,max){
  const d=getLogicalDate();
  for(let i=0;i<max;i++){
    if(getHabitChecks(weekKey(d))[habitId+'-'+(monIdx(d))])return i;
    d.setDate(d.getDate()-1);
  }
  return max;
}
const MH_READ_COOLDOWN_DAYS=3; // 독서 제안은 "종종" — 한 번 보여준 뒤 최소 이 일수는 쉼
function _mhReadingAllowed(dk){
  const last=S.get('mh_read_shown');
  if(!last||last===dk)return true;
  return Math.round((new Date(dk)-new Date(last))/86400000)>=MH_READ_COOLDOWN_DAYS;
}
// 오전 제안 후보 — [{cat,sub,title,reason,score,cid?,kind?}] 점수순. 이미 오늘 시작한 활동은 제외.
function computeMorningCandidates(dk){
  const hist=_morningHistory(),todayBlocks=getRhythmBlocks(dk),habits=getActiveHabits();
  const hasHabit=id=>habits.some(h=>h.id===id);
  const doneToday=(cat,sub)=>todayBlocks.some(b=>b&&b.cat===cat&&(!sub||b.text===sub||cat==='exercise'));
  const out=[];
  // 운동 — 최근 4주 오전에 가장 자주 한 종류
  if(!doneToday('exercise')){
    const top=_topSub(hist,'exercise'),n=hist.cats.exercise||0;
    out.push({cat:'exercise',sub:top?top.sub:'',score:20+Math.min(n,8)*4,
      reason:top&&top.n>=2?`최근 4주 오전에 ${top.sub} ${top.n}번 했어요`:'오늘 운동은 아직이에요'});
  }
  // 정리 — 습관 공백이 길수록, 월요일 오전 패턴이 있으면 가산
  if(hasHabit('tidy')&&!doneToday('home','정리')){
    const gap=_habitGapDays('tidy',14);
    if(gap>=3){
      const mon=getLogicalDate().getDay()===1&&(hist.subs['home|정리']||0)>=2;
      out.push({cat:'home',sub:'정리',score:30+gap+(mon?8:0),reason:gap>=14?'2주 넘게 정리 기록이 없어요':`정리한 지 ${gap}일째예요`});
    }
  }
  // 독서 — 읽는 책이 있고 기록이 한동안 없을 때, 쿨다운 안에서만
  if(hasHabit('reading')&&_mhReadingAllowed(dk)){
    const book=_getOngoingReadingWithCid()[0],gap=_habitGapDays('reading',30);
    if(book&&gap>=3&&!todayBlocks.some(b=>b&&b.cat==='enjoy'&&b.contentCid===book.cid)){
      out.push({cat:'enjoy',kind:'book',cid:book.cid,sub:book.title,score:34+Math.min(gap,14),
        reason:gap>=30?'독서 기록이 한 달 넘게 쉬고 있어요':`독서 기록이 ${gap}일째 쉬고 있어요`});
    }
  }
  // 드라마·영화 — 아침에 이어 본 적이 여러 번 있을 때만
  const ew=(hist.cats.enjoy||0);
  const watch=_getOngoingWatchingWithCid()[0];
  if(watch&&ew>=3&&!todayBlocks.some(b=>b&&b.cat==='enjoy'&&b.contentCid===watch.cid)){
    out.push({cat:'enjoy',kind:'watch',cid:watch.cid,sub:watch.title,score:18+Math.min(ew,6),reason:`아침에 ${ew}번 이어 봤어요`});
  }
  // 컨디션이 낮은 날 — 가볍게 쉬어가기
  const sc=getSleepScore(dk);
  if(sc!=null&&sc<60&&!doneToday('rest')){
    out.push({cat:'rest',sub:'낮잠',score:32,reason:`수면 점수 ${sc}점, 무리하지 않아도 돼요`});
  }
  out.forEach(c=>{
    const cat=RHYTHM_CATS[c.cat];
    c.title=c.kind==='book'?'독서 · 책 읽기':c.kind==='watch'?'감상 · 이어 보기':cat.label+(c.sub?' · '+c.sub:'');
    c.icon=c.kind==='book'?'ti-book':cat.icon;
  });
  return out.sort((a,b)=>b.score-a.score);
}

// ── 하루 한 번 API 추천 1개 — 등록된 할 일·최근 생활을 보고 규칙이 놓친 것을 보충
let _mhAi={dk:null,state:'idle',pick:null};
function _mhValidAiPick(o){
  if(!o||typeof o!=='object')return null;
  if(o.todoCid){ // 오늘 할 일 기반 추천 — 아직 안 끝난 그 투두가 있을 때만 유효. 누르면 해당 투두 완료 체크로 연결.
    const t=getTodos(dateKey(getLogicalDate())).find(x=>x&&x.cid===o.todoCid&&!x.done&&!x.isEvent);
    const reason=typeof o.reason==='string'?o.reason.trim().slice(0,40):'';
    if(!t||!reason)return null;
    const nm=(parseTodoTextParts(t.text).parts[0]||t.text||'').slice(0,20);
    return {cat:'todo',kind:'todo',todoCid:t.cid,sub:nm,reason,score:0,ai:true,pal:'sky',icon:'ti-checkbox',title:'할 일 · '+nm,raw:{todoCid:t.cid,reason}};
  }
  const cat=o.cat,sub=typeof o.sub==='string'?o.sub.trim().slice(0,12):'',reason=typeof o.reason==='string'?o.reason.trim().slice(0,40):'';
  if(!RHYTHM_CATS[cat]||cat==='appointment'||!reason)return null;
  return {cat,sub,reason,score:0,ai:true,icon:RHYTHM_CATS[cat].icon,title:RHYTHM_CATS[cat].label+(sub?' · '+sub:''),raw:{cat,sub,reason}};
}
async function loadMorningAiPick(rulePicks){
  const dk=dateKey(getLogicalDate());
  if(_mhAi.dk===dk&&_mhAi.state!=='idle')return;
  const local=_bcGet('mpick');
  if(local){const p=_mhValidAiPick(local);_mhAi={dk,state:p?'ready':'none',pick:p};return;}
  _mhAi={dk,state:'loading',pick:null};
  let pick=null;
  try{
    const raw=await aiCacheGet('morning_picks_'+dk);
    if(raw)pick=_mhValidAiPick(JSON.parse(raw));
    if(!pick&&getClaudeKey()){
      const todoSrc=getTodos(dk).filter(t=>!t.isEvent&&!t.done&&t.cid).slice(0,8);
      const todos=todoSrc.map((t,i)=>(i+1)+'. '+(parseTodoTextParts(t.text).parts[0]||t.text));
      const events=getTodos(dk).filter(t=>t.isEvent).slice(0,6).map(t=>(t.eventTime||'종일')+' '+(parseTodoTextParts(t.text).parts[0]||t.text));
      const hist=_morningHistory();
      const ctx=`오늘 할 일(번호): ${todos.join(' / ')||'없음'}\n오늘 일정: ${events.join(', ')||'없음'}\n최근 4주 오전 기록 횟수: ${Object.keys(hist.cats).map(k=>(RHYTHM_CATS[k]?RHYTHM_CATS[k].label:k)+' '+hist.cats[k]).join(', ')||'없음'}\n수면 점수: ${getSleepScore(dk)!=null?getSleepScore(dk):'미기록'}\n이미 제안한 것: ${rulePicks.map(p=>p.title).join(', ')||'없음'}`;
      const sys='너는 생활 리듬 앱의 아침 코치야. 오전(12시 전)에 하면 좋을 것 1개를 골라 JSON 한 줄로만 답해. 오늘 할 일 중 오전에 끝내면 좋은 게 있으면 그 번호로 {"todo":번호,"reason":"근거 한 줄 25자 이내"}, 없으면 활동으로 {"cat":"exercise|rest|note|home|enjoy","sub":"활동명 10자 이내","reason":"근거 한 줄 25자 이내"}. 할 일 번호는 목록에 있는 것만 쓰고, 할 일과 무관한 활동을 할 일에 엮지 마. 이미 제안한 것과 겹치지 말고, 코드블록·설명 없이 JSON만.';
      const txt=await callClaude(sys,[{role:'user',content:ctx}],200);
      const m=txt&&txt.match(/\{[\s\S]*\}/);
      if(m){
        const o=JSON.parse(m[0]);
        if(o.todo!=null){const t=todoSrc[Number(o.todo)-1];o.todoCid=t&&t.cid;}
        pick=_mhValidAiPick(o);if(pick)aiCacheSet('morning_picks_'+dk,JSON.stringify(pick.raw));
      }
    }
  }catch(e){pick=null;}
  if(pick)_bcSet('mpick',pick.raw);
  _mhAi={dk,state:pick?'ready':'none',pick};
  if(pick)refreshHomeIfOpen();
}
// 화면에 보일 3개 — 규칙 상위 2개 + API 추천(없으면 규칙 3번째). 독서 제안은 보여준 날을 기록해 쿨다운에 사용.
let _mhPicks=[];
function getMorningPicks(dk){
  const rules=computeMorningCandidates(dk);
  loadMorningAiPick(rules.slice(0,3));
  let picks=rules.slice(0,2);
  const ai=_mhAi.pick&&_mhValidAiPick(_mhAi.pick.raw); // 투두가 그 사이 완료됐으면 빠짐
  if(ai&&!picks.some(p=>p.cat===ai.cat&&p.sub===ai.sub))picks.push(ai);
  rules.slice(2).forEach(r=>{if(picks.length<3)picks.push(r);});
  picks=picks.slice(0,3);
  if(picks.some(p=>p.kind==='book'))S.set('mh_read_shown',dk);
  _mhPicks=picks;
  return picks;
}

// ── 카드 조립
function _mhEl(html,cls){const d=document.createElement('div');d.className=cls;d.innerHTML=html;return d;}
function makeMorningHome(){
  const frag=document.createDocumentFragment();
  const dk=dateKey(getLogicalDate());
  if(!isMorningStarted()){
    const w=_mhEl(`<div class="mh-wait-ic"><i class="ti ti-sun" aria-hidden="true"></i></div>
      <div class="mh-wait-t">기상을 등록하면 오전 홈이 열려요</div>
      <button class="mh-main-btn" onclick="registerWakeNow()">지금 일어났어요</button>
      <button class="mh-sub-link" onclick="openTimeFromHome('wake')">다른 시각으로 입력</button>`,'mh-card mh-wait');
    frag.appendChild(w);
    frag.appendChild(makeTodayRhythmBanner());
    return frag;
  }
  loadMorningBrief();
  const ready=_mbrief.dk===dk&&_mbrief.state==='ready'&&_mbrief.data,B=ready?_mbrief.data:null;
  // 브리핑: 컨디션(민트) + 오늘의 한 가지(노랑) 1:1 배너
  if(B&&(B.condition||B.one)){
    frag.appendChild(_mhEl('아침 브리핑','mh-blabel'));
    const moodPal=B.mood==='좋음'?'mint':B.mood==='보통'?'sky':'lavender';
    let g='';
    if(B.condition)g+=`<div class="mh-tile ${moodPal}"><span class="mh-tile-h">컨디션</span>${B.mood?`<span class="mh-tile-big">${escapeHtml(B.mood)}</span>`:''}<span class="mh-tile-s">${escapeHtml(B.condition)}</span></div>`;
    if(B.one)g+=`<div class="mh-tile yellow"><span class="mh-tile-h"><i class="ti ti-sparkles" style="font-size:18px" aria-hidden="true"></i>오늘의 한 가지</span><span class="mh-tile-t">${escapeHtml(B.one)}</span>${B.one_sub?`<span class="mh-tile-s">${escapeHtml(B.one_sub)}</span>`:''}</div>`;
    frag.appendChild(_mhEl(g,'mh-grid'+((B.condition&&B.one)?'':' one')));
  }else{
    frag.appendChild(_mhEl(`<span style="color:var(--ts)"><i class="ti ti-clock" style="font-size:18px" aria-hidden="true"></i></span><div><div style="font-size:var(--main-text-size);font-weight:600">아침 브리핑을 기다리고 있어요</div><div style="font-size:var(--dow-label-size);color:var(--ts);margin-top:2px">오늘 할 일, 오전 추천, 식사를 정리해서 곧 보여드릴게요</div></div>`,'mh-dash'));
  }
  // 오전에 하면 좋은 일 — 카드 하나 안에 카테고리 색 행
  const picks=getMorningPicks(dk);
  if(picks.length){
    const box=_mhEl('<div class="mh-box-h">오전에 하면 좋은 일</div>','mh-box');
    picks.forEach((p,i)=>{
      const c=RHYTHM_CATS[p.cat]||{icon:p.icon},k=p.pal||MH_CAT_PAL[p.cat]||'orange',isTodo=p.kind==='todo';
      const row=document.createElement('div');row.className='mh-pick';
      row.style.background=`rgba(var(--pal-${k}-rgb),0.35)`;
      row.innerHTML=`<div class="mh-pick-ic" style="color:var(--pal-${k}-text,var(--tp));"><i class="ti ${p.icon||c.icon}" aria-hidden="true"></i></div>
        <div class="mh-pick-body"><div class="mh-pick-t">${escapeHtml(p.title)}</div><div class="mh-pick-r">${escapeHtml(p.reason)}</div></div>${isTodo?'<span class="mh-pick-chk" aria-label="완료 체크"></span>':'<i class="ti ti-chevron-right" style="font-size:18px;color:var(--ts)" aria-hidden="true"></i>'}`;
      row.addEventListener('click',()=>isTodo?completeMorningTodoPick(i):openMorningPick(i));
      box.appendChild(row);
    });
    frag.appendChild(box);
  }
  // 오늘 식사(아침) + 브리핑 코멘트
  const meals=getMeals(dk),bt=meals.breakfast_time,menu=(meals.breakfast||'').trim();
  // 체크하면 체크박스 자리가 시간 알약으로 바뀜(오늘 탭 식사 배너의 .meal-time-tag와 같은 방식) — 좁은 칸에서 두 개를 같이 두지 않기 위함
  const mealBox=_mhEl(`<div class="mh-box-h"><span>오늘 식사</span><span style="color:var(--pal-lime-text)"><i class="ti ti-tools-kitchen-2" style="font-size:18px" aria-hidden="true"></i></span></div>
    <div class="mh-meal-row"><span class="mh-meal-pill">아침</span><span class="mh-meal-menu${menu?'':' dim'}">${menu?escapeHtml(menu):'식사 계획 없음'}</span>${bt?`<span class="mh-time-pill">${tabularTimeHtml(bt)}</span>`:'<button class="mh-check" aria-label="아침 식사 체크"><span class="mh-check-c"></span></button>'}</div>
    ${B&&B.meal?`<div class="mh-meal-note">${escapeHtml(B.meal)}</div>`:''}`,'mh-box');
  const chk=mealBox.querySelector('.mh-check');
  if(chk)chk.addEventListener('click',()=>{recordMealTime(dk,'breakfast');refreshHomeIfOpen();});
  frag.appendChild(mealBox);
  // 오늘의 시간 배분(접힘) — 점이 달린 세로 타임라인
  if(B&&B.plan.length){
    const nowM=new Date().getHours()*60+new Date().getMinutes();
    const nx=B.plan.find(x=>{const[h,m]=x.t.split(':').map(Number);return h*60+m>nowM;});
    const pl=_mhEl(`<button class="mh-plan-h"><span class="mh-plan-hl"><span class="mh-box-h" style="display:inline">오늘의 시간 배분</span><span class="mh-plan-sum">${B.plan.length}단계${nx?' · 다음 '+escapeHtml(nx.t)+' '+escapeHtml(nx.title):''}</span></span><i class="ti ti-chevron-down mh-plan-chev" aria-hidden="true"></i></button>
      <div class="mh-plan-b">${B.plan.map((x,i)=>{const k=MH_CAT_PAL[x.cat]||'orange';return `<div class="mh-tl">${i<B.plan.length-1?'<div class="mh-tl-line"></div>':''}<div class="mh-tl-dot" style="background:rgba(var(--pal-${k}-rgb),1)"></div><div class="mh-tl-r"><span class="mh-tl-t">${escapeHtml(x.t)}</span><span class="mh-tl-n">${escapeHtml(x.title)}</span></div>${x.sub?`<div class="mh-tl-s">${escapeHtml(x.sub)}</div>`:''}</div>`;}).join('')}</div>`,'mh-box mh-plan'+(_mhPlanOpen?' open':''));
    pl.querySelector('.mh-plan-h').addEventListener('click',()=>{_mhPlanOpen=!_mhPlanOpen;pl.classList.toggle('open',_mhPlanOpen);});
    frag.appendChild(pl);
  }
  frag.appendChild(makeTodayRhythmBanner());
  return frag;
}

// ── 제안 시작 시트: 카테고리는 고정, 안에서 세부 칩만 고름. 시작을 누르면 지금 시각으로 리듬에 바로 연동.
function openMorningPick(i){
  const p=_mhPicks[i];if(!p)return;
  _mpsPick=p;
  const c=RHYTHM_CATS[p.cat],k=MH_CAT_PAL[p.cat]||'orange';
  let lab='세부 선택';
  if(p.cat==='enjoy'){
    _mpsChoices=_getOngoingReadingWithCid().slice(0,4).map(b=>({label:'독서 - '+b.title,cid:b.cid,kind:'book'}))
      .concat(_getOngoingWatchingWithCid().slice(0,4).map(w=>({label:(w.cat==='drama'?'드라마':'영화')+' - '+w.title,cid:w.cid,kind:'watch'})));
    if(p.kind==='watch')_mpsChoices.sort((a,b)=>(a.kind==='watch'?-1:1)-(b.kind==='watch'?-1:1));
    document.getElementById('mps-sub').textContent='감상 · 콘텐츠 허브';
    lab=p.kind==='watch'?'보는 중인 작품':'읽는 중인 책';
  }else{
    _mpsChoices=(RHYTHM_QUICK_CHOICES[p.cat]||[]).map(x=>({label:x.label}));
    document.getElementById('mps-sub').textContent=c.label;
  }
  _mpsSel=Math.max(0,_mpsChoices.findIndex(x=>p.cid?x.cid===p.cid:x.label===p.sub));
  document.getElementById('mps-title').textContent=p.title;
  document.getElementById('mps-lab').textContent=lab;
  const ic=document.getElementById('mps-ic');
  ic.style.background=`rgba(var(--pal-${k}-rgb),0.55)`;ic.style.color=`var(--pal-${k}-text,var(--tp))`;
  ic.innerHTML=`<i class="ti ${p.icon||c.icon}" aria-hidden="true"></i>`;
  _mpsPal=k;
  _renderMpsChips();
  openSheet('morning-pick-sheet');
}
function _renderMpsChips(){
  const el=document.getElementById('mps-chips');
  if(!_mpsChoices.length){el.innerHTML='<div class="mh-tx mh-dim">바로 시작할 수 있어요</div>';return;}
  el.innerHTML=_mpsChoices.map((x,i)=>`<button class="mps-chip${i===_mpsSel?' on':''}" style="${i===_mpsSel?`background:rgba(var(--pal-${_mpsPal}-rgb),0.8);color:var(--pal-${_mpsPal}-text,var(--tp));border-color:var(--pal-${_mpsPal}-border,transparent);`:''}" onclick="_mpsSel=${i};_renderMpsChips()">${escapeHtml(x.label)}</button>`).join('');
}
// 할 일 기반 추천은 리듬 시작이 아니라 해당 투두 완료 체크로 연결
function completeMorningTodoPick(i){
  const p=_mhPicks[i];if(!p||!p.todoCid)return;
  const dk=dateKey(getLogicalDate()),idx=getTodos(dk).findIndex(t=>t&&t.cid===p.todoCid);
  if(idx<0)return;
  toggleTodoAt(dk,idx,p.todoCid);
  showToast('할 일을 완료했어요');
  refreshHomeIfOpen();
}
function startMorningPick(){
  const p=_mpsPick;if(!p)return;
  const ch=_mpsChoices[_mpsSel],dk=dateKey(getLogicalDate());
  if(p.cat==='enjoy'){
    if(!ch||!ch.cid){showToast('시작할 작품을 골라 주세요');return;}
    if(ch.kind==='book'){
      if(_swRunning){showToast('이미 진행 중인 독서가 있어요');return;}
      toggleStopwatch(ch.cid);
    }else{
      if(_cswSw.state.running){showToast('이미 진행 중인 감상이 있어요');return;}
      toggleContentStopwatch(ch.cid);
    }
  }else{
    const text=ch?ch.label:p.sub||'',n=new Date(),start=pad(n.getHours())+':'+pad(n.getMinutes()),cid=genCid();
    const blocks=getRhythmBlocks(dk);
    blocks.push({cat:p.cat,start,end:'',text,created:Date.now(),cid});
    saveRhythmBlocks(dk,blocks);
    onRhythmBlockCreated(p.cat,text,dk,start);
    checkRhythmOverlapOnStart(dk,cid);
  }
  closeSheet('morning-pick-sheet');
  showToast((ch&&ch.label?ch.label:p.title)+' 시작했어요');
  _mhHistCache=null;
  refreshHomeIfOpen();
}

// ═══════════════════════════════════════
// IIKOTO — JavaScript (Clean Rewrite)
// 순서: constants → storage → helpers → supabase → data → ui → events → init
// ═══════════════════════════════════════
// ██ 공용 유틸 (2/3 — 나머지는 리듬집계유틸, 별점위젯헬퍼 부근) — CONSTANTS~SUPABASE SYNC까지 ██

// ── CONSTANTS
const SUPA_URL='https://vqvpzrxmtpryzhontlxc.supabase.co';
const SUPA_KEY='eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZxdnB6cnhtdHByeXpob250bHhjIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODEwNTgxMjksImV4cCI6MjA5NjYzNDEyOX0.pbtq1UMPC7ylYM1H2xVa19C1TFlceLmEfEtkz3WK2VI';
// ── 앱 키(감사 P0-1 3단계, 2026-11-18 — A 방식: 기기마다 한 번 입력하는 비밀값) ──
// 모든 Supabase 요청에 x-client-info 헤더로 'iikoto|<앱 키>'를 실어 보냄. 서버는 마지막 '|' 조각의 sha256을
// 등록된 해시와 대조함(잠금 전환 전까지는 검사하지 않음). 이이타비는 'iitabi|<접근키>|<앱 키>'로 보내 앱 키가 항상 마지막 조각.
// 키 원문은 이 기기 localStorage(iikoto_app_key)에만 있고, 서버에는 해시만 등록함. 백업 파일에도 넣지 않음.
const APP_KEY_LS='iikoto_app_key';
function getAppKey(){const k=S.get(APP_KEY_LS);return typeof k==='string'?k.trim():'';}
function supaHeaders(extra){
  const h={'apikey':SUPA_KEY,'Authorization':'Bearer '+SUPA_KEY,...(extra||{})};
  const k=getAppKey();
  if(k&&!h['x-client-info'])h['x-client-info']='iikoto|'+k;
  return h;
}
// ── Web Push 구독 ──
// VAPID 공개키(비공개키는 Edge Function 쪽에만 존재, 클라이언트엔 절대 노출 안 함).
const VAPID_PUBLIC_KEY='BL9_A9IIRXzrxiz28IvKth5NQVRV_uEgVj-Efd3Ca-cUvuDeQZrXrLYx5PFQFpsy2McaMzNmx1-BI98-OzdtLWI';
function _urlBase64ToUint8Array(base64String){
  const padding='='.repeat((4-base64String.length%4)%4);
  const base64=(base64String+padding).replace(/-/g,'+').replace(/_/g,'/');
  const raw=atob(base64);
  const arr=new Uint8Array(raw.length);
  for(let i=0;i<raw.length;i++)arr[i]=raw.charCodeAt(i);
  return arr;
}
async function getExistingPushSubscription(){
  if(!('serviceWorker' in navigator)||!('PushManager' in window))return null;
  try{
    const reg=await navigator.serviceWorker.ready;
    return await reg.pushManager.getSubscription();
  }catch(e){return null;}
}
async function refreshPushStatusUI(){
  const lbl=document.getElementById('push-status-lbl');
  const btn=document.getElementById('push-toggle-btn');
  if(!lbl||!btn)return;
  if(!('serviceWorker' in navigator)||!('PushManager' in window)){
    lbl.textContent='이 환경에서는 알림을 지원하지 않아요';
    btn.style.display='none';
    return;
  }
  const sub=await getExistingPushSubscription();
  lbl.textContent=sub?'알림이 켜져 있어요':'알림이 꺼져 있어요';
  btn.textContent=sub?'알림 끄기':'알림 켜기';
}
// ── 재구독 만료 감지 및 자동 복구 ──
// iOS Safari는 pushsubscriptionchange 이벤트가 신뢰성 있게 발화되지 않아, 그 이벤트에 기대는 대신
// 앱을 열 때마다 "브라우저가 아는 구독"과 "서버(push_subscriptions)에 실제로 남아있는 구독"을 직접 대조한다.
// Edge Function이 발송 실패(410/404) 시 서버 쪽 구독을 이미 지우고 있으므로, 이 불일치가 곧 "만료됨" 신호다.
// 권한 자체는 이미 허용된 상태이므로 subscribe()는 사용자 제스처 없이도 호출 가능 — 조용히 자동 복구 시도.
async function checkAndRecoverPushSubscription(){
  if(!('serviceWorker' in navigator)||!('PushManager' in window))return;
  const sub=await getExistingPushSubscription();
  if(!sub)return; // 애초에 구독 안 한 상태면 감지 대상 아님(설정에서 수동으로 켜야 함)
  const rows=await supaFetch(`push_subscriptions?endpoint=eq.${encodeURIComponent(sub.endpoint)}&select=id`);
  // 조회 자체가 실패(null — 약한 신호, 서버 오류, 접근 거부)한 경우는 "서버에 없음"이 아니므로 아무것도 하지 않음(감사 P2-10 —
  // 예전엔 조회 실패도 '없음'으로 보고 멀쩡한 구독을 해지·재구독해 알림이 끊길 수 있었음)
  if(rows===null)return;
  if(rows.length)return; // 서버에도 정상 존재 — 문제 없음
  // 서버엔 없는데 브라우저만 구독 중인 상태 = 만료/삭제됨. 재구독 시도.
  try{
    const reg=await navigator.serviceWorker.ready;
    await sub.unsubscribe();
    const newSub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:_urlBase64ToUint8Array(VAPID_PUBLIC_KEY)});
    const json=newSub.toJSON();
    await supaUpsert('push_subscriptions','endpoint',[{endpoint:json.endpoint,p256dh:json.keys.p256dh,auth:json.keys.auth}]);
  }catch(e){
    console.warn('알림 재구독 자동 복구 실패',e);
  }
  refreshPushStatusUI();
}
async function togglePushSubscription(){
  const btn=document.getElementById('push-toggle-btn');
  if(btn)btn.disabled=true;
  try{
    const existing=await getExistingPushSubscription();
    if(existing){
      await supaFetch(`push_subscriptions?endpoint=eq.${encodeURIComponent(existing.endpoint)}`,'DELETE');
      await existing.unsubscribe();
      showToast('알림을 껐어요');
    }else{
      const perm=await Notification.requestPermission();
      if(perm!=='granted'){showToast('알림 권한이 필요해요');if(btn)btn.disabled=false;await refreshPushStatusUI();return;}
      const reg=await navigator.serviceWorker.ready;
      const sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:_urlBase64ToUint8Array(VAPID_PUBLIC_KEY)});
      const json=sub.toJSON();
      await supaUpsert('push_subscriptions','endpoint',[{endpoint:json.endpoint,p256dh:json.keys.p256dh,auth:json.keys.auth}]);
      showToast('알림을 켰어요');
    }
  }catch(e){console.error('push toggle 실패',e);showToast('알림 설정에 실패했어요');}
  if(btn)btn.disabled=false;
  await refreshPushStatusUI();
  await renderSettingsAlertSection(); // 전체 온오프가 바뀌면 개별 6개 토글의 비활성 표시도 즉시 갱신
}
const TMDB_KEY='6c78371ce15bb9d262938a66d5ef256e';
const KAKAO_KEY='33799426c5377181c89616f5b2154bf0';
const DAYS=['일','월','화','수','목','금','토']; // getDay() 순서(일요일 시작)
const DAYS_MON=['월','화','수','목','금','토','일']; // 월요일 시작 화면용(monIdx 순서)
const CATS=['drama','book','movie','music'];
const CAT_LABELS={drama:'드라마',book:'책',movie:'영화',music:'음악'};
const CAT_ICON_META={
  drama:{icon:'ti-device-tv',color:'var(--pal-pink-bg)',iconColor:'var(--pal-pink-text)'},
  book:{icon:'ti-book',color:'var(--pal-yellow-bg)',iconColor:'var(--pal-yellow-text)'},
  movie:{icon:'ti-movie',color:'var(--pal-sky-bg)',iconColor:'var(--pal-sky-text)'},
  music:{icon:'ti-music',color:'var(--pal-lime-bg)',iconColor:'var(--pal-lime-text)'}
};
const CONTENT_BAR_COLOR={drama:'var(--pal-pink-text)',book:'var(--pal-yellow-text)',movie:'var(--pal-sky-text)',music:'var(--pal-lime-text)'};
const CONTENT_DOT_COLOR={drama:'var(--pal-pink-border)',book:'var(--pal-yellow-border)',movie:'var(--pal-sky-border)',music:'var(--pal-lime-border)'};
// 콘텐츠 바/점(진한 톤, dawn 리포트 기반) 색상
function getCatBarColor(cat){
  return CONTENT_BAR_COLOR[cat]||'var(--tm)';
}
// 배경 없이 작은 점 단독으로 쓰이는 곳(오늘 본 콘텐츠 도트 등)엔 -text 대신 이 중간톤을 사용 — 월간탭 배지와 밝기 인상을 맞춤
function getCatDotColor(cat){
  return CONTENT_DOT_COLOR[cat]||'var(--tm)';
}
const HABIT_COLORS=['pink','lavender','yellow','lime','orange','sky','warmgray']; // 각 습관과 연동된 리듬 카테고리 색상에 맞춰 전면 재배정(아래 카탈로그 주석 참고). 커스텀 습관 순환 배정용 팔레트 순서는 이제 이 배열 순서를 그대로 따름.
// 습관 색상을 연동된 리듬 카테고리 색과 통일 — 리듬바(캘린더/타임라인 등 앱 전역)의
// 색이 곧 그 활동을 대표하는 색이므로, 습관 그리드에서도 같은 색이 나오면 "이 색=이 활동"이라는
// 인지가 한 번에 이어짐. 매칭 근거: 운동↔리듬exercise(pink), 정리↔리듬home(lime),
// 케어↔리듬groom/단장(orange), 일기↔리듬note/작업(yellow), 독서↔리듬enjoy/감상(lavender).
// 아침기상·영양제는 리듬 카테고리와 직접 연동되는 게 없어 리듬 팔레트와 안 겹치는 색(sky/warmgray)을 배정.
const HABIT_CATALOG=[
  {id:'exercise',   label:'운동',     icon:'ti-run',          color:'pink'},
  {id:'reading',    label:'독서',     icon:'ti-book',         color:'lavender'},
  {id:'diary',      label:'일기',     icon:'ti-pencil-heart', color:'yellow'},
  {id:'tidy',       label:'정리',     icon:'ti-sparkles',     color:'lime'},
  {id:'care',       label:'케어',     icon:'ti-mood-spark',   color:'orange'},
  {id:'wake',       label:'기상',     icon:'ti-sunrise',      color:'sky'},
  {id:'supplement', label:'영양제',   icon:'ti-pill',         color:'warmgray'}
];
function getHabitCatalogItem(id){return HABIT_CATALOG.find(c=>c.id===id)||null;}
// 습관별 "목표" 저장소 — 지금은 아침기상의 목표시각(goalTime, 'HH:MM')만 실사용하지만,
// 나중에 다른 습관도 목표를 가질 수 있도록(예: 월간 목표 횟수) habitId 기준 범용 구조로 둠.
function getHabitGoals(){return S.get('habit_goals')||{};}
function saveHabitGoals(v){S.set('habit_goals',v);markGPending('habit_goals');autoSync('habitGoals',null);}
function getHabitGoal(habitId){return getHabitGoals()[habitId]||null;}
function setHabitGoalTime(habitId,timeStr){
  const goals=getHabitGoals();
  goals[habitId]={...(goals[habitId]||{}),goalTime:timeStr};
  saveHabitGoals(goals);
}
// habit_goals는 goal_notes 테이블(note_key+lines(jsonb) 범용 저장소)을 그대로 재사용 —
// note_key='habit_goals' 한 행에 {habitId:{goalTime}} 객체 전체를 lines로 통째로 저장.
async function syncHabitGoalsUp(){
  const goals=getHabitGoals();
  return await supaUpsert('goal_notes','note_key',[{note_key:'habit_goals',lines:goals}]);
}
async function syncHabitGoalsDown(){
  if(isGPending('habit_goals'))return gpendUpAndClear('habit_goals');
  const rows=await supaFetch('goal_notes?note_key=eq.habit_goals');
  if(!rows||isGPending('habit_goals'))return false;
  if(!rows.length){
    const local=getHabitGoals();
    if(Object.keys(local).length)await syncHabitGoalsUp();
    return true;
  }
  S.set('habit_goals',rows[0].lines||{});
  return true;
}
// 리듬 카테고리 → 습관 id 자동체크 매핑. 여기 추가되는 카테고리는 그 리듬블록이 생성되는 순간
// 자동으로 해당 습관이 체크됨(이미 켜져 있으면 그대로 둠 — 수동으로 끈 걸 되살리지 않기 위함, checkHabitDirect 참고).
const HABIT_AUTO_RHYTHM_MAP={exercise:'exercise',groom:'care'}; // home(살림)은 '정리' 칩 선택시에만 연결하는 별도 분기(rhythm 등록 함수 내)로 처리 — 여기 넣으면 세탁/주방도 걸려버림
const DEFAULT_HABITS=[{id:'exercise',name:'운동',color:'pink'},{id:'reading',name:'독서',color:'lavender'},{id:'diary',name:'일기',color:'yellow'},{id:'tidy',name:'정리',color:'lime'}]; // 카탈로그 색상 재배정에 맞춰 정정
// 습관명은 자유 텍스트라 완전 자동매칭엔 한계가 있음 — 이름에 특정 키워드가 포함되면 아이콘을 붙이고, 매칭 안 되면 아이콘 없이 텍스트만 표시
// 리듬 카테고리와 통일된 새 색상 배정에 맞춤(HABIT_CATALOG 참고)
const HABIT_ICON_RULES=[
  {keywords:['운동','헬스','필라테스','런닝','러닝','조깅'],icon:'ti-run'},
  {keywords:['독서','책'],icon:'ti-book'},
  {keywords:['일기','다이어리','글쓰기'],icon:'ti-pencil-heart'},
  {keywords:['영양제','비타민','약'],icon:'ti-pill'}
];
function getHabitIcon(name){
  if(!name)return null;
  const rule=HABIT_ICON_RULES.find(r=>r.keywords.some(k=>name.includes(k)));
  return rule?rule.icon:null;
}
// 습관 아이콘 통합 조회 — 카탈로그 습관이면 카탈로그 아이콘, 커스텀 습관이면 이름 키워드매칭 폴백.
// 호출부 3곳(makeHabitMiniCheckRow/renderHabitMonthly/
// renderDailyHabitCheck)에 동일 로직이 문법만 다르게(?: vs ?.||) 중복돼 있던 것을 이 헬퍼로 통일.
function getHabitIconFor(h){
  const catalogItem=getHabitCatalogItem(h.id);
  return catalogItem?catalogItem.icon:getHabitIcon(h.name);
}
// 습관은 생성 시 항상 color를 갖도록 보장되므로(카탈로그/커스텀 공통) 유일한
// 호출부에서 habitColor가 없는 경우는 실제로 발생하지 않음 — 이름 키워드매칭
// 폴백 분기(구버전 HABIT_ICON_RULES.color)는 죽은 코드였음, 제거하고 팔레트 조회로 단순화.

// ── STORAGE
const S={
  get:k=>{try{const v=localStorage.getItem(k);return v?JSON.parse(v):null;}catch(e){return null;}},
  set:(k,v)=>{try{localStorage.setItem(k,JSON.stringify(v));}catch(e){if(e.name==='QuotaExceededError'||e.code===22){console.warn('저장 공간 부족 — 오래된 사진 메모 정리를 권장합니다');
    // 조용히 저장이 실패하면 데이터가 사라진 줄 모르고 지나가므로, 1분에 한 번만 알려준다.
    const now=Date.now();
    if(!S._quotaWarnAt||now-S._quotaWarnAt>60000){S._quotaWarnAt=now;try{showToast('기기 저장 공간이 가득 차 일부 기록이 저장되지 않았어요');}catch(_){}}
  }else{console.warn('storage:',e);}}},
  key:(...a)=>a.join(':')
};

// ── 앱 오류 기록(2026-12-15) — 화면을 그리다 실패한 내용을 기기에 최근 20건 남김. 설정 > 데이터 '앱 오류 기록'에서 확인.
// 폰에서만 생기는 오류를 원인까지 보려고 만든 것(콘솔을 볼 수 없어서).
function logAppErr(tag,e){
  try{
    const arr=S.get('app_err_log')||[];
    const msg=e&&e.message?(e.name||'Error')+': '+e.message+(e.stack?'\n'+e.stack:''):String(e);
    arr.unshift({t:Date.now(),tag,msg:String(msg).slice(0,600),v:(document.querySelector('script[src*="app.js"]')?.getAttribute('src')||'').split('v=')[1]||'',up:Math.round(performance.now()/1000)});
    S.set('app_err_log',arr.slice(0,20));
  }catch(_){}
  console.warn('['+tag+']',e);
}
window.addEventListener('error',ev=>logAppErr('error',ev.error||ev.message));
window.addEventListener('unhandledrejection',ev=>logAppErr('promise',ev.reason));
function renderAppErrLog(){
  const el=document.getElementById('app-errlog');if(!el)return;
  const arr=S.get('app_err_log')||[];
  const sum=document.getElementById('app-errlog-n');if(sum)sum.textContent=arr.length?arr.length+'건':'없음';
  el.innerHTML=arr.length?arr.map(x=>{const d=new Date(x.t);return `<div style="padding:6px 0;border-top:1px dashed var(--card-b);font-size:11px;line-height:1.45;color:var(--ts);word-break:break-all;"><b style="color:var(--tp);font-weight:500;">${d.getMonth()+1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}</b> · ${escapeHtml(x.tag)} · 앱 켠 지 ${x.up}초 · ${escapeHtml(x.v)}<br>${escapeHtml(x.msg)}</div>`;}).join('')+`<div style="text-align:right;padding-top:6px;"><span class="wl-mb" onclick="event.stopPropagation();S.set('app_err_log',[]);renderAppErrLog();">기록 지우기</span></div>`:'';
}
function toggleAppErrLog(){const el=document.getElementById('app-errlog');if(!el)return;renderAppErrLog();el.style.display=el.style.display==='none'?'':'none';}

// ── DATE HELPERS
function pad(n){return String(n).padStart(2,'0');}
function pickRandom(pool){return pool[Math.floor(Math.random()*pool.length)];}
// 할일/시간표 공용 알림 벨아이콘 — 알림이 켜져있고 시각이 있을 때만 노출.
function _todoAlertIconHtml(todoAlertOn,alertTime){
  return (todoAlertOn&&alertTime)?'<i class="ti ti-bell ico-sz-11" style="color:var(--tm);flex-shrink:0;" aria-hidden="true" title="알림 '+alertTime+'"></i>':'';
}
// 할일에 딸린 링크(스크랩에서 보낸 것) — 누르면 원본이 바로 열림. 줄 전체의 클릭(수정 메뉴·완료)과 섞이지 않게 여기서 멈춤.
function _todoLinkHtml(link){
  const href=link?safeUrl(link):'';
  return href?`<a class="todo-link" href="${href}" target="_blank" rel="noopener" aria-label="링크 열기" onclick="event.stopPropagation()"><i class="ti ti-link" aria-hidden="true"></i></a>`:'';
}
function escapeHtml(s){const d=document.createElement('div');d.textContent=s;return d.innerHTML;}
function escapeAttr(s){return escapeHtml(s).replace(/"/g,'&quot;');} // HTML 속성값(data-*)용 — 따옴표까지 이스케이프
// ── 저장된 값을 HTML에 넣을 때 쓰는 도우미(감사 P1-11, 2026-11-16) ──
// 이미지·링크 주소: http(s)·data:image·blob 주소만 통과시키고 속성용으로 이스케이프(그 외 javascript: 등은 빈 값)
function safeUrl(u){u=String(u==null?'':u).trim();return /^(https?:|data:image\/|blob:)/i.test(u)?escapeAttr(u):'';}
// onclick="fn('...')"처럼 속성 안의 자바스크립트 문자열 인자로 넣을 값 — 역슬래시·작은따옴표·줄바꿈을 먼저 막고 속성용으로 이스케이프
function jsStrAttr(s){return escapeAttr(String(s==null?'':s).replace(/\\/g,'\\\\').replace(/'/g,"\\'").replace(/\r?\n/g,'\\n'));}
// AI 리포트(서버 캐시 ai_cache·기기 캐시에 HTML로 저장됨)를 그릴 때 — 허용한 태그와 class/style만 남기고 나머지는 글자로 바꿈.
// 지금 저장된 리포트는 div·b와 style만 쓰고 있어 화면은 그대로임. template 안에서 파싱하므로 정리 과정에서 스크립트가 실행되지 않음.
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
// 자정~새벽(아직 잠들기 전, night_2)에는 "오늘"을 전날 밤 기준으로 보는 논리적 날짜
// ── 절기(節氣) 정보 — 해의 위치(황경)를 계산해 날짜를 찾으므로 해마다 표를 고칠 필요 없음(2026-12-31)
// 한국 날짜 기준. 2026~2060년 840개 절기를 천문 계산 라이브러리와 대조해 모두 일치(오차 7분 이내)
const SOLAR_TERM_NAMES=[['춘분','春分'],['청명','淸明'],['곡우','穀雨'],['입하','立夏'],['소만','小滿'],['망종','芒種'],['하지','夏至'],['소서','小暑'],['대서','大暑'],['입추','立秋'],['처서','處暑'],['백로','白露'],['추분','秋分'],['한로','寒露'],['상강','霜降'],['입동','立冬'],['소설','小雪'],['대설','大雪'],['동지','冬至'],['소한','小寒'],['대한','大寒'],['입춘','立春'],['우수','雨水'],['경칩','驚蟄']]; // 황경 0°(춘분)부터 15° 간격
// 해의 위치 계산 _sunLongitude는 index.html 스플래시 스크립트에 있음(스플래시가 app.js보다 먼저 떠야 해서 한 곳에 둠)
// 그날(한국 0시~24시) 안에 절기로 들어서면 그 절기, 아니면 null
function getSolarTermOn(date){
  const start=Date.UTC(date.getFullYear(),date.getMonth(),date.getDate())-9*3600000;
  const a=Math.floor(_sunLongitude(start)/15),b=Math.floor(_sunLongitude(start+86400000)/15);
  if(a===b)return null;
  return {key:dateKey(date),name:SOLAR_TERM_NAMES[b][0],hanja:SOLAR_TERM_NAMES[b][1]};
}
const SOLAR_TERM_LINES={
  '소한':['작은 추위라는 이름과 달리 한겨울 추위가 매섭게 찾아오는 절기예요','새해 첫 절기, 차고 맑은 공기가 하루를 깨워요'],
  '대한':['겨울의 마지막 절기, 이 추위를 지나면 봄이 가까워져요','큰 추위라지만 해는 어느새 조금씩 길어지고 있어요'],
  '입춘':['아직 바람은 차가워도 봄이 첫발을 들여놓는 절기예요','언 땅 아래에서 봄이 조용히 움트기 시작해요'],
  '우수':['눈이 녹아 비가 되고 얼었던 땅이 촉촉해지는 절기예요','얼음이 풀리며 물소리가 조금씩 돌아와요'],
  '경칩':['겨울잠 자던 것들이 깨어나 기지개를 켜는 절기예요','땅속까지 봄기운이 닿아 풀싹이 고개를 내밀어요'],
  '춘분':['낮과 밤의 길이가 같아지고, 이제 낮이 조금씩 길어져요','볕이 한결 포근해지며 봄이 자리를 잡아가요'],
  '청명':['하늘이 맑아지고 꽃이 피어나는, 봄이 환해지는 절기예요','맑고 밝다는 이름처럼 산과 들에 봄빛이 번져요'],
  '곡우':['봄비가 내려 온갖 곡식을 깨우는 절기예요','봄의 마지막 절기, 연둣빛이 하루하루 짙어져요'],
  '입하':['초록이 짙어지며 여름이 첫발을 들여놓는 절기예요','봄꽃이 진 자리에 싱그러운 여름빛이 차올라요'],
  '소만':['볕이 넉넉해지고 온 세상이 푸르게 차오르는 절기예요','들과 산이 초록으로 가득해지는 시기예요'],
  '망종':['보리를 거두고 모를 심는, 들녘이 가장 분주한 절기예요','한낮 볕이 부쩍 뜨거워지며 여름이 가까이 와요'],
  '하지':['한 해 중 낮이 가장 긴 날, 저녁 빛이 오래 머물러요','해가 가장 높이 뜨는 절기, 여름이 본격적으로 깊어져요'],
  '소서':['본격적인 더위가 시작되는 절기, 장마 사이로 여름이 짙어져요','작은 더위라지만 하루가 벌써 뜨거워지고 있어요'],
  '대서':['한 해 중 가장 뜨거운 시기, 열기가 절정을 향해요','더위가 가장 무르익는 절기예요'],
  '입추':['이름은 가을이지만 더위는 아직 여운을 남겨요','가을의 첫 기척이 슬며시 들어서는 절기예요'],
  '처서':['더위가 한풀 꺾이고 아침저녁으로 선선함이 스며들어요','볕은 여전해도 바람결이 조금씩 달라지는 절기예요'],
  '백로':['풀잎에 이슬이 맺히기 시작하는, 가을이 완연해지는 절기예요','새벽 공기가 서늘해지며 가을이 자리를 잡아가요'],
  '추분':['밤과 낮의 길이가 꼭 같아지는 절기예요','해가 조금씩 짧아지며 가을이 깊어가는 시점이에요'],
  '한로':['찬 이슬이 내리기 시작하는, 늦가을의 문턱이에요','아침 공기에 서늘한 결이 스며드는 절기예요'],
  '상강':['서리가 내리기 시작하며 가을이 저물어가요','들녘이 가을빛을 완전히 머금는 절기예요'],
  '입동':['겨울의 첫걸음이 시작되는 절기예요','바람 끝이 차가워지며 겨울 채비를 서두르게 돼요'],
  '소설':['첫눈이 소식을 전해올 무렵, 겨울이 성큼 다가와요','작은 눈이라지만 공기는 이미 겨울의 결이에요'],
  '대설':['눈이 가장 많이 내린다는, 한 해 중 깊은 겨울의 절기예요','추위가 짙어지며 겨울이 절정으로 향해요'],
  '동지':['밤이 가장 긴 날, 이제부터 다시 해가 길어지기 시작해요','한 해 중 가장 깊은 어둠을 지나 빛으로 돌아서는 절기예요']
};
function getTodaySolarTerm(){return getSolarTermOn(new Date());}
function getTomorrowSolarTerm(){
  const tom=new Date();
  tom.setDate(tom.getDate()+1);
  return getSolarTermOn(tom);
}
// 당일 문구를 전날 예고형으로 자연스럽게 변형하기 어려운 부분이 있어
// 최소한의 안전한 접두만 적용: "곧 ~" 을 앞에 붙이고 문장은 그대로 둠
// (자동변형은 완벽하지 않을 수 있어 사용하면서 SOLAR_TERM_LINES 옆에
//  전날 전용 문구를 추가해 다듬어갈 수 있음)
function _toTomorrowLine(line){
  return '곧 '+line.trim();
}
// 한글 단어 받침 유무에 따라 "예요"/"이에요" 접미사 반환
function _batchimSuffix(word){
  const last=word.charCodeAt(word.length-1);
  const hasBatchim=(last-0xAC00)%28!==0;
  return hasBatchim?'이에요':'예요';
}
function getSolarTermLine(){
  const today=getTodaySolarTerm();
  if(today){
    const lines=SOLAR_TERM_LINES[today.name];
    if(!lines||!lines.length)return null;
    const idx=parseInt(dateKey(new Date()).replace(/-/g,''),10)%lines.length;
    return {term:today,line:lines[idx],isEve:false};
  }
  const tom=getTomorrowSolarTerm();
  if(tom){
    const lines=SOLAR_TERM_LINES[tom.name];
    if(!lines||!lines.length)return null;
    const idx=parseInt(dateKey(new Date()).replace(/-/g,''),10)%lines.length;
    return {term:tom,line:_toTomorrowLine(lines[idx]),isEve:true};
  }
  return null;
}
// 논리적 하루(새벽 4시 기준) 판정. 인자를 생략하면 "지금"을, ts를 넘기면 그 시각 기준으로 판정.
// (기존 호출부는 대부분 인자 없이 "지금" 기준으로 쓰고 있어 그대로 호환됨)
function getLogicalDate(ts){
  const d=ts!=null?new Date(ts):new Date();
  if(d.getHours()<4)d.setDate(d.getDate()-1);
  return d;
}
// ── 논리적 하루 경계 보정 유틸 모음 (getLogicalDate와 같은 04:00 기준을 공유) ──
// 시:분 문자열 → 분값 변환, 그리고 "00:00~cutoffMin 이전" 시각을 전날 늦은 시간대로 보고
// +1440분 밀어주는 정렬 보정까지 한 곳에 모아둠. 과거 여러 함수에서 각자 재구현하던 걸 통일.
const DAWN_CUTOFF_MIN=4*60; // 04:00 — getLogicalDate()와 동일한 기준
function _dawnTimeToMin(t){if(!t)return null;const p=t.split(':');return parseInt(p[0],10)*60+parseInt(p[1],10);}
const toMin=_dawnTimeToMin;
// 수면 그래프 축 전용 시각→분 변환 — 정오(720분) 이후 값은 "그 전날 밤"으로 보고 음수로 뒤집음.
// (예: 23:30 취침 → -30, 07:00 기상 → 420 — 자정을 가로지르는 취침~기상 구간을 하나의 축 위에 표시하기 위함)
// [t[0],t[1]] 형태(시,분 배열)를 받음 — HH:MM 문자열은.split(':').map(Number)로 변환 후 전달.
function sleepAxisMin(t){
  let mm=t[0]*60+t[1];
  if(mm>=720)mm-=1440;
  return mm;
}
// cutoffMin 생략 시 DAWN_CUTOFF_MIN(4시) 기준.
// - 일반 활동(투두/습관/리듬블록 정렬 등): 기본값 그대로 사용
// - 취침시각처럼 밤 11시~새벽에 넓게 걸치는 특수 케이스: cutoffMin을 더 늦게(예: 12시) 넘겨서 호출
function toDawnAdjustedMin(min,cutoffMin){
  if(min==null)return null;
  const c=cutoffMin!=null?cutoffMin:DAWN_CUTOFF_MIN;
  return min<c?min+1440:min;
}
function dawnTimeToAdjustedMin(t,cutoffMin){return toDawnAdjustedMin(_dawnTimeToMin(t),cutoffMin);}
// 시:분 문자열 → 정렬용 분값(04:00 이전은 +1440). 값이 없으면 9999(항상 맨 뒤).
function toSortKey(t){
  if(!t)return 9999;
  const min=_dawnTimeToMin(t);
  if(min==null)return 9999;
  return toDawnAdjustedMin(min);
}
function genCid(){
  return Date.now().toString(36)+Math.random().toString(36).slice(2,8);
}
// 되돌리기 버튼이 있는 토스트 공용 — 한 번에 하나만(새로 띄우면 앞의 되돌리기 기회는 끝남)
let _undoActTimer=null,_undoActFn=null;
function showUndoAction(msgHtml,onUndo,ms=5000,label='되돌리기'){
  let t=document.getElementById('act-undo-toast');
  if(!t){t=document.createElement('div');t.id='act-undo-toast';t.className='undo-toast';document.body.appendChild(t);}
  t.innerHTML=`${msgHtml} <span class="undo-btn" onclick="runUndoAction()">${label}</span>`;
  _undoActFn=onUndo;t.classList.add('on');clearTimeout(_undoActTimer);
  _undoActTimer=setTimeout(()=>{t.classList.remove('on');_undoActFn=null;},ms);
}
function runUndoAction(){
  const f=_undoActFn;_undoActFn=null;clearTimeout(_undoActTimer);
  const t=document.getElementById('act-undo-toast');if(t)t.classList.remove('on');
  if(f)f();
}
let _toastTimer=null;
function showToast(msg){
  let t=document.getElementById('generic-toast');
  if(!t){
    t=document.createElement('div');
    t.id='generic-toast';
    t.className='undo-toast';
    document.body.appendChild(t);
  }
  t.textContent=msg;
  t.classList.add('on');
  clearTimeout(_toastTimer);
  _toastTimer=setTimeout(function(){t.classList.remove('on');},2200);
}

// ── 리듬 겹침 알림 토스트 ──
// 새 막대를 "시작"(종료 시각 없이 생성)한 직후, 아직 끝나지 않은 다른 막대가 있으면 두 줄 토스트로 묻는다.
// - 식사는 별도 테이블(meals)이라 리듬블록이 아니므로 자연히 제외. 진행 중인 쪽이 업무·외출이면 묻지 않고 유지.
// - 아무것도 안 누르면 8초 뒤 사라지고 둘 다 유지(기본값). [지금 종료]는 이전 막대를 지금 시각으로 닫음.
// - 호출부 2곳: 리듬탭 수기 시작(saveRhythmBlock) / 감상·독서 스톱워치 시작(_commitEnjoyRhythmBlock).
const RHYTHM_OVERLAP_SKIP_CATS=['work','appointment'];
const RHYTHM_OVERLAP_TOAST_MS=8000;
let _overlapTimer=null,_overlapCtx=null;
// 콘텐츠(독서·드라마·영화) 막대는 다른 활동과 동시에 둘 수 없다 — 새 막대가 시작되면 묻지 않고 그 시작 시각에 자동 종료한다.
// (반대로 업무·외출·휴식 등이 진행 중일 때 콘텐츠를 시작하는 경우는 기존처럼 아래 토스트로 묻는다.)
function _isContentBlock(b){return !!b&&b.cat==='enjoy'&&!!b.contentCid;}
function _autoEndContentBlockForNew(d,b,newBlock,newDk){
  let endStr=null;
  if(newBlock&&newBlock.start){
    const ns=dawnTimeToAdjustedMin(newBlock.start),cs=dawnTimeToAdjustedMin(b.start);
    // 어제 막대면 새 막대 시작이 항상 이후, 같은 날이면 새 막대가 콘텐츠 시작보다 늦을 때만 그 시각을 종료로 씀(아니면 지금).
    if(d!==newDk||(ns!=null&&cs!=null&&ns>cs))endStr=newBlock.start;
  }
  if(!endStr){const n=new Date();endStr=pad(n.getHours())+':'+pad(n.getMinutes());}
  if(!setRhythmBlockEnd(d,b.cid,endStr,'overlap'))return false;
  // 시청·독서 스톱워치가 이 막대로 돌고 있었다면 상태도 정리(안내 토스트 포함) — 아니면 막대 이름으로 직접 안내.
  if(!reconcileStopwatchesWithBlocks())showToast((_rhythmBlockDisplayTitle(b.text)||'콘텐츠')+'을(를) '+endStr+'에 종료했어요');
  return true;
}
function checkRhythmOverlapOnStart(dk,newCid){
  const prevDk=dateKey(new Date(parseDk(dk).getTime()-86400000)); // 자정을 넘겨 이어진 어제 막대까지 확인
  const newBlock=getRhythmBlocks(dk).find(function(x){return x&&x.cid===newCid;})||null;
  let found=null;
  [prevDk,dk].forEach(function(d){
    getRhythmBlocks(d).slice().forEach(function(b){
      if(!b||b.cid===newCid||b.end)return; // 이미 끝난 막대·방금 만든 막대는 제외
      if(!RHYTHM_CATS[b.cat])return;
      if(_isContentBlock(b)){_autoEndContentBlockForNew(d,b,newBlock,dk);return;}
      if(RHYTHM_OVERLAP_SKIP_CATS.indexOf(b.cat)>=0)return;
      found={dk:d,block:b}; // 마지막(가장 최근 날짜) 것을 대표로
    });
  });
  if(!found)return;
  showOverlapToast(found.dk,found.block);
}

// ── 콘텐츠 막대 6시간 초과 안내 ──
// 시청·독서를 켜 둔 채 잠들거나 끄는 걸 잊은 경우를 위해, 끝나지 않은 콘텐츠 막대가 6시간을 넘으면 정리 방법을 묻는다.
// [계속 진행]은 3시간 뒤에 다시 묻고, [종료 시각 정하기]는 시각 휠로 실제 끝낸 시각을 고르며, [지금 종료]는 평소 종료와 같다.
const LONGRUN_MS=6*3600*1000,LONGRUN_SNOOZE_MS=3*3600*1000;
let _longRunCtx=null;
function _rhythmBlockStartTs(dk,b){
  const m=dawnTimeToAdjustedMin(b.start);
  if(m==null)return null;
  return parseDk(dk).getTime()+m*60000;
}
function checkLongRunningContent(){
  if(_longRunCtx||document.hidden)return;
  const now=Date.now(),snooze=S.get('longrun_snooze')||{};
  const base=getLogicalDate();
  for(let k=0;k<3;k++){ // 오늘·어제·그제
    const dk=dateKey(new Date(base.getTime()-k*86400000));
    const blocks=getRhythmBlocks(dk);
    for(let i=0;i<blocks.length;i++){
      const b=blocks[i];
      if(!_isContentBlock(b)||b.end||!b.start)continue;
      const ts=_rhythmBlockStartTs(dk,b);
      if(ts==null||now-ts<LONGRUN_MS||(snooze[b.cid]||0)>now)continue;
      _showLongRunModal(dk,b,Math.floor((now-ts)/3600000));
      return;
    }
  }
}
function _showLongRunModal(dk,b,hours){
  _longRunCtx={dk:dk,cid:b.cid};
  let ov=document.getElementById('longrun-ov');
  if(!ov){
    ov=document.createElement('div');
    ov.className='modal-ov';ov.id='longrun-ov';
    ov.innerHTML='<div class="modal" onclick="event.stopPropagation()">'
      +'<div class="modal-title" id="longrun-title"></div>'
      +'<div id="longrun-msg" style="font-size:var(--dow-label-size);color:var(--tm);line-height:1.6;margin-bottom:12px;"></div>'
      +'<div class="modal-actions" style="flex-direction:column;">'
      +'<button class="mbtn ok" onclick="longRunEndNow()">지금 종료</button>'
      +'<button class="mbtn cancel" onclick="longRunPickEnd()">종료 시각 정하기</button>'
      +'<button class="mbtn cancel" onclick="longRunKeep()">계속 진행</button>'
      +'</div></div>';
    document.body.appendChild(ov);
  }
  const name=_rhythmBlockDisplayTitle(b.text)||RHYTHM_CATS[b.cat].label;
  document.getElementById('longrun-title').textContent=name+' '+hours+'시간째 진행 중이에요';
  document.getElementById('longrun-msg').textContent=b.start+'부터 끝나지 않았어요. 켜 둔 채 잠들었다면 실제로 끝낸 시각으로 정리해 주세요.';
  ov.classList.add('on');
}
function _closeLongRun(){
  const ov=document.getElementById('longrun-ov');if(ov)ov.classList.remove('on');
}
function longRunKeep(){
  if(_longRunCtx){
    const sn=S.get('longrun_snooze')||{},now=Date.now();
    Object.keys(sn).forEach(function(k){if(sn[k]<now-2*86400000)delete sn[k];}); // 오래된 항목 정리
    sn[_longRunCtx.cid]=now+LONGRUN_SNOOZE_MS;
    S.set('longrun_snooze',sn);
  }
  _longRunCtx=null;_closeLongRun();
}
function longRunEndNow(){
  const c=_longRunCtx;_longRunCtx=null;_closeLongRun();
  if(!c)return;
  const idx=getRhythmBlocks(c.dk).findIndex(function(x){return x.cid===c.cid;});
  if(idx>=0)endRhythmBlockNow(c.dk,idx);
}
function longRunPickEnd(){
  if(!_longRunCtx)return;
  _closeLongRun();
  const n=new Date();
  _sleepTarget='longrun-end';
  document.getElementById('time-inp').value=pad(n.getHours())+':'+pad(n.getMinutes());
  openModal('time-modal');
  renderTimeWheel();
}
// 시각 휠에서 고른 종료 시각 적용 — 시작보다 이전/같거나 지금보다 이후인 시각은 받지 않고 다시 묻는다.
function applyLongRunEnd(v){
  const c=_longRunCtx;
  if(!c)return;
  const blocks=getRhythmBlocks(c.dk),i=blocks.findIndex(function(x){return x.cid===c.cid;});
  if(i<0||blocks[i].end){_longRunCtx=null;return;}
  const b=blocks[i],dur=_rhythmDurationMin(b.start,v),startTs=_rhythmBlockStartTs(c.dk,b);
  if(!(dur>0)||startTs==null||startTs+dur*60000>Date.now()+60000){
    showToast('시작 이후, 지금 이전의 시각을 골라 주세요');
    setTimeout(function(){longRunPickEnd();},0);
    return;
  }
  _longRunCtx=null;
  setRhythmBlockEnd(c.dk,b.cid,v,'user');
  refreshRhythmTrack();
  // 스톱워치가 이 막대로 돌고 있었다면 정리하면서 평소처럼 진행률 입력창을 띄움.
  if(!reconcileStopwatchesWithBlocks(true))showToast(v+'에 종료 처리했어요');
}
function showOverlapToast(dk,block){
  const t=document.getElementById('rhythm-overlap-toast');
  const msg=document.getElementById('rhythm-overlap-msg');
  const bar=document.getElementById('rhythm-overlap-bar');
  if(!t||!msg||!bar)return;
  const name=_rhythmBlockDisplayTitle(block.text)||RHYTHM_CATS[block.cat].label;
  msg.textContent=name+' 진행 중이에요';
  const sub=document.createElement('span');
  sub.className='ot-sub';
  sub.textContent=block.start+'부터';
  msg.appendChild(sub);
  _overlapCtx={dk:dk,cid:block.cid};
  clearTimeout(_overlapTimer);
  bar.style.transition='none';
  bar.style.transform='scaleX(1)';
  void bar.offsetWidth; // 리플로우로 초기 상태를 확정한 뒤 줄어드는 애니메이션 시작
  bar.style.transition='transform '+RHYTHM_OVERLAP_TOAST_MS+'ms linear';
  bar.style.transform='scaleX(0)';
  t.classList.add('on');
  _overlapTimer=setTimeout(hideOverlapToast,RHYTHM_OVERLAP_TOAST_MS);
}
function hideOverlapToast(){
  clearTimeout(_overlapTimer);
  _overlapCtx=null;
  const t=document.getElementById('rhythm-overlap-toast');
  if(t)t.classList.remove('on');
}
function overlapToastKeep(){hideOverlapToast();}
function overlapToastEnd(){
  const c=_overlapCtx;
  hideOverlapToast();
  if(!c)return;
  const idx=getRhythmBlocks(c.dk).findIndex(function(b){return b.cid===c.cid;});
  if(idx>=0)endRhythmBlockNow(c.dk,idx);
}
function dateKey(d){return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;}
function monthKey(d){return `${d.getFullYear()}-${pad(d.getMonth()+1)}`;}
// 주는 월요일 시작 — 요일 번호(월=0…일=6)와 그 주 월요일 0시는 항상 이 두 함수로
function monIdx(d){return (d.getDay()+6)%7;}
function mondayOf(d){const m=new Date(d);m.setDate(m.getDate()-monIdx(m));m.setHours(0,0,0,0);return m;}
function weekKey(d){return `week:${dateKey(mondayOf(d))}`;}
function getWeekEnd(wkStart){const d=parseDk(wkStart);d.setDate(d.getDate()+7);return dateKey(d);}

let currentDate=new Date();

// ── SUPABASE
// 'YYYY-MM-DD' → 그날 0시(기기 시간). 날짜 글자를 날짜로 바꿀 땐 항상 이 함수로(값이 없으면 Invalid Date)
// 'YYYY-MM-DD' → '12/7', fmtMdDow는 '12/7 월'
function fmtMd(dk){if(!dk)return '';const [,m,d]=String(dk).split('-');return `${+m}/${+d}`;}
function fmtMdDow(dk){return dk?`${fmtMd(dk)} ${DAYS[parseDk(dk).getDay()]}`:'';}
function parseDk(dk){if(!dk)return new Date(NaN);const p=String(dk).slice(0,10).split('-').map(Number);return new Date(p[0],p[1]-1,p[2]);}
const _oldDateSynced={};
async function ensureDateSynced(dk){
  if(!navigator.onLine)return false;
  const today=new Date();today.setHours(0,0,0,0);
  const d=parseDk(dk);d.setHours(0,0,0,0);
  const diffDays=Math.round((today-d)/86400000);
  if(diffDays<=29&&diffDays>=-6)return false; // 30일 윈도우 안 — initSync/syncAll이 이미 처리
  if(_oldDateSynced[dk])return false; // 이번 세션에 이미 시도함
  _oldDateSynced[dk]=true;
  await Promise.all([syncTodosDown(dk),syncMemosDown(dk),syncSleepDown(dk),syncMealsDown(dk),syncRhythmBlocksDown(dk)]);
  return true;
}
// 요청 시간 제한(감사 P2-8, 5단계 5-10) — 신호가 약할 때 응답 없는 요청을 무한정 기다리면 동기화 잠금이 풀리지 않고
// 그 뒤 업로드·재시도가 줄줄이 멈췄음. 읽기 15초·쓰기 20초가 지나면 끊고 '실패(null)'로 돌려서 업로드 대기를 남기고 다음에 다시 시도.
// (쓰기가 실제로는 서버에 닿았는데 응답만 늦은 경우도 재시도가 같은 행을 다시 upsert할 뿐이라 안전)
function _fetchWithTimeout(url,opts,ms){
  if(typeof AbortController==='undefined')return fetch(url,opts);
  const c=new AbortController();const t=setTimeout(()=>c.abort(),ms);
  return fetch(url,{...opts,signal:c.signal}).finally(()=>clearTimeout(t));
}
let _supaFails=0; // 읽기에 실패한 횟수 — '전부 받기'가 하나도 빠짐없이 끝났는지 볼 때 씀
async function supaFetch(path,method='GET',body=null){
  try{
    const opts={method,headers:supaHeaders({'Content-Type':'application/json'})};
    if(body)opts.body=JSON.stringify(body);
    const res=await _fetchWithTimeout(SUPA_URL+'/rest/v1/'+path,opts,method==='GET'?15000:20000);
    if(!res.ok){if(method==='GET')_supaFails++;console.warn('supa err:',path,await res.text());return null;}
    if(method==='DELETE'||res.status===204)return true;
    return await res.json();
  }catch(e){if(method==='GET')_supaFails++;return null;}
}

async function supaUpsert(path,onConflict,body){
  try{
    const opts={method:'POST',headers:supaHeaders({'Content-Type':'application/json','Prefer':'resolution=merge-duplicates,return=minimal'})};
    opts.body=JSON.stringify(body);
    const sep=path.includes('?')?'&':'?';
    const res=await _fetchWithTimeout(SUPA_URL+'/rest/v1/'+path+sep+'on_conflict='+onConflict,opts,20000);
    if(!res.ok){console.warn('supa upsert err:',path,await res.text());return null;}
    return true;
  }catch(e){return null;}
}
// ── AI 캐시 (서버 공유) ──
// 목적: API 키가 있는 기기(주로 모바일)가 생성한 AI 문구를, 키가 없는 기기(주로 PC)도 그대로 볼 수 있게 서버에 저장.
// 용량이 매우 작아(텍스트 위주, 무료 플랜 500MB 기준 수십 년치 여유) 리포트류(weekly/monthly 등)는 만료/삭제 없이 영구 보관.
// 단, greeting_*(홈탭 인사카드)·dawnpage_*(새벽 페이지 고정 문구)는 예외 — 그날에만 조회되는 일일 캐시라
// 오래된 것을 남겨둘 이유가 없음(아래 cleanupOldDailyCache 참고).
async function aiCacheGet(cacheKey){
  const rows=await supaFetch(`ai_cache?cache_key=eq.${encodeURIComponent(cacheKey)}&select=content`);
  if(!rows||!rows.length)return null;
  return rows[0].content;
}
// JSON으로 저장된 캐시 한 행 — 기기 사본(S)이 있으면 그걸, 없으면 서버에서 받아 기기에도 남김. 없거나 깨졌으면 null
async function aiCacheGetJson(cacheKey){
  const local=S.get(cacheKey);
  if(local&&typeof local==='object')return local;
  const raw=await aiCacheGet(cacheKey);
  if(!raw)return null;
  try{const d=JSON.parse(raw);if(d&&typeof d==='object'){S.set(cacheKey,d);return d;}}catch(e){}
  return null;
}
async function aiCacheSet(cacheKey,content){
  await supaUpsert('ai_cache','cache_key',[{cache_key:cacheKey,content}]);
}
// ── 알림(alerts) 동기화 — 범용, source_type 무엇이든 재사용 가능 ──
// alert_time은 "임시 예상/희망 시간"으로 알람 발송 트리거 전용. 실제 처리 시각은 각 도메인의
// 자체 필드(todos.completed_at 등)를 그대로 쓰며, alerts는 그 값을 절대 참조/갱신하지 않는다.
// source_cid 하나당 alerts row는 최대 1개만 유지(upsert) — 조각모드처럼 레코드 안에 여러 조각이
// 있어도 레코드 자체는 하나이므로 자동으로 "1건만" 원칙이 지켜진다.
// ISO 변환·upsert 실행은 scheduleAlertAt에 위임(중복 제거) — 이 함수는 "그날 dk+HH:MM" 표기를
// Date 객체로 바꾸는 얇은 wrapper. title만 받는 경우가 대부분이라 body는 null로 고정.
async function syncAlertFor(sourceType,sourceCid,dk,timeHHMM,title){
  if(!sourceCid)return;
  if(!timeHHMM){await deleteAlertFor(sourceType,sourceCid);return;}
  const [hh,mm]=timeHHMM.split(':').map(Number);
  const [y,m,day]=dk.split('-').map(Number);
  const alertAtDate=new Date(y,m-1,day,hh,mm,0);
  await scheduleAlertAt(sourceType,sourceCid,alertAtDate,title,null);
}
// syncAlertFor는 "그날 HH:MM"만 다루는데, 종료-N분후처럼 임의의 절대 시각(Date 객체)에
// title+body 둘 다 채워 예약해야 하는 알림(운동 통계 등)엔 안 맞아 별도 저수준 헬퍼로 분리.
// alertAtDate: Date 객체(로컬 시각) — ISO 변환 시 기기의 실제 시간대 오프셋을 반영(시차 대응).
// upsert 실행부는 여기 하나뿐 — syncAlertFor도 이 함수를 거쳐가므로 alerts insert 경로가 단일화됨.
// 오프셋은 기기의 현재 시간대를 그대로 반영(getTimezoneOffset, 분 단위·부호 반대) — +09:00 고정이면 해외에서 로컬 시각과 실제 예약 시각이 시차만큼 어긋남.
async function scheduleAlertAt(sourceType,sourceCid,alertAtDate,title,body){
  if(!sourceCid)return;
  const d=alertAtDate;
  const offMin=-d.getTimezoneOffset(); // getTimezoneOffset은 UTC-로컬이라 부호 반대로 뒤집어야 +09:00 표기가 됨
  const offSign=offMin>=0?'+':'-';
  const offH=pad(Math.floor(Math.abs(offMin)/60)),offM=pad(Math.abs(offMin)%60);
  const iso=`${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${offSign}${offH}:${offM}`;
  await supaUpsert('alerts','source_type,source_cid',[{
    source_type:sourceType,source_cid:sourceCid,alert_at:iso,title:title||'',body:body||null,sent:false
  }]);
}
async function deleteAlertFor(sourceType,sourceCid){
  if(!sourceCid)return;
  await supaFetch(`alerts?source_type=eq.${encodeURIComponent(sourceType)}&source_cid=eq.${encodeURIComponent(sourceCid)}`,'DELETE');
}
// 할일/일정의 알림 예약을 모두 정리 — 원래 알림 + (할일이면) 스누즈 임시 알림('todo_snooze').
function clearTodoAlerts(isEvent,cid){
  deleteAlertFor(isEvent?'event':'todo',cid);
  if(!isEvent)deleteAlertFor('todo_snooze',cid);
}
// ── 알림 시각 설정(user_settings) — 서버 send-alerts Edge Function이 이 값과 지금 시각을 비교해
// 아침브리핑 발송 시각과 종류별 온오프(enabled)를 판단. 취침(23:00)·수면 점수 미등록(09:00)·
// 리포트(22:00)는 시각 고정이고 리듬 진행중은 경과시간 기준. remaining_todo_time은 알림이 아니라 스누즈 "오늘 저녁" 시각 용도로만 남음.
// birthday('MM-DD')도 이 테이블에 저장 — 서버가 생일 아침 브리핑 문구에 사용.
// row가 항상 1개뿐인 단일설정 테이블이라 로컬 캐시 없이 매번 직접 조회/저장(불일치 걱정 없음).
async function getUserSettings(){
  const rows=await supaFetch('user_settings?id=eq.true');
  return (rows&&rows[0])||null;
}
// 스누즈 팝업 전용 캐시 — user_settings는 거의 안 바뀌는 값(알림 시각 설정)이라, 앱이 켜져 있는 동안은
// 매번 새로 fetch하지 않고 재사용.
let _cachedUserSettings=null;
async function getUserSettingsCached(){
  if(_cachedUserSettings)return _cachedUserSettings;
  const s=await getUserSettings().catch(()=>null);
  if(s)_cachedUserSettings=s;
  return s;
}
async function setUserSettingTime(field,timeStr){
  await supaUpsert('user_settings','id',[{id:true,[field]:timeStr}]);
}
// ── 할일 알림 스누즈 ──
// 할일 알림('todo'/'todo_snooze')을 누르면 ?snooze=<cid>로 앱이 열려 메모 유도와 같은 모양의 팝업이 뜨고, 30분/1시간/오늘 저녁/내일 아침 중 골라 다시 알림을 예약.
// 스누즈는 원래 알림과 별개의 임시 알림('todo_snooze', 할일당 1개 — 다시 미루면 덮어씀)이라 할일의 알림 시각 설정은 바뀌지 않음.
// 정리: 완료/삭제/알림 시각 변경(clearTodoAlerts, 수정 저장부) + 서버가 발송 직전에 완료 여부를 한 번 더 확인.
let _snoozeCtx=null; // {cid,text,dk,targets}
function _findTodoByCid(cid){
  for(let i=0;i<localStorage.length;i++){
    const k=localStorage.key(i);
    if(!k||!k.startsWith('todos:'))continue;
    const dk=k.slice(6);
    const todo=getTodos(dk).find(x=>x.cid===cid);
    if(todo)return {dk,todo};
  }
  return null;
}
// 로컬에 없을 때(다른 기기에서 등록/완료돼 아직 동기화 전, 또는 백그라운드에서 알림만 먼저 도착한 경우)
// 서버에서 직접 조회하는 폴백 — 리듬 메모 알림(_openFromNotificationUrl)과 동일한 패턴.
// 스누즈 팝업이 실제로 쓰는 최소 필드(text/done/isEvent)만 매핑.
async function _findTodoByCidRemote(cid){
  const local=_findTodoByCid(cid);
  if(local)return local;
  try{
    const rows=await supaFetch(`todos?client_id=eq.${encodeURIComponent(cid)}&limit=1`);
    if(!rows||!rows[0])return null;
    const r=rows[0];
    return {dk:r.date_key,todo:{cid:r.client_id,text:r.text,done:!!r.done,isEvent:!!r.is_event}};
  }catch(e){return null;}
}
// 스누즈 칩 목록 — 오늘 저녁/내일 아침 시각은 user_settings의 remaining_todo_time·morning_briefing_time을 그대로 읽음(없으면 19:30/08:00).
// 남은 할일 알림은 폐지돼 이 시각은 설정탭에서 바꿀 수 없음 — 컬럼값(19:30)은 "오늘 저녁" 스누즈 시각 용도로만 남겨둔 것.
// 오늘 저녁이 이미 지났으면 그 칩은 뺌. 새벽 0~4시는 아직 "어젯밤"이라 내일 아침 = 오늘 아침.
function _snoozeTargets(settings){
  const now=new Date();
  const at=hhmm=>{const [h,m]=hhmm.split(':').map(Number);const d=new Date(now);d.setHours(h,m,0,0);return d;};
  const eve=at((settings&&settings.remaining_todo_time)||'19:30');
  const morn=at((settings&&settings.morning_briefing_time)||'08:00');
  if(now.getHours()>=4)morn.setDate(morn.getDate()+1);
  const list=[
    {key:'m30',label:'30분 후',at:new Date(now.getTime()+30*60000),msg:'30분 뒤에'},
    {key:'h1',label:'1시간 후',at:new Date(now.getTime()+60*60000),msg:'1시간 뒤에'}
  ];
  if(eve>now)list.push({key:'eve',label:'오늘 저녁',at:eve,msg:'오늘 저녁에'});
  list.push({key:'morn',label:'내일 아침',at:morn,msg:'내일 아침에'});
  return list;
}
async function openSnoozePopup(cid){
  // 할일 조회(로컬 우선, 없으면 서버)와 설정 조회를 병렬로 — 백그라운드 탭에서 순차 fetch 시 지연이 누적돼
  // 팝업이 안 뜨는 문제가 있었음. 설정은 캐시 재사용으로 왕복을 하나 더 줄임.
  const [found,settings]=await Promise.all([_findTodoByCidRemote(cid),getUserSettingsCached()]);
  if(!found||found.todo.isEvent){showToast('찾을 수 없는 할일이에요');return;}
  if(found.todo.done){showToast('이미 끝낸 할일이에요');return;}
  const targets=_snoozeTargets(settings);
  _snoozeCtx={cid,text:found.todo.text,dk:found.dk,targets};
  document.getElementById('snooze-title').textContent=found.todo.text;
  document.getElementById('snooze-chips').innerHTML=targets.map(t=>`<div class="snooze-chip snooze-${t.key}" onclick="snoozeTodo('${t.key}')">${t.label}</div>`).join('');
  openSheet('snooze-ov');
}
async function snoozeTodo(key){
  const ctx=_snoozeCtx;
  const t=ctx&&ctx.targets.find(x=>x.key===key);
  if(!t)return;
  closeSheet('snooze-ov');
  await scheduleAlertAt('todo_snooze',ctx.cid,t.at,ctx.text,null);
  showToast(t.msg+' 다시 알려드릴게요');
}
function completeSnoozeTodo(){
  const ctx=_snoozeCtx;
  if(!ctx)return;
  closeSheet('snooze-ov');
  const idx=getTodos(ctx.dk).findIndex(x=>x.cid===ctx.cid);
  if(idx>=0&&!getTodos(ctx.dk)[idx].done)toggleTodoAt(ctx.dk,idx,ctx.cid);
  showToast('완료로 표시했어요');
}
// 기기 시간대를 서버에 동기화 — 여행 등으로 시간대가 바뀌었을 때만 서버에 씀(값이 같으면 요청 자체를 안 보냄).
// 로컬(S.get)에 마지막으로 보낸 시간대를 기억해두고 비교하는 방식이라, 평소(시간대 안 바뀜)엔 매일 앱을
// 열어도 서버 쓰기가 전혀 늘지 않음 — send-alerts가 KST 대신 이 값 기준으로 고정시각 알림을 판단하게 됨.
async function syncUserTimezoneIfChanged(){
  try{
    const tz=Intl.DateTimeFormat().resolvedOptions().timeZone;
    if(!tz||tz===S.get('user_timezone_last_synced'))return;
    await supaUpsert('user_settings','id',[{id:true,timezone:tz}]);
    S.set('user_timezone_last_synced',tz);
  }catch(e){} // Intl 미지원 등 예외 시 조용히 스킵(기존 KST 고정값 그대로 유지되어 안전)
}
// 일정/할일 객체(또는 관련 필드를 담은 임시 객체)에서 "알림 발송 기준 시각"을 뽑는 공용 로직.
// 일정은 eventAlertOn+eventTime, 할일은 todoAlertOn+alertTime — 온오프가 꺼져 있으면 시간이 있어도 null.
// 저장/완료체크/이동 등 3곳에서 동일 계산을 하던 것을 통합(중복 제거).
function alertBasisTimeFor(t){
  return t.isEvent?(t.eventAlertOn?t.eventTime:null):(t.todoAlertOn?t.alertTime:null);
}
// 날짜가 붙는 일일 캐시(greeting_*, dawnpage_*)는 지난 뒤 다시 읽히지 않으므로 보관 기간이 지나면 서버에서 정리 — 앱 시작(스플래시) 시점에 호출.
// 매번 삭제 요청을 보내지 않도록 로컬에 마지막 정리 시각을 남겨 7일에 한 번만 실제로 실행(최종적으로 남는 데이터는 같고 서버 부담만 줄임).
// 주간/월간 리포트류(weekly_summary_/monthly_report_ 등)는 다시 열어보는 자료라 여기에 넣지 않고 영구 보관.
const DAILY_CACHE_CLEANUP_INTERVAL_MS=7*24*60*60*1000;
const DAILY_CACHE_PREFIXES=['greeting_','dawnpage_','morning_brief_','morning_picks_'];
const DAILY_CACHE_KEEP_DAYS=3;
async function cleanupOldDailyCache(){
  if(!navigator.onLine)return;
  const last=S.get('daily_cache_cleanup_last')||0;
  if(Date.now()-last<DAILY_CACHE_CLEANUP_INTERVAL_MS)return;
  const cutoff=new Date(Date.now()-DAILY_CACHE_KEEP_DAYS*86400000).toISOString();
  const results=await Promise.all(DAILY_CACHE_PREFIXES.map(prefix=>
    supaFetch(`ai_cache?cache_key=like.${prefix}*&created_at=lt.${cutoff}`,'DELETE')));
  if(results.every(r=>r!==null))S.set('daily_cache_cleanup_last',Date.now()); // 하나라도 실패하면 다음 시작 때 다시 시도
}
// ── 배열형(하루/월 단위 여러 행) 동기화: DELETE 후 POST가 아니라
// upsert(추가/수정) + 로컬에서 사라진 항목만 개별 삭제로 처리.
// 이렇게 하면 두 요청 사이에 서버가 통째로 비는 순간이 없어서
// 그 사이 다른 기기가 syncDown 하거나 네트워크가 끊겨도 데이터가 통째로 날아가지 않음.
function ensureItemCids(items){
  let changed=false;
  items.forEach(it=>{if(!it.cid){it.cid=genCid();changed=true;}});
  return changed;
}
// ── 삭제 의도 명시적 추적 (todos/memos) ──
// "로컬 목록에 없으면 지운 것으로 간주"하던 기존 syncListUp 방식은, 다른 기기가
// 방금 추가한 항목을 이 기기가 아직 못 받아온 순간에 업로드하면 그걸 삭제해버리는
// 위험이 있었음. 삭제/이동 시점에 cid를 명시적으로 기록해두고, 업로드 때는 그
// 목록에 있는 것만 지우도록 분리.
function addDelPending(type,dk,cid){
  if(!cid)return;
  const key=type+'_delpending_list';
  const list=S.get(key)||[];
  if(!list.some(e=>e.dk===dk&&e.cid===cid)){list.push({dk,cid});S.set(key,list);}
}
function removeDelPending(type,dk,cid){
  const key=type+'_delpending_list';
  const list=(S.get(key)||[]).filter(e=>!(e.dk===dk&&e.cid===cid));
  S.set(key,list);
}
function getDelPendingCids(type,dk){
  return (S.get(type+'_delpending_list')||[]).filter(e=>e.dk===dk).map(e=>e.cid);
}
// ── 바뀐 칸만 올리기(감사 P1-13 → 2026-12-31 칸 단위로) ──
// 예전엔 바뀐 '항목'을 통째로 올려서, 두 기기에서 같은 항목의 다른 칸(폰은 완료 체크, 맥은 글 수정)을 고치면 나중에 올린 쪽이
// 상대의 수정까지 옛 내용으로 덮었음. 이제 항목마다 '마지막으로 서버와 같았던 상태'의 지문을 칸별로 기억해 두고, 달라진 칸만 고침(PATCH).
// 새 항목이거나 지문이 없으면(처음·기록 유실·예전 형식) 예전처럼 항목 전체를 올림 — 지금보다 나빠지지 않음.
// 받아오기 쪽은 건드리지 않음: 올릴 것이 남은 날짜는 받지 않고, 다 올린 뒤에 받으면 두 기기의 수정이 합쳐져 있음.
function _rowHash(o){
  const str=JSON.stringify(o);let h=0x811c9dc5;
  for(let i=0;i<str.length;i++){h^=str.charCodeAt(i);h=Math.imul(h,0x01000193);}
  return (h>>>0).toString(36)+'.'+str.length.toString(36);
}
// 한 항목의 칸별 지문을 한 줄로: '칸 이름들의 지문|칸1,칸2,…' — 칸 구성이 바뀐 새 버전에서는 앞부분이 달라져 자동으로 '지문 없음' 취급
const _COL_SHORT={'null':'0','true':'1','false':'2','""':'3','[]':'4','{}':'5'};
// link는 값이 있을 때만 지문에 넣음(2027-01-01) — 새 칸이 생겼다고 기존 할 일이 모두 '지문 없음'이 되어 통째로 다시 올라가지 않게
const _printKeys=row=>Object.keys(row).filter(k=>k!=='link'||row[k]!=null);
function _rowPrint(row){
  const ks=_printKeys(row);
  return _rowHash(ks)+'|'+ks.map(k=>{const j=JSON.stringify(row[k]??null);return _COL_SHORT[j]||_rowHash(j);}).join(',');
}
// 함께 움직여야 말이 되는 칸 — 하나라도 바뀌면 묶음째 올림(완료 여부와 완료 시각, 종료 시각과 자동 종료 표시)
const _COL_GROUPS={todos:[['done','completed_at']],rhythm_blocks:[['end_time','auto_closed']]};
// 지문과 비교해 바뀐 칸만 담은 객체. 바뀐 게 없으면 {}, 비교할 수 없으면 null(=전체 올리기)
function _changedCols(table,row,print){
  if(typeof print!=='string')return null;
  if(!print.includes('|'))return print===_rowHash(row)?{}:null; // 12월까지 쓰던 항목 단위 지문
  const [sig,cols]=print.split('|'),[nSig,nCols]=_rowPrint(row).split('|');
  if(sig!==nSig)return null;
  const a=cols.split(','),b=nCols.split(','),ks=_printKeys(row),set=new Set(ks.filter((k,i)=>a[i]!==b[i]));
  (_COL_GROUPS[table]||[]).forEach(g=>{if(g.some(k=>set.has(k)))g.forEach(k=>set.add(k));});
  const out={};set.forEach(k=>{out[k]=row[k]??null;});
  return out;
}
function _upSnapKey(table,filterQ){return 'upsnap:'+table+':'+filterQ;}
// 서버에서 받아 로컬에 반영한 직후, 그 항목들을 '서버와 같은 상태'로 지문에 기록(5-3 보정, 11/22).
// 이걸 안 하면 다른 기기의 수정을 받은 항목이 '이 기기에서 고친 것'으로 보여, 그 기기가 한 번 더 고친 뒤에
// 이 기기가 다른 걸 올릴 때 받아 둔 옛 내용으로 되돌려 버림(실기기에서 확인된 문제). onlyCids를 주면 그 항목만 갱신.
const _UPSNAP_SPEC={todos:['todos','date_key',(k,it)=>_todoRow(k,it)],memos:['memos','date_key',(k,it)=>_memoRow(k,it)],
  rblocks:['rhythm_blocks','date_key',(k,it)=>_rblockRow(k,it)],contents:['contents','month_key',(k,it)=>_contentRow(k,it)]};
function markSyncedFromServer(type,key,onlyCids){
  const spec=_UPSNAP_SPEC[type];if(!spec)return;
  const [table,col,toRow]=spec;
  const sk=_upSnapKey(table,`${col}=eq.${key}`);
  const items=S.get(S.key(type,key))||[];
  const snap=onlyCids?(S.get(sk)||{}):{};
  items.forEach(it=>{if(it&&it.cid&&(!onlyCids||onlyCids.has(it.cid))&&it.created!=null)snap[it.cid]=_rowPrint(toRow(key,it));});
  S.set(sk,snap);
}
async function syncListUpSafe(table,filterQ,uniqueCols,localItems,toRow,delCids){
  if(localItems.length){
    const snapKey=_upSnapKey(table,filterQ);
    const snap=S.get(snapKey)||{};
    const rows=localItems.map(toRow);
    const full=[],part=[];
    rows.forEach(r=>{
      const d=r.client_id?_changedCols(table,r,snap[r.client_id]):null;
      if(d===null)full.push(r);else if(Object.keys(d).length)part.push([r,d]);
    });
    // 성공한 항목부터 바로 '서버와 같음'으로 기록 — 일부만 실패해도 이미 올린 것을 다시 올려 그사이 다른 기기가 고친 걸 덮지 않게
    const done=r=>{if(!r.client_id)return;const c=S.get(snapKey)||{};c[r.client_id]=_rowPrint(r);S.set(snapKey,c);};
    let allOk=true;
    for(let i=0;i<part.length;i+=6)await Promise.all(part.slice(i,i+6).map(async([r,d])=>{
      const upd=await _supaPatchRows(`${table}?${filterQ}&client_id=eq.${encodeURIComponent(r.client_id)}&select=client_id`,d);
      if(upd===null){allOk=false;return;}
      if(upd.length)done(r);else full.push(r); // 서버에 그 항목이 없음(다른 기기에서 지움) — 여기서 고친 내용을 살려 전체를 다시 넣음
    }));
    if(full.length){
      if(await supaUpsert(table,uniqueCols,full))full.forEach(done);else allOk=false;
    }
    if(!allOk)return false;
    // 성공 — 지금 로컬에 있는 항목 기준으로 지문 갱신(지워진 항목의 지문은 버림)
    const next={};rows.forEach(r=>{if(r.client_id)next[r.client_id]=_rowPrint(r);});
    S.set(snapKey,next);
  }else{
    try{localStorage.removeItem(_upSnapKey(table,filterQ));}catch(e){}
  }
  // 지웠다가 '되돌리기'로 다시 살린 항목은 지우지 않음
  const alive=new Set(localItems.map(x=>x.cid));
  delCids=(delCids||[]).filter(c=>!alive.has(c));
  if(delCids.length){
    const inList=delCids.map(c=>encodeURIComponent(c)).join(',');
    const q=filterQ?`&${filterQ}`:'';
    const res=await supaFetch(`${table}?client_id=in.(${inList})${q}`,'DELETE');
    if(res===null)return false; // 네트워크 실패 — 삭제 대기 목록 유지, 다음 기회에 재시도
  }
  return true;
}
// ── DATA ACCESSORS
// 투두 시간대(timeSection) 정렬 순서 및 텍스트 앞머리 시:분 파싱 — 여러 곳(정렬/재정렬/백업내보내기)에서
// 각자 재구현되던 로직을 통일. 시간대 없음('none')은 항상 맨 뒤로 취급.
const TODO_TS_ORDER={morning:0,afternoon:1,night:2,none:3};
function parseTodoLeadingTime(text){
  const m=text.match(/^(\d{1,2}):(\d{2})/);
  return m?parseInt(m[1],10)*60+parseInt(m[2],10):9999;
}
// 미완료 투두 정렬 비교 함수: timeSection → sortOrder(수동 순서, 있으면 우선) → 텍스트 앞머리 시:분.
// renderTodos(전체 목록)와 applyTodoReorder(같은 시간대 그룹 추출)가 공통으로 사용 — done 여부는 호출측에서 별도 처리.
function compareTodoOrder(a,b){
  const ta=TODO_TS_ORDER[a.timeSection||'none']??3;
  const tb=TODO_TS_ORDER[b.timeSection||'none']??3;
  if(ta!==tb)return ta-tb;
  const pa=a.pinned?0:1,pb=b.pinned?0:1;
  if(pa!==pb)return pa-pb; // 같은 시간대 안에서 강조(볼트) 항목이 최상단
  if(typeof a.sortOrder==='number'&&typeof b.sortOrder==='number')return a.sortOrder-b.sortOrder;
  return parseTodoLeadingTime(a.text)-parseTodoLeadingTime(b.text);
}
// ── 반복 투두/일정 ──
// 반복은 투두/일정의 "특수한 종류"가 아니라 옵션 하나로 취급한다: 규칙에 해당하는 날짜가 되면 그날의 실제
// todos 레코드를 생성(실체화)하고, 그 이후로는 done/sortOrder/sync/렌더 등 시스템 어디서도 일반 투두/일정과
// 구분하지 않는다 — 남는 표식은 어느 규칙에서 나왔는지 가리키는 recurRuleCid 필드 하나뿐.
// 실체화는 서버(materialize-recurring Edge Function, 매일 자정 직후 cron)가 전담한다 — 클라이언트가
// 각자 판정+저장하던 예전 방식은 여러 기기/여러 sync 경로가 동시에 같은 날짜를 실체화하려 들며 경합이
// 반복적으로 발생해 폐기했다.
function getRecurringItems(){return S.get('recurring_items')||[];}
function saveRecurringItems(v){S.set('recurring_items',v);markGPending('recurring_items');autoSync('recurringItems',null);}
// 특정 규칙(ruleCid)이 특정 날짜(dk)에 실체화되지 않도록 막는 예외 — "오늘만 삭제"에서만 씀.
// 실체화 자체를 스킵하는 용도라, 실체화된 뒤에는 그냥 그 todos 레코드를 지우는 문제일 뿐이라 skip 개념만 남음
// (구 버전에 있던 edited_text 예외는 폐기 — 실체화된 레코드의 text를 직접 수정하면 되므로 불필요해짐).
function getRecurSkips(dk){return S.get(S.key('recur_skip',dk))||[];}
function addRecurSkip(ruleCid,dk){
  const skips=getRecurSkips(dk);
  if(!skips.includes(ruleCid)){skips.push(ruleCid);S.set(S.key('recur_skip',dk),skips);S.set(S.key('recurskip_pending',dk),true);autoSync('recurSkip',dk);}
}
// 반복 규칙별 실체화 허용 범위(다른 곳에서도 참조 — 예: recurSheetDeleteAll이 로컬 삭제 범위를 정할 때).
const RECUR_TODO_PREVIEW_DAYS=7;
const RECUR_EVENT_PREVIEW_DAYS=30;
// 규칙이 특정 날짜(dk)에 해당하는지 판정 — 서버(materialize-recurring)의 isDueOn과 동일한 기준.
// 클라이언트에서는 오직 "방금 등록한 규칙이 오늘도 해당되면 그 자리에서 1건만 즉시 보여주기" 용도로만
// 씀(아래 _materializeToday) — 날짜를 여러 개 순회하며 판정/저장하는 일은 이제 하지 않음(그건 서버 cron
// 전담). 판정 로직 자체는 규칙 하나·날짜 하나에 대한 순수 계산이라 경합의 여지가 없음.
function _isRuleDueOn(rule,dk){
  if(rule.startDate&&dk<rule.startDate)return false;
  if(rule.endDate&&dk>rule.endDate)return false;
  const d=parseDk(dk);
  const r=rule.rule||{};
  if(r.type==='daily'){
    const n=r.n||1;
    if(n===1)return true;
    if(!rule.startDate)return true;
    const start=parseDk(rule.startDate);
    const daysDiff=Math.round((d-start)/86400000);
    return daysDiff>=0&&daysDiff%n===0;
  }
  if(r.type==='weekly'){
    const dow=['SU','MO','TU','WE','TH','FR','SA'][d.getDay()];
    if(!(r.days||[]).includes(dow))return false;
    if((r.weekInterval||1)===2){
      if(!rule.startDate)return true;
      const start=parseDk(rule.startDate);
      const weeksDiff=Math.floor((d-start)/(7*86400000));
      return weeksDiff%2===0;
    }
    return true;
  }
  if(r.type==='monthly')return d.getDate()===r.day;
  return false;
}
// 방금 등록한 규칙 하나가 오늘(dk) 해당되면, 서버 cron(다음 자정)을 기다리지 않고 그 자리에서
// todos에 1건만 즉시 만들어 넣음 — cid는 서버와 동일한 결정적 패턴(규칙cid_dk)이라, 다음 자정에
// 서버 cron이 같은 dk를 다시 훑어도 "이미 있음"으로 보고 중복 생성하지 않음.
function _materializeTodayIfDue(rule,dk){
  if(!_isRuleDueOn(rule,dk))return;
  const todos=getTodos(dk);
  if(todos.some(t=>t.recurRuleCid===rule.cid))return; // 이미 있으면(재등록 등) 건너뜀
  todos.push({
    cid:rule.cid+'_'+dk,text:rule.text,isEvent:!!rule.isEvent,eventCat:rule.eventCat||null,
    eventTime:rule.eventTime||null,timeSection:rule.isEvent?null:(rule.timeSection||'none'),
    done:false,created:Date.now(),recurRuleCid:rule.cid
  });
  saveTodos(dk,todos);
}
// 반복 규칙을 실제 todos 레코드로 만드는 일("실체화")은 클라이언트가 하지 않는다 — 서버의 materialize-recurring Edge Function이 하루 한 번(cron) 전담하고,
// 클라이언트는 그 결과인 todos를 읽기만 한다. 클라이언트가 getTodos(dk)마다 직접 판정+저장하던 방식은 여러 기기·sync 경로의 동시 실체화로 경합이 반복돼
// (반복 규칙이 풀리거나 recur_rule_cid가 null로 남는 등) 폐기했다. 주체를 서버 하나로 좁혀 경합의 전제가 없으므로 클라이언트엔 반복 판정·락·캐시·업로드 추적이 필요 없다.
function getTodos(dk){return S.get(S.key('todos',dk))||[];}


// ── 월간 캘린더 연속일정 bar 좌표 계산 ──
// weekDates: 그 주의 7개 dk(월~일) 배열. multidayEvents: getActiveMultiDayEvents류로 모은 이번 달 전체 연속일정 목록(중복 제거된 원본, {_startDk,eventEndDate,...}).
// 반환: 이 주에 걸치는 각 이벤트의 {left,width,row,clipStart,clipEnd,...ev} — left/width는 칸(cell) 단위 정수(0~6, 1~7), row는 겹칠 때 세로 순번(0부터).
// 겹침 배정은 "실사용상 거의 겹치지 않는다"는 전제로 단순하게: 이미 배정된 row들과 구간이 겹치면 다음 row로.
// weekDates는 항상 실제 날짜 7개(전달/다음달 칸 포함)여야 함 — 예전엔 이번 달 밖 칸을 센티널 문자열로 채웠는데,
// 첫 주 첫 칸이 센티널이면 weekStart가 센티널이 되어 문자열 비교에서 그 주의 연속일정이 전부 누락되던 버그가 있었음.
function computeWeekBars(weekDates,multidayEvents){
  const weekStart=weekDates[0],weekEnd=weekDates[6];
  const barsInWeek=[];
  multidayEvents.forEach(ev=>{
    const evStart=ev._startDk,evEnd=ev.eventEndDate;
    if(evEnd<weekStart||evStart>weekEnd)return; // 이번 주와 전혀 안 겹침
    const startIdx=weekDates.indexOf(evStart);
    const endIdx=weekDates.indexOf(evEnd);
    const left=startIdx>=0?startIdx:0; // 이번 주 이전에 시작했으면 주 맨 앞부터
    const right=endIdx>=0?endIdx:6;    // 이번 주 이후까지 이어지면 주 맨 끝까지
    barsInWeek.push({ev,left,width:right-left+1,clipStart:startIdx<0,clipEnd:endIdx<0});
  });
  // row 배정 — 시작이 이른 순으로 정렬 후, 기존 row들과 겹치는지 검사해 안 겹치는 첫 row에 배정
  barsInWeek.sort((a,b)=>a.left-b.left);
  const rows=[]; // 각 row는 [{left,width}] 배열(그 row에 이미 배정된 bar들의 구간)
  barsInWeek.forEach(bar=>{
    let placed=false;
    for(let r=0;r<rows.length;r++){
      const overlap=rows[r].some(b=>!(bar.left+bar.width<=b.left||bar.left>=b.left+b.width));
      if(!overlap){rows[r].push({left:bar.left,width:bar.width});bar.row=r;placed=true;break;}
    }
    if(!placed){rows.push([{left:bar.left,width:bar.width}]);bar.row=rows.length-1;}
  });
  return barsInWeek;
}
// ── 오프 기간(is_vacation) 공용 판별 함수 ──
// 특정 날짜(dk)가 is_vacation=true인 연속일정 범위 안에 있는지 체크. 통계/진행률 계산에서 해당 날짜를
// 분모/스트릭 판정에서 빼는 용도로만 쓰이며, 기능 자체를 막는 데는 쓰지 않는다(기능은 항상 그대로 열려있음).
// 월간 통계 루프 등에서 날짜마다 반복 호출되므로, getActiveMultiDayEvents(내부적으로 최대 MULTIDAY_LOOKBACK_DAYS일을 매번 역탐색하는 무거운 함수)를
// 매번 부르지 않도록 "그 오프 일정이 속한 시작일(dk)" 단위로 결과를 캐싱한다. 캐시는 앱 로드 세션 동안만 유지(새로고침 시 초기화)되며,
// 습관체크/리듬 등 다른 캐시와 마찬가지로 데이터 자체가 아니라 조회 결과만 캐싱하므로 sync가 로컬 데이터를 갱신하면 자동으로 최신 상태를 다시 계산함.
const _vacationDateCache={};
function isVacationDate(dOrDk){
  const dk=typeof dOrDk==='string'?dOrDk:dateKey(dOrDk);
  if(dk in _vacationDateCache)return _vacationDateCache[dk];
  const result=getActiveMultiDayEvents(dk).some(ev=>ev.isVacation);
  _vacationDateCache[dk]=result;
  return result;
}
// 오프 일정을 새로 저장/수정/삭제할 때 호출 — 캐시가 낡은 값을 들고 있지 않도록 통째로 비움(캐시 크기가 작아 재계산 비용 낮음).
// 화면에 습관 배너(월간 한달현황/주간 박스)가 떠 있으면 오프 반영이 통계에 즉시 보이도록 함께 다시 그림 —
// 두 함수 모두 대상 요소가 없으면 조용히 반환하는 방어 로직이 이미 있어 탭이 달라도 안전하게 호출 가능.
function _invalidateVacationCache(){
  Object.keys(_vacationDateCache).forEach(k=>delete _vacationDateCache[k]);
  if(typeof renderHabitMonthly==='function')renderHabitMonthly();
  refreshWeekBoard();
}
// ── 연속일정(며칠간 이어지는 일정) 공용 조회 함수 ──
// 특정 날짜(dk)를 범위(startDate~eventEndDate)로 품고 있는 연속일정을 전부 찾아 반환.
// 연속일정 row는 시작일의 date_key에만 저장되므로, 최근 MULTIDAY_LOOKBACK_DAYS일 이내를 거슬러 올라가며 훑는다.
// 반환 각 항목에 dayIndex(오늘이 며칠차인지, 1부터 시작)와 totalDays(총 며칠짜리인지)를 덧붙여준다.
const MULTIDAY_LOOKBACK_DAYS=45; // 연속일정 최대 길이 상한(일) — 이 값보다 긴 일정은 뒷부분이 오프/연속일정으로 인식되지 않음. 날짜별 캐시 덕에 늘려도 부하 작음
function getActiveMultiDayEvents(dk){
  const target=parseDk(dk);
  const result=[];
  for(let i=0;i<MULTIDAY_LOOKBACK_DAYS;i++){
    const d=new Date(target);d.setDate(d.getDate()-i);
    const startDk=dateKey(d);
    const todos=getTodos(startDk);
    todos.forEach((t)=>{
      if(!t.isEvent||!t.eventEndDate)return; // 연속일정이 아니면 스킵(하루짜리는 여기서 제외)
      if(startDk>dk||t.eventEndDate<dk)return; // 오늘이 범위 밖이면 스킵
      if(startDk===dk&&t.eventEndDate===dk)return; // 시작=종료(=오늘)면 실질적으로 하루짜리이므로 스킵(방어)
      const startD=parseDk(startDk);
      const endD=parseDk(t.eventEndDate);
      const totalDays=Math.round((endD-startD)/86400000)+1;
      const dayIndex=Math.round((target-startD)/86400000)+1;
      result.push({...t,_startDk:startDk,dayIndex,totalDays});
    });
  }
  return result;
}
// ── 월간 캘린더 전용: 날짜 범위(rangeStart~rangeEnd, dk 문자열)에 걸치는 연속일정 원본을 한 번에 모아 반환(중복 제거) ──
// 월간 달력은 전달/다음달 칸까지 그리므로 월 경계가 아니라 "달력 격자 전체 범위"를 넘겨 호출함.
// getActiveMultiDayEvents는 "하루 기준" 조회라 범위 전체를 훑으면 같은 이벤트가 여러 날에서 중복 조회됨.
// 이 함수는 범위 시작~끝(+앞쪽 룩백)만 스캔해 이벤트 원본을 cid 기준으로 1건씩만 모음 — computeWeekBars의 입력으로 사용.
// todosGetter: 어느 저장소(정식 todos_* 또는 캘린더 캐시)에서 읽을지 주입 — 기본은 정식 todos_*.
function getMultiDayEventsForRange(rangeStart,rangeEnd,todosGetter){
  const getFn=todosGetter||getTodos;
  const seen=new Set();
  const result=[];
  // 범위 시작일 기준으로 최대 MULTIDAY_LOOKBACK_DAYS일 전부터, 범위 마지막날까지 시작일 후보를 훑음
  const scanFrom=parseDk(rangeStart);scanFrom.setDate(scanFrom.getDate()-MULTIDAY_LOOKBACK_DAYS);
  const scanTo=parseDk(rangeEnd);
  for(let d=new Date(scanFrom);d<=scanTo;d.setDate(d.getDate()+1)){
    const startDk=dateKey(d);
    const todos=getFn(startDk);
    todos.forEach((t,idx)=>{
      if(!t.isEvent||!t.eventEndDate)return;
      if(t.eventEndDate<rangeStart||startDk>rangeEnd)return; // 이 범위와 전혀 안 겹치면 제외
      const key=t.cid||`${startDk}_${idx}`;
      if(seen.has(key))return;seen.add(key);
      result.push({...t,_startDk:startDk});
    });
  }
  return result;
}
function saveTodos(dk,v){
  S.set(S.key('todos',dk),v);
  S.set(S.key('todos_pending',dk),true); // 업로드 필요 플래그
  autoSync('todos',dk); // 온라인이면 즉시 업로드
}
// 반복 실체화 전용 저장 — saveTodos와 달리 todos_pending 플래그를 세우지 않음. 실체화는 사용자의 수동
// 편집이 아니라 시스템이 자동으로 채워넣는 것이라, "서버가 이 로컬 수정사항을 덮어쓰면 안 됨"을 뜻하는
// todos_pending과 의미가 다름. 이 플래그가 세워진 채 업로드가 한 번이라도 실패(오프라인 등)하면 이후
// syncTodosDown이 서버값 반영 자체를 계속 건너뛰게 되어, 서버 데이터가 정상이어도 로컬(recurRuleCid가
// 빠진 옛 캐시 등)이 영영 안 고쳐지는 문제가 실사용에서 발생함 — 그래서 별도로 분리.
function saveTodosRaw(dk,v){
  S.set(S.key('todos',dk),v);
  autoSync('todos',dk); // pending 플래그 없이 조용히 업로드 시도 — 실패해도 다음 sync down이 정상적으로 서버값을 반영할 수 있음
}
function getMemos(dk){return S.get(S.key('memos',dk))||[];}
// memos 서버 row → 로컬 저장 포맷 변환 (down/월간프리페치 공통 사용)
function memoRowToLocal(r){return {time:r.memo_time,text:r.text,created:r.created,cid:r.client_id||genCid(),photoUrl:r.photo_url||undefined};}
function saveMemos(dk,v){
  S.set(S.key('memos',dk),v);
  S.set(S.key('memos_pending',dk),true);
  autoSync('memos',dk);
}
function getSleep(dk){return S.get(S.key('sleep',dk))||{};}
// 수면 시간(분) — 취침/기상이 둘 다 있을 때만, 자정을 넘겨도 정상 계산(없으면 null). 통계바·주간 요약·수면 배너 등이 공용으로 사용.
function sleepDurMin(sl){
  if(!sl||!sl.sleep||!sl.wake)return null;
  const [sh,sm]=sl.sleep.split(':').map(Number),[wh,wm]=sl.wake.split(':').map(Number);
  return ((wh*60+wm)-(sh*60+sm)+1440)%1440;
}
// 고친 칸(sleep·wake·score)만 적어 두었다가 그 칸만 올림 — 단축어로 취침을 기록한 걸 이 기기가 아직 못 받은 채 기상을 눌러도 취침이 지워지지 않게(2026-12-31)
function saveSleepData(dk,v){
  const old=getSleep(dk),n=x=>x==null||x===''?null:x;
  S.set(S.key('sleep_dirty',dk),[...new Set([...(S.get(S.key('sleep_dirty',dk))||(S.get(S.key('sleep_pending',dk))?SLEEP_FIELDS:[])),...SLEEP_FIELDS.filter(k=>n(old[k])!==n(v[k]))])]);
  S.set(S.key('sleep',dk),v);S.set(S.key('sleep_pending',dk),true);autoSync('sleep',dk);
}
const SLEEP_FIELDS=['sleep','wake','score'],SLEEP_COL={sleep:'sleep_time',wake:'wake_time',score:'score'};
// sleep 서버 row → 로컬 저장 포맷 변환 (down/월간프리페치 공통 사용)
function sleepRowToLocal(r){return {sleep:r.sleep_time,wake:r.wake_time,score:r.score};}
function getSleepScore(dk){const d=getSleep(dk);return d.score!=null?d.score:null;}
function saveSleepScore(dk,score){
  const d=getSleep(dk);
  d.score=score;
  saveSleepData(dk,d);
}
// 최근 N일(오늘 제외, 어제부터)의 평균 수면 점수 계산
function getAvgSleepScore(days){
  days=days||7;
  let vals=[];
  let d=getLogicalDate();
  for(let i=1;i<=days;i++){
    const dd=new Date(d);dd.setDate(dd.getDate()-i);
    const dk=dateKey(dd);
    const sc=getSleepScore(dk);
    if(sc!=null)vals.push(sc);
  }
  if(vals.length===0)return null;
  const avg=Math.round(vals.reduce((a,b)=>a+b,0)/vals.length);
  return {avg:avg,sampleCount:vals.length};
}
// 날짜 목록의 평균 취침·기상 시각과 평균 수면 시간 — 취침·기상이 둘 다 있는 날만. 최근 N일 평균(getAvgSleepWindow)과 웰니스 이번 주가 함께 씀.
// 취침시각은 밤 11시~새벽까지 넓게 걸쳐 나타나므로, 자정 기준(4시)보다 늦은 12시를 경계로 보정한다.
// (예: 23시 취침도 01시 취침도 모두 "그날 밤 잠든 것"으로 같은 방향으로 평균에 반영되어야 함)
function sleepStatsOf(dks){
  const SLEEP_CUTOFF_MIN=12*60; // 정오 — 이 시각 이전은 전날 밤에 걸친 취침으로 간주
  const sleepVals=[],wakeVals=[],durVals=[];
  dks.forEach(dk=>{
    const sl=getSleep(dk);
    if(!sl||!sl.sleep||!sl.wake)return;
    const sMin=dawnTimeToAdjustedMin(sl.sleep,SLEEP_CUTOFF_MIN),wMin=_dawnTimeToMin(sl.wake);
    if(sMin==null||wMin==null)return;
    sleepVals.push(sMin);wakeVals.push(wMin);durVals.push(sleepDurMin(sl));
  });
  if(!sleepVals.length)return null;
  const avg=a=>a.reduce((x,y)=>x+y,0)/a.length;
  const fmt=m=>{m=(Math.round(m)%1440+1440)%1440;return pad(Math.floor(m/60))+':'+pad(m%60);};
  const bed=avg(sleepVals),wake=avg(wakeVals);
  return {bedAdj:bed,sleepMin:(bed%1440+1440)%1440,wakeMin:(wake%1440+1440)%1440,sleepStr:fmt(bed),wakeStr:fmt(wake),durMin:avg(durVals),sampleCount:sleepVals.length};
}
// 최근 N일(오늘 제외, 어제부터)의 평균 취침·기상 시각
function getAvgSleepWindow(days){
  days=days||7;
  const d=getLogicalDate(),dks=[];
  for(let i=1;i<=days;i++){const dd=new Date(d);dd.setDate(dd.getDate()-i);dks.push(dateKey(dd));}
  return sleepStatsOf(dks);
}
// 수면 점수(애플워치 등 외부 기록) → 표정 아이콘 매핑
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
// 식사 카테고리 라벨/키 순서 — 리듬바, 오늘탭 카드, 캘린더 상세보기, 마크다운 백업 등
// 여러 화면에서 각자 다른 문구("아침"/"아침 식사")로 중복 정의되던 것을 통일.
const MEAL_LABELS={breakfast:'아침',lunch:'점심',dinner:'저녁',snack:'간식'};
const MEAL_KEYS=['breakfast','lunch','snack','dinner'];
var MEAL_BLOCK_MIN=30; // 끼니 하나의 길이 — 하루 막대와 리듬 통계가 같은 값을 씀(7단계 P3-9 통일, 예전엔 통계만 60분). var: 위쪽 함수에서 먼저 불려도 안전
function getMeals(dk){return S.get(S.key('meals',dk))||{};}
// meal_entries 서버 행들(끼니당 1행, 한 날짜분) → 로컬 저장 포맷(하루 한 객체) 변환. 서버에서 내려온 3군데 지점이 모두 이 함수를 거침. 로컬 모양은 예전 그대로라 화면 코드는 건드릴 필요 없음.
function mealRowsToLocal(rows){
  const o={};
  MEAL_KEYS.forEach(k=>{o[k]='';o[k+'_time']='';o[k+'_shoot']=false;o[k+'_memo']='';o[k+'_out']=false;o[k+'_al']=false;});
  rows.forEach(r=>{
    const k=r.slot;if(!MEAL_KEYS.includes(k))return;
    o[k]=r.menu||'';o[k+'_time']=r.meal_time||'';o[k+'_shoot']=!!r.shoot;o[k+'_memo']=r.memo||'';o[k+'_out']=!!r.eating_out;o[k+'_al']=!!r.alcohol;
  });
  return o;
}
// 로컬 pending 컬럼 이름(breakfast / breakfast_time / breakfast_shoot / breakfast_memo) ↔ 서버 meal_entries(끼니 한 줄) 컬럼
const MEAL_FIELD_COL={menu:'menu',time:'meal_time',shoot:'shoot',memo:'memo',out:'eating_out',al:'alcohol'};
const MEAL_FLAG_FIELDS=['shoot','out','al']; // 켜고 끄는 표시 칸(서버 boolean)
function _mealColToSlotField(col){
  const m=col.match(/^(breakfast|lunch|snack|dinner)(?:_(time|shoot|memo|out|al))?$/);
  return m?{slot:m[1],field:m[2]||'menu'}:null;
}
function _mealLocalToServer(local,col,field){return MEAL_FLAG_FIELDS.includes(field)?!!local[col]:(local[col]||null);}
// 식사 필드 단위 저장 — 메뉴명 또는 시간 중 "실제로 바뀐 필드 하나"만 로컬 갱신 + 서버 patch.
// 예전엔 그 날 4끼 전체를 객체로 합쳐 통째로 push하는 구조라, 로컬 캐시가 최신이 아닌
// 상태(예: 다른 기기에서 방금 등록한 시간을 아직 못 받아온 상태)에서 메뉴만 고쳐도
// 무관한 시간 필드까지 서버에서 통째로 사라지는 문제가 반복됐음.
// 이제는 바뀐 필드 하나만 pending 큐에 쌓고 서버로도 그 필드만 patch하므로,
// 로컬이 낡아 있어도 서버의 다른 필드를 건드릴 방법 자체가 없음.
function patchMealField(dk,key,field,value){
  const m=getMeals(dk);
  const col=field==='menu'?key:key+'_'+field; // field: menu | time | shoot | memo | out | al
  m[col]=value;
  S.set(S.key('meals',dk),m);
  const pend=S.get(S.key('meals_fields_pending',dk))||[];
  if(!pend.includes(col))pend.push(col);
  S.set(S.key('meals_fields_pending',dk),pend);
  autoSync('meals_field',dk);
  if(dk===dateKey(currentDate))renderTodayMeal();
}
// ── 독서(reading_books) → contents 통합 어댑터 ──
// book은 이제 별도 테이블이 아니라 contents의 cat='book' 항목. 기존 37곳 호출부가 기대하는
// book shape({cid,title,status:'reading'|'done'|'paused',pages,totalPages,seconds,unit,percent,
// todayDate,todayStart,poster,author,created,completedAt,linkedContent,contentMk,contentTitle})는
// 최대한 그대로 유지해 호출부 변경을 최소화한다.
// status 매핑: contents.status('watching'|'done'|'stopped') ↔ book.status('reading'|'done'|'paused')
const _BOOK_STATUS_TO_CONTENT={reading:'watching',done:'done',paused:'stopped'};
const _CONTENT_STATUS_TO_BOOK={watching:'reading',done:'done',stopped:'paused'};
// todayStart/todayDate(오늘 읽은 양 계산용)는 drama/movie 시청 스톱워치의 시작시각 관리와 동일하게
// 서버에 남기지 않는 세션성 로컬 값 — 메모리 캐시로만 관리(자정 지나면 자연히 today_date 불일치로 무효화됨).
let _bookTodayMap={}; // {cid: {todayDate, todayStart}}
// 서재 스캔 범위(감사 P2-7, 6-4) — 예전엔 24개월 고정이라 2년 넘은 완독 책이 서재에서 빠졌음.
// 이제 기기에 있는 가장 오래된 콘텐츠 달까지(최소 24개월). getter라 기존 사용처(_bookScanMonths())는 그대로 둠.
let _bookScanCache=null;
function _bookScanMonths(){
  if(_bookScanCache&&Date.now()-_bookScanCache.at<60000)return _bookScanCache.n;
  let oldest=null;
  try{for(let i=0;i<localStorage.length;i++){const m=(localStorage.key(i)||'').match(/^contents:(\d{4})-(\d{2})$/);if(m){const v=(+m[1])*12+(+m[2])-1;if(oldest==null||v<oldest)oldest=v;}}}catch(e){}
  const now=new Date();const cur=now.getFullYear()*12+now.getMonth();
  const n=Math.max(24,oldest==null?0:cur-oldest+1);
  _bookScanCache={n,at:Date.now()};
  return n;
}
function _bookContentToShape(c,mk){
  const todaySnap=_bookTodayMap[c.cid];
  const useToday=todaySnap&&todaySnap.todayDate===dateKey(getLogicalDate());
  return {
    cid:c.cid,title:c.title,
    status:_CONTENT_STATUS_TO_BOOK[c.status]||'reading',
    unit:c.unitLabel||'pages',
    pages:c.unitLabel==='pages'?(c.currentUnit||0):0,
    totalPages:c.unitLabel==='pages'?(c.totalUnit||null):null,
    percent:c.unitLabel==='percent'?(c.currentUnit||0):0,
    seconds:c.readSeconds||0,
    todayDate:useToday?todaySnap.todayDate:null,
    todayStart:useToday?todaySnap.todayStart:0,
    poster:c.poster||null,author:c.author||'',
    created:c.created,completedAt:c.status==='done'?(c.endDate||null):null,
    lastActivityAt:c.lastActivityAt||0,
    linkedContent:true,contentMk:mk,contentTitle:c.title
  };
}
// 최근 _bookScanMonths()개월의 book 카테고리 항목을 모아 book shape 배열로 리턴.
// renderReadingHub 등 한 렌더 사이클에서 여러 하위 함수가 반복 호출하므로 짧게 메모이제이션
// (saveContents/upsertBookLocal 등 contents가 바뀌는 모든 지점에서 _booksCache=null로 무효화됨).
let _booksCache=null;
function getBooks(){
  if(_booksCache)return _booksCache;
  const now=new Date();
  const result=[];
  const seen=new Set();
  for(let i=0;i<_bookScanMonths();i++){
    const mk=monthKey(new Date(now.getFullYear(),now.getMonth()-i,1));
    getContents(mk).forEach(c=>{
      if(c.cat!=='book'||!c.cid||seen.has(c.cid))return;
      seen.add(c.cid);
      result.push(_bookContentToShape(c,mk));
    });
  }
  _booksCache=result;
  return result;
}
function getQuotes(){return S.get('reading_quotes')||[];}
function saveQuotesLocal(arr){S.set('reading_quotes',arr);}
function upsertQuoteLocal(q){
  const arr=getQuotes();
  const i=arr.findIndex(x=>x.cid===q.cid);
  if(i>=0)arr[i]=q;else arr.push(q);
  saveQuotesLocal(arr);
  S.set('quote_pending_'+q.cid,true);
  autoSync('reading_quote',q.cid);
}
async function deleteQuoteLocal(cid){
  saveQuotesLocal(getQuotes().filter(q=>q.cid!==cid));
  const pend=S.get('quote_delpending_list')||[];
  if(!pend.includes(cid))pend.push(cid);
  S.set('quote_delpending_list',pend);
  const res=await supaFetch(`reading_quotes?cid=eq.${cid}`,'DELETE');
  if(res!==null)S.set('quote_delpending_list',(S.get('quote_delpending_list')||[]).filter(c=>c!==cid));
}
// 업로드가 성공하고 그사이 문장이 다시 바뀌지 않았을 때만 대기 표시를 끔(감사 P1-1 — 예전엔 실패해도 껐음)
async function syncQuoteUp(cid){
  const q=getQuotes().find(x=>x.cid===cid);
  if(!q)return false;
  const sent=JSON.stringify(q);
  const ok=await supaUpsert('reading_quotes','cid',[{cid:q.cid,book_cid:q.bookCid,text:q.text,created:q.created,comment:q.comment||'',fav:!!q.fav}]);
  if(ok&&JSON.stringify(getQuotes().find(x=>x.cid===cid)||null)===sent)S.set('quote_pending_'+cid,false);
  return !!ok;
}
async function syncQuotesDownAll(){
  const rows=await supaFetch('reading_quotes?order=created');
  if(!rows)return false;
  const dels=new Set(S.get('quote_delpending_list')||[]); // 지웠는데 아직 서버에 남은 문장이 되살아나지 않게
  const local=getQuotes();
  const localByCid={};
  local.forEach(q=>{localByCid[q.cid]=q;});
  const merged=rows.filter(r=>!dels.has(r.cid)).map(r=>{
    if(S.get('quote_pending_'+r.cid)&&localByCid[r.cid])return localByCid[r.cid]; // 업로드 대기중이면 로컬 우선
    return {cid:r.cid,bookCid:r.book_cid,text:r.text,created:r.created,comment:r.comment||'',fav:!!r.fav};
  });
  // 서버에 아직 없지만 로컬에 pending중인 신규 문장도 보존
  local.forEach(q=>{
    if(S.get('quote_pending_'+q.cid)&&!merged.find(m=>m.cid===q.cid))merged.push(q);
  });
  saveQuotesLocal(merged);
  renderChQuotes();
  return true;
}
// 못 지운 문장 다시 지우기 — 예전엔 앱을 켤 때만 다시 시도했음
async function flushQuoteDels(){
  for(const cid of S.get('quote_delpending_list')||[]){
    const res=await supaFetch(`reading_quotes?cid=eq.${cid}`,'DELETE');
    if(res!==null)S.set('quote_delpending_list',(S.get('quote_delpending_list')||[]).filter(c=>c!==cid));
  }
}
// book shape를 다시 contents 필드로 되돌려 저장. cid로 항목을 찾아 반영하고, 없으면(완전 신규 책) 새 contents 항목 생성.
function upsertBookLocal(book){
  if(book.todayDate)_bookTodayMap[book.cid]={todayDate:book.todayDate,todayStart:book.todayStart||0};
  const now=new Date();
  const found=_findContentByCidNearMkInRange(book.cid,_bookScanMonths());
  const targetMk=book.contentMk||(found?found.mk:monthKey(now));
  const list=getContents(targetMk);
  let item=found?found.list[found.idx]:list.find(c=>c.cid===book.cid);
  const isNew=!item;
  if(!item){
    item={cid:book.cid,cat:'book',title:book.contentTitle||book.title,status:_BOOK_STATUS_TO_CONTENT[book.status]||'watching',
      startDate:dateKey(now),poster:book.poster||null,author:book.author||'',review:'',stars:0,notes:[],created:book.created||Date.now()};
    list.push(item);
  }
  const newStatus=_BOOK_STATUS_TO_CONTENT[book.status]||item.status;
  const wasFinished=!isNew&&isFinishedStatus(item.status); // 방금 완결로 전환되는지 판별(아래 감상 요약을 1회만 계산하기 위함)
  if(!isNew){const ph=_pauseHistoryOnResume(item,newStatus);if(ph)item.pauseHistory=ph;} // 중단→읽는중이면 멈춤 이력 추가
  if(newStatus==='watching')item.endDate=null;
  else if(item.status!=='watching'||item.endDate==null)item.endDate=item.endDate||dateKey(getLogicalDate()); // watching→done/stopped 전환 시에만 종료일 채움(새벽 4시 전은 전날), 이미 종료된 건 유지
  item.status=newStatus;
  item.unitLabel=book.unit||'pages';
  item.currentUnit=book.unit==='pages'?(book.pages||0):(book.percent||0);
  item.totalUnit=book.unit==='pages'?(book.totalPages||null):100;
  item.readSeconds=book.seconds||0;
  if(book.poster)item.poster=book.poster;
  if(book.author)item.author=book.author;
  if(book.stars)item.stars=book.stars;
  if(book.review){
    // 총평 텍스트가 실제로 바뀐 경우에만 저장 시점을 새로 찍음 — 등록/수정창과 같은 규칙(오늘탭 메모 배너 기준일)
    if(book.review!==item.review){const st=_reviewStampNow();item.reviewSavedDk=st.dk;item.reviewSavedTime=st.time;}
    item.review=book.review;
  }
  if(book.status==='done'&&!item.endDate)item.endDate=book.completedAt||dateKey(getLogicalDate());
  if(isFinishedStatus(newStatus)&&!wasFinished)Object.assign(item,computeWatchSummary('book',item.cid,item.title,item.startDate,item.endDate)); // 완결 시점 감상 요약 스냅샷(전환 시 1회)
  saveContents(found?found.mk:targetMk,found?found.list:list);
}
// _findContentByCidNearMk는 최근 2개월만 보므로, 서재 전체(완독 포함 넉넉한 범위)를 찾을 때 쓰는 확장판.
function _findContentByCidNearMkInRange(cid,monthsBack){
  const now=new Date();
  for(let i=0;i<monthsBack;i++){
    const mk=monthKey(new Date(now.getFullYear(),now.getMonth()-i,1));
    const list=getContents(mk);
    const idx=list.findIndex(c=>c.cid===cid);
    if(idx>=0)return{mk,list,idx};
  }
  return null;
}
function markReadingActivityToday(){
  const key='reading_dates';
  const arr=getGoal(key).filter(l=>l&&l.trim());
  const today=dateKey(getLogicalDate()); // 새벽 4시 기준(7단계 P3-4 통일) — 새벽 1시에 읽어도 전날 독서로 기록
  if(!arr.includes(today)){arr.push(today);saveGoal(key,arr);}
}
function getHabits(){return S.get('habits')||DEFAULT_HABITS;}
function saveHabits(v){S.set('habits',v);markGPending('habits');autoSync('habits',null);}
// _habitPeriods/_isHabitActiveOn 정의는 파일 하단(HABIT MONTHLY 섹션)에 있음 — function 선언 호이스팅으로 순서 무관 동작.
// 구간(periods)이 비어 있으면 "정보 없음"이지 "꺼짐"이 아니므로 켜짐으로 본다.
function _isHabitCurrentlyOn(h){
  const p=_habitPeriods(h);
  if(!p.length)return true;
  const last=p[p.length-1];
  return !!last&&!last.end;
}
function getActiveHabits(){return getHabits().filter(_isHabitCurrentlyOn);}
function getHabitChecks(wk){return S.get(S.key('hc',wk))||{};}
// 습관 체크 시각(별도 저장소) — 기존 checks[key]=true/false 불리언 구조를 안 건드리기 위해 분리.
// 새벽홈탭 타임라인 등에서 "몇 시에 체크했는지"가 필요할 때만 참조.
function getHabitCheckTimes(wk){return S.get(S.key('hcTime',wk))||{};}
// 습관 체크/시각 저장(setter+동기화)은 checkHabitDirect(자동체크)와 toggleHabitCheckWithTime(수동체크)
// 두 곳으로 통일되어 있음 — 과거엔 saveHabitChecks/saveHabitCheckTimes를 각각 따로 호출해
// syncHCUp이 두 번 발사되며 레이스 컨디션(checked_time이 null로 덮어써짐)이 있었음.
// 습관 체크 온/오프를 시각 기록과 함께 한 번에 처리하는 공통 함수.
// checks[key]와 hcTimes[key]를 모두 로컬에 반영한 뒤 서버 동기화(syncHCUp)를 1회만 호출해
// checkHabitDirect와 동일하게 레이스 컨디션(먼저 나간 시각-없는 요청이 나중에 도착해 checked_time을
// null로 덮어쓰는 문제)을 방지한다. 호출부는 checks 객체를 직접 변경하지 않고 이 함수만 호출하면 됨.
function toggleHabitCheckWithTime(wk,habitId,dow,dk){
  const key=habitId+'-'+dow;
  const checks=getHabitChecks(wk);
  const wasOn=!!checks[key];
  const hcTimes=getHabitCheckTimes(wk);
  if(wasOn){
    delete checks[key];
    if(hcTimes[key])delete hcTimes[key];
    addDelPending('hc',wk,habitId+'|'+dk);
  }else{
    checks[key]=true;
    hcTimes[key]=pad(new Date().getHours())+':'+pad(new Date().getMinutes());
  }
  S.set(S.key('hc',wk),checks);
  S.set(S.key('hcTime',wk),hcTimes);
  S.set('hc_pending_'+wk,true);
  autoSync('hc',wk);
  return checks;
}
function getContents(mk){
  const arr=S.get(S.key('contents',mk))||[];
  // (예전 startDay/endDay → startDate/endDate 변환은 7단계에서 제거 — 서버 contents에 day 컬럼이 없고 모든 기기가 이미 변환됨)
  // cid가 없는 항목은 여기서 즉시 발급하지 않음 — syncContentsDown이 서버의
  // client_id와 title+startDate 기준으로 먼저 매칭할 기회를 준 뒤에도 없으면 그때 발급.
  return arr;
}
// 이번달+지난달 콘텐츠를 합쳐 반환(중복 제거, 각 항목에 _mk=월키 부여) — 월초에 지난달부터 이어지는 진행중 콘텐츠를 놓치지 않기 위한 공용 조회.
// 진행중 작품 목록/질문 상황 조건이 같은 조회를 각자 반복하던 것을 통합.
function getRecentMonthsContents(base){
  const curMk=monthKey(base||new Date());
  const prevMk=_monthKeysBack(curMk,1)[0];
  const pc=_prevAndCarriedContents(curMk);
  const seen=new Set(),out=[];
  const add=(c,m)=>{const k=_contentKey(c);if(seen.has(k))return;seen.add(k);out.push({...c,_mk:m});};
  pc.filter(x=>x.mk===prevMk).forEach(x=>add(x.c,x.mk));
  getContents(curMk).forEach(c=>add(c,curMk));
  pc.filter(x=>x.mk!==prevMk).forEach(x=>add(x.c,x.mk));
  return out;
}
// Supabase에서 cat=music만 서버 필터링으로 직접 조회 — 저녁 플리(전체 기간 랜덤) 등 월 경계 없는 조회용
// 리듬탭 폼 칩 선택지 — 카테고리별 [{label,cid?}]. 감상=진행중 드라마·영화(cid로 콘텐츠 연동), 외출=오늘 일정,
// 업무=오늘 업무 일정+재택/외근, 그 외=공용 서브선택 목록(RHYTHM_QUICK_CHOICES). 칩이 나오는 모든 곳이 이 함수 하나를 씀.
function getRhythmChipOptions(cat){
  if(cat==='enjoy')return _getOngoingWatchingWithCid().slice(0,4).map(c=>({label:(c.cat==='drama'?'드라마':'영화')+' - '+c.title,cid:c.cid}));
  const events=(cat==='appointment'||cat==='work')?getTodayEventChipTitles(cat).map(t=>({label:t})):[];
  return events.concat((RHYTHM_QUICK_CHOICES[cat]||[]).map(x=>({label:x.label})));
}
// 리듬바 칩용 — 오늘 일정 중 조건에 맞는 것의 제목 목록(시간순, 시간 없는 일정은 뒤).
// kind 'appointment'(외출): 업무가 아닌 "시간이 지정된" 일정 — 시간창(±60분)은 없앴음(일찍 출발해도 뜨도록). 하루종일 일정(생일/기념일 등)은 노이즈라 제외.
// kind 'work'(업무): 업무 카테고리 일정 전부(시간 무관) — 며칠 이어지는 업무 일정도 오늘을 지나는 중이면 포함.
function getTodayEventChipTitles(kind){
  const dk=dateKey(new Date());
  const byCid=new Map(); // 오늘 시작 연속일정은 getTodos와 getActiveMultiDayEvents 양쪽에 잡히므로 cid로 중복 제거
  [...getTodos(dk),...(kind==='work'?getActiveMultiDayEvents(dk):[])].forEach(t=>{if(t.isEvent)byCid.set(t.cid||t.text,t);});
  const match=kind==='work'?(t=>t.eventCat==='work'):(t=>t.eventTime&&t.eventCat!=='work');
  return [...byCid.values()].filter(match)
    .sort((a,b)=>(a.eventTime||'99:99').localeCompare(b.eventTime||'99:99'))
    .map(t=>parseTodoTextParts(t.text).parts[0]||t.text);
}
function saveContents(mk,v){
  const prev=S.get(S.key('contents',mk))||[];
  const prevByCid={};
  prev.forEach(it=>{if(it.cid)prevByCid[it.cid]=it;});
  const now=Date.now();
  v.forEach(it=>{
    const p=it.cid?prevByCid[it.cid]:null;
    const isSame=p&&p.status===it.status&&p.startDate===it.startDate&&p.endDate===it.endDate&&p.review===it.review&&p.reviewSavedDk===it.reviewSavedDk&&p.reviewSavedTime===it.reviewSavedTime&&p.stars===it.stars&&p.title===it.title&&p.totalUnit===it.totalUnit&&p.currentUnit===it.currentUnit&&p.unitLabel===it.unitLabel&&p.readSeconds===it.readSeconds&&p.lastActivityAt===it.lastActivityAt&&JSON.stringify(p.notes||[])===JSON.stringify(it.notes||[]);
    if(!isSame)it.updatedAt=now;
    else if(p&&p.updatedAt)it.updatedAt=p.updatedAt;
  });
  S.set(S.key('contents',mk),v);
  S.set(S.key('contents_pending',mk),true);
  _booksCache=null; // getBooks() 메모이제이션 무효화 — contents가 바뀌면 book 목록도 바뀔 수 있으므로
  // contents 동기화(Up/Down)는 mk별로 직렬화 — runContentsSyncLocked 큐를 통해서만 실행
  runContentsSyncLocked(mk,()=>autoSync('contents',mk));
}
// ── contents mk별 동기화 락
// syncContentsDown(다운로드+병합)과 saveContents→syncContentsUp(업로드)이
// 같은 월(mk)에 대해 동시에 실행되면, 늦게 끝나는 쪽이 오래된 스냅샷으로
// 최신 로컬 변경을 덮어써버리는 경합이 생김(독서코너 상태변경이 콘텐츠탭
// 왕복 후 되돌아가는 문제의 원인). mk별 Promise 체인으로 항상 한 번에
// 하나의 동기화 작업만 실행되도록 강제한다.
const _contentsSyncChain={};
function runContentsSyncLocked(mk,fn){
  const prevChain=_contentsSyncChain[mk]||Promise.resolve();
  const nextChain=prevChain.then(fn).catch(()=>{});
  _contentsSyncChain[mk]=nextChain;
  return nextChain;
}
function getGoal(key){return S.get(key)||[''];}
function saveGoal(key,lines){S.set(key,lines);markGPending(key);autoSync('goal',key);}

// ── SUPABASE SYNC
function _todoRow(dk,t){return {date_key:dk,text:t.text,done:t.done,created:t.created,time_section:t.timeSection||'none',client_id:t.cid,strike_parts:t.strikeParts||[],strike_times:t.strikeTimes||{},completed_at:(t.completedAt!=null?t.completedAt:null),sort_order:(typeof t.sortOrder==='number'?t.sortOrder:null),is_event:!!t.isEvent,event_cat:t.eventCat||null,event_time:t.eventTime||null,event_end_date:t.eventEndDate||null,cat:t.cat||'todo',pinned:!!t.pinned,recur_rule_cid:t.recurRuleCid||null,alert_time:t.alertTime||null,event_alert_on:!!t.eventAlertOn,todo_alert_on:!!t.todoAlertOn,is_vacation:!!t.isVacation,link:t.link||null};}
async function syncTodosDown(dk){return syncTodosDownMany([dk]);}
// 같은 dk에 대한 업로드가 동시에(재진입) 실행되는 것을 막는 락 — saveTodos의 즉시 업로드(autoSync)와
// 탭 전환/주기 동기화(syncAll)가 같은 dk를 거의 동시에 올리면, 두 개의 upsert 요청이 겹쳐 서버가
// "ON CONFLICT DO UPDATE cannot affect row a second time"로 거부하는 경합이 있었음.
// 기존엔 이미 진행 중인 업로드가 있으면 새로 시작하지 않고 그 결과를 그대로 기다렸다가
// 반환했으나, 이 경우 락에 걸린 호출이 "자신이 요청한 시점 이후의 로컬 변경(삭제 등)"을 서버에 반영하지
// 못한 채 남의 결과를 그대로 돌려받는 유실이 발생함(삭제 addDelPending 직후 saveTodos→syncTodosUp이
// 락에 걸리면, 그 삭제가 반영 안 된 이전 업로드 결과를 "성공"으로 착각해 todos_pending을 꺼버림 —
// 실제 재발 사건으로 확정). 요청 병합(coalescing) 방식으로 교체: 락에 걸린 동안 들어온
// 요청은 진행 중인 작업이 끝난 뒤 반드시 한 번 더(그 시점의 최신 로컬 상태로) 실행되도록 큐잉한다.
// 할일·메모·리듬이 함께 씀(예전엔 할일에만 있어서, 메모·리듬은 거의 동시에 두 번 올릴 때 옛 내용이 나중에 도착할 수 있었음)
const _upRunning=new Map(),_upQueued=new Map(); // '종류|날짜' → 실행 중 / 끝난 뒤 한 번 더 예약된 Promise
async function _coalesceUp(id,fn){
  if(_upRunning.has(id)){
    // 이미 실행 중 — 그 결과를 재사용하지 않고, 끝나면 최신 로컬 상태로 반드시 한 번 더 돌린 결과를 기다림
    if(!_upQueued.has(id))_upQueued.set(id,_upRunning.get(id).catch(()=>{}).then(()=>{_upQueued.delete(id);return _coalesceUp(id,fn);}));
    return _upQueued.get(id);
  }
  const p=fn();
  _upRunning.set(id,p);
  try{return await p;}finally{_upRunning.delete(id);}
}
// 올리고 나서 '대기' 표시를 끄는 곳은 여기 하나 — 성공했고, 올리는 사이에 그 묶음을 다시 고치지 않았고, 지울 것도 안 남았을 때만 끔.
// 예전엔 성공하면 무조건 꺼서, 올리는 중에 또 고친 내용이 '다 올렸음'으로 표시되고 다음 내려받기 때 덮일 수 있었음(2026-12-29).
const _UP_FN={todos:dk=>syncTodosUp(dk),memos:dk=>syncMemosUp(dk),rblocks:dk=>syncRhythmBlocksUp(dk),contents:mk=>syncContentsUp(mk)};
async function upAndClear(type,key){
  const raw=()=>localStorage.getItem(S.key(type,key)),sent=raw();
  const ok=await _UP_FN[type](key);
  if(ok&&raw()===sent&&!getDelPendingCids(type,key).length)S.set(S.key(type+'_pending',key),false);
  return !!ok;
}
async function syncTodosUp(dk){return _coalesceUp('todos|'+dk,()=>_syncTodosUpInner(dk));}
async function _syncTodosUpInner(dk){
  const todos=getTodos(dk);
  if(ensureItemCids(todos))S.set(S.key('todos',dk),todos);
  // 업로드 직전 cid 기준 dedupe 안전망 — 서버가 "ON CONFLICT DO UPDATE cannot affect row a second time"로
  // 거부하는 경우는 로컬 배열 안에 같은 cid가 두 번 이상 있다는 뜻(정상 경로에선 발생하지 않아야 하지만,
  // 과거 버전의 버그나 예외적 타이밍에 로컬에 중복이 남았을 가능성에 대비한 방어적 정리). 먼저 나온 것만 남김.
  const seenCids=new Set();
  const deduped=todos.filter(t=>{
    if(!t.cid)return true;
    if(seenCids.has(t.cid))return false;
    seenCids.add(t.cid);
    return true;
  });
  if(deduped.length!==todos.length)S.set(S.key('todos',dk),deduped);
  const delCids=getDelPendingCids('todos',dk);
  const ok=await syncListUpSafe('todos',`date_key=eq.${dk}`,'date_key,client_id',deduped,
    t=>_todoRow(dk,t),
    delCids);
  if(ok)delCids.forEach(cid=>removeDelPending('todos',dk,cid));
  return ok;
}
function _memoRow(dk,m){return {date_key:dk,memo_time:m.time,text:m.text,created:m.created,client_id:m.cid,photo_url:m.photoUrl||null};}
async function syncMemosDown(dk){return syncMemosDownMany([dk]);}
async function syncMemosUp(dk){return _coalesceUp('memos|'+dk,()=>_syncMemosUpInner(dk));}
async function _syncMemosUpInner(dk){
  const memos=getMemos(dk);
  if(ensureItemCids(memos))S.set(S.key('memos',dk),memos);
  const delCids=getDelPendingCids('memos',dk);
  const ok=await syncListUpSafe('memos',`date_key=eq.${dk}`,'date_key,client_id',memos,
    m=>_memoRow(dk,m),
    delCids);
  if(ok)delCids.forEach(cid=>removeDelPending('memos',dk,cid));
  // 이 날짜에 아직 R2 업로드가 끝나지 않은 사진(pending_upload)이 있으면, 방금 photo_url=null로
  // 서버에 올라간 스냅샷을 syncMemosDown이 그대로 되받아 로컬 사진을 지워버리는 레이스를 막기 위해
  // pending 해제를 보류 — 업로드 완료 후 재저장될 때 다시 syncMemosUp이 돌며 정상 해제됨.
  const stillUploading=memos.some(m=>m.photoStatus==='pending_upload');
  return ok&&!stillUploading;
}
async function syncSleepDown(dk){return syncSleepDownMany([dk]);}
// 성공 여부를 돌려줌 — 호출부는 true일 때만 sleep_pending을 끈다(감사 P1-1).
// 값을 전부 비운 경우도 서버에 빈 값으로 올림(감사 P3-6 — 예전엔 건너뛰어서 서버의 옛 값이 다시 내려왔음).
async function syncSleepUp(dk){
  const d=getSleep(dk),fields=S.get(S.key('sleep_dirty',dk))||SLEEP_FIELDS,row={date_key:dk};
  if(!fields.length)return true;
  fields.forEach(k=>{row[SLEEP_COL[k]]=d[k]==null||d[k]===''?null:d[k];});
  const ok=await supaUpsert('sleep','date_key',[row]); // 행 하나라, 넣지 않은 칸은 서버 값 그대로
  return !!ok;
}
// 업로드 성공 후, 그사이 같은 날짜를 다시 고치지 않았을 때만 대기 표시를 끔(고쳤으면 다음 동기화에서 다시 올라감)
async function _syncSleepUpAndClear(dk){
  const sent=JSON.stringify(getSleep(dk));
  const ok=await syncSleepUp(dk);
  if(ok&&JSON.stringify(getSleep(dk))===sent){S.set(S.key('sleep_pending',dk),false);try{localStorage.removeItem(S.key('sleep_dirty',dk));}catch(e){}}
  return ok;
}
async function syncMealsDown(dk){return syncMealsDownMany([dk]);}
// 필드 단위 patch — pending 큐에 쌓인 컬럼만 골라서 서버로 보냄(나머지 컬럼은 손대지 않음).
// resolution=merge-duplicates upsert는 body에 없는 컬럼을 기존값 그대로 두므로,
// 로컬이 낡아 있어도 서버의 다른 필드를 덮어쓸 방법이 없어짐.
async function syncMealsUp(dk){
  const pend=S.get(S.key('meals_fields_pending',dk))||[];
  if(!pend.length)return true;
  const local=getMeals(dk);
  // 끼니(slot)별로 "바뀐 필드만" 담아 요청 하나씩 — 일괄 upsert는 키가 다른 행의 빠진 컬럼을 null로 채워 덮어쓰므로 끼니마다 따로 보냄.
  // (body에 없는 컬럼은 서버 값 그대로 두므로, 로컬이 낡아 있어도 서버의 다른 필드를 덮어쓸 방법이 없음 — 예전 구조와 같은 원칙)
  const bySlot={},sent={};
  const drop=[]; // 해석할 수 없는 옛 대기 표시는 올릴 수 없으니 정리
  pend.forEach(col=>{
    const p=_mealColToSlotField(col);
    if(!p){drop.push(col);return;}
    const v=_mealLocalToServer(local,col,p.field);
    sent[col]=v;
    (bySlot[p.slot]=bySlot[p.slot]||{date_key:dk,slot:p.slot})[MEAL_FIELD_COL[p.field]]=v;
  });
  const okCols=[...drop];
  let allOk=true;
  for(const slot of Object.keys(bySlot)){
    const ok=await supaUpsert('meal_entries','date_key,slot',[bySlot[slot]]);
    if(ok){pend.forEach(col=>{const p=_mealColToSlotField(col);if(p&&p.slot===slot)okCols.push(col);});}
    else allOk=false;
  }
  // 업로드 도중 같은 칸을 다시 고쳤으면 그 칸은 대기 표시를 유지 — 보낸 값과 지금 로컬 값이 같은 칸만 해제.
  const now=getMeals(dk);
  S.set(S.key('meals_fields_pending',dk),(S.get(S.key('meals_fields_pending',dk))||[]).filter(c=>{
    if(!okCols.includes(c))return true;
    if(drop.includes(c))return false;
    const p=_mealColToSlotField(c);
    return _mealLocalToServer(now,c,p.field)!==sent[c];
  }));
  if(dk===dateKey(currentDate))renderTodayMeal();
  return allOk;
}
async function syncHabitsDown(){
  if(isGPending('habits'))return gpendUpAndClear('habits');
  const rows=await supaFetch('habits?order=sort_order');
  if(!rows||isGPending('habits'))return false;
  if(rows.length===0&&getHabits().length>0){syncHabitsUp();return true;}
  // habit_id(카탈로그 id)/custom도 함께 복원 — 이걸 빠뜨리면 로컬의 id가 사라져
  // 습관과 과거 체크 기록(id 기반 키)의 연결이 끊김.
  // 활성/비활성 이력을 periods(jsonb 배열) 컬럼 하나로 관리 —
  // 온오프를 반복해도 각 활성 구간이 독립적으로 누적 보존됨(구간 배열 push/close 방식).
  if(rows.length>0)S.set('habits',rows.map(r=>{
    const h={name:r.name,color:r.color};
    if(r.habit_id)h.id=r.habit_id;
    if(r.custom)h.custom=true;
    if(r.periods&&r.periods.length)h.periods=r.periods;
    return h;
  }));
  return true;
}
// 습관은 지우지 않고 켜고 끄기(periods)만 하므로(2026-09-06~) 서버 행을 지우는 경로는 없음.
async function syncHabitsUp(){
  const h=getHabits();
  if(h.length){
    const ok=await supaUpsert('habits','name',h.map((hh,i)=>({name:hh.name,color:hh.color,sort_order:i,habit_id:hh.id||null,custom:!!hh.custom,periods:_habitPeriods(hh)})));
    if(!ok)return false;
  }
  return true;
}
// 원본 규칙(recurring_items)만 다룸 — 완료체크/실체화 여부는 이제 todos 자체에 있으므로 별도 sync 불필요.
// 서버가 0개를 반환하면 그대로 로컬도 0개로 맞춘다 — 예전엔 "로컬에 남아있으면 서버가 잘못 비워진 걸로
// 보고 되살린다"는 방어 로직이 있었는데, 이게 오히려 다른 기기가 방금 정상적으로 전부 삭제한 경우와
// 구분을 못 해 그 삭제를 무효화시키는 사고를 만들 수 있었음(실제 재현 사례는
// 없었지만 구조적으로 위험). 서버가 규칙의 유일한 원본이므로 그 값을 그대로 신뢰.
async function syncRecurringItemsDown(){
  if(isGPending('recurring_items')||getDelPendingCids('recurring_items','global').length)return gpendUpAndClear('recurring_items');
  const rows=await supaFetch('recurring_items?order=sort_order');
  if(!rows||isGPending('recurring_items'))return false;
  S.set('recurring_items',rows.map(r=>({
    cid:r.client_id,text:r.text,isEvent:!!r.is_event,eventTime:r.event_time||null,
    eventCat:r.event_cat||null,timeSection:r.time_section||null,
    rule:r.rule,startDate:r.start_date,endDate:r.end_date||null
  })));
  return true;
}
async function syncRecurringItemsUp(){
  const items=getRecurringItems();
  if(items.length){
    const ok=await supaUpsert('recurring_items','client_id',items.map((it,i)=>({
      client_id:it.cid,text:it.text,is_event:!!it.isEvent,event_time:it.eventTime||null,
      event_cat:it.eventCat||null,time_section:it.timeSection||null,
      rule:it.rule,start_date:it.startDate,end_date:it.endDate||null,sort_order:i
    })));
    if(!ok)return false;
  }
  const delCids=getDelPendingCids('recurring_items','global');
  if(delCids.length){
    const inList=delCids.map(c=>encodeURIComponent(c)).join(',');
    const res=await supaFetch(`recurring_items?client_id=in.(${inList})`,'DELETE');
    if(res===null)return false;
  }
  delCids.forEach(c=>removeDelPending('recurring_items','global',c));
  return true;
}
// 반복 규칙 삭제 시 "기준일 이후 실체화분"을 서버에서 지우는 DELETE 쿼리 재시도 목록.
// {ruleCid, fromDk} 쌍을 통째로 저장(개별 cid가 아니라 "이 규칙의 이 날짜 이후 전부"라는 조건 자체를 재시도해야 하므로
// getDelPendingCids류의 단일 cid 목록과는 형태가 달라 별도로 둠). recurSheetDeleteAll이 실패했을 때만 여기 쌓임.
function addRecurFutureDelPending(ruleCid,fromDk){
  const list=S.get('recur_future_delpending')||[];
  if(!list.some(e=>e.ruleCid===ruleCid&&e.fromDk===fromDk)){
    list.push({ruleCid,fromDk});
    S.set('recur_future_delpending',list);
  }
}
async function syncRecurFutureDel(){
  if(!navigator.onLine)return;
  const list=S.get('recur_future_delpending')||[];
  if(!list.length)return;
  const remaining=[];
  for(const e of list){
    const res=await supaFetch(`todos?recur_rule_cid=eq.${encodeURIComponent(e.ruleCid)}&date_key=gte.${e.fromDk}`,'DELETE');
    if(res===null)remaining.push(e); // 실패 — 다음 기회에 재시도하도록 목록에 유지
  }
  S.set('recur_future_delpending',remaining);
}
// 실체화 스킵 기록(그 규칙을 그 날짜엔 만들지 않음) — "오늘만 삭제"에서만 씀. 배열 하나뿐이라 upsert 없이 통째로 저장.
// 오프라인이거나 실패하면 'recurskip_pending' 표시를 남겨 나중에 다시 올림(예전엔 한 번만 시도해서, 놓치면 지운 반복 할일이 되살아날 수 있었음)
async function syncRecurSkipUp(dk){
  const skips=getRecurSkips(dk),key=S.key('recurskip_pending',dk);
  const ok=!skips.length||await supaUpsert('recurring_exceptions','recur_cid,date_key',skips.map(cid=>({recur_cid:cid,date_key:dk,status:'skipped'})));
  if(ok&&getRecurSkips(dk).length===skips.length)try{localStorage.removeItem(key);}catch(e){}
  return !!ok;
}
async function syncRecurSkipDown(dk){
  const rows=await supaFetch(`recurring_exceptions?date_key=eq.${dk}`);
  if(!rows||S.get(S.key('recurskip_pending',dk)))return false;
  if(rows.length)S.set(S.key('recur_skip',dk),rows.map(r=>r.recur_cid));
  return true;
}
async function syncHCDown(wk){
  // 업로드 대기 중인 체크가 있으면 서버 값으로 덮지 않음(감사 5-1 — 예전엔 업로드 실패 직후 내려받기가 체크를 되돌릴 수 있었음)
  if(S.get('hc_pending_'+wk)||getDelPendingCids('hc',wk).length)return false;
  const raw=()=>localStorage.getItem(S.key('hc',wk)),before=raw();
  const ws=wk.replace('week:','');const we=getWeekEnd(ws);
  const rows=await supaFetch(`habit_checks?date_key=gte.${ws}&date_key=lt.${we}`);
  if(!rows||S.get('hc_pending_'+wk)||raw()!==before)return false; // 받는 사이 이 기기에서 체크했으면 받은 값은 버림
  const checks={};const times={};
  rows.forEach(r=>{const d=parseDk(r.date_key);const dow=monIdx(d);const key=`${r.habit_name}-${dow}`;checks[key]=true;if(r.checked_time)times[key]=r.checked_time;});
  S.set(S.key('hc',wk),checks);
  if(Object.keys(times).length)S.set(S.key('hcTime',wk),times);
  _hcSnap(wk,checks,times);
  return true;
}
// 서버와 맞춘 상태 기록: {습관-요일: 시각|null}
function _hcSnap(wk,checks,times){const o={};Object.keys(checks).forEach(k=>{if(checks[k])o[k]=times[k]||null;});S.set('hcsnap:'+wk,o);}
async function syncHCUp(wk){
  const checks=getHabitChecks(wk);const ws=wk.replace('week:','');
  const times=getHabitCheckTimes(wk);
  const rows=[];const mon=parseDk(ws);
  // 마지막으로 서버와 맞춘 뒤 이 기기에서 켰거나 시각이 바뀐 것만 올림 — 예전엔 그 주에 켜진 것을 전부 올려서,
  // 다른 기기에서 끈 체크가 이 기기의 옛 내용으로 되살아날 수 있었음(2026-12-29). 맞춘 기록이 없으면 예전처럼 전부
  const snap=S.get('hcsnap:'+wk);
  // 키 앞부분은 원래 습관 "이름"이었으나 카탈로그 도입 후 습관 "id"로 바뀜(예: 'exercise-3').
  // 서버 컬럼명(habit_name)은 그대로 두고 담기는 값만 id로 바뀐 것 — 별도 변경 없이 자연히 호환됨.
  Object.keys(checks).filter(k=>checks[k]&&!(snap&&k in snap&&snap[k]===(times[k]||null))).forEach(k=>{
    const parts=k.split('-');const dow=parseInt(parts[parts.length-1]);
    const habitId=parts.slice(0,-1).join('-');
    const d=new Date(mon);d.setDate(mon.getDate()+dow);
    rows.push({habit_name:habitId,date_key:dateKey(d),checked_time:times[k]||null});
  });
  if(rows.length){
    const ok=await supaUpsert('habit_checks','habit_name,date_key',rows);
    if(!ok)return false;
  }
  const delKeys=getDelPendingCids('hc',wk);
  for(const dkKey of delKeys){
    const sepIdx=dkKey.lastIndexOf('|');
    const habitId=dkKey.slice(0,sepIdx),dateStr=dkKey.slice(sepIdx+1);
    if(getHabitChecks(wk)[habitId+'-'+monIdx(parseDk(dateStr))])continue; // 껐다가 다시 켠 것은 지우지 않음
    const res=await supaFetch(`habit_checks?habit_name=eq.${encodeURIComponent(habitId)}&date_key=eq.${dateStr}`,'DELETE');
    if(res===null)return false; // 네트워크 실패 — 삭제 대기 목록 유지, 다음 기회에 재시도
  }
  delKeys.forEach(k=>removeDelPending('hc',wk,k));
  _hcSnap(wk,checks,times);
  return true;
}
// 습관 체크 업로드 후 대기 표시 해제 — 성공했고 그사이 같은 주의 체크·시각이 바뀌지 않았을 때만(감사 P1-1)
async function _syncHCUpAndClear(wk){
  const snap=()=>JSON.stringify([getHabitChecks(wk),getHabitCheckTimes(wk),getDelPendingCids('hc',wk)]);
  const sent=snap();
  const ok=await syncHCUp(wk);
  if(ok&&snap()===sent)S.set('hc_pending_'+wk,false);
  return ok;
}
// ── 공용 '업로드 대기' 도우미(감사 P1-2, 5단계 5-1) ──
// 예전엔 하루한줄·월간 목표·독서 날짜·먹고 싶은 것·습관 목표 시각·습관 목록·반복 규칙이 저장 직후 한 번만 업로드를
// 시도하고(오프라인이면 아예 안 함) 실패해도 표시가 남지 않아, 다음 내려받기 때 서버의 옛 값으로 덮여 사라질 수 있었음.
// 이제 저장할 때 'gpend:<이름>'을 세우고, 업로드가 성공하고 그 사이 값이 바뀌지 않았을 때만 지움.
// 내려받기는 대기 표시가 있으면 서버 값으로 덮지 않고 먼저 올림. 남은 대기는 retryAllPending(5-2)이 날짜와 상관없이 다시 올림.
// 이름: goal_notes의 note_key 그대로(oneline:YYYY-MM-DD, mgoal:YYYY-MM, reading_dates, habit_goals) + habits, recurring_items.
const GPEND_PREFIX='gpend:';
function markGPending(name){S.set(GPEND_PREFIX+name,true);}
function isGPending(name){return !!S.get(GPEND_PREFIX+name);}
function _gpendSnap(name){
  if(name==='habits')return JSON.stringify(getHabits()); // 삭제 대기 목록은 syncHabitsUp이 스스로 비움
  if(name==='recurring_items')return JSON.stringify(getRecurringItems());
  if(name==='habit_goals')return JSON.stringify(getHabitGoals());
  return JSON.stringify(S.get(name));
}
function _gpendUpFn(name){
  if(name==='habits')return syncHabitsUp;
  if(name==='recurring_items')return syncRecurringItemsUp;
  if(name==='habit_goals')return syncHabitGoalsUp;
  return ()=>syncGoalUp(name);
}
const _gpendRunning=new Map();
async function gpendUpAndClear(name){
  if(!navigator.onLine)return false;
  if(_gpendRunning.has(name))return _gpendRunning.get(name);
  const run=(async()=>{
    const sent=_gpendSnap(name);
    const ok=await _gpendUpFn(name)();
    const changed=_gpendSnap(name)!==sent;
    if(ok&&!changed){try{localStorage.removeItem(GPEND_PREFIX+name);}catch(e){}}
    return {ok:!!ok,again:!!ok&&changed};
  })().then(r=>{
    _gpendRunning.delete(name);
    // 올리는 사이에 또 입력됐으면(예: 월간 목표를 계속 타이핑) 끝나자마자 최신 값으로 한 번 더 올림 — 성공했을 때만(실패면 재시도 타이머에 맡김)
    if(r.again)return gpendUpAndClear(name);
    return r.ok;
  },e=>{_gpendRunning.delete(name);return false;});
  _gpendRunning.set(name,run);
  return run;
}
async function syncGoalDown(key){
  if(isGPending(key))return gpendUpAndClear(key); // 업로드 대기 중이면 서버 값으로 덮지 않고 먼저 올림
  const before=localStorage.getItem(key);
  const rows=await supaFetch(`goal_notes?note_key=eq.${encodeURIComponent(key)}`);
  if(!rows)return false;
  if(isGPending(key)||localStorage.getItem(key)!==before)return false; // 받는 사이에 새로 입력됨 — 덮지 않음
  if(!rows.length){
    // 로컬에 데이터 있으면 Supabase로 올려줌 (사파리에서 입력 후 PWA 접속 시)
    const local=getGoal(key);
    if(typeof local==='string'?local.trim():Array.isArray(local)&&local.some(l=>l&&l.trim()))await syncGoalUp(key);
    return true;
  }
  S.set(key,rows[0].lines);
  return true;
}
async function syncGoalUp(key){
  const lines=S.get(key)??getGoal(key);
  return await supaUpsert('goal_notes','note_key',[{note_key:key,lines}]);
}
async function syncWChallengeDown(wk){
  const key='wchallenge_'+wk;
  const pendingKey='wchallenge_pending_'+wk;
  // 로컬에서 변경이 있었으면 Up 우선 (다른 기기 데이터로 덮어쓰지 않음)
  if(S.get(pendingKey)){
    await autoSync('wchallenge',key);
    return !S.get(pendingKey);
  }
  const before=localStorage.getItem(key);
  const rows=await supaFetch(`goal_notes?note_key=eq.${encodeURIComponent(key)}`);
  if(!rows||S.get(pendingKey)||localStorage.getItem(key)!==before)return false; // 받는 사이 고쳤으면 덮지 않음(예전엔 확인이 없었음)
  if(!rows.length){
    const local=S.get(key);
    if(local&&local.length&&local.some(i=>i.text&&i.text.trim())){
      await supaUpsert('goal_notes','note_key',[{note_key:key,lines:local}]);
    }
    return true;
  }
  // Supabase → 로컬 반영 후 weekly 탭 열려있으면 화면 갱신
  S.set(key,rows[0].lines);
  const weeklyView=document.getElementById('v-weekly');
  if(weeklyView&&weeklyView.classList.contains('on'))setupWeeklyChallengeToggle();
  return true;
}
// syncContentsDown은 mk별 락 큐를 통해서만 실제 로직(syncContentsDownRaw)을 실행 —
// saveContents가 유발하는 syncContentsUp과 절대 동시에 실행되지 않도록 보장한다.
async function syncContentsDown(mk){
  return runContentsSyncLocked(mk,()=>syncContentsDownRaw(mk));
}
async function syncContentsDownRaw(mk){
  // 이 기기에서 고친 게 남아 있으면 먼저 올림(고친 칸만) — 못 올렸으면 받지 않고 다음에. 예전엔 먼저 받아서 항목 단위로 최신 쪽을 골라,
  // 다른 기기가 나중에 다른 칸을 고친 작품은 여기서 오프라인으로 고친 내용이 통째로 사라질 수 있었음(2026-12-31)
  const pending=()=>S.get(S.key('contents_pending',mk))||getDelPendingCids('contents',mk).length>0;
  if(pending()){await upAndClear('contents',mk);if(pending())return false;}
  const before=localStorage.getItem(S.key('contents',mk));
  const rows=await supaFetch(`contents?month_key=eq.${mk}&order=created`);
  if(!rows||pending()||localStorage.getItem(S.key('contents',mk))!==before)return false; // 받는 사이 고쳤으면 다음에 다시
  // rows=0이고 로컬에 데이터 있으면 덮어쓰지 않음 (사파리↔PWA 엇박 방지)
  if(!rows.length&&getContents(mk).length){
    if(S.get(S.key('contents_pending',mk)))await upAndClear('contents',mk);
    return true;
  }
  const local=getContents(mk);
  const delCids=new Set(getDelPendingCids('contents',mk));
  const merged=[];
  const seenCids=new Set();
  const fromServer=new Set(); // 서버 값을 채택한 항목(5-3 지문 갱신 대상)
  rows.forEach(r=>{
    const cid=r.client_id||genCid();
    seenCids.add(cid);
    if(delCids.has(cid))return; // 로컬에서 삭제 예정인 항목은 서버값이 와도 무시
    const serverItem={cat:r.content_cat,title:r.title,startDate:r.start_date,endDate:r.end_date,status:r.status,review:r.review,stars:r.stars,poster:r.poster||null,author:r.author||'',musicUrl:r.music_url||null,album:r.album||null,releaseYear:r.release_year||null,totalUnit:r.total_unit||null,currentUnit:r.current_unit||null,notes:r.notes||[],reviewSavedDk:r.review_saved_dk||null,reviewSavedTime:r.review_saved_time||null,unitLabel:r.unit_label||null,readSeconds:r.read_seconds||0,watchedDaysCount:r.watched_days_count||null,watchSpanDays:r.watch_span_days||null,watchedSeconds:r.watched_seconds||null,pauseHistory:r.pause_history||null,created:r.created,cid,updatedAt:r.updated_at,lastActivityAt:r.last_activity_at||0};
    merged.push(serverItem);fromServer.add(cid); // 올릴 것이 없는 상태에서만 여기 오므로 서버 값이 곧 최신
  });
  // 서버에 없는 로컬 항목: 방금(5분 이내) 생성된 것만 "아직 업로드 안 한 신규"로 보고 보존.
  // 그보다 오래된 항목이 서버에 없다는 건 다른 기기에서 이미 삭제됐다는 뜻이므로 로컬에서도 제거.
  const RECENT_MS=5*60*1000;
  const now=Date.now();
  // 단, 이 달에 업로드 대기가 남아 있으면(감사 P1-5, 5-6) 서버에 없는 로컬 항목도 '아직 못 올린 것'일 수 있어 모두 보존.
  const monthPending=!!S.get(S.key('contents_pending',mk));
  local.forEach(it=>{
    if(!it.cid||seenCids.has(it.cid)||delCids.has(it.cid))return;
    if(monthPending||(it.created&&(now-it.created)<RECENT_MS))merged.push(it);
  });
  // cid 없는 로컬 항목은 새로 만드는 경로가 없어 생기지 않지만, 혹시 있으면 지우지 않고 cid를 붙여 보존
  local.forEach(it=>{if(!it.cid){it.cid=genCid();merged.push(it);}});
  S.set(S.key('contents',mk),merged);markSyncedFromServer('contents',mk,fromServer);
  _booksCache=null; // 다른 기기에서 바뀐 책이 메모해 둔 옛 목록에 가려지지 않게
  if(S.get(S.key('contents_pending',mk)))await upAndClear('contents',mk);
  return true;
}
function _contentRow(mk,it){return {month_key:mk,content_cat:it.cat,title:it.title,start_date:it.startDate,end_date:it.endDate,status:it.status,review:it.review||'',stars:it.stars||0,poster:it.poster||null,author:it.author||'',music_url:it.musicUrl||null,album:it.album||null,release_year:it.releaseYear||null,total_unit:it.totalUnit||null,current_unit:it.currentUnit||null,notes:it.notes||[],review_saved_dk:it.reviewSavedDk||null,review_saved_time:it.reviewSavedTime||null,unit_label:it.unitLabel||null,read_seconds:it.readSeconds||0,watched_days_count:it.watchedDaysCount||null,watch_span_days:it.watchSpanDays||null,watched_seconds:it.watchedSeconds||null,pause_history:it.pauseHistory||null,created:it.created,client_id:it.cid,last_activity_at:it.lastActivityAt||null};}
async function syncContentsUp(mk){
  const c=getContents(mk);
  if(ensureItemCids(c))S.set(S.key('contents',mk),c);
  const delCids=getDelPendingCids('contents',mk);
  const ok=await syncListUpSafe('contents',`month_key=eq.${mk}`,'month_key,client_id',c,
    it=>_contentRow(mk,it),
    delCids);
  if(ok)delCids.forEach(cid=>removeDelPending('contents',mk,cid));
  return ok;
}
async function autoSync(type,key){
  if(!navigator.onLine)return;
  if(type==='reading_quote'){await syncQuoteUp(key);}
  else if(type==='todos'||type==='memos'||type==='rblocks'||type==='contents')await upAndClear(type,key);
  else if(type==='sleep'){await _syncSleepUpAndClear(key);}
  else if(type==='meals_field'){await syncMealsUp(key);}
  else if(type==='habits')await gpendUpAndClear('habits');
  else if(type==='recurringItems')await gpendUpAndClear('recurring_items');
  else if(type==='recurSkip')syncRecurSkipUp(key);
  else if(type==='habitGoals')await gpendUpAndClear('habit_goals');
  else if(type==='hc')await _syncHCUpAndClear(key);
  else if(type==='goal')await gpendUpAndClear(key);
  else if(type==='wchallenge'){
    const data=S.get(key),sent=JSON.stringify(data);
    if(data){
      const ok=await supaUpsert('goal_notes','note_key',[{note_key:key,lines:data}]);
      if(ok&&JSON.stringify(S.get(key))===sent)S.set('wchallenge_pending_'+key.replace('wchallenge_',''),false); // 올리는 사이 또 고쳤으면 다음에 다시
    }
  }
  else if(type==='cdlog'){if(await syncContentDailyLogUp(key))S.set(S.key('cdlog_pending',key),false);}
}
// delCids 기반 삭제(syncListUpSafe) 패턴을 쓰는 타입 공통 재시도 헬퍼 — pending 플래그가 서 있거나
// delPending 큐(delType,dk)에 남은 항목이 있으면 업로드를 재시도하고, 성공했을 때만 pending 플래그를
// 끈다. todos에서 "재시도 게이트가 delPending을 안 봐서 삭제가 영영 재시도 안 됨" 버그가 있었는데
// 같은 패턴을 쓰는 memos/contents/rblocks도 동일한 사각지대를 갖고 있어 공통화함 —
// 새 타입이 추가돼도 이 헬퍼를 쓰면 delPending 누락 문제가 구조적으로 재발하지 않음.
function pushDelPendingAwareUpTask(upTasks,type,key){
  if(!S.get(S.key(type+'_pending',key))&&!getDelPendingCids(type,key).length)return;
  upTasks.push(type==='contents'?runContentsSyncLocked(key,()=>upAndClear(type,key)):upAndClear(type,key));
}
// 겹침 방지 — 돌고 있는 중에 또 불리면 기다렸다가 끝난 뒤 한 번만 최신 상태로 다시 돌림(요청 병합, 결과 공유 아님)
let _syncAllRun=null,_syncAllAgain=false;
function syncAll(){
  if(_syncAllRun){_syncAllAgain=true;return _syncAllRun;}
  _syncAllRun=(async()=>{
    try{do{_syncAllAgain=false;await _syncAllOnce();}while(_syncAllAgain);}
    finally{_syncAllRun=null;}
  })();
  return _syncAllRun;
}
async function _syncAllOnce(){
  if(!navigator.onLine)return;
  if(window._restoring)return; // 복구 중엔 sync 차단
  const dk=dateKey(currentDate),mk=monthKey(currentDate),now=new Date(),wk=weekKey(now);
  const mon=mondayOf(now);
  // pending인 것들 먼저 Up
  const upTasks=[];
  // pending 플래그는 각 syncXxxUp이 성공(ok)했을 때만 끈다. 예전엔 무조건 껐는데, 업로드 실패 시에도
  // pending이 꺼져 뒤이은 Down 단계가 서버의 옛 값으로 로컬을 덮어쓰는 데이터 유실 버그가 있었다
  // (PC 완료체크가 모바일 미반영 후 새로고침 시 PC도 미체크로 되돌아간 사례).
  // todos/memos/contents/rblocks — delCids 기반 삭제 패턴 공통 타입. pending 플래그 또는 delPending
  // 큐 중 하나라도 남아있으면 재시도(공통 헬퍼로 4곳 통일 — 개별 사각지대 재발 방지).
  pushDelPendingAwareUpTask(upTasks,'todos',dk);
  pushDelPendingAwareUpTask(upTasks,'memos',dk);
  if((S.get(S.key('meals_fields_pending',dk))||[]).length)upTasks.push(syncMealsUp(dk));
  if(S.get(S.key('sleep_pending',dk)))upTasks.push(_syncSleepUpAndClear(dk));
  pushDelPendingAwareUpTask(upTasks,'contents',mk);
  // wchallenge는 autoSync 내부에서 ok 체크 후 자체적으로 pending을 끄므로 여기선 호출만 한다.
  if(S.get('wchallenge_pending_'+wk))upTasks.push(autoSync('wchallenge','wchallenge_'+wk));
  pushDelPendingAwareUpTask(upTasks,'rblocks',dk);
  if(S.get('hc_pending_'+wk))upTasks.push(_syncHCUpAndClear(wk));
  if((S.get('recur_future_delpending')||[]).length)upTasks.push(syncRecurFutureDel());
  if(upTasks.length)await Promise.all(upTasks);
  // 현재 날짜 밖에 남은 대기도 날짜와 상관없이 다시 올림(감사 5-2). 방금 시도한 현재 날짜분은 건너뜀.
  await retryAllPending(new Set(['todos|'+dk,'memos|'+dk,'meals|'+dk,'sleep|'+dk,'contents|'+mk,'rblocks|'+dk,'hc|'+wk,'wchallenge|'+wk]));
  await _syncDown(dk,mk,wk,mon,now);
  _afterSyncRender();
  // 애플 캘린더 → iikoto 자동 동기화: 앱의 기존 동기화 시점에 얹되 5분 간격 제한(조용히, 바뀐 게 있을 때만 알림)
  syncAppleCalendar({silent:true});
}
function _afterSyncRender(){
  loadDaily();
  refreshIfTabOpen('v-weekly',loadWeekly);
  refreshIfTabOpen('v-monthly',loadMonthly);
  // 웰니스가 열려 있으면 지금 보는 탭을 다시 그림(입력 중·끌기 중이면 건너뜀 — _wlOnDown 안에서 확인)
  if(document.getElementById('wellness-ov').classList.contains('on')){_wlOnDown(_wlTab);_wlSync7();}
  if(_rhythmTrackEl&&document.body.contains(_rhythmTrackEl))refreshRhythmTrack();
  // 홈이 열려 있으면 동기화로 받아온 최신 데이터(기상·식사·리듬·할 일 등)와 시간대로 홈을 다시 그림 — 시간대(아침/오후/저녁/새벽) 공통
  refreshHomeIfOpen();
  _chRefreshIfOpen();
}
// ── 바뀐 것만 받기(2026-12-29) ──
// 서버의 표들은 바뀔 때마다 스스로 번호표를 남김(server/db/functions.sql의 sync_mark). 앱은 sync_changes(마지막 번호) 한 번으로
// "그 뒤로 바뀐 것" 목록만 받아, 그 날짜·그 종류만 내려받음. 예전엔 바뀐 게 없어도 매번 36번쯤 요청했음.
// 누락을 막는 규칙:
//  1) 목록을 받으면 '받을 것(todo)'에 먼저 적고 번호를 올림(한 번에 저장) → 하나씩 실제로 반영된 것만 지움. 도중에 끊기거나 앱이 꺼져도 남음.
//  2) 올릴 것이 남았거나 받는 사이 고친 날짜는 '반영 안 됨'으로 남아 다음에 다시 받음(각 …Down 함수가 돌려주는 값).
//  3) 하루의 첫 동기화, 앱 파일이 바뀐 뒤, 번호표를 읽을 수 없을 때는 예전처럼 전부 받음.
// sync_mark = {ver 마지막 번호, todo [[표,대상,번호]…], full 앱 시작 때 30일치를 전부 받은 날, all 전부 받기를 마지막으로 한 날, build 그때의 앱 파일}
const SYNC_KEY='sync_mark';
let _syncVerSeen=null;
function _syncState(){const s=S.get(SYNC_KEY);return s&&typeof s.ver==='number'&&Array.isArray(s.todo)?s:null;}
// 반환: {ver,changes} / 'net'(연결 문제) / 'old'(번호표를 못 읽음 → 전부 받기)
async function _askChanges(since){
  try{
    const res=await _fetchWithTimeout(SUPA_URL+'/rest/v1/rpc/sync_changes',{method:'POST',headers:supaHeaders({'Content-Type':'application/json'}),body:JSON.stringify({p_since:since})},15000);
    if(!res.ok)return res.status>=500||res.status===429||res.status===401?'net':'old';
    const d=await res.json();
    return d&&typeof d.ver==='number'&&Array.isArray(d.changes)?d:'old';
  }catch(e){return 'net';}
}
// 목록을 '받을 것'에 더하고 번호를 올림 — 반드시 한 번의 저장으로
function _absorbChanges(d){
  const st=_syncState();if(!st)return;
  // 이미 적혀 있던 것도 번호를 새로 적음 — 받고 있는 도중에 같은 것이 또 바뀌었으면, 먼저 시작한 받기가 끝나도 지워지지 않고 한 번 더 받게
  d.changes.forEach(([t,k])=>{const e=st.todo.find(x=>x[0]===t&&x[1]===k);if(e)e[2]=d.ver;else st.todo.push([t,k,d.ver]);});
  st.ver=d.ver;S.set(SYNC_KEY,st);
}
// 표마다 어떤 함수로 받는지 — 반영된 대상 목록을 돌려줌. 새 표를 동기화에 넣으면 서버 트리거와 여기, 두 곳에 추가
const _each=async(list,fn)=>{const done=[];await Promise.all(list.map(async k=>{if(await fn(k))done.push(k);}));return done;};
const _days=fn=>async list=>{const done=[];for(let i=0;i<list.length;i+=60)done.push(...await fn(list.slice(i,i+60)));return done;};
const _whole=fn=>async list=>await fn()?list:[];
const SYNC_DOWN={
  recurring_items:_whole(()=>syncRecurringItemsDown()),
  recurring_exceptions:l=>_each(l,syncRecurSkipDown),
  todos:_days(l=>syncTodosDownMany(l)),memos:_days(l=>syncMemosDownMany(l)),rhythm_blocks:_days(l=>syncRhythmBlocksDownMany(l)),
  sleep:_days(l=>syncSleepDownMany(l)),meal_entries:_days(l=>syncMealsDownMany(l)),
  habit_checks:async l=>{const wks=[...new Set(l.map(dk=>weekKey(parseDk(dk))))],ok=new Set(await _each(wks,syncHCDown));return l.filter(dk=>ok.has(weekKey(parseDk(dk))));},
  contents:l=>_each(l,syncContentsDown),
  goal_notes:l=>_each(l,k=>k==='habit_goals'?syncHabitGoalsDown():k.startsWith('wchallenge_')?syncWChallengeDown(k.slice(11)):syncGoalDown(k)),
  habits:_whole(()=>syncHabitsDown()),reading_quotes:_whole(()=>syncQuotesDownAll()),
  body_records:_whole(()=>syncRowsDown('body')),pantry_items:_whole(()=>syncRowsDown('pantry')),menu_library:_whole(()=>syncRowsDown('menulib')),
  workout_notes:_whole(()=>syncRowsDown('wnote')),scraps:_whole(()=>syncRowsDown('scrap'))
};
const _SYNC_LS={todos:'todos',memos:'memos',rhythm_blocks:'rblocks',sleep:'sleep',meal_entries:'meals'};
// 아주 오래된 날짜인데 이 기기에 사본도 없으면 받을 필요 없음(열 때 서버에서 받음)
function _syncSkippable(t,k){
  return !!_SYNC_LS[t]&&/^\d{4}-/.test(k)&&k<dateKey(new Date(Date.now()-60*864e5))&&localStorage.getItem(S.key(_SYNC_LS[t],k))==null;
}
// '받을 것'을 실제로 받음. 반영된 것만 지움
async function _applySyncTodo(){
  const st=_syncState();if(!st||!st.todo.length)return;
  const by={},at={};st.todo.forEach(([t,k,v])=>{(by[t]=by[t]||[]).push(k);at[t+'|'+k]=v;});
  const run=async t=>{
    let done=[];
    try{
      const skip=by[t].filter(k=>_syncSkippable(t,k)),list=by[t].filter(k=>!skip.includes(k));
      done=[...skip,...(SYNC_DOWN[t]?(list.length?await SYNC_DOWN[t](list):[]):list)];
    }catch(e){logAppErr('sync '+t,e);}
    if(!done.length)return;
    const set=new Set(done),cur=_syncState();if(!cur)return;
    cur.todo=cur.todo.filter(([a,b,v])=>!(a===t&&set.has(b)&&v===at[a+'|'+b]));S.set(SYNC_KEY,cur);
  };
  // 반복 규칙·"오늘만 삭제" 표시는 할일보다 먼저 있어야 화면이 잠깐 어긋나지 않음
  const first=['recurring_items','recurring_exceptions'].filter(t=>by[t]);
  if(first.length)await Promise.all(first.map(run));
  await Promise.all(Object.keys(by).filter(t=>!first.includes(t)).map(run));
}
async function _syncDown(dk,mk,wk,mon,now){
  const st=_syncState(),today=dateKey(now);
  const d=await _askChanges(st?st.ver:null);
  if(d==='net')return;
  const ok=d!=='old',fresh=ok&&st&&!d.reset;
  if(ok&&d.reset)try{localStorage.removeItem(SYNC_KEY);}catch(e){}
  if(fresh)_absorbChanges(d);
  if(!fresh||st.all!==today){
    const f0=_supaFails;
    await _syncDownAll(dk,mk,wk,mon,now);
    // 기준이 없던 기기(첫 전부 받기가 끊겼거나 서버를 되돌린 경우)도 여기서 기준을 세움. full이 비어 있어 다음에 앱을 켤 때 30일치를 전부 받음
    if(_supaFails===f0&&ok){const cur=_syncState()||{ver:d.ver,todo:[]};cur.all=today;S.set(SYNC_KEY,cur);}
  }
  await _applySyncTodo();
  // 같은 브라우저의 다른 창이 이미 받아 둔 변경이면 이 창이 메모해 둔 계산값만 비움(그리기는 이어서 함)
  const v=(_syncState()||{}).ver;if(v!==_syncVerSeen){_syncVerSeen=v;_booksCache=null;_invalidateVacationCache();}
}
// 전부 받기 — 번호표와 상관없이 지금 화면들이 쓰는 것을 모두 다시 받음
async function _syncDownAll(dk,mk,wk,mon,now){
  const week=[];for(let i=0;i<7;i++){const x=new Date(mon);x.setDate(mon.getDate()+i);week.push(dateKey(x));}
  await Promise.all([syncRecurringItemsDown(),syncRecurSkipDown(dk)]);
  await Promise.all([
    syncTodosDownMany([dk,RESERVE_DK]),syncMemosDown(dk),syncSleepDown(dk),syncMealsDown(dk),syncRhythmBlocksDownMany([...new Set([...week,dk])]),
    syncHabitsDown(),syncHCDown(wk),syncHabitGoalsDown(),syncWChallengeDown(wk),syncGoalDown(S.key('mgoal',monthKey(now))),
    ...week.map(x=>syncGoalDown(S.key('oneline',x))),
    // 서재(완독 목록)는 여러 달에 걸쳐 쌓이므로 최근 6개월
    ...[...new Set([mk,...[0,1,2,3,4,5].map(i=>monthKey(new Date(now.getFullYear(),now.getMonth()-i,1)))])].map(syncContentsDown),
    syncQuotesDownAll(),syncRowsDown('body'),syncRowsDown('pantry'),syncRowsDown('menulib'),
    ...(_memoMode==='scrap'?[syncRowsDown('scrap')]:[])
  ]);
}
// 화면을 보고 있는 동안 15초마다 번호만 확인 — 바뀐 게 있을 때만 받고, 기기에 저장된 내용이 실제로 달라졌을 때만 다시 그림.
// 글을 쓰는 중(8초 안에 입력했거나, 이 창을 쓰면서 입력칸에 쓰다 만 글이 있음)이면 다음 차례에 — 빈 칸에 커서만 남은 건 쓰는 중이 아님. 처음 전부 받기 전이거나 날이 바뀐 뒤면 평소 동기화에 맡김
// 받을 것 하나가 기기의 어느 자리에 저장되는지(작은 표들은 각자의 onDown이 화면을 맞춤)
function _syncLsKey(t,k){return _SYNC_LS[t]?S.key(_SYNC_LS[t],k):t==='contents'?S.key('contents',k):t==='goal_notes'?k:t==='habit_checks'?S.key('hc',weekKey(parseDk(k))):t;}
// 내용만 비교하기 위한 글자 — 칸 순서, 빈 값(null·''·false·빈 목록)과 고친 시각의 차이는 무시
function _plainJson(v){
  const c=x=>Array.isArray(x)?x.map(c):x&&typeof x==='object'?Object.keys(x).sort().reduce((o,k)=>{const y=x[k];if(k!=='updatedAt'&&y!=null&&y!==''&&y!==false&&y!==0&&!(Array.isArray(y)&&!y.length))o[k]=c(y);return o;},{}):x;
  return JSON.stringify(c(v))||'';
}
let _peeking=false,_lastTypeAt=0;
['input','keydown','compositionupdate'].forEach(t=>document.addEventListener(t,()=>{_lastTypeAt=Date.now();},true));
function _isWriting(){
  if(Date.now()-_lastTypeAt<8000)return true;
  const ae=document.activeElement;
  if(!ae||!document.hasFocus())return false;
  if(ae.tagName==='SELECT')return true;
  return (/^(INPUT|TEXTAREA)$/.test(ae.tagName)&&!/^(checkbox|radio|button|range)$/.test(ae.type)||ae.isContentEditable)&&!!(ae.value??ae.textContent??'').trim();
}
async function syncPeek(){
  const st=_syncState();
  if(_peeking||_syncAllRun||!_initSyncDone||window._restoring||document.hidden||!navigator.onLine||!st||st.all!==dateKey(new Date()))return;
  if(_isWriting())return;
  _peeking=true;
  try{
    const d=await _askChanges(st.ver);
    if(typeof d!=='object'||d.reset||_syncAllRun)return;
    if(!d.changes.length&&!st.todo.length)return;
    _absorbChanges(d);
    const list=(_syncState()||{todo:[]}).todo,read=()=>list.map(([t,k])=>_plainJson(S.get(_syncLsKey(t,k)))).join('\u0001');
    const before=read();
    await _applySyncTodo();
    if(read()!==before)_afterSyncRender(); // 내가 방금 고친 것이 서버를 돌아온 경우는 내용이 같으므로 다시 그리지 않음(펼쳐 둔 칸이 접히지 않게)
  }finally{_peeking=false;}
}
setInterval(syncPeek,15000);
window.addEventListener('online',()=>syncAll());
// 돌아왔을 때 받아오기 — 폰은 앱 복귀(visibilitychange), PC는 창을 클릭·전환(focus)할 때.
// PC 창은 다른 기기를 쓰는 동안에도 '보이는 상태'라 visibilitychange가 안 걸려서 focus를 함께 씀.
// 둘이 동시에 오거나 주기 타이머와 겹쳐도 15초 안에는 한 번만 돌림(syncAll 자체도 겹침 방지가 있음).
let _lastReturnSync=0;
// 새 버전 알림 — 앱을 며칠씩 켜 두거나, 맥이 저장해 둔 옛 화면을 그대로 띄우면 배포한 버전이 안 들어오는 일이 있었음(2026-12-29).
// 켠 직후와 돌아올 때(30분에 한 번만) 서버의 첫 화면이 가리키는 app.js 버전을 보고, 다르면 토스트로 알려 줌. 저절로 새로 열지는 않음.
let _verCheckAt=0;
async function checkNewVersion(){
  if(!navigator.onLine||APP_BUILD==='?'||Date.now()-_verCheckAt<1800000)return;
  _verCheckAt=Date.now();
  try{
    const res=await _fetchWithTimeout('./',{cache:'no-cache'},15000);if(!res.ok)return;
    const m=(await res.text()).match(/app\.js\?v=([^"&]+)/);
    if(m&&m[1]!==APP_BUILD)showUndoAction('새 버전이 있어요',()=>location.reload(),20000,'새로 열기');
  }catch(e){_verCheckAt=Date.now()-1500000;} // 못 읽었으면 5분 뒤에 다시
}
function syncOnReturn(){
  if(document.hidden)return;
  refreshHomeIfOpen(); // 돌아온 즉시 로컬 데이터 기준으로 시계·시간대부터 맞춤(오프라인이어도 동작)
  checkNewVersion();
  if(!navigator.onLine||Date.now()-_lastReturnSync<15000)return;
  _lastReturnSync=Date.now();
  setTimeout(syncAll,300);
}
document.addEventListener('visibilitychange',syncOnReturn);
window.addEventListener('focus',syncOnReturn);
// 두 기기를 다 켜 둔 채 클릭 없이 볼 때를 위해, 화면이 보이는 동안만 3분마다 한 번 더 받아옴
setInterval(()=>{if(!document.hidden&&Date.now()-_lastReturnSync>=180000)syncOnReturn();},60000);
// ── 남은 업로드 대기 전부 재시도(감사 P1-4, 5단계 5-2) ──
// 예전엔 syncAll이 '지금 보고 있는 날짜·달·주'의 대기만 다시 올려서, 다른 날짜에서 실패한 수정(예: 어제 오프라인으로 고친 할일,
// 감상 진행률 로그)은 그 날짜를 다시 열기 전까지 영영 안 올라갔음. 기기에 남은 대기 표시를 전부 훑어 날짜와 상관없이 다시 올림.
// 한 번에 최대 40건, 순서대로(동시 요청 폭주 방지). skip에 든 것(syncAll이 방금 시도한 현재 날짜분)은 건너뜀.
function _collectPendingTargets(){
  const out=[],seen=new Set();
  const add=(type,key)=>{const id=type+'|'+key;if(!seen.has(id)){seen.add(id);out.push([type,key]);}};
  let keys=[];
  try{for(let i=0;i<localStorage.length;i++)keys.push(localStorage.key(i));}catch(e){return out;}
  const flagRe=/^(todos|memos|rblocks|sleep|cdlog|contents)_pending:(.+)$/;
  const snapCut=dateKey(new Date(Date.now()-60*864e5));
  for(const k of keys){
    if(!k)continue;
    // 5-3 지문은 최근 60일 것만 남김(기기 저장공간 보호) — 지문이 없는 옛 날짜를 고치면 예전처럼 그 묶음 전체를 올림
    if(k.startsWith('upsnap:')){const m=k.match(/(\d{4}-\d{2})(-\d{2})?/);if(m&&(m[2]?m[0]:m[1]+'-31')<snapCut){try{localStorage.removeItem(k);}catch(e){}}continue;}
    let m=k.match(flagRe);
    if(m){if(S.get(k))add(m[1],m[2]);continue;}
    if((m=k.match(/^meals_fields_pending:(.+)$/))){if((S.get(k)||[]).length)add('meals',m[1]);continue;}
    if((m=k.match(/^recurskip_pending:(.+)$/))){add('recurskip',m[1]);continue;}
    if((m=k.match(/^hc_pending_(.+)$/))){if(S.get(k))add('hc',m[1]);continue;}
    if((m=k.match(/^wchallenge_pending_(.+)$/))){if(S.get(k))add('wchallenge',m[1]);continue;}
    if((m=k.match(/^quote_pending_(.+)$/))){if(S.get(k))add('quote',m[1]);continue;}
    if(k.startsWith(GPEND_PREFIX)){if(S.get(k))add('gpend',k.slice(GPEND_PREFIX.length));continue;}
  }
  for(const t of ['todos','memos','contents','rblocks','hc'])(S.get(t+'_delpending_list')||[]).forEach(e=>{if(e&&e.dk)add(t,e.dk);});
  if((S.get('quote_delpending_list')||[]).length)add('quotedel','all');
  if((S.get('recurring_items_delpending_list')||[]).length)add('gpend','recurring_items');
  // 메뉴 보관함 — 바뀐 필드·삭제 대기가 남아 있으면 다시 올림(예전엔 앱 시작·보관함 열 때만 재시도)
  // 행 단위 작은 표(메뉴 보관함·몸 측정·식재료) — 바뀐 칸·삭제 대기가 남아 있으면 다시 올림
  Object.keys(ROW_STORES).forEach(n=>{if(rowsPending(n))add('rows',n);});
  // 45일보다 오래된 날짜·달·주의 대기는 자동 재시도에서 뺌 — 아주 오래 묵은 기기 사본이 그사이 다른 기기에서 고친
  // 서버 값을 통째로 덮어쓰지 않도록(날짜 단위 전체 업로드라서, 5-3 '바뀐 것만 올리기' 전까지의 안전장치).
  const cutoff=dateKey(new Date(Date.now()-45*864e5));
  return out.filter(([t,k])=>{const m=String(k).match(/\d{4}-\d{2}(-\d{2})?/);if(!m)return true;const d=m[1]?m[0]:m[0]+'-31';return d>=cutoff;});
}
async function _retryPendingTarget(type,key){
  if(type==='todos'||type==='memos'||type==='rblocks')await upAndClear(type,key);
  else if(type==='contents')await runContentsSyncLocked(key,()=>upAndClear('contents',key));
  else if(type==='recurskip')await syncRecurSkipUp(key);
  else if(type==='quotedel')await flushQuoteDels();
  else if(type==='cdlog'){if(await syncContentDailyLogUp(key))S.set(S.key('cdlog_pending',key),false);}
  else if(type==='sleep')await _syncSleepUpAndClear(key);
  else if(type==='meals')await syncMealsUp(key);
  else if(type==='hc')await _syncHCUpAndClear(key);
  else if(type==='wchallenge')await autoSync('wchallenge','wchallenge_'+key);
  else if(type==='quote'){if(!getQuotes().some(q=>q.cid===key))S.set('quote_pending_'+key,false);else await syncQuoteUp(key);}
  else if(type==='gpend')await gpendUpAndClear(key);
  else if(type==='rows')await syncRowsUp(key);
}
let _retryAllRunning=null;
async function retryAllPending(skip){
  if(!navigator.onLine||window._restoring)return;
  if(_retryAllRunning)return _retryAllRunning;
  _retryAllRunning=(async()=>{
    const targets=_collectPendingTargets().filter(([t,k])=>!(skip&&skip.has(t+'|'+k))).slice(0,40);
    for(const [t,k] of targets){
      if(!navigator.onLine)break;
      try{await _retryPendingTarget(t,k);}catch(e){console.warn('대기 재시도 실패',t,k,e);}
    }
  })().finally(()=>{_retryAllRunning=null;});
  return _retryAllRunning;
}
// 주기적 pending 재시도 타이머 — online/visibilitychange 이벤트에만 의존하면, 앱을 화면 전환 없이
// 켜둔 채 두거나(예: 오늘 탭만 계속 보고 있는 경우) 업로드가 실패한 순간 마침 두 이벤트 다 안 걸리면
// pending이 남은 채로 재시도 기회 자체가 영영 안 옴 — 로컬 수정사항이 서버에 끝내 안 올라가는 근본
// 원인. 2분마다 남은 pending이 있는지만 가볍게 확인해 자동 재시도.
function hasAnyPendingSync(){
  const dk=dateKey(currentDate),mk=monthKey(currentDate),wk=weekKey(new Date());
  // delCids 기반 삭제 패턴 4종(todos/memos/contents/rblocks) 모두 pending 플래그와 delPending 큐를
  // 함께 확인 — 이 게이트에서 빠지면 syncAll 자체가 안 불려 아래 syncAll 내부 재시도까지 도달 못 함.
  return !!(S.get(S.key('todos_pending',dk))||getDelPendingCids('todos',dk).length||
    S.get(S.key('memos_pending',dk))||getDelPendingCids('memos',dk).length||
    (S.get(S.key('meals_fields_pending',dk))||[]).length||S.get(S.key('sleep_pending',dk))||
    S.get(S.key('contents_pending',mk))||getDelPendingCids('contents',mk).length||S.get('wchallenge_pending_'+wk)||
    S.get(S.key('rblocks_pending',dk))||getDelPendingCids('rblocks',dk).length||S.get('hc_pending_'+wk)||
    _collectPendingTargets().length);
}
setInterval(()=>{
  if(navigator.onLine&&!window._restoring&&hasAnyPendingSync())syncAll();
  checkLongRunningContent(); // 켜 둔 채 6시간이 넘은 콘텐츠 막대 안내(2분마다 확인, 이미 안내 중이거나 보류 중이면 무시)
},120000);
// 앱을 켜 둔 채 가만히 있어도 애플 캘린더 변경이 들어오도록 5분마다 확인(화면이 보일 때만, 내부에서 5분 간격 제한)
setInterval(()=>{if(!document.hidden)syncAppleCalendar({silent:true});},300000);
// 탭 전환(같은 화면 안에서 오늘↔주간↔월간↔홈 이동) 시에도 최신 서버 데이터 반영 —
// PC/모바일 번갈아 사용 시 다른 기기에서 바꾼 값이 탭 이동만으로 보이도록.
// 8초 debounce로 연속 탭 클릭 시 요청 폭주 방지.
let _lastTabSync=0;
function syncOnTabEnter(){
  const now=Date.now();
  if(now-_lastTabSync<8000)return;
  _lastTabSync=now;
  if(navigator.onLine)syncAll();
}

// ══════════════════════════════════════════════════════════
// ██ 오늘탭 (1/4 — 나머지는 MEMO, HABIT~CONTENT TIMELINE, 예비투두 부근) ██
// ══════════════════════════════════════════════════════════
// ══════════════════════════════════════════════════════════
// ██ 설정 (1/2 — 나머지는 SETTINGS 부근) ██
// ══════════════════════════════════════════════════════════
// ── THEME
const THEME_COLORS={light:'#fdf0e8',glass:'#f7f4ee'};
function applyThemeColorMeta(theme){
  const m=document.querySelector('meta[name="theme-color"]');
  if(m)m.setAttribute('content',THEME_COLORS[theme]||THEME_COLORS.light);
}
(function initTheme(){
  let t=S.get('theme')||'light';
  S.set('theme',t);
  document.documentElement.setAttribute('data-theme',t);
  applyThemeColorMeta(t);
})();
function setTheme(theme,btn){
  document.documentElement.setAttribute('data-theme',theme);
  applyThemeColorMeta(theme);
  S.set('theme',theme);
  document.querySelectorAll('.ctheme-btn').forEach(b=>b.classList.remove('on'));
  if(btn)btn.classList.add('on');
  // 습관 체크 아이콘 마크업이 테마(글라스 여부)에 따라 렌더링 시점에 분기되므로, 테마 전환 즉시 다시 그려줘야 함
  // (다시 그리지 않으면 이전 테마 기준 DOM이 남아있어, 체크를 한번 더 토글해야만 아이콘이 나타나는 문제가 있었음)
  if(document.getElementById('daily-habit-box'))renderDailyHabitCheck();
}

// ── TEXT SCALE (작게/기본/크게) — --main-text-size, --dow-label-size 두 변수만 조절. 제목류/아이콘/달력/큰 숫자 등 예외 요소는 적용 안 됨(의도된 한계)
// 키는 숫자 리터럴로 선언하지만 JS 객체는 내부적으로 모두 문자열 키로 저장되므로,
// 아래 조회부에서 TEXT_SCALE_STEPS[step]처럼 숫자를 그대로 넣어도 자동 변환되어 안전하게 조회됨(String() 변환 불필요).
const TEXT_SCALE_STEPS={[-1]:{main:13,dow:11},[0]:{main:14,dow:12},[1]:{main:15,dow:13}};
function setTextScale(step){
  const b=TEXT_SCALE_STEPS[step]||TEXT_SCALE_STEPS[0];
  document.documentElement.style.setProperty('--main-text-size',b.main+'px');
  document.documentElement.style.setProperty('--dow-label-size',b.dow+'px');
  S.set('textScale',step);
  refreshTextScaleUI(step);
}
function stepTextScale(dir){
  const cur=S.get('textScale')||0;
  const next=Math.max(-1,Math.min(1,cur+dir));
  if(next===cur)return;
  setTextScale(next);
}
function refreshTextScaleUI(step){
  document.querySelectorAll('.text-scale-dot').forEach(dot=>dot.classList.remove('on'));
  const dot=document.getElementById('tsc-dot-'+step);
  if(dot)dot.classList.add('on');
  const dec=document.getElementById('tsc-dec'),inc=document.getElementById('tsc-inc');
  if(dec)dec.disabled=(step<=-1);
  if(inc)inc.disabled=(step>=1);
}
function initTextScaleUI(){
  const step=S.get('textScale')||0;
  refreshTextScaleUI(step);
}

// ══════════════════════════════════════════════════════════
// ██ 공용 유틸 (3/3 — 나머지는 리듬집계유틸, CONSTANTS~SUPABASE SYNC 부근) — SPLASH/DATE NAV/TABS/모달헬퍼 ██
// ══════════════════════════════════════════════════════════
// ── SPLASH
// 최소 시간과 첫 동기화 중 늦게 끝나는 시점에 해제. 최소 시간은 앱을 연 순간부터 1.7초 — 로고·글자·점이 다 나타나는 데 걸리는 만큼
// (예전엔 코드를 다 읽은 뒤부터 2.2초를 더 기다려 실제로는 3초 가까이였음. 바뀐 것만 받게 되면서 줄임, 2026-12-29). 생일에는 색종이를 보도록 예전 길이 그대로.
// 예전엔 화면은 열렸는데 뒤에서 아직 동기화 중이라 클릭이 씹히는 구간이 있었음 — 스플래시가 그 구간을
// 그대로 덮어써서, 스플래시가 사라진 순간부터는 확실히 조작 가능하게 함.
let _initSyncDone=false;
function hideSplash(){
  const s=document.getElementById('splash');
  if(!s||s.classList.contains('hide'))return;
  s.classList.add('hide');
  // 예전엔 opacity 0 + pointer-events none으로 계속 남겨 배경 역할을 유지했으나,
  // 이제 배경은 #bg-fixed가 담당하므로 페이드아웃(0.6s)이 끝난 뒤 display:none으로 완전히 뺀다.
  // 화면 전체를 덮는 불투명 fixed 레이어가 opacity 0으로 남아 있으면 iOS 26이 상단(상태바) 영역을
  // 이 레이어 기준으로 처리해 헤더가 뿌옇게 보일 수 있다는 가설 검증용. s.remove()는 여전히 쓰지 않음.
  setTimeout(()=>{ s.style.display='none'; },700);
}

const _splashMinTimer=new Promise(res=>setTimeout(res,document.getElementById('splash')?.classList.contains('bday')?2200:Math.max(200,(document.getElementById('splash')?.classList.contains('ny')?2500:document.getElementById('splash')?.classList.contains('se')?2300:1700)-performance.now()))); // 새해 첫날은 클로버가, 절기엔 계절 그림이 다 그려질 때까지

// ── DATE NAV
// 특정 탭이 현재 열려있을 때만 해당 로드 함수를 다시 호출 — 데이터/날짜가 바뀐 뒤 열린 탭만 갱신할 때 공용으로 사용
function refreshIfTabOpen(viewId,loadFn){
  const el=document.getElementById(viewId);
  if(el&&el.classList.contains('on')&&typeof loadFn==='function')loadFn();
}
function updateDateUI(){
  const d=currentDate;
  renderDatePill(); // 날짜 텍스트 + (생일이면) 케이크 아이콘
  const nxt=document.getElementById('btn-next');
  if(nxt){
    const limit=new Date();limit.setDate(limit.getDate()+6);limit.setHours(23,59,59,999);
    const over=d>=limit;
    nxt.style.opacity=over?'0.3':'1';
    nxt.style.pointerEvents=over?'none':'auto';
  }
  if(typeof loadDaily==='function')loadDaily();
  // 월간탭이 열려있는 상태면 네비게이터 이동을 즉시 반영 (다시 탭 클릭 안 해도 되게)
  refreshIfTabOpen('v-monthly',loadMonthly);
  refreshIfTabOpen('v-weekly',loadWeekly); // 주간탭이 열려있으면 네비게이터 이동에 맞춰 해당 주로 전환
}
function shiftDay(n){
  const d=new Date(currentDate);d.setDate(d.getDate()+n);
  const limit=new Date();limit.setDate(limit.getDate()+6);limit.setHours(23,59,59,999);
  if(d>limit)return;
  currentDate=d;updateDateUI();
}
function goToday(){
  currentDate=new Date();
  document.querySelectorAll('.vtab').forEach(t=>t.classList.toggle('on',t.dataset.v==='daily'));
  document.querySelectorAll('.view').forEach(vw=>vw.classList.toggle('on',vw.id==='v-daily'));
  const sc=document.querySelector('.scroll');if(sc)sc.scrollTop=0;
  updateDateUI();
}

// ── TABS
function switchToTab(v,direction){
  if(v==='daily'||v==='weekly'){currentDate=new Date();updateDateUI();} // 오늘탭 진입 시 항상 오늘 날짜로(네비게이터의 goToday와 동일 동작) + 상단 날짜표시 갱신
  document.querySelectorAll('.vtab').forEach(t=>t.classList.toggle('on',t.dataset.v===v));
  document.querySelectorAll('.view').forEach(vw=>vw.classList.toggle('on',vw.id===`v-${v}`));
  document.querySelector('.scroll').scrollTop=0;
  _todoPartModeIdx=-1;
  if(_weeklyRhythmFormOpen){_weeklyRhythmFormOpen=false;_rhythmFormOpen=false;_resetRhythmForm();}
  if(_libPlacing)cancelLibPlacing();
  if(v==='daily')loadDaily();
  else if(v==='weekly')loadWeekly();
  else if(v==='monthly')loadMonthly();
  syncOnTabEnter();
  // direction이 지정된 경우(스와이프로 전환된 경우)에만 가벼운 페이드+슬라이드 진입 애니메이션 적용.
  // 탭 클릭(direction 없음)은 기존처럼 즉시 전환.
  if(direction){
    const activeView=document.getElementById('v-'+v);
    if(activeView){
      activeView.classList.remove('tab-enter-from-left','tab-enter-from-right');
      void activeView.offsetWidth; // 강제 리플로우로 애니메이션 재시작 보장
      activeView.classList.add(direction==='left'?'tab-enter-from-right':'tab-enter-from-left');
      setTimeout(()=>{activeView.classList.remove('tab-enter-from-left','tab-enter-from-right');},260);
    }
  }
}
document.querySelectorAll('.vtab').forEach(b=>b.addEventListener('click',()=>{
  switchToTab(b.dataset.v);
}));

// ── 탭 전환 스와이프 (오늘 ↔ 주간 ↔ 월간 ↔ 홈)
// 콘텐츠 카드(투두, 메모, 캘린더 제외, 목표, 통계 등) 안에서 시작된 터치는 기존 카드 내부 제스처와
// 충돌 방지를 위해 스와이프 판정에서 제외. 카드 사이 여백 배경 및 캘린더 영역에서만 동작.
// 캘린더(.cal-day,.cal-grid)는 클릭 선택 외 별도 제스처가 없어 예외적으로 스와이프 허용.
(function(){
  const TAB_ORDER=['daily','weekly','monthly'];
  const SWIPE_EXCLUDE_SELECTOR='.card,.report-banner,.ev-report,.ev-crow,.dw-quote,.wrb-wrap,textarea,input,.todo-part,.afl-dock,.habit-check-box,.recipe,.rhythm-track,.rhythm-add-form';
  let startX=0,startY=0,startedInExcluded=false,tracking=false;
  function isInExcludedArea(target){
    // 캘린더 그리드 안쪽은 예외 허용(스와이프 가능) — 별도 제스처가 없으므로.
    if(target.closest('.cal-grid')||target.closest('.cal-day'))return false;
    return !!target.closest(SWIPE_EXCLUDE_SELECTOR);
  }
  const scrollEl=document.querySelector('.scroll');
  if(!scrollEl)return;
  scrollEl.addEventListener('touchstart',function(e){
    if(e.touches.length!==1)return;
    const t=e.touches[0];
    startX=t.clientX;startY=t.clientY;
    startedInExcluded=isInExcludedArea(e.target);
    tracking=true;
  },{passive:true});
  scrollEl.addEventListener('touchend',function(e){
    if(!tracking)return;
    tracking=false;
    if(startedInExcluded)return;
    const t=e.changedTouches[0];
    const dx=t.clientX-startX,dy=t.clientY-startY;
    const THRESHOLD=70;
    // 세로 이동이 가로 이동보다 크면(스크롤 의도) 무시
    if(Math.abs(dx)<THRESHOLD||Math.abs(dx)<Math.abs(dy)*1.3)return;

    const isHomeView=document.getElementById('v-home')&&document.getElementById('v-home').classList.contains('on');
    const activeTab=document.querySelector('.vtab.on');
    const curIdx=activeTab?TAB_ORDER.indexOf(activeTab.dataset.v):-1;

    if(dx<0){
      // 왼쪽으로 스와이프 = 다음(오늘→주간→월간), 홈탭에서는 오늘탭으로
      if(isHomeView){switchToTab('daily','left');return;}
      if(curIdx>=0&&curIdx<TAB_ORDER.length-1)switchToTab(TAB_ORDER[curIdx+1],'left');
    }else{
      // 오른쪽으로 스와이프 = 이전(월간→주간→오늘), 오늘탭에서 더 가면 홈탭으로
      if(isHomeView)return; // 홈탭에서 오른쪽은 무반응
      if(curIdx>0)switchToTab(TAB_ORDER[curIdx-1],'right');
      else if(curIdx===0)goHome(true);
    }
  },{passive:true});
})();

// ══════════════════════════════════════════════════════════
// ██ 오늘탭 (2/4 — 나머지는 시간대팝업, HABIT~CONTENT TIMELINE, 예비투두 부근) ██
// ══════════════════════════════════════════════════════════
// ── SLEEP
let _sleepTarget='';
function loadSleep(){
  const dk=dateKey(currentDate),d=getSleep(dk);
  const st=document.getElementById('sleep-time'),wt=document.getElementById('wake-time');
  if(st)st.textContent=d.sleep||'--:--';
  if(wt)wt.textContent=d.wake||'--:--';
  calcSleep(d.sleep,d.wake);
}
function renderSleepAvgScoreBadge(){
  const el=document.getElementById('sleep-avg-score-badge');
  if(!el)return;
  const avg=getAvgSleepScore(14);
  if(!avg||avg.sampleCount<3){el.innerHTML='';el.title='';return;}
  const lv=getSleepScoreLevel(avg.avg);
  el.innerHTML=`<i class="ti ${lv.icon}" style="font-size:19px;color:var(--sleep-warmgray);" aria-hidden="true"></i>`;
  el.title='최근 14일 평균 수면점수 '+avg.avg+'점 ('+lv.label+')';
}
// 수면카드 접힘 — 홈탭 시간파트 기준 09:00~21:59(morning_2~night_1) 사이엔 기본 접힘, 그 외엔 펼침.
// 사용자가 탭해서 직접 연 경우엔 그 세션 동안(_sleepCollapseOverride) 자동판단을 무시하고 유지.
let _sleepCollapseOverride=null;
function shouldSleepAutoCollapse(){
  const slot=getHomeTimeSlot();
  return slot==='morning_2'||slot==='afternoon_1'||slot==='afternoon_2'||slot==='night_1';
}
function applySleepCollapseState(){
  const card=document.getElementById('sleep-card');if(!card)return;
  const label=document.getElementById('sleep-label');
  const collapseBtn=document.getElementById('sleep-manual-collapse-btn');
  // 오늘탭 상태 한 줄(td-strip)이 있으면 수면카드는 그 줄에서 열 때만 보이고, 열리면 항상 펼친 상태 — 라벨·접기 버튼은 쓰지 않음
  const strip=!!document.getElementById('td-strip');
  const collapsed=strip?false:(_sleepCollapseOverride!==null?_sleepCollapseOverride:shouldSleepAutoCollapse());
  card.classList.toggle('collapsed',collapsed);
  if(label)label.style.display=(strip||collapsed)?'none':'';
  if(collapseBtn)collapseBtn.style.display=(strip||collapsed)?'none':'';
  if(strip)renderTodayStrip();
}
function toggleSleepCollapse(e){
  if(e)e.stopPropagation(); // 라벨의 접기 버튼과 collapsed-row 클릭이 겹치지 않도록
  const card=document.getElementById('sleep-card');if(!card)return;
  const isCollapsed=card.classList.contains('collapsed');
  _sleepCollapseOverride=isCollapsed?false:true; // 접혀있으면 펼치고(false), 펼쳐져있으면 접음(true)
  applySleepCollapseState();
}
function renderSleepCollapsedRow(s,w){
  const scoreEl=document.getElementById('sleep-collapsed-score');
  const srcBadge=document.getElementById('sleep-avg-score-badge');
  if(scoreEl&&srcBadge){
    scoreEl.innerHTML=srcBadge.innerHTML;
    const icon=scoreEl.querySelector('i');
    if(icon)icon.style.color='var(--sleep-warmgray)'; // 접힌 배너 톤(연한 남색 무채)에 맞게 재적용 — CSS만으로는 인라인 스타일을 못 덮어씀
  }
  const sEl=document.getElementById('sleep-collapsed-sleep'),wEl=document.getElementById('sleep-collapsed-wake'),dEl=document.getElementById('sleep-collapsed-dur');
  if(sEl)sEl.textContent=s&&s!=='--:--'?s:'--:--';
  if(wEl)wEl.textContent=w&&w!=='--:--'?w:'--:--';
  if(dEl){
    if(s&&s!=='--:--'&&w&&w!=='--:--'){
      const m=sleepDurMin({sleep:s,wake:w});
      dEl.textContent=Math.floor(m/60)+'h'+(m%60?' '+(m%60)+'m':'');
    }else{
      dEl.textContent='';
    }
  }
  applySleepCollapseState();
}
// ── 수면 그래프 좌표 계산(순수 함수, DOM 접근 없음) ──
// 취침(s)·기상(w) 시각(HH:MM 문자열, 없으면 null/'--:--')을 받아 그래프에 필요한 모든 값을 계산해 반환.
// 다른 화면(예: 월간 리포트 미니 그래프)에서도 이 함수만 가져다 쓰면 동일한 좌표 계산을 재사용할 수 있음.
// 반환: {state:'empty'|'sleep-only'|'full', startPct, endPct, durationLabel, avg:{...}|null}
//   - startPct/endPct: 축(00:00~08:00, 480분) 기준 0~100 사이 퍼센트 위치
//   - avg: 최근 14일 평균과 비교한 좌표+비교문구. 표본이 3개 미만이면 null.
const SLEEP_AXIS_MIN=480; // 00:00~08:00 추천 구간(분)
function computeSleepAxisLayout(s,w){
  if(!s||s==='--:--')return {state:'empty'};
  const sv=s.split(':').map(Number);
  const toPct=(t)=>{
    const px=Math.max(0,Math.min(SLEEP_AXIS_MIN,sleepAxisMin(t)));
    return px/SLEEP_AXIS_MIN*100;
  };
  const startPct=toPct(sv);
  if(!w||w==='--:--')return {state:'sleep-only',startPct};

  const wv=w.split(':').map(Number);
  const durMin=sleepDurMin({sleep:s,wake:w});
  const durationLabel=Math.floor(durMin/60)+'h'+(durMin%60?' '+(durMin%60)+'m':'');
  let endPct=toPct(wv);
  if(endPct<startPct)endPct=startPct;

  // 최근 14일 평균 취침/기상과 비교(표본 3개 미만이면 비교 안 함)
  let avg=null;
  const avgWindow=getAvgSleepWindow(14);
  if(avgWindow&&avgWindow.sampleCount>=3){
    const avgSleepArr=[Math.floor(avgWindow.sleepMin/60)%24,Math.round(avgWindow.sleepMin%60)];
    const avgWakeArr=[Math.floor(avgWindow.wakeMin/60)%24,Math.round(avgWindow.wakeMin%60)];
    const diff=Math.round(sleepAxisMin(sv)-sleepAxisMin(avgSleepArr)); // 양수=오늘이 더 늦게, 음수=더 빠르게
    let compareText;
    if(Math.abs(diff)<3)compareText='평소와 비슷하게 잠들었어요';
    else compareText='평균보다 '+Math.abs(diff)+'분 '+(diff>0?'늦게':'빠르게')+' 잠들었어요';
    avg={startPct:toPct(avgSleepArr),endPct:toPct(avgWakeArr),compareText};
  }
  return {state:'full',startPct,endPct,durationLabel,avg};
}
function calcSleep(s,w){
  const numEl=document.getElementById('sleep-dur-num'),unitEl=document.getElementById('sleep-dur-unit');
  const clipRect=document.getElementById('sleep-clip-rect');
  const badgeStart=document.getElementById('sleep-badge-start'),badgeEnd=document.getElementById('sleep-badge-end');
  renderSleepAvgScoreBadge();
  renderSleepCollapsedRow(s,w);
  if(!numEl)return;
  const mStart0=document.getElementById('sleep-avg-marker-start'),mEnd0=document.getElementById('sleep-avg-marker-end');
  const compareEl0=document.getElementById('sleep-avg-compare');

  const layout=computeSleepAxisLayout(s,w);

  if(layout.state==='empty'){
    numEl.textContent='--';unitEl.textContent='';
    if(clipRect)clipRect.setAttribute('width','0');
    if(badgeStart)badgeStart.style.display='none';
    if(badgeEnd)badgeEnd.style.display='none';
    if(mStart0)mStart0.style.display='none';
    if(mEnd0)mEnd0.style.display='none';
    if(compareEl0)compareEl0.style.display='none';
    return;
  }

  const SVG_W=340;
  const startPx=layout.startPct/100*SVG_W;
  if(badgeStart){badgeStart.style.left=layout.startPct+'%';badgeStart.style.display='';}

  if(layout.state==='sleep-only'){
    // 취침만 입력된 상태 — 시작 아이콘만 표시, 바는 아직 채우지 않고 종료 배지도 숨김
    numEl.textContent='--';unitEl.textContent='';
    if(clipRect)clipRect.setAttribute('width','0');
    if(badgeEnd)badgeEnd.style.display='none';
    return;
  }

  numEl.textContent=layout.durationLabel;
  unitEl.textContent='';
  const endPx=layout.endPct/100*SVG_W;

  if(clipRect){clipRect.setAttribute('x',startPx);clipRect.setAttribute('width',Math.max(0,endPx-startPx));}
  const grad=document.getElementById('sleepWaveGrad');
  if(grad){grad.setAttribute('x1',startPx);grad.setAttribute('x2',Math.max(startPx+1,endPx));}
  if(badgeEnd){badgeEnd.style.left=layout.endPct+'%';badgeEnd.style.display='';}
  renderSleepAvgMarkers(layout.avg);
}
function renderSleepAvgMarkers(avg){
  const mStart=document.getElementById('sleep-avg-marker-start'),mEnd=document.getElementById('sleep-avg-marker-end');
  const compareEl=document.getElementById('sleep-avg-compare');
  if(!mStart||!mEnd)return;
  if(!avg){
    mStart.style.display='none';mEnd.style.display='none';
    if(compareEl)compareEl.style.display='none';
    return;
  }
  mStart.style.left=avg.startPct+'%';mStart.style.display='';
  mEnd.style.left=avg.endPct+'%';mEnd.style.display='';
  if(compareEl){compareEl.textContent=avg.compareText;compareEl.style.display='';}
}
// ── 시간 휠 피커 공용 유틸 (취침/기상/리듬/메모/일정/식사/메모수정 7곳 공유) ──
// 모바일: 아래 '모바일 시간 휠' 참고(아이폰 기본 스크롤 + 가운데 숫자 읽기).
// PC(마우스 포인터, 터치 없음): 휠 대신 시:분 숫자 입력창(_renderPcTimeInput). 판별은 진입 시 한 번(_isPcTimeInput).
function _isPcTimeInput(){
  return !('ontouchstart' in window)&&window.matchMedia&&window.matchMedia('(pointer:fine)').matches;
}
const TW_ITEM_H=40; // 숫자 한 칸 높이(CSS .tw-item height와 같아야 함)
function _twSyncInput(hourTrackId,minTrackId,targetInpId){
  const hT=document.getElementById(hourTrackId),mT=document.getElementById(minTrackId);
  const inp=document.getElementById(targetInpId);
  // 시 칸을 먼저 준비하는 동안엔 분 칸이 아직 비어 있음 — 둘 다 준비됐을 때만 채움(첫 시도에서 여기서 오류가 나 분 칸 준비가 통째로 멈췄음)
  if(!(hT&&mT&&inp&&hT._twValues&&mT._twValues&&hT.dataset.curIdx!=null&&mT.dataset.curIdx!=null))return;
  inp.value=hT._twFmt(hT._twValues[hT.dataset.curIdx])+':'+mT._twFmt(mT._twValues[mT.dataset.curIdx]);
}
// ── 모바일 시간 휠(2026-12-16 개편) — 손가락 따라가기·관성·멈춤은 아이폰 기본 스크롤(scroll-snap)에 맡기고, 앱은 "가운데에 멈춘 숫자"만 읽음.
// · 숫자 목록을 여러 번 이어 붙여 23→0, 55→00으로 계속 돌아가고, 멈출 때마다 같은 숫자의 가운데 묶음 자리로 조용히 옮겨 끝에 닿지 않게 함.
// · 가운데 계산은 칸의 실제 높이 기준(높이를 고정값으로 가정하면 아이폰에서 한 칸 어긋났음).
// · 상태는 칸 엘리먼트(t._tws)에 한 벌만 두고 이벤트도 한 번만 붙임 — 창을 다시 열면 그 상태를 새 값으로 덮어씀
//   (예전엔 첫 번째 열 때의 변수를 이벤트가 계속 붙잡고 있어, 두 번째부터 굴려도 선택이 안 바뀌는 문제가 생길 수 있었음).
// · 가운데 강조는 글자 크기 대신 색·살짝 확대(transform)로 — 크기를 바꾸면 매번 다시 배치해야 해서 굴러갈 때 끊겨 보였음.
const TWS_REP=5;      // 이어 붙이는 묶음 수(가운데 묶음에서 시작)
const TWS_IDLE_MS=160; // 마지막 스크롤 뒤 이만큼 조용하면 '멈춤'으로 봄
function _twsPos(t){return Math.round((t.scrollTop+t.clientHeight/2-TW_ITEM_H-TW_ITEM_H/2)/TW_ITEM_H);} // 맨 위 빈 칸(40px) 다음부터 0번
function _twsTop(t,p){return TW_ITEM_H+p*TW_ITEM_H+TW_ITEM_H/2-t.clientHeight/2;}
function _twsMark(t,force){
  const S_=t._tws;if(!S_)return;
  S_.raf=0;
  const pos=_twsPos(t);
  if(pos===S_.cur&&!force)return;
  const it=S_.items;
  for(const p of [S_.cur-1,S_.cur,S_.cur+1])if(it[p])it[p].className='tw-item';
  S_.cur=pos;
  if(it[pos])it[pos].className='tw-item sel';
  if(it[pos-1])it[pos-1].className='tw-item near';
  if(it[pos+1])it[pos+1].className='tw-item near';
  t.dataset.curIdx=((pos%S_.n)+S_.n)%S_.n;
  S_.onSelect();
}
function _twsSettle(t){
  const S_=t._tws;if(!S_)return;
  if(S_.touching){S_.idle=setTimeout(()=>_twsSettle(t),TWS_IDLE_MS);return;} // 손가락이 아직 닿아 있으면 기다림
  const pos=_twsPos(t),v=((pos%S_.n)+S_.n)%S_.n,home=S_.mid+v;
  if(pos!==home&&Math.abs(pos-home)>=S_.n){ // 가운데 묶음을 벗어났으면 같은 숫자 자리로(눈에 안 보이는 이동)
    t.style.scrollSnapType='none';t.scrollTop=_twsTop(t,home);t.style.scrollSnapType='';
  }
  _twsMark(t,true); // 멈춘 자리 기준으로 확정
}
function _twsSetup(trackId,values,fmt,initIdx,onSelect){
  const t=document.getElementById(trackId);if(!t)return;
  const n=values.length;
  t._twValues=values;t._twFmt=fmt;
  let html='<div class="tw-item tw-pad"></div>';
  for(let r=0;r<TWS_REP;r++)for(let i=0;i<n;i++)html+=`<div class="tw-item">${fmt(values[i])}</div>`;
  t.innerHTML=html+'<div class="tw-item tw-pad"></div>';
  const prev=t._tws;
  if(prev){cancelAnimationFrame(prev.raf);clearTimeout(prev.idle);}
  t._tws={n,mid:Math.floor(TWS_REP/2)*n,items:t.querySelectorAll('.tw-item:not(.tw-pad)'),cur:-9,raf:0,idle:0,touching:false,onSelect};
  delete t.dataset.curIdx;
  if(!t._twsBound){ // 이벤트는 한 번만 — 늘 t._tws(지금 상태)를 읽음
    t._twsBound=true;
    t.addEventListener('scroll',()=>{const S_=t._tws;if(!S_)return;if(!S_.raf)S_.raf=requestAnimationFrame(()=>_twsMark(t));clearTimeout(S_.idle);S_.idle=setTimeout(()=>_twsSettle(t),TWS_IDLE_MS);},{passive:true});
    t.addEventListener('touchstart',()=>{if(t._tws)t._tws.touching=true;},{passive:true});
    const up=()=>{const S_=t._tws;if(!S_)return;S_.touching=false;clearTimeout(S_.idle);S_.idle=setTimeout(()=>_twsSettle(t),TWS_IDLE_MS);};
    t.addEventListener('touchend',up,{passive:true});t.addEventListener('touchcancel',up,{passive:true});
  }
  // 처음 위치 — 모달이 열리는 중이라 칸 높이가 아직 0이면 위치가 안 잡혀서(아이폰은 보이기 전에 옮긴 스크롤 영역을
  // 손대기 전까지 안 그리기도 함) 칸이 실제로 보일 때까지 기다렸다가 옮김
  const place=tries=>{
    if(t._tws.n!==n)return;
    if(t.clientHeight<TW_ITEM_H&&tries<30){requestAnimationFrame(()=>place(tries+1));return;}
    t.scrollTop=_twsTop(t,t._tws.mid+initIdx);_twsMark(t,true);
  };
  place(0);
}
// 공용 휠 렌더러 — hourTrackId/minTrackId/inpId/wrapId를 넘기면 어떤 시간 인풋에도 붙일 수 있음.
// wrap은 트랙 id로 역추적(closest)하지 않고 wrapId로 직접 찾음 — PC 모드에서는 트랙 엘리먼트 자체가
// DOM에서 사라지므로(PC 입력 UI로 교체됨), 트랙 기준 closest는 재렌더 시 null 참조로 깨짐.
function _renderTimeWheelFor(hourTrackId,minTrackId,inpId,wrapId){
  const cur=document.getElementById(inpId).value||'';
  const m=cur.match(/^(\d{1,2}):(\d{1,2})$/);
  const n=new Date();
  const h=m?Math.min(23,parseInt(m[1],10)):n.getHours();
  const mi=m?Math.min(59,parseInt(m[2],10)):n.getMinutes();
  const wrap=document.getElementById(wrapId);
  if(_isPcTimeInput()){
    _renderPcTimeInput(wrap,inpId,h,mi);
    return;
  }
  // 모바일(또는 이전에 PC입력으로 갈아끼워진 뒤 다시 롤링으로 돌아오는 경우) — 원래 롤링 마크업을 복원
  _restoreWheelMarkup(wrap,hourTrackId,minTrackId);
  const hourTrack=document.getElementById(hourTrackId),minTrack=document.getElementById(minTrackId);
  const hours=[...Array(24).keys()];
  const MIN_STEP=5;
  const mins=[...Array(60/MIN_STEP).keys()].map(v=>v*MIN_STEP); // 0,5,10...55 — 5분 단위
  const miIdx=Math.round(mi/MIN_STEP)%mins.length; // 저장값이 5분 단위가 아니어도(예: 과거 데이터) 가장 가까운 값으로 스냅
  const sync=()=>_twSyncInput(hourTrackId,minTrackId,inpId);
  _twsSetup(hourTrackId,hours,v=>pad(v),h,sync);
  _twsSetup(minTrackId,mins,v=>pad(v),miIdx,sync);
  sync();
}
// PC용 시:분 숫자 입력 UI — 롤링 트랙(.tw-col 2개)이 있던 자리를 통째로 이 마크업으로 교체.
// 앱 공용 톤(--inp/--inp-b/--tp)을 그대로 써서 다른 입력창과 이질감 없게 함.
function _renderPcTimeInput(wrap,inpId,h,mi){
  if(wrap.dataset.pcMode==='1'){
    // 이미 PC 입력 UI면 마크업은 재사용하되, 새로 열린 항목의 실제 값으로 입력창을 갱신해야 함
    // (이 갱신이 빠져있어 여러 항목을 연달아 열 때 이전 값이 그대로 남아있던 버그).
    const hEl=wrap.querySelector('.tw-pc-hour'),mEl=wrap.querySelector('.tw-pc-min'); // id가 아닌 wrap 안에서 찾음(휠이 2곳이라 id가 겹치면 다른 휠의 입력창을 집음)
    if(hEl&&mEl){
      hEl.value=pad(h);mEl.value=pad(mi);
      document.getElementById(inpId).value=pad(h)+':'+pad(mi);
    }
    return;
  }
  wrap.dataset.pcMode='1';
  wrap.innerHTML=`
    <div class="tw-pc-input-row">
      <input type="number" class="tw-pc-input tw-pc-hour" min="0" max="23" value="${pad(h)}" inputmode="numeric">
      <span class="tw-colon">:</span>
      <input type="number" class="tw-pc-input tw-pc-min" min="0" max="59" value="${pad(mi)}" inputmode="numeric">
    </div>`;
  const hEl=wrap.querySelector('.tw-pc-hour'),mEl=wrap.querySelector('.tw-pc-min');
  const sync=()=>{
    let hv=Math.max(0,Math.min(23,parseInt(hEl.value,10)||0));
    let mv=Math.max(0,Math.min(59,parseInt(mEl.value,10)||0));
    document.getElementById(inpId).value=pad(hv)+':'+pad(mv);
  };
  const onBlurPad=(el,max)=>{
    let v=Math.max(0,Math.min(max,parseInt(el.value,10)||0));
    el.value=pad(v);
    sync();
  };
  hEl.addEventListener('input',sync);
  mEl.addEventListener('input',sync);
  // 포커스(자동 이동 포함) 시 기존 값을 전체 선택 — 안 그러면 이어 붙어서 "30"+"4"=304 → 59로 보정되는 엉뚱한 시간이 됨
  hEl.addEventListener('focus',()=>hEl.select());
  mEl.addEventListener('focus',()=>mEl.select());
  hEl.addEventListener('blur',()=>onBlurPad(hEl,23));
  mEl.addEventListener('blur',()=>onBlurPad(mEl,59));
  // 시 필드에서 2자리 다 채우면 자동으로 분 필드로 포커스 이동(네이티브 time input과 유사한 사용감)
  hEl.addEventListener('input',()=>{if(hEl.value.length>=2)mEl.focus();});
  sync();
}
// PC 입력 UI에서 다시 롤링(모바일)으로 돌아올 때 원래 트랙 마크업 복원
function _restoreWheelMarkup(wrap,hourTrackId,minTrackId){
  if(wrap.dataset.pcMode!=='1')return; // 이미 롤링 마크업이면 손댈 필요 없음
  wrap.dataset.pcMode='0';
  wrap.innerHTML=`
    <div class="tw-fade-top"></div>
    <div class="tw-fade-bottom"></div>
    <div class="tw-col"><div class="tw-hl"></div><div class="tw-track" id="${hourTrackId}"></div></div>
    <div class="tw-colon">:</div>
    <div class="tw-col"><div class="tw-hl"></div><div class="tw-track" id="${minTrackId}"></div></div>`;
}
function renderTimeWheel(){
  _renderTimeWheelFor('tw-hour-track','tw-min-track','time-inp','tw-wrap-1');
}
function openMemoEditTimePicker(){
  openModal('memo-edit-time-modal');
  _renderTimeWheelFor('tw2-hour-track','tw2-min-track','memo-edit-time-inp','tw-wrap-2');
}
function confirmMemoEditTime(){
  closeModal('memo-edit-time-modal');
}
// ── 취침/기상 시간 입력 공용 유틸 (지금시각 세팅, 시각 모달) ──
// 취침/기상 시각 저장의 단일 경로 — 시각 모달(confirmTime)·"지금" 버튼(setNow)·오전 홈 기상 등록(registerWakeNow)이 모두 여기를 지난다.
// 미완료 리듬블록 자동마감은 "수면 데이터가 실제로 저장되는 날짜(dk, 화면이 보던 날짜)"를 기준으로 스캔해야 함.
// getLogicalDate()(지금 이 순간의 실제 오늘)를 쓰면, 다음날 이후 화면을 과거 날짜로 옮겨 소급 입력할 때
// dk와 어긋나 자동마감 대상 범위([오늘,어제] 단 이틀)를 벗어나 버리는 버그가 있었음.
function applySleepTime(dk,which,v){
  const d=getSleep(dk);d[which]=v;
  saveSleepData(dk,d);
  if(dk===dateKey(currentDate))loadSleep();
  if(which==='sleep'){autoCloseUnfinishedRhythmBlocks(dk,v);refreshRhythmTrack();}
  else _onWakeSaved(dk,v);
}
function setNow(t){
  const n=new Date();
  applySleepTime(dateKey(currentDate),t,`${pad(n.getHours())}:${pad(n.getMinutes())}`);
}
function openTimeModal(t){
  _sleepTarget=t;
  const dk=dateKey(currentDate),d=getSleep(dk);
  document.getElementById('time-inp').value=t==='sleep'?(d.sleep||''):(d.wake||'');
  openModal('time-modal');
  renderTimeWheel();
}
let _memoSubmitting=false;
// 모바일 한글 IME 대응: event.isComposing/keyCode===229만으로는 iOS Safari 일부 버전에서
// 조합 중 특정 시점(주로 받침 있는 음절 완성 찰나)에 오탐이 발생해 Enter로 잘못 처리되는 사례가 있음.
// compositionstart/compositionend로 조합 상태를 직접 추적해 이중으로 확인.
let _memoInlineComposing=false;
// ── 메모 사진 첨부 (한 장씩, 오프라인 큐잉 지원) ──
// ⚠︎ 이 블록이 호출하는 R2 업로드/조회/삭제 API는 별도 파일 worker-photo-proxy.js가 담당
// (Cloudflare Worker, GitHub 저장소 밖에 따로 배포됨). 이 파일만 고쳐서는 실제 동작이 안 바뀌니
// 관련 버그 수정 시 그 파일도 함께 요청할 것.
function triggerMemoPhotoPick(){
  document.getElementById('memo-photo-file-inp').click();
}
// 사진메모 썸네일은 52px로 작게 표시되고 뷰어에서도 화면 크기 이상 키울 일이 없어
// 640px면 충분히 선명함 — 이전 1000px/quality0.82는 목표 용량(80~150KB)보다 커서 축소.
// 그래도 사진에 따라(디테일 많은 사진 등) 커질 수 있어 1차 결과가 200KB를 넘으면
// quality를 한 단계 낮춰 재인코딩하는 안전장치를 둠(최대 2회 추가 시도).
function _resizeImageToWebp(file,maxDim){
  return new Promise((resolve,reject)=>{
    const img=new Image();
    const reader=new FileReader();
    reader.onload=()=>{img.src=reader.result;};
    reader.onerror=reject;
    img.onload=()=>{
      let w=img.width,h=img.height;
      if(w>h&&w>maxDim){h=Math.round(h*maxDim/w);w=maxDim;}
      else if(h>=w&&h>maxDim){w=Math.round(w*maxDim/h);h=maxDim;}
      const canvas=document.createElement('canvas');
      canvas.width=w;canvas.height=h;
      canvas.getContext('2d').drawImage(img,0,0,w,h);
      const qualities=[0.72,0.55,0.4]; // 1차 시도 후 200KB 초과 시 순서대로 낮춰 재시도
      const tryEncode=(qIdx)=>{
        const q=qualities[qIdx];
        // Safari(iOS/macOS)는 canvas.toBlob의 image/webp를 지원하지 않고 조용히 무손실 PNG로
        // 폴백해버려 용량이 크게 부풀어짐 — WebP 인코딩 성공 여부를 실제로 확인해 실패 시 JPEG로 재시도.
        canvas.toBlob(blob=>{
          if(blob&&blob.type==='image/webp'){
            if(blob.size>200*1024&&qIdx<qualities.length-1){tryEncode(qIdx+1);return;}
            resolve({blob,ext:'webp'});return;
          }
          canvas.toBlob(jblob=>{
            if(!jblob){reject(new Error('resize failed'));return;}
            if(jblob.size>200*1024&&qIdx<qualities.length-1){tryEncode(qIdx+1);return;}
            resolve({blob:jblob,ext:'jpg'});
          },'image/jpeg',q);
        },'image/webp',q);
      };
      tryEncode(0);
    };
    img.onerror=reject;
    reader.readAsDataURL(file);
  });
}
// 신규 작성형 사진 첨부(1장, 미리보기, 취소) 컨트롤러 팩토리 — 오늘탭 인라인 메모와 리듬 메모
// 제안 모달이 완전히 동일한 로직(리사이즈→로컬미리보기→해제)을 각자 복붙해 갖고 있던 것을 통합.
// "기존 사진+삭제 의도"까지 다루는 수정 모달(memo-edit-*)은 책임이 달라 별도 유지.
// opts.wrapClass가 있으면 썸네일을 그 클래스로 감싼 wrap 안에 넣는다(72px 정사각+오버레이 X버튼형,
// 리듬 메모가 이 형태). 없으면 기존 오늘탭 인라인처럼 img/clear를 나란히 넣는다.
// opts.toggleBtnId가 있으면 사진 첨부 여부에 따라 그 버튼에.on 클래스를 토글(아이콘 흐림 처리).
function _makePendingPhotoController(previewRowId,thumbClass,clearClass,opts){
  opts=opts||{};
  const state={photo:null};
  function render(){
    const row=document.getElementById(previewRowId);
    if(!row)return;
    if(opts.toggleBtnId){
      const btn=document.getElementById(opts.toggleBtnId);
      if(btn)btn.classList.toggle('on',!!state.photo);
    }
    if(!state.photo){row.style.display='none';row.innerHTML='';return;}
    row.style.display='flex';
    row.innerHTML='';
    const img=document.createElement('img');
    img.className=thumbClass;
    img.src=state.photo.localUrl;
    const clear=document.createElement('div');
    clear.className=clearClass;
    clear.innerHTML='<i class="ti ti-x" style="font-size:13px;" aria-hidden="true"></i>';
    clear.onclick=()=>controller.clear();
    if(opts.wrapClass){
      const wrap=document.createElement('div');
      wrap.className=opts.wrapClass;
      wrap.appendChild(img);wrap.appendChild(clear);
      row.appendChild(wrap);
    }else{
      row.appendChild(img);row.appendChild(clear);
    }
  }
  const controller={
    get photo(){return state.photo;},
    async handleSelect(ev){
      const file=ev.target.files&&ev.target.files[0];
      ev.target.value='';
      if(!file)return;
      try{
        const {blob,ext}=await _resizeImageToWebp(file,640);
        const localUrl=URL.createObjectURL(blob);
        state.photo={blob,ext,localUrl};
        render();
      }catch(err){
        console.error('사진 처리 실패',err);
      }
    },
    clear(){
      if(state.photo&&state.photo.localUrl)URL.revokeObjectURL(state.photo.localUrl);
      state.photo=null;
      render();
    },
    render,
  };
  return controller;
}
const _memoPhotoCtl=_makePendingPhotoController('memo-photo-preview-row','memo-photo-preview-thumb','memo-photo-preview-clear');
function handleMemoPhotoSelect(ev){return _memoPhotoCtl.handleSelect(ev);}
function clearMemoPhotoPreview(){return _memoPhotoCtl.clear();}
// 업로드 대기열 — 메모리 배열 + IndexedDB 사본(감사 P1-6, 6단계 6-3, 11/26).
// 예전엔 메모리에만 있어서, 사진을 올리기 전에 앱이 닫히면 사진 원본이 사라지고 메모가 '업로드 중'에 영영 멈춰
// 그 날짜의 메모 업로드까지 막혔음. 이제 사진 원본을 IndexedDB(iikoto-photo-queue)에 같이 넣어 두고, 앱을 다시 열면
// 이어서 올림(restoreMemoPhotoQueue). 원본이 어디에도 없는 '업로드 중' 메모는 '업로드 실패'로 바꿔 메모 글은 올라가게 함.
const _memoPhotoUploadQueue=[];
function _photoIdb(){
  return new Promise((res,rej)=>{
    if(!window.indexedDB)return rej(new Error('no idb'));
    const r=indexedDB.open('iikoto-photo-queue',1);
    r.onupgradeneeded=()=>{r.result.createObjectStore('jobs',{keyPath:'cid'});};
    r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error);
  });
}
async function _idbJobs(mode,fn){
  try{
    const db=await _photoIdb();
    return await new Promise((res,rej)=>{
      const tx=db.transaction('jobs',mode);const out=fn(tx.objectStore('jobs'));
      tx.oncomplete=()=>res(out&&out.result!==undefined?out.result:true);tx.onerror=()=>rej(tx.error);
    });
  }catch(e){return null;}
}
function _idbPutPhotoJob(job){return _idbJobs('readwrite',st=>st.put({cid:job.cid,dk:job.dk,blob:job.blob,ext:job.ext,at:Date.now()}));}
function _idbDelPhotoJob(cid){return _idbJobs('readwrite',st=>st.delete(cid));}
function _idbAllPhotoJobs(){return _idbJobs('readonly',st=>st.getAll());}
async function restoreMemoPhotoQueue(){
  const jobs=await _idbAllPhotoJobs();
  const have=new Set(_memoPhotoUploadQueue.map(j=>j.cid));
  const restored=new Set();
  for(const j of (Array.isArray(jobs)?jobs:[])){
    const memos=getMemos(j.dk);const m=memos.find(x=>x.cid===j.cid);
    if(!m||m.photoUrl){_idbDelPhotoJob(j.cid);continue;} // 메모가 지워졌거나 이미 올라감
    restored.add(j.cid);
    if(have.has(j.cid))continue;
    try{m.photoLocalUrl=URL.createObjectURL(j.blob);}catch(e){}
    m.photoStatus='pending_upload';delete m.photoErrorMsg;
    S.set(S.key('memos',j.dk),memos);S.set(S.key('memos_pending',j.dk),true);
    _memoPhotoUploadQueue.push({dk:j.dk,cid:j.cid,blob:j.blob,ext:j.ext});
  }
  // 원본이 없는 '업로드 중' 메모 정리 — 업로드 대기 표시가 남은 날짜만 훑음
  try{
    for(let i=0;i<localStorage.length;i++){
      const k=localStorage.key(i);const mm=k&&k.match(/^memos_pending:(.+)$/);
      if(!mm||!S.get(k))continue;
      const dk=mm[1];const memos=getMemos(dk);let changed=false;
      memos.forEach(m=>{
        if(m.photoStatus==='pending_upload'&&!m.photoUrl&&!restored.has(m.cid)&&!have.has(m.cid)){
          m.photoStatus='upload_failed';m.photoErrorMsg='앱이 닫혀 사진이 올라가지 못했어요. 사진을 다시 넣어 주세요';delete m.photoLocalUrl;changed=true;
        }
      });
      if(changed){S.set(S.key('memos',dk),memos);autoSync('memos',dk);}
    }
  }catch(e){}
  if(_memoPhotoUploadQueue.length&&navigator.onLine)processMemoPhotoUploadQueue();
  if(typeof renderMemos==='function'&&document.getElementById('memo-list'))renderMemos();
}
// onDone(선택): 이 job의 업로드가 끝난 직후 호출 — (err, url) 형태. 성공 시 err=null.
// 폴링 없이 "이 사진의 업로드가 끝났을 때" 후속 작업(예: 교체 전 사진 삭제)을 직접 걸 수 있게 하기 위함.
function queueMemoPhotoUpload(dk,cid,blob,ext,onDone){
  _memoPhotoUploadQueue.push({dk,cid,blob,ext,onDone});
  _idbPutPhotoJob({dk,cid,blob,ext});
  // 업로드 완료 전까지 photo_url이 아직 null인 스냅샷으로 syncMemosDown이 로컬을 덮어쓰지 않도록
  // pending 플래그를 계속 세워둠(레이스 컨디션 방지) — 실제 해제는 업로드 성공 후 saveMemos에서.
  S.set(S.key('memos_pending',dk),true);
  if(navigator.onLine)processMemoPhotoUploadQueue();
}
async function processMemoPhotoUploadQueue(){
  while(_memoPhotoUploadQueue.length){
    const job=_memoPhotoUploadQueue[0];
    try{
      const url=await _uploadMemoPhotoToR2(job.blob,job.dk,job.cid,job.ext);
      const memos=getMemos(job.dk);
      const m=memos.find(x=>x.cid===job.cid);
      if(m){m.photoUrl=url;m.photoStatus='synced';delete m.photoBlob;delete m.photoLocalUrl;}
      saveMemos(job.dk,memos);
      _memoPhotoUploadQueue.shift();
      _idbDelPhotoJob(job.cid);
      renderMemos();
      if(job.onDone)job.onDone(null,url);
    }catch(err){
      console.error('사진 업로드 실패, 재시도 대기',err);
      // 진단을 위해 실패한 메모에 에러 상태를 남겨 화면에서도 바로 확인 가능하게 함
      const memos=getMemos(job.dk);
      const m=memos.find(x=>x.cid===job.cid);
      if(m){m.photoStatus='upload_failed';m.photoErrorMsg=String(err.message||err);}
      saveMemos(job.dk,memos);
      renderMemos();
      if(job.onDone)job.onDone(err,null);
      break;
    }
  }
}
window.addEventListener('online',processMemoPhotoUploadQueue);
// 사진 업로드용 Worker 엔드포인트
const PHOTO_PROXY_BASE='https://iikoto-photo-proxy.faith-003.workers.dev';
// 사진 워커 인증(감사 P0-1 3단계): 앱 키가 있으면 X-App-Key로 보내고(워커가 sha256을 등록 코드와 대조),
// 없을 때만 예전 고정 비밀값을 보냄 — 모든 기기 전환이 끝나면 아래 고정값과 워커의 UPLOAD_SECRET을 함께 폐기할 예정.
// 사진 워커 인증은 앱 키(X-App-Key)만 씀 — 예전 소스에 박혀 있던 업로드 비밀값은 11/22 폐기(감사 P1-12)
function photoAuthHeaders(){const k=getAppKey();return k?{'X-App-Key':k}:{};}
async function _uploadMemoPhotoToR2(blob,dk,cid,ext){
  // 키에 '/'를 넣으면 URL 인코딩(%2F) 처리가 프록시/브라우저 환경별로 갈릴 수 있어
  // 안전하게 슬래시 없는 평평한 키로 구성 (날짜는 언더스코어로 접두)
  // 확장자는 실제 인코딩 성공한 포맷(webp 또는 Safari 폴백 jpg)을 그대로 반영
  const safeExt=ext||'webp';
  const contentType=safeExt==='jpg'?'image/jpeg':'image/webp';
  const key=`${dk.replace(/-/g,'')}_${cid}.${safeExt}`;
  const res=await fetch(`${PHOTO_PROXY_BASE}/upload/${key}`,{
    method:'POST',
    headers:{'Content-Type':contentType,...photoAuthHeaders()},
    body:blob
  });
  if(!res.ok){
    const detail=await res.text().catch(()=>'');
    throw new Error(`R2 업로드 실패: ${res.status} ${detail}`);
  }
  return `${PHOTO_PROXY_BASE}/photo/${key}`;
}
// ── 메모 수정창 사진 첨부/교체/삭제 ──
// 신규 작성(_memoPendingPhoto)과 별개 상태로 관리: 수정 모달은 "기존 사진이 이미 있을 수 있음"과
// "그 사진을 지우기로 했음(제거 의도)"을 함께 표현해야 해서 상태가 하나 더 필요함.
let _memoEditPendingPhoto=null; // 새로 선택한(교체/신규 첨부) 사진 {blob,ext,localUrl}
let _memoEditRemovePhoto=false; // 기존 사진을 삭제하기로 했는지
function triggerMemoEditPhotoPick(){
  document.getElementById('memo-edit-photo-file-inp').click();
}
async function handleMemoEditPhotoSelect(ev){
  const file=ev.target.files&&ev.target.files[0];
  ev.target.value='';
  if(!file)return;
  try{
    const {blob,ext}=await _resizeImageToWebp(file,640);
    if(_memoEditPendingPhoto&&_memoEditPendingPhoto.localUrl)URL.revokeObjectURL(_memoEditPendingPhoto.localUrl);
    const localUrl=URL.createObjectURL(blob);
    _memoEditPendingPhoto={blob,ext,localUrl};
    _memoEditRemovePhoto=false; // 새로 골랐으면 삭제 의도는 취소
    renderMemoEditPhotoPreview();
  }catch(err){
    console.error('사진 처리 실패',err);
  }
}
// 수정 모달을 열 때(memoEditSwipe) 현재 메모(m)를 넘겨받아 기존 사진 유무에 따라 프리뷰를 그림
function renderMemoEditPhotoPreview(existingUrl){
  const row=document.getElementById('memo-edit-photo-preview-row');
  const btn=document.getElementById('memo-edit-photo-btn');
  if(!row)return;
  const showUrl=_memoEditPendingPhoto?_memoEditPendingPhoto.localUrl:(!_memoEditRemovePhoto?existingUrl:null);
  if(btn)btn.classList.toggle('on',!!showUrl);
  if(!showUrl){row.style.display='none';row.innerHTML='';return;}
  row.style.display='flex';
  row.innerHTML='';
  const wrap=document.createElement('div');
  wrap.className='memo-edit-photo-preview-wrap';
  const img=document.createElement('img');
  img.className='memo-edit-photo-preview-thumb';
  img.src=showUrl;
  const clear=document.createElement('div');
  clear.className='memo-edit-photo-preview-clear';
  clear.innerHTML='<i class="ti ti-x" style="font-size:13px;" aria-hidden="true"></i>';
  clear.onclick=clearMemoEditPhotoPreview;
  wrap.appendChild(img);wrap.appendChild(clear);
  row.appendChild(wrap);
}
// X 버튼: 새로 고른 사진이 있으면 그것만 취소, 없으면(=기존 사진 보는 중) 삭제 의도로 표시
function clearMemoEditPhotoPreview(){
  if(_memoEditPendingPhoto){
    if(_memoEditPendingPhoto.localUrl)URL.revokeObjectURL(_memoEditPendingPhoto.localUrl);
    _memoEditPendingPhoto=null;
  }else{
    _memoEditRemovePhoto=true;
  }
  renderMemoEditPhotoPreview(_memoEditCurrentPhotoUrl);
}
let _memoEditCurrentPhotoUrl=null; // memoEditSwipe가 세팅, confirmMemoEdit/clear에서 참조
async function _deletePhotoFromR2(photoUrl){
  const key=photoUrl.split('/photo/')[1];
  if(!key)return;
  const res=await fetch(`${PHOTO_PROXY_BASE}/upload/${key}`,{
    method:'DELETE',
    headers:photoAuthHeaders()
  });
  if(!res.ok){
    const detail=await res.text().catch(()=>'');
    throw new Error(`R2 삭제 실패: ${res.status} ${detail}`);
  }
}
// R2 삭제 실패 시(오프라인, Worker 일시 장애, 시크릿 미설정 등) 조용히 유실되지 않도록
// 로컬(localStorage)에 대기열로 남겨두고, 앱 시작 시와 online 복귀 시 자동 재시도.
// 이미 삭제된 키를 다시 지워도 Worker는 정상 응답하므로(존재하지 않는 R2 객체 delete는 무해) 중복 재시도는 안전함.
const R2_DEL_QUEUE_KEY='photo_r2_delpending_list';
function _queuePhotoR2Delete(photoUrl){
  if(!photoUrl)return;
  const list=S.get(R2_DEL_QUEUE_KEY)||[];
  if(!list.includes(photoUrl)){list.push(photoUrl);S.set(R2_DEL_QUEUE_KEY,list);}
}
async function processPhotoR2DeleteQueue(){
  if(!navigator.onLine)return;
  const list=S.get(R2_DEL_QUEUE_KEY)||[];
  if(!list.length)return;
  const remaining=[];
  const holding=_deletedMemo&&_deletedMemo.memo&&_deletedMemo.memo.photoUrl; // 실행취소 대기 중인 사진은 건드리지 않음
  for(const url of list){
    if(url===holding){remaining.push(url);continue;}
    try{await _deletePhotoFromR2(url);}
    catch(err){console.error('R2 사진 삭제 재시도 실패',err);remaining.push(url);}
  }
  // 도는 사이 새로 들어온 삭제 대기는 살려 둠(처리한 것만 빼기)
  const now=S.get(R2_DEL_QUEUE_KEY)||[];
  S.set(R2_DEL_QUEUE_KEY,now.filter(u=>!list.includes(u)).concat(remaining));
}
window.addEventListener('online',processPhotoR2DeleteQueue);
// Bareonbatang 로딩을 먼저 기다린 뒤 텍스트를 채워서, 기본 폰트로 잠깐 그려졌다가
// 바뀌는 깜빡임(FOUT)을 없앤다.
async function openPhotoViewer(url,text,meta){
  await _ensureBareonbatangLoaded();
  document.getElementById('photo-viewer-img').src=url;
  document.getElementById('photo-viewer-text').textContent=text||'';
  document.getElementById('photo-viewer-date').textContent=meta||'';
  document.getElementById('photo-viewer-ov').classList.add('on');
  _setupPhotoViewerSwipe();
}
function closePhotoViewer(ev){
  if(ev&&ev.target.closest('.photo-viewer-img'))return;
  document.getElementById('photo-viewer-ov').classList.remove('on');
}
// ── 리듬 활동 메모 제안 모달 (종료 시점 팝업 / 1시간 알림 클릭 공용) ──
// 카테고리 구분은 RHYTHM_CATS[cat]의 color/icon/label을 그대로 사용 — 별도 색상 테이블 불필요.
// 사진 첨부는 공용 _makePendingPhotoController(_rmemoPhotoCtl, 위에 정의)를 사용.
let _rmemoCtx=null; // {dk, cat} — 저장 시 어느 날짜의 오늘탭 메모에 넣을지
const RMEMO_SPECIAL_CATS={
  sleep:{icon:'ti-moon',color:RHYTHM_SLEEP_COLOR,placeholder:'오늘 하루를 남겨보세요'} // 리듬 수면 구간 색 재사용
};
function openRhythmMemoModal(cat,dk,title,body){
  const catInfo=RHYTHM_CATS[cat];
  const look=catInfo||RMEMO_SPECIAL_CATS[cat]; // 리듬 8종 또는 특수(취침 회고) — 둘 다 {color,icon}을 가짐
  const iconWrap=document.getElementById('rmemo-icon');
  const iconI=document.getElementById('rmemo-icon-i');
  const submitBtn=document.getElementById('rmemo-submit-btn');
  if(look){
    // work/appointment는 알파가 낮게 조정된 색(리듬바 시인성 목적)이라 아이콘 배경으로 쓰기엔
    // 옅어 보일 수 있어, 모달 전용으로 최소 0.5 알파를 보장(원색 계열 자체는 그대로 유지).
    const bgColor=look.color.replace(/,\s*([\d.]+)\)$/,(m,a)=>`,${Math.max(parseFloat(a),0.5)})`);
    iconWrap.style.background=bgColor;
    iconI.className='ti '+look.icon;
    iconI.style.color='var(--tp)';
    iconI.style.fontSize='20px';
    submitBtn.style.background=bgColor;
    submitBtn.style.color='var(--tp)';
  }
  document.getElementById('rmemo-title').textContent=title||'';
  document.getElementById('rmemo-body').textContent=body||'';
  document.getElementById('rmemo-inp').value='';
  document.getElementById('rmemo-inp').placeholder=catInfo?`${catInfo.label} 메모를 남겨보세요`:(RMEMO_SPECIAL_CATS[cat]?RMEMO_SPECIAL_CATS[cat].placeholder:'메모를 남겨보세요');
  _rmemoCtx={dk:dk||dateKey(currentDate),cat};
  clearRhythmMemoPhotoPreview();
  document.getElementById('rhythm-memo-ov').classList.add('on');
}
function closeRhythmMemoModal(ev){
  if(ev&&ev.target.closest('.rhythm-memo-card'))return;
  document.getElementById('rhythm-memo-ov').classList.remove('on');
  clearRhythmMemoPhotoPreview();
}
function triggerRhythmMemoPhotoPick(){
  document.getElementById('rmemo-photo-file-inp').click();
}
const _rmemoPhotoCtl=_makePendingPhotoController('rmemo-photo-preview-row','memo-edit-photo-preview-thumb','memo-edit-photo-preview-clear',{wrapClass:'memo-edit-photo-preview-wrap',toggleBtnId:'rmemo-photo-btn'});
function handleRhythmMemoPhotoSelect(ev){return _rmemoPhotoCtl.handleSelect(ev);}
function clearRhythmMemoPhotoPreview(){return _rmemoPhotoCtl.clear();}
// 저장 경로는 오늘탭 메모(memos)와 완전히 동일 — saveMemos를 그대로 호출해 배너에 자연히 합류시킴.
function submitRhythmMemo(){
  if(!_rmemoCtx)return;
  const inp=document.getElementById('rmemo-inp');
  const text=inp?inp.value.trim():'';
  const photo=_rmemoPhotoCtl.photo;
  if(!text&&!photo)return; // 빈 채로 "기록하기"는 무시(닫으려면 나중에/X 사용)
  const {dk}=_rmemoCtx;
  const n=new Date();
  const stamp=`${pad(n.getHours())}:${pad(n.getMinutes())}`;
  const memos=getMemos(dk);
  const item={text,time:stamp,created:Date.now(),cid:genCid()};
  if(photo){
    item.photoLocalUrl=photo.localUrl;
    item.photoStatus='pending_upload';
  }
  memos.push(item);
  if(photo)S.set(S.key('memos_pending',dk),true);
  saveMemos(dk,memos);
  if(photo)queueMemoPhotoUpload(dk,item.cid,photo.blob,photo.ext);
  if(dk===dateKey(currentDate))renderMemos();
  closeRhythmMemoModal();
}
// 뷰어 좌우 스와이프로 이전/다음 사진 넘기기 — 배열 양끝에서는 자연스럽게 멈춤(순환 안 함).
// dir: -1(다음, 최신→과거 진행방향) 또는 1(이전).
function _navPhotoArchive(dir){
  const next=_photoArchiveIdx+dir;
  if(next<0||next>=_photoArchiveResults.length)return; // 양끝 — 아무 동작 없음
  const img=document.getElementById('photo-viewer-img');
  if(img){
    img.classList.add('nav-fade');
    setTimeout(()=>{openPhotoArchiveItem(next);img.classList.remove('nav-fade');},150);
  }else{
    openPhotoArchiveItem(next);
  }
}
let _photoViewerSwipeSetup=false;
function _setupPhotoViewerSwipe(){
  if(_photoViewerSwipeSetup)return;
  _photoViewerSwipeSetup=true;
  const frame=document.querySelector('.photo-viewer-frame');
  if(!frame)return;
  let startX=0,startY=0,tracking=false;
  frame.addEventListener('touchstart',function(e){
    if(e.touches.length!==1)return;
    startX=e.touches[0].clientX;startY=e.touches[0].clientY;tracking=true;
  },{passive:true});
  frame.addEventListener('touchend',function(e){
    if(!tracking)return;
    tracking=false;
    const t=e.changedTouches[0];
    const dx=t.clientX-startX,dy=t.clientY-startY;
    const THRESHOLD=50;
    if(Math.abs(dx)<THRESHOLD||Math.abs(dx)<Math.abs(dy)*1.3)return; // 세로 스크롤 의도는 무시
    _navPhotoArchive(dx<0?-1:1); // 왼쪽으로 밀면 다음(-1), 오른쪽으로 밀면 이전(+1)
  },{passive:true});
}
function setupMemoInlineInput(){
  const inp=document.getElementById('memo-inline-inp');
  if(!inp||inp.dataset.imeSetup)return;
  inp.dataset.imeSetup='1';
  inp.addEventListener('compositionstart',()=>{_memoInlineComposing=true;});
  inp.addEventListener('compositionend',()=>{
    // compositionend 직후 한 박자(다음 이벤트 루프) 뒤에 플래그를 내림 —
    // 조합 종료와 거의 동시에 발생하는 keydown이 여전히 조합의 일부로 취급되게 함
    setTimeout(()=>{_memoInlineComposing=false;},0);
  });
  inp.addEventListener('keydown',e=>{
    if(_memoInlineComposing||e.isComposing||e.keyCode===229)return;
    if((e.key==='Enter'||e.keyCode===13)&&!e.shiftKey){
      // 모바일(터치기기)에서는 Enter가 줄바꿈으로 동작 — 타이핑 중 실수로 조기 등록되는 것 방지.
      // PC는 기존처럼 Enter=등록 유지(키보드 오조작 빈도가 낮아 굳이 바꿀 필요 없음).
      if(_isTouchDevice())return;
      e.preventDefault();
      submitMemoInline();
    }
  });
  // 모바일에서만: 입력 중 화면의 다른 부분을 눌러 포커스가 빠지면 자동 저장.
  // submitMemoInline 자체가 빈 텍스트/중복 호출을 이미 방어하므로 여기선 조건 없이 호출.
  // 등록 버튼 클릭 시에도 blur가 먼저 뜰 수 있지만, _memoSubmitting 가드 덕분에 두 번 등록되지 않음.
  if(_isTouchDevice()){
    inp.addEventListener('blur',()=>{submitMemoInline();});
  }
}
// 지금 시각이 찍힌 새 메모 항목 — 오늘 탭 메모 입력(submitMemoInline)과 오전 홈 한 줄 입력(submitMorningMemo)이 공용.
function newMemoItem(text){
  const n=new Date();
  return {text,time:pad(n.getHours())+':'+pad(n.getMinutes()),created:Date.now(),cid:genCid()};
}
function submitMemoInline(){
  if(_memoMode==='scrap')return submitScrap();
  if(_memoSubmitting)return;
  const inp=document.getElementById('memo-inline-inp');
  const text=inp?inp.value.trim():'';
  const photo=_memoPhotoCtl.photo;
  if(!text&&!photo)return;
  _memoSubmitting=true;
  const dk=dateKey(currentDate),memos=getMemos(dk);
  const item=newMemoItem(text);
  if(photo){
    item.photoLocalUrl=photo.localUrl;
    item.photoStatus='pending_upload';
  }
  memos.push(item);
  if(photo)S.set(S.key('memos_pending',dk),true); // saveMemos의 autoSync가 photo_url=null인 채로 먼저 나가지 않도록 선점
  saveMemos(dk,memos);
  if(photo)queueMemoPhotoUpload(dk,item.cid,photo.blob,photo.ext);
  if(inp){inp.value='';inp.style.height='';}
  clearMemoPhotoPreview();
  renderMemos();
  setTimeout(()=>{_memoSubmitting=false;},500);
}
function padTime(v){
  if(!v)return v;
  const m=v.match(/^(\d{1,2}):(\d{1,2})$/);
  if(!m)return v;
  return pad(Math.min(23,parseInt(m[1],10)))+':'+pad(Math.min(59,parseInt(m[2],10)));
}
// 기존 completedAt(날짜)는 그대로 두고 시각(HH:MM)만 교체 — 수기 완료시각 수정 두 경로(일반 할일/시간표) 공용.
function _applyCompletedTimeOnly(baseMs,hhmm){
  const d=new Date(baseMs);
  const [hh,mm]=hhmm.split(':').map(Number);
  d.setHours(hh,mm,0,0);
  return d.getTime();
}
function confirmTime(){
  const v=padTime(document.getElementById('time-inp').value);if(!v)return;
  if(_sleepTarget==='longrun-end'){closeModal('time-modal');applyLongRunEnd(v);return;}
  if(_sleepTarget==='rblock-start'){_rhythmFormStart=v;closeModal('time-modal');refreshRhythmTrack();return;}
  if(_sleepTarget==='rblock-end'){_rhythmFormEnd=v;closeModal('time-modal');refreshRhythmTrack();return;}
  if(_sleepTarget==='event'){
    const inp=document.getElementById('todo-event-time-inp');
    const modal=document.getElementById('todo-modal');
    const hadTime=!!inp.dataset.value;
    inp.dataset.value=v;inp.textContent=v;
    document.getElementById('todo-event-time-clear').style.display='block';
    if(!hadTime)modal.dataset.eventAlertOn='1'; // 시간을 새로 지정하면 기본으로 알림 켜짐(아이콘 탭으로 끌 수 있음)
    updateEventTimeIcon();
    closeModal('time-modal');
    return;
  }
  if(_sleepTarget==='todo-alert'){
    const inp=document.getElementById('todo-alert-time-inp');
    const modal=document.getElementById('todo-modal');
    const hadTime=!!inp.dataset.value;
    inp.dataset.value=v;inp.textContent=v;
    document.getElementById('todo-alert-time-clear').style.display='block';
    if(!hadTime)modal.dataset.todoAlertOn='1';
    updateTodoAlertIcon();
    closeModal('time-modal');
    return;
  }
  if(_sleepTarget.startsWith('todo-completed:')){
    const dk=dateKey(currentDate),todos=getTodos(dk);
    const i=resolveTarget('todoTime',todos,parseInt(_sleepTarget.split(':')[1],10));
    const t=todos[i];
    if(t&&t.done){
      t.completedAt=_applyCompletedTimeOnly(t.completedAt,v);
      saveTodos(dk,todos);renderTodos();
    }
    closeModal('time-modal');
    return;
  }
  if(_sleepTarget.startsWith('schedule-time:')){
    const dk=dateKey(currentDate),todos=getTodos(dk);
    const i=resolveTarget('todoTime',todos,parseInt(_sleepTarget.split(':')[1],10));
    const t=todos[i];
    const m=t&&(t.text||'').match(SCHEDULE_TIME_RE);
    if(t&&m){
      t.text=`${v} ${m[3]}`;
      if(t.done&&t.completedAt)t.completedAt=_applyCompletedTimeOnly(t.completedAt,v);
      saveTodos(dk,todos);renderTodos();
    }
    closeModal('time-modal');
    return;
  }
  if(_sleepTarget==='meal'){
    const {dk,k}=_mealTimeTarget;
    patchMealField(dk,k,'time',v);
    refreshMealTimeGroup(dk,k,v);
    closeModal('time-modal');
    return;
  }
  if(_sleepTarget==='habitGoalWake'){
    setHabitGoalTime('wake',v);
    closeModal('time-modal');
    renderSettingsHabitSection();
    return;
  }
  if(_sleepTarget.startsWith('alertTime:')){
    const kind=_sleepTarget.split(':')[1];
    setUserSettingTime(ALERT_TIME_FIELD_MAP[kind],v);
    closeModal('time-modal');
    renderSettingsAlertSection();
    return;
  }
  closeModal('time-modal');
  applySleepTime(dateKey(currentDate),_sleepTarget==='sleep'?'sleep':'wake',v);
}

// ── TODO
let _todoSwipeIdx=-1;
let _eventSheetDk='',_eventSheetCid=''; // 일정 시트 대상 — 인덱스 대신 dk+cid로 저장해 화면 재렌더링에도 안전하게 유지
let _todoReorderMode=false;
let _todoPinnedFilter=false;
function toggleTodoPinnedFilter(){
  _todoPinnedFilter=!_todoPinnedFilter;
  document.getElementById('todo-pinned-filter-btn')?.classList.toggle('on',_todoPinnedFilter);
  renderTodos();
}
// 부분완료(조각모드) 기능은 트랙패드 드래그가 브라우저 기본 텍스트선택과 충돌해
// PC에서 스와이프가 정상 동작하지 않으므로, 터치 지원 기기(모바일)에서만 활성화한다.
function _isTouchDevice(){
  return ('ontouchstart' in window)||navigator.maxTouchPoints>0;
}
function toggleTodoReorderMode(){
  _todoReorderMode=!_todoReorderMode;
  document.getElementById('todo-card')?.classList.toggle('todo-reorder-mode',_todoReorderMode);
  document.getElementById('todo-reorder-btn')?.classList.toggle('on',_todoReorderMode);
  renderTodos();
}
// 완료 시각(completedAt, epoch ms) → "HH:MM" 표시용 포맷.
function formatCompletedTimeHHMM(ms){
  const d=new Date(ms);
  return pad(d.getHours())+':'+pad(d.getMinutes());
}
// 일반 할일 완료시각(completedAt) 수정 — 목록에서 완료시각 텍스트를 눌러 공용 시간휠 오픈.
// 날짜(dk)는 그대로 두고 시각만 교체 — 수기로 늦게 체크한 경우 실제 완료시각을 바로잡기 위함.
function openTodoCompletedTimePicker(i){
  const dk=dateKey(currentDate),todos=getTodos(dk);
  const t=todos[i];if(!t||!t.done||!t.completedAt)return;
  _sleepTarget='todo-completed:'+i;pinTarget('todoTime',todos,i);
  document.getElementById('time-inp').value=formatCompletedTimeHHMM(t.completedAt);
  openModal('time-modal');
  renderTimeWheel();
}
// 시간표 항목(텍스트 앞 "HH:MM ")의 완료시각 수정 — 텍스트 자체의 HH:MM 부분을 갱신하고 completedAt도 같은 값으로 맞춤.
function openScheduleTimePicker(i){
  const dk=dateKey(currentDate),todos=getTodos(dk);
  const t=todos[i];if(!t||!t.done)return;
  const m=(t.text||'').match(SCHEDULE_TIME_RE);if(!m)return;
  _sleepTarget='schedule-time:'+i;pinTarget('todoTime',todos,i);
  document.getElementById('time-inp').value=m[1].padStart(2,'0')+':'+m[2];
  openModal('time-modal');
  renderTimeWheel();
}
function renderTodos(){
  const dk=dateKey(currentDate),todos=getTodos(dk);
  renderEventList(dk,todos);
  updateReserveCountBadge();
  const list=document.getElementById('todo-list');if(!list)return;
  list.innerHTML='';
  // 반복으로 생성된 항목(recurRuleCid 있음)도 이제 todos 배열의 평범한 원소라 별도 병합 없이 그대로 필터+정렬만 하면 됨.
  const sorted=todos.map((t,i)=>({...t,_i:i})).filter(t=>!t.isEvent).filter(t=>!SCHEDULE_TIME_RE.test(t.text)).filter(t=>!_todoPinnedFilter||t.pinned)
    .sort((a,b)=>{
      if(a.done!==b.done)return a.done?1:-1;
      if(a.done&&b.done){
        // 완료된 항목끼리는 완료시각(completedAt) 순으로 — 시각 없는 항목은 뒤로.
        const ca=a.completedAt?new Date(a.completedAt).getTime():Infinity;
        const cb=b.completedAt?new Date(b.completedAt).getTime():Infinity;
        if(ca!==cb)return ca-cb;
      }
      return compareTodoOrder(a,b);
    });
  if(_todoPinnedFilter&&!sorted.length){
    list.innerHTML='<div style="font-size:var(--dow-label-size);color:var(--tm);text-align:center;padding:12px 0;">강조한 할 일이 없어요</div>';
    return;
  }
  sorted.forEach((t)=>{
    const i=t._i;
    const ts=t.timeSection||'none';
    const tsClass=` ts-${ts||'none'}`;
    const el=document.createElement('div');el.className='todo-item';
    el.dataset.todoIdx=i;
    el.dataset.tsGroup=ts;
    if(_todoPartModeIdx===i)el.dataset.partModeIdx=i;
    // 반복 항목이면 클릭 위임(attachTodoItemClick)이 참조할 정보를 데이터 속성으로 심어둔다 —
    // 렌더링 시점에 onclick 문자열을 조립하지 않고, 클릭 시점에 이 속성들을 읽어 분기한다.
    if(t.recurRuleCid){
      el.dataset.recur='1';el.dataset.dk=dk;el.dataset.cid=t.cid||'';el.dataset.ruleCid=t.recurRuleCid;el.dataset.title=t.text;
    }
    const textHtml=renderTodoTextParts(t.text,t.strikeParts||[],i);
    const partModeStyle=_todoPartModeIdx===i?'background:rgba(255,255,255,0.45);border-radius:8px;padding:2px 6px;':'';
    const rmEligible=_todoReorderMode&&!t.done;
    const handleHtml=`<div class="todo-drag-handle${rmEligible?' rm-eligible':''}"><i class="ti ti-grip-vertical ico-sz-13" aria-hidden="true"></i></div>`;
    const chkHtml=(!t.done&&t.pinned)
      ? `<div class="todo-pinned-chk" data-role="chk"><i class="ti ti-bolt-filled" aria-hidden="true"></i></div>`
      : `<div class="chk${tsClass}${t.done?' on':''}" data-role="chk"></div>`;
    const completedTimeHtml=(t.done&&t.completedAt)?`<div class="todo-completed-time" onclick="event.stopPropagation();openTodoCompletedTimePicker(${i})">${formatCompletedTimeHHMM(t.completedAt)}</div>`:'';
    const recurIconHtml=t.recurRuleCid?'<i class="ti ti-repeat ico-sz-11" style="color:var(--tm);flex-shrink:0;" aria-hidden="true" title="반복"></i>':'';
    const alertIconHtml=_todoAlertIconHtml(t.todoAlertOn,t.alertTime);
    const linkHtml=_todoLinkHtml(t.link);
    const rightIconsHtml=(recurIconHtml||alertIconHtml||linkHtml)?`<div style="display:flex;align-items:center;gap:4px;margin-left:auto;">${recurIconHtml}${alertIconHtml}${linkHtml}</div>`:'';
    el.innerHTML=`${handleHtml}${chkHtml}${completedTimeHtml}<span class="todo-txt${t.done?' done':''}" data-todo-i="${i}" style="${partModeStyle}">${textHtml}</span>${rightIconsHtml}`;
    const hasMultipleParts=_isTouchDevice()&&parseTodoTextParts(t.text).parts.length>1;
    attachTodoItemClick(el,i,t.cid||'');
    if(rmEligible){
      attachTodoReorderDrag(el,i,ts);
    }else if(!_todoReorderMode){
      // 반복 항목도 조각모드(취소선 토글)는 일반 투두와 동일하게 지원 — attachTodoSwipeMode 내부에서
      // isRecurring 여부에 따라 "내일도 복사"만 별도로 막는다(중복 생성 방지, 토스트 안내로 처리).
      attachTodoSwipeMode(el,i,hasMultipleParts,!!t.recurRuleCid);
      // PC 우클릭으로 조각모드 진입 — 모바일 왼쪽 스와이프(dx<-15)와 동일한 진입 동작을
      // PC에서 우클릭으로 대체. 마우스 환경에서는 pointermove 기반 드래그 임계값이 미세한 손떨림과
      // 구분이 안 돼 setPointerCapture가 잘못 걸리는 경우가 있었고(엉뚱하게 "내일로 복사"가 실행되거나
      // 조각모드가 안 열리는 오작동), contextmenu는 그 드래그 경로를 아예 타지 않아 이 문제와 무관하다.
      // 터치 기기에서는 스와이프가 이미 정상 동작하므로 붙이지 않음(불필요한 우클릭 메뉴 차단 방지).
      if(!_isTouchDevice()&&!t.recurRuleCid&&parseTodoTextParts(t.text).parts.length>1){
        attachTodoPartModeContextMenu(el,i);
      }
    }
    list.appendChild(el);
  });
}
// 투두 텍스트 맨 앞의 "HH:MM " 표기를 시간표 항목으로 인식 — 봄이님의 기존 입력 습관(고정 규칙)을 그대로 파싱.
const SCHEDULE_TIME_RE=/^(\d{1,2}):(\d{2})\s+(.+)/;
// 시간표 라벨 표기 시 괄호( ) 안 내용은 부가설명으로 보고 제외 — 예: "헬스장 출석률 높이기(주3회 목표)" -> "헬스장 출석률 높이기"
function stripScheduleParens(text){return (text||'').replace(/\([^)]*\)/g,'').replace(/\s+/g,' ').trim();}
// dk가 오늘이면 현재 분(0~1439), 아니면 null — 시간표/일정 배너 여러 곳에서 반복되던 "오늘인지+현재분" 계산을 통일.
function _nowMinIfToday(dk){
  return dk===dateKey(new Date())?(new Date().getHours()*60+new Date().getMinutes()):null;
}
// "HH:MM" 형식 일정/투두 시각 문자열 → 분(0~1439) 변환. 매치 실패 시 null — toMin(_dawnTimeToMin)과 달리
// 형식이 보장 안 된 자유입력(eventTime 등)에도 안전하게 쓰기 위한 버전.
function _parseHHMM(t){
  const m=(t||'').match(/^(\d{1,2}):(\d{2})$/);
  return m?parseInt(m[1],10)*60+parseInt(m[2],10):null;
}
function parseScheduleTodos(dk,todos){
  const nowMin=_nowMinIfToday(dk);
  const items=[];
  todos.forEach((t,i)=>{
    if(t.isEvent)return;
    const m=(t.text||'').match(SCHEDULE_TIME_RE);
    if(!m)return;
    const hh=parseInt(m[1],10),mm=parseInt(m[2],10);
    if(hh>23||mm>59)return;
    items.push({i:i,cid:t.cid,time:m[1].padStart(2,'0')+':'+m[2],min:hh*60+mm,label:m[3],done:t.done,todoAlertOn:t.todoAlertOn,alertTime:t.alertTime,link:t.link});
  });
  // 정렬 우선순위: ①지연(시각이 이미 지났는데 미완료 — 가장 급함) → ②아직 안 온 시각(가까운 순) → ③완료(맨 뒤).
  // 기존엔 지난 시각도 "다음날 것"으로 계산해 남은 시간이 커져버려, 정작 제일 급한 지연 항목이 뒤로 밀리는 문제가 있었음.
  items.sort((a,b)=>{
    if(a.done!==b.done)return a.done?1:-1;
    if(!a.done&&nowMin!=null){
      const aOverdue=a.min<nowMin,bOverdue=b.min<nowMin;
      if(aOverdue!==bOverdue)return aOverdue?-1:1; // 지연된 쪽이 항상 먼저
      if(aOverdue&&bOverdue)return a.min-b.min; // 둘 다 지연이면 더 오래 지난(이른 시각) 것 먼저
      return a.min-b.min; // 둘 다 아직 안 왔으면 가까운 시각 먼저
    }
    return a.min-b.min;
  });
  return items;
}
// 시간표 도넛 — 실제 리듬 기록(computeRhythmBlocksRaw) 그대로 시각화. 빈 시간은 배경(웜그레이 톤)으로 남김.
function renderScheduleDonut(dk){
  const wrap=document.getElementById('schedule-donut');
  if(!wrap)return;
  const raw=computeRhythmBlocksRaw(dk);
  const nowMin=_nowMinIfToday(dk);
  let circles='<circle cx="29" cy="29" r="23" fill="none" stroke="var(--empty-bg)" stroke-width="13"/>';
  // 겹치는 구간에서 짧은 시간대가 위로 오도록, 긴 구간부터 먼저 그리고 짧은 구간을 나중에(위에) 그림
  const sorted=raw.slice().sort(function(a,b){
    const da=(a.end==null?((nowMin!=null&&nowMin>a.start)?nowMin:a.start+1):a.end)-a.start;
    const db=(b.end==null?((nowMin!=null&&nowMin>b.start)?nowMin:b.start+1):b.end)-b.start;
    return db-da; // 긴 구간 먼저(아래), 짧은 구간 나중(위)
  });
  sorted.forEach(function(b){
    let s=b.start,e=b.end;
    if(e==null)e=(nowMin!=null&&nowMin>s)?nowMin:s+1; // 진행중 블록은 현재 시각까지, 정보 없으면 최소폭
    if(e<=s)e=s+1; // 자정 넘김 등 역전 방지(당일 도넛에서는 다음날로 안 넘기고 그 자리에서 끝냄)
    if(e>1440)e=1440;
    const length=Math.max((e-s)/1440*360,0.5);
    const offset=-(s/1440*360);
    circles+=`<circle cx="29" cy="29" r="23" fill="none" stroke="${b.color}" stroke-width="13" pathLength="360" style="stroke-dasharray:${length} 360;stroke-dashoffset:${offset}"/>`;
  });
  wrap.innerHTML=`<svg viewBox="0 0 58 58">${circles}</svg>`;
}
// 시간표 리스트 — 텍스트만 노출, 체크박스는 기존.chk/toggleTodo() 그대로 재사용(별도 저장/토글 로직 없음).
// items는 parseScheduleTodos가 이미 "미완료 중 가장 가까운 것 최상단" 순으로 정렬해 반환하므로,
// 맨 앞의 미완료 항목(0번 인덱스)만 진행중(current)으로 강조 — 매 항목마다 배열을 다시 훑을 필요 없음.
function renderScheduleList(dk,items){
  const list=document.getElementById('schedule-list');
  if(!list)return;
  list.innerHTML='';
  items.forEach(function(it,idx){
    const isNext=idx===0&&!it.done;
    const el=document.createElement('div');
    el.className='rt-item'+(it.done?' done':'')+(isNext?' current':'');
    const timeClickHtml=it.done
      ?`<div class="rt-time rt-time-editable" onclick="event.stopPropagation();openScheduleTimePicker(${it.i})">${it.time}</div>`
      :`<div class="rt-time">${it.time}</div>`;
    // 오늘 할일 목록과 동일한 규칙(renderTodos의 alertIconHtml 계산과 동일) — 알림이 켜져있고 시각이 있을 때만 노출.
    const alertIconHtml=_todoAlertIconHtml(it.todoAlertOn,it.alertTime);
    el.innerHTML=`<div class="chk${it.done?' on':''}" onclick="toggleTodo(${it.i},'${it.cid||''}')"></div>${timeClickHtml}<div class="rt-text" onclick="openTodoSheet(${it.i})">${escapeHtml(it.label)}</div>${alertIconHtml}${_todoLinkHtml(it.link)}`;
    list.appendChild(el);
  });
}
// 오늘 일정 / 시간표 — 같은 자리(event-section)에서 교차 노출. 둘 다 있는 날에만 제목 옆 전환 아이콘 노출.
// 둘 다 있는 날 자동 선노출 기준 — 각자 카테고리에서 가장 가까운(아직 안 지난) 항목의 시각끼리 비교, 더 가까운 쪽 선노출.
// 사용자가 제목을 탭해 수동 전환하면 그 값을 세션 동안 유지(재계산하지 않음) — 오늘탭 재진입(loadDaily) 또는 조회 날짜 변경 시에만 자동판단으로 리셋.
let _todayBannerMode=null;
let _todayBannerModeDk=null;
function _nextUpcomingMin(nowMin,mins){
  const upcoming=mins.filter(m=>m>=nowMin);
  return upcoming.length?Math.min(...upcoming):null;
}
function toggleTodayBannerMode(){
  _todayBannerMode=_todayBannerMode==='event'?'schedule':'event';
  renderTodos();
}
// ── iitabi(여행앱) 진입 링크 ──
// 오늘 일정 제목줄 오른쪽 "✈ iitabi" 링크 — 오프 일정(연속일정의 오프 표시) 기간 중에만 노출. 별도 설정·서버 조회 없음.
// iitabi는 같은 도메인의 하위 폴더라 같은 창에서 이동(iitabi 쪽 goiikoto 버튼이 돌아오는 길).
const IITABI_URL='https://bombyul1011.github.io/iikoto/iitabi/iitabi.html'; // 채움로그·iitabi의 이동 코드와 같은 절대주소 방식
function isIitabiActiveOn(dk){return isVacationDate(dk);}
function syncIitabiLink(){
  const btn=document.getElementById('iitabi-link');if(!btn)return;
  btn.style.display=isIitabiActiveOn(dateKey(getLogicalDate()))?'flex':'none';
}
// iitabi는 같은 도메인의 하위 폴더 — 같은 창에서 이동(iitabi 쪽 goiikoto 버튼이 돌아오는 길).
function openIitabi(){window.location.href=IITABI_URL;}
// iitabi에서 뒤로가기/닫기로 돌아왔을 때 — bfcache로 복원되면 오래된(또는 빈) 화면이 그대로 보이므로 새로고침해서 항상 최신 상태로 시작.
// 채움로그(goIikoto 쪽 pageshow)와 같은 방식.
window.addEventListener('pageshow',function(e){if(e.persisted)window.location.reload();});
// 오늘 일정 배너 — 체크박스 없이 아이콘(카테고리)-일정명-시간(오른쪽 끝) 배치. 일정도 시간표도 없으면 섹션 자체를 숨김.
function renderEventList(dk,todos){
  const section=document.getElementById('event-section');
  const list=document.getElementById('event-list');
  const label=document.getElementById('event-section-label');
  const scheduleBody=document.getElementById('schedule-body');
  if(!section||!list)return;
  // 하루짜리 일정(오늘 date_key에 저장된 것) — 연속일정(eventEndDate 있는 것)은 여기서 제외하고 아래서 별도 병합.
  // 반복으로 생성된 일정도 이미 todos 배열의 평범한 원소라 별도 조회 없이 여기 자연히 포함됨(recurRuleCid로만 구분).
  const events=todos.filter(t=>t.isEvent&&!t.eventEndDate);
  // 연속일정 — 오늘이 시작일이든 아니든, 오늘을 범위로 품는 모든 연속일정을 공용 함수로 조회
  const multiday=getActiveMultiDayEvents(dk);
  const all=[...events,...multiday];
  const scheduleItems=parseScheduleTodos(dk,todos);
  const hasEvent=all.length>0,hasSchedule=scheduleItems.length>0;
  if(!hasEvent&&!hasSchedule){section.style.display='none';list.innerHTML='';if(scheduleBody)scheduleBody.style.display='none';return;}
  section.style.display='block';
  syncIitabiLink(); // 오프 일정 기간이면 제목줄 오른쪽에 iitabi 링크 노출(오프 일정은 연속일정으로 이 섹션에 항상 포함됨)
  // 날짜가 바뀌어 다시 보는 화면이면(다른 날짜 조회 후 복귀 등) 수동 전환 기록을 리셋 — 매 조회마다 새로 자동판단
  if(_todayBannerModeDk!==dk){_todayBannerMode=null;_todayBannerModeDk=dk;}
  let mode;
  if(!hasEvent)mode='schedule';
  else if(!hasSchedule)mode='event';
  else if(_todayBannerMode)mode=_todayBannerMode; // 사용자가 이미 수동 전환한 경우 그대로 유지
  else{
    // 지연 감지 우선: 시각이 이미 지났는데 아직 체크 안 된 시간표 항목이 하나라도 있으면, 그 일이 밀리고 있을
    // 가능성이 있으므로 무조건 시간표를 먼저 보여줌. 지연 항목이 없으면 기존처럼 "각자 카테고리에서
    // 가장 가까운(아직 안 지난) 항목 시각끼리 비교, 더 가까운 쪽" 규칙 그대로 적용.
    const nowMin=_nowMinIfToday(dk)??0;
    const hasOverdueSchedule=scheduleItems.some(it=>!it.done&&it.min<nowMin);
    if(hasOverdueSchedule){
      mode='schedule';
    }else{
      const eventMins=all.filter(ev=>!ev.eventEndDate&&ev.eventTime).map(ev=>_parseHHMM(ev.eventTime)).filter(m=>m!=null);
      const scheduleMins=scheduleItems.filter(it=>!it.done).map(it=>it.min);
      const nextEvent=_nextUpcomingMin(nowMin,eventMins);
      const nextSchedule=_nextUpcomingMin(nowMin,scheduleMins);
      mode=(nextSchedule!=null&&(nextEvent==null||nextSchedule<nextEvent))?'schedule':'event';
    }
  }
  const showSwitch=hasEvent&&hasSchedule;
  if(label)label.innerHTML=(mode==='event'?'오늘 일정':'시간표')+(showSwitch?' <i class="ti ti-switch-horizontal" aria-hidden="true"></i>':'');
  if(mode==='schedule'){
    list.innerHTML='';list.style.display='none';
    if(scheduleBody)scheduleBody.style.display='flex';
    renderScheduleDonut(dk);
    renderScheduleList(dk,scheduleItems);
    return;
  }
  list.style.display='';
  if(scheduleBody)scheduleBody.style.display='none';
  // 오늘 실제 날짜(자정 기준)일 때만 '완료(지남)' 판정 적용 — 다른 날짜(과거/미래 조회)엔 적용 안 함
  const nowMinToday=_nowMinIfToday(dk);
  const isPast=(ev)=>{
    if(nowMinToday==null||!ev.eventTime||ev.eventEndDate)return false;
    const evMin=_parseHHMM(ev.eventTime);
    if(evMin==null)return false;
    return nowMinToday>=evMin+60; // 지정 시간 +60분 지나면 '완료'로 간주 — 반복이든 아니든 오늘 실체화된 레코드는 동일하게 적용
  };
  // 정렬: 미완료 먼저(시간 있는 하루짜리 → 연속일정(며칠차 오름차순) → 시간 없는 하루짜리), 완료(지난 시간)는 맨 뒤로 밀림
  const sorted=[...all].sort((a,b)=>{
    const aP=isPast(a),bP=isPast(b);
    if(aP!==bP)return aP?1:-1;
    const aM=!!a.eventEndDate,bM=!!b.eventEndDate;
    if(aM!==bM){
      // 연속일정은 시간유무와 무관하게 '시간 있는 하루짜리' 바로 다음, '시간 없는 하루짜리'보다는 앞
      if(!aM&&a.eventTime)return -1;
      if(!bM&&b.eventTime)return 1;
      return aM?-1:1;
    }
    if(aM&&bM)return a.dayIndex-b.dayIndex;
    if(!!a.eventTime!==!!b.eventTime)return a.eventTime?-1:1;
    if(a.eventTime&&b.eventTime)return a.eventTime.localeCompare(b.eventTime);
    return 0;
  });
  list.innerHTML='';
  sorted.forEach(ev=>{
    const ec=getEventCat(ev.eventCat);
    const el=document.createElement('div');
    el.className='event-item'+(isPast(ev)?' event-past':'');
    // 클릭하면 투두와 동일하게 하단 시트를 먼저 염 — 반복으로 생성된 일정은 전용 시트(오늘만 삭제/이 반복 전체 삭제)로,
    // 그 외(하루짜리·연속일정)는 기존 event-sheet(수정/삭제)로 분기. 하루짜리는 오늘 dk, 연속일정은 시작일(_startDk) 기준.
    const targetDk=ev.eventEndDate?ev._startDk:dk;
    el.onclick=ev.recurRuleCid?(()=>openRecurringItemSheet(dk,ev.cid,ev.recurRuleCid,ev.text)):(()=>openEventSheet(targetDk,ev.cid,ev.text));
    // 일정 텍스트는 투두의 '조각 나누기' 기능이 필요 없어 단순 escape만 함(renderTodoTextParts를 쓰면 내부 클릭 핸들러가 투두 인덱스를 잘못 참조해 엉뚱한 투두가 열리는 문제가 있었음)
    const textHtml=escapeHtml(ev.text);
    const recurIconHtml=ev.recurRuleCid?'<i class="ti ti-repeat ico-sz-11" style="color:var(--tm);flex-shrink:0;margin-right:2px;" aria-hidden="true" title="반복"></i>':'';
    const dayLabel=ev.isVacation?'Off':'Day'; // 오프 기간 연속일정은 "Day n" 대신 "Off n" — 배경 없이 텍스트만 교체, 색은 공용 로즈 팔레트로 구분
    const rightBadge=ev.eventEndDate?`<span class="event-time"${ev.isVacation?' style="color:var(--off-badge-text);"':''}>${dayLabel} ${ev.dayIndex}</span>`:(ev.eventTime?`<span class="event-time">${ev.eventTime}</span>`:''); // 연속일정 며칠차 — 배지 스타일 제거, 시간 표기와 동일한 톤으로 "Day n" 표기. 오프 색은 --off-badge-text 참조(값은 index.html :root에서 단일 관리)
    el.innerHTML=`<i class="ti ${ec.icon}" style="font-size:14px;color:${ec.textColor};flex-shrink:0;" title="${ec.label}" aria-hidden="true"></i><span class="event-txt">${textHtml}</span>${recurIconHtml}${rightBadge}`;
    list.appendChild(el);
  });
}
// 투두 텍스트를 접두어('>' 앞부분)와 조각(/ 기준)으로 파싱. (아래 parseTodoTextParts 본문의 상세 설명 참고)
// 예: "업무 > 블로그, 카페" -> prefix:"업무", parts:["블로그","카페"]
// '>' 없으면 prefix는 빈 문자열, 전체가 조각 대상.
function parseTodoTextParts(text){
  // '>' 를 접두어(카테고리) 구분자로 사용. 예: "업무 > 블로그, 카페" -> prefix:"업무", parts:["블로그","카페"]
  // ')' 대신 '>' 를 쓰는 이유: 일반 문장에서 괄호는 자주 쓰이지만 '>' 는 투두 텍스트에 거의 등장하지 않아 오인식 위험이 적음.
  // 단, "->"(화살표 표현)는 접두어 구분자가 아니므로 건너뛰고 그다음 '>' 를 찾음.
  let closeIdx=-1;
  let searchFrom=0;
  while(searchFrom<text.length){
    const idx=text.indexOf('>',searchFrom);
    if(idx<0)break;
    if(text[idx-1]==='-'){searchFrom=idx+1;continue;} // "->" 화살표는 건너뜀
    closeIdx=idx;break;
  }
  let prefix='',body=text;
  if(closeIdx>=0){
    prefix=text.slice(0,closeIdx).trim();
    body=text.slice(closeIdx+1);
  }
  // body를 구분자(슬래시만) 보존하며 split — 쉼표(,)는 일반 문장부호로 취급, 조각 분리 트리거 아님
  const rawParts=body.split(/(\/)/);
  const parts=[];
  rawParts.forEach(seg=>{
    if(seg==='/')return;
    if(seg.trim()==='')return;
    parts.push(seg.trim()); // [v2 개선] 이전엔 trim 안 해서 조각 재조립(미루기/복사) 시 공백이 남는 문제가 있었음
  });
  return {prefix,parts,hasPrefix:closeIdx>=0};
}
// 투두 텍스트를 조각내어 렌더링. strikeParts에 포함된 조각 인덱스는 취소선 처리.
// 조각 모드일 때 항목 끝에 "미체크 조각 전부 내일로 복사" 버튼 하나를 노출.
// 클릭 처리는 여기서 onclick 문자열을 조립하지 않음 — 대신 각 조각/접두어 스팬에 data-part-idx만
// 남겨두고, 실제 클릭 판정은 attachTodoItemClick(부모.todo-item 하나에만 리스너)이 위임 처리한다.
// (예전엔 조각마다 onclick="onTodoPartClick(...)" 문자열을 조립했는데, 텍스트에 따옴표가 섞이면
// 깨질 수 있고, 반복/일반 분기마다 별도 문자열을 만들어야 해서 케이스가 늘수록 복잡해지는 구조였음.
// 지금은 데이터 속성만 남기고 판단은 attachTodoItemClick 한 곳에서 한다.)
function renderTodoTextParts(text,strikeParts,todoIdx){
  const {prefix,parts,hasPrefix}=parseTodoTextParts(text);
  const inPartMode=_todoPartModeIdx===todoIdx;
  let html='';
  if(hasPrefix){
    html+=`<span class="todo-prefix" data-role="prefix">${escapeHtml(prefix)} ></span> `;
  }
  parts.forEach((seg,partIdx)=>{
    const isStruck=strikeParts.includes(partIdx);
    if(partIdx>0)html+=' / ';
    html+=`<span class="todo-part" data-part-idx="${partIdx}" style="user-select:none;-webkit-user-select:none;-webkit-user-drag:none;${isStruck?'text-decoration:line-through;color:var(--tm);':''}">${escapeHtml(seg)}</span>`;
  });
  if(inPartMode){
    const hasUnstruck=parts.some((_,idx)=>!strikeParts.includes(idx));
    if(hasUnstruck){
      html+=`<span data-role="copy-unstruck" title="미완료 조각 내일로 복사" style="display:inline-flex;align-items:center;justify-content:center;width:17px;height:17px;margin-left:6px;border-radius:50%;background:rgba(150,190,225,0.25);cursor:pointer;vertical-align:middle;">
        <i class="ti ti-copy" style="font-size:10px;color:rgba(90,130,180,0.85);" aria-hidden="true"></i>
      </span>`;
    }
  }
  return html;
}
// ── 투두 항목 하나(.todo-item)에 클릭 처리를 위임하는 단일 진입점 ──
// 예전엔 조각(.todo-part)마다 인라인 onclick으로 openTodoSheet/openRecurringItemSheet를 직접 호출했는데,
// 그러면 "반복인지 아닌지"를 렌더링 시점마다 문자열로 미리 결정해둬야 했고, 부모(.todo-txt)에 별도로
// 달아둔 반복용 리스너는 자식의 stopPropagation에 막혀 애초에 실행되지 못하는 버그가 있었음.
// 지금은 이벤트가 항상 이 리스너 하나로만 들어오므로 그 경합 자체가 구조적으로 발생할 수 없다.
// isRecurring: el.dataset.recur==='1' 여부로 렌더 시점에 이미 심어둔 값을 그대로 사용.
function attachTodoItemClick(el,idx,cid){
  el.addEventListener('click',e=>{
    const t=e.target;
    if(t.closest('[data-role="chk"]')){
      toggleTodo(idx,cid||'');
      return;
    }
    const isRecurring=el.dataset.recur==='1';
    const recurDk=el.dataset.dk;
    const recurCid=el.dataset.cid;
    const ruleCid=el.dataset.ruleCid;
    const title=el.dataset.title||'';
    const openSheetForThis=()=>{
      if(isRecurring)openRecurringItemSheet(recurDk,recurCid,ruleCid,title);
      else openTodoSheet(idx);
    };
    if(t.closest('[data-role="copy-unstruck"]')){
      copyUnstruckPartsToTomorrow(idx);
      return;
    }
    const partEl=t.closest('.todo-part');
    if(partEl){
      const partIdx=parseInt(partEl.dataset.partIdx,10);
      if(_todoPartModeIdx===idx)toggleTodoStrikePart(idx,partIdx);
      else openSheetForThis();
      return;
    }
    if(t.closest('[data-role="prefix"]')){
      if(_todoPartModeIdx!==idx)openSheetForThis();
      return;
    }
  });
}
// [v2] 항목을 완료조각/미완료조각으로 나눠 이동 또는 복사하는 통합 로직.
// mode:'move' → 원본에서 미완료조각 제거(미루기/날짜지정 공용)
// mode:'copy' → 원본은 유지하되, 완료조각만 남기고 미완료조각은 제거(스와이프 복사 공용)
// 조각 없는 단일 항목은 mode에 따라 전체 이동/전체 복사로 동일하게 처리(기존 동작 유지).
// 남은 완료조각만으로 구성되면 항목 전체를 자동 완료 체크(done=true) 처리.
// 할일을 다른 날로 옮기거나 복사할 때 알림 설정도 같은 시각으로 따라가게(11/23 봄이님 결정, 감사 P2-4).
// 예전엔 새 할일에 알림 필드가 빠져 알림이 사라졌고, 원본의 옛 예약만 서버에 남았음(이건 서버에서 발송 전 확인으로 막음).
function _carryTodoAlert(t){
  if(!t||t.isEvent||!t.todoAlertOn||!t.alertTime)return {};
  return {alertTime:t.alertTime,todoAlertOn:true};
}
const _carryTodoLink=t=>t&&t.link?{link:t.link}:{}; // 옮기거나 복사해도 링크가 따라가게
function _scheduleCarriedAlert(nt,targetDk){
  const basis=alertBasisTimeFor(nt);
  if(basis)syncAlertFor('todo',nt.cid,targetDk,basis,nt.text);
}
function relocateTodo(dk,idx,targetDk,mode){
  const todos=getTodos(dk),todo=todos[idx];
  if(!todo)return{success:false,message:'항목을 찾을 수 없어요'};
  const {prefix,parts,hasPrefix}=parseTodoTextParts(todo.text);
  const strikeSet=new Set(todo.strikeParts||[]);
  const strikeTimes=todo.strikeTimes||{};
  const hasMultipleParts=parts.length>1;
  const successMsg=mode==='move'?'다음 날로 옮겼어요':'내일에도 추가했어요';

  if(!hasMultipleParts){
    const targetTodos=getTodos(targetDk);
    if(targetTodos.some(x=>x.text===todo.text))return{success:false,message:'이미 해당 날짜에 있어요'};
    const nt={text:todo.text,done:false,created:Date.now(),timeSection:todo.timeSection||'none',cid:genCid(),strikeParts:[],strikeTimes:{},pinned:todo.pinned||false,..._carryTodoAlert(todo),..._carryTodoLink(todo)};
    targetTodos.push(nt);
    saveTodos(targetDk,targetTodos);
    _scheduleCarriedAlert(nt,targetDk);
    if(mode==='move'){
      clearTodoAlerts(!!todo.isEvent,todo.cid); // 옮긴 원본의 옛 알림 정리(새 할일 쪽에 같은 시각으로 다시 예약됨)
      addDelPending('todos',dk,todo.cid);
      todos.splice(idx,1);
      saveTodos(dk,todos);
    }
    return{success:true,message:successMsg};
  }

  // 조각(strikeParts)이 있는 todo는 mode(move/copy) 구분 없이 항상 동일하게 동작(의도한 설계):
  // 미완료 조각만 targetDk로 넘기고, 원본(dk)은 완료된 조각만 남겨 정리(=사실상 항상 move).
  // "복사" 버튼을 눌러도 순수 복사가 아니라 이 동작으로 통일되어 있음.

  const unstruckIdxs=parts.map((_,i)=>i).filter(i=>!strikeSet.has(i));
  if(!unstruckIdxs.length)return{success:false,message:'이동할 미완료 조각이 없어요'};
  const movedParts=unstruckIdxs.map(i=>parts[i]);
  const movedText=hasPrefix?`${prefix} > ${movedParts.join(' / ')}`:movedParts.join(' / ');
  const targetTodos=getTodos(targetDk);
  if(!targetTodos.some(x=>x.text===movedText)){
    // 옮겨가는 조각들은 아직 미완료 상태이므로 시각 정보 없이 새로 시작
    const nt={text:movedText,done:false,created:Date.now(),timeSection:todo.timeSection||'none',cid:genCid(),strikeParts:[],strikeTimes:{},pinned:todo.pinned||false,..._carryTodoAlert(todo),..._carryTodoLink(todo)};
    targetTodos.push(nt);
    saveTodos(targetDk,targetTodos);
    _scheduleCarriedAlert(nt,targetDk);
  }

  const remainingIdxs=parts.map((_,i)=>i).filter(i=>strikeSet.has(i));
  const remainingParts=remainingIdxs.map(i=>parts[i]);
  // 완료된 조각만 남기며 인덱스가 0,1,2...로 재배치되므로, strikeTimes도 원래 인덱스 → 새 인덱스로 함께 리매핑
  // (재매핑을 안 하면 시각이 엉뚱한 위치의 조각에 붙거나 유실됨 — 이동/복사 시 가장 신경 써야 하는 지점)
  const newStrikeTimes={};
  remainingIdxs.forEach((origIdx,newIdx)=>{
    if(strikeTimes[origIdx]!=null)newStrikeTimes[newIdx]=strikeTimes[origIdx];
  });
  // dk 쪽엔 이 시점까지 저장이 일어난 적이 없으므로(targetDk에만 저장) todos 스냅샷을 그대로 재사용.
  const cur=todos[idx];
  if(!cur)return{success:true,message:'이동했어요'};
  if(!remainingParts.length){
    addDelPending('todos',dk,cur.cid);
    todos.splice(idx,1);
    saveTodos(dk,todos);
    _todoPartModeIdx=-1;
  }else{
    cur.text=hasPrefix?`${prefix} > ${remainingParts.join(' / ')}`:remainingParts.join(' / ');
    cur.strikeParts=remainingParts.map((_,i)=>i);
    cur.strikeTimes=newStrikeTimes;
    cur.done=true; // 남은 조각이 전부 완료 상태이므로 항목 전체도 완료로 자동 체크
    // 전체 완료시각은 "지금(이동한 시각)"이 아니라 실제 조각을 완료했던 시각 중 가장 늦은 것으로 —
    // 그래야 "아까 완료한 조각"이 "방금 이동한 시각"으로 잘못 찍히지 않음
    const times=Object.values(newStrikeTimes).filter(v=>typeof v==='number');
    cur.completedAt=times.length?Math.max(...times):(cur.completedAt!=null?cur.completedAt:Date.now());
    saveTodos(dk,todos);
  }
  return{success:true,message:'다음 날로 옮겼어요'};
}
// [v2] 조각 하나의 완료(취소선) 상태 토글. strikeParts 변경 시 항상 saveTodos로 즉시 저장+동기화.
// 모든 조각에 취소선이 그어지면 항목 전체를 자동 완료 처리(done=true, completedAt 기록) — 새벽 리캡 등 시각 통계가 이 값을 참조하므로 누락 없이 채워야 함.
// strikeTimes: 조각 인덱스 → 완료 시각(ms). 홈탭 활동 분포에서 조각별로 점을 찍기 위한 용도.
function toggleTodoStrikePart(i,partIdx){
  const dk=dateKey(currentDate),todos=getTodos(dk),todo=todos[i];
  if(!todo)return;
  const sp=new Set(todo.strikeParts||[]);
  const st={...(todo.strikeTimes||{})};
  if(sp.has(partIdx)){
    sp.delete(partIdx);
    delete st[partIdx];
  }else{
    sp.add(partIdx);
    st[partIdx]=Date.now();
  }
  todo.strikeParts=Array.from(sp);
  todo.strikeTimes=st;
  const totalParts=parseTodoTextParts(todo.text).parts.length;
  const allStruck=totalParts>0&&sp.size>=totalParts;
  if(allStruck&&!todo.done){
    todo.done=true;
    // 항목 전체 완료시각은 마지막으로 체크된 조각의 시각을 그대로 사용 — "방금 다 끝냈다"는 실제 순간과 일치시킴
    const times=Object.values(st).filter(v=>typeof v==='number');
    todo.completedAt=times.length?Math.max(...times):Date.now();
  }else if(!allStruck&&todo.done){
    // 취소선을 다시 풀어 미완료 조각이 생기면 완료 상태도 되돌림
    todo.done=false;
    todo.completedAt=null;
  }
  saveTodos(dk,todos);
  renderTodos();
}
// 조각 하나를 내일로 복사(새 항목 생성) 후, 오늘 항목에서 해당 조각은 삭제.
// 조각모드에서 미체크(취소선 없는) 조각 전부를 내일로 복사. 먼저 확인 토스트로 묻고 "네" 눌러야 실행.
let _pendingPartCopyIdx=-1,_partCopyConfirmTimer=null;
function copyUnstruckPartsToTomorrow(i){
  _pendingPartCopyIdx=i;pinTarget('todoCopy',getTodos(dateKey(currentDate)),i);
  const t=document.getElementById('todo-copy-confirm-toast');
  if(!t)return;
  clearTimeout(_partCopyConfirmTimer);
  clearTimeout(_copyConfirmTimer);
  _pendingCopyTodoIdx=-1; // 전체복사 확인과 겹치지 않게
  t.classList.add('on');
  _partCopyConfirmTimer=setTimeout(()=>{t.classList.remove('on');_pendingPartCopyIdx=-1;},4000);
}
function confirmCopyUnstruckParts(){
  let i=_pendingPartCopyIdx;
  _pendingPartCopyIdx=-1;
  if(i<0)return;
  const dk=dateKey(currentDate);
  i=resolveTarget('todoCopy',getTodos(dk),i);if(i<0)return;
  const tom=new Date(currentDate);tom.setDate(tom.getDate()+1);
  const tdk=dateKey(tom);
  const result=relocateTodo(dk,i,tdk,'copy');
  showToast(result.message);
  renderTodos();
}
// 왼쪽 스와이프(터치 및 PC 마우스 드래그 모두 지원)
// - 구분자(,/)가 있는 항목: 조각 선택 모드 진입/해제 (반복 항목도 동일하게 지원 — 조각 완료 상태는
//   실체화된 그 날짜의 레코드에만 저장되고, 다른 날짜 실체는 규칙 텍스트로 매번 새로 만들어지므로
//   서로 영향을 주지 않음. 즉 조각 기능 관점에서 반복 항목과 일반 항목은 완전히 동일하게 다뤄도 됨.)
// - 구분자 없는 단일 항목: 항목 전체를 내일로 복사(오늘 항목은 유지, "오늘도 내일도 해야 하는 일" 용도) —
//   단, 반복 항목은 내일 몫이 이미 규칙에 따라 자동 생성되므로 이 복사 동작만 제외한다.
function attachTodoSwipeMode(el,i,hasMultipleParts,isRecurring){
  let sx=0,sy=0,moved=false,dragging=false,pid=null,captured=false;
  el.addEventListener('pointerdown',e=>{
    // 체크박스 위에서 시작한 드래그는 완료 토글과 충돌하지 않게 무시. 조각(.todo-part)은 이제 허용(조각모드 재진입 가능해야 함).
    if(e.target.closest('.chk'))return;
    sx=e.clientX;sy=e.clientY;moved=false;dragging=true;captured=false;
    pid=e.pointerId;
    // 주의: 여기서 곧바로 setPointerCapture를 걸면 PC 마우스에서 순수 클릭(드래그 없는 탭)의
    // click 이벤트 target이 el(줄 전체)로 왜곡되어, 클릭한 조각(.todo-part)의 onclick이 실행되지 않는
    // 부작용이 있었음. 그래서 실제로 좌측 드래그 임계값(pointermove에서 dx<-15)을 넘었을 때만 캡처한다.
  });
  el.addEventListener('pointermove',e=>{
    if(!dragging)return;
    const dx=e.clientX-sx;
    const dy=Math.abs(e.clientY-sy);
    // 세로 이동이 크면 스크롤 의도로 보고 드래그 취소
    if(dy>18&&Math.abs(dx)<18){dragging=false;el.style.transform='';return;}
    if(dx<-15){
      el.style.transform=`translateX(${Math.max(dx,-30)}px)`;moved=true;
      if(window.getSelection)window.getSelection().removeAllRanges(); // 트랙패드 드래그 중 텍스트가 선택돼버리는 것을 방지
      if(!captured){try{el.setPointerCapture(pid);captured=true;}catch(err){}}
    }
  });
  const endDrag=()=>{
    if(!dragging)return;
    dragging=false;
    el.style.transform='';
    if(captured&&pid!=null){try{el.releasePointerCapture(pid);}catch(err){}}
    pid=null;captured=false;
    if(moved){
      if(hasMultipleParts){
        _todoPartModeIdx=(_todoPartModeIdx===i)?-1:i;
        setTimeout(renderTodos,0);
      }else if(isRecurring){
        // 내일 몫은 이미 규칙에 따라 자동으로 다시 실체화되므로 수동 복사는 지원하지 않음(중복 생성 방지).
        // 별도 처리 코드 없이, 동작만 막고 이유를 안내 — 스와이프했는데 아무 반응이 없는 것보다 명확함.
        showToast('반복 항목은 복사할 수 없어요');
      }else{
        copyWholeTodoToTomorrow(i);
      }
    }
    moved=false;
  };
  el.addEventListener('pointerup',endDrag);
  el.addEventListener('pointercancel',endDrag);
}
// PC 전용 — 우클릭으로 조각모드 진입/해제(attachTodoSwipeMode의 왼쪽 스와이프 진입을 대체).
// 브라우저 기본 컨텍스트 메뉴(복사/검색 등)를 막고 토글만 수행 — 이후 각 조각(.todo-part) 클릭으로
// 완료 토글하는 흐름은 attachTodoItemClick이 그대로 처리하므로 여기선 손대지 않음.
function attachTodoPartModeContextMenu(el,i){
  el.addEventListener('contextmenu',e=>{
    if(e.target.closest('.chk')||e.target.closest('[data-role="copy-unstruck"]'))return;
    e.preventDefault();
    _todoPartModeIdx=(_todoPartModeIdx===i)?-1:i;
    renderTodos();
  });
}
// 정렬모드 전용 드래그: 같은 시간대 그룹 내에서만, DOM 재생성 없이 transform으로만 이동.
// 손 뗄 때 1회만 배열 재정렬 + sortOrder 재기록 + 리렌더링.
// 항목 높이가 제각각(1줄/2줄 텍스트)이라 고정 높이 분할 대신, 형제 요소들의 실제 좌표를 기준으로 판단한다.
function attachTodoReorderDrag(el,i,tsGroup,itemSelector,onDrop){
  itemSelector=itemSelector||'.todo-item';
  onDrop=onDrop||applyTodoReorder;
  let sy=0,dragging=false,pid=null,captured=false,curShift=0;
  const handle=el.querySelector('.todo-drag-handle');
  if(!handle)return;
  let siblings=[]; // {el, top, mid, height}, 화면 순서대로(자기 자신 제외)
  const startDrag=(clientY,pointerId)=>{
    sy=clientY;dragging=true;captured=false;pid=pointerId;curShift=0;
    el.classList.add('reorder-active');
    const selfRect=el.getBoundingClientRect();
    siblings=Array.from(document.querySelectorAll(tsGroup!=null?`${itemSelector}[data-ts-group="${tsGroup}"]`:itemSelector))
      .filter(s=>s!==el)
      .map(s=>{const r=s.getBoundingClientRect();return {el:s,top:r.top,mid:r.top+r.height/2,height:r.height};})
      .sort((a,b)=>a.top-b.top);
    siblings._selfTop=selfRect.top;
  };
  handle.addEventListener('pointerdown',e=>{
    e.preventDefault();
    startDrag(e.clientY,e.pointerId);
    try{handle.setPointerCapture(pid);captured=true;}catch(err){}
  });
  handle.addEventListener('pointermove',e=>{
    if(!dragging)return;
    const dy=e.clientY-sy;
    el.style.transform=`translateY(${dy}px)`;
    const selfH=el.offsetHeight;
    const selfMid=siblings._selfTop+dy+selfH/2;
    let shift=0;
    siblings.forEach(sib=>{
      if(sib.top<siblings._selfTop&&selfMid<sib.mid)shift-=1; // 위쪽 형제를 앞질렀음
      else if(sib.top>siblings._selfTop&&selfMid>sib.mid)shift+=1; // 아래쪽 형제를 앞질렀음
    });
    if(shift!==curShift){
      curShift=shift;
      siblings.forEach(sib=>{
        const isAbove=sib.top<siblings._selfTop;
        const willPass=isAbove?(selfMid<sib.mid):(selfMid>sib.mid);
        sib.el.classList.add('reorder-shift');
        sib.el.style.transform=willPass?`translateY(${isAbove?selfH:-selfH}px)`:'';
      });
    }
  });
  const endDrag=()=>{
    if(!dragging)return;
    dragging=false;
    el.classList.remove('reorder-active');
    el.style.transform='';
    siblings.forEach(sib=>{sib.el.classList.remove('reorder-shift');sib.el.style.transform='';});
    if(captured&&pid!=null){try{handle.releasePointerCapture(pid);}catch(err){}}
    pid=null;captured=false;
    if(curShift!==0)onDrop(i,tsGroup,curShift);
    curShift=0;
  };
  handle.addEventListener('pointerup',endDrag);
  handle.addEventListener('pointercancel',endDrag);
}
// 리스트 순서 변경(위/아래 이동) 공용 헬퍼 — "정렬된 배열에서 현재 위치 찾기 → shift만큼 이동 →
// 그룹 내 순서대로 sortOrder 재기록"까지 공통 처리. applyTodoReorder/applyReserveReorder가
// 그룹 필터링·정렬 기준만 다르고 나머지 구조가 동일했던 것을 하나로 통합.
// items: 태그가 이미 붙은 배열(각 항목에 idKey로 조회 가능한 고유값 필요) — 호출부가 원본 그대로 넘기면 됨
// idKey: 각 항목에서 고유 식별값을 꺼내는 함수(a)=>id — 이 값으로 idx(현재 위치의 대상)를 찾음
// idx: 이동시킬 항목의 식별값(idKey가 반환하는 값과 같은 종류)
// filterFn: (item)=>boolean — 재정렬 대상 그룹만 추림(그룹 없으면 null로 전체 대상)
// sortFn: (a,b)=>number — 화면 표시와 동일한 정렬 기준
// applyOrder: (item,order)=>void — 재정렬 후 각 항목의 실제 저장 위치에 sortOrder를 반영
// 반환: 재정렬이 실제로 일어났으면 true(호출부가 save+render 수행), 아니면 false
function reorderListItems(items,idx,shift,filterFn,sortFn,idKey,applyOrder){
  const group=(filterFn?items.filter(filterFn):items.slice()).sort(sortFn);
  const curPos=group.findIndex(t=>idKey(t)===idx);
  if(curPos<0)return false;
  let newPos=curPos+shift;
  newPos=Math.max(0,Math.min(group.length-1,newPos));
  if(newPos===curPos)return false;
  const [moved]=group.splice(curPos,1);
  group.splice(newPos,0,moved);
  group.forEach((t,order)=>applyOrder(t,order));
  return true;
}
// 같은 시간대 그룹 내에서 idx(투두 인덱스) 항목을 shift칸 이동시키고 sortOrder를 재기록.
// 반복으로 생성된 투두도 todos 배열의 평범한 원소라 별도 처리 없이 이 로직 그대로 적용됨.
function applyTodoReorder(idx,tsGroup,shift){
  const dk=dateKey(currentDate);
  const todos=getTodos(dk);
  const tagged=todos.map((t,i)=>({...t,_i:i}));
  const filterFn=t=>!t.done&&(tsGroup==null||(t.timeSection||'none')===tsGroup);
  const changed=reorderListItems(tagged,idx,shift,filterFn,compareTodoOrder,t=>t._i,(t,order)=>{todos[t._i].sortOrder=order;});
  if(!changed)return;
  saveTodos(dk,todos);
  renderTodos();
}
// 보관함 전체 목록 기준 순서 재기록(시간대 그룹 없음, 전체가 하나의 그룹)
function applyReserveReorder(idx,_g,shift){
  const todos=getReserveTodos();
  const tagged=todos.map((t,i)=>({...t,_i:i}));
  const changed=reorderListItems(tagged,idx,shift,null,
    (a,b)=>(a.sortOrder!=null?a.sortOrder:9999)-(b.sortOrder!=null?b.sortOrder:9999),
    t=>t._i,(t,order)=>{todos[t._i].sortOrder=order;});
  if(!changed)return;
  saveReserveTodos(todos);
  renderReserveList();
}
// 조각모드가 켜진 상태에서, 그 항목 바깥(다른 투두, 체크박스, 다른 UI 등)을 클릭하면 자동으로 조각모드 해제
document.addEventListener('click',e=>{
  if(_todoPartModeIdx<0)return;
  const activeEl=document.querySelector(`.todo-item[data-part-mode-idx="${_todoPartModeIdx}"]`);
  if(activeEl&&activeEl.contains(e.target))return; // 조각모드 항목 내부 클릭은 무시(정상 조작)
  _todoPartModeIdx=-1;
  renderTodos();
});
// 정렬모드 중 카드 바깥을 클릭하면 자동 종료(저장은 이미 각 드래그 종료 시점에 완료된 상태)
document.addEventListener('click',e=>{
  if(!_todoReorderMode)return;
  const card=document.getElementById('todo-card');
  const btn=document.getElementById('todo-reorder-btn');
  if(card&&card.contains(e.target))return; // 카드 내부(핸들 포함) 클릭은 무시
  if(btn&&btn.contains(e.target))return; // 버튼 자체 클릭은 toggleTodoReorderMode가 처리
  toggleTodoReorderMode();
});
// 확인 토스트의 "네" 버튼 - 대기 중인 작업(전체복사 or 조각복사)에 따라 분기
function confirmTodoCopyToast(){
  if(_pendingCopyTodoIdx>=0)confirmCopyWholeTodo();
  else if(_pendingPartCopyIdx>=0)confirmCopyUnstruckParts();
}
// 구분자(,/) 없는 단일 항목 전체를 내일로 복사 (오늘 항목은 그대로 유지). 스와이프하면 먼저 확인 토스트로 묻고, "네" 눌러야 실제 복사됨.
let _pendingCopyTodoIdx=-1,_copyConfirmTimer=null;
function copyWholeTodoToTomorrow(i){
  _pendingCopyTodoIdx=i;pinTarget('todoCopy',getTodos(dateKey(currentDate)),i);
  const t=document.getElementById('todo-copy-confirm-toast');
  if(!t)return;
  clearTimeout(_copyConfirmTimer);
  clearTimeout(_partCopyConfirmTimer);
  _pendingPartCopyIdx=-1; // 조각복사 확인과 겹치지 않게
  t.classList.add('on');
  _copyConfirmTimer=setTimeout(()=>{t.classList.remove('on');_pendingCopyTodoIdx=-1;},4000);
}
function confirmCopyWholeTodo(){
  const t=document.getElementById('todo-copy-confirm-toast');
  if(t)t.classList.remove('on');
  clearTimeout(_copyConfirmTimer);
  let i=_pendingCopyTodoIdx;
  _pendingCopyTodoIdx=-1;
  if(i<0)return;
  const dk=dateKey(currentDate);
  i=resolveTarget('todoCopy',getTodos(dk),i);if(i<0)return;
  const tom=new Date(currentDate);tom.setDate(tom.getDate()+1);
  const tdk=dateKey(tom);
  const result=relocateTodo(dk,i,tdk,'copy');
  showToast(result.message);
  renderTodos();
}
// ══════════════════════════════════════════════════════════
// 리듬 세부 선택지 — 리듬탭 빠른선택 칩의 종류 목록
// ══════════════════════════════════════════════════════════
// 종류 추가/수정 시 이 한 곳만 고치면 리듬탭 빠른선택(getRhythmChipOptions)에 자동 반영됨.
const RHYTHM_EXERCISE_SUB=[
  {key:'hometraining',label:'홈트'},
  {key:'gym',label:'헬스장'},
  {key:'barre',label:'바레'},
  {key:'running',label:'러닝'}
];
const RHYTHM_REST_SUB=[
  {key:'nap',label:'낮잠'},
  {key:'lazing',label:'빈둥빈둥'}
];
const RHYTHM_CLEAN_SUB=[
  {key:'clean',label:'정리'},
  {key:'laundry',label:'세탁'},
  {key:'kitchen',label:'주방'}
];
const RHYTHM_DESK_SUB=[
  {key:'diary',label:'일기'},
  {key:'notes',label:'노트정리'},
  {key:'work_personal',label:'개인작업'},
  {key:'content',label:'콘텐츠'}
];
const RHYTHM_WORK_SUB=[
  {key:'remote',label:'재택'},
  {key:'field',label:'외근'}
];
// 리듬탭 빠른선택 — 리듬 카테고리별 서브선택 목록(감상/외출은 콘텐츠·일정 연동이라 getRhythmChipOptions에서 따로 처리).
const RHYTHM_QUICK_CHOICES={exercise:RHYTHM_EXERCISE_SUB,rest:RHYTHM_REST_SUB,note:RHYTHM_DESK_SUB,home:RHYTHM_CLEAN_SUB,work:RHYTHM_WORK_SUB};
// 날짜(dk) 문자열을 시드로 한 결정적 해시 — 같은 날엔 항상 같은 값, len으로 나눈 나머지를 인덱스로 사용.
// 오버플로우 없는 부호 없는 32비트 해시(>>>0) 방식으로 통일.
function dateSeedIndex(dk,len){
  let seed=0;for(let i=0;i<dk.length;i++)seed=(seed*31+dk.charCodeAt(i))>>>0;
  return seed%len;
}
let _sleepScoreModalDk='';
function promptSleepScore(dk){
  _sleepScoreModalDk=dk;
  const cur=getSleepScore(dk);
  const inp=document.getElementById('sleep-score-inp');
  if(inp)inp.value=cur!=null?String(cur):'';
  openModal('sleep-score-modal');
  setTimeout(()=>{if(inp)inp.focus();},320); // 모달이 먼저 부드럽게 나타난 뒤(애니메이션 끝난 뒤) 숫자패드가 올라오게 — 동시에 뜨면 급하게 느껴짐
}
// 기상 시각을 등록한 직후 호출 — 그날 수면 점수가 아직 없으면 점수 입력창을 바로 띄움(09:00 미등록 알림을 기다리지 않아도 됨).
// 오늘(논리적 하루, 04:00 기준)을 보고 있을 때만 띄움 — 과거 날짜를 소급 수정할 때는 방해하지 않음. 취소하면 그대로 닫히고, 09:00 알림은 기존대로 동작.
function maybePromptSleepScoreAfterWake(dk){
  if(getSleepScore(dk)!=null)return;
  if(dk!==dateKey(getLogicalDate()))return;
  setTimeout(()=>{if(getSleepScore(dk)==null)promptSleepScore(dk);},450); // 시간 모달이 닫히는 동안 잠깐 기다렸다가 열어 모달이 겹치지 않게 함
}
function confirmSleepScore(){
  const inp=document.getElementById('sleep-score-inp');
  const num=parseInt(inp.value,10);
  if(isNaN(num)||num<0||num>100){
    inp.style.borderColor='var(--pal-rose-text)';
    return;
  }
  saveSleepScore(_sleepScoreModalDk,num);
  closeModal('sleep-score-modal');
  renderSleepAvgScoreBadge();
  _offerHomeAfterWake(_sleepScoreModalDk);
}

// ══════════════════════════════════════════════════════════
// 오후 홈탭 — 지금(진행 중 활동) 카드 + 오늘의 흐름(12~19시 비례 타임라인, 아카이브 오늘탭 방식) + 하단 빠른입력 독
// ══════════════════════════════════════════════════════════
const AFTERNOON_TL_START=_homeSlotStartHour('afternoon_1')*60,AFTERNOON_TL_END=HOME_SLOT_BOUNDS.find(b=>b[0]==='afternoon_2')[1]*60; // '오늘의 흐름' 타임라인 범위 = 오후 슬롯 범위(12~19시, 경계표 HOME_SLOT_BOUNDS에서 파생)
const AFL_PX_H=56,AFL_TOP=8; // 1시간당 높이(px), 위쪽 여백
function _aflY(min){return AFL_TOP+(Math.min(Math.max(min,AFTERNOON_TL_START),AFTERNOON_TL_END)-AFTERNOON_TL_START)*AFL_PX_H/60;}
// 오른쪽 컬럼 항목 — 12~19시 범위의 일정/완료 할 일/습관 체크(공용 수집기 _dayDoneEvents 사용), 시각순.
function _aflRightItems(dk){
  return _dayDoneEvents(dk).filter(e=>e.min>=AFTERNOON_TL_START&&e.min<=AFTERNOON_TL_END).sort((a,b)=>a.min-b.min);
}
// 최근 7일 저녁 식사 시각 평균(분) — 3일 이상 기록이 있을 때만(없으면 null). "저녁 식사 예정" 표시 기준.
function _aflAvgDinnerMin(dk){
  const v=[];
  for(let i=1;i<=7;i++){
    const d=parseDk(dk);d.setDate(d.getDate()-i);
    const t=getMeals(dateKey(d)).dinner_time;
    const m=_dawnTimeToMin(t);
    if(m!=null)v.push(m);
  }
  return v.length>=3?Math.round(v.reduce((a,b)=>a+b,0)/v.length):null;
}
// 진행 중인 리듬 블록(시작만 있고 종료 없음) — 가장 최근 것의 인덱스(없으면 -1)
function _aflOngoingIdx(blocks){
  for(let i=blocks.length-1;i>=0;i--){
    const b=blocks[i];
    if(b.start&&!b.end&&RHYTHM_CATS[b.cat])return i;
  }
  return -1;
}
function _aflOngoingBlock(dk){const bl=getRhythmBlocks(dk);return bl[_aflOngoingIdx(bl)]||null;}
// 오후 홈이 화면에 있는 동안 1초마다 진행 타이머를 갱신하고, 1분마다 흐름 카드(현재 시각 선)를 다시 그림.
// 오후 홈이 사라지면(다른 시간대로 전환·카드 제거) 스스로 멈춘다.
let _aflTimer=null;
function _aflUpdateTimer(){
  const card=document.getElementById('afternoon-now-card'),el=document.getElementById('afl-now-timer');
  if(!card||!el)return;
  const sec=Math.max(0,Math.floor((Date.now()-Number(card.dataset.startMs))/1000));
  el.textContent=[Math.floor(sec/3600),Math.floor(sec%3600/60),sec%60].map(v=>String(v).padStart(2,'0')).join(':');
}
function _aflStopTicker(){clearInterval(_aflTimer);_aflTimer=null;}
function _aflStartTicker(){
  _aflStopTicker();
  _aflUpdateTimer();
  let n=0;
  _aflTimer=setInterval(()=>{
    const flow=document.getElementById('afternoon-flow-card');
    if(!flow){_aflStopTicker();return;}
    const vh=document.getElementById('v-home');
    if(document.hidden||!vh||!vh.classList.contains('on'))return; // 홈이 안 보이는 동안(다른 탭·백그라운드)에는 그리지 않음 — 돌아오면 홈 진입/복귀 시 어차피 다시 그려짐
    _aflUpdateTimer();
    if(++n%60===0)flow.replaceWith(makeAfternoonFlowCard());
  },1000);
}
// 진행 타이머의 시작 시각(ms). 블록의 start는 "HH:MM"(분 단위)라 그대로 쓰면 시작한 초만큼 이미 흐른 채로 보임 —
// 블록 생성 시각(created)이 같은 HH:MM이면 "지금 시작"으로 만든 블록이므로 그 정확한 시각(초 포함)을 씀.
// 시작 시각을 직접 고쳐 만든 블록(created와 분이 다름)은 예전처럼 그 분의 0초로 계산.
function _aflStartMs(b){
  const sm=_dawnTimeToMin(b.start);
  const c=Number(b.created);
  if(c>0&&c<=Date.now()){
    const cd=new Date(c);
    if(cd.getHours()*60+cd.getMinutes()===sm&&Date.now()-c<86400000)return c;
  }
  const d=new Date();d.setHours(Math.floor(sm/60),sm%60,0,0);
  if(d.getTime()>Date.now())d.setDate(d.getDate()-1);
  return d.getTime();
}
function makeAfternoonNowCard(){
  const dk=dateKey(getLogicalDate());
  const b=_aflOngoingBlock(dk);
  if(!b)return null;
  const cat=RHYTHM_CATS[b.cat];
  const title=cat.label+(b.text&&b.text.trim()&&b.text.trim()!==cat.label?' · '+b.text.trim():'');
  const startMs=_aflStartMs(b);
  const card=document.createElement('div');
  card.className='afl-now';card.id='afternoon-now-card';
  card.innerHTML=`<div class="afl-now-top"><span class="afl-now-pill"><span class="afl-now-dot"></span>진행 중</span><span class="afl-now-start">${escapeHtml(b.start)} 시작</span></div>
    <div class="afl-now-title"><i class="ti ${cat.icon}" aria-hidden="true"></i>${escapeHtml(title)}</div>
    <div class="afl-now-row"><div class="afl-now-timer" id="afl-now-timer">00:00:00</div>
    <button class="afl-now-end" onclick="endAfternoonNow()" aria-label="종료하고 기록"><i class="ti ti-player-stop-filled" aria-hidden="true"></i></button></div>`;
  card.dataset.startMs=startMs;
  return card;
}
// 진행 중 활동 종료 — 종료 규칙은 리듬 종료 공용 함수(endRhythmBlockNow)를 그대로 따름.
function endAfternoonNow(){
  const dk=dateKey(getLogicalDate());
  const idx=_aflOngoingIdx(getRhythmBlocks(dk));
  if(idx<0)return;
  endRhythmBlockNow(dk,idx);
  refreshAfternoonHome();
}
// 오후 홈이 화면에 있을 때만 본문 전체를 다시 그림(리듬/식사/할 일이 바뀐 직후 호출).
function refreshAfternoonHome(){
  if(document.getElementById('afternoon-flow-card'))renderHomeBody('afternoon');
}
// 식사 칩 — 리듬 기록 트랙(오른쪽 레일)과 오후 홈 '오늘의 흐름'(왼쪽 막대 칸)이 같은 모양을 씀(2026-12-28).
// 위치·폭은 각 트랙 CSS(.rhythm-track .meal-chip / .afl-track .meal-chip)가 정하고, 여기선 모양만.
function mealChipHtml(label,time,cls,style){
  return `<div class="meal-chip${cls?' '+cls:''}" style="${style||''}"><i class="ti ti-salad" aria-hidden="true"></i><span class="meal-chip-l">${escapeHtml(label||'')}</span>${time?`<span class="meal-chip-t">${time}</span>`:''}</div>`;
}
function makeAfternoonFlowCard(){
  const dk=dateKey(getLogicalDate());
  const now=new Date();
  const nowMin=now.getHours()*60+now.getMinutes();
  const S0=AFTERNOON_TL_START,E0=AFTERNOON_TL_END;
  const raw=computeRhythmBlocksRaw(dk);
  const manual=getRhythmBlocks(dk);
  let grid='';
  for(let h=S0/60;h<=E0/60;h++){
    const y=Math.round(_aflY(h*60));
    grid+=`<div class="afl-gl" style="top:${y}px;"></div><div class="afl-hl" style="top:${y}px;">${h}</div>`;
  }
  // 리듬 막대 — 실제 길이만큼. 진행 중이면 지금까지, 범위 밖은 12~19시로 자름. 짧은 막대도 최소 높이 보장.
  let bands='';
  raw.filter(bk=>bk.kind==='manual').forEach(bk=>{
    const s=bk.start,e=bk.end!=null&&bk.end>bk.start?bk.end:(bk.ongoing?nowMin:bk.start+20);
    if(e<=S0||s>=E0)return;
    const y1=_aflY(s),y2=_aflY(e);
    const h=Math.max(y2-y1,24);
    const cat=manual[bk.manualIdx]&&RHYTHM_CATS[manual[bk.manualIdx].cat];
    const time=bk.ongoing?minToHHMM(s)+'~':minToHHMM(s)+'-'+minToHHMM(e%1440);
    bands+=`<div class="afl-band${bk.ongoing?' ongoing':''}" style="top:${Math.round(y1)}px;height:${Math.round(h)}px;background-color:${bk.color};"><span class="afl-band-l">${cat?`<i class="ti ${cat.icon}" aria-hidden="true"></i>`:''}<span>${escapeHtml(bk.label)}</span></span><span class="afl-band-t">${time}</span></div>`;
  });
  // 식사 — 알약. 아직 안 먹은 저녁은 평소 저녁 시각(최근 7일 평균) 한 시간 전부터 점선 알약으로 예고.
  let pills='';
  raw.filter(bk=>bk.kind==='meal').forEach(bk=>{
    if(bk.start<S0||bk.start>E0)return;
    pills+=mealChipHtml(bk.label,minToHHMM(bk.start),'',`top:${Math.round(_aflY(bk.start))}px;`);
  });
  const meals=getMeals(dk);
  if(!(meals.dinner_time||meals.dinner)){
    const avg=_aflAvgDinnerMin(dk);
    if(avg!=null&&avg>=S0&&avg<=E0&&nowMin>=avg-60)pills+=mealChipHtml('저녁 식사 예정',minToHHMM(avg),'plan',`top:${Math.round(_aflY(avg))}px;`);
  }
  // 오른쪽 컬럼 — 겹치면 아래로 밀어냄(밀린 만큼 트랙 높이도 늘려 넘치지 않게)
  const ROW_H=36;let prevBottom=-Infinity,prevCy=null,right='';
  _aflRightItems(dk).forEach(it=>{
    const y=Math.max(_aflY(it.min)-8,prevBottom);
    prevBottom=y+ROW_H;
    if(prevCy!=null)right+=`<div class="afl-rline" style="top:${Math.round(prevCy)}px;height:${Math.round(y+8.5-prevCy)}px;"></div>`;
    prevCy=y+8.5;
    const mk=it.type==='todo'?'<span class="afl-ck"><i class="ti ti-check" aria-hidden="true"></i></span>':`<span class="afl-mk"><span class="afl-mk-dot ${it.type==='event'?'ev':'hb'}"></span></span>`;
    right+=`<div class="afl-ritem" style="top:${Math.round(y)}px;">${mk}<div class="afl-rbody"><div class="afl-rtext">${escapeHtml(it.label)}</div><div class="afl-rtime">${it.time}</div></div></div>`;
  });
  const totalH=Math.round(Math.max(_aflY(E0)+10,prevBottom));
  // 현재 시각 선(범위 안일 때) + 그 아래 흐리게
  let nowHtml='';
  if(nowMin>=S0&&nowMin<=E0){
    const ny=Math.round(_aflY(nowMin));
    nowHtml=`<div class="afl-future" style="top:${ny}px;"></div><div class="afl-now-line" style="top:${ny}px;"></div><div class="afl-now-pt" style="top:${ny+1}px;"></div>`;
  }
  const card=document.createElement('div');
  card.className='afl-flow';card.id='afternoon-flow-card';
  card.innerHTML=`<div class="afl-track" style="height:${totalH}px;">${grid}${bands}${pills}<div class="afl-right">${right}</div>${nowHtml}</div>`;
  return card;
}
// ── 하단 빠른입력 독 — 식사 체크 / 메모 / 리듬 추가 / 남은 할 일 / Claude ──
function makeAfternoonDock(){
  const nav=document.createElement('nav');
  nav.className='afl-dock';nav.setAttribute('aria-label','빠른 기록');
  nav.innerHTML=`<button onclick="quickMealCheck()" aria-label="식사 체크"><i class="ti ti-tools-kitchen-2" aria-hidden="true"></i><span>식사</span></button>
    <button onclick="openNewMemoFromHome()" aria-label="메모"><i class="ti ti-pencil" aria-hidden="true"></i><span>메모</span></button>
    <button class="afl-dock-plus" onclick="openTodayRhythmSheet()" aria-label="리듬 기록 추가"><i class="ti ti-plus" aria-hidden="true"></i></button>
    <button onclick="openAfternoonTodoSheet()" aria-label="남은 할 일"><i class="ti ti-checklist" aria-hidden="true"></i><span>할 일</span></button>
    <a href="https://claude.ai/new" target="_blank" rel="noopener" aria-label="Claude 열기"><i class="ti ti-message-chatbot" aria-hidden="true"></i><span>Claude</span></a>`;
  return nav;
}
// 식사 — 지금 시각에 가장 가까운 끼니(아침~10:30, 점심~14:30, 간식~17:00, 이후 저녁)를 정하고, 이미 시간이 체크된 끼니면 다음 미체크 끼니로. 토스트로 확인 후 시간만 체크(메뉴명은 건드리지 않음).
let _quickMealKey=null,_quickMealTimer=null;
function _aflPickMealKey(dk){
  const m=getMeals(dk);
  const n=new Date();const t=n.getHours()*60+n.getMinutes();
  const order=['breakfast','lunch','snack','dinner'];
  let base=t<630?0:t<870?1:t<1020?2:3;
  for(let i=0;i<order.length;i++){
    const k=order[(base+i)%order.length];
    if(!m[k+'_time'])return k; // 시간 체크 여부만 기준 — 메뉴명만 미리 적어둔(예정) 끼니도 체크 대상
  }
  return null;
}
function quickMealCheck(){
  const dk=dateKey(getLogicalDate());
  const k=_aflPickMealKey(dk);
  if(!k){showToast('오늘 식사 시간을 모두 체크했어요');return;}
  _quickMealKey=k;
  const t=document.getElementById('meal-quick-toast');
  if(!t)return;
  const menu=(getMeals(dk)[k]||'').trim();
  document.getElementById('meal-quick-msg').textContent=MEAL_LABELS[k]+(menu?'('+menu+')':'')+' 식사를 지금 시각으로 체크할까요?';
  clearTimeout(_quickMealTimer);
  t.classList.add('on');
  _quickMealTimer=setTimeout(()=>{t.classList.remove('on');_quickMealKey=null;},5000);
}
function confirmQuickMeal(){
  const k=_quickMealKey;
  clearTimeout(_quickMealTimer);
  const t=document.getElementById('meal-quick-toast');if(t)t.classList.remove('on');
  _quickMealKey=null;
  if(!k)return;
  recordMealTime(dateKey(getLogicalDate()),k);
  showToast(MEAL_LABELS[k]+' 식사를 체크했어요');
  refreshAfternoonHome();
}
// 메모 — 빈 메모를 저장하지 않고, 기존 메모 수정창을 "새 메모" 모드(editIdx=-1)로 연다. 확인할 때만 저장.
function openNewMemoFromHome(){
  const dk=dateKey(getLogicalDate());
  const n=new Date();
  const modal=document.getElementById('memo-edit-modal');
  document.getElementById('memo-edit-inp').value='';
  document.getElementById('memo-edit-time-inp').value=pad(n.getHours())+':'+pad(n.getMinutes());
  modal.dataset.editIdx='-1';
  modal.dataset.newDk=dk;
  if(_memoEditPendingPhoto&&_memoEditPendingPhoto.localUrl)URL.revokeObjectURL(_memoEditPendingPhoto.localUrl);
  _memoEditPendingPhoto=null;_memoEditRemovePhoto=false;_memoEditCurrentPhotoUrl=null;
  renderMemoEditPhotoPreview(null);
  openModal('memo-edit-modal');setTimeout(()=>document.getElementById('memo-edit-inp').focus(),100);
}
// 남은 할 일 시트 — 오늘 미완료 할 일(일정 제외)을 목록으로 보여주고, 누르면 기존 완료 처리(toggleTodoAt)로 체크.
function _aflTodoRowsHtml(dk){
  const rows=[];
  getTodos(dk).forEach((t,i)=>{if(!t.isEvent&&!t.done)rows.push(`<div class="afl-todo-row" onclick="checkAfternoonTodo(${i},'${escapeAttr(t.cid||'')}')"><span class="afl-todo-ck"></span><span class="afl-todo-text">${escapeHtml(t.text||'')}</span>${_todoLinkHtml(t.link)}</div>`);});
  return rows.length?rows.join(''):'<div class="afl-todo-empty">남은 할 일이 없어요</div>';
}
function openAfternoonTodoSheet(){
  const dk=dateKey(getLogicalDate());
  openHomeDetailSheet('남은 할 일',function(){
    const wrap=document.createElement('div');
    wrap.id='afl-todo-sheet-list';
    wrap.innerHTML=_aflTodoRowsHtml(dk);
    return wrap;
  });
}
function checkAfternoonTodo(i,cid){
  const dk=dateKey(getLogicalDate());
  toggleTodoAt(dk,i,cid); // 인덱스가 밀렸어도 cid로 다시 찾음(findTodoSafe)
  const w=document.getElementById('afl-todo-sheet-list');
  if(w)w.innerHTML=_aflTodoRowsHtml(dk);
  refreshAfternoonHome();
}
// ══════════════════════════════════════════════════════════
// ██ 저녁 홈 — 리포트 배너 / 오늘의 꽃 / 오늘 저녁엔 / (습관·리듬은 공용 카드) ██
// ══════════════════════════════════════════════════════════
function _reportBannerEl(icon,title,sub,onClick){
  const b=document.createElement('div');b.className='ev-report';
  b.innerHTML=`<span class="ev-report-ico"><i class="ti ${icon}" aria-hidden="true"></i></span>
    <span class="ev-report-txt"><span class="ev-report-title">${title}</span><span class="ev-report-sub">${sub}</span></span>
    <i class="ti ti-chevron-right ev-report-arrow" aria-hidden="true"></i>`;
  b.addEventListener('click',onClick);
  return b;
}
// 일요일 22시 이후엔 주간 리뷰 배너를 인사카드 바로 아래에 띄움(그 외엔 null).
// 저녁 홈 22시 이후(night_2)와 새벽 홈(0~4시, dawn)에서 그려짐. getLogicalDate()는 새벽 4시 컷이라 논리적 요일 판정에 사용(물리적 getDay() 대신).
function makeEveningReportBanner(){
  const slot=getHomeTimeSlot();
  if(slot!=='night_2'&&slot!=='dawn')return null; // 자정~새벽 4시도 논리적으로는 전날 밤이라 계속 띄움(2026-12-28: 자정 넘어 들어오니 배너가 사라져 볼 곳이 없었음)
  if(getLogicalDate().getDay()!==0)return null;
  return _reportBannerEl('ti-sparkles','주간 리뷰','지난 한주간의 나는 어땠을까요?',openWeeklyReviewSheet);
}
// 지난달 월간 리포트 배너 — 매월 1일 하루만(0시~다음 날 새벽 4시), 리포트 요약(claude_monthly_)이 서버에 저장된 뒤부터 시간대와 상관없이 홈 맨 위에.
// 말일 밤에 띄우던 '이번 달 누계 보기'를 대신함(2027-01-01). 아직 없으면 홈을 다시 그릴 때 3분 간격으로만 다시 확인.
let _monthBannerTryAt=0;
function makeMonthlyReportBanner(){
  const now=new Date(),ld=getLogicalDate();
  const first=now.getDate()===1?now:(ld.getDate()===1?ld:null);
  if(!first)return null;
  const d=new Date(first.getFullYear(),first.getMonth()-1,1),y=d.getFullYear(),mo=d.getMonth(),mk=monthKey(d);
  const got=S.get('claude_monthly_'+mk);
  if(!got||typeof got!=='object'){
    if(Date.now()>=_monthBannerTryAt&&navigator.onLine){
      _monthBannerTryAt=Date.now()+3*60*1000;
      _getClaudeMonthly(mk).then(r=>{if(r)refreshHomeIfOpen();}).catch(()=>{});
    }
    return null;
  }
  return _reportBannerEl('ti-leaf',`${mo+1}월 리포트`,'한 달 동안의 기록을 모아봤어요',()=>openMonthlyReportSheet(y,mo));
}
// 수면 꽃잎 채움 정도 — 수면 점수(앱의 5단계 구간)를 따름. 점수가 없으면 기록 여부로 가득/비움.
function _evSleepFrac(sl,sd){
  if(sl&&sl.score!=null){
    const sc=sl.score;
    return sc<=50?0.25:sc<=65?0.45:sc<=78?0.65:sc<=89?0.85:1;
  }
  return sd!=null?1:0;
}
// 꽃잎 6장의 오늘 상태 — frac(0~1), 범례 값(val)
function getEveningPetals(dk){
  const sl=getSleep(dk),sd=sleepDurMin(sl);
  const meals=getMeals(dk);
  const mealCnt=['breakfast','lunch','dinner'].filter(k=>meals[k]||meals[k+'_time']).length;
  const blocks=getRhythmBlocks(dk);
  const sumMin=list=>list.reduce((a,b)=>a+_blockDurMin(b),0);
  const exBlocks=blocks.filter(b=>b.cat==='exercise');
  const rdBlocks=blocks.filter(b=>b.cat==='enjoy'&&parseEnjoyBlockText(b.text).cat==='book');
  const exMin=sumMin(exBlocks),rdMin=sumMin(rdBlocks);
  const habits=getActiveHabits();
  const ld=getLogicalDate(),checks=getHabitChecks(weekKey(ld)),dow=monIdx(ld);
  const habitDone=habits.filter(h=>checks[h.id+'-'+dow]).length;
  const memoCnt=getMemos(dk).length;
  return [
    {label:'수면',pal:'sky',frac:_evSleepFrac(sl,sd),val:sd!=null?Math.floor(sd/60)+'h '+(sd%60)+'m':'—'},
    {label:'식사',pal:'orange',frac:mealCnt/3,val:mealCnt+' / 3'},
    {label:'운동',pal:'mint',frac:exBlocks.length?1:0,val:exBlocks.length?(exMin?exMin+'분':'진행 중'):'—'},
    {label:'독서',pal:'lime',frac:rdBlocks.length?1:0,val:rdBlocks.length?(rdMin?rdMin+'분':'진행 중'):'—'},
    {label:'습관',pal:'pink',frac:habits.length?habitDone/habits.length:0,val:habits.length?habitDone+' / '+habits.length:'—'},
    {label:'기록',pal:'lavender',frac:memoCnt?1:0,val:memoCnt?'메모 '+memoCnt+'개':'—'}
  ];
}
// 꽃 가운데 표정 — 채운 정도(6장 평균)에 따라. 낮은 구간도 화난/슬픈 얼굴 없이 무표정까지만.
function _evMoodIcon(ratio){
  if(ratio<0.30)return 'ti-mood-empty';
  if(ratio<0.60)return 'ti-mood-smile';
  if(ratio<0.85)return 'ti-mood-smile-beam';
  return 'ti-mood-happy';
}
// 꽃잎 한 장 — 길쭉한 타원(위쪽 방향, 아래쪽은 가운데 원 아래로 겹침). 6장 모두 같은 길이·너비·간격(60°)으로 같은 모양을 돌려서 씀.
const EV_PETAL_PATH='M120 29A24 47 0 0 1 120 123A24 47 0 0 1 120 29Z';
// 오늘의 꽃 — 왼쪽 꽃, 오른쪽 6개 기록 현황(반반)
function makeEveningFlowerCard(){
  const dk=dateKey(getLogicalDate());
  const petals=getEveningPetals(dk);
  const ratio=petals.reduce((a,p)=>a+p.frac,0)/petals.length;
  const petalSvg=petals.map((p,i)=>{
    const base=`d="${EV_PETAL_PATH}" transform="rotate(${i*60} 120 120)" stroke-linejoin="round"`;
    if(p.frac<=0)return `<path ${base} fill="none" stroke="var(--pal-${p.pal}-border)" stroke-width="1.5" stroke-dasharray="5 4"></path>`;
    const a=p.frac>=1?0.9:0.25+0.6*p.frac;
    return `<path ${base} fill="rgba(var(--pal-${p.pal}-rgb),${a.toFixed(2)})" stroke="var(--pal-${p.pal}-border)" stroke-width="1.5"></path>`;
  }).join('');
  const legend=petals.map(p=>{
    const dot=p.frac<=0
      ?`border:1px dashed var(--pal-${p.pal}-border);`
      :`background:rgba(var(--pal-${p.pal}-rgb),${(p.frac>=1?0.95:0.30+0.5*p.frac).toFixed(2)});border:1px solid var(--pal-${p.pal}-border);`;
    return `<div class="ev-leg"><span class="ev-leg-dot" style="${dot}"></span><span class="ev-leg-name">${p.label}</span><span class="ev-leg-val">${p.val}</span></div>`;
  }).join('');
  const wrap=document.createElement('div');wrap.id='evening-flower-card';
  wrap.appendChild(makeLabel('오늘의 꽃'));
  const card=document.createElement('div');card.className='ev-flower';
  card.innerHTML=`<div class="ev-flower-art">
      <svg width="150" height="150" viewBox="20 20 200 200" role="img" aria-label="오늘의 꽃: ${petals.map(p=>p.label+' '+p.val).join(', ')}">${petalSvg}<circle cx="120" cy="120" r="22" fill="var(--card)" stroke="var(--card-b)" stroke-width="1.5"></circle></svg>
      <i class="ti ${_evMoodIcon(ratio)} ev-flower-mood" aria-hidden="true"></i>
    </div>
    <div class="ev-legend">${legend}</div>`;
  wrap.appendChild(card);
  return wrap;
}
// "오늘 저녁엔" 진행중 콘텐츠 한 줄 배너 — 정사각 액자(포스터, 없으면 종류 아이콘) + 종류/제목/진행바 + 알약 버튼
function _evContentRow(o){
  const el=document.createElement('div');el.className='ev-crow';
  el.innerHTML=`<div class="ev-cframe" style="background:linear-gradient(140deg,rgba(var(--pal-${o.pal1}-rgb),0.95),rgba(var(--pal-${o.pal2}-rgb),0.85));">${o.poster?'<img alt="" loading="lazy">':`<i class="ti ${o.icon}" aria-hidden="true"></i>`}</div>
    <div class="ev-cmid">
      <div class="ev-ckick">${escapeHtml(o.kicker)}</div>
      <div class="ev-ctitle">${escapeHtml(o.title)}</div>
      ${o.pct!=null?`<div class="ev-cbar"><div style="width:${o.pct}%;background:rgba(var(--pal-${o.btnPal}-rgb),0.95);"></div></div>`:''}
    </div>
    ${o.live
      ?`<button class="ev-cbtn ev-cbtn-live${o.liveKind==='read'?' ev-cbtn-live-read':''}"><i class="ti ti-player-play-filled" aria-hidden="true"></i>${o.btn}</button>`
      :`<button class="ev-cbtn" style="background:rgba(var(--pal-${o.btnPal}-rgb),0.32);border-color:var(--pal-${o.btnPal}-border);color:var(--pal-${o.btnPal}-text);">${o.btn}</button>`}`;
  if(o.poster)el.querySelector('.ev-cframe img').src=o.poster;
  el.querySelector('.ev-cbtn').addEventListener('click',o.onclick);
  return el;
}
// 시청 시작/종료/복원 때 홈 저녁 배너 줄만 제자리 교체(홈이 저녁 상태로 떠 있을 때만 존재)
function _refreshEveningContentRow(){
  const old=document.getElementById('evening-content-row');
  if(old)old.replaceWith(makeEveningContentRow());
}
// 음악을 제외한 진행중 콘텐츠(독서·드라마/영화)를 한 줄씩 쌓아서 보여줌
function makeEveningContentRow(){
  const wrap=document.createElement('div');wrap.id='evening-content-row';
  wrap.appendChild(makeLabel('오늘 저녁엔'));
  const list=document.createElement('div');list.className='ev-clist';
  const readingBooks=getBooks().filter(b=>b.status==='reading');
  const book=(_swRunning&&_swBookCid&&readingBooks.find(b=>b.cid===_swBookCid))||readingBooks[0];
  const bookLive=!!(book&&_swRunning&&_swBookCid===book.cid);
  list.appendChild(book
    ?_evContentRow({poster:book.poster,icon:'ti-book',pal1:'sky',pal2:'lavender',kicker:'독서'+(book.author?' · '+book.author:''),title:book.title,pct:getBookProgressPct(book),btn:bookLive?'독서 중':'이어 읽기',live:bookLive,liveKind:'read',btnPal:'sky',onclick:()=>openContentHub()})
    :_evContentRow({icon:'ti-book',pal1:'sky',pal2:'lavender',kicker:'독서',title:'새 책 찾기',btn:'책 고르기',btnPal:'sky',onclick:()=>openContentHub()}));
  // 시청 스톱워치가 돌고 있으면 그 작품을 이 줄에 올리고(여러 편이어도), 버튼은 '시청 중' 라이브 표시로 바꿈
  const ongoingW=_getOngoingWatchingWithCid();
  const watching=(_cswRunning&&_cswCid&&ongoingW.find(c=>c.cid===_cswCid))||ongoingW[0];
  if(watching){
    const isDrama=watching.cat==='drama';
    const isLive=!!(_cswRunning&&_cswCid&&_cswCid===watching.cid);
    const pct=watching.totalUnit?Math.round(Math.min(watching.currentUnit||0,watching.totalUnit)/watching.totalUnit*100):null;
    list.appendChild(_evContentRow({poster:watching.poster,icon:isDrama?'ti-device-tv':'ti-movie',pal1:'pink',pal2:'yellow',
      kicker:(isDrama?'드라마':'영화')+(watching.totalUnit?' · 총 '+watching.totalUnit+(isDrama?'화':'분'):''),title:watching.title,pct:pct,btn:isLive?'시청 중':'이어 보기',live:isLive,btnPal:'pink',onclick:()=>openContentHub()}));
  }
  wrap.appendChild(list);
  return wrap;
}
// book의 실제 진행률(%) — unitLabel이 'percent'면 book.percent를 그대로, 'pages'면 pages/totalPages로 직접 계산.
// book.percent는 퍼센트 단위로 기록 중인 책만 채워지는 필드라, 페이지 단위 책에 그대로 쓰면 항상 0%로 보이는 문제가 있었음.
function getBookProgressPct(book){
  if(!book)return 0;
  if(book.unit==='pages')return book.totalPages?Math.max(0,Math.min(100,Math.round(book.pages/book.totalPages*100))):0;
  return book.percent||0;
}
// 날짜별 AI 캐시 자동 정리 (누적 방지)
(function(){
  try{
    const today=dateKey(getLogicalDate());
    // weekly_summary_<일요일>는 예전 주간 요약 캐시 — 11/22 이후 새로 만들지 않고, 주간 리뷰 '지난 형식 요약 보기'를 열 때만 기기에 다시 받아 둠. 14일 지난 것은 정리
    const todayMs=new Date(today).getTime();
    Object.keys(localStorage).forEach(k=>{
      if(!k.startsWith('weekly_summary_'))return;
      const dk=k.replace('weekly_summary_','');
      const dkMs=new Date(dk).getTime();
      if(isNaN(dkMs))return; // 키 형식이 예상과 다르면 건드리지 않음(안전)
      if((todayMs-dkMs)/86400000>14)localStorage.removeItem(k);
    });
    // challenge_review_는 주 단위 캐시(key: challenge_review_week:YYYY-MM-DD) — 마찬가지로 14일 지난 것만 정리
    Object.keys(localStorage).forEach(k=>{
      if(!k.startsWith('challenge_review_'))return;
      const dk=k.replace('challenge_review_week:','');
      const dkMs=new Date(dk).getTime();
      if(isNaN(dkMs))return;
      if((todayMs-dkMs)/86400000>14)localStorage.removeItem(k);
    });
    // oneline_drafts_<날짜>는 그날 저녁에만 쓰는 하루한줄 초안 — 기기에선 3일 지난 것 정리(서버 ai_cache엔 남음)
    Object.keys(localStorage).forEach(k=>{
      if(!k.startsWith('oneline_drafts_'))return;
      const dkMs=new Date(k.replace('oneline_drafts_','')).getTime();
      if(isNaN(dkMs))return;
      if((todayMs-dkMs)/86400000>3)localStorage.removeItem(k);
    });
  }catch(e){}
})();
// 쓰지 않게 된 옛 기기 저장 값 정리(2026-12-07 점검) — 기능을 바꾸거나 지울 때 정리 코드 없이 기기에 남은 것들.
// 앱을 열 때마다 훑지만 대상이 없으면 아무 일도 안 함. 두 기기에서 한 번씩 돈 뒤(2027-01 이후) 이 블록째 지워도 됨.
(function(){
  const OLD_KEYS=['wl_body_goal','mprompt_last_kind','greeting_cleanup_last','iitabi_trips','_recur_cleanup_v1_done','_recur_cleanup_v2_done',
    'contents_cid_migrated_months','data_recovery_last_used','habits_delpending_list','wishlist:meal',GPEND_PREFIX+'wishlist:meal'];
  // 날짜가 붙은 옛 키 — 모닝플로우·아침루틴(11/9 교체), 독서 로그(9/11 진행률 로그로 통합), 반복 완료·예외(9/7), 하루한줄 대기(11/26 gpend로 통일)
  const OLD_PREFIXES=['mflow:','mflow_pending:','mroutine:','rdlog:','rdlog_pending:','recur_done:','recur_exc:','oneline_pending:'];
  try{
    Object.keys(localStorage).forEach(k=>{
      if(OLD_KEYS.includes(k)||OLD_PREFIXES.some(p=>k.startsWith(p)))localStorage.removeItem(k);
    });
  }catch(e){}
})();
// 오늘(dk) 하루의 투두/습관/아침루틴 완료 시각을 {type,min,label} 배열로 반환.
// 시각 정보 없는 항목(과거 completedAt/hcTime 미기록)은 자연히 제외됨.
// 조각별 완료 시각(strikeTimes)이 있으면 조각마다 점을 찍고, 없으면 기존처럼 항목 전체 completedAt 기준 점 1개.
// 논리적 하루(새벽 4시까지 전날 귀속) 기준 보정: 00:00~03:59 사이 실제 시계 시각은
// 활동 분포 타임라인에서 24:00~27:59로 표시되어야 전날 마지막 구간(24시 옆)에 붙어 보임.
function _paceAdjustMin(min){return toDawnAdjustedMin(min,PACE_DOT_RANGE_START);}
// 하루(dk)의 "시각이 찍힌" 활동 — 시간 지정 일정 / 완료한 할 일(조각 완료 포함) / 체크 시각이 기록된 습관.
// 반환: [{type:'event'|'todo'|'habit', min:실제 시계 분, time:'HH:MM', label}] (정렬 안 함).
// 새벽 활동 분포(_paceDayEvents)와 오후 '오늘의 흐름' 오른쪽 컬럼(_aflRightItems)이 공용으로 쓴다.
function _dayDoneEvents(dk){
  const out=[];
  const add=(type,min,label)=>out.push({type,min,time:minToHHMM(min),label});
  getTodos(dk).forEach(t=>{
    if(t.isEvent){
      // 일정은 완료 개념이 없어 eventTime(지정 시각)이 좌표. 시간 미지정 일정은 제외.
      const min=toMin(t.eventTime);
      if(min==null)return;
      add('event',min,parseTodoTextParts(t.text).parts[0]||t.text||'');
      return;
    }
    const {prefix,parts,hasPrefix}=parseTodoTextParts(t.text);
    const withPrefix=txt=>hasPrefix&&prefix?prefix+' · '+txt:txt;
    const timed=Object.entries(t.strikeTimes||{}).filter(([,v])=>typeof v==='number');
    if(timed.length){
      // 조각 일부만 완료된 상태(항목 전체는 아직 done:false)여도 완료된 조각은 기록됨
      timed.forEach(([idx,ms])=>{
        const d=new Date(ms);
        add('todo',d.getHours()*60+d.getMinutes(),withPrefix(parts[parseInt(idx,10)]||t.text||''));
      });
    }else if(t.done&&t.completedAt){
      const d=new Date(t.completedAt);
      // 시간표(HH:MM 접두어) 형식 투두는 괄호( ) 안 부가설명을 빼고 표기
      const sm=(t.scheduleOrigText||t.text||'').match(SCHEDULE_TIME_RE);
      const label=sm?stripScheduleParens(withPrefix(sm[3])):withPrefix(parts.join(' / ')||t.text||'');
      add('todo',d.getHours()*60+d.getMinutes(),label);
    }
  });
  const d0=parseDk(dk);
  const wk=weekKey(d0),dow=monIdx(d0);
  const checks=getHabitChecks(wk),times=getHabitCheckTimes(wk);
  getHabits().forEach(h=>{
    const key=h.id+'-'+dow;
    const min=checks[key]?toMin(times[key]):null;
    if(min!=null)add('habit',min,h.name);
  });
  return out;
}
function _paceDayEvents(dk){
  return _dayDoneEvents(dk).map(e=>({type:e.type,min:_paceAdjustMin(e.min),label:e.label}));
}
// 오늘 하루 활동 시각 분포 — 이벤트 수집→좌표변환→겹침 그룹핑까지의 공통 계산.
// 새벽 "오늘의 한 페이지"의 활동 분포(_dwDistHtml)가 이 결과를 사용한다.
function _paceDotGroups(dk,rangeStart,rangeEnd){
  const rangeLen=rangeEnd-rangeStart;
  const events=_paceDayEvents(dk)
    .filter(ev=>ev.min>=rangeStart)
    .map(ev=>({...ev,xPct:Math.min(100,(ev.min-rangeStart)/rangeLen*100)}))
    .sort((a,b)=>a.xPct-b.xPct);
  if(!events.length)return null;
  const MIN_GAP_PCT=2.0;
  const groups=[];
  events.forEach(ev=>{
    const last=groups[groups.length-1];
    if(last&&ev.xPct-last.centerX<MIN_GAP_PCT){
      last.items.push(ev);
      last.centerX=last.items.reduce((s,it)=>s+it.xPct,0)/last.items.length;
    }else{
      groups.push({centerX:ev.xPct,items:[ev]});
    }
  });
  return {groups,MIN_GAP_PCT,rangeLen};
}
// 시간 눈금 HTML 생성 공통화 — lineClass/labelClass만 낮/새벽 스타일에 맞춰 다르게 넘김.
function _paceHourMarksHtml(rangeStart,rangeEnd,lineClass,labelClass){
  let hourMarks='';
  for(let h=rangeStart/60;h<=rangeEnd/60;h+=6){
    const x=(h*60-rangeStart)/(rangeEnd-rangeStart)*100;
    hourMarks+=`<div class="${lineClass}" style="left:${x}%;"></div><div class="${labelClass}" style="left:${x}%;">${h}시</div>`;
  }
  return hourMarks;
}
const PACE_DOT_RANGE_START=6*60; // 06:00
const PACE_DOT_RANGE_END=24*60; // 24:00

// ══════════════════════════════════════════════════════════
// ██ 새벽 홈 — 오늘의 한 페이지 (활동 분포 / 하루의 모양 / 리듬 / 콘텐츠 / 오늘의 문장) ██
// ══════════════════════════════════════════════════════════
// 마무리 문구 — 같은 시(hour) 안에서는 고정, 시간이 지나면 다른 문구로 돌려씀
const DAWN_CLOSING_LINES=[
  '오늘은 이만 불을 꺼도 좋은 시간이에요.',
  '오늘 하루도 수고했어요. 이제 푹 쉬어요.',
  '남은 건 내일의 나에게 맡겨도 괜찮아요.',
  '이만 눈을 감고 하루를 내려놓아요.',
  '오늘의 페이지는 여기까지예요. 잘 자요.'
];
const DAWN_DOT_COLORS=['var(--pal-orange-border)','var(--pal-pink-border)','var(--pal-mint-border)'];
// 새벽 총평(API) 프롬프트에 넣는 그날의 수치 재료 — 수면 점수/기상 시각 차이/식사/습관. 문장은 API가 쓴다.
function _dawnRecapFacts(dk){
  const sl=getSleep(dk)||{},out=[];
  if(sl.score!=null)out.push('수면 점수 '+sl.score+'점');
  const sd=sleepDurMin(sl);
  if(sd!=null)out.push('수면 시간 '+fmtDur(sd));
  if(sl.wake){
    const w=_dawnTimeToMin(sl.wake),avg=getAvgSleepWindow(7);
    if(w!=null&&avg){
      const diff=w-avg.wakeMin;
      if(Math.abs(diff)>=20&&Math.abs(diff)<600)out.push('기상 시각이 평소보다 '+fmtDur(Math.abs(diff))+(diff>0?' 늦었음':' 빨랐음'));
    }
  }
  const meals=getMeals(dk),mealCnt=['breakfast','lunch','dinner'].filter(k=>meals[k]||meals[k+'_time']).length;
  out.push('식사 기록 '+mealCnt+'/3끼');
  const habits=getActiveHabits(),ld=parseDk(dk),checks=getHabitChecks(weekKey(ld)),dow=monIdx(ld);
  if(habits.length)out.push('습관 '+habits.filter(h=>checks[h.id+'-'+dow]).length+'/'+habits.length+'개 체크');
  return out.join(' · ');
}
// 오늘 활동 분포 — 06~24시 활동(완료한 할 일·습관 체크·시간 있는 일정)을 점으로. 점 중심은 기준선(BASE_Y)에 맞춤.
function _dwDistHtml(dk){
  const TRACK_H=36,BASE_Y=14;
  const g=_paceDotGroups(dk,PACE_DOT_RANGE_START,PACE_DOT_RANGE_END);
  if(!g)return '';
  let dots='',i=0;
  g.groups.forEach(gr=>{
    const n=gr.items.length;
    gr.items.forEach((ev,idx)=>{
      const x=Math.min(100,Math.max(0,gr.centerX+(idx-(n-1)/2)*g.MIN_GAP_PCT));
      const c=DAWN_DOT_COLORS[i%DAWN_DOT_COLORS.length];
      dots+=`<div class="dw-dot" style="left:${x}%;top:${BASE_Y}px;background:${c};color:${c};animation-delay:${((i*0.45)%2.6).toFixed(2)}s;" title="${escapeHtml(ev.label)}"></div>`;
      i++;
    });
  });
  const marks=_paceHourMarksHtml(PACE_DOT_RANGE_START,PACE_DOT_RANGE_END,'dw-hl','dw-hlab');
  return `<div class="dw-sec"><div class="dw-label"><i class="ti ti-sparkles" aria-hidden="true"></i> 오늘 활동 분포</div>
    <div class="dw-track" style="height:${TRACK_H}px;"><div class="dw-base" style="top:${BASE_Y}px;"></div>${marks}${dots}</div></div>`;
}
// 오늘의 문장 — 수집한 문장 중 날짜 시드로 하루 한 개(같은 날엔 같은 문장). 책갈피 쪽지 모양.
function _dwQuoteHtml(dk){
  const quotes=getQuotes().filter(q=>q.text&&q.text.trim());
  if(!quotes.length)return '';
  const fixedCid=_dwFix(dk,'quote',()=>quotes[dateSeedIndex(dk,quotes.length)].cid);
  const q=quotes.find(x=>x.cid===fixedCid)||quotes[dateSeedIndex(dk,quotes.length)];
  const book=getBooks().find(b=>b.cid===q.bookCid);
  const src=book?`<div class="dw-quote-src"><i class="ti ti-book" aria-hidden="true"></i>${escapeHtml(book.title)}${book.author?'<span>·</span>'+escapeHtml(book.author):''}</div>`:'';
  return `<div class="dw-sec"><div class="dw-label dw-label-row"><span><i class="ti ti-quote" aria-hidden="true"></i> 오늘의 문장</span>
      <span class="dw-share" onclick="shareQuoteCard('${q.cid}')" title="공유 이미지"><i class="ti ti-share-2" aria-hidden="true"></i></span></div>
    <div class="dw-quote" onclick="openContentHub();chTab('quote')"><span class="dw-quote-ribbon"></span><div class="dw-quote-text">${escapeHtml(q.text)}</div>${src}</div></div>`;
}
// 한 번 만든 문구는 그날 안에서 고정(하루의 모양·마무리 문구·오늘의 문장). 홈을 여러 번 열어도 바뀌지 않게 기기 저장소에 보관, 날이 바뀌면 새로 만든다.
const DW_FIX_KEY='iikoto_dw_fix';
function _dwFix(dk,field,make){
  let st=null;
  try{st=JSON.parse(localStorage.getItem(DW_FIX_KEY)||'null');}catch(e){}
  if(!st||st.dk!==dk)st={dk};
  if(st[field]!=null)return st[field];
  const v=make();
  if(v){st[field]=v;try{localStorage.setItem(DW_FIX_KEY,JSON.stringify(st));}catch(e){}}
  return v;
}
// 기기 간 동기화 — ai_cache 테이블(key: dawnpage_날짜)에 올려 다른 기기도 같은 문구를 보게 한다. 서버 값이 있으면 서버 우선.
const _dwSynced={};
async function _dwSyncServer(dk){
  if(_dwSynced[dk])return;_dwSynced[dk]=1;
  const key='dawnpage_'+dk;
  let st=null;try{st=JSON.parse(localStorage.getItem(DW_FIX_KEY)||'null');}catch(e){}
  const server=await aiCacheGet(key);
  if(server){
    let sv=null;try{sv=JSON.parse(server);}catch(e){}
    if(sv){
      try{localStorage.setItem(DW_FIX_KEY,JSON.stringify({dk,closing:sv.closing,quote:sv.quote}));}catch(e){}
      const old=document.getElementById('dawn-page');
      if(old&&(!st||st.dk!==dk||st.closing!==sv.closing||st.quote!==sv.quote))old.replaceWith(makeDawnPage());
      return;
    }
  }
  if(st&&st.dk===dk&&st.closing)aiCacheSet(key,JSON.stringify({closing:st.closing||null,quote:st.quote||null}));
}
function makeDawnPage(){
  const wrap=document.createElement('div');wrap.id='dawn-page';
  const ld=getLogicalDate(),dk=dateKey(ld);
  const rblocks=getRhythmBlocks(dk);
  // 리듬 시간분포(카테고리별 분 합산) — 수면은 제외
  const durByCat={};let totalDur=0;
  rblocks.forEach(b=>{const d=_blockDurMin(b);if(d>0&&RHYTHM_CATS[b.cat]){durByCat[b.cat]=(durByCat[b.cat]||0)+d;totalDur+=d;}});
  const sumTxt=(_greetingFromCache(_greetingCacheKey('dawn'))||{}).text||'';
  let html=`<div class="dw-mast"><div class="dw-mast-l"><span class="dw-day">${ld.getDate()}</span>
      <div class="dw-mast-t"><div class="dw-month">${ld.getMonth()+1}월 · ${DAYS[ld.getDay()]}요일</div><div class="dw-sub">${ld.getFullYear()}년 · 오늘의 한 페이지</div></div></div>
      <div class="dw-mast-r"><span id="dw-time">${_homeClockText()}</span><span id="dw-weather">${_homeWeatherCache?_homeWeatherCache.icon+' '+_homeWeatherCache.temp+'°':''}</span></div></div><div class="dw-rule"></div>`;
  // 총평 — 인사카드 + 하루의 모양을 합친 자리. 헤드라인은 고정 후보, 본문은 새벽 인사말(API)이 채운다.
  html+=`<div class="dw-sec dw-sum"><div class="dw-label"><i class="ti ti-sparkles" aria-hidden="true"></i> 오늘의 총평</div><h2 class="dw-head">${escapeHtml(_homeGreetingTitle('dawn',false))}</h2><p class="dw-sum-t" id="dw-summary">${escapeHtml(sumTxt||'잠깐만요...')}</p></div>`;
  html+=_dwDistHtml(dk);
  const oneLine=getDailyOneLine(dk).trim();
  if(oneLine)html+=`<div class="dw-sec"><div class="dw-label">하루를 마무리하며</div><p class="dw-oneline">${escapeHtml(oneLine)}</p></div>`;
  if(totalDur>0){
    html+=`<div class="dw-sec"><div class="dw-label"><i class="ti ti-rainbow" aria-hidden="true"></i> 오늘의 리듬</div><div class="recap-rhythm-bar-chart">`;
    Object.keys(RHYTHM_CATS).forEach(k=>{
      if(!durByCat[k])return;
      html+=`<div class="recap-rhythm-bar-seg" style="width:${durByCat[k]/totalDur*100}%;background:${getRhythmColor(k)};"><i class="ti ${RHYTHM_CATS[k].icon}"></i></div>`;
    });
    html+=`</div><div class="recap-rhythm-chip-legend">`;
    Object.keys(RHYTHM_CATS).forEach(k=>{
      if(!durByCat[k])return;
      html+=`<span><span class="dot" style="background:${getRhythmColor(k)};"></span>${RHYTHM_CATS[k].label} ${Math.floor(durByCat[k]/60)}h${durByCat[k]%60?' '+(durByCat[k]%60)+'m':''}</span>`;
    });
    html+=`</div></div>`;
  }
  // 오늘 본 콘텐츠 — 감상 블록 중 텍스트가 있는 것. "분류 - 제목" 형식이면 분할, 같은 작품은 시간 합산
  const merged=new Map();
  rblocks.filter(b=>b.cat==='enjoy'&&b.text).forEach(b=>{
    const {cat,label,title}=parseEnjoyBlockText(b.text),key=label+'|'+title;
    const cur=merged.get(key)||{cat,label,title,dur:0};
    cur.dur+=_blockDurMin(b);merged.set(key,cur);
  });
  if(merged.size){
    html+=`<div class="dw-sec"><div class="dw-label"><i class="ti ${RHYTHM_CATS.enjoy.icon}" aria-hidden="true"></i> 오늘 본 콘텐츠</div>`;
    merged.forEach(c=>{
      const dur=c.dur>0?(Math.floor(c.dur/60)?Math.floor(c.dur/60)+'h ':'')+(c.dur%60?c.dur%60+'m':''):'';
      const tail=[c.title,dur.trim()].filter(Boolean).join(' · ');
      html+=`<div class="recap-content-item"><span class="cdot" style="background:${c.cat?getCatDotColor(c.cat):'rgba(190,160,230,0.55)'};"></span>${escapeHtml(c.label||'감상')}<span class="ctime">${escapeHtml(tail)}</span></div>`;
    });
    html+=`</div>`;
  }
  html+=_dwQuoteHtml(dk);
  html+=`<div class="dw-closing">${_dwFix(dk,'closing',()=>DAWN_CLOSING_LINES[Math.floor(Math.random()*DAWN_CLOSING_LINES.length)])}</div>`;
  _dwSyncServer(dk);
  const art=document.createElement('article');art.className='dw-page';art.innerHTML=html;
  wrap.appendChild(art);
  return wrap;
}


// [안전화] 렌더링 시점(sorted 배열)과 클릭 처리 시점 사이에 백그라운드 동기화 등으로
// 원본 todos 배열 순서/개수가 바뀌면 인덱스 i가 엉뚱한 항목을 가리킬 수 있음.
// expectedCid가 주어졌는데 todos[i]와 cid가 다르면(동기화 등으로 인덱스가 어긋난 경우)
// cid로 실제 항목을 재탐색. { target, idx } 형태로 반환하며 못 찾으면 target은 null.
function findTodoSafe(todos,i,expectedCid){
  let target=todos[i];
  if(expectedCid&&(!target||target.cid!==expectedCid)){
    const realIdx=todos.findIndex(t=>t.cid===expectedCid);
    if(realIdx>=0){i=realIdx;target=todos[i];}
  }
  return{target,idx:i};
}
// 투두 항목을 완료 처리할 때, 조각모드(여러 파트로 구성된 텍스트)라면 아직 체크 안 된
// 나머지 조각들도 "지금 이 시각에 끝냈다"로 간주해 strikeParts/strikeTimes를 마저 채움 —
// 그래야 활동 분포에서 이미 조각 체크된 것만 찍히고 나머지가 누락되는 일이 없음.
// toggleTodo에서 호출해 완료 처리 결과가 일관되게 반영되도록 함.
function fillRemainingTodoStrikeParts(target,now){
  const{parts}=parseTodoTextParts(target.text);
  if(parts.length<=1)return;
  const st={...(target.strikeTimes||{})};
  const sp=new Set(target.strikeParts||[]);
  parts.forEach((_,idx)=>{
    if(!sp.has(idx)){sp.add(idx);st[idx]=now;}
  });
  target.strikeParts=Array.from(sp);
  target.strikeTimes=st;
}
// cid를 함께 받아 todos[i]의 cid가 다르면 cid로 정확한 항목을 재탐색해 그 항목을 토글.
function toggleTodo(i,expectedCid){toggleTodoAt(dateKey(currentDate),i,expectedCid);}
// dk를 받는 버전 — 스누즈 시트의 "완료"처럼 지금 보고 있는 날짜(currentDate)와 다른 날짜의 할일도 처리하기 위함.
function toggleTodoAt(dk,i,expectedCid){
  const todos=getTodos(dk);
  const{target}=findTodoSafe(todos,i,expectedCid);
  if(!target)return;
  target.done=!target.done;
  const now=Date.now();
  if(target.done){
    target.completedAt=now;
    fillRemainingTodoStrikeParts(target,now);
    // 시간표 형식(맨 앞 "HH:MM ")이면 텍스트 앞머리를 실제 체크 시각으로 교체 — 수기 등록 시각과 실제 완료 시각이
    // 다를 때(예: 08:00 약먹기를 09:15에 체크) 시간표에 실제 시각이 반영되도록 함. 원본은 잠깐 백업해뒀다가
    // 체크 해제 시 그대로 복원.
    const m=(target.text||'').match(SCHEDULE_TIME_RE);
    if(m){
      target.scheduleOrigText=target.text;
      const d=new Date(now);
      const hh=String(d.getHours()).padStart(2,'0'),mm=String(d.getMinutes()).padStart(2,'0');
      target.text=`${hh}:${mm} ${m[3]}`;
    }
  }else{
    target.completedAt=null;
    // 체크 해제는 "다시 하기/미루기/복사" 등 최초 상태로 되돌리려는 의도가 대부분이라, 중간에 텍스트를
    // 수기로 더 고쳤더라도 항상 최초 등록 텍스트로 복원 — 별도 되돌리기 이력을 남기지 않는 가장 단순한 규칙.
    if(target.scheduleOrigText){
      target.text=target.scheduleOrigText;
      delete target.scheduleOrigText;
    }
  }
  saveTodos(dk,todos);renderTodos();
  // 체크완료 시점의 시각이 최종 처리 시각(completedAt)이라 예상시간 기준 알림은 더 이상 필요 없음 — 정리.
  // 체크 해제 시엔 alertTime이 남아있다면 다시 예약(재사용 의도로 지운 게 아니라 되돌린 것이므로).
  if(target.done)clearTodoAlerts(target.isEvent,target.cid);
  else{
    const basisTime=alertBasisTimeFor(target);
    if(basisTime)syncAlertFor(target.isEvent?'event':'todo',target.cid,dk,basisTime,target.text);
  }
}

// 습관을 체크하면 오늘의 꽃(습관 꽃잎)도 바로 바뀌어야 하므로 저녁 홈의 꽃 카드만 새로 그려 교체.
// 카드가 화면에 없으면(다른 시간대 홈이거나 다른 화면이면) 조용히 무시.
function refreshEveningFlowerCard(){
  const old=document.getElementById('evening-flower-card');
  if(old)old.replaceWith(makeEveningFlowerCard());
}
function makeHabitMiniCheckRow(){
  const wrap=document.createElement('div');
  wrap.style.cssText='display:flex;justify-content:space-around;padding:6px 4px;margin-bottom:10px;';
  const habits=getActiveHabits();
  if(!habits.length){wrap.style.display='none';return wrap;}
  const _ld=getLogicalDate();
  const wk=weekKey(_ld),checks=getHabitChecks(wk),dow=monIdx(_ld);
  habits.forEach(h=>{
    const checked=!!checks[h.id+'-'+dow];
    const hIcon=getHabitIconFor(h);
    const rgba=getHabitColorSoft(h.color);
    const rgbaText=getHabitColorText(h.color);
    const badge=document.createElement('div');
    badge.style.cssText=`width:34px;height:34px;border-radius:50%;display:flex;align-items:center;justify-content:center;cursor:pointer;background:${checked?rgba:'rgba(var(--divider-rgb),0.15)'};`;
    badge.title=h.name;
    badge.innerHTML=hIcon
      ?`<i class="ti ${hIcon}" style="font-size:15px;color:${checked?rgbaText:'rgba(var(--divider-rgb),0.7)'};" aria-hidden="true"></i>`
      :`<span class="home-habit-dot ${checked?h.color:''}" style="width:9px;height:9px;${checked?'':'background:rgba(var(--divider-rgb),0.5);'}"></span>`;
    badge.addEventListener('click',function(){
      toggleHabitCheckWithTime(wk,h.id,dow,dateKey(_ld));
      const fresh=makeHabitMiniCheckRow();
      wrap.replaceWith(fresh);
      refreshEveningFlowerCard();
      if(document.getElementById('v-monthly')&&document.getElementById('v-monthly').classList.contains('on'))renderHabitMonthly();
      if(document.getElementById('v-weekly')&&document.getElementById('v-weekly').classList.contains('on'))refreshWeekBoard();
    });
    wrap.appendChild(badge);
  });
  return wrap;
}
// calMode(월간탭에서 다른 날짜를 임시로 열어 편집 중)였다면 원래 날짜로 복원하고 관련 화면을 다시 그림.
// withCalendar=true면 캘린더/상세까지 갱신(저장·삭제 후), false면 오늘탭만 가볍게 갱신(단순 닫기).
function restoreCalModeAndRender(modal,withCalendar){
  if(modal.dataset.calMode==='1'){
    modal.dataset.calMode='';
    const restoreDate=modal.dataset.calRestoreDate;
    if(restoreDate)currentDate=new Date(restoreDate);
    if(withCalendar){
      renderCalendar();
      if(_calSelectedDay)renderCalDetail(_calSelectedDay);
    }
  }
  renderTodos(); // currentDate가 다른 날짜(연속일정 편집 등)로 전환됐다가 복원된 경우, 화면(오늘탭 이벤트 리스트)도 반드시 다시 그려야 다음 클릭 시 인덱스가 최신 상태로 맞음
}
function closeTodoModal(e){
  const modal=document.getElementById('todo-modal');
  if(e&&e.target!==modal)return; // 오버레이 클릭 시에는 modal-ov 자체를 클릭했을 때만 닫힘(기존 closeModal과 동일 동작)
  restoreCalModeAndRender(modal,false);
  modal.classList.remove('on');
  hideTodoFragChips();
}
// DR 조각 자동제안 — 실사용 데이터 기준 "DR >" 뒤에 반복 등장한 상위 조각.
// 서버 투두 텍스트 분석 결과 블로그 43회/인스타 39회/카페 21회/영상 6회/드라이브 5회로 압도적 상위라 이 5개만 고정.
// 이후 사용 패턴이 바뀌면 이 배열만 조정하면 됨(자동 집계 아님 — 하드코딩이 더 예측 가능하고 단순해 이 방식으로 결정).
const DR_FRAG_SUGGESTIONS=['블로그','인스타','카페','영상','드라이브'];
// 시간표 할일(“09:30 안과”처럼 시각으로 시작)은 시각에 맞춰 시간대 칩을 자동 선택(2026-12-06).
// 오전 04:00~11:59 · 오후 12:00~17:59 · 저녁 18:00~03:59(하루 경계 04시). 칩을 직접 누른 뒤에는 자동 변경 안 함.
function _tsFromTimeText(v){
  const m=/^\s*(\d{1,2}):(\d{2})(?!\d)/.exec(v||'');
  if(!m)return null;
  const h=+m[1],mi=+m[2];
  if(h>23||mi>59)return null;
  if(h>=4&&h<12)return 'morning';
  if(h>=12&&h<18)return 'afternoon';
  return 'night';
}
function _autoTodoTimeSection(){
  const modal=document.getElementById('todo-modal');
  const inp=document.getElementById('todo-modal-inp');
  if(!modal||!inp||modal.dataset.tsManual==='1')return;
  const ts=_tsFromTimeText(inp.value);
  if(!ts||modal.dataset.timeSection===ts)return;
  const btn=document.querySelector(`.todo-time-sel button.ts-${ts}`);
  if(!btn)return;
  document.querySelectorAll('.todo-time-sel button').forEach(b=>b.classList.remove('active'));
  btn.classList.add('active');
  modal.dataset.timeSection=ts;
}
function onTodoModalInpInput(e){
  if(e&&e.type==='input')_autoTodoTimeSection();
  const inp=document.getElementById('todo-modal-inp');
  const row=document.getElementById('todo-frag-chip-row');
  if(!inp||!row)return;
  const v=inp.value;
  // "DR" 뒤에 ">"까지 입력된 시점부터 노출(예: "DR >", "DR>", "DR > " 전부 인식)
  if(/^DR\s*>/.test(v.trim())){
    renderTodoFragChips();
  }else if(e&&e.type==='input'){
    // 사용자가 직접 입력 중일 때만 자동완성 — 수정창을 열 때(기존 텍스트 채움)는 제안이 뜨지 않게 함
    renderTodoAutoChips(v);
  }else{
    hideTodoFragChips();
  }
}
// 투두 입력 자동완성 — 최근 30일(앱이 시작 시 기기로 받아 둔 범위) 로컬 투두 문장만 훑음. 서버 조회 없음.
// 후보 목록은 등록창을 처음 입력할 때 한 번만 만들고(openTodoModal에서 초기화), 글자마다 하는 일은 이 목록 필터링뿐.
// 제외: 일정, 반복 규칙으로 생긴 항목, "DR >" 문장(DR 조각 칩이 담당), 지금 보는 날짜에 이미 있는 문장. 앞의 "HH:MM "은 떼고 비교.
// 2글자 미만은 제안 안 함(한글 조합 중 깜빡임·후보 과다 방지).
var TODO_AC_DAYS=30,TODO_AC_MIN=2,TODO_AC_MAX=3; // 후보 수집 기간(일) / 제안 시작 글자 수 / 최대 제안 수
let _todoAcIndex=null,_todoAcShown=[],_todoAcPrefix='';
function _buildTodoAcIndex(){
  const map=new Map();
  const viewDk=dateKey(currentDate);
  const todayTexts=new Set(getTodos(viewDk).map(t=>_todoAcNorm(t.text)));
  for(let i=0;i<TODO_AC_DAYS;i++){
    const d=new Date();d.setDate(d.getDate()-i);
    const dk=dateKey(d);
    getTodos(dk).forEach(t=>{
      if(t.isEvent||t.recurRuleCid)return;
      const txt=_todoAcNorm(t.text);
      if(txt.length<TODO_AC_MIN||/^DR\s*>/.test(txt)||todayTexts.has(txt))return;
      const cur=map.get(txt);
      if(cur){cur.n++;if(i<cur.ago)cur.ago=i;}
      else map.set(txt,{t:txt,l:txt.toLowerCase(),n:1,ago:i});
    });
  }
  return Array.from(map.values());
}
function _todoAcNorm(text){
  const s=(text||'').trim();
  const m=s.match(SCHEDULE_TIME_RE);
  return (m?m[3]:s).trim();
}
function renderTodoAutoChips(v){
  const row=document.getElementById('todo-frag-chip-row');
  if(!row)return;
  const modal=document.getElementById('todo-modal');
  // 시간표 형식("14:30 베개")으로 입력 중이면 앞의 시각은 검색에서 빼고, 고를 때 그 시각을 그대로 붙여줌
  const tm=(v||'').trim().match(/^(\d{1,2}:\d{2})\s+(.*)$/);
  _todoAcPrefix=tm?tm[1]+' ':'';
  const q=(tm?tm[2]:(v||'')).trim().toLowerCase();
  if(modal?.dataset.kind==='event'||q.length<TODO_AC_MIN){hideTodoFragChips();return;}
  if(!_todoAcIndex)_todoAcIndex=_buildTodoAcIndex();
  const hits=[];
  _todoAcIndex.forEach(c=>{
    const k=c.l.indexOf(q);
    if(k<0||c.l===q)return;
    hits.push({c,p:k===0?0:1}); // 앞부분 일치(0)가 단어 포함 일치(1)보다 먼저
  });
  hits.sort((a,b)=>a.p-b.p||b.c.n-a.c.n||a.c.ago-b.c.ago); // 그다음 많이 쓴 순, 같으면 최근 순
  _todoAcShown=hits.slice(0,TODO_AC_MAX).map(h=>h.c.t);
  if(!_todoAcShown.length){hideTodoFragChips();return;}
  row.style.display='flex';
  row.innerHTML=_todoAcShown.map((txt,i)=>{
    const k=txt.toLowerCase().indexOf(q);
    const html=escapeHtml(txt.slice(0,k))+'<b>'+escapeHtml(txt.slice(k,k+q.length))+'</b>'+escapeHtml(txt.slice(k+q.length));
    return `<button type="button" class="todo-frag-chip ac" onclick="pickTodoAutoChip(${i})">${html}</button>`;
  }).join('');
}
function pickTodoAutoChip(i){
  const inp=document.getElementById('todo-modal-inp');
  const txt=_todoAcShown[i];
  if(!inp||txt==null)return;
  inp.value=_todoAcPrefix+txt;
  _autoTodoTimeSection();
  inp.focus();
  inp.setSelectionRange(inp.value.length,inp.value.length);
  hideTodoFragChips();
}
function renderTodoFragChips(){
  const row=document.getElementById('todo-frag-chip-row');
  const inp=document.getElementById('todo-modal-inp');
  if(!row||!inp)return;
  const afterGt=inp.value.split('>').slice(1).join('>'); // ">" 이후 부분(이미 넣은 조각 판별용)
  row.style.display='flex';
  row.innerHTML=DR_FRAG_SUGGESTIONS.map(f=>{
    const used=afterGt.includes(f);
    return `<button type="button" class="todo-frag-chip${used?' used':''}" onclick="appendTodoFragChip('${f}')">${f}</button>`;
  }).join('');
}
function hideTodoFragChips(){
  const row=document.getElementById('todo-frag-chip-row');
  if(row){row.style.display='none';row.innerHTML='';}
}
function appendTodoFragChip(frag){
  const inp=document.getElementById('todo-modal-inp');
  if(!inp)return;
  let v=inp.value;
  const gtIdx=v.indexOf('>');
  if(gtIdx<0)return; // 방어: ">"가 사라진 상태에서 호출되는 경우는 없어야 하지만 안전하게 무시
  const before=v.slice(0,gtIdx+1); // "DR >" 포함
  let after=v.slice(gtIdx+1);
  const trimmedAfter=after.trim();
  if(trimmedAfter.includes(frag)){ // 이미 들어간 조각을 다시 누르면 제거(토글)
    after=' '+trimmedAfter.split('/').map(s=>s.trim()).filter(s=>s&&s!==frag).join(' / ');
  }else if(!trimmedAfter){
    after=' '+frag;
  }else{
    after=' '+trimmedAfter+' / '+frag;
  }
  inp.value=before+after;
  inp.focus();
  inp.setSelectionRange(inp.value.length,inp.value.length);
  renderTodoFragChips();
}
function openTodoModal(editIdx=-1){
  const modal=document.getElementById('todo-modal');
  modal.dataset.editIdx=editIdx>=0?editIdx:'';
  modal.dataset.calMode=''; // 다른 진입 경로(+버튼, 스와이프 수정)로 열릴 때 이전 캘린더모드 잔존 방지 — 캘린더 경로는 이 호출 직후 별도로 다시 세팅함
  document.getElementById('todo-modal-delete').style.display=editIdx>=0?'block':'none'; // 신규 등록 시엔 삭제할 대상이 없으므로 숨김
  const dk=dateKey(currentDate);
  const existing=editIdx>=0?getTodos(dk)[editIdx]:null;
  pinTarget('todoModal',getTodos(dk),editIdx);
  document.getElementById('todo-modal-inp').value=existing?.text||'';
  _todoAcIndex=null; // 자동완성 후보는 등록창을 열 때마다 새로 만듦(방금 등록한 문장 반영)
  onTodoModalInpInput(); // 수정 진입 시 기존 텍스트가 "DR >"로 시작하면 칩 상태도 즉시 맞춰줌
  // 시간대 버튼 초기화
  const ts=existing?(existing.timeSection||'none'):'afternoon'; // 새 할일은 오후가 기본(가장 활동이 많은 시간대, 2026-12-01)
  document.querySelectorAll('.todo-time-sel button').forEach(b=>b.classList.remove('active'));
  const activeBtn=document.querySelector(`.todo-time-sel button.ts-${ts}`);
  if(activeBtn)activeBtn.classList.add('active');
  modal.dataset.timeSection=ts;
  modal.dataset.tsManual='';
  // 강조(볼트) 상태 초기화 — 편집 시 기존값 복원, 신규는 항상 꺼짐
  const pinned=!!existing?.pinned;
  modal.dataset.pinned=pinned?'1':'';
  document.getElementById('todo-pinned-toggle')?.classList.toggle('on',pinned);
  // 일정 카테고리 버튼 초기화 — 항상 유효한 카테고리 하나(기본 schedule)를 유지, '일정 아님' 상태는 없음
  const ec=existing?.isEvent?(existing.eventCat||'schedule'):'schedule';
  document.querySelectorAll('.todo-event-sel button').forEach(b=>b.classList.remove('active'));
  const activeEvBtn=document.querySelector(`.todo-event-sel button.ev-${ec}`);
  if(activeEvBtn)activeEvBtn.classList.add('active');
  modal.dataset.eventCat=ec;
  // 일정 시간 초기화
  const evTimeInp=document.getElementById('todo-event-time-inp');
  const evTimeVal=existing?.eventTime||'';
  evTimeInp.dataset.value=evTimeVal;evTimeInp.textContent=evTimeVal||'시간 선택';
  document.getElementById('todo-event-time-clear').style.display=evTimeVal?'block':'none';
  modal.dataset.eventAlertOn=(existing?.isEvent&&existing?.eventAlertOn)?'1':'';
  updateEventTimeIcon();
  // 할일 알림 시간 초기화 — existing.alertTime은 "임시 예상 시간"일 뿐, 실제 처리 시각은 completedAt 기준
  const alertTimeInp=document.getElementById('todo-alert-time-inp');
  const alertTimeVal=existing?.alertTime||'';
  alertTimeInp.dataset.value=alertTimeVal;alertTimeInp.textContent=alertTimeVal||'알림 없음';
  document.getElementById('todo-alert-time-clear').style.display=alertTimeVal?'block':'none';
  modal.dataset.todoAlertOn=alertTimeVal&&existing?.todoAlertOn?'1':'';
  updateTodoAlertIcon();
  // 연속일정(며칠간) 초기화 — 기존에 eventEndDate가 있고 시작일과 다르면 화살표 펼침 상태로 복원
  const multidayArrow=document.getElementById('todo-multiday-arrow');
  const multidayEndRow=document.getElementById('todo-multiday-end-row');
  const startDateInp=document.getElementById('todo-event-start-date');
  const endDateInp=document.getElementById('todo-event-end-date');
  const existingEndDate=existing?.eventEndDate||'';
  const hasMultiday=!!(existingEndDate&&existingEndDate!==dk);
  multidayArrow.classList.toggle('on',hasMultiday);
  multidayEndRow.style.display=hasMultiday?'flex':'none';
  startDateInp.value=shortDk(dk); // 표시는 짧게(MM.DD), 실제 값은 modal.dataset.eventStartDate가 원본(YYYY-MM-DD)으로 관리
  endDateInp.value=existingEndDate?shortDk(existingEndDate):'';
  modal.dataset.eventStartDate=dk;
  modal.dataset.eventEndDate=hasMultiday?existingEndDate:'';
  // 오프 아이콘 초기화 — 연속일정이 아니면 항상 꺼진 상태로 시작(하루짜리엔 의미 없음)
  modal.dataset.isVacation=(hasMultiday&&existing?.isVacation)?'1':'';
  updateVacationIcon();
  // 반복 설정 초기화 — 신규/일반항목 편집 모두 항상 "반복 안함"으로 시작(반복 항목 자체의 규칙 수정은 별도 경로로 처리)
  resetRecurUI();
  // 할일/일정 탭 초기화 — 기존 항목의 isEvent 값에 따라, 신규는 항상 '할일' 탭에서 시작
  selectTodoKind(existing?.isEvent?'event':'todo',document.querySelector(`.todo-kind-tabs button.tk-${existing?.isEvent?'event':'todo'}`));
  openModal('todo-modal');setTimeout(()=>document.getElementById('todo-modal-inp').focus(),100);
}
// ── 반복 설정 UI 제어 ──
// 타입별로 나타나는 입력 row들 — selectRecurType도 이 목록을 그대로 사용해 "타입 하나만 보이고
// 나머지는 숨김" 로직을 한 곳(RECUR_TYPE_ROWS)만 고치면 되게 함.
const RECUR_TYPE_ROWS={weekly:['todo-recur-days-row','todo-recur-interval-row'],daily:['todo-recur-n-row'],monthly:['todo-recur-monthday-row']};
const RECUR_ALL_TYPE_ROWS=Object.values(RECUR_TYPE_ROWS).flat();
function resetRecurUI(){
  const modal=document.getElementById('todo-modal');
  modal.dataset.recurType='';
  modal.dataset.recurDays='';
  modal.dataset.recurWeekInterval='1';
  modal.dataset.recurEndDate='';
  document.getElementById('todo-recur-panel').style.display='none';
  document.getElementById('todo-recur-chip').classList.remove('on');
  document.getElementById('todo-recur-chevron').classList.remove('on');
  document.getElementById('todo-recur-chip-label').textContent='반복 안함';
  ['.rt-opt','.rd-opt','.ri-opt'].forEach(sel=>document.querySelectorAll(sel).forEach(b=>b.classList.remove('active')));
  document.querySelector('.ri-opt[data-interval="1"]')?.classList.add('active');
  RECUR_ALL_TYPE_ROWS.forEach(id=>{document.getElementById(id).style.display='none';});
  document.getElementById('todo-recur-cancel-row').style.display='none';
  document.getElementById('todo-recur-n-inp').value='1';
  document.getElementById('todo-recur-monthday-inp').value='';
  document.getElementById('todo-recur-end-date').value='';
  document.getElementById('todo-recur-end-clear').style.display='none';
}
function toggleRecurBox(){
  const panel=document.getElementById('todo-recur-panel');
  const on=panel.style.display==='none';
  panel.style.display=on?'flex':'none';
  document.getElementById('todo-recur-chevron').classList.toggle('on',on);
}
function _recurTypeLabel(type,weekInterval,dailyN){
  if(type==='weekly')return weekInterval==='2'?'2주마다':'매주';
  if(type==='daily'){
    const n=parseInt(dailyN,10);
    return(!n||n<=1)?'매일':`${n}일마다`;
  }
  return {monthly:'매월'}[type]||'반복 안함';
}
// 반복 타입 선택 — daily는 간격(며칠마다, 1이면 매일)을 그 안에서 조절, weekly는 요일선택+간격토글(매주/2주=격주), monthly는 날짜입력.
// 타입을 하나라도 고르면 "반복 취소" 버튼이 나타나 언제든 반복 자체를 없던 일로 되돌릴 수 있음.
function selectRecurType(type,btn){
  const modal=document.getElementById('todo-modal');
  modal.dataset.recurType=type;
  document.querySelectorAll('.rt-opt').forEach(b=>b.classList.remove('active'));
  btn.classList.add('active');
  document.getElementById('todo-recur-chip').classList.add('on');
  document.getElementById('todo-recur-chip-label').textContent=_recurTypeLabel(type,modal.dataset.recurWeekInterval,document.getElementById('todo-recur-n-inp').value);
  // 이 타입에 해당하는 row만 보이고 나머지 타입들의 row는 전부 숨김(RECUR_TYPE_ROWS 테이블 기준)
  const showRows=new Set(RECUR_TYPE_ROWS[type]||[]);
  RECUR_ALL_TYPE_ROWS.forEach(id=>{document.getElementById(id).style.display=showRows.has(id)?'flex':'none';});
  document.getElementById('todo-recur-cancel-row').style.display='flex';
}
// daily 간격 입력이 바뀔 때마다 칩 라벨도 즉시 갱신(예: "3"을 입력하면 칩이 바로 "3일마다"로 바뀜)
function onRecurDailyNInput(){
  const modal=document.getElementById('todo-modal');
  if(modal.dataset.recurType==='daily')document.getElementById('todo-recur-chip-label').textContent=_recurTypeLabel('daily',null,document.getElementById('todo-recur-n-inp').value);
}
// weekly 전용 — 1주(매주)/2주(격주) 간격 토글. 별도 타입이 아니라 weekly의 부속 설정이라 rule.type은 그대로 'weekly'.
function selectRecurWeekInterval(n,btn){
  const modal=document.getElementById('todo-modal');
  modal.dataset.recurWeekInterval=String(n);
  document.querySelectorAll('.ri-opt').forEach(b=>b.classList.remove('active'));
  btn.classList.add('active');
  if(modal.dataset.recurType==='weekly')document.getElementById('todo-recur-chip-label').textContent=_recurTypeLabel('weekly',String(n));
}
function toggleRecurDay(day,btn){
  const modal=document.getElementById('todo-modal');
  const days=(modal.dataset.recurDays||'').split(',').filter(Boolean);
  const idx=days.indexOf(day);
  if(idx>=0){days.splice(idx,1);btn.classList.remove('active');}
  else{days.push(day);btn.classList.add('active');}
  modal.dataset.recurDays=days.join(',');
}
// 반복 취소 — 지금까지 고른 타입/요일/간격/종료일을 전부 지우고 "반복 안함" 상태로 되돌림(칩이 다시 접힌 기본 모습으로).
function cancelRecurSetting(){
  resetRecurUI();
}
function openTodoRecurEndDatePicker(){
  const modal=document.getElementById('todo-modal');
  const dk=dateKey(currentDate);
  const curVal=modal.dataset.recurEndDate||dk;
  openDatePickerModal(curVal,function(selectedDk){
    document.getElementById('todo-recur-end-date').value=shortDk(selectedDk);
    modal.dataset.recurEndDate=selectedDk;
    document.getElementById('todo-recur-end-clear').style.display='block';
  },'종료일 선택','확인');
}
function clearTodoRecurEndDate(){
  const modal=document.getElementById('todo-modal');
  modal.dataset.recurEndDate='';
  document.getElementById('todo-recur-end-date').value='';
  document.getElementById('todo-recur-end-clear').style.display='none';
}
let _todoSubmitting=false;
function selectTodoKind(kind,btn){
  document.querySelectorAll('.todo-kind-tabs button').forEach(b=>b.classList.remove('active'));
  if(btn)btn.classList.add('active');
  document.getElementById('todo-modal').dataset.kind=kind;
  document.getElementById('todo-time-sel').style.display=kind==='todo'?'flex':'none';
  document.getElementById('todo-event-sel').style.display=kind==='event'?'flex':'none';
  document.getElementById('todo-event-time-row').style.display=kind==='event'?'flex':'none';
  document.getElementById('todo-alert-time-row').style.display=kind==='todo'?'flex':'none';
  document.getElementById('todo-pinned-toggle').style.display=kind==='todo'?'flex':'none';
  if(kind!=='event'){
    document.getElementById('todo-multiday-end-row').style.display='none';
    // 할일 탭으로 전환하면 오프 표시도 함께 초기화 — dataset이 남아있다가 나중에 다시 일정 탭으로 돌아왔을 때 아이콘 표시와 어긋나는 것 방지
    document.getElementById('todo-modal').dataset.isVacation='';
    updateVacationIcon();
  }
}
// dk(YYYY-MM-DD)를 화면 표시용 짧은 포맷(MM.DD)으로 변환 — 저장값(input.value/dataset)은 항상 dk 원본 유지, 표시만 축약
function shortDk(dk){
  if(!dk)return '';
  const parts=dk.split('-');
  return parts.length===3?`${parts[1]}.${parts[2]}`:dk;
}
function toggleTodoMultiday(){
  const arrow=document.getElementById('todo-multiday-arrow');
  const endRow=document.getElementById('todo-multiday-end-row');
  const on=!arrow.classList.contains('on');
  arrow.classList.toggle('on',on);
  endRow.style.display=on?'flex':'none';
  if(!on){
    document.getElementById('todo-event-end-date').value='';
    document.getElementById('todo-modal').dataset.eventEndDate='';
    // 하루짜리로 되돌아가면 오프 표시도 의미 없으므로 함께 초기화
    document.getElementById('todo-modal').dataset.isVacation='';
    updateVacationIcon();
  }else{
    // 펼칠 때 종료일 기본값 = 현재 선택된 시작일로 세팅, 사용자가 바로 조정하도록
    const modal=document.getElementById('todo-modal');
    const startDk=modal.dataset.eventStartDate||dateKey(currentDate);
    const endInp=document.getElementById('todo-event-end-date');
    if(!modal.dataset.eventEndDate){endInp.value=shortDk(startDk);modal.dataset.eventEndDate=startDk;}
  }
}
// 콘텐츠 등록 모달(cm-start/cm-end)과 동일한 방식 — 공용 openDatePickerModal 재사용.
// 네이티브 input[type=date]는 iOS/브라우저별 세로정렬·렌더링이 불안정해서, 텍스트+커스텀 피커 방식으로 통일함.
// 시작일(=이 일정이 속한 날짜) 변경 — 하루짜리 일정도 이 아코디언을 펼치면 날짜를 바꿀 수 있음(별도 "날짜 변경" 버튼 없이 수정모달에서 처리).
// 진짜 값은 modal.dataset.eventStartDate/eventEndDate(YYYY-MM-DD)에만 저장, input.value는 항상 표시용 축약(MM.DD)만 담음(칸이 좁아 4자리 연도가 넘치는 것 방지)
function openTodoEventStartDatePicker(){
  const startInp=document.getElementById('todo-event-start-date');
  const modal=document.getElementById('todo-modal');
  const curVal=modal.dataset.eventStartDate||dateKey(currentDate);
  openDatePickerModal(curVal,function(selectedDk){
    const endVal=modal.dataset.eventEndDate;
    startInp.value=shortDk(selectedDk);
    modal.dataset.eventStartDate=selectedDk;
    // 종료일이 시작일보다 앞서게 되면(=일정을 뒤로 미룸) 종료일도 시작일과 같은 날로 함께 이동
    if(endVal&&selectedDk>endVal){
      const endInp=document.getElementById('todo-event-end-date');
      endInp.value=shortDk(selectedDk);
      modal.dataset.eventEndDate=selectedDk;
    }
  },'날짜 선택','확인');
}
function openTodoEventEndDatePicker(){
  const endInp=document.getElementById('todo-event-end-date');
  const modal=document.getElementById('todo-modal');
  const startVal=modal.dataset.eventStartDate||dateKey(currentDate);
  const curVal=modal.dataset.eventEndDate||startVal;
  openDatePickerModal(curVal,function(selectedDk){
    if(selectedDk<startVal){showToast('종료일은 시작일 이후로 선택해주세요');return;}
    endInp.value=shortDk(selectedDk);
    modal.dataset.eventEndDate=selectedDk;
  },'종료일 선택','확인');
}
// ── 시간+알림 아이콘 공용 로직 — 일정(event)과 할일(todo-alert)이 완전히 같은 패턴이라 하나로 통합.
// cfg: {inpId, clearBtnId, iconId, datasetKey, clockIcon, emptyTitle, sleepTarget}
// clockIcon이 있으면(일정) 시간 없을 때 시계 아이콘, 없으면(할일) 항상 벨 아이콘만 사용.
function _timeAlertCfg(kind){
  return kind==='event'
    ? {inpId:'todo-event-time-inp',clearBtnId:'todo-event-time-clear',iconId:'todo-event-time-icon',datasetKey:'eventAlertOn',clockIcon:'ti-clock',emptyTitle:'',sleepTarget:'event'}
    : {inpId:'todo-alert-time-inp',clearBtnId:'todo-alert-time-clear',iconId:'todo-alert-time-icon',datasetKey:'todoAlertOn',clockIcon:null,emptyTitle:'탭하여 알림 시간 설정',sleepTarget:'todo-alert'};
}
function _clearTimeAlert(kind){
  const cfg=_timeAlertCfg(kind);
  const inp=document.getElementById(cfg.inpId);
  inp.dataset.value='';inp.textContent=kind==='event'?'시간 선택':'알림 없음';
  document.getElementById(cfg.clearBtnId).style.display='none';
  document.getElementById('todo-modal').dataset[cfg.datasetKey]='';
  _updateTimeAlertIcon(kind);
}
function _openTimeAlertPicker(kind){
  const cfg=_timeAlertCfg(kind);
  _sleepTarget=cfg.sleepTarget;
  const inp=document.getElementById(cfg.inpId);
  const n=new Date();
  const current=inp.dataset.value||`${pad(n.getHours())}:${pad(n.getMinutes())}`;
  document.getElementById('time-inp').value=current;
  openModal('time-modal');
  renderTimeWheel();
}
// 시간 미선택+clockIcon 설정된 경우(일정)만 시계, 그 외엔 항상 벨. 켜짐 상태만 강조색.
function _updateTimeAlertIcon(kind){
  const cfg=_timeAlertCfg(kind);
  const icon=document.getElementById(cfg.iconId);
  const modal=document.getElementById('todo-modal');
  const hasTime=!!document.getElementById(cfg.inpId).dataset.value;
  const on=modal.dataset[cfg.datasetKey]==='1';
  const baseIcon=(cfg.clockIcon&&!hasTime)?cfg.clockIcon:'ti-bell';
  icon.className='ti ico-sz-13 '+baseIcon+(hasTime&&on?' alert-on':'');
  icon.title=hasTime?(on?'알림 켜짐 (탭하여 끄기)':'알림 꺼짐 (탭하여 켜기)'):cfg.emptyTitle;
}
// 아이콘 클릭 — 시간 있으면 온오프 토글만. 시간 없으면(할일만) 시간표 형식("09:00 회의") 자동감지 후 채워 넣고 켬, 아니면 피커 오픈.
// 일정은 시간표 자동감지 대상이 아니므로 곧장 피커를 연다.
function _onTimeAlertIconClick(kind){
  const cfg=_timeAlertCfg(kind);
  const modal=document.getElementById('todo-modal');
  const inp=document.getElementById(cfg.inpId);
  if(inp.dataset.value){
    const on=modal.dataset[cfg.datasetKey]==='1';
    modal.dataset[cfg.datasetKey]=on?'':'1';
    _updateTimeAlertIcon(kind);
    return;
  }
  if(kind==='todo'){
    const text=document.getElementById('todo-modal-inp').value;
    const m=(text||'').match(SCHEDULE_TIME_RE);
    if(m){
      const hh=pad(Math.min(23,parseInt(m[1],10))),mm=pad(Math.min(59,parseInt(m[2],10)));
      inp.dataset.value=`${hh}:${mm}`;inp.textContent=`${hh}:${mm}`;
      document.getElementById(cfg.clearBtnId).style.display='block';
      modal.dataset[cfg.datasetKey]='1';
      _updateTimeAlertIcon(kind);
      return;
    }
  }
  _openTimeAlertPicker(kind);
}
function clearTodoEventTime(){_clearTimeAlert('event');}
function openEventTimePicker(){_openTimeAlertPicker('event');}
function updateEventTimeIcon(){_updateTimeAlertIcon('event');}
function onEventTimeIconClick(){_onTimeAlertIconClick('event');}
// ── 오프 아이콘 — 연속일정(멀티데이) 등록/수정창 날짜범위 옆, 단순 온오프 토글.
// 알림 아이콘과 달리 시간 유무 분기가 없어 별도 함수로 둠. 텍스트 노출 없이 아이콘 모양+색으로만 표현.
function updateVacationIcon(){
  const icon=document.getElementById('todo-vacation-icon');
  const modal=document.getElementById('todo-modal');
  const on=modal.dataset.isVacation==='1';
  icon.className='ti ico-sz-13 '+(on?'ti-calendar-off vacation-on':'ti-calendar');
  icon.title=on?'오프 표시 켜짐 (탭하여 끄기)':'오프로 표시 (탭하여 켜기)';
}
function onVacationIconClick(){
  const modal=document.getElementById('todo-modal');
  const on=modal.dataset.isVacation==='1';
  modal.dataset.isVacation=on?'':'1';
  updateVacationIcon();
}
// ── 할일 알림(예상 시각) — 여기서 정하는 시각은 "임시 예상/희망 시간"으로 알람 트리거 전용이며,
// 실제 완료 처리 시각(completedAt)과는 별개.
function clearTodoAlertTime(){_clearTimeAlert('todo');}
function openAlertTimePicker(){_openTimeAlertPicker('todo');}
function updateTodoAlertIcon(){_updateTimeAlertIcon('todo');}
function onTodoAlertIconClick(){_onTimeAlertIconClick('todo');}
function selectTodoTime(ts,btn){
  document.querySelectorAll('.todo-time-sel button').forEach(b=>b.classList.remove('active'));
  btn.classList.add('active');
  const modal=document.getElementById('todo-modal');
  modal.dataset.timeSection=ts;
  modal.dataset.tsManual='1'; // 직접 고른 시간대는 이후 시각을 고쳐도 자동으로 바꾸지 않음
}
function toggleTodoPinnedDraft(){
  const modal=document.getElementById('todo-modal');
  const on=modal.dataset.pinned==='1';
  modal.dataset.pinned=on?'':'1';
  document.getElementById('todo-pinned-toggle')?.classList.toggle('on',!on);
}
function selectTodoEventCat(cat,btn){
  document.querySelectorAll('.todo-event-sel button').forEach(b=>b.classList.remove('active'));
  btn.classList.add('active');
  document.getElementById('todo-modal').dataset.eventCat=cat||'';
}
// ── 투두/일정 삭제 코어 — dk+cid로 대상 하나를 찾아 addDelPending+splice+saveTodos까지 처리.
// 진입 경로(스와이프/시트/모달)와 무관하게 "실제로 지우는 동작"은 이거 하나로 통일.
// 반환값: 실제로 지워졌으면 true, 대상을 못 찾았으면 false.
function removeTodoByCid(dk,cid){
  if(!cid)return false;
  const todos=getTodos(dk);
  const idx=todos.findIndex(t=>t.cid===cid);
  if(idx<0)return false;
  const t=todos[idx];
  addDelPending('todos',dk,cid);
  todos.splice(idx,1);saveTodos(dk,todos);
  clearTodoAlerts(t.isEvent,cid); // 알림 예약(스누즈 포함)이 있었다면 함께 정리(없어도 무해)
  if(t.isEvent&&t.eventEndDate)_invalidateVacationCache(); // 연속일정 삭제는 isVacationDate 캐시를 낡게 만들 수 있음
  return true;
}
// 일정/할일 모달 안 삭제 버튼 — 오늘탭 일정처럼 스와이프 진입점이 없는 곳에서도 모달을 열어 바로 삭제할 수 있게 함.
// calMode(연속일정 등 다른 날짜를 임시로 열어 편집 중)인 경우, 그 날짜(currentDate) 기준으로 삭제 후 원래 날짜로 복원.
function deleteTodoFromModal(){
  const modal=document.getElementById('todo-modal');
  const editIdx=modal.dataset.editIdx!==''&&modal.dataset.editIdx!=null?parseInt(modal.dataset.editIdx):-1;
  if(editIdx<0)return; // 신규 등록 상태(삭제 대상 없음) 방어
  const dk=dateKey(currentDate),todos=getTodos(dk);
  const ei=resolveTarget('todoModal',todos,editIdx);if(ei<0){closeModal('todo-modal');return;}
  const t=todos[ei];
  if(t)removeTodoByCid(dk,t.cid);
  closeModal('todo-modal');
  syncCalCacheFromTodos(dk); // 캘린더에서 바로 삭제 시 탭 전환 없이 즉시 반영되도록
  restoreCalModeAndRender(modal,true);
}
// 반복 투두/일정 규칙 등록 — 모달의 반복 설정(dataset)을 rule 객체로 조립해 recurring_items(원본 규칙)에 저장.
// 앞으로의 날짜들은 서버(materialize-recurring cron, 매일 자정 직후 실행)가 알아서 채워 넣지만, "오늘"이
// 해당 요일/간격이면 다음 자정까지 기다리지 않고 이 자리에서 바로 1건만 만들어 화면에 보이게 함
// (_materializeTodayIfDue) — 등록하자마자 오늘 목록에 안 보이면 등록이 실패한 것처럼
// 보일 수 있어서 둔 예외이고, 그 외 모든 날짜는 서버 전담.
function confirmRecurringTodo(text){
  const modal=document.getElementById('todo-modal');
  const isEvent=modal.dataset.kind==='event';
  // 시간표(맨 앞 "HH:MM ") 형식 텍스트는 반복 대상이 될 수 없음 — 시간표는 인덱스 기반 파싱 구조라 cid로
  // 실체화하는 반복 구조와 근본적으로 안 맞음(성립 시 두 시스템이 같은 todos 레코드를 서로 다른 방식으로
  // 다루며 충돌). 등록 시점에 미리 막아 애초에 이런 데이터가 안 생기게 함.
  if(!isEvent&&SCHEDULE_TIME_RE.test(text)){showToast('시간표 형식(HH:MM)은 반복 등록을 지원하지 않아요');return;}
  const type=modal.dataset.recurType;
  const timeSection=modal.dataset.timeSection||'none';
  const eventCat=isEvent?(modal.dataset.eventCat||'schedule'):null;
  const eventTime=isEvent?(document.getElementById('todo-event-time-inp').dataset.value||null):null;
  const dk=dateKey(currentDate);
  const rule={type};
  if(type==='daily'){
    const n=parseInt(document.getElementById('todo-recur-n-inp').value,10);
    if(!n||n<1){showToast('며칠마다 반복할지 입력해주세요');return;}
    rule.n=n; // n=1이면 매일
  }else if(type==='weekly'){
    const days=(modal.dataset.recurDays||'').split(',').filter(Boolean);
    if(!days.length){showToast('반복할 요일을 선택해주세요');return;}
    rule.days=days;
    rule.weekInterval=modal.dataset.recurWeekInterval==='2'?2:1;
  }else if(type==='monthly'){
    const day=parseInt(document.getElementById('todo-recur-monthday-inp').value,10);
    if(!day||day<1||day>31){showToast('매월 며칠인지 입력해주세요(1~31)');return;}
    rule.day=day;
  }
  const endDate=modal.dataset.recurEndDate||null;
  if(endDate&&endDate<dk){showToast('종료일은 시작일 이후로 선택해주세요');return;}
  _todoSubmitting=true;
  const items=getRecurringItems();
  const newRule={cid:genCid(),text,isEvent,eventCat,eventTime,timeSection:isEvent?null:timeSection,rule,startDate:dk,endDate};
  items.push(newRule);
  saveRecurringItems(items);
  _materializeTodayIfDue(newRule,dk);
  closeModal('todo-modal');
  syncCalCacheFromTodos(dk); // 캘린더에서 반복투두 등록 시 탭 전환 없이 즉시 반영되도록
  restoreCalModeAndRender(modal,true);
  setTimeout(()=>{_todoSubmitting=false;},500);
}
async function confirmTodo(){
  if(_todoSubmitting)return;
  const text=document.getElementById('todo-modal-inp').value.trim();if(!text)return;
  const modal=document.getElementById('todo-modal');
  // 반복 설정이 돼 있으면 일반 투두/일정 저장 로직(연속일정, 조각모드 등)을 타지 않고 별도 경로로 분기.
  // 편집(editIdx>=0)인 기존 항목엔 반복 설정을 적용하지 않음 — 신규 등록에서만 지원(범위를 좁혀 복잡도 관리).
  let editIdx=modal.dataset.editIdx!==''&&modal.dataset.editIdx!=null?parseInt(modal.dataset.editIdx):-1;
  if(editIdx>=0){editIdx=resolveTarget('todoModal',getTodos(dateKey(currentDate)),editIdx);if(editIdx<0){closeModal('todo-modal');return;}}
  if(editIdx<0&&modal.dataset.recurType){
    confirmRecurringTodo(text);
    return;
  }
  _todoSubmitting=true;
  const dk=dateKey(currentDate),todos=getTodos(dk);
  const timeSection=modal.dataset.timeSection||'none';
  const isEvent=modal.dataset.kind==='event';
  const pinned=!isEvent&&modal.dataset.pinned==='1'; // 일정에는 강조 개념 없음, 할일에만 적용
  const eventCat=isEvent?(modal.dataset.eventCat||'schedule'):'';
  const eventTime=isEvent?(document.getElementById('todo-event-time-inp').dataset.value||null):null;
  const eventAlertOn=isEvent&&modal.dataset.eventAlertOn==='1'; // 시간이 있어도 아이콘으로 꺼뒀으면 알림 발송 안 함
  // 할일의 알림 시간 — "임시 예상/희망 시간"일 뿐. 실제 처리 시각은 체크완료 시점(completedAt)이 기준.
  const alertTime=!isEvent?(document.getElementById('todo-alert-time-inp').dataset.value||null):null;
  const todoAlertOn=!isEvent&&modal.dataset.todoAlertOn==='1'; // 시간이 있어도 아이콘으로 꺼뒀으면 알림 발송 안 함
  // 시작일(=일정이 속한 date_key) — 아코디언에서 바꾸지 않았다면 modal.dataset.eventStartDate가 원래 dk와 같음
  const newDk=isEvent?(modal.dataset.eventStartDate||dk):dk;
  // 종료일이 시작일과 같거나 비어있으면 하루짜리 일정으로 취급(eventEndDate:null) — 하위호환 유지
  const rawEndDate=isEvent?(modal.dataset.eventEndDate||''):'';
  const eventEndDate=(rawEndDate&&rawEndDate!==newDk)?rawEndDate:null;
  // 오프 표시 — 연속일정(eventEndDate 존재)일 때만 의미 있음, 하루짜리는 항상 false로 저장
  const isVacation=isEvent&&!!eventEndDate&&modal.dataset.isVacation==='1';
  // 일정 시작일이 원래 날짜(dk)와 달라진 경우 — 기존 row를 dk에서 제거하고 newDk에 새로 저장(투두의 조각 이동과 달리 일정은 통째로 이동이라 단순함)
  if(isEvent&&editIdx>=0&&todos[editIdx]&&newDk!==dk){
    const old=todos[editIdx];
    addDelPending('todos',dk,old.cid);
    todos.splice(editIdx,1);
    saveTodos(dk,todos);
    const targetTodos=getTodos(newDk);
    targetTodos.push({text,done:old.done||false,created:old.created||Date.now(),timeSection,isEvent:true,eventCat,eventTime,eventEndDate,cid:old.cid,strikeParts:[],strikeTimes:{},pinned:false,alertTime:null,eventAlertOn,isVacation,..._carryTodoLink(old)});
    saveTodos(newDk,targetTodos);
    // 연속일정 저장(오프 여부 포함)이 로컬에 실제로 반영된 뒤에 캐시 무효화+배너 재렌더 — saveTodos 이전에 하면 옛 값으로 다시 그려지는 타이밍 문제가 있음.
    if(eventEndDate)_invalidateVacationCache();
    if(eventTime&&eventAlertOn)await syncAlertFor('event',old.cid,newDk,eventTime,text);else await deleteAlertFor('event',old.cid);
    closeModal('todo-modal');
    syncCalCacheFromTodos(dk);syncCalCacheFromTodos(newDk); // 시작일이 바뀐 경우 원래 날짜/새 날짜 둘 다 즉시 반영
    restoreCalModeAndRender(modal,true);
    setTimeout(()=>{_todoSubmitting=false;},500);
    return;
  }
  let alertChanged=false; // 수정 저장으로 알림 시각/온오프가 바뀌었는지 — 바뀌었으면 옛 스누즈 예약도 정리
  if(editIdx>=0&&todos[editIdx]){
    const old=todos[editIdx];
    alertChanged=old.alertTime!==alertTime||!!old.todoAlertOn!==!!todoAlertOn;
    // 조각(strikeParts)이 있는 투두의 텍스트를 수기 편집하면, 조각 개수/순서가 바뀔 수 있음.
    // strikeParts/strikeTimes가 "조각 내용"이 아니라 "인덱스"만 기억하는 구조라, 그대로 두면
    // 예: [메일확인, 마케팅회의, 보고서작성, 서류체크]에서 "보고서작성"(idx 2)을 완료 표시한 뒤
    // 맨 앞 "메일확인"을 지우면 새 배열은 [마케팅회의, 보고서작성, 서류체크](idx 0,1,2)가 되어
    // 기존 strikeParts=[2]가 엉뚱하게 "서류체크"를 가리키게 되는 버그가 있었음.
    // → 텍스트 기준으로 이전 조각과 새 조각을 매칭해, 내용이 그대로 남은 조각의 완료 상태만 이어받음.
    if((old.strikeParts||[]).length){
      const oldParts=parseTodoTextParts(old.text).parts;
      const newParts=parseTodoTextParts(text).parts;
      const oldStrikeSet=new Set(old.strikeParts);
      const oldTimes=old.strikeTimes||{};
      const newStrikeParts=[];
      const newStrikeTimes={};
      newParts.forEach((p,newIdx)=>{
        const oldIdx=oldParts.indexOf(p); // 같은 텍스트를 가진 조각을 이전 배열에서 찾아 매칭
        if(oldIdx>=0&&oldStrikeSet.has(oldIdx)){
          newStrikeParts.push(newIdx);
          if(oldTimes[oldIdx]!=null)newStrikeTimes[newIdx]=oldTimes[oldIdx];
        }
      });
      old.strikeParts=newStrikeParts;
      old.strikeTimes=newStrikeTimes;
      // 모든 조각이 사라졌다면(완료 조각을 전부 지운 경우) 전체 완료 상태도 자동으로 해제
      if(!newParts.length||newStrikeParts.length<newParts.length)old.done=false;
    }
    old.text=text;old.timeSection=timeSection;
    old.isEvent=isEvent;old.eventCat=isEvent?eventCat:null;old.eventTime=isEvent?eventTime:null;old.eventEndDate=isEvent?eventEndDate:null;
    old.pinned=pinned;old.alertTime=alertTime;old.eventAlertOn=eventAlertOn;old.todoAlertOn=todoAlertOn;old.isVacation=isVacation;
  }
  else todos.push({text,done:false,created:Date.now(),timeSection,isEvent,eventCat:isEvent?eventCat:null,eventTime:isEvent?eventTime:null,eventEndDate:isEvent?eventEndDate:null,cid:genCid(),pinned,alertTime,eventAlertOn,todoAlertOn,isVacation});
  const savedTodo=editIdx>=0?todos[editIdx]:todos[todos.length-1];
  saveTodos(dk,todos);closeModal('todo-modal');
  // 연속일정 저장(오프 여부 포함)이 로컬에 실제로 반영된 뒤에 캐시 무효화+배너 재렌더 — saveTodos 이전에 하면 옛 값으로 다시 그려지는 타이밍 문제가 있음.
  if(isEvent&&eventEndDate)_invalidateVacationCache();
  // alerts 동기화 — 일정은 eventTime+eventAlertOn, 할일은 alertTime+todoAlertOn(둘 다 온일 때만) 기준으로 발송 예약
  const alertBasisTime=alertBasisTimeFor({isEvent,eventAlertOn,eventTime,todoAlertOn,alertTime});
  if(alertBasisTime)syncAlertFor(isEvent?'event':'todo',savedTodo.cid,dk,alertBasisTime,text);
  else clearTodoAlerts(isEvent,savedTodo.cid); // 알림을 껐거나 시각이 없어졌으면 스누즈 임시 알림까지 정리
  if(!isEvent&&alertChanged)deleteAlertFor('todo_snooze',savedTodo.cid); // 알림 시각/온오프를 바꿨으면 옛 스누즈도 정리
  // 월간 캘린더의 "투두 추가하기"에서 열린 경우 — currentDate를 원래대로 되돌리고 캘린더/상세를 갱신
  // (calMode가 아니면 restoreCalModeAndRender 내부에서 renderTodos만 실행됨)
  syncCalCacheFromTodos(dk); // 캘린더에서 직접 등록/수정 시 탭 전환 없이 즉시 반영되도록
  restoreCalModeAndRender(modal,true);
  setTimeout(()=>{_todoSubmitting=false;},500);
}
function todoDelSwipe(i){
  closeSheet('todo-sheet');
  const dk=dateKey(currentDate),todos=getTodos(dk);
  const t=todos[i];
  if(t)removeTodoByCid(dk,t.cid);
  renderTodos();
}
function openTodoSheet(i){
  _todoSwipeIdx=i;
  const dk=dateKey(currentDate),todos=getTodos(dk);
  pinTarget('todoSheet',todos,i);
  document.getElementById('todo-sheet-title').textContent=todos[i]?.text||'';
  openSheet('todo-sheet');
}
function _todoSheetIdx(){return _todoSwipeIdx<0?-1:resolveTarget('todoSheet',getTodos(dateKey(currentDate)),_todoSwipeIdx);}
function todoSheetEdit(){const i=_todoSheetIdx();closeSheet('todo-sheet');if(i>=0)openTodoModal(i);}
function todoSheetDelete(){const i=_todoSheetIdx();if(i>=0)todoDelSwipe(i);else closeSheet('todo-sheet');}
// 일정 전용 시트 — dk+cid로 대상을 저장해두고, 그 시점 기준으로 실제 배열 인덱스를 다시 찾아 처리(인덱스 stale 방지).
function openEventSheet(dk,cid,title){
  _eventSheetDk=dk;_eventSheetCid=cid;
  document.getElementById('event-sheet-title').textContent=title||'';
  openSheet('event-sheet');
}
async function eventSheetEdit(){
  closeSheet('event-sheet');
  if(!_eventSheetDk||!_eventSheetCid)return;
  let todos=getTodos(_eventSheetDk);
  let idx=todos.findIndex(t=>t.cid===_eventSheetCid);
  if(idx<0){ // 달력 미리보기 캐시에만 있고 정식 저장소엔 아직 없는 일정(서버가 자동 추가한 일정 등) — 서버에서 받아 다시 찾음
    await syncTodosDown(_eventSheetDk);
    todos=getTodos(_eventSheetDk);
    idx=todos.findIndex(t=>t.cid===_eventSheetCid);
  }
  if(idx<0){showToast('이미 없는 일정이에요');syncCalCacheFromTodos(_eventSheetDk);if(document.getElementById('monthly-cal'))renderCalendar();return;}
  if(_eventSheetDk===dateKey(currentDate)){
    openTodoModal(idx); // 오늘 날짜(=시작일)면 currentDate 전환 불필요, 바로 편집
  }else{
    openEventEditFromCalendar(parseDk(_eventSheetDk).getDate(),idx,parseDk(_eventSheetDk).getFullYear(),parseDk(_eventSheetDk).getMonth());
  }
}
async function eventSheetDelete(){
  closeSheet('event-sheet');
  const dk=_eventSheetDk,cid=_eventSheetCid;
  if(!dk||!cid)return;
  let ok=removeTodoByCid(dk,cid);
  if(!ok){ // 정식 저장소에 없음 — 서버에서 그 날짜를 받아 다시 시도(서버가 자동 추가한 일정 등)
    await syncTodosDown(dk);
    ok=removeTodoByCid(dk,cid);
  }
  if(!ok){ // 서버에도 없는 유령 일정 — 달력 미리보기 캐시에서만 치움
    const left=(S.get(S.key('cal_todos_cache',dk))||[]).filter(t=>t.cid!==cid);
    S.set(S.key('cal_todos_cache',dk),left);
    _invalidateVacationCache();
    showToast('남아 있던 표시를 지웠어요');
    if(document.getElementById('monthly-cal'))renderCalendar();
    return;
  }
  syncCalCacheFromTodos(dk); // 캘린더 일정 삭제도 캐시 즉시 반영
  renderTodos();
  if(document.getElementById('monthly-cal'))renderCalendar();
}
// ── 반복으로 생성된 투두/일정 — 탭하면 시트(오늘만 수정/오늘만 삭제/이 반복 전체 삭제)를 염 ──
// todoCid: 그날 실체화된 실제 todos 레코드의 cid(수정/삭제 대상). ruleCid: 원본 규칙(recurring_items)의 cid("전체 삭제" 대상).
let _recurSheetTodoCid=null,_recurSheetRuleCid=null,_recurSheetDk=null;
function openRecurringItemSheet(dk,todoCid,ruleCid,title){
  _recurSheetTodoCid=todoCid;_recurSheetRuleCid=ruleCid;_recurSheetDk=dk;
  document.getElementById('recur-sheet-title').textContent=title||'';
  openSheet('recur-sheet');
}
// 오늘만 삭제 — 실체화된 그날 레코드를 지우고, 같은 규칙이 그날 다시 실체화되지 않도록 skip 기록을 남김.
function recurSheetSkipToday(){
  closeSheet('recur-sheet');
  if(!_recurSheetTodoCid||!_recurSheetDk)return;
  removeTodoByCid(_recurSheetDk,_recurSheetTodoCid);
  addRecurSkip(_recurSheetRuleCid,_recurSheetDk);
  syncCalCacheFromTodos(_recurSheetDk); // 오늘만삭제도 캘린더 캐시를 같이 갱신 — 안 하면
  // 지운 항목이 캘린더 탭 재진입 전까지 그 날짜 칸에 그대로 남아있는 것처럼 보일 수 있음.
  renderTodos();
  if(document.getElementById('monthly-cal'))renderCalendar();
}
// 원본 규칙(recurring_items) 삭제 + "삭제를 실행한 그 날짜(기준일, 포함) 이후"로 이미 실체화된 레코드까지 함께 제거.
// 기준일 이전(과거)엔 그대로 유지(일반 투두로 남음, 지우고 싶으면 직접 스와이프 삭제) — 확정된 정책.
// 로컬은 기준일부터 각 규칙 종류의 미리보기 범위(할일 +7일/일정 +30일)까지 순회하며 지움. 서버 삭제는
// 각 날짜마다 개별 upload하지 않고 recur_rule_cid 조건의 DELETE 쿼리 한 번으로 기준일 이후 전체를 정리
// — 날짜 수만큼 네트워크 요청이 나가는 걸 피함.
// 이 DELETE가 오프라인/실패로 못 나가면 그대로 유실되던 문제(로컬은 지워졌는데 서버엔 남아있다가, 이후
// 로컬에 남아있던 다른 옛 데이터가 재업로드되며 되살아난 사고가 실제로 있었음)가 있어, 일반 투두 삭제와
// 동일한 delPending 방식(재시도 목록)을 여기에도 적용 — 실패 시 목록에 남겨두고 다음 sync 때 재시도.
async function recurSheetDeleteAll(){
  closeSheet('recur-sheet');
  if(!_recurSheetRuleCid)return;
  const items=getRecurringItems();
  const idx=items.findIndex(it=>it.cid===_recurSheetRuleCid);
  if(idx<0){showToast('이미 반복이 해제됐어요. 남은 항목은 각각 삭제해주세요');return;}
  const rule=items[idx];
  const fromDk=_recurSheetDk||dateKey(new Date());
  addDelPending('recurring_items','global',_recurSheetRuleCid);
  items.splice(idx,1);
  saveRecurringItems(items);
  // 로컬 실체화분 제거(화면 즉시 반영용) — fromDk부터 그 규칙의 미리보기 범위까지 순회. 서버 업로드는 안 함(아래서 DELETE로 일괄 처리).
  const scanDays=rule.isEvent?RECUR_EVENT_PREVIEW_DAYS:RECUR_TODO_PREVIEW_DAYS;
  const base=parseDk(fromDk);
  for(let i=0;i<=scanDays;i++){
    const d=new Date(base);d.setDate(base.getDate()+i);
    const dk=dateKey(d);
    const todos=getTodos(dk);
    const filtered=todos.filter(t=>t.recurRuleCid!==_recurSheetRuleCid);
    if(filtered.length!==todos.length){
      saveTodosRaw(dk,filtered);
      syncCalCacheFromTodos(dk); // 이 날짜의 캘린더 캐시도 같이 갱신 — 안 하면 전체삭제한
      // 반복 일정이 캘린더 탭 재진입 전까지 미리보기 칸에 그대로 남아있는 것처럼 보이는 버그가 있었음.
    }
  }
  // 서버 쪽 기준일 이후 전체 정리 — 성공하면 끝, 실패(오프라인 포함)하면 재시도 목록에 남겨 다음 sync 때 자동 재시도.
  addRecurFutureDelPending(_recurSheetRuleCid,fromDk);
  await syncRecurFutureDel();
  renderTodos();
  if(document.getElementById('monthly-cal'))renderCalendar();
}
// 오늘만 내용 수정 — 실체화된 그 todos 레코드의 text를 직접 고침(일반 투두 수정과 완전히 동일한 대상).
// 원본 규칙(rule.text)은 건드리지 않으므로 다른 날짜/미래 실체화엔 영향 없음.
function recurSheetEditTextToday(){
  closeSheet('recur-sheet');
  if(!_recurSheetTodoCid||!_recurSheetDk)return;
  const todos=getTodos(_recurSheetDk);
  const item=todos.find(t=>t.cid===_recurSheetTodoCid);
  document.getElementById('recur-edit-text-inp').value=item?.text||'';
  openModal('recur-edit-text-modal');
  setTimeout(()=>document.getElementById('recur-edit-text-inp').focus(),100);
}
function confirmRecurEditText(){
  const text=document.getElementById('recur-edit-text-inp').value.trim();
  if(!text||!_recurSheetTodoCid||!_recurSheetDk)return;
  const todos=getTodos(_recurSheetDk);
  const item=todos.find(t=>t.cid===_recurSheetTodoCid);
  if(item){item.text=text;saveTodos(_recurSheetDk,todos);}
  closeModal('recur-edit-text-modal');
  syncCalCacheFromTodos(_recurSheetDk); // 오늘만 텍스트 수정도 캐시 즉시 반영
  renderTodos();
  if(document.getElementById('monthly-cal'))renderCalendar();
}
function todoSheetToReserve(){
  if(_todoSwipeIdx<0)return;
  closeSheet('todo-sheet');
  document.getElementById('todo-to-reserve-modal').classList.add('on');
}
function confirmTodoToReserve(cat){
  closeModal('todo-to-reserve-modal');
  if(_todoSwipeIdx<0)return;
  const dk=dateKey(currentDate);
  const todos=getTodos(dk);
  const ti=resolveTarget('todoSheet',todos,_todoSwipeIdx);if(ti<0)return;
  const t=todos[ti];
  if(!t)return;
  clearTodoAlerts(!!t.isEvent,t.cid); // 보관함(날짜 미정)으로 가면 알림도 정리
  // 원본 투두 제거(일정용 필드는 보관함에 남기지 않음 — 보관함은 날짜 미정 항목이라 isEvent 관련 필드 불필요)
  addDelPending('todos',dk,t.cid);
  todos.splice(ti,1);
  saveTodos(dk,todos);
  const reserveTodos=getReserveTodos();
  reserveTodos.push({text:t.text,done:false,created:Date.now(),timeSection:'none',cid:genCid(),cat,..._carryTodoLink(t)});
  saveReserveTodos(reserveTodos);
  updateReserveCountBadge();
  renderTodos();
  showToast('보관함으로 보냈어요');
}
function todoSheetPostpone(type){
  if(_todoSwipeIdx<0)return;
  const dk=dateKey(currentDate);
  const si=_todoSheetIdx();if(si<0){closeSheet('todo-sheet');return;}
  if(type==='tomorrow'){
    const tom=new Date(currentDate);tom.setDate(tom.getDate()+1);
    const tdk=dateKey(tom);
    const result=relocateTodo(dk,si,tdk,'move');
    showToast(result.message);
    closeSheet('todo-sheet');renderTodos();
  } else {
    closeSheet('todo-sheet');
    openTodoDatePickerSheet(si);
  }
}
// [v2] 범용 커스텀 캘린더 팝업 — 월간탭(.cal-grid/.cal-day)과 동일한 시각 스타일 재사용.
// 투두 날짜변경, 콘텐츠 시작일/완료일 등 "단일 날짜 하나 선택" UI가 필요한 곳에서 공용으로 사용.
let _dpYear=0,_dpMonth=0,_dpSelectedDk=null,_dpOnConfirm=null;
// initialDk: 처음 열렸을 때 선택돼 있을 날짜(YYYY-MM-DD). onConfirm(dk): 확정 시 호출될 콜백.
// title/confirmLabel: 호출 상황에 맞는 문구(예: 투두는 "날짜 변경"/"이동", 콘텐츠는 "시작일 선택"/"확인").
function openDatePickerModal(initialDk,onConfirm,title,confirmLabel){
  const base=initialDk?parseDk(initialDk):new Date();
  _dpYear=base.getFullYear();_dpMonth=base.getMonth();
  _dpSelectedDk=initialDk||dateKey(base);
  _dpOnConfirm=onConfirm;
  const titleEl=document.getElementById('dp-modal-title');
  if(titleEl)titleEl.textContent=title||'날짜 선택';
  const confirmBtn=document.querySelector('#shared-date-picker-modal .mbtn.ok');
  if(confirmBtn)confirmBtn.textContent=confirmLabel||'확인';
  renderDatePickerModal();
  openModal('shared-date-picker-modal');
}
function renderDatePickerModal(){
  const wrap=document.getElementById('tdp-cal-wrap');if(!wrap)return;
  const y=_dpYear,mo=_dpMonth;
  const daysInMonth=new Date(y,mo+1,0).getDate();
  const today=new Date();
  let h=`<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;padding:0 4px;">
    <div class="nav-arr" onclick="dpShiftMonth(-1)"><i class="ti ti-chevron-left" style="font-size:10px;color:var(--tm);" aria-hidden="true"></i></div>
    <span style="font-size:15px;font-weight:500;color:var(--tp);">${y}년 ${mo+1}월</span>
    <div class="nav-arr" onclick="dpShiftMonth(1)"><i class="ti ti-chevron-right" style="font-size:10px;color:var(--tm);" aria-hidden="true"></i></div>
  </div>
  <div class="cal-grid">`;
  DAYS_MON.forEach(d=>h+=`<div class="cal-day-name">${d}</div>`);
  const firstDayRaw=new Date(y,mo,1).getDay();
  const firstDay=(firstDayRaw+6)%7;
  for(let i=0;i<firstDay;i++)h+=`<div class="cal-day other-month"><div class="cal-num"></div></div>`;
  for(let d=1;d<=daysInMonth;d++){
    const dk=`${y}-${pad(mo+1)}-${pad(d)}`;
    const isToday2=today.getFullYear()===y&&today.getMonth()===mo&&today.getDate()===d;
    const isSel=_dpSelectedDk===dk;
    let cls='cal-day';if(isToday2)cls+=' today';if(isSel)cls+=' selected';
    h+=`<div class="${cls}" onclick="dpDayClick('${dk}')"><div class="cal-num">${d}</div></div>`;
  }
  h+=`</div>`;
  wrap.innerHTML=h;
}
function dpShiftMonth(delta){
  _dpMonth+=delta;
  if(_dpMonth<0){_dpMonth=11;_dpYear--;}
  else if(_dpMonth>11){_dpMonth=0;_dpYear++;}
  renderDatePickerModal();
}
function dpDayClick(dk){
  _dpSelectedDk=dk;
  renderDatePickerModal();
}
function tdpConfirm(){
  if(!_dpSelectedDk)return;
  closeModal('shared-date-picker-modal');
  if(typeof _dpOnConfirm==='function')_dpOnConfirm(_dpSelectedDk);
}
// 콘텐츠 모달(시작일/완료일) 전용 래퍼 — 대상 input의 현재 값을 초기 선택값으로 사용, 확정 시 그 input에 값 반영.
function openContentDatePicker(targetInputId){
  const targetInp=document.getElementById(targetInputId);
  const curVal=targetInp?.value||dateKey(currentDate);
  const title=targetInputId==='cm-start'?'시작일 선택':'완료일 선택';
  openDatePickerModal(curVal,function(selectedDk){
    if(targetInp){
      targetInp.value=selectedDk;
      targetInp.dispatchEvent(new Event('change',{bubbles:true}));
    }
  },title,'확인');
}
// 투두 날짜변경 전용 래퍼 — 기존 호출부(todoSheetPostpone)와의 연결 유지.
function openTodoDatePickerSheet(todoIdx){
  const base=new Date(currentDate);base.setDate(base.getDate()+1); // 기본 선택은 내일
  pinTarget('todoDatePick',getTodos(dateKey(currentDate)),todoIdx);
  openDatePickerModal(dateKey(base),function(selectedDk){
    const dk=dateKey(currentDate);
    const ti=resolveTarget('todoDatePick',getTodos(dk),todoIdx);if(ti<0)return;
    const result=relocateTodo(dk,ti,selectedDk,'move');
    showToast(result.message);
    renderTodos();
  },'날짜 변경','이동');
}
// ══════════════════════════════════════════════════════════
// ██ 오늘탭 (3/4 — 나머지는 시간대팝업, SLEEP~아침파트2, HABIT~CONTENT TIMELINE, 예비투두 부근) ██
// ══════════════════════════════════════════════════════════
// ── MEMO
let _deletedMemo=null,_undoTimer=null,_memoSwipeIdx=-1;
// 오늘탭 메모 배너용 — 특정 날짜(dk)에 작성된 콘텐츠 감상메모(notes[])와 완결 총평(review, 저장 시점=dk 기준)을 뽑아옴.
// 표시 전용(작성/편집은 콘텐츠허브에서만), 월 버킷을 넘나드는 이월 콘텐츠도 놓치지 않도록 해당 월+전월 둘 다 조회.
// 완결 총평은 음악 제외(콘텐츠허브 로그 모음 시트와 동일 기준, WCAL_CAT_META 참고).
function getContentMemoItemsForDate(dk){
  const mk=dk.slice(0,7);
  const items=[]; // {kind:'note'|'final',cid,cat,title,poster,text,time}
  // 해당 월 + 전월 + 그 이전 달에서 이어지는 작품(시작월 +2개월 이상 지난 진행중 작품의 메모도 포함)
  getContentsWithCarry(mk).forEach(c=>{
    (c.notes||[]).forEach(n=>{
      if(n.dk===dk)items.push({kind:'note',cid:c.cid,cat:c.cat,title:n.title||c.title||'',text:n.text||'',time:n.time||''});
    });
    if(c.cat!=='music'&&c.review&&c.reviewSavedDk===dk){
      items.push({kind:'final',cid:c.cid,cat:c.cat,title:c.title||'',poster:c.poster||null,text:c.review,time:c.reviewSavedTime||''});
    }
  });
  return items;
}
// 사진메모 깜빡임 방지 — sync 루틴들이 짧은 시간에 renderMemos()를 여러 번 호출해도
// 실제 내용(memos 배열)이 바뀌지 않았으면 재렌더(=<img src> 재할당으로 인한 깜빡임)를 스킵.
// 내용이 같은지는 가벼운 직렬화 비교로 판단(리스트가 크지 않아 비용 무시 가능한 단순 접근).
let _lastRenderedMemosDk=null,_lastRenderedMemosSig=null;
function renderMemos(){
  const dk=dateKey(currentDate),memos=getMemos(dk);
  const list=document.getElementById('memo-list');if(!list)return;
  // 콘텐츠 감상메모/완결총평(표시 전용) — 일반 memos와 같은 목록에 섞여 시간순 정렬됨.
  const contentItems=getContentMemoItemsForDate(dk);
  const sig=dk+'|'+JSON.stringify(memos.map(m=>[m.cid,m.time,m.text,m.photoUrl,m.photoLocalUrl,m.photoStatus,m.photoErrorMsg]))+'|'+JSON.stringify(contentItems);
  if(dk===_lastRenderedMemosDk&&sig===_lastRenderedMemosSig)return; // 내용 동일 — 깜빡임만 유발하므로 스킵
  _lastRenderedMemosDk=dk;_lastRenderedMemosSig=sig;
  list.innerHTML='';
  // time(HH:MM) 기준 오름차순 정렬, 원본 배열 인덱스는 그대로 유지해서 수정/삭제가 정확한 항목을 가리키게 함
  // 새벽 시각은 "전날 자정 넘어 쓴 기록"으로 보고 정렬상 맨 뒤로 보냄(표시는 그대로 00:30 등 실제 시간).
  // 전역 toSortKey(06:00 기준 새벽보정)를 그대로 사용 — 과거엔 여기만 5시 기준으로 별도 계산해 다른 화면과 기준이 달랐음.
  const memoEntries=memos.map((m,i)=>({kind:'memo',m,i}));
  const contentEntries=contentItems.map(c=>({kind:'content',m:c,i:-1}));
  const ordered=[...memoEntries,...contentEntries].sort((a,b)=>{
    const ka=toSortKey(a.m.time),kb=toSortKey(b.m.time);
    if(ka!==9999&&kb!==9999)return ka-kb;
    if(ka!==9999&&kb===9999)return -1;
    if(ka===9999&&kb!==9999)return 1;
    return (a.m.created||0)-(b.m.created||0);
  });
  ordered.forEach(({kind,m,i})=>{
    const el=document.createElement('div');el.className='memo-item';
    if(kind==='content'){
      const isFinal=m.kind==='final';
      const meta=WCAL_CAT_META[m.cat]||{icon:'ti-tag',color:'var(--tm)'};
      const bub=document.createElement('div');bub.className='memo-bub memo-bub-content';
      const headHtml=isFinal
        ?(m.poster?`<div class="memo-content-poster"><img src="${safeUrl(m.poster)}" alt=""></div><span class="memo-content-title">${escapeHtml(m.title)}</span>`
                  :`<span class="memo-content-title">${escapeHtml(m.title)}</span>`)
        :`<i class="ti ${meta.icon} memo-content-icon" aria-hidden="true"></i><span class="memo-content-title">${escapeHtml(m.title)}</span>`;
      bub.innerHTML=`<div class="memo-content-head">${headHtml}</div><div class="memo-content-body">${escapeHtml(m.text)}</div>`;
      const time=document.createElement('span');
      time.className='memo-time';
      time.textContent=m.time||'';
      el.appendChild(time);el.appendChild(bub);
      list.appendChild(el);
      return;
    }
    const h=m.time?parseInt(m.time.split(':')[0],10):null;
    const tod=h==null?'':h>=5&&h<12?' tod-morning':h>=12&&h<18?' tod-afternoon':' tod-night';
    const hasPhoto=!!(m.photoUrl||m.photoLocalUrl);
    const bub=document.createElement('div');bub.className='memo-bub'+tod+(hasPhoto?' memo-bub-photo':'');
    bub.style.cursor='pointer';
    if(hasPhoto){
      const thumbSrc=m.photoUrl||m.photoLocalUrl;
      // 완전 로딩 전엔 사진 아이콘만 보여주고, onload 시점에만 이미지를 페이드인 — 깜빡임 대신 자연스러운 등장
      const wrap=document.createElement('div');wrap.className='memo-photo-wrap';
      const ph=document.createElement('div');ph.className='memo-photo-placeholder';
      ph.innerHTML='<i class="ti ti-photo" aria-hidden="true"></i>';
      const img=document.createElement('img');
      img.className='memo-photo-thumb';img.alt='';img.loading='lazy';
      img.addEventListener('load',()=>{img.classList.add('loaded');ph.classList.add('hide');},{once:true});
      img.addEventListener('error',()=>{ph.classList.add('hide');},{once:true});
      img.src=thumbSrc;
      wrap.appendChild(ph);wrap.appendChild(img);
      img.addEventListener('click',e=>{
        e.stopPropagation();
        const meta=`${currentDate.getMonth()+1}월 ${currentDate.getDate()}일 ${DAYS[currentDate.getDay()]}요일 · ${m.time||''}`;
        _photoArchiveIdx=-1; // 모아보기 목록과 무관한 단일 사진 진입 — 스와이프 넘기기 비활성(범위 밖 인덱스)
        openPhotoViewer(thumbSrc,m.text||'',meta);
      });
      const txt=document.createElement('span');txt.className='memo-photo-text';
      const _ptxt=m.photoStatus==='upload_failed'?`⚠︎ 업로드 실패: ${m.photoErrorMsg||''}`:(m.text||'');
      txt.textContent=_ptxt;
      bub.appendChild(wrap);bub.appendChild(txt);
      bub.addEventListener('click',()=>{_memoSwipeIdx=i;pinTarget('memoSheet',getMemos(dateKey(currentDate)),i);openSheet('memo-sheet');});
    }else{
      bub.textContent=(m.text||''); // 글자로만 넣음(감사 P1-11 — 예전엔 HTML로 해석됐음)
      bub.addEventListener('click',()=>{_memoSwipeIdx=i;pinTarget('memoSheet',getMemos(dateKey(currentDate)),i);openSheet('memo-sheet');});
    }
    const time=document.createElement('span');
    time.className='memo-time';
    time.textContent=m.time||'';
    el.appendChild(time);el.appendChild(bub);
    list.appendChild(el);
  });
  setupMemoInlineInput();
  list.scrollTop=list.scrollHeight;
}
// ── 스크랩(링크·외부 글) — 메모 카드 제목을 눌러 전환. 날짜와 무관한 전체 목록(최근 순), 표 scraps(공용 저장 ROW_STORES) ──
// 분류는 이 목록만 고치면 필터·시트·새 항목 선택에 모두 반영. 서버에는 키만 저장하고 비어 있으면 미분류.
const SCRAP_CATS={
  idea:{label:'글감',icon:'ti-pencil',pal:'lavender'},shoot:{label:'촬영',icon:'ti-camera',pal:'yellow'},place:{label:'장소',icon:'ti-map-pin',pal:'sky'},
  recipe:{label:'레시피',icon:'ti-tools-kitchen-2',pal:'lime'},shop:{label:'쇼핑',icon:'ti-shopping-bag',pal:'orange'},move:{label:'운동',icon:'ti-run',pal:'pink'},ref:{label:'참고',icon:'ti-bulb',pal:'mint'}
};
const SCRAP_PAGE=20,SCRAP_OLD_MS=30*86400000;
let _memoMode='memo',_scrCat='all',_scrStar=false,_scrShown=SCRAP_PAGE,_scrFresh=null,_scrOpen=null,_scrSheetCid=null;
const _scrMeta=k=>SCRAP_CATS[k]||{label:'미분류',icon:'ti-bookmark',pal:'warmgray'};
const _scrVar=p=>`--r:var(--pal-${p}-rgb);--k:var(--pal-${p}-text)`;
const _scrIsOld=r=>!r.star&&Date.now()-r.created>SCRAP_OLD_MS;
// 글은 첫 줄이 기본 제목(서버 quick_scrap의 v_first와 같게) — 고친 제목만 title에 저장
const _scrFirst=r=>(r.body||'').trim().split('\n')[0].replace(/\s+/g,' ').trim().slice(0,300).trim();
const _scrOwn=r=>r.kind==='text'&&r.title&&r.title!==_scrFirst(r)?r.title:''; // 글에 따로 붙인 제목
const _scrRest=r=>_scrOwn(r)?r.body||'':(r.body||'').trim().split('\n').slice(1).join('\n').trim(); // 제목 아래에 보일 나머지 글
const _scrTitle=r=>r.kind==='text'?_scrOwn(r)||_scrFirst(r):r.title||(r.url||'').replace(/^https?:\/\/(www\.)?/,'');
function setMemoMode(m){
  if(_memoMode===m)return;
  _memoMode=m;
  const sc=m==='scrap',show=(id,on)=>{document.getElementById(id).style.display=on?'':'none';};
  document.querySelectorAll('#memo-mode>span').forEach(e=>e.classList.toggle('on',e.dataset.m===m));
  show('memo-list',!sc);show('scrap-pane',sc);show('memo-photo-btn',!sc);show('memo-archive-btn',!sc);show('scrap-star-btn',sc);
  if(sc)clearMemoPhotoPreview();
  document.getElementById('memo-inline-inp').placeholder=sc?'링크나 글을 붙여 넣으세요':'메모를 입력하세요';
  if(sc){_scrCat='all';_scrStar=false;_scrShown=SCRAP_PAGE;_scrFresh=_scrOpen=null;renderScraps();syncRowsDown('scrap').then(_scrFillTitles);}
}
function _scrDay(ms){
  const dk=dateKey(new Date(ms)),t=new Date(),y=new Date();y.setDate(y.getDate()-1);
  if(dk===dateKey(t))return '오늘';if(dk===dateKey(y))return '어제';
  const d=new Date(ms);return `${d.getFullYear()!==t.getFullYear()?d.getFullYear()+'. ':''}${d.getMonth()+1}. ${d.getDate()}.`;
}
function renderScraps(){
  const box=document.getElementById('scrap-list');if(!box||_memoMode!=='scrap')return;
  const all=[...rowGet('scrap')].sort((a,b)=>b.created-a.created),oldN=all.filter(_scrIsOld).length,old=_scrCat==='old';
  // 필터는 아이콘 한 줄 — 고른 것만 그 색으로 바뀌고 이름이 나옴. 미분류·오래된 것은 있을 때만 아래 작은 줄에
  document.getElementById('scrap-filter').innerHTML=[['all',{label:'전체',icon:'ti-list',pal:'pink'}],...Object.entries(SCRAP_CATS)].map(([k,c])=>`<button type="button" class="${_scrCat===k?'on':''}" style="${_scrVar(c.pal)}" aria-label="${c.label}" aria-pressed="${_scrCat===k}" title="${c.label}" onclick="setScrapCat('${k}')"><i class="ti ${c.icon}" aria-hidden="true"></i>${_scrCat===k?c.label:''}</button>`).join('');
  const noneN=all.filter(r=>!SCRAP_CATS[r.cat]).length,stat=[];
  if(noneN||_scrCat==='none')stat.push(['none','미분류 '+noneN]);
  if(oldN||old)stat.push(['old','오래된 것 '+oldN]);
  const st=document.getElementById('scrap-stat');st.style.display=stat.length?'':'none';
  st.innerHTML=stat.map(([k,l])=>`<button type="button" class="${_scrCat===k?'on':''}" aria-pressed="${_scrCat===k}" onclick="setScrapCat(_scrCat==='${k}'?'all':'${k}')">${l}</button>`).join('<span aria-hidden="true">·</span>')+(old&&oldN?'<button type="button" class="clr" onclick="clearOldScraps()">모두 지우기</button>':'');
  const sb=document.getElementById('scrap-star-btn');sb.classList.toggle('on',_scrStar);sb.firstElementChild.className=`ti ti-star${_scrStar?'-filled':''} ico-sz-15`;
  const list=all.filter(r=>old?_scrIsOld(r):(_scrCat==='all'||(_scrCat==='none'?!SCRAP_CATS[r.cat]:r.cat===_scrCat))&&(!_scrStar||r.star));
  let h=list.slice(0,_scrShown).map(r=>{
    const c=_scrMeta(r.cat),id=escapeAttr(r.cid),text=r.kind==='text',href=text?'':safeUrl(r.url);
    const inner=`<i class="ti ${c.icon}" aria-hidden="true"></i><span class="scr-tx"><span class="scr-t${_scrOpen===r.cid?' open':''}">${escapeHtml(_scrTitle(r))}</span><span class="scr-s">${r.star?'<i class="ti ti-star-filled" aria-label="별 붙임"></i>':''}<span>${escapeHtml((text?'글':r.site||'링크')+' · '+_scrDay(r.created))}</span></span>${text&&_scrOpen===r.cid&&_scrRest(r)?`<span class="scr-n scr-b">${escapeHtml(_scrRest(r))}</span>`:''}${r.note?`<span class="scr-n">${escapeHtml(r.note)}</span>`:''}</span>`;
    const main=href?`<a class="scr-main" href="${href}" target="_blank" rel="noopener">${inner}</a>`:`<div class="scr-main" data-a="open">${inner}</div>`;
    const btns=old?`<button type="button" class="scr-ib" data-a="keep" aria-label="별 붙여서 계속 두기" style="color:var(--pal-yellow-text);"><i class="ti ti-star" aria-hidden="true"></i></button><button type="button" class="scr-ib" data-a="del" aria-label="삭제" style="color:var(--pal-rose-text);"><i class="ti ti-trash" aria-hidden="true"></i></button>`
      :`<button type="button" class="scr-ib" data-a="menu" aria-label="메뉴"><i class="ti ti-dots" aria-hidden="true"></i></button>`;
    const pick=_scrFresh===r.cid?`<div class="scr-pick">${Object.entries(SCRAP_CATS).map(([k,x])=>`<button type="button" data-a="cat" data-k="${k}">${x.label}</button>`).join('')}</div>`:'';
    return `<div class="scr-row" data-cid="${id}" style="${_scrVar(c.pal)}"><div class="scr-line">${main}${btns}</div>${pick}</div>`;
  }).join('');
  if(!list.length)h=`<div class="scr-empty">${old?'정리할 것이 없어요':_scrStar?'별 붙인 것이 없어요':'아직 모은 것이 없어요'}</div>`;
  if(list.length>_scrShown)h+=`<button type="button" class="scr-more" onclick="moreScraps()">${list.length-_scrShown}개 더 보기</button>`;
  box.innerHTML=h;
  box.classList.toggle('tall',!stat.length);box.classList.toggle('few',all.length<5); // 처음 몇 개일 때는 빈칸이 크지 않게
  if(!box.dataset.wired){box.dataset.wired='1';box.addEventListener('click',_scrClick);}
}
function _scrClick(e){
  const b=e.target.closest('[data-a]'),row=e.target.closest('.scr-row');if(!b||!row)return;
  const cid=row.dataset.cid,a=b.dataset.a;
  if(a==='open'){_scrOpen=_scrOpen===cid?null:cid;renderScraps();}
  else if(a==='menu'){_scrSheetCid=cid;renderScrapSheet();openSheet('scrap-sheet');}
  else if(a==='keep'){rowPut('scrap',cid,{star:true});renderScraps();showUndoAction('별을 붙여 계속 둬요',()=>{rowPut('scrap',cid,{star:false});renderScraps();});}
  else if(a==='del')deleteScraps([cid]);
  else if(a==='cat'){rowPut('scrap',cid,{cat:b.dataset.k});_scrFresh=null;renderScraps();}
}
function setScrapCat(k){_scrCat=k;if(k==='old')_scrStar=false;_scrShown=SCRAP_PAGE;_scrFresh=null;renderScraps();document.getElementById('scrap-list').scrollTop=0;}
function toggleScrapStarOnly(){_scrStar=!_scrStar;if(_scrCat==='old')_scrCat='all';_scrShown=SCRAP_PAGE;renderScraps();}
function moreScraps(){_scrShown+=SCRAP_PAGE;renderScraps();}
function clearOldScraps(){deleteScraps(rowGet('scrap').filter(_scrIsOld).map(r=>r.cid));}
function deleteScraps(cids){
  const rows=rowGet('scrap').filter(r=>cids.includes(r.cid)).map(r=>({...r}));if(!rows.length)return;
  rows.forEach(r=>rowDel('scrap',r.cid));renderScraps();
  showUndoAction(rows.length>1?`${rows.length}개를 지웠어요`:'지웠어요',()=>{rows.forEach(({cid,...r})=>rowPut('scrap',cid,r));renderScraps();});
}
// 붙여 넣은 글에 링크가 있으면 링크(나머지 글은 내 메모), 없으면 글로 저장. 분류를 보고 있으면 그 분류로, 아니면 바로 아래에서 고르게 함
function submitScrap(){
  const inp=document.getElementById('memo-inline-inp'),v=inp.value.trim();if(!v)return;
  inp.value='';inp.style.height='';
  const m=v.match(/https?:\/\/[^\s<>"']+/),cid=genCid(),cat=SCRAP_CATS[_scrCat]?_scrCat:null,p={created:Date.now(),cat};
  if(m){
    const url=m[0].replace(m[0].includes('(')?/[,.\]]+$/:/[),.\]]+$/,'');let site='';try{site=new URL(url).hostname.replace(/^(www|m)\./,'');}catch(e){}
    Object.assign(p,{kind:'link',url,site,note:v.replace(m[0],' ').replace(/\s+/g,' ').trim()||null});
  }else Object.assign(p,{kind:'text',body:v});
  rowPut('scrap',cid,p);
  if(!cat)_scrCat='all';
  _scrStar=false;_scrFresh=cat?null:cid;renderScraps();document.getElementById('scrap-list').scrollTop=0;
  _scrFillTitles();
}
// 제목이 빈 링크는 서버 함수 scrap-title로 채움 — 앱을 켠 동안 링크마다 한 번만, 저장한 지 3일 안의 것만(막힌 사이트를 계속 두드리지 않게)
const _scrTried=new Set();
async function _scrFillTitles(){
  if(!navigator.onLine)return;
  const list=rowGet('scrap').filter(r=>r.kind==='link'&&r.url&&!r.title&&!_scrTried.has(r.cid)&&Date.now()-r.created<3*86400000).slice(0,6);
  for(const r of list){
    _scrTried.add(r.cid);
    try{
      const res=await _fetchWithTimeout(SUPA_URL+'/functions/v1/scrap-title',{method:'POST',headers:supaHeaders({'Content-Type':'application/json'}),body:JSON.stringify({url:r.url})},12000);
      const d=res.ok?await res.json():null,cur=rowFind('scrap',r.cid);
      if(d&&d.title&&cur&&!cur.title){rowPut('scrap',r.cid,{title:d.title});renderScraps();}
    }catch(e){}
  }
}
function renderScrapSheet(){
  const r=rowFind('scrap',_scrSheetCid),el=document.getElementById('scrap-sheet-body');if(!r)return closeSheet('scrap-sheet');
  el.innerHTML=`<textarea class="h ed" id="scrap-title-inp" rows="1" aria-label="제목" placeholder="제목" autocomplete="off" oninput="_scrFit(this)" onkeydown="if(event.key==='Enter'&&!event.isComposing){event.preventDefault();this.blur();}" onchange="scrapSheetTitle(this.value)">${escapeHtml(_scrTitle(r))}</textarea>${r.kind==='text'&&_scrRest(r)?`<div class="h b">${escapeHtml(_scrRest(r))}</div>`:''}<div class="s">${escapeHtml((r.kind==='text'?'글':r.site||'링크')+' · '+_scrDay(r.created))}</div>
    <div class="scr-cats">${Object.entries(SCRAP_CATS).map(([k,c])=>`<button type="button" class="${r.cat===k?'on':''}" style="${_scrVar(c.pal)}" onclick="scrapSheetCat('${k}')"><i class="ti ${c.icon}" aria-hidden="true"></i>${c.label}</button>`).join('')}</div>
    <input class="scr-note" id="scrap-note-inp" aria-label="내 메모" placeholder="왜 저장했는지 한 줄 (선택)" autocomplete="off" value="${escapeAttr(r.note||'')}" onchange="scrapSheetNote(this.value)">
    <div class="sheet-item" onclick="scrapSheetStar()"><i class="ti ti-star${r.star?'-filled':''}" style="font-size:18px;color:rgb(215,165,15);" aria-hidden="true"></i>${r.star?'계속 둘 것으로 표시됨':'계속 둘 것으로 표시'}</div>
    <div class="sheet-item" onclick="scrapSheetTodo()"><i class="ti ti-checklist" style="font-size:18px;color:var(--ts);" aria-hidden="true"></i>할 일로 보내기</div>
    <div class="sheet-item del" onclick="scrapSheetDelete()"><i class="ti ti-trash" style="font-size:18px;color:var(--pal-rose-text);" aria-hidden="true"></i>삭제</div>`;
  const t=document.getElementById('scrap-title-inp');if(t)requestAnimationFrame(()=>_scrFit(t));
}
// 제목은 눌러서 바로 고침 — 줄 수에 맞춰 높이가 늘어남. 비우면 링크는 원래대로, 글은 첫 줄로
function _scrFit(t){t.style.height='auto';t.style.height=t.scrollHeight+'px';}
function scrapSheetTitle(v){
  const r=rowFind('scrap',_scrSheetCid);if(!r)return;
  v=v.replace(/\s+/g,' ').trim();
  if(r.kind==='text'){if(v===_scrFirst(r))v='';if(v!==(r.title||''))_scrPatch({title:v||null});}
  else if(v&&v!==_scrTitle(r))_scrPatch({title:v});
  const t=document.getElementById('scrap-title-inp');if(t){t.value=_scrTitle(rowFind('scrap',_scrSheetCid));_scrFit(t);}
}
function _scrPatch(p){rowPut('scrap',_scrSheetCid,p);renderScraps();}
function scrapSheetCat(k){const r=rowFind('scrap',_scrSheetCid);if(!r)return;_scrPatch({cat:r.cat===k?null:k});if(_scrFresh===r.cid){_scrFresh=null;renderScraps();}renderScrapSheet();}
function scrapSheetNote(v){if(rowFind('scrap',_scrSheetCid))_scrPatch({note:v.trim()||null});}
function scrapSheetStar(){const r=rowFind('scrap',_scrSheetCid);if(!r)return;_scrPatch({star:!r.star});renderScrapSheet();}
// 할 일에는 제목과 링크(글 스크랩은 제목만) — 조각 구분자(/ >)와 줄바꿈은 빼서 조각으로 쪼개지지 않게. 스크랩은 그대로 남음
function scrapSheetTodo(){
  const r=rowFind('scrap',_scrSheetCid);closeSheet('scrap-sheet');if(!r)return;
  const text=(r.kind==='text'?_scrTitle(r):r.title||r.site||'스크랩 보기').replace(/[\/>\s]+/g,' ').trim().slice(0,60),dk=dateKey(getLogicalDate()),todos=getTodos(dk);
  todos.push({text,done:false,created:Date.now(),timeSection:'none',cid:genCid(),strikeParts:[],strikeTimes:{},...(r.kind!=='text'&&r.url?{link:r.url}:{})});
  saveTodos(dk,todos);if(dk===dateKey(currentDate))renderTodos();
  showToast('오늘 할 일에 넣었어요');
}
function scrapSheetDelete(){closeSheet('scrap-sheet');deleteScraps([_scrSheetCid]);}
function memoEditSwipe(i){
  closeSheet('memo-sheet');
  const dk=dateKey(currentDate),m=getMemos(dk)[i];
  document.getElementById('memo-edit-inp').value=m?.text||'';
  document.getElementById('memo-edit-time-inp').value=m?.time||'';
  document.getElementById('memo-edit-modal').dataset.editIdx=i;pinTarget('memoEdit',getMemos(dk),i);
  // 사진 상태 초기화 — 모달 열 때마다 이전 편집 잔여 상태(취소하고 나간 경우 등)가 남지 않도록
  if(_memoEditPendingPhoto&&_memoEditPendingPhoto.localUrl)URL.revokeObjectURL(_memoEditPendingPhoto.localUrl);
  _memoEditPendingPhoto=null;
  _memoEditRemovePhoto=false;
  _memoEditCurrentPhotoUrl=m?.photoUrl||m?.photoLocalUrl||null;
  renderMemoEditPhotoPreview(_memoEditCurrentPhotoUrl);
  openModal('memo-edit-modal');setTimeout(()=>document.getElementById('memo-edit-inp').focus(),100);
}
// 삭제한 메모의 사진 정리(감사 P3-10, 6-5) — 예전엔 실행취소 4초 안에 다른 메모를 또 지우면 앞 메모의 사진 정리가
// 잊혔고, 4초 안에 앱을 닫아도 사진이 R2에 남았음. 이제 지우는 즉시 사진을 삭제 대기열(영구 저장)에 넣고,
// 실행취소하면 빼며, 앞 메모가 아직 대기 중이면 새 삭제 때 바로 확정 처리함.
function _finalizeDeletedMemoPhoto(){
  const purl=_deletedMemo&&_deletedMemo.memo&&_deletedMemo.memo.photoUrl;
  if(!purl)return;
  _deletePhotoFromR2(purl).then(()=>_unqueuePhotoR2Delete(purl)).catch(err=>console.error('R2 사진 삭제 실패, 재시도 대기',err));
}
function _unqueuePhotoR2Delete(url){const list=(S.get(R2_DEL_QUEUE_KEY)||[]).filter(u=>u!==url);S.set(R2_DEL_QUEUE_KEY,list);}
function memoDelSwipe(i){
  closeSheet('memo-sheet');
  const dk=dateKey(currentDate),memos=getMemos(dk);
  if(_deletedMemo){clearTimeout(_undoTimer);_finalizeDeletedMemoPhoto();}
  _deletedMemo={memo:memos[i],idx:i,dk};
  if(memos[i]&&memos[i].photoUrl)_queuePhotoR2Delete(memos[i].photoUrl);
  if(memos[i])addDelPending('memos',dk,memos[i].cid);
  memos.splice(i,1);saveMemos(dk,memos);renderMemos();showUndo();
}
function _memoSheetIdx(){return _memoSwipeIdx<0?-1:resolveTarget('memoSheet',getMemos(dateKey(currentDate)),_memoSwipeIdx);}
function memoSheetEdit(){const i=_memoSheetIdx();if(i>=0)memoEditSwipe(i);else closeSheet('memo-sheet');}
function memoSheetDelete(){const i=_memoSheetIdx();if(i>=0)memoDelSwipe(i);else closeSheet('memo-sheet');}
function cancelMemoEdit(e){
  if(_memoEditPendingPhoto&&_memoEditPendingPhoto.localUrl)URL.revokeObjectURL(_memoEditPendingPhoto.localUrl);
  _memoEditPendingPhoto=null;_memoEditRemovePhoto=false;_memoEditCurrentPhotoUrl=null;
  closeModal('memo-edit-modal',e);
}
function confirmMemoEdit(){
  const text=document.getElementById('memo-edit-inp').value.trim();
  const time=padTime(document.getElementById('memo-edit-time-inp').value);
  let i=parseInt(document.getElementById('memo-edit-modal').dataset.editIdx||'0');
  if(i>=0){i=resolveTarget('memoEdit',getMemos(dateKey(currentDate)),i);if(i<0){cancelMemoEdit();return;}}
  if(i===-1){ // 홈에서 연 새 메모 — 내용(글 또는 사진)이 있을 때만 저장
    const ndk=document.getElementById('memo-edit-modal').dataset.newDk||dateKey(getLogicalDate());
    const photo=_memoEditPendingPhoto;
    if(text||photo){
      const nm=getMemos(ndk);
      const item={text,time:time||pad(new Date().getHours())+':'+pad(new Date().getMinutes()),created:Date.now(),cid:genCid()};
      if(photo){item.photoLocalUrl=photo.localUrl;item.photoStatus='pending_upload';S.set(S.key('memos_pending',ndk),true);}
      nm.push(item);
      saveMemos(ndk,nm);
      if(photo)queueMemoPhotoUpload(ndk,item.cid,photo.blob,photo.ext);
      showToast('메모를 남겼어요');
    }
    closeModal('memo-edit-modal');
    _memoEditPendingPhoto=null;_memoEditRemovePhoto=false;_memoEditCurrentPhotoUrl=null;
    if(document.getElementById('memo-list'))renderMemos();
    return;
  }
  const dk=dateKey(currentDate),memos=getMemos(dk);
  const m=memos[i];
  if(m){
    m.text=text;if(time)m.time=time;
    const oldPhotoUrl=m.photoUrl; // 새 업로드 성공 후 지우기 위해 보관(선삭제 금지 — 업로드 실패 시 기존 사진 보존)
    if(_memoEditPendingPhoto){
      // 신규 첨부 또는 교체 — 로컬은 즉시 미리보기로 반영, 실제 업로드는 큐를 통해 비동기 진행
      m.photoLocalUrl=_memoEditPendingPhoto.localUrl;
      m.photoStatus='pending_upload';
      m.photoUrl=null; // 새 사진 업로드가 끝나야 확정 URL이 채워짐(그 전까지 이전 URL을 남겨두면 화면에 옛 사진이 보임)
      S.set(S.key('memos_pending',dk),true);
      queueMemoPhotoUpload(dk,m.cid,_memoEditPendingPhoto.blob,_memoEditPendingPhoto.ext,
        // 교체 케이스: 새 사진 업로드가 성공했을 때만 이전 사진을 R2에서 지움(실패 시 기존 사진 보존)
        oldPhotoUrl?(err)=>{if(!err)_deletePhotoFromR2(oldPhotoUrl).catch(e=>{console.error('R2 이전 사진 삭제 실패, 재시도 대기',e);_queuePhotoR2Delete(oldPhotoUrl);});}:undefined
      );
    }else if(_memoEditRemovePhoto){
      // 기존 사진만 제거 — 업로드할 새 파일이 없으니 바로 필드 정리 + R2 삭제
      m.photoUrl=null;delete m.photoLocalUrl;delete m.photoStatus;delete m.photoErrorMsg;
      if(oldPhotoUrl){_deletePhotoFromR2(oldPhotoUrl).catch(err=>{console.error('R2 사진 삭제 실패, 재시도 대기',err);_queuePhotoR2Delete(oldPhotoUrl);});}
    }
  }
  saveMemos(dk,memos);closeModal('memo-edit-modal');renderMemos();
  _memoEditPendingPhoto=null;_memoEditRemovePhoto=false;_memoEditCurrentPhotoUrl=null;
}
function showUndo(){
  clearTimeout(_undoTimer);
  const t=document.getElementById('undo-toast');t.classList.add('on');
  _undoTimer=setTimeout(()=>{
    t.classList.remove('on');
    // 실행취소 유예시간(4초)이 지나 삭제가 확정된 시점 — 사진이 있던 메모라면 R2 원본도 함께 정리.
    // 실패하면(오프라인/Worker 장애 등) 대기열에 남겨 다음 접속 때 자동 재시도.
    _finalizeDeletedMemoPhoto();
    _deletedMemo=null;
  },4000);
}
function undoMemo(){
  if(!_deletedMemo)return;
  const memos=getMemos(_deletedMemo.dk);
  if(_deletedMemo.memo)removeDelPending('memos',_deletedMemo.dk,_deletedMemo.memo.cid);
  if(_deletedMemo.memo&&_deletedMemo.memo.photoUrl)_unqueuePhotoR2Delete(_deletedMemo.memo.photoUrl);
  memos.splice(_deletedMemo.idx,0,_deletedMemo.memo);
  saveMemos(_deletedMemo.dk,memos);_deletedMemo=null;
  document.getElementById('undo-toast').classList.remove('on');renderMemos();
}
// 날짜 전환 공용 헬퍼 — currentDate를 dk로 바꾸고 오늘탭으로 전환(월간탭 상세보기 등 여러 진입점에서 공유).
function _gotoDailyTab(dk){
  const parts=dk.split('-').map(Number);
  currentDate=new Date(parts[0],parts[1]-1,parts[2]);
  updateDateUI();
  document.querySelectorAll('.vtab').forEach(t=>t.classList.toggle('on',t.dataset.v==='daily'));
  document.querySelectorAll('.view').forEach(vw=>vw.classList.toggle('on',vw.id==='v-daily'));
  document.querySelector('.scroll').scrollTop=0;
  loadDaily();
}
// 월간탭 상세보기 "오늘탭에서 보기" 칩.
function jumpToDailyTab(dk){
  _gotoDailyTab(dk);
}
// 사진메모 모아보기 — localStorage 전체를 훑어
// 사진이 첨부된 메모만 모아 최신순 그리드로 보여줌. 썸네일은 오늘탭 목록과 동일하게
// placeholder→로드완료 페이드인 방식으로 깜빡임 없이 표시.
function openPhotoArchive(){
  const resEl=document.getElementById('photo-archive-results');
  const results=[];
  for(let i=0;i<localStorage.length;i++){
    const k=localStorage.key(i);
    if(!k||!k.startsWith('memos:'))continue;
    const dk=k.slice('memos:'.length);
    getMemos(dk).forEach(m=>{
      const src=m.photoUrl||m.photoLocalUrl;
      if(src)results.push({dk,time:m.time||'',text:m.text||'',src});
    });
  }
  results.sort((a,b)=>(b.dk+(b.time||'')).localeCompare(a.dk+(a.time||'')));
  // 6-1: 기기에 없는 날짜의 사진 메모는 서버에서 받아 합친 뒤 다시 그림(처음 한 번만)
  if(!openPhotoArchive._serverMerged&&navigator.onLine){
    supaFetch('memos?photo_url=not.is.null&select=date_key,memo_time,text,photo_url').then(rows=>{
      if(!Array.isArray(rows))return;
      const have=new Set(results.map(r=>r.src));
      const add=rows.filter(r=>r.photo_url&&!have.has(r.photo_url));
      if(!add.length)return;
      openPhotoArchive._extra=add.map(r=>({dk:r.date_key,time:r.memo_time||'',text:r.text||'',src:r.photo_url}));
      openPhotoArchive._serverMerged=true;
      if(document.getElementById('photo-archive-modal')?.classList.contains('on'))openPhotoArchive();
    });
  }
  if(openPhotoArchive._extra){
    const have=new Set(results.map(r=>r.src));
    openPhotoArchive._extra.forEach(r=>{if(!have.has(r.src))results.push(r);});
    results.sort((a,b)=>(b.dk+(b.time||'')).localeCompare(a.dk+(a.time||'')));
  }
  if(!results.length){
    resEl.innerHTML='<div class="photo-archive-empty">아직 사진메모가 없어요</div>';
  }else{
    resEl.innerHTML=results.map((r,i)=>`<div class="photo-archive-thumb" onclick="openPhotoArchiveItem(${i})">
      <div class="photo-archive-thumb-ph"><i class="ti ti-photo" aria-hidden="true"></i></div>
      <img src="${safeUrl(r.src)}" alt="" loading="lazy" onload="this.classList.add('loaded');this.previousElementSibling.classList.add('hide');" onerror="this.previousElementSibling.classList.add('hide');">
    </div>`).join('');
    _photoArchiveResults=results;
  }
  openModal('photo-archive-modal');
}
let _photoArchiveResults=[];
let _photoArchiveIdx=-1; // 뷰어에서 현재 보고 있는 사진의 _photoArchiveResults 내 인덱스 — 좌우 넘기기 기준
function openPhotoArchiveItem(i){
  const r=_photoArchiveResults[i];if(!r)return;
  // 그리드 모달(z-index 9999)을 닫지 않고 그대로 둔 채 뷰어(z-index 10001)를 그 위에 연다 —
  // 뷰어를 닫으면(closePhotoViewer) 자연스럽게 그리드로 돌아가도록 하기 위함.
  _photoArchiveIdx=i;
  const d=parseDk(r.dk);
  const meta=`${d.getMonth()+1}월 ${d.getDate()}일 ${DAYS[d.getDay()]}요일 · ${r.time||''}`;
  openPhotoViewer(r.src,r.text,meta);
}

// ══════════════════════════════════════════════════════════
// ██ 주간탭 (1/1) ██
// ══════════════════════════════════════════════════════════
// ── WEEKLY CHALLENGE
const WC_DAYS=['M','T','W','T','F','S','S'];
const WC_COLORS=[
  'var(--pal-pink-bg)', // 월 — 핑크
  'var(--pal-orange-bg)', // 화 — 오렌지
  'var(--pal-yellow-bg)', // 수 — 옐로
  'var(--pal-mint-bg)', // 목 — 민트
  'var(--pal-sky-bg)', // 금 — 스카이
  'var(--pal-lavender-bg)', // 토 — 라벤더
  'var(--pal-rose-bg)', // 일 — 로즈(팔레트에 라일락 없어 대체)
];
const WC_COLORS_TEXT=[
  'var(--pal-pink-text)','var(--pal-orange-text)','var(--pal-yellow-text)','var(--pal-mint-text)',
  'var(--pal-sky-text)','var(--pal-lavender-text)','var(--pal-rose-text)'
];
const WC_COLORS_BORDER=[
  'var(--pal-pink-border)','var(--pal-orange-border)','var(--pal-yellow-border)','var(--pal-mint-border)',
  'var(--pal-sky-border)','var(--pal-lavender-border)','var(--pal-rose-border)'
];
function getWChallenge(wk){return S.get('wchallenge_'+wk)||[];}
// 요일 체크/텍스트 입력 즉시 서버 반영 — 예전엔 pending 플래그만 세우고 실제 업로드는
// 탭 전환(syncOnTabEnter)이나 2분 주기 syncAll에 맡겼는데, PC/모바일 1인 양방향 사용 환경에서
// "체크했는데 바로 다른 기기에 안 보임" 문제가 있었음. apiSearchDebounce(TMDB 검색창)와 동일한
// clearTimeout+setTimeout 디바운스 패턴을 재사용 — 연속 클릭/타이핑 중엔 요청을 쌓지 않고,
// 입력이 800ms 멈췄을 때 한 번만 서버로 올린다. 주(wk)별로 타이머를 분리해서 다른 주 데이터가
// 섞이지 않게 함. pending 플래그는 그대로 유지 — 업로드 도중 오프라인 전환 등으로 실패해도
// 기존 안전망(탭 전환/주기 동기화)이 재시도해준다.
const _wchallengeSyncTimers={};
function saveWChallenge(wk,data){
  S.set('wchallenge_'+wk,data);
  S.set('wchallenge_pending_'+wk,true);
  clearTimeout(_wchallengeSyncTimers[wk]);
  _wchallengeSyncTimers[wk]=setTimeout(()=>{
    if(navigator.onLine)autoSync('wchallenge','wchallenge_'+wk);
  },800);
}

function lastWeekKey(){const d=new Date();d.setDate(d.getDate()-7);return weekKey(d);}
// 주간 리뷰 "목표 돌아보기" 칸 — 그 주 지정했던 챌린지 회고(프롬프트는 예전 그대로).
// 단순 달성일수(X/7일) 나열이 아니라, 그 주 메모 원문에서 각 챌린지와 관련된 노력의 흔적을 찾아 코멘트함.
async function buildChallengeReviewHtml(wk){
  const items=getWChallenge(wk).filter(it=>it.text&&it.text.trim());
  if(!items.length)return '<div class="sheet-loading-msg">지난주에 지정한 목표가 없었어요</div>';
  const key=getClaudeKey();
  if(!key)return '<div class="sheet-loading-msg">설정에서 Claude API 키를 입력하면 분석을 받을 수 있어요</div>';

  // 그 주(월~일) 7일치 메모를 요일별로 고르게 샘플링(예전 일요일 주간 요약과 같은 방식)
  const evenSample=(arr,n)=>{
    if(arr.length<=n)return arr;
    const result=[];
    for(let i=0;i<n;i++){
      const idx=Math.round(i*(arr.length-1)/(n-1));
      result.push(arr[idx]);
    }
    return [...new Set(result)];
  };
  const [wy,wmo,wd]=wk.replace('week:','').split('-').map(Number);
  const weekStart=new Date(wy,wmo-1,wd);
  const allMemosWithDay=[];
  let onelineCount=0;
  for(let i=0;i<7;i++){
    const d=new Date(weekStart);d.setDate(weekStart.getDate()+i);
    const dk=dateKey(d);
    const dayName=DAYS[d.getDay()]+'요일';
    const dayTexts=getMemos(dk).map(m=>m.text).filter(Boolean);
    evenSample(dayTexts,8).forEach(t=>allMemosWithDay.push(`${dayName}: ${t}`));
    if(getDailyOneLine(dk).trim())onelineCount++;
  }

  const challengeText=items.map(it=>`"${it.text}" — ${it.days.filter(Boolean).length}/7일 체크`).join('\n');
  const dataContext=[
    getUserProfileContext(),
    `지난주(월~일) 지정했던 목표:\n${challengeText}`,
    allMemosWithDay.length?`지난주 메모 (요일별로 시간대 고르게 샘플링):\n${allMemosWithDay.join('\n')}`:'지난주 메모 없음',
    `하루한줄 작성일: ${onelineCount}/7일`
  ].filter(Boolean).join('\n\n');

  const sys=`당신은 따뜻한 생활 코치예요. 지난주 지정했던 목표(챌린지)들을 돌아보는 짧은 코멘트를 작성해요.
${RHYTHM_CAT_GUIDE}

**핵심 분석 방식(가장 중요): 체크된 일수(X/7일)를 그대로 나열하지 마요. 대신 지난주 메모 원문을 뒤져서, 각 목표와 관련된 실제 노력이나 상황의 흔적을 찾아 구체적으로 언급해요.**
예: 목표가 "운동 주 3회"라면, 메모에 운동 가기 싫었던 마음, 운동 후 느낌, 컨디션 관련 언급이 있는지 찾아서 그 내용을 근거로 코멘트해요. "체크 표시상으로는 2회지만, 메모를 보니 실제로는 꾸준히 신경 쓰고 있었던 흔적이 보여요" 같은 식으로, 체크 숫자 너머의 진짜 노력을 짚어줘요.
목표와 직접 관련된 메모가 없는 항목은 억지로 연결짓지 말고, 체크 일수만 담백하게 언급하고 넘어가요. 없는 내용을 지어내지 마요.
메모 문장을 통째로 따옴표 인용하지 마요. 목표당 정말 핵심적인 흔적 1~2개 정도만 구체적으로 짚어주고, 나머지는 따옴표 인용 없이 자연스러운 흐름으로 녹여서 풀어 써요.

각 목표당 1~2문장, 목표별로 줄바꿈해서 구분해요. 목표가 여러 개면 각각 다루되, 전체 분량은 목표 개수에 비례해서 조절해요(과하게 길어지지 않게).

**첫 줄은 반드시 지난주 목표 이행 전체를 관통하는 짧은 헤드라인 한 줄이에요(예: "쉽지 않았지만 나름의 리듬을 찾아간 한 주였어요").** 개별 목표 나열이 아니라 전체를 한 문장으로 요약하는 톤. 이 헤드라인 줄 다음에 목표별 코멘트 줄들이 이어져요.

톤 규칙:
- 체크 일수가 낮아도 "실패", "부족", "아쉽다" 같은 부정적 평가 금지. 노력의 흔적이 있다면 그걸 우선 짚어주고, 다음 시도를 위한 담백한 제안으로 마무리.
- 반드시 ~해요, ~이에요, ~어요 체의 정감있는 존댓말만 사용. 반말 절대 금지. 이름 호칭 없음
- 이모지 최대 1개, 전체 응답 순수 텍스트만 (마크다운 기호 없이)

**출력 형식(반드시 준수): 첫 줄에 헤드라인, 그 다음 줄부터 목표별 코멘트.**`;

  const reply=await callClaude(sys,[{role:'user',content:dataContext}],700);
  if(!reply||reply.startsWith('__ERR__'))return null;
  const lines=reply.trim().split('\n').filter(l=>l.trim());
  if(!lines.length)return null;
  const [headline,...rest]=lines;
  const headlineHtml=`<div style="margin:6px 0 10px;font-weight:600;color:var(--tp);font-size:var(--main-text-size);">${escapeHtml(headline)}</div>`;
  const bodyHtml=rest.map(l=>`<div style="margin:8px 0;">${l.trim()}</div>`).join('');
  return headlineHtml+bodyHtml;
}
// 주간 리뷰 "한 주의 결" 칸 — 그 주(월~일) 메모를 모두 모아 AI에 넘겨 화두/톤을 짧게 정리(프롬프트는 예전 메모 리포트 그대로).
// 월간(약 200개)보다 데이터량이 적당해(대개 30~50개) 요약이 뭉개지지 않음.
async function buildWeeklyMemoReportHtml(wk){
  const wkStart=new Date(wk.replace('week:',''));
  const key=getClaudeKey();
  const lines=[];
  for(let i=0;i<7;i++){
    const d=new Date(wkStart);d.setDate(wkStart.getDate()+i);
    const dk=dateKey(d);
    getMemos(dk).forEach(m=>{if(m.text&&m.text.trim())lines.push(`[${dk} ${m.time||''}] ${m.text.trim()}`);});
  }
  if(!lines.length)return '<div class="sheet-loading-msg">이번 주 남긴 메모가 없어요</div>';
  if(!key)return null;
  const dataContext=lines.join('\n');
  const sys=`당신은 사용자의 한 주 메모(일기 형식의 짧은 기록들)를 읽고, 지난 한 주에 어떤 화두나 감정 흐름이 있었는지
짚어주는 다정한 관찰자예요.
아래는 사용자가 지난 한 주(월~일) 동안 남긴 메모 전체예요. 시간순으로 나열되어 있어요.
지금은 그 주가 완전히 끝난 뒤, 그 다음 월요일에 이 리포트를 작성하는 시점이에요. 그러니 모든 내용을 반드시 과거형으로 서술하세요. "~할 예정이에요", "~준비를 다지고 있어요"처럼 아직 안 끝난 것처럼 쓰면 안 돼요 — 그 다짐이나 계획조차 이미 지난주에 있었던 일이니 "~하기로 했어요", "~준비를 다졌어요"처럼 지나간 일로 표현하세요.

이걸 바탕으로:
1. 지난 한 주에 자주 등장했거나 인상적이었던 화두/사건을 구체적으로 짚어주세요(단순히 "바빴다/피곤했다"로 뭉뚱그리지 말고, 실제로 어떤 일이 있었는지 담아서).
2. 주 초반부터 후반까지 흐름이나 톤이 어떻게 흘러갔는지(예: 초반엔 분주했지만 후반엔 여유를 찾음) 자연스럽게 서술하세요.
3. 전반적인 정서(여유로움, 바쁨, 설렘, 피로 등)를 마지막에 짧게 짚어주세요.

**출력 형식 — 반드시 아래 JSON 형식만 출력, 다른 텍스트 없이:**
{"headline":"짧은 헤드라인 한 줄, 과거형(예: '여행 준비로 바빴던 한 주였어요')","summary":"4-5문장 정도로 세심하게 풀어서 서술, 전부 과거형"}

과도하게 해석하거나 감정을 단정짓지 말고, 메모에 실제로 드러난 내용 위주로 담백하게 정리하세요.
특정 요일에 무엇을 적었는지 다시 설명하거나 인용하지 마세요(예: "월요일에는 ~라고 적으셨어요" 같은 문장 금지) — 개별 메모를 재확인해주는 게 아니라, 한 주 전체를 관통하는 흐름을 이야기하듯 풀어주세요.
이모지 최대 1개, 마크다운 기호 없이 순수 텍스트만.`;
  const reply=await callClaude(sys,[{role:'user',content:dataContext}],650);
  if(!reply||reply.startsWith('__ERR__'))return null;
  try{
    const cleaned=reply.trim().replace(/^```json\s*|```$/g,'');
    const data=JSON.parse(cleaned);
    return `<div style="margin:6px 0 4px;font-weight:600;color:var(--tp);font-size:var(--main-text-size);">${escapeHtml(data.headline||'')}</div>
      <div style="margin:6px 0;font-size:var(--main-text-size);line-height:1.6;color:var(--tp);">${escapeHtml(data.summary||'')}</div>`;
  }catch(e){return null;}
}

// 지난주에 지정한 목표가 하나라도 있는지(로컬 기준).
function hasLastWeekChallenge(){
  return getWChallenge(lastWeekKey()).some(it=>it&&it.text&&it.text.trim());
}
// 앱 동기화(initSync·주간탭 동기화)는 "이번 주" 목표만 내려받는다. 이 기기에 지난주 목표가 로컬에 없을 뿐 서버엔 있을 수 있으므로
// (새 기기·저장공간 초기화 직후 등) 월요일 자동 보충(목표 돌아보기 생성) 전에 로컬이 비어 있을 때만 서버를 한 번 확인해 받아 둔다.
// 확인이 끝난 주(성공·서버에 없음)는 같은 주에 다시 묻지 않고, 오프라인·실패는 완료로 치지 않아 다음 기회에 재시도한다.
let _lastWkChallengeProbedWk=null,_lastWkChallengeProbing=false;
async function _probeLastWeekChallenge(){
  const wk=lastWeekKey();
  if(hasLastWeekChallenge()||_lastWkChallengeProbing||_lastWkChallengeProbedWk===wk)return;
  if(typeof navigator!=='undefined'&&navigator.onLine===false)return;
  _lastWkChallengeProbing=true;
  try{
    const rows=await supaFetch(`goal_notes?note_key=eq.${encodeURIComponent('wchallenge_'+wk)}`);
    if(!rows)return; // 네트워크 실패 — 완료 처리하지 않음
    _lastWkChallengeProbedWk=wk;
    if(rows.length&&Array.isArray(rows[0].lines)&&!S.get('wchallenge_pending_'+wk)&&!hasLastWeekChallenge()){
      S.set('wchallenge_'+wk,rows[0].lines); // 로컬에 변경이 없을 때만 서버 값을 받아 둠(pending이면 로컬 우선)
    }
  }catch(e){}
  finally{_lastWkChallengeProbing=false;}
}
// 주간 목표 카드 제목줄 — 항상 일반 제목(2026-11-30: 월요일 "지난주 목표 돌아보기" 배너 폐지, 주간 리뷰는 일요일 22시 배너로 진입).
// 다음 주 목표는 주간탭을 다음 주로 넘겨(카드의 ›) 직접 적어둔다 — 별도 준비 시트·AI 제안은 없앴음.
function setupWeeklyChallengeToggle(){
  const titleEl=document.getElementById('wchallenge-title');
  if(!titleEl)return;
  titleEl.onclick=null;
  titleEl.style.cursor='default';
  titleEl.className='goal-section-title';
  titleEl.style.margin='0';
  titleEl.innerHTML='<i class="ti ti-flag-3" aria-hidden="true"></i> 주간 목표';
  titleEl.title='';
  renderWeeklyChallenge(weekKey(getWeeklyBase()),'weekly-goal-wrap');
  renderWeeklyStatBar();
}
function renderWeeklyChallenge(wk,containerId){
  wk=wk||weekKey(new Date());
  containerId=containerId||'weekly-goal-wrap';
  const wrap=document.getElementById(containerId);
  if(!wrap)return;
  wrap.innerHTML='';
  let items=getWChallenge(wk);
  if(!items.length)items=[{text:'',days:[false,false,false,false,false,false,false]}];

  function save(){
    const result=items.map(it=>({text:it.text,days:[...it.days]}));
    saveWChallenge(wk,result);
  }

  function renderItems(){
    wrap.innerHTML='';
    items.forEach((item,idx)=>{
      const row=document.createElement('div');row.className='wchallenge-item';

      // 텍스트 입력 행
      const inpRow=document.createElement('div');inpRow.className='wchallenge-inp-row';
      const inp=document.createElement('input');
      inp.className='wchallenge-inp';inp.type='text';
      inp.placeholder='이번 주 실천할 것...';inp.value=item.text||'';
      inp.autocomplete='off';
      inp.addEventListener('input',()=>{items[idx].text=inp.value;save();});
      inp.addEventListener('keydown',e=>{
        if(e.key==='Enter'){e.preventDefault();
          items.push({text:'',days:[false,false,false,false,false,false,false]});
          save();renderItems();
          setTimeout(()=>{const inps=wrap.querySelectorAll('.wchallenge-inp');if(inps[idx+1])inps[idx+1].focus();},50);
        }
      });
      const del=document.createElement('button');del.className='wchallenge-del';del.textContent='×';
      del.addEventListener('click',()=>{
        if(items.length===1){items[0]={text:'',days:[false,false,false,false,false,false,false]};save();renderItems();return;}
        items.splice(idx,1);save();renderItems();
      });
      inpRow.appendChild(inp);inpRow.appendChild(del);

      // 요일 체크 행
      const daysRow=document.createElement('div');daysRow.className='wchallenge-days';
      item.days.forEach((checked,di)=>{
        const btn=document.createElement('div');btn.className='wchallenge-day'+(checked?' on':'');
        btn.textContent=WC_DAYS[di];
        if(checked)btn.style.background=WC_COLORS[di];
        if(checked)btn.style.borderColor=WC_COLORS_BORDER[di];
        if(checked)btn.style.color=WC_COLORS_TEXT[di];
        btn.addEventListener('click',()=>{
          items[idx].days[di]=!items[idx].days[di];save();renderItems();
        });
        daysRow.appendChild(btn);
      });

      row.appendChild(inpRow);row.appendChild(daysRow);wrap.appendChild(row);
    });

    // 항목 추가는 입력창 Enter로만 처리 (상단 target-arrow 아이콘은 주간 목표 모아보기로 연결됨).
  }
  renderItems();
}

// ── GOAL NOTE
function renderGoalNote(containerId,storageKey,readOnly=false){
  const saved=getGoal(storageKey);
  const wrap=document.getElementById(containerId);if(!wrap)return;
  wrap.innerHTML='';
  const lines=saved.length?saved:[''];
  function addLine(val){
    const inp=document.createElement('input');
    inp.type='text';inp.className='goal-inp';inp.value=val||'';
    inp.autocomplete='off';
    if(readOnly){
      inp.readOnly=true;inp.style.opacity='0.55';inp.style.cursor='default';
      wrap.appendChild(inp);return;
    }
    inp.addEventListener('keydown',e=>{
      if(e.key==='Enter'){
        e.preventDefault();addLine('');
        const all=wrap.querySelectorAll('.goal-inp');all[all.length-1].focus();save();
      } else if(e.key==='Backspace'&&inp.value===''&&wrap.querySelectorAll('.goal-inp').length>1){
        e.preventDefault();const all=wrap.querySelectorAll('.goal-inp');const idx=Array.from(all).indexOf(inp);
        inp.remove();save();if(wrap.querySelectorAll('.goal-inp')[idx-1])wrap.querySelectorAll('.goal-inp')[idx-1].focus();
      }
    });
    inp.addEventListener('input',save);wrap.appendChild(inp);
  }
  function save(){const lines=Array.from(wrap.querySelectorAll('.goal-inp')).map(i=>i.value);saveGoal(storageKey,lines);}
  lines.forEach(v=>addLine(v));
}

// ── WEEK STRIP
// 날짜칩 링 — 그날 리듬 카테고리(kind:'manual')별 합산 시간 중 상위 4개만 비율로 재구성해 표시.
// 수면/식사(kind:'sleep'/'meal')는 카테고리 성격이 달라 이 요약 링 집계에서는 제외.
function _topRhythmCatsForRing(dk){
  const raw=computeRhythmBlocksRaw(dk);
  const nowMin=_nowMinIfToday(dk);
  const sums={}; // cat key -> 합산 분
  raw.forEach(function(b){
    if(b.kind!=='manual')return;
    const catKey=Object.keys(RHYTHM_CATS).find(function(k){return RHYTHM_CATS[k].color===b.color;});
    if(!catKey)return;
    let s=b.start,e=b.end;
    if(e==null)e=(nowMin!=null&&nowMin>s)?nowMin:s+1;
    if(e<=s)e=s+1;
    if(e>1440)e=1440;
    sums[catKey]=(sums[catKey]||0)+(e-s);
  });
  if(Object.keys(sums).length===0)return [];
  const top4=Object.keys(sums).sort(function(a,b){return sums[b]-sums[a];}).slice(0,4);
  const top4Total=top4.reduce(function(a,k){return a+sums[k];},0);
  return top4.map(function(k){return {color:RHYTHM_CATS[k].color,pct:sums[k]/top4Total*100};});
}
function _rhythmRingSvg(dk,dateNum,isToday){
  const segs=_topRhythmCatsForRing(dk);
  const r=13.5,circ=100; // pathLength=100 기준 퍼센트 그대로 사용
  let acc=0;
  let circles='<circle cx="17" cy="17" r="'+r+'" fill="none" stroke="var(--empty-bg)" stroke-width="4"/>';
  segs.forEach(function(seg){
    const len=seg.pct;
    circles+='<circle cx="17" cy="17" r="'+r+'" fill="none" stroke="'+seg.color+'" stroke-width="4" pathLength="'+circ+'" style="stroke-dasharray:'+len+' '+circ+';stroke-dashoffset:'+(-acc)+';transform:rotate(-90deg);transform-origin:17px 17px"/>';
    acc+=len;
  });
  return '<div class="ring-wrap"><svg viewBox="0 0 34 34" width="34" height="34">'+circles+'</svg><span class="ring-num'+(isToday?' today-num':'')+'">'+dateNum+'</span></div>';
}
// 주간탭 날짜칩(2026-12-11 개편) — 기존 리듬 링 칩 그대로 + 아래 해빗 점. 누르면 그날을 선택(아래 카드), '이 날로 가기'로 오늘탭 이동
let _wkSelDk=null;
function _wkSelKey(){
  const mon=getWeeklyMon();const dks=[];for(let i=0;i<7;i++){const d=new Date(mon);d.setDate(mon.getDate()+i);dks.push(dateKey(d));}
  if(_wkSelDk&&dks.includes(_wkSelDk))return _wkSelDk;
  const t=dateKey(new Date());
  if(dks.includes(t))return t;
  return t<dks[0]?dks[0]:dks[6];
}
function _habitOnDate(h,dOrDk){
  const d=typeof dOrDk==='string'?parseDk(dOrDk):dOrDk;
  return !!getHabitChecks(weekKey(d))[h.id+'-'+monIdx(d)];
}
function buildWeekStrip(){
  const now=new Date();
  const mon=getWeeklyMon();
  const strip=document.getElementById('week-strip');if(!strip)return;
  const sel=_wkSelKey();const tdk=dateKey(now);
  const habits=getActiveHabits();
  strip.innerHTML='';
  for(let i=0;i<7;i++){
    const d=new Date(mon);d.setDate(mon.getDate()+i);
    const today=d.toDateString()===now.toDateString();
    const dk=dateKey(d);
    const el=document.createElement('div');el.className='day-btn'+(today?' today':'')+(dk===sel?' sel':'')+(dk>tdk?' fut':'');
    const dots=habits.map(h=>'<span'+(_habitOnDate(h,d)?' style="background:rgba(var(--pal-'+(h.color||'pink')+'-rgb),0.95)"':'')+'></span>').join('');
    el.innerHTML=_rhythmRingSvg(dk,d.getDate(),today)+`<div class="day-name">${DAYS[d.getDay()]}</div>`+(habits.length?`<div class="day-hb">${dots}</div>`:'');
    el.addEventListener('click',()=>{
      const ae=document.activeElement;if(ae&&ae.closest&&ae.closest('#wk-day-card'))ae.blur();
      _wkSelDk=dk;refreshWeekBoard();
    });
    strip.appendChild(el);
  }
}
function wkGoDay(dk){
  currentDate=parseDk(dk);
  document.querySelectorAll('.vtab').forEach(t=>t.classList.toggle('on',t.dataset.v==='daily'));
  document.querySelectorAll('.view').forEach(vw=>vw.classList.toggle('on',vw.id==='v-daily'));
  updateDateUI();document.querySelector('.scroll').scrollTop=0;
}
// 선택한 날의 해빗 특징 한 줄 — 여러 개면 우선순위: 전부 달성 > 오랜만에 다시 > 3일+ 연속 > 이번 주 N번째 > 오래 쉬는 중 > 단순 달성
function _habitDayMsg(dk){
  const habits=getActiveHabits();if(!habits.length)return '';
  const d0=parseDk(dk);
  if(dk>dateKey(new Date()))return '';
  const nm=h=>`<b style="color:${getHabitColorText(h.color)}">${escapeHtml(h.name)}</b>`;
  const back=(n)=>{const d=new Date(d0);d.setDate(d0.getDate()-n);return d;};
  const done=habits.filter(h=>_habitOnDate(h,d0));
  if(done.length===habits.length&&habits.length>1)return '오늘 해빗 모두 달성했어요'.replace('오늘',dk===dateKey(new Date())?'오늘':'이날');
  const info=habits.map(h=>{
    const on=_habitOnDate(h,d0);
    let streak=0;if(on){while(streak<60&&_habitOnDate(h,back(streak)))streak++;}
    let gap=null;for(let n=1;n<=60;n++){if(_habitOnDate(h,back(n))){gap=n;break;}} // 그 전 마지막 체크까지 며칠
    let wcnt=0;if(on){for(let n=0;n<=monIdx(d0);n++)if(_habitOnDate(h,back(n)))wcnt++;}
    return {h,on,streak,gap,wcnt};
  });
  const pick=(arr,k)=>arr.sort((a,b)=>b[k]-a[k])[0];
  let c=info.filter(x=>x.on&&x.gap&&x.gap>=7);
  if(c.length){const x=pick(c,'gap');return `${nm(x.h)} · ${x.gap}일 만에 다시 했어요`;}
  c=info.filter(x=>x.on&&x.streak>=3);
  if(c.length){const x=pick(c,'streak');return `${nm(x.h)} · ${x.streak}일 연속 달성 중이에요`;}
  c=info.filter(x=>x.on&&x.wcnt>=2);
  if(c.length){const x=pick(c,'wcnt');return `${nm(x.h)} · 이번 주 ${x.wcnt}번째예요`;}
  c=info.filter(x=>!x.on&&(x.gap===null||x.gap>=7));
  if(c.length&&!done.length){const x=c.sort((a,b)=>(b.gap===null?99:b.gap)-(a.gap===null?99:a.gap))[0];
    const g=x.gap;return `${nm(x.h)} · ${g===null?'한동안':g>=14?Math.floor(g/7)+'주째':'일주일째'} 쉬고 있어요`;}
  if(done.length)return `${nm(done[0])} 달성`+(done.length>1?` 외 ${done.length-1}개`:'');
  return '쉬어간 날이에요';
}

// ══════════════════════════════════════════════════════════
// ██ 오늘탭 (4/4 — 나머지는 시간대팝업, SLEEP~아침파트2, MEMO, 예비투두 부근) — HABIT/CONTENT TIMELINE ██
// ══════════════════════════════════════════════════════════
// ── HABIT
// 습관 편집(구 habit-modal, 줄바꿈 텍스트박스)은 설정탭 "해빗" 코너로 완전히 이전됨.
// renderSettingsHabitSection/toggleCatalogHabit/toggleCustomHabit/addCustomHabitFromSettings 참고.

// ── CONTENT TIMELINE
let _contentCtx={};
let _contentSubmitting=false;
let _selectedPoster=null;
let _selectedAuthor=null;
let _selectedMusicUrl=null;
let _selectedAlbum=null;
let _selectedReleaseYear=null;
let _selectedTotalUnit=null; // TMDB 상세 조회로 자동 확인된 드라마 총회차/영화 총러닝타임(분)
let _apiTimer=null;

function renderContentTimeline(){
  const mk=calMonthKey();
  const prevDateObj=new Date(_calYear,_calMonth-1,1);
  const prevMk=monthKey(prevDateObj);
  const contents=getContents(mk);
  const prevContents=getPrevContentsWithCarry(mk); // 전월 + 그 이전 달에서 이어지는 진행중 작품
  const headInner=document.getElementById('ctl-head-inner');
  const headDates=document.getElementById('ctl-head-dates');
  const rowsEl=document.getElementById('ctl-rows');
  if(!rowsEl)return;
  const todayDay=new Date().getDate();
  const isSameMonth=mk===monthKey(new Date());
  const daysInMonth=new Date(_calYear,_calMonth+1,0).getDate();

  // 헤더 — 실제 그 달 일수만큼만 그림(31일 고정 시 2월 등에서 막대 없는 빈 눈금이 남는 문제 수정)
  if(headInner){
    headInner.innerHTML='';
    for(let i=1;i<=daysInMonth;i++){
      const s=document.createElement('span');s.textContent=i;headInner.appendChild(s);
    }
  }
  rowsEl.innerHTML='';

  CATS.forEach(cat=>{
    const items=contents.filter(c=>c.cat===cat);
    // 전월에서 시작해서 이번 달까지 이어지는 항목(진행중, 또는 끝났어도 종료달이 이번달 이후)도 같이 표시
    const carry=prevContents.filter(c=>{
      if(c.cat!==cat)return false;
      return isContentCarryOver(c,mk);
    }).map(c=>({...c,_carried:true}));
    const all=[...carry,...items];

    // watching(진행중, 음악 제외)은 실제 감상일 기준 세그먼트 여러 개로 펼침 — isAiring 개념 폐기,
    // 대신 모든 watching에 동일 적용. 연속 감상일만 이어붙이고, 하루라도 비면 별도 세그먼트(트랙 배치 대상 독립).
    // done/stopped는 기존과 완전히 동일하게 시작일~종료일 통짜 하나.
    let laid=[];
    all.forEach(item=>{
      const isWatching=item.status==='watching'&&cat!=='music';
      if(isWatching){
        const watchedDays=getWatchedDaysInMonth(item.cid,item.title,cat,mk);
        const segments=groupConsecutiveDays(watchedDays);
        if(!segments.length){
          // 이번 달엔 실제 감상 기록이 아직 없음(예: 이월만 되고 이번달엔 안 본 경우) — 그릴 것 없음, 스킵.
          // 단, 이번 달에 막 등록해 아직 한 번도 안 본 작품은 시작일 하루짜리로 그려 눌러서 수정/삭제할 수 있게 한다
          // (안 그리면 잘못 등록해도 타임라인에서 접근할 길이 없음).
          if(!item._carried&&item.startDate&&item.startDate.slice(0,7)===mk){
            const d=Math.min(Math.max(1,parseInt(item.startDate.slice(8,10),10)||1),daysInMonth);
            laid.push({item,startD:d,endD:d,isWatching:true,_seg:true});
          }
          return;
        }
        segments.forEach(seg=>{
          laid.push({item,startD:seg.from,endD:seg.to,isWatching:true,_seg:true});
        });
        return;
      }
      const sStr=item.startDate||(mk+'-01');
      const eStr=item.endDate;
      const startD=item._carried?1:Math.max(1,parseInt(sStr.slice(8,10),10)||1);
      let endD;
      if(!eStr){
        // music은 '며칠씩 걸리는' 개념이 없으므로 항상 시작일 하루짜리 점으로 고정.
        endD=startD;
      }else{
        const eMonth=eStr.slice(0,7);
        endD=eMonth===mk?Math.max(parseInt(eStr.slice(8,10),10)||startD,startD):daysInMonth;
      }
      endD=Math.min(Math.max(endD,startD),daysInMonth);
      laid.push({item,startD,endD,isWatching:false});
    });
    laid.sort((a,b)=>a.startD-b.startD);

    // 같은 카테고리 안에서 기간이 겹치는 항목은 트랙(줄)을 나눠서 배치 (그리디 인터벌 스케줄링)
    // 단, 음악은 하루짜리 단기 기록이라 여러 개여도 항상 한 줄에 모아서 숫자 배지로 표기 (트랙 분리 안 함)
    let tracks;
    if(cat==='music'){
      tracks=[laid];
    }else{
      const trackEnds=[];tracks=[];
      laid.forEach(c=>{
        let placed=false;
        for(let i=0;i<trackEnds.length;i++){
          // 앞 항목이 완료(done/stopped)된 경우, 종료일과 시작일이 같은 날이어도 겹침으로 보지 않고 같은 줄에 이어 배치
          // (하루에 책을 다 읽고 새 책을 시작하는 경우 등 — 서로 독립된 블록으로 렌더링되므로 시각적으로도 안전)
          const prevItem=tracks[i][tracks[i].length-1].item;
          const prevDone=isContentFinished(prevItem);
          const canFollow=prevDone?(c.startD>=trackEnds[i]):(c.startD>trackEnds[i]);
          if(canFollow){trackEnds[i]=c.endD;tracks[i].push(c);placed=true;break;}
        }
        if(!placed){trackEnds.push(c.endD);tracks.push([c]);}
      });
    }
    if(!tracks.length)tracks.push([]);

    tracks.forEach((trackItems,tIdx)=>{
      const row=document.createElement('div');row.className='ctl-row';
      const catEl=document.createElement('div');catEl.className='ctl-cat-fixed';
      if(tIdx===0){
        const meta=CAT_ICON_META[cat];
        catEl.innerHTML=meta?`<span style="display:inline-flex;align-items:center;gap:4px;"><span style="display:inline-flex;align-items:center;justify-content:center;width:14px;height:14px;border-radius:4px;background:${meta.color};flex-shrink:0;"><i class="ti ${meta.icon}" style="font-size:9px;color:${meta.iconColor};" aria-hidden="true"></i></span><span>${CAT_LABELS[cat]}</span></span>`:CAT_LABELS[cat];
        catEl.addEventListener('click',()=>openContentModal(cat));
      }else{
        catEl.classList.add('ctl-cat-sub');
      }
      const scroll=document.createElement('div');scroll.className='ctl-date-scroll';
      scroll.setAttribute('data-tt','1');
      const inner=document.createElement('div');inner.className='ctl-date-inner';
      // 트랙 내 아이템을 시작일 순으로 순회하며, 표시시작일을 max(실제 startD, 커서)로 보정.
      // 겹치지 않으면 항상 자기 startD 그대로 사용되므로 기존 동작과 완전히 동일하게 흘러가고,
      // 겹칠 때만(예: 완독 종료일=다음 항목 시작일) 자동으로 뒤로 밀려 폭이 줄어들며 자연스럽게 이어붙음.
      const sortedGroups=cat==='music'
        ?Object.values(trackItems.reduce((acc,c)=>{(acc[c.startD]=acc[c.startD]||[]).push(c);return acc;},{})).sort((a,b)=>a[0].startD-b[0].startD)
        :trackItems.slice().sort((a,b)=>a.startD-b.startD).map(c=>[c]);
      let cursor=1;
      sortedGroups.forEach(group=>{
        const {startD,endD,isWatching,item}=group[0];
        const dispStart=Math.max(startD,cursor);
        if(dispStart>cursor){
          for(let d=cursor;d<dispStart;d++){
            const cell=document.createElement('div');cell.className='ctl-cell';inner.appendChild(cell);
          }
        }
        const dispEnd=Math.max(endD,dispStart);
        const span=dispEnd-dispStart+1,w=span*20+(span-1)*2;
        // isAiring 개념 폐기 — watching 세그먼트도 완결작과 동일한 ctl-block으로 그리되
        // 사선 스트라이프(진행중 표시)만 얹음. 세그먼트는 laid 단계에서 이미 "실제 감상 구간"으로
        // 쪼개져 있으므로 여기서는 통짜 막대와 렌더링 로직 차이가 없음(문자열 잘림도 기존과 동일하게 ellipsis 처리).
        const block=document.createElement('div');block.className=`ctl-block ${cat}`;
        block.style.cssText=`width:${w}px;min-width:${w}px;position:relative;`;
        if(isWatching){
          block.style.backgroundImage=`repeating-linear-gradient(45deg,transparent,transparent 6px,rgba(255,255,255,0.45) 6px,rgba(255,255,255,0.45) 10px)`;
          block.style.opacity='0.85';
        }
        if(item.status==='stopped'){
          block.style.filter='saturate(0.45)';
          block.style.opacity='0.7';
        }
        if(cat==='music'&&group.length>1){
          block.textContent=String(group.length);
          block.title=group.map(g=>g.item.title).join(', ');
          block.addEventListener('click',()=>openMusicGroupModal(group.map(g=>g.item),mk));
          block.style.cursor='pointer';
        }else{
          block.textContent=cat==='music'?(item.title||'').charAt(0):item.title;
          block.title=(item._carried?item.title+' (전월부터 이어짐)':item.title)+(item.status==='stopped'?' · 중단':'');
          if(!item._carried){
            block.addEventListener('click',()=>openContentModal(cat,item,mk));
            block.style.cursor='pointer';
          }else{
            block.addEventListener('click',()=>openContentModal(cat,item,prevMk));
            block.style.cursor='pointer';
          }
        }
        inner.appendChild(block);
        cursor=dispEnd+1;
      });
      if(cursor<=31){
        for(let d=cursor;d<=31;d++){
          const cell=document.createElement('div');cell.className='ctl-cell';inner.appendChild(cell);
        }
      }
      scroll.appendChild(inner);row.appendChild(catEl);row.appendChild(scroll);rowsEl.appendChild(row);
    });
  });

  // 스크롤 동기화
  const allScrolls=Array.from(rowsEl.querySelectorAll('[data-tt]'));
  function syncScroll(src){
    const sl=src.scrollLeft;
    if(headDates)headDates.scrollLeft=sl;
    allScrolls.forEach(s=>{if(s!==src)s.scrollLeft=sl;});
  }
  allScrolls.forEach(s=>s.addEventListener('scroll',()=>syncScroll(s),{passive:true}));
  if(headDates)headDates.addEventListener('scroll',()=>syncScroll(headDates),{passive:true});

  // 오늘-3일 위치로 초기 스크롤 (같은 달일 때만)
  if(isSameMonth){
    const targetDay=Math.max(1,todayDay-3);
    const scrollX=(targetDay-1)*22;
    setTimeout(()=>{
      if(headDates)headDates.scrollLeft=scrollX;
      allScrolls.forEach(s=>s.scrollLeft=scrollX);
    },50);
  }
  // 완결 콘텐츠 미니 통계 — 카테고리별 이번 달 "완결" 수량.
  // 완결 기준은 종료일(endDate)의 월 = 이번 달(mk). 전월에 시작해 이번 달에 끝난 것도 포함,
  // 반대로 이번 달에 시작했어도 다음 달 이후에 끝나면 이번 달 완결에서 제외(carry 로직과 동일 기준).
  // music은 완결 개념이 없는 카테고리라 대신 "이번 달 기록 수량"(시작일=이번달 기준)으로 집계.
  const statsEl=document.getElementById('ctl-complete-stats');
  if(statsEl){
    const allForStats=[...contents,...prevContents];
    const seen=new Set();
    const counts={};
    CATS.forEach(c=>{counts[c]=0;});
    allForStats.forEach(c=>{
      if(counts[c.cat]===undefined)return;
      if(c.cat==='music'){
        const sMonth=(c.startDate||'').slice(0,7);
        if(sMonth!==mk)return;
        const dedupeKey=c.cat+'|'+c.title+'|'+c.startDate;
        if(seen.has(dedupeKey))return;
        seen.add(dedupeKey);
        counts[c.cat]++;
        return;
      }
      if(c.status!=='done'||!c.endDate||c.endDate.slice(0,7)!==mk)return;
      const dedupeKey=c.cat+'|'+c.title+'|'+c.endDate;
      if(seen.has(dedupeKey))return;
      seen.add(dedupeKey);
      counts[c.cat]++;
    });
    statsEl.innerHTML='<div class="stat-bar-wrap" style="border-top:none;margin-top:0;padding-top:10px;">'+CATS.map((cat,i)=>{
      const meta=CAT_ICON_META[cat];
      return (i>0?'<div class="sbar-div"></div>':'')+`<div class="sbar-item"><i class="ti ${meta.icon} sub-tm-13" aria-hidden="true"></i><span class="sbar-num">${counts[cat]}</span></div>`;
    }).join('')+'</div>';
  }
}
// ── 별점 위젯 공용 헬퍼 (0.5단위, tabler 아이콘 기반) ──
// 규칙: 빈 별 클릭 → 그 지점까지 꽉 채움. 이미 꽉 찬 그 별을 다시 클릭 → 반쪽. 반쪽인 그 별을 다시 클릭 → 다시 꽉 참(순환, 0으로는 안 꺼짐).
function _starIconClass(val,n){
  if(val>=n)return 'ti-star-filled';
  if(val>=n-0.5)return 'ti-star-half-filled';
  return 'ti-star';
}
function renderStarPickerHtml(val,onClickExpr){
  // onClickExpr: 각 별 클릭시 실행할 전체 함수 호출문의 앞부분(여는 괄호까지 포함, 마지막 인자 자리만 비움).
  // 예: onClickExpr="setCmStars(" → 별 3번 클릭 시 "setCmStars(3)" 실행
  //     onClickExpr="setStarValue('cm-star-picker','cm-stars'," → "setStarValue('cm-star-picker','cm-stars',3)" 실행
  return [1,2,3,4,5].map(n=>`<i class="ti ${_starIconClass(val,n)} cm-star${val>=n-0.5?' on':''}" data-val="${n}" onclick="${onClickExpr}${n})" aria-hidden="true"></i>`).join('');
}
function nextStarValue(cur,n){
  if(cur>=n)return n-0.5; // 이미 그 별까지 꽉 찬 상태 → 반쪽으로
  if(cur>=n-0.5)return n; // 반쪽 상태 → 다시 꽉 참으로 순환
  return n; // 빈 별 → 그 지점까지 꽉 채움
}
// 별점 표시(읽기 전용) — 0.5단위 반영. 채워진 개수만큼 filled, 나머지는 outline.
function renderStarDisplayHtml(stars,sizeClass){
  if(!stars||stars<=0)return '';
  const cls=sizeClass?` ${sizeClass}`:'';
  return [1,2,3,4,5].map(n=>`<i class="ti ${_starIconClass(stars,n)}${cls}" aria-hidden="true"></i>`).join('');
}
// 별점 위젯 공용 렌더/클릭 — pickerElId(별 목록 표시 컨테이너)·valueElId(hidden input) 쌍으로 어떤 위젯 인스턴스든 동일하게 처리.
// 콘텐츠 등록모달(cm-star-picker/cm-stars), 독서 완독배너(pg-done-star-picker/pg-done-stars),
// 콘텐츠 완료배너(cpg-done-star-picker/cpg-done-stars) 3곳이 공유.
function renderStarPicker(pickerElId,valueElId,val){
  const el=document.getElementById(pickerElId);if(!el)return;
  el.innerHTML=renderStarPickerHtml(val,`setStarValue('${pickerElId}','${valueElId}',`);
}
function setStarValue(pickerElId,valueElId,n){
  const inp=document.getElementById(valueElId);if(!inp)return;
  const cur=parseFloat(inp.value)||0;
  const next=nextStarValue(cur,n);
  inp.value=next;
  renderStarPicker(pickerElId,valueElId,next);
}
function openMusicGroupModal(items,mk){

  const listEl=document.getElementById('mg-list');
  listEl.innerHTML='';
  items.forEach(item=>{
    const row=document.createElement('div');
    row.style.cssText='display:flex;align-items:center;gap:8px;padding:8px 10px;border-radius:10px;background:var(--card);border:1px solid var(--card-b);cursor:pointer;';
    row.innerHTML=`<i class="ti ti-music" style="font-size:14px;color:${getCatBarColor('music')};flex-shrink:0;" aria-hidden="true"></i><span style="font-size:var(--main-text-size);color:var(--tp);flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(item.title||'')}</span>`;
    row.addEventListener('click',()=>{closeModal('music-group-modal');openContentModal('music',item,mk);});
    listEl.appendChild(row);
  });
  openModal('music-group-modal');
}
function openContentModal(cat,item=null,mk=null,onSaved=null){
  // 수정/삭제는 항목이 실제로 저장된 월(_contentCtx.mk) 기준으로 동작한다. 넘어온 mk는 힌트일 뿐이므로(이월된 오래된 진행중 작품은 전월이 아닌 더 이전 달에 저장돼 있음)
  // cid로 실제 저장 월을 찾아 쓴다. 못 찾으면(새 항목 등) 힌트를 그대로 사용.
  const hintMk=mk||calMonthKey();
  const found=(item&&item.cid)?_findContentByCidNearMk(item.cid,item._mk||hintMk):null;
  _contentCtx={cat,item,mk:found?found.mk:hintMk,mode:item?'edit':'add',onSaved};
  _hideResumeCard();
  document.getElementById('cm-title').value=item?.title||'';
  _selectedPoster=null;_selectedAuthor=null;_selectedMusicUrl=item?.musicUrl||null;
  _selectedAlbum=item?.album||null;_selectedReleaseYear=item?.releaseYear||null;
  const pp=document.getElementById('cm-poster-preview');
  if(pp){
    if(item?.poster){
      pp.style.display='flex';
      const pimg=document.getElementById('cm-poster-img');if(pimg)pimg.src=item.poster;
      document.getElementById('cm-poster-title').textContent=item.title||'';
      const subEl=document.getElementById('cm-poster-sub');
      if(subEl)subEl.textContent=((cat==='book'||cat==='music')&&item.author)?item.author:'';
    }
    else pp.style.display='none';
  }
  const today=dateKey(getLogicalDate());
  document.getElementById('cm-start').value=item?(item.startDate||today):today;
  document.getElementById('cm-end').value=item?(item.endDate||''):'';
  document.getElementById('cm-review').value=item?.review||'';
  document.getElementById('cm-stars').value=item?.stars||0;
  const musicNoteEl=document.getElementById('cm-music-note');
  if(musicNoteEl)musicNoteEl.value=(item?.notes&&item.notes[0]&&item.notes[0].text)||'';
  renderStarPicker('cm-star-picker','cm-stars',item?.stars||0);
  document.getElementById('cm-del-btn').style.display=item?'block':'none';
  const status=item?.status||'watching';
  setCStatus(status);
  hideApiResults(true);
  // 음악은 완료/중단/별점 개념이 없으므로 숨기고, 대신 애플뮤직 재생 버튼을 보여줌
  const isMusic=cat==='music';
  const isBook=cat==='book';
  const statusBtns=document.getElementById('cm-status-btns');
  const playBtn=document.getElementById('cm-music-play-btn');
  const startLabel=document.getElementById('cm-start-label');
  if(startLabel)startLabel.style.display=isMusic?'none':'inline';
  if(statusBtns)statusBtns.style.display=isMusic?'none':'flex';
  if(playBtn)playBtn.style.display=(isMusic&&_selectedMusicUrl)?'block':'none';
  // 책: 독서코너와 동일하게 페이지/퍼센트 기록 방식 선택 — 콘텐츠탭 등록 시에도 함께 반영되도록 연동
  const bookUnitRow=document.getElementById('cm-book-unit-row');
  if(bookUnitRow){
    bookUnitRow.style.display=isBook?'block':'none';
    if(isBook){
      const linkedBook=item?.cid?getBooks().find(b=>b.cid===item.cid):null;
      const initialUnit=linkedBook?.unit||'percent';
      setCmUnit(initialUnit);
      document.getElementById('cm-total-pages').value=linkedBook?.totalPages||'';
    }
  }
  // 드라마(회차)/영화(러닝타임분) — TMDB 상세 조회로 자동 확인, 수기 입력 없음.
  // 수정(edit) 모드에서 기존에 저장된 값이 있으면 그대로 힌트로 표시하고, 검색해서 새로 선택하면 자동으로 덮어씀.
  _selectedTotalUnit=item?.totalUnit||null;
  renderCmProgressHint();
  // 완결 콘텐츠라면 저장된 감상 요약을 모달 하단에 표시(방영중/isAiring 개념 폐기)
  renderCmWatchSummary(item);
  openModal('content-modal');setTimeout(()=>document.getElementById('cm-title').focus(),100);
}
// 감상 요약 한 줄 포맷 — 콘텐츠허브 카드와 등록모달 양쪽에서 공용으로 재사용.
function formatWatchSummary(c){
  if(!c||!c.watchedDaysCount)return null; // 데이터 없으면 표시 안 함(리듬 기록 없이 등록/완결된 경우 등)
  const h=Math.floor((c.watchedSeconds||0)/3600),m=Math.floor(((c.watchedSeconds||0)%3600)/60);
  const timeStr=h>0?`${h}시간 ${m}분`:`${m}분`;
  return `${c.watchSpanDays||c.watchedDaysCount}일 중 ${c.watchedDaysCount}일 감상 · 총 ${timeStr}`;
}
function renderCmWatchSummary(item){
  const el=document.getElementById('cm-watch-summary');
  if(!el)return;
  const summary=item&&isContentFinished(item)?formatWatchSummary(item):null;
  if(summary){el.querySelector('span').textContent=summary;el.style.display='flex';}
  else{el.style.display='none';}
}
let _cmUnit='percent';
function setCmUnit(u){
  _cmUnit=u;
  document.getElementById('cm-unit-percent').classList.toggle('on',u==='percent');
  document.getElementById('cm-unit-pages').classList.toggle('on',u==='pages');
  document.getElementById('cm-total-pages').style.display=u==='pages'?'':'none';
}
function openAppleMusicLink(){
  if(_selectedMusicUrl)window.location.href=_selectedMusicUrl;
}
function setCStatus(status){
  _contentCtx.status=status;
  const d=document.getElementById('cm-done');
  if(d)d.classList.toggle('dim',status!=='done');
  const s=document.getElementById('cm-stop');
  if(s)s.classList.toggle('dim',status!=='stopped');
  const edr=document.getElementById('cm-enddate-row');
  const lbl=document.getElementById('cm-enddate-label');
  if(edr){
    const showEnd=isFinishedStatus(status)&&_contentCtx.cat!=='music';
    edr.classList.toggle('show',showEnd);
    if(lbl)lbl.textContent=status==='stopped'?'중단일':'완료일';
    if(showEnd&&!document.getElementById('cm-end').value)document.getElementById('cm-end').value=dateKey(currentDate);
  }
  // 별점·감상은 완료/중단 상태에서만 의미가 있으므로, 그 전까지는 숨겨서 등록 화면을 간결하게 유지 (음악은 원래부터 별점 개념이 없어 항상 숨김)
  const isMusic=_contentCtx.cat==='music';
  const showReviewFields=!isMusic&&isFinishedStatus(status);
  const starRow=document.getElementById('cm-star-row');
  const reviewEl=document.getElementById('cm-review');
  if(starRow)starRow.style.display=showReviewFields?'flex':'none';
  if(reviewEl){
    reviewEl.style.display=showReviewFields?'':'none';
    const reviewPools={
      book:['다 읽고 나서 어떤 문장이 남았나요? (선택)','완독 후 든 생각을 남겨보세요 (선택)','가장 기억에 남는 장면은? (선택)'],
      drama:['다 보고 나서 어떤 장면이 남았나요? (선택)','완결 후 든 생각을 남겨보세요 (선택)','가장 좋았던 순간은? (선택)'],
      movie:['다 보고 나서 어떤 장면이 남았나요? (선택)','영화가 끝나고 든 생각을 남겨보세요 (선택)','가장 좋았던 순간은? (선택)'],
    };
    reviewEl.placeholder=reviewPools[_contentCtx.cat]?pickRandom(reviewPools[_contentCtx.cat]):'감상 메모 (선택)';
  }
  const musicNoteEl=document.getElementById('cm-music-note');
  if(musicNoteEl){
    musicNoteEl.style.display=isMusic?'':'none';
    if(isMusic)musicNoteEl.placeholder=pickRandom(['이 곡, 어떤 상황에서 다시 듣고 싶나요? (선택)','이 곡을 들으며 든 생각을 남겨보세요 (선택)','좋았던 가사나 소절이 있었나요? (선택)']);
  }
}
function toggleCDone(){
  setCStatus(_contentCtx.status==='done'?'watching':'done');
}
function toggleCStop(){
  setCStatus(_contentCtx.status==='stopped'?'watching':'stopped');
}
// 새 음악 등록 직후 "애플뮤직에서 열까요?" 확인 토스트 — 5초 뒤 자동으로 사라짐. 열기는 음악 카드의 재생 버튼과 같은 방식(링크 이동).
var _newMusicUrlForToast=null,_pendingMusicUrl=null,_musicToastTimer=null;
function showMusicOpenToast(url){
  const t=document.getElementById('music-open-toast');if(!t||!url)return;
  _pendingMusicUrl=url;
  clearTimeout(_musicToastTimer);
  t.classList.add('on');
  _musicToastTimer=setTimeout(hideMusicOpenToast,5000);
}
function hideMusicOpenToast(){
  clearTimeout(_musicToastTimer);
  const t=document.getElementById('music-open-toast');if(t)t.classList.remove('on');
  _pendingMusicUrl=null;
}
function openMusicFromToast(){
  const u=_pendingMusicUrl;
  hideMusicOpenToast();
  if(u)window.location.href=u;
}
function confirmContent(){
  if(_contentSubmitting)return;
  const title=document.getElementById('cm-title').value.trim();if(!title)return;
  _contentSubmitting=true;
  // 중단했던 작품을 '이어서'로 등록 — 새 항목을 만들지 않고 예전 항목을 수정하는 흐름으로 바꿔 진행·기록을 그대로 잇는다
  let _resumedOnSaved=null;
  if(_contentCtx.mode==='add'&&_contentCtx.resume&&_contentCtx.resume.choice==='resume'){
    const r=_contentCtx.resume,f=_findContentByCidNearMk(r.c.cid,r.mk);
    if(f){_contentCtx.mode='edit';_contentCtx.item=f.list[f.idx];_contentCtx.mk=f.mk;_resumedOnSaved=_contentCtx.onSaved;_contentCtx.onSaved=null;}
  }
  _contentCtx.resume=null;
  const startVal=document.getElementById('cm-start').value;
  const today=dateKey(getLogicalDate());
  const startDate=startVal||today;
  // 음악은 '듣는 데 며칠씩 걸리는' 개념이 아니라 등록=감상 완료이므로,
  // UI에 상태 선택 버튼이 없는 것과 일관되게 저장 시에도 항상 done으로 고정(진행중 딱지가 남지 않도록).
  const status=_contentCtx.cat==='music'?'done':(isFinishedStatus(_contentCtx.status)?_contentCtx.status:'watching');
  let endDate=null;
  if(isFinishedStatus(status)&&_contentCtx.cat!=='music'){
    const endVal=document.getElementById('cm-end').value;
    endDate=endVal||startDate;
    if(endDate<startDate)endDate=startDate; // 끝이 시작보다 빠를 수 없음
  }
  // 음악은 '듣는 데 며칠씩 걸리는' 개념이 아니므로 완료/중단 상태여도 endDate는 항상 null로 유지.
  const review=document.getElementById('cm-review').value.trim();
  const stars=parseFloat(document.getElementById('cm-stars').value)||0;
  const poster=_selectedPoster||(_contentCtx.item&&_contentCtx.item.poster)||null;
  const author=_selectedAuthor||(_contentCtx.item&&_contentCtx.item.author)||'';
  const musicUrl=_contentCtx.cat==='music'?(_selectedMusicUrl||(_contentCtx.item&&_contentCtx.item.musicUrl)||null):null;
  const album=_contentCtx.cat==='music'?(_selectedAlbum||(_contentCtx.item&&_contentCtx.item.album)||null):null;
  const releaseYear=_contentCtx.cat==='music'?(_selectedReleaseYear||(_contentCtx.item&&_contentCtx.item.releaseYear)||null):null;
  // 드라마(회차)/영화(러닝타임분) 총량 — TMDB 자동 확인값(_selectedTotalUnit) 사용. 기존 진행분(currentUnit)은 유지하되 새 총량보다 크면 총량에 맞춰 보정
  let totalUnit=null,currentUnit=_contentCtx.item?.currentUnit||null;
  if(_contentCtx.cat==='drama'||_contentCtx.cat==='movie'){
    totalUnit=_selectedTotalUnit||null;
    if(totalUnit&&currentUnit&&currentUnit>totalUnit)currentUnit=totalUnit;
  }
  _selectedPoster=null;_selectedAuthor=null;_selectedMusicUrl=null;_selectedTotalUnit=null;_selectedAlbum=null;_selectedReleaseYear=null;
  const newMk=startDate.slice(0,7); // 시작한 달 = 저장 버킷
  const oldMk=_contentCtx.mk;
  let savedCid=null;
  if(_contentCtx.mode==='edit'&&_contentCtx.item){
    const oldContents=getContents(oldMk);
    const idx=oldContents.findIndex(c=>c.cid===_contentCtx.item.cid);
    // review 텍스트가 실제로 바뀐 경우에만 저장 시점(오늘탭 메모 배너 기준일)을 새로 찍음 — 다른 필드만 고친 경우는 기존 시점 유지.
    const reviewChanged=idx>=0&&review!==(oldContents[idx].review||'');
    const reviewSavedDk=review?(reviewChanged?_reviewStampNow().dk:(idx>=0?oldContents[idx].reviewSavedDk:null)):null;
    const reviewSavedTime=review?(reviewChanged?_reviewStampNow().time:(idx>=0?oldContents[idx].reviewSavedTime:null)):null;
    // 방금 완결(done/stopped)로 새로 전환된 경우에만 감상 요약을 1회 계산해 스냅샷 저장.
    // 이미 완결 상태였다가 재수정하는 경우는 기존 값을 유지(재계산 안 함) — 되돌렸다 다시 완결하면 그때 새로 계산.
    const wasFinished=idx>=0&&isFinishedStatus(oldContents[idx].status);
    const nowFinished=isFinishedStatus(status);
    const pauseHistory=idx>=0?_pauseHistoryOnResume(oldContents[idx],status):null; // 중단→진행이면 멈춤 이력 추가
    let watchSummaryFields={};
    if(nowFinished&&!wasFinished&&_contentCtx.cat!=='music'){
      watchSummaryFields=_excludePauseDays(computeWatchSummary(_contentCtx.cat,idx>=0?oldContents[idx].cid:null,title,startDate,endDate),pauseHistory);
    }
    const updated=idx>=0?{...oldContents[idx],title,startDate,endDate,status,review,stars,poster,author,musicUrl,album,releaseYear,totalUnit,currentUnit,reviewSavedDk,reviewSavedTime,...watchSummaryFields,...(pauseHistory?{pauseHistory}:{})}:null;
    if(idx>=0){
      savedCid=oldContents[idx].cid;
      if(newMk===oldMk){
        oldContents[idx]=updated;
        saveContents(oldMk,oldContents);
      }else{
        // 시작월이 바뀌면 원래 버킷에서 빼고 새 버킷으로 이동
        addDelPending('contents',oldMk,oldContents[idx].cid);
        oldContents.splice(idx,1);
        saveContents(oldMk,oldContents);
        const newContents=getContents(newMk);
        newContents.push(updated);
        saveContents(newMk,newContents);
      }
    }
  } else {
    const contents=getContents(newMk);
    const newCid=genCid();
    savedCid=newCid;
    const reviewSavedDk=review?_reviewStampNow().dk:null;
    const reviewSavedTime=review?_reviewStampNow().time:null;
    // 신규 등록인데 처음부터 완결 상태로 저장하는 경우(과거 콘텐츠 수기 등록 등)도 감상 요약 계산 대상.
    const watchSummaryFields=(isFinishedStatus(status)&&_contentCtx.cat!=='music')?computeWatchSummary(_contentCtx.cat,newCid,title,startDate,endDate):{};
    contents.push({cat:_contentCtx.cat,title,startDate,endDate,status,review,stars,poster,author,musicUrl,album,releaseYear,totalUnit,currentUnit,reviewSavedDk,reviewSavedTime,created:Date.now(),cid:newCid,...watchSummaryFields});
    saveContents(newMk,contents);
    if(_contentCtx.cat==='music'&&musicUrl)_newMusicUrlForToast=musicUrl; // 새로 등록한 음악만 — 수정 저장에는 안 띄움
    if(_contentCtx.onSaved){const cb=_contentCtx.onSaved;_contentCtx.onSaved=null;setTimeout(()=>cb(newCid),0);}
  }
  if(_contentCtx.cat==='music'&&savedCid){
    const musicNoteEl=document.getElementById('cm-music-note');
    setMusicContentNote(savedCid,title,musicNoteEl?musicNoteEl.value:'');
  }
  if(_resumedOnSaved&&savedCid){const cb=_resumedOnSaved;setTimeout(()=>cb(savedCid),0);} // 독서 코너 등에서 '새 등록' 콜백을 기다리던 경우
  closeModal('content-modal');renderContentTimeline();
  if(_newMusicUrlForToast){showMusicOpenToast(_newMusicUrlForToast);_newMusicUrlForToast=null;}
  if(_contentCtx.cat==='book'&&savedCid){
    const bookUnit=_cmUnit||'percent';
    const bookTotalPages=bookUnit==='pages'?(parseInt(document.getElementById('cm-total-pages').value,10)||null):null;
    syncContentToReadingBook(savedCid,poster,author,bookUnit,bookTotalPages);
  }
  setTimeout(()=>{_contentSubmitting=false;},500);
}
// cid로 실제 저장 버킷(month_key)을 찾음 — 콘텐츠는 시작월에 저장되지만, 화면엔 진행중 이월분이 섞여 보일 수 있어
// 현재 보고 있는 달(mk)부터 거슬러 올라가며 뒤짐(아래 함수 주석 참고).
function _findContentByCidNearMk(cid,mk){
  // mk → 전월 → 그 이전 달 순으로(시작월+2개월 이상 지난 진행중 작품도 찾도록 CONTENT_CARRY_LOOKBACK_MONTHS+1개월 전까지).
  // mk가 지난달(아카이브에서 예전 달을 펼쳐 둔 상태 등)이면 이번 달 쪽 작품을 못 찾아 진행률 창이 조용히 안 뜨던 문제 —
  // 이번 달 기준 범위도 함께 찾음(2026-12-14).
  const cur=monthKey(new Date());
  const order=[...new Set([mk,..._monthKeysBack(mk,_contentLookbackMonths()+1),cur,..._monthKeysBack(cur,_contentLookbackMonths()+1)])];
  for(const searchMk of order){
    const list=getContents(searchMk);
    const idx=list.findIndex(c=>c.cid===cid);
    if(idx>=0)return{mk:searchMk,list,idx};
  }
  return null;
}
let _cpgCid=null,_cpgMk=null;
// watchedNow: 시청 종료로 자동 열린 경우, 그동안 본 분(드라마는 화 단위 환산 불가하므로 영화만 자동 가산 — 드라마는 방영 회차 단위라 시간으로 환산할 수 없어 수동 입력 유지)
let _cpgSeconds=0;
function openContentProgressModal(cid,watchedNow,secondsWatched,mk){
  const found=_findContentByCidNearMk(cid,mk||monthKey(new Date()));
  if(!found){showToast('작품을 찾지 못해 진행률 창을 열 수 없어요');return;}
  _cpgMk=found.mk;
  const c=found.list[found.idx];
  _cpgCid=cid;
  _cpgSeconds=secondsWatched||0; // 감상달력 일자별 로그(content_daily_log)에 기록할 이번 세션 시청시간
  const unitLabel=c.cat==='drama'?'화':'분';
  document.getElementById('cpg-title').textContent=(c.title||'')+' 진행률';
  document.getElementById('cpg-sub').textContent=c.totalUnit?`전체 ${c.totalUnit}${unitLabel} 중 지금까지 본 ${unitLabel}수를 입력하세요`:`지금까지 본 ${unitLabel}수를 입력하세요 (전체 ${unitLabel}수는 아직 미입력)`;
  const inp=document.getElementById('cpg-inp');
  // 영화는 방금 시청한 분을 자동으로 더해서 미리 채움(수정 가능). 드라마는 시간이 곧 회차가 아니므로 자동 가산하지 않음.
  const base=c.currentUnit||0;
  inp.value=(watchedNow&&c.cat==='movie')?Math.min(base+watchedNow,c.totalUnit||(base+watchedNow)):base;
  inp.max=c.totalUnit||'';
  const noteInp=document.getElementById('cpg-note-inp');
  if(noteInp){
    noteInp.value='';
    noteInp.placeholder=pickRandom(['인상 깊은 장면이 있었나요? (선택)','오늘 본 것에서 기억에 남는 대사는? (선택)','지금 느낀 감상을 짧게 남겨보세요 (선택)']);
  }
  // 완료확인 UI가 이전 열람에서 떠 있던 상태로 남지 않도록 저장버튼 초기 상태로 리셋
  const confirmEl=document.getElementById('cpg-done-confirm');
  const actionsEl=document.getElementById('cpg-modal-actions');
  if(confirmEl){confirmEl.style.display='none';confirmEl.innerHTML='';}
  if(actionsEl){
    actionsEl.innerHTML=`<button class="mbtn cancel" onclick="closeModal('content-progress-modal')">취소</button>
      <button class="mbtn ok" onclick="confirmContentProgress()">저장</button>`;
  }
  _cpgDoneConfirmCid=null;_cpgDoneConfirmMk=null;
  openModal('content-progress-modal');
}
// 감상 메모 저장 공용 헬퍼 — contents 항목 자체의 notes[] 배열에 직접 저장(구 goal_notes/wcal_note 방식에서 통합).
// cat: 콘텐츠 카테고리('movie'|'drama'|'book' 등) — 책도 여기 합류해 코멘트 모아보기 타임라인에 함께 노출됨(독서코너 자체엔 별도 노출 안 함).
// replace=true면 기존 notes를 전부 지우고 이 한 건으로 교체(음악처럼 "곡당 메모 1개"만 유지하는 카테고리용).
function pushContentNote(cid,title,cat,text,replace){
  const trimmed=(text||'').trim();
  const found=_findContentByCidNearMk(cid,_chArchiveMk||monthKey(new Date()));
  if(!found)return;
  const c=found.list[found.idx];
  if(!trimmed){
    if(replace){c.notes=[];saveContents(found.mk,found.list);} // 교체모드에서 빈값 저장 = 메모 삭제
    return;
  }
  const dk=dateKey(getLogicalDate());
  const now=new Date();
  const time=String(now.getHours()).padStart(2,'0')+':'+String(now.getMinutes()).padStart(2,'0');
  const entry={dk,title:title||c.title||'',cat:cat||c.cat||'',text:trimmed,time,updatedAt:Date.now()};
  if(replace)c.notes=[entry];
  else{if(!c.notes)c.notes=[];c.notes.push(entry);}
  saveContents(found.mk,found.list);
}
// 음악 전용 감상메모 저장 — 음악은 곡당 메모 1개만 유지(같은 곡 재감상이 바뀌면 콘텐츠를 새로 등록하는 편이라 자연스러움).
// pushContentNote(replace=true)의 얇은 래퍼.
function setMusicContentNote(cid,title,text){
  pushContentNote(cid,title,'music',text,true);
}
// 진행률 저장 + (입력했다면) 감상 메모까지 한 번에
let _cpgDoneConfirmCid=null,_cpgDoneConfirmMk=null;
function confirmContentProgress(){
  if(!_cpgCid)return;
  const found=_findContentByCidNearMk(_cpgCid,_cpgMk||monthKey(new Date()));
  if(!found)return;
  const val=parseInt(document.getElementById('cpg-inp').value,10);
  if(isNaN(val))return;
  const c=found.list[found.idx];
  const beforeUnit=c.currentUnit||0;
  c.currentUnit=Math.max(0,Math.min(val,c.totalUnit||val));
  saveContents(found.mk,found.list);
  // 감상달력 일자별 진행률 로그(content_daily_log) — 독서 전용에서 책/드라마/영화 공용으로 확장.
  // 기존 콘텐츠 이력은 소급 없이 오늘 이 저장 시점부터 새로 쌓임(독서와 동일한 amountRead=증가분 방식).
  const amountRead=Math.max(0,c.currentUnit-beforeUnit);
  const logUnit=c.cat==='drama'?'episode':'minute';
  logContentDaily(c.cid,dateKey(getLogicalDate()),amountRead,_cpgSeconds,logUnit,null,c.currentUnit);
  _cpgSeconds=0;
  pushContentNote(_cpgCid,c.title,c.cat,document.getElementById('cpg-note-inp')?.value);
  // 진행률이 사실상 다 본 지점에 도달하면(currentUnit이 totalUnit 이상) 완료로 넘어갈지
  // 모달 안에서 바로 물어봄 — 독서코너의 완독 확인 흐름과 동일. totalUnit 미입력 시엔 판정 불가하므로 노출 안 함.
  const reachedDone=c.totalUnit&&c.currentUnit>=c.totalUnit;
  if(reachedDone&&c.status==='watching'){
    _cpgDoneConfirmCid=c.cid;
    _cpgDoneConfirmMk=found.mk;
    const confirmEl=document.getElementById('cpg-done-confirm');
    const actionsEl=document.getElementById('cpg-modal-actions');
    if(confirmEl&&actionsEl){
      const doneLabel=c.cat==='drama'?'다 보셨나요?':'다 보셨나요?';
      confirmEl.style.display='block';
      confirmEl.innerHTML=`<div class="pg-done-msg">${doneLabel}</div>
        <div style="display:flex;gap:8px;align-items:center;margin:10px 0 8px;">
          <span style="font-size:var(--dow-label-size);color:var(--tm);white-space:nowrap;">별점</span>
          <div id="cpg-done-star-picker" class="cm-star-picker"></div>
          <input type="hidden" id="cpg-done-stars" value="0">
        </div>
        <textarea class="modal-inp" id="cpg-done-review" rows="2" style="resize:none;" placeholder="감상 메모 (선택)" autocomplete="off"></textarea>`;
      renderStarPicker('cpg-done-star-picker','cpg-done-stars',0);
      actionsEl.innerHTML=`<button class="mbtn cancel" onclick="closeModal('content-progress-modal')">나중에</button>
        <div class="mbtn-done-wrap" onclick="confirmContentProgressDone()"><button class="mbtn-done"><i class="ti ti-sparkles ico-sz-14" aria-hidden="true"></i> 완료</button></div>`;
    }
    return;
  }
  closeModal('content-progress-modal');
  _cpgCid=null;
  chExpandMonth(_chArchiveMk||found.mk);
  refreshContentHubViews();
  renderCwatchMainCard();
}
// 완료 확정 — 콘텐츠 상태를 done으로 전환하고 별점/감상을 반영. 저장되면 월간 콘텐츠 타임라인/허브에도
// status==='done' 분기를 통해 그대로 반영됨(독서코너 완독이 서재 목록에 반영되는 것과 동일 구조).
function confirmContentProgressDone(){
  const cid=_cpgDoneConfirmCid,mk=_cpgDoneConfirmMk;
  _cpgDoneConfirmCid=null;_cpgDoneConfirmMk=null;
  if(!cid||!mk){closeModal('content-progress-modal');_cpgCid=null;return;}
  const found=_findContentByCidNearMk(cid,mk);
  closeModal('content-progress-modal');
  _cpgCid=null;
  if(!found)return;
  const c=found.list[found.idx];
  const starsEl=document.getElementById('cpg-done-stars');
  const reviewEl=document.getElementById('cpg-done-review');
  const stars=starsEl?(parseFloat(starsEl.value)||0):0;
  const review=reviewEl?reviewEl.value.trim():'';
  const wasFinished=isFinishedStatus(c.status);
  c.status='done';
  c.endDate=dateKey(getLogicalDate());
  if(stars)c.stars=stars;
  if(review){
    const st=_reviewStampNow();
    c.review=review;
    c.reviewSavedDk=st.dk;
    c.reviewSavedTime=st.time;
  }
  // 완결 확정 시점의 감상 요약 스냅샷 — 등록/수정창 완결과 같은 규칙(방금 완결로 전환된 경우에만 1회 계산, 음악 제외)
  if(!wasFinished&&c.cat!=='music')Object.assign(c,computeWatchSummary(c.cat,c.cid,c.title,c.startDate,c.endDate));
  saveContents(found.mk,found.list);
  chExpandMonth(_chArchiveMk||found.mk);
  refreshContentHubViews();
  renderCwatchMainCard();
}
// ══════════════════════════════════════════════════════════
// ██ 즉시커밋 스톱워치 공용 팩토리 ██
// ══════════════════════════════════════════════════════════
// 독서(_sw*)/콘텐츠(_csw*) 스톱워치 공용 팩토리. 이전엔 "시작 시 상태만 세팅 → 60초 뒤 타이머로
// 리듬블록 커밋(시작시각 소급등록)" 방식이었으나, 60초 지연 구간에서 화면이 오래
// 꺼졌다 켜지며 다른 sync 흐름과 겹치는 경합으로 content_cid가 누락되는 버그가 발견됨
// 지연 커밋 자체가 경합의 원인이라 판단해, 시작 즉시 리듬블록을 생성하는 방식으로 재설계.
// 오탭 방지(짧으면 자동삭제) 기능은 넣지 않음 — 과거 "즉시생성+짧으면 자동삭제" 방식을 시도했다가
// 생성 upsert와 삭제 요청이 sync에서 서로 경합해 삭제가 무효화(삭제한 게 되살아남)되는 문제로
// 폐기된 이력이 있음. 오탭했다면 리듬탭에서 직접 스와이프 삭제(deleteRhythmBlock)하면 됨 — 자동
// 삭제 로직 자체를 두지 않는 쪽이 sync 경합의 여지를 원천 차단해 더 안전하다고 판단.
// 각 스톱워치는 이 팩토리로 인스턴스를 만들고, 기존 전역변수/함수 이름(_cswRunning,
// toggleContentStopwatch 등)은 그 인스턴스를 비추는 얇은 wrapper로 유지 — 호출부(인라인 onclick,
// 렌더 함수 등)를 건드리지 않기 위함(외부 API 불변 원칙).
// pending 선택 상태(_cswPendingCid류)는 스톱워치 자체 상태가 아니라 카드 UI 상태라 팩토리 밖에 유지.
function createInstantCommitStopwatch(config){
  const persistKey=config.persistKey;
  const checkReadingHabit=!!config.checkReadingHabit;
  const hasTicker=!!config.hasTicker;
  const onTick=config.onTick||function(){};       // hasTicker일 때만 사용 (1초 간격)
  // onResolve(st,cid,extra) : "시작하기 전" 데이터 조회 전용. st.running은 아직 false. 실패 시
  //   false를 반환하면 시작 자체가 취소됨. 여기서 렌더링(DOM 갱신)을 하면 안 됨 — 이 시점엔 아직
  //   화면이 "시작 전" 상태라 순서버그가 남(재생 버튼 눌러도 화면만 안 바뀌는 먹통 증상).
  // onStarted(st) : st.running=true 및 리듬블록 생성까지 전부 확정된 "이후"에 호출. 렌더링은 여기서만.
  const onResolve=config.onResolve||function(){return true;};
  const onStarted=config.onStarted||function(){};
  const onStop=config.onStop||function(){};
  const onRestored=config.onRestored||function(){};
  // onExternalEnd(st,info) : 스톱워치가 도는 중에 연결된 리듬막대의 end가 밖에서(취침시각 자동마감·리듬탭 수정 등) 채워진 경우의 정리 콜백.
  //   info={startTs,cid,blockCid,end,seconds,userInitiated}. 막대의 end는 절대 덮어쓰지 않는다.
  const onExternalEnd=config.onExternalEnd||function(){};
  const buildTitleText=config.buildTitleText;      // (state)=>string — 리듬블록 text
  const buildPersistPayload=config.buildPersistPayload; // (state)=>obj — localStorage에 저장할 추가 필드

  const st={running:false,cid:null,startTs:0,blockCid:null,tickInterval:null,starting:false,seconds:0};
  // config가 넘겨준 부가 상태(cat/title/mk 등)를 st 위에 얹어 콜백들이 자유롭게 읽고 쓰게 함
  Object.assign(st,config.extraState||{});

  function persist(){
    if(!persistKey)return;
    try{
      const payload=Object.assign({startTs:st.startTs,cid:st.cid,blockCid:st.blockCid,
        dk:dateKey(getLogicalDate(st.startTs))},buildPersistPayload?buildPersistPayload(st):{});
      localStorage.setItem(persistKey,JSON.stringify(payload));
    }catch(e){}
  }

  function start(cid,extra){
    if(st.running)return;
    if(st.starting)return; // 연타 방지 락
    st.starting=true;
    // 1단계: 조회만 — st는 아직 running=false. 실패하면 여기서 조용히 취소(락만 풀고 끝).
    const ok=onResolve(st,cid,extra); // onResolve가 st.cat/title/mk 등을 채우되 running은 아직 안 건드림
    if(ok===false){st.starting=false;return;}
    // 2단계: 상태 확정 + 리듬블록 즉시 생성(지연 없음 — 경합의 원인이던 지연 구간 자체를 제거).
    if(!cid){
      // 방어적 안전장치: cid 없이 시작이 시도되는 경우(정상 흐름에선 발생 안 함) — 조용히 취소.
      console.warn('[stopwatch] start() called without cid — aborting');
      st.starting=false;return;
    }
    st.running=true;st.cid=cid;st.startTs=Date.now();
    st.starting=false;
    const dk=dateKey(getLogicalDate(st.startTs));
    const startMin=new Date(st.startTs).getHours()*60+new Date(st.startTs).getMinutes();
    const text=buildTitleText(st);
    st.blockCid=_commitEnjoyRhythmBlock({text,contentCid:cid,dk,startMin,checkReadingHabit});
    persist();
    if(hasTicker)st.tickInterval=setInterval(()=>{onTick(st);},1000);
    // 3단계: 상태가 전부 확정된 뒤에만 렌더링/DOM 콜백 호출 — 이 순서를 절대 바꾸지 말 것.
    onStarted(st);
  }

  // 도는 중인 스톱워치의 막대가 이미 종료돼 있으면(예: 켜 둔 채 잠들어 취침시각 자동마감이 end를 채움) 스톱워치 상태만 조용히 정리.
  // 막대 end는 그대로 두고, 소요시간도 지금이 아니라 막대의 시작~end 기준으로 계산. 정리했으면 true.
  function finishIfBlockEnded(userInitiated){
    if(!st.running||!st.blockCid)return false;
    const dk=dateKey(getLogicalDate(st.startTs));
    const b=getRhythmBlocks(dk).find(x=>x.cid===st.blockCid);
    if(b&&(!b.end||!b.start))return false;
    if(!b&&S.get(S.key('rblocks',dk))==null)return false; // 그날 기록이 이 기기에 아직 없으면 판단하지 않음
    // 막대가 아예 없으면(지웠거나 다른 기기에서 지움) 진행률 창·안내 없이 상태만 끔
    const info=b?{startTs:st.startTs,cid:st.cid,blockCid:st.blockCid,end:b.end,seconds:_rhythmDurationMin(b.start,b.end)*60,userInitiated:!!userInitiated}
      :{startTs:st.startTs,cid:st.cid,blockCid:st.blockCid,deleted:true};
    if(hasTicker){clearInterval(st.tickInterval);st.tickInterval=null;}
    if(persistKey)try{localStorage.removeItem(persistKey);}catch(e){}
    st.running=false;st.startTs=0;st.cid=null;st.blockCid=null;st.seconds=0;
    onExternalEnd(st,info);
    return !info.deleted;
  }

  // 이 기기의 시작 버튼이 아닌 곳(단축어·맥 위젯·다른 기기·리듬 등록창)에서 시작한 감상 막대를 이어받음(2026-12-29).
  // 끝나지 않았고 작품이 연결된 막대만. 막대는 그대로 두고 상태만 켬 — 그래서 새 막대가 생기거나 습관이 다시 체크되지 않음.
  function adopt(){
    if(st.running||st.starting||!config.adoptInfo)return false;
    const now=Date.now(),today=dateKey(getLogicalDate(now)),prev=dateKey(new Date(parseDk(today).getTime()-86400000));
    for(const dk of [today,prev]){
      const open=getRhythmBlocks(dk).filter(b=>b&&b.cid&&b.cat==='enjoy'&&b.contentCid&&b.start&&!b.end).sort((a,b)=>(b.created||0)-(a.created||0));
      for(const b of open){
        const extra=config.adoptInfo(b.contentCid);if(!extra)continue;
        // 시작 시각 — 만든 때와 막대의 시각이 같으면 초까지 정확한 만든 때를, 다르면(시간 정해서 시작 등) 막대의 시각을 씀
        const m=toMin(b.start),d=new Date(b.created||0);
        let ts=b.created;
        if(!ts||ts>now||d.getHours()*60+d.getMinutes()!==m||dateKey(getLogicalDate(ts))!==dk)ts=parseDk(dk).getTime()+(m<240?m+1440:m)*60000;
        if(ts>now||now-ts>16*3600000)continue;
        st.running=true;st.cid=b.contentCid;st.startTs=ts;st.blockCid=b.cid;
        onRestored(st,extra);persist();
        if(hasTicker)st.tickInterval=setInterval(()=>{onTick(st);},1000);
        return true;
      }
    }
    return false;
  }

  function stop(){
    if(!st.running)return;
    if(finishIfBlockEnded(true))return;
    const endTs=Date.now();
    const startTs=st.startTs,cid=st.cid,blockCid=st.blockCid;
    const seconds=Math.max(0,Math.round((endTs-startTs)/1000));
    if(hasTicker){clearInterval(st.tickInterval);st.tickInterval=null;}
    if(persistKey)try{localStorage.removeItem(persistKey);}catch(e){}
    st.running=false;st.startTs=0;st.cid=null;st.blockCid=null;st.seconds=0;
    // 오탭 방지 로직 없음 — 몇 초를 했든 항상 end를 채워 정상 종료. 실수로 눌렀다면
    // 리듬탭에서 직접 스와이프 삭제하면 됨(deleteRhythmBlock, 기존 UI 그대로). 예전에 "즉시생성+
    // 짧으면 자동삭제" 방식을 시도했다가 생성 upsert와 삭제 요청이 경합해 삭제가 무효화(되살아남)되는
    // 문제로 폐기된 이력이 있어, 자동삭제 자체를 다시 두지 않기로 함 — 오탭 처리를 사용자 수동
    // 삭제로 넘기는 대신 sync 경합의 여지를 원천 차단.
    autoLogReadingRhythm(blockCid,startTs,endTs);
    onStop(st,{startTs,endTs,cid,blockCid,seconds}); // st.running=false가 이미 확정된 뒤 호출
  }

  let lastStopAt=0;
  function toggle(cid,extra){
    // cid가 없는 호출(=현재 진행중인 항목을 그냥 멈춰라)은 종료 호출부에서
    // 인자 없이 쓰는 패턴 — 진행중이면 무조건 종료로 처리.
    if(st.running&&(cid===undefined||cid===null||st.cid===cid)){stop();lastStopAt=Date.now();return;}
    if(st.running)return; // 다른 항목이 이미 진행중이면 무시(동시에 하나만)
    // 정지 직후 같은 자리에 재생 링이 다시 그려지므로, 두 번 연달아 누르면 곧바로 새로 시작되던 문제 — 정지 후 1.5초 안의 시작은 무시
    if(Date.now()-lastStopAt<1500)return;
    start(cid,extra);
  }

  function restoreFromStorage(){
    if(!persistKey)return;
    try{
      const raw=localStorage.getItem(persistKey);
      if(!raw)return;
      const saved=JSON.parse(raw);
      if(!saved||!saved.startTs||!saved.cid){
        // cid 없이 저장된 손상된 값이면 복원하지 않고 정리 — cid 없는 "진행중" 유령 상태로
        // 복원되면 종료해도 리듬블록이 없어 아무 반응 없는 것처럼 보이는 UI 불일치가 생김.
        if(raw)try{localStorage.removeItem(persistKey);}catch(e){}
        return;
      }
      st.startTs=saved.startTs;st.cid=saved.cid;st.blockCid=saved.blockCid||null;
      st.running=true;
      if(hasTicker)st.tickInterval=setInterval(()=>{onTick(st);},1000);
      // 상태(running/cid/blockCid)가 전부 확정된 뒤에 부가 데이터 채우기+렌더링 콜백 호출.
      onRestored(st,saved);
    }catch(e){}
  }

  return{state:st,start,stop,toggle,restoreFromStorage,persist,adopt,reconcile:(userInitiated)=>finishIfBlockEnded(!!userInitiated)};
}

// ══════════════════════════════════════════════════════════
// ██ 콘텐츠 허브 (1/2 — 나머지는 콘텐츠허브 진입점~코멘트모아보기 부근) ██
// ══════════════════════════════════════════════════════════
// ── 시청 등록 (드라마/영화 전용) ──
// 스톱워치가 아닌 시작/종료 원탭 방식: 시작 탭에서 리듬블록을 end 없이 생성해두고,
// 종료 탭에서 end를 채워 마감 + 진행률·메모 모달을 연다. 초단위 표시가 없어 setInterval/화면복귀 보정이 불필요해짐.
const CSW_PERSIST_KEY='iikoto_content_watch_start';
// 실제 상태는 팩토리(_cswSw.state)가 들고 있고, 아래 _csw* 전역들은
// 기존 호출부(1235, 5655, 9232~9267, 11041~11123줄 등)가 그대로 읽을 수 있도록 각 콜백
// 시점에 동기화해주는 얕은 미러(mirror) 변수. 값의 소유자는 항상 _cswSw.state 쪽.
let _cswRunning=false,_cswCid=null,_cswCat=null,_cswTitle=null,_cswMk=null,_cswStartTs=0,_cswBlockCid=null;
function _cswSyncMirror(st){
  _cswRunning=st.running;_cswCid=st.cid;_cswCat=st.cat;_cswTitle=st.title;_cswMk=st.mk;_cswStartTs=st.startTs;_cswBlockCid=st.blockCid;
}
const _cswSw=createInstantCommitStopwatch({
  persistKey:CSW_PERSIST_KEY,
  checkReadingHabit:false,
  hasTicker:false,
  extraState:{cat:null,title:null,mk:null},
  adoptInfo:function(cid){
    const f=_findContentByCidNearMk(cid,monthKey(new Date())),c=f&&f.idx>=0?f.list[f.idx]:null;
    return c&&(c.cat==='drama'||c.cat==='movie')?{cat:c.cat,title:c.title||'',mk:f.mk}:null;
  },
  onResolve:function(st,cid,knownMk){
    // 1단계(조회 전용) — st.running은 아직 false. 여기서 렌더링하면 화면이 "시작 전" 상태로 그려지는
    // 순서버그가 남으므로 절대 렌더링 호출 금지(재생 버튼 눌러도 화면은 새로고침 전까지 안 바뀌는 먹통 증상의 원인).
    const found=knownMk?{mk:knownMk,list:getContents(knownMk),idx:getContents(knownMk).findIndex(c=>c.cid===cid)}:_findContentByCidNearMk(cid,_chArchiveMk||monthKey(new Date()));
    if(!found||found.idx<0)return false;
    const c=found.list[found.idx];
    st.cat=c.cat;st.title=c.title||'';st.mk=found.mk;
    return true;
  },
  buildTitleText:function(st){
    const catLabel=st.cat==='drama'?'드라마':'영화';
    return st.title?(catLabel+' - '+st.title):catLabel;
  },
  buildPersistPayload:function(st){return{cat:st.cat,title:st.title||'',mk:st.mk};},
  onStarted:function(st){
    // 2단계 — st.running=true 및 리듬블록 생성까지 전부 확정된 뒤 호출. 여기서만 렌더링/DOM 조작.
    if(_cswPendingCid===st.cid){_cswPendingCid=null;_cswPendingMk=null;} // pending 카드에서 재생 링으로 시작한 경우 pending 상태 정리
    // 최근 본 작품 우선노출(콘텐츠허브 스와이프 카드) 정렬 기준 — 기존 커밋 시점 로직을 시작 시점으로 이관
    const list=getContents(st.mk);
    const idx=list.findIndex(x=>x.cid===st.cid);
    if(idx>=0){list[idx].lastActivityAt=Date.now();saveContents(st.mk,list);}
    document.querySelector('.reading-icon-btn')?.classList.add('sw-active');
    if(_chArchiveMk)chExpandMonth(_chArchiveMk);
    _cswSyncMirror(st);
    // 앱 시작 중(스크립트를 읽는 도중)에 불림 — 카드가 쓰는 변수(_chArchiveMk 등)가 파일 뒤쪽에 선언돼 아직 준비 전이라
    // 그리다 실패했음(시청 중에 앱을 켜면 카드가 비던 원인, 2026-12-15 오류 기록으로 확인). 스크립트를 다 읽은 뒤 그림.
    setTimeout(()=>{renderCwatchMainCard();_refreshEveningContentRow();},0);
  },
  onRestored:function(st,saved){
    // restoreFromStorage()가 st.running=true 등을 이미 확정한 뒤 호출 — 여기선 저장해둔 부가데이터만 채우고 렌더링.
    st.cat=saved.cat;st.title=saved.title||'';st.mk=saved.mk||null;
    document.querySelector('.reading-icon-btn')?.classList.add('sw-active');
    _cswSyncMirror(st);
    // 앱 시작 중(스크립트를 읽는 도중)에 불림 — 카드가 쓰는 변수(_chArchiveMk 등)가 파일 뒤쪽에 선언돼 아직 준비 전이라
    // 그리다 실패했음(시청 중에 앱을 켜면 카드가 비던 원인, 2026-12-15 오류 기록으로 확인). 스크립트를 다 읽은 뒤 그림.
    setTimeout(()=>{renderCwatchMainCard();_refreshEveningContentRow();},0);
  },
  onStop:function(st,info){
    document.querySelector('.reading-icon-btn')?.classList.remove('sw-active');
    const minutesWatched=Math.round(info.seconds/60);
    if(_chArchiveMk)chExpandMonth(_chArchiveMk);
    _cswSyncMirror(st);
    refreshContentHubViews();
    renderCwatchMainCard();
    _refreshEveningContentRow();
    openContentProgressModal(info.cid,minutesWatched,info.seconds,st.mk); // 시간 문턱 없이 항상 띄움(리듬블록도 항상 생성되므로 일관되게)
  },
  onExternalEnd:function(st,info){
    document.querySelector('.reading-icon-btn')?.classList.remove('sw-active');
    _cswSyncMirror(st);
    if(_chArchiveMk)chExpandMonth(_chArchiveMk);
    refreshContentHubViews();
    renderCwatchMainCard();
    _refreshEveningContentRow();
    // 사용자가 종료를 직접 눌렀으면 평소처럼 진행률 입력창을, 취침시각 등으로 자동 정리된 경우엔 안내 토스트만.
    if(info.deleted)return;
    if(info.userInitiated)openContentProgressModal(info.cid,Math.round(info.seconds/60),info.seconds,st.mk);
    else showToast('켜 둔 시청을 '+info.end+'에 종료 처리했어요');
  }
});
// 시청 시작 확인 단계 — 포스터를 눌러 바로 스톱워치가 시작되면 실수 탭·연타 시 리듬 블록이 중복 생성될 위험이 있어,
// 포스터 탭 → 그 작품 하나만 남은 확인 배너("시작" 버튼 포함) → 버튼을 눌러야 실제 시작되는 2단계로 분리.
// 진행중(_cswRunning)일 때는 이 확인 단계를 거치지 않고 바로 종료로 이어짐(기존 동작 유지).
let _cswPendingCid=null,_cswPendingMk=null;
let _rdPendingCid=null; // 지금 탭에서 고른(아직 시작 안 한) 책 — 허브 통합 정리 때 선언이 같이 지워져 '없는 변수' 오류가 났음(2026-12-17)
// _cswStarting(연타방지 락) 등 나머지 상태는 공용 팩토리(_cswSw.state) 내부로 이동 —
// createInstantCommitStopwatch 정의부 참조.
// ── 시청 시작 선택 시트 — 진행중 드라마/영화 중 골라 스톱워치 시작, 없으면 새로 등록 후 바로 시작 ──
function _getOngoingWatchingWithCid(){
  return getRecentMonthsContents().filter(c=>c.status==='watching'&&(c.cat==='drama'||c.cat==='movie'))
    .sort((a,b)=>(b.lastActivityAt||0)-(a.lastActivityAt||0)); // 최근 본 작품 우선노출
}
function openWatchPicker(){
  const list=_getOngoingWatchingWithCid();
  const listEl=document.getElementById('watch-picker-list');
  if(!list.length){
    listEl.innerHTML='<div style="text-align:center;color:var(--tm);font-size:var(--dow-label-size);padding:10px 0;">진행중인 드라마·영화가 없어요</div>';
  }else{
    listEl.innerHTML=list.filter(c=>c.cid).map(c=>{
      const meta=CAT_ICON_META[c.cat];
      const posterHtml=c.poster?`<img class="watch-picker-item-poster" src="${safeUrl(c.poster)}" alt="">`:`<div class="watch-picker-item-poster-ph" style="background:${meta.color};"><i class="ti ${meta.icon}" aria-hidden="true"></i></div>`;
      return `<div class="watch-picker-item" onclick="closeSheet('watch-picker-sheet');selectPendingWatch('${c.cid}','${c._mk}');">
        ${posterHtml}<div class="watch-picker-item-title">${escapeHtml(c.title||'')}</div>
      </div>`;
    }).join('');
  }
  openSheet('watch-picker-sheet');
}
function openWatchNewContentPicker(){openSheet('watch-new-cat-sheet');}
// 콘텐츠 코너 메인 상단 카드 — 독서코너 rd-top과 같은 급으로 상시 노출. 재생 중이면 실시간 경과시간+정지, 아니면 시작 유도.
// 시작 전 상태는 두 단계: ①포스터 탭 → 그 작품 하나만 남기고 "시작" 버튼이 있는 확인 배너로 전환, ②버튼을 눌러야 실제 스톱워치 시작.
// 포스터 자체엔 onclick으로 바로 시작을 걸지 않아 실수 탭·연타로 인한 리듬 블록 중복 생성을 원천 차단.
// 포스터/진행률바 HTML은 아래 두 헬퍼로 통일 — 시청중·선택됨·단일·병렬 4가지 상태가 각자 따로 만들던 동일 마크업을 하나로 묶음.
function _cswPosterHtml(c,size){
  size=size||52;
  const meta=CAT_ICON_META[c.cat]||CAT_ICON_META.drama;
  return c.poster
    ?`<img class="rd-top-cover" src="${safeUrl(c.poster)}" style="width:${size}px;height:${Math.round(size*76/52)}px;object-fit:cover;">`
    :`<div class="rd-top-cover" style="width:${size}px;height:${Math.round(size*76/52)}px;background:${meta.color};display:flex;align-items:center;justify-content:center;"><i class="ti ${meta.icon}" style="font-size:22px;color:#fff;" aria-hidden="true"></i></div>`;
}
// 진행률 데이터(totalUnit)가 없으면 null — 독서코너 _rdProgressBarHtml과 동일 규칙.
function _cswProgressBarHtml(c,compact){
  if(!c||!c.totalUnit)return null;
  const cur=Math.min(c.currentUnit||0,c.totalUnit);
  const pct=Math.round((cur/c.totalUnit)*100);
  const unitLabel=c.cat==='drama'?'화':'분';
  const barMargin=compact?'margin-top:6px;':'';
  const subAlign=compact?'':'text-align:right;';
  return `<div class="rd-progress-bar" style="${barMargin}" onclick="event.stopPropagation();openContentProgressModal('${c.cid}')">
      <div class="rd-progress-track"><div class="rd-progress-fill" style="width:${pct}%;"></div></div>
      <div class="rd-progress-bead" style="left:${pct}%;"></div>
    </div>
    <div class="rd-top-sub" style="margin-top:-4px;${subAlign}">${cur}/${c.totalUnit}${unitLabel}</div>`;
}
// 시청 카드 본문 — 진행 중·고른 상태·목록 슬라이드가 같은 모양을 쓰도록 한 곳에서 만듦
function _chWatchBodyHtml(c,cid,mk,title,sub,running,onclick){
  return `<div class="rd-top-main"${onclick?` onclick="${onclick}" style="cursor:pointer;"`:''}>
      ${_cswPosterHtml(c||{cat:_cswCat||'drama'})}
      <div style="flex:1;min-width:0;">
        <div class="rd-top-title" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(title||'')}</div>
        <div class="rd-top-sub">${sub}</div>
      </div>
      <div class="rd-top-sw">${cswRingSvg(cid,mk,running)}</div>
    </div>
    ${(c&&_cswProgressBarHtml(c))||''}`;
}
function renderCwatchMainCard(){
  try{_renderCwatchMainCard();}
  catch(e){
    logAppErr('now-card',e);
    const el=document.getElementById('cwatch-main-card');
    if(el)el.innerHTML=`<div class="rd-top" onclick="renderCwatchMainCard()"><div class="rd-top-inner" style="cursor:pointer;"><div class="rd-top-title" style="color:var(--tm);">카드를 불러오지 못했어요</div><div class="rd-top-sub">눌러서 다시 불러오기</div></div></div>`;
  }
}
function _renderCwatchMainCard(){
  const el=document.getElementById('cwatch-main-card');if(!el)return;
  if(_cswRunning&&_cswCid){
    const found=_findContentByCidNearMk(_cswCid,_chArchiveMk||monthKey(new Date()));
    const c=found?found.list[found.idx]:null;
    el.innerHTML=`<div class="rd-top playing"><div class="rd-top-inner">${_chWatchBodyHtml(c,_cswCid,found?found.mk:monthKey(new Date()),_cswTitle,'시청 중',true)}</div></div>`;
    _chSyncTick();return;
  }
  // 확인 단계 — 포스터를 눌러 이 작품 하나가 선택된 상태. 재생 링(cswRingSvg)만 실제 시작 트리거 — 포스터/제목을 눌러도 동작 없음(실수 시작 방지)
  if(_cswPendingCid){
    const found=_findContentByCidNearMk(_cswPendingCid,_cswPendingMk||_chArchiveMk||monthKey(new Date()));
    const c=found?found.list[found.idx]:null;
    if(!c){_cswPendingCid=null;_cswPendingMk=null;renderCwatchMainCard();return;}
    el.innerHTML=`<div class="rd-top"><div class="rd-top-inner">${_chWatchBodyHtml(c,c.cid,c._mk||_cswPendingMk,c.title,'재생 버튼을 눌러 시작하세요',false)}</div></div>`;
    _chSyncTick();return;
  }
  // 통합 허브: 보는 콘텐츠와 읽는 책을 한 카드에서 — 책 스톱워치 진행 중·책을 고른 상태도 여기서 그림
  if(_swRunning&&_swBookCid){
    const book=getBooks().find(b=>b.cid===_swBookCid);
    if(book){el.innerHTML=`<div class="rd-top playing">${_rdTopSingleHtml(book,true)}</div>`;updateStopwatchDisplay();_chSyncTick();return;}
  }
  if(_rdPendingCid){
    const book=getBooks().find(b=>b.cid===_rdPendingCid);
    if(book){el.innerHTML=`<div class="rd-top">${_rdTopSingleHtml(book,false)}</div>`;_chSyncTick();return;}
  }
  // 항목 하나를 그리다 실패하면 그 항목만 빼고 그림(앱을 막 켰을 때 카드가 통째로 비던 문제, 2026-12-15)
  const items=_chNowItems().filter(it=>{try{_chNowSlide(it);return true;}catch(e){logAppErr('now-card item '+(it.k)+' '+(it.c&&it.c.title||''),e);return false;}});
  if(!items.length){
    el.innerHTML=`<div class="rd-top" onclick="openWatchPicker()">
      <div class="rd-top-inner" style="cursor:pointer;">
        <div class="rd-top-title" style="color:var(--tm);">진행 중인 콘텐츠가 없어요</div>
        <div class="rd-top-sub">눌러서 시청을 시작해보세요</div>
      </div>
    </div>`;
  }else if(items.length===1){
    el.innerHTML=`<div class="rd-top"><div class="rd-top-inner">${_chNowSlide(items[0])}</div></div>`;
  }else{
    el.innerHTML=`<div class="rd-top"><div class="rd-top-inner">`+buildSwipeCardHtml(items,_chNowSlide)+`</div></div>`;
    bindSwipeCard('cwatch-main-card');
  }
  _chSyncTick();
}
// 진행 중 목록 — 보는 드라마·영화와 읽는 책을 최근 활동 순으로
function _chNowItems(){
  const ts=v=>typeof v==='number'?v:(Date.parse(v)||0);
  return [..._getOngoingWatchingWithCid().filter(c=>c.cid).map(c=>({k:'w',c})),..._getOngoingReadingWithCid().map(c=>({k:'r',c}))]
    .sort((a,b)=>ts(b.c.lastActivityAt)-ts(a.c.lastActivityAt));
}
function _chNowSlide(it){
  const c=it.c;
  if(it.k==='r')return `<div onclick="chPickNow('r','${c.cid}')" style="cursor:pointer;">${_rdTopInnerBodyHtml(c,false)}</div>`;
  return _chWatchBodyHtml(c,c.cid,c._mk,c.title,'시청 시작 전',false,`chPickNow('w','${c.cid}','${c._mk}')`);
}
// 카드에서 하나를 고르면 그것만 남긴 카드로 — 실제 시작은 그 카드의 재생 링에서(실수 탭 방지, 기존 규칙 그대로)
function chPickNow(k,cid,mk){
  if(k==='w'){_rdPendingCid=null;_cswPendingCid=cid;_cswPendingMk=mk;}
  else{_cswPendingCid=null;_cswPendingMk=null;_rdPendingCid=cid;renderChQuotes();}
  renderCwatchMainCard();
}
// 시청 스톱워치 시간 글자 — 허브가 열려 있고 시청 중일 때만 1초마다
let _chTickT=null;
function _chSyncTick(){
  const need=_cswRunning&&document.getElementById('content-hub-ov').classList.contains('on');
  if(need){_chTick();if(!_chTickT)_chTickT=setInterval(_chTick,1000);}
  else if(_chTickT){clearInterval(_chTickT);_chTickT=null;}
}
function _chTick(){if(_cswRunning&&_cswStartTs)_paintSwRing('watch',Math.max(0,Math.floor((Date.now()-_cswStartTs)/1000)));}
// 포스터 탭 — 즉시 시작하지 않고 이 작품만 남긴 카드로 전환. 실제 시작은 그 카드의 재생 링(cswRingSvg)에서.
function selectPendingWatch(cid,mk){
  _cswPendingCid=cid;_cswPendingMk=mk;
  renderCwatchMainCard();
}
function watchPickNewContentCat(cat){
  closeSheet('watch-new-cat-sheet');
  openContentModal(cat,null,monthKey(new Date()),function(newCid){toggleContentStopwatch(newCid,monthKey(new Date()));});
}
function minToHHMM(mins){mins=((mins%1440)+1440)%1440;const h=Math.floor(mins/60),m=mins%60;return String(h).padStart(2,'0')+':'+String(m).padStart(2,'0');}
// 독서/콘텐츠 스톱워치의 "60초 커밋" 로직이 리듬블록 생성 부분에서
// 거의 완전히 동일하게 중복돼 있던 것을 공용 헬퍼로 통합. 각 스톱워치는
// 라벨 문구, 습관체크 여부, 최근활동 갱신 방식만 다르므로 그 차이는 옵션(opts)으로 받는다.
// opts: {text, contentCid, dk, startMin, checkReadingHabit}
// 반환: 새로 생성된 리듬블록의 cid.
function _commitEnjoyRhythmBlock(opts){
  const{text,contentCid,dk,startMin,checkReadingHabit}=opts;
  const blockCid=genCid();
  const blocks=getRhythmBlocks(dk);
  blocks.push({cat:'enjoy',start:minToHHMM(startMin),end:'',text,created:Date.now(),cid:blockCid,contentCid});
  saveRhythmBlocks(dk,blocks); // saveRhythmBlocks 내부에서 이미 autoSync('rblocks',dk) 호출 — 중복 호출 금지
  checkRhythmOverlapOnStart(dk,blockCid);
  // 안전장치: cid 없이 감상 리듬블록이 커밋되는 경우는 정상 흐름에선 없어야 하나,
  // 혹시라도 재발하면 조용히 묻히지 않도록 눈에 띄게 남김. 블록 자체는 그대로 생성해 감상시간
  // 데이터는 보존(삭제/차단하지 않음) — 다만 콘텐츠 연동만 못 하는 상태로 남는 걸 감지하기 위함.
  if(!contentCid){
    console.warn('[rhythm] enjoy 블록이 content_cid 없이 생성됨',{blockCid,dk,text});
    scheduleAlertAt('rhythm_cid_missing',blockCid,new Date(),
      '감상 기록에 콘텐츠 연동 누락',(text||'감상')+' 기록이 콘텐츠 연동 없이 저장됐어요. 확인해 주세요.');
  }
  if(checkReadingHabit)checkHabitDirect('reading',dk,minToHHMM(startMin)); // 스톱워치 독서 활동은 카테고리(감상)와 무관하게 '독서' 습관을 직접 체크, 시작시각 기준
  return blockCid;
}
// 아래 2개는 팩토리 인스턴스(_cswSw)로의 얇은 wrapper.
// 실제 로직(즉시커밋, 연타방지 락, 복원)은 createInstantCommitStopwatch 정의부 참조.
// 함수 이름은 그대로 유지 — 인라인 onclick 등 외부 호출부를 바꾸지 않기 위함.
function toggleContentStopwatch(cid,knownMk){_cswSw.toggle(cid,knownMk);}
// 켜 둔 시청·독서 스톱워치의 막대가 이미 닫혀 있으면(취침시각 자동마감, 다른 기기에서 종료 등) 스톱워치 상태를 정리 — 취침시각 저장·앱 복귀·시작 시 호출.
function reconcileStopwatchesWithBlocks(userInitiated){
  const a=_cswSw.reconcile(userInitiated),b=_swSw.reconcile(userInitiated);
  if(_cswSw.adopt()||_swSw.adopt())restoreStopwatchUI(); // 밖에서 시작한 감상 이어받기
  return a||b;
}
function stopContentStopwatch(){_cswSw.stop();}
// 새로고침·앱 재시작으로 메모리 상태가 초기화돼도 시청중 표시를 이어감(초단위 표시가 없어 setInterval 재개는 불필요)
_cswSw.restoreFromStorage();
// 콘텐츠 등록/수정(cat='book') 직후 독서코너 진행률 초기값을 세팅. 이제 book이 곧 contents 항목이므로
// cid로 직접 찾아 반영 — title 매칭을 없애 연결 끊김 버그 클래스를 원천 차단.
// 상태(status/endDate)는 confirmContent가 이미 contents에 저장했으므로 여기서 건드리지 않음 — 독서코너 전용 필드(단위·총량·표지·저자)만 맞춤.
// (예전엔 여기서 status를 book 용어 'paused'로 덮어써서 contents에 없는 상태값이 저장되고, 중단 책이 '읽는중'으로 보이던 버그가 있었음)
function syncContentToReadingBook(cid,poster,author,unit,totalPages){
  const found=_findContentByCidNearMkInRange(cid,_bookScanMonths());
  if(!found)return; // 방금 저장한 콘텐츠가 아직 로컬에 없을 리 없지만, 방어적으로 스킵
  const c=found.list[found.idx];
  const finalUnit=unit||'percent';
  // 이미 진행 중이던 책이면 기존 진행률(currentUnit/readSeconds)은 보존하고 상태/메타만 갱신.
  // 신규거나 단위가 바뀌면 currentUnit을 리셋(기존 upsertBookLocal 신규 생성 로직과 동일한 취지).
  if(c.unitLabel!==finalUnit){c.currentUnit=0;}
  c.unitLabel=finalUnit;
  c.totalUnit=finalUnit==='pages'?(totalPages||null):100;
  if(!c.readSeconds)c.readSeconds=0;
  if(poster)c.poster=poster;
  if(author)c.author=author;
  saveContents(found.mk,found.list);
}
// 콘텐츠 삭제 시 그 작품을 가리키던 리듬 블록(cat='enjoy', contentCid로 연결)도 함께 정리 —
// 콘텐츠만 지우고 리듬 블록을 그대로 두면 감상달력·아카이브 등 리듬 기반 조회에 고아 데이터로 계속 남는 문제가 있었음.
// startDate~endDate(또는 없으면 created 기준 앞뒤 여유) 범위만 순회 — 콘텐츠가 걸쳐있을 수 있는 날짜만 확인해 불필요한 전체 스캔 방지.
function deleteRhythmBlocksByContentCid(cid,startDate,endDate){
  if(!cid)return;
  let start=startDate?parseDk(startDate):new Date();
  let end=endDate?parseDk(endDate):new Date();
  // 시작/종료일 정보가 아예 없는 경우(음악 등 즉시등록형) 대비 하루 여유를 둠
  start.setDate(start.getDate()-1);
  end.setDate(end.getDate()+1);
  const dk=(d)=>dateKey(d);
  for(let d=new Date(start);d<=end;d.setDate(d.getDate()+1)){
    const curDk=dk(d);
    const blocks=getRhythmBlocks(curDk);
    const toRemove=blocks.filter(b=>b.contentCid===cid);
    if(!toRemove.length)continue;
    toRemove.forEach(b=>addDelPending('rblocks',curDk,b.cid));
    const remaining=blocks.filter(b=>b.contentCid!==cid);
    saveRhythmBlocks(curDk,remaining);
  }
}
function deleteContent(){
  if(!_contentCtx.item)return;
  const mk=_contentCtx.mk,contents=getContents(mk);
  const idx=contents.findIndex(c=>c.cid===_contentCtx.item.cid);
  if(idx>=0){
    const deletedItem=contents[idx];
    addDelPending('contents',mk,deletedItem.cid);
    contents.splice(idx,1);
    if(deletedItem.cid)deleteRhythmBlocksByContentCid(deletedItem.cid,deletedItem.startDate,deletedItem.endDate);
    // book 카테고리도 이 항목 자체가 book이므로 별도 삭제 불필요 — contents.splice로 이미 끝남
  }
  saveContents(mk,contents);closeModal('content-modal');renderContentTimeline();
}

// ══════════════════════════════════════════════════════════
// ██ 월간탭 (2/3 — 나머지는 MONTHLY REPORT 부근, HABIT MONTHLY~MONTHLY STAT BAR 부근) — 콘텐츠 검색(TMDB), 월간탭 콘텐츠타임라인에서 등록 ██
// ══════════════════════════════════════════════════════════
// ── API SEARCH
function apiSearchDebounce(q){
  clearTimeout(_apiTimer);
  if(_contentCtx&&_contentCtx.resume)_hideResumeCard(); // 제목을 다시 고치면 앞서 알아본 중단 작품 안내는 해제
  if(!q||q.length<1){hideApiResults(true);return;}
  _apiTimer=setTimeout(()=>apiSearch(q),400);
}
async function apiSearch(q){
  if(!q)return;
  const cat=_contentCtx.cat||'drama';
  const resultsEl=document.getElementById('api-results');if(!resultsEl)return;
  resultsEl.dataset.keep='';resultsEl.style.display='block';resultsEl.innerHTML='<div class="api-loading">검색 중...</div>';
  try{
    if(cat==='book')await searchKakaoBook(q,resultsEl);
    else if(cat==='music')await searchITunes(q,resultsEl);
    else await searchTMDB(q,cat,resultsEl);
  }catch(e){resultsEl.innerHTML='<div class="api-loading">검색 실패 — 직접 입력해주세요</div>';}
}
// 음악 검색 — 한국 스토어(country=KR)를 먼저 시도하고, 0건이거나 실패하면 country 없이(미국 스토어) 재시도.
// 2026-09에 KR이 song 검색에서 resultCount:0을 반환해 임시로 뺐던 것 — 복구 여부를 사람이 확인할 필요 없이 앱이 매번 스스로 판단하게 함.
// KR이 비었는데 미국은 결과가 있었다면 이번 세션에는 KR 시도를 생략(검색 지연 방지), 앱을 다시 열면 KR을 한 번 더 시도해 복구를 자동 감지.
// 곡 링크는 어느 스토어든 item.trackViewUrl(애플뮤직 링크)을 그대로 사용.
var _itunesKrBroken=false,_itunesSeq=0;
function _itunesJsonp(q,country){
  return new Promise(resolve=>{
    const cbName='_itunesCb'+(++_itunesSeq)+'_'+Date.now();
    const cleanup=()=>{delete window[cbName];const s=document.getElementById(cbName);if(s)s.remove();};
    const timer=setTimeout(()=>{cleanup();window[cbName]=function(){delete window[cbName];};resolve(null);},5000); // 늦게 오는 응답은 무시
    window[cbName]=function(data){clearTimeout(timer);cleanup();resolve((data&&data.results)||[]);};
    const script=document.createElement('script');
    script.id=cbName;
    script.src=`https://itunes.apple.com/search?term=${encodeURIComponent(q)}&entity=song&limit=6${country?'&country='+country:''}&callback=${cbName}`;
    script.onerror=()=>{clearTimeout(timer);cleanup();resolve(null);};
    document.body.appendChild(script);
  });
}
// 외부 검색 결과 한 줄(음악·영화·드라마·시즌·책 공용) — 포스터가 없으면 종류별 기호(placeholder)로 대신.
// subHtml은 이미 이스케이프한 부제(가수·연도·저자 등).
function _apiResultItem(poster,placeholder,title,subHtml,onClick){
  const div=document.createElement('div');div.className='api-result-item';
  div.innerHTML=(poster?`<img class="api-result-poster" src="${safeUrl(poster)}" alt="">`:`<div class="api-result-poster-placeholder">${placeholder}</div>`)
    +`<div class="api-result-info"><div class="api-result-title">${escapeHtml(title)}</div><div class="api-result-sub">${subHtml}</div></div>`;
  div.addEventListener('click',onClick);
  return div;
}
async function searchITunes(q,el){
  let results=null,krTried=false;
  if(!_itunesKrBroken){
    krTried=true;
    results=await _itunesJsonp(q,'KR');
  }
  if(!results||!results.length){
    const us=await _itunesJsonp(q,null);
    if(us&&us.length&&krTried)_itunesKrBroken=true; // KR은 비었는데 미국은 결과 있음 → 이번 세션엔 KR 생략
    results=us;
  }
  if(results===null){el.innerHTML='<div class="api-loading">검색 실패 — 직접 입력해주세요</div>';return;}
  results=results.slice(0,6);
  if(!results.length){el.innerHTML='<div class="api-loading">결과 없음</div>';return;}
  el.innerHTML='';
  results.forEach(item=>{
    const title=item.trackName||'';
    const artist=item.artistName||'';
    const date=(item.releaseDate||'').slice(0,4);
    const album=item.collectionName||'';
    const poster=item.artworkUrl100||null;
    el.appendChild(_apiResultItem(poster,'♩',title,escapeHtml(artist)+(date?' · '+escapeHtml(date):''),()=>selectApiResult(title,poster,artist,date,item.trackViewUrl||null,null,album)));
  });
}
async function searchTMDB(q,cat,el){
  const type=cat==='movie'?'movie':'tv';
  const url=`https://api.themoviedb.org/3/search/${type}?api_key=${TMDB_KEY}&query=${encodeURIComponent(q)}&language=ko-KR`;
  const res=await fetch(url);const data=await res.json();
  const results=(data.results||[]).slice(0,6);
  if(!results.length){el.innerHTML='<div class="api-loading">결과 없음</div>';return;}
  el.innerHTML='';
  results.forEach(item=>{
    const title=item.title||item.name||'';const date=(item.release_date||item.first_air_date||'').slice(0,4);
    const poster=item.poster_path?`https://image.tmdb.org/t/p/w92${item.poster_path}`:null;
    // 드라마는 TMDB가 전 시즌을 한 작품으로 주므로, 시즌이 2개 이상이면 시즌을 골라 "제목 시즌 N"으로 따로 등록(시즌마다 텀이 커서 완결을 시즌 단위로 처리하기 위함).
    el.appendChild(_apiResultItem(poster,'🎬',title,escapeHtml(date),()=>type==='tv'?pickTmdbSeason(item,title,poster,date,el):selectApiResult(title,poster,date,'',null,{tmdbId:item.id,tmdbType:type})));
  });
}
async function searchKakaoBook(q,el){
  const url=`https://dapi.kakao.com/v3/search/book?query=${encodeURIComponent(q)}&size=6`;
  try{
    const res=await fetch(url,{headers:{'Authorization':`KakaoAK ${KAKAO_KEY}`}});
    if(!res.ok){
      const errBody=await res.text();
      console.error('카카오 책 검색 실패',res.status,errBody);
      el.innerHTML=`<div class="api-loading">검색 실패 (${res.status}) — 잠시 후 다시 시도해주세요</div>`;
      return;
    }
    const data=await res.json();const results=(data.documents||[]).slice(0,6);
    if(!results.length){el.innerHTML='<div class="api-loading">결과 없음</div>';return;}
    el.innerHTML='';
    results.forEach(item=>{
      const title=item.title||'';const author=(item.authors||[]).join(', ');const poster=item.thumbnail||null;
      const isbn=item.isbn||''; // 카카오 응답: "isbn10 isbn13" 형태 공백구분 — 페이지 수 보완 조회용
      el.appendChild(_apiResultItem(poster,'📚',title,escapeHtml(author),()=>{selectApiResult(title,poster,author,item.publisher||'');fetchBookPageCountInto('cm-total-pages',isbn);}));
    });
  }catch(e){
    console.error('카카오 책 검색 네트워크 오류',e);
    el.innerHTML='<div class="api-loading">검색 중 오류가 발생했어요</div>';
  }
}
// ── 중단 콘텐츠 이어서 등록 (2026-12-04) ──
// 새로 등록하려는 작품이 같은 분류·같은 제목(책은 첫 저자까지)의 '중단' 항목이면 등록창에 안내 카드를 띄우고,
// '이어서'(기본)는 예전 항목을 되살려 진행·기록을 잇고, '처음부터 새로'는 새 항목으로 등록(예전 항목은 중단으로 남음).
function _normTitle(t){return String(t||'').toLowerCase().replace(/[\s\p{P}\p{S}]/gu,'');}
function _findStoppedContent(cat,title,author){
  const nt=_normTitle(title);if(!nt)return null;
  const na=_normTitle(String(author||'').split(',')[0]);
  let best=null;
  Object.keys(localStorage).forEach(k=>{
    const m=k.match(/^contents:(\d{4}-\d{2})$/);if(!m)return;
    getContents(m[1]).forEach(c=>{
      if(!c||c.cat!==cat||c.status!=='stopped'||!c.cid||_normTitle(c.title)!==nt)return;
      if(cat==='book'&&na&&c.author&&_normTitle(String(c.author).split(',')[0])!==na)return;
      if(!best||(c.endDate||'')>(best.c.endDate||''))best={c,mk:m[1]};
    });
  });
  return best;
}
function _md(dk){return `${parseInt(dk.slice(5,7),10)}월 ${parseInt(dk.slice(8,10),10)}일`;}
function _resumeProgressText(c){
  const cu=c.currentUnit;if(!cu)return '';
  if(c.cat==='book')return c.unitLabel==='pages'?cu+'쪽':(c.unitLabel==='percent'?cu+'%':'');
  if(c.cat==='drama')return cu+'화';
  if(c.cat==='movie')return cu+'분';
  return '';
}
function _resumeProgressHint(c){
  const cu=c.currentUnit||0,tu=c.totalUnit;
  if(c.cat==='book')return c.unitLabel==='pages'?(tu?`${cu} / ${tu}p`:(cu?cu+'p':'')):(cu?cu+'%':'');
  if(c.cat==='drama'&&cu)return tu?`${cu} / ${tu}화`:cu+'화';
  if(c.cat==='movie'&&cu)return tu?`${cu} / ${tu}분`:cu+'분';
  return '';
}
function _hideResumeCard(){
  if(_contentCtx)_contentCtx.resume=null;
  const el=document.getElementById('cm-resume-card');if(el)el.style.display='none';
}
function _checkResumeCandidate(title,author){
  _hideResumeCard();
  if(!_contentCtx||_contentCtx.mode!=='add'||!['book','drama','movie'].includes(_contentCtx.cat))return;
  const f=_findStoppedContent(_contentCtx.cat,title,_contentCtx.cat==='book'?author:'');
  if(!f)return;
  const c=f.c;
  const noun={book:'책',drama:'드라마',movie:'영화'}[c.cat];
  const josa=noun==='책'?'이에요':'예요';
  const stopDk=c.endDate||c.startDate;
  const prog=_resumeProgressText(c);
  document.getElementById('cm-resume-msg').textContent=stopDk?(prog?`${_md(stopDk)}, ${prog}에서 멈춘 ${noun}${josa}`:`${_md(stopDk)}에 멈춘 ${noun}${josa}`):`예전에 멈춘 ${noun}${josa}`;
  const sub=[];
  if(c.startDate)sub.push(_md(c.startDate)+' 시작');
  if(c.cat==='book'){const qn=getQuotes().filter(q=>q.bookCid===c.cid).length;if(qn)sub.push(`문장 ${qn}개`);}
  if(c.watchedDaysCount)sub.push(`감상 ${c.watchedDaysCount}일`);
  document.getElementById('cm-resume-sub').textContent=sub.join(' · ');
  document.getElementById('cm-resume-yes').textContent=c.cat==='book'?'이어서 읽기':'이어서 보기';
  document.getElementById('cm-resume-card').style.display='';
  _contentCtx.resume={c,mk:f.mk,choice:'resume'};
  setResumeChoice('resume');
}
function setResumeChoice(choice){
  const r=_contentCtx&&_contentCtx.resume;if(!r)return;
  r.choice=choice;
  document.getElementById('cm-resume-yes').classList.toggle('on',choice==='resume');
  document.getElementById('cm-resume-no').classList.toggle('on',choice==='new');
  const c=r.c,today=dateKey(getLogicalDate());
  document.getElementById('cm-start').value=choice==='resume'?(c.startDate||today):today;
  if(c.cat==='book'){
    if(choice==='resume'){setCmUnit(c.unitLabel==='pages'?'pages':'percent');document.getElementById('cm-total-pages').value=(c.unitLabel==='pages'&&c.totalUnit)?c.totalUnit:'';}
  }
  setCStatus('watching');
  renderCmProgressHint();
}
function selectApiResult(title,poster,sub1,sub2,musicUrl,tmdbMeta,album){
  document.getElementById('cm-title').value=title;hideApiResults(true);
  _selectedPoster=poster;_selectedAuthor=sub1||'';_selectedMusicUrl=musicUrl||null;
  // album/releaseYear는 음악 검색(searchITunes)에서만 의미 있는 값 — 책(sub2=출판사)·영화(sub2='') 오염 방지
  _selectedAlbum=(_contentCtx.cat==='music')?(album||null):null;
  _selectedReleaseYear=(_contentCtx.cat==='music')?(sub2||null):null;
  _selectedTotalUnit=null;
  const preview=document.getElementById('cm-poster-preview');
  if(preview){
    if(poster){preview.style.display='flex';document.getElementById('cm-poster-img').src=poster;document.getElementById('cm-poster-title').textContent=title;document.getElementById('cm-poster-sub').textContent=sub1+(sub2?' · '+sub2:'');}
    else preview.style.display='none';
  }
  if(tmdbMeta&&tmdbMeta.tmdbId)fetchTmdbTotalUnit(tmdbMeta.tmdbId,tmdbMeta.tmdbType);
  _checkResumeCandidate(title,sub1);
}
const OCR_PROXY_URL='https://ocr-prox.faith-003.workers.dev/';
// 문장 수집 — 카메라/갤러리로 찍은 종이책 사진에서 텍스트만 추출해 입력창에 채움.
// 이미지는 base64로 인코딩해 Worker로 보내고 응답(텍스트)만 받음 — 이미지 자체는 클라이언트/서버 어디에도 저장하지 않음.
async function handleQuoteOcrFile(file){
  if(!file)return;
  const statusEl=document.getElementById('rd-quote-ocr-status');
  const inp=document.getElementById('rd-quote-inp');
  if(statusEl)statusEl.style.display='flex';
  try{
    const base64=await fileToBase64(file);
    const res=await fetch(OCR_PROXY_URL,{
      method:'POST',
      headers:{'Content-Type':'application/json',...(getAppKey()?{'X-App-Key':getAppKey()}:{})}, // OCR 워커는 앱 키가 있어야 처리(감사 P1-12)
      body:JSON.stringify({imageBase64:base64})
    });
    if(!res.ok)throw new Error('OCR 서버 응답 오류');
    const data=await res.json();
    if(data.error)throw new Error(data.error);
    if(data.text&&inp){
      // 기존 입력 내용이 있으면 줄바꿈 후 이어붙이고, 없으면 그대로 채움 — 두 경우 모두 수정 가능한 상태 유지
      inp.value=inp.value.trim()?inp.value.trim()+'\n'+data.text:data.text;
      inp.focus();
    }
  }catch(e){
    console.error('문장 수집 OCR 실패',e);
    alert('사진에서 텍스트를 읽어오지 못했어요. 다시 시도해주세요.');
  }finally{
    if(statusEl)statusEl.style.display='none';
    // 같은 파일을 다시 선택해도 change 이벤트가 발생하도록 입력값 초기화
    document.getElementById('rd-quote-ocr-camera-input').value='';
    document.getElementById('rd-quote-ocr-gallery-input').value='';
  }
}
function fileToBase64(file){
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(reader.result);
    reader.onerror=reject;
    reader.readAsDataURL(file);
  });
}
const BOOK_PAGES_PROXY_URL='https://aladin-book-proxy.faith-003.workers.dev/'; // 워커 이름은 예전 그대로(aladin-book-proxy)
// 카카오 책 검색 결과의 isbn으로 책 페이지 수 워커(Cloudflare)를 조회해 페이지 수를 targetInputId에 채움.
// 워커는 2026-12-02 알라딘 OpenAPI 종료로 국립중앙도서관 ISBN 서지정보 API를 대신 조회함(server/README.md 참고).
// 카카오는 페이지 수 필드 자체가 없어서 별도 소스가 필요 — 검색 결과 클릭 직후 1회만 호출, 실패/누락 시 조용히 스킵(수동 입력 폴백 유지).
async function fetchBookPageCountInto(targetInputId,isbnRaw){
  const isbn=(isbnRaw||'').trim().split(/\s+/).pop(); // "isbn10 isbn13" 중 뒤쪽(13자리) 우선 사용
  if(!isbn)return;
  try{
    const res=await fetch(`${BOOK_PAGES_PROXY_URL}?isbn=${encodeURIComponent(isbn)}`);
    if(!res.ok)return;
    const data=await res.json();
    if(!data.pageCount)return;
    if(_contentCtx&&_contentCtx.resume&&_contentCtx.resume.choice==='resume')return; // 이어서 읽기면 예전 총 페이지 유지
    const input=document.getElementById(targetInputId);
    if(input)input.value=data.pageCount;
  }catch(e){
    console.error('책 페이지 수 조회 실패',e);
  }
}
// 드라마 검색 결과 클릭 → 시즌 목록 조회. 정규 시즌(0=스페셜 제외)이 1개 이하이거나 조회 실패면 기존처럼 작품 단위로 바로 선택.
// 2개 이상이면 같은 결과창을 시즌 목록으로 바꿔 보여주고, 고른 시즌의 화수·포스터로 "제목 시즌 N"을 등록한다.
async function pickTmdbSeason(item,title,poster,date,el){
  const single=()=>selectApiResult(title,poster,date,'',null,{tmdbId:item.id,tmdbType:'tv'});
  el.dataset.keep='1';el.style.display='block'; // 탭하면 입력창 blur 타이머(200ms)가 결과창을 닫아버리므로 시즌 목록이 뜨는 동안은 유지
  el.innerHTML='<div class="api-loading">시즌 확인 중...</div>';
  let seasons=[];
  try{
    const res=await fetch(`https://api.themoviedb.org/3/tv/${item.id}?api_key=${TMDB_KEY}&language=ko-KR`);
    if(res.ok){const data=await res.json();seasons=(data.seasons||[]).filter(s=>s.season_number>0);}
  }catch(e){console.error('TMDB 시즌 조회 실패',e);}
  if(seasons.length<=1){el.dataset.keep='';single();return;}
  el.innerHTML='';
  seasons.forEach(s=>{
    const sTitle=`${title} 시즌 ${s.season_number}`;
    const sYear=(s.air_date||'').slice(0,4);
    const sPoster=s.poster_path?`https://image.tmdb.org/t/p/w92${s.poster_path}`:poster;
    const eps=s.episode_count||0;
    el.appendChild(_apiResultItem(sPoster,'🎬',sTitle,[sYear,eps?eps+'화':'공개 예정'].filter(Boolean).join(' · '),()=>{
      selectApiResult(sTitle,sPoster,sYear||date,'',null,null);
      _selectedTotalUnit=eps||null; // selectApiResult가 비워둔 총량을 이 시즌 화수로 채움(공개 예정은 총량 없음)
      renderCmProgressHint();
    }));
  });
}
// TMDB 상세 엔드포인트로 총 회차(tv)/총 러닝타임분(movie)을 가져옴 — 검색 결과 클릭 직후 1회만 호출.
// 검색 엔드포인트엔 이 정보가 없어 상세 조회가 별도로 필요함(TMDB 자체 제약, /search가 아닌 /tv 또는 /movie 단건 조회 필요).
async function fetchTmdbTotalUnit(id,type){
  try{
    const url=`https://api.themoviedb.org/3/${type}/${id}?api_key=${TMDB_KEY}&language=ko-KR`;
    const res=await fetch(url);
    if(!res.ok)return;
    const data=await res.json();
    const totalUnit=type==='tv'?(data.number_of_episodes||null):(data.runtime||null);
    if(!totalUnit)return;
    _selectedTotalUnit=totalUnit;
    renderCmProgressHint();
  }catch(e){
    console.error('TMDB 상세 조회 실패',e);
  }
}
// 자동으로 채워진 총량을 등록 폼에 조용히 표시(입력창은 없음 — 수기 입력 대신 완전 자동)
function renderCmProgressHint(){
  const el=document.getElementById('cm-progress-hint');if(!el)return;
  const cat=_contentCtx.cat;
  const rs=_contentCtx.resume;
  if(rs&&rs.choice==='resume'){const t=_resumeProgressHint(rs.c);if(t){el.style.display='block';el.textContent=t;return;}}
  const showProgress=cat==='drama'||cat==='movie';
  if(!showProgress||!_selectedTotalUnit){el.style.display='none';el.textContent='';return;}
  const unitLabel=cat==='drama'?'화':'분';
  el.style.display='block';
  el.textContent=`총 ${_selectedTotalUnit}${unitLabel}`;
  const preview=document.getElementById('cm-poster-preview');
  if(preview&&preview.style.display==='none')preview.style.display='flex';
}
// 시즌 목록(pickTmdbSeason)이 떠 있는 동안엔 제목 입력창 blur(결과를 탭하면 발생)로 닫히지 않게 data-keep으로 막고,
// 시즌을 고르거나 새로 검색할 때만 force로 닫는다.
function hideApiResults(force){
  const el=document.getElementById('api-results');if(!el)return;
  if(el.dataset.keep==='1'&&!force)return;
  el.dataset.keep='';el.style.display='none';
}

// ══════════════════════════════════════════════════════════
// ██ 월간탭 (3/3 — 나머지는 MONTHLY REPORT 부근, API SEARCH 부근) — HABIT MONTHLY/CALENDAR/MONTHLY STAT BAR ██
// ══════════════════════════════════════════════════════════
// ── HABIT MONTHLY
// 습관마다 실제 "추적 중이던 기간"만 체크 대상으로 보고, 그 밖의 날짜(시작 전/일시중단/archive 이후)는
// 비활성 칸으로 표시 — 온오프를 몇 번 반복하든 그리드가 항상 정직하게 실제 추적 여부만 보여줌.
// createdAt/archivedAt 단일 값 방식은 재활성화할 때마다 과거 활성 구간(과거 createdAt)이
// 통째로 덮어써져 사라지는 문제가 있었음(예: 6월부터 하던 습관을 9월에 껐다 10월에 다시 켜면, 6~9월 실적이
// 통계에서 빠져버림) — periods(구간 배열, [{start,end}], end:null=진행중)로 전환해 온오프를 반복해도
// 각 활성 구간이 독립적으로 누적 보존되도록 함.
function _habitPeriods(h){
  return (h.periods&&h.periods.length)?h.periods:[];
}
function _isHabitActiveOn(h,dk){
  const periods=_habitPeriods(h);
  if(!periods.length)return true; // 구간 정보가 아예 없으면(아주 오래된 데이터) 항상 활성으로 간주
  // end에는 "비활성화한 당일"(_applyHabitToggle에서 today로 기록)이 저장되므로,
  // end 당일부터는 비활성으로 쳐야 함 — dk<p.end (당일 미포함)로 판정. 이전엔 dk<=p.end라 종료 당일까지
  // 활성으로 잘못 포함되어(달성률 분모/월간 캘린더 모두) 비활성화 당일 하루가 통계에 남아있었음.
  return periods.some(p=>(!p.start||dk>=p.start)&&(!p.end||dk<p.end));
}
function renderHabitMonthly(){
  const habits=getActiveHabits(),y=_calYear,mo=_calMonth; // archive(목록에서 제외)한 습관은 월간에서도 노출 안 함
  const dim=new Date(y,mo+1,0).getDate();
  const el=document.getElementById('habit-monthly');if(!el)return;
  el.innerHTML='';
  // 퍼센트 분모는 미니통계바와 동일 원칙: 당월인 경우 "오늘까지"만 반영(아직 안 온 날을 미달성으로 세지 않음).
  // 점 그리드는 달력 형태 유지 목적으로 31일 전체를 그대로 표시.
  const today=new Date();
  const isCurMonth=(y===today.getFullYear()&&mo===today.getMonth());
  const habitLastDay=isCurMonth?today.getDate():dim;
  // 이 렌더 호출 안에서만 쓰는 임시 캐시 — 한 달엔 주(week)가 4~5개뿐이라 습관 수만큼 반복해도 매번 새로 읽을 필요 없음.
  // localStorage 자체(S.get의 원본)는 동기화(syncHCDown 등)가 갱신하므로, 다음 renderHabitMonthly 호출 때는
  // 이 캐시가 비어있는 상태로 다시 시작해 항상 최신값을 읽음 — 동기화 반영 지연 없음.
  const wkChecksCache={};
  const getWkChecks=wk=>wkChecksCache[wk]||(wkChecksCache[wk]=getHabitChecks(wk));
  habits.forEach(h=>{
    const row=document.createElement('div');row.className='hm-row';
    const lbl=document.createElement('span');lbl.className='hm-lbl';
    const hIcon=getHabitIconFor(h);
    lbl.innerHTML=hIcon?`<i class="ti ${hIcon}" style="font-size:12px;vertical-align:-1px;margin-right:3px;" aria-hidden="true"></i>${escapeHtml(h.name)}`:escapeHtml(h.name);
    row.appendChild(lbl);
    const dots=document.createElement('div');dots.className='hm-dots';
    let checked_cnt=0,activeDayCnt=0;
    for(let d=1;d<=dim;d++){
      const date=new Date(y,mo,d);const dk=dateKey(date);const wk=weekKey(date);const dow=monIdx(date);
      const isHabitActive=_isHabitActiveOn(h,dk); // 습관 자체의 활성 기간(시작 전/archive 이후 여부) — 오프와 별개 개념
      const isVac=isVacationDate(dk);
      const isActive=isHabitActive&&!isVac; // 통계 분모(퍼센트)용 — 습관 비활성이거나 오프 기간이면 제외
      // 도트 색 표시는 "습관이 원래 비활성 기간"일 땐 기존처럼 계속 흐리게, "오프 기간이라 통계에서만 빠진 것"일 땐 체크 기록이 있으면 색을 보여줌.
      const actuallyChecked=isHabitActive&&!!getWkChecks(wk)[`${h.id}-${dow}`];
      if(isActive&&d<=habitLastDay){activeDayCnt++;if(actuallyChecked)checked_cnt++;}
      const dot=document.createElement('div');dot.className='hm-dot'+(isActive?'':' inactive');
      if(actuallyChecked){dot.style.background=getHabitColorSoft(h.color);}
      dots.appendChild(dot);
    }
    const pct=activeDayCnt>0?Math.round(checked_cnt/activeDayCnt*100):0;
    const pctEl=document.createElement('div');
    pctEl.style.cssText='font-size:var(--dow-label-size);color:var(--tm);margin-top:5px;padding-bottom:8px;width:100%;text-align:right;';
    pctEl.textContent=`${checked_cnt}/${activeDayCnt}일 · ${pct}%`;
    const wrap=document.createElement('div');wrap.style.cssText='display:flex;flex-direction:column;flex:1;';
    wrap.appendChild(dots);wrap.appendChild(pctEl);row.appendChild(wrap);el.appendChild(row);
  });
}

// ── CALENDAR
let _calYear=new Date().getFullYear();
let _calMonth=new Date().getMonth();
function calMonthKey(){return `${_calYear}-${pad(_calMonth+1)}`;}
function isCalCurrentMonth(){const n=new Date();return _calYear===n.getFullYear()&&_calMonth===n.getMonth();}
function isCalPastMonth(){const n=new Date();return _calYear<n.getFullYear()||(_calYear===n.getFullYear()&&_calMonth<n.getMonth());}
function updateMonthlyGoalTitle(){
  const el=document.getElementById('monthly-goal-title');if(!el)return;
  const ic='<i class="ti ti-flag-3 ico-13" aria-hidden="true"></i>';
  el.innerHTML=isCalCurrentMonth()?`${ic} 이번 달 목표`:`${ic} ${_calMonth+1}월 목표`;
}
let _calSelectedDay=null;

const _monthSynced={};
const MONTH_SYNC_TTL=60*1000; // 60초 — 이 시간이 지나면 캐시를 신뢰하지 않고 서버를 다시 조회.
// 무기한 캐시였을 때는, 세션 도중 서버 데이터가 외부(다른 기기, 직접 SQL 등)에서 바뀌어도
// 이 세션은 그 변경을 전혀 모른 채 "구버전 로컬 스냅샷"을 계속 유지하다가, 그 스냅샷을 그대로
// 업로드(saveContents 등)해버리면 서버의 새 데이터가 지워진 것처럼 되는 사고로 이어졌음.
// 월간탭 범위 동기화의 날짜별 반영(감사 P2-5) — 서버에 그날 기록이 0건이면 기기 사본도 비움.
// 예전엔 서버에 행이 있는 날짜만 덮어써서, 다른 기기에서 지운 메모·리듬이 이 기기에 계속 남았고
// 그 날짜를 고치면 서버에 되살아났음. 업로드 대기(pending)가 있는 날짜는 지금처럼 건드리지 않음.
function _monthDays(y,mo){const n=new Date(y,mo+1,0).getDate(),out=[];for(let d=1;d<=n;d++)out.push(`${y}-${pad(mo+1)}-${pad(d)}`);return out;}
function _applyMonthDay(type,dk,rows,before){
  if(localStorage.getItem(S.key(type,dk))!==before[type+dk])return; // 받는 사이 이 기기에서 고친 날은 덮지 않음
  if(S.get(S.key(type+'_pending',dk)))return;
  if(rows&&rows.length){S.set(S.key(type,dk),rows);markSyncedFromServer(type,dk);return;}
  const cur=S.get(S.key(type,dk));
  if(Array.isArray(cur)&&cur.length)S.set(S.key(type,dk),[]); // 기기에만 남은 옛 사본 정리(빈 날짜 키를 새로 만들지는 않음)
}
async function syncMonthRange(y,mo){
  if(!navigator.onLine)return false;
  const mk=`${y}-${pad(mo+1)}`;
  const lastSync=_monthSynced[mk];
  if(lastSync&&(Date.now()-lastSync)<MONTH_SYNC_TTL)return false;
  _monthSynced[mk]=Date.now();
  const daysInMonth=new Date(y,mo+1,0).getDate();
  const start=`${y}-${pad(mo+1)}-01`;
  const end=`${y}-${pad(mo+1)}-${pad(daysInMonth)}`;
  const before={};_monthDays(y,mo).forEach(dk=>['memos','rblocks','sleep','meals'].forEach(t=>{before[t+dk]=localStorage.getItem(S.key(t,dk));}));
  const kept=(t,dk)=>localStorage.getItem(S.key(t,dk))===before[t+dk];
  const [mRows,tRows,sRows,mlRows,hcRows,rbRows]=await Promise.all([
    supaFetch(`memos?date_key=gte.${start}&date_key=lte.${end}&order=created`),
    supaFetch(`todos?date_key=gte.${start}&date_key=lte.${end}&order=created`),
    supaFetch(`sleep?date_key=gte.${start}&date_key=lte.${end}`),
    supaFetch(`meal_entries?date_key=gte.${start}&date_key=lte.${end}`),
    supaFetch(`habit_checks?date_key=gte.${start}&date_key=lte.${end}`),
    supaFetch(`rhythm_blocks?date_key=gte.${start}&date_key=lte.${end}&order=created`)
  ]);
  if(mRows){
    const byDate={};
    mRows.forEach(r=>{(byDate[r.date_key]=byDate[r.date_key]||[]).push(memoRowToLocal(r));});
    _monthDays(y,mo).forEach(dk=>_applyMonthDay('memos',dk,byDate[dk],before));
  }
  if(tRows){
    const byDate={};
    // todoRowToLocal 공용 함수로 통합(필드 누락 버그 방지) + 캘린더 전용 캐시(cal_todos_cache_*)로
    // 저장처 분리. 예전엔 여기서 정식 todos_* 자리를 직접 덮어써서, 오늘탭이 쓰는 저장소와 캘린더가
    // 경쟁하며 서로 다른 시점에 서로 다른 완성도로 같은 자리를 채우는 구조였다(반복투두가 일시적으로
    // 풀려 보이던 버그의 근본 원인). 캘린더 미리보기(칸의 배지/막대)는 이제 이 캐시만 읽고, 오늘탭이
    // 쓰는 정식 todos_*는 여기서 더 이상 건드리지 않는다 — 날짜 클릭 시 뜨는 상세 화면은 지금처럼
    // 정식 todos_*를 그대로 읽으므로 항상 실시간 정확도를 유지한다(변경 없음).
    tRows.forEach(r=>{if(r.date_key===RESERVE_DK)return;/* 예비투두 관련 로직은 파일 하단 RESERVE_DK 블록(getReserveTodos 등) 참고 */(byDate[r.date_key]=byDate[r.date_key]||[]).push(todoRowToLocal(r));});
    // 서버에 그 날짜 일정이 하나도 없으면 byDate에 키 자체가 없어 예전엔 캐시가 갱신되지 않고 낡은 값이 남았음 —
    // 다른 기기·서버에서 지워진 일정이 달력에 유령처럼 계속 보이고 삭제도 안 되던 원인. 월 전체 날짜를 돌며 빈 날짜는 빈 목록으로 맞춤.
    for(let dd=1;dd<=daysInMonth;dd++){
      const dk=`${y}-${pad(mo+1)}-${pad(dd)}`;
      if(dk===RESERVE_DK)continue;
      // pending(오늘탭에서 이미 만든 미업로드 로컬 수정)이 있는 날짜는 정식 쪽이 항상 더 최신이므로
      // 캐시도 그 정식 값을 그대로 따라가게 함 — 캐시가 낡은 서버값으로 미리보기를 잘못 그리는 것 방지.
      const src=S.get(S.key('todos_pending',dk))?getTodos(dk):dedupeRecurTodos(byDate[dk]||[]);
      S.set(S.key('cal_todos_cache',dk),src);
    }
  }
  if(sRows)sRows.forEach(r=>{if(!S.get(S.key('sleep_pending',r.date_key))&&kept('sleep',r.date_key))S.set(S.key('sleep',r.date_key),sleepRowToLocal(r));});
  if(mlRows){
    const byDate={};
    mlRows.forEach(r=>{(byDate[r.date_key]=byDate[r.date_key]||[]).push(r);});
    Object.keys(byDate).forEach(dk=>{
      if(!kept('meals',dk))return;
      const pend=S.get(S.key('meals_fields_pending',dk))||[];
      const serverRow=mealRowsToLocal(byDate[dk]);
      if(!pend.length){S.set(S.key('meals',dk),serverRow);return;}
      // pending인 필드(아직 서버로 못 올라간 로컬 수정)만 로컬값 유지, 나머지는 서버값 반영.
      const local=getMeals(dk);
      const merged={...serverRow};
      pend.forEach(col=>{merged[col]=local[col];});
      S.set(S.key('meals',dk),merged);
    });
  }
  if(rbRows){
    const byDate={};
    // 공용 매핑(rhythmBlockRowToLocal)을 써야 contentCid·autoClosed가 빠지지 않음(감사 P1-3 — 자체 매핑이 두 필드를 누락해
    // 월간탭을 연 뒤 리듬을 고치면 그날 감상 블록이 작품 연결 없이 서버로 올라갔음)
    rbRows.forEach(r=>{(byDate[r.date_key]=byDate[r.date_key]||[]).push(rhythmBlockRowToLocal(r));});
    _monthDays(y,mo).forEach(dk=>_applyMonthDay('rblocks',dk,byDate[dk],before));
  }
  if(hcRows){
    const byWeek={};const timesByWeek={};
    hcRows.forEach(r=>{
      const d=parseDk(r.date_key);const wk=weekKey(d);const dow=monIdx(d);
      const key=`${r.habit_name}-${dow}`;
      (byWeek[wk]=byWeek[wk]||{})[key]=true;
      if(r.checked_time)(timesByWeek[wk]=timesByWeek[wk]||{})[key]=r.checked_time;
    });
    Object.keys(byWeek).forEach(wk=>{
      if(S.get('hc_pending_'+wk)||getDelPendingCids('hc',wk).length)return; // 업로드 대기 중인 주는 건드리지 않음(감사 5-1 — 방금 해제한 체크가 되살아나지 않게)
      const merged=Object.assign({},getHabitChecks(wk),byWeek[wk]);
      S.set(S.key('hc',wk),merged);
      if(S.get('hcsnap:'+wk))S.set('hcsnap:'+wk,{...S.get('hcsnap:'+wk),...Object.fromEntries(Object.keys(byWeek[wk]).map(k=>[k,(timesByWeek[wk]||{})[k]||null]))});
      if(timesByWeek[wk]){
        const mergedTimes=Object.assign({},getHabitCheckTimes(wk),timesByWeek[wk]);
        S.set(S.key('hcTime',wk),mergedTimes);
      }
    });
  }
  const prevMk2=(()=>{const d=new Date(y,mo-1,1);return `${d.getFullYear()}-${pad(d.getMonth()+1)}`;})();
  // 달력 격자에 나오는 전달/다음달 칸용 일정 데이터 — 전달 말일 쪽은 그 달에서 시작해 이어지는 연속일정(시작일 row에만 저장됨)까지
  // 잡으려고 MULTIDAY_LOOKBACK_DAYS일 전부터, 다음달 쪽은 격자에 보일 수 있는 최대 6일치만 가볍게 조회(todos만, 1회 왕복).
  const edgeDks=[];
  for(let i=1;i<=MULTIDAY_LOOKBACK_DAYS;i++)edgeDks.push(dateKey(new Date(y,mo,1-i)));
  for(let i=1;i<=6;i++)edgeDks.push(dateKey(new Date(y,mo,daysInMonth+i)));
  await Promise.all([syncContentsDown(mk),syncContentsDown(prevMk2),syncGoalDown(S.key('mgoal',mk)),syncTodosDownMany(edgeDks)]);
  return true;
}
function calShiftMonth(n){
  _calMonth+=n;
  if(_calMonth>11){_calMonth=0;_calYear++;}
  if(_calMonth<0){_calMonth=11;_calYear--;}
  _calSelectedDay=null;
  const el=document.getElementById('cal-detail');if(el)el.innerHTML='';
  renderCalendar();
  renderContentTimeline();
  renderHabitMonthly();
  renderMonthlyStatBar();
  renderGoalNote('monthly-goal-wrap',S.key('mgoal',calMonthKey()),isCalPastMonth());
  updateMonthlyGoalTitle();
  const sy=_calYear,smo=_calMonth;
  syncMonthRange(sy,smo).then(fetched=>{
    if(fetched&&_calYear===sy&&_calMonth===smo){
      renderCalendar();renderContentTimeline();renderHabitMonthly();renderMonthlyStatBar();
      renderGoalNote('monthly-goal-wrap',S.key('mgoal',calMonthKey()),isCalPastMonth());
      if(_calSelectedDay)renderCalDetail(_calSelectedDay);
    }
  });
}
function renderCalendar(){
  const wrap=document.getElementById('monthly-cal');if(!wrap)return;
  const y=_calYear,mo=_calMonth;
  const daysInMonth=new Date(y,mo+1,0).getDate();
  const today=new Date();
  const hasRecord={};
  const hasPending={};
  const eventsByDk={}; // 하루짜리 일정 배지 — 전달/다음달 칸까지 포함해 날짜키(dk)로 보관
  const todayDk=dateKey(today);
  const firstDayRaw=new Date(y,mo,1).getDay();
  const firstDay=(firstDayRaw+6)%7; // 월요일=0 기준으로 변환
  const totalCells=firstDay+daysInMonth;
  const trailingBlank=(7-(totalCells%7))%7;
  const totalWeeks=(firstDay+daysInMonth+trailingBlank)/7;
  // 격자 각 칸의 실제 날짜(전달/다음달 포함) — 인덱스 0이 첫 칸(월요일)
  const cellDkOf=(idx)=>dateKey(new Date(y,mo,idx-firstDay+1));
  for(let idx=0;idx<totalWeeks*7;idx++){
    const d=idx-firstDay+1;
    const dk=cellDkOf(idx);
    const todos=getCalTodos(dk);
    if(d>=1&&d<=daysInMonth){
      if(getMemos(dk).length>0||todos.some(t=>t.done)||getSleep(dk).sleep)hasRecord[d]=true;
      // 오늘 이후(오늘 제외, 순수 미래)에 미완료 투두(할일+시간표, 일정 제외)가 하나라도 있으면 표시 —
      // 일정은 이미 달력에 배지/막대로 노출되므로 동그라미 판정에서는 제외(중복 표기 방지).
      // 과거(has-record, 채움)와 겹치지 않도록 미래 날짜에만 한정.
      if(dk>todayDk&&todos.some(t=>!t.done&&!t.isEvent))hasPending[d]=true;
    }
    // 하루짜리 일정만 배지 대상(연속일정은 eventEndDate가 있으므로 여기서 제외 — 아래 bar로 별도 렌더)
    // 반복으로 생성된 일정도 getTodos(dk)가 이미 실체화해서 포함하고 있으므로 별도 조회 없이 자연히 함께 잡힘.
    // 같은 날 여러 일정이 있으면 시간순으로 표기(시간 있는 일정 먼저, 없는 일정은 뒤로)
    const evs=todos.filter(t=>t.isEvent&&!t.eventEndDate).sort((a,b)=>{
      if(!!a.eventTime!==!!b.eventTime)return a.eventTime?-1:1;
      if(a.eventTime&&b.eventTime)return a.eventTime.localeCompare(b.eventTime);
      return 0;
    });
    if(evs.length)eventsByDk[dk]=evs;
  }
  const multidayEvents=getMultiDayEventsForRange(cellDkOf(0),cellDkOf(totalWeeks*7-1),getCalTodos); // 격자 전체(전달/다음달 칸 포함)에 걸치는 연속일정 원본(중복 제거됨) — 캘린더 캐시 사용
  // 주(w)별 bar 목록을 미리 계산 — 전달/다음달 칸도 실제 날짜로 넘겨 그 칸까지 막대가 이어지게 함
  const weekBarsAll=[];
  for(let w=0;w<totalWeeks;w++){
    const weekDates=[];
    for(let c=0;c<7;c++)weekDates.push(cellDkOf(w*7+c));
    weekBarsAll.push(computeWeekBars(weekDates,multidayEvents));
  }
  // 총 슬롯 수(배지+bar 합쳐서 실제 보이는 줄) 상한 — 셀 높이를 넘지 않도록 2줄까지만 텍스트로, 나머지는 "+n개"
  const MAX_VISIBLE_SLOTS=2;
  // 애플 캘린더와 차이가 있는 날짜(열려 있는 항목만) — 날짜 칸에 작은 점 하나로 표시
  let h=`<div style="padding:4px 2px 0;">
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:16px;">
      <div class="nav-arr" onclick="calShiftMonth(-1)"><i class="ti ti-chevron-left" style="font-size:10px;color:var(--tm);" aria-hidden="true"></i></div>
      <span style="font-size:15px;font-weight:500;color:var(--tp);position:relative;">${y}년 ${mo+1}월${calSyncIconHtml()}</span>
      <div class="nav-arr" onclick="calShiftMonth(1)"><i class="ti ti-chevron-right" style="font-size:10px;color:var(--tm);" aria-hidden="true"></i></div>
    </div>
    <div class="cal-grid cal-day-name-row">`;
  DAYS_MON.forEach(d=>h+=`<div class="cal-day-name">${d}</div>`);
  h+=`</div>
    <div class="cal-grid cal-grid-body">`;
  // ── 주 단위로 "날짜 행" + "그 주의 bar 행(연속일정 있을 때만, 항상 배지보다 위)"을 순서대로 그림 ──
  for(let w=0;w<totalWeeks;w++){
    const weekBars=weekBarsAll[w];
    for(let c=0;c<7;c++){
      const cellIdx=w*7+c;
      const d=cellIdx-firstDay+1;
      const inMonth=d>=1&&d<=daysInMonth;
      const cdk=cellDkOf(cellIdx); // 이 칸의 실제 날짜(전달/다음달 칸이면 그쪽 날짜)
      const numLabel=inMonth?d:parseInt(cdk.slice(8,10),10);
      // 1일 앞·말일 뒤 남는 칸: 전달/다음달 날짜를 흐리게 표시하고 일정(배지/막대)도 함께 노출하되,
      // 칸 자체는 클릭 불가(기록·상세는 그 달로 이동해서 보도록) — 일정 배지는 자체 클릭으로 열림
      const isToday2=inMonth&&today.getFullYear()===y&&today.getMonth()===mo&&today.getDate()===d;
      const isSel=inMonth&&_calSelectedDay===d;
      let cls='cal-day';if(!inMonth)cls+=' other-month';if(isToday2)cls+=' today';if(isSel)cls+=' selected';if(hasRecord[d])cls+=' has-record';if(hasPending[d])cls+=' has-pending';
      // 이 칸을 지나가는 모든 bar의 "조각"을 그림 — 조각은 오직 이 칸 안에서만 존재하는 완결된 요소라 절대 밀리거나 클릭 영역이 어긋나지 않음.
      // 시작칸=텍스트+왼쪽 둥근모서리, 중간칸=빈 막대만(옆 칸과 이어지는 것처럼 보이지만 실제로는 각자 독립된 요소), 끝칸=오른쪽 둥근모서리.
      const cIdxInWeek=cellIdx-w*7;
      const barsHere=(weekBars||[]).filter(b=>cIdxInWeek>=b.left&&cIdxInWeek<b.left+b.width).sort((a,b2)=>a.row-b2.row);
      let barsHtml='';
      barsHere.forEach(bar=>{
        const ec=getEventCat(bar.ev.eventCat);
        const title=parseTodoTextParts(bar.ev.text).parts[0]||bar.ev.text;
        const isSegStart=(cIdxInWeek===bar.left); // 이 주 안에서 이 칸이 그 bar의 첫 칸인지
        const isSegEnd=(cIdxInWeek===bar.left+bar.width-1); // 이 주 안에서 이 칸이 그 bar의 마지막 칸인지
        // 실제 이벤트 전체의 시작/끝인지(주 경계에서 잘린 게 아니라 진짜 시작/끝인지)에 따라 둥근 모서리 부여
        const roundL=isSegStart&&!bar.clipStart?' bar-round-l':'';
        const roundR=isSegEnd&&!bar.clipEnd?' bar-round-r':'';
        const segText=isSegStart?title:''; // 텍스트는 시작 칸에만 표시(중간/끝 칸은 빈 막대로 이어지는 느낌만)
        barsHtml+=`<div class="cal-event-bar ev-${bar.ev.eventCat||'etc'}${roundL}${roundR}" title="${ec.label}: ${escapeAttr(title)}" onclick="event.stopPropagation();openEventSheet('${bar.ev._startDk}','${jsStrAttr(bar.ev.cid)}','${jsStrAttr(title)}');">${escapeHtml(segText)}</div>`;
      });
      // bar가 이미 차지한 슬롯만큼 하루짜리 배지 노출 개수를 줄임 — bar가 항상 우선(상단)이므로 배지는 남는 자리만 사용
      const usedByBar=barsHere.length;
      const remainSlots=Math.max(0,MAX_VISIBLE_SLOTS-usedByBar);
      let badges='';
      const evs=eventsByDk[cdk];
      const evsShown=evs?evs.slice(0,remainSlots):[];
      evsShown.forEach(ev=>{
        const ec=getEventCat(ev.eventCat);
        const title=parseTodoTextParts(ev.text).parts[0]||ev.text;
        const clickFn=ev.recurRuleCid
          ?`openRecurringItemSheet('${cdk}','${jsStrAttr(ev.cid)}','${jsStrAttr(ev.recurRuleCid)}','${jsStrAttr(title)}')`
          :`openEventSheet('${cdk}','${jsStrAttr(ev.cid)}','${jsStrAttr(title)}')`;
        badges+=`<div class="cal-event-badge ev-${ev.eventCat||'etc'}" title="${ec.label}: ${escapeAttr(title)}" onclick="event.stopPropagation();${clickFn};">${escapeHtml(title)}</div>`;
      });
      // "+n개"는 하루짜리 중 안 보인 것만 카운트(bar 자체는 항상 보이므로 미노출分에서 제외)
      const hiddenCount=(evs?evs.length-evsShown.length:0);
      if(hiddenCount>0)badges+=`<div class="cal-event-more">+${hiddenCount}개</div>`;
      h+=`<div class="${cls}"${inMonth?` onclick="calDayClick(${d})"`:' style="cursor:default;"'}><div class="cal-num">${numLabel}</div>${barsHtml}${badges}</div>`;
    }
  }
  h+=`</div></div>`;
  wrap.innerHTML=h;
  if(_calSelectedDay)renderCalDetail(_calSelectedDay);
}
// 월 제목 옆 아이콘 — 평소엔 거의 안 보이게 옅게, 열린 차이가 있을 때만 작은 숫자 동그라미
function calDayClick(d){
  _calSelectedDay=(_calSelectedDay===d)?null:d;
  renderCalendar();
  if(!_calSelectedDay){const el=document.getElementById('cal-detail');if(el)el.innerHTML='';}
}
// 하루 상세 HTML 생성 — 월간탭(renderCalDetail)에서 사용.
function buildDayDetailHtml(dk){
  const allMemos=getMemos(dk);const todos=getTodos(dk);const doneTodos=todos.filter(t=>t.done);const sleep=getSleep(dk);
  const meals=getMeals(dk);
  const oneLine=getDailyOneLine(dk);
  const headerHtml=oneLine?`<div style="font-size:var(--dow-label-size);color:var(--ts);font-style:italic;margin-bottom:10px;">&#x275D; ${escapeHtml(oneLine)} &#x275E;</div>`:'';
  let items='';
  if(sleep.sleep||sleep.wake){
    const m=sleepDurMin(sleep);
    const dur=m!=null?` · ${Math.floor(m/60)}h ${m%60}m`:'';
    items+=`<div class="cal-detail-row"><div class="cal-detail-icon"><i class="ti ti-moon-stars sub-tm-13" aria-hidden="true"></i></div><span class="cal-detail-text" style="color:var(--ts);">${sleep.sleep||'--'} 취침 · ${sleep.wake||'--'} 기상${dur}</span></div>`;
  }
  if(doneTodos.length>0){
    items+=`<div class="cal-detail-row" style="cursor:pointer;" onclick="calShowTodos('${dk}')"><div class="cal-detail-icon"><i class="ti ti-check" style="font-size:var(--dow-label-size);color:var(--tm);" aria-hidden="true"></i></div><span class="cal-detail-text" id="cal-todo-summary-${dk}">완료한 일 ${doneTodos.length}개 <i class="ti ti-chevron-right ico-inline-11" aria-hidden="true"></i></span></div>
      <div id="cal-todo-rows-${dk}" style="display:none;"></div>`;
  }
  // 미래 날짜(자정 기준, 월간탭 규칙과 동일) 전용 — 등록해둔 미완료 투두(할일/시간표) 요약.
  // 일정(isEvent)은 달력에 이미 배지/막대로 노출되고 있어 여기선 제외해 중복 표기를 피함.
  // 실제 체크/수정은 오늘탭에서 하도록, 요약 줄 옆에 이동 칩을 한 줄로 나란히 배치(jumpToDailyTab).
  const isFuture=dk>dateKey(new Date());
  if(isFuture){
    const pendingTodos=todos.filter(t=>!t.done&&!t.isEvent);
    if(pendingTodos.length>0){
      items+=`<div class="cal-detail-row" style="align-items:center;justify-content:space-between;">
        <span style="display:flex;align-items:center;gap:8px;cursor:pointer;" onclick="calShowPendingTodos('${dk}')"><div class="cal-detail-icon"><i class="ti ti-clock" style="font-size:var(--dow-label-size);color:var(--tm);" aria-hidden="true"></i></div><span class="cal-detail-text" id="cal-pending-summary-${dk}">예정된 일 ${pendingTodos.length}개 <i class="ti ti-chevron-right ico-inline-11" aria-hidden="true"></i></span></span>
        <span class="cal-jump-daily-chip" onclick="jumpToDailyTab('${dk}')">오늘탭에서 보기 <i class="ti ti-arrow-right ico-inline-11" aria-hidden="true"></i></span>
      </div>
      <div id="cal-pending-rows-${dk}" style="display:none;"></div>`;
    }
  }
  const MAX=3;const total=allMemos.length;
  // 시간순 정렬: toSortKey(04:00 기준)로 하루 시작 — 새벽 0~3시대는 하루 끝으로 취급
  const sortedMemos=[...allMemos].sort((a,b)=>{
        return toSortKey(a.time)-toSortKey(b.time);
  });
  const hiddenCnt=Math.max(0,total-MAX);
  const showMemos=hiddenCnt>0?sortedMemos.slice(0,MAX):sortedMemos;
  if(hiddenCnt>0)items+=`<div class="cal-detail-more" onclick="calShowAll('${dk}')">··· ${hiddenCnt}개 더 보기</div>`;
  if(showMemos.length>0){
    items+=`<div class="cal-memo-rows" id="cal-memo-rows-${dk}">`;
    showMemos.forEach(m=>{items+=`<div class="cal-detail-row"><span class="cal-detail-time">${m.time||''}</span><span class="cal-detail-text">${escapeHtml(m.text||'')}</span></div>`;});
    items+=`</div>`;
  }
  let mealHtml='';
  if(!isFuture){
    MEAL_KEYS.forEach(k=>{
      if(meals[k])mealHtml+=`<div class="cal-detail-row"><span class="cal-detail-time">${MEAL_LABELS[k]}</span><span class="cal-detail-text" style="flex:1;">${escapeHtml(meals[k])}</span>${meals[k+'_time']?`<span style="font-size:var(--dow-label-size);color:var(--tm);flex-shrink:0;">${meals[k+'_time']}</span>`:''}</div>`;
    });
    if(mealHtml)mealHtml=`<div style="font-size:var(--dow-label-size);font-weight:500;color:rgba(190,130,70,0.85);margin:12px 0 4px;">식사</div>${mealHtml}`;
  }
  if(!items&&!mealHtml){
    return headerHtml+'<div style="font-size:var(--dow-label-size);color:var(--tm);text-align:center;padding:10px 0;">이 날은 기록이 없어요</div>';
  }
  return headerHtml+items+mealHtml;
}
// 월간 캘린더의 "투두 추가하기" 진입점 — currentDate를 선택 날짜로 임시 전환해 기존 openTodoModal을 그대로 재사용.
// 저장/취소 후에는 confirmTodo(calMode 분기) 또는 closeModal에서 원래 날짜로 복원됨.
function openEventFromCalendar(d){
  const targetDate=new Date(_calYear,_calMonth,d);
  const restoreDate=currentDate.toISOString();
  currentDate=targetDate;
  openTodoModal(-1);
  const modal=document.getElementById('todo-modal');
  modal.dataset.calMode='1';
  modal.dataset.calRestoreDate=restoreDate;
  // 캘린더에서 여는 일정 추가는 '일정' 탭 + '약속' 카테고리가 기본 선택된 상태로 시작(가장 흔한 용도)
  selectTodoKind('event',document.querySelector('.todo-kind-tabs button.tk-event'));
}
// 월간 캘린더의 일정 배지를 탭했을 때 — 그 날짜로 currentDate를 임시 전환하고 해당 투두를 수정 모드로 염.
// openEventFromCalendar와 동일한 currentDate 전환/복원 구조를 재사용하되, editIdx를 넘겨 기존 값을 채워서 연다.
// year/month를 생략하면 캘린더 탭이 보고 있는 월(_calYear/_calMonth) 기준 — 오늘탭 등 다른 곳에서 호출할 땐 명시적으로 넘겨줌.
function openEventEditFromCalendar(d,editIdx,year,month){
  const y=year!=null?year:_calYear;
  const m=month!=null?month:_calMonth;
  const targetDate=new Date(y,m,d);
  const restoreDate=currentDate.toISOString();
  currentDate=targetDate;
  openTodoModal(editIdx);
  const modal=document.getElementById('todo-modal');
  modal.dataset.calMode='1';
  modal.dataset.calRestoreDate=restoreDate;
}
function renderCalDetail(d){
  const el=document.getElementById('cal-detail');if(!el)return;
  const dk=`${_calYear}-${pad(_calMonth+1)}-${pad(d)}`;
  ensureDateSynced(dk).then(fetched=>{if(fetched)renderCalDetail(d);});
  // 하루한줄은 별도 테이블 — 새 기기에서 전월 달력 클릭 시 누락될 수 있으므로 한 번 동기화
  const _olSyncKey='oneline_month_synced_'+`${_calYear}-${pad(_calMonth+1)}`;
  if(!sessionStorage.getItem(_olSyncKey)&&navigator.onLine){
    sessionStorage.setItem(_olSyncKey,'1');
    syncOnelineMonthRange(_calYear,_calMonth).then(fetched=>{if(fetched)renderCalDetail(d);});
  }
  const date=new Date(_calYear,_calMonth,d);
  const dateStr=`${_calMonth+1}월 ${d}일 ${DAYS[date.getDay()]}`;
  const dateHeaderHtml=`<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:4px;">
      <span class="cal-detail-date" style="margin-bottom:0;flex-shrink:0;">${dateStr}</span>
    </div>`;
  const bodyHtml=buildDayDetailHtml(dk);
  const addEventBtnHtml=`<div class="cal-add-event-btn" onclick="openEventFromCalendar(${d})"><i class="ti ti-plus ico-sz-13" aria-hidden="true"></i> 투두 추가하기</div>`;
  el.innerHTML=`<div class="cal-detail-wrap">${dateHeaderHtml}${bodyHtml}${addEventBtnHtml}</div>`;
  el.style.display='block';
  setTimeout(()=>el.scrollIntoView({behavior:'smooth',block:'nearest'}),100);
}
// 완료/예정 투두 펼침 토글 공용 헬퍼 — rowsPrefix/summaryPrefix의 DOM id 규칙과 label만 다르고
// 나머지 로직은 동일해 통합.
// dk 날짜의 미완료 투두를 "시간표(텍스트에 HH:MM 있음, 시간순) → 시간대 미설정 투두(오전/오후/저녁/미정 순)"로 정렬해 표시용 배열 반환
const _CAL_TS_ORDER={morning:0,afternoon:1,night:2,none:3};
function _calSortPendingTodos(todos){
  const timed=[],untimed=[];
  todos.forEach(t=>{
    const m=(t.text||'').match(SCHEDULE_TIME_RE);
    if(m){
      const hh=parseInt(m[1],10),mm=parseInt(m[2],10);
      if(hh<=23&&mm<=59){timed.push({t,min:hh*60+mm});return;}
    }
    untimed.push(t);
  });
  timed.sort((a,b)=>a.min-b.min);
  untimed.sort((a,b)=>(_CAL_TS_ORDER[a.timeSection||'none']??3)-(_CAL_TS_ORDER[b.timeSection||'none']??3));
  return timed.map(x=>x.t).concat(untimed);
}
function _calToggleTodoRows(dk,todos,rowsPrefix,summaryPrefix,label){
  const rowsWrap=document.getElementById(rowsPrefix+dk);if(!rowsWrap)return;
  const summaryEl=document.getElementById(summaryPrefix+dk);
  const isOpen=rowsWrap.style.display!=='none';
  if(isOpen){
    rowsWrap.style.display='none';
    if(summaryEl)summaryEl.innerHTML=`${label} ${todos.length}개 <i class="ti ti-chevron-right ico-inline-11" aria-hidden="true"></i>`;
  }else{
    rowsWrap.innerHTML=_calSortPendingTodos(todos).map(t=>`<div class="cal-detail-row" style="padding-left:20px;"><span class="cal-detail-text">${escapeHtml(t.text)}</span></div>`).join('');
    rowsWrap.style.display='block';
    if(summaryEl)summaryEl.innerHTML=`${label} ${todos.length}개 <i class="ti ti-chevron-down ico-inline-11" aria-hidden="true"></i>`;
  }
}
function calShowTodos(dk){
  _calToggleTodoRows(dk,getTodos(dk).filter(t=>t.done),'cal-todo-rows-','cal-todo-summary-','완료한 일');
}
// 미래 날짜용 — 미완료 투두를 읽기전용으로 나열(체크/수정 불가, 오늘탭 칩으로 유도). 일정(isEvent)은 달력에 이미 표기되므로 제외.
function calShowPendingTodos(dk){
  _calToggleTodoRows(dk,getTodos(dk).filter(t=>!t.done&&!t.isEvent),'cal-pending-rows-','cal-pending-summary-','예정된 일');
}
function calShowAll(dk){
  const memos=getMemos(dk);
  const rowsWrap=document.getElementById('cal-memo-rows-'+dk);if(!rowsWrap)return;
  const moreBtn=rowsWrap.parentElement?rowsWrap.parentElement.querySelector('.cal-detail-more'):null;
    const sorted=[...memos].sort(function(a,b){return toSortKey(a.time)-toSortKey(b.time);});
  const MAX=3;
  let extra='';sorted.slice(MAX).forEach(function(m){extra+=`<div class="cal-detail-row"><span class="cal-detail-time">${m.time||''}</span><span class="cal-detail-text">${escapeHtml(m.text||'')}</span></div>`;});
  rowsWrap.insertAdjacentHTML('beforeend',extra);
  if(moreBtn)moreBtn.remove();
}

// ── MONTHLY STAT BAR
// 월간·주간 미니 통계바(메모·완료 할일·습관 달성률·콘텐츠·평균 수면) — 날짜 범위만 다르고 규칙은 하나.
// 습관 달성률(%)만 "오늘까지"로 분모를 제한(아직 오지 않은 날을 미달성으로 세지 않음), 오프 기간도 분모에서 제외.
// 메모·할일·수면은 누적 합계·평균이라 범위 전체를 그대로 셈(안 온 날은 더해질 게 없음).
// 콘텐츠: 진행중은 제외, 완료(done/stopped)된 것만 종료일(endDate)이 범위 안이면 1회 카운트.
// music은 완결 개념이 없어 status가 항상 'watching'이라 위 필터를 못 통과 — 등록일(startDate) 기준으로 따로 셈.
// contentMk: getContentsForReport가 "그 달+전달 이월분"을 합쳐 주므로, 한 주는 끝나는 날이 속한 달 하나만 조회하면 충분.
function _renderStatBar(el,dates,contentMk,wrapStyle){
  let memos=0,todos=0,hc=0,ht=0,sleepMin=0,sleepCnt=0;
  const habits=getHabits();
  const today=new Date();today.setHours(0,0,0,0);
  dates.forEach(d=>{
    const dk=dateKey(d);
    memos+=getMemos(dk).length;todos+=getTodos(dk).filter(t=>t.done).length;
    const m=sleepDurMin(getSleep(dk));
    if(m!=null){sleepMin+=m;sleepCnt++;}
    if(d>today)return;
    const dow=monIdx(d);
    const checks=getHabitChecks(weekKey(d));
    habits.forEach(h=>{
      if(!_isHabitActiveOn(h,dk)||isVacationDate(dk))return;
      ht++;if(checks[`${h.id}-${dow}`])hc++;
    });
  });
  const pct=ht>0?Math.round(hc/ht*100):0;
  const fromDk=dateKey(dates[0]),toDk=dateKey(dates[dates.length-1]);
  const inRange=v=>!!v&&v>=fromDk&&v<=toDk;
  const all=getContentsForReport(contentMk);
  const cc=all.filter(c=>c.cat!=='music'&&isContentFinished(c)&&inRange(c.endDate)).length
    +all.filter(c=>c.cat==='music'&&inRange(c.startDate)).length;
  const avgSleep=sleepCnt>0?(sleepMin/sleepCnt/60).toFixed(1):'-';
  const item=(ic,v)=>`<div class="sbar-item"><i class="ti ${ic} sub-tm-13" aria-hidden="true"></i><span class="sbar-num">${v}</span></div>`;
  el.innerHTML=`<div class="stat-bar-wrap"${wrapStyle?` style="${wrapStyle}"`:''}>`
    +[item('ti-notes',memos),item('ti-checkbox',todos),item('ti-chart-donut',pct+'%'),item('ti-stack-2',cc),item('ti-moon-stars',avgSleep+'h')].join('<div class="sbar-div"></div>')
    +'</div>';
}
function renderMonthlyStatBar(){
  const el=document.getElementById('monthly-stat-bar');if(!el)return;
  const y=_calYear,mo=_calMonth,dim=new Date(y,mo+1,0).getDate();
  const dates=[];for(let d=1;d<=dim;d++)dates.push(new Date(y,mo,d));
  _renderStatBar(el,dates,calMonthKey());
}
function renderWeeklyStatBar(){
  const el=document.getElementById('weekly-stat-bar');if(!el)return;
  const wkStart=parseDk(weekKey(getWeeklyBase()).replace('week:',''));
  const dates=[];for(let i=0;i<7;i++){const d=new Date(wkStart);d.setDate(wkStart.getDate()+i);dates.push(d);}
  _renderStatBar(el,dates,monthKey(dates[6]),'border-top:none;margin-top:0;');
}



// ── 진행률 링

// ── DAILY ONE LINE
function getDailyOneLine(dk){
  const v=S.get(S.key('oneline',dk));
  if(typeof v==='string')return v;
  if(Array.isArray(v))return v.find(x=>typeof x==='string'&&x.trim())||'';
  return '';
}
function saveDailyOneLine(dk,text){
  S.set(S.key('oneline',dk),text);
  // goal_notes 테이블에 동기화 (key: oneline:YYYY-MM-DD) — 업로드 대기 표시 후 시도(실패·오프라인이면 나중에 재시도)
  markGPending(S.key('oneline',dk));
  gpendUpAndClear(S.key('oneline',dk));
}
function renderWkDayCard(){
  const el=document.getElementById('wk-day-card');if(!el)return;
  const now=new Date();
  const dk=_wkSelKey();const d=parseDk(dk);
  const isToday=dk===dateKey(now);
  const text=getDailyOneLine(dk);
  let msg='';try{msg=_habitDayMsg(dk);}catch(e){logAppErr('weekly habit msg',e);}
  el.innerHTML=`<div class="wkd-hd"><span>${d.getMonth()+1}월 ${d.getDate()}일 (${DAYS[d.getDay()]})</span><span class="wkd-go" aria-label="이 날로 가기"><i class="ti ti-arrow-right" aria-hidden="true"></i></span></div><div class="wkd-ol"></div>`+(msg?`<div class="wkd-hb">${msg}</div>`:'');
  el.querySelector('.wkd-go').addEventListener('click',()=>wkGoDay(dk));
  const row=el.querySelector('.wkd-ol');
  const edit=()=>{
    row.innerHTML='';
    const inp=document.createElement('input');
    inp.type='text';inp.value=getDailyOneLine(dk);inp.autocomplete='off';
    inp.placeholder=isToday?'오늘 하루 한 줄...':'이날의 한 줄...';
    inp.addEventListener('blur',()=>{saveDailyOneLine(dk,inp.value.trim());setTimeout(()=>{if(!row.isConnected)return;const ae=document.activeElement;if(ae&&row.parentNode.contains(ae))return;if(!row.parentNode.querySelector('.od-box'))renderWkDayCard();},150);});
    inp.addEventListener('keydown',e=>{if(e.key==='Enter')inp.blur();});
    row.appendChild(inp);
    // 하루한줄 초안 — 21시 이후, 오늘 칸이 비어 있을 때만
    if(isToday&&now.getHours()>=21&&!inp.value&&getClaudeKey()){
      const btn=document.createElement('span');
      btn.className='od-btn';
      btn.innerHTML='<i class="ti ti-sparkles" aria-hidden="true"></i>초안';
      btn.addEventListener('mousedown',e=>e.preventDefault());
      btn.addEventListener('click',()=>openOnelineDrafts(dk,row,inp,btn));
      inp.addEventListener('input',()=>{btn.style.display=inp.value?'none':'';});
      row.appendChild(btn);
    }
    return inp;
  };
  if(text){
    row.innerHTML=`<span class="hl">${escapeHtml(text)}</span>`;
    row.addEventListener('click',()=>{const inp=edit();inp.focus();const n=inp.value.length;try{inp.setSelectionRange(n,n);}catch(e){}},{once:true});
  }else edit();
}
// ── 하루한줄 초안 (2026-12-01) ──
// 그날 기록(식사·리듬·메모·끝낸 할 일·일정·컨디션)과 최근 하루한줄 말투를 보고 AI가 초안 3개를 제안.
// 고르면 입력칸에 채워질 뿐 저장은 평소처럼 엔터·칸 밖 누르기(blur)로 — 지우면 취소.
function _onelineDraftContext(dk){
  const lines=[];
  const meals=getMeals(dk);
  const mealTxt=MEAL_KEYS.filter(k=>meals[k]).map(k=>MEAL_LABELS[k]+' '+meals[k]);
  if(mealTxt.length)lines.push('식사: '+mealTxt.join(' / '));
  const blocks=getRhythmBlocks(dk).filter(b=>b&&RHYTHM_CATS[b.cat]);
  if(blocks.length)lines.push('한 일(리듬): '+blocks.map(b=>{
    const s=toMin(b.start),e=toMin(b.end);
    const dur=(s!=null&&e!=null)?(e>=s?e-s:e+1440-s):null;
    return RHYTHM_CATS[b.cat].label+(b.text?'('+b.text+')':'')+(dur!=null?' 약 '+(dur>=60?Math.round(dur/30)/2+'시간':dur+'분'):'');
  }).join(', '));
  const todos=getTodos(dk);
  const done=todos.filter(t=>!t.isEvent&&t.done&&t.text).map(t=>t.text).slice(0,10);
  if(done.length)lines.push('끝낸 할 일: '+done.join(', '));
  const events=todos.filter(t=>t.isEvent&&t.text).map(t=>t.text).slice(0,5);
  if(events.length)lines.push('일정: '+events.join(', '));
  const memos=getMemos(dk).map(m=>(m.text||'').trim()).filter(Boolean).slice(0,15).map(t=>t.length>80?t.slice(0,80)+'…':t);
  if(memos.length)lines.push('메모:\n- '+memos.join('\n- '));
  const score=getSleepScore(dk);
  if(score!=null)lines.push('아침 컨디션: '+getSleepScoreLevel(score).label);
  return lines.join('\n');
}
function _onelineStyleExamples(dk){
  const out=[];const d=parseDk(dk);
  for(let i=1;i<=180&&out.length<30;i++){
    d.setDate(d.getDate()-1);
    const t=(getDailyOneLine(dateKey(d))||'').trim();
    if(t&&t!=='[""]')out.push(t);
  }
  return out;
}
// 그날의 '달력상 위치' — 사용자는 "월요 시작", "12월 첫날", "8월도 끝자락", "한주의 끝"처럼 날짜 맥락을 자주 씀
function _onelineDayNote(dk){
  const d=parseDk(dk);
  const m=d.getMonth()+1,day=d.getDate();
  const last=new Date(d.getFullYear(),m,0).getDate();
  const notes=[];
  if(day===1)notes.push(m+'월 첫날');
  else if(day>=last-2)notes.push(m+'월 끝자락'+(day===last?'(마지막 날)':''));
  if(d.getDay()===1)notes.push('한 주의 시작(월요일)');
  if(d.getDay()===0)notes.push('한 주의 끝(일요일)');
  if(d.getDay()===5)notes.push('주말 앞(금요일)');
  return `${d.getFullYear()}년 ${m}월 ${day}일 ${DAYS[d.getDay()]}요일`+(notes.length?` — ${notes.join(', ')}`:'');
}
// 말투 지침 — 2026-06~11 하루 한 줄 약 140개를 분석해 정리(2026-12-01). 첫 버전 초안이 비유가 낯설고 말투가 달라서 구체화함.
const ONELINE_DRAFT_SYSTEM=`너는 사용자가 하루를 마치며 남기는 '하루 한 줄'의 초안을 세 개 써주는 도우미야. 사용자의 말투를 그대로 따라 써야 해.

[사용자 말투 — 지난 반년치 하루 한 줄 분석]
- 길이: 대부분 10~25자. 30자를 넘기지 말 것.
- 가장 자주 쓰는 틀은 "그날의 키워드, 한마디". 쉼표 앞에 그날을 대표하는 짧은 말(컨디션 저하 / 가족데이 / 월요 시작 / 12월 첫날 / 여행 3일차 / 8월도 끝자락), 쉼표 뒤에 느낌이나 한마디.
  예) 컨디션 저하, 쉬엄쉬엄 보낸 오늘 / 월요 시작, 하루가 종일 바쁘게 흘렀다 / 8월도 끝자락, 고생했다 / 고기먹고 수다떨고, 즐거운 일요일 마무리
- 끝맺음은 셋 중 하나:
  ① 명사로 끝내기 — ~한 하루, ~한 오늘, ~한 날, ~한 주말, ~마무리 (예: 집도 나도 돌보는 하루, 부지런히 보냈다 / 바빴던 한주, 그래도 순탄하게)
  ② 혼잣말 반말 — ~했다, ~좋아, ~최고야, ~괜찮아, ~좋겠어 (예: 역시 집이 최고야 / 이러니저러니해도 주말이 오는 건 좋아)
  ③ 나에게 하는 다짐 — ~하자, ~하기, ~해야지 (예: 아프지말고 오래오래 건강하자 / 다음주엔 운동 더 열심히하기~)
- 소재: 컨디션, 날씨와 계절, 달·주의 시작과 끝, 가족·친구와 보낸 시간, 맛있게 먹은 것, 일을 얼마나 해냈는지, 쉼. 그날 실제로 있었던 일 하나를 붙잡아 씀.
- 단어: 쉽고 일상적인 말만. 부지런히, 쉬엄쉬엄, 마무리, 시작, 끝자락, 즐겁게, 행복, 모처럼, 오랜만에, ~데이(가족데이·치팅데이) 같은 표현을 자연스럽게 씀.
- 문장부호: 쉼표를 자주 씀. 가끔 끝에 ~ 나 ! 를 붙임. 띄어쓰기는 말하듯 편하게(열심히하기, 잘보냈어).

[하지 말 것]
- 문학적인 비유, 어색한 단어 조합, 뜻이 애매한 문장. 소리 내 읽었을 때 바로 이해되지 않는 문장은 쓰지 말 것.
- 기록을 나열하거나 숫자·시각을 넣는 것.
- 기록에 없는 일을 지어내거나 원인과 결과를 꾸며내는 것.
- 예전 문장을 그대로 베끼는 것.
- 이모지, 따옴표.

[세 초안은 서로 다르게]
1) "키워드, 한마디" 틀로 그날을 한 줄 요약
2) 그날 가장 기억에 남을 일 하나와 그때의 기분
3) 나에게 하는 짧은 다짐이나 생각(①~③ 끝맺음 중 다짐형)

결과는 JSON 배열 하나로만: ["…","…","…"]`;
async function _fetchOnelineDrafts(dk){
  const ctx=_onelineDraftContext(dk);
  const ex=_onelineStyleExamples(dk);
  const user=`오늘: ${_onelineDayNote(dk)}\n\n`
    +(ex.length?`최근 하루 한 줄(최신순, 말투 참고):\n- ${ex.join('\n- ')}\n\n`:'')
    +`오늘 기록:\n${ctx||'(남긴 기록이 거의 없음)'}`;
  const raw=await callClaude(ONELINE_DRAFT_SYSTEM,[{role:'user',content:user}],300);
  if(!raw||String(raw).startsWith('__ERR__'))return null;
  const m=String(raw).match(/\[[\s\S]*\]/);
  try{
    const arr=JSON.parse(m?m[0]:raw);
    const list=(Array.isArray(arr)?arr:[]).map(x=>String(x||'').replace(/^["'“”]+|["'“”]+$/g,'').trim()).filter(Boolean).slice(0,3);
    return list.length?list:null;
  }catch(e){return null;}
}
async function openOnelineDrafts(dk,row,inp,btn){
  let box=row.nextElementSibling;
  if(box&&box.classList.contains('od-box'))return; // 이미 열려 있음
  box=document.createElement('div');box.className='od-box';
  row.after(box);row.style.borderBottom='none';
  const close=()=>{box.remove();row.style.borderBottom='';};
  // 다른 AI 기능과 같은 캐시 방식 — 그날 받은 초안은 기기(S)·서버(ai_cache)에 고정해 두고, '다시 받기'를 누를 때만 새로 만듦
  const cacheKey='oneline_drafts_'+dk;
  const parse=v=>{try{const a=typeof v==='string'?JSON.parse(v):v;return Array.isArray(a)&&a.length?a.filter(x=>typeof x==='string'&&x.trim()).slice(0,3):null;}catch(e){return null;}};
  const load=async(force)=>{
    box.innerHTML='<div class="od-loading">오늘 하루를 돌아보는 중.. 🌿</div>';
    let drafts=null;
    if(!force){
      drafts=parse(S.get(cacheKey));
      if(!drafts){drafts=parse(await aiCacheGet(cacheKey));if(drafts)S.set(cacheKey,drafts);}
    }
    if(!drafts){
      drafts=await _fetchOnelineDrafts(dk);
      if(drafts){S.set(cacheKey,drafts);aiCacheSet(cacheKey,JSON.stringify(drafts));}
    }
    if(!box.isConnected)return;
    if(!drafts){
      box.innerHTML='<div class="od-loading">초안을 받지 못했어요</div><div class="od-ft"><span data-a="re"><i class="ti ti-refresh" aria-hidden="true"></i>다시 받기</span><span data-a="close">닫기</span></div>';
    }else{
      box.innerHTML=drafts.map((t,i)=>`<div class="od-opt" data-i="${i}"><i class="ti ti-point-filled" aria-hidden="true"></i>${escapeHtml(t)}</div>`).join('')
        +'<div class="od-ft"><span data-a="re"><i class="ti ti-refresh" aria-hidden="true"></i>다시 받기</span><span data-a="close">닫기</span></div>';
      box.querySelectorAll('.od-opt').forEach(o=>o.addEventListener('click',()=>{
        close();
        inp.value=drafts[+o.dataset.i];
        if(btn)btn.style.display='none';
        inp.focus();const n=inp.value.length;try{inp.setSelectionRange(n,n);}catch(e){}
      }));
    }
    const re=box.querySelector('[data-a="re"]');if(re)re.addEventListener('click',()=>load(true));
    const cl=box.querySelector('[data-a="close"]');if(cl)cl.addEventListener('click',close);
  };
  load(false);
}
// ── TODO DRAG
// ══════════════════════════════════════════════════════════
// ██ 초기화 (1/2 — 나머지는 파일 끝 HOME/INIT/마이그레이션) ██
// ══════════════════════════════════════════════════════════
// ── LOAD
function tabularTimeHtml(str){
  if(!str)return'';
  return str.split('').map(c=>`<span style="display:inline-block;width:${c===':'?'0.32em':'0.62em'};text-align:center;">${c}</span>`).join('');
}
// ── 오늘탭 마무리: 뭐먹지/해빗 카드 렌더 ──
function renderTodayMeal(){
  const el=document.getElementById('daily-meal-card');if(!el)return;
  const dk=dateKey(currentDate);
  const m=getMeals(dk);
  const items=MEAL_KEYS.filter(k=>m[k]);
  // 시간이 등록된 항목이 하나라도 있으면 시간순 정렬, 없으면 기본 순서 유지
  const hasAnyTime=items.some(k=>m[k+'_time']);
  if(hasAnyTime){
    items.sort((a,b)=>{
      const ta=m[a+'_time']||'99:99';
      const tb=m[b+'_time']||'99:99';
      return ta.localeCompare(tb);
    });
  }
  let html='';
  items.forEach(k=>{
    const t=m[k+'_time'];
    const timeHtml=t?`<span class="meal-time-tag" onclick="openMealTimePicker('${dk}','${k}')" title="식사 시간 고치기">${tabularTimeHtml(t)}</span>`:`<button class="meal-time-btn" onclick="recordMealTime('${dk}','${k}')" title="식사 시간 기록"><i class="ti ti-check" style="font-size:10px;" aria-hidden="true"></i></button>`;
    const memoHtml=m[k+'_memo']?`<div class="meal-memo-line">${escapeHtml(m[k+'_memo'])}</div>`:'';
    html+=`<div class="cal-detail-row"><span class="cal-detail-time${m[k+'_shoot']?' shoot':''}${m[k+'_out']?' out':''}">${m[k+'_out']?'외식':MEAL_LABELS[k]}</span><span class="cal-detail-text" style="flex:1;cursor:pointer;" onclick="openWellness('meal')" title="식단 탭에서 보기">${escapeHtml(m[k])}${memoHtml}</span>${timeHtml}</div>`;
  });
  el.innerHTML=html||'<div style="font-size:var(--dow-label-size);color:var(--tm);text-align:center;padding:8px 0;">주간 메뉴판에서 적어보세요</div>';
  renderTodayStrip();
}
function recordMealTime(dk,k){
  const now=new Date();
  patchMealField(dk,k,'time',`${pad(now.getHours())}:${pad(now.getMinutes())}`);
}
// 카탈로그 도입으로 4색→7색 확장(lavender/orange/warmgray 추가) — 각 팔레트는 index.html의
// --pal-*-bg/text/border 변수가 실제로 존재하는 것만 사용(peach는 존재하지 않아 orange로 대체).
// 습관 색상을 리듬 카테고리와 통일하며 lime 추가(정리↔리듬home). mint는 새 습관 기본색에서는 빠졌지만
// 지금도 mint로 저장된 습관이 있어(2026-12 확인) 매핑을 유지.
const HABIT_COLOR_BG={mint:'var(--pal-mint-bg)',pink:'var(--pal-pink-bg)',sky:'var(--pal-sky-bg)',yellow:'var(--pal-yellow-bg)',lavender:'var(--pal-lavender-bg)',orange:'var(--pal-orange-bg)',warmgray:'var(--pal-warmgray-bg)',lime:'var(--pal-lime-bg)'};
const HABIT_COLOR_TEXT={mint:'var(--pal-mint-text)',pink:'var(--pal-pink-text)',sky:'var(--pal-sky-text)',yellow:'var(--pal-yellow-text)',lavender:'var(--pal-lavender-text)',orange:'var(--pal-orange-text)',warmgray:'var(--pal-warmgray-text)',lime:'var(--pal-lime-text)'};
const HABIT_COLOR_BORDER={mint:'var(--pal-mint-border)',pink:'var(--pal-pink-border)',sky:'var(--pal-sky-border)',yellow:'var(--pal-yellow-border)',lavender:'var(--pal-lavender-border)',orange:'var(--pal-orange-border)',warmgray:'var(--pal-warmgray-border)',lime:'var(--pal-lime-border)'};
// 배경으로 넓게 깔리는 곳(체크된 해빗 칸 등)엔 solid 대신 이 연한톤을 사용 — 파스텔 기조 유지
function getHabitColorSoft(colorKey){
  return HABIT_COLOR_BG[colorKey]||'var(--pal-pink-bg)';
}
function getHabitColorText(colorKey){
  return HABIT_COLOR_TEXT[colorKey]||'var(--pal-pink-text)';
}
function getHabitColorBorder(colorKey){
  return HABIT_COLOR_BORDER[colorKey]||'var(--pal-pink-border)';
}
function renderDailyHabitCheck(){
  const el=document.getElementById('daily-habit-box');if(!el)return;
  const habits=getActiveHabits();
  if(!habits.length){el.innerHTML='<div style="font-size:var(--dow-label-size);color:var(--tm);text-align:center;padding:6px 0;width:100%;">습관을 추가해보세요</div>';renderTodayStrip();return;}
  const wk=weekKey(currentDate),dow=monIdx(currentDate);
  const checks=getHabitChecks(wk);
  el.innerHTML='';
  habits.forEach(function(h){
    const key=h.id+'-'+dow;
    const checked=!!checks[key];
    const rgba=getHabitColorSoft(h.color);
    const rgbaText=getHabitColorText(h.color);
    const hIcon=getHabitIconFor(h);
    const isGlass=document.documentElement.dataset.theme==='glass';
    const offC='rgba(var(--divider-rgb),0.45)'; // 상태 한 줄에서 열 땐 이름 없이 아이콘만 — 안 한 해빗은 흐린 아이콘
    const innerMark=isGlass
      ?(hIcon
        ?'<i class="ti '+hIcon+'" style="font-size:16px;color:'+(checked?rgbaText:offC)+';" aria-hidden="true"></i>'
        :'<i class="ti ti-check" style="font-size:15px;color:'+(checked?rgbaText:offC)+';" aria-hidden="true"></i>')
      :(hIcon
        ?'<i class="ti '+hIcon+'" style="font-size:12px;color:'+(checked?rgbaText:offC)+';" aria-hidden="true"></i>'
        :'<i class="ti ti-check" style="font-size:12px;color:'+(checked?rgbaText:offC)+';" aria-hidden="true"></i>');
    const rgbaBorder=getHabitColorBorder(h.color);
    const col=document.createElement('div');col.className='habit-check-col';
    const chkStyle=checked?(isGlass?' style="border-color:'+rgbaText+';"':' style="background:'+rgba+';border-color:'+rgbaBorder+';"'):'';
    col.innerHTML='<div class="habit-check-name">'+escapeHtml(h.name)+'</div><div class="habit-chk2'+(checked?' on':'')+'"'+chkStyle+'>'+innerMark+'</div>';
    col.querySelector('.habit-chk2').addEventListener('click',function(){
      toggleHabitCheckWithTime(wk,h.id,dow,dateKey(currentDate));
      renderDailyHabitCheck();
      if(document.getElementById('v-monthly')&&document.getElementById('v-monthly').classList.contains('on'))renderHabitMonthly();
      if(document.getElementById('v-weekly')&&document.getElementById('v-weekly').classList.contains('on'))refreshWeekBoard();
    });
    el.appendChild(col);
  });
  renderTodayStrip();
}

// ── 오늘탭 상태 한 줄(2026-12-11 시험) — 수면·다음 끼니·해빗 세 칸. 칸을 누르면 바로 아래 해당 카드가 펼쳐지고, 다시 누르면 접힘 ──
let _tdOpen=null;
const TD_CELLS={sleep:{icon:'ti-moon-stars',pal:'lavender'},meal:{icon:'ti-tools-kitchen-3',pal:'orange'},habit:{icon:'ti-circle-check',pal:'mint'}};
// dkOverride: 밤 11시 이후 '취침'은 내일 날짜 기록에 넣음(수면 기록은 일어나는 날 기준 — 예: 12/20 23:30에 자면 12/21 기록의 잠든 시각)
function tdSleepNow(w,dkOverride){
  const dk=dkOverride||dateKey(currentDate),prev=getSleep(dk)[w]||'';
  const n=new Date();
  applySleepTime(dk,w,`${pad(n.getHours())}:${pad(n.getMinutes())}`);
  const v=getSleep(dk)[w];
  if(dkOverride)renderTodayStrip();
  // 되돌리기는 시각만 원래대로(기상 후속 처리 — 해빗 체크·점수 창 — 는 다시 돌리지 않음)
  showUndoAction(`${v} ${w==='sleep'?'취침':'기상'} 기록했어요`,()=>{const d=getSleep(dk);if(prev)d[w]=prev;else delete d[w];saveSleepData(dk,d);if(dk===dateKey(currentDate))loadSleep();else renderTodayStrip();});
}
function tdToggle(k){_tdOpen=_tdOpen===k?null:k;renderTodayStrip();}
function _tdApplySections(){
  const card=document.getElementById('sleep-card');
  if(card)card.style.display=_tdOpen==='sleep'?'':'none';
  const m=document.getElementById('td-sec-meal'),h=document.getElementById('td-sec-habit');
  if(m)m.style.display=_tdOpen==='meal'?'':'none';
  if(h)h.style.display=_tdOpen==='habit'?'':'none';
}
// 상태 한 줄은 수면·식사·해빗 렌더 끝에서 불리므로, 여기서 오류가 나도 호출한 쪽 화면이 깨지지 않게 감쌈
function renderTodayStrip(){try{_renderTodayStrip();}catch(e){logAppErr('today-strip',e);}}
function _renderTodayStrip(){
  const el=document.getElementById('td-strip');if(!el)return;
  const dk=dateKey(currentDate);
  const sl=getSleep(dk);
  let sv='—',su='',slab='수면';
  if(sl.sleep&&sl.wake){const mm=sleepDurMin({sleep:sl.sleep,wake:sl.wake});if(mm>0){sv=(Math.round(mm/6)/10).toFixed(1);su='h';}}
  // 오늘(04시 기준 논리 날짜)을 볼 때는 수면 칸에서 바로 기록 — 기록 전: '취침' 버튼, 잠든 뒤: 잠든 시각 + '기상' 버튼, 둘 다 있으면 수면 시간
  // 자정~새벽 4시엔 앱의 '오늘' 화면이 달력 날짜(예: 12/21)인데 04시 기준 날짜는 전날(12/20)이라 버튼이 안 나오고 '—'만 보였음 — 둘 다 허용
  else if(dk===dateKey(new Date())||dk===dateKey(getLogicalDate())){
    const act=(w,lab)=>`<span class="td-act" onclick="event.stopPropagation();tdSleepNow('${w}')">${lab}</span>`;
    if(!sl.sleep&&!sl.wake){sv=act('sleep','취침');}
    // 기상은 바로 기록하지 않고 기존 기상 시간 창을 엶(빈 칸이면 지금 시각에서 시작) — 일어난 지 좀 지나서 누르는 경우가 많아서
    else if(sl.sleep&&!sl.wake){sv=`<span class="td-act" onclick="event.stopPropagation();openTimeModal('wake')">기상</span>`;slab=`${sl.sleep} 잠듦`;} // 잠든 시각은 윗줄로, 아랫줄은 버튼만
  }
  // 밤 11시~자정: 자정 전에 잠드는 날도 여기서 바로 '취침' — 기록은 내일 날짜로. 누른 뒤엔 '23:30 잠듦 / 잘 자요'
  const _now=new Date();
  if(dk===dateKey(_now)&&_now.getHours()>=23){
    const nd=new Date(_now);nd.setDate(nd.getDate()+1);const ndk=dateKey(nd),ns=getSleep(ndk);
    if(!ns.sleep){sv=`<span class="td-act" onclick="event.stopPropagation();tdSleepNow('sleep','${ndk}')">취침</span>`;su='';slab='수면';}
    else{sv='잘 자요';su='';slab=`${ns.sleep} 잠듦`;}
  }
  const meals=getMeals(dk);
  const ks=MEAL_KEYS.filter(k=>meals[k]);
  const nk=ks.find(k=>!meals[k+'_time'])||null;
  const ml=nk?(meals[nk+'_out']?'외식':MEAL_LABELS[nk]):'식사';
  const mv=nk?escapeHtml(meals[nk]):(ks.length?'다 먹었어요':'—');
  const habits=getActiveHabits();
  const checks=getHabitChecks(weekKey(currentDate)),dow=monIdx(currentDate);
  const hd=habits.filter(h=>checks[h.id+'-'+dow]).length;
  const cell=(k,lab,val)=>{const c=TD_CELLS[k];const on=_tdOpen===k;
    return `<div class="td-cell" onclick="tdToggle('${k}')" style="${on?`background:rgba(var(--pal-${c.pal}-rgb),0.18);`:''}"><div class="t"><i class="ti ${c.icon}" style="color:var(--pal-${c.pal}-text)" aria-hidden="true"></i>${lab}</div><div class="v">${val}</div></div>`;};
  el.innerHTML=cell('sleep',slab,`${sv}<small>${su}</small>`)+'<span class="td-sep"></span>'+cell('meal',ml,mv)+'<span class="td-sep"></span>'+cell('habit','해빗',habits.length?`${hd}<small>/${habits.length}</small>`:'—');
  _tdApplySections();
}
// ── 오늘탭 전체 로드 진입점 + 주간탭용 리듬바 계산 ──
function loadDaily(){
  _tdOpen=null;_sleepCollapseOverride=null; // 오늘탭 재진입(다시 누르기 포함) 시 사용자가 펼쳐뒀던 상태를 초기화 — 시간대 기준 자동판단으로 되돌아감
  _todayBannerMode=null; // 오늘탭 재진입(다시 누르기 포함) 시 일정/시간표 수동전환 기록도 초기화 — 자동판단으로 되돌아감
  loadSleep();renderTodos();renderMemos();renderTodayMeal();renderDailyHabitCheck();
  const dk=dateKey(currentDate);
  ensureDateSynced(dk).then(fetched=>{if(fetched){loadSleep();renderTodos();renderMemos();renderTodayMeal();renderDailyHabitCheck();}});
}
// 주간탭 리듬 취합 — 월간 리포트와 동일한 방식(카테고리별 누적시간 비율 막대 + 상위 항목 리스트)으로 간소화.
// 기존엔 7일치 가로 시간축 바 + 요일별 흐름보기가 있었으나, 그 상세 조회는 아카이브앱으로 이관하고
// 본앱엔 "이번주 어디에 시간을 많이 썼는지"만 가볍게 보여주는 요약 + 오늘 리듬 입력 진입점만 남김
// (computeRhythmSegsForDay/renderRhythmBarHtml/흐름보기 등 시간축 계산 로직 전량 제거).
// 최근 7일(오늘 포함) 카테고리별 누적시간+발생일수 — getDayCategoryDurations(기존 공용 유틸)를 7일 돌며 합산.
// 수면/식사는 buildMonthlyRhythmBar 쪽에서 이미 활동 카테고리(RHYTHM_CATS)만 추리므로 자동 제외됨.
// 기존엔 월~오늘(주초반엔 표본이 1~2일뿐)이었으나, 홈탭 오늘의 흐름 인사이트와 동일하게 항상 최근 7일 고정 윈도우로 통일.
// dayCount(카테고리별 실제 발생일수)는 computeRawStatsForRange(월간리포트)와 동일 기준(dd[k]>0인 날만 카운트)으로 별도 집계 — 이게 없으면 buildMonthlyRhythmBar의 일평균이 누계와 같아짐.
function computeWeeklyRhythmDur(){
  if(weeklyWeekOffset()!==0)return sumCategoryDurations(getWeeklyMon(),7); // 다른 주를 보는 중이면 그 주 월~일
  const start=new Date();start.setDate(start.getDate()-6); // 이번 주는 오늘 포함 최근 7일
  return sumCategoryDurations(start,7);
}
// 최대 5위까지만 — buildMonthlyRhythmBar는 전체를 다 나열하므로, 상위 5개만 골라 같은 형식으로 재구성.
function buildWeeklyRhythmBarTop5(dur,dayCount){
  const order=rhythmActivityLabels();
  const top5=order.filter(function(k){return (dur[k]||0)>0;})
    .sort(function(a,b){return dur[b]-dur[a];}).slice(0,5);
  const trimmedDur={},trimmedDayCount={};
  top5.forEach(function(k){trimmedDur[k]=dur[k];trimmedDayCount[k]=dayCount[k];});
  return buildMonthlyRhythmBar(trimmedDur,false,trimmedDayCount);
}
// 주간 리듬 배너 안내 문구 — 7일 중 활동 리듬이 잡힌 날이 적을 때(0~WEEKLY_RHYTHM_SPARSE_MAX_DAYS일) 얹는 다정한 권유 한 줄.
// 오프 같은 특정 상황을 언급하지 않고 어떤 이유로든 기록이 적은 주에 두루 쓰이도록 씀. 문구(콘텐츠)는 이 배열에서만 수정.
const WEEKLY_RHYTHM_SPARSE_MAX_DAYS=3;
const WEEKLY_RHYTHM_NUDGES=[
  '요즘 하루를 어떻게 보내고 계신가요? 짧게라도 남겨보세요.',
  '오늘은 어떤 하루였는지, 한 줄만 기록해볼까요?',
  '기록이 쌓일수록 내 시간의 모양이 또렷해져요.',
  '바쁜 날도 느긋한 날도, 오늘의 시간을 살짝 담아두어요.',
  '요즘 시간을 어디에 쓰고 계신지 궁금해요. 가볍게 남겨봐요.',
  '작은 기록 하나가 이번 주를 더 따뜻하게 기억하게 해줘요.',
  '지금 하고 있는 일을 한 번 눌러 기록해볼까요?'
];
function renderWeeklyRhythmBars(){
  const el=document.getElementById('weekly-rhythm-bars');if(!el)return;
  const {dur,dayCount,activeDays}=computeWeeklyRhythmDur();
  const isCurrent=weeklyWeekOffset()===0; // 최근 7일(현재) 창에서만 "기록해보세요" 권유 — 지난/다음 주는 오늘 리듬을 못 채우는 화면이라 사실 안내만
  const nudge=WEEKLY_RHYTHM_NUDGES[dateSeedIndex(dateKey(getLogicalDate()),WEEKLY_RHYTHM_NUDGES.length)]; // 같은 날엔 같은 문구
  let barHtml;
  if(!activeDays){
    // 수면·식사만 있는 날은 dur에 키가 생기지만 막대는 활동 카테고리만 그리므로, dur 키 유무가 아니라 "활동이 잡힌 날 수"로 빈 상태를 판단
    barHtml='<div class="wrb-note">'+(isCurrent?nudge:'이 주에 기록된 리듬이 없어요')+'</div>';
  }else{
    barHtml=buildWeeklyRhythmBarTop5(dur,dayCount);
    if(activeDays<=WEEKLY_RHYTHM_SPARSE_MAX_DAYS)barHtml+='<div class="wrb-note sub">'+activeDays+'일치 기록이에요.'+(isCurrent?' '+nudge:'')+'</div>';
  }
  let html='<div class="wrb-wrap"><div class="wrb-summary" onclick="toggleWeeklyRhythmForm()" style="cursor:pointer;">'+barHtml+'</div>';
  if(_weeklyRhythmFormOpen){
    html+='<div class="wrb-form-slot" id="wrb-today-form"></div>';
  }
  html+='</div>';
  el.innerHTML=html;
  if(_weeklyRhythmFormOpen){
    const slot=document.getElementById('wrb-today-form');
    if(slot)slot.appendChild(buildRhythmFormEl(true));
  }
}
// 주간탭 리듬 요약 클릭 시 오늘 리듬 입력폼 토글 — 홈탭과 동일한 폼(카테고리 선택+시간+메모)을 그대로 재사용.
// 리듬 리뷰나 다른 리포트는 붙이지 않고 순수 입력 기능만 제공.
let _weeklyRhythmFormOpen=false;
function toggleWeeklyRhythmForm(){
  _weeklyRhythmFormOpen=!_weeklyRhythmFormOpen;
  _rhythmDk=dateKey(getLogicalDate());
  if(!_weeklyRhythmFormOpen){_rhythmFormOpen=false;_resetRhythmForm();}
  renderWeeklyRhythmBars();
  // 폼이 열릴 때만 — 카테고리 레전드를 누르면 시간/메모 입력 필드가 아래로 이어져 나오므로,
  // 렌더링 직후(DOM 반영 다음 프레임) 카드 위치로 스크롤해 폼이 화면 하단에서도 바로 보이게 함.
  if(_weeklyRhythmFormOpen){
    requestAnimationFrame(()=>{
      const el=document.getElementById('weekly-rhythm-bars');
      if(el)el.scrollIntoView({behavior:'smooth',block:'end'});
    });
  }
}
// 카테고리 레전드 + 시간/메모 입력 폼 — buildDailyRhythmTrack의 폼 부분과 동일한 HTML을 생성하는 공통 함수.
// 홈탭(buildDailyRhythmTrack)과 주간탭(renderWeeklyRhythmBars) 양쪽에서 재사용됨.
function buildRhythmFormEl(showOngoingList){
  const wrap=document.createElement('div');
  // 진행중인(끝 시간 없는) 블록이 있으면 폼 위에 간단히 보여주고 종료 버튼 제공.
  // 홈탭은 buildDailyRhythmTrack의 전체 타임라인에 이미 동일한 진행중 항목+종료버튼이 있으므로 중복 방지 차 여기선 생략.
  // 주간탭 호출 시(showOngoingList=true)에만 이 요약 목록을 노출.
  if(showOngoingList){
    const ongoingBlocks=getRhythmBlocks(_rhythmDk).map((b,idx)=>({...b,idx})).filter(b=>b.start&&!b.end);
    if(ongoingBlocks.length){
      const ongoingWrap=document.createElement('div');ongoingWrap.className='rhythm-track-ongoing';
      ongoingWrap.innerHTML=ongoingBlocks.map(function(b){
        const cat=RHYTHM_CATS[b.cat];if(!cat)return '';
        return '<div class="rt-row"><span class="rt-time">'+b.start+'~</span><span class="rt-txt">'+cat.label+(b.text&&b.text.trim()?' — '+escapeHtml(b.text.trim()):'')+'</span><span class="rt-actions"><span class="rt-finish" onclick="finishRhythmBlock('+b.idx+')"><i class="ti ti-player-stop ico-sz-13" aria-hidden="true"></i></span></span></div>';
      }).join('');
      wrap.appendChild(ongoingWrap);
    }
  }
  const legend=document.createElement('div');legend.className='rhythm-track-legend';
  legend.innerHTML=Object.keys(RHYTHM_CATS).map(function(k){const c=RHYTHM_CATS[k];const rc=getRhythmColor(k);const sel=_rhythmFormOpen&&_rhythmFormCat===k;return '<span class="rhythm-legend-item"><span class="rhythm-legend-dot'+(sel?' sel':'')+'" style="background:'+rc+';--cat-color:'+rc+';" title="'+c.label+'" onclick="selectRhythmCatAndOpen(\''+k+'\')"><i class="ti '+c.icon+'" aria-hidden="true"></i></span><span class="rhythm-legend-lbl">'+c.label+'</span></span>';}).join('');
  wrap.appendChild(legend);
  if(_rhythmFormOpen){
    const form=document.createElement('div');form.className='rhythm-add-form';
    const selColor=getRhythmColor(_rhythmFormCat); // 선택 강조색 — 카테고리 고유색 그대로 사용
    const selBg=_lightenRgba(selColor,0.14);
    // 칩 한 개 = {label, cid?}. 값은 data 속성으로 넘겨 제목에 따옴표/특수문자가 있어도 깨지지 않게 함(cid는 감상 칩만).
    const chip=c=>'<span class="rhythm-content-chip" data-t="'+escapeAttr(c.label)+'"'+(c.cid?' data-c="'+escapeAttr(c.cid)+'"':'')+' style="--sel-color:'+selColor+';--sel-bg:'+selBg+';" onclick="pickRhythmContentTitle(this.dataset.t,this,this.dataset.c)">'+escapeHtml(c.label)+'</span>';
    const chips=getRhythmChipOptions(_rhythmFormCat);
    const swipe=_rhythmFormCat!=='enjoy'&&_rhythmFormCat!=='appointment'; // 감상/외출은 개수가 적어 줄바꿈, 나머지는 가로 스와이프
    const contentPickerHtml=chips.length?'<div class="rhythm-content-picker'+(swipe?' rhythm-content-picker-swipe':'')+'">'+chips.map(chip).join('')+'</div>':'';
    form.innerHTML=
      '<div class="rhythm-form-label">시작 — 끝</div>'+
      '<div class="rhythm-time-row">'+
        '<div class="rhythm-timebox"><span class="rhythm-timebox-l">시작</span><span class="rhythm-timebox-v" onclick="openRhythmTimeModal(\'start\')">'+(_rhythmFormStart||'--:--')+'</span><span class="rhythm-timebox-now" onclick="setRhythmNow(\'start\')"><i class="ti ti-clock-hour-4 ico-sz-11" aria-hidden="true"></i></span></div>'+
        '<span class="rhythm-arrow">→</span>'+
        '<div class="rhythm-timebox"><span class="rhythm-timebox-l">끝(선택)</span><span class="rhythm-timebox-v" onclick="openRhythmTimeModal(\'end\')">'+(_rhythmFormEnd||'--:--')+'</span><span class="rhythm-timebox-now" onclick="setRhythmNow(\'end\')"><i class="ti ti-clock-hour-4 ico-sz-11" aria-hidden="true"></i></span></div>'+
      '</div>'+
      contentPickerHtml+
      '<input type="text" id="rhythm-text-inp" class="rhythm-memo-inp" placeholder="한 줄 메모 (선택)" value="'+escapeAttr(_rhythmFormText||'')+'" oninput="_rhythmFormText=this.value;if(_rhythmFormCid)_rhythmFormCid=null;document.querySelectorAll(\'.rhythm-content-chip.sel\').forEach(function(el){if(el.textContent!==this.value)el.classList.remove(\'sel\');}.bind(this))">'+
      '<div style="display:flex;gap:8px;">'+
        '<button class="rhythm-save-btn" style="background:none;border:1.5px solid var(--card-b);color:var(--tm);flex:0 0 80px;" onclick="toggleRhythmAddForm()">취소</button>'+
        '<button class="rhythm-save-btn" style="flex:1;" onclick="saveRhythmBlock()">'+(_rhythmEditIdx!=null?'수정 완료':'트랙에 추가')+'</button>'+
      '</div>';
    wrap.appendChild(form);
  }
  return wrap;
}
// ── 주간탭 전체 로드 진입점 ──

// ── 주간탭 주 이동 ──
// 주간탭이 보여주는 주는 상단 날짜 네비게이터와 같은 currentDate로 정한다(별도 상태 없음).
// - 주간탭에 들어올 때(switchToTab)는 항상 오늘로 리셋 → 현재 주(오늘탭 진입 때와 같은 규칙).
// - 상단 네비게이터(shiftDay)나 주간 목표 카드의 ‹ › 로 날짜를 옮기면 해당 주로 전환(updateDateUI가 주간탭도 갱신).
// - 이동 범위: 과거는 제한 없음, 미래는 다음 주까지(다음 주 주간 목표를 미리 적어둘 수 있음).
function getWeeklyBase(){return new Date(currentDate);}
function getWeeklyMon(){return mondayOf(currentDate);}
function weeklyWeekOffset(){return Math.round((getWeeklyMon()-mondayOf(new Date()))/604800000);} // 0=이번주, -1=지난주, 1=다음주
function shiftWeek(n){
  const d=new Date(currentDate);d.setDate(d.getDate()+7*n);
  const maxMon=mondayOf(new Date());maxMon.setDate(maxMon.getDate()+7);
  if(mondayOf(d)>maxMon)return;
  currentDate=d;updateDateUI();
}
function goThisWeek(){currentDate=new Date();updateDateUI();}
function renderWeekNav(){
  const el=document.getElementById('wk-nav');if(!el)return;
  const off=weeklyWeekOffset();
  const mon=getWeeklyMon(),sun=new Date(mon);sun.setDate(mon.getDate()+6);
  const f=d=>(d.getMonth()+1)+'/'+d.getDate();
  const label=off===0?'이번주':off===-1?'지난주':off===1?'다음주':f(mon)+'~'+f(sun);
  el.innerHTML='<span class="wk-arr" onclick="shiftWeek(-1)" aria-label="이전 주"><i class="ti ti-chevron-left" aria-hidden="true"></i></span>'+
    '<span class="wk-lbl" onclick="goThisWeek()">'+label+'</span>'+
    '<span class="wk-arr'+(off>=1?' off':'')+'" onclick="shiftWeek(1)" aria-label="다음 주"><i class="ti ti-chevron-right" aria-hidden="true"></i></span>';
}
// 이번 주가 아닌 주를 열면 그 주 데이터(다른 기기에서 쓴 것 포함)를 서버에서 한 번 받아 다시 그림.
// 같은 주는 60초 안에 다시 받지 않고, 입력 중이면 화면을 갈아엎지 않음.
const _weeklySyncedAt={};let _weeklySyncSeq=0;
async function syncWeeklyViewData(){
  if(weeklyWeekOffset()===0||!navigator.onLine)return;
  const mon=getWeeklyMon(),wk=weekKey(mon);
  if(Date.now()-(_weeklySyncedAt[wk]||0)<60000)return;
  _weeklySyncedAt[wk]=Date.now();
  const dks=[];for(let i=0;i<7;i++){const d=new Date(mon);d.setDate(mon.getDate()+i);dks.push(dateKey(d));}
  const sun=new Date(mon);sun.setDate(mon.getDate()+6);
  const seq=++_weeklySyncSeq;
  const jobs=[syncWChallengeDown(wk),syncHCDown(wk),syncRhythmBlocksDownMany(dks),syncOnelineMonthRange(mon.getFullYear(),mon.getMonth()),
    ...dks.map(dk=>syncTodosDown(dk)),...dks.map(dk=>syncMemosDown(dk)),...dks.map(dk=>syncSleepDown(dk))];
  if(sun.getMonth()!==mon.getMonth())jobs.push(syncOnelineMonthRange(sun.getFullYear(),sun.getMonth()));
  try{await Promise.all(jobs);}catch(e){}
  if(seq!==_weeklySyncSeq||weekKey(getWeeklyBase())!==wk)return; // 그 사이 다른 주로 옮겼으면 무시
  const ae=document.activeElement;
  if(ae&&ae.closest&&ae.closest('#v-weekly')&&/INPUT|TEXTAREA/.test(ae.tagName))return;
  refreshWeekBoard();renderWeeklyRhythmBars();setupWeeklyChallengeToggle();
}
// 칸마다 따로 감싸서, 한 칸에서 오류가 나도 나머지 칸(주간 목표·리듬)은 그려지게 함(2026-12-15 — 날짜 카드 오류로 아래가 전부 비던 문제)
function _wkSafe(f){try{f();}catch(e){logAppErr('weekly '+(f.name||''),e);}}
function loadWeekly(){
  _wkSafe(renderWeekNav);
  _wkSafe(buildWeekStrip);_wkSafe(renderWkDayCard);
  _wkSafe(setupWeeklyChallengeToggle);
  _wkSafe(renderWeeklyRhythmBars);
  _wkSafe(syncWeeklyViewData); // 이번 주가 아닐 때만 동작
}
// 주간탭 날짜칩 + 날짜 카드를 함께 다시 그림(해빗 체크·오프 일정·동기화 후). 카드 입력 중이면 건드리지 않음
function refreshWeekBoard(){
  if(!document.getElementById('week-strip'))return;
  const ae=document.activeElement;if(ae&&ae.closest&&ae.closest('#wk-day-card'))return;
  _wkSafe(buildWeekStrip);_wkSafe(renderWkDayCard);
}
// ── 애플 캘린더 → iikoto 동기화 ──
// 애플 캘린더(iCloud 공개 링크 3개)가 원본이고 iikoto는 한 방향으로 따라간다(애플 쪽은 절대 안 건드림).
// 실제 비교·반영은 서버(Edge Function compare-calendars)가 하고, 앱은 (1) 월 제목 옆 ⇄ 버튼으로 지금 바로 요청하거나
// (2) 앱의 기존 동기화 시점(syncAll: 앱 열 때·화면 복귀·탭 이동)에 5분 간격 제한을 두고 조용히 요청한 뒤, 바뀐 일정만 로컬에 다시 받아온다.
// ⇄ 버튼을 길게 누르면 연동 규칙(제외 단어·캘린더별 on/off) 시트가 열린다.
let _calSyncBusy=false;
let _calSyncLast=0;
const CAL_SYNC_MIN_MS=5*60*1000; // 조용한 자동 동기화의 최소 간격(버튼은 제한 없음)
const CAL_SYNC_TIMEOUT_MS=25000; // 서버 응답이 멈춰도 _calSyncBusy가 영영 안 풀려 이후 동기화가 전부 막히는 일을 방지
// 규칙 시트 맨 아래에 표시 — 기기에 올라간 앱 파일이 최신인지 확인하는 용도. index.html의 <script src="app.js?v=…"> 값을 그대로 읽어 수동 갱신이 필요 없음
const APP_BUILD=(()=>{const s=document.querySelector('script[src*="app.js"]');const m=s&&/[?&]v=([^&]+)/.exec(s.getAttribute('src'));return m?m[1]:'?';})();
let _calRules=null;        // calendar_sync_rules 한 줄(제외 단어, 캘린더별 on/off)
let _calSyncMeta=null;     // calendar_sync_meta 한 줄(마지막 확인 시각)
const CAL_SYNC_CAL={schedule:'스케줄',travel:'여행',work:'업무'};
function _cdNorm(s){return String(s||'').normalize('NFKC').toLowerCase().replace(/[\s​-‍﻿]+/g,'');} // 서버 함수의 norm과 동일 규칙
function calSyncIconHtml(){
  return `<span class="cal-sync-btn${_calSyncBusy?' spin':''}" id="cal-sync-btn" onclick="event.stopPropagation();calSyncTap();" onpointerdown="event.stopPropagation();calSyncPress();" onpointerup="calSyncRelease()" onpointerleave="calSyncRelease()" onpointercancel="calSyncRelease()" oncontextmenu="return false;" aria-label="애플 캘린더와 동기화"><i class="ti ti-arrows-exchange" aria-hidden="true"></i></span>`;
}
function _calSyncSpin(on){
  const el=document.getElementById('cal-sync-btn');
  if(el)el.classList.toggle('spin',!!on);
}
// 길게 누르면 규칙 시트, 짧게 누르면 동기화
let _calPressTimer=null,_calLongFired=false;
function calSyncPress(){
  _calLongFired=false;clearTimeout(_calPressTimer);
  _calPressTimer=setTimeout(()=>{_calLongFired=true;openCalRuleSheet();},600);
}
function calSyncRelease(){clearTimeout(_calPressTimer);}
function calSyncTap(){
  if(_calLongFired){_calLongFired=false;return;}
  syncAppleCalendar({silent:false});
}
// opts.silent=true: 자동(조용히, 5분 간격 제한, 바뀐 게 있을 때만 알림) / false: 버튼(항상 서버 확인 + 로컬 다시 받기 + 알림)
async function syncAppleCalendar(opts){
  const silent=!!(opts&&opts.silent);
  if(_calSyncBusy){if(!silent)showToast('동기화 중이에요');return;}
  if(!navigator.onLine){if(!silent)showToast('오프라인이에요');return;}
  if(silent&&(Date.now()-_calSyncLast<CAL_SYNC_MIN_MS||window._restoring))return;
  _calSyncBusy=true;_calSyncLast=Date.now();_calSyncSpin(true);
  try{
    const ctrl=new AbortController();const timer=setTimeout(()=>ctrl.abort(),CAL_SYNC_TIMEOUT_MS);
    let res,j=null;
    try{
      res=await fetch(SUPA_URL+'/functions/v1/compare-calendars',{method:'POST',headers:supaHeaders(),signal:ctrl.signal});
      j=await res.json().catch(()=>null);
    }finally{clearTimeout(timer);}
    if(!res.ok||!j||j.ok===false){if(!silent)showToast('애플 캘린더를 확인하지 못했어요');return;}
    const a=j.auto||{added:0,updated:0,deleted:0};
    const changed=(a.added||0)+(a.updated||0)+(a.deleted||0)>0;
    // 서버가 일정을 추가·수정·삭제했을 수 있으니 바뀐 게 있거나 버튼으로 눌렀을 때만 앞으로 40일치를 다시 받아 달력에 반영
    if(changed||!silent){
      try{
        Object.keys(_monthSynced).forEach(k=>delete _monthSynced[k]);
        const dks=[];for(let i=0;i<=40;i++){const d=new Date();d.setDate(d.getDate()+i);dks.push(dateKey(d));}
        await syncTodosDownMany(dks);
        await syncMonthRange(_calYear,_calMonth);
      }catch(e){console.warn('syncAppleCalendar resync',e);}
      if(document.getElementById('v-monthly')?.classList.contains('on'))renderCalendar();
      try{loadDaily();}catch(e){}
    }
    if(changed||!silent){
      if(j.throttled)showToast('방금 확인했어요');
      else showToast(`동기화했어요 (추가 ${a.added||0} · 수정 ${a.updated||0} · 삭제 ${a.deleted||0})`);
    }
  }catch(e){
    console.warn('syncAppleCalendar',e);
    if(!silent)showToast('애플 캘린더를 확인하지 못했어요');
  }finally{
    _calSyncBusy=false;_calSyncSpin(false);
  }
}
// ── 연동 규칙 시트(길게 누르기) ──
async function loadCalRules(){
  if(!navigator.onLine)return;
  const [meta,rules]=await Promise.all([
    supaFetch('calendar_sync_meta?id=eq.true'),
    supaFetch('calendar_sync_rules?id=eq.true')
  ]);
  if(meta&&meta[0])_calSyncMeta=meta[0];
  if(rules&&rules[0])_calRules=rules[0];
  if(document.getElementById('cal-rule-sheet')?.classList.contains('on'))renderCalRuleSheet();
}
function openCalRuleSheet(){
  renderCalRuleSheet();
  openSheet('cal-rule-sheet');
  loadCalRules();
}
function renderCalRuleSheet(){
  const el=document.getElementById('cal-rule-body');if(!el)return;
  let last='아직 확인 기록이 없어요';
  if(_calSyncMeta&&_calSyncMeta.last_run_at){
    const d=new Date(_calSyncMeta.last_run_at);
    last=`마지막 확인 ${d.getMonth()+1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`+(_calSyncMeta.last_ok===false?' (일부 실패)':'');
  }
  let h=`<div class="cdf-head"><div><div class="cdf-h1">애플 캘린더 연동</div><div class="cdf-h2">${escapeHtml(last)}</div></div></div>`;
  h+=_calRules?_cdRulesHtml():'<div class="cdf-note" style="padding:20px;text-align:center;">불러오는 중…</div>';
  h+=`<div class="cdf-ver">앱 ${APP_BUILD}</div>`;
  el.innerHTML=h;
}
function _cdRulesHtml(){
  const r=_calRules;
  const ce=r.cal_enabled||{};
  const words=(r.exclude_words||[]).map((w,i)=>`<span class="cdf-chip">${escapeHtml(w)}<i class="ti ti-x" onclick="calRuleDelWord(${i})" aria-hidden="true"></i></span>`).join('');
  const calBtn=k=>`<button class="cdf-btn${ce[k]!==false?' main':''}" onclick="calRuleToggleCal('${k}')">${CAL_SYNC_CAL[k]} ${ce[k]!==false?'켬':'끔'}</button>`;
  return `<div class="cdf-rules">
    <div class="cdf-rule-lab">가져올 캘린더</div>
    <div class="cdf-btns">${calBtn('schedule')}${calBtn('travel')}${calBtn('work')}</div>
    <div class="cdf-rule-lab">제목에 있으면 가져오지 않는 단어</div>
    <div class="cdf-chips">${words||'<span class="cdf-note">없음</span>'}</div>
    <div class="cdf-add"><input id="cdf-word-inp" type="text" placeholder="단어 추가" autocomplete="off" onkeydown="if(event.isComposing||event.keyCode===229)return;if(event.key==='Enter'){event.preventDefault();calRuleAddWord();}"><button class="cdf-btn main" onclick="calRuleAddWord()">추가</button></div>
    <div class="cdf-note" style="margin-top:8px;">제목에 <b>${escapeHtml(r.pending_mark||'?')}</b>가 있으면 미정으로 보고 가져오지 않아요. 이미 가져온 일정에 ${escapeHtml(r.pending_mark||'?')}를 붙이면 iikoto에서도 지워져요. 규칙은 다음 동기화 때 적용돼요.</div>
  </div>`;
}
let _cdSaving=false; // 연타로 같은 옛 규칙 위에 두 번 덮어써 한쪽 변경이 사라지는 것 방지
async function _cdSaveRules(patch){
  if(_cdSaving)return false;
  _cdSaving=true;
  let ok;
  try{ok=await supaFetch('calendar_sync_rules?id=eq.true','PATCH',{...patch,updated_at:new Date().toISOString()});}
  finally{_cdSaving=false;}
  if(ok===null){showToast('저장에 실패했어요');return false;}
  _calRules={..._calRules,...patch};
  renderCalRuleSheet();
  return true;
}
function calRuleToggleCal(k){if(!_calRules)return;const ce={...(_calRules.cal_enabled||{})};ce[k]=ce[k]===false;_cdSaveRules({cal_enabled:ce});}
function calRuleAddWord(){
  if(!_calRules)return;
  const inp=document.getElementById('cdf-word-inp');const w=(inp?inp.value:'').trim();if(!w)return;
  const list=[...(_calRules.exclude_words||[])];
  if(list.some(x=>_cdNorm(x)===_cdNorm(w))){showToast('이미 있는 단어예요');return;}
  list.push(w);_cdSaveRules({exclude_words:list});
}
function calRuleDelWord(i){if(!_calRules)return;const list=[...(_calRules.exclude_words||[])];list.splice(i,1);_cdSaveRules({exclude_words:list});}
// ── 월간탭 전체 로드 진입점 ──
function loadMonthly(){
  const _ld0=currentDate; // 날짜 네비게이터가 가리키는 날짜 기준으로 월간탭 진입 (기존: 항상 오늘 기준)
  _calYear=_ld0.getFullYear();_calMonth=_ld0.getMonth();
  _calSelectedDay=null;
  const _cdEl0=document.getElementById('cal-detail');if(_cdEl0)_cdEl0.innerHTML='';
  renderContentTimeline();renderHabitMonthly();
  renderGoalNote('monthly-goal-wrap',S.key('mgoal',calMonthKey()),isCalPastMonth());
  updateMonthlyGoalTitle();
  renderCalendar();renderMonthlyStatBar();
  updateReportBannerLabel();
  updateDiaryBannerLabel();
  const sy=_calYear,smo=_calMonth;
  syncOnelineMonthRange(sy,smo).then(fetched=>{
    if(fetched&&_calYear===sy&&_calMonth===smo)updateDiaryBannerLabel();
  });
  syncMonthRange(sy,smo).then(fetched=>{
    if(fetched&&_calYear===sy&&_calMonth===smo){
      renderCalendar();renderContentTimeline();renderHabitMonthly();renderMonthlyStatBar();
      renderGoalNote('monthly-goal-wrap',S.key('mgoal',calMonthKey()),isCalPastMonth());
    }
  });
}

// ── MODAL / SHEET HELPERS
function openModal(id){const el=document.getElementById(id);document.body.appendChild(el);el.classList.add('on');}
function closeModal(id,e){if(!e||e.target===document.getElementById(id)){document.getElementById(id).classList.remove('on');NumPad.close();}}
// ── 행 단위 작은 표 공용 저장(메뉴 보관함·몸 측정·식재료·스크랩) ──
// 로컬 사본(배열) + "바뀐 칸만" 올리는 대기열(<ls>_pending: 키→칸 목록) + 삭제 대기열(<ls>_del).
// 바뀐 칸만 올려서 다른 기기가 고친 다른 칸을 덮어쓰지 않음. 대기열이 남으면 2분 재시도 타이머가 다시 올림.
// def: 서버 null을 로컬에 둘 기본값(없으면 null). req: 새 행을 처음 넣을 때 꼭 있어야 하는 칸(서버 NOT NULL). onDown: 내려받은 뒤 화면 갱신.
const ROW_STORES={
  menulib:{table:'menu_library',key:'name',ls:'menu_library',order:'updated_at.desc',cols:['status','recipe','use_count','last_used'],req:['status','use_count'],
    def:{status:'wish',recipe:'',use_count:0,last_used:''},
    onDown(){const p=document.getElementById('meal-library-panel');if(p&&p.style.display!=='none'&&!(document.activeElement&&p.contains(document.activeElement)))renderMealLibrary();}},
  body:{table:'body_records',key:'date_key',ls:'wl_body',order:'date_key.asc',cols:['weight','fat_pct','fat_kg','muscle','waist','memo'],def:{},onDown(){_wlOnDown('body');}},
  wnote:{table:'workout_notes',key:'block_cid',ls:'wl_wnote',order:'created_at.asc',cols:['intensity','note','shower'],def:{},onDown(){_wlOnDown('workout');}},
  pantry:{table:'pantry_items',key:'cid',ls:'wl_pantry',order:'created_at.asc',cols:['name','qty','zone','status','last_used','last_bought','prio','sort'],def:{},req:['name','zone','status'],onDown(){_wlOnDown('pantry');}},
  scrap:{table:'scraps',key:'cid',ls:'scraps',order:'created.desc',cols:['kind','url','title','body','site','note','cat','star','created'],def:{kind:'link',star:false},req:['kind','star','created'],onDown(){renderScraps();}}
};
function rowGet(n){return S.get(ROW_STORES[n].ls)||[];}
function rowFind(n,id){const k=ROW_STORES[n].key;return rowGet(n).find(x=>x[k]===id);}
function _rowPend(n){
  const st=ROW_STORES[n],p=S.get(st.ls+'_pending');
  if(Array.isArray(p)){const o={};p.forEach(id=>{o[id]=[...st.cols];});S.set(st.ls+'_pending',o);return o;} // 예전(행 전체) 대기 표시 변환
  return p||{};
}
function _rowDels(n){return S.get(ROW_STORES[n].ls+'_del')||[];}
function rowsPending(n){return Object.keys(_rowPend(n)).length>0||_rowDels(n).length>0;}
function _rowVal(st,r,c){const v=r[c];return v==null||v===''?(st.def[c]??null):v;}
// 만들기·고치기는 이 한 곳으로 — 로컬 반영 + 바뀐 칸만 대기열에 표시
function rowPut(n,id,patch){
  const st=ROW_STORES[n],list=rowGet(n);
  let r=list.find(x=>x[st.key]===id);
  if(!r){r={[st.key]:id};st.cols.forEach(c=>{r[c]=st.def[c]??null;});list.push(r);}
  Object.assign(r,patch);
  S.set(st.ls,list);
  const p=_rowPend(n);
  // 새 행도 넘겨받은 칸만 올림 — 다른 기기가 먼저 만든 같은 행의 다른 칸을 빈 값으로 덮지 않게(나머지는 서버 기본값)
  p[id]=[...new Set([...(p[id]||[]),...Object.keys(patch).filter(c=>st.cols.includes(c))])];
  S.set(st.ls+'_pending',p);
  syncRowsUp(n);
}
function rowDel(n,id){
  const st=ROW_STORES[n];
  S.set(st.ls,rowGet(n).filter(x=>x[st.key]!==id));
  const p=_rowPend(n);delete p[id];S.set(st.ls+'_pending',p);
  S.set(st.ls+'_del',[...new Set([..._rowDels(n),id])]);
  syncRowsUp(n);
}
// 바뀐 칸만 고치고 고쳐진 행을 돌려받음 — 빈 배열이면 서버에 그 행이 아직 없다는 뜻, null이면 실패
async function _supaPatchRows(path,body){
  try{
    const res=await _fetchWithTimeout(SUPA_URL+'/rest/v1/'+path,{method:'PATCH',headers:supaHeaders({'Content-Type':'application/json','Prefer':'return=representation'}),body:JSON.stringify(body)},20000);
    if(!res.ok){console.warn('supa patch err:',path,await res.text());return null;}
    return await res.json();
  }catch(e){return null;}
}
const _rowSyncing={},_rowAgain={};
async function syncRowsUp(n){
  if(!navigator.onLine)return;
  if(_rowSyncing[n]){_rowAgain[n]=true;return;} // 올리는 중에 또 고치면 끝난 뒤 한 번 더
  _rowSyncing[n]=true;_rowAgain[n]=false;
  const st=ROW_STORES[n];
  try{
    for(const id of _rowDels(n)){
      const ok=await supaFetch(`${st.table}?${st.key}=eq.${encodeURIComponent(id)}`,'DELETE');
      if(ok)S.set(st.ls+'_del',_rowDels(n).filter(x=>x!==id));
    }
    const pend=_rowPend(n);
    for(const id of Object.keys(pend)){
      const r=rowFind(n,id);
      if(!r){const c=_rowPend(n);delete c[id];S.set(st.ls+'_pending',c);continue;}
      const fields=[...pend[id]],row={updated_at:new Date().toISOString()};
      fields.forEach(c=>{const v=r[c];row[c]=v==null||v===''?null:v;});
      // 이미 서버에 있는 행이면 바뀐 칸만 고침(PATCH). upsert는 내부적으로 '새로 넣기'부터 검사해서,
      // 필수 칸(식재료 이름 등)이 빠진 일부 칸 수정이 통째로 거절되던 문제가 있었음(순서·먼저 먹기·소진이 다른 기기에 안 감).
      // 서버에 아직 없는 새 행일 때만 필수 칸을 채워 새로 넣음.
      const upd=await _supaPatchRows(`${st.table}?${st.key}=eq.${encodeURIComponent(id)}`,row);
      if(upd===null)continue;
      if(!upd.length){
        const full={[st.key]:id,...row};(st.req||[]).forEach(c=>{if(full[c]==null&&r[c]!=null&&r[c]!=='')full[c]=r[c];});
        if(!await supaUpsert(st.table,st.key,[full]))continue;
      }
      // 올리는 사이에 같은 칸을 또 고쳤으면 그 칸의 대기 표시는 유지
      const cur=_rowPend(n),now=rowFind(n,id);
      cur[id]=(cur[id]||[]).filter(c=>!(now&&fields.includes(c)&&_rowVal(st,now,c)===_rowVal(st,r,c)));
      if(!cur[id].length)delete cur[id];
      S.set(st.ls+'_pending',cur);
    }
  }finally{_rowSyncing[n]=false;if(_rowAgain[n])setTimeout(()=>syncRowsUp(n),0);}
}
async function syncRowsDown(n){
  await syncRowsUp(n);
  const st=ROW_STORES[n];
  const before=localStorage.getItem(st.ls);
  const rows=await supaFetch(`${st.table}?order=${st.order}`);
  if(!rows||localStorage.getItem(st.ls)!==before)return false; // 받는 사이 고쳤으면 다음에 다시
  const pend=_rowPend(n),dels=_rowDels(n),local=rowGet(n),next=[];
  rows.forEach(r=>{
    const id=r[st.key];if(dels.includes(id))return;
    const o={[st.key]:id};st.cols.forEach(c=>{o[c]=_rowVal(st,r,c);});
    const l=local.find(x=>x[st.key]===id);
    (pend[id]||[]).forEach(c=>{if(l)o[c]=l[c];}); // 아직 못 올린 로컬 수정은 서버값으로 덮지 않음
    next.push(o);
  });
  local.forEach(l=>{if(pend[l[st.key]]&&!next.some(x=>x[st.key]===l[st.key]))next.push(l);}); // 아직 못 올린 새 항목
  S.set(st.ls,next);
  if(st.onDown)st.onDown();
  return true;
}
// ── 메뉴 보관함: 먹고 싶음(wish) / 해 먹은 것(made) + 레시피 — 표 menu_library(메뉴 이름 하나가 한 줄, 공용 저장 ROW_STORES.menulib)
function getMenuLib(){return rowGet('menulib');}
function libFind(name){return rowFind('menulib',name);}
function libSet(name,patch){rowPut('menulib',name,patch);}
function libRemove(name){rowDel('menulib',name);}
// 메뉴 입력 글자에서 보관함 항목 찾기 — 이름 전체가 같거나, 쉼표로 이어 붙인 조각 중 하나가 같을 때
function libMatch(menu){
  const t=(menu||'').trim();if(!t)return null;
  const lib=getMenuLib();
  let e=lib.find(x=>x.name===t);
  if(e)return e;
  // 쉼표·+ 로 이어 쓴 메뉴는 조각별로 찾음 — 레시피가 있는 항목을 먼저
  const hits=libTokens(t).map(p=>lib.find(x=>x.name===p)).filter(Boolean);
  return hits.find(x=>x.recipe)||hits[0]||null;
}
function libTokens(menu){return (menu||'').split(/[,+]/).map(x=>x.trim()).filter(Boolean);}
// 보관함 — 먹고 싶은 메뉴(wish, 핑크) · 레시피(made, 라벤더) 두 칸을 위아래로. 항목을 누르면 그 줄이 펼쳐져 레시피·메모와 [삭제]·[해 먹었어요/위시로 되돌리기].
// _libShown은 두 칸을 이어 붙인 목록(인덱스로 onclick 연결).
let _libOpen=null,_libPlacing=null,_libShown=[];
function renderMealLibrary(){
  const p=document.getElementById('meal-library-panel');
  if(!p)return;
  const lib=getMenuLib();
  const wish=lib.filter(e=>e.status==='wish'),made=lib.filter(e=>e.status==='made').sort((a,b)=>(b.last_used||'').localeCompare(a.last_used||''));
  _libShown=[...wish,...made];
  const e=v=>escapeHtml(v||'');
  const row=(x,i)=>{
    const open=_libOpen===x.name,isW=x.status==='wish';
    const sub=!isW&&x.last_used?`<div class="lib-sub">마지막 ${fmtMd(x.last_used)} · ${x.use_count||0}번</div>`:'';
    const det=open?`<div class="lib-det"><textarea class="wl-in lib-rec" id="lib-recipe-inp" rows="1" placeholder="레시피나 메모" oninput="_autoGrowMemo(this)" onblur="saveLibRecipe(${i},this)">${e(x.recipe)}</textarea><div class="lib-btns"><span class="wl-mb" onclick="deleteLibItem(${i})"><i class="ti ti-trash"></i>삭제</span>${isW?`<span class="wl-mb lv" onclick="moveLibItem(${i},'made')"><i class="ti ti-check"></i>해 먹었어요</span>`:`<span class="wl-mb" onclick="moveLibItem(${i},'wish')">위시로 되돌리기</span>`}</div></div>`:'';
    // 접힌 상태에선 레시피를 최대 세 줄까지 미리 보여 줌(펼치면 고칠 수 있는 입력칸으로 바뀜) — 2026-12-27
    const pv=!open&&x.recipe?`<div class="lib-pv">${e(x.recipe)}</div>`:'';
    return `<div class="lib-row${open?' open':''}"><div class="lib-line"><div class="lib-nm" onclick="toggleLibItem(${i})"><div class="t">${e(x.name)}</div>${sub}${pv}</div>${x.recipe&&open?'<i class="ti ti-notebook lib-ic"></i>':''}<span class="lib-put" onclick="startLibPlacing(${i})">넣기<i class="ti ti-arrow-right"></i></span></div>${det}</div>`;
  };
  const sec=(cls,ic,label,list,off,empty)=>`<div class="slabel wl-sl lib-${cls}"><span><i class="ti ${ic}"></i>${label}</span><em>${list.length}</em></div>`+
    (list.length?`<div class="card wl-list lib-card lib-${cls}">${list.map((x,j)=>row(x,off+j)).join('')}</div>`:`<div class="card wl-empty">${empty}</div>`);
  // 추가 칸: [먹고 싶은 메뉴 | 레시피] 중 골라서 넣음. 레시피를 고르면 아래에 레시피 입력칸이 열리고, 해 먹은 적 없어도 바로 레시피 칸에 들어감 — 2026-12-27
  const rm=_libAddMode==='m';
  p.innerHTML=`<div class="lib-addbox${rm?' rec':''}"><div class="wl-addrow"><span class="lib-addmode ${rm?'m':'w'}" onclick="setLibAddMode('${rm?'w':'m'}')" title="누르면 ${rm?'먹고 싶은 메뉴':'레시피'}로 바꿔요"><i class="ti ${rm?'ti-notebook':'ti-heart'}"></i></span><input class="wl-in" id="lib-add-inp" type="text" placeholder="${rm?'레시피 추가 — 요리 이름':'먹고 싶은 메뉴 추가'}" autocomplete="off" onkeydown="if(event.isComposing||event.keyCode===229)return;if(event.key==='Enter'&&!${rm}){event.preventDefault();addLibItem();}"><span class="wl-plus" onclick="addLibItem()"><i class="ti ti-plus"></i></span></div>
    ${rm?`<textarea class="wl-in lib-rec" id="lib-add-rec" rows="3" placeholder="재료·만드는 법 (줄바꿈 그대로 저장돼요)" oninput="_autoGrowMemo(this)"></textarea>`:''}</div>`+
    sec('w','ti-heart','먹고 싶은 메뉴',wish,0,'먹고 싶은 메뉴를 추가해 보세요')+
    sec('m','ti-notebook','레시피',made,wish.length,'메모의 보관함 아이콘으로 레시피를 모아 보세요');
  const ta=document.getElementById('lib-recipe-inp');if(ta)_autoGrowMemo(ta);
}
function toggleLibItem(i){
  const e=_libShown[i];if(!e)return;
  _libOpen=_libOpen===e.name?null:e.name;
  renderMealLibrary();
}
let _libAddMode='w';
function setLibAddMode(m){
  const v=(document.getElementById('lib-add-inp')||{}).value||'';
  _libAddMode=m;renderMealLibrary();
  const n=document.getElementById('lib-add-inp');if(n){n.value=v;n.focus();}
}
function addLibItem(){
  const inp=document.getElementById('lib-add-inp');
  const v=inp.value.trim();if(!v)return;
  if(_libAddMode==='m'){
    const rec=((document.getElementById('lib-add-rec')||{}).value||'').trim();
    const ex=libFind(v);
    if(ex&&ex.recipe&&rec&&ex.recipe!==rec&&!confirm(`'${v}' 레시피가 이미 있어요. 새로 적은 걸로 바꿀까요?`))return;
    libSet(v,{status:'made',...(rec?{recipe:rec}:{})});
    showToast(`${v} 레시피 보관됨`);
  }else if(!libFind(v))libSet(v,{status:'wish'});
  inp.value='';renderMealLibrary();
  const n=document.getElementById('lib-add-inp');if(n)n.focus();
}
function deleteLibItem(i){
  const e=_libShown[i];if(!e)return;
  if(e.recipe&&!confirm('레시피까지 함께 지워져요. 삭제할까요?'))return;
  libRemove(e.name);
  if(_libOpen===e.name)_libOpen=null;
  renderMealLibrary();
}
// 먹고 싶은 메뉴 ↔ 레시피 칸 옮기기(펼친 상태는 따라감)
function moveLibItem(i,status){
  const e=_libShown[i];if(!e)return;
  const ta=document.getElementById('lib-recipe-inp');if(ta)saveLibRecipe(i,ta);
  libSet(e.name,{status});renderMealLibrary();
}
function saveLibRecipe(i,el){
  const e=_libShown[i];if(!e)return;
  const v=el.value.trim();
  if(v!==(e.recipe||''))libSet(e.name,{recipe:v});
}
function startLibPlacing(i){
  const e=_libShown[i];if(!e)return;
  wlMealView('plan');
  _libPlacing=e.name;
  document.querySelectorAll('#week-meal-body .meal-inp').forEach(el=>el.classList.add('lib-target'));
  document.getElementById('lib-placing-hint').style.display='block';
}
function cancelLibPlacing(){
  _libPlacing=null;
  document.querySelectorAll('#week-meal-body .meal-inp').forEach(el=>el.classList.remove('lib-target'));
  const hintEl=document.getElementById('lib-placing-hint');
  if(hintEl)hintEl.style.display='none';
}
function placeLib(el){
  if(!_libPlacing)return;
  const name=_libPlacing;
  el.value=el.value?el.value+', '+name:name;
  // onblur로만 저장되는 구조라, 배치 직후엔 아직 blur가 안 일어난 상태 — 명시적으로 저장 호출.
  // el.id는 wm-${dk}-${k} 형식(dk 자체에 '-'가 포함되므로 마지막 조각만 k, 나머지가 dk).
  const idParts=el.id.split('-');
  if(idParts[0]==='wm'){
    const dk=idParts.slice(1,-1).join('-'),k=idParts[idParts.length-1];
    _mealDirty[dk+'|'+k]=true; // 화면 값만 바꾼 상태라 입력한 칸으로 표시해야 저장됨
    saveMealMenu(dk,k);
    // 칸에 넣은 메뉴는 "레시피"으로 — 이름·레시피는 남고 횟수와 마지막 날짜가 갱신됨
    const e=libFind(name);
    libSet(name,{status:'made',use_count:((e&&e.use_count)||0)+1,last_used:dk});
    refreshLibChip(dk,k);
  }
  cancelLibPlacing();
  renderMealLibrary();
}
(function(){
  const body=document.getElementById('week-meal-body');
  if(!body)return;
  const handler=function(e){
    if(!_libPlacing)return;
    const el=e.target.closest('.meal-inp');
    if(!el)return;
    e.preventDefault();
    placeLib(el);
  };
  body.addEventListener('mousedown',handler);
  body.addEventListener('touchstart',handler,{passive:false});
})();
// 메뉴 이름이 보관함에 있고 레시피가 있으면 메모 줄 위에 [보관함 레시피 불러오기] 칩 — 메모가 비어 있을 때만
function refreshLibChip(dk,k){
  const box=document.getElementById(`wml-${dk}-${k}`);if(!box)return;
  const inp=document.getElementById(`wm-${dk}-${k}`),ta=document.getElementById(`wmm-${dk}-${k}`);
  const e=libMatch(inp&&inp.value);
  const sv=document.getElementById(`wms-${dk}-${k}`);
  if(e&&e.recipe&&ta&&!ta.value.trim()){
    box.innerHTML=`<span class="lib-chip" onclick="loadLibRecipe('${dk}','${k}')"><i class="ti ti-notebook" aria-hidden="true"></i>${escapeHtml(e.name)} 레시피 불러오기</span>`;
    box.style.display='block';
  }else if(ta&&ta.value.trim()&&inp&&inp.value.trim()){
    // 메모가 있는 메뉴 — 보관은 원할 때만(자동으로 쌓지 않음). 이미 보관된 상태면 채워진 아이콘, 다시 누르면 보관 취소
    box.style.display='none';box.innerHTML='';
    if(sv){sv.style.display='block';const on=!!(e&&e.recipe);sv.className='ti '+(on?'ti-bookmark-filled':'ti-bookmark')+' lib-save-ic';sv.title=on?'보관 취소':'보관함에 저장';}
    return;
  }else{box.style.display='none';box.innerHTML='';}
  if(sv)sv.style.display='none';
}
function _closeLibPick(){
  document.querySelectorAll('.lib-pick').forEach(el=>{el.style.display='none';el.innerHTML='';});
}
// 저장 아이콘: 이미 보관됨 → 보관 취소 / 메뉴가 여럿이면 이름 칩 한 줄을 띄워 고르게 / 하나면 바로 저장
function saveRecipeToLib(dk,k){
  const inp=document.getElementById(`wm-${dk}-${k}`),ta=document.getElementById(`wmm-${dk}-${k}`),pick=document.getElementById(`wmp-${dk}-${k}`);
  const menu=((inp&&inp.value)||'').trim(),recipe=((ta&&ta.value)||'').trim();
  if(!menu||!recipe)return;
  if(pick&&pick.style.display!=='none'){_closeLibPick();return;}
  const e=libMatch(menu);
  if(e){
    // 보관 취소: 위시 항목은 레시피만 비우고, 레시피로 만든 항목은 삭제
    if(e.recipe){
      if(e.status==='wish')libSet(e.name,{recipe:''});else libRemove(e.name);
      showToast(`${e.name} 보관 취소`);
    }else{libSet(e.name,{recipe});showToast(`${e.name} 레시피 보관됨`);}
    refreshLibChip(dk,k);
    if(document.getElementById('meal-library-panel').style.display!=='none')renderMealLibrary();
    return;
  }
  const toks=libTokens(menu);
  if(toks.length<=1||!pick){_doSaveLib(dk,k,menu);return;}
  pick.innerHTML=toks.map((t,i)=>`<span class="lib-pick-chip" onclick="pickLibName('${dk}','${k}',${i})">${escapeHtml(t)}</span>`).join('')+`<span class="lib-pick-chip all" onclick="pickLibName('${dk}','${k}',-1)">세트 전체</span>`;
  pick.style.display='flex';
  setTimeout(()=>{const h=ev=>{if(ev.target.closest('.lib-pick-chip')||ev.target.closest('.lib-save-ic'))return;_closeLibPick();document.removeEventListener('mousedown',h,true);document.removeEventListener('touchstart',h,true);};document.addEventListener('mousedown',h,true);document.addEventListener('touchstart',h,true);},0);
}
function pickLibName(dk,k,i){
  const inp=document.getElementById(`wm-${dk}-${k}`);
  const menu=((inp&&inp.value)||'').trim(),toks=libTokens(menu);
  const name=i<0?menu:toks[i];
  _closeLibPick();
  if(name)_doSaveLib(dk,k,name);
}
function _doSaveLib(dk,k,name){
  const ta=document.getElementById(`wmm-${dk}-${k}`),recipe=((ta&&ta.value)||'').trim();
  if(!name||!recipe)return;
  const ex=getMenuLib().find(x=>x.name===name);
  if(ex)libSet(name,{recipe});else libSet(name,{status:'made',recipe,use_count:1,last_used:dk});
  showToast(`${name} 레시피 보관됨`);
  refreshLibChip(dk,k);
  if(document.getElementById('meal-library-panel').style.display!=='none')renderMealLibrary();
}
function loadLibRecipe(dk,k){
  const inp=document.getElementById(`wm-${dk}-${k}`),ta=document.getElementById(`wmm-${dk}-${k}`),row=document.getElementById(`wmr-${dk}-${k}`);
  const e=libMatch(inp&&inp.value);
  if(!e||!e.recipe||!ta)return;
  ta.value=e.recipe;
  if(row)row.style.display='block';
  _autoGrowMemo(ta);
  _mealMemoDirty[dk+'|'+k]=true;
  saveMealMemo(dk,k);
  libSet(e.name,{status:'made',use_count:(e.use_count||0)+1,last_used:dk});
  refreshLibChip(dk,k);
  if(document.getElementById('meal-library-panel').style.display!=='none')renderMealLibrary();
}
// 메모에 레시피를 적거나 고치면, 보관함에 같은 이름이 이미 있을 때만 그 레시피를 덮어씀(새 항목은 [보관함에 저장]을 눌러야 만들어짐).
// 메모를 비운 건 그날 기록만 지우고 보관함 레시피는 그대로 둠.
function syncRecipeToLib(dk,k,val){
  if(!val)return;
  const inp=document.getElementById(`wm-${dk}-${k}`);
  const menu=((inp&&inp.value)||getMeals(dk)[k]||'').trim();
  if(!menu)return;
  const e=libMatch(menu);
  if(e&&e.recipe&&e.recipe!==val)libSet(e.name,{recipe:val});
  refreshLibChip(dk,k);
  if(document.getElementById('meal-library-panel').style.display!=='none')renderMealLibrary();
}
// 끼니 라벨을 탭하면 작은 선택 칩([촬영][외식][음주][메모])이 뜸 — 표시가 늘어도 칩만 추가하면 됨. 외식이 켜지면 라벨 글자가 "외식"으로, 음주는 라벨 옆 잔 아이콘.
function _mealCatHtml(m,k){return (m[k+'_out']?'외식':MEAL_LABELS[k])+(m[k+'_al']?'<i class="ti ti-glass-full meal-al-ic" aria-hidden="true"></i>':'');}
function toggleMealFlag(dk,k,field){
  const on=!getMeals(dk)[k+'_'+field];
  patchMealField(dk,k,field,on);
  // 촬영과 외식은 동시에 켜지 않음 — 하나를 켜면 다른 하나는 꺼짐(음주는 둘 다와 함께 켤 수 있음)
  if(field!=='al'){
    const other=field==='shoot'?'out':'shoot';
    if(on&&getMeals(dk)[k+'_'+other])patchMealField(dk,k,other,false);
  }
  _refreshMealCat(dk,k);
  renderMealShootStat();
}
function _refreshMealCat(dk,k){
  const m=getMeals(dk),el=document.getElementById(`wmc-${dk}-${k}`);
  if(!el)return;
  el.classList.toggle('shoot',!!m[k+'_shoot']);
  el.classList.toggle('out',!!m[k+'_out']);
  el.innerHTML=_mealCatHtml(m,k);
  const pop=document.getElementById('meal-flag-pop');
  if(pop&&pop.dataset.dk===dk&&pop.dataset.k===k)MEAL_FLAG_FIELDS.forEach(f=>pop.querySelector(`[data-f="${f}"]`).classList.toggle('on',!!m[k+'_'+f]));
}
function closeMealFlagPop(){
  const pop=document.getElementById('meal-flag-pop');
  if(pop)pop.remove();
  document.removeEventListener('pointerdown',_mealFlagOutside,true);
}
function _mealFlagOutside(e){
  const pop=document.getElementById('meal-flag-pop');
  // 라벨(제목) 자체를 누른 경우는 라벨의 onclick이 열고 닫기를 처리하므로 여기선 닫지 않음
  if(pop&&!pop.contains(e.target)&&!(e.target.closest&&e.target.closest('.meal-cat')))closeMealFlagPop();
}
function openMealFlagPop(dk,k){
  const same=document.getElementById('meal-flag-pop');
  const wasSame=same&&same.dataset.dk===dk&&same.dataset.k===k;
  closeMealFlagPop();
  if(wasSame)return;
  const anchor=document.getElementById(`wmc-${dk}-${k}`);
  if(!anchor)return;
  const m=getMeals(dk),r=anchor.getBoundingClientRect();
  const pop=document.createElement('div');
  pop.id='meal-flag-pop';pop.className='meal-flag-pop';pop.dataset.dk=dk;pop.dataset.k=k;
  pop.innerHTML=`<button type="button" data-f="shoot" class="meal-flag-chip shoot${m[k+'_shoot']?' on':''}" onclick="toggleMealFlag('${dk}','${k}','shoot')">촬영</button><button type="button" data-f="out" class="meal-flag-chip out${m[k+'_out']?' on':''}" onclick="toggleMealFlag('${dk}','${k}','out')">외식</button><button type="button" data-f="al" class="meal-flag-chip al${m[k+'_al']?' on':''}" onclick="toggleMealFlag('${dk}','${k}','al')">음주</button><button type="button" class="meal-flag-chip" onclick="closeMealFlagPop();openMealMemo('${dk}','${k}')">메모</button>`;
  document.body.appendChild(pop);
  const w=pop.offsetWidth;
  pop.style.top=(r.bottom+4)+'px';
  pop.style.left=Math.max(8,Math.min(r.left,window.innerWidth-w-8))+'px';
  document.addEventListener('pointerdown',_mealFlagOutside,true);
}
function openMealMemo(dk,k){
  const row=document.getElementById(`wmr-${dk}-${k}`),ta=document.getElementById(`wmm-${dk}-${k}`);
  if(!row||!ta)return;
  row.style.display='block';
  _autoGrowMemo(ta);
  ta.focus();
}
function _autoGrowMemo(el){el.style.height='auto';el.style.height=el.scrollHeight+'px';}
const _mealMemoTimers={},_mealMemoDirty={};
function onMealMemoInput(dk,k,el){
  _autoGrowMemo(el);
  refreshLibChip(dk,k);
  const tk=dk+'|'+k;
  _mealMemoDirty[tk]=true;
  clearTimeout(_mealMemoTimers[tk]);
  _mealMemoTimers[tk]=setTimeout(()=>saveMealMemo(dk,k),800);
}
function saveMealMemo(dk,k){
  const tk=dk+'|'+k;
  clearTimeout(_mealMemoTimers[tk]);delete _mealMemoTimers[tk];
  const el=document.getElementById(`wmm-${dk}-${k}`);
  if(!el)return;
  const val=el.value.trim();
  // 비어 있으면 메모 줄을 접음(열기만 하고 안 쓴 경우 포함)
  if(!val){const row=document.getElementById(`wmr-${dk}-${k}`);if(row)row.style.display='none';}
  if(!_mealMemoDirty[tk])return;
  delete _mealMemoDirty[tk];
  if(val===(getMeals(dk)[k+'_memo']||''))return;
  patchMealField(dk,k,'memo',val);
  syncRecipeToLib(dk,k,val);
}
// 그날 표시(촬영·외식·음주)가 켜진 끼니 수 — 식단 탭 위 합계와 웰니스 이번 주가 함께 씀.
// 기기에 그날 사본이 있으면 그 값, 없으면 서버에서 한 번 받아 둔 값(_flagServer).
let _flagServer={};
function mealFlagCount(dk,field){
  if(localStorage.getItem(S.key('meals',dk))!=null){const m=getMeals(dk);return MEAL_KEYS.filter(k=>m[k+'_'+field]).length;}
  return (_flagServer[dk]&&_flagServer[dk][field])||0;
}
function _mealShootRanges(){
  const now=new Date();
  const mon=mondayOf(now);
  const sun=new Date(mon);sun.setDate(mon.getDate()+6);
  const mStart=new Date(now.getFullYear(),now.getMonth(),1),mEnd=new Date(now.getFullYear(),now.getMonth()+1,0);
  return {mon,sun,mStart,mEnd};
}
function renderMealShootStat(){
  const el=document.getElementById('meal-shoot-stat');if(!el)return;
  const r=_mealShootRanges();
  const sum=(a,b,f)=>{let n=0;for(const d=new Date(a);d<=b;d.setDate(d.getDate()+1))n+=mealFlagCount(dateKey(d),f);return n;};
  el.innerHTML=`촬영 주 ${sum(r.mon,r.sun,'shoot')}끼·월 ${sum(r.mStart,r.mEnd,'shoot')}끼 &nbsp;|&nbsp; 외식 주 ${sum(r.mon,r.sun,'out')}끼·월 ${sum(r.mStart,r.mEnd,'out')}끼`;
}
async function loadMealShootStat(){
  renderMealShootStat();
  const r=_mealShootRanges();
  const a=dateKey(r.mon<r.mStart?r.mon:r.mStart),b=dateKey(r.sun>r.mEnd?r.sun:r.mEnd);
  const rows=await supaFetch(`meal_entries?select=date_key,shoot,eating_out,alcohol&or=(shoot.eq.true,eating_out.eq.true,alcohol.eq.true)&date_key=gte.${a}&date_key=lte.${b}`);
  if(!rows)return;
  _flagServer={};
  rows.forEach(x=>{const o=_flagServer[x.date_key]=_flagServer[x.date_key]||{shoot:0,out:0,al:0};if(x.shoot)o.shoot++;if(x.eating_out)o.out++;if(x.alcohol)o.al++;});
  renderMealShootStat();
}
// 시간 입력창(type=time) 자체엔 지우기 버튼이 없어 한번 넣은 시간을 못 지우던 문제 — 별도 X 버튼으로 지원.
function clearMealTime(dk,k){
  const tEl=document.getElementById(`wm-${dk}-${k}-time`);
  if(tEl)tEl.dataset.value='';
  patchMealField(dk,k,'time','');
  refreshMealTimeGroup(dk,k,'');
}
// 메뉴칸은 원래 blur에서만 저장했는데, iOS에서는 입력칸에 커서를 둔 채 시트를 닫거나 앱을 내리면
// blur가 일어나지 않아 마지막에 적은 칸이 기기에도 저장되지 않고 사라졌음 → 세 경로를 추가:
// ① 입력이 멈추고 0.8초 뒤 자동 저장(빈 칸은 시간까지 지우므로 blur/닫기 때만 반영)
// ② 시트를 닫을 때 ③ 앱이 백그라운드로 갈 때 남은 칸을 한 번에 저장.
// 저장 대상은 사용자가 실제로 입력한 칸(_mealDirty)만 — 시트가 열린 사이 다른 기기 값이 동기화로 들어와도
// 손대지 않은 칸의 화면 값이 그 새 값을 덮어쓰지 않게 함.
const _mealInpTimers={},_mealDirty={};
function onMealMenuInput(dk,k){
  const tk=dk+'|'+k;
  _mealDirty[tk]=true;
  refreshLibChip(dk,k);
  clearTimeout(_mealInpTimers[tk]);
  _mealInpTimers[tk]=setTimeout(()=>{
    delete _mealInpTimers[tk];
    const el=document.getElementById(`wm-${dk}-${k}`);
    if(el&&el.value.trim())saveMealMenu(dk,k);
  },800);
}
function flushWeekMealInputs(){
  Object.keys(_mealDirty).forEach(tk=>{const [dk,k]=tk.split('|');saveMealMenu(dk,k);});
  Object.keys(_mealMemoDirty).forEach(tk=>{const [dk,k]=tk.split('|');saveMealMemo(dk,k);});
}
document.addEventListener('visibilitychange',()=>{if(document.hidden)flushWeekMealInputs();});
window.addEventListener('pagehide',flushWeekMealInputs);
// 메뉴칸(onblur) — 메뉴 필드만 patch. 메뉴가 비면 시간도 같이 지움(리듬 막대 잔존 방지).
// 시간 필드는 절대 건드리지 않으므로 다른 기기가 등록한 시간이 여기서 사라질 수 없음.
function saveMealMenu(dk,k){
  const tk=dk+'|'+k;
  clearTimeout(_mealInpTimers[tk]);delete _mealInpTimers[tk];
  if(!_mealDirty[tk])return; // 입력하지 않은 칸은 저장하지 않음(blur만 일어난 경우 포함)
  const el=document.getElementById(`wm-${dk}-${k}`);
  if(!el){delete _mealDirty[tk];return;}
  delete _mealDirty[tk];
  const val=el.value.trim();
  const cur=getMeals(dk);
  // 입력 중 자동 저장·blur·시트 닫기가 같은 값을 여러 번 부를 수 있어, 바뀐 게 없으면 건너뜀.
  // (메뉴가 비어 있는데 시간만 남은 경우는 기존대로 아래에서 시간을 지우도록 통과)
  if(val===(cur[k]||'')&&(val||!cur[k+'_time']))return;
  patchMealField(dk,k,'menu',val);
  if(!val){
    patchMealField(dk,k,'time','');
    const tEl=document.getElementById(`wm-${dk}-${k}-time`);
    if(tEl)tEl.dataset.value='';
    refreshMealTimeGroup(dk,k,'');
  }
}
// 식사 시간 피커 — 취침/메모/일정과 동일한 공용 time-modal 재사용
let _mealTimeTarget=null;
function openMealTimePicker(dk,k){
  _sleepTarget='meal';
  _mealTimeTarget={dk,k};
  const tEl=document.getElementById(`wm-${dk}-${k}-time`);
  const n=new Date();
  // 웰니스 식단 탭(시간 칸) 또는 오늘탭 식사 카드(시간 표시)에서 열림 — 칸이 없으면 저장된 값에서 읽음
  const current=(tEl&&tEl.dataset.value)||getMeals(dk)[k+'_time']||`${pad(n.getHours())}:${pad(n.getMinutes())}`;
  document.getElementById('time-inp').value=current;
  openModal('time-modal');
  renderTimeWheel();
}
// 시간 입력 직후 ✕ 지우기 버튼과 빈값 스타일이 재진입 없이 바로 반영되도록 meal-time-group만 다시 그림.
function refreshMealTimeGroup(dk,k,tVal){
  const tEl=document.getElementById(`wm-${dk}-${k}-time`);
  if(!tEl)return;
  const group=tEl.parentElement;if(!group)return;
  tEl.classList.toggle('mt-empty',!tVal);
  tEl.textContent=tVal||'--:--';
  tEl.dataset.value=tVal||'';
  group.querySelectorAll('.meal-time-clear').forEach(b=>b.remove());
  if(tVal){
    const clearBtn=document.createElement('span');
    clearBtn.className='meal-time-clear';
    clearBtn.title='시간 지우기';
    clearBtn.textContent='✕';
    clearBtn.onclick=()=>clearMealTime(dk,k);
    group.appendChild(clearBtn);
  }
}
// 식단 탭(웰니스 허브) — 이번 주 + 다음 주 14일 끼니 입력. 예전 '주간 식사 계획' 시트를 허브 탭으로 옮김.
function renderWeekMealPlan(){
  cancelLibPlacing();
  const now=new Date();
  const mon=mondayOf(now);
  const body=document.getElementById('week-meal-body');
  if(!body)return;
  flushWeekMealInputs(); // 혹시 저장 못 하고 남은 입력 칸이 있으면 다시 그리기 전에 저장
  body.innerHTML='';
  for(let i=0;i<14;i++){
    const d=new Date(mon);d.setDate(mon.getDate()+i);
    const dk=dateKey(d);
    const m=getMeals(dk);
    const block=document.createElement('div');block.className='week-meal-day';block.id='wm-block-'+dk;
    block.innerHTML=`<div class="week-meal-day-label">${DAYS_MON[i%7]} · ${d.getMonth()+1}/${d.getDate()}${i>=7?' · 다음 주':''}</div>`+
      MEAL_KEYS.map(k=>{
        const tVal=m[k+'_time']||'';
        // 시간 칸을 누르면 시간 창(모바일: 휠, PC: 시:분 숫자 입력) — 예전엔 PC에서 네이티브 시간 입력칸이 튀는 문제로
        // 읽기 전용으로 막아뒀는데, 지금은 공용 시간 창을 쓰므로 PC에서도 수정 가능(2026-12-21)
        const timeBlock=`<span class="meal-time-inp${tVal?'':' mt-empty'}" id="wm-${dk}-${k}-time" data-value="${tVal}" onclick="openMealTimePicker('${dk}','${k}')">${tVal||'--:--'}</span>${tVal?`<span onclick="clearMealTime('${dk}','${k}')" class="meal-time-clear" title="시간 지우기">✕</span>`:''}`;
        const shoot=!!m[k+'_shoot'],out=!!m[k+'_out'],memo=m[k+'_memo']||'';
        return `<div class="meal-row"><div class="meal-cat${shoot?' shoot':''}${out?' out':''}" id="wmc-${dk}-${k}" onclick="openMealFlagPop('${dk}','${k}')">${_mealCatHtml(m,k)}</div><input class="meal-inp" style="flex:1 1 0;min-width:0;" id="wm-${dk}-${k}" type="text" placeholder="메뉴 입력" autocomplete="off" value="${escapeAttr(m[k]||'')}" oninput="onMealMenuInput('${dk}','${k}')" onblur="saveMealMenu('${dk}','${k}')"><div class="meal-time-group">${timeBlock}</div></div><div class="meal-lib-chip-row" id="wml-${dk}-${k}" data-dk="${dk}" data-k="${k}" style="display:none;"></div><div class="meal-memo-row" id="wmr-${dk}-${k}" style="display:${memo?'block':'none'};"><textarea class="meal-memo" id="wmm-${dk}-${k}" rows="1" placeholder="메모 (레시피 등)" oninput="onMealMemoInput('${dk}','${k}',this)" onblur="saveMealMemo('${dk}','${k}')">${escapeHtml(memo)}</textarea><i class="ti ti-bookmark lib-save-ic" id="wms-${dk}-${k}" style="display:none;" title="보관함에 저장" onmousedown="event.preventDefault()" onclick="saveRecipeToLib('${dk}','${k}')"></i><div class="lib-pick" id="wmp-${dk}-${k}" style="display:none;"></div></div>`;
      }).join('');
    body.appendChild(block);
  }
  body.querySelectorAll('.meal-memo').forEach(_autoGrowMemo);
  body.querySelectorAll('.meal-lib-chip-row').forEach(el=>refreshLibChip(el.dataset.dk,el.dataset.k));
  loadMealShootStat();
}
function openSheet(id){document.getElementById(id).classList.add('on');}
function closeSheet(id,e){if(!e||e.target===document.getElementById(id))document.getElementById(id).classList.remove('on');}

// ══════════════════════════════════════════════════════════
// ██ 설정 (2/2 — 나머지는 THEME/TEXT SCALE 부근) ██
// ══════════════════════════════════════════════════════════
// ── SETTINGS



function saveClaudeKey(){
  const inp=document.getElementById('claude-api-key-inp');
  if(!inp)return;
  const val=inp.value.trim();
  if(!val||val.startsWith('••••')){showToast('키를 입력해주세요');return;}
  S.set('claude_api_key',val);
  inp.value='••••••••••••'+val.slice(-4);
  const statusEl=document.getElementById('claude-key-status');
  if(statusEl)statusEl.textContent='저장됐어요 ✅';
  showToast('Claude API 키 저장됐어요 ✓');
}
function saveUserProfile(){
  const inp=document.getElementById('user-profile-inp');
  if(!inp)return;
  const val=inp.value.trim();
  if(val){S.set('user_profile',val);showToast('저장됐어요 ✓');}
  else{try{localStorage.removeItem('user_profile');}catch(e){}showToast('삭제됐어요');}
}
function clearClaudeKey(){
  try{
    localStorage.removeItem('claude_api_key');
    const inp=document.getElementById('claude-api-key-inp');
    if(inp){inp.value='';inp.placeholder='sk-ant-api03-...';}
    const statusEl=document.getElementById('claude-key-status');
    if(statusEl)statusEl.textContent='날씨 인사 · 주간 루틴 · 일정 요약에 사용돼요';
    showToast('삭제됐어요');
  }catch(e){}
}
// 설정탭 '앱 키' — 새로 만들기(한 기기에서 한 번), 다른 기기에 붙여 넣어 저장, 키·등록 코드 복사.
// 등록 코드 = 키의 sha256. 서버에는 이 등록 코드만 넣으면 되고, 기기끼리 같은 키인지는 코드 앞 8자리로 비교.
async function renderAppKeyStatus(){
  const st=document.getElementById('app-key-status');if(!st)return;
  const k=getAppKey();
  if(!k){st.textContent='이 기기에는 아직 앱 키가 없어요';return;}
  const code=await _sha256Hex(k);
  st.textContent=`이 기기에 저장됨 · 등록 코드 ${code.slice(0,8)}…`;
}
function _isValidAppKey(k){return /^[0-9a-f]{64}$/.test(k);}
async function saveAppKey(){
  const inp=document.getElementById('app-key-inp');if(!inp)return;
  const val=inp.value.trim().toLowerCase();
  if(!_isValidAppKey(val)){showToast('64자리 앱 키를 그대로 붙여 넣어주세요');return;}
  S.set(APP_KEY_LS,val);inp.value='';
  await renderAppKeyStatus();showToast('앱 키를 저장했어요 ✓');
}
async function createAppKey(){
  if(getAppKey()&&!confirm('이미 이 기기에 앱 키가 있어요. 새로 만들면 다른 기기에도 새 키를 다시 넣어야 해요. 새로 만들까요?'))return;
  const a=new Uint8Array(32);crypto.getRandomValues(a);
  S.set(APP_KEY_LS,Array.from(a,b=>b.toString(16).padStart(2,'0')).join(''));
  await renderAppKeyStatus();showToast('새 앱 키를 만들었어요 — 키와 등록 코드를 복사해 두세요');
}
async function copyAppKey(which){
  const k=getAppKey();if(!k){showToast('이 기기에 앱 키가 없어요');return;}
  const text=which==='code'?await _sha256Hex(k):k;
  try{await navigator.clipboard.writeText(text);showToast(which==='code'?'등록 코드를 복사했어요':'앱 키를 복사했어요');}
  catch(e){showToast('복사하지 못했어요');}
}
// 기기 저장 공간 사용량(감사 P1-8, 6-2 1단계) — Safari는 앱마다 localStorage를 약 5MB만 줌.
// 지금 얼마나 쓰는지, 무엇이 큰지 실제 숫자로 보고 정리 범위를 정하기 위한 표시(정리는 아직 안 함).
function measureLocalStorage(){
  const groups={};let total=0,dates=new Set();
  try{
    for(let i=0;i<localStorage.length;i++){
      const k=localStorage.key(i)||'';const v=localStorage.getItem(k)||'';
      const bytes=(k.length+v.length)*2; // 브라우저는 UTF-16으로 셈
      total+=bytes;
      const g=k.split(/[:_]/)[0]||k;groups[g]=(groups[g]||0)+bytes;
      const dm=k.match(/:(\d{4}-\d{2}-\d{2})$/);if(dm)dates.add(dm[1]);
    }
  }catch(e){}
  const top=Object.entries(groups).sort((a,b)=>b[1]-a[1]).slice(0,4);
  const oldest=[...dates].sort()[0]||null;
  return {total,top,days:dates.size,oldest};
}
// ── 오래된 기기 사본 정리(감사 P1-8, 6단계 6-2) ──
// 원본은 서버에 있고, 이 기기의 날짜별 사본만 지움. 기본은 꺼짐 — 설정탭에서 정리 범위·용량을 보고 봄이님이 켬(11/26 결정).
// 대상: 날짜가 붙은 할일·메모·리듬·식사·수면·진행률 로그·하루한줄·캘린더 캐시 사본 중 PRUNE_KEEP_DAYS일보다 오래된 것.
// 업로드 대기(…_pending, 삭제 대기 목록, gpend:oneline)가 남은 날짜·종류는 절대 지우지 않음. 하루 한 번, 앱 시작 때.
// 지운 날짜를 다시 열면 온라인일 때 평소처럼 서버에서 받아 보여 줌(오프라인이면 그 날짜만 비어 보임).
const PRUNE_KEEP_DAYS=120;
const PRUNE_KINDS={todos:'todos_pending',memos:'memos_pending',rblocks:'rblocks_pending',meals:'meals_fields_pending',
  sleep:'sleep_pending',cdlog:'cdlog_pending',oneline:null,cal_todos_cache:null};
function planPruneOldDays(){
  const cutoff=dateKey(new Date(Date.now()-PRUNE_KEEP_DAYS*864e5));
  const delKeys={};
  ['todos','memos','rblocks'].forEach(t=>(S.get(t+'_delpending_list')||[]).forEach(e=>{if(e&&e.dk)delKeys[t+':'+e.dk]=true;}));
  const keys=[];let bytes=0;const days=new Set();
  try{
    for(let i=0;i<localStorage.length;i++){
      const k=localStorage.key(i)||'';
      const m=k.match(/^([a-z_]+):(\d{4}-\d{2}-\d{2})$/);
      if(!m||!(m[1] in PRUNE_KINDS)||m[2]>=cutoff)continue;
      const pk=PRUNE_KINDS[m[1]];
      if(pk){const pv=S.get(S.key(pk,m[2]));if(pv&&(!Array.isArray(pv)||pv.length))continue;}
      if(m[1]==='oneline'&&S.get('gpend:oneline:'+m[2]))continue;
      if(delKeys[m[1]+':'+m[2]])continue;
      keys.push(k);bytes+=(k.length+(localStorage.getItem(k)||'').length)*2;days.add(m[2]);
    }
  }catch(e){}
  const sorted=[...days].sort();
  return {cutoff,keys,bytes,days:sorted.length,oldest:sorted[0]||null,newest:sorted[sorted.length-1]||null};
}
function runPruneOldDays(force){
  if(!S.get('prune_enabled'))return 0;
  const today=dateKey(new Date());
  if(!force&&S.get('prune_last_day')===today)return 0;
  const plan=planPruneOldDays();
  plan.keys.forEach(k=>{try{localStorage.removeItem(k);}catch(e){}});
  S.set('prune_last_day',today);
  return plan.keys.length;
}
function togglePruneOldDays(){
  const on=!S.get('prune_enabled');
  if(on){
    const p=planPruneOldDays();
    const msg=p.days?`${PRUNE_KEEP_DAYS}일보다 오래된 ${p.days}일치(${p.oldest.slice(5).replace('-','/')}~${p.newest.slice(5).replace('-','/')}, 약 ${(p.bytes/1048576).toFixed(2)}MB)를 이 기기에서 지울게요. 서버 원본은 그대로예요.`:'지금은 지울 오래된 사본이 없어요. 켜 두면 앞으로 하루 한 번 정리해요.';
    if(!confirm(msg))return;
  }
  S.set('prune_enabled',on);
  if(on){const n=runPruneOldDays(true);if(n)showToast('오래된 기기 사본을 정리했어요');}
  renderStorageUsage();
  renderAppErrLog();
}
function renderStorageUsage(){
  const el=document.getElementById('storage-usage-status');if(!el)return;
  const u=measureLocalStorage();
  const mb=b=>(b/1048576).toFixed(b<104858?2:1);
  const syncLog=S.get('init_sync_ms')||[];
  const sec=ms=>(ms/1000).toFixed(1);
  const syncTxt=syncLog.length?` · 시작 동기화 최근 ${sec(syncLog[syncLog.length-1].ms)}초(평균 ${sec(syncLog.reduce((a,b)=>a+b.ms,0)/syncLog.length)}초, ${syncLog.length}회)`:'';
  el.textContent=`기기 저장 ${mb(u.total)}MB / 약 5MB · 날짜 ${u.days}일치${u.oldest?' ('+u.oldest.slice(2).replace(/-/g,'.')+'~)':''} · 큰 항목 ${u.top.map(([g,b])=>g+' '+mb(b)).join(', ')}${syncTxt}`;
  const ps=document.getElementById('prune-status');
  if(ps){
    const p=planPruneOldDays();const on=!!S.get('prune_enabled');
    ps.textContent=(on?'켜짐':'꺼짐')+(p.days?` · 정리 대상 ${p.days}일치(${p.oldest.slice(5).replace('-','/')}~${p.newest.slice(5).replace('-','/')}) ${mb(p.bytes)}MB`:' · 정리 대상 없음');
  }
}
// 설정탭 '마지막 자동 백업' 표시(감사 4단계) — 서버 weekly-backup이 매주 일요일 04:00에 R2로 백업하고 backup_log에 남김.
// 성공 기록 중 최신 것을 보여 주고, 최신 시도가 실패였으면 그 사실도 함께 표시. 오프라인·조회 실패면 조용히 비워 둠.
async function renderAutoBackupStatus(){
  const el=document.getElementById('auto-backup-status');if(!el)return;
  const rows=await supaFetch('backup_log?select=created_at,ok,row_total&order=id.desc&limit=10');
  if(!Array.isArray(rows)){el.textContent='';return;}
  const okRow=rows.find(r=>r.ok);
  const fmt=iso=>{const d=new Date(iso);return `${d.getMonth()+1}/${d.getDate()}`;};
  let t=okRow?`마지막 자동 백업 ${fmt(okRow.created_at)} · ${Number(okRow.row_total||0).toLocaleString()}행 · 매주 일요일 새벽`:'자동 백업 기록이 아직 없어요';
  if(rows[0]&&!rows[0].ok)t+=` · ⚠ ${fmt(rows[0].created_at)} 백업 실패`;
  el.textContent=t;
}
function openSettings(){
  renderAppKeyStatus();
  renderAutoBackupStatus();
  renderStorageUsage();
  const keyInp=document.getElementById('claude-api-key-inp');
  if(keyInp){const k=S.get('claude_api_key');keyInp.value=k?'sk-ant-••••'+k.slice(-4):'';}
  const profileInp=document.getElementById('user-profile-inp');if(profileInp)profileInp.value=S.get('user_profile')||'';
  const theme=S.get('theme')||'light';
  document.querySelectorAll('.ctheme-btn').forEach(b=>b.classList.remove('on'));
  const act=document.getElementById('ct-'+theme);if(act)act.classList.add('on');
  initTextScaleUI();
  _resetHabitEditDraft(); // 설정탭 진입 시마다 편집용 임시본을 실데이터로 새로 초기화(이전 진입의 미저장 변경은 버림)
  renderSettingsHabitSection();
  refreshPushStatusUI();
  renderSettingsAlertSection();
  _syncBirthdaySelects();
  document.querySelectorAll('.settings-sec.open').forEach(e=>e.classList.remove('open')); // 열 때마다 모든 섹션 접힌 상태로
  document.getElementById('settings-ov').classList.add('on');
}
// 설정탭 알림 시각(아침브리핑) + 개별 온오프 UI — user_settings를 직접 조회해 채움.
// 전체 push 구독이 꺼져있으면(getExistingPushSubscription 없음) 개별 토글은 값 유지한 채 시각적으로만 비활성화.
// ALERT_TIME_FIELD_MAP/ALERT_ENABLED_FIELD_MAP은 렌더링과 토글 양쪽에서 쓰여 아래 공용 상수로 뽑음(중복 정의 제거).
const ALERT_TIME_FIELD_MAP={morning:'morning_briefing_time'};
const ALERT_ENABLED_FIELD_MAP={morning:'morning_enabled',sleep:'sleep_enabled',rhythm:'rhythm_enabled',report:'report_enabled',exercise:'exercise_stat_enabled',sleepscore:'sleep_score_enabled'};
async function renderSettingsAlertSection(){
  const wrap=document.getElementById('settings-acc-alert-detail');
  if(!wrap)return;
  const settings=await getUserSettings();
  if(!settings)return;
  Object.keys(ALERT_TIME_FIELD_MAP).forEach(kind=>{
    const el=document.getElementById('alert-time-'+kind);
    if(el)el.textContent=settings[ALERT_TIME_FIELD_MAP[kind]]||'--:--';
  });
  const pushOn=!!(await getExistingPushSubscription());
  Object.keys(ALERT_ENABLED_FIELD_MAP).forEach(kind=>{
    const toggle=document.getElementById('alert-toggle-'+kind);
    if(!toggle)return;
    toggle.classList.toggle('on',!!settings[ALERT_ENABLED_FIELD_MAP[kind]]);
    toggle.classList.toggle('disabled',!pushOn); // 전체 알림 꺼져있으면 개별 토글은 값 유지+비활성 표시만
  });
}
// 설정탭 섹션 접기/펼치기 — #sec-<id>에 open 클래스를 토글(index.html.settings-sec). 설정을 열 때마다 모두 접힌 상태로 시작.
function toggleSettingsSection(id){const el=document.getElementById('sec-'+id);if(el)el.classList.toggle('open');}
// 아코디언 헤더 클릭 — 알림 섹션에 우선 적용, 추후 다른 설정 카드에도 같은 id 규칙(settings-acc-<key>)으로 재사용 예정.
// 개별 알림 온오프 토글 — 전체 push가 꺼져있으면(비활성 표시 상태) 클릭 무시.
async function toggleAlertEnabled(kind){
  const toggle=document.getElementById('alert-toggle-'+kind);
  if(!toggle||toggle.classList.contains('disabled'))return;
  const field=ALERT_ENABLED_FIELD_MAP[kind];if(!field)return;
  const nowOn=toggle.classList.contains('on');
  toggle.classList.toggle('on',!nowOn); // 즉시 반영(낙관적 업데이트), 실패해도 다음 진입 시 서버값으로 재동기화됨
  await supaUpsert('user_settings','id',[{id:true,[field]:!nowOn}]);
}
// 알림 시각 피커 — 기존 공용 시간 휠 모달(#time-modal) 재사용, _sleepTarget으로 3종 구분.
// DOM id가 'alert-time-'+kind 고정 패턴이라 별도 맵 없이 문자열 조합으로 충분(불필요한 맵 제거).
function openAlertTimePickerFor(kind){
  const el=document.getElementById('alert-time-'+kind);
  const cur=el.textContent;
  document.getElementById('time-inp').value=(cur&&cur!=='--:--')?cur:'08:00';
  _sleepTarget='alertTime:'+kind;
  openModal('time-modal');
  renderTimeWheel();
}
// "항목 선택" 칩은 탭 즉시 실제 저장(saveHabits)하지 않고, 이 임시 배열(_habitEditDraft)만
// 바꾼 뒤 화면만 다시 그림 — 실수로 잘못 누른 칩이 바로 서버까지 반영되던 문제를 막고, "저장" 버튼을 눌러야만
// 실제 반영+동기화(saveHabits)가 실행되도록 해서 한 번 더 확인할 기회를 줌.
let _habitEditDraft=null;
function _resetHabitEditDraft(){_habitEditDraft=getHabits().map(h=>({...h,periods:_habitPeriods(h).map(p=>({...p}))}));}
// 설정탭 해빗 코너 — 카탈로그 칩(토글) + 직접입력 습관 + 아침기상 목표시각.
// 기존에 오늘탭 하단에 있던 "+ 항목 편집"(habit-modal, 줄바꿈 텍스트박스) 방식을 완전히 대체.
function renderSettingsHabitSection(){
  const chipsWrap=document.getElementById('settings-habit-catalog-chips');
  if(!chipsWrap)return;
  if(!_habitEditDraft)_resetHabitEditDraft();
  const habits=_habitEditDraft; // 화면은 항상 임시본 기준으로 그림 — 저장 전까지 실제 데이터(getHabits())는 그대로 유지됨
  chipsWrap.innerHTML=HABIT_CATALOG.map(c=>{
    const existing=habits.find(h=>h.id===c.id);
    const isOn=existing&&_isHabitCurrentlyOn(existing);
    return `<span class="rhythm-content-chip${isOn?' sel':''}" onclick="toggleCatalogHabit('${c.id}')"><i class="ti ${c.icon} ico-inline-13" aria-hidden="true"></i>${escapeHtml(c.label)}</span>`;
  }).join('');
  // 커스텀(직접입력) 습관도 같은 칩 목록에 이어서 노출 — 탭하면 archive 토글, 길게는 없음(단순화)
  const customHabits=habits.filter(h=>h.custom);
  if(customHabits.length){
    chipsWrap.innerHTML+=customHabits.map(h=>{
      const isOn=_isHabitCurrentlyOn(h);
      const hIcon=getHabitIcon(h.name);
      return `<span class="rhythm-content-chip${isOn?' sel':''}" onclick="toggleCustomHabit('${h.id}')">${hIcon?`<i class="ti ${hIcon} ico-inline-13" aria-hidden="true"></i>`:''}${escapeHtml(h.name)}</span>`;
    }).join('');
  }
  // 아침기상 칩이 켜져 있을 때만 목표시각 입력 영역 노출
  const wakeOn=habits.some(h=>h.id==='wake'&&_isHabitCurrentlyOn(h));
  const goalWrap=document.getElementById('settings-habit-goal-wake-wrap');
  if(goalWrap)goalWrap.style.display=wakeOn?'':'none';
  const goalInp=document.getElementById('settings-habit-wake-goal-inp');
  if(goalInp){const goal=getHabitGoal('wake');goalInp.value=goal&&goal.goalTime?goal.goalTime:'';}
  // 실제 저장된 상태(getHabits())와 임시본이 다르면 저장 버튼을 강조 — 미저장 변경이 있음을 알림
  const saveBtn=document.getElementById('settings-habit-save-btn');
  if(saveBtn){
    const dirty=JSON.stringify(getHabits())!==JSON.stringify(_habitEditDraft);
    saveBtn.classList.toggle('dirty',dirty);
    saveBtn.textContent=dirty?'저장 (변경사항 있음)':'저장됨';
  }
}
// 활성/비활성 전환 시 구간 배열에 push/close만 하는 공용 헬퍼.
// 이미 열린 구간이 있는데 또 켜기(중복 시작) / 이미 닫힌 상태인데 또 끄기(중복 종료) 시도는
// 조용히 무시 — 더블탭 등 실수로 같은 토글이 연속 호출돼도 구간이 꼬이지 않도록 방어.
// 같은 날 안에서 껐다가 다시 켜는 것(오전 끄기→오후 켜기)은 정상 케이스로 허용 — 이 경우 하루짜리
// 닫힌 구간({start:오늘,end:오늘})이 하나 남고 그 뒤로 새 열린 구간이 이어짐.
function _applyHabitToggle(h){
  const periods=_habitPeriods(h).map(p=>({...p})); // 원본 훼손 방지 위해 얕은 복사
  const today=dateKey(getLogicalDate());
  const last=periods[periods.length-1];
  if(!last||last.end){
    periods.push({start:today,end:null}); // 현재 비활성 상태 → 새 구간 열기(켜기)
  }else{
    last.end=today; // 현재 활성 상태 → 마지막 구간 닫기(끄기)
  }
  return {...h,periods};
}
// 카탈로그 칩 토글 — 이제 실제 저장은 하지 않고 _habitEditDraft만 변경.
// 이미 등록돼 있으면(archive 여부 무관) 있는/없는 상태를 뒤집고, 아예 처음 켜는 것이면 카탈로그 정의로 새로 추가.
function toggleCatalogHabit(catalogId){
  if(!_habitEditDraft)_resetHabitEditDraft();
  const idx=_habitEditDraft.findIndex(h=>h.id===catalogId);
  if(idx>=0){
    _habitEditDraft[idx]=_applyHabitToggle(_habitEditDraft[idx]);
  }else{
    const c=getHabitCatalogItem(catalogId);if(!c)return;
    const today=dateKey(getLogicalDate());
    _habitEditDraft.push({id:c.id,name:c.label,color:c.color,periods:[{start:today,end:null}]});
  }
  renderSettingsHabitSection();
}
function toggleCustomHabit(habitId){
  if(!_habitEditDraft)_resetHabitEditDraft();
  const idx=_habitEditDraft.findIndex(h=>h.id===habitId);
  if(idx<0)return;
  _habitEditDraft[idx]=_applyHabitToggle(_habitEditDraft[idx]);
  renderSettingsHabitSection();
}
// "저장" 버튼 — 여기서만 실제 saveHabits(서버 동기화 포함)가 실행됨.
// 칩을 아무리 눌러도 이 버튼을 눌러야 확정되므로, 실수로 잘못 누른 칩은 설정탭을 그냥 닫으면(재진입 시
// _resetHabitEditDraft로 초기화됨) 아무 영향 없이 취소됨.
function saveHabitEdits(){
  if(!_habitEditDraft)return;
  saveHabits(_habitEditDraft);
  refreshHabitUIEverywhere();
  renderSettingsHabitSection();
  showToast('해빗 설정이 저장됐어요 ✓');
}
function addCustomHabitFromSettings(){
  const inp=document.getElementById('settings-habit-custom-inp');
  const name=(inp.value||'').trim();
  if(!name)return;
  if(!_habitEditDraft)_resetHabitEditDraft();
  if(_habitEditDraft.some(h=>h.name===name&&_isHabitCurrentlyOn(h))){inp.value='';return;} // 이미 동일 이름의 활성 습관이 있으면 중복 추가 안 함
  const usedColors=new Set(_habitEditDraft.map(h=>h.color));
  const color=HABIT_COLORS.find(c=>!usedColors.has(c))||HABIT_COLORS[_habitEditDraft.length%HABIT_COLORS.length];
  _habitEditDraft.push({id:'custom_'+genCid(),name,color,custom:true,periods:[{start:dateKey(getLogicalDate()),end:null}]});
  inp.value='';
  renderSettingsHabitSection(); // 저장버튼을 눌러야 실제 반영(saveHabitEdits)됨
}
// 아침기상 목표시각 입력 — 기존 공용 시간 휠 모달(#time-modal)을 재사용하되,
// confirmTime()의 기존 분기(수면/기상/일정 등)와 겹치지 않도록 별도 _sleepTarget 값을 씀.
function openTimeModalForHabitGoal(){
  const goal=getHabitGoal('wake');
  document.getElementById('time-inp').value=(goal&&goal.goalTime)||'07:30';
  _sleepTarget='habitGoalWake';
  openModal('time-modal');
  renderTimeWheel();
}
// 습관 목록이 바뀔 때(카탈로그 토글/직접추가) 이미 그려져 있을 수 있는 다른 화면들도 즉시 갱신.
// 설정탭은 보통 다른 탭 위에 오버레이로 뜨므로, 닫은 뒤 뒤 화면이 바로 최신 상태를 보여주게 함.
function refreshHabitUIEverywhere(){
  if(document.getElementById('daily-habit-box'))renderDailyHabitCheck();
  if(document.getElementById('week-strip'))refreshWeekBoard();
  if(document.getElementById('habit-monthly'))renderHabitMonthly();
}
function closeSettings(){document.getElementById('settings-ov').classList.remove('on');}
// 전체 백업(감사 P0-2, 2026-11-16) — 예전엔 이 기기의 localStorage만 내려받아 최근 30일·열어 본 달뿐이었고,
// 이이타비 접근키까지 섞여 들어갔음(P2-12). 이제 서버의 기록 표 전체를 표별로 받아 하나의 파일로 저장한다.
// - 행은 서버 컬럼 이름 그대로(복원 시 변환 불필요), manifest에 표별 행 수와 SHA-256 해시(파일 온전성·복원 검증 기준)
// - device에는 서버에 없는 값 중 백업할 것만(자기소개·테마·글자 크기). API 키·이이타비 접근키는 넣지 않음
// - 업로드 대기 중인(아직 서버에 없는) 수정은 포함되지 않음 → 대기 표시가 있으면 먼저 동기화를 시도
const BACKUP_TABLES={ // 표 이름: 정렬 기준(페이지 나눠 받을 때 순서 고정용 — 기본키)
  todos:'id',memos:'id',rhythm_blocks:'id',sleep:'id',meal_entries:'id',menu_library:'id',body_records:'id',pantry_items:'id',workout_notes:'block_cid',scraps:'id',contents:'id',content_daily_log:'id',
  habits:'id',habit_checks:'id',goal_notes:'id',reading_quotes:'id',recurring_items:'id',recurring_exceptions:'id',
  user_settings:'id',calendar_links:'apple_key',calendar_sync_rules:'id',ai_cache:'cache_key',trip_items:'id'
};
let _fullBackupRunning=false;
async function _fetchAllRows(table,order,extraHeaders){
  const PAGE=1000,rows=[];
  for(let off=0;;off+=PAGE){
    const res=await fetch(`${SUPA_URL}/rest/v1/${table}?select=*&order=${order}.asc&limit=${PAGE}&offset=${off}`,
      {headers:supaHeaders(extraHeaders)});
    if(!res.ok)throw new Error(table+' '+res.status);
    const page=await res.json();
    rows.push(...page);
    if(page.length<PAGE)return rows;
  }
}
async function _sha256Hex(str){
  const buf=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(str));
  return Array.from(new Uint8Array(buf)).map(b=>b.toString(16).padStart(2,'0')).join('');
}
async function downloadFullJSONBackup(){
  if(_fullBackupRunning)return;
  if(!navigator.onLine){showToast('온라인일 때 백업할 수 있어요');return;}
  _fullBackupRunning=true;
  showToast('서버 전체 기록을 받는 중이에요…');
  try{
    try{await syncAll();}catch(e){} // 대기 중인 수정이 있으면 먼저 올려 백업에 포함되게
    // trip_items는 이이타비 접근키가 있어야 읽힘 — 이 기기에 저장된 키가 있으면 이이타비와 같은 방식(x-client-info의 '|' 뒤)으로
    // 헤더에만 싣고 파일엔 넣지 않음
    let tripKey='';
    try{tripKey=(JSON.parse(localStorage.getItem('iitabi:cfg')||'{}').key)||'';}catch(e){}
    const tables={},manifest={};
    for(const [t,order] of Object.entries(BACKUP_TABLES)){
      if(t==='trip_items'&&!tripKey){manifest[t]={rows:0,skipped:'이 기기에 이이타비 접근키 없음'};continue;}
      const rows=await _fetchAllRows(t,order,t==='trip_items'?{'x-client-info':'iikoto|'+tripKey+(getAppKey()?'|'+getAppKey():'')}:null);
      tables[t]=rows;
      manifest[t]={rows:rows.length,hash:await _sha256Hex(JSON.stringify(rows))};
    }
    const payload={
      format:'iikoto-backup',format_version:1,exported_at:new Date().toISOString(),
      project_ref:(SUPA_URL.match(/https:\/\/([^.]+)\./)||[])[1]||'',
      manifest,tables,
      device:{user_profile:S.get('user_profile')||'',theme:S.get('theme')||'light',textScale:S.get('textScale')||0}
    };
    const blob=new Blob([JSON.stringify(payload)],{type:'application/json;charset=utf-8'});
    const url=URL.createObjectURL(blob);
    const a=document.createElement('a');
    a.href=url;a.download=`iikoto-backup-${dateKey(new Date())}.json`;
    document.body.appendChild(a);a.click();
    document.body.removeChild(a);setTimeout(()=>URL.revokeObjectURL(url),1000);
    const total=Object.values(manifest).reduce((n,m)=>n+m.rows,0);
    showToast(`전체 기록 ${total.toLocaleString()}행을 저장했어요 ↓`);
  }catch(e){
    console.warn('전체 백업 실패:',e);
    showToast('백업 실패 — 연결을 확인하고 다시 시도해주세요');
  }finally{_fullBackupRunning=false;}
}

// ══════════════════════════════════════════════════════════
// ██ 독서(콘텐츠 허브 안) (1/2 — 나머지는 진행률입력모달~공유모달공통 부근) ██
// ══════════════════════════════════════════════════════════
// ── READING HUB
let _rdSheetBookCid=null;
// 실제 상태는 팩토리(_swSw.state)가 들고 있고, 아래 _sw* 전역들은
// 기존 호출부(2068, 5654, 11093~11322, 11756, 13082, 13200~13210줄 등)가 그대로 읽을 수 있도록
// 각 콜백 시점에 동기화해주는 얕은 미러(mirror) 변수. 값의 소유자는 항상 _swSw.state 쪽.
// (콘텐츠 스톱워치 _cswSw와 동일한 팩토리 재사용 — createInstantCommitStopwatch 정의부 참조)
let _swSeconds=0,_swRunning=false,_swStartTs=0,_swBookCid=null,_swBlockCid=null;
const RD_SW_C=2*Math.PI*32;
// 스톱워치 시작시각을 localStorage에 영속화 — 새로고침/앱 완전종료 후 재시작해도
// 이 값이 남아있으면 경과시간을 그대로 이어서 복원한다(백그라운드 전환은 메모리가 유지돼
// 원래도 문제없었지만, 새로고침·앱 재시작은 메모리 변수가 초기화되어 별도 보존이 필요했음).
const SW_PERSIST_KEY='iikoto_reading_sw_start';
function _swSyncMirror(st){
  _swRunning=st.running;_swBookCid=st.cid;_swStartTs=st.startTs;_swBlockCid=st.blockCid;_swSeconds=st.seconds;
}
const _swSw=createInstantCommitStopwatch({
  persistKey:SW_PERSIST_KEY,
  checkReadingHabit:true,
  hasTicker:true,
  extraState:{title:null},
  adoptInfo:function(cid){const b=getBooks().find(x=>x.cid===cid);return b?{title:b.title||''}:null;},
  onTick:function(st){
    // 실제 경과시간(시작시각 기준)으로 재계산 — 화면이 꺼져 setInterval이 멈췄다 재개되어도
    // 그 사이 흐른 시간이 누락되지 않고 정확히 보정됨
    st.seconds=Math.floor((Date.now()-st.startTs)/1000);
    _swSyncMirror(st);
    updateStopwatchDisplay();
  },
  onResolve:function(st,cid){
    // 독서도 결국 API로 표지·페이지수까지 검색해서 쓰는 콘텐츠와 같은 성격이라, "책이 이미
    // 삭제된 채로 스톱워치만 도는" 예외가 콘텐츠와 똑같이 실재함(진행 중 서재에서 그 책을
    // 삭제하는 경우). 콘텐츠처럼 시작 시점에 조회해서 없으면 시작 자체를 취소.
    const book=getBooks().find(b=>b.cid===cid);
    if(!book)return false;
    st.title=book.title||'';
    return true;
  },
  buildTitleText:function(st){
    return st.title?('독서 - '+st.title):'독서';
  },
  buildPersistPayload:function(st){return{title:st.title||''};},
  onStarted:function(st){
    // st.running=true 및 리듬블록 생성까지 전부 확정된 뒤 호출 — 렌더링/DOM 조작은 여기서만.
    if(_rdPendingCid===st.cid){_rdPendingCid=null;} // pending 카드에서 재생 링으로 시작한 경우 pending 상태 정리
    // 최근 읽은 책 우선노출(독서허브 스와이프 카드) 정렬 기준 — 기존 커밋 시점 로직을 시작 시점으로 이관
    const foundBook=_findContentByCidNearMkInRange(st.cid,_bookScanMonths());
    if(foundBook){
      foundBook.list[foundBook.idx].lastActivityAt=Date.now();
      saveContents(foundBook.mk,foundBook.list);
    }
    document.querySelector('.reading-icon-btn')?.classList.add('sw-active');
    _swSyncMirror(st);
    _refreshEveningContentRow();
    renderCwatchMainCard(); // DOM 갱신은 이 한 곳에서만 — running=true로 다시 그려지며 spinning/id 등이 자동 반영됨
  },
  onStop:function(st,info){
    document.querySelector('.reading-icon-btn')?.classList.remove('sw-active');
    _swSyncMirror(st);
    _refreshEveningContentRow();
    renderCwatchMainCard();
    renderChQuotes(); // 스톱워치 종료로 선택 대상이 바뀌므로(1권이면 그 책, 2권 이상이면 재선택 대기) 문장수집도 함께 갱신
    openProgressModal(info.cid,info.seconds); // 시간 문턱 없이 항상 띄움(리듬블록도 항상 생성되므로 일관되게)
  },
  onExternalEnd:function(st,info){
    document.querySelector('.reading-icon-btn')?.classList.remove('sw-active');
    _swSyncMirror(st);
    _refreshEveningContentRow();
    renderCwatchMainCard();
    renderChQuotes();
    if(info.deleted)return;
    if(info.userInitiated)openProgressModal(info.cid,info.seconds);
    else showToast('켜 둔 독서를 '+info.end+'에 종료 처리했어요');
  },
  onRestored:function(st,saved){
    st.title=saved.title||'';
    st.seconds=Math.floor((Date.now()-st.startTs)/1000);
    _swSyncMirror(st);
    setTimeout(()=>{_refreshEveningContentRow();renderCwatchMainCard();},0); // 위 시청 스톱워치와 같은 이유로 스크립트를 다 읽은 뒤 그림
  }
});
// ══════════════════════════════════════════════════════════
// ██ 콘텐츠 허브 (2/2 — 나머지는 시청등록~시청시작시트 부근) — 진입점~코멘트모아보기 ██
// ══════════════════════════════════════════════════════════
// ── 콘텐츠 허브 진입점 (풀스크린) — 감상 캘린더가 메인, 코멘트 타임라인/월별 아카이브는 독서코너 톤 차용 ──
function openContentHub(){
  _wcalDate=new Date();
  _wcalFilter='all';
  _wcalSelectedDk=null;
  _wcalCollapsed=false; // 기록 탭이 따로 생겨서 달력은 처음부터 한 달 전체로(라벨을 누르면 이번 주만 접기는 그대로)
  document.getElementById('content-hub-ov').classList.add('on');
  document.getElementById('wcal-grid').style.display='';
  document.getElementById('wcal-week-row').style.display='none';
  // 먼저 보이는 '지금' 탭(스톱워치 카드)부터 그리고, 기록·아카이브 탭(달력·월별 그리드 — 계산이 무거움)은 화면이 뜬 다음 프레임에 그림.
  // 예전엔 달력·아카이브를 다 계산한 뒤에야 지금 탭을 그려서 스톱워치 카드만 유독 늦게 떴음
  _chArchiveMk=monthKey(new Date());
  chTab('now');
  setTimeout(()=>{
    if(!document.getElementById('content-hub-ov').classList.contains('on'))return;
    _chSafe(_wcalRefresh);
    _chSafe(renderChHubMonthBanners);
    _chSafe(()=>chExpandMonth(monthKey(new Date()))); // 당월을 기본으로 펼쳐서 시작
  },60);
}
function closeContentHub(){
  document.getElementById('content-hub-ov').classList.remove('on');
  _cswPendingCid=null;_cswPendingMk=null;_rdPendingCid=null; // 코너를 나가면 선택 상태 초기화 — 다시 들어오면 병렬 카드가 미선택 상태로 시작
  _chSyncTick();
}
// 코너 상단 "콘텐츠" 라벨 탭 — 나갔다 들어오지 않아도 바로 선택 초기화. 스톱워치 진행중일 땐 무의미하므로 무시.
function resetContentWatchSelection(){
  if(_cswRunning||_swRunning)return;
  _cswPendingCid=null;_cswPendingMk=null;_rdPendingCid=null;
  renderCwatchMainCard();
}
// 탭 내용 그리기 — 한 칸이 (앱을 막 켜 데이터가 덜 받아진 상태 등으로) 실패해도 나머지 칸은 그려지게 칸마다 따로 감쌈
let _chTabNow='now';
function _chSafe(f){try{const r=f();if(r&&r.catch)r.catch(e=>logAppErr('content-hub '+(f.name||''),e));}catch(e){logAppErr('content-hub '+(f.name||''),e);}}
function _chRenderTab(t){
  _chTabNow=t;
  if(t==='now'){_chSafe(renderCwatchMainCard);_chSafe(_chRenderMonthStat);_chSafe(()=>_chRenderRandQuote());}
  if(t==='quote')_chSafe(renderChQuotes);
}
// 동기화가 끝났을 때 허브가 열려 있으면 지금 탭을 다시 그림(입력 중이면 건너뜀) — 앱을 켜자마자 들어가면 빈 칸으로 남던 문제
function _chRefreshIfOpen(){
  const ov=document.getElementById('content-hub-ov');if(!ov||!ov.classList.contains('on'))return;
  const ae=document.activeElement;if(ae&&ov.contains(ae)&&/INPUT|TEXTAREA/.test(ae.tagName))return;
  _chSafe(_wcalRefresh);_chSafe(renderChHubMonthBanners);_chRenderTab(_chTabNow);
}
// ── 통합 허브 탭: 지금(진행 카드·이번 달·오늘의 문장) · 기록(감상달력) · 아카이브(월별) ──
function chTab(t){
  document.querySelectorAll('#ch-tabs .ch-tab').forEach(e=>e.classList.toggle('on',e.dataset.t===t));
  ['now','log','arch','quote'].forEach(k=>{document.getElementById('ch-p-'+k).style.display=k===t?'':'none';});
  document.getElementById('content-hub-ov').scrollTop=0;
  _chRenderTab(t);
}
// ── 문장 탭 — 처음엔 모든 문장 최근 순, 표지 줄에서 책을 고르면 그 책 문장만, 별 칸은 즐겨찾기만 ──
// 표지 줄은 문장을 모은 책만, 가장 최근에 문장을 모은 책이 앞. 가로로 넘김.
let _chQSel='all';
function chQuoteSel(v){_chQSel=_chQSel===v&&v!=='all'?'all':v;renderChQuotes();}
function _chQuoteTargetBook(){
  if(_chQSel!=='all'&&_chQSel!=='fav')return getBooks().find(b=>b.cid===_chQSel)||null;
  return _rdSelectedBook()||_getOngoingReadingWithCid()[0]||null;
}
function chAddQuote(){
  const b=_chQuoteTargetBook();
  if(!b){showToast('표지 줄에서 책을 먼저 골라 주세요');return;}
  openQuoteSheetCheck(b.cid);
}
function renderChQuotes(){
  const el=document.getElementById('ch-p-quote');if(!el||el.style.display==='none')return;
  const qs=getQuotes().filter(q=>q.text).sort((a,b)=>(b.created||0)-(a.created||0));
  const books=getBooks(),byCid={};books.forEach(b=>{byCid[b.cid]=b;});
  const order=[],cnt={};
  qs.forEach(q=>{if(!cnt[q.bookCid]){cnt[q.bookCid]=0;order.push(q.bookCid);}cnt[q.bookCid]++;});
  if(_chQSel!=='all'&&_chQSel!=='fav'&&!cnt[_chQSel])_chQSel='all';
  const favN=qs.filter(q=>q.fav).length;
  const cov=b=>b&&b.poster?`<img src="${safeUrl(b.poster)}" alt="">`:'<i></i>';
  const shelf=`<div class="chq-shelf">
    <div class="chq-bk${_chQSel==='all'?' on':''}" onclick="chQuoteSel('all')"><div class="cv txt">전체</div><span>${qs.length}</span></div>
    <div class="chq-bk${_chQSel==='fav'?' on':''}" onclick="chQuoteSel('fav')"><div class="cv txt"><i class="ti ti-star" aria-hidden="true"></i></div><span>즐겨찾기 ${favN}</span></div>
    ${order.map(cid=>{const b=byCid[cid];return `<div class="chq-bk${_chQSel===cid?' on':''}" onclick="chQuoteSel('${cid}')" title="${escapeAttr(b?b.title:'')}"><div class="cv">${cov(b)}</div><span>${cnt[cid]}</span></div>`;}).join('')}
  </div>`;
  const list=qs.filter(q=>_chQSel==='all'||(_chQSel==='fav'?q.fav:q.bookCid===_chQSel));
  const tb=_chQuoteTargetBook();
  const add=`<div class="chq-add" onclick="chAddQuote()"><i class="ti ti-plus" aria-hidden="true"></i><span>문장 추가</span>${tb?`<em>${escapeHtml(tb.title)}</em>`:''}</div>`;
  const label=_chQSel==='all'?'최근 모은 순':_chQSel==='fav'?'즐겨찾기':escapeHtml((byCid[_chQSel]||{}).title||'');
  const cards=list.length?list.map(q=>{const b=byCid[q.bookCid];return `<div class="card chq-card">
      <div class="chq-mark">“</div><div class="chq-text" onclick="chEditQuote('${q.cid}')">${escapeHtml(q.text)}</div>
      ${q.comment?`<div class="chq-cm" onclick="chToggleCm('${q.cid}')">${escapeHtml(q.comment)}</div>`:''}
      ${_qcEditorHtml(q,`chCommitQuoteComment('${q.cid}')`).replaceAll('qc-editor-','chqc-editor-')}
      <div class="chq-foot">${b&&b.poster?`<img src="${safeUrl(b.poster)}" alt="">`:'<i class="ph"></i>'}<span>${escapeHtml(b?b.title:'')}</span>
        <i class="ti ti-star${q.fav?' on':''}" role="button" aria-label="즐겨찾기" onclick="chToggleFav('${q.cid}')"></i>
        <i class="ti ti-share-2" role="button" aria-label="공유 이미지" onclick="shareQuoteCard('${q.cid}')"></i>
        <i class="ti ${q.comment?'ti-message-circle-filled on':'ti-message-circle'}" role="button" aria-label="코멘트" onclick="chToggleCm('${q.cid}')"></i>
        <i class="ti ti-x" role="button" aria-label="삭제" onclick="chDelQuote('${q.cid}')"></i></div></div>`;}).join('')
    :`<div class="card wl-empty">${_chQSel==='fav'?'별을 눌러 아끼는 문장을 모아 보세요':'아직 모은 문장이 없어요'}</div>`;
  el.innerHTML=add+shelf+`<div class="slabel">${label}<em>${list.length}개</em></div>`+cards;
}
function chToggleFav(cid){const q=getQuotes().find(x=>x.cid===cid);if(!q)return;upsertQuoteLocal({...q,fav:!q.fav});renderChQuotes();}
// 문장 탭 코멘트 칸 — chqc-<cid> id로 문장별 편집칸을 찾음
function chToggleCm(cid){
  const el=document.getElementById('chqc-editor-'+cid);if(!el)return;
  const open=el.style.display==='block';
  document.querySelectorAll('#ch-p-quote .qc-editor').forEach(e=>e.style.display='none');
  el.style.display=open?'none':'block';
  if(!open){const t=el.querySelector('textarea');if(t)setTimeout(()=>t.focus(),50);}
}
function chCommitQuoteComment(cid){
  const ed=document.getElementById('chqc-editor-'+cid),inp=ed&&ed.querySelector('textarea');if(!inp)return;
  saveQuoteComment(cid,inp.value.trim());renderChQuotes();
}
// 문장 글 고치기 — 누르면 그 자리에서 고치는 칸으로, 바깥을 누르거나 엔터로 저장(줄바꿈은 시프트+엔터)
function chEditQuote(cid){
  const q=getQuotes().find(x=>x.cid===cid);if(!q)return;
  const div=document.querySelector(`#ch-p-quote .chq-text[onclick="chEditQuote('${cid}')"]`);if(!div)return;
  const inp=document.createElement('textarea');
  inp.className='chq-edit';inp.value=q.text;div.replaceWith(inp);_autoGrowMemo(inp);inp.focus();
  let done=false;
  const commit=()=>{if(done)return;done=true;const v=inp.value.trim(),cur=getQuotes().find(x=>x.cid===cid);if(cur&&v&&v!==cur.text)upsertQuoteLocal({...cur,text:v});renderChQuotes();};
  inp.addEventListener('input',()=>_autoGrowMemo(inp));
  inp.addEventListener('blur',commit);
  inp.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();inp.blur();}else if(e.key==='Escape'){done=true;renderChQuotes();}});
}
// 문장 지우기 — 바로 지우고 되돌리기 토스트(같은 cid로 다시 만들어 서버에도 다시 올라감)
function chDelQuote(cid){
  const q=getQuotes().find(x=>x.cid===cid);if(!q)return;
  deleteQuoteLocal(cid);renderChQuotes();
  showUndoAction('문장을 지웠어요',()=>{
    S.set('quote_delpending_list',(S.get('quote_delpending_list')||[]).filter(c=>c!==cid));
    upsertQuoteLocal(q);renderChQuotes();
  });
}
// 이번 달 배너 — 감상 시간은 content_daily_log(지난달 1일~오늘) 한 번 받아 분류별로 합산, 끝낸 것·문장 수는 기기에 있는 데이터로
async function _chRenderMonthStat(){
  const el=document.getElementById('ch-mstat');if(!el)return;
  const now=new Date(),mk=monthKey(now),pmk=monthKey(new Date(now.getFullYear(),now.getMonth()-1,1));
  document.getElementById('ch-mstat-mon').textContent=`${now.getMonth()+1}월`;
  const fin=getContentsWithCarry(mk).filter(c=>isFinishedStatus(c.status)&&(c.endDate||'').slice(0,7)===mk);
  const UNIT={drama:'편',movie:'편',book:'권',music:'곡'},LB={drama:'드라마',movie:'영화',book:'책',music:'음악'};
  const finTxt=['drama','movie','book','music'].map(k=>{const n=fin.filter(c=>c.cat===k).length;return n?`${LB[k]} ${n}${UNIT[k]}`:'';}).filter(Boolean).join(' · ')||'—';
  const qN=getQuotes().filter(q=>q.created&&monthKey(new Date(q.created))===mk).length;
  if(!el.innerHTML.trim())el.innerHTML='<div class="rd-quote-empty">불러오는 중…</div>';
  const rows=navigator.onLine?await supaFetch(`content_daily_log?date_key=gte.${pmk}-01&date_key=lte.${dateKey(now)}&select=date_key,content_cid,seconds`):null;
  const sec={drama:0,book:0,movie:0},days=new Set();let prev=0;
  (rows||[]).forEach(r=>{
    const s=r.seconds||0;if(!s)return;
    if(r.date_key.slice(0,7)!==mk){prev+=s;return;}
    const f=_findContentByCidNearMk(r.content_cid,mk),cat=f?f.list[f.idx].cat:null;
    if(sec[cat]!=null){sec[cat]+=s;days.add(r.date_key);}
  });
  const tot=sec.drama+sec.book+sec.movie,h=v=>(v/3600).toFixed(1),max=Math.max(sec.drama,sec.book,sec.movie,1);
  const row=(k,c)=>{const d=(rows||[]).filter(r=>r.date_key.slice(0,7)===mk&&r.seconds).filter(r=>{const f=_findContentByCidNearMk(r.content_cid,mk);return f&&f.list[f.idx].cat===k;});
    const dn=new Set(d.map(r=>r.date_key)).size;
    return `<div class="chm-row"><span class="l" style="color:var(--pal-${c}-text)">${LB[k]}</span><span class="bar"><b style="width:${sec[k]?Math.max(4,sec[k]/max*100):0}%;background:rgba(var(--pal-${c}-rgb),0.95)"></b></span><span class="v">${sec[k]?`${h(sec[k])}h · ${dn}일`:'—'}</span></div>`;};
  el.innerHTML=`<div class="chm-top"><div class="chm-big">${rows?h(tot):'–'}<small>시간</small></div><div class="chm-sub">${rows?`지난달 ${h(prev)}시간 · 감상한 날 ${days.size}일`:'오프라인이라 시간을 불러오지 못했어요'}</div></div>
    <div class="chm-rows">${row('drama','pink')}${row('book','yellow')}${row('movie','sky')}</div>
    <div class="chm-cells"><span>하루 평균<b>${days.size?(tot/3600/days.size).toFixed(1)+'시간':'—'}</b></span><span>끝낸 것<b>${escapeHtml(finTxt)}</b></span><span>모은 문장<b>${qN}개</b></span></div>`;
}
// 오늘의 문장 — 모은 문장 중 하나를 무작위로(새로고침 아이콘으로 다른 문장)
let _chRqCid=null;
function _chRenderRandQuote(next){
  const el=document.getElementById('ch-rquote');if(!el)return;
  const qs=getQuotes().filter(q=>q.text);
  document.getElementById('ch-rq-count').textContent=qs.length?`${qs.length}개 중`:'';
  if(!qs.length){el.innerHTML='<div class="rd-quote-empty">아직 모은 문장이 없어요</div>';return;}
  let q=qs.find(x=>x.cid===_chRqCid);
  if(next||!q){const pool=qs.length>1?qs.filter(x=>x.cid!==_chRqCid):qs;q=pool[Math.floor(Math.random()*pool.length)];_chRqCid=q.cid;}
  const b=getBooks().find(x=>x.cid===q.bookCid);
  el.innerHTML=`<div class="chq-mark">“</div><div class="chq-text">${escapeHtml(q.text)}</div>
    <div class="chq-foot">${b&&b.poster?`<img src="${safeUrl(b.poster)}" alt="">`:'<i class="ph"></i>'}<span>${escapeHtml(b?b.title:'')}</span><i class="ti ti-refresh" role="button" aria-label="다른 문장" onclick="_chRenderRandQuote(true)"></i></div>`;
}

// ══════════════════════════════════════════════════════════
// ██ 웰니스 허브 — 이번 주 · 식단 · 식재료 · 신체 ██
// ══════════════════════════════════════════════════════════
// 표: body_records(측정, 날짜당 1행) · pantry_items(식재료·장보기, cid당 1행) · meal_entries.alcohol(끼니 음주)
// 몸 탭 목표선: ai_cache 'body_goal' — {label,fat_pct,muscle,weight_lo,weight_hi,waist(인치)} (인바디가 갱신될 때 Claude가 고쳐 씀)
// 식재료 status: stock=재고, out=소진(제자리에 흐리게 남음), buy=장보기 목록. 장보기에서 체크하면 다시 stock, 장보기에서 빼면 완전 삭제.
function _wlOnDown(n){
  const ov=document.getElementById('wellness-ov');
  // 입력 중인 칸이 있으면 다시 그리지 않음(적던 값이 지워지지 않게)
  if(ov.classList.contains('on')&&(_wlTab==='week'||_wlTab===n)&&!_wlDrag&&!(document.activeElement&&ov.contains(document.activeElement)&&document.activeElement.tagName==='INPUT'))wlRender();
}
let _wlGoal=null;
async function _wlLoadGoal(){
  // 목표는 인바디 갱신 때마다 바뀌므로 열 때마다 서버에서 새로 받고, 못 받으면 기기 사본(body_goal)을 씀
  const raw=await aiCacheGet('body_goal');
  if(!raw)return;
  try{_wlGoal=JSON.parse(raw);S.set('body_goal',_wlGoal);}catch(e){return;}
  if(_wlTab==='body'&&document.getElementById('wellness-ov').classList.contains('on'))renderWlChart();
}

// ── 열기 / 탭 ──
const WL_TABS=['week','meal','pantry','workout','body'];
let _wlTab='week';
function openWellness(tab){
  closeTopMenu();
  document.getElementById('wellness-ov').classList.add('on');
  _wlFormDk=null;
  wlTab(tab||'week');
  syncRowsDown('body');syncRowsDown('pantry');syncRowsDown('wnote');if(typeof _woRows!=='undefined')_woRows=null;_wlLoadGoal();_wlSync7();_bodyFbLoad();
}
// 이번 주 탭의 '최근 7일 표'·내일 메뉴용 — 그 기간의 수면·식사·리듬을 한 번에 묶어 받아 기기마다 같은 표가 나오게
// (예전엔 기기에 남아 있는 사본으로만 그려서 PC·폰 표가 서로 달랐음). 업로드 대기 중인 날짜는 덮지 않음.
async function _wlSync7(){
  if(!navigator.onLine)return;
  const dks=_wl7Days(),t=new Date(),tm=dateKey(new Date(t.getFullYear(),t.getMonth(),t.getDate()+1));
  await Promise.all([syncSleepDownMany(dks),syncMealsDownMany([...dks,tm]),syncRhythmBlocksDownMany(dks)]);
  if(document.getElementById('wellness-ov').classList.contains('on'))_wlOnDown(_wlTab);
}
// 고정 위치 칩 팝업은 화면을 굴리면 닫음
document.getElementById('wellness-ov').addEventListener('scroll',()=>{if(document.getElementById('meal-flag-pop'))closeMealFlagPop();},{passive:true});
function closeWellness(){
  _wlLeaveMeal();
  document.getElementById('wellness-ov').classList.remove('on');
}
function _wlLeaveMeal(){flushWeekMealInputs();closeMealFlagPop();cancelLibPlacing();}
function wlTab(t){
  if(_wlTab==='meal'&&t!=='meal')_wlLeaveMeal();
  _wlTab=t;
  document.querySelectorAll('#wl-tabs .wl-tab').forEach(e=>e.classList.toggle('on',e.dataset.t===t));
  WL_TABS.forEach(k=>{document.getElementById('wl-p-'+k).style.display=k===t?'':'none';});
  document.getElementById('wellness-ov').scrollTop=0;
  wlRender(t);
  if(t==='meal')_wlScrollToToday();
}
function wlRender(t){
  t=t||_wlTab;
  if(t==='week')renderWlWeek();
  else if(t==='meal'){wlMealView(_wlMealV);renderWeekMealPlan();_wlFitMealScroll();}
  else if(t==='pantry')renderWlPantry();
  else if(t==='workout')loadWorkoutJs().then(()=>renderWlWorkout()).catch(e=>logAppErr('workout.js',e));
  else renderWlBody();
}
// 주간 메뉴판은 카드 안에서 따로 굴러감 — 열 때 오늘 칸이 맨 위에 오게
function _wlScrollToToday(){
  const sc=document.getElementById('week-meal-scroll'),el=document.getElementById('wm-block-'+dateKey(new Date()));
  if(!el||!sc)return;
  setTimeout(()=>{sc.scrollTop+=el.getBoundingClientRect().top-sc.getBoundingClientRect().top;},30);
}
// 주간 메뉴판 높이 — 사흘(월~수) 칸이 한 번에 보이게
function _wlFitMealScroll(){
  const sc=document.getElementById('week-meal-scroll'),b=sc&&sc.querySelectorAll('.week-meal-day');
  if(b&&b.length>3&&sc.offsetParent)sc.style.maxHeight=(b[3].offsetTop-b[0].offsetTop)+'px';
}
let _wlMealV='plan';
function wlMealView(v){
  _wlMealV=v;
  closeMealFlagPop();
  document.querySelectorAll('#wl-meal-seg span').forEach(e=>e.classList.toggle('on',e.dataset.v===v));
  document.getElementById('wl-meal-plan').style.display=v==='plan'?'':'none';
  const lib=document.getElementById('meal-library-panel');
  if(v==='lib'&&lib.style.display==='none'){renderMealLibrary();syncRowsDown('menulib');}
  lib.style.display=v==='lib'?'':'none';
}

// ── 공용 ──


function _wlWeekDks(offset){
  const mon=mondayOf(new Date());mon.setDate(mon.getDate()+offset*7);
  return Array.from({length:7},(_,i)=>dateKey(new Date(mon.getFullYear(),mon.getMonth(),mon.getDate()+i)));
}
function _wlNum(v){return v==null||v===''||isNaN(+v)?null:+v;}
function _wlFmt(v,k){v=_wlNum(v);if(v==null)return '–';return k==='waist'&&Number.isInteger(v)?String(v):v.toFixed(1);}
// 체지방량 = 체중 × 체지방률 — 입력 칸에서 체중·체지방률이 바뀌면 체지방량 칸을 다시 채움(직접 고쳐 쓸 수도 있음)
function _wlAutoFatKg(){
  const v=k=>+((document.getElementById('wl-f-'+k)||{}).value||'').trim().replace(',','.');
  const w=v('weight'),p=v('fat_pct'),el=document.getElementById('wl-f-fat_kg');
  if(el&&w>0&&p>0)el.value=(Math.round(w*p/10)/10).toFixed(1);
}
function _wlDiff(a,b){a=_wlNum(a);b=_wlNum(b);if(a==null||b==null)return null;return Math.round((a-b)*10)/10;}
function _wlSigned(d){return d==null?'':(d>0?'+':d<0?'−':'±')+Math.abs(d);}
function _wlBodyAsc(){return rowGet('body').slice().sort((a,b)=>a.date_key<b.date_key?-1:1);}
// 체지방률·골격근 변화 한 줄 — 0.1 미만 변화는 생략
function _wlChangeText(cur,prev){
  if(!prev)return '';
  const parts=[],f=_wlDiff(cur.fat_pct,prev.fat_pct),m=_wlDiff(cur.muscle,prev.muscle);
  if(f)parts.push('체지방 '+_wlSigned(f));
  if(m)parts.push('근육 '+_wlSigned(m));
  return parts.join(' · ');
}

// ── 이번 주 ──
function _wlMealTags(m,k){
  return (m[k+'_shoot']?'<span class="wl-tg sh"><i class="ti ti-camera"></i></span>':'')+(m[k+'_out']?'<span class="wl-tg out"><i class="ti ti-tools-kitchen-2"></i></span>':'')+(m[k+'_al']?'<span class="wl-tg al"><i class="ti ti-glass-full"></i></span>':'');
}
function _wlRemindHtml(compact){
  const recs=_wlBodyAsc(),wk=_wlWeekDks(0),td=dateKey(new Date());
  const cur=recs.filter(r=>wk.includes(r.date_key)).pop();
  if(cur){
    if(compact)return '';
    const i=recs.indexOf(cur),txt=_wlChangeText(cur,recs[i-1]);
    return `<div class="wl-remind done" onclick="wlTab('body')"><div class="ic"><i class="ti ti-scale"></i></div><div><b>${txt||`${_wlFmt(cur.weight)}kg`}</b><small>${fmtMd(cur.date_key)} 측정</small></div><span class="go">신체 탭</span></div>`;
  }
  // 측정 전 안내는 월요일 정오 전까지만 — 그 뒤로는 기록이 없어도 조용히 사라짐
  const now=new Date();if(now.getDay()!==1||now.getHours()>=12)return '';
  const last=recs.filter(r=>r.date_key<td).pop();
  const days=last?Math.round((parseDk(td)-parseDk(last.date_key))/864e5):null;
  const sub=last?`지난 측정 ${fmtMd(last.date_key)} · ${days}일 전`:'';
  const act=compact?"openWellness('body')":"wlTab('body')";
  return `<div class="wl-remind" onclick="${act}"><div class="ic"><i class="ti ti-scale"></i></div><div><b>월요일, 측정하는 날이에요</b>${sub?`<small>${sub}</small>`:''}</div><span class="go">기록</span></div>`;
}
// 홈 아침 — 월요일에 이번 주 측정이 없으면 한 줄
function makeWellnessRemind(){
  const html=_wlRemindHtml(true);
  if(!html)return null;
  const d=document.createElement('div');d.innerHTML=html;return d.firstElementChild;
}
// 이번 주 탭 — 오늘·내일 메뉴(내일은 채워져 있으면 접어 두는 한 줄) · 측정 안내 · 최근 7일 표 · 먼저 먹을 재료와 장보기
let _wlTmrOpen=false;
function wlTmrToggle(){_wlTmrOpen=!_wlTmrOpen;renderWlWeek();}
// 메뉴가 적힌 끼니만 보여줌(빈 끼니 줄은 아예 안 띄움). 하나도 없으면 한 줄 안내
function _wlMenuRows(m){
  const ks=MEAL_KEYS.filter(k=>m[k]);
  if(!ks.length)return '<div class="wl-ml"><em></em><span class="empty">아직 적힌 메뉴가 없어요</span></div>';
  return ks.map(k=>`<div class="wl-ml"><em>${MEAL_LABELS[k]}</em><span>${escapeHtml(m[k])}${m[k+'_time']?`<span class="wl-t">${m[k+'_time']}</span>`:''}${_wlMealTags(m,k)}</span></div>`).join('');
}
function _wl7Days(){
  const t=new Date();
  return Array.from({length:7},(_,i)=>dateKey(new Date(t.getFullYear(),t.getMonth(),t.getDate()-6+i)));
}
// 한눈에 탭(옛 '이번 주' 탭) '최근 7일 ↔ 이번 달' 전환(2026-12-28) — 이번 달은 월~일 달력 칸에 수면 시간과 운동·외식·음주·간식 점, 아래 누계.
let _wlRange='7';
function wlSetRange(r){_wlRange=r;renderWlWeek();if(r==='m')_wlSyncMonth();}
// 이번 달 보기 — 최근 7일 밖의 날짜도 기기마다 같게 보이도록 달 전체를 받아 온 뒤 다시 그림(업로드 대기 중인 날짜는 덮지 않음)
let _wlMonthSynced='';
async function _wlSyncMonth(){
  const t=new Date(),mk=dateKey(t).slice(0,7);
  if(!navigator.onLine||_wlMonthSynced===mk+':'+dateKey(t))return;
  const dks=Array.from({length:t.getDate()},(_,i)=>dateKey(new Date(t.getFullYear(),t.getMonth(),i+1)));
  try{await Promise.all([syncSleepDownMany(dks),syncMealsDownMany(dks),syncRhythmBlocksDownMany(dks)]);_wlMonthSynced=mk+':'+dateKey(t);}catch(e){}
  if(_wlRange==='m'&&document.getElementById('wellness-ov').classList.contains('on')&&_wlTab==='week')renderWlWeek();
}
function _wlMonthCard(t){
  const y=t.getFullYear(),mo=t.getMonth(),td=dateKey(t),last=new Date(y,mo+1,0).getDate();
  const all=Array.from({length:last},(_,i)=>dateKey(new Date(y,mo,i+1))),past=all.filter(dk=>dk<=td);
  const lead=(new Date(y,mo,1).getDay()+6)%7; // 월요일 시작
  const cell=dk=>{
    const d=parseDk(dk).getDate();
    if(dk>td)return `<span class="mc fut"><em>${d}</em></span>`;
    const s=getSleep(dk),h=s&&s.sleep&&s.wake?Math.round(sleepDurMin(s)/6)/10:null;
    const ex=getRhythmBlocks(dk).some(b=>b.cat==='exercise'&&b.end),out=mealFlagCount(dk,'out')>0,al=mealFlagCount(dk,'al')>0,sn=!!getMeals(dk).snack;
    return `<span class="mc${dk===td?' on':''}"><em>${d}</em><b class="${h==null?'none':h>=7?'full':''}">${h==null?'–':h}</b><span class="mds">${ex?'<i class="ex"></i>':''}${out?'<i class="out"></i>':''}${al?'<i class="al"></i>':''}${sn?'<i class="sn"></i>':''}</span></span>`;
  };
  const head='월화수목금토일'.split('').map(x=>`<span class="mh">${x}</span>`).join('');
  const cal=`<div class="wl-mcal">${head}${'<span></span>'.repeat(lead)}${all.map(cell).join('')}</div>`;
  const st=sleepStatsOf(past);
  const exD=past.filter(dk=>getRhythmBlocks(dk).some(b=>b.cat==='exercise'&&b.end)).length;
  const outN=past.reduce((n,dk)=>n+mealFlagCount(dk,'out'),0),alD=past.filter(dk=>mealFlagCount(dk,'al')>0).length,snD=past.filter(dk=>getMeals(dk).snack).length;
  const lg=`<div class="wl-mlg"><span><i class="ex"></i>운동</span><span><i class="out"></i>외식</span><span><i class="al"></i>음주</span><span><i class="sn"></i>간식</span><span class="r">숫자 = 잔 시간</span></div>`;
  const tot=(v,u,l)=>`<div><div class="v">${v}${u?`<small>${u}</small>`:''}</div><div class="l">${l}</div></div>`;
  const tots=`<div class="wl-7tot">${tot(st?Math.round(st.durMin/6)/10:'–',st?'h':'','평균 수면')}${tot(st?st.sleepStr:'–','','평균 취침')}${tot(exD,'일','운동한 날')}${tot(outN,'회','외식')}${tot(alD,'일','음주')}${tot(snD,'일','간식')}</div>`;
  return cal+lg+tots;
}
function renderWlWeek(){
  const el=document.getElementById('wl-p-week');if(!el)return;
  const t=new Date(),td=dateKey(t),tm=dateKey(new Date(t.getFullYear(),t.getMonth(),t.getDate()+1));
  const m=getMeals(td),mt=getMeals(tm),filled=MEAL_KEYS.filter(k=>mt[k]);
  const tmr=filled.length
    ?`<div class="wl-tmr" onclick="wlTmrToggle()"><em>내일</em><span class="sum">${_wlTmrOpen?'':filled.map(k=>escapeHtml(mt[k])).join(' · ')}</span><i class="ti ti-chevron-${_wlTmrOpen?'up':'down'}"></i></div>${_wlTmrOpen?`<div class="wl-tmr-rows">${_wlMenuRows(mt)}</div>`:''}`
    :`<div class="wl-tmr"><em>내일</em><span class="sum empty">아직 비어 있어요</span><span class="wl-go" onclick="wlTab('meal');wlMealView('plan')">메뉴판<i class="ti ti-arrow-right"></i></span></div>`;
  // 최근 7일 — 날짜별 수면 막대·운동·외식·음주·간식, 아래 합계
  const dks=_wl7Days(),DOW='일월화수목금토';
  const sl=dks.map(dk=>{const s=getSleep(dk);return s&&s.sleep&&s.wake?Math.round(sleepDurMin(s)/6)/10:null;});
  const ex=dks.map(dk=>getRhythmBlocks(dk).some(b=>b.cat==='exercise'&&b.end)),exN=dks.reduce((n,dk)=>n+getRhythmBlocks(dk).filter(b=>b.cat==='exercise'&&b.end).length,0);
  const out=dks.map(dk=>mealFlagCount(dk,'out')),al=dks.map(dk=>mealFlagCount(dk,'al')>0),sn=dks.map(dk=>!!getMeals(dk).snack);
  const st=sleepStatsOf(dks);
  const hdr=`<span></span>`+dks.map(dk=>{const d=parseDk(dk);return `<span class="d${dk===td?' on':''}">${DOW[d.getDay()]}<small>${d.getDate()}</small></span>`;}).join('');
  const bars=`<span class="lb s"><i class="ti ti-moon"></i>수면</span>`+sl.map(h=>`<span class="bar">${h==null?'<i class="dot"></i>':`<b style="height:${Math.min(30,Math.round(h/8*30))}px" class="${h>=7?'full':''}"></b><small>${h}</small>`}</span>`).join('');
  const row=(cls,ic,lab,vals)=>`<span class="lb ${cls}"><i class="ti ${ic}"></i>${lab}</span>`+vals.map(v=>`<span class="c">${v?`<i class="mk ${cls} ti ${ic}"></i>`:'<i class="dot"></i>'}</span>`).join('');
  const grid=`<div class="wl-7d">${hdr}</div><div class="wl-7d r bars">${bars}</div>`+[['ex','ti-barbell','운동',ex],['out','ti-tools-kitchen-2','외식',out],['al','ti-glass-full','음주',al],['sn','ti-cookie','간식',sn]].map(([c,i,l,v])=>`<div class="wl-7d r">${row(c,i,l,v)}</div>`).join('');
  const tot=(v,u,l)=>`<div><div class="v">${v}${u?`<small>${u}</small>`:''}</div><div class="l">${l}</div></div>`;
  const tots=`<div class="wl-7tot">${tot(st?Math.round(st.durMin/6)/10:'–',st?'h':'','평균 수면')}${tot(st?st.sleepStr:'–','','평균 취침')}${tot(exN,'회','운동')}${tot(out.reduce((a,b)=>a+b,0),'회','외식')}${tot(al.filter(Boolean).length,'일','음주')}</div>`;
  // 먼저 먹을 재료(칸 색 칩) + 장보기 한 줄
  const pan=rowGet('pantry'),prio=_wlPanSorted(pan.filter(x=>x.status==='stock'&&x.prio)),buys=pan.filter(x=>x.status==='buy');
  const chips=prio.length?`<div class="wl-pchips">${prio.map(x=>`<span class="wl-pchip wl-z-${x.zone}" onclick="wlTab('pantry')"><i class="ti ti-flame"></i>${escapeHtml(x.name)}${x.qty?`<small>${escapeHtml(x.qty)}</small>`:''}</span>`).join('')}</div>`:'<div class="wl-pnone">불꽃 표시한 재료가 없어요</div>';
  const buy=`<div class="wl-buyln" onclick="wlTab('pantry');wlPantryView('buy')"><i class="ti ti-shopping-cart"></i><span>${buys.length?buys.map(x=>escapeHtml(x.name)).join(' · '):'장보기 목록이 비어 있어요'}</span>${buys.length?`<em>${buys.length}</em>`:''}<i class="ti ti-chevron-right"></i></div>`;
  el.innerHTML=`<div class="slabel">오늘 · 내일 메뉴</div>
    <div class="card wl-menu">${_wlMenuRows(m)}${tmr}</div>
    ${_woTodayRows(td)}
    ${_wlRemindHtml(false)}
    <div class="slabel wl-rng"><span class="${_wlRange==='m'?'':'on'}" onclick="wlSetRange('7')">최근 7일</span><span class="${_wlRange==='m'?'on':''}" onclick="wlSetRange('m')">이번 달</span><em>${_wlRange==='m'?`${t.getMonth()+1}월 1일 – 오늘`:`${fmtMd(dks[0])} – ${fmtMd(td)}`}</em></div>
    <div class="card wl-7card">${_wlRange==='m'?_wlMonthCard(t):grid+tots}</div>
    <div class="slabel">먼저 먹을 재료<em>재고 ${pan.filter(x=>x.status==='stock').length}</em></div>
    <div class="card wl-menu">${chips}${buy}</div>`;
}


// ══════════════════════════════════════════════════════════
// ██ 운동(웰니스) — 2026-12-22 운동 기록장 아티팩트를 옮겨 옴 ██
// 운동 여부·시간은 리듬의 운동(exercise) 막대, 강도·한 줄 메모는 workout_notes(막대 cid 하나당 한 줄, ROW_STORES.wnote).
// 여기엔 앱 어디서나 쓰는 것만(종류·실제 운동 시간·강도/메모 창·이번 주 탭 오늘 줄) 두고,
// 운동 탭 화면(통계·4주 달력·메모 목록)은 workout.js에 따로 — 운동 탭을 열 때만 불러옴(앱 시작 부담 없게).
const WO_TYPES={barre:{name:'바레',pal:'pink',travel:20},gym:{name:'헬스',pal:'sky',travel:20},run:{name:'러닝',pal:'mint',travel:10},home:{name:'홈트',pal:'yellow',travel:0},etc:{name:'기타',pal:'warmgray',travel:0}};
const WO_SHOWER=30; // 샤워한 날 뺄 분 — 켤 때 이 값을 기록(workout_notes.shower)에 저장하므로 나중에 바꿔도 지난 기록은 그대로
const WO_ORDER=['barre','gym','run','home','etc'];
function woTypeOf(text){
  const t=(text||'').trim();
  if(/바레/.test(t))return 'barre';
  if(/헬스/.test(t))return 'gym';
  if(/러닝|달리기|조깅/.test(t))return 'run';
  if(/홈트/.test(t))return 'home';
  return 'etc';
}
// 이이코토엔 집 출발~귀가로 적으니 이동 시간을 뺌(바레·헬스 왕복 20분, 러닝 10분). 30분 안으로 이어진 운동은 한 묶음 —
// 묶음 맨 앞 운동에서 편도, 맨 뒤 운동에서 편도만 뺌. 샤워를 켠 운동은 저장된 분만큼 더 뺌. blocks: 같은 날 운동 막대들({cid,start,end,text}), 반환 {cid: 분}
function woNetMinutes(blocks){
  const list=blocks.filter(b=>b.start&&b.end).slice().sort((a,b)=>toMin(a.start)-toMin(b.start));
  const out={},shw={};
  rowGet('wnote').forEach(n=>{if(n.shower)shw[n.block_cid]=n.shower;});
  for(let i=0;i<list.length;i++){
    const b=list[i],prev=list[i-1],next=list[i+1];
    const joinPrev=prev&&toMin(b.start)-toMin(prev.end)<=30,joinNext=next&&toMin(next.start)-toMin(b.end)<=30;
    const half=WO_TYPES[woTypeOf(b.text)].travel/2;
    const dur=_rhythmDurationMin(b.start,b.end);
    out[b.cid]=Math.max(1,dur-(joinPrev?0:half)-(joinNext?0:half)-(shw[b.cid]||0));
  }
  return out;
}
function woDot(type,size){return `<i class="wo-dot" style="background:rgba(var(--pal-${WO_TYPES[type].pal}-rgb),0.95);${size?`width:${size}px;height:${size}px;`:''}"></i>`;}
function woIntDots(n){
  if(!n)return '';
  return `<span class="wo-int-dots">${[1,2,3,4,5].map(i=>`<i class="${i<=n?'on':''}"></i>`).join('')}</span>`;
}
// 이번 주 탭 '오늘' — 오늘 끝낸 운동마다 한 줄(누르면 강도·메모 창)
function _woTodayRows(dk){
  const bl=getRhythmBlocks(dk).filter(b=>b.cat==='exercise'&&b.end&&b.cid);
  if(!bl.length)return '';
  const mins=woNetMinutes(bl);
  return `<div class="card wo-today">${bl.map(b=>{
    const t=woTypeOf(b.text),n=rowFind('wnote',b.cid)||{};
    return `<div class="wo-trow" onclick="openWorkoutNote('${b.cid}','${dk}')">${woDot(t,9)}<div class="tx"><div class="t">오늘 ${WO_TYPES[t].name}<small>· ${mins[b.cid]}분</small></div><div class="m${n.note?'':' empty'}">${n.note?escapeHtml(n.note):'한 줄 메모 남기기…'}</div></div>${n.intensity?`<div class="iv"><small>강도</small>${woIntDots(n.intensity)}</div>`:''}</div>`;
  }).join('')}</div>`;
}
// 강도·메모 창 — 리듬에서 운동을 끝낼 때, 이번 주 탭 오늘 줄·운동 탭 메모 줄을 누를 때
let _woNoteCid=null,_woNoteInt=0,_woNoteShw=0,_woNoteBase=null; // Shw: 샤워로 뺄 분(0=안 함), Base: 샤워를 빼기 전 분
function openWorkoutNote(cid,dk){
  const b=(getRhythmBlocks(dk)||[]).find(x=>x.cid===cid)||(window._woBlockCache&&window._woBlockCache[cid]);
  if(!b)return;
  _woNoteCid=cid;
  const n=rowFind('wnote',cid)||{};
  _woNoteInt=n.intensity||0;_woNoteShw=n.shower||0;
  const t=woTypeOf(b.text),same=(getRhythmBlocks(dk)||[]).filter(x=>x.cat==='exercise');
  const mins=b.end?(b.min||woNetMinutes(same.length?same:[b])[cid]||_rhythmDurationMin(b.start,b.end)):null;
  _woNoteBase=mins?mins+_woNoteShw:null;
  document.getElementById('wo-note-ttl').innerHTML=`${woDot(t,9)}${dk===dateKey(new Date())&&b.end?`${WO_TYPES[t].name} 끝!`:`${fmtMdDow(dk)} ${WO_TYPES[t].name}`}<small>${b.start}${b.end?'–'+b.end:''}${mins?` · <span id="wo-note-min"></span>`:''}</small>`;
  document.getElementById('wo-note-inp').value=n.note||'';
  _woPaintInt();_woPaintShw();
  openModal('wo-note-modal');
}
function woPickInt(i){_woNoteInt=_woNoteInt===i?0:i;_woPaintInt();}
function _woPaintInt(){document.querySelectorAll('#wo-int-row span').forEach(e=>e.classList.toggle('on',+e.dataset.i===_woNoteInt));}
// 물방울 — 샤워한 날만 켜면 그만큼 운동 시간에서 빠짐
function woToggleShower(){_woNoteShw=_woNoteShw?0:WO_SHOWER;_woPaintShw();}
function _woPaintShw(){
  const e=document.getElementById('wo-shw'),m=document.getElementById('wo-note-min');
  e.classList.toggle('on',!!_woNoteShw);e.setAttribute('aria-pressed',!!_woNoteShw);
  if(m)m.textContent=Math.max(1,_woNoteBase-_woNoteShw)+'분';
}
function confirmWorkoutNote(){
  if(!_woNoteCid)return;
  const note=(document.getElementById('wo-note-inp').value||'').trim();
  const patch={intensity:_woNoteInt||null,note:note||null},old=(rowFind('wnote',_woNoteCid)||{}).shower||0;
  if(old!==_woNoteShw)patch.shower=_woNoteShw||null; // 바꿨을 때만 올림(다른 기기에서 켠 값을 덮지 않게)
  rowPut('wnote',_woNoteCid,patch);
  closeModal('wo-note-modal');
  showToast('운동 기록을 남겼어요');
  if(document.getElementById('wellness-ov').classList.contains('on'))wlRender();
}
let _woJsP=null;
function loadWorkoutJs(){
  if(typeof renderWlWorkout==='function')return Promise.resolve();
  if(_woJsP)return _woJsP;
  const v=(document.querySelector('script[src*="app.js"]')?.getAttribute('src')||'').split('v=')[1]||'';
  _woJsP=new Promise((ok,no)=>{const sc=document.createElement('script');sc.src='workout.js?v='+v;sc.onload=()=>ok();sc.onerror=()=>{_woJsP=null;no(new Error('workout.js 불러오기 실패'));};document.head.appendChild(sc);});
  return _woJsP;
}
// ── 신체 탭 종합 피드백(ai_cache body_feedback) — 한 달에 두 번만 새로 씀: 그 달 첫 기록, 15일 이후 첫 기록 ──
let _bodyFb=null;
async function _bodyFbLoad(){
  const raw=await aiCacheGet('body_feedback');
  if(raw){try{_bodyFb=JSON.parse(raw);S.set('body_feedback',_bodyFb);}catch(e){}}
  else _bodyFb=S.get('body_feedback')||null;
  if(_wlTab==='body')renderBodyFb();
}
function _bodyFbSlot(dk){const d=parseDk(dk);return monthKey(d)+'-'+(d.getDate()>=15?'b':'a');}
function renderBodyFb(){
  const el=document.getElementById('body-fb');if(!el)return;
  const f=_bodyFb||S.get('body_feedback');
  if(!f){el.innerHTML='';return;}
  const paras=String(f.body||'').split(/\n\n+/);
  el.innerHTML=`<div class="card body-fb">
    <div class="hd"><span><i class="ti ti-sparkles"></i>종합 피드백</span><em>${f.at?fmtMd(f.at)+' 갱신 · ':''}월초·중순 첫 기록 때 새로 써요</em></div>
    ${f.headline?`<div class="hl">${escapeHtml(f.headline)}</div>`:''}
    <div class="bd${_bodyFbOpen?' open':''}" onclick="_bodyFbOpen=!_bodyFbOpen;renderBodyFb()">${paras.map(p=>`<p>${escapeHtml(p)}</p>`).join('')}${_bodyFbOpen?'':'<span class="more">…더 보기</span>'}</div>
    ${f.goalCheck?`<div class="badge${f.goalOk?'':' miss'}">${escapeHtml(f.goalCheck)}</div>`:''}
    ${f.targets&&f.targets.length?`<div class="tg"><div class="l">다음 체크포인트</div><div class="g">${f.targets.map(x=>`<span>${escapeHtml(x.label)} <b>${escapeHtml(x.v)}</b></span>`).join('')}</div></div>`:''}
  </div>`;
}
let _bodyFbOpen=false,_bodyFbBusy=false;
async function _bodyFbMaybe(dk){
  const today=dateKey(new Date());
  if(monthKey(parseDk(dk))!==monthKey(new Date())||dk>today)return; // 지난 달 기록을 고칠 땐 안 씀
  const slot=_bodyFbSlot(dk),cur=_bodyFb||S.get('body_feedback');
  if(cur&&cur.slot===slot)return; // 이 반달엔 이미 씀 — 여러 번 저장해도 한 번만
  if(_bodyFbBusy||!getClaudeKey()||!navigator.onLine)return;
  _bodyFbBusy=true;
  try{
    const recs=_wlBodyAsc().slice(-16).map(r=>({date:r.date_key,weight:r.weight,fat_pct:r.fat_pct,fat_kg:r.fat_kg,muscle:r.muscle,waist_in:r.waist,memo:r.memo||undefined}));
    const sys=`너는 체성분 기록을 읽고 짧은 종합 피드백을 쓰는 코치야. 한국어 존댓말(~요체), 담백하고 북돋우는 톤. 숫자는 기록에 있는 것만 쓰고 지어내지 마.
사용자 기준: 체중 목표 범위 47.5~48.5kg, 49kg은 넘기지 않음(경보선). 체중을 더 줄이기보다 골격근 유지·증가와 체지방률 감소가 핵심.
반드시 JSON 하나만 출력: {"headline":"한 문장 요약","body":"2문단(문단 사이 빈 줄), 각 2~3문장","goalOk":true|false,"goalCheck":"지난 피드백 체크포인트 대비 한 줄(달성/미달 · 핵심 수치)","targets":[{"label":"골격근량","v":"19.2↑"},{"label":"체지방률","v":"25.8↓"},{"label":"체지방량","v":"12.3 안팎"},{"label":"체중","v":"47.5~48.5"}]}`;
    const msg=`오늘: ${today}\n지난 피드백: ${JSON.stringify(cur?{at:cur.at,headline:cur.headline,targets:cur.targets}:null)}\n기록(오래된→최근): ${JSON.stringify(recs)}`;
    const txt=await callClaude(sys,[{role:'user',content:msg}],900);
    const m=txt&&txt.match(/\{[\s\S]*\}/);if(!m)return;
    const f=JSON.parse(m[0]);
    if(!f.headline||!f.body)return;
    Object.assign(f,{at:today,slot});
    _bodyFb=f;S.set('body_feedback',f);
    await aiCacheSet('body_feedback',JSON.stringify(f));
    if(_wlTab==='body')renderBodyFb();
    showToast('종합 피드백을 새로 썼어요');
  }catch(e){logAppErr('body feedback',e);}
  finally{_bodyFbBusy=false;}
}
// ── 식재료 ──
// 칸마다 2열 타일. 재고는 먼저 먹기(prio) → 직접 정한 순서(sort) → 등록순, 소진은 맨 뒤에 흐리게.
// 타일을 누르면 그 줄 아래에 동작 줄이 열림(수정을 누르면 같은 자리가 고치기 칸으로 바뀜). 칸 제목의 정렬 아이콘 → 그 칸만 순서 편집(끌어서 이동·불꽃으로 먼저 먹기·×로 삭제).
// 칸 색: 냉장 핑크·냉동 라벤더·상온 하늘(공용 팔레트) — .wl-z-<zone>가 --zr/--zb/--zt를 정하고 먼저 먹기·선택·버튼이 따라감.
const WL_ZONES=[['fridge','냉장','ti-fridge'],['freezer','냉동','ti-snowflake'],['room','상온','ti-box']];
let _wlPantryV='stock',_wlAddZone='fridge',_wlPanOut=null,_wlPanSel=null,_wlPanEdit=null,_wlPanOrd=null,_wlDrag=null;
function wlPantryView(v){_wlPantryV=v;_wlPanSel=_wlPanEdit=_wlPanOrd=null;renderWlPantry();}
function _wlPanSorted(list){
  const idx=new Map(list.map((x,i)=>[x.cid,i]));
  return [...list].sort((a,b)=>(b.prio?1:0)-(a.prio?1:0)||(a.sort??1e9)-(b.sort??1e9)||idx.get(a.cid)-idx.get(b.cid));
}
function wlPanSel(cid){
  if(_wlPanOrd)return;
  _wlPanEdit=_wlPanOut=null;_wlPanSel=_wlPanSel===cid?null:cid;renderWlPantry();
}
// 동작 줄·고치기 칸이 열려 있을 때 타일·동작 줄 바깥을 누르면 닫힘(다른 타일을 누르면 그쪽으로 옮겨감)
// iOS는 클릭 처리가 없는 빈 곳을 누르면 document까지 click이 오지 않아서, 웰니스 화면 자체에 붙임
// 순서 편집 중이면 편집 중인 칸 바깥(칸 제목 줄·다른 칸·빈 곳)을 누르면 편집이 끝남([완료]와 같음)
document.getElementById('wellness-ov').addEventListener('click',ev=>{
  if((!_wlPanSel&&!_wlPanOrd)||_wlDrag||!ev.target.isConnected)return;
  const p=document.getElementById('wl-p-pantry');
  if(!p||!p.offsetParent)return;
  if(_wlPanOrd){if(ev.target.closest('.wl-list.ord'))return;_wlPanOrd=null;}
  else{if(ev.target.closest('.wl-tile,.wl-pbar'))return;_wlPanSel=_wlPanEdit=null;}
  renderWlPantry();
});
function wlPanEdit(cid){_wlPanSel=cid;_wlPanEdit=cid;renderWlPantry();const n=document.getElementById('wl-pe-name');if(n)n.focus();}
function wlPanEditZone(z){document.querySelectorAll('#wl-pe-zones span').forEach(e=>e.classList.toggle('on',e.dataset.z===z));}
function wlPanEditSave(cid){
  const name=(document.getElementById('wl-pe-name').value||'').trim();if(!name){showToast('이름을 적어 주세요');return;}
  const z=document.querySelector('#wl-pe-zones span.on'),x=rowFind('pantry',cid),nz=z?z.dataset.z:'fridge';
  // 다른 칸으로 옮기면 그 칸의 순서는 새로 정함(맨 뒤)
  rowPut('pantry',cid,Object.assign({name,qty:(document.getElementById('wl-pe-qty').value||'').trim()||null,zone:nz},x&&x.zone!==nz?{sort:null}:{}));
  _wlPanEdit=_wlPanSel=_wlPanOut=null;renderWlPantry();
}
function wlPanEditDel(cid){
  const x=rowFind('pantry',cid);
  if(!x||!confirm(`'${x.name}'을(를) 목록에서 지울까요?`))return;
  _wlPanEdit=_wlPanSel=null;wlPantryAct(cid,'del');
}
function _wlPanEditRow(x){
  const q=v=>escapeAttr(v||'');
  return `<div class="wl-pbar wl-pe"><div class="wl-pe-r"><input class="wl-in" id="wl-pe-name" type="text" autocomplete="off" value="${q(x.name)}"><input class="wl-in wl-pe-qty" id="wl-pe-qty" type="text" autocomplete="off" placeholder="양" value="${q(x.qty)}"></div><div class="wl-pe-r"><div class="wl-zchips" id="wl-pe-zones">${WL_ZONES.map(([z,l])=>`<span data-z="${z}" class="${x.zone===z?'on':''}" onclick="wlPanEditZone('${z}')">${l}</span>`).join('')}</div><span class="wl-mb" onclick="wlPanEditDel('${x.cid}')">삭제</span><span class="wl-mb g" onclick="wlPanEditSave('${x.cid}')">저장</span></div></div>`;
}
function _wlPanBar(x){
  if(x.cid===_wlPanEdit)return _wlPanEditRow(x);
  const b=(t,act,cls,ic)=>`<span class="wl-mb${cls?' '+cls:''}" onclick="wlPantryAct('${x.cid}','${act}')">${ic?`<i class="ti ${ic}"></i>`:''}${t}</span>`;
  const ed=`<span class="wl-mb" onclick="wlPanEdit('${x.cid}')"><i class="ti ti-pencil"></i>수정</span>`;
  // 다 먹음 → 그 자리에서 바로 고름: 장보기로 보내거나 지우기(되돌리기 토스트). 예전에 '소진'으로 남겨둔 항목도 누르면 같은 선택
  if(x.cid===_wlPanOut||x.status==='out')return `<div class="wl-pbar"><span class="wl-pq">다 먹었어요</span>${b('장보기로','buy','','ti-shopping-cart')}<span class="wl-mb" onclick="wlPanQuickDel('${x.cid}')"><i class="ti ti-trash"></i>지우기</span>${x.status==='out'?'':b('취소','outx')}</div>`;
  return `<div class="wl-pbar">${(x.prio?b('먼저 먹기 해제','prio','o','ti-flame'):b('먼저 먹기','prio','','ti-flame'))+b('다 먹음','out')}${ed}</div>`;
}
// 상단 입력칸 옆 보관 위치 — 누를 때마다 냉장→냉동→상온
function wlAddZone(){
  const i=WL_ZONES.findIndex(z=>z[0]===_wlAddZone);_wlAddZone=WL_ZONES[(i+1)%WL_ZONES.length][0];
  const b=document.getElementById('wl-add-zone');if(b){b.innerHTML=_wlZoneBtnHtml();b.className='wl-zbtn wl-z-'+_wlAddZone;}
}
function _wlZoneBtnHtml(){const z=WL_ZONES.find(z=>z[0]===_wlAddZone)||WL_ZONES[0];return `<i class="ti ${z[2]}"></i>${z[1]}`;}
// "두부 1모" → 이름 두부, 양 1모. 마지막 낱말에 숫자나 양 표현이 있을 때만 양으로 봄
function _wlParseItem(t){
  t=(t||'').trim().replace(/\s+/g,' ');
  const i=t.lastIndexOf(' ');
  if(i>0&&/[\d½]|^(반|조금|약간|한|두|세)/.test(t.slice(i+1)))return {name:t.slice(0,i),qty:t.slice(i+1)};
  return {name:t,qty:''};
}
function wlAddPantry(){
  const inp=document.getElementById('wl-food-inp');if(!inp)return;
  const {name,qty}=_wlParseItem(inp.value);if(!name)return;
  const buy=_wlPantryV==='buy';
  rowPut('pantry','p'+Date.now().toString(36)+Math.random().toString(36).slice(2,6),{name,qty:qty||null,zone:_wlAddZone,status:buy?'buy':'stock',last_bought:buy?null:dateKey(new Date())});
  inp.value='';
  renderWlPantry();
  const n=document.getElementById('wl-food-inp');if(n)n.focus();
}
function wlPantryAct(cid,act){
  const td=dateKey(new Date()),x=rowFind('pantry',cid);
  if(act==='out'){_wlPanOut=cid;renderWlPantry();return;}
  if(act==='outx'){_wlPanOut=null;renderWlPantry();return;}
  _wlPanOut=null;
  if(act==='refill'||act==='bought')rowPut('pantry',cid,{status:'stock',last_bought:td});
  else if(act==='buy')rowPut('pantry',cid,{status:'buy',prio:false});
  else if(act==='prio')rowPut('pantry',cid,{prio:!(x&&x.prio)});
  else if(act==='del')rowDel('pantry',cid);
  if(act!=='prio'||!_wlPanOrd)_wlPanSel=null;
  renderWlPantry();
}
// 순서 편집 중 × — 확인창 없이 바로 지우고, 되돌리기 토스트(지운 행을 그대로 다시 만듦)
function wlPanQuickDel(cid){
  const x=rowFind('pantry',cid);if(!x)return;
  const r={...x};if(_wlPanSel===cid)_wlPanSel=null;_wlPanOut=null;rowDel('pantry',cid);renderWlPantry();
  showUndoAction(`'${escapeHtml(x.name)}' 지웠어요`,()=>{
    const st=ROW_STORES.pantry,p={};st.cols.forEach(c=>{p[c]=r[c];});
    S.set(st.ls+'_del',_rowDels('pantry').filter(id=>id!==r.cid)); // 아직 못 올린 삭제면 대기열에서 빼고, 이미 지워졌으면 다시 만듦
    rowPut('pantry',r.cid,p);renderWlPantry();
  },4000);
}
function wlPanOrder(z){_wlPanOrd=_wlPanOrd===z?null:z;_wlPanSel=_wlPanEdit=null;renderWlPantry();}
// 순서 편집 — 타일을 끌면 손가락을 따라 떠다니고, 빈자리(점선)가 놓일 곳을 보여줌. 놓으면 그 칸 재고 전체의 sort를 0부터 다시 매김
function _wlDragStart(ev,tile){
  if(_wlDrag||ev.target.closest('.fb'))return;
  ev.preventDefault();
  const r=tile.getBoundingClientRect(),slot=document.createElement('div');
  slot.className='wl-slot';tile.after(slot);
  Object.assign(tile.style,{width:r.width+'px',left:r.left+'px',top:r.top+'px'});
  const zc=[...tile.closest('.wl-list').classList].find(c=>c.startsWith('wl-z-'));
  tile.classList.add('drag',zc);document.body.appendChild(tile); // 카드에 blur가 걸린 테마에서도 손가락 위치 그대로 뜨게 body로 옮겨 띄움
  _wlDrag={tile,slot,dx:ev.clientX-r.left,dy:ev.clientY-r.top,grid:slot.parentNode,id:ev.pointerId};
  document.addEventListener('pointermove',_wlDragMove,{passive:false});
  document.addEventListener('pointerup',_wlDragEnd);document.addEventListener('pointercancel',_wlDragEnd);
}
function _wlDragMove(ev){
  const d=_wlDrag;if(!d||ev.pointerId!==d.id)return;
  ev.preventDefault();
  d.tile.style.left=(ev.clientX-d.dx)+'px';d.tile.style.top=(ev.clientY-d.dy)+'px';
  const t=document.elementFromPoint(ev.clientX,ev.clientY),o=t&&t.closest('.wl-tile.ord');
  if(!o||o===d.tile||o.parentNode!==d.grid)return;
  const kids=[...d.grid.children];
  if(kids.indexOf(d.slot)<kids.indexOf(o))o.after(d.slot);else o.before(d.slot);
}
function _wlDragEnd(ev){
  const d=_wlDrag;if(!d||ev.pointerId!==d.id)return;
  document.removeEventListener('pointermove',_wlDragMove);
  document.removeEventListener('pointerup',_wlDragEnd);document.removeEventListener('pointercancel',_wlDragEnd);
  d.slot.replaceWith(d.tile);d.tile.className=d.tile.className.replace(/\s*(drag|wl-z-\w+)/g,'');d.tile.removeAttribute('style');
  _wlDrag=null;
  const ids=[...d.grid.querySelectorAll('.wl-tile.ord')].map(e=>e.dataset.cid);
  ids.forEach((cid,i)=>{const x=rowFind('pantry',cid);if(x&&x.sort!==i)rowPut('pantry',cid,{sort:i});});
  renderWlPantry();
}
function renderWlPantry(){
  const el=document.getElementById('wl-p-pantry');if(!el)return;
  const items=rowGet('pantry'),buys=items.filter(x=>x.status==='buy');
  const seg=`<div class="wl-seg"><span class="${_wlPantryV==='stock'?'on':''}" onclick="wlPantryView('stock')">재고</span><span class="${_wlPantryV==='buy'?'on':''}" onclick="wlPantryView('buy')">장보기${buys.length?` <b>${buys.length}</b>`:''}</span></div>`;
  const add=`<div class="wl-addrow"><span class="wl-zbtn wl-z-${_wlAddZone}" id="wl-add-zone" role="button" aria-label="보관 위치 바꾸기" onclick="wlAddZone()">${_wlZoneBtnHtml()}</span><input class="wl-in" id="wl-food-inp" type="text" autocomplete="off" placeholder="${_wlPantryV==='buy'?'살 것 추가':'재료 추가 (예: 두부 1모)'}" onkeydown="if(event.isComposing||event.keyCode===229)return;if(event.key==='Enter'){event.preventDefault();wlAddPantry();}"><span class="wl-plus" onclick="wlAddPantry()"><i class="ti ti-plus"></i></span></div>`;
  const e=v=>escapeHtml(v||'');
  let body='';
  if(_wlPantryV==='stock'){
    WL_ZONES.forEach(([z,l,ic])=>{
      const inZ=items.filter(x=>x.zone===z&&x.status!=='buy');
      const stock=_wlPanSorted(inZ.filter(x=>x.status==='stock')),out=inZ.filter(x=>x.status==='out');
      if(!inZ.length)return;
      const ord=_wlPanOrd===z;
      const btn=ord?`<span class="wl-done" onclick="wlPanOrder('${z}')">완료</span>`:(stock.length>1?`<span class="wl-sortb" role="button" aria-label="순서 바꾸기" onclick="wlPanOrder('${z}')"><i class="ti ti-arrows-sort"></i></span>`:'');
      let tiles;
      if(ord){
        tiles=stock.map(x=>`<div class="wl-tile ord${x.prio?' prio':''}" data-cid="${x.cid}" onpointerdown="_wlDragStart(event,this)"><i class="ti ti-grip-vertical gr"></i><span class="nm">${e(x.name)}</span><span class="fb${x.prio?' on':''}" role="button" aria-label="먼저 먹기" onclick="wlPantryAct('${x.cid}','prio')"><i class="ti ti-flame"></i></span><span class="fb fx" role="button" aria-label="삭제" onclick="wlPanQuickDel('${x.cid}')"><i class="ti ti-x"></i></span></div>`);
      } else {
        const all=[...stock,...out];
        tiles=all.map(x=>`<div class="wl-tile${x.prio?' prio':''}${x.status==='out'?' oos':''}${x.cid===_wlPanSel?' sel':''}" onclick="wlPanSel('${x.cid}')">${x.prio?'<i class="ti ti-flame fl"></i>':''}<span class="nm">${e(x.name)}</span>${x.status==='out'?'<span class="tagx">소진</span>':x.qty?`<span class="q">${e(x.qty)}</span>`:''}</div>`);
        const si=all.findIndex(x=>x.cid===_wlPanSel);
        if(si>=0)tiles.splice(Math.min(si|1,all.length-1)+1,0,_wlPanBar(all[si]));
      }
      body+=`<div class="slabel wl-sl wl-z-${z}"><span><i class="ti ${ic}"></i>${l}</span><em>${stock.length}${btn}</em></div><div class="card wl-list zone wl-z-${z}${ord?' ord':''}${_wlPanOrd&&!ord?' wl-dim':''}" onscroll="this.classList.toggle('more',this.scrollTop+this.clientHeight<this.scrollHeight-4)"><div class="wl-grid">${tiles.join('')}</div></div>`;
    });
    if(!body)body='<div class="card wl-empty">아직 등록한 재료가 없어요</div>';
  } else {
    body='<div class="slabel">장보기</div>'+(buys.length?`<div class="card wl-list">${buys.map(x=>x.cid===_wlPanEdit?_wlPanEditRow(x):`<div class="wl-chk"><span class="b" onclick="wlPantryAct('${x.cid}','bought')"></span><span class="n" onclick="wlPanEdit('${x.cid}')">${e(x.name)}${x.qty?` <small>${e(x.qty)}</small>`:''}</span><span class="wl-x" onclick="wlPantryAct('${x.cid}','del')"><i class="ti ti-x"></i></span></div>`).join('')}</div>`
      :'<div class="card wl-empty">장보기 목록이 비어 있어요</div>');
  }
  // 다시 그려도 칸 안 스크롤·화면 스크롤 위치는 그대로(아래쪽 재료를 눌러도 맨 위로 튀지 않게)
  const ov=document.getElementById('wellness-ov'),ovTop=ov?ov.scrollTop:0,keep={};
  el.querySelectorAll('.wl-list.zone').forEach(c=>{const z=[...c.classList].find(k=>k.startsWith('wl-z-'));if(z)keep[z]=c.scrollTop;});
  el.innerHTML=seg+add+body;
  // 칸마다 여섯 줄(12개)까지 보이고 나머지는 칸 안에서 넘김 — 넘치면 아래쪽이 흐려짐. 순서 편집 중인 칸은 전부 펼침
  if(el.offsetParent)el.querySelectorAll('.wl-list.zone:not(.ord)').forEach(c=>{
    const t=c.querySelectorAll('.wl-tile');
    c.style.maxHeight=t.length>12?(t[12].offsetTop-2)+'px':'';
    c.classList.toggle('more',t.length>12);
  });
  el.querySelectorAll('.wl-list.zone').forEach(c=>{
    const z=[...c.classList].find(k=>k.startsWith('wl-z-'));if(z&&keep[z])c.scrollTop=keep[z];
    // 열린 동작 줄·고치기 칸이 칸 아래로 잘리면 보이는 만큼만 내림
    const bar=c.querySelector('.wl-pbar');
    if(bar){const over=bar.offsetTop+bar.offsetHeight+8-(c.scrollTop+c.clientHeight);if(over>0)c.scrollTop+=over;}
    c.classList.toggle('more',c.scrollTop+c.clientHeight<c.scrollHeight-4);
  });
  if(ov)ov.scrollTop=ovTop;
}

// ── 신체 ──
// 입력 칸은 날짜 하나를 다룸(_wlFormDk). 그 날짜에 기록이 있으면 수정·삭제, 없으면 새 기록 — 빈 칸에는 직전 값이 흐리게 보임(저장되지 않음).
let _wlFormDk=null,_wlChart='comp',_wlBodyMeals=null;
const WL_BODY_FIELDS=[['weight','체중','kg'],['fat_pct','체지방률','%'],['fat_kg','체지방량','kg'],['muscle','골격근량','kg'],['waist','허리둘레','in']];
function _wlDefaultFormDk(){
  const wk=_wlWeekDks(0),cur=_wlBodyAsc().filter(r=>wk.includes(r.date_key)).pop();
  return cur?cur.date_key:dateKey(new Date());
}
function renderWlBody(){
  const el=document.getElementById('wl-p-body');if(!el)return;
  if(!_wlFormDk)_wlFormDk=_wlDefaultFormDk();
  el.innerHTML=`<div id="body-fb"></div><div class="slabel" id="wl-top-lab">최근 측정</div>
    <div class="card"><div class="wl-stats c4" id="wl-top"></div></div>
    <div class="slabel">추이<em>최근 12회</em></div>
    <div class="card wl-chart"><div class="wl-cseg" id="wl-cseg">${[['comp','체지방 · 근육'],['weight','체중'],['waist','허리']].map(([k,l])=>`<span data-k="${k}" class="${_wlChart===k?'on':''}" onclick="wlChartMode('${k}')">${l}</span>`).join('')}</div><div id="wl-chart-svg"></div><div class="wl-legend" id="wl-legend"></div></div>
    <div class="slabel" id="wl-form-lab"></div>
    <div class="card wl-form" id="wl-form"></div>
    <div class="slabel">측정 기록</div>
    <div class="card" id="wl-recs"></div>`;
  renderBodyFb();renderWlTop();renderWlChart();renderWlForm();renderWlRecords();
  _wlLoadBodyMeals();
}
function renderWlTop(){
  const el=document.getElementById('wl-top');if(!el)return;
  const recs=_wlBodyAsc(),last=recs[recs.length-1],prev=recs[recs.length-2];
  document.getElementById('wl-top-lab').innerHTML=`최근 측정${last?`<em>${fmtMdDow(last.date_key)}</em>`:''}`;
  const cell=(k,l,unit,goodDir)=>{
    const d=last?_wlDiff(last[k],prev&&prev[k]):null;
    return `<div class="wl-stat"><div class="v">${last?_wlFmt(last[k],k):'–'}</div><div class="l">${l} ${unit}</div>${d!=null?`<div class="d${goodDir&&d*goodDir>0?' good':''}">${_wlSigned(d)}</div>`:''}</div>`;
  };
  el.innerHTML=cell('weight','체중','kg',0)+cell('fat_pct','체지방','%',-1)+cell('fat_kg','체지방','kg',-1)+cell('muscle','골격근','kg',1);
}
function renderWlForm(){
  const box=document.getElementById('wl-form'),lab=document.getElementById('wl-form-lab');if(!box)return;
  const dk=_wlFormDk,recs=_wlBodyAsc(),r=recs.find(x=>x.date_key===dk),prev=recs.filter(x=>x.date_key<dk).pop()||{};
  const thisWeek=_wlWeekDks(0).includes(dk);
  lab.innerHTML=`${r&&!thisWeek?'기록 수정':thisWeek?'이번 주 기록':'새 기록'}<em><input type="date" class="wl-date" id="wl-f-date" value="${dk}" max="${dateKey(new Date())}" onchange="wlFormDate(this.value)"></em>`;
  box.innerHTML=WL_BODY_FIELDS.map(([k,l,u])=>`<div class="wl-fr"><span>${l}</span><input class="wl-in" id="wl-f-${k}" type="text" inputmode="decimal" autocomplete="off"${k==='weight'||k==='fat_pct'?' oninput="_wlAutoFatKg()"':''} value="${r&&r[k]!=null?_wlFmt(r[k],k):''}" placeholder="${!r&&prev[k]!=null?_wlFmt(prev[k],k):''}"><small>${u}</small></div>`).join('')+
    `<div class="wl-fr"><span>메모</span><input class="wl-in" id="wl-f-memo" type="text" autocomplete="off" value="${r&&r.memo?escapeAttr(r.memo):''}"><small></small></div>
    <div class="wl-btns">${r?'<span class="del" onclick="wlDeleteBody()">삭제</span>':'<span onclick="wlClearForm()">비우기</span>'}<span class="save" onclick="wlSaveBody()">${r?'수정':'저장'}</span></div>`;
  document.querySelectorAll('#wl-recs .wl-rec').forEach(e=>e.classList.toggle('sel',e.dataset.dk===dk));
}
function wlFormDate(v){if(!v)return;_wlFormDk=v;renderWlForm();}
function wlClearForm(){WL_BODY_FIELDS.forEach(([k])=>{document.getElementById('wl-f-'+k).value='';});document.getElementById('wl-f-memo').value='';}
function renderWlRecords(){
  const el=document.getElementById('wl-recs');if(!el)return;
  const recs=_wlBodyAsc();
  if(!recs.length){el.innerHTML='<div class="wl-empty">아직 기록이 없어요</div>';el.style.maxHeight='';return;}
  el.innerHTML=recs.map((r,i)=>{
    const prev=recs[i-1],ch=_wlChangeText(r,prev),f=_wlDiff(r.fat_pct,prev&&prev.fat_pct);
    const vals=[['weight','kg'],['fat_pct','%'],['fat_kg','kg'],['muscle','kg'],['waist','in']].filter(x=>_wlNum(r[x[0]])!=null).map(x=>_wlFmt(r[x[0]],x[0])+x[1]).join(' · ');
    const w=_wlPeriodMeal(r.date_key,prev&&prev.date_key);
    const meta=(w?`<span><i class="ti ti-calendar"></i>${w.from}~</span><span><i class="ti ti-tools-kitchen-2"></i>외식 ${w.out}</span><span><i class="ti ti-glass-full"></i>음주 ${w.al}</span>`:'')+(r.memo?`<span><i class="ti ti-note"></i>${escapeHtml(r.memo)}</span>`:'');
    return `<div class="wl-rec${r.date_key===_wlFormDk?' sel':''}" data-dk="${r.date_key}" onclick="wlEditBody('${r.date_key}')"><div class="t"><b>${fmtMdDow(r.date_key)}</b>${ch?`<span class="dl${f>0?' up':''}">${ch}</span>`:''}</div><div class="v">${vals}</div>${meta?`<div class="m">${meta}</div>`:''}</div>`;
  }).reverse().join('');
  // 한 번에 세 줄만 보이게 — 넷째 줄 시작 위치까지
  const rows=el.querySelectorAll('.wl-rec');
  if(el.offsetParent)el.style.maxHeight=rows.length>3?(rows[3].offsetTop-2)+'px':''; // 숨겨진 탭에서 그리면 높이가 0으로 재지므로 보일 때만
}
// 직전 측정 다음 날부터 이번 측정일까지의 외식·음주(첫 기록은 7일) — 서버에서 한 번에 받아 날짜별로 묶음. 아카이브앱 몸 · 식사와 같은 규칙(표시는 메뉴 글자가 비어 있어도 셈)
async function _wlLoadBodyMeals(){
  const recs=_wlBodyAsc();if(!recs.length)return;
  const from=parseDk(recs[0].date_key);from.setDate(from.getDate()-6);
  const rows=await supaFetch(`meal_entries?select=date_key,menu,eating_out,alcohol&date_key=gte.${dateKey(from)}&date_key=lte.${recs[recs.length-1].date_key}&limit=5000`);
  if(!rows)return;
  const by={};
  rows.forEach(x=>{if(!x.menu&&!x.eating_out&&!x.alcohol)return;const o=by[x.date_key]=by[x.date_key]||{out:0,al:false};if(x.eating_out)o.out++;if(x.alcohol)o.al=true;});
  _wlBodyMeals=by;
  renderWlRecords();
}
function _wlPeriodMeal(dk,prevDk){
  if(!_wlBodyMeals)return null;
  const d=parseDk(dk);
  if(prevDk){const p=parseDk(prevDk);p.setDate(p.getDate()+1);d.setTime(p.getTime());}else d.setDate(d.getDate()-6);
  const from=dateKey(d);let out=0,al=0,days=0;
  for(;dateKey(d)<=dk;d.setDate(d.getDate()+1)){
    const o=_wlBodyMeals[dateKey(d)];if(!o)continue;
    days++;out+=o.out;if(o.al)al++;
  }
  return days?{from:fmtMd(from),out,al}:null;
}
function wlEditBody(dk){
  _wlFormDk=dk;
  renderWlForm();
  const lab=document.getElementById('wl-form-lab'),ov=document.getElementById('wellness-ov');
  if(lab)ov.scrollTo({top:ov.scrollTop+lab.getBoundingClientRect().top-ov.getBoundingClientRect().top-document.getElementById('wl-head').offsetHeight-6,behavior:'smooth'});
}
function _wlAfterBodyChange(){renderWlTop();renderWlChart();renderWlForm();renderWlRecords();}
function wlSaveBody(){
  const dk=_wlFormDk,patch={};
  const LIM={weight:[25,150],fat_pct:[3,60],fat_kg:[1,80],muscle:[8,60],waist:[15,60]}; // 허리둘레는 인치
  for(const [k,l] of WL_BODY_FIELDS){
    const raw=(document.getElementById('wl-f-'+k).value||'').trim().replace(',','.');
    if(!raw){patch[k]=null;continue;}
    const v=+raw;
    if(isNaN(v)||v<LIM[k][0]||v>LIM[k][1]){showToast(`${l} 값을 확인해 주세요`);return;}
    patch[k]=Math.round(v*10)/10;
  }
  if(WL_BODY_FIELDS.every(([k])=>patch[k]==null)){showToast('값을 하나 이상 적어 주세요');return;}
  patch.memo=(document.getElementById('wl-f-memo').value||'').trim()||null;
  const existed=rowGet('body').some(x=>x.date_key===dk);
  if(!existed)Object.keys(patch).forEach(k=>{if(patch[k]==null)delete patch[k];}); // 새 기록은 적은 칸만 — 빈 칸으로 서버 값을 지우지 않게
  rowPut('body',dk,patch);
  showToast(existed?'수정됐어요':'저장됐어요');
  _wlAfterBodyChange();
  _bodyFbMaybe(dk);
}
function wlDeleteBody(){
  const dk=_wlFormDk;
  if(!rowGet('body').some(x=>x.date_key===dk)||!confirm(`${fmtMd(dk)} 기록을 삭제할까요?`))return;
  rowDel('body',dk);
  _wlFormDk=_wlDefaultFormDk();
  showToast('삭제했어요');
  _wlAfterBodyChange();
}
function wlChartMode(k){
  _wlChart=k;
  document.querySelectorAll('#wl-cseg span').forEach(e=>e.classList.toggle('on',e.dataset.k===k));
  renderWlChart();
}
// 점들을 부드러운 곡선으로(Catmull-Rom → 베지어)
function _wlCurve(p){
  if(p.length<2)return '';
  let d=`M${p[0][0].toFixed(1)} ${p[0][1].toFixed(1)}`;
  for(let i=0;i<p.length-1;i++){
    const a=p[i-1]||p[i],b=p[i],c=p[i+1],e=p[i+2]||c;
    d+=` C${(b[0]+(c[0]-a[0])/6).toFixed(1)} ${(b[1]+(c[1]-a[1])/6).toFixed(1)},${(c[0]-(e[0]-b[0])/6).toFixed(1)} ${(c[1]-(e[1]-b[1])/6).toFixed(1)},${c[0].toFixed(1)} ${c[1].toFixed(1)}`;
  }
  return d;
}
function renderWlChart(){
  const box=document.getElementById('wl-chart-svg'),lg=document.getElementById('wl-legend');if(!box)return;
  const g=_wlGoal||S.get('body_goal')||{};
  const recs=_wlBodyAsc().slice(-12);
  const PINK='rgb(214,120,160)',GREEN='rgb(95,175,130)',SKY='rgb(95,150,190)';
  const series=_wlChart==='comp'?[{k:'fat_pct',c:PINK,y0:14,y1:58,goal:g.fat_pct!=null?{v:g.fat_pct,t:`${g.label?g.label+' ':''}${g.fat_pct}%`}:null,name:'체지방률'},{k:'muscle',c:GREEN,y0:66,y1:100,goal:null,name:'골격근량'}]
    :_wlChart==='weight'?[{k:'weight',c:SKY,y0:14,y1:100,band:g.weight_lo!=null&&g.weight_hi!=null?[g.weight_lo,g.weight_hi]:null,name:'체중'}]
    :[{k:'waist',c:SKY,y0:14,y1:100,goal:g.waist!=null?{v:g.waist,t:`${g.label?g.label+' ':''}${g.waist}in`}:null,name:'허리둘레'}];
  const X0=12,X1=326;
  let svg='',drawn=0;
  [30,62,94].forEach(y=>{svg+=`<line x1="8" x2="332" y1="${y}" y2="${y}" stroke="rgba(195,175,168,.3)" stroke-dasharray="3 3"/>`;});
  const used=new Set();
  series.forEach(s=>{
    const pts=recs.filter(r=>_wlNum(r[s.k])!=null);
    if(pts.length<2)return;
    drawn++;
    pts.forEach(r=>used.add(r.date_key));
    const vals=pts.map(r=>+r[s.k]);
    let lo=Math.min(...vals),hi=Math.max(...vals);
    if(s.goal){lo=Math.min(lo,s.goal.v);hi=Math.max(hi,s.goal.v);}
    if(s.band){lo=Math.min(lo,s.band[0]);hi=Math.max(hi,s.band[1]);}
    if(hi-lo<0.5){const m=(hi+lo)/2;lo=m-0.25;hi=m+0.25;}
    const Y=v=>s.y1-(v-lo)/(hi-lo)*(s.y1-s.y0);
    const t0=+new Date(pts[0].date_key),t1=+new Date(pts[pts.length-1].date_key);
    const X=dk=>X0+(+new Date(dk)-t0)/(t1-t0||1)*(X1-X0);
    if(s.band)svg+=`<rect x="8" width="324" y="${Y(s.band[1]).toFixed(1)}" height="${(Y(s.band[0])-Y(s.band[1])).toFixed(1)}" fill="rgba(var(--pal-mint-rgb),0.18)"/><text x="10" y="${(Y(s.band[1])-4).toFixed(1)}" font-size="9" fill="var(--pal-mint-text)">${g.label?g.label+' ':''}${s.band[0]}~${s.band[1]}</text>`;
    if(s.goal)svg+=`<line x1="8" x2="332" y1="${Y(s.goal.v).toFixed(1)}" y2="${Y(s.goal.v).toFixed(1)}" stroke="rgba(230,126,126,.55)" stroke-dasharray="5 4"/><text x="10" y="${(Y(s.goal.v)-5).toFixed(1)}" font-size="9" fill="rgba(165,60,60,.7)">${escapeHtml(s.goal.t)}</text>`;
    const P=pts.map(r=>[X(r.date_key),Y(+r[s.k])]);
    svg+=`<path d="${_wlCurve(P)}" fill="none" stroke="${s.c}" stroke-width="2" stroke-linecap="round"/>`;
    const L=P[P.length-1];
    svg+=`<circle cx="${L[0].toFixed(1)}" cy="${L[1].toFixed(1)}" r="3.5" fill="#fffaf0" stroke="${s.c}" stroke-width="2"/>`;
  });
  if(!drawn){box.innerHTML='<div class="wl-empty">기록이 두 번 쌓이면 그려져요</div>';lg.innerHTML='';return;}
  const ds=[...used].sort();
  svg+=`<text x="12" y="114" font-size="9" fill="#a3897c">${fmtMd(ds[0])}</text><text x="326" y="114" font-size="9" fill="#a3897c" text-anchor="end">${fmtMd(ds[ds.length-1])}</text>`;
  box.innerHTML=`<svg viewBox="0 0 340 118">${svg}</svg>`;
  lg.innerHTML=series.length>1?series.map(s=>`<span><i style="background:${s.c}"></i>${s.name}</span>`).join(''):'';
}

// ── 허브(설정·웰니스·콘텐츠) 스와이프 — 본 화면 탭 스와이프와 같은 규칙 ──
// 왼쪽으로 밀면 다음 탭, 오른쪽으로 밀면 이전 탭, 첫 탭에서 오른쪽(또는 왼쪽 가장자리에서 오른쪽)이면 허브 닫기.
// 입력칸·가로로 스크롤되는 줄(식단표·책장 등)·식재료 순서 편집·끌기 중에는 동작 안 함.
(function(){
  const CH_TABS=['now','log','arch','quote'];
  let sx=0,sy=0,ov=null,edge=false;
  function hScrollable(el,root){
    for(let n=el;n&&n!==root;n=n.parentElement){
      if(n.scrollWidth>n.clientWidth+4){const ox=getComputedStyle(n).overflowX;if(ox==='auto'||ox==='scroll')return true;}
    }
    return false;
  }
  document.addEventListener('touchstart',function(e){
    ov=null;
    if(e.touches.length!==1)return;
    const o=document.querySelector('.settings-ov.on,.content-hub-ov.on');if(!o)return;
    if(document.querySelector('.overlay.on,.modal-ov.on'))return; // 시트/모달 열려있으면 무시
    const t=e.touches[0];
    edge=t.clientX<=24;
    if(!edge){
      const tg=e.target;
      if(tg.closest('input,textarea,select,.wl-list.ord,.wl-tile.drag,[contenteditable="true"]'))return;
      if(hScrollable(tg,o))return;
    }
    if(typeof _wlDrag!=='undefined'&&_wlDrag)return;
    sx=t.clientX;sy=t.clientY;ov=o;
  },{passive:true});
  document.addEventListener('touchend',function(e){
    const o=ov;ov=null;if(!o||!o.classList.contains('on'))return;
    const t=e.changedTouches[0];
    const dx=t.clientX-sx,dy=t.clientY-sy;
    if(Math.abs(dx)<70||Math.abs(dx)<Math.abs(dy)*1.3)return; // 세로 스크롤 의도는 무시
    const close=()=>{if(o.id==='settings-ov')closeSettings();else if(o.id==='content-hub-ov')closeContentHub();else if(o.id==='wellness-ov')closeWellness();};
    if(edge&&dx>0){close();return;}
    let tabs=null,cur=null,go=null;
    if(o.id==='content-hub-ov'){tabs=CH_TABS;cur=_chTabNow;go=chTab;}
    else if(o.id==='wellness-ov'){tabs=WL_TABS;cur=_wlTab;go=wlTab;}
    if(!tabs){if(dx>0)close();return;} // 설정은 탭이 없어 오른쪽으로 밀면 닫기만
    const i=tabs.indexOf(cur);
    if(dx<0){if(i>=0&&i<tabs.length-1)go(tabs[i+1]);}
    else{if(i>0)go(tabs[i-1]);else close();}
  },{passive:true});
})();
// 독서 쪽 화면 갱신 — 독서 허브가 콘텐츠 통합 허브로 합쳐진 뒤로는 '지금' 카드와 문장 탭을 다시 그림
function renderReadingHub(){
  renderCwatchMainCard();
  renderChQuotes();
  restoreStopwatchUI();
}
// 상단 허브 아이콘(독서 아이콘이 통합 허브 입구) 반짝임 — 책이든 드라마·영화든 스톱워치가 돌면 켬. 시간 글자도 바로 맞춤
function restoreStopwatchUI(){
  const homeBtn=document.querySelector('.reading-icon-btn');
  if(homeBtn)homeBtn.classList.toggle('sw-active',_swRunning||_cswRunning);
  if(_swRunning)updateStopwatchDisplay();
}
// running=true(이미 이 책으로 스톱워치가 도는 중)면 시작 즉시 재생 상태로 그림 — restoreStopwatchUI가 다시 덧씌움.
// gradient id는 cid로 유일하게 만듦 — 두 슬라이드가 동시에 렌더되면 <linearGradient id="rdSwGrad">가
// 중복되어 두 번째 인스턴스의 렌더링이 깨지는 문제가 있었음. rd-sw-ring-wrap 등은 다른
// 코드에서 getElementById로 참조하므로, 실제 running인 인스턴스에만 부여.
function swRingSvg(cid,running){
  const gradId=`rdSwGrad-${cid}`;
  return `<div class="rd-sw-ring-wrap${running?' spinning':''}" onclick="event.stopPropagation();toggleStopwatch('${cid}')">
    <div class="rd-sw-bg"></div>
    <svg class="rd-sw-ring-svg" width="76" height="76" viewBox="0 0 76 76">
      <defs>
        <linearGradient id="${gradId}" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#ff9ec0"/>
          <stop offset="30%" stop-color="#ffcf86"/>
          <stop offset="60%" stop-color="#8fe3c0"/>
          <stop offset="100%" stop-color="#9cc8ff"/>
        </linearGradient>
      </defs>
      <circle cx="38" cy="38" r="32" fill="none" stroke="rgba(255,255,255,0.55)" stroke-width="4.5"/>
      <circle${running?' data-sw-ring="book"':''} cx="38" cy="38" r="32" fill="none" stroke="url(#${gradId})" stroke-width="4.5" stroke-linecap="round" stroke-dasharray="${RD_SW_C}" stroke-dashoffset="${RD_SW_C}"/>
    </svg>
    <div class="rd-sw-face" style="${running?'display:none;':''}"><i class="ti ti-player-play" style="font-size:20px;" aria-hidden="true"></i></div>
    <div class="rd-sw-time"${running?' data-sw-time="book"':''} style="display:${running?'flex':'none'};">00:00</div>
  </div>`;
}
// 시청 스톱워치용 원형 링 — swRingSvg와 동일한 디자인, id/onclick만 시청 전용으로 분리(독서 스톱워치와 동시에 떠도 충돌 없게)
// 초단위 표시 없이 재생/정지 아이콘만 토글하는 원탭 버튼 — 독서 스톱워치의 링(cswRingSvg 구버전)보다 훨씬 가벼움
// 시청 스톱워치 링 — 책 스톱워치(swRingSvg)와 같은 모양: 재생 중엔 흐른 시간과 한 시간에 한 바퀴 차는 무지개 테두리.
// 시간 갱신은 콘텐츠 허브가 열려 있을 때만 1초마다(_chSyncTick) — 닫혀 있으면 쉬고, 다시 열면 시작 시각 기준으로 바로 맞춤.
function cswRingSvg(cid,mk,running){
  const gradId=`cswGrad-${cid}`;
  return `<div class="rd-sw-ring-wrap${running?' spinning':''}" onclick="event.stopPropagation();toggleContentStopwatch('${cid}','${mk}')">
    <div class="rd-sw-bg"></div>
    <svg class="rd-sw-ring-svg" width="76" height="76" viewBox="0 0 76 76">
      <defs><linearGradient id="${gradId}" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#ff9ec0"/><stop offset="30%" stop-color="#ffcf86"/><stop offset="60%" stop-color="#8fe3c0"/><stop offset="100%" stop-color="#9cc8ff"/></linearGradient></defs>
      <circle cx="38" cy="38" r="32" fill="none" stroke="rgba(255,255,255,0.55)" stroke-width="4.5"/>
      <circle${running?' data-sw-ring="watch"':''} cx="38" cy="38" r="32" fill="none" stroke="url(#${gradId})" stroke-width="4.5" stroke-linecap="round" stroke-dasharray="${RD_SW_C}" stroke-dashoffset="${RD_SW_C}"/>
    </svg>
    <div class="rd-sw-face" style="${running?'display:none;':''}"><i class="ti ti-player-play" style="font-size:20px;" aria-hidden="true"></i></div>
    <div class="rd-sw-time"${running?' data-sw-time="watch"':''} style="display:${running?'flex':'none'};">00:00</div>
  </div>`;
}
// 병렬 진행중(2개 이상)일 때 도트 탭 전환 카드 — buildSingleHtml(item)은 "카드 내용물"만 반환해야 함
// (.rd-top-inner 같은 카드 껍데기는 포함하지 않는 게 규칙 — 껍데기는 호출부가 <div class="rd-top">
// <div class="rd-top-inner">이 함수 호출 결과</div></div>로 직접 감쌈). 도트는 패널 위가 아니라
// 아래(진행률바 밑)에 둬서, 바깥 그라데이션 테두리(.rd-top)가 도트까지 포함해 위로 튀어나오지 않고
// 카드 하나만 딱 감싸도록 함(1개일 때와 동일한 테두리 모양 유지).
// 구조 재설계: 스와이프+트랙+transform 방식(및 그 이전의 scroll-snap 방식)을 완전히
// 버리고 도트 탭 전환 방식으로 교체. 두 슬라이드가 같은 트랙에 나란히 존재하는 구조 자체가 트랙 폭
// 계산이나 클리핑 경계에서 반복적으로 렌더링 아티팩트(옆 카드 경계가 새어나오는 세로줄)를 일으켜서,
// 그 구조를 없앰 — 각 슬라이드는 완전히 독립된 블록이고 항상 1개만 display:block, 나머지는
// display:none이라 트랙/클리핑 경계 자체가 필요 없음.
let _swipeCardSeq=0;
function buildSwipeCardHtml(items,buildSingleHtml){
  const seq=++_swipeCardSeq;
  const dotsHtml=items.map((_,i)=>`<span class="sw-card-dot${i===0?' on':''}" data-i="${i}"></span>`).join('');
  const slidesHtml=items.map((item,i)=>`<div class="sw-card-slide"${i===0?'':' style="display:none;"'}>${buildSingleHtml(item)}</div>`).join('');
  return `<div class="sw-card" id="sw-card-${seq}" data-idx="0">
    <div class="sw-card-panels">${slidesHtml}</div>
    <div class="sw-card-dots">${dotsHtml}</div>
  </div>`;
}
// 렌더 직후 호출 — 도트 영역 어디를 눌러도(작은 점 하나를 정확히 노리지 않아도) 다음 슬라이드로
// 순환 전환. 개별 도트 클릭 판정 대신.sw-card-dots 전체를 탭 영역으로 씀.
// onChange(idx) 콜백은 슬라이드가 바뀔 때마다 호출됨 — 독서허브처럼 "지금 보이는 카드"를 다른
// 영역(문장수집 등)이 함께 참조하는 경우, 이 콜백에서 그 상태를 갱신해야 함. 이전엔 도트 전환이
// display만 바꾸고 아무 콜백이 없어서, 카드로는 책이 넘어가도 문장수집은 이전 책 기준에 멈춰있는
// 불일치가 있었음.
function bindSwipeCard(wrapId,onChange){
  const wrap=document.getElementById(wrapId)?.querySelector('.sw-card');
  if(!wrap)return;
  const slides=[...wrap.querySelectorAll('.sw-card-slide')];
  const dotsWrap=wrap.querySelector('.sw-card-dots');
  const dots=[...wrap.querySelectorAll('.sw-card-dot')];
  const n=slides.length;
  if(n<2)return;
  function setActive(idx){
    idx=((idx%n)+n)%n;
    wrap.dataset.idx=idx;
    slides.forEach((s,si)=>{s.style.display=si===idx?'block':'none';});
    dots.forEach((d,di)=>d.classList.toggle('on',di===idx));
    if(typeof onChange==='function')onChange(idx);
  }
  dotsWrap?.addEventListener('click',e=>{
    e.stopPropagation();
    setActive(parseInt(wrap.dataset.idx,10)+1); // 어디를 눌러도 다음 슬라이드로 순환
  });
  // 초기 상태(0번 슬라이드)도 onChange로 한 번 알려서, 호출부가 "지금 보이는 책" 상태를 렌더 직후
  // 바로 동기화할 수 있게 함(예: 독서허브의 _rdPendingCid).
  if(typeof onChange==='function')onChange(0);
}
// 진행중(status==='reading') 책 목록 — 콘텐츠의 _getOngoingWatchingWithCid와 동일한 역할.
function _getOngoingReadingWithCid(){
  return getBooks().filter(b=>b.status==='reading'&&b.cid)
    .sort((a,b)=>(b.lastActivityAt||0)-(a.lastActivityAt||0)); // 최근 활동한 책 우선노출
}
// 진행률 바 + 오늘 읽은 구간 표시 — 여러 책에서 반복 쓰이므로 분리.
// 진행률 데이터(퍼센트 단위이거나 총 페이지가 있음)가 없으면 null 반환 — 콘텐츠 코너(totalUnit 없으면 문구 폴백)와 동일한 규칙.
function _rdProgressBarHtml(book){
  const hasData=book.unit==='percent'||!!book.totalPages;
  if(!hasData)return null;
  let pct=book.unit==='percent'?(book.percent||0):Math.min(100,Math.round((book.pages/book.totalPages)*100));
  const today=dateKey(new Date());
  let todayPct=pct;
  if(book.todayDate===today){
    todayPct=book.unit==='percent'?(book.todayStart||0):(book.totalPages?Math.min(100,Math.round((book.todayStart||0)/book.totalPages*100)):pct);
  }
  todayPct=Math.min(todayPct,pct);
  return `<div class="rd-progress-bar" onclick="event.stopPropagation();openProgressModal('${book.cid}',0)">
    <div class="rd-progress-track">
      <div class="rd-progress-fill" style="width:${pct}%;"></div>
      <div class="rd-progress-today" style="left:${todayPct}%;width:${Math.max(0,pct-todayPct)}%;"></div>
    </div>
    <div class="rd-progress-bead" style="left:${pct}%;"></div>
  </div>`;
}
// 카드 내용물만(.rd-top-inner 껍데기 제외) — 콘텐츠허브 슬라이드 함수와 동일 규칙, 1개 카드/스와이프 슬라이드 양쪽에서 공용.
function _rdTopInnerBodyHtml(book,running){
  const cover=book.poster?`<img class="rd-top-cover" src="${safeUrl(book.poster)}" alt="">`:`<div class="rd-top-cover-empty"></div>`;
  const progressHtml=_rdProgressBarHtml(book);
  return `<div class="rd-top-main">
        ${cover}
        <div class="rd-top-info">
          <div class="rd-top-title">${escapeHtml(book.title)}</div>
          <div class="rd-top-author">${escapeHtml(book.author||'')}</div>
        </div>
        <div class="rd-top-sw">${swRingSvg(book.cid,running)}</div>
      </div>
      ${progressHtml||''}`;
}
// 책 하나가 진행중 스톱워치 대상일 때의 메인 카드(껍데기 포함) — 1권만 있을 때 단독으로 사용.
function _rdTopSingleHtml(book,running){
  return `<div class="rd-top-inner">${_rdTopInnerBodyHtml(book,running)}</div>`;
}
// 지금 화면(rd-top)에 표시 중인 "선택된 책" 하나를 반환 — 문장수집 등 다른 영역도 이 기준을 그대로 따름.
// 우선순위: 스톱워치 진행중인 책 > 방금 선택(pending)한 책 > 진행중인 책이 1권뿐이면 그 책 > 없음(2권 이상인데 아직 선택 안 함).
function _rdSelectedBook(){
  if(_swRunning&&_swBookCid){
    const book=getBooks().find(b=>b.cid===_swBookCid);
    if(book)return book;
  }
  if(_rdPendingCid){
    const book=getBooks().find(b=>b.cid===_rdPendingCid);
    if(book)return book;
  }
  const ongoing=_getOngoingReadingWithCid();
  if(ongoing.length===1)return ongoing[0];
  return null;
}
// 문장 코멘트 편집칸(읽는 중 문장·완독 문장·완독 코멘트 목록 공용) — 저장 시 실행할 코드(onSave)만 다름.
// 편집칸 바깥 클릭이 카드 열기/닫기로 번지지 않게 감싼 div에서 막음.
function _qcEditorHtml(q,onSave){
  return `<div id="qc-editor-${q.cid}" class="qc-editor" style="display:none;margin-top:5px;" onclick="event.stopPropagation();">
        <textarea class="qc-comment-textarea" placeholder="이 문장에 대한 감상을 적어보세요">${escapeHtml(q.comment||'')}</textarea>
        <div style="display:flex;justify-content:flex-end;gap:6px;margin-top:4px;">
          <span onclick="event.stopPropagation();document.getElementById('qc-editor-${q.cid}').style.display='none';" style="font-size:var(--dow-label-size);color:var(--tm);cursor:pointer;padding:3px 8px;">취소</span>
          <span onclick="event.stopPropagation();${onSave}" style="font-size:var(--dow-label-size);color:var(--pal-mintlime);cursor:pointer;padding:3px 8px;font-weight:600;">저장</span>
        </div>
      </div>`;
}
function openQuoteSheetCheck(bookCid){
  if(bookCid){
    _rdSheetBookCid=bookCid;
    document.getElementById('rd-quote-inp').value='';
    openSheet('quote-sheet');
    return;
  }
  const cur=_rdSelectedBook();
  if(!cur)return; // 선택된 책이 없으면(정상 흐름에서 거의 발생 안 함) 조용히 무시
  _rdSheetBookCid=cur.cid;
  document.getElementById('rd-quote-inp').value='';
  openSheet('quote-sheet');
}
function saveQuoteComment(cid,text){
  const quotes=getQuotes();
  const q=quotes.find(x=>x.cid===cid);
  if(!q)return;
  q.comment=text;
  saveQuotesLocal(quotes);
  S.set('quote_pending_'+cid,true);
  autoSync('reading_quote',cid);
}
function saveQuoteSheet(){
  const targetCid=_rdSheetBookCid||(getBooks().find(b=>b.status==='reading')||{}).cid;
  if(targetCid){
    const inp=document.getElementById('rd-quote-inp');
    const text=inp.value.trim();
    if(text){
      upsertQuoteLocal({cid:genCid(),bookCid:targetCid,text,created:Date.now()});
      inp.value='';
      inp.focus();
    }
  }
  renderChQuotes();
}
function setBookStatus(cid,status,review){
  const book=getBooks().find(b=>b.cid===cid);if(!book)return;
  book.status=status;
  if(status==='done')book.completedAt=dateKey(getLogicalDate());
  if(review){book.stars=review.stars||0;book.review=review.review||'';}
  upsertBookLocal(book); // book이 곧 contents 항목이므로 이 호출 하나로 contents 반영까지 끝남(구 syncReadingBookToContent 제거)
  renderReadingHub();
  renderContentTimeline();
}
// ══════════════════════════════════════════════════════════
// ██ 독서(콘텐츠 허브 안) (2/2 — 나머지는 READING HUB~독서 코너 부근) — 진행률입력모달~공유모달공통(문장카드 포함) ██
// ══════════════════════════════════════════════════════════
// ── 진행률 입력 모달
let _pgBookCid=null,_pgUnit='pages',_pgSeconds=0,_pgStartVal=0;
// cid: 병렬독서 지원으로 어느 책의 진행률인지 항상 명시. 진행바 직접 클릭(0초)도 cid를 함께 넘김.
function openProgressModal(cid,seconds){
  const book=getBooks().find(b=>b.cid===cid);
  if(!book){if(seconds>0){_swSeconds=0;}return;} // 대상 책이 없으면(정상 흐름에서 거의 발생 안 함) 조용히 무시
  _pgBookCid=book.cid;_pgSeconds=seconds||0;_pgUnit=book.unit||'pages';
  _pgStartVal=_pgUnit==='percent'?(book.percent||0):(book.pages||0);
  document.getElementById('pg-unit-pages').classList.toggle('on',_pgUnit==='pages');
  document.getElementById('pg-unit-percent').classList.toggle('on',_pgUnit==='percent');
  document.getElementById('pg-start-val').textContent=_pgUnit==='percent'?_pgStartVal+'%':_pgStartVal+'p';
  document.getElementById('pg-end-inp').value=_pgStartVal;
  const totalEl=document.getElementById('pg-total');
  totalEl.textContent=(_pgUnit==='pages'&&book.totalPages)?`총 ${book.totalPages}페이지`:'';
  const noteEl=document.getElementById('pg-note-inp');
  if(noteEl){
    noteEl.value='';
    noteEl.placeholder=pickRandom(['오늘 읽은 부분에서 기억나는 문장은? (선택)','인상 깊은 구절이 있었나요? (선택)','오늘 읽으며 든 생각을 남겨보세요 (선택)']);
  }
  // 완독확인 UI가 이전 열람에서 떠 있던 상태로 남지 않도록 저장버튼 초기 상태로 리셋
  const confirmEl=document.getElementById('pg-done-confirm');
  const actionsEl=document.getElementById('pg-modal-actions');
  if(confirmEl){confirmEl.style.display='none';confirmEl.innerHTML='';}
  if(actionsEl){
    actionsEl.innerHTML=`<button class="mbtn cancel" onclick="closeModal('progress-modal')">취소</button>
      <button class="mbtn ok" onclick="confirmProgress()">저장</button>`;
  }
  openModal('progress-modal');
  setTimeout(()=>document.getElementById('pg-end-inp').focus(),100);
}
// ── 일자별 콘텐츠 진행률 로그 (감상달력용) — 진행률 저장 시점에만 기록됨.
// reading_daily_log→content_daily_log로 통합, 책 전용에서 책/드라마/영화 공용으로 확장.
// 같은 날 여러 세션(스톱워치 여러 번)이면 client_id를 date_key+cid로 고정해 upsert로 누적.
function getContentDailyLog(dk){return S.get(S.key('cdlog',dk))||[];}
function saveContentDailyLog(dk,arr){
  S.set(S.key('cdlog',dk),arr);
  S.set(S.key('cdlog_pending',dk),true);
  autoSync('cdlog',dk);
}
// unit: 'pages'|'percent'(책), 'episode'(드라마), 'minute'(영화). unitAfter=그날 도달한 진행값(percent 제외).
function logContentDaily(cid,dk,amountRead,seconds,unit,percentAfter,unitAfter){
  const logs=getContentDailyLog(dk);
  const cidKey='cdlog_'+dk+'_'+cid;
  const idx=logs.findIndex(l=>l.cid===cidKey);
  if(idx>=0){
    logs[idx].amountRead=(logs[idx].amountRead||0)+amountRead;
    logs[idx].seconds=(logs[idx].seconds||0)+(seconds||0);
    logs[idx].dAmt=(logs[idx].dAmt||0)+amountRead;logs[idx].dSec=(logs[idx].dSec||0)+(seconds||0);
    logs[idx].unit=unit;
    logs[idx].percentAfter=percentAfter;
    logs[idx].unitAfter=unitAfter;
  }else{
    logs.push({cid:cidKey,contentCid:cid,unit:unit,amountRead:amountRead,seconds:seconds||0,percentAfter:percentAfter,unitAfter:unitAfter,created:Date.now(),dAmt:amountRead,dSec:seconds||0});
  }
  saveContentDailyLog(dk,logs);
}
// 진행률 로그 올리기(감사 P2-6, 5단계 5-7) — 같은 날 같은 작품의 로그는 기기가 달라도 cid가 같아서(cdlog_<날짜>_<작품>),
// 예전엔 각 기기가 자기 기기에서 쌓은 합계로 서버를 덮어써 다른 기기에서 읽은 양·시간이 사라졌음.
// 이제 기기마다 '아직 안 올린 증가분'(dAmt·dSec)을 따로 들고 있다가, 올릴 때 서버의 현재 값에 더해서 올림.
// 증가분 필드가 없는 옛 대기 로그는 예전 방식(기기 합계 그대로)으로 올림.
async function syncContentDailyLogUp(dk){
  const logs=getContentDailyLog(dk);
  if(!logs.length)return true;
  const withDelta=logs.filter(l=>l.dAmt!=null||l.dSec!=null);
  let server={};
  if(withDelta.length){
    const inList=withDelta.map(l=>encodeURIComponent(l.cid)).join(',');
    const rows=await supaFetch(`content_daily_log?client_id=in.(${inList})&select=client_id,amount_read,seconds`);
    if(!Array.isArray(rows))return false; // 서버 값을 모르면 합칠 수 없으니 다음에 다시
    rows.forEach(r=>{server[r.client_id]=r;});
  }
  const sent=logs.map(l=>{
    const hasDelta=l.dAmt!=null||l.dSec!=null;
    const sv=server[l.cid];
    const amt=hasDelta?((sv?sv.amount_read||0:0)+(l.dAmt||0)):(l.amountRead||0);
    const sec=hasDelta?((sv?sv.seconds||0:0)+(l.dSec||0)):(l.seconds||0);
    return {l,amt,sec,dAmt:l.dAmt||0,dSec:l.dSec||0};
  });
  const ok=await supaUpsert('content_daily_log','client_id',sent.map(({l,amt,sec})=>({
    date_key:dk,content_cid:l.contentCid,unit:l.unit,amount_read:amt,
    percent_after:(l.unit==='percent'?l.percentAfter:null),
    unit_after:(l.unit!=='percent'?l.unitAfter:null),
    seconds:sec,created:l.created,client_id:l.cid
  })));
  if(ok){
    // 올린 만큼만 증가분에서 빼고(올리는 사이 새로 쌓인 건 남김) 로컬 합계를 서버 값으로 맞춤
    const cur=getContentDailyLog(dk);
    sent.forEach(({l,amt,sec,dAmt,dSec})=>{
      const c=cur.find(x=>x.cid===l.cid);if(!c)return;
      const restA=(c.dAmt||0)-dAmt,restS=(c.dSec||0)-dSec;
      c.amountRead=amt+restA;c.seconds=sec+restS;c.dAmt=restA;c.dSec=restS;
    });
    S.set(S.key('cdlog',dk),cur);
  }
  return ok;
}
// _rdProgressLabel — 콘텐츠 감상달력(renderWatchCalDetail)의 책 진행률 표시에서도 재사용.
function _rdProgressLabel(unit,percentAfter,pagesAfter){
  if(unit==='percent')return (percentAfter!=null?percentAfter:0)+'%';
  return (pagesAfter!=null?pagesAfter:0)+'p';
}
// 카테고리별 일일 진행 로그(dailyLog)를 "35% · +5%" 같은 한 줄 텍스트로 변환 — 일자별 상세화면(renderWcalDayDetail)과
// 코멘트 모아보기(_chNoteRowHtml)가 동일 포맷을 쓰도록 공용 헬퍼로 분리.
function _chDailyLogMetaText(cat,log){
  if(!log)return '';
  let progText='',amountText='';
  if(cat==='book')progText=_rdProgressLabel(log.unit,log.percent_after,log.unit_after);
  else if(log.unit_after!=null)progText=cat==='drama'?`${log.unit_after}화`:`${log.unit_after}분`;
  amountText=log.amount_read>0?(log.unit==='percent'?`+${log.amount_read}%`:`+${log.amount_read}${cat==='drama'?'화':(cat==='book'?'p':'분')}`):'';
  return [progText,amountText].filter(Boolean).join(' · ');
}
// 코멘트 모아보기 전용 — 독서는 증감률+감상시간, 드라마/영화는 감상시간만 노출.
// _chDailyLogMetaText(상세화면과 공용)는 그대로 두고, 이 시트에서만 카테고리별로 항목을 추리는 얇은 래퍼.
function _chNoteMetaText(cat,log){
  if(!log)return '';
  const timeText=log.timeText||'';
  if(cat==='book'){
    const progAmount=_chDailyLogMetaText(cat,log);
    return [progAmount,timeText].filter(Boolean).join(' · ');
  }
  return timeText;
}
// ── 감상 캘린더 (실제로 본 날짜에 포스터를 꽂는 달력형 뷰. 콘텐츠 모아보기(카테고리별 리스트)와는 별개 기능) ──
// 데이터 소스: 새 테이블 없이 기존 리듬 기록을 그대로 사용.
//  - 드라마/영화: rhythm_blocks(cat='enjoy', text="드라마 - 제목"/"영화 - 제목")의 date_key가 곧 감상일.
//  - 책: rhythm_blocks(cat='enjoy', text="독서 - 제목")도 동일 — 스톱워치 종료 시 자동 기록되던 그 블록.
//  - 음악: 리듬 기록이 없으므로 contents(cat='music')의 startDate(=등록일=감상일 개념)를 그 날의 기록으로 사용.
const WCAL_CAT_META={
  drama:{label:'드라마',icon:'ti-device-tv',color:'rgba(var(--pal-pink-rgb),1)'},
  movie:{label:'영화',icon:'ti-movie',color:'rgba(var(--pal-sky-rgb),1)'},
  book:{label:'책',icon:'ti-book',color:'rgba(var(--pal-yellow-rgb),1)'},
  music:{label:'음악',icon:'ti-music',color:'rgba(var(--pal-lime-rgb),1)'}
};
let _wcalDate=new Date();
let _wcalFilter='all';
let _wcalByDate={}; // 이번 달 집계 캐시: {dk: [{cat,title,poster}, ...]}
let _wcalSelectedDk=null;
let _wcalCollapsed=false; // 달력 접기/펼치기 — 접으면 이번 주 7칸만, 펼치면 월 전체 그리드
// 서버의 수동 추가분을 먼저 내려받고, 그 결과와 무관하게 로컬 데이터로 즉시 1차 렌더(체감 속도용) — 공통 로직이라 헬퍼로 뽑음
function _wcalRefresh(){
  const mk=monthKey(_wcalDate);
  const prevMk=monthKey(new Date(_wcalDate.getFullYear(),_wcalDate.getMonth()-1,1));
  // 감상 메모가 contents.notes[]로 통합되어 서버 반영을 위해 contents도 함께 내려받음.
  // 정주행 등으로 지난달에 걸친 항목의 메모도 있을 수 있어 이전 달도 함께.
  Promise.all([syncWcalManualDown(mk),syncContentsDown(mk),syncContentsDown(prevMk)]).then(loadAndRenderWatchCal);
  loadAndRenderWatchCal();
}
function wcalMonthShift(delta){
  _wcalDate.setMonth(_wcalDate.getMonth()+delta);
  _wcalSelectedDk=null;
  if(_wcalCollapsed)wcalToggleCollapse(); // 다른 달로 이동하면 '이번 주' 개념이 어긋나므로 자동으로 펼침 상태로 복귀
  _wcalRefresh();
}
function wcalSetFilter(cat){
  _wcalFilter=cat;
  renderWatchCalGrid();
  renderWatchCalWeekRow();
  renderWcalFilterChips();
  renderWatchCalDetail();
}
// 드라마 검색은 TMDB tv 엔드포인트를 그대로 쓰므로(searchTMDB), 예능/시사교양처럼 tv로 등록된 프로그램도
// 이미 'drama' 카테고리로 함께 검색·저장됨 — 감상 캘린더도 별도 처리 없이 그대로 포섭.
async function loadAndRenderWatchCal(){
  const y=_wcalDate.getFullYear(),m=_wcalDate.getMonth();
  const mk=y+'-'+String(m+1).padStart(2,'0');
  const prevMk=monthKey(new Date(y,m-1,1));
  _wcalByDate={};
  const push=(dk,item)=>{if(!_wcalByDate[dk])_wcalByDate[dk]=[];_wcalByDate[dk].push(item);};
  await ensureDaysCached('rblocks',mk+'-01',mk+'-'+String(new Date(y,m+1,0).getDate()).padStart(2,'0')); // 6-1: 그 달 리듬 사본 채우기

  // 드라마/영화/독서 — 리듬 블록에서 그 달(+말일 자정 넘어간 전날 몫 보정용으로 prevMk 말일도 포함) 수집
  const daysInMonth=new Date(y,m+1,0).getDate();
  for(let d=1;d<=daysInMonth;d++){
    const dk=`${mk}-${String(d).padStart(2,'0')}`;
    getRhythmBlocks(dk).forEach(b=>{
      if(b.cat!=='enjoy'||!b.text)return;
      let cat=null,title=null;
      if(b.text.startsWith('드라마 - ')){cat='drama';title=b.text.slice(6);}
      else if(b.text.startsWith('영화 - ')){cat='movie';title=b.text.slice(5);}
      else if(b.text.startsWith('독서 - ')){cat='book';title=b.text.slice(5);}
      if(!cat)return;
      // cid는 리듬블록에 이미 저장된 contentCid를 그대로 사용(제목 매칭 경유 안 함) — 동명 콘텐츠/제목 변경 시에도 정확한 콘텐츠로 연동됨
      push(dk,{cat,title,cid:b.contentCid||null});
    });
  }
  // 음악 — contents(등록=감상일) 이번 달분
  getContents(mk).filter(c=>c.cat==='music'&&c.startDate).forEach(c=>{
    push(c.startDate,{cat:'music',title:c.title,poster:c.poster,cid:c.cid||null});
  });
  // 영화 — 극장 관람 등 리듬 기록 없이 콘텐츠탭에만 등록되는 경우가 잦아, 리듬 블록으로 한 번도 안 잡힌 영화는
  // contents의 종료일(없으면 시작일)로 폴백. 리듬 기록이 있는 영화는 그 실제 감상일이 더 정확하므로 폴백 대상에서 제외.
  const moviesCapturedByRhythm=new Set();
  Object.values(_wcalByDate).forEach(list=>list.forEach(it=>{if(it.cat==='movie')moviesCapturedByRhythm.add(it.title);}));
  getContentsWithCarry(mk).filter(c=>c.cat==='movie').forEach(c=>{
    if(moviesCapturedByRhythm.has(c.title))return;
    const fallbackDk=c.endDate||c.startDate;
    if(fallbackDk&&fallbackDk.slice(0,7)===mk)push(fallbackDk,{cat:'movie',title:c.title});
  });

  // 수동 추가분(드라마/책) — 자동 수집(리듬 기록)이 못 잡는 사각지대(오디오북 미등록, TV 감상탭 미입력 등) 보충용
  getWcalManual(mk).forEach(it=>push(it.dk,{cat:it.cat,title:it.title}));

  // 포스터/상태 매칭 — 드라마/영화/책은 같은 제목의 콘텐츠 항목(이번 달+전월, 진행중 포함)에서 poster/status를 찾아 붙임
  // cid도 함께 매칭해 붙임 — 콘텐츠탭 등록 원본과 연결해야 일자별 코멘트(cid 기준)를 저장할 수 있음
  const posterByTitle={},cidByTitle={},statusByTitle={};
  getContentsWithCarry(mk).forEach(c=>{
    if(c.cat!=='music'&&c.title){posterByTitle[c.title]=c.poster||null;cidByTitle[c.title]=c.cid||null;statusByTitle[c.title]=c.status||null;}
  });
  Object.values(_wcalByDate).forEach(list=>list.forEach(it=>{
    // cid는 리듬블록에서 이미 정확히 채워진 경우(it.cid 존재) 덮어쓰지 않음 — 동명 콘텐츠/제목변경 시 오매칭 방지.
    // 수동추가분 등 cid가 아직 없는 항목만 제목기준으로 보강(기존 동작 유지).
    if(it.cat!=='music'){it.poster=posterByTitle[it.title]||null;if(!it.cid)it.cid=cidByTitle[it.title]||null;it.status=statusByTitle[it.title]||null;}
  }));

  // 한 날짜에 같은 제목이 여러 세션(리듬 블록)으로 중복 등록됐을 수 있으므로 날짜별로 제목+카테고리 기준 유일화
  Object.keys(_wcalByDate).forEach(dk=>{
    const seen=new Set();
    _wcalByDate[dk]=_wcalByDate[dk].filter(it=>{
      const key=it.cat+'|'+it.title;
      if(seen.has(key))return false;
      seen.add(key);return true;
    });
  });

  // 일자별 진행률 로그(content_daily_log) — 책은 기존 로그가, 드라마/영화는 2026-09-11 저장 시점부터의 로그가 매칭됨(과거분 소급 없음).
  // cid 기준으로 매칭하므로 cid가 없는 항목(수동추가분 등)은 진행률 없이 감상시간만 표시됨.
  const logRows=await supaFetch(`content_daily_log?date_key=gte.${mk}-01&date_key=lte.${mk}-31&order=created`)||[];
  const logsByDkCid={};
  logRows.forEach(r=>{
    if(!r.content_cid)return;
    const key=r.date_key+'|'+r.content_cid;
    logsByDkCid[key]=r; // 같은 날 같은 콘텐츠는 upsert로 이미 누적된 1행이므로 그대로 사용
  });
  Object.keys(_wcalByDate).forEach(dk=>{
    _wcalByDate[dk].forEach(it=>{
      if(!it.cid)return;
      it.dailyLog=logsByDkCid[dk+'|'+it.cid]||null;
    });
  });

  renderWatchCalHeader();
  renderWcalFilterChips();
  renderWatchCalGrid();
  renderWatchCalWeekRow();
  renderWatchCalDetail();
}
function renderWatchCalHeader(){
  const el=document.getElementById('wcal-month-label');
  if(el)el.textContent=`${_wcalDate.getFullYear()}년 ${String(_wcalDate.getMonth()+1).padStart(2,'0')}월`;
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
  if(it.poster)return `<img src="${safeUrl(it.poster)}" alt="">`;
  return `<div class="wcal-cat-fallback" style="background:${m.color};"><i class="ti ${m.icon}" aria-hidden="true"></i></div>`;
}
// 32x44 고정 크기 포스터(또는 카테고리색 폴백) — 하단 상세 목록과 추가시트 검색 목록에서 공통으로 씀
function _wcalPosterThumbHtml(cat,poster){
  const m=WCAL_CAT_META[cat];
  if(poster)return `<img src="${safeUrl(poster)}" style="width:32px;height:44px;border-radius:5px;object-fit:cover;flex-shrink:0;" />`;
  return `<div style="width:32px;height:44px;border-radius:5px;background:var(--card2);flex-shrink:0;display:flex;align-items:center;justify-content:center;"><i class="ti ${m.icon} ico-13" style="color:var(--tm);" aria-hidden="true"></i></div>`;
}
// 1개=꽉 채움 / 2개=위아래 반반 / 3개=위 하나 크게+아래 좌우 둘 / 4개=2x2, 5개~=+N — 찌그러뜨리지 않고 각 조각도 object-fit:cover로 중앙 크롭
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
  const startWeekday=monIdx(first); // 월요일 시작
  const daysInMonth=new Date(y,m+1,0).getDate();
  let html='';
  for(let i=0;i<startWeekday;i++)html+='<div class="wcal-cell"></div>';
  for(let d=1;d<=daysInMonth;d++){
    const dk=`${y}-${String(m+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
    const items=_wcalFilteredItems(dk);
    if(!items.length){html+=`<div class="wcal-cell"><div class="wcal-date-plain">${d}</div></div>`;continue;}
    const sel=dk===_wcalSelectedDk?' selected':'';
    html+=`<div class="wcal-cell"><div class="wcal-thumb${sel}" onclick="wcalSelectDay('${dk}')">${_wcalBuildThumb(items)}</div></div>`;
  }
  el.innerHTML=html;
}
// 달력 접기/펼치기 — 월 라벨 텍스트를 눌러 토글, 접으면 이번 주(오늘 기준 월~일) 7칸만 한 줄로
function wcalToggleCollapse(){
  _wcalCollapsed=!_wcalCollapsed;
  document.getElementById('wcal-grid').style.display=_wcalCollapsed?'none':'';
  document.getElementById('wcal-week-row').style.display=_wcalCollapsed?'':'none';
  renderWatchCalHeader(); // 라벨에 붙는 펼침/접힘 화살표 갱신
  if(_wcalCollapsed)renderWatchCalWeekRow();
}
// 접힌 상태의 주간 뷰 — 오늘이 속한 주(월~일) 7칸, 월 그리드와 같은 포스터 조합 로직(_wcalBuildThumb) 재사용
function renderWatchCalWeekRow(){
  const el=document.getElementById('wcal-week-row');if(!el)return;
  if(!_wcalCollapsed){el.innerHTML='';return;}
  const today=new Date();
  const dow=monIdx(today); // 월요일 시작 기준 요일 인덱스
  const monday=new Date(today);monday.setDate(today.getDate()-dow);
  let html='';
  for(let i=0;i<7;i++){
    const d=new Date(monday);d.setDate(monday.getDate()+i);
    const dk=dateKey(d);
    const items=_wcalFilteredItems(dk);
    const isToday=dateKey(today)===dk;
    const sel=dk===_wcalSelectedDk?' selected':'';
    const dayNum=d.getDate();
    if(!items.length){
      html+=`<div class="wcal-week-cell${isToday?' today':''}"><div class="wcal-date-plain">${dayNum}</div></div>`;
    }else{
      html+=`<div class="wcal-week-cell${isToday?' today':''}"><div class="wcal-thumb${sel}" onclick="wcalSelectDay('${dk}')">${_wcalBuildThumb(items)}</div></div>`;
    }
  }
  el.innerHTML=html;
}
// 하단 상세 — mr-card/mr-sec-title 톤(포스터+제목+메타 한 줄)
// 각 항목에 코멘트 아이콘 노출 — cid가 있는 항목만 코멘트 작성 가능(콘텐츠탭 등록 원본 기준으로만 연결)
function renderWatchCalDetail(){
  const el=document.getElementById('wcal-detail');if(!el)return;
  if(!_wcalSelectedDk){el.innerHTML='';return;}
  const items=_wcalFilteredItems(_wcalSelectedDk);
  if(!items.length){el.innerHTML='';return;}
  const dispDate=parseInt(_wcalSelectedDk.slice(5,7),10)+'월 '+parseInt(_wcalSelectedDk.slice(8,10),10)+'일';
  const dk=_wcalSelectedDk;
  const dayRblocks=getRhythmBlocks(dk);
  const catPrefix={drama:'드라마 - ',movie:'영화 - ',book:'독서 - '};
  const rows=items.map((it,idx)=>{
    const m=WCAL_CAT_META[it.cat];
    const posterHtml=_wcalPosterThumbHtml(it.cat,it.poster);
    const hasNote=it.cid&&!!getWcalNoteFor(it.cid,dk);
    const noteBtnHtml=it.cid?`<span class="wcal-note-icon${hasNote?' has':''}" onclick="openWcalNoteInput('${it.cid}','${dk}',${idx})" title="코멘트"><i class="ti ti-message-circle ico-sz-13" aria-hidden="true"></i></span>`:'';
    const statusBadgeHtml=it.status==='watching'?'<span class="wcal-status-badge watching">진행중</span>':(it.status==='done'?'<span class="wcal-status-badge done">완결</span>':(it.status==='stopped'?'<span class="wcal-status-badge stopped">중단</span>':''));
    const noteRowHtml=`<div id="wcal-note-row-${idx}"></div>`;
    // 감상시간 — 리듬블록(그날 세션 시작~종료). 음악은 리듬블록 기반이 아니라 제외.
    let timeText='';
    if(catPrefix[it.cat]){
      const target=catPrefix[it.cat]+it.title;
      const sessionBlocks=dayRblocks.filter(b=>b.cat==='enjoy'&&b.text===target);
      const sessionRanges=sessionBlocks.map(b=>`${b.start}-${b.end}`);
      // 자정을 넘긴 세션(예: 22:59 시작~00:22 종료)은 end<start가 되어 음수가 나오므로 +1440 보정 — 취침시간 계산 등과 동일 패턴.
      const totalMin=sessionBlocks.reduce((sum,b)=>{let m=toMin(b.end)-toMin(b.start);if(m<0)m+=1440;return sum+Math.max(0,m);},0);
      if(sessionRanges.length)timeText=`${sessionRanges.join(', ')} (총 ${totalMin}분)`;
    }
    // 진행률 — content_daily_log(책은 기존 로그, 드라마/영화는 2026-09-11부터의 신규 로그만 존재).
    const log=it.dailyLog;
    const progAmountText=_chDailyLogMetaText(it.cat,log);
    const metaLine=[progAmountText,timeText].filter(Boolean).join(' · ');
    const metaHtml=metaLine?`<div style="font-size:var(--dow-label-size);color:var(--ts);margin-top:2px;">${metaLine}</div>`:'';
    // 독서 전용 공유카드 — 구 독서달력(폐기)에 있던 진입점을 여기로 이전. 그날 진행률 로그(dailyLog)가 있는 책만 노출.
    const shareBtnHtml=(it.cat==='book'&&log)?`<span onclick="event.stopPropagation();openTodayReadingShareModal('${it.cid}','${log.unit}',${log.percent_after!=null?log.percent_after:'null'},${log.unit_after!=null?log.unit_after:'null'},${log.seconds||0},'${dk}')" title="공유 이미지" style="cursor:pointer;color:var(--ts);opacity:0.75;flex-shrink:0;padding:4px;"><i class="ti ti-share-2 ico-sz-14" aria-hidden="true"></i></span>`:'';
    return `<div style="padding:7px 0;">
      <div style="display:flex;align-items:center;gap:10px;">
        ${posterHtml}
        <div style="flex:1;min-width:0;">
          <div style="font-size:var(--main-text-size);color:var(--tp);font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(it.title)}</div>
          <div style="font-size:var(--dow-label-size);color:var(--ts);margin-top:2px;">${m.label}</div>
          ${metaHtml}
        </div>
        <div style="display:flex;flex-direction:column;align-items:flex-end;gap:5px;flex-shrink:0;">
          ${statusBadgeHtml||'<span></span>'}
          <div style="display:flex;align-items:center;gap:2px;">${shareBtnHtml}${noteBtnHtml}</div>
        </div>
      </div>
      ${noteRowHtml}
    </div>`;
  }).join('');
  el.innerHTML=`<div class="mr-card" style="margin-top:16px;padding-top:14px;border:none;border-top:1px dashed var(--card-b);border-radius:0;background:transparent;">
    <div class="mr-sec-title" style="margin-bottom:6px;">${dispDate} — ${items.length}개</div>
    ${rows}
  </div>`;
  // 기존에 작성된 코멘트가 있으면 접힌 상태로 미리 보여줌
  items.forEach((it,idx)=>{
    if(!it.cid)return;
    const note=getWcalNoteFor(it.cid,dk);
    if(note)renderWcalNoteRow(idx,it.cid,dk,note,false);
  });
}
function wcalSelectDay(dk){
  _wcalSelectedDk=(_wcalSelectedDk===dk)?null:dk;
  renderWatchCalGrid();
  renderWatchCalDetail();
}

// ── 일자별 감상 코멘트 (콘텐츠탭 등록 원본의 cid 기준으로만 연결 — 별점/총평(contents.review)과는 별개의 가벼운 기록) ──
// 저장 위치: contents 항목 자체의 notes[] 배열(구 goal_notes/wcal_note 월별 저장소에서 통합).
// note 형태: {dk,title,cat,text,time,updatedAt} — cid는 소속된 contents 항목으로 이미 결정되므로 note 자체엔 저장 안 함.
// 특정 cid+날짜에 남긴 코멘트 하나 조회(같은 cid+날짜는 1개로 취급 — 그날 감상에 대한 메모는 계속 이어 써서 수정하는 형태)
function getWcalNoteFor(cid,dk){
  const found=_findContentByCidNearMk(cid,dk.slice(0,7));
  if(!found)return null;
  const c=found.list[found.idx];
  return (c.notes||[]).find(n=>n.dk===dk)||null;
}
// 코멘트 입력창을 해당 항목 자리에 펼침(작성/수정 겸용) — 이미 있으면 기존 텍스트를 채워 수정 모드로 시작
function openWcalNoteInput(cid,dk,idx){
  const existing=getWcalNoteFor(cid,dk);
  const rowEl=document.getElementById('wcal-note-row-'+idx);
  if(!rowEl)return;
  rowEl.innerHTML=`<div style="margin-top:8px;">
    <textarea id="wcal-note-inp-${idx}" class="rhythm-memo-inp" style="margin-bottom:8px;min-height:44px;" placeholder="오늘 본 것에서 인상적이었던 순간을 가볍게 남겨보세요">${escapeHtml(existing?existing.text:'')}</textarea>
    <div style="display:flex;gap:8px;">
      <button onclick="saveWcalNote('${cid}','${dk}',${idx})" style="flex:1;padding:9px;border-radius:10px;border:none;background:var(--pal-mauvepink);color:#fff;font-size:var(--dow-label-size);font-weight:600;">저장</button>
      ${existing?`<button onclick="deleteWcalNote('${cid}','${dk}',${idx})" style="padding:9px 14px;border-radius:10px;border:1px solid var(--card-b);background:var(--card);color:var(--ts);font-size:var(--dow-label-size);">삭제</button>`:''}
    </div>
  </div>`;
}
function saveWcalNote(cid,dk,idx){
  const inp=document.getElementById('wcal-note-inp-'+idx);
  if(!inp)return;
  const text=inp.value.trim();
  if(!text)return;
  const found=_findContentByCidNearMk(cid,dk.slice(0,7));
  if(!found)return;
  const c=found.list[found.idx];
  if(!c.notes)c.notes=[];
  const item=(_wcalByDate[dk]||[]).find(it=>it.cid===cid);
  const i=c.notes.findIndex(n=>n.dk===dk);
  const now=new Date();
  const time=i>=0&&c.notes[i].time?c.notes[i].time:(String(now.getHours()).padStart(2,'0')+':'+String(now.getMinutes()).padStart(2,'0')); // 최초 작성 시각 고정 — 수정해도 바뀌지 않음
  const entry={dk,title:item?item.title:c.title,cat:item?item.cat:c.cat,text,time,updatedAt:Date.now()}; // poster는 저장 안 함 — contents가 원본, 표시할 때 항상 최신 값을 조회
  if(i>=0)c.notes[i]=entry;else c.notes.push(entry);
  saveContents(found.mk,found.list);
  renderWcalNoteRow(idx,cid,dk,entry,false);
  refreshOtherContentHubViews(); // 월별 아카이브 그리드/코멘트 모아보기가 열려있으면 즉시 반영
}
function deleteWcalNote(cid,dk,idx){
  const found=_findContentByCidNearMk(cid,dk.slice(0,7));
  if(!found)return;
  const c=found.list[found.idx];
  c.notes=(c.notes||[]).filter(n=>n.dk!==dk);
  saveContents(found.mk,found.list);
  const rowEl=document.getElementById('wcal-note-row-'+idx);
  if(rowEl)rowEl.innerHTML='';
  refreshOtherContentHubViews();
}
// 저장 완료 후 읽기 모드로 접어서 보여줌(다시 탭하면 openWcalNoteInput으로 수정 모드 재진입)
function renderWcalNoteRow(idx,cid,dk,note,editing){
  const rowEl=document.getElementById('wcal-note-row-'+idx);
  if(!rowEl)return;
  rowEl.innerHTML=`<div class="wcal-note-display" onclick="openWcalNoteInput('${cid}','${dk}',${idx})">${escapeHtml(note.text)}</div>`;
}

// ── 감상 기록 수동 추가분 — 등록 UI는 삭제됨. 과거에 이미 저장된 데이터를 감상 캘린더가 계속 읽고 동기화하기 위해 이 저장소 접근 함수만 유지.
// 저장 위치: 새 테이블 없이 goal_notes를 wchallenge와 동일한 범용 저장소 패턴으로 재사용.
// key: 'wcal_manual_YYYY-MM', lines: [{cat,title,dk},...] — 월별로 나눠 저장해 한 항목이 비대해지지 않게 함.
function getWcalManual(mk){return S.get('wcal_manual_'+mk)||[];}
async function syncWcalManualDown(mk){
  const key='wcal_manual_'+mk;
  const pendingKey='wcal_manual_pending_'+mk;
  if(S.get(pendingKey)){
    await supaUpsert('goal_notes','note_key',[{note_key:key,lines:S.get(key)||[]}]);
    S.set(pendingKey,false);
    return;
  }
  const rows=await supaFetch(`goal_notes?note_key=eq.${encodeURIComponent(key)}`);
  if(!rows)return;
  if(!rows.length){
    const local=S.get(key);
    if(local&&local.length)await supaUpsert('goal_notes','note_key',[{note_key:key,lines:local}]);
    return;
  }
  S.set(key,rows[0].lines);
}

// ── 콘텐츠 허브 — 월별 아카이브 (가로 스크롤 월 칩 + 선택된 달의 포스터 그리드가 그 자리 아래로 펼쳐짐) ──
// 클릭식 아코디언이 아니라, 항상 하나의 달이 펼쳐져 있는 상태(열 때는 당월) — 다른 칩을 누르면 펼쳐진 내용만 바뀜
let _chArchiveMk=null;
let _cmrByCatCache=null; // 그리드 토글 갱신 시 재조회 없이 쓰기 위한 캐시 — chExpandMonth에서 채움
function renderChHubMonthBanners(){
  const el=document.getElementById('ch-month-banner-row');if(!el)return;
  const now=new Date();
  let html='';
  for(let i=0;i<12;i++){
    const d=new Date(now.getFullYear(),now.getMonth()-i,1);
    const mk=monthKey(d);
    const label=(d.getMonth()+1)+'월';
    const on=mk===_chArchiveMk?' on':'';
    html+=`<div class="ch-month-banner-chip${on}" onclick="chExpandMonth('${mk}')">${label}</div>`;
  }
  el.innerHTML=html;
}
// 선택된 달의 콘텐츠 목록(월간 카테고리별 집계) — renderContentAsGridHtml이 각 항목 코멘트 아이콘에 완결 총평+감상 중 메모를 함께 보여줌
// 그리드형으로 통일 — 리스트형(renderContentByCatHtml)은 실사용 저조로 완전 제거, 음악도 원래부터 항상 그리드였음
// 콘텐츠허브 내에서 감상 기록이 바뀔 때(스톱워치 종료, 진행률 저장, 완결 전환, 감상 캘린더의
// 감상메모 등록/수정/삭제) 호출 — 콘텐츠허브 안의 여러 뷰가 같은 contents.notes[]를 각자 따로
// 그리기 때문에, 한 곳에서 메모를 바꾸면 다른 곳(월별 아카이브 그리드, 코멘트 모아보기)은
// 나갔다 들어오기 전엔 반영이 안 되던 문제가 있었음(감상 캘린더의 wcal-note 저장이
// 이 함수를 안 쓰고 있던 게 원인). 각 뷰는 현재 열려있을 때만 갱신 — 닫혀있으면 다음에 열 때
// 어차피 새로 불러오므로 불필요한 연산 방지.
function refreshContentHubViews(){
  if(!document.getElementById('content-hub-ov')?.classList.contains('on'))return;
  loadAndRenderWatchCal();
  if(_chArchiveMk)chExpandMonth(_chArchiveMk); // 월별 아카이브 그리드가 펼쳐져 있으면 같은 달 기준으로 다시 그림
  if(document.getElementById('content-note-timeline-sheet')?.classList.contains('on'))renderContentNoteTimeline();
}
// 감상 캘린더 자체(감상메모를 방금 입력한 그 화면)는 이미 로컬에서 갱신돼 있으므로 제외하고,
// 콘텐츠허브 안의 "다른" 노출 영역(월별 아카이브 그리드, 코멘트 모아보기)만 갱신할 때 씀 —
// 감상 캘린더에서 감상메모를 등록/수정/삭제한 직후처럼, 그 화면을 무겁게(서버 재조회 포함) 다시
// 그릴 필요 없이 다른 곳만 최신 상태로 맞추면 되는 경우.
function refreshOtherContentHubViews(){
  if(!document.getElementById('content-hub-ov')?.classList.contains('on'))return;
  if(_chArchiveMk)chExpandMonth(_chArchiveMk);
  if(document.getElementById('content-note-timeline-sheet')?.classList.contains('on'))renderContentNoteTimeline();
}
function chExpandMonth(mk){
  _chArchiveMk=mk;
  renderChHubMonthBanners();
  const el=document.getElementById('ch-month-archive-grid');if(!el)return;
  const [y,mo]=mk.split('-').map(Number);
  const byCat=computeContentMonthlyByCat(y,mo-1);
  _cmrByCatCache=byCat; // 그리드 모드의 코멘트 토글 갱신이 이 캐시를 참조함
  el.innerHTML=renderContentAsGridHtml(byCat);
}

// ── 콘텐츠 허브 — 코멘트 모아보기(타임라인, 읽기 전용) — 콘텐츠 허브 상단 타임라인 아이콘으로 진입 ──
// 완결 코멘트(contents.review+stars, 작품당 1개)와 감상 메모(wcal_note, 날짜당 여러 개)를 함께 모아 보여줌.
// 날짜순: 완결 코멘트는 카드, 감상 메모는 그 아래 곁가지로 — 시간 흐름이 기준축.
// 작품별: 작품 카드 하나에 완결 총평 + 그 작품에 남긴 감상 메모들을 날짜순으로 접어 넣음 — 작품이 기준축.
let _chSelectedMonth=monthKey(new Date()); // 코멘트 모아보기 — 현재 선택된 월(YYYY-MM), 칩으로 전환
// 선택된 월 하나만 수집(효율성 — 전체 기간을 한번에 불러오지 않음)
// finals(완결 총평)·notes(감상 메모)·logs(일자별 진행률+감상시간)를 함께 반환
async function _chCollectNoteSource(mk){
  mk=mk||_chSelectedMonth;
  await syncMonthRange(parseInt(mk.slice(0,4),10),parseInt(mk.slice(5,7),10)-1); // 그 달 콘텐츠/리듬블록을 로컬에 채워둠(달력과 동일한 소스)
  const finals=[]; // {cid,cat,title,poster,stars,review,dk} — status가 done/stopped(=완결 처리됨)인 작품 전부 포함,
  // review/stars는 있을 수도 없을 수도 있음(완결 배지 판정은 status 기준, 총평 텍스트 유무와 별개)
  const notes=[]; // {cid,cat,title,dk,text,updatedAt} — poster는 저장 안 하므로 소속 contents 항목의 값을 붙임
  const contentByCid={}; // cid → {cat,title,poster} — 로그 병합 시 제목/포스터 조회용
  // 이월분(지난달에 시작해 이번 달에 완결/감상한 작품)까지 함께 읽고,
  // 어느 달 칩에 나올지는 저장된 달이 아니라 실제 날짜(완결일·메모 날짜)로 판단.
  getContentsWithCarry(mk).forEach(c=>{
    const finalDk=c.endDate||c.startDate||'';
    if(c.cat!=='music'&&isFinishedStatus(c.status)&&finalDk.slice(0,7)===mk){
      finals.push({cid:c.cid,cat:c.cat,title:c.title,poster:c.poster||null,stars:c.stars||0,review:c.review||'',dk:finalDk});
    }
    (c.notes||[]).forEach(n=>{if((n.dk||'').slice(0,7)===mk)notes.push({...n,cid:c.cid,poster:c.poster||null});});
    if(c.cid)contentByCid[c.cid]={cat:c.cat,title:c.title,poster:c.poster||null};
  });
  // 일자별 진행률 로그(content_daily_log) — 감상달력 일자별 상세화면(renderWcalDayDetail)과 동일한 소스.
  // 코멘트(리뷰/메모) 없이 진행률만 기록된 날도 모아보기에 나오도록 별도 배열로 수집.
  const daysInMonth=new Date(parseInt(mk.slice(0,4),10),parseInt(mk.slice(5,7),10),0).getDate();
  const fromDk=`${mk}-01`,toDk=`${mk}-${pad(daysInMonth)}`;
  const logRows=await supaFetch(`content_daily_log?date_key=gte.${fromDk}&date_key=lte.${toDk}&order=date_key`)||[];
  // 카테고리별 감상시간(리듬블록) — 독서/드라마/영화는 그날의 enjoy 리듬블록 합산 시간을 구해 로그에 얹음.
  // 독서: 증감률+시간, 드라마/영화: 시간만 노출 — 표시 여부는 렌더 함수(_chDailyLogMetaText)에서 처리.
  const catPrefix={drama:'드라마 - ',movie:'영화 - ',book:'독서 - '};
  const timeCache={}; // dk|cid -> "HH:MM-HH:MM, ... (총 N분)"
  const blocksByDk={}; // 이월 작품까지 훑으므로 같은 날 리듬블록을 작품마다 다시 읽지 않도록 날짜별로 한 번만 읽음
  function timeTextFor(dk,cat,title){
    const key=dk+'|'+cat+'|'+title;
    if(timeCache[key]!==undefined)return timeCache[key];
    if(!catPrefix[cat]){timeCache[key]='';return '';}
    const target=catPrefix[cat]+title;
    const dayBlocks=blocksByDk[dk]||(blocksByDk[dk]=getRhythmBlocks(dk));
    const sessionBlocks=dayBlocks.filter(b=>b.cat==='enjoy'&&b.text===target);
    const sessionRanges=sessionBlocks.map(b=>`${b.start}-${b.end}`);
    const totalMin=sessionBlocks.reduce((sum,b)=>{let m=toMin(b.end)-toMin(b.start);if(m<0)m+=1440;return sum+Math.max(0,m);},0);
    const text=sessionRanges.length?`${sessionRanges.join(', ')} (총 ${totalMin}분)`:'';
    timeCache[key]=text;
    return text;
  }
  const logs=[]; // {cid,cat,title,poster,dk,unit,percent_after,unit_after,amount_read,seconds,timeText}
  logRows.forEach(r=>{
    if(!r.content_cid)return;
    const c=contentByCid[r.content_cid];
    if(!c)return; // 이번 수집 범위(이 달)에 없는 콘텐츠의 로그는 제외
    logs.push({cid:r.content_cid,cat:c.cat,title:c.title,poster:c.poster,dk:r.date_key,unit:r.unit,percent_after:r.percent_after,unit_after:r.unit_after,amount_read:r.amount_read,seconds:r.seconds,timeText:timeTextFor(r.date_key,c.cat,c.title)});
  });
  // 로그가 없어도(진행률 미기록) 리듬블록만으로 감상한 날이 있을 수 있음 — 그 날짜도 시간만으로 항목 생성.
  const loggedKeys=new Set(logs.map(l=>l.dk+'|'+l.cid));
  Object.keys(contentByCid).forEach(cid=>{
    const c=contentByCid[cid];
    if(!catPrefix[c.cat])return; // 음악 등 리듬블록 기반이 아닌 카테고리는 제외
    const target=catPrefix[c.cat]+c.title;
    for(let d=1;d<=daysInMonth;d++){
      const dk=`${mk}-${pad(d)}`;
      const key=dk+'|'+cid;
      if(loggedKeys.has(key))continue;
      const t=timeTextFor(dk,c.cat,c.title);
      if(!t)continue;
      logs.push({cid,cat:c.cat,title:c.title,poster:c.poster,dk,unit:null,percent_after:null,unit_after:null,amount_read:0,seconds:0,timeText:t});
    }
  });
  return {finals,notes,logs};
}
let _chNoteTimelineView='date';
function openContentNoteTimeline(){
  _chSelectedMonth=monthKey(new Date()); // 열 때마다 이번 달로 초기화
  renderChNoteMonthChips();
  openSheet('content-note-timeline-sheet');
  renderContentNoteTimeline();
}
// 최근 6개월치 칩만 노출 — 그 밖의 달은 이 시트에서 보지 않음(전체기간 로딩 대신 월별 조회로 전환)
function renderChNoteMonthChips(){
  const wrap=document.getElementById('ch-note-timeline-month-chips');if(!wrap)return;
  const now=new Date();
  wrap.innerHTML='';
  for(let i=5;i>=0;i--){
    const d=new Date(now.getFullYear(),now.getMonth()-i,1);
    const mk=monthKey(d);
    const chip=document.createElement('div');
    chip.className='m-chip'+(mk===_chSelectedMonth?' active':'');
    chip.textContent=(d.getMonth()+1)+'월';
    chip.addEventListener('click',()=>{
      if(mk===_chSelectedMonth)return;
      _chSelectedMonth=mk;
      renderChNoteMonthChips();
      renderContentNoteTimeline();
    });
    wrap.appendChild(chip);
  }
  const activeChip=wrap.querySelector('.m-chip.active');
  if(activeChip)activeChip.scrollIntoView({behavior:'auto',block:'nearest',inline:'center'});
}
function switchNoteTimelineView(btn,view){
  _chNoteTimelineView=view;
  document.querySelectorAll('#content-note-timeline-sheet .rd-tab').forEach(t=>t.classList.remove('on'));
  btn.classList.add('on');
  renderContentNoteTimeline();
}
async function renderContentNoteTimeline(){
  const el=document.getElementById('content-note-timeline-list');if(!el)return;
  el.innerHTML='<div class="ch-note-tl-empty">불러오는 중...</div>';
  const {finals,notes,logs}=await _chCollectNoteSource();
  if(!finals.length&&!notes.length&&!logs.length){el.innerHTML='<div class="ch-note-tl-empty">아직 남긴 코멘트가 없어요</div>';return;}
  el.innerHTML=_chNoteTimelineView==='work'?_chRenderNoteTimelineByWork(finals,notes,logs):_chRenderNoteTimelineByDate(finals,notes,logs);
}
// 날짜순 뷰 — 날짜별로 묶어 최신순 정렬, 완결/감상 메모/진행률 로그를 대등한 라인 위에 점 색으로만 구분해 표시
function _chRenderNoteTimelineByDate(finals,notes,logs){
  const byDate={};
  const push=(dk,item)=>{if(!dk)return;if(!byDate[dk])byDate[dk]=[];byDate[dk].push(item);};
  const logByKey={};
  (logs||[]).forEach(l=>{logByKey[l.dk+'|'+l.cid]=l;});
  const consumedLogKeys=new Set();
  // 완결 리뷰도 같은 날짜+cid 로그가 있으면 함께 병합(그 날 마지막 감상시간을 완결 리뷰 아래에 같이 노출)
  finals.forEach(f=>{
    const key=f.dk+'|'+f.cid;
    const log=logByKey[key];
    if(log)consumedLogKeys.add(key);
    push(f.dk,{...f,__type:'final',log:log||null});
  });
  // note에 같은 날짜+cid 로그가 있으면 진행률 정보를 붙이고, 로그 쪽에서 소비됐다고 표시(중복 노출 방지)
  notes.forEach(n=>{
    const key=n.dk+'|'+n.cid;
    const log=logByKey[key];
    if(log)consumedLogKeys.add(key);
    push(n.dk,{...n,__type:'note',log:log||null});
  });
  // 코멘트가 없어도 진행률만 기록된 날 — 로그만으로 항목 생성
  (logs||[]).forEach(l=>{
    const key=l.dk+'|'+l.cid;
    if(consumedLogKeys.has(key))return;
    push(l.dk,{cid:l.cid,cat:l.cat,title:l.title,poster:l.poster,dk:l.dk,text:'',log:l,__type:'note'});
  });
  const dks=Object.keys(byDate).sort((a,b)=>b.localeCompare(a));
  return dks.map(dk=>{
    const dispDate=parseInt(dk.slice(5,7),10)+'월 '+parseInt(dk.slice(8,10),10)+'일';
    const items=byDate[dk].slice().sort((a,b)=>(a.time||'').localeCompare(b.time||'')); // 시간 있는 메모는 그 시각 순으로
    const showTime=items.length>1; // 그날 항목이 여러 개일 때만 시간 노출
    const rowsHtml=items.map(it=>it.__type==='final'?_chFinalRowHtml(it):_chNoteRowHtml(it,showTime)).join('');
    return `<div class="ch-tlA-day">
      <div class="ch-tlA-day-date">${dispDate}</div>
      ${rowsHtml}
    </div>`;
  }).join('');
}
// 작품별 뷰 — cid 기준으로 묶음(cid 없는 감상 메모는 원칙상 없음 — 메모는 항상 cid 연결 항목에서만 작성됨)
function _chRenderNoteTimelineByWork(finals,notes,logs){
  const groups={}; // cid -> {cat,title,poster,final,notes:[]}
  finals.forEach(f=>{
    if(!f.cid)return;
    groups[f.cid]=groups[f.cid]||{cat:f.cat,title:f.title,poster:f.poster,final:null,notes:[]};
    groups[f.cid].final=f;
  });
  const logByKey={};
  (logs||[]).forEach(l=>{logByKey[l.dk+'|'+l.cid]=l;});
  const consumedLogKeys=new Set();
  notes.forEach(n=>{
    if(!n.cid)return;
    groups[n.cid]=groups[n.cid]||{cat:n.cat,title:n.title,poster:n.poster||null,final:null,notes:[]};
    if(!groups[n.cid].poster)groups[n.cid].poster=n.poster||null; // finals에 없던(=완결 전) 작품도 메모 쪽 최신 poster로 채움
    const key=n.dk+'|'+n.cid;
    const log=logByKey[key];
    if(log)consumedLogKeys.add(key);
    groups[n.cid].notes.push({...n,log:log||null});
  });
  // 코멘트 없이 진행률만 기록된 날 — 로그만으로 노트 항목 생성해 같은 작품 카드에 포함
  (logs||[]).forEach(l=>{
    const key=l.dk+'|'+l.cid;
    if(consumedLogKeys.has(key))return;
    groups[l.cid]=groups[l.cid]||{cat:l.cat,title:l.title,poster:l.poster,final:null,notes:[]};
    if(!groups[l.cid].poster)groups[l.cid].poster=l.poster||null;
    groups[l.cid].notes.push({cid:l.cid,cat:l.cat,dk:l.dk,text:'',log:l});
  });
  const cids=Object.keys(groups).sort((a,b)=>{
    const la=groups[a].notes.concat(groups[a].final?[groups[a].final]:[]).map(x=>x.dk||x.updatedAt||0).sort().pop()||'';
    const lb=groups[b].notes.concat(groups[b].final?[groups[b].final]:[]).map(x=>x.dk||x.updatedAt||0).sort().pop()||'';
    return String(lb).localeCompare(String(la));
  });
  return cids.map(cid=>{
    const g=groups[cid];
    const m=WCAL_CAT_META[g.cat]||{label:''};
    const posterHtml=_wcalPosterThumbHtml(g.cat,g.poster);
    const finalHtml=g.final&&(g.final.stars>0||g.final.review)?
      `${g.final.stars>0?`<div class="ch-tlB-final-row"><div class="ch-tlB-stars">${renderStarDisplayHtml(g.final.stars)}</div></div>`:''}
       ${g.final.review?`<div class="ch-tlB-final-text ch-tlA-final-review">${escapeHtml(g.final.review)}</div>`:''}`
      :'';
    const progressBadgeHtml=g.final?'':'<span class="ch-tlB-progress-badge">진행중</span>';
    const notesSorted=g.notes.slice().sort((a,b)=>(b.dk||'').localeCompare(a.dk||''));
    const notesHtml=notesSorted.length?`<div class="ch-tlB-notes">${notesSorted.map(n=>{
      const dispDate=n.dk?(parseInt(n.dk.slice(5,7),10)+'/'+parseInt(n.dk.slice(8,10),10)):'';
      const progAmountText=_chNoteMetaText(g.cat,n.log);
      const metaHtml=progAmountText?`<div class="ch-tlB-note-meta">${progAmountText}</div>`:'';
      const textHtml=n.text?`<div class="ch-tlB-note-text">${escapeHtml(n.text)}</div>`:'';
      return `<div class="ch-tlB-note-item"><div class="ch-tlB-note-date">${dispDate}</div><div>${metaHtml}${textHtml}</div></div>`;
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
// 날짜순 뷰의 완결 항목 — 감상달력 일자별 상세화면과 동일한 포스터 규격(_wcalPosterThumbHtml, 32x44 세로형) 재사용
function _chFinalRowHtml(f){
  const m=WCAL_CAT_META[f.cat]||{color:'var(--tm)'};
  const posterHtml=_wcalPosterThumbHtml(f.cat,f.poster);
  // 도트는 항상 카테고리 지정색(인라인 style) — 완결 여부는 옆의 '완' 배지(ch-tlA-badge-final, 옐로우 고정색)로 구분.
  // 예전엔.ch-tlA-dot.final 클래스로도 색을 주려 했으나 인라인 style에 항상 가려지는 죽은 규칙이라 제거함.
  const progAmountText=_chNoteMetaText(f.cat,f.log);
  const metaHtml=progAmountText?`<div class="ch-tlA-meta">${progAmountText}</div>`:'';
  return `<div class="ch-tlA-row">
    <div class="ch-tlA-dot" style="background:${m.color};"></div>
    <div class="ch-tlA-content">
      ${posterHtml}
      <div class="ch-tlA-main">
        <div class="ch-tlA-title-row">
          <span class="ch-tlA-badge-final">완</span>
          <span class="ch-tlA-title">${escapeHtml(f.title||'')}</span>
          ${f.stars>0?`<span class="ch-tlA-stars">${renderStarDisplayHtml(f.stars)}</span>`:''}
        </div>
        ${metaHtml}
        ${f.review?`<div class="ch-tlA-text ch-tlA-final-review">${escapeHtml(f.review)}</div>`:''}
      </div>
    </div>
  </div>`;
}
// 날짜순 뷰의 감상 메모 — 완결과 동일한 구조(포스터+한 줄 타이틀), 배지 대신 카테고리 태그만
// showTime: 그날 항목이 여러 개일 때만 작성 시각을 곁들여 순서를 짚어줌
// n.log: 그날 진행률 로그(content_daily_log) — 코멘트 없이 진행률만 있는 날도 이 로그로 한 줄 표시됨
// 도트를 잇는 세로선은.ch-tlA-row::before(position:absolute, row 자신 기준 top/bottom)가 그려서
// row 높이가 가변이어도 자동으로 다음 도트까지 이어짐 — 마지막 행은 CSS :last-child가 자동으로 선을 숨김
// (아카이브앱 tablet.js/html의 코멘트 모아보기 구현을 그대로 이식)
function _chNoteRowHtml(n,showTime){
  const m=WCAL_CAT_META[n.cat]||{label:'',color:'var(--tm)'};
  const posterHtml=_wcalPosterThumbHtml(n.cat,n.poster);
  const timeHtml=(showTime&&n.time)?`<span class="ch-tlA-time">${n.time}</span>`:'';
  const progAmountText=_chNoteMetaText(n.cat,n.log);
  const metaHtml=progAmountText?`<div class="ch-tlA-meta">${progAmountText}</div>`:'';
  return `<div class="ch-tlA-row">
    <div class="ch-tlA-dot" style="background:${m.color};"></div>
    <div class="ch-tlA-content">
      ${posterHtml}
      <div class="ch-tlA-main">
        <div class="ch-tlA-title-row">
          ${timeHtml}
          <span class="ch-tlA-title">${escapeHtml(n.title||'')}</span>
          <span class="ch-tlA-cat-tag">${m.label}</span>
        </div>
        ${metaHtml}
        ${n.text?`<div class="ch-tlA-text">${escapeHtml(n.text)}</div>`:''}
      </div>
    </div>
  </div>`;
}


// ── 독서 공유카드 (투명 PNG) ──
// 원칙: canvas는 처음부터 끝까지 완전 투명 배경 하나만 그린다.
// 미리보기는 그 canvas를 앱 배경(--bg) 위에 그대로 얹어서 보여주면 되므로,
// "미리보기용 불투명 버전"을 별도로 그릴 필요가 없다 — 그리기는 1회, 표시/복사는 같은 결과물 재사용.
function _shareWrapText(ctx,text,maxWidth){
  // 단어(공백) 단위로 줄바꿈 — 글자 단위로 자르면 어절 중간에서 끊길 수 있어 단어 경계를 지킴
  const words=text.split(' ');
  let lines=[],cur='';
  for(let i=0;i<words.length;i++){
    const word=words[i];
    const test=cur?cur+' '+word:word;
    if(ctx.measureText(test).width>maxWidth&&cur){
      lines.push(cur);
      // 단어 자체가 한 줄 폭보다 긴 경우(매우 긴 합성어 등)에만 글자 단위로 강제 분할
      if(ctx.measureText(word).width>maxWidth){
        let sub='';
        for(const ch of word){
          const t2=sub+ch;
          if(ctx.measureText(t2).width>maxWidth&&sub){lines.push(sub);sub=ch;}
          else sub=t2;
        }
        cur=sub;
      }else{
        cur=word;
      }
    }else{
      cur=test;
    }
  }
  if(cur)lines.push(cur);
  return lines;
}
async function _shareCanvasToClipboard(canvas){
  return new Promise(resolve=>{
    canvas.toBlob(async blob=>{
      try{
        await navigator.clipboard.write([new ClipboardItem({'image/png':blob})]);
        resolve(true);
      }catch(e){resolve(false);}
    },'image/png');
  });
}
function _shareToast(msg){
  const t=document.createElement('div');
  t.textContent=msg;
  t.style.cssText='position:fixed;bottom:100px;left:50%;transform:translateX(-50%);background:rgba(60,40,35,0.85);color:#fff;font-size:var(--main-text-size);padding:10px 18px;border-radius:20px;z-index:99999;';
  document.body.appendChild(t);
  setTimeout(()=>t.remove(),1800);
}
function _roundRect(ctx,x,y,w,h,r){
  ctx.beginPath();
  ctx.moveTo(x+r,y);
  ctx.arcTo(x+w,y,x+w,y+h,r);
  ctx.arcTo(x+w,y+h,x,y+h,r);
  ctx.arcTo(x,y+h,x,y,r);
  ctx.arcTo(x,y,x+w,y,r);
  ctx.closePath();
}
let _bareonbatangLoaded=false;
async function _ensureBareonbatangLoaded(){
  if(_bareonbatangLoaded)return;
  try{await document.fonts.load('400 40px Bareonbatang');await document.fonts.load('italic 400 24px Bareonbatang');_bareonbatangLoaded=true;}catch(e){}
}
const READING_LOGO_02="data:image/png;base64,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";
const READING_LOGO_02_WHITE="data:image/png;base64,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";
let _readingLogoImgs={};
function _loadReadingLogo(which,colorMode){
  const key=which+'_'+(colorMode||'brown');
  if(_readingLogoImgs[key])return Promise.resolve(_readingLogoImgs[key]);
  return new Promise(resolve=>{
    const img=new Image();
    img.onload=()=>{_readingLogoImgs[key]=img;resolve(img);};
    img.onerror=()=>resolve(null);
    const isWhite=colorMode==='white';
    img.src=isWhite?READING_LOGO_02_WHITE:READING_LOGO_02;
  });
}
// 표지 이미지(카카오/애플뮤직/TMDB 등 외부 CDN)를 캔버스에 그릴 때 CORS 오염 방지용 프록시 경유 로더
// 저장 없이 매번 즉시 중계만 하는 Cloudflare Worker(iikoto-img-proxy)를 통해 로드
const IMG_PROXY_BASE='https://iikoto-img-proxy.faith-003.workers.dev/img-proxy?url=';
const _posterImgCache={};
function _loadPosterViaProxy(posterUrl){
  if(!posterUrl)return Promise.resolve(null);
  if(_posterImgCache[posterUrl])return Promise.resolve(_posterImgCache[posterUrl]);
  return new Promise(resolve=>{
    const img=new Image();
    img.crossOrigin='anonymous';
    img.onload=()=>{_posterImgCache[posterUrl]=img;resolve(img);};
    img.onerror=()=>resolve(null);
    img.src=IMG_PROXY_BASE+encodeURIComponent(posterUrl);
  });
}

// ── 문장 카드: G(기본형) / H(카드형, 가변 높이) — 배경은 항상 투명, H만 반투명 패널
async function _drawQuoteCardG(ctx,W,H,q,book,colorMode,showBookInfo,italicMode,alignMode,fontSize,highlightMode,showComment){
  await _ensureBareonbatangLoaded();
  const isWhite=colorMode==='white';
  const textColor=isWhite?'#fff':'#5a4040';
  const subColor=isWhite?'rgba(255,255,255,0.75)':'#9a8070';
  const fontStyle=italicMode?'italic ':'';
  const align=alignMode||'left';
  const fs=fontSize||40;
  const lineH=Math.round(fs*1.6);
  const contentW=W-176;
  const tx0=align==='center'?W/2:(align==='right'?W-88:88);
  const ty=140;
  // 형광펜은 G스타일 전용 장식이라 공용 파이프라인 밖에서 본문 줄 위치에 맞춰 먼저 그림
  const HIGHLIGHT_COLORS={yellow:'rgba(255,214,130,0.55)',pink:'rgba(230,140,160,0.38)',mint:'rgba(150,200,180,0.42)'};
  if(highlightMode&&HIGHLIGHT_COLORS[highlightMode]){
    ctx.font=fontStyle+'400 '+fs+'px Bareonbatang, serif';
    const lines=_shareWrapText(ctx,q.text,contentW);
    let hy=ty;
    const padH=Math.round(fs*0.14);
    lines.forEach(line=>{
      const w=ctx.measureText(line).width;
      const bx=align==='center'?tx0-w/2:(align==='right'?tx0-w:tx0);
      ctx.fillStyle=HIGHLIGHT_COLORS[highlightMode];
      ctx.save();
      ctx.translate(bx-8,hy-padH/2);
      ctx.rotate(-0.006);
      ctx.fillRect(0,0,w+16,fs+padH);
      ctx.restore();
      hy+=lineH;
    });
  }
  await _drawQuoteBody(ctx,{tx0,ty,contentW,align,footerAlign:'left',showInfo:false},q,book,textColor,subColor,isWhite,fontStyle,fs,showComment);
  // G스타일 footer는 로고+제목/작가 상하배치 고유 디자인이라 공용 파이프라인과 별도로 처리
  const showInfo=showBookInfo&&book;
  if(showInfo){
    const bodyH=_measureQuoteBody(ctx,contentW,q,fs,showComment,false);
    let fty=ty+bodyH+30;
    const logoImg=await _loadReadingLogo('02',colorMode);
    const logoH=76,logoW=logoImg?logoH*(logoImg.width/logoImg.height):0;
    if(logoImg)ctx.drawImage(logoImg,88,fty,logoW,logoH);
    const tx=88+logoW+20;
    const title=book.title||'';
    const author=book.author||'';
    ctx.font='600 26px "DM Sans",sans-serif';
    ctx.fillStyle=textColor;
    const titleY=author?fty+8:fty+logoH/2-16;
    ctx.fillText(title,tx,titleY);
    if(author){
      ctx.font='400 22px "DM Sans",sans-serif';
      ctx.fillStyle=subColor;
      ctx.fillText(author,tx,titleY+34);
    }
  }
}
// 코멘트 라벨용 pencil-heart 아이콘(습관탭 '일기' 아이콘과 동일 SVG) — 24x24 뷰박스 기준 path를 지정 크기·색으로 그림
const _PENCIL_HEART_PATHS=[
  new Path2D('M17 11l1.5 -1.5a2.828 2.828 0 1 0 -4 -4l-10.5 10.5v4h4l2 -2'),
  new Path2D('M13.5 6.5l4 4'),
  new Path2D('M18 22l3.35 -3.284a2.143 2.143 0 0 0 .005 -3.071a2.242 2.242 0 0 0 -3.129 -.006l-.224 .22l-.223 -.22a2.242 2.242 0 0 0 -3.128 -.006a2.143 2.143 0 0 0 -.006 3.071l3.355 3.296')
];
function _drawPencilHeartIcon(ctx,x,y,size,color){
  ctx.save();
  ctx.translate(x,y);
  ctx.scale(size/24,size/24);
  ctx.strokeStyle=color;
  ctx.lineWidth=2;
  ctx.lineCap='round';
  ctx.lineJoin='round';
  _PENCIL_HEART_PATHS.forEach(p=>ctx.stroke(p));
  ctx.restore();
}

// 문장카드 공용 파이프라인 — G/H가 배경·패널만 각자 그리고, 본문/코멘트/footer는 이 함수가 전담
// layout: {tx0, ty, contentW, align, footerAlign:'left', showInfo}
async function _drawQuoteBody(ctx,layout,q,book,textColor,subColor,isWhite,fontStyle,fs,showComment){
  const {tx0,contentW,align}=layout;
  let ty=layout.ty;
  const lineH=Math.round(fs*1.6);
  // 줄바꿈 폭 측정은 실제 본문 폰트가 적용된 상태에서 이뤄져야 함 — 인용부호(64px) 등 다른 font 설정이 남아있으면 측정이 틀어짐
  ctx.font=fontStyle+'400 '+fs+'px Bareonbatang, serif';
  const lines=_shareWrapText(ctx,q.text,contentW);
  ctx.fillStyle=textColor;
  ctx.font=fontStyle+'400 '+fs+'px Bareonbatang, serif';
  ctx.textBaseline='top';
  ctx.textAlign=align;
  lines.forEach(line=>{ctx.fillText(line,tx0,ty);ty+=lineH;});
  ctx.textAlign='left';
  const showCmt=showComment&&q.comment;
  if(showCmt){
    const cmtFs=27,labelFs=17,cmtLineH=Math.round(cmtFs*1.5),gapLabelToText=12;
    ty+=16;
    ctx.fillStyle=textColor;
    const labelX=layout.footerAlign==='center'?tx0-contentW/2:tx0;
    if(showComment==='label'){
      const iconSize=labelFs,gapIconToLabel=6;
      const labelColor=isWhite?'rgba(255,255,255,0.5)':'rgba(154,128,112,0.8)';
      _drawPencilHeartIcon(ctx,labelX,ty,iconSize,labelColor);
      ctx.font='600 '+labelFs+'px "DM Sans",sans-serif';
      ctx.fillStyle=labelColor;
      ctx.fillText('comment',labelX+iconSize+gapIconToLabel,ty);
      ty+=labelFs+gapLabelToText;
      ctx.font='400 '+cmtFs+'px "DM Sans",sans-serif';
      ctx.fillStyle=isWhite?'rgba(255,255,255,0.92)':'#6b5548';
      const cmtLines=_shareWrapText(ctx,q.comment,contentW);
      cmtLines.forEach(line=>{ctx.fillText(line,labelX,ty);ty+=cmtLineH;});
    }else{
      const barX=labelX+28;
      ctx.font='400 '+cmtFs+'px "DM Sans",sans-serif';
      const cmtLines=_shareWrapText(ctx,q.comment,contentW-28-22);
      const textTop=ty;
      ctx.strokeStyle=isWhite?'rgba(255,255,255,0.35)':'rgba(154,128,112,0.4)';
      ctx.lineWidth=2;
      ctx.beginPath();ctx.moveTo(barX,textTop-4);ctx.lineTo(barX,textTop+cmtLineH*cmtLines.length-6);ctx.stroke();
      ctx.fillStyle=isWhite?'rgba(255,255,255,0.92)':'#6b5548';
      let cy=textTop;
      cmtLines.forEach(line=>{ctx.fillText(line,barX+22,cy);cy+=cmtLineH;});
      ty+=cmtLineH*cmtLines.length;
    }
  }
  const showInfo=layout.showInfo;
  if(showInfo){
    const fy=ty+30;
    const fx0=layout.footerAlign==='center'?tx0-contentW/2:tx0;
    ctx.strokeStyle=isWhite?'rgba(255,255,255,0.18)':'rgba(154,128,112,0.18)';
    ctx.lineWidth=1;
    ctx.beginPath();ctx.moveTo(fx0,fy);ctx.lineTo(fx0+contentW,fy);ctx.stroke();
    ctx.font='600 26px "DM Sans",sans-serif';
    ctx.fillStyle=textColor;
    const title=book.title||'';
    if(layout.footerAlign==='center'){
      ctx.textAlign='center';
      const author=book.author?' · '+book.author:'';
      ctx.fillText(title+author,fx0+contentW/2,fy+28);
      ctx.textAlign='left';
    }else{
      ctx.fillText(title,fx0,fy+28);
      const titleW=ctx.measureText(title).width;
      if(book.author){
        ctx.font='400 24px "DM Sans",sans-serif';
        ctx.fillStyle=subColor;
        ctx.fillText(' · '+book.author,fx0+titleW,fy+28);
      }
    }
  }
}
// 코멘트/footer 블록 높이를 미리 계산(가변 카드 높이용) — _drawQuoteBody와 동일한 규칙을 따름
function _measureQuoteBody(ctx,contentW,q,fs,showComment,showInfo){
  const lineH=Math.round(fs*1.6);
  ctx.font='400 '+fs+'px Bareonbatang, serif';
  const lines=_shareWrapText(ctx,q.text,contentW);
  let h=lines.length*lineH;
  const showCmt=showComment&&q.comment;
  if(showCmt){
    const cmtFs=27,labelFs=17,cmtLineH=Math.round(cmtFs*1.5),gapLabelToText=12;
    ctx.font='400 '+cmtFs+'px "DM Sans",sans-serif';
    h+=16;
    if(showComment==='label'){
      const cmtLines=_shareWrapText(ctx,q.comment,contentW);
      h+=labelFs+gapLabelToText+cmtLineH*cmtLines.length;
    }else{
      const cmtLines=_shareWrapText(ctx,q.comment,contentW-28-22);
      h+=cmtLineH*cmtLines.length;
    }
  }
  if(showInfo)h+=30+96;
  return h;
}

function _sharePanelFillStroke(isWhite){
  return {
    fill: isWhite?'rgba(0,0,0,0.22)':'rgba(255,255,255,0.42)',
    stroke: isWhite?'rgba(255,255,255,0.35)':'rgba(255,255,255,0.6)'
  };
}
async function _drawQuoteCardH(ctx,W,H,q,book,colorMode,showBookInfo,italicMode,alignMode,fontSize,highlightMode,showComment,sidebarMode){
  await _ensureBareonbatangLoaded();
  const isWhite=colorMode==='white';
  const textColor=isWhite?'#fff':'#5a4040';
  const subColor=isWhite?'rgba(255,255,255,0.75)':'#9a8070';
  const barColor='#f5f0e8'; // 사이드바/마름모는 브라운/화이트 모드 무관하게 항상 불투명 아이보리 고정(반투명 시 배경이 비쳐 보임)
  const barW=32;
  const fontStyle=italicMode?'italic ':'';
  const align=alignMode||'left';
  const showInfo=showBookInfo&&book;
  const fs=fontSize||40;
  // 카드 자체는 항상 고정 좌표계(H스타일 기본값) — 사이드바는 카드 내부에 삽입되는 요소이므로 padLeft만 늘어남
  const px=88,pw=W-176,roundR=32;
  const padLeft=sidebarMode?barW+56:48;
  const padRight=48;
  const contentW=pw-padLeft-padRight;
  ctx.font=fontStyle+'400 '+fs+'px Bareonbatang, serif';
  const bodyH=_measureQuoteBody(ctx,contentW,q,fs,showComment,showInfo);
  const padTop=56,padBottom=48;
  const ph=padTop+bodyH+padBottom;
  const py=(H-ph)/2;
  const panelColors=_sharePanelFillStroke(isWhite);
  ctx.fillStyle=panelColors.fill;
  _roundRect(ctx,px,py,pw,ph,roundR);ctx.fill();
  ctx.strokeStyle=panelColors.stroke;ctx.lineWidth=2;
  _roundRect(ctx,px,py,pw,ph,roundR);ctx.stroke();
  if(sidebarMode){
    // 왼쪽 사이드바 — 카드 왼쪽 모서리(둥근 부분)에 맞춰 클리핑 후 채움. 카드 좌표계가 고정이라 항상 동일 위치
    ctx.save();
    _roundRect(ctx,px,py,pw,ph,roundR);
    ctx.clip();
    ctx.fillStyle=barColor;
    ctx.fillRect(px,py,barW,ph);
    ctx.restore();
    // 마름모 꺾임 포인트 — 항상 카드 세로 중앙. 카드 테두리(px)에 절반 정도 침범하는 수염 형태로 포인트 강조
    ctx.save();
    ctx.translate(px+barW,py+ph/2);
    ctx.rotate(Math.PI/4);
    ctx.fillStyle=barColor;
    ctx.fillRect(-12,-12,24,24);
    ctx.restore();
  }
  const tx0=align==='center'?px+padLeft+contentW/2:(align==='right'?px+pw-padRight:px+padLeft);
  await _drawQuoteBody(ctx,{tx0,ty:py+padTop,contentW,align,footerAlign:'left',showInfo},q,book,textColor,subColor,isWhite,fontStyle,fs,showComment);
}
const QUOTE_CARD_STYLES={G:{label:'기본형',draw:_drawQuoteCardG},H:{label:'카드형',draw:_drawQuoteCardH}};

// ── 오늘의 기록 카드: A(미니멀 숫자형) / C(로고+텍스트형)
async function _drawTodayCardA(ctx,W,H,book,unit,percentAfter,pagesAfter,seconds,colorMode,dk,showProgress){
  await _ensureBareonbatangLoaded();
  const isWhite=colorMode==='white';
  const textColor=isWhite?'#fff':'#5a4040';
  const subColor=isWhite?'rgba(255,255,255,0.75)':'#9a8070';
  const cx=W/2;
  ctx.textAlign='center';
  ctx.textBaseline='top';
  const logoImg=await _loadReadingLogo('02',colorMode);
  let ty=150;
  if(logoImg){
    const lh=110,lw=lh*(logoImg.width/logoImg.height);
    ctx.drawImage(logoImg,cx-lw/2,ty,lw,lh);
    ty+=lh+28;
  }
  ctx.font='500 24px "DM Sans",sans-serif';
  ctx.fillStyle=subColor;
  ctx.fillText("TODAY'S READING",cx,ty);
  ty+=44;
  ctx.font='400 48px Bareonbatang, serif';
  ctx.fillStyle=textColor;
  const titleLines=_shareWrapText(ctx,book.title,W-240);
  titleLines.forEach(line=>{ctx.fillText(line,cx,ty);ty+=64;});
  if(book.author){
    ctx.font='400 22px "DM Sans",sans-serif';
    ctx.fillStyle=subColor;
    ctx.fillText(book.author,cx,ty);
    ty+=32;
  }
  ty+=(book.author?16:48);
  const progVal=unit==='percent'?(percentAfter!=null?percentAfter:0):(pagesAfter!=null?pagesAfter:0);
  const progUnit=unit==='percent'?'%':'p';
  ctx.font='500 26px "DM Sans",sans-serif';
  ctx.fillStyle=subColor;
  const dispDate=dk?(parseInt(dk.slice(5,7),10)+'월 '+parseInt(dk.slice(8,10),10)+'일'):null;
  const timeStr=seconds?Math.floor(seconds/60)+'분':null;
  const completeLine=[dispDate,showProgress?progVal+progUnit:null,showProgress?timeStr:null].filter(Boolean).join('  ·  ');
  if(completeLine)ctx.fillText(completeLine,cx,ty);
}
// D: 표지형 — 왼쪽 책 표지(프록시 경유 로드) + 오른쪽 날짜/제목/시간·진행률. 표지는 흰색 전환 시에도 그대로, 텍스트 색만 전환
async function _drawTodayCardD(ctx,W,H,book,unit,percentAfter,pagesAfter,seconds,colorMode,dk,showProgress){
  await _ensureBareonbatangLoaded();
  const isWhite=colorMode==='white';
  const textColor=isWhite?'#fff':'#5a4040';
  const subColor=isWhite?'rgba(255,255,255,0.7)':'#9a8070';
  const coverImg=book.poster?await _loadPosterViaProxy(book.poster):null;
  const coverH=260,coverW=coverH*(2/3);
  const coverX=90,coverY=(H-coverH)/2;
  if(coverImg){
    ctx.save();
    _roundRect(ctx,coverX,coverY,coverW,coverH,12);
    ctx.clip();
    // object-fit:cover 방식으로 표지 비율 유지하며 프레임을 꽉 채움
    const ir=coverImg.width/coverImg.height,fr=coverW/coverH;
    let sw=coverImg.width,sh=coverImg.height,sx=0,sy=0;
    if(ir>fr){sw=coverImg.height*fr;sx=(coverImg.width-sw)/2;}else{sh=coverImg.width/fr;sy=(coverImg.height-sh)/2;}
    ctx.drawImage(coverImg,sx,sy,sw,sh,coverX,coverY,coverW,coverH);
    ctx.restore();
    ctx.strokeStyle=isWhite?'rgba(255,255,255,0.25)':'rgba(154,128,112,0.25)';
    ctx.lineWidth=1.5;
    _roundRect(ctx,coverX,coverY,coverW,coverH,12);ctx.stroke();
  }else{
    ctx.fillStyle=isWhite?'rgba(255,255,255,0.14)':'rgba(154,128,112,0.14)';
    _roundRect(ctx,coverX,coverY,coverW,coverH,12);ctx.fill();
  }
  const tx=coverX+coverW+56;
  const tw=W-tx-88;
  ctx.textAlign='left';
  ctx.textBaseline='top';
  const dispDate=dk?(parseInt(dk.slice(5,7),10)+'월 '+parseInt(dk.slice(8,10),10)+'일'):'';
  const timeStr=seconds?Math.floor(seconds/60)+'분':null;
  const progVal=unit==='percent'?(percentAfter!=null?percentAfter:0):(pagesAfter!=null?pagesAfter:0);
  const progUnit=unit==='percent'?'%':'p';
  const metaLine=showProgress?[timeStr,progVal+progUnit].filter(Boolean).join('  ·  '):'';
  ctx.font='400 56px Bareonbatang, serif';
  const titleLines=_shareWrapText(ctx,book.title,tw).slice(0,2);
  const dateH=32,titleLineH=73,gapAfterDate=20,gapAfterTitle=18,metaH=44;
  const totalH=dateH+gapAfterDate+titleLines.length*titleLineH+gapAfterTitle+metaH;
  let ty=coverY+(coverH-totalH)/2;
  // 작가명과 iikoto 워터마크는 항상 같은 오른쪽 기준선(텍스트 영역 우측 끝)에 맞춰 끝점이 흔들리지 않게 함
  const rightEdge=tx+tw;
  ctx.font='500 30px "DM Sans",sans-serif';
  ctx.fillStyle=subColor;
  ctx.fillText(dispDate,tx,ty);
  if(book.author){
    ctx.font='400 26px "DM Sans",sans-serif';
    ctx.textAlign='right';
    ctx.fillText(book.author,rightEdge,ty+3);
    ctx.textAlign='left';
  }
  ty+=dateH+gapAfterDate;
  ctx.font='400 56px Bareonbatang, serif';
  ctx.fillStyle=textColor;
  // Bareonbatang(세리프)은 좌측 사이드 베어링이 커서 DM Sans 줄과 나란히 두면 오른쪽으로 밀려 보임 — 시각 보정
  titleLines.forEach(line=>{ctx.fillText(line,tx-8,ty);ty+=titleLineH;});
  ty+=gapAfterTitle;
  ctx.font='600 38px "DM Sans",sans-serif';
  ctx.fillStyle=subColor;
  ctx.fillText(metaLine,tx,ty);
  // iikoto 워터마크: 진행률과 같은 줄, 작가명과 동일한 오른쪽 기준선에 맞춰 배치
  ctx.textAlign='right';
  ctx.font='italic 500 30px "DM Sans",sans-serif';
  ctx.fillStyle=isWhite?'rgba(255,255,255,0.55)':'rgba(154,128,112,0.6)';
  ctx.fillText('iikoto',rightEdge,ty+4);
}
const TODAY_CARD_STYLES={A:{label:'숫자형',draw:_drawTodayCardA},D:{label:'표지형',draw:_drawTodayCardD}};

// ── 공유 모달 공통: 캔버스 생성 → 앱 배경 위에 미리보기 표시 → 스타일 선택 → 복사
async function _buildQuoteCanvas(styleKey,q,book,colorMode,showBookInfo,italicMode,alignMode,fontSize,highlightMode,showComment,sidebarMode){
  const W=1080,H=1350;
  const canvas=document.createElement('canvas');
  canvas.width=W;canvas.height=H;
  const ctx=canvas.getContext('2d');
  await QUOTE_CARD_STYLES[styleKey].draw(ctx,W,H,q,book,colorMode,showBookInfo,italicMode,alignMode,fontSize,highlightMode,showComment,sidebarMode);
  return canvas;
}
async function _buildTodayCanvas(styleKey,book,unit,percentAfter,pagesAfter,seconds,colorMode,dk,showProgress){
  const W=1080,H=1350;
  const canvas=document.createElement('canvas');
  canvas.width=W;canvas.height=H;
  const ctx=canvas.getContext('2d');
  await TODAY_CARD_STYLES[styleKey].draw(ctx,W,H,book,unit,percentAfter,pagesAfter,seconds,colorMode,dk,showProgress);
  return canvas;
}
let _shareModalCtx=null; // {kind:'quote'|'today', args:[...], styleKey, colorMode, showBookInfo, italicMode}
function _closeShareModal(){
  const ov=document.getElementById('share-card-modal');
  if(ov)ov.remove();
  _shareModalCtx=null;
}
async function _buildCurrentShareCanvas(){
  const ctx=_shareModalCtx;if(!ctx)return null;
  if(ctx.kind==='quote')return await _buildQuoteCanvas(ctx.styleKey,ctx.args[0],ctx.args[1],ctx.colorMode,ctx.showBookInfo,ctx.italicMode,ctx.alignMode,ctx.fontSize,ctx.highlightMode,ctx.showComment,ctx.sidebarMode);
  const [book,unit,percentAfter,pagesAfter,seconds,dk]=ctx.args;
  return await _buildTodayCanvas(ctx.styleKey,book,unit,percentAfter,pagesAfter,seconds,ctx.colorMode,dk,ctx.showProgress);
}
function _shareIconBtn(active,onclick,inner,title){
  return `<button onclick="${onclick}" title="${title||''}" style="width:33px;height:33px;flex-shrink:0;border-radius:10px;border:none;background:transparent;color:${active?'var(--pal-pink-text)':'var(--ts)'};display:flex;align-items:center;justify-content:center;cursor:pointer;font-size:16px;opacity:${active?1:0.55};transition:all .15s;">${inner}</button>`;
}
function _shareStyleBanner(active,onclick,label){
  return `<button onclick="${onclick}" style="flex:1;min-width:0;height:46px;border-radius:14px;border:1.5px solid ${active?'var(--pal-pink-border)':'var(--card-b)'};background:${active?'var(--pal-pink-bg)':'var(--card)'};color:${active?'var(--pal-pink-text)':'var(--ts)'};display:flex;align-items:center;justify-content:center;cursor:pointer;font-size:var(--main-text-size);font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding:0 6px;transition:all .15s;">${label}</button>`;
}
function _cycleHighlightMode(){
  const c=[null,'yellow','pink','mint'];
  _shareModalCtx.highlightMode=c[(c.indexOf(_shareModalCtx.highlightMode)+1)%c.length];
  _renderShareModal();
}
function _cycleAlignMode(){
  const c=['left','center','right'];
  _shareModalCtx.alignMode=c[(c.indexOf(_shareModalCtx.alignMode)+1)%c.length];
  _renderShareModal();
}
function _selectShareStyle(k){
  _shareModalCtx.styleKey=k;
  _renderShareModal();
}
function _cycleCommentStyle(){
  const c=[null,'label','bar'];
  _shareModalCtx.showComment=c[(c.indexOf(_shareModalCtx.showComment)+1)%c.length];
  _renderShareModal();
}
async function _renderShareModal(){
  const ctx=_shareModalCtx;if(!ctx)return;
  const styles=ctx.kind==='quote'?QUOTE_CARD_STYLES:TODAY_CARD_STYLES;
  const canvas=await _buildCurrentShareCanvas();
  const dataUrl=canvas.toDataURL('image/png');
  let ov=document.getElementById('share-card-modal');
  const isNew=!ov;
  if(isNew){
    ov=document.createElement('div');
    ov.id='share-card-modal';
    ov.style.cssText='position:fixed;inset:0;z-index:9999;background:rgba(60,40,35,0.4);display:flex;align-items:center;justify-content:center;backdrop-filter:blur(6px);';
    ov.onclick=e=>{if(e.target===ov)_closeShareModal();};
    document.body.appendChild(ov);
  }
  // 스타일 선택: 가로로 길고 얇은 배너 4칸(한 줄), 향후 스타일 추가를 위한 여유 슬롯 포함
  const styleKeys=Object.keys(styles);
  const styleSlotCount=Math.max(4,styleKeys.length);
  const styleBanners=styleKeys.map(k=>_shareStyleBanner(k===ctx.styleKey,`_selectShareStyle('${k}');`,styles[k].label));
  while(styleBanners.length<styleSlotCount)styleBanners.push(`<div style="flex:1;min-width:0;height:46px;border-radius:14px;border:1.5px dashed rgba(154,128,112,0.45);"></div>`);
  const styleBannerRow=`<div style="display:flex;gap:8px;margin-bottom:14px;">${styleBanners.join('')}</div>`;
  // 색상: 반반 원 하나로 브라운/아이보리 토글 (클릭 시 전환)
  const colorSwatch=_shareIconBtn(true,`_shareModalCtx.colorMode=_shareModalCtx.colorMode==='brown'?'white':'brown';_renderShareModal();`,
    `<span style="width:22px;height:22px;border-radius:50%;overflow:hidden;display:flex;box-shadow:inset 0 0 0 1px rgba(154,128,112,0.25);">
      <span style="width:50%;background:${ctx.colorMode==='brown'?'#5a4040':'#f3e8d8'};"></span>
      <span style="width:50%;background:${ctx.colorMode==='brown'?'#f3e8d8':'#5a4040'};"></span>
    </span>`,'글자색 전환');
  // A: 한 번 클릭마다 기본↔이탤릭 순환 (문장카드 전용)
  const fontToggle=ctx.kind==='quote'?_shareIconBtn(true,`_shareModalCtx.italicMode=!_shareModalCtx.italicMode;_renderShareModal();`,
    `<span style="font-family:'DM Sans',sans-serif;font-weight:600;font-style:${ctx.italicMode?'italic':'normal'};">A</span>`,ctx.italicMode?'이탤릭체':'기본체'):'';
  const bookToggle=ctx.kind==='quote'?_shareIconBtn(!!ctx.showBookInfo,`_shareModalCtx.showBookInfo=!_shareModalCtx.showBookInfo;_renderShareModal();`,
    `<i class="ti ti-book" aria-hidden="true"></i>`,'책 정보 표시'):'';
  const hasComment=ctx.kind==='quote'&&ctx.args[0]&&ctx.args[0].comment;
  const commentToggle=hasComment?_shareIconBtn(!!ctx.showComment,`_cycleCommentStyle();`,
    `<i class="ti ti-message-circle" aria-hidden="true"></i>`,ctx.showComment==='label'?'코멘트: 라벨형 (탭하면 세로바형)':(ctx.showComment==='bar'?'코멘트: 세로바형 (탭하면 끄기)':'코멘트 표시')):'';
  const progressToggle=ctx.kind==='today'?_shareIconBtn(!!ctx.showProgress,`_shareModalCtx.showProgress=!_shareModalCtx.showProgress;_renderShareModal();`,
    `<i class="ti ti-percentage" aria-hidden="true"></i>`,ctx.showProgress?'진행률·시간 끄기':'진행률·시간 표시'):'';
  const ALIGN_ICON={left:'left',center:'center',right:'right'};
  const curAlign=ctx.alignMode||'left';
  const alignToggle=ctx.kind==='quote'?_shareIconBtn(true,`_cycleAlignMode();`,
    `<i class="ti ti-align-${ALIGN_ICON[curAlign]}" aria-hidden="true"></i>`,curAlign==='center'?'중앙정렬':(curAlign==='right'?'우측정렬':'좌측정렬')):'';
  const curFs=ctx.fontSize||40;
  const fontSizeDown=ctx.kind==='quote'?_shareIconBtn(false,`_shareModalCtx.fontSize=Math.max(28,(_shareModalCtx.fontSize||40)-1);_renderShareModal();`,
    `<span style="font-weight:600;font-size:17px;">−</span>`,'글자 작게'):'';
  const fontSizeUp=ctx.kind==='quote'?_shareIconBtn(false,`_shareModalCtx.fontSize=Math.min(52,(_shareModalCtx.fontSize||40)+1);_renderShareModal();`,
    `<span style="font-weight:600;font-size:17px;">+</span>`,'글자 크게'):'';
  const HL_SWATCH={yellow:'#ffd682',pink:'#e68ca0',mint:'#96c8b4'};
  const curHl=ctx.highlightMode||null;
  const highlightToggle=(ctx.kind==='quote'&&ctx.styleKey==='G')?_shareIconBtn(!!curHl,`_cycleHighlightMode();`,
    curHl?`<span style="width:20px;height:20px;border-radius:6px;background:${HL_SWATCH[curHl]};display:inline-block;"></span>`:`<i class="ti ti-highlight" aria-hidden="true"></i>`,curHl?'형광펜 색상 변경':'형광펜 켜기'):'';
  // 사이드바 토글 — 카드형(H)에서만 노출, 왼쪽 사이드바+마름모 포인트 추가
  const sidebarToggle=(ctx.kind==='quote'&&ctx.styleKey==='H')?_shareIconBtn(!!ctx.sidebarMode,`_shareModalCtx.sidebarMode=!_shareModalCtx.sidebarMode;_renderShareModal();`,
    `<i class="ti ti-layout-sidebar" aria-hidden="true"></i>`,ctx.sidebarMode?'사이드바 끄기':'사이드바 켜기'):'';
  const iconRow=[colorSwatch,progressToggle,fontToggle,alignToggle,bookToggle,commentToggle,sidebarToggle,highlightToggle,fontSizeDown,fontSizeUp].filter(Boolean).join('');
  ov.innerHTML=`<div style="background:var(--sheet);border-radius:26px;padding:22px;width:min(90vw,420px);max-height:88vh;overflow-y:auto;box-sizing:border-box;" onclick="event.stopPropagation();">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;">
      <div style="font-weight:600;font-size:15px;color:var(--tp);">공유 이미지</div>
      <i class="ti ti-x" style="font-size:19px;color:var(--ts);cursor:pointer;" onclick="_closeShareModal()" aria-hidden="true"></i>
    </div>
    <div style="border-radius:20px;overflow:hidden;background:var(--bg);box-shadow:0 6px 24px rgba(90,64,64,0.16);margin-bottom:16px;">
      <img src="${dataUrl}" style="width:100%;display:block;" />
    </div>
    ${styleBannerRow}
    <div style="display:flex;gap:5px;justify-content:center;flex-wrap:nowrap;margin-bottom:16px;overflow-x:auto;">${iconRow}</div>
    <button onclick="_confirmShareCopy()" style="width:100%;padding:15px 0;border-radius:16px;border:none;background:linear-gradient(120deg,rgba(255,175,200,0.95),var(--pal-pink-border));color:#fff;font-size:15px;font-weight:600;cursor:pointer;box-shadow:0 4px 14px rgba(214,90,140,0.35);display:flex;align-items:center;justify-content:center;gap:7px;">
      <i class="ti ti-copy" style="font-size:17px;" aria-hidden="true"></i>이미지 복사하기
    </button>
  </div>`;
}
async function _confirmShareCopy(){
  const ctx=_shareModalCtx;if(!ctx)return;
  const canvas=await _buildCurrentShareCanvas();
  const ok=await _shareCanvasToClipboard(canvas);
  _shareToast(ok?'이미지가 복사됐어요':'복사에 실패했어요 (사파리 최신버전 권장)');
  if(ok)_closeShareModal();
}
async function shareQuoteCard(quoteCid){
  const q=getQuotes().find(x=>x.cid===quoteCid);if(!q)return;
  const book=getBooks().find(b=>b.cid===q.bookCid);
  _shareModalCtx={kind:'quote',args:[q,book],styleKey:'G',colorMode:'brown',showBookInfo:false,italicMode:false,alignMode:'left',fontSize:40,highlightMode:null,showComment:q.comment?'label':null,sidebarMode:false};
  await _renderShareModal();
}
async function openTodayReadingShareModal(bookCid,unit,percentAfter,pagesAfter,seconds,dk){
  const book=getBooks().find(b=>b.cid===bookCid);if(!book)return;
  _shareModalCtx={kind:'today',args:[book,unit,percentAfter,pagesAfter,seconds,dk],styleKey:'A',colorMode:'brown',showProgress:false};
  await _renderShareModal();
}
function setPgUnit(u){
  const book=getBooks().find(b=>b.cid===_pgBookCid);if(!book)return;
  _pgUnit=u;
  _pgStartVal=u==='percent'?(book.percent||0):(book.pages||0);
  document.getElementById('pg-unit-pages').classList.toggle('on',u==='pages');
  document.getElementById('pg-unit-percent').classList.toggle('on',u==='percent');
  document.getElementById('pg-start-val').textContent=u==='percent'?_pgStartVal+'%':_pgStartVal+'p';
  document.getElementById('pg-end-inp').value=_pgStartVal;
  document.getElementById('pg-total').textContent=(u==='pages'&&book.totalPages)?`총 ${book.totalPages}페이지`:'';
}
let _pgDoneConfirmCid=null;
function confirmProgress(){
  const book=getBooks().find(b=>b.cid===_pgBookCid);if(!book)return;
  const endVal=parseInt(document.getElementById('pg-end-inp').value,10);
  if(isNaN(endVal))return;
  const today=dateKey(getLogicalDate());
  if(book.todayDate!==today){book.todayDate=today;book.todayStart=_pgStartVal;}
  book.unit=_pgUnit;
  if(_pgUnit==='percent')book.percent=Math.max(0,Math.min(100,endVal));
  else book.pages=Math.max(0,endVal);
  if(_pgSeconds>0)book.seconds=(book.seconds||0)+_pgSeconds;
  upsertBookLocal(book);
  const _amountRead=Math.max(0,endVal-_pgStartVal);
  logContentDaily(book.cid,today,_amountRead,_pgSeconds,_pgUnit,book.percent,book.pages);
  markReadingActivityToday();
  // 통합 이후 book.cid가 곧 연결된 contents 항목의 cid이므로 별도 매칭 불필요.
  pushContentNote(book.cid,book.contentTitle||book.title,'book',document.getElementById('pg-note-inp')?.value);
  // 독서 습관체크는 스톱워치 종료 시점(autoLogReadingRhythm)에서만 처리 —
  // 진행바를 직접 클릭해 페이지/퍼센트만 입력한 경우는 습관체크하지 않음.
  _swSeconds=0;
  renderReadingHub();
  // 진행률이 사실상 다 읽은 지점에 도달하면(percent=100, 또는 pages가 totalPages 이상)
  // 완독으로 넘어갈지 모달 안에서 바로 물어봄 — 하단 토스트는 놓치기 쉬워 모달을 닫지 않고 그 자리에서 확인.
  // totalPages를 안 적어둔 책은 "도달" 판정이 불가능하므로 페이지 단위에선 totalPages가 있을 때만 노출.
  const reachedDone=_pgUnit==='percent'
    ?book.percent>=100
    :(book.totalPages&&book.pages>=book.totalPages);
  if(reachedDone&&book.status==='reading'){
    _pgDoneConfirmCid=book.cid;
    const confirmEl=document.getElementById('pg-done-confirm');
    const actionsEl=document.getElementById('pg-modal-actions');
    if(confirmEl&&actionsEl){
      confirmEl.style.display='block';
      confirmEl.innerHTML=`<div class="pg-done-msg">다 읽으셨나요?</div>
        <div style="display:flex;gap:8px;align-items:center;margin:10px 0 8px;">
          <span style="font-size:var(--dow-label-size);color:var(--tm);white-space:nowrap;">별점</span>
          <div id="pg-done-star-picker" class="cm-star-picker"></div>
          <input type="hidden" id="pg-done-stars" value="0">
        </div>
        <textarea class="modal-inp" id="pg-done-review" rows="2" style="resize:none;" placeholder="감상 메모 (선택)" autocomplete="off"></textarea>`;
      renderStarPicker('pg-done-star-picker','pg-done-stars',0);
      actionsEl.innerHTML=`<button class="mbtn cancel" onclick="closeModal('progress-modal')">나중에</button>
        <div class="mbtn-done-wrap" onclick="confirmReadingProgressDone()"><button class="mbtn-done"><i class="ti ti-sparkles ico-sz-14" aria-hidden="true"></i> 완독</button></div>`;
    }
    return;
  }
  closeModal('progress-modal');
}
function confirmReadingProgressDone(){
  const cid=_pgDoneConfirmCid;
  _pgDoneConfirmCid=null;
  if(!cid){closeModal('progress-modal');return;}
  const starsEl=document.getElementById('pg-done-stars');
  const reviewEl=document.getElementById('pg-done-review');
  const stars=starsEl?(parseFloat(starsEl.value)||0):0;
  const review=reviewEl?reviewEl.value.trim():'';
  closeModal('progress-modal');
  setBookStatus(cid,'done',{stars,review}); // 상태전환 공용 경로 — 콘텐츠 연동(syncReadingBookToContent)까지 함께 처리됨
}
// 시작 즉시 리듬블록을 생성(지연 없음), 종료 시 몇 초를 했든 항상 end를
// 채워 정상 기록으로 마감 — 오탭 방지용 자동삭제는 두지 않음(사용 이력 참조: 즉시생성+자동삭제
// 시도 시 생성/삭제 sync 경합으로 삭제가 무효화된 이력 있음). 실수로 눌렀다면 리듬탭에서 직접
// 삭제(deleteRhythmBlock). 실제 로직(연타방지 락, 복원 포함)은 createInstantCommitStopwatch 정의부 참조.
// cid: 시작 시 반드시 전달(어느 책인지 명시) — 종료 호출(재생 중 다시 탭)은 인자 없이도 _swBookCid로 식별.
function toggleStopwatch(cid){
  _swSw.toggle(cid);
}
// 시작 시 생성해둔 리듬블록(blockCid)을 찾아 end만 채움 — 다른 카테고리(운동/휴식 등)와 동일 규칙.
// minToHHMM은 콘텐츠 시청 스톱워치 쪽(파일 하단)에 정의된 전역 함수를 그대로 재사용(중복 정의 제거)
function autoLogReadingRhythm(blockCid,startTs,endTs){
  if(!blockCid||!startTs||!endTs)return;
  const dk=dateKey(getLogicalDate(startTs));
  const endD=new Date(endTs);
  let endMin=endD.getHours()*60+endD.getMinutes();
  // 자정을 넘겨 끝난 경우, 같은 논리적 하루(리듬 4시 기준) 안이면 24시를 더해 이어지도록 표시
  if(dateKey(getLogicalDate(endTs))!==dk)endMin+=1440;
  setRhythmBlockEnd(dk,blockCid,minToHHMM(endMin%1440),'stopwatch'); // 취침 자동종료 표시(autoClosed)도 여기서 확정되며 지워짐
}
function updateStopwatchDisplay(){
  // 경과시간 재계산은 팩토리 onTick 콜백(_swSw 정의부)에서 이미 처리되어 _swSeconds에 미러됨 —
  // 여기선 화면 복귀(visibilitychange) 시 즉시 보정 호출용으로도 그대로 재사용되므로 그 경우엔 아래서 재계산.
  if(_swRunning)_swSeconds=Math.floor((Date.now()-_swStartTs)/1000);
  _paintSwRing('book',_swSeconds);
}
// 스톱워치 링 공용 그리기 — 시간 글자와 한 시간에 한 바퀴 차는 테두리. 같은 링이 여러 화면에 있어도 모두 갱신(data 속성으로 찾음)
function _paintSwRing(kind,sec){
  const m=Math.floor(sec/60),ss=sec%60,txt=`${pad(m)}:${pad(ss)}`,off=RD_SW_C-(RD_SW_C*((sec%3600)/3600));
  document.querySelectorAll(`[data-sw-time="${kind}"]`).forEach(e=>{e.textContent=txt;});
  document.querySelectorAll(`[data-sw-ring="${kind}"]`).forEach(e=>e.setAttribute('stroke-dashoffset',off));
}
document.addEventListener('visibilitychange',function(){
  if(!document.hidden){reconcileStopwatchesWithBlocks();setTimeout(checkLongRunningContent,1000);} // 다른 기기에서 취침시각/종료가 반영됐을 수 있으므로 복귀할 때마다 확인
  if(!document.hidden&&_swRunning)updateStopwatchDisplay(); // 화면 복귀 즉시 정확한 시간으로 보정 (독서 전용 — 콘텐츠 시청은 초단위 표시가 없어 보정 불필요)
});

// ── 오늘탭 소속(예비 투두) — 나머지는 시간대팝업/SLEEP~아침파트2/MEMO/HABIT~CONTENT TIMELINE 부근 ──
// ── 예비 투두 ──
const RESERVE_DK='reserve';
let _reserveMoveIdx=-1,_reserveSection='none';
function updateReserveCountBadge(){
  const badge=document.getElementById('reserve-count-badge');if(!badge)return;
  const n=getReserveTodos().length;
  if(n>0){badge.textContent=n;badge.style.display='inline-flex';}
  else{badge.style.display='none';}
}
function getReserveTodos(){return S.get(S.key('todos',RESERVE_DK))||[];}
function saveReserveTodos(v){
  S.set(S.key('todos',RESERVE_DK),v);
  S.set(S.key('todos_pending',RESERVE_DK),true);
  autoSync('todos',RESERVE_DK);
  updateReserveCountBadge();
}

let _reserveCat='todo';
let _reserveFilter='all';
let _reserveReorderMode=false;
function toggleReserveReorderMode(){
  _reserveReorderMode=!_reserveReorderMode;
  document.getElementById('reserve-reorder-btn')?.classList.toggle('on',_reserveReorderMode);
  renderReserveList();
}
function toggleReserveCatDropup(){
  document.getElementById('reserve-cat-dropup').classList.toggle('on');
}
function setReserveCat(cat){
  _reserveCat=cat;
  const map={shop:'ti-shopping-cart',watch:'ti-movie',todo:'ti-flag-3',etc:'ti-dots'};
  const btn=document.getElementById('reserve-cat-btn');
  btn.innerHTML=`<i class="ti ${map[cat]} ico-sz-14" aria-hidden="true"></i>`;
  btn.className='send-btn send-btn-sm cat-color-'+cat;
  document.querySelectorAll('#reserve-cat-dropup .cat-dropup-opt').forEach(b=>b.classList.toggle('active',b.dataset.cat===cat));
  document.getElementById('reserve-cat-dropup').classList.remove('on');
}
function setReserveFilter(f){
  _reserveFilter=f;
  document.querySelectorAll('#reserve-filter-row .reserve-section-btn').forEach(b=>b.classList.toggle('active',b.dataset.filter===f));
  renderReserveList();
}
function openReserveSheet(){
  _reserveReorderMode=false;
  document.getElementById('reserve-reorder-btn')?.classList.remove('on');
  setReserveFilter('all');
  setReserveCat('todo');
  openSheet('reserve-sheet');
}
function renderReserveList(){
  const list=document.getElementById('reserve-list');if(!list)return;
  const allTodos=getReserveTodos();
  let todos=_reserveFilter==='all'?allTodos:allTodos.filter(t=>(t.cat||'todo')===_reserveFilter);
  todos=[...todos].sort((a,b)=>(a.sortOrder!=null?a.sortOrder:9999)-(b.sortOrder!=null?b.sortOrder:9999));
  if(!todos.length){list.innerHTML='<div style="font-size:var(--dow-label-size);color:var(--tm);text-align:center;padding:12px 0;">비어있어요 — 날짜 미정 할 일을 추가해보세요</div>';return;}
  list.innerHTML='';
  const catIcon={shop:'ti-shopping-cart',watch:'ti-movie',todo:'ti-flag-3',etc:'ti-dots'};
  const canReorder=_reserveReorderMode&&_reserveFilter==='all';
  todos.forEach((t)=>{
    const i=allTodos.indexOf(t);
    const cat=t.cat||'todo';
    const el=document.createElement('div');
    el.className='reserve-item';
    el.style.position='relative';
    const handleHtml=canReorder?`<div class="todo-drag-handle rm-eligible" style="display:flex;"><i class="ti ti-grip-vertical ico-sz-13" aria-hidden="true"></i></div>`:'';
    el.innerHTML=handleHtml
      +`<button class="item-cat-icon ${cat}" onclick="toggleItemCatDropup(this,${i})" title="카테고리 변경"><i class="ti ${catIcon[cat]} ico-sz-15" aria-hidden="true"></i></button>`
      +`<span class="reserve-text" data-i="${i}">${escapeHtml(t.text)}</span>`
      +`<div class="item-actions">`+_todoLinkHtml(t.link)
      +`<button class="reserve-act-btn" onclick="openReserveMoveModal(${i})" title="날짜 지정"><i class="ti ti-calendar-plus ico-sz-15" aria-hidden="true"></i></button>`
      +`<button class="reserve-del-btn" onclick="deleteReserveTodo(${i})" title="삭제"><i class="ti ti-x ico-sz-14" aria-hidden="true"></i></button>`
      +`</div>`;
    el.querySelector('.reserve-text').addEventListener('click',()=>startEditReserveTodo(i));
    if(canReorder)attachTodoReorderDrag(el,i,null,'.reserve-item',applyReserveReorder);
    list.appendChild(el);
  });
}
function toggleItemCatDropup(btnEl,i){
  const existing=document.getElementById('item-cat-dropup');
  if(existing){const wasSameBtn=existing.dataset.i==i;existing.remove();if(wasSameBtn)return;}
  const catIcon={shop:'ti-shopping-cart',watch:'ti-movie',todo:'ti-flag-3',etc:'ti-dots'};
  const dd=document.createElement('div');
  dd.className='cat-dropup on';
  dd.id='item-cat-dropup';
  dd.dataset.i=i;
  dd.style.cssText='position:absolute;top:26px;left:0;';
  dd.innerHTML=Object.keys(catIcon).map(c=>`<button class="cat-dropup-opt" onclick="event.stopPropagation();setItemCat(${i},'${c}')" title="${c}"><i class="ti ${catIcon[c]} ico-sz-14" aria-hidden="true"></i></button>`).join('');
  btnEl.parentElement.appendChild(dd);
  setTimeout(()=>document.addEventListener('click',function h(e){if(!dd.contains(e.target)&&e.target!==btnEl){dd.remove();document.removeEventListener('click',h);}}),0);
}
function setItemCat(i,cat){
  const todos=getReserveTodos();
  if(todos[i]){todos[i].cat=cat;saveReserveTodos(todos);}
  renderReserveList();
}
function startEditReserveTodo(i){
  const list=document.getElementById('reserve-list');if(!list)return;
  const span=list.querySelector(`.reserve-text[data-i="${i}"]`);if(!span)return;
  const todos=getReserveTodos();const t=todos[i];if(!t)return;
  const editCid=t.cid;
  const inp=document.createElement('textarea');
  inp.className='reserve-edit-inp';
  inp.rows=1;
  inp.value=t.text;
  inp.style.cssText='flex:1;font-size:var(--main-text-size);color:var(--tp);background:transparent;border:none;border-bottom:1px solid var(--tm);outline:none;font-family:inherit;resize:none;padding:0;';
  span.replaceWith(inp);
  inp.focus();
  inp.setSelectionRange(inp.value.length,inp.value.length);
  let committed=false;
  const commit=()=>{
    if(committed)return;committed=true;
    const val=inp.value.trim();
    const cur=getReserveTodos();
    const j=editCid?cur.findIndex(x=>x&&x.cid===editCid):i; // 5-5: 입력하는 사이 목록이 바뀌어도 고치던 항목에 저장
    if(cur[j]&&val&&val!==cur[j].text){cur[j].text=val;saveReserveTodos(cur);}
    renderReserveList();
  };
  inp.addEventListener('blur',commit);
  inp.addEventListener('keydown',e=>{
    if(e.isComposing||e.keyCode===229)return;
    if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();inp.blur();}
    if(e.key==='Escape'){committed=true;renderReserveList();}
  });
}
function addReserveTodo(){
  const inp=document.getElementById('reserve-inp');
  const text=inp?inp.value.trim():'';if(!text)return;
  const todos=getReserveTodos();
  todos.push({text,done:false,created:Date.now(),timeSection:'none',cid:genCid(),cat:_reserveCat});
  saveReserveTodos(todos);
  if(inp){inp.value='';inp.style.height='';}
  renderReserveList();
}
function deleteReserveTodo(i){
  const todos=getReserveTodos();
  const t=todos[i];if(t)addDelPending('todos',RESERVE_DK,t.cid);
  todos.splice(i,1);saveReserveTodos(todos);renderReserveList();
}
// 조각 구분(>, /)이 있는 보관함 항목은 날짜 모달에서 보낼 조각만 골라 이동 — 안 고른 조각은 보관함에 남음.
// 선택 상태는 모달이 열려 있는 동안만 쓰는 임시값이라 저장/동기화 대상 아님. 조각 파싱은 parseTodoTextParts 재사용.
let _reservePartCtx=null; // {prefix,parts,hasPrefix,sel:Set<인덱스>} — 조각이 2개 미만이면 null(칩 없이 기존 동작)
function renderReservePartChips(){
  const row=document.getElementById('reserve-part-row');if(!row)return;
  const c=_reservePartCtx;
  if(!c){row.style.display='none';row.innerHTML='';return;}
  row.style.display='flex';
  const pre=c.hasPrefix?`<span class="reserve-part-prefix">${escapeHtml(c.prefix)} &gt;</span>`:'';
  row.innerHTML=pre+c.parts.map((p,k)=>`<button type="button" class="todo-frag-chip${c.sel.has(k)?' sel':''}" onclick="toggleReservePart(${k})">${escapeHtml(p)}</button>`).join('');
}
function toggleReservePart(k){
  const c=_reservePartCtx;if(!c)return;
  if(c.sel.has(k))c.sel.delete(k);else c.sel.add(k);
  renderReservePartChips();
}
function _joinReserveParts(c,idxs){
  const body=idxs.map(k=>c.parts[k]).join(' / ');
  return c.hasPrefix?`${c.prefix} > ${body}`:body;
}
function openReserveMoveModal(i){
  _reserveMoveIdx=i;_reserveSection='none';pinTarget('reserveMove',getReserveTodos(),i);
  setReserveSection('none');
  const dateInp=document.getElementById('reserve-date-inp');
  if(dateInp)dateInp.value=dateKey(new Date());
  const t=getReserveTodos()[i];
  const pp=t?parseTodoTextParts(t.text):null;
  _reservePartCtx=(pp&&pp.parts.length>1)?{prefix:pp.prefix,parts:pp.parts,hasPrefix:pp.hasPrefix,sel:new Set(pp.parts.map((_,k)=>k))}:null;
  renderReservePartChips();
  document.getElementById('reserve-date-modal').classList.add('on');
}
function setReserveSection(s){
  _reserveSection=s;
  const map={morning:'rsec-morning',afternoon:'rsec-afternoon',night:'rsec-night',none:'rsec-none'};
  Object.keys(map).forEach(k=>{
    const btn=document.getElementById(map[k]);
    if(!btn)return;
    btn.classList.toggle('active',k===s);
  });
}
function confirmReserveMove(){
  const val=document.getElementById('reserve-date-inp').value;
  if(!val||_reserveMoveIdx<0)return;
  const todos=getReserveTodos();
  _reserveMoveIdx=resolveTarget('reserveMove',todos,_reserveMoveIdx);if(_reserveMoveIdx<0)return;
  const t=todos[_reserveMoveIdx];if(!t)return;
  const c=_reservePartCtx;
  let movedText=t.text,stayText=null; // stayText: 보관함에 남길 텍스트(조각을 일부만 보낼 때만 있음)
  if(c){
    if(!c.sel.size){showToast('이동할 조각을 고르세요');return;}
    const all=c.parts.map((_,k)=>k);
    movedText=_joinReserveParts(c,all.filter(k=>c.sel.has(k)));
    const stay=all.filter(k=>!c.sel.has(k));
    if(stay.length)stayText=_joinReserveParts(c,stay);
  }
  if(stayText!==null){
    t.text=stayText; // 안 고른 조각은 같은 항목(cid 유지)으로 보관함에 남김
  }else{
    addDelPending('todos',RESERVE_DK,t.cid); // 전부 이동 — 보관함에서 제거(삭제 의도 기록)
    todos.splice(_reserveMoveIdx,1);
  }
  saveReserveTodos(todos);
  // 선택한 날짜 투두에 추가
  const newTodo={text:movedText,done:false,created:Date.now(),timeSection:_reserveSection,cid:genCid(),..._carryTodoLink(t)};
  const targetTodos=getTodos(val);targetTodos.push(newTodo);saveTodos(val,targetTodos);
  // 오늘 날짜면 화면도 갱신
  if(val===dateKey(currentDate))renderTodos();
  closeModal('reserve-date-modal');
  _reserveMoveIdx=-1;_reserveSection='none';_reservePartCtx=null;
  renderReserveList();
  showToast(val+' 투두에 추가했어요 ✓');
}

// ══════════════════════════════════════════════════════════
// ██ 초기화 (2/2 — 나머지는 LOAD 부근) — HOME 재진입/INIT/마이그레이션 ██
// ══════════════════════════════════════════════════════════
// ── HOME



// ── INIT
updateDateUI();
loadDaily();
// ── 알림 탭 → 팝업 ──
// 서버(send-alerts)가 Declarative Web Push(iOS 18.4+)로 navigate URL(?snooze=/?memo=…&aid=…)을 실어 보내고, 알림을 탭하면
// 앱이 백그라운드/종료 상태여도 iOS가 그 URL로 앱을 열어준다. 이 함수가 URL을 읽어 팝업을 띄우고, aid로 alerts.opened에
// "탭해서 열림"을 기록한다(팝업 없는 알림도 aid만 있으면 기록). 앱에 들어올 때마다 안 본 알림을 폴링해 띄우던 방식은 없앴다 —
// notificationclick이 iOS PWA 백그라운드에서 발화하지 않던 문제의 우회였고, 알림을 안 눌러도 팝업이 뜨는 부작용이 있었다.
// - snooze=<cid>: 할일/스누즈 알림 — 스누즈 시트(openSnoozePopup).
// - memo=rhythm&cid=xxx: 리듬 1/3시간 진행중 알림 — 해당 리듬블록을 찾아 그 카테고리로 연다.
//   로컬 30일 캐시 범위 밖(예: 자정을 넘겨 어제 블록인 경우)일 수 있어, 못 찾으면 서버에서 직접 조회.
// - memo=sleep: 23시 취침 회고 — 리듬블록에 종속되지 않는 단독 메모라 조회 없이 바로 연다. 서버가 t/b를 실어 보내면 그 문구, 없으면 기본 문구.
// - memo=sleepscore: 09:00 수면 점수 미등록 — 점수 입력창(promptSleepScore)을 연다. 그 사이 등록했으면 열지 않음.
const MEMO_URL_DEFAULT_COPY={
  sleep:['오늘 하루는 어땠나요?','잠들기 전, 오늘을 짧게 남겨보세요.']
};
async function _openFromNotificationUrl(){
  const params=new URLSearchParams(location.search);
  const snoozeCid=params.get('snooze'); // 할일 알림 — 스누즈 시트
  const memoType=params.get('memo');
  const aid=params.get('aid'); // 알림 row id — 알림을 눌러 열렸음을 alerts.opened에 기록(이제 "열림" = 실제로 탭해서 들어옴)
  const markAlertOpened=()=>{ if(aid)Promise.resolve(supaFetch(`alerts?id=eq.${encodeURIComponent(aid)}`,'PATCH',{opened:true})).catch(()=>{}); };
  const hasPopup=!!snoozeCid||['rhythm','sleep','sleepscore'].includes(memoType);
  if(aid||hasPopup){markAlertOpened();history.replaceState(null,'',location.pathname);} // 처리 후 URL 정리(뒤로가기/새로고침 시 재실행 방지) — 팝업 없는 알림(아침 브리핑·리포트 등)도 탭으로 열렸음은 기록
  if(!hasPopup)return false;
  if(snoozeCid){openSnoozePopup(snoozeCid);return true;}
  const todayDk=dateKey(new Date());
  const copy=MEMO_URL_DEFAULT_COPY[memoType];
  if(copy){openRhythmMemoModal(memoType,todayDk,params.get('t')||copy[0],params.get('b')||copy[1]);return true;}
  if(memoType==='sleepscore'){if(getSleepScore(todayDk)==null)promptSleepScore(todayDk);return true;} // 그 사이 등록했으면 팝업 생략
  const cid=params.get('cid');
  if(!cid)return true; // memo=rhythm인데 cid가 없는 이상 케이스 — URL은 이미 처리(정리)했으니 더 할 일 없음
  let found=null,foundDk=null;
  for(let i=0;i<2;i++){ // 자정을 막 넘긴 경우까지 고려해 오늘/어제 두 날짜만 로컬에서 우선 탐색
    const d=new Date();d.setDate(d.getDate()-i);
    const dk=dateKey(d);
    const b=getRhythmBlocks(dk).find(x=>x.cid===cid);
    if(b){found=b;foundDk=dk;break;}
  }
  if(!found){
    // 로컬에 없으면 서버에서 직접 조회(오래 지난 알림을 뒤늦게 클릭한 경우 등)
    const rows=await supaFetch(`rhythm_blocks?client_id=eq.${encodeURIComponent(cid)}&limit=1`);
    if(rows&&rows[0]){found=rhythmBlockRowToLocal(rows[0]);foundDk=rows[0].date_key;}
  }
  if(!found||!found.cat)return true;
  const title=_buildRhythmMemoTitle(found.cat,found.start,found.end,found.text);
  if(!title)return true;
  openRhythmMemoModal(found.cat,foundDk||todayDk,title,'지금 이 순간을 기록해보세요.');
  return true;
}
// 새로고침/앱 완전종료 후 재시작 시, 켜져 있던 독서 스톱워치를 이어서 복원.
// localStorage에 저장된 시작시각이 있으면(=종료 처리 없이 앱이 닫힌 경우) 그 시각 기준으로
// 경과시간을 계산해 스톱워치를 다시 돌아가는 상태로 되살린다.
_swSw.restoreFromStorage();
setTimeout(checkLongRunningContent,3000); // 시작 후 동기화가 어느 정도 끝난 뒤 6시간 초과 콘텐츠 막대 확인
reconcileStopwatchesWithBlocks(); // 복원된 스톱워치의 막대가 이미 닫혀 있으면(잠들기 전 켜 둔 채 취침시각이 등록된 경우 등) 바로 정리
// 최초 로드 시엔 로컬 캐시만으로 그려지므로(completedAt 등 최신 서버값 반영 전),
// online/visibilitychange 이벤트를 기다리지 않고 여기서 한 번 동기화를 실행해 최신 상태로 맞춘다.
// 시작 동기화는 initSync 한 길로(8단계, 11/26) — 예전엔 여기서 syncAll을 바로 돌리고 0.5초 뒤 initSync가 또 돌아
// 같은 날짜를 두 번 올리고 받았음. 이제 initSync가 끝난 뒤 syncAll을 한 번만 이어서 부름(initSync 끝부분).
if(navigator.onLine){
  cleanupOldDailyCache(); // fire-and-forget — 실패해도 다음 앱 시작 때 재시도되므로 await로 초기화를 막지 않음
  processPhotoR2DeleteQueue(); // 지난 세션에서 R2 삭제가 실패해 대기열에 남은 사진이 있으면 재시도
}
runPruneOldDays(); // 6-2: 켜져 있을 때만, 하루 한 번
restoreMemoPhotoQueue(); // 지난번 앱이 닫혀 못 올린 사진 이어서 올리기(오프라인이면 표시만 복원, online 때 업로드)

// Service Worker 등록 (오프라인 지원)
if('serviceWorker' in navigator){
  window.addEventListener('load',()=>{
    navigator.serviceWorker.register('./sw.js').then(reg=>{
      reg.update().catch(()=>{}); // 오프라인이면 실패하는 게 정상
    }).catch(()=>{});
  });
}

// 앱 시작 시 항상 Supabase에서 복구 (로컬 무시)
// 전부 받기가 끝난 뒤 번호표 기준을 세움. 하나라도 못 받았으면 '전부 받음'으로 표시하지 않아 다음에 다시 전부 받음.
// 방금 올리느라 안 받은 날짜와, 아직 올릴 것이 남아 덮지 않은 날짜는 '받을 것'에 적어 둠.
function _markFullSynced(d,fails0,upDates,today){
  if(!d||typeof d!=='object')return;
  const whole=_supaFails===fails0;
  if(_syncState()&&!d.reset)_absorbChanges(d);
  else if(whole)S.set(SYNC_KEY,{ver:d.ver,todo:[]});
  else{try{localStorage.removeItem(SYNC_KEY);}catch(e){}return;}
  const st=_syncState(),add=(t,k)=>{if(!st.todo.some(x=>x[0]===t&&x[1]===k))st.todo.push([t,k,d.ver]);};
  upDates.forEach(k=>Object.keys(_SYNC_LS).forEach(t=>add(t,k)));
  const T={todos:'todos',memos:'memos',rblocks:'rhythm_blocks',sleep:'sleep',meals:'meal_entries',contents:'contents'};
  _collectPendingTargets().forEach(([t,k])=>{
    if(T[t])add(T[t],k);
    else if(t==='hc')add('habit_checks',k.replace('week:',''));
    else if(t==='wchallenge')add('goal_notes','wchallenge_'+k);
    else if(t==='gpend')add(k==='habits'||k==='recurring_items'?k:'goal_notes',k==='habits'||k==='recurring_items'?'*':k);
  });
  if(whole){st.full=st.all=today;st.build=APP_BUILD;}
  S.set(SYNC_KEY,st);
}
async function initSync(){
  if(!navigator.onLine){_initSyncDone=true;return;}
  const _t0=performance.now();
  // 오늘 이미 30일치를 전부 받아 둔 기기면, 남은 것을 올리고 바뀐 것만 받음(보통 요청 1번). 하루의 첫 실행·앱 파일이 바뀐 뒤에는 아래에서 전부 받음
  const st0=_syncState(),today0=dateKey(new Date());
  if(st0&&st0.full===today0&&st0.build===APP_BUILD){
    syncUserTimezoneIfChanged();
    try{await syncAll();}catch(e){logAppErr('initSync',e);}
    _initSyncDone=true;_logInitSyncMs(performance.now()-_t0);
    maybeBackfillWeeklyReports();
    return;
  }
  syncUserTimezoneIfChanged(); // fire-and-forget — 시간대 안 바뀌었으면 로컬 비교만 하고 끝나 로딩에 영향 없음
  window._restoring=true;
  // 첫 동기화 도중 오류(예: 예상 밖 모양의 데이터로 렌더가 실패)가 나도 잠금이 반드시 풀리게 함(감사 P1-7) —
  // 예전엔 잠금이 남아 그 세션 내내 다운로드와 2분 재시도가 멈췄음
  const d0=await _askChanges(st0?st0.ver:null),fails0=_supaFails; // 전부 받기 '전에' 번호를 읽어 둠 — 받는 도중 바뀐 것은 다음에 다시 잡힘
  try{
    var dates=[];
    for(var i=29;i>=0;i--){var d=new Date();d.setDate(d.getDate()-i);dates.push(dateKey(d));}
    // 미래 6일치 날짜 추가
    var futureDates=[];
    for(var i=1;i<=6;i++){var d=new Date();d.setDate(d.getDate()+i);futureDates.push(dateKey(d));}
    var uploadedDates={};
    // pending 있는 날짜는 Up 먼저 — 로컬 데이터 보호
    for(var i=0;i<dates.length;i++){
      var dk=dates[i];
      var didUp=false;
      // 아래 각 syncXxxUp 호출은 반환값(성공 여부)을 확인해 성공했을 때만 pending을 끄고 uploadedDates에
      // 표시한다. 예전엔 무조건 껐는데, 업로드가 실패(오프라인 전환 순간 등)해도 pending이 꺼지고
      // uploadedDates에 찍혀 아래 pastDown 대상에서도 빠져버려, "Up도 실패, Down도 스킵"으로 로컬 변경사항이
      // 통째로 유실되는 경로가 있었음(기기간 체크 상태가 반복적으로 되돌아가던 문제와 연결).
      if(S.get(S.key('todos_pending',dk))){
        if(await upAndClear('todos',dk))didUp=true;
      }
      if(S.get(S.key('memos_pending',dk))){
        if(await upAndClear('memos',dk))didUp=true;
      }
      if((S.get(S.key('meals_fields_pending',dk))||[]).length){
        await syncMealsUp(dk);
      }
      if(S.get(S.key('rblocks_pending',dk))){
        if(await upAndClear('rblocks',dk))didUp=true;
      }
      if(didUp)uploadedDates[dk]=true;
    }
    // 오늘 날짜는 다른 모든 동기화(wchallenge/습관/콘텐츠/하루한줄/월간캘린더 등)보다
    // 먼저, 확실하게 최신화한다(3번 안정화). 예전엔 이 갱신이 그 부수 작업들 전부가
    // 끝난 뒤에야 실행돼서, 초기 로딩 시 화면이 "오래된 로컬 캐시"로 먼저 그려진 채 한참(때로는
    // 수 분) 동안 정확한 값으로 안 바뀌는 지연이 있었다(반복투두 아이콘이 늦게 나타나던 현상의
    // 체감 시간 대부분이 여기서 비롯됨 — 근본 원인인 필드 누락은 이미 앞서 고쳤지만, 정상 필드라도
    // 늦게 도착하면 같은 지연 체감이 남는다). uploadedDates에 없으면(방금 Up 안 했으면) 바로 Down.
    {
      const todayDk=dateKey(new Date());
      if(!uploadedDates[todayDk]){
        await syncTodosDown(todayDk);
      }
    }
    // 미래 날짜 pending Up
    for(var i=0;i<futureDates.length;i++){
      var fdk=futureDates[i];
      if(S.get(S.key('todos_pending',fdk))){
        if(await upAndClear('todos',fdk))uploadedDates[fdk]=true;
      }
    }
    // (2026-12-04) 서로 관계없는 표들의 내려받기는 동시에 보냄 — 예전엔 약 25번을 하나씩 차례로 기다려 스플래시가 길어졌음.
    // 같은 저장 자리를 건드리는 작업끼리는 한 줄(체인) 안에서 예전 순서 그대로 실행하고, 하나가 실패해도 나머지는 계속(allSettled).
    var wk=weekKey(new Date());
    const nowB=new Date();
    var mon=mondayOf(new Date());
    const _settle=async(label,jobs)=>{
      (await Promise.allSettled(jobs)).forEach(r=>{if(r.status==='rejected')console.error('initSync '+label,r.reason);});
    };
    await _settle('묶음1',[
      // 주간 목표 — 올릴 게 있으면 Up, 없으면 Down
      S.get('wchallenge_pending_'+wk)?autoSync('wchallenge','wchallenge_'+wk):syncWChallengeDown(wk),
      // 습관 / 습관체크 — 항상 동기화 (이전엔 syncAll에만 있어서 PC 사파리 등 새 탭에서 누락되던 버그)
      syncHabitsDown(),syncHabitGoalsDown(),syncRowsDown('menulib'),syncRowsDown('body'),syncRowsDown('pantry'),syncGoalDown('reading_dates'),
      syncGoalDown(S.key('mgoal',monthKey(nowB))),
      // 콘텐츠(책 포함) 최근 6개월 — 이번 달 포함(예전엔 이번 달을 한 번 더 받던 중복이 있었음). 내부에서 pending이면 병합 후 자동 Up
      ...[0,1,2,3,4,5].map(i=>syncContentsDown(monthKey(new Date(nowB.getFullYear(),nowB.getMonth()-i,1)))),
      // 문장 수집 — 내려받기 → 삭제 대기 → 올리기 대기를 예전 순서대로
      (async()=>{
        await flushQuoteDels();
        await syncQuotesDownAll();
        for(const q of getQuotes()){
          if(S.get('quote_pending_'+q.cid))await syncQuoteUp(q.cid);
        }
      })(),
      // 이번 주 습관체크와 이번 달 범위(같은 체크 자리를 함께 씀) — 예전 순서 그대로 한 줄로
      (async()=>{await syncHCDown(wk);await syncMonthRange(nowB.getFullYear(),nowB.getMonth());})(),
      // 하루한줄 — 이번 주 월~일
      ...[0,1,2,3,4,5,6].map(i=>{const od=new Date(mon);od.setDate(mon.getDate()+i);return syncGoalDown(S.key('oneline',dateKey(od)));})
    ]);
    // Up 하지 않은 날짜만 Supabase → 로컬 복원 (pending 체크는 각 함수 내부에서 처리) — 지난 30일·앞으로 6일을 한 번에 범위쿼리로.
    // 이번 달 범위(syncMonthRange)와 같은 날짜 자리를 쓰므로 묶음1이 끝난 뒤에 실행(예전과 같은 순서).
    {
      const pastDown=dates.filter(dk=>!uploadedDates[dk]);
      const futureDown=futureDates.filter(fdk=>!uploadedDates[fdk]);
      const both=[...pastDown,...futureDown];
      await _settle('묶음2',[
        syncTodosDownMany(both),syncMemosDownMany(both),
        syncSleepDownMany(pastDown),syncMealsDownMany(both),syncRhythmBlocksDownMany(both),
        // 예비 투두
        S.get(S.key('todos_pending',RESERVE_DK))
          ?upAndClear('todos',RESERVE_DK)
          :syncTodosDown(RESERVE_DK)
      ]);
    }
  }finally{
    window._restoring=false;
  }
  _markFullSynced(d0,fails0,Object.keys(uploadedDates||{}),today0);
  loadDaily();
  refreshIfTabOpen('v-weekly',loadWeekly);
  refreshIfTabOpen('v-monthly',loadMonthly);
  _initSyncDone=true;
  _logInitSyncMs(performance.now()-_t0);
  refreshHomeIfOpen(); // 첫 동기화가 끝난 시점에 홈이 열려 있으면 받아온 최신 데이터로 다시 그림
  _chRefreshIfOpen(); // 앱을 켜자마자 콘텐츠 허브에 들어간 경우 — 받아온 데이터로 채움
  maybeBackfillWeeklyReports(); // 지난주 리포트 보완 생성(월요일 한정) — 동기화로 지난주 데이터가 최신이 된 직후
  syncAll(); // 남은 업로드 대기와, 전부 받는 동안 바뀐 것을 이어서 한 번(보통 요청 1번)
}
// 앱 시작 동기화에 걸린 시간 기록(최근 10회) — 설정 > 기기 저장 줄에 최근·평균으로 표시. 스플래시 길이 점검용(2026-12-04).
function _logInitSyncMs(ms){
  try{const log=(S.get('init_sync_ms')||[]).slice(-9);log.push({at:Date.now(),ms:Math.round(ms)});S.set('init_sync_ms',log);}catch(e){}
}
// 오늘 이미 전부 받아 둔 기기면 바뀐 것만 확인하므로, 신호가 약해도 시작 화면을 오래 붙잡지 않음(아래 deadline)
const _quickStart=(s=>!!s&&s.full===dateKey(new Date())&&s.build===APP_BUILD)(_syncState());
setTimeout(initSync, 50);
setTimeout(checkAndRecoverPushSubscription, 1500);
// initSync(오프라인이면 즉시 반환) 완료와 최소 스플래시 시간 중 늦게 끝나는 쪽에 맞춰 해제.
// 혹시 실패해도 정해 둔 시간 뒤엔 반드시 내려가도록 방어.
(async function waitAndHideSplash(){
  await _splashMinTimer;
  const deadline=Date.now()+(_quickStart?1500:8000); // 동기화가 비정상적으로 오래 걸려도 이 시간 뒤엔 화면을 보여줌(동기화는 뒤에서 계속)
  while(!_initSyncDone&&Date.now()<deadline){
    await new Promise(res=>setTimeout(res,50));
  }
  hideSplash();
  // 1시간 리마인드 알림으로 콜드 스타트된 경우 — 스플래시가 완전히 사라진 뒤에만 메모 모달을 띄운다.
  syncBirthdayFromServer(); // 서버에 저장된 생일을 로컬 사본(스플래시용)과 맞춤
  _openFromNotificationUrl(); // 알림 탭으로 열린 경우(URL 파라미터)에만 팝업
  setTimeout(checkNewVersion,4000);
})();

// ── 검색(메모·투두·스크랩) ──
// 서버 함수 search_records(글자 포함 검색, 그룹별 limit/offset, 기간 지정 시 날짜 없는 보관함 자동 제외)만 호출 — 기기 데이터는 훑지 않으므로 앱 속도에 영향 없음.
// 전체 타입 보기는 메모/투두 각 10건씩, 타입 칩을 고르면 30건씩 "더 보기". 칩 건수는 항상 "전체 조회"의 grp_total에서 가져옴.
// 타입별 이동: 메모·투두·일정·시간표는 해당 날짜 오늘탭(jumpToDailyTab), 보관함은 보관함 시트. 식사 등 새 타입은 서버 함수 SQL과 SR_BADGE/이동 분기만 추가하면 됨.
var SEARCH_PAGE=30,SEARCH_ALL_LIMIT=10,SEARCH_MIN=2;
var _srType='all',_srPeriod='all',_srSub='all',_srSeq=0,_srTimer=null,_srState='idle';
var _srAllRows=[],_srCnt={memo:0,todo:0,scrap:0},_srListRows=[],_srListTotal=0,_srQ='';
var SR_SUB_KINDS={all:['todo','timetable','event','reserve'],todo:['todo'],event:['event'],timetable:['timetable']};
var SR_BADGE={memo:'메모',todo:'투두',event:'일정',timetable:'시간표',reserve:'보관함',scrap:'스크랩'};
// 상태를 바꾸고 칩·본문을 함께 다시 그림 / 조회 결과 초기화 / 조건(타입·기간·종류)이 바뀌었을 때 칩을 갱신하고 재조회
function _srSetState(st){_srState=st;renderSearchChips();renderSearchBody();}
function _srClearResults(){_srAllRows=[];_srListRows=[];_srListTotal=0;_srCnt={memo:0,todo:0,scrap:0};}
function _srRerun(){renderSearchChips();if(_srQ.length>=SEARCH_MIN)runSearch();}
function _srKinds(){
  if(_srType==='memo'||_srType==='scrap')return [_srType];
  if(_srType==='todo')return SR_SUB_KINDS[_srSub]||SR_SUB_KINDS.all;
  return null;
}
function _srPeriodRange(){
  if(_srPeriod==='all')return {from:null,to:null};
  const d=new Date();d.setMonth(d.getMonth()-(_srPeriod==='1m'?1:3));
  return {from:dateKey(d),to:null};
}
function _srFetch(q,kinds,limit,offset){
  const r=_srPeriodRange();
  return supaFetch('rpc/search_records','POST',{p_q:q,p_kinds:kinds,p_from:r.from,p_to:r.to,p_limit:limit,p_offset:offset});
}
function openSearch(){
  _srType='all';_srPeriod='all';_srSub='all';_srSeq++;_srQ='';
  _srClearResults();
  const inp=document.getElementById('sr-inp');inp.value='';
  document.getElementById('sr-clear').style.display='none';
  document.getElementById('search-ov').classList.add('on');
  _srSetState('idle');
  inp.focus();
}
function closeSearch(){
  clearTimeout(_srTimer);_srSeq++;
  const inp=document.getElementById('sr-inp');if(inp)inp.blur();
  document.getElementById('search-ov').classList.remove('on');
}
function clearSearchInput(){
  const inp=document.getElementById('sr-inp');inp.value='';
  document.getElementById('sr-clear').style.display='none';
  inp.focus();onSearchInput();
}
function onSearchInput(){
  const v=document.getElementById('sr-inp').value;
  document.getElementById('sr-clear').style.display=v?'':'none';
  clearTimeout(_srTimer);
  _srTimer=setTimeout(runSearch,400);
}
function onSearchKey(e){
  if(e.isComposing||e.keyCode===229)return;
  if(e.key==='Enter'){
    e.preventDefault();clearTimeout(_srTimer);
    _srCommitRecent(e.target.value);
    runSearch();e.target.blur();
  }
}
async function runSearch(){
  const q=(document.getElementById('sr-inp').value||'').trim();
  const seq=++_srSeq;
  _srQ=q;
  if(q.length<SEARCH_MIN)return _srSetState('idle');
  if(!navigator.onLine)return _srSetState('offline');
  _srState='loading';renderSearchBody();
  // 건수(칩)와 전체 보기용 조회 — 전체 타입일 땐 그룹별 10건을 그대로 쓰고, 타입 칩 선택 중엔 건수만 필요해서 1건만 받음
  const all=await _srFetch(q,null,_srType==='all'?SEARCH_ALL_LIMIT:1,0);
  if(seq!==_srSeq)return;
  if(!all)return _srSetState('fail');
  _srClearResults();
  _srAllRows=all;
  all.forEach(r=>{_srCnt[r.src]=Math.max(_srCnt[r.src]||0,Number(r.grp_total)||0);});
  if(_srType!=='all'){
    const list=await _srFetch(q,_srKinds(),SEARCH_PAGE,0);
    if(seq!==_srSeq)return;
    if(!list)return _srSetState('fail');
    _srListRows=list;_srListTotal=list.length?Number(list[0].grp_total)||list.length:0;
  }
  _srSetState('ok');
}
function setSrType(t){_srType=t;_srSub='all';_srRerun();}
function setSrPeriod(p){_srPeriod=p;_srRerun();}
function setSrSub(k){_srSub=k;_srRerun();}
async function searchLoadMore(){
  const seq=_srSeq;
  const res=await _srFetch(_srQ,_srKinds(),SEARCH_PAGE,_srListRows.length);
  if(seq!==_srSeq||!res)return;
  _srListRows=_srListRows.concat(res);
  renderSearchBody();
}
function cycleSrPeriod(){const o=['all','1m','3m'];setSrPeriod(o[(o.indexOf(_srPeriod)+1)%3]);}
function renderSearchChips(){
  const ok=_srState==='ok';
  const tot=_srCnt.memo+_srCnt.todo+_srCnt.scrap;
  const chip=(on,label,fn)=>`<button type="button" class="sr-chip${on?' on':''}" onclick="${fn}">${label}</button>`;
  const n=v=>ok?` ${v}`:'';
  const perLbl={all:'전체 기간','1m':'1개월','3m':'3개월'}[_srPeriod];
  document.getElementById('sr-chips-type').innerHTML=
    chip(_srType==='all','전체'+n(tot),"setSrType('all')")+
    chip(_srType==='memo','메모'+n(_srCnt.memo),"setSrType('memo')")+
    chip(_srType==='todo','투두'+n(_srCnt.todo),"setSrType('todo')")+
    chip(_srType==='scrap','스크랩'+n(_srCnt.scrap),"setSrType('scrap')")+
    `<button type="button" class="sr-chip sr-per" onclick="cycleSrPeriod()">${perLbl}<i class="ti ti-chevron-down" style="font-size:12px;" aria-hidden="true"></i></button>`;
  const sub=document.getElementById('sr-chips-sub');
  sub.style.display=_srType==='todo'?'flex':'none';
  sub.innerHTML=
    chip(_srSub==='all','전체',"setSrSub('all')")+
    chip(_srSub==='todo','투두',"setSrSub('todo')")+
    chip(_srSub==='event','일정',"setSrSub('event')")+
    chip(_srSub==='timetable','시간표',"setSrSub('timetable')");
}
function _srSnippet(t,q){
  t=(t||'').replace(/\s+/g,' ').trim();
  const i=t.toLowerCase().indexOf(q.toLowerCase());
  let s=t,pre='';
  if(t.length>140&&i>60){s=t.slice(i-40);pre='…';}
  if(s.length>180)s=s.slice(0,180)+'…';
  return pre+s;
}
function _srHl(text,q,cls){
  if(!q)return escapeHtml(text);
  const low=text.toLowerCase(),ql=q.toLowerCase();
  let out='',pos=0,i;
  while((i=low.indexOf(ql,pos))>=0){
    out+=escapeHtml(text.slice(pos,i))+'<span class="sr-hl'+(cls==='todo'?' todo':'')+'">'+escapeHtml(text.slice(i,i+q.length))+'</span>';
    pos=i+q.length;
  }
  return out+escapeHtml(text.slice(pos));
}
function _srShortDate(dk){
  const m=/^\d{4}-(\d{2})-(\d{2})$/.exec(dk||'');if(!m)return '';
  const y=+dk.slice(0,4),dow=DAYS[new Date(y,+m[1]-1,+m[2]).getDay()];
  return `${m[1]}.${m[2]} (${dow})`;
}
function _srMonthLabel(dk){
  const m=/^(\d{4})-(\d{2})-\d{2}$/.exec(dk||'');
  return m?`${m[1]}년 ${+m[2]}월`:'보관함';
}
// 카드 윗줄은 날짜(+시각)만. 메모·일반 투두는 섹션 제목 알약이 이미 종류를 알려주므로 배지 생략, 시간표·일정만 노랑 배지.
function _srCardHtml(r,q){
  const time=r.memo_time||r.event_time||'';
  let meta=r.date_key==='reserve'?'':_srShortDate(r.date_key)+(time?` · ${escapeHtml(time)}`:'');
  if(r.sub==='event'&&r.event_end_date&&r.event_end_date!==r.date_key){
    const e=/^\d{4}-(\d{2})-(\d{2})$/.exec(r.event_end_date);
    if(e)meta+=` ~ ${+e[1]}/${+e[2]}`;
  }
  const badge=(r.sub==='timetable'||r.sub==='event')?`<span class="sr-badge todo">${SR_BADGE[r.sub]}</span>`:'';
  const metaHtml=(meta||badge)?`<div class="sr-meta"><span>${meta}</span>${badge}</div>`:'';
  return `<div class="sr-card" onclick="openSearchResult('${r.date_key}','${r.sub}','${escapeAttr(r.cid||'')}')">${metaHtml}
    <div class="sr-txt${r.done?' done':''}">${_srHl(_srSnippet(r.txt,q),q,r.src)}</div></div>`;
}
function _srSecHead(src,total){
  return `<div class="sr-gh"><span class="sr-badge ${src}">${SR_BADGE[src]}</span><span>${total}건</span></div>`;
}
// 월이 바뀔 때마다 "───── 2026년 10월" 구분줄(글자는 오른쪽). 보관함은 날짜가 없어 마지막에 "보관함" 줄로 묶임.
function _srGroupHtml(rows,q){
  let h='',cur=null;
  rows.forEach(r=>{
    const m=_srMonthLabel(r.date_key);
    if(m!==cur){cur=m;h+=`<div class="sr-mon"><span>${m}</span></div>`;}
    h+=_srCardHtml(r,q);
  });
  return h;
}
function renderSearchBody(){
  const body=document.getElementById('sr-body');if(!body)return;
  const q=_srQ;
  if(_srState==='loading'){body.innerHTML='<div class="sr-empty">검색 중…</div>';return;}
  if(_srState==='offline'){body.innerHTML='<div class="sr-empty">오프라인에서는 검색할 수 없어요</div>';return;}
  if(_srState==='fail'){body.innerHTML='<div class="sr-empty">검색에 실패했어요<br>네트워크를 확인하고 다시 시도해 주세요</div>';return;}
  if(_srState!=='ok'){
    const rec=_srRecents();
    const q0=(document.getElementById('sr-inp').value||'').trim();
    let h='';
    if(rec.length){
      h+=`<div class="sr-recent-hd"><span>최근 검색어</span><span style="cursor:pointer;" onclick="clearSearchRecents()">전체 삭제</span></div><div class="sr-recent-row">`+
        rec.map((r,i)=>`<button type="button" class="sr-chip" onclick="searchRecentPick(${i})">${escapeHtml(r)}</button>`).join('')+`</div>`;
    }
    h+=q0.length===1?'<div class="sr-empty">2글자 이상 입력해 주세요</div>':'<div class="sr-empty">2글자 이상 입력하면 검색해요<br><span style="font-size:var(--dow-label-size);">메모·투두·스크랩 전체 기록에서 찾아요</span></div>';
    body.innerHTML=h;return;
  }
  const none=`<div class="sr-empty">일치하는 기록이 없어요${_srPeriod!=='all'?'<br>기간을 늘려 보세요':''}</div>`;
  if(_srType==='all'){
    const memo=_srAllRows.filter(r=>r.src==='memo'),todo=_srAllRows.filter(r=>r.src==='todo'),scrap=_srAllRows.filter(r=>r.src==='scrap');
    if(!memo.length&&!todo.length&&!scrap.length){body.innerHTML=none;return;}
    let h='';
    [['memo','메모',memo],['todo','투두',todo],['scrap','스크랩',scrap]].forEach(g=>{
      if(!g[2].length)return;
      const total=_srCnt[g[0]];
      h+=_srSecHead(g[0],total)+_srGroupHtml(g[2],q);
      if(total>g[2].length)h+=`<div class="sr-more" onclick="setSrType('${g[0]}')">${g[1]} ${total-g[2].length}건 더 보기</div>`;
    });
    body.innerHTML=h;return;
  }
  if(!_srListRows.length){body.innerHTML=none;return;}
  let h=_srSecHead(_srType,_srListTotal)+_srGroupHtml(_srListRows,q);
  if(_srListTotal>_srListRows.length)h+=`<div class="sr-more" onclick="searchLoadMore()">${_srListTotal-_srListRows.length}건 더 보기</div>`;
  body.innerHTML=h;
}
function openSearchResult(dk,sub,cid){
  _srCommitRecent(_srQ);
  closeSearch();
  if(sub==='reserve'){openReserveSheet();return;}
  if(sub==='scrap'){ // 스크랩은 날짜와 무관 — 오늘탭 스크랩 목록에서 그 항목의 메뉴를 바로 엶
    jumpToDailyTab(dateKey(getLogicalDate()));setMemoMode('scrap');
    syncRowsDown('scrap').then(()=>{if(rowFind('scrap',cid)){_scrSheetCid=cid;renderScrapSheet();openSheet('scrap-sheet');}});
    return;
  }
  jumpToDailyTab(dk);
}
function _srRecents(){const r=S.get('search_recent');return Array.isArray(r)?r:[];}
function _srCommitRecent(q){
  q=(q||'').trim();if(q.length<SEARCH_MIN)return;
  const r=_srRecents().filter(x=>x!==q);r.unshift(q);
  S.set('search_recent',r.slice(0,8));
}
function searchRecentPick(i){
  const q=_srRecents()[i];if(q==null)return;
  const inp=document.getElementById('sr-inp');inp.value=q;
  document.getElementById('sr-clear').style.display='';
  runSearch();
}
function clearSearchRecents(){S.set('search_recent',[]);renderSearchBody();}

// ── 상단바 오른쪽 펼침 메뉴(검색/설정) ──
// 톱니(top-gear-btn)가 메뉴 트리거. 펼쳐지면 톱니는 닫기(✕)로 바뀌고 허브·독서 아이콘 자리에 검색·설정이 나타남(CSS .menu-open).
// 닫기 버튼, 항목 선택, 메뉴 밖 탭 모두 닫힘.
var _topMenuOpen=false;
function _renderTopMenu(){
  const bar=document.querySelector('.topbar-right');if(bar)bar.classList.toggle('menu-open',_topMenuOpen);
  const btn=document.getElementById('top-gear-btn'),ico=document.getElementById('top-gear-ico');
  if(btn)btn.classList.toggle('menu-on',_topMenuOpen);
  if(ico){
    ico.className='ti '+(_topMenuOpen?'ti-x':'ti-settings-2');
    ico.style.color=_topMenuOpen?'var(--pal-pink-text)':'var(--tm)';
  }
}
function toggleTopMenu(){_topMenuOpen=!_topMenuOpen;_renderTopMenu();}
function closeTopMenu(){if(!_topMenuOpen)return;_topMenuOpen=false;_renderTopMenu();}
function openSearchFromMenu(){closeTopMenu();openSearch();}
function openSettingsFromMenu(){closeTopMenu();openSettings();}
(function(){
  const outside=e=>{
    if(!_topMenuOpen)return;
    if(e.target.closest&&e.target.closest('#top-gear-btn,.top-menu-item'))return;
    closeTopMenu();
  };
  document.addEventListener('click',outside);
  document.addEventListener('touchstart',outside,{passive:true});
})();

// ── 앱 공용 숫자패드 — [data-numpad] 입력창(readonly)에 iOS 기본 숫자키보드 대신 앱 톤의 키패드를 띄움.
// 열릴 때 기존 값은 "교체 대기"(np-fresh) 상태 → 첫 숫자를 누르면 덮어쓰고, 이후부터 이어 입력. 값 변경은 input 이벤트로 알림.
var NumPad=(()=>{ // var: 스크립트 로딩 순서와 무관하게 closeModal에서 안전하게 참조
  let pad=null,inp=null,fresh=false;
  const KEYS=['1','2','3','4','5','6','7','8','9','','0','⌫'];
  function build(){
    pad=document.createElement('div');
    pad.className='numpad';
    pad.innerHTML='<div class="numpad-grid">'+KEYS.map(k=>k===''?'<span></span>':`<button type="button" class="np-key${k==='⌫'?' fn':''}" data-k="${k}">${k==='⌫'?'<i class="ti ti-backspace" aria-label="지우기"></i>':k}</button>`).join('')+'</div><button type="button" class="mbtn ok" data-k="done">완료</button>';
    pad.addEventListener('click',e=>{const b=e.target.closest('[data-k]');if(b)press(b.dataset.k);});
    document.body.appendChild(pad);
  }
  function setVal(v){
    inp.value=v;
    inp.dispatchEvent(new Event('input',{bubbles:true}));
  }
  function setFresh(f){fresh=f;if(inp)inp.classList.toggle('np-fresh',f);}
  function press(k){
    if(!inp)return;
    if(k==='done'){close();return;}
    if(k==='⌫'){setFresh(false);setVal(inp.value.slice(0,-1));return;}
    let v=(fresh?'':inp.value)+k;
    setFresh(false);
    v=v.replace(/^0+(?=\d)/,'');
    if(inp.maxLength>0)v=v.slice(0,inp.maxLength);
    const mx=parseInt(inp.max,10);
    if(!isNaN(mx)&&parseInt(v,10)>mx)v=String(mx);
    setVal(v);
  }
  // 패드가 가리는 만큼 입력창이 든 모달/시트를 위로 밀어 올림(닫으면 복원).
  // 모달 아래끝이 패드 위에 오도록 맞추되, 모달이 너무 커서 위가 잘리면 입력창이 보이는 선까지만 올림.
  function shiftHost(){
    const host=inp&&inp.closest('.modal,.bsheet');
    if(!host)return;
    host.style.transition='none';host.style.translate='';
    const padTop=window.innerHeight-pad.offsetHeight-28; // 모달 아래끝과 숫자패드 사이 여백
    const hr=host.getBoundingClientRect();
    let sh=Math.min(hr.bottom-padTop,Math.max(0,hr.top-8)); // 모달 전체가 패드 위로 오는 이동량(위쪽은 화면 밖으로 안 나가게 제한)
    sh=Math.max(sh,inp.getBoundingClientRect().bottom+8-padTop); // 그래도 입력창은 반드시 패드 위
    host.getBoundingClientRect(); // 리플로우 — transition 'none' 상태를 확정
    host.style.transition='translate .26s';
    if(sh>0)host.style.translate='0 -'+sh+'px';
  }
  function open(el){
    if(!pad)build();
    if(inp===el&&pad.classList.contains('on'))return;
    if(inp&&inp!==el)release();
    inp=el;
    el.classList.add('np-on');
    setFresh(!!el.value);
    pad.classList.add('on');
    shiftHost();
  }
  function release(){
    if(!inp)return;
    inp.classList.remove('np-on','np-fresh');
    const host=inp.closest('.modal,.bsheet');
    if(host)host.style.translate='';
  }
  function close(){
    if(!pad||!inp)return;
    release();
    pad.classList.remove('on');
    inp=null;
  }
  document.addEventListener('focusin',e=>{const t=e.target;if(t.matches&&t.matches('[data-numpad]'))open(t);});
  document.addEventListener('click',e=>{ // 캡처 단계 — 안쪽 요소가 stopPropagation 해도 동작. 버튼 클릭 자체는 그대로 진행됨
    const t=e.target;
    if(t.closest&&t.closest('[data-numpad]'))open(t.closest('[data-numpad]'));
    else if(pad&&pad.classList.contains('on')&&!pad.contains(t))close();
  },true);
  document.addEventListener('keydown',e=>{ // PC 물리 키보드 지원
    if(!inp)return;
    const t=e.target;
    if(t!==inp&&(t.isContentEditable||/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)))return; // 같은 모달의 메모칸 등 다른 입력 중엔 가로채지 않음
    if(/^\d$/.test(e.key))press(e.key);
    else if(e.key==='Backspace')press('⌫');
    else if(e.key==='Enter'||e.key==='Escape')close();
    else return;
    e.preventDefault();
  });
  return{close};
})();

