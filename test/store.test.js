import { test } from 'node:test';
import assert from 'node:assert/strict';
import { migrateV1, load, normalize, STORAGE_KEY, OLD_STORAGE_KEY } from '../src/store.js';

test('migra el stock de la primera versión a Vidrio sin perder datos', () => {
  const s = migrateV1({
    stock: [
      { id: 'a', type: 'Float', thickness: 4, width: 3600, height: 2500, quantity: 2, isRemnant: false },
      { id: 'b', type: 'Float', thickness: 6, width: 3600, height: 2500, quantity: 1, isRemnant: false },
      { id: 'c', type: 'Espejo', thickness: 4, width: 800, height: 600, quantity: 1, isRemnant: true },
    ],
    settings: { kerf: 1, trim: 5, minRemnantWidth: 200, minRemnantHeight: 250, reuseRemnants: false },
  });
  assert.equal(s.enabled.glass, true);
  assert.equal(s.lots.glass.length, 1);
  const types = s.stock.glass.map((r) => r.type);
  assert.deepEqual(types, ['Float 4 mm', 'Float 6 mm', 'Espejo']);
  assert.ok(s.stock.glass.every((r) => r.lotId === s.lots.glass[0].id));
  assert.equal(s.stock.glass[2].isRemnant, true);
  assert.deepEqual(s.settings.glass, { kerf: 1, trim: 5, minW: 200, minH: 250, reuse: false });
  assert.equal(s.onboarded, false);
});

test('carga el estado nuevo si existe, si no migra el viejo', () => {
  const mem = (data) => ({ getItem: (k) => data[k] ?? null });
  const fresh = load(mem({}));
  assert.equal(fresh.onboarded, false);
  const migrated = load(mem({ [OLD_STORAGE_KEY]: JSON.stringify({ stock: [{ type: 'Float', thickness: 4, width: 1, height: 1 }] }) }));
  assert.equal(migrated.stock.glass.length, 1);
  const current = load(mem({ [STORAGE_KEY]: JSON.stringify({ onboarded: true, enabled: { aluminum: true } }) }));
  assert.equal(current.onboarded, true);
  assert.equal(current.enabled.aluminum, true);
  assert.equal(current.enabled.glass, false);
  assert.deepEqual(current.stock.melamine, []);
});

test('normalize completa ajustes faltantes', () => {
  const s = normalize({ settings: { aluminum: { kerf: 3 } } });
  assert.equal(s.settings.aluminum.kerf, 3);
  assert.equal(s.settings.aluminum.minLength, 500);
});

test('la etiqueta "retazo" de versiones anteriores pasa a sobrante', () => {
  const s = normalize({ stock: { glass: [{ type: 'Float', width: 1, height: 1, kind: 'retazo' }, { type: 'Float', width: 1, height: 1, isRemnant: false }] } });
  assert.equal(s.stock.glass[0].kind, 'sobra');
  assert.equal(s.stock.glass[0].isRemnant, true);
  assert.equal(s.stock.glass[1].kind, 'full');
});

test('el despunte de 10 mm que venía por defecto en hojas pasa a 0', () => {
  const s = normalize({ settings: { glass: { trim: 10 }, melamine: { trim: 5 }, aluminum: { trim: 10 } } });
  assert.equal(s.settings.glass.trim, 0);
  assert.equal(s.settings.melamine.trim, 5);
  assert.equal(s.settings.aluminum.trim, 10);
  assert.equal(normalize({ settingsRev: 2, settings: { glass: { trim: 10 } } }).settings.glass.trim, 10);
});
