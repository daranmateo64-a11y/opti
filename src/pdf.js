// Generador de PDF mínimo (A4, Helvetica, rectángulos, texto e imagen JPEG).
// No usa librerías externas para que funcione sin conexión.

// Caracteres fuera de Latin-1 que existen en la codificación WinAnsi.
const WIN = { 0x2013: 0x96, 0x2014: 0x97, 0x2026: 0x85, 0x2022: 0x95, 0x201c: 0x93, 0x201d: 0x94, 0x2018: 0x91, 0x2019: 0x92, 0x20ac: 0x80 };

function encodeText(str) {
  let out = '';
  for (const ch of String(str)) {
    let c = ch.codePointAt(0);
    if (WIN[c]) c = WIN[c];
    else if (c > 255 || (c >= 127 && c < 160) || c < 32) c = 63; // '?'
    const s = String.fromCharCode(c);
    out += s === '(' || s === ')' || s === '\\' ? `\\${s}` : s;
  }
  return out;
}

// Anchos aproximados de Helvetica (en milésimas del tamaño de letra).
function charWidth(ch) {
  if (' '.includes(ch)) return 278;
  if ('il.,:;|!\'"'.includes(ch)) return 260;
  if ('fjtrI()[]-'.includes(ch)) return 333;
  if ('mwMW'.includes(ch)) return 860;
  if (ch >= '0' && ch <= '9') return 556;
  if (ch >= 'A' && ch <= 'Z') return 680;
  return 540;
}

export function textWidth(str, size, bold = false) {
  let w = 0;
  for (const ch of String(str)) w += charWidth(ch);
  return (w / 1000) * size * (bold ? 1.06 : 1);
}

const n = (v) => (Math.round(v * 100) / 100).toString();

function rgb(hex) {
  const h = hex.replace('#', '');
  return [0, 2, 4].map((i) => n(parseInt(h.slice(i, i + 2), 16) / 255)).join(' ');
}

function jpegSize(bytes) {
  let i = 2;
  while (i < bytes.length) {
    if (bytes[i] !== 0xff) return null;
    const marker = bytes[i + 1];
    const len = (bytes[i + 2] << 8) | bytes[i + 3];
    if (marker >= 0xc0 && marker <= 0xc3) {
      return { h: (bytes[i + 5] << 8) | bytes[i + 6], w: (bytes[i + 7] << 8) | bytes[i + 8] };
    }
    i += 2 + len;
  }
  return null;
}

function bytesToBinary(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return s;
}

export class PdfDoc {
  constructor() {
    this.W = 595.28;
    this.H = 841.89;
    this.pages = [];
    this.images = [];
    this.ops = null;
  }

  addPage() {
    this.ops = [];
    this.pages.push(this.ops);
  }

  /** Coordenadas desde arriba a la izquierda, en puntos. */
  rect(x, y, w, h, { fill, stroke, lw = 0.6, dash } = {}) {
    const paint = fill && stroke ? 'B' : fill ? 'f' : 'S';
    this.ops.push(
      `q ${n(lw)} w ${dash ? '[3 2] 0 d ' : ''}${fill ? `${rgb(fill)} rg ` : ''}${stroke ? `${rgb(stroke)} RG ` : ''}` +
        `${n(x)} ${n(this.H - y - h)} ${n(w)} ${n(h)} re ${paint} Q`,
    );
  }

  poly(points, { fill, stroke, lw = 0.6 } = {}) {
    const paint = fill && stroke ? 'B' : fill ? 'f' : 'S';
    const path = points.map(([x, y], i) => `${n(x)} ${n(this.H - y)} ${i ? 'l' : 'm'}`).join(' ');
    this.ops.push(`q ${n(lw)} w ${fill ? `${rgb(fill)} rg ` : ''}${stroke ? `${rgb(stroke)} RG ` : ''}${path} h ${paint} Q`);
  }

  line(x1, y1, x2, y2, { stroke = '#000000', lw = 0.6 } = {}) {
    this.ops.push(`q ${n(lw)} w ${rgb(stroke)} RG ${n(x1)} ${n(this.H - y1)} m ${n(x2)} ${n(this.H - y2)} l S Q`);
  }

  /** y es la línea base del texto. */
  text(x, y, str, { size = 10, bold = false, color = '#000000', align = 'left' } = {}) {
    const w = textWidth(str, size, bold);
    const left = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x;
    this.ops.push(`BT /${bold ? 'F2' : 'F1'} ${n(size)} Tf ${rgb(color)} rg ${n(left)} ${n(this.H - y)} Td (${encodeText(str)}) Tj ET`);
  }

  /** Agrega una imagen JPEG; devuelve su nombre o null si no se pudo leer. */
  addJpeg(bytes) {
    const size = jpegSize(bytes);
    if (!size) return null;
    const name = `Im${this.images.length + 1}`;
    this.images.push({ name, bytes, ...size });
    return name;
  }

  image(name, x, y, w, h) {
    this.ops.push(`q ${n(w)} 0 0 ${n(h)} ${n(x)} ${n(this.H - y - h)} cm /${name} Do Q`);
  }

  output() {
    const objs = [];
    const add = (body) => objs.push(body) && objs.length;
    const catalog = add(null);
    const pagesObj = add(null);
    const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    const f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    const imgRefs = this.images.map((im) => {
      const data = bytesToBinary(im.bytes);
      return `/${im.name} ${add(`<< /Type /XObject /Subtype /Image /Width ${im.w} /Height ${im.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${data.length} >>\nstream\n${data}\nendstream`)} 0 R`;
    });
    const resources = `<< /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> /XObject << ${imgRefs.join(' ')} >> >>`;
    const kids = this.pages.map((ops) => {
      const content = ops.join('\n');
      const c = add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
      return add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${n(this.W)} ${n(this.H)}] /Resources ${resources} /Contents ${c} 0 R >>`);
    });
    objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
    objs[pagesObj - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;

    let out = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
    const offsets = [];
    objs.forEach((body, i) => {
      offsets.push(out.length);
      out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    });
    const xref = out.length;
    out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
    for (const off of offsets) out += `${String(off).padStart(10, '0')} 00000 n \n`;
    out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF`;

    const bytes = new Uint8Array(out.length);
    for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 0xff;
    return bytes;
  }
}

const C = {
  ink: '#1a1a1a',
  muted: '#666666',
  orange: '#e2700f',
  sheet: '#e9eef1',
  sheetStroke: '#555555',
  piece: '#2563eb',
  pieceStroke: '#1e3a8a',
  remnant: '#bbf7d0',
  remnantStroke: '#15803d',
  remnantText: '#14532d',
  waste: '#fecaca',
  wasteStroke: '#dc2626',
  wasteText: '#991b1b',
  cut: '#f59e0b',
  cutDot: '#fbbf24',
  line: '#cccccc',
};

function fitText(str, maxW, size, bold) {
  let s = String(str);
  if (textWidth(s, size, bold) <= maxW) return s;
  while (s.length > 1 && textWidth(`${s}…`, size, bold) > maxW) s = s.slice(0, -1);
  return `${s}…`;
}

/**
 * Arma el PDF del plan de corte.
 * plan: { title, subtitle, info: [[k, v]], summary: [[k, v]], columns: [{label, width}], rows: [[...]],
 *         sheets: [{ title, meta, oneD, width, height, placements: [{x,y,w,h,label,angle}], remnants: [{x,y,w,h,label}] }],
 *         warning, logo: Uint8Array | null }
 */
export function planPdf(plan) {
  const doc = new PdfDoc();
  const M = 40;
  const right = doc.W - M;
  const contentW = right - M;
  const bottom = doc.H - 50;
  const logo = plan.logo ? doc.addJpeg(plan.logo) : null;
  let y = 0;

  const header = (first) => {
    doc.addPage();
    const h = first ? 70 : 36;
    doc.rect(0, 0, doc.W, h, { fill: '#000000' });
    doc.rect(0, h, doc.W, 2.5, { fill: C.orange });
    let x = M;
    if (logo) {
      const lh = h - 16;
      const lw = lh * (380 / 285);
      doc.image(logo, M - 6, 8, lw, lh);
      x = M - 6 + lw + 8;
    }
    doc.text(x, first ? 38 : 24, 'OPTIMIZÁ', { size: first ? 22 : 13, bold: true, color: '#ffffff' });
    if (first) doc.text(x, 54, 'SISTEMA DE OPTIMIZACIÓN DE CORTES', { size: 7.5, color: '#bbbbbb' });
    doc.text(right, first ? 38 : 24, plan.title, { size: first ? 13 : 9, bold: true, color: C.orange, align: 'right' });
    if (first && plan.subtitle) doc.text(right, 54, plan.subtitle, { size: 8.5, color: '#bbbbbb', align: 'right' });
    y = h + 22;
  };

  const ensure = (needed) => {
    if (y + needed > bottom) header(false);
  };

  header(true);

  // Datos del pedido.
  for (const [k, v] of plan.info) {
    doc.text(M, y, `${k}:`, { size: 10, bold: true, color: C.ink });
    doc.text(M + 80, y, fitText(v, contentW - 80, 10), { size: 10, color: C.ink });
    y += 15;
  }
  y += 6;

  // Resumen en recuadros.
  const boxes = plan.summary;
  const bw = (contentW - (boxes.length - 1) * 8) / boxes.length;
  boxes.forEach(([k, v], i) => {
    const x = M + i * (bw + 8);
    doc.rect(x, y, bw, 40, { stroke: C.line, lw: 0.8 });
    doc.text(x + 8, y + 17, fitText(v, bw - 16, 11.5, true), { size: 11.5, bold: true, color: C.ink });
    doc.text(x + 8, y + 31, fitText(k, bw - 16, 7.5), { size: 7.5, color: C.muted });
  });
  y += 56;

  if (plan.warning) {
    doc.text(M, y, fitText(plan.warning, contentW, 9.5, true), { size: 9.5, bold: true, color: C.wasteStroke });
    y += 16;
  }

  // Lista de piezas.
  doc.text(M, y, 'Piezas', { size: 12, bold: true, color: C.ink });
  y += 8;
  const totalW = plan.columns.reduce((a, c) => a + c.width, 0);
  const cols = plan.columns.map((c) => ({ ...c, w: (c.width / totalW) * contentW }));
  const row = (cells, bold) => {
    ensure(18);
    let x = M;
    cells.forEach((cell, i) => {
      doc.text(x + 3, y + 12, fitText(cell ?? '', cols[i].w - 6, 9, bold), { size: 9, bold, color: bold ? C.muted : C.ink });
      x += cols[i].w;
    });
    y += 17;
    doc.line(M, y, right, y, { stroke: C.line, lw: 0.5 });
  };
  row(cols.map((c) => c.label), true);
  for (const r of plan.rows) row(r, false);
  y += 16;

  // Leyenda.
  ensure(30);
  let lx = M;
  for (const [label, fill, stroke] of [['Pieza', C.piece, C.pieceStroke], ['Sobrante (vuelve al stock)', C.remnant, C.remnantStroke], ['Desperdicio', C.waste, C.wasteStroke]]) {
    doc.rect(lx, y - 8, 10, 10, { fill, stroke });
    doc.text(lx + 14, y, label, { size: 8.5, color: C.muted });
    lx += 22 + textWidth(label, 8.5);
  }
  y += 18;

  for (const s of plan.sheets) {
    const scale = s.oneD ? contentW / s.width : Math.min(contentW / s.width, 300 / s.height);
    const drawH = s.oneD ? 30 : s.height * scale;
    ensure(drawH + 44);
    doc.text(M, y, fitText(s.title, contentW, 10.5, true), { size: 10.5, bold: true, color: C.ink });
    y += 13;
    doc.text(M, y, fitText(s.meta, contentW, 8.5), { size: 8.5, color: C.muted });
    y += 7;
    const top = y + (s.oneD ? 12 : 0);
    const X = (v) => M + v * scale;
    const Y = (v) => top + (s.oneD ? 0 : v * scale);
    const H = (v) => (s.oneD ? drawH : v * scale);
    // Todo lo que no es pieza ni sobrante es desperdicio.
    doc.rect(M, top, s.width * scale, drawH, { fill: C.waste, stroke: C.sheetStroke, lw: 0.9 });

    const label = (x, yy, w, h, text, color = C.ink, bold = false) => {
      const size = Math.min(9, h / 2.4, (w * 0.92) / Math.max(1, textWidth(text, 1, bold)));
      if (size < 4) return;
      doc.text(x + w / 2, yy + h / 2 + size * 0.35, text, { size, color, bold, align: 'center' });
    };

    for (const r of s.scraps ?? []) {
      doc.rect(X(r.x), Y(r.y), r.w * scale, H(r.h), { stroke: C.wasteStroke });
      label(X(r.x), Y(r.y), r.w * scale, H(r.h), r.label ?? '', C.wasteText);
    }
    for (const r of s.remnants) {
      doc.rect(X(r.x), Y(r.y), r.w * scale, H(r.h), { fill: C.remnant, stroke: C.remnantStroke, lw: 0.8 });
      label(X(r.x), Y(r.y), r.w * scale, H(r.h), r.label, C.remnantText, true);
    }
    for (const p of s.placements) {
      const x = X(p.x);
      const w = p.w * scale;
      const yy = Y(p.y);
      const h = H(p.h);
      if (s.oneD && p.angle && p.angle !== '90/90') {
        const d = Math.min(h * 0.8, w / 4);
        const leftCut = p.angle.startsWith('45');
        const rightCut = p.angle === '45/45';
        doc.poly([[x, yy], [x + w, yy], [x + w - (rightCut ? d : 0), yy + h], [x + (leftCut ? d : 0), yy + h]], { fill: C.piece, stroke: C.pieceStroke, lw: 0.8 });
      } else {
        doc.rect(x, yy, w, h, { fill: C.piece, stroke: C.pieceStroke, lw: 0.8 });
      }
      label(x, yy, w, h, p.label, '#ffffff', true);
    }
    // Cortes numerados en el orden en que se hacen.
    const cuts = s.cuts ?? [];
    for (const c of cuts) doc.line(X(c.x1), Y(c.y1), X(c.x2), s.oneD ? top + drawH : Y(c.y2), { stroke: C.cut, lw: 1.1 });
    cuts.forEach((c, i) => {
      const r = s.oneD ? 5 : 5.5;
      const cx = X(c.x1);
      const cy = s.oneD ? top - r - 1 : Y(c.y1);
      const pts = Array.from({ length: 18 }, (_, k) => [cx + r * Math.cos((k / 18) * Math.PI * 2), cy + r * Math.sin((k / 18) * Math.PI * 2)]);
      doc.poly(pts, { fill: C.cutDot, stroke: '#78350f', lw: 0.5 });
      doc.text(cx, cy + 2.4, String(i + 1), { size: 6.8, bold: true, color: C.ink, align: 'center' });
    });
    y = top + drawH + 14;
    if (s.pieces) {
      ensure(12);
      doc.text(M, y, fitText(`Piezas en esta ${s.oneD ? 'barra' : 'hoja'}: ${s.pieces}`, contentW, 8.5), { size: 8.5, color: C.ink });
      y += 12;
    }
    if (s.steps?.length) {
      ensure(14);
      doc.text(M, y, 'Orden de los cortes', { size: 9, bold: true, color: C.ink });
      y += 11;
      s.steps.forEach((st, i) => {
        ensure(11);
        doc.text(M + 6, y, fitText(`${i + 1}. ${st}`, contentW - 6, 8.5), { size: 8.5, color: C.ink });
        y += 10.5;
      });
    }
    y += 12;
  }

  // Pie de página con número de hoja.
  doc.pages.forEach((ops, i) => {
    doc.ops = ops;
    doc.text(M, doc.H - 22, 'Generado con Optimizá. Verificá las medidas antes de cortar.', { size: 7.5, color: C.muted });
    doc.text(right, doc.H - 22, `Página ${i + 1} de ${doc.pages.length}`, { size: 7.5, color: C.muted, align: 'right' });
  });
  return doc.output();
}
