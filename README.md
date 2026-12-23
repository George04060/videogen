# VideoGen

Reclame video verticale (9:16, 30–50 s), gata de urcat pe Meta și TikTok, făcute din produsul de pe pagina
magazinului și/sau din pozele și clipurile produsului. Fără editare manuală.

**Demo:** https://george04060.github.io/videogen/ (Chrome sau Edge, pe calculator)

## Principiul

Produsul trebuie să arate exact ca în realitate. De aceea **pixelii produsului nu sunt generați de AI**: vin
din pozele și clipurile reale. Sunt doar scalați și mutați, cu mișcare de cameră, texte, preț și CTA. AI-ul
generativ ar avea voie doar în jurul produsului. Detalii, alternative respinse și limite:
[docs/arhitectura.md](docs/arhitectura.md).

## Cum se folosește

1. În pagina demo, tragi butonul **🎬 Fă reclamă** în bara de semne de carte (o singură dată).
2. Pe pagina oricărui produs, din orice magazin, apeși butonul, apoi „Fă reclamă în VideoGen”.
3. Alegi câte reclame vrei și apeși **Generează**. Le vezi și le descarci ca MP4.
4. Cu „Produsul în mișcare” bifat, produsul e decupat din poză și animat (în acțiune și în studio). Primești și
   pachetul pentru modelul video: animația ghid, masca produsului și promptul. Pe acesta îl rulezi în notebook-ul
   din [kaggle/](kaggle/README.md) (GPU gratuit), iar clipul realist rezultat îl încarci înapoi ca „clip”.

Fără buton: încarci direct poze și/sau clipuri cu produsul și completezi numele și prețul.

## Ce e în repo

| Folder | Ce face |
|---|---|
| [web/](web/) | **aplicația demo**, care rulează integral în browser (GitHub Pages). Montaj cu `<canvas>` + WebCodecs ([Mediabunny](https://github.com/Vanilagy/mediabunny)) |
| [bookmarklet/](bookmarklet/) | butonul „Fă reclamă”: citește produsul (date structurate, galerie, descriere) din pagina deschisă în browser |
| [kaggle/](kaggle/) | pașii 3–4 ai mișcării, pe GPU-ul gratuit din Kaggle: ghidul devine video realist (Wan 2.1 VACE 1.3B), apoi produsul real e pus înapoi peste fiecare cadru |
| [app/](app/) | aceeași logică pe server (Python, FastAPI, FFmpeg): drumul spre producție, unde intră GPU-ul pentru voce, LLM și cadre generative |
| [docs/](docs/) | arhitectura, deciziile și limitele; [jurnalul](docs/jurnal.md) cu etapele parcurse |

## De ce rulează în browser

Demo-ul trebuie să coste 0 și să nu depindă de niciun furnizor. GitHub Pages servește doar fișiere statice, iar
munca se face în browserul utilizatorului. Ce pierdem:
- **linkul lipit direct:** browserul nu are voie să citească pagina altui site, de aceea există butonul;
- **modelele mari:** modelul video (Wan 2.2), decuparea cu AI și scenariul scris de LLM rămân pentru varianta
  cu GPU. În browser se face tot ce ține de fidelitatea produsului: decuparea din poza reală și mișcarea, decisă
  de cod ([docs/arhitectura.md](docs/arhitectura.md#8d-mișcarea-ghid-programat-apoi-model-video)).

## Rulare locală și teste

Aplicația din browser: orice server static peste `web/`, de exemplu `python -m http.server -d web 8000`.

```
node bookmarklet/build.mjs                   # construiește butonul (și web/lib/bookmarklet.txt)
python bookmarklet/tests/test_capture.py     # butonul, pe o pagină de magazin de test
python web/tests/test_web.py                 # aplicația din browser, cap-coadă (Edge/Chrome + Playwright)
python -m pytest -q                          # pipeline-ul Python (app/)
```

Varianta server: `uvicorn app.main:app` (necesită `ffmpeg`).

## Licențe

Codul proiectului: MIT. Mediabunny: MPL-2.0 ([web/vendor/](web/vendor/)). Fontul Montserrat: SIL OFL 1.1.
