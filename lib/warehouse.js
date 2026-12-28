export const moveNames={in:'보관',out:'출고',reverse:'반출 취소',adjust:'실사 정정'};
export const elapsed=(iso,now=Date.now())=>Math.max(0,Math.floor((now-Date.parse(iso))/86400000));
export const ktime=t=>t?new Date(+new Date(t)+32400000).toISOString().slice(0,16).replace('T',' '):'—';
export const group=(rows,key)=>rows.reduce((m,r)=>{(m[r[key]]??=[]).push(r);return m;},Object.create(null));
export const sum=rows=>rows.reduce((n,s)=>n+Number(s.qty),0);
export function discrepancy({balances=[],stock=[]}){
  const byLot=group(stock,'lot_id'),byMes=group(balances,'lot_id');
  return [...new Set([...Object.keys(byLot),...Object.keys(byMes)])].map(id=>{
    const s=byLot[id]||[], m=byMes[id]||[], row=m[0]||s[0];
    return {lot_id:id,lot_no:row.lot_no,item_code:row.item_code,local:sum(s),mes:sum(m),codes:s.map(x=>x.loc_code).join(', ')};
  }).filter(d=>d.mes!==d.local);
}

// Evidence rules generate candidates. A beta-binomial estimate per rule uses
// reviews from this company only. Repeated dismissals lengthen the review interval.
// No anomaly, review or score can change inventory.
export function suggestions({stock=[],balances=[],reviews=[],signals=[]},now=Date.now()){
  const decided=new Set(reviews.map(r=>r.issue_key)), feedback=group(reviews,'rule');
  const lots=group(stock,'lot_id'), totals=group(balances,'lot_id'), result=[];
  function add(rule,s,id,title,reason,action){
    const key=JSON.stringify([rule,s.lot_id,s.loc_code||'',id]);
    if(decided.has(key))return;
    const past=feedback[rule]||[], ignored=past.filter(r=>r.decision==='ignore');
    const weight=(2+past.length-ignored.length)/(3+past.length);
    const last=Math.max(0,...ignored.map(x=>Date.parse(x.decided_at)));
    const delay=ignored.length?Math.min(7,Math.max(0,(2/3-weight)*12))*86400000:0;
    const deferred=last+delay>now;
    result.push({key,rule,title,reason,action,lot:s.lot_no,item:s.item_code,loc:s.loc_code,weight,deferred});
  }
  for(const s of stock){
    const days=elapsed(s.last_time,now);
    if(days>=60)add('idle',s,s.last_time,'장기 체류',days+'일간 수량 변동 없음','실물과 보관 위치 확인');
  }
  for(const [lot,rows] of Object.entries(lots)){
    const mes=Number(totals[lot]?.[0]?.qty||0);
    if(mes>0&&rows.length>1&&sum(rows)>mes)
      add('double',rows[0],rows.map(x=>x.last_time).join(','),'이중 등록 의심',rows.map(x=>x.loc_code).join(' · ')+' 합계 '+sum(rows)+'개 / MES '+mes+'개','각 위치 수량 대조');
  }
  const seen=new Set();
  for(const e of signals){
    const rows=lots[e.lot]||[];
    if(!e.missing&&rows.length){
      for(const s of rows){
        if(Date.parse(e.at)<Date.parse(s.last_time)||seen.has(e.lot+'|'+s.loc_code))continue;
        seen.add(e.lot+'|'+s.loc_code);
        add('signal',s,e.id,'비어 있을 가능성',ktime(e.at)+' '+(e.dst||'다음 공정 실적')+' 기록','반출 여부 확인 후 실사');
      }
    } else if(e.missing||!rows.length){
      if(seen.has(e.lot))continue;
      seen.add(e.lot);
      add('missing',{lot_id:e.lot,lot_no:e.no,item_code:e.item},e.id,'보관 기록 확인',
        ktime(e.at)+' '+(e.dst||'이동')+' · '+(e.missing?e.missing+'개 위치 미확인':'대응하는 보관 기록 없음'),'창고 미경유 여부 확인');
    }
  }
  return result.sort((a,b)=>Number(a.deferred)-Number(b.deferred)||b.weight-a.weight);
}
