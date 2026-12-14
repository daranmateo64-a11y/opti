import { test } from 'node:test';
import assert from 'node:assert/strict';
import { optimize, optimizeOptions, packSheet, packBar, isUsefulRemnant } from '../src/optimizer.js';

const settings = { kerf: 0, trim: 0, minRemnantWidth: 300, minRemnantHeight: 300 };

function overlaps(a, b) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

test('las piezas no se superponen y quedan dentro de la plancha', () => {
  const items = [];
  for (let i = 0; i < 12; i++) items.push({ pieceId: 'p', label: 'p', w: 400 + i * 10, h: 300, rotate: true });
  const r = packSheet(2000, 1500, items, { ...settings, kerf: 3 }, { order: 'area', fit: 'bestArea', split: 'maxRect' });
  for (const p of r.placements) assert.ok(p.x >= 0 && p.y >= 0 && p.x + p.w <= 2000 && p.y + p.h <= 1500);
  for (let i = 0; i < r.placements.length; i++) {
    for (let j = i + 1; j < r.placements.length; j++) assert.ok(!overlaps(r.placements[i], r.placements[j]));
  }
});

test('sólo corta piezas del mismo material', () => {
  const res = optimize({
    stock: [
      { id: 'f', key: 'float', width: 2000, height: 1000, quantity: null },
      { id: 'l', key: 'laminado', width: 2000, height: 1000, quantity: null },
    ],
    pieces: [
      { id: 'a', key: 'float', width: 500, height: 500, quantity: 2 },
      { id: 'b', key: 'laminado', width: 500, height: 500, quantity: 1 },
      { id: 'c', key: 'espejo', width: 500, height: 500, quantity: 1 },
    ],
    settings,
  });
  assert.deepEqual(res.sheets.map((s) => s.stockId).sort(), ['f', 'l']);
  assert.equal(res.unplaced.length, 1);
  assert.equal(res.unplaced[0].pieceId, 'c');
  assert.equal(res.unplaced[0].reason, 'no-stock');
});

test('prefiere la plancha que deja un retazo útil antes que la que deja menos sobrante inútil', () => {
  // Retazo A 1100x1100: sobra poco pero en tiras de 100 mm, todo desperdicio.
  // Plancha B 1000x1500: sobra más pero es un retazo útil de 1000x500.
  const res = optimize({
    stock: [
      { id: 'A', key: 'f', width: 1100, height: 1100, quantity: 1, isRemnant: true },
      { id: 'B', key: 'f', width: 1000, height: 1500, quantity: 1 },
    ],
    pieces: [{ id: 'p', key: 'f', width: 1000, height: 1000, quantity: 1 }],
    settings,
  });
  assert.equal(res.sheets.length, 1);
  assert.equal(res.sheets[0].stockId, 'B');
  assert.equal(res.sheets[0].wasteArea, 0);
  assert.equal(res.sheets[0].remnants.length, 1);
});

test('a igual desperdicio usa primero los retazos', () => {
  const res = optimize({
    stock: [
      { id: 'entera', key: 'f', width: 3000, height: 2000, quantity: null },
      { id: 'ret', key: 'f', width: 600, height: 600, quantity: 1, isRemnant: true },
    ],
    pieces: [{ id: 'p', key: 'f', width: 600, height: 600, quantity: 1 }],
    settings,
  });
  assert.equal(res.sheets[0].stockId, 'ret');
});

test('reutiliza retazos generados en el mismo trabajo y no los cuenta como sobrante final', () => {
  const res = optimize({
    stock: [{ id: 'S', key: 'f', width: 1000, height: 1000, quantity: 1 }],
    pieces: [
      { id: 'a', key: 'f', width: 1000, height: 500, quantity: 1 },
      { id: 'b', key: 'f', width: 500, height: 500, quantity: 2 },
    ],
    settings,
  });
  assert.equal(res.unplaced.length, 0);
  assert.equal(res.totals.sheetsUsed, 1);
  assert.equal(res.totals.placedArea, 1000 * 1000);
  assert.equal(res.totals.wasteArea, 0);
  assert.equal(res.totals.remnantArea, 0);
});

test('respeta la cantidad en stock', () => {
  const res = optimize({
    stock: [{ id: 'S', key: 'f', width: 1000, height: 1000, quantity: 1 }],
    pieces: [{ id: 'a', key: 'f', width: 900, height: 900, quantity: 2 }],
    settings,
  });
  assert.equal(res.sheets.length, 1);
  assert.equal(res.unplaced.length, 1);
  assert.equal(res.unplaced[0].reason, 'too-big');
});

test('no gira piezas que no se pueden rotar (veta)', () => {
  const res = optimize({
    stock: [{ id: 'S', key: 'f', width: 1000, height: 500, quantity: null }],
    pieces: [{ id: 'a', key: 'f', width: 400, height: 800, quantity: 1, rotate: false }],
    settings,
  });
  assert.equal(res.sheets.length, 0);
  assert.equal(res.unplaced.length, 1);
});

test('el retazo útil se mide en cualquier orientación', () => {
  assert.ok(isUsefulRemnant(1000, 300, { minRemnantWidth: 300, minRemnantHeight: 500 }));
  assert.ok(!isUsefulRemnant(1000, 299, { minRemnantWidth: 300, minRemnantHeight: 500 }));
});

// ---------- Barras ----------

const bar = { kerf: 4, trim: 10, minRemnantWidth: 500, minRemnantHeight: 0 };

test('barra: elige la combinación que más llena', () => {
  // 3000 + 2900 = 5900 (+ cortes) entra en 6000 - 10; de mayor a menor primero se pondría 3100.
  const items = [3100, 3000, 2900].map((w, i) => ({ pieceId: `p${i}`, label: '', w, h: 1 }));
  const r = packBar(6000, items, bar, 'fill');
  assert.deepEqual(r.placements.map((p) => p.w), [3000, 2900]);
  assert.equal(r.placements[0].x, 10);
  assert.equal(r.placements[1].x, 10 + 3000 + 4);
  assert.equal(r.unplaced.length, 1);
});

test('barra: la última pieza puede llegar justo al final sin corte', () => {
  const items = [{ pieceId: 'a', label: '', w: 2995, h: 1 }, { pieceId: 'b', label: '', w: 2991, h: 1 }];
  const r = packBar(6000, items, bar, 'fill');
  assert.equal(r.placements.length, 2);
  assert.equal(r.free.length, 0);
});

test('barra: prefiere dejar un sobrante útil antes que tiras inútiles', () => {
  // Barra entera de 6000 o sobrante de 2100. Pieza de 1500:
  // del sobrante quedan 586 mm (útil); de la entera quedan 4486 (útil). Ambos sin desperdicio,
  // y a igual desperdicio se usa el sobrante.
  const res = optimize({
    oneD: true,
    stock: [
      { id: 'B', key: 'm', width: 6000, quantity: null },
      { id: 'R', key: 'm', width: 2100, quantity: 1, isRemnant: true },
    ],
    pieces: [{ id: 'a', key: 'm', width: 1500, quantity: 1 }],
    settings: bar,
  });
  assert.equal(res.sheets[0].stockId, 'R');
  assert.equal(res.sheets[0].remnants.length, 1);
  assert.equal(res.sheets[0].remnants[0].w, 2100 - 10 - 1504);
});

test('barra: no deja un sobrante corto inútil si puede evitarlo', () => {
  // Sobrante de 1800: queda 286 mm (inútil). Barra de 6000: queda útil. Gana la barra.
  const res = optimize({
    oneD: true,
    stock: [
      { id: 'B', key: 'm', width: 6000, quantity: null },
      { id: 'R', key: 'm', width: 1800, quantity: 1, isRemnant: true },
    ],
    pieces: [{ id: 'a', key: 'm', width: 1500, quantity: 1 }],
    settings: bar,
  });
  assert.equal(res.sheets[0].stockId, 'B');
  assert.equal(res.totals.wasteArea, 10 + 4);
});

test('barra: muchas piezas entran todas y sin superponerse', () => {
  const res = optimize({
    oneD: true,
    stock: [{ id: 'B', key: 'm', width: 6000, quantity: null }],
    pieces: [
      { id: 'a', key: 'm', width: 1200, quantity: 7 },
      { id: 'b', key: 'm', width: 850, quantity: 9 },
      { id: 'c', key: 'm', width: 430, quantity: 5 },
    ],
    settings: bar,
  });
  assert.equal(res.unplaced.length, 0);
  for (const sh of res.sheets) {
    let end = 0;
    for (const p of sh.placements) {
      assert.ok(p.x >= end);
      end = p.x + p.w;
    }
    assert.ok(end <= sh.width);
  }
});

// ---------- Opciones ----------

test('ofrece opciones distintas según el criterio y junta las iguales', () => {
  const input = {
    stock: [
      { id: 'entera', key: 'f', width: 2000, height: 2000, quantity: null },
      { id: 'ret', key: 'f', width: 700, height: 700, quantity: 1, isRemnant: true },
    ],
    pieces: [{ id: 'p', key: 'f', width: 600, height: 600, quantity: 1 }],
    settings,
  };
  const opts = optimizeOptions(input);
  const all = opts.flatMap((o) => o.modes);
  for (const m of ['waste', 'remnants', 'fewer', 'from:entera', 'from:ret']) assert.ok(all.includes(m), m);
  // Hay una opción que sale de la hoja entera y otra que sale del sobrante.
  assert.ok(opts.some((o) => o.result.sheets[0].stockId === 'entera'));
  assert.ok(opts.some((o) => o.result.sheets[0].stockId === 'ret'));
  // Ordenadas de menor a mayor desperdicio.
  const ratios = opts.map((o) => o.result.totals.wasteArea / o.result.totals.placedArea);
  assert.deepEqual(ratios, [...ratios].sort((a, b) => a - b));
  const remnantsFirst = opts.find((o) => o.modes.includes('remnants'));
  assert.equal(remnantsFirst.result.sheets[0].stockId, 'ret');
  const fewer = optimizeOptions({ ...input, pieces: [{ id: 'p', key: 'f', width: 600, height: 600, quantity: 1 }] });
  assert.ok(fewer.length >= 1);
});

test('registra los cortes guillotina en orden', () => {
  const packed = packSheet(1500, 1135, [{ pieceId: 'a', w: 354, h: 425, rotate: false }], { kerf: 0 }, { order: 'area', fit: 'bestArea', split: 'maxRect' });
  assert.equal(packed.cuts.length, 2);
  for (const c of packed.cuts) {
    assert.ok(c.x1 >= 0 && c.x2 <= 1500 && c.y1 >= 0 && c.y2 <= 1135);
    assert.ok(c.dir === 'h' ? c.y1 === c.y2 : c.x1 === c.x2);
  }
  // Una pieza que ocupa toda la hoja no necesita cortes.
  assert.equal(packSheet(500, 500, [{ pieceId: 'b', w: 500, h: 500 }], {}, { order: 'area', fit: 'bestArea', split: 'maxRect' }).cuts.length, 0);
  const bar = packBar(6000, [{ pieceId: 'c', w: 1000, h: 1 }, { pieceId: 'c', w: 1000, h: 1 }], { kerf: 4 }, 'ffd');
  assert.equal(bar.cuts.length, 2);
});

test('firstStockId obliga a empezar por esa hoja', () => {
  const stock = [
    { id: 'grande', key: 'f', width: 2000, height: 2000, quantity: null },
    { id: 'chica', key: 'f', width: 700, height: 700, quantity: 1, isRemnant: true },
  ];
  const pieces = [{ id: 'p', key: 'f', width: 600, height: 600, quantity: 1 }];
  const res = optimize({ stock, pieces, settings, mode: 'waste', firstStockId: 'grande' });
  assert.equal(res.sheets[0].stockId, 'grande');
  // Si la pieza no entra en la elegida, sigue con las demás.
  const big = optimize({ stock, pieces: [{ id: 'q', key: 'f', width: 1500, height: 1500, quantity: 1 }], settings, firstStockId: 'chica' });
  assert.equal(big.sheets[0].stockId, 'grande');
});
