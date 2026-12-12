import { optimizeOptions } from './optimizer.js';
import { applyCut, summarize, isUnlimited } from './stock.js';
import { MATERIALS, MATERIAL_IDS, CUT_ANGLES, keyOf, labelOf, sizeText, isComplete, toOptimizer, makeRemnant, amountText } from './materials.js';
import { load, normalize, migrateV1, uid, STORAGE_KEY } from './store.js';
import { planPdf } from './pdf.js';
import { startTour } from './tour.js';

// ---------- Estado ----------

const storage = (() => {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
})();

let state = load(storage ?? { getItem: () => null });

function save() {
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Sin espacio o sin permiso: la app sigue funcionando sin guardar.
  }
}

const mat = () => state.material;
const M = () => MATERIALS[state.material];
const enabledList = () => MATERIAL_IDS.filter((m) => state.enabled[m]);
const stockOf = (m = mat()) => state.stock[m];
const lotsOf = (m = mat()) => state.lots[m];
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const today = () => new Date().toLocaleDateString('es-AR');
const pct = (a, b) => (b > 0 ? `${((a / b) * 100).toLocaleString('es-AR', { maximumFractionDigits: 1 })} %` : '–');
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function ensureLot(m) {
  if (!state.lots[m].length) state.lots[m].push({ id: uid(), name: 'General' });
  // Filas sin lote (por ejemplo de una copia vieja) van al primero.
  const ids = new Set(state.lots[m].map((l) => l.id));
  for (const r of state.stock[m]) if (!ids.has(r.lotId)) r.lotId = state.lots[m][0].id;
}

// ---------- Utilidades de pantalla ----------

const $ = (sel) => document.querySelector(sel);

function el(tag, props = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...children.filter((c) => c !== null && c !== undefined && c !== false));
  return e;
}

function svgIcon(markup) {
  const t = document.createElement('template');
  t.innerHTML = markup.trim();
  return t.content.firstChild;
}

const ICONS = {
  glass: '<svg viewBox="0 0 32 32" aria-hidden="true"><rect x="5" y="5" width="22" height="22" rx="1"/><path d="M10 21 21 10M14 24 24 14"/></svg>',
  aluminum: '<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M5 7h7v7h8V7h7v18h-7v-7h-8v7H5z"/></svg>',
  melamine: '<svg viewBox="0 0 32 32" aria-hidden="true"><rect x="4" y="8" width="24" height="16" rx="1"/><path d="M7 13c4-2 8 2 12 0s5-1 6 0M7 19c3 1 6-2 10 0s6 1 8-1"/></svg>',
};

const DESCRIPTIONS = {
  glass: 'Planchas, por tipo. Corte por superficie.',
  aluminum: 'Barras de perfil, por línea y color. Corte por largo.',
  melamine: 'Hojas, por color y espesor. Con o sin veta.',
};

function stat(k, v) {
  return el('div', { class: 'stat' }, el('div', { class: 'v', text: v }), el('div', { class: 'k', text: k }));
}

// En pantallas angostas cada fila se ve como tarjeta y cada celda lleva el título de su columna.
function buildTable(columns, rows, makeRowAttrs) {
  const table = el('table');
  const thead = el('thead', {}, el('tr', {}, ...columns.map((c) => el('th', { text: c.label }))));
  const tbody = el('tbody');
  for (const row of rows) {
    const tr = el('tr', makeRowAttrs?.(row) ?? {});
    for (const c of columns) {
      const td = c.cell(row);
      td.dataset.label = c.label;
      if (c.full) td.classList.add('full');
      tr.append(td);
    }
    tbody.append(tr);
  }
  table.append(thead, tbody);
  return table;
}

function inputCell(row, key, type, attrs = {}, onChange) {
  const input = el('input', { type, ...attrs });
  if (type === 'checkbox') input.checked = !!row[key];
  else input.value = row[key] ?? '';
  input.addEventListener(type === 'checkbox' ? 'change' : 'input', () => {
    row[key] = type === 'checkbox' ? input.checked : type === 'number' && input.value !== '' ? Number(input.value) : input.value;
    save();
    onChange?.();
  });
  return el('td', { class: type === 'checkbox' ? 'check' : null }, input);
}

function selectCell(row, key, options, onChange) {
  const sel = el('select', {}, ...options.map(([value, label]) => el('option', { value: String(value), text: label })));
  sel.value = String(row[key]);
  sel.addEventListener('change', () => {
    const opt = options.find(([v]) => String(v) === sel.value);
    row[key] = opt ? opt[0] : sel.value;
    save();
    onChange?.();
  });
  return el('td', {}, sel);
}

function deleteCell(onDelete) {
  return el('td', {}, el('button', { type: 'button', class: 'del', title: 'Quitar', 'aria-label': 'Quitar', text: '✕', onclick: onDelete }));
}

// ---------- Navegación ----------

function renderMatNav() {
  const nav = $('#mat-nav');
  const list = enabledList();
  nav.hidden = list.length <= 1;
  nav.replaceChildren(
    ...list.map((m) =>
      el(
        'button',
        { type: 'button', 'aria-pressed': String(m === mat()), onclick: () => setMaterial(m) },
        svgIcon(ICONS[m]),
        el('span', { text: MATERIALS[m].name }),
      ),
    ),
  );
}

function setMaterial(m) {
  state.material = m;
  save();
  renderAll();
}

function showTab(name) {
  state.tab = name;
  save();
  for (const b of document.querySelectorAll('.tabs button')) b.setAttribute('aria-selected', String(b.dataset.tab === name));
  for (const t of document.querySelectorAll('.tab')) t.hidden = t.id !== `tab-${name}`;
  if (name !== 'cut') return;
  renderCutLot();
  if (!state.pieces[mat()].length && combos().length) addPiece(false);
  else renderPieces();
}

for (const b of document.querySelectorAll('.tabs button')) b.addEventListener('click', () => showTab(b.dataset.tab));

function renderAll() {
  if (!state.enabled[mat()]) state.material = enabledList()[0] ?? 'glass';
  ensureLot(mat());
  document.body.dataset.material = mat();
  renderMatNav();
  renderStock();
  renderCutLot();
  renderPieces();
  $('#results').replaceChildren();
  showTab(state.tab);
}

// ---------- Stock ----------

const STOCK_HINTS = {
  glass: 'Cargá las planchas y los sobrantes que tenés. Todo se guarda solo en este teléfono.',
  aluminum: 'Cargá las barras y los sobrantes de perfil. Medí siempre el largo exterior, de punta a punta.',
  melamine: 'Cargá las hojas y los sobrantes. El largo es el sentido de la veta.',
};

const closedLots = new Set();
let renamingLot = null;
let deletingLot = null;

function renderStockSummary() {
  const m = M();
  const groups = summarize(stockOf(), (r) => keyOf(mat(), r), (r) => labelOf(mat(), r), (r) => isComplete(mat(), r));
  const box = $('#stock-summary');
  box.replaceChildren(
    ...groups.map((g) =>
      stat(g.label, `${g.unlimited ? 'sin límite' : plural(g.full, m.unit, m.units)} · ${plural(g.remnants, 'sobrante', 'sobrantes')}`),
    ),
  );
  if (!groups.length) box.append(el('p', { class: 'hint', text: 'Todavía no cargaste nada.' }));
  refreshDatalists();
}

function refreshDatalists() {
  for (const key of ['type', 'color', 'thickness']) {
    const values = new Map();
    for (const r of stockOf()) {
      const v = String(r[key] ?? '').trim();
      if (v && !values.has(v.toLowerCase())) values.set(v.toLowerCase(), v);
    }
    $(`#dl-${key}`).replaceChildren(...[...values.values()].map((v) => el('option', { value: v })));
  }
}

function stockColumns(lot) {
  const m = M();
  const onChange = renderStockSummary;
  const cols = m.attrs.map((a) => ({
    label: a.label,
    cell: (row) => inputCell(row, a.key, a.number ? 'number' : 'text', a.number ? { min: 0, step: 0.5, list: `dl-${a.key}`, inputmode: 'decimal' } : { list: `dl-${a.key}`, autocapitalize: 'sentences' }, onChange),
  }));
  for (const d of m.dims) {
    cols.push({
      label: `${d.label} (mm)`,
      cell: (row) => inputCell(row, d.key, 'number', { min: 0, placeholder: m.oneD ? 'exterior' : 'mm', inputmode: 'decimal' }, onChange),
    });
  }
  cols.push(
    { label: 'Cantidad', cell: (row) => inputCell(row, 'quantity', 'number', { min: 0, placeholder: '∞', inputmode: 'numeric' }, onChange) },
    { label: 'Es', cell: (row) => selectCell(row, 'isRemnant', [[false, `${cap(m.unit)} entera`], [true, 'Sobrante']], onChange) },
    { label: 'Nota', full: true, cell: (row) => inputCell(row, 'note', 'text', { placeholder: 'Opcional' }) },
    {
      label: '',
      cell: (row) =>
        deleteCell(() => {
          state.stock[mat()] = stockOf().filter((r) => r !== row);
          save();
          renderStock();
        }),
    },
  );
  return cols;
}

function lotCard(lot) {
  const m = M();
  const rows = stockOf().filter((r) => r.lotId === lot.id);
  const details = el('details', { class: 'card lot', open: !closedLots.has(lot.id) });
  details.addEventListener('toggle', () => (details.open ? closedLots.delete(lot.id) : closedLots.add(lot.id)));

  const summary = el('summary');
  if (renamingLot === lot.id) {
    const input = el('input', { type: 'text', value: lot.name, 'aria-label': 'Nombre del lote' });
    const ok = () => {
      lot.name = input.value.trim() || lot.name;
      renamingLot = null;
      save();
      renderStock();
      renderCutLot();
    };
    input.addEventListener('keydown', (e) => e.key === 'Enter' && ok());
    input.addEventListener('click', (e) => e.preventDefault());
    summary.append(el('div', { class: 'lot-edit' }, input, el('button', { type: 'button', class: 'primary', text: 'OK', onclick: (e) => (e.preventDefault(), ok()) })));
    queueMicrotask(() => {
      input.focus();
      input.select();
    });
  } else {
    summary.append(
      el('span', { class: 'lot-name', text: lot.name }),
      el('span', { class: 'lot-count', text: plural(rows.length, 'ítem', 'ítems') }),
      el(
        'span',
        { class: 'lot-tools' },
        el('button', { type: 'button', title: 'Cambiar nombre', 'aria-label': 'Cambiar nombre', text: '✎', onclick: (e) => (e.preventDefault(), (renamingLot = lot.id), renderStock()) }),
        el('button', { type: 'button', title: 'Borrar lote', 'aria-label': 'Borrar lote', text: '🗑', onclick: (e) => (e.preventDefault(), (deletingLot = lot.id), (details.open = true), renderStock()) }),
      ),
    );
  }

  const body = el('div', { class: 'lot-body' });
  if (deletingLot === lot.id) {
    body.append(
      el(
        'div',
        { class: 'note' },
        el('p', { text: `¿Borrar el lote "${lot.name}"${rows.length ? ` con sus ${plural(rows.length, 'ítem', 'ítems')}` : ''}? No se puede deshacer.` }),
        el(
          'div',
          { class: 'row' },
          el('button', {
            type: 'button',
            class: 'danger',
            text: 'Borrar lote',
            onclick: () => {
              state.lots[mat()] = lotsOf().filter((l) => l !== lot);
              state.stock[mat()] = stockOf().filter((r) => r.lotId !== lot.id);
              deletingLot = null;
              ensureLot(mat());
              save();
              renderStock();
              renderCutLot();
            },
          }),
          el('button', { type: 'button', text: 'Cancelar', onclick: () => ((deletingLot = null), renderStock()) }),
        ),
      ),
    );
  }
  if (rows.length) body.append(buildTable(stockColumns(lot), rows, (row) => ({ 'data-id': row.id })));
  else body.append(el('p', { class: 'hint', text: `Este lote está vacío. Agregá una ${m.unit} entera o un sobrante.` }));
  body.append(
    el(
      'div',
      { class: 'row add-row' },
      el('button', { type: 'button', text: `+ ${cap(m.unit)} entera`, onclick: () => addStockRow(lot, false) }),
      el('button', { type: 'button', text: '+ Sobrante', onclick: () => addStockRow(lot, true) }),
    ),
  );
  details.append(summary, body);
  return details;
}

function renderStock() {
  const m = M();
  $('#stock-title').textContent = `Stock de ${m.name.toLowerCase()}`;
  $('#stock-hint').textContent = STOCK_HINTS[mat()];
  $('#lots').replaceChildren(...lotsOf().map(lotCard));
  renderStockSummary();
}

function addStockRow(lot, isRemnant) {
  const m = M();
  const inLot = stockOf().filter((r) => r.lotId === lot.id);
  const prev = inLot.at(-1) ?? stockOf().at(-1) ?? {};
  const prevFull = [...inLot].reverse().find((r) => !r.isRemnant);
  const row = { id: uid(), lotId: lot.id, isRemnant, quantity: 1, note: '' };
  for (const a of m.attrs) row[a.key] = prev[a.key] ?? '';
  for (const d of m.dims) row[d.key] = !isRemnant && prevFull ? prevFull[d.key] : '';
  stockOf().push(row);
  closedLots.delete(lot.id);
  save();
  renderStock();
  const tr = document.querySelector(`tr[data-id="${row.id}"]`);
  const empty = [...(tr?.querySelectorAll('input') ?? [])].find((i) => i.value === '');
  (empty ?? tr?.querySelector('input'))?.focus();
}

$('#add-lot').addEventListener('click', () => {
  const lot = { id: uid(), name: `Lote ${lotsOf().length + 1}` };
  lotsOf().push(lot);
  renamingLot = lot.id;
  save();
  renderStock();
  renderCutLot();
});

// ---------- Cortar ----------

const CUT_HINTS = {
  glass: 'Ingresá las medidas de cada pieza. "Rotar" deja girarla para aprovechar mejor la plancha.',
  aluminum: 'Ingresá el largo exterior de cada pieza (de punta a punta) y cómo va cortada en cada extremo.',
  melamine: 'El largo es el sentido de la veta. Tildá "Veta" si la pieza tiene que respetarla y no se puede girar.',
};

function lotsWithStock() {
  return lotsOf().filter((l) => stockOf().some((r) => r.lotId === l.id && isComplete(mat(), r)));
}

function renderCutLot() {
  const sel = $('#cut-lot');
  const lots = lotsWithStock();
  let options;
  if (!lots.length) options = [['all', '–']];
  else if (lots.length === 1) options = [[lots[0].id, lots[0].name]];
  else options = [['all', 'Todos los lotes'], ...lots.map((l) => [l.id, l.name])];
  sel.replaceChildren(...options.map(([v, t]) => el('option', { value: v, text: t })));
  sel.disabled = options.length === 1;
  const current = state.cutLot[mat()];
  sel.value = options.some(([v]) => v === current) ? current : options[0][0];
  state.cutLot[mat()] = sel.value;
  $('#cut-hint').textContent = CUT_HINTS[mat()];
}

$('#cut-lot').addEventListener('change', (e) => {
  state.cutLot[mat()] = e.target.value;
  save();
  renderPieces();
  $('#results').replaceChildren();
});

/** Combinaciones de material disponibles en el lote elegido. */
function combos() {
  const lot = state.cutLot[mat()];
  const rows = stockOf().filter((r) => lot === 'all' || r.lotId === lot);
  return summarize(rows, (r) => keyOf(mat(), r), (r) => labelOf(mat(), r), (r) => isComplete(mat(), r));
}

function materialCell(row) {
  const list = combos();
  const current = keyOf(mat(), row);
  const sel = el('select', {}, ...list.map((g) => el('option', { value: g.key, text: g.label })));
  if (!list.some((g) => g.key === current)) {
    const label = labelOf(mat(), row);
    sel.prepend(el('option', { value: current, text: label ? `${label} (sin stock)` : 'Elegí…' }));
  }
  sel.value = current;
  sel.addEventListener('change', () => {
    const g = list.find((x) => x.key === sel.value);
    if (!g) return;
    for (const a of M().attrs) row[a.key] = g.row[a.key];
    save();
  });
  return el('td', {}, sel);
}

function pieceColumns() {
  const m = M();
  const cols = [{ label: 'Material', full: true, cell: materialCell }];
  for (const d of m.dims) {
    cols.push({ label: `${d.label} (mm)`, cell: (row) => inputCell(row, d.key, 'number', { min: 0, placeholder: m.oneD ? 'exterior' : 'mm', inputmode: 'decimal' }) });
  }
  cols.push({ label: 'Cantidad', cell: (row) => inputCell(row, 'quantity', 'number', { min: 1, inputmode: 'numeric' }) });
  if (m.oneD) {
    cols.push({ label: 'Corte', cell: (row) => selectCell(row, 'angle', CUT_ANGLES.map((a) => [a, a.replace('/', '° / ') + '°'])) });
  } else if (m.turn) {
    cols.push({
      label: m.turn.label,
      cell: (row) => {
        if (row[m.turn.key] === undefined) row[m.turn.key] = m.turn.default;
        return inputCell(row, m.turn.key, 'checkbox', { 'aria-label': m.turn.label });
      },
    });
  }
  cols.push(
    { label: 'Nombre', cell: (row) => inputCell(row, 'name', 'text', { placeholder: 'Opcional', autocapitalize: 'sentences' }) },
    { label: 'Observación', cell: (row) => inputCell(row, 'note', 'text', { placeholder: 'Opcional', autocapitalize: 'sentences' }) },
    {
      label: '',
      cell: (row) =>
        deleteCell(() => {
          state.pieces[mat()] = state.pieces[mat()].filter((p) => p !== row);
          save();
          renderPieces();
        }),
    },
  );
  return cols;
}

function renderPieces() {
  const hasStock = combos().length > 0;
  $('#add-piece').disabled = !hasStock;
  $('#run').disabled = !hasStock;
  const table = $('#pieces-body').closest('table');
  if (!hasStock) {
    $('#pieces-head').replaceChildren();
    $('#pieces-body').replaceChildren(el('tr', {}, el('td', { colspan: 8, class: 'hint', text: `Primero cargá el stock de ${M().name.toLowerCase()} en "1. Stock".` })));
    return;
  }
  const built = buildTable(pieceColumns(), state.pieces[mat()], (row) => ({ 'data-id': row.id }));
  table.replaceChildren(...built.childNodes);
  table.querySelector('thead').id = 'pieces-head';
  table.querySelector('tbody').id = 'pieces-body';
}

function addPiece(focus = true) {
  const m = M();
  const list = state.pieces[mat()];
  const prev = list.at(-1) ?? combos()[0]?.row ?? {};
  const piece = { id: uid(), quantity: 1, name: '', note: '' };
  for (const a of m.attrs) piece[a.key] = prev[a.key] ?? '';
  for (const d of m.dims) piece[d.key] = '';
  if (m.turn) piece[m.turn.key] = list.at(-1)?.[m.turn.key] ?? m.turn.default;
  if (m.oneD) piece.angle = list.at(-1)?.angle ?? '90/90';
  list.push(piece);
  save();
  renderPieces();
  if (focus) document.querySelector(`#pieces-body tr[data-id="${piece.id}"] input[type="number"]`)?.focus();
}

$('#add-piece').addEventListener('click', () => addPiece());
$('#run').addEventListener('click', run);

// ---------- Resultados ----------

const MODE_INFO = {
  waste: { title: () => 'Menos desperdicio', text: 'Lo que sobra y sirve vuelve al stock; lo que se tira es lo mínimo.' },
  remnants: { title: () => 'Sobrantes primero', text: 'Gasta primero los sobrantes que ya tenés guardados.' },
  fewer: { title: (m) => `Menos ${m.units}`, text: 'Pone la mayor cantidad de piezas en cada una.' },
};

let lastRun = null;

function run() {
  const input = toOptimizer(mat(), stockOf(), state.pieces[mat()], state.settings[mat()], state.cutLot[mat()]);
  if (!input.pieces.length) {
    $('#results').replaceChildren(el('section', { class: 'card' }, el('p', { class: 'warn', text: 'Completá al menos una pieza con material, medidas y cantidad.' })));
    return;
  }
  const pieces = new Map(state.pieces[mat()].map((p) => [p.id, { ...p }]));
  lastRun = { material: mat(), lotId: state.cutLot[mat()], pieces, input, options: optimizeOptions(input), selected: 0 };
  renderResults();
  $('#results').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function optionTitle(opt) {
  return opt.modes.map((mode) => MODE_INFO[mode].title(MATERIALS[lastRun.material])).join(' · ');
}

function lotName(id) {
  if (id === 'all') return 'Todos los lotes';
  return lotsOf(lastRun?.material ?? mat()).find((l) => l.id === id)?.name ?? '–';
}

function pieceLabel(p, m) {
  const piece = lastRun.pieces.get(p.pieceId);
  const size = sizeText(m, p.w, p.h);
  const name = String(piece?.name ?? '').trim();
  return `${name ? `${name} ` : ''}${size}${p.rotated ? ' ↻' : ''}`;
}

function sheetTitle(s, i, m) {
  const def = MATERIALS[m];
  const origin = s.fromJob ? 'sobrante de este mismo corte' : s.isRemnant ? 'sobrante del stock' : `${def.unit} entera`;
  const lot = lastRun.lotId === 'all' && !s.fromJob ? ` · lote ${lotName(s.source.lotId)}` : '';
  return `#${i + 1} · ${labelOf(m, s.source)} · ${sizeText(m, s.width, s.height)} (${origin}${lot})`;
}

function sheetMeta(s, m) {
  return `${plural(s.placements.length, 'pieza', 'piezas')} · aprovechado ${pct(s.placedArea, s.sheetArea)} · sobrante útil ${amountText(m, s.remnantArea)} · desperdicio ${amountText(m, s.wasteArea)}`;
}

function svgEl(tag, attrs) {
  const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
}

function drawSheet(s, m) {
  const oneD = MATERIALS[m].oneD;
  const H = oneD ? s.width * 0.075 : s.height;
  const svg = svgEl('svg', { viewBox: `0 0 ${s.width} ${H}`, role: 'img', 'aria-label': 'Plan de corte' });
  const big = Math.max(s.width, H);
  const stroke = oneD ? H / 30 : big / 400;
  const font = oneD ? H * 0.42 : big / 40;
  svg.append(svgEl('rect', { x: 0, y: 0, width: s.width, height: H, fill: 'var(--waste)', stroke: 'var(--waste-stroke)', 'stroke-width': stroke }));
  const Y = (v) => (oneD ? 0 : v);
  const HH = (v) => (oneD ? H : v);

  const label = (x, y, w, h, text) => {
    // Achica el texto para que entre; si queda ilegible, no se dibuja.
    const size = Math.min(font, h / 2.2, (w * 0.92) / (text.length * 0.58));
    if (size < font * 0.3) return;
    const t = svgEl('text', { x: x + w / 2, y: y + h / 2, 'font-size': size, 'text-anchor': 'middle', 'dominant-baseline': 'central' });
    t.textContent = text;
    svg.append(t);
  };

  for (const r of s.remnants) {
    svg.append(svgEl('rect', { x: r.x, y: Y(r.y), width: r.w, height: HH(r.h), fill: 'var(--remnant)', stroke: 'var(--remnant-stroke)', 'stroke-width': stroke, 'stroke-dasharray': `${stroke * 4} ${stroke * 3}` }));
    label(r.x, Y(r.y), r.w, HH(r.h), `${r.consumed ? 'se usa' : 'sobrante'} ${sizeText(m, r.w, r.h)}`);
  }
  for (const p of s.placements) {
    const angle = oneD ? lastRun.pieces.get(p.pieceId)?.angle : null;
    const attrs = { fill: 'var(--piece)', stroke: 'var(--piece-stroke)', 'stroke-width': stroke };
    if (angle && angle !== '90/90') {
      const d = Math.min(H * 0.8, p.w / 4);
      const l = d;
      const r = angle === '45/45' ? d : 0;
      svg.append(svgEl('polygon', { ...attrs, points: `${p.x},0 ${p.x + p.w},0 ${p.x + p.w - r},${H} ${p.x + l},${H}` }));
    } else {
      svg.append(svgEl('rect', { ...attrs, x: p.x, y: Y(p.y), width: p.w, height: HH(p.h) }));
    }
    label(p.x, Y(p.y), p.w, HH(p.h), pieceLabel(p, m));
  }
  return svg;
}

function unplacedText(res, m) {
  const def = MATERIALS[m];
  const counts = new Map();
  for (const u of res.unplaced) {
    const piece = lastRun.pieces.get(u.pieceId);
    const reason = u.reason === 'no-stock' ? 'no hay stock de ese material en el lote elegido' : `no entra en ninguna ${def.unit} disponible`;
    const name = String(piece?.name ?? '').trim();
    const k = `${name ? `${name} ` : ''}${sizeText(m, u.w, u.h)} (${labelOf(m, piece ?? {})}): ${reason}`;
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  return [...counts].map(([k, n]) => `${n} × ${k}`).join(' · ');
}

function renderResults() {
  const out = $('#results');
  const { options, material: m } = lastRun;
  const def = MATERIALS[m];
  const card = el('section', { class: 'card' });
  card.append(
    el('h2', { text: options.length > 1 ? 'Opciones de corte' : 'Plan de corte' }),
    el('p', {
      class: 'hint',
      text: options.length > 1 ? 'Compará y tocá la que más te convenga. Después confirmala para actualizar el stock.' : 'Todas las formas de calcular dan el mismo corte.',
    }),
  );

  if (options.length > 1) {
    card.append(
      el(
        'div',
        { class: 'options' },
        ...options.map((opt, i) => {
          const t = opt.result.totals;
          return el(
            'button',
            { type: 'button', class: 'option', 'aria-pressed': String(i === lastRun.selected), onclick: () => ((lastRun.selected = i), renderResults()) },
            el('span', { class: 'o-title' }, optionTitle(opt), opt.modes.includes('waste') ? el('span', { class: 'badge', text: 'Recomendada' }) : null),
            el('span', { class: 'o-waste', text: `Desperdicio ${amountText(m, t.wasteArea)}` }),
            el('span', { class: 'o-line', text: `${pct(t.wasteArea, t.usedArea)} de lo usado · ${opt.modes.map((x) => MODE_INFO[x].text).join(' ')}` }),
            el('span', { class: 'o-line', text: `Usa ${plural(t.fullUsed, `${def.unit} entera`, `${def.units} enteras`)} y ${plural(t.remnantsUsed, 'sobrante', 'sobrantes')}` }),
            el('span', { class: 'o-line', text: `Vuelven al stock ${plural(t.remnantCount, 'sobrante', 'sobrantes')} (${amountText(m, t.remnantArea)})` }),
            opt.result.unplaced.length ? el('span', { class: 'o-line warn', text: `${plural(opt.result.unplaced.length, 'pieza', 'piezas')} sin lugar` }) : null,
          );
        }),
      ),
    );
  }

  const opt = options[lastRun.selected];
  const res = opt.result;
  const t = res.totals;
  const placed = res.sheets.reduce((a, s) => a + s.placements.length, 0);
  card.append(
    el('h2', { style: 'margin-top:16px', text: `Detalle: ${optionTitle(opt)}` }),
    el(
      'div',
      { class: 'summary' },
      stat('Piezas cortadas', String(placed)),
      stat(`${cap(def.units)} del stock`, `${t.fullUsed} enteras · ${t.remnantsUsed} sobr.`),
      stat('Sobrantes que vuelven', `${t.remnantCount} · ${amountText(m, t.remnantArea)}`),
      stat('Desperdicio real', `${amountText(m, t.wasteArea)} · ${pct(t.wasteArea, t.usedArea)}`),
    ),
  );
  if (res.unplaced.length) card.append(el('p', { class: 'warn', text: `Sin colocar: ${unplacedText(res, m)}` }));

  const actions = el('div', { class: 'row' });
  if (res.sheets.length) {
    actions.append(
      el('button', { type: 'button', class: 'primary', text: 'Confirmar este corte', title: 'Descuenta lo usado y guarda los sobrantes útiles en el stock', onclick: () => confirmCut(res, actions) }),
      el('button', { type: 'button', text: 'Compartir PDF', onclick: (e) => sharePdf(opt, e.currentTarget) }),
    );
  }
  card.append(actions);

  card.append(
    el('div', { class: 'legend' }, el('span', { class: 'l-piece', text: 'Pieza' }), el('span', { class: 'l-remnant', text: 'Sobrante útil' }), el('span', { class: 'l-waste', text: 'Desperdicio' })),
  );
  res.sheets.forEach((s, i) => {
    card.append(el('div', { class: 'sheet' }, el('h3', { text: sheetTitle(s, i, m) }), el('div', { class: 'meta', text: sheetMeta(s, m) }), drawSheet(s, m)));
  });
  out.replaceChildren(card);
}

function confirmCut(res, actions) {
  const m = lastRun.material;
  const note = `Sobrante del ${today()}`;
  state.stock[m] = applyCut(state.stock[m], res, uid, (src, w, h) => makeRemnant(m, src, w, h, note));
  // Quedan en la lista sólo las piezas que no entraron.
  const pending = new Map();
  for (const u of res.unplaced) pending.set(u.pieceId, (pending.get(u.pieceId) || 0) + 1);
  state.pieces[m] = state.pieces[m].filter((p) => pending.has(p.id)).map((p) => ({ ...p, quantity: pending.get(p.id) }));
  save();
  renderStock();
  renderCutLot();
  renderPieces();
  const def = MATERIALS[m];
  const t = res.totals;
  actions.replaceChildren(
    el('p', {
      class: 'ok',
      text: `Stock actualizado: se descontaron ${plural(t.fullUsed, `${def.unit} entera`, `${def.units} enteras`)} y ${plural(t.remnantsUsed, 'sobrante', 'sobrantes')}, y se agregaron ${plural(t.remnantCount, 'sobrante', 'sobrantes')} nuevos.`,
    }),
    el('button', { type: 'button', text: 'Ver stock', onclick: () => showTab('stock') }),
  );
}

// ---------- PDF ----------

async function logoBytes() {
  try {
    const r = await fetch('icons/logo-mark.jpg');
    return r.ok ? new Uint8Array(await r.arrayBuffer()) : null;
  } catch {
    return null;
  }
}

async function sharePdf(opt, button) {
  const m = lastRun.material;
  const def = MATERIALS[m];
  const res = opt.result;
  const t = res.totals;
  button.disabled = true;
  try {
    const turnLabel = def.oneD ? 'Corte' : def.turn?.label;
    const columns = [
      { label: 'Nombre', width: 3 },
      { label: 'Material', width: 3 },
      { label: `Medida${def.oneD ? ' ext.' : ''}`, width: 2 },
      { label: 'Cant.', width: 1 },
      ...(turnLabel ? [{ label: turnLabel, width: 1.3 }] : []),
      { label: 'Observación', width: 4 },
    ];
    const rows = lastRun.input.pieces.map((ip) => {
      const p = lastRun.pieces.get(ip.id);
      const turn = def.oneD ? (p.angle ?? '90/90').replace('/', '°/') + '°' : def.turn ? (p[def.turn.key] ?? def.turn.default ? 'Sí' : 'No') : null;
      return [p.name || '–', labelOf(m, p), sizeText(m, ip.width, ip.height), String(ip.quantity), ...(turnLabel ? [turn] : []), p.note || ''];
    });
    const bytes = planPdf({
      title: 'Plan de corte',
      subtitle: today(),
      info: [
        ['Material', def.name],
        ['Lote', lotName(lastRun.lotId)],
        ['Opción', optionTitle(opt)],
      ],
      summary: [
        ['Piezas cortadas', String(res.sheets.reduce((a, s) => a + s.placements.length, 0))],
        [`${cap(def.units)} del stock`, `${t.fullUsed} enteras · ${t.remnantsUsed} sobr.`],
        ['Sobrantes que vuelven', `${t.remnantCount} · ${amountText(m, t.remnantArea)}`],
        ['Desperdicio real', `${amountText(m, t.wasteArea)} (${pct(t.wasteArea, t.usedArea)})`],
      ],
      warning: res.unplaced.length ? `Sin colocar: ${unplacedText(res, m)}` : '',
      columns,
      rows,
      sheets: res.sheets.map((s, i) => ({
        title: sheetTitle(s, i, m),
        meta: sheetMeta(s, m),
        oneD: def.oneD,
        width: s.width,
        height: s.height,
        placements: s.placements.map((p) => ({ ...p, label: pieceLabel(p, m), angle: def.oneD ? lastRun.pieces.get(p.pieceId)?.angle : null })),
        remnants: s.remnants.map((r) => ({ ...r, label: `${r.consumed ? 'se usa' : 'sobrante'} ${sizeText(m, r.w, r.h)}` })),
      })),
      logo: await logoBytes(),
    });
    const filename = `plan-de-corte-${def.name.toLowerCase()}-${new Date().toISOString().slice(0, 10)}.pdf`;
    const file = new File([bytes], filename, { type: 'application/pdf' });
    if (androidApp) {
      androidApp.shareFile(await toBase64(file), filename, 'application/pdf');
    } else if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], title: 'Plan de corte' }).catch(() => {});
    } else {
      download(file, filename);
    }
  } finally {
    button.disabled = false;
  }
}

// Dentro de la app de Android, compartir y guardar archivos lo hace el teléfono.
const androidApp = window.OptimizaAndroid ?? null;

async function toBase64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
}

async function download(blob, filename) {
  if (androidApp) {
    androidApp.saveFile(await toBase64(blob), filename, blob.type || 'application/octet-stream');
    return;
  }
  const a = el('a', { href: URL.createObjectURL(blob), download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---------- Configuración del material (ruedita) ----------

function settingsFields(m) {
  const oneD = MATERIALS[m].oneD;
  const kerf = {
    glass: ['Grosor del corte (mm)', 'Lo que se pierde en cada corte. En vidrio suele ser 0.'],
    aluminum: ['Grosor de la hoja de sierra (mm)', 'Lo que se come la sierra en cada corte.'],
    melamine: ['Grosor de la sierra (mm)', 'Lo que se come la sierra en cada corte.'],
  }[m];
  const fields = [
    { key: 'kerf', label: kerf[0], help: kerf[1], step: 0.5 },
    oneD
      ? { key: 'trim', label: 'Despunte de la punta (mm)', help: 'Lo que se recorta de la punta de la barra para escuadrarla.', step: 1 }
      : { key: 'trim', label: 'Despunte de cada borde (mm)', help: 'Lo que se recorta de los bordes antes de cortar.', step: 1 },
  ];
  if (oneD) fields.push({ key: 'minLength', label: 'Sobrante útil: largo mínimo (mm)', help: 'Un pedazo más corto que esto se cuenta como desperdicio.', step: 10 });
  else
    fields.push(
      { key: 'minW', label: 'Sobrante útil: lado mínimo (mm)', help: 'Un sobrante más chico que esto se cuenta como desperdicio.', step: 10 },
      { key: 'minH', label: 'Sobrante útil: otro lado mínimo (mm)', help: 'Se mide en cualquier orientación.', step: 10 },
    );
  return fields;
}

function renderSettings() {
  const m = mat();
  const s = state.settings[m];
  $('#settings-title').textContent = `Configuración · ${MATERIALS[m].name}`;
  const box = $('#settings-fields');
  box.replaceChildren(
    ...settingsFields(m).map((f) => {
      const input = el('input', { type: 'number', min: 0, step: f.step, value: s[f.key], inputmode: 'decimal' });
      input.addEventListener('input', () => {
        s[f.key] = Number(input.value) || 0;
        save();
      });
      return el('label', { class: 'field' }, f.label, input, el('span', { class: 'help', text: f.help }));
    }),
  );
  const reuse = el('input', { type: 'checkbox' });
  reuse.checked = s.reuse !== false;
  reuse.addEventListener('change', () => {
    s.reuse = reuse.checked;
    save();
  });
  box.append(el('label', { class: 'field check' }, reuse, 'Usar en el mismo trabajo los sobrantes que van saliendo'));
}

$('#gear').addEventListener('click', () => {
  renderSettings();
  $('#settings-dlg').showModal();
});
$('#settings-reset').addEventListener('click', () => {
  state.settings[mat()] = { ...MATERIALS[mat()].defaults };
  save();
  renderSettings();
});

// ---------- Menú ----------

function matPicks(container, checked, onChange) {
  container.replaceChildren(
    ...MATERIAL_IDS.map((m) => {
      const input = el('input', { type: 'checkbox', value: m });
      input.checked = !!checked[m];
      input.addEventListener('change', () => onChange(m, input));
      return el(
        'label',
        { class: 'mat-pick' },
        svgIcon(ICONS[m]),
        el('span', { class: 'mp-text' }, el('div', { class: 'mp-name', text: MATERIALS[m].name }), el('div', { class: 'mp-desc', text: DESCRIPTIONS[m] })),
        input,
      );
    }),
  );
}

function renderMenu() {
  $('#menu-mat-msg').textContent = '';
  $('#import-msg').replaceChildren();
  matPicks($('#menu-materials'), state.enabled, (m, input) => {
    if (!input.checked && enabledList().length === 1) {
      input.checked = true;
      $('#menu-mat-msg').textContent = 'Tiene que quedar al menos un material.';
      return;
    }
    state.enabled[m] = input.checked;
    if (input.checked) {
      ensureLot(m);
      state.material = m;
    }
    save();
    renderAll();
  });
}

$('#menu-btn').addEventListener('click', () => {
  renderMenu();
  $('#menu-dlg').showModal();
});

$('#replay-tour').addEventListener('click', () => {
  $('#menu-dlg').close();
  startGuide();
});

$('#export').addEventListener('click', () => {
  const { tab, ...data } = state;
  const json = JSON.stringify({ app: 'optimiza', version: 2, exported: new Date().toISOString(), data }, null, 2);
  download(new Blob([json], { type: 'application/json' }), `optimiza-copia-${new Date().toISOString().slice(0, 10)}.json`);
});

$('#import').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  const box = $('#import-msg');
  let incoming;
  try {
    const data = JSON.parse(await file.text());
    if (data.app === 'optimiza' && data.data) incoming = normalize(data.data);
    else if (Array.isArray(data.stock)) incoming = migrateV1(data);
    else throw new Error('formato');
  } catch {
    box.replaceChildren(el('p', { class: 'warn', text: 'No se pudo leer el archivo. Tiene que ser una copia descargada desde Optimizá.' }));
    return;
  }
  const count = MATERIAL_IDS.reduce((a, m) => a + incoming.stock[m].length, 0);
  box.replaceChildren(
    el(
      'div',
      { class: 'note' },
      el('p', { text: `Esto reemplaza todo el stock actual por el del archivo (${plural(count, 'ítem', 'ítems')}).` }),
      el(
        'div',
        { class: 'row' },
        el('button', {
          type: 'button',
          class: 'danger',
          text: 'Reemplazar stock',
          onclick: () => {
            state = { ...incoming, onboarded: true, tab: 'stock' };
            if (!enabledList().length) state.enabled.glass = true;
            for (const m of enabledList()) ensureLot(m);
            save();
            renderAll();
            renderMenu();
            box.replaceChildren(el('p', { class: 'ok', text: 'Stock reemplazado.' }));
          },
        }),
        el('button', { type: 'button', text: 'Cancelar', onclick: () => box.replaceChildren() }),
      ),
    ),
  );
});

// ---------- Bienvenida y guía ----------

function showWelcome() {
  const picks = { ...state.enabled };
  const start = $('#welcome-start');
  const refresh = () => (start.disabled = !MATERIAL_IDS.some((m) => picks[m]));
  matPicks($('#welcome-materials'), picks, (m, input) => {
    picks[m] = input.checked;
    refresh();
  });
  refresh();
  $('#welcome').hidden = false;
  start.onclick = () => {
    state.enabled = picks;
    for (const m of enabledList()) ensureLot(m);
    state.material = enabledList()[0];
    state.tab = 'stock';
    state.onboarded = true;
    save();
    $('#welcome').hidden = true;
    renderAll();
    startGuide();
  };
}

function startGuide() {
  const m = M();
  const steps = [
    {
      target: '#mat-nav',
      title: 'Materiales',
      text: 'Acá cambiás entre los materiales que usás. Cada uno tiene su propio stock y su propia configuración.',
    },
    {
      target: '.tabs [data-tab="stock"]',
      before: () => showTab('stock'),
      title: '1. Stock',
      text: `Acá cargás todo lo que tenés en el taller: ${m.units} enteras y sobrantes. Se guarda solo en el teléfono.`,
    },
    {
      target: '#lots .lot > summary',
      title: 'Lotes',
      text: 'El stock se separa en lotes: por proveedor, por obra o por lugar, como te quede cómodo. Empezás con uno llamado "General"; con el lápiz le cambiás el nombre.',
    },
    {
      target: '#lots .lot .add-row',
      title: 'Agregar al stock',
      text: `Con estos botones sumás una ${m.unit} entera o un sobrante. A cada uno le podés poner una nota.`,
    },
    { target: '#add-lot', title: 'Nuevo lote', text: 'Si querés separar el stock, creá otro lote acá.' },
    {
      target: '.tabs [data-tab="cut"]',
      before: () => showTab('cut'),
      title: '2. Cortar',
      text: 'Elegís de qué lote sacar, el material y cargás las piezas con su nombre y una observación si querés.',
    },
    {
      target: '#run',
      title: 'Opciones de corte',
      text: 'La app te muestra varias formas de cortar con el desperdicio de cada una. Elegís la que más te conviene, la confirmás y los sobrantes que sirven vuelven solos al stock. También podés sacar el plan en PDF para mandarlo por WhatsApp.',
    },
    {
      target: '#gear',
      title: 'Configuración',
      text: 'En la ruedita ponés el grosor del corte, el despunte y desde qué medida un sobrante sirve. Cada material tiene la suya.',
    },
    {
      target: '#menu-btn',
      title: 'Menú',
      text: 'Acá elegís qué materiales usás, hacés copias de seguridad y podés volver a ver esta guía.',
    },
  ];
  startTour(steps, () => showTab('stock'));
}

// ---------- Inicio ----------

for (const m of MATERIAL_IDS) if (state.enabled[m] || state.stock[m].length) ensureLot(m);
save();

if (state.onboarded && enabledList().length) renderAll();
else {
  if (enabledList().length) renderAll();
  showWelcome();
}

// Instalable y usable sin conexión cuando se sirve como página web.
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
