// Pagina VideoGen: trimite cererea, urmărește progresul jobului și afișează reclamele.
// ID-ul jobului stă în adresa paginii (#job=...), ca un refresh să nu piardă rezultatul.
(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const form = $('form');
  let timer = null;

  // Afișăm câte fișiere au fost alese în fiecare câmp.
  const hints = form.querySelectorAll('.hint[data-for]');
  hints.forEach((hint) => {
    hint.dataset.original = hint.textContent;
    const input = form.elements[hint.dataset.for];
    input.addEventListener('change', () => {
      const n = input.files.length;
      hint.textContent = n ? `${n} ${n === 1 ? 'fișier ales' : 'fișiere alese'}` : hint.dataset.original;
    });
  });

  // Pe ecran e fie formularul, fie progresul; rezultatele apar sub progres când există.
  function show(section) {
    form.hidden = section !== 'form';
    $('progress').hidden = section !== 'progress';
    $('results').hidden = true;
  }

  function showError(el, message) {
    el.textContent = message;
    el.hidden = !message;
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    showError($('form-error'), '');
    const data = new FormData(form);
    if (!data.get('url') && !form.elements.photos.files.length && !form.elements.videos.files.length
        && !form.elements.product_file.files.length) {
      showError($('form-error'), 'Pune linkul produsului sau încarcă poze / clipuri.');
      return;
    }
    $('submit').disabled = true;
    $('submit').textContent = 'Se încarcă…';
    try {
      const response = await fetch('/api/jobs', { method: 'POST', body: data });
      const body = await response.json();
      if (!response.ok) throw new Error(body.detail || 'Cererea a eșuat');
      location.hash = `job=${body.id}`;
      watch(body.id);
    } catch (e) {
      showError($('form-error'), e.message);
    } finally {
      $('submit').disabled = false;
      $('submit').textContent = 'Generează reclamele';
    }
  });

  $('again').addEventListener('click', () => {
    clearTimeout(timer);
    history.replaceState(null, '', location.pathname + location.search);
    form.reset();
    hints.forEach((hint) => { hint.textContent = hint.dataset.original; });
    $('clips').replaceChildren();
    show('form');
  });

  function watch(jobId) {
    clearTimeout(timer);
    show('progress');
    showError($('job-error'), '');
    const tick = async () => {
      let status;
      try {
        const response = await fetch(`/api/jobs/${jobId}`);
        if (!response.ok) throw new Error('Jobul nu mai există');
        status = await response.json();
      } catch (e) {
        showError($('job-error'), e.message);
        $('results').hidden = false;
        return;
      }
      render(jobId, status);
      if (status.state === 'queued' || status.state === 'running') timer = setTimeout(tick, 1500);
    };
    tick();
  }

  function render(jobId, s) {
    $('product-name').textContent = s.product?.name || 'Produs';
    $('progress-pct').textContent = `${s.progress || 0}%`;
    $('bar-fill').style.width = `${s.progress || 0}%`;
    $('step').textContent = s.step || '';
    if (s.state === 'error') {
      showError($('job-error'), s.error || 'Eroare la generare');
      $('results').hidden = false;
    }

    const clips = s.clips || [];
    if (clips.length) $('results').hidden = false;
    const container = $('clips');
    for (const clip of clips) {
      if (container.querySelector(`[data-index="${clip.index}"]`)) continue;
      container.append(clipCard(jobId, clip));
    }
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function clipCard(jobId, clip) {
    const base = `/files/${jobId}/`;
    const card = el('article', 'clip');
    card.dataset.index = clip.index;

    const video = el('video');
    video.src = base + clip.video;
    video.poster = base + clip.thumb;
    video.controls = true;
    video.playsInline = true;
    video.preload = 'none';

    const meta = el('div', 'meta');
    meta.append(
      el('div', 'angle', `Reclama ${clip.index} · ${clip.angle} · ${Math.round(clip.duration)} s`),
      el('div', 'hook', clip.hook),
    );
    const links = el('div', 'links');
    const download = el('a', null, 'Descarcă MP4');
    download.href = `${base}${clip.video}?download=true`;
    const toggle = el('a', null, 'Scenariul');
    toggle.href = '#';
    const script = el('pre', null, (clip.voiceover || []).join('\n'));
    script.hidden = true;
    toggle.addEventListener('click', (e) => {
      e.preventDefault();
      script.hidden = !script.hidden;
    });
    links.append(download, toggle);
    meta.append(links, script);
    card.append(video, meta);
    return card;
  }

  const match = location.hash.match(/job=([A-Za-z0-9]+)/);
  if (match) watch(match[1]);
})();
