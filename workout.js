// ══════════════════════════════════════════════════════════
// ██ 웰니스 운동 탭 (2026-12-22, 운동 기록장 아티팩트를 옮겨 옴) ██
// app.js가 운동 탭을 처음 열 때만 불러옴(loadWorkoutJs). 공용 부분(WO_TYPES·woTypeOf·woNetMinutes·
// 강도/메모 창·wnote 저장)은 app.js에 있고, 여기는 탭 화면만 그림.
// · 기간: 최근 4주 / 12주 / 이번 달(목요일이 그 달에 들어간 주를 그 달로 셈)
// · 요약(운동한 날·시간·평균) + 종류별 비율 + 주별 달력(종류 색 칸, n/3) — 주 줄을 누르면 아래 메모 목록이 그 주로 걸러짐
// · 메모: 최근 순 한 줄 목록(날짜 요일 · 종류 : 메모), 종류 필터, 줄을 누르면 강도·메모 창
// 운동 막대는 서버(rhythm_blocks, cat=exercise)에서 기간만큼 받아 쓰고, 기기에만 있는 오늘 막대도 합침.
let _woRange='4w',_woFilter='all',_woWeek=null,_woShow=6,_woRows=null,_woLoading=false;
const WO_GOAL=3;
function _woMon(d){const x=new Date(d.getFullYear(),d.getMonth(),d.getDate());x.setDate(x.getDate()-((x.getDay()+6)%7));return x;}
function _woAdd(d,n){return new Date(d.getFullYear(),d.getMonth(),d.getDate()+n);}
// 기간 안의 주(월요일) 목록
function _woWeeks(){
  const now=new Date(),thisMon=_woMon(now);
  if(_woRange==='month'){
    const y=now.getFullYear(),m=now.getMonth(),out=[];
    // 그 달 1일이 든 주부터 이번 주까지, 목요일이 이 달인 주만
    for(let w=_woMon(new Date(y,m,1));w<=thisMon;w=_woAdd(w,7)){const th=_woAdd(w,3);if(th.getMonth()===m&&th.getFullYear()===y)out.push(w);}
    return out;
  }
  const n=_woRange==='12w'?12:4,out=[];
  for(let i=n-1;i>=0;i--)out.push(_woAdd(thisMon,-7*i));
  return out;
}
async function _woFetch(fromDk){
  const rows=await supaFetch(`rhythm_blocks?select=client_id,date_key,start_time,end_time,text&cat=eq.exercise&date_key=gte.${fromDk}&order=date_key.asc,start_time.asc&limit=2000`);
  if(!rows)return null;
  return rows.map(r=>({cid:r.client_id,dk:r.date_key,start:(r.start_time||'').slice(0,5),end:(r.end_time||'').slice(0,5),text:r.text||''}));
}
// 서버 막대 + 기기 막대(아직 못 올렸거나 막 끝낸 것) 합치기 — 같은 cid는 기기 쪽 우선
function _woMerge(server,fromDk){
  const by={};
  (server||[]).forEach(b=>{by[b.cid]=b;});
  const t=new Date();
  for(let d=parseDk(fromDk);d<=t;d=_woAdd(d,1)){
    const dk=dateKey(d);
    getRhythmBlocks(dk).filter(b=>b.cat==='exercise'&&b.cid).forEach(b=>{by[b.cid]={cid:b.cid,dk,start:b.start,end:b.end,text:b.text||''};});
  }
  const list=Object.values(by).filter(b=>b.start&&b.end);
  // 날짜별로 이동 시간 뺀 실제 운동 분
  const byDay={};list.forEach(b=>{(byDay[b.dk]=byDay[b.dk]||[]).push(b);});
  Object.values(byDay).forEach(arr=>{const m=woNetMinutes(arr);arr.forEach(b=>{b.min=m[b.cid];b.type=woTypeOf(b.text);});});
  window._woBlockCache={};list.forEach(b=>{window._woBlockCache[b.cid]=b;});
  return list.sort((a,b)=>(b.dk+b.start).localeCompare(a.dk+a.start)); // 최근 순
}
async function renderWlWorkout(){
  const el=document.getElementById('wl-p-workout');if(!el)return;
  const weeks=_woWeeks(),fromDk=dateKey(weeks.length?weeks[0]:_woMon(new Date()));
  if(!_woRows||_woRows.from>fromDk){
    if(!_woRows)el.innerHTML='<div class="wl-empty" style="padding:30px 0;">불러오는 중…</div>';
    if(_woLoading)return;
    _woLoading=true;
    const f12=dateKey(_woAdd(_woMon(new Date()),-7*11)),from=fromDk<f12?fromDk:f12; // 12주치를 한 번에 받아 기간을 바꿔도 다시 안 받게
    const server=navigator.onLine?await _woFetch(from):null;
    _woLoading=false;
    _woRows={from,server:server||[]};
  }
  const all=_woMerge(_woRows.server,_woRows.from);
  _woPaint(el,weeks,all);
}
// 동기화로 메모가 바뀌었을 때(wnote onDown → wlRender) 서버 막대는 다시 받지 않고 그리기만
function _woPaint(el,weeks,all){
  const today=dateKey(new Date()),fromDk=dateKey(weeks[0]),toDk=dateKey(_woAdd(weeks[weeks.length-1],6));
  const inRange=all.filter(b=>b.dk>=fromDk&&b.dk<=toDk);
  const days=new Set(inRange.map(b=>b.dk)).size,totMin=inRange.reduce((a,b)=>a+b.min,0);
  const byType={};inRange.forEach(b=>{const o=byType[b.type]=byType[b.type]||{n:0,min:0};o.n++;o.min+=b.min;});
  const hrs=m=>Math.round(m/6)/10;
  const tot=(v,u,l)=>`<div><div class="v">${v}${u?`<small>${u}</small>`:''}</div><div class="l">${l}</div></div>`;
  const split=totMin?WO_ORDER.filter(t=>byType[t]).map(t=>`<div style="width:${(byType[t].min/totMin*100).toFixed(1)}%;background:rgba(var(--pal-${WO_TYPES[t].pal}-rgb),0.9)"></div>`).join(''):'';
  const splitLg=WO_ORDER.filter(t=>byType[t]).map(t=>`<span>${woDot(t)}${WO_TYPES[t].name} ${byType[t].n}회 · ${hrs(byType[t].min)}h</span>`).join('');
  // 주별 달력 — 칸은 그날 첫 운동의 종류 색
  const dayType={};inRange.slice().reverse().forEach(b=>{if(!dayType[b.dk])dayType[b.dk]=b.type;});
  const curMon=dateKey(_woMon(new Date()));
  const cal=weeks.map(w=>{
    const wk=dateKey(w),cnt=new Set(inRange.filter(b=>b.dk>=wk&&b.dk<=dateKey(_woAdd(w,6))).map(b=>b.dk)).size;
    const cells=[0,1,2,3,4,5,6].map(i=>{const dk=dateKey(_woAdd(w,i));if(dk>today)return '<i class="fut"></i>';const t=dayType[dk];return t?`<i style="background:rgba(var(--pal-${WO_TYPES[t].pal}-rgb),0.85)"></i>`:'<i></i>';}).join('');
    const lb=wk===curMon?'이번 주':`${w.getMonth()+1}/${w.getDate()}~`;
    return `<div class="wo-cw${_woWeek===wk?' sel':''}" onclick="woPickWeek('${wk}')"><span class="lb">${lb}</span><div class="cells">${cells}</div><span class="n${cnt>=WO_GOAL?' ok':''}">${cnt}/${WO_GOAL}</span></div>`;
  }).join('');
  const hdr=`<div class="wo-cw hdr"><span class="lb"></span><div class="cells">${'월화수목금토일'.split('').map(d=>`<span>${d}</span>`).join('')}</div><span class="n"></span></div>`;
  const seg=[['4w','최근 4주'],['12w','12주'],['month','이번 달']].map(([k,l])=>`<span class="${_woRange===k?'on':''}" onclick="woRange('${k}')">${l}</span>`).join('');
  // 메모 목록 — 최근 순, 종류·주 거르기
  let mem=all;
  if(_woWeek){const we=dateKey(_woAdd(parseDk(_woWeek),6));mem=mem.filter(b=>b.dk>=_woWeek&&b.dk<=we);}
  if(_woFilter!=='all')mem=mem.filter(b=>b.type===_woFilter);
  const DOW='일월화수목금토';
  const rows=mem.slice(0,_woShow).map(b=>{
    const n=rowFind('wnote',b.cid)||{},d=parseDk(b.dk);
    return `<div class="wo-mrow" onclick="openWorkoutNote('${b.cid}','${b.dk}')"><span class="d">${d.getMonth()+1}/${d.getDate()} ${DOW[d.getDay()]}</span>${woDot(b.type)}<span class="tx"><b>${WO_TYPES[b.type].name}</b> <span class="c">:</span> ${n.note?escapeHtml(n.note):'<span class="e">메모 남기기…</span>'}</span>${woIntDots(n.intensity)}</div>`;
  }).join('');
  const filt=[['all','전체'],...WO_ORDER.filter(t=>t!=='etc'||all.some(b=>b.type==='etc')).map(t=>[t,WO_TYPES[t].name])].map(([k,l])=>`<span class="${_woFilter===k?'on':''}" onclick="woFilter('${k}')">${l}</span>`).join('');
  el.innerHTML=`<div class="wl-seg wo-seg">${seg}</div>
    <div class="card wo-stat">
      <div class="wl-7tot">${tot(days,'일','운동한 날')}${tot(hrs(totMin),'h','운동 시간')}${tot(inRange.length?Math.round(totMin/inRange.length):'–',inRange.length?'분':'','평균')}</div>
      ${split?`<div class="wo-split">${split}</div><div class="wo-split-lg">${splitLg}</div>`:''}
      <div class="wo-cal">${hdr}${cal}</div>
      <div class="wo-cap">${_woWeek?'같은 주를 다시 누르면 전체 메모로':'주를 누르면 아래 메모가 그 주로 걸러져요'}</div>
    </div>
    <div class="wo-mhd"><span class="slabel">메모</span><div class="wo-filt">${filt}</div></div>
    <div class="card wo-mlist">${rows||'<div class="wl-empty" style="padding:10px 0;">기록이 없어요</div>'}${mem.length>_woShow?`<div class="wo-more" onclick="woMore()">더 보기</div>`:''}</div>`;
}
function woRange(k){_woRange=k;_woWeek=null;renderWlWorkout();}
function woFilter(k){_woFilter=k;_woShow=6;renderWlWorkout();}
function woPickWeek(wk){_woWeek=_woWeek===wk?null:wk;_woShow=6;renderWlWorkout();}
function woMore(){_woShow+=10;renderWlWorkout();}
