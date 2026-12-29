// Montajul în browser: plan → MP4 1080×1920, 30 fps, H.264 (+ AAC când browserul îl suportă).
// Echivalentul lui app/pipeline/render.py, dar fără server: fiecare cadru e desenat pe un <canvas>,
// iar Mediabunny îl codează cu WebCodecs (encoderul video al browserului) și scrie fișierul MP4.
//
// Pixelii produsului nu sunt modificați: pozele reale sunt doar scalate și mutate (mișcare lentă de cameră).
// Textul stă sus, sub bara TikTok/Meta; produsul în centru, deasupra butoanelor aplicațiilor de jos.

import {
  AudioBufferSource, BufferTarget, CanvasSink, CanvasSource, Mp4OutputFormat, Output, QUALITY_HIGH,
  canEncodeAudio, canEncodeVideo,
} from '../vendor/mediabunny.min.js';

export const W = 1080;
export const H = 1920;
export const FPS = 30;
const STILL_SCALE = 1.5;
const SAMPLE_RATE = 48000;
const CAPTION_TOP = 250;
const CAPTION_MAX_W = 920;
const GREEN = '10, 125, 50';

let fontReady = null;

// Fontul e inclus în proiect (Montserrat, licență OFL), ca diacriticele să arate la fel peste tot.
export function loadFont(url) {
  fontReady ??= new FontFace('Montserrat', `url(${url})`, { weight: '100 900' }).load().then((f) => document.fonts.add(f));
  return fontReady;
}

export async function checkSupport() {
  const [video, audio] = await Promise.all([
    canEncodeVideo('avc', { width: W, height: H, frameRate: FPS }),
    canEncodeAudio('aac', { numberOfChannels: 2, sampleRate: SAMPLE_RATE }),
  ]);
  return { video, audio };
}

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

let encoderMode = null;

// Pe unele calculatoare encoderul hardware raportează suport, dar pică la primul cadru („Encoding error”).
// Facem o dată o probă de 2 cadre cu setarea implicită; dacă pică, folosim encoderul software (merge peste tot,
// doar mai lent).
async function chooseEncoderMode() {
  encoderMode ??= (async () => {
    const test = canvas(W, H);
    test.getContext('2d').fillRect(0, 0, W, H);
    const output = new Output({ format: new Mp4OutputFormat(), target: new BufferTarget() });
    const source = new CanvasSource(test, { codec: 'avc', quality: QUALITY_HIGH });
    output.addVideoTrack(source);
    try {
      await output.start();
      await source.add(0, 1 / FPS);
      await source.add(1 / FPS, 1 / FPS);
      await output.finalize();
      return 'no-preference';
    } catch {
      return 'prefer-software';
    }
  })();
  return encoderMode;
}

// Desenează sursa acoperind tot dreptunghiul (decupează ce iese în afară), ca object-fit: cover.
function drawCover(ctx, source, x, y, w, h) {
  const scale = Math.max(w / source.width, h / source.height);
  const sw = w / scale;
  const sh = h / scale;
  ctx.drawImage(source, (source.width - sw) / 2, (source.height - sh) / 2, sw, sh, x, y, w, h);
}

// ---------- compoziția unei poze (9:16) ----------

function composeStill(asset) {
  const w2 = Math.round(W * STILL_SCALE);
  const h2 = Math.round(H * STILL_SCALE);
  const out = canvas(w2, h2);
  const ctx = out.getContext('2d');
  const img = asset.bitmap;

  if (img.width / img.height <= 0.65) {
    // Poză deja verticală: pe tot ecranul.
    drawCover(ctx, img, 0, 0, w2, h2);
    return out;
  }

  if (asset.packshot) {
    ctx.fillStyle = '#f4f4f2';
    ctx.fillRect(0, 0, w2, h2);
  } else {
    // Fundal: aceeași poză, mărită, estompată și întunecată. Desenăm puțin peste margini, ca blur-ul să nu lase
    // margini transparente.
    const pad = 120;
    ctx.filter = 'blur(45px)';
    drawCover(ctx, img, -pad, -pad, w2 + 2 * pad, h2 + 2 * pad);
    ctx.filter = 'none';
    ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
    ctx.fillRect(0, 0, w2, h2);
  }

  const scale = Math.min((w2 * 0.94) / img.width, (h2 * 0.52) / img.height, 1.5);
  const pw = Math.round(img.width * scale);
  const ph = Math.round(img.height * scale);
  const x = Math.round((w2 - pw) / 2);
  const y = Math.round(h2 * 0.57 - ph / 2);

  if (asset.packshot) {
    ctx.drawImage(img, x, y, pw, ph);
  } else {
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
    ctx.shadowBlur = 56;
    ctx.shadowOffsetY = 18;
    ctx.beginPath();
    ctx.roundRect(x, y, pw, ph, 36);
    ctx.fillStyle = '#000';
    ctx.fill();
    ctx.restore();
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, pw, ph, 36);
    ctx.clip();
    ctx.drawImage(img, x, y, pw, ph);
    ctx.restore();
  }
  return out;
}

// ---------- text ----------

function wrap(ctx, text, maxWidth) {
  const lines = [];
  // doar la spații obișnuite: spațiul fix (U+00A0) ține cifra lângă unitate („75 cm”)
  for (const word of text.split(/[ \t\n]+/)) {
    const candidate = lines.length ? `${lines[lines.length - 1]} ${word}` : word;
    if (lines.length && ctx.measureText(candidate).width <= maxWidth) lines[lines.length - 1] = candidate;
    else lines.push(word);
  }
  return lines;
}

const CAPTION_STYLES = {
  hook: { size: 82, weight: 800, color: '#111', box: 'rgba(255, 255, 255, 0.96)' },
  price: { size: 96, weight: 900, color: '#fff', box: `rgba(${GREEN}, 0.94)` },
  cta: { size: 84, weight: 800, color: '#fff', box: `rgba(${GREEN}, 0.96)` },
  benefit: { size: 64, weight: 700, color: '#fff', box: 'rgba(17, 17, 17, 0.84)' },
};

// Peste filmare (montajul din clipuri): text alb cu contur negru gros, fără cutie, pe mijlocul ecranului, ca
// textele puse direct în TikTok. Cutiile albe/negre de sus rămân pentru reclamele din poze.
const TIKTOK_Y = 0.6 * H;

function tiktokCaption(text, role) {
  const out = canvas(W, H);
  const ctx = out.getContext('2d');
  let size = role === 'hook' ? 92 : 80;
  ctx.font = `900 ${size}px Montserrat`;
  let lines = wrap(ctx, text, CAPTION_MAX_W - 40);
  while (lines.length > 3 && size > 44) {
    size -= 6;
    ctx.font = `900 ${size}px Montserrat`;
    lines = wrap(ctx, text, CAPTION_MAX_W - 40);
  }
  const lineH = Math.round(size * 1.14);
  const y0 = Math.round(TIKTOK_Y - (lineH * lines.length) / 2);
  ctx.textBaseline = 'top';
  ctx.textAlign = 'center';
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.round(size * 0.2);
  ctx.strokeStyle = '#000';
  ctx.fillStyle = '#fff';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
  ctx.shadowBlur = 18;
  lines.forEach((line, i) => ctx.strokeText(line, W / 2, y0 + i * lineH));
  ctx.shadowColor = 'transparent';
  lines.forEach((line, i) => ctx.fillText(line, W / 2, y0 + i * lineH));
  out.centerY = TIKTOK_Y;
  return out;
}

function captionCanvas(text, role, look = 'card') {
  if (look === 'tiktok' && (role === 'hook' || role === 'benefit')) return tiktokCaption(text, role);
  const out = canvas(W, H);
  const ctx = out.getContext('2d');
  const style = CAPTION_STYLES[role] || CAPTION_STYLES.benefit;
  let size = style.size;
  ctx.font = `${style.weight} ${size}px Montserrat`;
  let lines = wrap(ctx, text, CAPTION_MAX_W - 80);
  // Micșorăm fontul până încape în maximum 3 rânduri.
  while (lines.length > 3 && size > 40) {
    size -= 6;
    ctx.font = `${style.weight} ${size}px Montserrat`;
    lines = wrap(ctx, text, CAPTION_MAX_W - 80);
  }
  const lineH = Math.round(size * 1.2);
  const textW = Math.max(...lines.map((l) => ctx.measureText(l).width));
  const boxW = Math.round(textW) + 80;
  const boxH = lineH * lines.length + 56;
  const x0 = Math.round((W - boxW) / 2);
  const y0 = role === 'hook' || role === 'benefit' ? CAPTION_TOP
    : look === 'tiktok' ? Math.round(TIKTOK_Y - boxH / 2) : Math.round(H * 0.16);
  ctx.fillStyle = style.box;
  ctx.beginPath();
  ctx.roundRect(x0, y0, boxW, boxH, 28);
  ctx.fill();
  ctx.fillStyle = style.color;
  ctx.textBaseline = 'top';
  ctx.textAlign = 'center';
  lines.forEach((line, i) => ctx.fillText(line, W / 2, y0 + 28 + i * lineH + size * 0.04));
  out.centerY = y0 + boxH / 2;
  return out;
}

// ---------- mișcarea de cameră (ca zoompan din FFmpeg) ----------

function cameraWindow(motion, progress, w2, h2) {
  let zoom = 1 + 0.12 * progress;
  let x = null;
  if (motion === 'zoom_out') zoom = 1.12 - 0.12 * progress;
  if (motion === 'pan_right' || motion === 'pan_left') {
    zoom = 1.1;
    const travel = w2 - w2 / zoom;
    x = motion === 'pan_right' ? travel * progress : travel * (1 - progress);
  }
  const sw = w2 / zoom;
  const sh = h2 / zoom;
  return { sx: x ?? (w2 - sw) / 2, sy: (h2 - sh) / 2, sw, sh };
}

// ---------- reclama completă ----------

/**
 * Randează un plan (din storyboard.js) într-un MP4.
 * onProgress(fracțiune 0..1) e apelat pe parcurs. voice = AudioBuffer opțional (vocea); fără el, pistă goală.
 */
export async function renderAd(plan, { audioSupported, voice = null, onProgress = () => {} } = {}) {
  const frame = canvas(W, H);
  const ctx = frame.getContext('2d');
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
  const videoSource = new CanvasSource(frame, {
    codec: 'avc',
    quality: QUALITY_HIGH,
    hardwareAcceleration: await chooseEncoderMode(),
  });
  output.addVideoTrack(videoSource, { frameRate: FPS });
  let audioSource = null;
  if (audioSupported) {
    audioSource = new AudioBufferSource({ codec: 'aac', quality: QUALITY_HIGH });
    output.addAudioTrack(audioSource);
  }
  await output.start();

  const totalFrames = plan.shots.reduce((n, s) => n + Math.round(s.duration * FPS), 0);
  let done = 0;
  let thumbnail = null;

  for (const shot of plan.shots) {
    const frames = Math.round(shot.duration * FPS);
    const caption = shot.caption ? captionCanvas(shot.caption, shot.role, shot.style) : null;

    const drawCaption = (i) => {
      if (!caption) return;
      const t = i / FPS;
      if (shot.style === 'tiktok') {
        // apare din prima clipă, cu un mic „pop” (de la 85% la 100% în 0,15 s), ca textele din TikTok
        const k = Math.min(t / 0.15, 1);
        const zoom = 0.85 + 0.15 * (1 - (1 - k) ** 3);
        ctx.save();
        ctx.globalAlpha = Math.min(t / 0.08, 1);
        ctx.translate(W / 2, caption.centerY);
        ctx.scale(zoom, zoom);
        ctx.translate(-W / 2, -caption.centerY);
        ctx.drawImage(caption, 0, 0);
        ctx.restore();
        return;
      }
      ctx.globalAlpha = Math.min(Math.max((t - 0.15) / 0.35, 0), 1);
      ctx.drawImage(caption, 0, 0);
      ctx.globalAlpha = 1;
    };

    const emit = async (i) => {
      drawCaption(i);
      await videoSource.add(done / FPS, 1 / FPS, i === 0 ? { keyFrame: true } : undefined);
      if (done === Math.round(1.5 * FPS)) thumbnail = await new Promise((r) => frame.toBlob(r, 'image/jpeg', 0.85));
      done += 1;
      if (done % 15 === 0) onProgress(done / totalFrames);
    };

    if (shot.asset.kind === 'image') {
      const still = composeStill(shot.asset);
      for (let i = 0; i < frames; i++) {
        const { sx, sy, sw, sh } = cameraWindow(shot.motion, i / frames, still.width, still.height);
        ctx.drawImage(still, sx, sy, sw, sh, 0, 0, W, H);
        await emit(i);
      }
    } else if (shot.asset.kind === 'motion') {
      // Animația ghid (lib/motion.js), desenată direct la rezoluția reclamei; dacă scena e mai scurtă, se reia.
      const scene = shot.asset.scene(W, H);
      for (let i = 0; i < frames; i++) {
        scene.draw(ctx, (shot.clipStart + i / FPS) % scene.duration);
        await emit(i);
      }
    } else {
      // Clip: cadrele decodate direct la 1080×1920, decupate din centru; dacă clipul e mai scurt, se reia.
      const { track, start, duration } = shot.asset;
      const sink = new CanvasSink(track, { width: W, height: H, fit: 'cover', poolSize: 2 });
      const timestamps = Array.from({ length: frames }, (_, i) => start + ((shot.clipStart + i / FPS) % duration));
      let i = 0;
      for await (const result of sink.canvasesAtTimestamps(timestamps)) {
        if (result) ctx.drawImage(result.canvas, 0, 0, W, H);
        await emit(i++);
      }
    }
  }

  if (audioSource) {
    const seconds = totalFrames / FPS;
    const buffer = voice ?? new AudioBuffer({ length: Math.ceil(seconds * SAMPLE_RATE), numberOfChannels: 2, sampleRate: SAMPLE_RATE });
    await audioSource.add(buffer);
  }

  await output.finalize();
  onProgress(1);
  return {
    video: new Blob([output.target.buffer], { type: 'video/mp4' }),
    thumbnail,
  };
}

// ---------- pachetul pentru modelul video (pasul 3) ----------

export const GUIDE = { width: 720, height: 1280, fps: 16, frames: 81 };

/**
 * Randează animația ghid a unei scene la formatul cerut de Wan 2.2 (720×1280, 81 de cadre la 16 fps):
 * ghidul, masca produsului (alb = produs) și primul cadru din fiecare, ca PNG.
 */
export async function renderGuide(asset, { onProgress = () => {} } = {}) {
  const { width, height, fps, frames } = GUIDE;
  const scene = asset.scene(width, height);
  const frame = canvas(width, height);
  const mask = canvas(width, height);
  const ctx = frame.getContext('2d');
  const mctx = mask.getContext('2d');
  const mode = await chooseEncoderMode();

  const track = (source) => {
    const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
    const video = new CanvasSource(source, { codec: 'avc', quality: QUALITY_HIGH, hardwareAcceleration: mode });
    output.addVideoTrack(video, { frameRate: fps });
    return { output, video };
  };
  const guide = track(frame);
  const maskOut = track(mask);
  await Promise.all([guide.output.start(), maskOut.output.start()]);

  let first = null;
  for (let i = 0; i < frames; i++) {
    scene.draw(ctx, i / fps, mctx);
    const key = i === 0 ? { keyFrame: true } : undefined;
    await guide.video.add(i / fps, 1 / fps, key);
    await maskOut.video.add(i / fps, 1 / fps, key);
    if (i === 0) {
      first = await Promise.all([
        new Promise((r) => frame.toBlob(r, 'image/png')),
        new Promise((r) => mask.toBlob(r, 'image/png')),
      ]);
    }
    if (i % 8 === 0) onProgress(i / frames);
  }
  await Promise.all([guide.output.finalize(), maskOut.output.finalize()]);
  onProgress(1);
  return {
    guide: new Blob([guide.output.target.buffer], { type: 'video/mp4' }),
    mask: new Blob([maskOut.output.target.buffer], { type: 'video/mp4' }),
    firstFrame: first[0],
    firstMask: first[1],
  };
}
