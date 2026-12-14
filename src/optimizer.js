// Optimizador de cortes para planchas (vidrio, melamina) y barras (perfiles de aluminio).
//
// Idea central: no basta con elegir la plancha que deja menos sobrante.
// Un sobrante grande puede volver al stock como retazo útil, mientras que
// un sobrante chico es desperdicio. Por eso cada plancha o barra candidata se
// evalúa por el DESPERDICIO REAL (lo que no se coloca ni sirve como retazo).
//
// Las barras se tratan como planchas de alto 1: el "área" es el largo.

const EPS = 1e-6;

export function isUsefulRemnant(w, h, settings) {
  const a = settings.minRemnantWidth ?? 0;
  const b = settings.minRemnantHeight ?? 0;
  return (w + EPS >= a && h + EPS >= b) || (w + EPS >= b && h + EPS >= a);
}

const ORDERS = {
  area: (p, q) => q.w * q.h - p.w * p.h,
  longSide: (p, q) => Math.max(q.w, q.h) - Math.max(p.w, p.h),
  height: (p, q) => q.h - p.h || q.w - p.w,
  width: (p, q) => q.w - p.w || q.h - p.h,
};

const FITS = {
  // Menor área libre restante en el hueco elegido.
  bestArea: (f, w, h) => f.w * f.h - w * h,
  // Menor lado sobrante en el hueco elegido.
  bestShortSide: (f, w, h) => Math.min(f.w - w, f.h - h),
};

// 'maxRect' deja el rectángulo restante más grande posible (favorece retazos útiles).
// 'minRect' deja el rectángulo restante más chico (concentra el sobrante).
// 'hFirst' / 'vFirst' cortan siempre primero a lo ancho / a lo largo (dan variantes distintas para elegir).
const SPLITS = ['maxRect', 'minRect', 'hFirst', 'vFirst'];

const SHEET_STRATEGIES = Object.keys(ORDERS).flatMap((order) =>
  Object.keys(FITS).flatMap((fit) => SPLITS.map((split) => ({ order, fit, split }))),
);
const BAR_STRATEGIES = ['ffd', 'fill', 'fillReserve'];

// Tamaño que ocupa una pieza dentro de un hueco, contando el ancho de corte.
// Si la pieza toca exactamente el borde del hueco no hace falta corte.
function footprint(size, space, kerf) {
  if (size > space + EPS) return null;
  return Math.min(size + kerf, space);
}

/**
 * Acomoda piezas en una plancha con cortes guillotina.
 * items: [{ pieceId, label, w, h, rotate }]
 * Devuelve { placements, free, unplaced }.
 */
export function packSheet(sheetW, sheetH, items, settings, strategy) {
  const kerf = settings.kerf ?? 0;
  const trim = settings.trim ?? 0;
  const W = sheetW - 2 * trim;
  const H = sheetH - 2 * trim;
  const free = W > EPS && H > EPS ? [{ x: trim, y: trim, w: W, h: H }] : [];
  const placements = [];
  const unplaced = [];
  const cuts = [];
  const fit = FITS[strategy.fit];
  const sorted = [...items].sort(ORDERS[strategy.order]);

  for (const item of sorted) {
    let best = null;
    for (let i = 0; i < free.length; i++) {
      const f = free[i];
      const orientations = item.rotate && Math.abs(item.w - item.h) > EPS
        ? [[item.w, item.h, false], [item.h, item.w, true]]
        : [[item.w, item.h, false]];
      for (const [w, h, rotated] of orientations) {
        const ew = footprint(w, f.w, kerf);
        const eh = footprint(h, f.h, kerf);
        if (ew === null || eh === null) continue;
        const score = fit(f, ew, eh);
        if (!best || score < best.score - EPS) best = { i, w, h, ew, eh, rotated, score };
      }
    }
    if (!best) {
      unplaced.push(item);
      continue;
    }
    const f = free[best.i];
    placements.push({ pieceId: item.pieceId, label: item.label, x: f.x, y: f.y, w: best.w, h: best.h, rotated: best.rotated });
    const split = splitFree(f, best.ew, best.eh, strategy.split);
    cuts.push(...cutsFor(f, best, split.horizontal));
    free.splice(best.i, 1, ...split.rects);
  }
  return { placements, free, unplaced, cuts };
}

// Cortes guillotina que separan la pieza de su hueco, en el orden en que se hacen.
// El orden en que se generan es un orden real de corte: cada hueco existe recién
// después de los cortes que lo formaron.
function cutsFor(f, b, horizontalFirst) {
  const right = f.w - b.ew > EPS;
  const below = f.h - b.eh > EPS;
  const h = (len) => ({ dir: 'h', x1: f.x, y1: f.y + b.h, x2: f.x + len, y2: f.y + b.h, offset: b.h, length: len, from: { w: f.w, h: f.h } });
  const v = (len) => ({ dir: 'v', x1: f.x + b.w, y1: f.y, x2: f.x + b.w, y2: f.y + len, offset: b.w, length: len, from: { w: f.w, h: horizontalFirst ? b.eh : f.h } });
  const out = [];
  if (horizontalFirst) {
    if (below) out.push(h(f.w));
    if (right) out.push(v(b.eh));
  } else {
    if (right) out.push(v(f.h));
    if (below) out.push({ ...h(b.ew), from: { w: b.ew, h: f.h } });
  }
  return out;
}

function splitFree(f, ew, eh, rule) {
  const rw = f.w - ew;
  const bh = f.h - eh;
  // Corte horizontal primero: derecha baja, abajo ocupa todo el ancho.
  const horizontal = [
    { x: f.x + ew, y: f.y, w: rw, h: eh },
    { x: f.x, y: f.y + eh, w: f.w, h: bh },
  ];
  // Corte vertical primero: derecha ocupa todo el alto, abajo sólo el ancho de la pieza.
  const vertical = [
    { x: f.x + ew, y: f.y, w: rw, h: f.h },
    { x: f.x, y: f.y + eh, w: ew, h: bh },
  ];
  const maxArea = (rects) => Math.max(...rects.map((r) => r.w * r.h));
  const hMax = maxArea(horizontal);
  const vMax = maxArea(vertical);
  const useHorizontal = rule === 'hFirst' ? true : rule === 'vFirst' ? false : rule === 'maxRect' ? hMax >= vMax : hMax < vMax;
  return { horizontal: useHorizontal, rects: (useHorizontal ? horizontal : vertical).filter((r) => r.w > EPS && r.h > EPS) };
}

/**
 * Elige qué piezas cortar de una barra y las ubica una tras otra desde la punta
 * (después del despunte).
 * 'ffd': de la más larga a la más corta, la que entre.
 * 'fill': la combinación que más llena la barra.
 * 'fillReserve': la que más llena dejando un sobrante útil al final.
 */
export function packBar(barLength, items, settings, strategy) {
  const kerf = settings.kerf ?? 0;
  const trim = settings.trim ?? 0;
  const cap = barLength - trim;
  const sorted = [...items].sort((a, b) => b.w - a.w);
  let chosen;
  if (strategy === 'ffd') {
    chosen = [];
    let used = 0;
    for (const it of sorted) {
      const fp = footprint(it.w, cap - used, kerf);
      if (fp === null) continue;
      chosen.push(it);
      used += fp;
    }
  } else {
    // Cada pieza ocupa largo + corte. El corte de la última puede caer fuera de la barra,
    // por eso a la capacidad se le suma un corte. Con reserva, el corte de la última separa el sobrante.
    const limit = strategy === 'fill' ? cap + kerf : cap - (settings.minRemnantWidth ?? 0);
    chosen = limit > 0 ? bestSubset(sorted, limit, kerf) : [];
  }

  const placements = [];
  const cuts = [];
  let x = trim;
  for (const it of chosen) {
    placements.push({ pieceId: it.pieceId, label: it.label, x, y: 0, w: it.w, h: 1, rotated: false });
    if (barLength - (x + it.w) > EPS) cuts.push({ dir: 'v', x1: x + it.w, y1: 0, x2: x + it.w, y2: 1, offset: it.w, length: 1, from: { w: barLength - x, h: 1 } });
    x += Math.min(it.w + kerf, barLength - x);
  }
  const taken = new Set(chosen);
  const free = barLength - x > EPS ? [{ x, y: 0, w: barLength - x, h: 1 }] : [];
  return { placements, free, unplaced: sorted.filter((it) => !taken.has(it)), cuts };
}

// Subconjunto de piezas (cada una ocupa largo + corte) que más se acerca a `limit` sin pasarse.
// Mochila acotada sobre milímetros enteros, agrupando las piezas del mismo largo.
function bestSubset(items, limit, kerf) {
  const cap = Math.floor(limit + EPS);
  const byLen = new Map();
  for (const it of items) {
    if (!byLen.has(it.w)) byLen.set(it.w, []);
    byLen.get(it.w).push(it);
  }
  const bundles = [];
  for (const [len, list] of byLen) {
    const weight = Math.ceil(len + kerf - EPS);
    let left = list.length;
    for (let k = 1; left > 0; k *= 2) {
      const n = Math.min(k, left);
      bundles.push({ len, n, weight: weight * n });
      left -= n;
    }
  }
  // from[s] = paquete con el que se llegó por primera vez a la suma s (-1: inalcanzable).
  const from = new Int32Array(cap + 1).fill(-1);
  from[0] = bundles.length;
  for (let b = 0; b < bundles.length; b++) {
    const w = bundles[b].weight;
    for (let s = cap; s >= w; s--) {
      if (from[s] === -1 && from[s - w] !== -1) from[s] = b;
    }
  }
  let s = cap;
  while (s > 0 && from[s] === -1) s--;
  const count = new Map();
  while (s > 0) {
    const b = bundles[from[s]];
    count.set(b.len, (count.get(b.len) || 0) + b.n);
    s -= b.weight;
  }
  const chosen = [];
  for (const [len, n] of count) chosen.push(...byLen.get(len).slice(0, n));
  return chosen.sort((a, b) => b.w - a.w);
}

function evaluate(sheet, packed, settings) {
  const sheetArea = sheet.width * sheet.height;
  const placedArea = packed.placements.reduce((s, p) => s + p.w * p.h, 0);
  const remnants = packed.free.filter((r) => isUsefulRemnant(r.w, r.h, settings));
  const remnantArea = remnants.reduce((s, r) => s + r.w * r.h, 0);
  const wasteArea = Math.max(0, sheetArea - placedArea - remnantArea);
  return { sheetArea, placedArea, remnants, remnantArea, wasteArea };
}

// Menor es mejor. Proporción de desperdicio real respecto de lo colocado.
function wasteRatio(m) {
  return m.placedArea > EPS ? m.wasteArea / m.placedArea : Infinity;
}

function byWaste(a, b) {
  const ra = wasteRatio(a.metrics);
  const rb = wasteRatio(b.metrics);
  if (Math.abs(ra - rb) > 0.01) return ra - rb;
  // Empate: preferir consumir retazos antes que planchas enteras.
  if (!!a.stock.isRemnant !== !!b.stock.isRemnant) return a.stock.isRemnant ? -1 : 1;
  // Luego colocar más área y, por último, usar la plancha más chica.
  if (Math.abs(a.metrics.placedArea - b.metrics.placedArea) > EPS) return b.metrics.placedArea - a.metrics.placedArea;
  return a.metrics.sheetArea - b.metrics.sheetArea;
}

/**
 * Criterios para elegir, en cada paso, de qué plancha o barra cortar.
 * waste:    menor desperdicio real (el sobrante útil no cuenta como desperdicio).
 * remnants: gastar primero los sobrantes del stock.
 * fewer:    poner la mayor cantidad de piezas en cada plancha, para abrir menos.
 */
export const MODES = {
  waste: byWaste,
  remnants: (a, b) => {
    if (!!a.stock.isRemnant !== !!b.stock.isRemnant) return a.stock.isRemnant ? -1 : 1;
    return byWaste(a, b);
  },
  fewer: (a, b) => {
    if (Math.abs(a.metrics.placedArea - b.metrics.placedArea) > EPS) return b.metrics.placedArea - a.metrics.placedArea;
    return byWaste(a, b);
  },
  // Dejar un sobrante grande de una sola pieza en vez de varios chicos.
  bigRemnant: (a, b) => {
    const big = (m) => Math.max(0, ...m.remnants.map((r) => r.w * r.h));
    const d = big(b.metrics) - big(a.metrics);
    if (Math.abs(d) > EPS) return d;
    return byWaste(a, b);
  },
};

function bestPack(stock, items, settings, oneD, compare, split) {
  let best = null;
  const list = oneD || !stock.grain ? items : items.map((it) => ({ ...it, rotate: false }));
  const strategies = oneD ? BAR_STRATEGIES : split ? SHEET_STRATEGIES.filter((st) => st.split === split) : SHEET_STRATEGIES;
  for (const strategy of strategies) {
    const packed = oneD
      ? packBar(stock.width, list, settings, strategy)
      : packSheet(stock.width, stock.height, list, settings, strategy);
    if (!packed.placements.length) continue;
    const cand = { stock, packed, metrics: evaluate(stock, packed, settings) };
    if (!best || compare(cand, best) < 0) best = cand;
  }
  return best;
}

function expandPieces(pieces, oneD) {
  const items = [];
  for (const p of pieces) {
    const qty = Math.max(0, Math.floor(Number(p.quantity) || 0));
    for (let i = 0; i < qty; i++) {
      items.push({ pieceId: p.id, label: p.label ?? '', w: Number(p.width), h: oneD ? 1 : Number(p.height), rotate: p.rotate !== false });
    }
  }
  return items;
}

const isUnlimitedQty = (q) => q === null || q === undefined || q === '';

/**
 * stock:  [{ id, key, width, height, quantity (vacío = ilimitado), isRemnant, grain }]
 *         La fila original se devuelve en sheet.source para armar los retazos.
 * pieces: [{ id, key, label, width, height, quantity, rotate }]
 * settings: { kerf, trim, minRemnantWidth, minRemnantHeight, reuseRemnants }
 * oneD:   true para barras (sólo se usa el largo, en width).
 * mode:   'waste' | 'remnants' | 'fewer'
 */
export function optimize({ stock, pieces, settings, oneD = false, mode = 'waste', firstStockId = null, split = null }) {
  const s = { kerf: 0, trim: 0, minRemnantWidth: 300, minRemnantHeight: 300, reuseRemnants: true, ...settings };
  const compare = MODES[mode] ?? MODES.waste;

  const groups = new Map();
  for (const p of pieces) {
    if (!groups.has(p.key)) groups.set(p.key, []);
    groups.get(p.key).push(p);
  }

  const result = { sheets: [], unplaced: [], totals: null };
  let remnantSeq = 0;

  for (const [key, groupPieces] of groups) {
    const pool = stock
      .filter((st) => st.key === key)
      .map((st) => ({
        id: st.id,
        source: st,
        isRemnant: !!st.isRemnant,
        grain: !!st.grain,
        width: Number(st.width),
        height: oneD ? 1 : Number(st.height),
        remaining: isUnlimitedQty(st.quantity) ? Infinity : Math.max(0, Math.floor(Number(st.quantity))),
      }));
    const hadStock = pool.length > 0;
    let items = expandPieces(groupPieces, oneD);
    const groupSheets = [];

    let first = firstStockId;
    while (items.length) {
      let best = null;
      for (const st of pool) {
        if (st.remaining <= 0) continue;
        // Opción "empezar por esta hoja": el primer corte sale sí o sí de ella.
        if (first !== null && st.id !== first) continue;
        const cand = bestPack(st, items, s, oneD, compare, split);
        if (cand && (!best || compare(cand, best) < 0)) best = cand;
      }
      if (first !== null) {
        first = null;
        if (!best) continue;
      }
      if (!best) break;

      best.stock.remaining -= 1;
      items = best.packed.unplaced;

      const remnants = best.metrics.remnants.map((r) => ({ ...r }));
      if (s.reuseRemnants) {
        // Los retazos útiles que deja este corte quedan disponibles para lo que sigue.
        for (const r of remnants) {
          const id = `retazo-${++remnantSeq}`;
          pool.push({ id, source: best.stock.source, isRemnant: true, fromJob: true, grain: best.stock.grain, width: r.w, height: r.h, remaining: 1 });
          r.reusedAs = id;
        }
      }

      const sheet = {
        index: result.sheets.length + 1,
        key,
        stockId: best.stock.id,
        source: best.stock.source,
        isRemnant: best.stock.isRemnant,
        fromJob: !!best.stock.fromJob,
        width: best.stock.width,
        height: best.stock.height,
        placements: best.packed.placements,
        cuts: best.packed.cuts ?? [],
        remnants,
        scraps: best.packed.free.filter((r) => !isUsefulRemnant(r.w, r.h, s)),
        sheetArea: best.metrics.sheetArea,
        placedArea: best.metrics.placedArea,
        remnantArea: best.metrics.remnantArea,
        wasteArea: best.metrics.wasteArea,
      };
      result.sheets.push(sheet);
      groupSheets.push(sheet);
    }

    // Retazos generados que fueron consumidos por cortes posteriores ya no son sobrante final.
    const consumed = new Set(result.sheets.filter((sh) => sh.fromJob).map((sh) => sh.stockId));
    for (const sh of groupSheets) {
      for (const r of sh.remnants) r.consumed = !!(r.reusedAs && consumed.has(r.reusedAs));
    }

    const reason = hadStock ? 'too-big' : 'no-stock';
    for (const it of items) result.unplaced.push({ ...it, key, reason });
  }

  // Totales sobre material realmente sacado del stock (no se cuentan dos veces los retazos reutilizados).
  const fromStock = result.sheets.filter((sh) => !sh.fromJob);
  const usedArea = fromStock.reduce((a, sh) => a + sh.sheetArea, 0);
  const placedArea = result.sheets.reduce((a, sh) => a + sh.placedArea, 0);
  const finalRemnants = result.sheets.flatMap((sh) => sh.remnants.filter((r) => !r.consumed));
  const remnantArea = finalRemnants.reduce((a, r) => a + r.w * r.h, 0);
  result.totals = {
    sheetsUsed: fromStock.length,
    fullUsed: fromStock.filter((sh) => !sh.isRemnant).length,
    remnantsUsed: fromStock.filter((sh) => sh.isRemnant).length,
    usedArea,
    placedArea,
    remnantArea,
    wasteArea: Math.max(0, usedArea - placedArea - remnantArea),
    remnantCount: finalRemnants.length,
  };
  return result;
}

function signature(res) {
  return res.sheets
    .map((sh) => `${sh.stockId}:${sh.placements.map((p) => `${p.pieceId}@${p.x},${p.y},${p.w},${p.h}`).join(';')}`)
    .join('|');
}

const optionRatio = (res) => (res.totals.placedArea > EPS ? res.totals.wasteArea / res.totals.placedArea : Infinity);

/**
 * Calcula varias formas de cortar el mismo pedido: una por criterio y una
 * empezando por cada hoja, barra o sobrante del stock. Las que dan exactamente
 * el mismo corte se juntan. Quedan ordenadas de la que más piezas coloca y
 * menos desperdicia a la que menos, como máximo `max`.
 * Devuelve [{ modes: ['waste', 'from:<id>', ...], result }].
 */
export function optimizeOptions(input, max = 6) {
  const options = [];
  const add = (mode, result) => {
    if (!result.sheets.length) return;
    const sig = signature(result);
    const same = options.find((o) => o.sig === sig);
    if (same) same.modes.push(mode);
    else options.push({ sig, modes: [mode], result });
  };
  for (const mode of Object.keys(MODES)) add(mode, optimize({ ...input, mode }));
  const keys = new Set(input.pieces.map((p) => p.key));
  // Una variante por cada medida distinta del stock (dos filas iguales darían lo mismo).
  const seen = new Set();
  const starts = input.stock.filter((st) => {
    if (!keys.has(st.key) || !(isUnlimitedQty(st.quantity) || Number(st.quantity) > 0)) return false;
    const k = `${st.key}|${st.width}|${st.height}|${!!st.isRemnant}|${!!st.grain}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  // Con mucho stock se prueban primero los sobrantes y después de las más chicas a las más grandes.
  starts.sort((a, b) => !!b.isRemnant - !!a.isRemnant || a.width * (a.height || 1) - b.width * (b.height || 1));
  starts.slice(0, 8).forEach((st, i) => {
    add(`from:${st.id}`, optimize({ ...input, mode: 'waste', firstStockId: st.id }));
    // Variantes de acomodo (primero a lo ancho / a lo largo) para las primeras candidatas.
    if (!input.oneD && i < 3) {
      for (const split of ['hFirst', 'vFirst']) add(`from:${st.id}`, optimize({ ...input, mode: 'waste', firstStockId: st.id, split }));
    }
  });
  if (!options.length) options.push({ sig: '', modes: ['waste'], result: optimize({ ...input, mode: 'waste' }) });
  options.sort((a, b) => a.result.unplaced.length - b.result.unplaced.length || optionRatio(a.result) - optionRatio(b.result) || a.result.totals.sheetsUsed - b.result.totals.sheetsUsed);
  return options.slice(0, max).map(({ modes, result }) => ({ modes, result }));
}
