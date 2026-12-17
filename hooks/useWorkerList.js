'use client';

import { useEffect, useState } from 'react';
import { getCompanyId } from '../lib/company';
import { supabase } from '../lib/supabase';
import { fetchListPages, LIST_PAGE_SIZE } from '../lib/listPages';
import { collectEveryWorkerName } from '../lib/analytics';

// A single Supabase list response can omit existing workers beyond the first
// page. Finish loading the directory before matching names for an upload.
async function loadDirectory(companyId) {
  const directory = [];
  for (let start = 0; ; start += LIST_PAGE_SIZE) {
    const { data, error } = await supabase.from('worker_directory').select('*')
      .eq('company_id', companyId).order('worker_name').range(start, start + LIST_PAGE_SIZE - 1);
    if (error) throw error;
    if (start > 0 && data.length && directory[0].worker_name === data[0].worker_name) {
      throw new Error('작업자 목록의 다음 페이지를 확인할 수 없습니다.');
    }
    directory.push(...data);
    if (data.length < LIST_PAGE_SIZE) return directory;
  }
}

async function loadNames(companyId) {
  const reports = await Promise.all(['defect_reports', 'good_reports', 'fives_reports'].map(table =>
    fetchListPages(() => supabase.from(table).select('id,worker_name')
      .eq('company_id', companyId).or('is_deleted.eq.false,is_deleted.is.null'),
    { timeColumn: 'created_at', label: table })
  ));
  const failed = reports.find(result => result.error);
  if (failed) throw failed.error;
  return {
    reportNames: collectEveryWorkerName(reports[0].rows, reports[1].rows, reports[2].rows, []),
    truncated: reports.some(result => result.truncated),
  };
}

export function useWorkerList() {
  const [state, setState] = useState({ loading: true, initialRows: [], reportNames: [], equipmentList: [] });
  useEffect(() => {
    let cancelled = false;
    async function load() {
      const companyId = await getCompanyId();
      const [initialRows, names, equipment] = await Promise.all([
        loadDirectory(companyId), loadNames(companyId),
        supabase.from('equipment').select('id, name, line, external_source, external_code, mes_location')
          .eq('company_id', companyId).order('name'),
      ]);
      if (!cancelled) setState({
        ...names, initialRows, equipmentList: equipment.data || [],
        equipmentError: equipment.error?.message, loading: false,
      });
    }
    load().catch(error => {
      if (!cancelled) setState(prev => ({
        ...prev, loading: false, error: error.message || '작업자 목록을 불러오지 못했습니다.',
      }));
    });
    return () => { cancelled = true; };
  }, []);
  return state;
}
