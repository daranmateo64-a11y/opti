import { test } from 'node:test';
import assert from 'node:assert/strict';
import { optimize } from '../src/optimizer.js';
import { applyCut, summarize } from '../src/stock.js';
import { toOptimizer, makeRemnant, keyOf, labelOf } from '../src/materials.js';

let seq = 0;
const newId = () => `n${++seq}`;

test('confirmar un corte descuenta la plancha y guarda el sobrante en el mismo lote', () => {
  const stock = [
    { id: 'P', lotId: 'L1', type: 'Float', width: 1000, height: 1500, quantity: 3, isRemnant: false },
    { id: 'Q', lotId: 'L1', type: 'Laminado', width: 2000, height: 1000, quantity: 1, isRemnant: false },
  ];
  const pieces = [{ id: 'a', type: 'float', width: 1000, height: 1000, quantity: 1, rotate: true }];
  const input = toOptimizer('glass', stock, pieces, { kerf: 0, trim: 0, minW: 300, minH: 300 });
  const res = optimize(input);
  const next = applyCut(stock, res, newId, (src, w, h) => makeRemnant('glass', src, w, h));
  assert.equal(next.find((r) => r.id === 'P').quantity, 2);
  assert.equal(next.find((r) => r.id === 'Q').quantity, 1);
  const added = next.filter((r) => r.isRemnant);
  assert.equal(added.length, 1);
  assert.deepEqual([added[0].width, added[0].height].sort((x, y) => x - y), [500, 1000]);
  assert.equal(added[0].type, 'Float');
  assert.equal(added[0].lotId, 'L1');
  assert.equal(stock[0].quantity, 3, 'no modifica el stock original');
});

test('un sobrante usado por completo desaparece del stock', () => {
  const stock = [{ id: 'R', lotId: 'L', type: 'Float', width: 600, height: 600, quantity: 1, isRemnant: true }];
  const input = toOptimizer('glass', stock, [{ id: 'a', type: 'Float', width: 600, height: 600, quantity: 1 }], { kerf: 0, trim: 0 });
  const res = optimize(input);
  assert.deepEqual(applyCut(stock, res, newId, (s, w, h) => makeRemnant('glass', s, w, h)), []);
});

test('aluminio: el sobrante de barra vuelve con línea, color y largo', () => {
  const stock = [{ id: 'B', lotId: 'L', type: 'Módena', color: 'Blanco', length: 6000, quantity: 2, isRemnant: false }];
  const pieces = [{ id: 'a', type: 'modena ', color: 'blanco', length: 2000, quantity: 2, angle: '45/45' }];
  const input = toOptimizer('aluminum', stock, pieces, { kerf: 4, trim: 10, minLength: 500 });
  const res = optimize(input);
  assert.equal(res.unplaced.length, 0);
  const next = applyCut(stock, res, newId, (s, w, h) => makeRemnant('aluminum', s, w, h));
  assert.equal(next.find((r) => r.id === 'B').quantity, 1);
  const rem = next.find((r) => r.isRemnant);
  assert.equal(rem.length, 6000 - 10 - 2004 - 2004);
  assert.equal(rem.color, 'Blanco');
});

test('melamina: con veta la pieza no se gira; sin veta sí', () => {
  const stock = [{ id: 'H', lotId: 'L', color: 'Roble', thickness: 18, height: 1000, width: 500, quantity: 1 }];
  const piece = { id: 'a', color: 'Roble', thickness: 18, height: 400, width: 800, quantity: 1 };
  const s = { kerf: 0, trim: 0 };
  assert.equal(optimize(toOptimizer('melamine', stock, [{ ...piece, grain: true }], s)).sheets.length, 0);
  assert.equal(optimize(toOptimizer('melamine', stock, [{ ...piece, grain: false }], s)).sheets.length, 1);
});

test('el stock se filtra por lote', () => {
  const stock = [
    { id: 'A', lotId: 'L1', type: 'Float', width: 1000, height: 1000, quantity: 1 },
    { id: 'B', lotId: 'L2', type: 'Float', width: 1000, height: 1000, quantity: 1 },
  ];
  const input = toOptimizer('glass', stock, [{ id: 'p', type: 'Float', width: 500, height: 500, quantity: 1 }], {}, 'L2');
  assert.deepEqual(input.stock.map((r) => r.id), ['B']);
});

test('resumen agrupa por material y suma enteras y sobrantes', () => {
  const stock = [
    { type: 'Float', width: 1, height: 1, quantity: 2 },
    { type: 'float', width: 1, height: 1, quantity: 1, isRemnant: true },
    { type: 'Espejo', width: 1, height: 1, quantity: '' },
  ];
  const g = summarize(stock, (r) => keyOf('glass', r), (r) => labelOf('glass', r));
  assert.equal(g.length, 2);
  const f = g.find((x) => x.key === 'float');
  assert.equal(f.full, 2);
  assert.equal(f.remnants, 1);
  assert.equal(g.find((x) => x.key === 'espejo').unlimited, true);
});
