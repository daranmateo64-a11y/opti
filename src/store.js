// Estado guardado en el teléfono y migración desde la primera versión (sólo vidrio).
import { MATERIAL_IDS, MATERIALS } from './materials.js';

export const STORAGE_KEY = 'optimiza-v1';
export const OLD_STORAGE_KEY = 'opti-vidrio-v1';

const perMaterial = (fn) => Object.fromEntries(MATERIAL_IDS.map((m) => [m, fn(m)]));

export function uid() {
  return Math.random().toString(36).slice(2, 10);
}

export function defaultState() {
  return {
    version: 2,
    settingsRev: 2,
    onboarded: false,
    enabled: perMaterial(() => false),
    material: 'glass',
    tab: 'stock',
    history: [],
    cutType: perMaterial(() => ''),
    viewLot: perMaterial(() => ''),
    settings: perMaterial((m) => ({ ...MATERIALS[m].defaults })),
    lots: perMaterial(() => []),
    stock: perMaterial(() => []),
    pieces: perMaterial(() => []),
    cutLot: perMaterial(() => 'all'),
    // Fecha de la última copia de seguridad (ISO) y hasta cuándo no recordarla.
    lastBackup: null,
    backupSnooze: null,
  };
}

/** Completa un estado guardado con lo que falte (por ejemplo, un material nuevo). */
export function normalize(saved) {
  const d = defaultState();
  const s = { ...d, ...saved };
  for (const k of ['enabled', 'lots', 'stock', 'pieces', 'cutLot', 'cutType', 'viewLot']) s[k] = { ...d[k], ...saved[k] };
  if (!Array.isArray(s.history)) s.history = [];
  if (!['cut', 'stock', 'history'].includes(s.tab)) s.tab = 'stock';
  // Etiqueta de cada ítem (versiones anteriores sólo distinguían entera o sobrante).
  for (const m of MATERIAL_IDS) {
    for (const r of s.stock[m]) {
      // "Retazo" ya no existe: pasa a sobrante.
      r.kind = r.kind === 'full' ? 'full' : r.kind === 'sobra' || r.kind === 'retazo' || r.isRemnant ? 'sobra' : 'full';
      r.isRemnant = r.kind !== 'full';
    }
  }
  s.settings = perMaterial((m) => ({ ...d.settings[m], ...saved.settings?.[m] }));
  // Antes las hojas venían con 10 mm de despunte por defecto; ahora con 0 para que la pieza arranque en la esquina.
  if ((saved.settingsRev ?? 1) < 2) {
    for (const m of ['glass', 'melamine']) if (Number(s.settings[m].trim) === 10) s.settings[m].trim = 0;
  }
  s.settingsRev = 2;
  return s;
}

/**
 * Pasa el stock de la primera versión a Vidrio, en un lote "General".
 * El vidrio ya no lleva espesor: si un mismo tipo tenía varios espesores, el espesor
 * pasa a formar parte del nombre del tipo para no mezclarlos.
 */
export function migrateV1(old) {
  const s = defaultState();
  s.enabled.glass = true;
  const lot = { id: uid(), name: 'General' };
  s.lots.glass = [lot];
  const rows = Array.isArray(old?.stock) ? old.stock : [];
  const thicknesses = new Map();
  for (const r of rows) {
    const t = String(r.type ?? '').trim().toLowerCase();
    if (!thicknesses.has(t)) thicknesses.set(t, new Set());
    thicknesses.get(t).add(Number(r.thickness));
  }
  const typeName = (r) => {
    const t = String(r.type ?? '').trim();
    return thicknesses.get(t.toLowerCase())?.size > 1 ? `${t} ${Number(r.thickness)} mm` : t;
  };
  s.stock.glass = rows.map((r) => ({
    id: r.id || uid(),
    lotId: lot.id,
    type: typeName(r),
    width: r.width,
    height: r.height,
    quantity: r.quantity ?? '',
    isRemnant: !!r.isRemnant,
    kind: r.isRemnant ? 'sobra' : 'full',
    note: '',
  }));
  const os = old?.settings ?? {};
  s.settings.glass = {
    ...s.settings.glass,
    ...(os.kerf !== undefined && { kerf: os.kerf }),
    ...(os.trim !== undefined && { trim: os.trim }),
    ...(os.minRemnantWidth !== undefined && { minW: os.minRemnantWidth }),
    ...(os.minRemnantHeight !== undefined && { minH: os.minRemnantHeight }),
    ...(os.reuseRemnants !== undefined && { reuse: os.reuseRemnants }),
  };
  return s;
}

export function load(storage) {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (raw) return normalize(JSON.parse(raw));
    const old = storage.getItem(OLD_STORAGE_KEY);
    if (old) return migrateV1(JSON.parse(old));
  } catch {
    // Sin almacenamiento o datos dañados: se empieza de cero.
  }
  return defaultState();
}
