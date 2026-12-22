// Pagina VideoGen (versiunea care rulează integral în browser, pentru GitHub Pages).
//
// Fluxul: produsul vine fie de la butonul „Fă reclamă” (de pe pagina magazinului), fie din poze/clipuri
// încărcate → planurile reclamelor (lib/storyboard.js) → montajul fiecărei reclame în MP4 (lib/render.js).
// Nu există server: pozele, clipurile și video-urile rezultate nu părăsesc calculatorul utilizatorului.

import { AssetError, imageAsset, videoAsset } from './lib/assets.js';
import { checkSupport, loadFont, renderAd } from './lib/render.js';
import { planAds } from './lib/storyboard.js';

const $ = (id) => document.getElementById(id);
const SCHEMA = 'videogen.product/1';

// Datele care nu au câmp în formular: textul lung al paginii și linkul produsului.
const shop = { text: '', url: null, images: [] };
let support = { video: false, audio: false };

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function showError(id, message) {
  $(id).textContent = message || '';
  $(id).hidden = !message;
}

// ---------- 1. butonul „Fă reclamă” ----------
// Pagina își face singură butonul: ia codul (lib/bookmarklet.txt, generat de bookmarklet/build.mjs) și pune în el
// adresa ei, ca butonul apăsat pe pagina unui magazin să deschidă exact această pagină și să-i trimită produsul.

async function setupBookmarklet() {
  const code = await (await fetch('lib/bookmarklet.txt')).text();
  const appUrl = location.origin + location.pathname;
  const link = $('bookmarklet');
  link.href = `javascript:${encodeURIComponent(code.replace("'__VIDEOGEN_APP_URL__'", JSON.stringify(appUrl)))}`;
  link.addEventListener('click', (event) => {
    event.preventDefault();
    alert('Trage butonul în bara de semne de carte, apoi apasă-l pe pagina unui produs din orice magazin.');
  });
}

// ---------- 2. primirea produsului ----------

async function loadProduct(payload) {
  if (payload?.schema !== SCHEMA) throw new Error('Datele nu vin de la butonul „Fă reclamă”.');
  const p = payload.product || {};
  $('name').value = p.name || '';
  $('price').value = p.price || '';
  $('currency').value = p.currency || 'RON';
  $('description').value = p.description || '';
  shop.text = String(p.text || '');
  shop.url = payload.page?.url || null;
  shop.images = [];
  for (const img of payload.images || []) {
    if (!String(img.dataUrl || '').startsWith('data:image/')) continue;
    shop.images.push(await (await fetch(img.dataUrl)).blob());
  }
  renderSummary(p);
}

function renderSummary(p) {
  const box = $('product-summary');
  const thumbs = el('div', 'thumbs');
  for (const blob of shop.images) {
    const img = el('img');
    img.src = URL.createObjectURL(blob);
    img.alt = '';
    thumbs.append(img);
  }
  const info = el('div');
  const price = p.price ? ` · ${p.price} ${p.currency || ''}` : '';
  info.append(el('strong', null, p.name || 'Produs'), el('span', 'small', `${shop.images.length} poze din magazin${price}`));
  box.replaceChildren(info, thumbs);
  box.hidden = false;
}

// Fereastra deschisă de buton: abia după ce ascultăm mesajele anunțăm că suntem gata.
window.addEventListener('message', (event) => {
  if (event.data?.type !== 'videogen-product') return;
  loadProduct(event.data.payload).catch((e) => showError('form-error', e.message));
});
if (window.opener) window.opener.postMessage({ type: 'videogen-ready' }, '*');

$('product-file').addEventListener('change', async (event) => {
  const file = event.target.files[0];
  if (!file) return;
  try {
    await loadProduct(JSON.parse(await file.text()));
    showError('form-error', '');
  } catch (e) {
    showError('form-error', e instanceof SyntaxError ? 'Fișierul nu e un JSON valid.' : e.message);
  }
});

function currentProduct() {
  return {
    name: $('name').value.trim(),
    price: $('price').value.trim() || null,
    currency: $('currency').value.trim() || 'RON',
    description: $('description').value.trim(),
    text: shop.text,
    url: shop.url,
  };
}

// ---------- 3. generarea ----------

function setProgress(fraction, message) {
  $('bar-fill').style.width = `${Math.round(fraction * 100)}%`;
  if (message) $('step').textContent = message;
}

function scriptText(plan) {
  const lines = [`Reclama ${plan.index} – unghi: ${plan.angle}`, `Durată: ${Math.round(plan.duration)} s`, '', 'VOCE:'];
  lines.push(...plan.voiceover.map((v) => `  ${v}`), '', 'CADRE:');
  let t = 0;
  for (const s of plan.shots) {
    lines.push(`  ${t.toFixed(1).padStart(5)}s  ${s.role.padEnd(8)} ${s.asset.name}${s.caption ? ` – „${s.caption}”` : ''}`);
    t += s.duration;
  }
  return lines.join('\n');
}

function clipCard(plan, result) {
  const card = el('article', 'clip');
  const video = el('video');
  video.src = URL.createObjectURL(result.video);
  if (result.thumbnail) video.poster = URL.createObjectURL(result.thumbnail);
  video.controls = true;
  video.playsInline = true;

  const meta = el('div', 'meta');
  meta.append(
    el('div', 'angle', `Reclama ${plan.index} · ${plan.angle} · ${Math.round(plan.duration)} s`),
    el('div', 'hook', plan.hook),
  );
  const links = el('div', 'links');
  const download = el('a', null, 'Descarcă MP4');
  download.href = video.src;
  download.download = `reclama-${plan.index}.mp4`;
  const toggle = el('a', null, 'Scenariul');
  toggle.href = '#';
  const script = el('pre', null, scriptText(plan));
  script.hidden = true;
  toggle.addEventListener('click', (event) => {
    event.preventDefault();
    script.hidden = !script.hidden;
  });
  links.append(download, toggle);
  meta.append(links, script);
  card.append(video, meta);
  return card;
}

async function collectAssets() {
  const assets = [];
  // Ordinea contează: clipurile și pozele încărcate de om sunt cele mai fidele, apoi pozele din magazin.
  for (const file of $('videos').files) assets.push(await videoAsset(file));
  for (const file of $('photos').files) assets.push(await imageAsset(file, 'upload', file.name));
  for (const [i, blob] of shop.images.entries()) {
    try {
      assets.push(await imageAsset(blob, 'shop', `poza-magazin-${i + 1}`));
    } catch (e) {
      if (!(e instanceof AssetError)) throw e;
    }
  }
  return assets;
}

$('generate').addEventListener('click', async () => {
  showError('form-error', '');
  if (!shop.images.length && !$('photos').files.length && !$('videos').files.length) {
    showError('form-error', 'Adaugă produsul: cu butonul „Fă reclamă” din magazin sau încarcă poze / clipuri.');
    return;
  }
  const count = Number(document.querySelector('input[name="count"]:checked').value);
  const button = $('generate');
  button.disabled = true;
  $('progress').hidden = false;
  setProgress(0, 'Pregătesc pozele și clipurile…');
  try {
    await loadFont('fonts/Montserrat-Variable.ttf');
    const assets = await collectAssets();
    if (!assets.length) throw new Error('Nu am găsit nicio poză destul de mare (minimum 400 px).');
    const plans = planAds(currentProduct(), assets, count);

    $('clips').replaceChildren();
    $('results').hidden = false;
    for (const [n, plan] of plans.entries()) {
      const label = `Montez reclama ${plan.index} din ${plans.length}…`;
      setProgress(n / plans.length, label);
      const result = await renderAd(plan, {
        audioSupported: support.audio,
        onProgress: (f) => setProgress((n + f) / plans.length, label),
      });
      $('clips').append(clipCard(plan, result));
    }
    setProgress(1, support.audio ? 'Gata.' : 'Gata. Browserul tău nu poate crea sunet AAC, așa că reclamele sunt fără sunet.');
  } catch (e) {
    console.error(e);
    showError('form-error', e instanceof AssetError ? e.message : `Eroare la generare: ${e.message}`);
  } finally {
    button.disabled = !support.video;
  }
});

// ---------- pornire ----------

setupBookmarklet().catch((e) => console.error('bookmarklet', e));
checkSupport().then((s) => {
  support = s;
  if (!s.video) {
    showError('support-error', 'Browserul tău nu poate crea video MP4. Deschide pagina în Chrome sau Edge, pe calculator.');
    $('generate').disabled = true;
  }
});
