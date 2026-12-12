// Definición de cada material: qué datos tiene el stock, cómo se mide y cómo se corta.

export const MATERIAL_IDS = ['glass', 'aluminum', 'melamine'];

export const MATERIALS = {
  glass: {
    id: 'glass',
    name: 'Vidrio',
    oneD: false,
    unit: 'hoja',
    units: 'hojas',
    item: 'vidrio',
    typeLabel: 'Tipo de vidrio',
    attrs: [{ key: 'type', label: 'Tipo' }],
    dims: [
      { key: 'width', label: 'Ancho' },
      { key: 'height', label: 'Alto' },
    ],
    // Columna de las piezas que decide si se pueden girar.
    turn: { key: 'rotate', label: 'Rotar', rotateWhen: true, default: true },
    defaults: { kerf: 0, trim: 10, minW: 300, minH: 300, reuse: true },
  },
  aluminum: {
    id: 'aluminum',
    name: 'Aluminio',
    oneD: true,
    unit: 'barra',
    units: 'barras',
    item: 'perfil',
    typeLabel: 'Perfil',
    attrs: [
      { key: 'type', label: 'Línea / tipo' },
      { key: 'color', label: 'Color' },
    ],
    dims: [{ key: 'length', label: 'Largo' }],
    defaults: { kerf: 4, trim: 10, minLength: 500, reuse: true },
  },
  melamine: {
    id: 'melamine',
    name: 'Melamina',
    oneD: false,
    unit: 'hoja',
    units: 'hojas',
    item: 'melamina',
    typeLabel: 'Melamina',
    attrs: [
      { key: 'color', label: 'Color' },
      { key: 'thickness', label: 'Espesor (mm)', number: true },
    ],
    // El largo de la hoja es el sentido de la veta.
    dims: [
      { key: 'height', label: 'Largo' },
      { key: 'width', label: 'Ancho' },
    ],
    turn: { key: 'grain', label: 'Veta', rotateWhen: false, default: false },
    defaults: { kerf: 4, trim: 10, minW: 300, minH: 300, reuse: true },
  },
};

export const CUT_ANGLES = ['90/90', '45/45', '45/90'];

/** Etiqueta de cada ítem del stock: entera (hoja o barra), sobra o retazo. Sobra y retazo son sobrantes. */
export const KINDS = ['full', 'sobra', 'retazo'];

export function kindLabel(mat, kind) {
  if (kind === 'sobra') return 'Sobra';
  if (kind === 'retazo') return 'Retazo';
  return MATERIALS[mat].unit.charAt(0).toUpperCase() + MATERIALS[mat].unit.slice(1);
}

export function kindOf(row) {
  if (KINDS.includes(row.kind)) return row.kind;
  return row.isRemnant ? 'sobra' : 'full';
}

// Sin distinguir mayúsculas, tildes ni espacios repetidos: "Módena " y "modena" son lo mismo.
const norm = (v) => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().replace(/\s+/g, ' ').toLowerCase();
const num = (v) => Number(v) || 0;

export function keyOf(mat, row) {
  return MATERIALS[mat].attrs.map((a) => (a.number ? String(num(row[a.key])) : norm(row[a.key]))).join('|');
}

export function labelOf(mat, row) {
  return MATERIALS[mat].attrs
    .map((a) => (a.number ? `${num(row[a.key])} mm` : String(row[a.key] ?? '').trim()))
    .filter(Boolean)
    .join(' · ');
}

/** Ancho y alto para el optimizador (en barras, el largo va en el ancho). */
export function sizeOf(mat, row) {
  if (MATERIALS[mat].oneD) return { w: num(row.length), h: 1 };
  return { w: num(row.width), h: num(row.height) };
}

/** Medida escrita como la carga el usuario. */
export function sizeText(mat, w, h) {
  const r = (v) => Math.round(v * 10) / 10;
  if (mat === 'aluminum') return `${r(w)}`;
  if (mat === 'melamine') return `${r(h)}×${r(w)}`;
  return `${r(w)}×${r(h)}`;
}

export function withSize(mat, row, w, h) {
  if (MATERIALS[mat].oneD) return { ...row, length: w };
  return { ...row, width: w, height: h };
}

export function isComplete(mat, row) {
  const m = MATERIALS[mat];
  const { w, h } = sizeOf(mat, row);
  return w > 0 && h > 0 && m.attrs.every((a) => (a.number ? num(row[a.key]) > 0 : norm(row[a.key]) !== ''));
}

export function optimizerSettings(mat, s) {
  const d = { ...MATERIALS[mat].defaults, ...s };
  const oneD = MATERIALS[mat].oneD;
  return {
    kerf: num(d.kerf),
    trim: num(d.trim),
    minRemnantWidth: oneD ? num(d.minLength) : num(d.minW),
    minRemnantHeight: oneD ? 0 : num(d.minH),
    reuseRemnants: d.reuse !== false,
  };
}

export function canRotate(mat, piece) {
  const t = MATERIALS[mat].turn;
  if (!t) return false;
  const v = piece[t.key] ?? t.default;
  return !!v === t.rotateWhen;
}

/** Arma la entrada del optimizador con el stock del lote elegido ('all' = todos). */
export function toOptimizer(mat, stockRows, pieces, settings, lotId = 'all') {
  const m = MATERIALS[mat];
  return {
    oneD: m.oneD,
    settings: optimizerSettings(mat, settings),
    stock: stockRows
      .filter((r) => (lotId === 'all' || r.lotId === lotId) && isComplete(mat, r))
      .map((r) => {
        const { w, h } = sizeOf(mat, r);
        return { ...r, key: keyOf(mat, r), width: w, height: h, isRemnant: kindOf(r) !== 'full', quantity: r.quantity === '' ? null : r.quantity };
      }),
    pieces: pieces
      .filter((p) => isComplete(mat, p) && num(p.quantity) > 0)
      .map((p) => {
        const { w, h } = sizeOf(mat, p);
        return { id: p.id, key: keyOf(mat, p), label: String(p.name ?? '').trim(), width: w, height: h, quantity: num(p.quantity), rotate: canRotate(mat, p) };
      }),
  };
}

/** Fila de stock nueva para un sobrante útil que sale de `source`. */
export function makeRemnant(mat, source, w, h, note = '') {
  const row = { lotId: source.lotId, kind: 'sobra', isRemnant: true, quantity: 1, note };
  for (const a of MATERIALS[mat].attrs) row[a.key] = source[a.key];
  // Redondeo hacia abajo: mejor anotar el sobrante un poco más chico que más grande.
  return withSize(mat, row, Math.floor(w), Math.floor(h));
}

/** Cantidad de material: m² en planchas, metros en barras. */
export function amountText(mat, value) {
  const fmt = (v) => v.toLocaleString('es-AR', { maximumFractionDigits: 2 });
  return MATERIALS[mat].oneD ? `${fmt(value / 1000)} m` : `${fmt(value / 1e6)} m²`;
}
