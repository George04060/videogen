# Butonul „Fă reclamă” (bookmarklet)

Pasul 1 din pipeline ([docs/arhitectura.md](../docs/arhitectura.md) §3 și §8c): citește produsul **din pagina
deschisă de utilizator**, în browserul lui, și descarcă un fișier `videogen-<produs>.json` cu datele și pozele
produsului. Merge și pe magazinele care blochează cererile automate (ex. e-jumbo.ro, 403 Akamai), pentru că
pagina e deja deschisă de un om. Nu trimite nimic nicăieri.

## Instalare și folosire

1. `node bookmarklet/build.mjs`
2. Deschide `bookmarklet/dist/install.html` și trage butonul verde în bara de semne de carte (`Ctrl+Shift+B`).
3. Pe pagina produsului apeși **🎬 Fă reclamă**, verifici panoul și apeși **Descarcă pentru VideoGen**.

## Ce extrage

| Câmp | Surse, în ordine |
|---|---|
| nume, brand, SKU, GTIN, preț, monedă, stoc | JSON-LD `Product` → meta OpenGraph / `product:*` → microdata → `h1` |
| descriere scurtă | JSON-LD → `og:description` → `meta description` |
| text lung (descriere, specificații) | blocurile `*descri*`, `*detal*`, `*specif*`, `*caracteristic*`, `*feature*`, `*benefic*`; altfel textul zonei produsului |
| categorie | JSON-LD `BreadcrumbList` → breadcrumbs din DOM |
| rating, recenzii | JSON-LD `aggregateRating`, `review` |
| poze | JSON-LD `image` → `og:image` / microdata → atribute de zoom (`data-zoom-image` etc.) și linkuri spre imagini din galerie → `srcset` / `src` |

**Filtrarea pozelor:**
- se caută doar în zona produsului: cel mai mic strămoș al titlului care are și o imagine mare;
- se sar „produse similare”, header, footer, logo, iconițe;
- fiecare poză e descărcată și **măsurată**: rămân doar cele cu latura mică ≥ 400 px;
- duplicatele se scot după hash SHA-256 și după fișier (aceeași poză în mai multe mărimi → cea mai mare);
- maximum 15 poze.

Pozele care nu pot fi citite din pagină (alt domeniu fără CORS, 404) rămân ca link în `unreachableImages`.

## Format (`videogen.product/1`)

```json
{
  "schema": "videogen.product/1",
  "capturedAt": "…",
  "page": { "url": "…", "canonical": "…", "title": "…", "lang": "ro" },
  "product": { "name": "…", "brand": "…", "sku": "…", "gtin": null, "price": "14.99", "currency": "RON",
               "availability": "InStock", "description": "…", "breadcrumbs": ["…"],
               "rating": { "value": 4.6, "count": 37 }, "reviews": [{ "text": "…", "rating": 5 }], "text": "…" },
  "images": [{ "url": "…", "source": "json-ld", "width": 1200, "height": 1200, "type": "image/jpeg",
               "bytes": 55856, "sha256": "…", "dataUrl": "data:image/jpeg;base64,…" }],
  "unreachableImages": [{ "url": "…", "source": "gallery-zoom", "error": "HTTP 404" }],
  "diagnostics": { "jsonLdProduct": true, "candidates": 8, "downloaded": 7, "kept": 3 }
}
```

## Test

```
python bookmarklet/tests/test_capture.py [--screenshots DIR]
```

Necesită `node` și `playwright` (Python) cu Chromium. Pagina de test din `tests/fixtures/produs/` e fictivă. Testul
rulează două scenarii, cu JSON-LD și fără (doar OpenGraph + DOM), și verifică:
- datele extrase;
- cele 3 poze corecte, adică fără duplicat, thumbnail-uri, logo sau „produse similare”;
- poza lipsă raportată ca `unreachable`.

## Limite cunoscute

- Galeriile care încarcă pozele doar la click sau scroll (lazy) pot pierde poze care nu sunt încă în DOM.
- Site-urile cu CSP foarte strict pot bloca afișarea miniaturilor în panou. Captura merge, doar previzualizarea nu.
- Pozele de pe CDN-uri fără CORS nu pot fi citite din pagină. Rămân ca link, iar serverul încearcă să le descarce.
- Bookmarklet-urile nu merg în browserele de pe mobil fără pași în plus. Ținta e desktop.
