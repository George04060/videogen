// Materialele produsului în browser: poze (din butonul „Fă reclamă” sau încărcate) și clipuri încărcate.
// Echivalentul lui app/pipeline/assets.py. Nimic nu pleacă din browser: totul se citește local.

import { ALL_FORMATS, BlobSource, Input } from '../vendor/mediabunny.min.js';

const MIN_SIDE = 400;
const MAX_SIDE = 2400;

export class AssetError extends Error {}

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

// Fundal deschis și uniform pe margini → produs fotografiat pe alb (packshot): bun pentru preț și CTA.
export function isPackshot(source) {
  const size = 200;
  const border = 8;
  const ctx = canvas(size, size).getContext('2d', { willReadFrequently: true });
  ctx.drawImage(source, 0, 0, size, size);
  const strips = [
    [0, 0, size, border],
    [0, size - border, size, border],
    [0, 0, border, size],
    [size - border, 0, border, size],
  ];
  let meanSum = 0;
  let spreadSum = 0;
  for (const [x, y, w, h] of strips) {
    const data = ctx.getImageData(x, y, w, h).data;
    const values = [];
    for (let i = 0; i < data.length; i += 4) values.push(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    const variance = values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length;
    meanSum += mean;
    spreadSum += Math.sqrt(variance);
  }
  return meanSum / 4 > 225 && spreadSum / 4 < 18;
}

export async function imageAsset(blob, origin, name = 'poză') {
  let bitmap;
  try {
    bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  } catch {
    throw new AssetError(`Poza ${name} nu poate fi citită`);
  }
  if (Math.min(bitmap.width, bitmap.height) < MIN_SIDE) {
    throw new AssetError(`Poza ${name} e prea mică (${bitmap.width}×${bitmap.height}); minimum ${MIN_SIDE} px`);
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  if (scale < 1) {
    const resized = await createImageBitmap(bitmap, {
      resizeWidth: Math.round(bitmap.width * scale),
      resizeHeight: Math.round(bitmap.height * scale),
      resizeQuality: 'high',
    });
    bitmap.close();
    bitmap = resized;
  }
  return { kind: 'image', bitmap, width: bitmap.width, height: bitmap.height, origin, name, packshot: isPackshot(bitmap) };
}

export async function videoAsset(file) {
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file) });
  const track = await input.getPrimaryVideoTrack().catch(() => null);
  if (!track) throw new AssetError(`Fișierul ${file.name} nu conține video`);
  if (!(await track.canDecode())) throw new AssetError(`Browserul nu poate citi clipul ${file.name}`);
  const start = await track.getFirstTimestamp();
  const duration = (await track.computeDuration()) - start;
  if (duration < 1) throw new AssetError(`Clipul ${file.name} e prea scurt`);
  return { kind: 'video', track, start, duration, origin: 'upload', name: file.name, packshot: false };
}
