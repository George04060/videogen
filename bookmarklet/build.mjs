// Construiește bookmarklet-ul din src/videogen-capture.js:
//   dist/bookmarklet.txt  – URL-ul javascript: (de pus ca semn de carte)
//   dist/install.html     – pagina cu butonul de tras în bara de semne de carte
//
// „Minificarea” e intenționat simplă și verificabilă: scoatem liniile care sunt doar comentarii și indentarea.
// Nu atingem nimic în interiorul liniilor de cod (string-urile pot conține „//”, ex. în URL-uri).
// Rulare: node bookmarklet/build.mjs

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(join(here, 'src', 'videogen-capture.js'), 'utf8');

const code = source
  .split(/\r?\n/)
  .map((line) => line.trim())
  .filter((line) => line && !line.startsWith('//'))
  .join('\n');

// Verificare de sintaxă: compilăm codul fără să-l rulăm.
new Function(code);

const url = 'javascript:' + encodeURIComponent(code);

const page = `<!DOCTYPE html>
<html lang="ro">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>VideoGen – butonul „Fă reclamă”</title>
<style>
  body { font: 16px/1.55 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; max-width: 680px; margin: 48px auto; padding: 0 20px; color: #1d1d1f; }
  h1 { font-size: 26px; margin-bottom: 4px; }
  .lead { color: #6e6e73; margin-top: 0; }
  .button { display: inline-block; margin: 20px 0; padding: 12px 22px; background: #0a7d32; color: #fff; border-radius: 10px; font-weight: 600; text-decoration: none; cursor: grab; }
  ol li { margin-bottom: 8px; }
  .note { background: #f5f5f7; border-radius: 10px; padding: 12px 16px; font-size: 14px; }
  code { background: #f0f0f0; padding: 1px 5px; border-radius: 4px; }
</style>
</head>
<body>
<h1>Butonul „Fă reclamă”</h1>
<p class="lead">Citește produsul direct din pagina magazinului deschisă în browserul tău.</p>

<a class="button" href="${url}">🎬 Fă reclamă</a>

<h2>Instalare (o singură dată)</h2>
<ol>
  <li>Afișează bara de semne de carte: <code>Ctrl+Shift+B</code> (Chrome, Edge, Firefox).</li>
  <li><strong>Trage butonul verde de mai sus</strong> în bara de semne de carte.</li>
</ol>

<h2>Folosire</h2>
<ol>
  <li>Deschide pagina produsului în magazin (orice magazin).</li>
  <li>Apasă <strong>🎬 Fă reclamă</strong> în bara de semne de carte.</li>
  <li>Verifică în panoul din dreapta numele, prețul și pozele găsite, apoi <strong>Descarcă pentru VideoGen</strong>.</li>
</ol>

<p class="note">Butonul rulează doar în pagina deschisă de tine. Nu trimite nimic nicăieri: datele și pozele
produsului ajung doar în fișierul descărcat, pe calculatorul tău. Funcționează și pe magazinele care blochează
roboții, pentru că pagina e deja deschisă de un om.</p>
</body>
</html>
`;

mkdirSync(join(here, 'dist'), { recursive: true });
writeFileSync(join(here, 'dist', 'bookmarklet.txt'), url + '\n');
writeFileSync(join(here, 'dist', 'install.html'), page);
// Aceeași pagină e servită și de aplicație, la /static/install.html.
writeFileSync(join(here, '..', 'app', 'static', 'install.html'), page);
// Pagina web (GitHub Pages) citește codul și face butonul singură, cu propria adresă în locul lui
// __VIDEOGEN_APP_URL__, ca butonul să trimită produsul direct în pagină.
writeFileSync(join(here, '..', 'web', 'lib', 'bookmarklet.txt'), code);

console.log(`cod: ${code.length} caractere, URL: ${url.length} caractere`);
console.log('scris: dist/bookmarklet.txt, dist/install.html, app/static/install.html');
