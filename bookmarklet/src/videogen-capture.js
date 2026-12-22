// VideoGen – butonul „Fă reclamă” (bookmarklet).
//
// Rulează în pagina produsului deschisă de utilizator, în browserul lui. Citește datele produsului și pozele
// direct din pagină, deci nu există nicio cerere automată de pe un server către magazin (multe magazine,
// ex. e-jumbo.ro, blochează astfel de cereri). Rezultatul e un fișier JSON cu date + poze, inputul aplicației.
//
// Ordinea surselor (de la cea mai sigură la cea mai fragilă):
//   1. JSON-LD schema.org Product: date structurate pe care magazinele le publică pentru Google
//   2. meta OpenGraph / microdata
//   3. DOM: galeria din zona titlului (h1), cu filtre pentru „produse similare”, header, footer etc.
// Pozele se descarcă în pagină și se păstrează doar cele care chiar sunt mari (măsurate, nu ghicite).
//
// Regulă pentru build: comentariile stau doar pe linii proprii, pentru că build.mjs le scoate linie cu linie.
(() => {
  'use strict';

  const SCHEMA = 'videogen.product/1';
  const HOST_ID = 'videogen-capture';
  // Adresa paginii VideoGen. O completează pagina însăși când generează butonul (web/app.js);
  // dacă rămâne neînlocuită, butonul doar descarcă fișierul JSON.
  const APP_URL = '__VIDEOGEN_APP_URL__';
  const MAX_CANDIDATES = 40;
  const MAX_IMAGES = 15;
  const MIN_SIDE = 400;
  const MAX_TEXT = 12000;
  const PARALLEL_DOWNLOADS = 6;

  // Butonul apăsat a doua oară pe aceeași pagină: închidem panoul vechi și o luăm de la capăt.
  document.getElementById(HOST_ID)?.remove();

  // ---------- utilitare ----------

  const clean = (s) => (s == null ? '' : String(s)).replace(/\s+/g, ' ').trim();
  const cleanBlock = (s) => (s == null ? '' : String(s)).replace(/[ \t\u00a0]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
  const first = (...vals) => vals.find((v) => v != null && v !== '') ?? null;

  // URL absolut, doar http(s); orice altceva (data:, javascript:, gunoi) devine null.
  const abs = (u) => {
    if (!u || typeof u !== 'string') return null;
    try {
      const url = new URL(u.trim(), location.href);
      return /^https?:$/.test(url.protocol) ? url.href : null;
    } catch {
      return null;
    }
  };

  const meta = (key) => {
    const el = document.querySelector(`meta[property="${key}"], meta[name="${key}"], meta[itemprop="${key}"]`);
    return clean(el?.getAttribute('content')) || null;
  };

  const photos = (n) => (n === 1 ? '1 poză' : `${n} poze`);

  const slug = (s) =>
    clean(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'produs';

  // ---------- 1. JSON-LD ----------

  // Toate obiectele din blocurile JSON-LD, inclusiv cele imbricate (@graph, mainEntity, offers…).
  function jsonLdObjects() {
    const out = [];
    const walk = (node, depth) => {
      if (depth > 10 || node == null || typeof node !== 'object') return;
      if (Array.isArray(node)) {
        node.forEach((n) => walk(n, depth + 1));
        return;
      }
      out.push(node);
      Object.values(node).forEach((v) => walk(v, depth + 1));
    };
    for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        walk(JSON.parse(script.textContent), 0);
      } catch {
        // JSON-LD invalid: îl ignorăm, mai avem OpenGraph și DOM.
      }
    }
    return out;
  }

  const isType = (o, type) => [].concat(o['@type'] || []).some((t) => String(t).toLowerCase() === type.toLowerCase());

  const ld = jsonLdObjects();
  const ldProduct = ld.find((o) => isType(o, 'Product')) || ld.find((o) => isType(o, 'ProductGroup')) || null;

  // „image” poate fi string, listă de string-uri, ImageObject sau listă de ImageObject.
  const ldImageUrls = (img) =>
    [].concat(img || []).map((i) => (typeof i === 'string' ? i : i?.contentUrl || i?.url)).map(abs).filter(Boolean);

  function offerInfo(p) {
    const offer = [].concat(p?.offers || [])[0] || {};
    const priceEl = document.querySelector('[itemprop="price"]');
    return {
      price: first(
        clean(offer.price),
        clean(offer.lowPrice),
        meta('product:price:amount'),
        meta('og:price:amount'),
        clean(priceEl?.getAttribute('content') || priceEl?.textContent),
      ),
      currency: first(clean(offer.priceCurrency), meta('product:price:currency'), meta('og:price:currency')),
      availability: offer.availability ? String(offer.availability).split('/').pop() : null,
    };
  }

  function breadcrumbs() {
    const list = ld.find((o) => isType(o, 'BreadcrumbList'));
    if (list) {
      return [].concat(list.itemListElement || [])
        .sort((a, b) => (a.position || 0) - (b.position || 0))
        .map((e) => clean(e.name || e.item?.name))
        .filter(Boolean);
    }
    const nav = document.querySelector('nav[aria-label*="bread" i], [class*="breadcrumb" i], [id*="breadcrumb" i]');
    if (!nav) return [];
    const items = nav.querySelectorAll('li').length ? nav.querySelectorAll('li') : nav.querySelectorAll('a');
    return [...items].map((e) => clean(e.textContent)).filter((t, i, all) => t && t !== all[i - 1]);
  }

  function reviews(p) {
    return [].concat(p?.review || [])
      .slice(0, 20)
      .map((r) => ({ text: clean(r.reviewBody || r.description), rating: r.reviewRating?.ratingValue ?? null }))
      .filter((r) => r.text);
  }

  // ---------- 3. DOM: zona produsului și zgomotul din jur ----------

  const h1 = document.querySelector('h1');

  // Zona produsului = cel mai mic strămoș al titlului (h1) care conține și o imagine mare.
  // Așa evităm caruselele „produse similare” de mai jos, care au și ele poze mari.
  function productRoot() {
    if (!h1) return document.body;
    for (let el = h1.parentElement; el && el !== document.body; el = el.parentElement) {
      const hasBigImage = [...el.querySelectorAll('img')].some(
        (img) => Math.min(img.naturalWidth, img.naturalHeight) >= MIN_SIDE || Math.min(img.width, img.height) >= 250,
      );
      if (hasBigImage) return el;
    }
    return document.body;
  }

  const NOISE_WORDS = /(^|[\s_-])(related|recommend\w*|similar\w*|upsell|cross-?sell|footer|header|banner|logo|icons?|sprite|avatar|payment\w*|social|newsletter)([\s_-]|$)/i;
  const NOISE_TAGS = /^(HEADER|FOOTER|NAV|ASIDE)$/;

  const inNoise = (node) => {
    for (let e = node; e && e !== document.body; e = e.parentElement) {
      const signature = `${e.id || ''} ${typeof e.className === 'string' ? e.className : ''}`;
      if (NOISE_TAGS.test(e.tagName) || NOISE_WORDS.test(signature)) return true;
    }
    return false;
  };

  // ---------- 2 + 3. candidați pentru poze ----------

  const IMAGE_EXT = /\.(jpe?g|png|webp|avif)(\?|#|$)/i;
  const ZOOM_ATTRS = ['data-zoom', 'data-zoom-image', 'data-large', 'data-large-image', 'data-full', 'data-original', 'data-big', 'data-image', 'data-src'];

  function largestFromSrcset(srcset) {
    let best = null;
    let bestScore = -1;
    for (const part of (srcset || '').split(',')) {
      const [url, descriptor = '1x'] = part.trim().split(/\s+/);
      const score = parseFloat(descriptor) * (descriptor.endsWith('x') ? 1000 : 1);
      if (url && score >= bestScore) {
        best = url;
        bestScore = score;
      }
    }
    return best;
  }

  // priority: 0 = JSON-LD, 1 = OpenGraph/microdata, 2 = varianta mare din galerie, 3 = ce e afișat în galerie
  function collectCandidates(root) {
    const seen = new Map();
    const add = (raw, source, priority) => {
      const url = abs(raw);
      if (!url || /\.svg(\?|#|$)/i.test(url)) return;
      const prev = seen.get(url);
      if (!prev || prev.priority > priority) seen.set(url, { url, source, priority });
    };

    ldImageUrls(ldProduct?.image).forEach((u) => add(u, 'json-ld', 0));
    add(meta('og:image:secure_url') || meta('og:image'), 'og:image', 1);
    document.querySelectorAll('[itemprop="image"]').forEach((el) =>
      add(el.getAttribute('content') || el.getAttribute('src') || el.getAttribute('href'), 'microdata', 1),
    );

    for (const el of root.querySelectorAll(ZOOM_ATTRS.map((a) => `[${a}]`).join(','))) {
      if (!inNoise(el)) ZOOM_ATTRS.forEach((a) => add(el.getAttribute(a), 'gallery-zoom', 2));
    }
    for (const a of root.querySelectorAll('a[href]')) {
      if (!inNoise(a) && IMAGE_EXT.test(a.getAttribute('href'))) add(a.getAttribute('href'), 'gallery-link', 2);
    }
    for (const img of root.querySelectorAll('img')) {
      if (inNoise(img)) continue;
      add(largestFromSrcset(img.getAttribute('srcset') || img.getAttribute('data-srcset')), 'gallery', 3);
      add(img.currentSrc || img.src, 'gallery', 3);
    }

    return [...seen.values()].sort((x, y) => x.priority - y.priority).slice(0, MAX_CANDIDATES);
  }

  // ---------- descărcarea pozelor (în pagină, ca vizitatorul) ----------

  const toDataUrl = (blob) =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });

  async function sha256(blob) {
    if (!crypto?.subtle) return null;
    const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  // Pozele de pe alt domeniu fără CORS nu pot fi citite din pagină: rămân ca URL în unreachableImages.
  async function fetchImage(candidate) {
    try {
      const response = await fetch(candidate.url);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const blob = await response.blob();
      const bitmap = await createImageBitmap(blob);
      const { width, height } = bitmap;
      bitmap.close();
      return {
        ...candidate,
        width,
        height,
        type: blob.type || 'image/unknown',
        bytes: blob.size,
        sha256: await sha256(blob),
        dataUrl: await toDataUrl(blob),
      };
    } catch (e) {
      return { ...candidate, error: String(e?.message || e) };
    }
  }

  async function mapLimit(items, limit, fn) {
    const out = new Array(items.length);
    let next = 0;
    const worker = async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    };
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
    return out;
  }

  // Păstrăm doar pozele mari; eliminăm duplicatele exacte (hash) și aceeași poză în mai multe mărimi
  // (același fișier, alt query string, ex. ?w=300), păstrând varianta cea mai mare.
  function selectImages(results) {
    const big = results.filter((r) => !r.error && Math.min(r.width, r.height) >= MIN_SIDE);
    const byHash = new Map();
    for (const r of big) if (!byHash.has(r.sha256 || r.url)) byHash.set(r.sha256 || r.url, r);
    const byFile = new Map();
    for (const r of byHash.values()) {
      const u = new URL(r.url);
      const key = IMAGE_EXT.test(u.pathname) ? u.origin + u.pathname : r.url;
      const prev = byFile.get(key);
      if (!prev || r.width * r.height > prev.width * prev.height || (r.width * r.height === prev.width * prev.height && r.priority < prev.priority)) {
        byFile.set(key, r);
      }
    }
    return [...byFile.values()].sort((a, b) => a.priority - b.priority).slice(0, MAX_IMAGES);
  }

  // ---------- text ----------

  const DETAIL_SELECTOR = [
    '[itemprop="description"]',
    '[id*="descri" i]', '[class*="descri" i]',
    '[id*="detal" i]', '[class*="detal" i]',
    '[id*="detail" i]', '[class*="detail" i]',
    '[id*="specif" i]', '[class*="specif" i]',
    '[id*="caracteristic" i]', '[class*="caracteristic" i]',
    '[class*="feature" i]', '[class*="benefic" i]',
  ].join(',');

  // Textele din blocurile de descriere / specificații. Sărim peste containerele care cuprind titlul
  // (sunt învelișuri de pagină, nu descrieri) și peste cele incluse deja într-un bloc ales.
  function pageText(root) {
    const picked = [];
    for (const el of document.querySelectorAll(DETAIL_SELECTOR)) {
      if (el.closest('script, style, noscript') || inNoise(el) || (h1 && el.contains(h1))) continue;
      if (picked.some((p) => p.el.contains(el))) continue;
      const text = cleanBlock(el.innerText);
      if (text.length < 40 || picked.some((p) => p.text === text)) continue;
      picked.push({ el, text });
    }
    let text = picked.map((p) => p.text).join('\n\n');
    if (text.length < 200) text = cleanBlock(root.innerText);
    return text.slice(0, MAX_TEXT);
  }

  // ---------- captura completă ----------

  async function capture() {
    const root = productRoot();
    const p = ldProduct || {};
    const rating = p.aggregateRating;
    const product = {
      name: first(clean(p.name), meta('og:title'), clean(h1?.textContent), clean(document.title)),
      brand: first(clean(typeof p.brand === 'string' ? p.brand : p.brand?.name), meta('product:brand')),
      sku: first(clean(p.sku), clean(p.mpn)),
      gtin: first(clean(p.gtin13 || p.gtin || p.gtin12 || p.gtin8 || p.gtin14)),
      ...offerInfo(p),
      description: first(clean(p.description), meta('og:description'), meta('description')),
      breadcrumbs: breadcrumbs(),
      rating: rating
        ? { value: Number(rating.ratingValue) || null, count: Number(rating.reviewCount || rating.ratingCount) || null }
        : null,
      reviews: reviews(p),
      text: pageText(root),
    };

    const candidates = collectCandidates(root);
    const results = await mapLimit(candidates, PARALLEL_DOWNLOADS, fetchImage);
    const images = selectImages(results).map(({ url, source, width, height, type, bytes, sha256: hash, dataUrl }) => ({
      url, source, width, height, type, bytes, sha256: hash, dataUrl,
    }));

    return {
      schema: SCHEMA,
      capturedAt: new Date().toISOString(),
      page: {
        url: location.href,
        canonical: abs(document.querySelector('link[rel="canonical"]')?.getAttribute('href')),
        title: clean(document.title),
        lang: document.documentElement.lang || null,
      },
      product,
      images,
      unreachableImages: results.filter((r) => r.error).map(({ url, source, error }) => ({ url, source, error })),
      diagnostics: {
        jsonLdProduct: Boolean(ldProduct),
        candidates: candidates.length,
        downloaded: results.filter((r) => !r.error).length,
        kept: images.length,
      },
    };
  }

  // ---------- panoul de pe pagină ----------
  // Shadow DOM: stilurile magazinului nu ne strică panoul și invers. Construit doar cu createElement și
  // textContent (fără innerHTML), ca să meargă și pe site-uri cu Trusted Types și să nu interpreteze HTML din pagină.

  const CSS = [
    ':host{all:initial}',
    '.box{font:14px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#1d1d1f;background:#fff;width:360px;max-height:85vh;display:flex;flex-direction:column;border-radius:12px;box-shadow:0 12px 40px rgba(0,0,0,.25);overflow:hidden}',
    '.head{background:#111;color:#fff;padding:10px 14px;font-weight:600;display:flex;justify-content:space-between;align-items:center}',
    '.x{background:none;border:0;color:#fff;font-size:18px;cursor:pointer;padding:0 4px}',
    '.body{padding:12px 14px;overflow:auto}',
    '.name{font-weight:600;font-size:15px;margin-bottom:2px}',
    '.muted{color:#6e6e73;font-size:12px}',
    '.warn{background:#fff4e5;color:#8a4b00;border-radius:6px;padding:6px 8px;margin-top:8px;font-size:12px}',
    '.err{background:#fdecea;color:#a12622;border-radius:6px;padding:6px 8px;font-size:13px}',
    '.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin-top:10px}',
    '.thumb{position:relative;aspect-ratio:1;border:2px solid #0a7d32;border-radius:6px;overflow:hidden;cursor:pointer;background:#f2f2f2}',
    '.thumb img{width:100%;height:100%;object-fit:contain}',
    '.thumb.off{border-color:#ccc;opacity:.35}',
    '.actions{display:flex;gap:8px;padding:10px 14px;border-top:1px solid #eee}',
    'button.primary{flex:1;background:#0a7d32;color:#fff;border:0;border-radius:8px;padding:9px;font-weight:600;cursor:pointer}',
    'button.primary:disabled{background:#999;cursor:default}',
    'button.secondary{background:#fff;color:#1d1d1f;border:1px solid #ccc;border-radius:8px;padding:9px 12px;cursor:pointer}',
  ].join('');

  function h(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text != null) el.textContent = text;
    return el;
  }

  function createPanel() {
    const host = h('div');
    host.id = HOST_ID;
    host.style.cssText = 'all:initial;position:fixed;top:16px;right:16px;z-index:2147483647';
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.append(h('style', null, CSS));
    const box = h('div', 'box');
    const head = h('div', 'head');
    const close = h('button', 'x', '×');
    close.title = 'Închide';
    close.onclick = () => host.remove();
    head.append(h('span', null, 'VideoGen · Fă reclamă'), close);
    const body = h('div', 'body');
    const actions = h('div', 'actions');
    box.append(head, body, actions);
    shadow.append(box);
    document.documentElement.append(host);
    return { host, body, actions };
  }

  function saveJson(data) {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const a = h('a');
    a.href = URL.createObjectURL(blob);
    a.download = `videogen-${slug(data.product.name)}.json`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }

  // Deschide pagina VideoGen și îi trimite produsul. Pagina anunță „videogen-ready” când e încărcată; abia atunci
  // trimitem datele, doar către originea ei. Unele magazine taie legătura cu fereastra deschisă (politica COOP):
  // atunci nu primim „ready” și utilizatorul folosește descărcarea.
  function sendToApp(data, onDone) {
    const appOrigin = new URL(APP_URL).origin;
    const win = window.open(APP_URL, 'videogen');
    if (!win) {
      onDone(false);
      return;
    }
    const timeout = setTimeout(() => {
      window.removeEventListener('message', onMessage);
      onDone(false);
    }, 20000);
    function onMessage(event) {
      if (event.source !== win || event.origin !== appOrigin || event.data?.type !== 'videogen-ready') return;
      clearTimeout(timeout);
      window.removeEventListener('message', onMessage);
      win.postMessage({ type: 'videogen-product', payload: data }, appOrigin);
      onDone(true);
    }
    window.addEventListener('message', onMessage);
  }

  function render(panel, data) {
    const { body, actions } = panel;
    body.replaceChildren();
    const { product, images, diagnostics } = data;

    body.append(h('div', 'name', product.name || '(fără nume)'));
    const price = product.price ? `${product.price} ${product.currency || ''}`.trim() : 'preț negăsit';
    body.append(h('div', 'muted', `${price} · ${photos(images.length)} · ${product.text.length} caractere de descriere`));

    if (!diagnostics.jsonLdProduct) {
      body.append(h('div', 'warn', 'Pagina nu are date structurate de produs (JSON-LD). Am citit direct din pagină; verifică pozele.'));
    }
    const failed = data.unreachableImages.length;
    if (failed) {
      const verb = failed === 1 ? 'nu a putut fi citită' : 'nu au putut fi citite';
      body.append(h('div', 'warn', `${photos(failed)} ${verb} din pagină (alt domeniu fără CORS sau eroare); le păstrăm ca link.`));
    }
    if (!images.length) {
      body.append(h('div', 'err', 'N-am găsit nicio poză mare a produsului pe pagina asta.'));
    }

    const excluded = new Set();
    if (images.length) {
      body.append(h('div', 'muted', 'Click pe o poză ca s-o excluzi (opțional).'));
      const grid = h('div', 'grid');
      images.forEach((img, i) => {
        const cell = h('div', 'thumb');
        cell.title = `${img.width}×${img.height} · ${img.source}`;
        const pic = h('img');
        pic.src = img.dataUrl;
        pic.alt = '';
        cell.append(pic);
        cell.onclick = () => {
          if (excluded.has(i)) excluded.delete(i);
          else excluded.add(i);
          cell.classList.toggle('off', excluded.has(i));
        };
        grid.append(cell);
      });
      body.append(grid);
    }

    const selected = () => ({ ...data, images: images.filter((_, i) => !excluded.has(i)) });
    const hasApp = APP_URL.startsWith('http');
    const download = h('button', hasApp ? 'secondary' : 'primary', hasApp ? 'Descarcă fișierul' : 'Descarcă pentru VideoGen');
    download.disabled = !images.length && !data.unreachableImages.length;
    download.onclick = () => {
      saveJson(selected());
      download.textContent = 'Descărcat ✓';
    };
    if (!hasApp) {
      actions.replaceChildren(download);
      return;
    }
    const send = h('button', 'primary', 'Fă reclamă în VideoGen');
    send.disabled = !images.length;
    send.onclick = () => {
      send.disabled = true;
      send.textContent = 'Se deschide VideoGen…';
      sendToApp(selected(), (ok) => {
        send.textContent = ok ? 'Trimis ✓' : 'Nu s-a putut trimite: descarcă fișierul';
        send.disabled = ok;
      });
    };
    actions.replaceChildren(send, download);
  }

  async function main() {
    const panel = createPanel();
    panel.body.append(h('div', 'muted', 'Citesc pagina și pozele produsului…'));
    try {
      render(panel, await capture());
    } catch (e) {
      panel.body.replaceChildren(h('div', 'err', `Eroare: ${e?.message || e}`));
    }
  }

  main();
})();
