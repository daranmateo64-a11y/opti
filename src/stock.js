export function isUnlimited(quantity) {
  return quantity === null || quantity === undefined || quantity === '';
}

/**
 * Descuenta del stock lo usado en un resultado de optimize() y agrega los
 * sobrantes útiles. Devuelve un stock nuevo; no modifica el original.
 * Los sobrantes que se agotan se quitan; las planchas enteras quedan en 0.
 * makeRemnant(source, w, h) arma la fila nueva a partir de la fila de origen.
 */
export function applyCut(stock, result, newId, makeRemnant) {
  const used = new Map();
  for (const sh of result.sheets) {
    if (!sh.fromJob) used.set(sh.stockId, (used.get(sh.stockId) || 0) + 1);
  }

  const next = [];
  for (const row of stock) {
    const n = used.get(row.id) || 0;
    if (!n || isUnlimited(row.quantity)) {
      next.push({ ...row });
      continue;
    }
    const quantity = Math.max(0, Number(row.quantity) - n);
    if (quantity === 0 && (row.kind ? row.kind !== 'full' : row.isRemnant)) continue;
    next.push({ ...row, quantity });
  }

  for (const sh of result.sheets) {
    for (const r of sh.remnants) {
      if (!r.consumed) next.push({ ...makeRemnant(sh.source, r.w, r.h), id: newId() });
    }
  }
  return next;
}

/** Resumen del stock agrupado por `keyOf`, con cantidad de enteras y sobrantes. */
export function summarize(rows, keyOf, labelOf, isComplete = () => true) {
  const groups = new Map();
  for (const row of rows) {
    if (!isComplete(row)) continue;
    const key = keyOf(row);
    if (!groups.has(key)) groups.set(key, { key, label: labelOf(row), row, full: 0, remnants: 0, unlimited: false });
    const g = groups.get(key);
    const unlimited = isUnlimited(row.quantity);
    const qty = unlimited ? 0 : Math.max(0, Number(row.quantity) || 0);
    if (unlimited) g.unlimited = true;
    if (row.isRemnant) g.remnants += qty;
    else g.full += qty;
  }
  return [...groups.values()].sort((a, b) => a.label.localeCompare(b.label, 'es', { numeric: true }));
}
