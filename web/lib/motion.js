// Pasul 2 al mișcării: „animația ghid”. Produsul decupat din poza reală e mișcat de cod, nu de un model AI:
// forma și culorile lui vin din poză, așa că nu se pot deforma aiurea. Scena din jur e desenată simplu
// (ca randarea gri din care pornește și platforma clientului).
//
// Același ghid servește la două lucruri:
//  1. intră direct în reclame, ca un cadru „în acțiune” sigur (fără AI);
//  2. e intrarea pentru pasul 3: un model video open-source (Wan 2.2, video-to-video) îl face realist, iar masca
//     produsului (cadru cu cadru) spune unde trebuie să rămână produsul neschimbat (pentru verificarea de la pasul 4).
//
// Scenele sunt independente de rezoluție: toate dimensiunile sunt fracțiuni din lățimea/înălțimea cadrului.

const TAU = Math.PI * 2;

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

const clamp = (v, a, b) => Math.min(Math.max(v, a), b);
const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

// Generator pseudo-aleator determinist: același ghid la fiecare rulare.
function random(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

// Desenează produsul culcat (lungimea pe axa x) de-a lungul unei curbe: îl taie în felii înguste și pune fiecare
// felie pe curbă, rotită după tangentă. Așa un obiect flexibil (peria) se îndoaie fără ca pixelii lui să fie
// inventați. pathAt(u) dă { x, y, angle } la distanța u (în pixeli de scenă) de la capătul din stânga.
// Feliile se suprapun cu ~1,5 pixeli de scenă, altfel marginile lor netezite lasă dungi fine prin produs.
// upTo (în pixeli din decupaj) desenează doar primele felii, de la capătul din stânga.
function drawAlongPath(ctx, cut, scale, pathAt, upTo = cut.width) {
  const step = Math.max(1, Math.round(1.5 / scale));
  const overlap = Math.ceil(1.5 / scale);
  const h = cut.height;
  for (let sx = 0; sx < upTo; sx += step) {
    const { x, y, angle } = pathAt((sx + step / 2) * scale);
    const c = Math.cos(angle) * scale;
    const s = Math.sin(angle) * scale;
    const w = Math.min(step + overlap, upTo - sx);
    ctx.setTransform(c, s, -s, c, x, y);
    ctx.drawImage(cut, sx, 0, w, h, -step / 2, -h / 2, w, h);
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

// Jumătate din grosimea produsului culcat, în pixeli din decupaj, la fracțiunea at din lungime (de la stânga).
function handleHalfWidth(cut, at) {
  const fallback = cut.height * 0.12;
  if (typeof cut.getContext !== 'function') return fallback;
  const x = Math.min(cut.width - 1, Math.max(0, Math.round(at * cut.width)));
  const column = cut.getContext('2d').getImageData(x, 0, 1, cut.height).data;
  let count = 0;
  for (let i = 3; i < column.length; i += 4) if (column[i] > 128) count++;
  return count ? count / 2 : fallback;
}

// Masca produsului: alb unde se vede produsul, negru în rest. Gri (MASK_GRIP) = partea de produs pe care o
// apucă mâna: modelul video are voie s-o redeseneze, ca degetele să fie în jurul mânerului, nu sub el.
export const MASK_GRIP = 128;

function silhouette(layer, color) {
  const tmp = canvas(layer.width, layer.height);
  const t = tmp.getContext('2d');
  t.drawImage(layer, 0, 0);
  t.globalCompositeOperation = 'source-in';
  t.fillStyle = color;
  t.fillRect(0, 0, tmp.width, tmp.height);
  return tmp;
}

function paintMask(maskCtx, layer, grip = null) {
  const { width: w, height: h } = maskCtx.canvas;
  maskCtx.fillStyle = '#000';
  maskCtx.fillRect(0, 0, w, h);
  maskCtx.drawImage(silhouette(layer, '#fff'), 0, 0);
  if (!grip) return;
  maskCtx.drawImage(silhouette(grip, `rgb(${MASK_GRIP}, ${MASK_GRIP}, ${MASK_GRIP})`), 0, 0);
}

// O mână schematică ce apucă un mâner: pumn cu patru degete peste mâner, palma în dreapta, degetul mare deasupra,
// antebrațul spre dreapta-sus, afară din cadru. E doar o formă, umbrită cât să dea o hartă de adâncime clară;
// modelul video o face realistă, la fel cum face din schița caloriferului un calorifer. La rulările 2–4 pe Kaggle,
// mâna cerută doar prin text fie a apucat un obiect inventat, fie n-a apărut deloc.
// (x, y) = mijlocul strânsorii, angle = direcția mânerului spre peri, k = pixeli pe centimetru, hw = jumătate din
// grosimea mânerului (cm). În desenul local, mânerul e vertical, cu perii în jos.
function drawHand(c, x, y, angle, k, hw) {
  const r = angle - Math.PI / 2;
  c.save();
  c.setTransform(Math.cos(r) * k, Math.sin(r) * k, -Math.sin(r) * k, Math.cos(r) * k, x, y);
  const skin = (x0, x1) => {
    const g = c.createLinearGradient(x0, 0, x1, 0);
    g.addColorStop(0, '#c4876a');
    g.addColorStop(0.45, '#efc3a4');
    g.addColorStop(1, '#d39a7b');
    return g;
  };
  c.strokeStyle = 'rgba(110, 62, 44, 0.55)';
  c.lineWidth = 0.14;
  c.lineJoin = 'round';

  // antebrațul și încheietura
  const ax = 0.35;
  const ay = -1;
  const n = Math.hypot(ax, ay);
  const px = (-ay / n) * 3.2;
  const py = (ax / n) * 3.2;
  const wx = hw + 4.2;
  const wy = -3.2;
  c.fillStyle = skin(wx - 4, wx + 4);
  c.beginPath();
  c.moveTo(wx - px, wy - py);
  c.lineTo(wx - px + (ax / n) * 60, wy - py + (ay / n) * 60);
  c.lineTo(wx + px + (ax / n) * 60, wy + py + (ay / n) * 60);
  c.lineTo(wx + px, wy + py);
  c.closePath();
  c.fill();

  // dosul palmei, în dreapta mânerului
  c.fillStyle = skin(hw, hw + 7.5);
  c.beginPath();
  c.roundRect(hw - 0.6, -4.6, 7.6, 8.8, 2.9);
  c.fill();
  c.stroke();

  // cele patru degete, peste mâner (îl acoperă), cu vârfurile strânse în stânga
  const fingers = [[-3.3, 2.05], [-1.2, 2.05], [0.9, 1.95], [2.85, 1.7]];
  for (const [fy, fh] of fingers) {
    c.fillStyle = skin(-hw - 1.9, hw + 5.5);
    c.beginPath();
    c.roundRect(-hw - 1.9, fy - fh / 2, hw * 2 + 7.2, fh, fh / 2);
    c.fill();
    c.stroke();
  }

  // degetul mare, peste degetul arătător
  c.strokeStyle = 'rgba(110, 62, 44, 0.55)';
  c.lineCap = 'round';
  c.lineWidth = 2.3;
  c.beginPath();
  c.moveTo(hw + 5.2, -3.4);
  c.quadraticCurveTo(hw + 2.2, -6.3, -hw - 0.6, -4.7);
  c.stroke();
  c.strokeStyle = '#e8b797';
  c.lineWidth = 2.0;
  c.stroke();
  c.restore();
}

// ---------- scena 1: perie lungă printre elementele unui calorifer ----------

// Patru cadre din aceeași cameră, ca o reclamă filmată: problema (praful dintre elemente, fără produs), folosirea
// (peria freacă), rezultatul (praful cade pe parchet) și produsul arătat (scena flexScene). Un singur clip de 5 s
// într-o reclamă de 32 s arăta a slideshow; din patru clipuri diferite, montajul poate tăia scurt, ca pe TikTok.
// shot: 'praf' | 'frecare' | 'rezultat'.
function radiatorScene(cut, W, H, shot = 'frecare') {
  const duration = 81 / 16; // 5 s: lungimea standard a unui clip Wan 2.2 (81 de cadre la 16 fps)
  // Peria e mai scurtă în cadru și caloriferul mai jos decât în prima variantă, ca mâna care ține mânerul să
  // încapă întreagă deasupra (la a doua rulare pe Kaggle, mânerul ieșea din cadru și mâna se vedea pe jumătate).
  const length = 0.6 * H;
  const cm = length / 69; // peria de calorifer are ~69 cm
  const GRIP_AT = 0.075; // mijlocul strânsorii, ca fracțiune din lungime, de la capătul mânerului
  const scale = length / cut.width;
  const handleHalf = handleHalfWidth(cut, GRIP_AT) * scale / cm; // jumătate din grosimea mânerului, în cm
  const thickness = cut.height * scale;

  // Caloriferul e construit în jurul periei: spațiul dintre elemente e mai îngust decât peria, ca marginile ei
  // să intre „în spatele” elementelor și să se vadă că e băgată printre ele.
  const gap = Math.max(thickness / 1.7, 0.02 * W);
  const col = gap * 2.3;
  let n = Math.floor((0.94 * W + gap) / (col + gap));
  if (n % 2) n -= 1;
  n = Math.max(n, 2);
  const radW = n * col + (n - 1) * gap;
  const radX = (W - radW) / 2;
  const radTop = 0.44 * H;
  const radH = length / 1.35;
  const radBottom = radTop + radH;
  const floorY = Math.min(radBottom + 0.035 * H, 0.97 * H);
  const gapX = radX + (n / 2) * col + (n / 2 - 0.5) * gap;

  const columns = (ctx) => {
    for (let i = 0; i < n; i++) {
      const x = radX + i * (col + gap);
      const g = ctx.createLinearGradient(x, 0, x + col, 0);
      g.addColorStop(0, '#c9c7c2');
      g.addColorStop(0.22, '#f4f3f0');
      g.addColorStop(0.5, '#ffffff');
      g.addColorStop(0.8, '#e6e4e0');
      g.addColorStop(1, '#b9b7b2');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.roundRect(x, radTop, col, radH, col * 0.42);
      ctx.fill();
    }
  };

  // Fundalul fix: perete, podea, umbra caloriferului, golurile dintre elemente și elementele.
  const background = canvas(W, H);
  {
    const ctx = background.getContext('2d');
    const wall = ctx.createLinearGradient(0, 0, 0, floorY);
    wall.addColorStop(0, '#ece9e4');
    wall.addColorStop(1, '#d8d3cb');
    ctx.fillStyle = wall;
    ctx.fillRect(0, 0, W, floorY);
    const floor = ctx.createLinearGradient(0, floorY, 0, H);
    floor.addColorStop(0, '#b9a58a');
    floor.addColorStop(1, '#9c8668');
    ctx.fillStyle = floor;
    ctx.fillRect(0, floorY, W, H - floorY);
    ctx.fillStyle = '#f5f3ef';
    ctx.fillRect(0, floorY - 0.012 * H, W, 0.012 * H);

    ctx.save();
    ctx.filter = `blur(${Math.round(0.02 * W)}px)`;
    ctx.fillStyle = 'rgba(60, 50, 40, 0.35)';
    ctx.fillRect(radX + 0.02 * W, radTop + 0.015 * H, radW, radH);
    ctx.restore();

    // Interiorul dintre elemente (umbrit) și legăturile de sus/jos dintre ele.
    const inner = ctx.createLinearGradient(0, radTop, 0, radBottom);
    inner.addColorStop(0, '#8f8b84');
    inner.addColorStop(0.5, '#a5a19a');
    inner.addColorStop(1, '#7f7b74');
    ctx.fillStyle = inner;
    ctx.fillRect(radX + col / 2, radTop + 0.04 * radH, radW - col, 0.92 * radH);
    ctx.fillStyle = '#d6d4cf';
    ctx.fillRect(radX + col / 2, radTop + 0.05 * radH, radW - col, 0.05 * radH);
    ctx.fillRect(radX + col / 2, radBottom - 0.1 * radH, radW - col, 0.05 * radH);
    if (shot === 'praf') {
      // Scame și praf în toate golurile dintre elemente, desenate înaintea elementelor, ca să pară înăuntru.
      const fluff = random(11);
      ctx.save();
      ctx.filter = `blur(${Math.max(1, Math.round(0.004 * W))}px)`;
      for (let i = 0; i < n - 1; i++) {
        const gx = radX + i * (col + gap) + col + gap / 2;
        for (let k = 0; k < 45; k++) {
          const shade = 115 + Math.round(fluff() * 65);
          ctx.fillStyle = `rgba(${shade}, ${shade - 4}, ${shade - 12}, 0.85)`;
          ctx.beginPath();
          ctx.ellipse(gx + (fluff() - 0.5) * gap * 1.4, radTop + (0.06 + fluff() * 0.88) * radH,
            gap * (0.3 + fluff() * 0.5), 0.004 * H * (1 + fluff() * 2), 0, 0, TAU);
          ctx.fill();
        }
      }
      ctx.restore();
    }
    columns(ctx);
  }

  // Elementele, ca „mască de ocluzie”: unde sunt ele, peria nu se vede.
  const occluder = canvas(W, H);
  columns(occluder.getContext('2d'));

  const layer = canvas(W, H);
  const lctx = layer.getContext('2d');
  const handLayer = canvas(W, H);
  const hctx = handLayer.getContext('2d');

  // Mișcarea: peria e deja băgată pe jumătate între elemente și intră până jos (0–0,8 s), apoi freacă în sus și
  // în jos; mânerul se leagănă puțin, iar partea din afară se curbează ca o perie flexibilă. Mâna se vede din
  // primul cadru: din el se face fotografia de pornire a modelului video (rularea a șasea).
  const depthAt = (t) => {
    const enter = 0.8;
    const full = 0.85 * radH;
    const start = full - 0.25 * radH;
    if (t < enter) return start + (full - start) * ease(t / enter);
    return full - 0.16 * radH * (0.5 - 0.5 * Math.cos((TAU * (t - enter)) / 1.15));
  };
  // Cât de tare se curbează partea din afară (unghiul total, în radiani; semnul = spre stânga sau spre dreapta).
  const bendAt = (t) => 0.42 * Math.sin((TAU * t) / 2.3 + 0.6) * clamp(t / 1.2, 0, 1) + 0.1;

  // Partea din afară e un arc de cerc, tangent la verticală acolo unde peria intră printre elemente. Punctele se
  // calculează după lungimea de-a lungul arcului, deci peria își păstrează exact lungimea, oricât s-ar îndoi.
  const SAMPLES = 256;
  const arcX = new Float32Array(SAMPLES + 1);
  const arcY = new Float32Array(SAMPLES + 1);
  function buildArc(free, bend) {
    let x = 0;
    let y = 0;
    const dv = free / SAMPLES;
    for (let i = 0; i <= SAMPLES; i++) {
      arcX[i] = x;
      arcY[i] = y;
      const phi = (bend * (i + 0.5)) / SAMPLES;
      x += Math.sin(phi) * dv;
      y -= Math.cos(phi) * dv;
    }
  }

  // Praful care cade. În cadrul „rezultat” e mai mult, mai mare, și rămâne pe parchet.
  const heavy = shot === 'rezultat';
  const dust = random(7);
  const particles = Array.from({ length: heavy ? 160 : 70 }, (_, k) => ({
    born: heavy ? 0.2 + k * 0.028 : 0.9 + k * 0.055,
    dx: (dust() - 0.5) * gap * 1.6,
    drift: (dust() - 0.5) * 0.04 * W,
    size: (0.6 + dust() * 1.8) * 0.0035 * W * (heavy ? 1.5 : 1),
    shade: 95 + Math.round(dust() * 50),
    rest: dust() * 0.02 * H,
  }));

  // Camera: fereastra din scenă care se vede, ținută înăuntrul scenei desenate (altfel s-ar vedea margini goale).
  const view = (zoom, fx, fy, sx, sy) => {
    const wx = clamp(fx - sx / zoom, 0, W - W / zoom);
    const wy = clamp(fy - sy / zoom, 0, H - H / zoom);
    return { zoom, ox: -wx * zoom, oy: -wy * zoom };
  };
  const cameraAt = (t) => {
    const p = t / duration;
    if (shot === 'praf') return view(2.3 + 0.3 * p, gapX, radTop + 0.4 * radH, W / 2, H / 2);
    if (shot === 'rezultat') return view(2.0 + 0.15 * p, gapX, radBottom, W / 2, 0.6 * H);
    const fy = radTop + 0.1 * H; // se apropie lent de locul unde intră peria
    return view(1 + 0.06 * p, gapX, fy, gapX, fy);
  };

  function draw(ctx, t, maskCtx = null) {
    const depth = depthAt(t);
    const inserted = clamp(depth, 0, length);
    const free = length - inserted;
    const entryY = depth < 0 ? radTop + depth : radTop;
    const bend = bendAt(t);
    buildArc(free, bend);

    // u = 0 la mâner (stânga produsului culcat), u = length la vârful periei. v = distanța de la intrare în sus.
    const pathAt = (u) => {
      if (u >= free) return { x: gapX, y: entryY + (u - free), angle: Math.PI / 2 };
      const f = ((free - u) / free) * SAMPLES;
      const i = Math.min(Math.floor(f), SAMPLES - 1);
      const w = f - i;
      const phi = (bend * f) / SAMPLES;
      return {
        x: gapX + arcX[i] + (arcX[i + 1] - arcX[i]) * w,
        y: entryY + arcY[i] + (arcY[i + 1] - arcY[i]) * w,
        angle: Math.atan2(Math.cos(phi), -Math.sin(phi)),
      };
    };

    const { zoom, ox, oy } = cameraAt(t);
    const camera = (c) => c.setTransform(zoom, 0, 0, zoom, ox, oy);
    const onScreen = (u) => {
      const p = pathAt(u / zoom);
      return { x: p.x * zoom + ox, y: p.y * zoom + oy, angle: p.angle };
    };
    lctx.setTransform(1, 0, 0, 1, 0, 0);
    lctx.clearRect(0, 0, W, H);
    hctx.clearRect(0, 0, W, H);
    if (shot !== 'praf') {
      drawAlongPath(lctx, cut, scale * zoom, onScreen);
      lctx.globalCompositeOperation = 'destination-out';
      camera(lctx);
      lctx.drawImage(occluder, 0, 0);
      lctx.setTransform(1, 0, 0, 1, 0, 0);

      // Mâna ține mânerul: degetele acoperă bucata apucată, deci ea iese și din masca produsului. Ce rămâne în
      // mască e doar produsul care se vede, iar acela e pus înapoi neschimbat la pasul 4.
      const grip = onScreen(GRIP_AT * length * zoom);
      drawHand(hctx, grip.x, grip.y, grip.angle, cm * zoom, handleHalf);
      lctx.drawImage(handLayer, 0, 0);
      lctx.globalCompositeOperation = 'source-over';
    }

    ctx.save();
    camera(ctx);
    ctx.drawImage(background, 0, 0);
    ctx.restore();

    ctx.save();
    ctx.shadowColor = 'rgba(40, 30, 20, 0.35)';
    ctx.shadowBlur = 0.02 * W;
    ctx.shadowOffsetX = 0.012 * W;
    ctx.shadowOffsetY = 0.01 * W;
    ctx.drawImage(layer, 0, 0);
    ctx.drawImage(handLayer, 0, 0);
    ctx.restore();

    // Praful care cade de sub calorifer cât timp se freacă.
    ctx.save();
    camera(ctx);
    for (const p of particles) {
      if (shot === 'praf') break;
      const age = t - p.born;
      if (age < 0 || (!heavy && age > 1.4)) continue;
      const alpha = heavy ? 0.6 : 0.55 * (1 - age / 1.4);
      const y = Math.min(radBottom - 0.04 * radH + 0.12 * H * age * age, floorY + p.rest);
      ctx.fillStyle = `rgba(${p.shade}, ${p.shade - 6}, ${p.shade - 14}, ${alpha})`;
      ctx.beginPath();
      ctx.arc(gapX + p.dx + p.drift * Math.min(age, 1.2), y, p.size, 0, TAU);
      ctx.fill();
    }
    ctx.restore();

    if (maskCtx) paintMask(maskCtx, layer);
  }

  // Camera aceeași în toate cadrele (perete cald, calorifer alb de fontă, parchet deschis, mână de bărbat), ca
  // fotografiile de pornire, făcute separat, să pară din aceeași filmare.
  const ROOM = 'warm white painted plaster wall, light oak parquet, soft window daylight';
  const NEGATIVE_ROOM = 'fence, picket fence, wooden planks, boards, outdoors, garden, overexposed, dark grey wall, gloomy';
  const SHOTS = {
    praf: {
      title: 'Praful dintre elementele caloriferului',
      hook: 'Uite cât praf se ascunde în calorifer',
      inAd: false, // fără produs: în reclamele fără clipuri realiste n-are ce arăta
      prompt: 'Photorealistic vertical close-up video of the narrow gaps between the sections of a white cast-iron '
        + 'column radiator mounted on a warm white painted wall. The gaps are full of thick grey dust, lint and '
        + 'hair. Soft natural daylight from a window, the camera slowly pushes in. Static scene, nobody in frame.',
      negative: `${NEGATIVE_ROOM}, hand, person, brush, clean radiator`,
      photoPrompt: 'macro close-up of the narrow gaps between the sections of a white cast-iron column radiator, '
        + `full of thick grey dust, lint and hair, ${ROOM}`,
    },
    // Scena descrisă precis: lăsat mai liber, modelul a făcut din schița caloriferului un gard de scânduri. Mâna e
    // desenată în ghid; textul doar o confirmă, fără „peri negri” (la a treia rulare, modelul a pus în mână un al
    // doilea cap de perie).
    frecare: {
      title: 'Curățare printre elementele caloriferului',
      prompt: 'Photorealistic vertical video in a bright living room with a light, warm white painted wall. A '
        + 'realistic human hand, with the forearm coming from the top right, firmly grips the wooden handle in its '
        + 'fist, with nothing else in the hand. The hand slides the long, flexible radiator brush up and down in '
        + 'the narrow gap between the sections of a white cast-iron column radiator mounted on the wall, just above '
        + 'a light wooden floor; grey dust falls out from under it. Natural daylight from a window, soft shadows, '
        + 'steady camera slowly pushing in. The brush keeps exactly its shape, length and colors.',
      negative: `${NEGATIVE_ROOM}, second brush, extra brush head, hairbrush, broom, bristles in the hand, object in the hand`,
      // Pentru fotografia primului cadru (modelul de imagini citește doar ~75 de token-uri, deci text scurt).
      photoPrompt: "a man's hand with natural skin gripping the thin wooden handle of a long black radiator brush, "
        + `pushed into the gap between the sections of a white cast-iron column radiator, ${ROOM}`,
    },
    rezultat: {
      title: 'Praful care cade de sub calorifer',
      prompt: 'Photorealistic vertical close-up video of the bottom of a white cast-iron column radiator on a warm '
        + 'white painted wall, just above a light oak parquet floor. The black tip of a long, flexible radiator '
        + 'brush moves up and down in the gap between two sections, and clumps of grey dust fall out from under the '
        + 'radiator and pile up on the floor. Soft natural daylight, steady camera. The brush keeps exactly its '
        + 'shape and colors.',
      negative: `${NEGATIVE_ROOM}, second brush, broom, vacuum cleaner, clean floor`,
      photoPrompt: 'close-up of the bottom of a white cast-iron column radiator above a light oak parquet floor, '
        + 'the black tip of a long radiator brush between two sections, clumps of grey dust falling onto the floor, '
        + 'soft window daylight',
    },
  };
  return { id: `radiator-${shot}`, shot, duration, draw, ...SHOTS[shot] };
}

// ---------- scena 1b: peria arătată în mână, flexibilă ----------

// Mâna ține peria de mâner, în fața peretelui, și o leagănă ușor: peria se îndoaie ca un bici, cu vârful în urma
// mâinii. Ca la calorifer, peria e tăiată în felii puse pe o curbă de lungime constantă, deci pixelii rămân din poză.
function flexScene(cut, W, H) {
  const duration = 81 / 16;
  const length = 0.7 * H;
  const cm = length / 69;
  const GRIP_AT = 0.075;
  const scale = length / cut.width;
  const handleHalf = handleHalfWidth(cut, GRIP_AT) * scale / cm;
  const floorY = 0.93 * H;

  const background = canvas(W, H);
  {
    const ctx = background.getContext('2d');
    const wall = ctx.createLinearGradient(0, 0, W, floorY);
    wall.addColorStop(0, '#f1ede6');
    wall.addColorStop(1, '#d9d2c7');
    ctx.fillStyle = wall;
    ctx.fillRect(0, 0, W, floorY);
    const floor = ctx.createLinearGradient(0, floorY, 0, H);
    floor.addColorStop(0, '#b9a58a');
    floor.addColorStop(1, '#9c8668');
    ctx.fillStyle = floor;
    ctx.fillRect(0, floorY, W, H - floorY);
    ctx.fillStyle = '#f5f3ef';
    ctx.fillRect(0, floorY - 0.012 * H, W, 0.012 * H);
  }
  const layer = canvas(W, H);
  const lctx = layer.getContext('2d');
  const handLayer = canvas(W, H);
  const hctx = handLayer.getContext('2d');

  const SAMPLES = 200;
  const px = new Float32Array(SAMPLES + 1);
  const py = new Float32Array(SAMPLES + 1);
  const pa = new Float32Array(SAMPLES + 1);

  function draw(ctx, t, maskCtx = null) {
    // Mâna se mișcă stânga-dreapta; peria pornește în jos din mână și se curbează tot mai tare spre vârf, cu
    // întârziere față de mână (vârful rămâne în urmă).
    const swing = Math.sin((TAU * t) / 1.7);
    const lag = Math.sin((TAU * t) / 1.7 - 0.9);
    const zoom = 1 + 0.05 * (t / duration);
    const cx = W / 2;
    const cy = 0.45 * H;
    let x = (0.5 + 0.05 * swing) * W;
    let y = 0.1 * H;
    const du = length / SAMPLES;
    for (let i = 0; i <= SAMPLES; i++) {
      const sN = i / SAMPLES;
      const angle = Math.PI / 2 + 0.12 * swing - 1.0 * lag * sN * sN;
      px[i] = x;
      py[i] = y;
      pa[i] = angle;
      x += Math.cos(angle) * du;
      y += Math.sin(angle) * du;
    }
    const onScreen = (u) => {
      const f = clamp((u / zoom / length) * SAMPLES, 0, SAMPLES - 1e-6);
      const i = Math.floor(f);
      const w = f - i;
      const j = Math.min(i + 1, SAMPLES);
      return {
        x: cx + (px[i] + (px[j] - px[i]) * w - cx) * zoom,
        y: cy + (py[i] + (py[j] - py[i]) * w - cy) * zoom,
        angle: pa[i] + (pa[j] - pa[i]) * w,
      };
    };

    lctx.setTransform(1, 0, 0, 1, 0, 0);
    lctx.clearRect(0, 0, W, H);
    drawAlongPath(lctx, cut, scale * zoom, onScreen);
    const grip = onScreen(GRIP_AT * length * zoom);
    hctx.clearRect(0, 0, W, H);
    drawHand(hctx, grip.x, grip.y, grip.angle, cm * zoom, handleHalf);
    lctx.globalCompositeOperation = 'destination-out';
    lctx.drawImage(handLayer, 0, 0);
    lctx.globalCompositeOperation = 'source-over';

    ctx.save();
    ctx.setTransform(zoom, 0, 0, zoom, cx * (1 - zoom), cy * (1 - zoom));
    ctx.drawImage(background, 0, 0);
    ctx.restore();
    ctx.save();
    ctx.shadowColor = 'rgba(40, 30, 20, 0.3)';
    ctx.shadowBlur = 0.025 * W;
    ctx.shadowOffsetX = 0.02 * W;
    ctx.shadowOffsetY = 0.012 * W;
    ctx.drawImage(layer, 0, 0);
    ctx.drawImage(handLayer, 0, 0);
    ctx.restore();

    if (maskCtx) paintMask(maskCtx, layer);
  }

  return {
    id: 'radiator-flexibil',
    shot: 'flexibil',
    title: 'Peria flexibilă, în mână',
    duration,
    draw,
    prompt: "Photorealistic vertical video in a bright living room. A man's hand, with the forearm coming from the "
      + 'top right, holds a long, thin, flexible black radiator brush by its wooden handle in front of a warm white '
      + 'painted wall and gently swings it, so the brush bends and sways like a whip. Natural daylight from a '
      + 'window, soft shadows, steady camera. The brush keeps exactly its shape, length and colors.',
    negative: 'fence, wooden planks, outdoors, garden, overexposed, dark grey wall, gloomy, second brush, broom, '
      + 'hairbrush, object in the hand',
    photoPrompt: "a man's hand holding up a long thin flexible black radiator brush by its wooden handle, the brush "
      + 'hanging down and bending in a curve, warm white painted plaster wall, soft window daylight',
  };
}

// ---------- scena 2: prezentare în studio (orice produs) ----------

function studioScene(cut, W, H) {
  const duration = 81 / 16;
  const scale = Math.min((0.82 * W) / cut.width, (0.46 * H) / cut.height);
  const pw = cut.width * scale;
  const ph = cut.height * scale;
  const cx = W / 2;
  const cy = 0.56 * H;
  const floorY = cy + ph / 2 + 0.03 * H;

  const backdrop = canvas(W, H);
  {
    const ctx = backdrop.getContext('2d');
    const g = ctx.createRadialGradient(W / 2, 0.42 * H, 0.05 * H, W / 2, 0.5 * H, 0.75 * H);
    g.addColorStop(0, '#fbfaf8');
    g.addColorStop(1, '#d9d5ce');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }

  // Reflexia: produsul răsturnat, care se stinge în jos.
  const reflection = canvas(Math.ceil(pw), Math.ceil(ph));
  {
    const ctx = reflection.getContext('2d');
    ctx.translate(0, ph);
    ctx.scale(1, -1);
    ctx.drawImage(cut, 0, 0, pw, ph);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'destination-in';
    const fade = ctx.createLinearGradient(0, 0, 0, ph * 0.5);
    fade.addColorStop(0, 'rgba(0,0,0,0.22)');
    fade.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = fade;
    ctx.fillRect(0, 0, pw, ph);
  }

  const layer = canvas(W, H);
  const lctx = layer.getContext('2d');

  function draw(ctx, t, maskCtx = null) {
    const lift = (0.5 - 0.5 * Math.cos((TAU * t) / duration)) * 0.025 * H;
    const angle = 0.06 * Math.sin((TAU * t) / duration);
    const zoom = 1 + 0.08 * (t / duration);
    const camera = (c) => c.setTransform(zoom, 0, 0, zoom, cx * (1 - zoom), cy * (1 - zoom));

    ctx.save();
    camera(ctx);
    ctx.drawImage(backdrop, 0, 0);
    const shadowW = pw * (0.75 - lift / H);
    const shadow = ctx.createRadialGradient(cx, floorY, 0, cx, floorY, shadowW / 2);
    shadow.addColorStop(0, `rgba(50, 40, 30, ${0.3 - lift / H})`);
    shadow.addColorStop(1, 'rgba(50, 40, 30, 0)');
    ctx.fillStyle = shadow;
    ctx.save();
    ctx.translate(cx, floorY);
    ctx.scale(1, 0.12);
    ctx.translate(-cx, -floorY);
    ctx.beginPath();
    ctx.arc(cx, floorY, shadowW / 2, 0, TAU);
    ctx.fill();
    ctx.restore();
    ctx.translate(cx, floorY + lift);
    ctx.rotate(-angle);
    ctx.drawImage(reflection, -pw / 2, 0, pw, ph);
    ctx.restore();

    lctx.setTransform(1, 0, 0, 1, 0, 0);
    lctx.clearRect(0, 0, W, H);
    camera(lctx);
    lctx.translate(cx, cy - lift);
    lctx.rotate(angle);
    lctx.drawImage(cut, -pw / 2, -ph / 2, pw, ph);
    lctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(layer, 0, 0);

    if (maskCtx) paintMask(maskCtx, layer);
  }

  return {
    id: 'studio',
    shot: 'studio',
    title: 'Prezentare în studio',
    duration,
    draw,
    prompt: 'Photorealistic vertical product video in a minimal photo studio with a soft seamless backdrop. The '
      + 'product floats gently and turns slightly, soft key light, subtle reflection on the floor, slow camera '
      + 'push-in. The product keeps exactly its shape, proportions, colors and details.',
    photoPrompt: 'product photo in a minimal photo studio, soft seamless light grey backdrop, soft key light, '
      + 'subtle reflection on the floor',
  };
}

// ---------- alegerea scenelor ----------

// Unde arătăm produsul „în acțiune”. Aici, reguli simple după nume/descriere și forma produsului; în producție,
// un model care înțelege imaginea (VLM) alege sau descrie scena, iar biblioteca de scene crește pe categorii.
const ACTION_SCENES = [
  {
    test: (text, cut) => /calorifer|radiator|uscător|uscator|tubulatur|canal/i.test(text) && cut.single.width / cut.single.height >= 8,
    from: 'single',
    // problema, folosirea, rezultatul, produsul arătat: în această ordine merg și la modelul video, și în montaj
    shots: [
      (cut, W, H) => radiatorScene(cut, W, H, 'praf'),
      (cut, W, H) => radiatorScene(cut, W, H, 'frecare'),
      (cut, W, H) => radiatorScene(cut, W, H, 'rezultat'),
      flexScene,
    ],
  },
];

/**
 * Materialele „în mișcare” pentru reclame: { kind: 'motion', role: 'action' | 'studio', title, duration, scene(W, H) }.
 * scene(W, H) creează (și ține minte) scena desenată la rezoluția cerută.
 */
export function motionAssets(cut, product) {
  const text = `${product.name || ''} ${product.description || ''}`;
  const asset = (role, make, source) => {
    const cache = new Map();
    const sample = make(cut[source], 64, 112);
    return {
      kind: 'motion',
      role,
      origin: 'motion',
      name: `animație: ${sample.title.toLowerCase()}`,
      title: sample.title,
      prompt: sample.prompt,
      negative: sample.negative || '',
      photoPrompt: sample.photoPrompt || '',
      shot: sample.shot || sample.id,
      hook: sample.hook || null,
      inAd: sample.inAd !== false,
      duration: sample.duration,
      packshot: false,
      scene(W, H) {
        const key = `${W}x${H}`;
        if (!cache.has(key)) cache.set(key, make(cut[source], W, H));
        return cache.get(key);
      },
    };
  };
  const list = [];
  const action = ACTION_SCENES.find((s) => s.test(text, cut));
  if (action) for (const make of action.shots) list.push(asset('action', make, action.from));
  list.push(asset('studio', studioScene, 'whole'));
  return list;
}
