function matchFilters(row, filters) {
  return filters.every((filter) => {
    const value = row[filter.column];
    if (filter.op === 'eq') return value === filter.value;
    if (filter.op === 'gte') return String(value ?? '') >= String(filter.value);
    if (filter.op === 'lte') return String(value ?? '') <= String(filter.value);
    if (filter.op === 'in') return filter.value.includes(value);
    if (filter.op === 'neq') return value !== filter.value;
    return true;
  });
}

export function createFakeWorklogAdminClient(seed = {}) {
  const tables = {
    worklog_rows: (seed.worklog_rows || []).map((row) => ({ ...row })),
    ocr_alias: (seed.ocr_alias || []).map((row) => ({ ...row })),
    ocr_results: (seed.ocr_results || []).map((row) => ({ ...row, corrections: [...(row.corrections || [])] })),
    qty_limit_rule: (seed.qty_limit_rule || []).map((row) => ({ ...row })),
  };

  return {
    tables,
    from(table) {
      if (!tables[table]) throw new Error(`unexpected table ${table}`);
      const filters = [];
      let pendingUpdate = null;
      let pendingInsert = null;
      let orderBy = null;
      let rangeFrom = null;
      let rangeTo = null;
      const api = {
        select() { return api; },
        insert(row) {
          pendingInsert = row;
          return api;
        },
        update(patch) {
          pendingUpdate = patch;
          return api;
        },
        eq(column, value) {
          filters.push({ op: 'eq', column, value });
          return api;
        },
        neq(column, value) {
          filters.push({ op: 'neq', column, value });
          return api;
        },
        gte(column, value) {
          filters.push({ op: 'gte', column, value });
          return api;
        },
        lte(column, value) {
          filters.push({ op: 'lte', column, value });
          return api;
        },
        in(column, value) {
          filters.push({ op: 'in', column, value });
          return api;
        },
        order(column) {
          orderBy = column;
          return api;
        },
        range(from, to) {
          rangeFrom = from;
          rangeTo = to;
          return api;
        },
        async maybeSingle() {
          const found = tables[table].find((row) => matchFilters(row, filters)) || null;
          if (pendingUpdate && found) Object.assign(found, pendingUpdate);
          return { data: found, error: null };
        },
        then(resolve, reject) {
          try {
            if (pendingInsert) {
              const inserted = { id: pendingInsert.id || `id-${tables[table].length + 1}`, ...pendingInsert };
              tables[table].push(inserted);
              resolve({ data: inserted, error: null });
              return;
            }
            let matched = tables[table].filter((row) => matchFilters(row, filters));
            if (pendingUpdate) {
              for (const row of matched) Object.assign(row, pendingUpdate);
              resolve({ data: matched, error: null });
              return;
            }
            if (orderBy) {
              matched = matched.slice().sort((a, b) => String(a[orderBy]).localeCompare(String(b[orderBy])));
            }
            if (rangeFrom != null) matched = matched.slice(rangeFrom, rangeTo + 1);
            resolve({ data: matched, error: null });
          } catch (err) {
            reject(err);
          }
        },
      };
      return api;
    },
  };
}

export function baseRow(overrides = {}) {
  return {
    id: 'aaaaaaaa-0000-0000-0000-000000000001',
    company_id: 'co-1',
    ocr_result_id: 'photo-1',
    form_type: 'working_report',
    work_date: '2026-09-08',
    item_code: 'ITEM-A',
    item_code_raw: 'ITEM-A',
    item_code_source: 'ocr',
    lot_no: 'LOT-1',
    qty: 10,
    defect_qty: 1,
    defect_breakdown: [{ raw_code: 'A90', code: null, qty: 1 }],
    is_duplicate: false,
    dup_kind: 0,
    dup_of: null,
    excluded: false,
    excluded_reason: null,
    needs_review: true,
    reviewed_at: null,
    raw: { item_code: 'ITEM-A', review_reasons: [{ code: 'item_unresolved' }] },
    ...overrides,
  };
}
