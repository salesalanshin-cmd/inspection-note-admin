// Only a successful, explicit empty list represents an unconfigured machine.
export function mapDaily(machine, slots) {
  if (!Array.isArray(machine?.items) || machine.items.length > 10) throw Error('criteria');
  const source = machine.items.length ? machine.items : [{ title:'점검 항목 미등록', type:'numeric' }];
  return source.map((entry, index) => {
    const item = slots.find(row => row.item_no === index + 1);
    if (!item || !entry.title?.trim() || !['numeric','ox','choice'].includes(entry.type)
      || (machine.items.length && !entry.code)) throw Error('invalid definition');
    return { item_id:item.id, reading_type:entry.type, type_missing:!machine.items.length,
      choices:entry.choices || [], mes_item_code:entry.code || null, mes_title:entry.title.trim(),
      mes_detail:entry.detail || null, mes_method:entry.method || null, mes_cycle:entry.cycle || null,
      unit:entry.type === 'numeric' ? entry.unit || null : null };
  });
}

export async function refreshDaily(db, companyId, machine, process, headerId) {
  const code = machine.code;
  const { data:slots, error } = await db.from('inspection_items').select('id,item_no,title')
    .eq('company_id',companyId).eq('kind','equipment_check').eq('process',process).eq('is_active',true);
  if (error) throw error;
  const definitions = mapDaily(machine, slots);
  const sync = await db.rpc('sync_note_daily',{ p_company_id:companyId,p_equipment_code:code,
    p_process:process,p_items:definitions });
  if (sync.error) throw sync.error;
  let selected = definitions;
  if (headerId) {
    const {data:header,error:loadError} = await db.from('inspection_headers').select('daily_snapshot,item_ids,round_status')
      .eq('company_id',companyId).eq('equipment_code',code).eq('process',process)
      .eq('kind','equipment_check').eq('id',headerId).single();
    if (loadError) throw Error('round');
    const ids=header.item_ids || [];
    if (header.daily_snapshot) selected = ids.map(id=>header.daily_snapshot[id]);
    else if (ids.length) {
      const history=await db.from('inspection_photos').select('item_id,inspection_photo_readings(*)')
        .eq('company_id',companyId).eq('status','active').eq('header_id',headerId);
      if (history.error) throw history.error;
      selected=ids.map(id=>{
        const saved=history.data.find(p=>p.item_id===id)?.inspection_photo_readings;
        const reading=Array.isArray(saved)?saved[0]:saved;
        if (reading?.mes_title) return {...reading,item_id:id,unit:reading.expected_unit};
        return definitions.find(d=>d.item_id===id) || {item_id:id,mes_title:slots.find(s=>s.id===id)?.title,reading_type:'numeric',type_missing:true};
      });
    }
  }
  const items=selected.map((d,i)=>({
    id:d.item_id,item_no:slots.find(s=>s.id===d.item_id)?.item_no || i+1,sort_order:i+1,
    title:d.mes_title,detail:d.mes_detail,method:d.mes_method,cycle:d.mes_cycle,unit:d.unit,
    mes_item_code:d.mes_item_code,reading_type:d.reading_type,choices:d.choices || [],type_missing:d.type_missing,
  }));
  return {items,unregistered:items.length===1 && items[0].title==='점검 항목 미등록' && !items[0].mes_item_code};
}
