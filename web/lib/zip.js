// Arhivă ZIP minimală, fără compresie (metoda „store”): suficientă pentru câteva fișiere deja comprimate
// (MP4, PNG) și ușor de verificat. Formatul: pentru fiecare fișier un antet local + conținutul, apoi „directorul
// central” (lista fișierelor) și înregistrarea de final (EOCD). Toate numerele sunt little-endian.

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// Data și ora în formatul MS-DOS folosit de ZIP.
function dosDateTime(d) {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { time, date };
}

/** files: [{ name, data: Blob | string }] → Blob (application/zip) */
export async function makeZip(files) {
  const encoder = new TextEncoder();
  const { time, date } = dosDateTime(new Date());
  const parts = [];
  const central = [];
  let offset = 0;

  for (const file of files) {
    const name = encoder.encode(file.name);
    const data = typeof file.data === 'string' ? encoder.encode(file.data) : new Uint8Array(await file.data.arrayBuffer());
    const crc = crc32(data);

    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); // semnătura antetului local
    local.setUint16(4, 20, true); // versiunea necesară (2.0)
    local.setUint16(6, 0x0800, true); // numele sunt în UTF-8
    local.setUint16(8, 0, true); // metoda: store
    local.setUint16(10, time, true);
    local.setUint16(12, date, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true); // mărimea comprimată
    local.setUint32(22, data.length, true); // mărimea reală
    local.setUint16(26, name.length, true);
    local.setUint16(28, 0, true); // câmp extra
    parts.push(local, name, data);

    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014b50, true); // semnătura directorului central
    entry.setUint16(4, 20, true); // creat cu versiunea
    entry.setUint16(6, 20, true); // versiunea necesară
    entry.setUint16(8, 0x0800, true);
    entry.setUint16(10, 0, true);
    entry.setUint16(12, time, true);
    entry.setUint16(14, date, true);
    entry.setUint32(16, crc, true);
    entry.setUint32(20, data.length, true);
    entry.setUint32(24, data.length, true);
    entry.setUint16(28, name.length, true);
    // 30–41: extra, comentariu, disc, atribute: zero
    entry.setUint32(42, offset, true); // unde începe antetul local
    central.push(entry, name);

    offset += 30 + name.length + data.length;
  }

  const centralSize = central.reduce((s, p) => s + p.byteLength, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); // semnătura EOCD
  end.setUint16(8, files.length, true); // intrări pe acest disc
  end.setUint16(10, files.length, true); // intrări în total
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true); // unde începe directorul central
  return new Blob([...parts, ...central, end], { type: 'application/zip' });
}
