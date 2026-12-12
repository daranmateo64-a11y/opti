import { optimizeOptions } from './optimizer.js';
import { applyCut, isUnlimited } from './stock.js';
import { MATERIALS, MATERIAL_IDS, CUT_ANGLES, KINDS, kindLabel, kindOf, keyOf, labelOf, sizeOf, sizeText, isComplete, toOptimizer, makeRemnant, amountText } from './materials.js';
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
const ITEM_PLURAL = { vidrio: 'vidrios', perfil: 'perfiles', melamina: 'melaminas' };
const norm = (v) => String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();

function ensureLot(m) {
  if (!state.lots[m].length) state.lots[m].push({ id: uid(), name: 'General' });
  // Filas sin lote (por ejemplo de una copia vieja) van al primero.
  const ids = new Set(state.lots[m].map((l) => l.id));
  for (const r of state.stock[m]) if (!ids.has(r.lotId)) r.lotId = state.lots[m][0].id;
}

function setKind(row, kind) {
  row.kind = kind;
  row.isRemnant = kind !== 'full';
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
  glass: 'Hojas, por tipo. Corte por superficie.',
  aluminum: 'Barras de perfil, por línea y color. Corte por largo.',
  melamine: 'Hojas, por color y espesor. Con o sin veta.',
};

/** Pide tocar dos veces un botón peligroso antes de actuar. */
function confirmTap(button, question, action) {
  if (button.dataset.armed) {
    delete button.dataset.armed;
    action();
    return;
  }
  const original = button.textContent;
  button.dataset.armed = '1';
  button.textContent = question;
  setTimeout(() => {
    if (!button.dataset.armed) return;
    delete button.dataset.armed;
    button.textContent = original;
  }, 3500);
}

function stepper(value, onChange, { min = 0, disabled = false } = {}) {
  const input = el('input', { type: 'number', min, inputmode: 'numeric', value, disabled, 'aria-label': 'Cantidad' });
  const set = (v) => {
    input.value = Math.max(min, v);
    onChange(Number(input.value));
  };
  input.addEventListener('input', () => input.value !== '' && onChange(Math.max(min, Number(input.value) || 0)));
  return el(
    'div',
    { class: 'stepper' },
    el('button', { type: 'button', text: '−', 'aria-label': 'Restar', disabled, onclick: () => set((Number(input.value) || 0) - 1) }),
    input,
    el('button', { type: 'button', class: 'plus', text: '+', 'aria-label': 'Sumar', disabled, onclick: () => set((Number(input.value) || 0) + 1) }),
  );
}

// ---------- Navegación ----------

function renderMatNav() {
  const nav = $('#mat-nav');
  const list = enabledList();
  nav.hidden = list.length <= 1;
  nav.replaceChildren(
    ...list.map((m) =>
      el('button', { type: 'button', 'aria-pressed': String(m === mat()), onclick: () => setMaterial(m) }, svgIcon(ICONS[m]), el('span', { text: MATERIALS[m].name })),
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
  for (const b of document.querySelectorAll('.bottom-nav button')) b.setAttribute('aria-selected', String(b.dataset.tab === name));
  for (const v of document.querySelectorAll('.view')) v.hidden = v.id !== `view-${name}`;
  if (name === 'cut') renderCut();
  if (name === 'stock') renderStock();
  if (name === 'history') renderHistory();
  window.scrollTo(0, 0);
}

for (const b of document.querySelectorAll('.bottom-nav button')) b.addEventListener('click', () => showTab(b.dataset.tab));

function renderAll() {
  if (!state.enabled[mat()]) state.material = enabledList()[0] ?? 'glass';
  ensureLot(mat());
  document.body.dataset.material = mat();
  renderMatNav();
  $('#results').replaceChildren();
  lastRun = null;
  showTab(state.tab);
}

// ---------- Stock ----------

const openTypes = new Set();

function viewLot() {
  const lots = lotsOf();
  const v = state.viewLot[mat()];
  if (v === 'all' && lots.length > 1) return 'all';
  return lots.some((l) => l.id === v) ? v : lots[0].id;
}

function lotName(id, m = mat()) {
  if (id === 'all') return 'Todos los lotes';
  return lotsOf(m).find((l) => l.id === id)?.name ?? '–';
}

function renderLotBar() {
  const lots = lotsOf();
  const sel = $('#stock-lot');
  const options = [...(lots.length > 1 ? [['all', 'Todos los lotes']] : []), ...lots.map((l) => [l.id, `Lote: ${l.name}`])];
  sel.replaceChildren(...options.map(([v, t]) => el('option', { value: v, text: t })));
  sel.value = viewLot();
  $('#lot-edit').disabled = sel.value === 'all';
}

$('#stock-lot').addEventListener('change', (e) => {
  state.viewLot[mat()] = e.target.value;
  save();
  renderStock();
});

function rowMatches(row, q) {
  if (!q) return true;
  const { w, h } = sizeOf(mat(), row);
  const hay = `${labelOf(mat(), row)} ${sizeText(mat(), w, h)} ${w}x${h} ${row.note ?? ''} ${kindLabel(mat(), kindOf(row))}`;
  return norm(hay.replace(/×/g, 'x')).includes(norm(q.replace(/×/g, 'x')));
}

function rowArea(row) {
  const { w, h } = sizeOf(mat(), row);
  return w * h;
}

function renderStock() {
  const m = M();
  renderLotBar();
  ensureDatalists();
  $('#add-item').textContent = `+ Agregar ${m.item}`;
  const lot = viewLot();
  const q = $('#stock-search').value.trim();
  const rows = stockOf().filter((r) => (lot === 'all' || r.lotId === lot) && isComplete(mat(), r));
  const units = rows.reduce((a, r) => a + (isUnlimited(r.quantity) ? 0 : Number(r.quantity) || 0), 0);
  $('#stock-count').textContent = plural(units, m.item, ITEM_PLURAL[m.item]);

  const groups = new Map();
  for (const r of rows) {
    const k = keyOf(mat(), r);
    if (!groups.has(k)) groups.set(k, { key: k, label: labelOf(mat(), r), rows: [] });
    groups.get(k).rows.push(r);
  }
  const list = [...groups.values()]
    .map((g) => ({ ...g, shown: g.rows.filter((r) => rowMatches(r, q)) }))
    .filter((g) => g.shown.length)
    .sort((a, b) => a.label.localeCompare(b.label, 'es', { numeric: true }));

  const box = $('#type-list');
  if (!rows.length) {
    box.replaceChildren(el('p', { class: 'hint', text: `Todavía no hay nada cargado en este lote. Tocá "+ Agregar ${m.item}".` }));
    return;
  }
  if (!list.length) {
    box.replaceChildren(el('p', { class: 'hint', text: 'No hay nada que coincida con la búsqueda.' }));
    return;
  }
  box.replaceChildren(...list.map((g) => typeGroup(g, !!q || list.length === 1, lot)));
}

function typeGroup(g, forceOpen, lot) {
  const m = M();
  const counts = { full: 0, sobra: 0 };
  let area = 0;
  let unlimited = false;
  for (const r of g.rows) {
    if (isUnlimited(r.quantity)) {
      unlimited = true;
      continue;
    }
    const n = Number(r.quantity) || 0;
    counts[kindOf(r)] += n;
    area += n * rowArea(r);
  }
  const parts = [];
  if (counts.full || unlimited) parts.push(unlimited ? `${cap(m.units)} sin límite` : plural(counts.full, m.unit, m.units));
  if (counts.sobra) parts.push(plural(counts.sobra, 'sobrante', 'sobrantes'));

  const open = forceOpen || openTypes.has(g.key);
  const section = el('section', { class: `type-group${open ? ' open' : ''}` });
  const head = el(
    'button',
    {
      type: 'button',
      class: 'type-head',
      'aria-expanded': String(open),
      onclick: () => {
        if (openTypes.has(g.key)) openTypes.delete(g.key);
        else openTypes.add(g.key);
        renderStock();
      },
    },
    el('span', { class: 'tn' }, el('b', { text: g.label }), el('span', { text: parts.join(' · ') || 'sin unidades' })),
    el('span', { class: 'area', text: amountText(mat(), area) }),
    el('span', { class: 'chev', text: '▶' }),
  );
  section.append(head);
  if (open) {
    const sorted = [...g.shown].sort((a, b) => KINDS.indexOf(kindOf(a)) - KINDS.indexOf(kindOf(b)) || rowArea(b) - rowArea(a));
    section.append(
      el(
        'div',
        { class: 'type-items' },
        ...sorted.map((r) => itemCard(r, lot)),
        el('button', { type: 'button', class: 'link', text: `+ Agregar ${g.label}`, onclick: () => openItemDialog(null, g.rows[0]) }),
      ),
    );
  }
  return section;
}

function itemCard(row, lot) {
  const m = mat();
  const { w, h } = sizeOf(m, row);
  const kind = kindOf(row);
  const unlimited = isUnlimited(row.quantity);
  const qty = Number(row.quantity) || 0;
  const change = (d) => {
    const n = Math.max(0, qty + d);
    if (n === 0 && kind !== 'full') state.stock[m] = stockOf().filter((r) => r !== row);
    else row.quantity = n;
    save();
    renderStock();
  };
  return el(
    'div',
    { class: `item${!unlimited && qty === 0 ? ' zero' : ''}` },
    el(
      'button',
      { type: 'button', class: 'item-main', 'aria-label': 'Editar', onclick: () => openItemDialog(row) },
      el('div', { class: 'item-size' }, sizeText(m, w, h).replace('×', ' × '), el('small', { text: ' mm' }), el('span', { class: 'pen', text: '✎' })),
      el(
        'div',
        { class: 'item-info' },
        el('span', { class: `tag tag-${kind}`, text: kindLabel(m, kind) }),
        el('span', { text: amountText(m, w * h) }),
        lot === 'all' ? el('span', { text: lotName(row.lotId) }) : null,
        row.note ? el('span', { class: 'item-note', text: row.note }) : null,
      ),
    ),
    unlimited
      ? el('div', { class: 'qty' }, el('span', { class: 'n' }, '∞', el('small', { text: 'sin límite' })))
      : el(
          'div',
          { class: 'qty' },
          el('button', { type: 'button', text: '−', 'aria-label': 'Restar uno', onclick: () => change(-1) }),
          el('span', { class: 'n' }, String(qty), el('small', { text: qty === 1 ? 'unidad' : 'unid.' })),
          el('button', { type: 'button', class: 'plus', text: '+', 'aria-label': 'Sumar uno', onclick: () => change(1) }),
        ),
  );
}

$('#stock-search').addEventListener('input', renderStock);
$('#add-item').addEventListener('click', () => openItemDialog(null));

function ensureDatalists() {
  for (const key of ['type', 'color', 'thickness']) {
    const values = new Map();
    for (const r of stockOf()) {
      const v = String(r[key] ?? '').trim();
      if (v && !values.has(norm(v))) values.set(norm(v), v);
    }
    $(`#dl-${key}`).replaceChildren(...[...values.values()].map((v) => el('option', { value: v })));
  }
}

// ---------- Cargar / editar ítem ----------

let editing = null; // { row (original o null), draft }

function openItemDialog(row, preset) {
  const m = M();
  const lot = viewLot();
  const base = row ?? {
    lotId: lot === 'all' ? lotsOf()[0].id : lot,
    kind: 'full',
    quantity: 1,
    note: '',
    ...Object.fromEntries(m.attrs.map((a) => [a.key, preset?.[a.key] ?? ''])),
  };
  editing = { row, draft: { ...base, kind: kindOf(base) } };
  $('#item-title').textContent = row ? `Editar ${m.item}` : `Agregar ${m.item}`;
  $('#item-delete').hidden = !row;
  $('#item-save-more').hidden = !!row;
  $('#item-error').hidden = true;
  renderItemFields();
  $('#item-dlg').showModal();
  const first = [...$('#item-fields').querySelectorAll('input')].find((i) => i.value === '' && i.type !== 'checkbox');
  first?.focus();
}

function renderItemFields() {
  const m = M();
  const d = editing.draft;
  const box = $('#item-fields');
  const bind = (input, key, number) =>
    input.addEventListener('input', () => {
      d[key] = number ? (input.value === '' ? '' : Number(input.value)) : input.value;
    });
  const fields = [];

  if (lotsOf().length > 1) {
    const sel = el('select', {}, ...lotsOf().map((l) => el('option', { value: l.id, text: l.name })));
    sel.value = d.lotId;
    sel.addEventListener('change', () => (d.lotId = sel.value));
    fields.push(el('label', { class: 'field' }, 'Lote', sel));
  }
  for (const a of m.attrs) {
    const input = el('input', {
      type: a.number ? 'number' : 'text',
      value: d[a.key] ?? '',
      list: `dl-${a.key}`,
      inputmode: a.number ? 'decimal' : null,
      autocapitalize: 'sentences',
      placeholder: a.number ? 'mm' : 'Escribí o elegí uno cargado',
    });
    bind(input, a.key, a.number);
    fields.push(el('label', { class: 'field' }, a.label, input));
  }
  const dimInputs = m.dims.map((dim) => {
    const input = el('input', { type: 'number', min: 0, inputmode: 'decimal', value: d[dim.key] ?? '', placeholder: 'mm' });
    bind(input, dim.key, true);
    return el('label', { class: 'field' }, `${dim.label} (mm)${m.oneD ? ' · exterior' : ''}`, input);
  });
  fields.push(dimInputs.length === 2 ? el('div', { class: 'dims-row' }, dimInputs[0], el('span', { class: 'x', text: '×' }), dimInputs[1]) : dimInputs[0]);

  const seg = el(
    'div',
    { class: 'seg', role: 'group' },
    ...KINDS.map((k) =>
      el('button', {
        type: 'button',
        text: kindLabel(mat(), k),
        'aria-pressed': String(d.kind === k),
        onclick: (e) => {
          d.kind = k;
          for (const b of e.currentTarget.parentElement.children) b.setAttribute('aria-pressed', String(b === e.currentTarget));
        },
      }),
    ),
  );
  fields.push(el('div', { class: 'field' }, 'Es', seg));

  const unlimited = isUnlimited(d.quantity);
  const qtyBox = el('div');
  const drawQty = () => qtyBox.replaceChildren(stepper(isUnlimited(d.quantity) ? 1 : d.quantity, (v) => (d.quantity = v), { min: 0, disabled: isUnlimited(d.quantity) }));
  drawQty();
  const unl = el('input', { type: 'checkbox' });
  unl.checked = unlimited;
  unl.addEventListener('change', () => {
    d.quantity = unl.checked ? '' : 1;
    drawQty();
  });
  fields.push(el('div', { class: 'field' }, 'Cantidad', el('div', { class: 'row' }, qtyBox, el('label', { class: 'check-line' }, unl, 'Sin límite'))));

  const note = el('input', { type: 'text', value: d.note ?? '', placeholder: 'Opcional', autocapitalize: 'sentences' });
  bind(note, 'note');
  fields.push(el('label', { class: 'field' }, 'Nota', note));
  box.replaceChildren(...fields);
}

/** Otra fila igual (mismo lote, tipo, medida, etiqueta y nota) para apilar la cantidad. */
function findTwin(row) {
  const m = mat();
  const k = keyOf(m, row);
  const s = sizeOf(m, row);
  return stockOf().find((r) => {
    if (r === row || r.lotId !== row.lotId || kindOf(r) !== kindOf(row) || keyOf(m, r) !== k) return false;
    const t = sizeOf(m, r);
    return t.w === s.w && t.h === s.h && norm(r.note) === norm(row.note);
  });
}

function saveItem(keepOpen) {
  const m = M();
  const d = editing.draft;
  for (const a of m.attrs) if (!a.number && typeof d[a.key] === 'string') d[a.key] = d[a.key].trim().replace(/\s+/g, ' ');
  d.note = String(d.note ?? '').trim();
  if (!isComplete(mat(), d)) {
    const err = $('#item-error');
    err.textContent = `Completá ${[...m.attrs.map((a) => a.label.toLowerCase()), 'las medidas'].join(', ')}.`;
    err.hidden = false;
    return;
  }
  let target = editing.row;
  if (target) Object.assign(target, d);
  else {
    target = { id: uid(), ...d };
    stockOf().push(target);
  }
  setKind(target, d.kind);
  const twin = findTwin(target);
  if (twin) {
    twin.quantity = isUnlimited(twin.quantity) || isUnlimited(target.quantity) ? '' : (Number(twin.quantity) || 0) + (Number(target.quantity) || 0);
    state.stock[mat()] = stockOf().filter((r) => r !== target);
    target = twin;
  }
  openTypes.add(keyOf(mat(), target));
  if (viewLot() !== 'all') state.viewLot[mat()] = target.lotId;
  save();
  renderStock();
  if (keepOpen) {
    const next = { ...d, quantity: 1, note: '' };
    for (const dim of m.dims) next[dim.key] = '';
    editing = { row: null, draft: next };
    renderItemFields();
    $('#item-fields').querySelector('input[placeholder="mm"]')?.focus();
  } else {
    $('#item-dlg').close();
  }
}

$('#item-form').addEventListener('submit', (e) => {
  e.preventDefault();
  saveItem(false);
});
$('#item-save-more').addEventListener('click', () => saveItem(true));
$('#item-cancel').addEventListener('click', () => $('#item-dlg').close());
$('#item-delete').addEventListener('click', (e) =>
  confirmTap(e.currentTarget, '¿Seguro? Tocá de nuevo', () => {
    state.stock[mat()] = stockOf().filter((r) => r !== editing.row);
    save();
    $('#item-dlg').close();
    renderStock();
  }),
);

// ---------- Lotes ----------

let editingLot = null;

function openLotDialog(lot) {
  editingLot = lot;
  $('#lot-title').textContent = lot ? 'Lote' : 'Nuevo lote';
  $('#lot-name').value = lot ? lot.name : `Lote ${lotsOf().length + 1}`;
  $('#lot-delete').hidden = !lot;
  $('#lot-delete').textContent = 'Borrar lote';
  $('#lot-delete-box').replaceChildren(
    lot ? el('p', { class: 'hint small', text: 'Borrar el lote borra también todo su stock.' }) : '',
  );
  $('#lot-dlg').showModal();
  $('#lot-name').select();
}

$('#lot-add').addEventListener('click', () => openLotDialog(null));
$('#lot-edit').addEventListener('click', () => openLotDialog(lotsOf().find((l) => l.id === viewLot())));
$('#lot-cancel').addEventListener('click', () => $('#lot-dlg').close());
$('#lot-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = $('#lot-name').value.trim();
  if (!name) return;
  if (editingLot) editingLot.name = name;
  else {
    const lot = { id: uid(), name };
    lotsOf().push(lot);
    state.viewLot[mat()] = lot.id;
  }
  save();
  $('#lot-dlg').close();
  renderStock();
});
$('#lot-delete').addEventListener('click', (e) =>
  confirmTap(e.currentTarget, '¿Seguro? Tocá de nuevo', () => {
    const id = editingLot.id;
    state.lots[mat()] = lotsOf().filter((l) => l.id !== id);
    state.stock[mat()] = stockOf().filter((r) => r.lotId !== id);
    ensureLot(mat());
    save();
    $('#lot-dlg').close();
    renderStock();
  }),
);

// ---------- Cortar ----------

const CUT_HINTS = {
  glass: '"Girar" deja rotar la pieza para aprovechar mejor la hoja.',
  aluminum: 'Largo exterior, de punta a punta, y cómo va cortada en cada extremo.',
  melamine: 'Largo = sentido de la veta. Marcá "Veta" si la pieza no se puede girar.',
};

function lotsWithStock() {
  return lotsOf().filter((l) => stockOf().some((r) => r.lotId === l.id && isComplete(mat(), r)));
}

/** Tipos disponibles en el lote elegido para cortar. */
function cutTypes() {
  const lot = state.cutLot[mat()];
  const map = new Map();
  for (const r of stockOf()) {
    if ((lot !== 'all' && r.lotId !== lot) || !isComplete(mat(), r)) continue;
    const k = keyOf(mat(), r);
    if (!map.has(k)) map.set(k, { key: k, label: labelOf(mat(), r), row: r });
  }
  return [...map.values()].sort((a, b) => a.label.localeCompare(b.label, 'es', { numeric: true }));
}

function renderCut() {
  const m = M();
  // Lote
  const lots = lotsWithStock();
  let options;
  if (!lots.length) options = [['all', '–']];
  else if (lots.length === 1) options = [[lots[0].id, lots[0].name]];
  else options = [['all', 'Todos los lotes'], ...lots.map((l) => [l.id, l.name])];
  const lotSel = $('#cut-lot');
  lotSel.replaceChildren(...options.map(([v, t]) => el('option', { value: v, text: t })));
  lotSel.disabled = options.length === 1;
  lotSel.value = options.some(([v]) => v === state.cutLot[mat()]) ? state.cutLot[mat()] : options[0][0];
  state.cutLot[mat()] = lotSel.value;

  // Tipo
  $('#cut-type-label').textContent = m.typeLabel;
  const types = cutTypes();
  const typeSel = $('#cut-type');
  typeSel.replaceChildren(...types.map((t) => el('option', { value: t.key, text: t.label })));
  typeSel.disabled = !types.length;
  if (!types.some((t) => t.key === state.cutType[mat()])) state.cutType[mat()] = types[0]?.key ?? '';
  typeSel.value = state.cutType[mat()];

  $('#cut-empty').hidden = types.length > 0;
  $('#cut-empty').textContent = `Primero cargá ${m.item === 'melamina' ? 'melaminas' : `los ${ITEM_PLURAL[m.item]}`} en la sección Stock.`;
  $('#cut-form').hidden = !types.length;
  $('#cut-hint').textContent = CUT_HINTS[mat()];
  if (types.length && !state.pieces[mat()].length) newPiece();
  renderPieces();
}

$('#cut-lot').addEventListener('change', (e) => {
  state.cutLot[mat()] = e.target.value;
  save();
  $('#results').replaceChildren();
  renderCut();
});
$('#cut-type').addEventListener('change', (e) => {
  state.cutType[mat()] = e.target.value;
  save();
  $('#results').replaceChildren();
});

const letter = (i) => (i < 26 ? String.fromCharCode(65 + i) : letter(Math.floor(i / 26) - 1) + String.fromCharCode(65 + (i % 26)));

function pieceCard(p, i) {
  const m = M();
  const field = (key, placeholder, cls = '') => {
    const input = el('input', { type: 'number', min: 0, inputmode: 'decimal', placeholder, value: p[key] ?? '', class: cls, 'aria-label': placeholder });
    input.addEventListener('input', () => {
      p[key] = input.value === '' ? '' : Number(input.value);
      save();
    });
    return input;
  };
  const text = (key, placeholder) => {
    const input = el('input', { type: 'text', placeholder, value: p[key] ?? '', autocapitalize: 'sentences', 'aria-label': placeholder });
    input.addEventListener('input', () => {
      p[key] = input.value;
      save();
    });
    return input;
  };

  let dims;
  if (m.oneD) {
    const sel = el('select', { 'aria-label': 'Corte' }, ...CUT_ANGLES.map((a) => el('option', { value: a, text: `${a.replace('/', '° / ')}°` })));
    sel.value = p.angle ?? '90/90';
    sel.addEventListener('change', () => {
      p.angle = sel.value;
      save();
    });
    dims = el('div', { class: 'dims one' }, field('length', 'Largo ext.'), sel);
  } else {
    const [a, b] = m.dims;
    dims = el('div', { class: 'dims' }, field(a.key, a.label), el('span', { class: 'x', text: '×' }), field(b.key, b.label));
  }

  const ctrl = el(
    'div',
    { class: 'ctrl' },
    el('span', { class: 'lbl', text: 'Cant.' }),
    stepper(p.quantity ?? 1, (v) => {
      p.quantity = v;
      save();
    }, { min: 1 }),
  );
  if (m.turn) {
    const cb = el('input', { type: 'checkbox' });
    cb.checked = !!(p[m.turn.key] ?? m.turn.default);
    cb.addEventListener('change', () => {
      p[m.turn.key] = cb.checked;
      save();
    });
    ctrl.append(el('label', { class: 'chip-toggle' }, cb, m.turn.key === 'rotate' ? 'Girar' : 'Veta'));
  }
  ctrl.append(
    el('button', {
      type: 'button',
      class: 'del danger',
      text: '🗑',
      'aria-label': 'Quitar medida',
      onclick: () => {
        state.pieces[mat()] = state.pieces[mat()].filter((x) => x !== p);
        save();
        renderPieces();
      },
    }),
  );

  return el(
    'div',
    { class: 'piece', 'data-id': p.id },
    el('span', { class: 'letter', text: letter(i) }),
    el('div', { class: 'piece-body' }, dims, ctrl, el('div', { class: 'texts' }, text('name', 'Nombre (opcional)'), text('note', 'Observación'))),
  );
}

function renderPieces() {
  $('#piece-list').replaceChildren(...state.pieces[mat()].map(pieceCard));
}

function newPiece() {
  const m = M();
  const list = state.pieces[mat()];
  const prev = list.at(-1);
  const p = { id: uid(), quantity: 1, name: '', note: '' };
  for (const d of m.dims) p[d.key] = '';
  if (m.turn) p[m.turn.key] = prev?.[m.turn.key] ?? m.turn.default;
  if (m.oneD) p.angle = prev?.angle ?? '90/90';
  list.push(p);
  save();
  return p;
}

$('#add-piece').addEventListener('click', () => {
  const p = newPiece();
  renderPieces();
  document.querySelector(`.piece[data-id="${p.id}"] input`)?.focus();
});

$('#clear-pieces').addEventListener('click', (e) =>
  confirmTap(e.currentTarget, '¿Borrar todo? Tocá de nuevo', () => {
    state.pieces[mat()] = [];
    newPiece();
    renderPieces();
    $('#results').replaceChildren();
  }),
);

$('#run').addEventListener('click', run);

// ---------- Resultados ----------

const MODE_INFO = {
  waste: { title: () => 'Menos desperdicio', text: 'Lo que se tira es lo mínimo.' },
  remnants: { title: () => 'Sobrantes primero', text: 'Gasta primero los sobrantes.' },
  fewer: { title: (m) => `Menos ${m.units}`, text: 'Más piezas en cada una.' },
};

let lastRun = null;

function run() {
  const m = mat();
  const type = cutTypes().find((t) => t.key === state.cutType[m]);
  if (!type) return;
  // Todas las piezas de la lista son del tipo elegido.
  const pieces = state.pieces[m].map((p) => {
    const q = { ...p };
    for (const a of M().attrs) q[a.key] = type.row[a.key];
    return q;
  });
  const input = toOptimizer(m, stockOf(), pieces, state.settings[m], state.cutLot[m]);
  if (!input.pieces.length) {
    $('#results').replaceChildren(el('div', { class: 'card' }, el('p', { class: 'warn', text: 'Completá al menos una medida.' })));
    return;
  }
  lastRun = {
    material: m,
    lotId: state.cutLot[m],
    typeLabel: type.label,
    pieces: new Map(pieces.map((p) => [p.id, p])),
    input,
    options: optimizeOptions(input),
    selected: 0,
  };
  renderResults();
  $('#results').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function optionTitle(opt) {
  return opt.modes.map((mode) => MODE_INFO[mode].title(MATERIALS[lastRun.material])).join(' · ');
}

function pieceText(p, m) {
  const piece = lastRun.pieces.get(p.pieceId);
  return { size: sizeText(m, p.w, p.h), name: String(piece?.name ?? '').trim(), rotated: p.rotated };
}

function sheetTitle(s, i, m) {
  const origin = s.fromJob ? 'sobrante de este mismo corte' : kindLabel(m, kindOf(s.source)).toLowerCase();
  const lot = lastRun.lotId === 'all' && !s.fromJob ? ` · lote ${lotName(s.source.lotId, m)}` : '';
  return `#${i + 1} · Sale de: ${origin} ${sizeText(m, s.width, s.height)} mm${lot}`;
}

function sheetMeta(s, m) {
  return `${plural(s.placements.length, 'pieza', 'piezas')} · aprovechado ${pct(s.placedArea, s.sheetArea)} · ${plural(s.remnants.filter((r) => !r.consumed).length, 'sobrante', 'sobrantes')} (${amountText(m, s.remnantArea)}) · desperdicio ${amountText(m, s.wasteArea)}`;
}

function svgEl(tag, attrs, text) {
  const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text !== undefined) e.textContent = text;
  return e;
}

/** Texto centrado en un rectángulo, achicado para que entre; si queda ilegible no se dibuja. */
function fitLabel(svg, x, y, w, h, lines, maxFont, color, chip) {
  const longest = Math.max(...lines.map((l) => l.length));
  const size = Math.min(maxFont, (w * 0.86) / (longest * 0.62), (h * 0.8) / (lines.length * 1.25));
  if (size < maxFont * 0.3) return;
  if (chip) {
    // Fondo detrás del texto para que se lea sobre el rayado.
    const cw = longest * size * 0.64 + size * 0.7;
    const ch = lines.length * size * 1.2 + size * 0.35;
    svg.append(svgEl('rect', { x: x + w / 2 - cw / 2, y: y + h / 2 - ch / 2, width: cw, height: ch, rx: size * 0.3, fill: chip, 'fill-opacity': 0.92 }));
  }
  lines.forEach((line, i) => {
    const dy = (i - (lines.length - 1) / 2) * size * 1.2;
    svg.append(svgEl('text', { x: x + w / 2, y: y + h / 2 + dy, 'font-size': size, 'text-anchor': 'middle', 'dominant-baseline': 'central', fill: color }, line));
  });
}

function dimension(svg, x1, y1, x2, y2, label, font, vertical) {
  const stroke = font / 9;
  const c = '#a3a3aa';
  svg.append(svgEl('line', { x1, y1, x2, y2, stroke: c, 'stroke-width': stroke }));
  const t = font * 0.35;
  if (vertical) {
    svg.append(svgEl('line', { x1: x1 - t, y1, x2: x1 + t, y2: y1, stroke: c, 'stroke-width': stroke }));
    svg.append(svgEl('line', { x1: x2 - t, y1: y2, x2: x2 + t, y2, stroke: c, 'stroke-width': stroke }));
    const cx = x1 - font * 0.6;
    const cy = (y1 + y2) / 2;
    svg.append(svgEl('text', { x: cx, y: cy, 'font-size': font, 'text-anchor': 'middle', 'dominant-baseline': 'central', fill: '#f0f0f1', transform: `rotate(-90 ${cx} ${cy})` }, label));
  } else {
    svg.append(svgEl('line', { x1, y1: y1 - t, x2: x1, y2: y1 + t, stroke: c, 'stroke-width': stroke }));
    svg.append(svgEl('line', { x1: x2, y1: y2 - t, x2, y2: y2 + t, stroke: c, 'stroke-width': stroke }));
    svg.append(svgEl('text', { x: (x1 + x2) / 2, y: y1 - font * 0.6, 'font-size': font, 'text-anchor': 'middle', 'dominant-baseline': 'central', fill: '#f0f0f1' }, label));
  }
}

// Colores del dibujo: la hoja de origen clara, piezas naranja, sobrantes verde y desperdicio rojo rayado.
const PLAN_COLORS = {
  sheet: { glass: '#cfe6ef', aluminum: '#d7dade', melamine: '#ead2b0' },
  piece: '#f07c1e',
  pieceText: '#1a0d00',
  remnant: '#3fae5a',
  remnantText: '#ffffff',
  waste: '#d9483b',
};

let patternSeq = 0;

function drawPlan(s, m, pieceInfo) {
  const oneD = MATERIALS[m].oneD;
  const W = s.width;
  const H = oneD ? W * 0.075 : s.height;
  const big = Math.max(W, H);
  const font = oneD ? H * 0.5 : big * 0.05;
  const margin = font * 2;
  const svg = svgEl('svg', {
    viewBox: oneD ? `${-W * 0.01} ${-margin} ${W * 1.02} ${H + margin + font * 0.3}` : `${-margin} ${-margin} ${W + margin * 1.15} ${H + margin * 1.15}`,
    role: 'img',
    'aria-label': 'Plan de corte',
    preserveAspectRatio: 'xMidYMid meet',
  });
  const stroke = oneD ? H / 30 : big / 400;

  // Rayado rojo para el desperdicio.
  const pid = `waste-${++patternSeq}`;
  const step = oneD ? H * 0.35 : big / 45;
  const pattern = svgEl('pattern', { id: pid, width: step, height: step, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' });
  pattern.append(svgEl('rect', { width: step, height: step, fill: '#f6d3ce' }), svgEl('line', { x1: 0, y1: 0, x2: 0, y2: step, stroke: PLAN_COLORS.waste, 'stroke-width': step * 0.35 }));
  const defs = svgEl('defs', {});
  defs.append(pattern);
  svg.append(defs);

  // La hoja o barra de donde sale el corte: todo lo que no es pieza ni sobrante se tira.
  svg.append(svgEl('rect', { x: 0, y: 0, width: W, height: H, fill: `url(#${pid})` }));
  dimension(svg, 0, -margin * 0.45, W, -margin * 0.45, `${Math.round(W)}`, font * 0.9, false);
  if (!oneD) dimension(svg, -margin * 0.45, 0, -margin * 0.45, H, `${Math.round(H)}`, font * 0.9, true);

  const Y = (v) => (oneD ? 0 : v);
  const HH = (v) => (oneD ? H : v);

  for (const r of s.scraps) {
    svg.append(svgEl('rect', { x: r.x, y: Y(r.y), width: r.w, height: HH(r.h), fill: 'none', stroke: PLAN_COLORS.waste, 'stroke-width': stroke }));
    fitLabel(svg, r.x, Y(r.y), r.w, HH(r.h), oneD ? [sizeText(m, r.w, r.h)] : ['desperdicio', sizeText(m, r.w, r.h)], font * 0.8, '#8a1b10', '#ffffff');
  }
  for (const r of s.remnants) {
    svg.append(svgEl('rect', { x: r.x, y: Y(r.y), width: r.w, height: HH(r.h), fill: PLAN_COLORS.remnant, stroke: '#ffffff', 'stroke-width': stroke, 'stroke-dasharray': `${stroke * 5} ${stroke * 3}` }));
    const title = r.consumed ? 'se vuelve a usar' : 'Sobrante';
    fitLabel(svg, r.x, Y(r.y), r.w, HH(r.h), oneD ? [`${title} ${sizeText(m, r.w, r.h)}`] : [title, sizeText(m, r.w, r.h)], font, PLAN_COLORS.remnantText);
  }
  for (const p of s.placements) {
    const info = pieceInfo(p);
    const attrs = { fill: PLAN_COLORS.piece, stroke: '#1a0d00', 'stroke-width': stroke };
    if (oneD && info.angle && info.angle !== '90/90') {
      const d = Math.min(H * 0.8, p.w / 4);
      const r = info.angle === '45/45' ? d : 0;
      svg.append(svgEl('polygon', { ...attrs, points: `${p.x},0 ${p.x + p.w},0 ${p.x + p.w - r},${H} ${p.x + d},${H}` }));
    } else {
      svg.append(svgEl('rect', { ...attrs, x: p.x, y: Y(p.y), width: p.w, height: HH(p.h) }));
    }
    const size = `${info.size}${info.rotated ? ' ↻' : ''}`;
    const lines = oneD ? [info.name ? `${info.name} ${size}` : size] : info.name ? [info.name, size] : [size];
    fitLabel(svg, p.x, Y(p.y), p.w, HH(p.h), lines, font, PLAN_COLORS.pieceText);
  }
  svg.append(svgEl('rect', { x: 0, y: 0, width: W, height: H, fill: 'none', stroke: '#ffffff', 'stroke-width': stroke * 1.5 }));
  return el('div', { class: `plan-box${oneD ? ' bar' : ''}` }, svg);
}

function unplacedText(res, m) {
  const def = MATERIALS[m];
  const counts = new Map();
  for (const u of res.unplaced) {
    const piece = lastRun.pieces.get(u.pieceId);
    const reason = u.reason === 'no-stock' ? 'no hay stock en el lote elegido' : `no entra en ninguna ${def.unit} disponible`;
    const name = String(piece?.name ?? '').trim();
    const k = `${name ? `${name} ` : ''}${sizeText(m, u.w, u.h)}: ${reason}`;
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  return [...counts].map(([k, n]) => `${n} × ${k}`).join(' · ');
}

function renderResults() {
  const { options, material: m } = lastRun;
  const def = MATERIALS[m];
  const card = el('div', { class: 'card' });
  card.append(
    el('h2', { class: 'title', text: options.length > 1 ? 'Opciones de corte' : 'Plan de corte' }),
    el('p', { class: 'hint small', text: options.length > 1 ? 'Tocá la que más te convenga y confirmala.' : 'Todas las formas de calcular dan el mismo corte.' }),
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
            el('span', { class: 'o-title' }, optionTitle(opt), opt.modes.includes('waste') ? el('span', { class: 'badge', text: '★' }) : null),
            el('span', { class: 'o-waste', text: amountText(m, t.wasteArea) }),
            el('span', { class: 'o-line', text: `desperdicio · ${pct(t.wasteArea, t.usedArea)}` }),
            el('span', { class: 'o-line', text: `${t.fullUsed} ${t.fullUsed === 1 ? def.unit : def.units} · ${t.remnantsUsed} sobr. · vuelven ${t.remnantCount}` }),
            opt.result.unplaced.length ? el('span', { class: 'o-line warn', text: `${opt.result.unplaced.length} sin lugar` }) : null,
          );
        }),
      ),
    );
  }

  const opt = options[lastRun.selected];
  const res = opt.result;
  const t = res.totals;
  const placed = res.sheets.reduce((a, s) => a + s.placements.length, 0);
  const stat = (k, v) => el('span', {}, el('b', { text: v }), ` ${k}`);
  card.append(
    el(
      'div',
      { class: 'stats' },
      stat(placed === 1 ? 'pieza' : 'piezas', String(placed)),
      stat(t.fullUsed === 1 ? def.unit : def.units, String(t.fullUsed)),
      stat('sobr. usados', String(t.remnantsUsed)),
      stat('vuelven al stock', `${t.remnantCount} (${amountText(m, t.remnantArea)})`),
      stat('desperdicio', `${amountText(m, t.wasteArea)} · ${pct(t.wasteArea, t.usedArea)}`),
    ),
  );
  if (res.unplaced.length) card.append(el('p', { class: 'warn', text: `Sin colocar: ${unplacedText(res, m)}` }));

  if (res.sheets.length) {
    const actions = el('div', { class: 'res-actions' });
    actions.append(
      el('button', { type: 'button', class: 'primary', text: 'Confirmar este corte', onclick: () => confirmCut(opt, actions) }),
      el('button', { type: 'button', text: 'PDF', onclick: (e) => sharePlan(buildPlan(opt), e.currentTarget) }),
    );
    card.append(actions);
  }
  card.append(
    el(
      'div',
      { class: 'legend' },
      el('span', { class: 'l-piece', text: 'Pieza' }),
      el('span', { class: 'l-remnant', text: 'Sobrante (vuelve al stock)' }),
      el('span', { class: 'l-waste', text: 'Desperdicio' }),
    ),
  );
  res.sheets.forEach((s, i) => {
    const info = (p) => ({ ...pieceText(p, m), angle: def.oneD ? lastRun.pieces.get(p.pieceId)?.angle : null });
    card.append(el('div', { class: 'sheet' }, el('h3', { text: sheetTitle(s, i, m) }), el('div', { class: 'meta', text: sheetMeta(s, m) }), drawPlan(s, m, info)));
  });
  $('#results').replaceChildren(card);
}

function confirmCut(opt, actions) {
  const m = lastRun.material;
  const res = opt.result;
  const note = `Sobrante del ${today()}`;
  state.stock[m] = applyCut(state.stock[m], res, uid, (src, w, h) => makeRemnant(m, src, w, h, note));
  // Quedan en la lista sólo las piezas que no entraron.
  const pending = new Map();
  for (const u of res.unplaced) pending.set(u.pieceId, (pending.get(u.pieceId) || 0) + 1);
  state.pieces[m] = state.pieces[m].filter((p) => pending.has(p.id)).map((p) => ({ ...p, quantity: pending.get(p.id) }));

  const plan = buildPlan(opt);
  state.history.unshift({
    id: uid(),
    at: new Date().toISOString(),
    material: m,
    typeLabel: lastRun.typeLabel,
    pieces: res.sheets.reduce((a, s) => a + s.placements.length, 0),
    waste: amountText(m, res.totals.wasteArea),
    plan,
  });
  state.history = state.history.slice(0, 200);
  save();
  renderPieces();
  const def = MATERIALS[m];
  const t = res.totals;
  actions.replaceChildren(
    el('p', {
      class: 'ok',
      style: 'grid-column:1/-1;margin:0',
      text: `Listo. Se descontaron ${plural(t.fullUsed, def.unit, def.units)} y ${plural(t.remnantsUsed, 'sobrante', 'sobrantes')}, y se agregaron ${plural(t.remnantCount, 'sobrante nuevo', 'sobrantes nuevos')} al stock. Quedó guardado en el Historial.`,
    }),
    el('button', { type: 'button', text: 'Ver stock', onclick: () => showTab('stock') }),
    el('button', { type: 'button', text: 'PDF', onclick: (e) => sharePlan(plan, e.currentTarget) }),
  );
}

// ---------- PDF ----------

function buildPlan(opt) {
  const m = lastRun.material;
  const def = MATERIALS[m];
  const res = opt.result;
  const t = res.totals;
  const turnLabel = def.oneD ? 'Corte' : def.turn ? (def.turn.key === 'rotate' ? 'Girar' : 'Veta') : null;
  const rows = lastRun.input.pieces.map((ip) => {
    const p = lastRun.pieces.get(ip.id);
    const turn = def.oneD ? `${(p.angle ?? '90/90').replace('/', '°/')}°` : def.turn ? ((p[def.turn.key] ?? def.turn.default) ? 'Sí' : 'No') : null;
    return [p.name || '–', sizeText(m, ip.width, ip.height), String(ip.quantity), ...(turnLabel ? [turn] : []), p.note || ''];
  });
  return {
    title: 'Plan de corte',
    subtitle: today(),
    info: [
      ['Material', `${def.name} · ${lastRun.typeLabel}`],
      ['Lote', lotName(lastRun.lotId, m)],
      ['Opción', optionTitle(opt)],
    ],
    summary: [
      ['Piezas cortadas', String(res.sheets.reduce((a, s) => a + s.placements.length, 0))],
      [`${cap(def.units)} del stock`, `${t.fullUsed} enteras · ${t.remnantsUsed} sobr.`],
      ['Sobrantes que vuelven', `${t.remnantCount} · ${amountText(m, t.remnantArea)}`],
      ['Desperdicio real', `${amountText(m, t.wasteArea)} (${pct(t.wasteArea, t.usedArea)})`],
    ],
    warning: res.unplaced.length ? `Sin colocar: ${unplacedText(res, m)}` : '',
    columns: [
      { label: 'Nombre', width: 3 },
      { label: `Medida${def.oneD ? ' ext.' : ''}`, width: 2 },
      { label: 'Cant.', width: 1 },
      ...(turnLabel ? [{ label: turnLabel, width: 1.3 }] : []),
      { label: 'Observación', width: 4 },
    ],
    rows,
    sheets: res.sheets.map((s, i) => ({
      title: sheetTitle(s, i, m),
      meta: sheetMeta(s, m),
      oneD: def.oneD,
      width: s.width,
      height: s.height,
      placements: s.placements.map((p) => {
        const info = pieceText(p, m);
        return { x: p.x, y: p.y, w: p.w, h: p.h, label: `${info.name ? `${info.name} ` : ''}${info.size}${info.rotated ? ' (girada)' : ''}`, angle: def.oneD ? lastRun.pieces.get(p.pieceId)?.angle : null };
      }),
      remnants: s.remnants.map((r) => ({ x: r.x, y: r.y, w: r.w, h: r.h, label: `${r.consumed ? 'se vuelve a usar' : 'Sobrante'} ${sizeText(m, r.w, r.h)}` })),
      scraps: s.scraps.map((r) => ({ x: r.x, y: r.y, w: r.w, h: r.h, label: sizeText(m, r.w, r.h) })),
    })),
  };
}

async function logoBytes() {
  try {
    const r = await fetch('icons/logo-mark.jpg');
    return r.ok ? new Uint8Array(await r.arrayBuffer()) : null;
  } catch {
    return null;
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

async function sharePlan(plan, button) {
  button.disabled = true;
  try {
    const bytes = planPdf({ ...plan, logo: await logoBytes() });
    const filename = `plan-de-corte-${new Date().toISOString().slice(0, 10)}.pdf`;
    const file = new File([bytes], filename, { type: 'application/pdf' });
    if (androidApp) androidApp.shareFile(await toBase64(file), filename, 'application/pdf');
    else if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: 'Plan de corte' }).catch(() => {});
    else await download(file, filename);
  } finally {
    button.disabled = false;
  }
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

// ---------- Historial ----------

const openHistory = new Set();

function renderHistory() {
  const list = state.history.filter((h) => h.material === mat());
  $('#history-count').textContent = list.length ? plural(list.length, 'corte', 'cortes') : '';
  const box = $('#history-list');
  if (!list.length) {
    box.replaceChildren(el('p', { class: 'hint', text: 'Todavía no confirmaste ningún corte. Cuando confirmes uno, queda guardado acá con su plan.' }));
    return;
  }
  box.replaceChildren(
    ...list.map((h) => {
      const d = new Date(h.at);
      const when = `${d.toLocaleDateString('es-AR')} ${d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })}`;
      const open = openHistory.has(h.id);
      const card = el(
        'section',
        { class: 'hist' },
        el(
          'button',
          { type: 'button', class: 'hist-head', 'aria-expanded': String(open), onclick: () => (open ? openHistory.delete(h.id) : openHistory.add(h.id), renderHistory()) },
          el('span', { class: 'h1' }, el('span', { text: h.typeLabel }), el('span', { text: when })),
          el('span', { class: 'h2', text: `${plural(h.pieces, 'pieza', 'piezas')} · desperdicio ${h.waste}` }),
        ),
      );
      if (open) {
        const info = Object.fromEntries(h.plan.info);
        card.append(
          el(
            'div',
            { class: 'hist-body' },
            el('p', { class: 'hint small', text: `Lote: ${info.Lote} · ${info['Opción']}` }),
            el('ul', {}, ...h.plan.rows.map((r) => el('li', { text: `${r[2]} × ${r[1]}${r[0] !== '–' ? ` · ${r[0]}` : ''}${r.at(-1) ? ` · ${r.at(-1)}` : ''}` }))),
            el(
              'div',
              { class: 'row' },
              el('button', { type: 'button', class: 'primary', text: 'Compartir PDF', onclick: (e) => sharePlan(h.plan, e.currentTarget) }),
              el('button', {
                type: 'button',
                class: 'danger',
                text: 'Borrar',
                onclick: (e) =>
                  confirmTap(e.currentTarget, '¿Seguro?', () => {
                    state.history = state.history.filter((x) => x !== h);
                    save();
                    renderHistory();
                  }),
              }),
            ),
          ),
        );
      }
      return card;
    }),
  );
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
  box.append(el('label', { class: 'check-line' }, reuse, 'Usar en el mismo trabajo los sobrantes que van saliendo'));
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
    else if (Array.isArray(data.stock)) incoming = normalize(migrateV1(data));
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
    { target: '#mat-nav', title: 'Materiales', text: 'Acá cambiás entre los materiales que usás. Cada uno tiene su propio stock y su configuración.' },
    {
      target: '.bottom-nav [data-tab="stock"]',
      before: () => showTab('stock'),
      title: 'Stock',
      text: `Acá está todo lo que tenés en el taller, agrupado por tipo. Tocás un tipo y ves todas sus medidas con su etiqueta: ${m.unit} o sobrante.`,
    },
    { target: '#lot-bar', title: 'Lotes', text: 'El stock se puede separar en lotes (por proveedor, obra o lugar). Con ✎ le cambiás el nombre y con ＋ creás otro.' },
    { target: '#add-item', title: 'Cargar', text: 'Tocás acá, escribís el tipo y la medida y guardás. Si ya tenés esa misma medida del mismo tipo, se suma a la cantidad.' },
    {
      target: '.bottom-nav [data-tab="cut"]',
      before: () => showTab('cut'),
      title: 'Cortar',
      text: `Elegís ${m.typeLabel.toLowerCase()} y cargás las medidas que necesitás, con nombre y observación si querés.`,
    },
    {
      target: '#run',
      title: 'Opciones de corte',
      text: 'La app te muestra varias formas de cortar con el desperdicio de cada una y el dibujo con las medidas. Elegís la que te conviene, la confirmás y los sobrantes vuelven solos al stock.',
    },
    { target: '.bottom-nav [data-tab="history"]', title: 'Historial', text: 'Cada corte que confirmás queda guardado acá, con su plan en PDF para volver a mandarlo.' },
    { target: '#gear', title: 'Configuración', text: 'En la ruedita ponés el grosor del corte, el despunte y desde qué medida un sobrante sirve. Cada material tiene la suya.' },
    { target: '#menu-btn', title: 'Menú', text: 'Acá elegís qué materiales usás, hacés copias de seguridad y podés volver a ver esta guía.' },
  ];
  startTour(steps, () => showTab('stock'));
}

// ---------- Inicio ----------

for (const m of MATERIAL_IDS) if (state.enabled[m] || state.stock[m].length) ensureLot(m);
save();

if (enabledList().length) renderAll();
if (!state.onboarded || !enabledList().length) showWelcome();

// Instalable y usable sin conexión cuando se sirve como página web.
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
