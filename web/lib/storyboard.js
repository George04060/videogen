// Planul reclamelor: produs + materiale → N storyboard-uri (cadre, texte, voce).
// Portat din app/pipeline/storyboard.py, ca să ruleze în browser. Bazat pe reguli, fără AI:
// hook din șabloane, beneficii extrase din descriere, preț, CTA. Structura: hook → beneficii → detalii → preț → CTA.
// În plus față de varianta server: animațiile ghid (lib/motion.js). Clipurile încărcate (filmări reale sau clipul
// realist făcut din ghid pe GPU) deschid reclama și iau locul scenei „în acțiune” desenate; fără ele, o deschide
// scena desenată. Prezentarea în studio e
// folosită întâi la preț și CTA.

export const MIN_TOTAL = 32;
export const MAX_TOTAL = 48;
const HOOK_S = 3.0;
const BENEFIT_S = 4.0;
const DETAIL_S = 3.0;
const PRICE_S = 3.5;
const CTA_S = 3.0;

const MOTIONS = ['zoom_in', 'pan_right', 'zoom_out', 'pan_left'];

// [unghi, șablon]. {name} = numele scurt al produsului, {benefit} = primul beneficiu.
const HOOKS = [
  ['beneficiu direct', '{benefit}'],
  ['curiozitate', 'Ai nevoie de asta acasă'],
  ['produsul în prim-plan', '{name}: merită?'],
  ['descoperire', 'Nu știai că ai nevoie de asta'],
  ['dovadă socială', 'De ce îl cumpără toată lumea?'],
];

const BENEFIT_WORDS = /ușor|usor|rapid|flexibil|ideal|curat|fără|fara|rezistent|lung|compact|simplu|practic|sigur|eficient|durabil|reglabil|universal|ergonomic|economi/i;
const UNIT = /\d+([.,]\d+)?\s?(cm|mm|m|kg|g|l|ml|w|v|mah|buc)\b/i;

export function shortName(name) {
  let n = name.trim().replace(/^set\s+(de\s+)?\d+\s+(bucati|bucăți|buc\.?)\s+/i, '');
  n = n.split(/,|\s[-–|]\s|\spentru\s|\scu\s/)[0];
  return n.split(/\s+/).slice(0, 5).join(' ').trim() || name.slice(0, 40);
}

export function sentences(text) {
  const spaced = (text || '').replace(/(?<=[a-zăâîșț])\.(?=[A-ZĂÂÎȘȚ])/g, '. ');
  return spaced
    .split(/(?<=[.!?])\s+|\n|•|;/)
    .map((p) => p.replace(/\s+/g, ' ').replace(/\s+:/g, ':').replace(/^[\s.\-–:]+|[\s.\-–:]+$/g, ''))
    .filter(Boolean);
}

// Frază scurtă de pus pe ecran; frazele lungi se taie doar la virgulă, altfel sunt ignorate (null).
export function shorten(s, limit = 60) {
  if (s.length <= limit) return s;
  const head = s.slice(0, limit);
  if (head.includes(',')) {
    const cut = head.slice(0, head.lastIndexOf(',')).replace(/[\s,]+$/, '');
    if (cut.length >= 14) return cut;
  }
  return null;
}

export function benefits(product, limit = 4) {
  const name = (product.name || '').toLowerCase();
  const seen = new Set();
  const scored = [];
  sentences(`${product.description || ''}\n${product.text || ''}`).forEach((s, i) => {
    // Numele produsului repetat în descriere nu e un beneficiu.
    if (name && name.includes(s.toLowerCase().slice(0, 20))) return;
    const short = shorten(s);
    if (!short || short.length < 14 || seen.has(short.toLowerCase())) return;
    seen.add(short.toLowerCase());
    const score = (BENEFIT_WORDS.test(short) ? 2 : 0) + (UNIT.test(short) ? 1 : 0);
    scored.push({ score, i, text: short });
  });
  return scored
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, limit)
    .sort((a, b) => a.i - b.i)
    .map(({ text }) => text[0].toUpperCase() + text.slice(1));
}

export function priceText(product) {
  if (!product.price) return null;
  const n = Number(String(product.price).replace(',', '.'));
  const value = Number.isFinite(n) ? n.toFixed(2).replace('.', ',') : String(product.price);
  const currency = ['RON', 'LEI'].includes((product.currency || 'RON').toUpperCase()) ? 'lei' : product.currency;
  return `Doar ${value} ${currency}`;
}

const rotate = (items, k) => (items.length ? [...items.slice(k % items.length), ...items.slice(0, k % items.length)] : []);

function* cycle(items) {
  if (!items.length) return;
  for (;;) yield* items;
}

export function planAds(product, assets, count) {
  if (!assets.length) throw new Error('Nu avem nicio poză sau clip al produsului');
  const name = product.name ? shortName(product.name) : 'Produsul';
  const found = benefits(product);
  const price = priceText(product);
  return Array.from({ length: count }, (_, v) => planOne(v, name, found, price, assets));
}

function planOne(variant, name, found, price, assets) {
  let [angle, template] = HOOKS[variant % HOOKS.length];
  let hook = template.replace('{name}', name).replace('{benefit}', found[0] || name);
  if (template === '{benefit}' && !found.length) {
    angle = 'produsul în prim-plan';
    hook = `${name}: merită?`;
  }

  const actions = assets.filter((a) => a.kind === 'motion' && a.role === 'action');
  const studio = assets.filter((a) => a.kind === 'motion' && a.role === 'studio');
  const videos = rotate(assets.filter((a) => a.kind === 'video'), variant);
  const scenes = rotate(assets.filter((a) => a.kind === 'image' && !a.packshot), variant);
  const packshots = rotate(assets.filter((a) => a.kind === 'image' && a.packshot), variant);
  // Ghidul desenat e doar plasa de siguranță: cu un clip realist (filmare sau clipul făcut pe GPU), nu-l mai punem
  // lângă el, ca reclama să nu amestece filmare cu desen.
  const lively = cycle([...videos, ...(videos.length ? [] : actions), ...scenes, ...packshots]);
  const cleanFirst = cycle([...studio, ...packshots, ...scenes, ...videos]);
  const motions = cycle(rotate(MOTIONS, variant));
  const videoUses = new Map();

  const shot = (asset, duration, role, caption) => {
    let clipStart = 0;
    if (asset.kind === 'video' || asset.kind === 'motion') {
      const uses = videoUses.get(asset) || 0;
      videoUses.set(asset, uses + 1);
      const span = Math.max(asset.duration - duration, 0);
      clipStart = span > 0 ? (variant * 2 + uses * duration) % span : 0;
    }
    return { asset, duration, role, caption, motion: motions.next().value, clipStart };
  };

  const shots = [shot(lively.next().value, HOOK_S, 'hook', hook)];
  for (const b of rotate(found, variant)) {
    if (b !== hook) shots.push(shot(lively.next().value, BENEFIT_S, 'benefit', b));
  }
  const total = () => shots.reduce((sum, s) => sum + s.duration, 0);
  const tail = price ? [[PRICE_S, 'price', price]] : [];
  tail.push([CTA_S, 'cta', 'Comandă acum']);
  const tailDuration = tail.reduce((sum, [d]) => sum + d, 0);
  while (total() + tailDuration < MIN_TOTAL) shots.push(shot(lively.next().value, DETAIL_S, 'detail', null));
  while (total() + tailDuration > MAX_TOTAL && shots.length > 1) shots.pop();
  for (const [duration, role, caption] of tail) shots.push(shot(cleanFirst.next().value, duration, role, caption));

  const voiceover = [hook, ...found.filter((b) => b !== hook), ...(price ? [price] : []), `Comandă acum ${name.toLowerCase()}!`];
  return { index: variant + 1, angle, hook, shots, voiceover, duration: shots.reduce((s, x) => s + x.duration, 0) };
}
