import sharp from 'sharp';

// Coarse layout matching only. The reader must still verify the field, unit
// and visible current value. A low distance does not authorize copying a label.
const maxDistance = 56; // at most 56 differing features out of 256

export async function layoutSignature(image) {
  const encoded = image?.source?.data;
  if (image?.source?.media_type !== 'image/jpeg' || typeof encoded !== 'string' ||
      !encoded.startsWith('/9j/') || encoded.length > 7 * 1024 * 1024) return null;
  try {
    const pixels = await sharp(Buffer.from(encoded, 'base64'), { limitInputPixels: 16_000_000 })
      .rotate().resize(16, 16, { fit: 'fill' }).toColourspace('srgb').removeAlpha().raw().toBuffer();
    const gray = Array.from({ length: 256 }, (_, i) =>
      (3 * pixels[3 * i] + 6 * pixels[3 * i + 1] + pixels[3 * i + 2]) / 10);
    const mean = gray.reduce((sum, n) => sum + n, 0) / gray.length;
    if (Math.max(...gray) - Math.min(...gray) < 24) return null;
    let bits = '';
    // One brightness, two edge directions and one colour feature per tile.
    // Ignore weak local gradients to avoid encoding JPEG noise as edges.
    for (let y = 0; y < 16; y += 2) {
      for (let x = 0; x < 16; x += 2) {
        const i = y * 16 + x;
        const a = gray[i], b = gray[i + 1], c = gray[i + 16], d = gray[i + 17];
        const warmth = [i, i + 1, i + 16, i + 17].reduce((sum, j) => sum + pixels[j * 3] - pixels[j * 3 + 2], 0);
        bits += [a + b + c + d >= 4 * mean, b + d - a - c > 12, c + d - a - b > 12, warmth > 60]
          .map(Number).join('');
      }
    }
    return bits;
  } catch {
    return null;
  }
}

function distanceOf(a, b) {
  let distance = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) distance++;
  return distance;
}

async function indexPhoto(db, companyId, photoId, signature) {
  try {
    const { data, error } = await db.rpc('match_inspection_reading_examples', {
      p_photo_id: photoId, p_company_id: companyId, p_layout: signature,
    });
    return !error && Array.isArray(data) ? data : null;
  } catch {
    // Indexing is optional. Do not retry an ambiguous database write.
    return null;
  }
}

export async function findSimilarExamples(db, claim, image, loadExample) {
  if (claim?.company_code?.trim().toLowerCase() !== 'dkmetal' ||
      !['equipment_check', 'production_condition'].includes(claim.kind) ||
      !claim.reading?.company_id || !claim.reading.photo_id) return [];
  const { company_id, photo_id } = claim.reading;
  const signature = await layoutSignature(image);
  const matches = signature && db?.rpc ? await indexPhoto(db, company_id, photo_id, signature) : null;
  const recent = claim.kind === 'production_condition' && Array.isArray(claim.examples)
    ? claim.examples.slice(0, 2) : [];
  const candidates = matches === null ? recent : matches.slice(0, 4);
  const seenHeaders = new Set([claim.header_id]);
  const seenPhotos = new Set([photo_id]);

  async function prepare(ref) {
    if (!ref?.header_id || ref.item_no !== claim.item_no || seenHeaders.has(ref.header_id) ||
        seenPhotos.has(ref.photo_id) || !ref.photo_url || ref.photo_url === claim.photo_url ||
        (matches !== null && !ref.photo_id)) return null;
    const labelled = ref.value != null;
    if (labelled && (typeof ref.value !== 'string' || !/^[+-]?\d+(\.\d+)?$/.test(ref.value) ||
        typeof ref.unit !== 'string' || !ref.unit.trim())) return null;
    let distance = ref.distance;
    if (distance != null && (!Number.isInteger(distance) || distance < 0 || distance > maxDistance)) return null;
    seenHeaders.add(ref.header_id);
    if (ref.photo_id) seenPhotos.add(ref.photo_id);
    const candidate = await loadExample(ref);
    if (!candidate) return null;
    if (signature && distance == null) {
      const previous = await layoutSignature(candidate);
      if (!previous) return null;
      // A manual save can precede the first OCR request. Index those photos
      // lazily, including different layouts useful on another day.
      if (matches !== null && labelled) await indexPhoto(db, company_id, ref.photo_id, previous);
      distance = distanceOf(signature, previous);
      if (distance > maxDistance) return null;
    }
    return { distance: distance ?? 0, example: { image: candidate,
      value: ref.value ?? null, unit: labelled ? ref.unit : null } };
  }

  const loaded = await Promise.allSettled(candidates.map(prepare));
  const valid = loaded.flatMap(r => r.status === 'fulfilled' && r.value ? [r.value] : []);
  const labelled = valid.filter(r => r.example.value != null);
  if (labelled.length) return labelled.sort((a, b) => a.distance - b.distance).slice(0, 2).map(r => r.example);
  // A photo without an operator's reading is context only. Never substitute
  // an unrelated recent correction if the layout search returned no match.
  const layout = valid.find(r => r.example.value == null) ||
    await prepare(recent.find(r => r?.value == null)).catch(() => null);
  return layout ? [layout.example] : [];
}
