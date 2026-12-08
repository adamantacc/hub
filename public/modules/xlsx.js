// Minimal .xlsx reader for the browser (no outside library, nothing to install).
// An .xlsx file is a zip of XML files; we unzip the first sheet and its shared text.

async function inflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Returns { path: Uint8Array } for the files we ask for. */
async function unzip(buf, wanted) {
  const v = new DataView(buf);
  const u8 = new Uint8Array(buf);
  // Find the end-of-central-directory record.
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 66000); i--) {
    if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('This file isn’t a valid Excel file');
  const count = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  const out = {};
  const dec = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (v.getUint32(p, true) !== 0x02014b50) break;
    const method = v.getUint16(p + 10, true);
    const size = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true), extraLen = v.getUint16(p + 30, true), commentLen = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const name = dec.decode(u8.subarray(p + 46, p + 46 + nameLen));
    if (wanted(name)) {
      const lNameLen = v.getUint16(local + 26, true), lExtra = v.getUint16(local + 28, true);
      const start = local + 30 + lNameLen + lExtra;
      const data = u8.subarray(start, start + size);
      out[name] = method === 0 ? data : await inflate(data);
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

const colIndex = (ref) => {
  const letters = ref.match(/^[A-Z]+/)[0];
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};

/** Reads the first sheet of an .xlsx file into rows of cell values. */
export async function readXlsx(file) {
  const buf = await file.arrayBuffer();
  const files = await unzip(buf, (n) => n === 'xl/sharedStrings.xml' || /^xl\/worksheets\/sheet\d+\.xml$/.test(n) || n === 'xl/workbook.xml');
  const sheetName = Object.keys(files).filter((n) => n.startsWith('xl/worksheets/')).sort()[0];
  if (!sheetName) throw new Error('No sheet found in this Excel file');
  const dec = new TextDecoder();
  const parse = (bytes) => new DOMParser().parseFromString(dec.decode(bytes), 'application/xml');
  const shared = files['xl/sharedStrings.xml']
    ? [...parse(files['xl/sharedStrings.xml']).getElementsByTagName('si')].map((si) => [...si.getElementsByTagName('t')].map((t) => t.textContent).join(''))
    : [];
  const doc = parse(files[sheetName]);
  const rows = [];
  for (const row of doc.getElementsByTagName('row')) {
    const r = Number(row.getAttribute('r')) - 1;
    const cells = [];
    for (const c of row.getElementsByTagName('c')) {
      const ref = c.getAttribute('r');
      const type = c.getAttribute('t');
      const vEl = c.getElementsByTagName('v')[0];
      let val = null;
      if (type === 's') val = shared[Number(vEl?.textContent)] ?? '';
      else if (type === 'inlineStr') val = [...c.getElementsByTagName('t')].map((t) => t.textContent).join('');
      else if (type === 'str' || type === 'b') val = vEl?.textContent ?? '';
      else if (vEl) val = Number(vEl.textContent);
      cells[ref ? colIndex(ref) : cells.length] = val;
    }
    rows[r] = cells;
  }
  return Array.from(rows, (r) => r || []);
}
