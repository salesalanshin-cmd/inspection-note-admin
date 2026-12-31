import { readGoals } from './castingGoals.js';
import { isLookupOnly } from './logistics.js';
import { loadDays } from './sources.js';
import { historyStart } from './engine.js';
import { assignFromNotes, automaticPeriods, attachPeriods } from './r1Periods.js';
import { DaybookError, nextDate, text, stopRecord, plcWindow } from './stops.js';
import { addIsoDays } from '../inspectionStats.js';
import { formatKstISODate } from '../kst.js';
import { fetchAllPages } from '../attendance/pagedQuery.js';

const from = (ctx,table,cols='*')=>ctx.db.from(table).select(cols).eq('company_id',ctx.companyId);
const fail = () => new DaybookError(503,'기록을 모두 불러오지 못했습니다. 잠시 후 다시 조회해 주세요.');
async function get(q) {
  const {data,error}=await q;
  if(error) throw fail();
  return data;
}
async function pages(fn, key='at'){
  const query=await fetchAllPages(fn,{timeColumn:key,label:'daybook-r1'});
  if(query.error || query.truncated) throw fail();
  return query.rows;
}
const kst = (date,hour='00')=> date+'T'+hour+':00:00+09:00';
const workerDate = at=>formatKstISODate(new Date(Date.parse(at)-8*3600000));
const inPeriod = (at,p)=>workerDate(at)>=p.start && workerDate(at)<=p.end;
const isManager=w=>w?.role==='manager' && !w.removed;
const syncOptions = ctx=>get(from(ctx,'daybook_mes_sync','options,plc_at,events_at').maybeSingle());
const getReviews = ctx=>pages(()=>from(ctx,'daybook_r1_latest'),'changed_at');
const getPeople = ctx=>get(from(ctx,'worker_directory','worker_name,display_name,removed,excluded,role')
  .not('removed','is',true).limit(1000));
const identity = n=>n;
export function resolveNames(workers, aliases) {
  const active = new Set(workers.filter(w=>!w.removed && !w.excluded).map(w=>w.worker_name));
  const friendly = new Map();
  for(const w of workers){
    if(!w.display_name || !active.has(w.worker_name))continue;
    friendly.set(w.display_name, friendly.has(w.display_name)?null:w.worker_name);
  }
  const resolve = n=>{
    const alias=aliases.get(n)?.worker_name;
    return alias && active.has(alias) ? alias : active.has(n)?n:friendly.get(n)||n;
  };
  return {active, resolve};
}

export function splitEvents(rows,resolve=identity,p) {
  const inspections=[],mobileScans=[],extras=[];
  for(const r of rows) {
    if (r.kind==='logistics' || isLookupOnly(r)) continue; // Older clients already include location_move.
    const worker=r.kind==='inspection'?resolve(r.worker_name):r.worker_name;
    const hit={id:'mes:'+r.id,at:r.at,worker,kind:r.kind,title:r.title,summary:r.summary,equipment:r.equipment_code};
    if(r.kind==='incoming'||r.kind==='inspection'){
      const incoming=r.kind==='incoming';
      const title=incoming?'검사 · 수입검사':r.title;
      inspections.push({...hit,kind:'inspection',incoming,title});
    }else if(r.kind==='production'&&r.scan){
      mobileScans.push({...r.scan,id:hit.id,at:r.at,worker,...(r.equipment_code && {equipment:r.equipment_code})});
    }else extras.push(hit);
  }
  return {inspections,mobileScans,extras};
}

function listInspections(options, events, p) {
  const map=new Map((options?.inspections||[]).filter(x=>!['IQPP','SFIN','DEQC','CAST'].includes(x.code)&&!/(완제품|최종)검사/.test(x.title)).map(x=>[x.title,{code:x.code,title:x.title,count:0}]));
  for(const r of events) {
    if(r.worker!==p.name || r.incoming || !inPeriod(r.at,p))continue;
    const title=r.title.replace(/^검사\s*·\s*/,'');
    const item=map.get(title)||{code:title,title,count:0};
    item.count++;
    item.at=r.at; item.worker=r.worker;
    map.set(title,item);
  }
  return [...map.values()];
}

export async function inspectionOptions(ctx,p) {
  const [sync,alias,names,rows]=await Promise.all([syncOptions(ctx),getReviews(ctx),getPeople(ctx),
    pages(()=>from(ctx,'daybook_source_events').eq('kind','inspection').gte('at',kst(p.start,'08')).lt('at',kst(nextDate(p.end),'08')))]);
  const {resolve}=resolveNames(names,new Map(alias.filter(x=>x.kind==='alias').map(x=>[x.source_id,x])));
  return listInspections(sync?.options,splitEvents(rows,resolve,p).inspections,p);
}

function adminQueue(periods,manual,owners,aliases,source,resolve,active,p) {
  const rows = periods.filter(r=>inPeriod(r.start_at,p)).map(r=>({sourceId:r.id,equipment:r.equipment_code,
    date:workerDate(r.start_at),start:r.start_at,end:r.end_at,names:r.people,version:r.version,pending:r.pending}));
  for(const m of manual) {
    if(m.plc_id || m.work_date<p.start || m.work_date>p.end) continue;
    const sourceId='manual:'+m.id;
    const owner=owners.get(sourceId);
    rows.push({sourceId,date:m.work_date,manual:true,equipment:m.equipment_code,start:m.start_at,end:m.end_at,
      names:owner?.payload.names||[m.worker_name],version:owner?.version||0});
  }
  const unknown = new Map();
  for(const r of source){
    if(r.kind!=='inspection'||!inPeriod(r.at,p))continue;
    const id=r.worker_name;
    const name=resolve(id);
    const old=unknown.get(id);
    const resolved=active.has(name);
    // Keep the original MES timeline visible even before the login has a local owner.
    const events=old?.events||[];
    events.push({title:r.title,at:r.at});
    const latest=old && Date.parse(old.at)>Date.parse(r.at)?old:r;
    const entry={sourceId:id,date:workerDate(latest.at),name:resolved?name:'',pending:!resolved,version:aliases.get(id)?.version||0,
      count:events.length,title:latest.title,at:latest.at,events};
    unknown.set(id,entry);
  }
  return {stops:rows.sort((a,b)=>Number(b.pending)-Number(a.pending)),aliases:[...unknown.values()]};
}

// The December 24 mobile client labels any non-shot production unit as pieces.
// Give that client actual PLC counts only until it advertises percentage support.
export function adaptLegacyMobile(result) {
  const shots = row => {
    if (row?.unit !== '%') return;
    row.unit = row.averageUnit = '샷';
    row.value = row.plcShots ?? null;
    row.median = row.average = row.percent = null;
    row.sampleSize = 0;
    row.top3 = [];
    delete row.rank;
    delete row.workDays;
    delete row.plcShots;
    if (row.value == null) row.incomplete = true;
  };
  for (const day of result.days) {
    const output = day.metrics[0];
    shots(output);
    output.processOutputs?.forEach(shots);
  }
  const month = result.monthly?.[0];
  if (month?.unit === '%') {
    month.unit = '샷';
    month.average = month.previous = null;
    month.values = result.days.map(d=>d.metrics[0].unit==='샷' ? d.metrics[0].value : null);
  }
  delete result.castingVersion;
}

export async function readR1(ctx,p,{worker,workers,settings,signPhotos,viewer}) {
  const {start,end,view,name}=p, detail=view==='day', web=ctx.admin;
  const since=historyStart(start,view,true);
  const manager=web||isManager(viewer||worker);
  const earliest=kst(addIsoDays(start,-1)), until=kst(nextDate(end),'12');
  const loadSource=()=> {
    let q=from(ctx,'daybook_source_events').gte('at',kst(since)).lt('at',until);

    return q;
  };
  const flags=[], sourceFailures=[];
  async function read(source, request, fallback=[]) {
    try { return await request(); }
    catch (error) {
      if(!p.r14) throw error;
      sourceFailures.push(source);
      return fallback;
    }
  }
  // Keep an inspection outage independent of the production scan mirror.
  const sourceRows=async()=>p.r14 ? (await Promise.all([
    read('mobileScans',()=>pages(()=>loadSource().eq('kind','production'))),
    read('inspections',()=>pages(()=>loadSource().not('kind','eq','production'))),
  ])).flat() : pages(loadSource);
  const [sync,reviews,people,rows,stops,signals,options,targets,pendingLogistics]=await Promise.all([
    read('equipment',()=>syncOptions(ctx),null),read('decisions',()=>getReviews(ctx)),getPeople(ctx),sourceRows(),
    read('daybook_downtime',()=>pages(()=>from(ctx,'daybook_downtime').lt('start_at',until).or('end_at.is.null,end_at.gt.'+earliest),'start_at')),
    read('daybook_plc',()=>pages(()=>from(ctx,'daybook_plc').lt('start_at',until).or('end_at.is.null,end_at.gt.'+earliest),'start_at')),
    detail && read('settings',()=>settings(ctx,worker),{codes:[],equipment:[],open:[],readOnly:true}),
    p.r14 && read('casting_goals',()=>readGoals(ctx),null),
    p.r18 && read('daybook_logistics_pending',()=>pages(()=>{
      const q=from(ctx,'daybook_logistics_pending','id,at,worker_name,state,payload')
        .in('state',['pending','rejected']).gte('at',kst(since)).lt('at',until);
      return name ? q.eq('worker_name',name) : q;
    }))
  ]);
  const conf=sync?.options||{};
  const index=kind=>new Map(reviews.filter(r=>r.kind===kind).map(r=>[r.source_id,r]));
  const aliases=index('alias'),owners=index('owner');
  const {active,resolve}=resolveNames(people,aliases);
  const data=splitEvents(rows,resolve,p);
  if (p.r18) {
    data.transports=rows.filter(r=>r.kind==='move'||r.kind==='logistics');
    data.pendingLogistics=pendingLogistics;
  }
  const decisions=reviews.filter(r=>r.kind==='match' && r.work_date>=since && r.work_date<=end)
    .map(r=>({...r.payload,worker_name:r.worker_name,work_date:r.work_date,version:r.version}));
  const dates=[Number(start.slice(0,4)),Number(end.slice(0,4))];
  const holidays=Array.isArray(conf.holidays) && dates.every(y=>conf.holidayYears?.map(Number).includes(y)) ? conf.holidays : null;
  if(!holidays && !p.r14)flags.push('해당 연도의 MES 휴일 정보를 확인할 수 없어 순위를 표시하지 않습니다.');
  if(p.r14 && !holidays) sourceFailures.push('holidays');
  const catalogFailed=conf.castingUnavailable || !Array.isArray(conf.casting?.periods);
  if(p.r14 && catalogFailed) sourceFailures.push('casting');
  let evidence=[];
  const result=await loadDays(ctx.db,ctx.companyId,{ ...p, ...data,notePriority:!!p.r14,onCastingEvidence:claims=>{evidence=claims;},r1:true,admin:web,canReview:manager,holidays,decisions,
    sourceFailures,casting:catalogFailed?null:conf.casting,goals:targets?.goals,catalogFailed });
  if(p.r14) result.plcObservedAt=conf.plcObservedAt || null;
  const logisticsOnly=[];
  if(workers){
    result.workers=workers;
    const extra=new Set(workers.filter(w=>w.logisticsOnly).map(w=>w.name));
    for (const d of result.days) if(extra.has(d.name)) {
      const {name,displayName,date,logistics,logisticsEvents}=d;
      const events=d.events?.filter(e=>e.kind==='logistics');
      if(detail || logisticsEvents?.length || logistics?.incomplete) {
        logisticsOnly.push({name,displayName,date,logistics,logisticsOnly:true,...(detail?{events}:{logisticsEvents})});
      }
    }
    result.days=result.days.filter(d=>active.has(d.name));
  }
  const stale=conf.plcObservedAt && Date.parse(conf.plcObservedAt)<Math.min(Date.now(),Date.parse(until))-3600000;
  const gaps=Array.isArray(conf.plcGaps)?conf.plcGaps:[];
  if(!p.r14 && stale){
    flags.push('PLC 마지막 수신 '+new Date(Date.parse(conf.plcObservedAt)+32400000).toISOString().slice(0,16).replace('T',' ')+' 이후의 통신 공백은 비가동/부수작업으로 계산하지 않습니다.');
  }
  const plcTime=sync?.plc_at?Date.parse(sync.plc_at):0;
  const time=Math.min(Date.now(),plcTime||Date.now());
  const observed=Date.parse(conf.plcObservedAt);
  const lastSignal=p.r14 && stale ? Math.min(time,observed) : time;
  const live=Date.now()-time<180000;
  const plcName=resolveNames(people,new Map()).resolve;
  const resolved=signals.map(r=>({...r,end_at:r.end_at||(!live||lastSignal<time?new Date(lastSignal).toISOString():null),
    worker_periods:(r.worker_periods||[]).map(w=>({...w,worker:plcName(w.worker)})),
    assigned_workers:(r.assigned_workers||[]).map(plcName)}));
  const periods=automaticPeriods(p.r14?assignFromNotes(resolved,evidence):resolved,owners,active,time);
  const ownerFailed=sourceFailures.includes('decisions');
  attachPeriods(result.days,ownerFailed?[]:stops,ownerFailed?[]:periods,owners,Date.now(),conf.plcObservedAt,p.r14);
  for(const day of result.days){
    if(!manager || !detail || ownerFailed)delete day.reviews;
    if(!web)for(const m of day.metrics)if(!p.r14 || m.key!=='production')delete m.rank;
    if(!p.r14) continue;
    const frame=plcWindow(day,true), lo=Date.parse(frame.from), hi=Math.min(Date.now(),Date.parse(frame.until));
    const missing=day.process==='주조' && hi>lo && ((stale && hi>observed) ||
      gaps.some(g=>Date.parse(g.start)<hi && Date.parse(g.end)>lo));
    if(missing && !result.warningCodes.includes('plcGap')) {
      result.warningCodes.push('plcGap');
      flags.push(stale && hi>observed ?
        'PLC 마지막 수신 '+new Date(observed+32400000).toISOString().slice(0,16).replace('T',' ')+' 이후의 통신 공백은 비가동/부수작업으로 계산하지 않습니다.' :
        'PLC 수신이 중단된 구간은 자동 비가동/부수작업으로 계산하지 않습니다.');
    }
    if(ownerFailed || result.warningCodes.includes('plc') || missing || (day.process==='주조' && day.metrics[0]?.missingReason==='counter' && !day.downtimeMinutes)) {
      day.downtimeIncomplete=true;
      day.downtimePct=day.utilizationPct=null;
    }
  }
  if(web && view==='range' && !p.batch){
    result.reviewQueue=ownerFailed?{stops:[],aliases:[]}:adminQueue(periods,stops,owners,aliases,rows,resolve,active,p);
    if(!name)for(const d of result.days)for(const m of d.metrics){
      // Expanded detail is requested on row click. Keep 31-day reads under Vercel's payload limit.
      delete m.top3;delete m.groups;delete m.breakdown;
    }
  }
  result.days.push(...logisticsOnly);
  if(detail && logisticsOnly.length) {
    Object.assign(result,{readOnly:true,inspections:[],canReconcile:false});
  } else if(detail){
    const day=result.days[0];
    if(!day)throw new DaybookError(404,'작업자를 다시 선택해 주세요.');
    if(!p.verifyOwner && !await signPhotos(ctx.db,day.events)){
      flags.push('일부 사진을 불러오지 못했습니다.');
      if(p.r14){result.warningCodes.push('photo');console.warn('[daybook] read failed','photo');}
    }
    const machines=new Set(options.equipment.map(e=>e.code));
    day.equipment=[...new Set([...day.events.map(e=>e.equipment).reverse(),...day.equipment].filter(c=>machines.has(c)))];
    options.defaultEquipment=day.equipment[0]||options.defaultEquipment;
    options.open=options.open.filter(s=>!s.plcId).map(s=>day.events.find(e=>e.downtime?.id===s.id)?.downtime||s);
    Object.assign(result,options,{inspections:listInspections(conf,data.inspections,p),canReconcile:manager&&!ownerFailed});
  }
  if(flags.length)result.warnings=[...new Set([...(result.warnings||[]),...flags])];
  if(p.r14 && p.legacyMobile && !web) adaptLegacyMobile(result);
  if(p.viewer||worker?.excluded)Object.assign(result,{readOnly:true,codes:[],equipment:[],defaultEquipment:null,open:[]});
  return result;
}

const invalid=()=>new DaybookError(400,'날짜와 대상 기록을 다시 확인해 주세요.');
const conflict=()=>new DaybookError(409,'기록이 변경됐습니다. 다시 조회해 주세요.');
export async function reviewR1(ctx,body,readBook) {
  const {action,date,version}=body;
  if(!Number.isSafeInteger(version)||version<0||!/^20\d\d-\d\d-\d\d$/.test(date)||
      !Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date)throw invalid();
  const people=await getPeople(ctx);
  const admin=ctx.admin;
  const actor=admin?text(body.actor):text(body.name);
  if(!actor||actor.length>100)throw invalid();
  if(!admin && (action!=='reconcile'||!isManager(people.find(w=>w.worker_name===actor))))
    throw new DaybookError(403,'관리자만 변경할 수 있습니다.');
  const active=new Set(people.filter(w=>!w.excluded).map(w=>w.worker_name));
  let kind,sourceId,worker,payload;
  if(action==='reconcile'){
    kind='match';
    worker=text(body.worker);
    if(!active.has(worker)||!['scan','ocr','both'].includes(body.decision))throw invalid();
    const result=await readBook(ctx,{view:'day',start:date,end:date,name:worker,r1:true,
      ...(!admin && worker!==actor?{viewer:actor}:{})});
    const pair=result.days[0]?.reviews?.find(r=>r.lineId===body.lineId && r.scanId===body.scanId);
    if(!pair||!result.canReconcile||version!==(pair.version||0))throw conflict();
    sourceId=JSON.stringify([worker,date,pair.lineId,pair.scanId]);
    payload={line_id:pair.lineId,scan_id:pair.scanId,decision:body.decision,ocr_qty:pair.ocrQty,scan_qty:pair.scanQty,scan_defect:pair.scanDefect??null,ocr_defect:pair.ocrDefect??null};
  }else if(admin && action==='owner'){
    kind='owner'; sourceId=text(body.sourceId);
    const names=Array.isArray(body.names)?[...new Set(body.names)]:[];
    if(!names.length||names.length>50||!names.every(n=>active.has(n)))throw invalid();
    const manual=sourceId.startsWith('manual:');
    const row=await get(from(ctx,manual?'daybook_downtime':'daybook_plc')
      .eq('id',manual?sourceId.slice(7):sourceId).maybeSingle());
    if(!row || (manual?row.work_date:workerDate(row.start_at))!==date)throw invalid();
    worker=names[0]; payload={names,equipment:row.equipment_code,start:row.start_at};
  }else if(admin && action==='alias'){
    kind='alias'; sourceId=text(body.sourceId); worker=text(body.worker);
    if(!active.has(worker)||!sourceId||!(await get(from(ctx,'daybook_source_events','id').eq('kind','inspection')
      .eq('worker_name',sourceId).limit(1))).length)throw invalid();
    payload={name:worker};
  }else throw invalid();
  const latest=await get(from(ctx,'daybook_r1_latest','version').eq('kind',kind).eq('source_id',sourceId).maybeSingle());
  if(version!==(latest?.version||0))throw conflict();
  const {error}=await ctx.db.from('daybook_r1_review').insert({company_id:ctx.companyId,kind,source_id:sourceId,
    work_date:date,actor,worker_name:worker,payload,version:version+1});
  if(error?.code==='23505')throw conflict();
  if(error)throw new DaybookError(503,'처리 결과를 조회한 후 다시 확인해 주세요.');
  return {ok:true,version:version+1};
}

export async function assertPlcOwner(ctx,body,readBook) {
  const [r,owner,people]=await Promise.all([
    get(from(ctx,'daybook_plc').eq('id',body.plcId).maybeSingle()),
    get(from(ctx,'daybook_r1_latest','payload').eq('kind','owner').eq('source_id',body.plcId).maybeSingle()),
    getPeople(ctx)]);
  if(!r||r.equipment_code!==body.equipment)throw conflict();
  const {resolve}=resolveNames(people,new Map());
  if (readBook) {
    // Never trust an attribution supplied by the app. Re-run the company-wide
    // evidence check and require the exact clipped interval on the actor's day.
    const fresh=await readBook(ctx,{view:'day',start:body.date,end:body.date,name:body.name,r1:true,r14:true,verifyOwner:true});
    const authorized=!fresh.readOnly && fresh.days[0]?.events.some(e=>{
      const link=body.id ? e.downtime : e.plc;
      if (!link || (body.id ? link.id!==body.id || link.plcId!==body.plcId : link.id!==body.plcId)) return false;
      // Existing linked times were checked against the versioned row in saveBook.
      return link.equipment===body.equipment && (body.id || (Date.parse(e.at)===Date.parse(body.start) &&
        (e.endAt ? Date.parse(e.endAt)===Date.parse(body.end) : !body.end)));
    });
    if (!authorized) throw conflict();
  } else if(!(owner?.payload?.names||(r.assigned_workers||[]).map(resolve)).includes(body.name))
    throw new DaybookError(409,'담당자를 먼저 확인해 주세요.');
  const intervals=!owner && !readBook && (r.worker_periods||[]).filter(x=>resolve(x.worker)===body.name);
  if(intervals?.length && !intervals.some(x=>Date.parse(body.start)>=Date.parse(x.start)-60000 &&
    body.end && Date.parse(body.end)<=Date.parse(x.end)+60000)) throw conflict();
  if(Date.parse(body.start)<Date.parse(r.start_at)-60000 ||
    (r.end_at && (!body.end || Date.parse(body.end)>Date.parse(r.end_at)+60000)) ||
    (Date.parse(r.end_at)||Date.now())-Date.parse(r.start_at)<600000)throw conflict();
  return r.code?.trim() || 'UNASSIGNED';
}
