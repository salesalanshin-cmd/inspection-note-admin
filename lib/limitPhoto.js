import { extractStoragePath } from './storagePath.js';
import { checked, getSampleImage, requireValue, validId } from './defectSamples.js';

// Never follow a URL supplied by a browser. Read only the catalog's source object.
export function catalogPhotoPath(row) {
  const url=row.image_url;
  const parsed=extractStoragePath(url);
  if(!parsed || parsed.bucket!=='defect-images' ||
    new URL(url).origin!==new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).origin)return null;
  const {path}=parsed;
  const allowed=row.source_type==='good'
    ? /^good\/good_\d[\w.-]*\.(?:jpg|jpeg|png|webp)$/i
    : row.source_type==='defect'
      ? /^(?:(?:(?:A|MC|GR)[0-9A-Z]{3}|cold_shut|shrinkage|porosity|surface_defect|crack)\/[\w.-]+|defect_\d[\w.-]*)\.(?:jpg|jpeg|png|webp)$/i
      : null;
  if(!allowed?.test(path) || (row.file_name && path.split('/').pop()!==row.file_name))return null;
  return path;
}

export async function readCatalogPhoto(db,row,{ forDisplay = false } = {}) {
  if(row.source_type==='manual'){
    requireValue(validId(row.company_id)&&validId(row.id),'견본 정보를 확인해 주세요.');
    return getSampleImage(db,row.company_id,row.id);
  }
  const path=catalogPhotoPath(row);
  requireValue(path,'원본 사진 경로를 확인해 주세요.',404);
  // Older camera uploads can exceed the AI input limit. Only the gallery resizes these for display.
  const maxBytes=(forDisplay ? 20 : 12)*1024*1024;
  const blob=checked(await db.storage.from('defect-images').download(path,{}, {signal:AbortSignal.timeout(forDisplay ? 12000 : 6000)}));
  requireValue(blob?.size && blob.size<=maxBytes,'원본 사진을 확인해 주세요.',404);
  return Buffer.from(await blob.arrayBuffer());
}
