// Pasul 1 al mișcării: produsul decupat din poza reală (fără fundal), ca să poată fi animat.
//
// În browser decupăm clasic, fără AI: din poza în care produsul stă pe un fundal uniform (de obicei alb, cum are
// aproape orice magazin). Masca spune doar ce pixel e produs; pixelii produsului rămân cei din poză.
//
// Încercat și abandonat (decembrie 2026): BiRefNet_lite (MIT) în browser cu Transformers.js 4.3.2 / 4.4.0-next.
// Pe WebGPU pică la rulare (eroare de shader în ONNX Runtime, și pe placa Intel reală), pe procesor (WASM) rămâne
// fără memorie la 1024 px, iar variantele mai mici au 220–470 MB. Decuparea cu AI, pentru pozele fără fundal
// uniform, se mută în pasul 3, pe GPU, lângă modelul video.

const WORK_SIDE = 1024; // rezoluția la care se calculează masca
const CUT_SIDE = 2048; // rezoluția maximă a produsului decupat

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function fitted(source, maxSide) {
  const scale = Math.min(1, maxSide / Math.max(source.width, source.height));
  const c = canvas(Math.round(source.width * scale), Math.round(source.height * scale));
  c.getContext('2d').drawImage(source, 0, 0, c.width, c.height);
  return c;
}

// ---------- segmentarea ----------

// Decupare clasică pentru fundal uniform: culoarea fundalului = mediana marginilor; tot ce e legat de margine și
// are culoarea apropiată de ea e fundal. Golurile din interiorul produsului (de ex. alb pe alb) rămân produs.
function segmentClassic(work) {
  const { width: w, height: h } = work;
  const data = work.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
  const border = [];
  for (let x = 0; x < w; x++) border.push(x, (h - 1) * w + x);
  for (let y = 0; y < h; y++) border.push(y * w, y * w + w - 1);
  const median = (ch) => {
    const v = border.map((p) => data[4 * p + ch]).sort((a, b) => a - b);
    return v[v.length >> 1];
  };
  const bg = [median(0), median(1), median(2)];
  const distance = (p) => Math.max(
    Math.abs(data[4 * p] - bg[0]), Math.abs(data[4 * p + 1] - bg[1]), Math.abs(data[4 * p + 2] - bg[2]));

  const isBg = new Uint8Array(w * h);
  const stack = new Int32Array(w * h);
  let top = 0;
  for (const p of border) {
    if (!isBg[p] && distance(p) < 24) {
      isBg[p] = 1;
      stack[top++] = p;
    }
  }
  while (top) {
    const p = stack[--top];
    const x = p % w;
    for (const q of [p - w, p + w, x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1]) {
      if (q >= 0 && q < w * h && !isBg[q] && distance(q) < 24) {
        isBg[q] = 1;
        stack[top++] = q;
      }
    }
  }
  const alpha = new Uint8ClampedArray(w * h);
  for (let i = 0; i < alpha.length; i++) alpha[i] = isBg[i] ? 0 : 255;
  return { alpha, method: 'decupare clasică (fundal uniform)' };
}

// ---------- analiza măștii ----------

// Dilatare (max pe o fereastră pătrată de rază r), separabilă: întâi pe rânduri, apoi pe coloane.
function dilate(bin, w, h, r) {
  const tmp = new Uint8Array(w * h);
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    let count = 0;
    for (let x = -r; x < w; x++) {
      if (x + r < w) count += bin[y * w + x + r];
      if (x - r - 1 >= 0) count -= bin[y * w + x - r - 1];
      if (x >= 0) tmp[y * w + x] = count > 0 ? 1 : 0;
    }
  }
  for (let x = 0; x < w; x++) {
    let count = 0;
    for (let y = -r; y < h; y++) {
      if (y + r < h) count += tmp[(y + r) * w + x];
      if (y - r - 1 >= 0) count -= tmp[(y - r - 1) * w + x];
      if (y >= 0) out[y * w + x] = count > 0 ? 1 : 0;
    }
  }
  return out;
}

// Componentele conexe ale măștii. Bucățile apropiate (sub ~1% din imagine) sunt unite, ca o perie cu tijă subțire
// să rămână un singur obiect. Scorul penalizează ce arată a poză „murdară”: text, cote, produs tăiat de margine.
export function analyzeMask(alpha, w, h) {
  const bin = new Uint8Array(w * h);
  for (let i = 0; i < bin.length; i++) bin[i] = alpha[i] > 127 ? 1 : 0;
  const grown = dilate(bin, w, h, Math.max(2, Math.round(0.006 * Math.max(w, h))));

  const labels = new Int32Array(w * h).fill(-1);
  const stack = new Int32Array(w * h);
  const areas = [];
  for (let start = 0; start < labels.length; start++) {
    if (!grown[start] || labels[start] >= 0) continue;
    const id = areas.length;
    let area = 0;
    let top = 0;
    labels[start] = id;
    stack[top++] = start;
    while (top) {
      const p = stack[--top];
      area += bin[p];
      const x = p % w;
      for (const q of [p - w, p + w, x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1]) {
        if (q >= 0 && q < w * h && grown[q] && labels[q] < 0) {
          labels[q] = id;
          stack[top++] = q;
        }
      }
    }
    areas.push(area);
  }

  const total = w * h;
  const order = areas.map((a, id) => id).sort((a, b) => areas[b] - areas[a]);
  const main = order[0] ?? -1;
  const mainArea = main >= 0 ? areas[main] : 0;
  const significant = order.filter((id) => areas[id] >= Math.max(0.004 * total, 0.15 * mainArea));
  const debris = areas.filter((a) => a >= 0.0002 * total && a < 0.004 * total).length;

  let borderPixels = 0;
  for (let x = 0; x < w; x++) borderPixels += (labels[x] === main) + (labels[(h - 1) * w + x] === main);
  for (let y = 0; y < h; y++) borderPixels += (labels[y * w] === main) + (labels[y * w + w - 1] === main);
  const borderTouch = borderPixels / (2 * (w + h));

  const coverage = mainArea / total;
  let score = coverage >= 0.02 && coverage <= 0.75 ? 1 : 0.2;
  score -= Math.min(0.5, 0.04 * debris);
  score -= Math.min(0.6, 4 * borderTouch);
  return { labels, main, significant, coverage, debris, borderTouch, score };
}

// Orientarea obiectului principal: axa lungă din momentele de ordinul 2 și cât de alungit e (raportul axelor).
function principalAxis(analysis, w, h) {
  const { labels, main } = analysis;
  let n = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (labels[y * w + x] !== main) continue;
      n++; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y;
    }
  }
  const cx = sx / n, cy = sy / n;
  const a = sxx / n - cx * cx, b = sxy / n - cx * cy, c = syy / n - cy * cy;
  const angle = 0.5 * Math.atan2(2 * b, a - c);
  const root = Math.sqrt(((a - c) / 2) ** 2 + b * b);
  const l1 = (a + c) / 2 + root, l2 = Math.max((a + c) / 2 - root, 1e-6);
  return { angle, elongation: Math.sqrt(l1 / l2) };
}

// ---------- produsul decupat ----------

function maskCanvas(alpha, analysis, keep, w, h) {
  const c = canvas(w, h);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(w, h);
  for (let i = 0; i < alpha.length; i++) {
    img.data[4 * i] = img.data[4 * i + 1] = img.data[4 * i + 2] = 255;
    img.data[4 * i + 3] = keep.has(analysis.labels[i]) ? alpha[i] : 0;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

// Taie marginile transparente.
function trim(source) {
  const { width: w, height: h } = source;
  const data = source.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[4 * (y * w + x) + 3] > 10) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) return null;
  const out = canvas(x1 - x0 + 1, y1 - y0 + 1);
  out.getContext('2d').drawImage(source, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
  return out;
}

// Pixelii reali ai produsului (la rezoluție mare), cu masca aplicată și, opțional, rotiți.
function applyMask(image, mask, rotation = 0) {
  const src = fitted(image, CUT_SIDE);
  const sctx = src.getContext('2d');
  sctx.globalCompositeOperation = 'destination-in';
  sctx.drawImage(mask, 0, 0, src.width, src.height);
  if (!rotation) return trim(src);
  const diag = Math.ceil(Math.hypot(src.width, src.height));
  const out = canvas(diag, diag);
  const ctx = out.getContext('2d');
  ctx.translate(diag / 2, diag / 2);
  ctx.rotate(rotation);
  ctx.drawImage(src, -src.width / 2, -src.height / 2);
  return trim(out);
}

// Grosimea pe fiecare coloană a produsului culcat orizontal.
function thicknessProfile(cut) {
  const { width: w, height: h } = cut;
  const data = cut.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
  const profile = new Float32Array(w);
  for (let x = 0; x < w; x++) {
    let n = 0;
    for (let y = 0; y < h; y++) n += data[4 * (y * w + x) + 3] > 127;
    profile[x] = n;
  }
  return profile;
}

function rotate180(source) {
  const out = canvas(source.width, source.height);
  const ctx = out.getContext('2d');
  ctx.translate(out.width, out.height);
  ctx.rotate(Math.PI);
  ctx.drawImage(source, 0, 0);
  return out;
}

/**
 * Alege poza cea mai potrivită și decupează produsul din ea.
 * Întoarce { whole, single, elongation, source, method } sau null dacă nu reușește:
 *  - whole: tot ce e produs în poză (de ex. ambele perii dintr-un set), orientarea din poză;
 *  - single: obiectul principal, culcat orizontal, cu capătul „de lucru” (partea mai groasă) în dreapta.
 */
export async function cutoutProduct(images, { onStatus = () => {} } = {}) {
  // Fiecare poză e decupată (rapid) și notată; câștigă cea cu un singur produs clar, fără text sau cote în jur.
  // Pe un fundal încărcat, „fundalul” găsit e mic, masca acoperă aproape toată poza și nota e mică.
  onStatus('Aleg poza din care decupez produsul…');
  let best = null;
  for (const asset of images) {
    const work = fitted(asset.bitmap, WORK_SIDE);
    const seg = segmentClassic(work);
    const analysis = analyzeMask(seg.alpha, work.width, work.height);
    if (asset.packshot) analysis.score += 0.3; // pozele pe alb sunt cele mai sigure
    if (analysis.main >= 0 && (!best || analysis.score > best.analysis.score)) best = { asset, work, seg, analysis };
    await new Promise((r) => setTimeout(r)); // lăsăm pagina să răspundă între poze
  }
  if (!best || best.analysis.score < 0.5) return null;

  const { asset, work, seg, analysis } = best;
  const { width: w, height: h } = work;
  const whole = applyMask(asset.bitmap, maskCanvas(seg.alpha, analysis, new Set(analysis.significant), w, h));
  const axis = principalAxis(analysis, w, h);
  let single = applyMask(asset.bitmap, maskCanvas(seg.alpha, analysis, new Set([analysis.main]), w, h), -axis.angle);
  if (!whole || !single) return null;

  // Capătul de lucru (peria, capul unei unelte) e de obicei partea mai groasă: îl punem în dreapta, rotind cu 180°
  // (nu în oglindă, ca un eventual text de pe produs să nu fie inversat).
  const profile = thicknessProfile(single);
  const part = Math.max(1, Math.floor(profile.length * 0.3));
  const mean = (arr) => arr.reduce((s, v) => s + v, 0) / arr.length;
  if (mean(profile.slice(0, part)) > mean(profile.slice(-part))) single = rotate180(single);

  return { whole, single, elongation: axis.elongation, source: asset.name, method: seg.method };
}
