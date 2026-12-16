import { NextResponse } from 'next/server';
import { requireInspectionAdmin } from '../../../lib/inspection/adminHttp.js';
import { classifyPhotosBatch } from '../../../lib/classifyService';

export const maxDuration = 60;

export async function POST(request) {
  if (!requireInspectionAdmin(request)) return NextResponse.json({ error: '인증이 필요합니다.' }, { status: 401 });
  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
  }

  const { items, codeSet } = body;
  if (!Array.isArray(items) || items.length === 0) {
    return NextResponse.json({ error: 'items array is required' }, { status: 400 });
  }
  if (!['defect', 'sos', 'doc'].includes(codeSet)) {
    return NextResponse.json(
      { error: 'codeSet must be defect, sos, or doc' },
      { status: 400 }
    );
  }

  if (codeSet === 'defect' && items.length > 8) {
    return NextResponse.json({ error: '불량사진은 8건씩 요청해 주세요.' }, { status: 400 });
  }
  for (const item of items) {
    if (!item?.id || !item?.imageUrl) {
      return NextResponse.json(
        { error: 'Each item must have id and imageUrl' },
        { status: 400 }
      );
    }
  }

  try {
    // 제품명이 있는 항목은 같은 제품 정정 사례를 우선하고, 없으면 기존 최근순을 유지한다.
    const results = await classifyPhotosBatch(items, codeSet);
    return NextResponse.json({ results });
  } catch (err) {
    // eslint-disable-next-line no-console
    if (codeSet === 'defect') {
      console.error('[classify-photos-batch]', err?.name, err?.status);
      return NextResponse.json({error:'불량사진 판정에 실패했습니다. 기록과 사진을 확인해 주세요.'}, { status: 500 });
    }
    console.error('[classify-photos-batch]', err);
    return NextResponse.json(
      { error: err.message || 'Batch classification failed' },
      { status: 500 }
    );
  }
}
