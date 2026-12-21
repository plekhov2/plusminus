import { pad2, todayMonth, daysInMonth, todayDate } from './dates.js';

const DATA_KEY = 'pm.data.v1';

// В старом seed.json у четырёх коммунальных шаблонов был один и тот же id.
// 45 000 остаётся на старом id (чтобы не потерять уже созданные операции),
// остальным выдаём стабильные уникальные id.
const LEGACY_UTILITIES_ID = 'seed:rec:Коммунальные/паркинг/связь/мойка';
const LEGACY_RECURRING_IDS = {
  9000: 'seed:rec:utilities:9000',
  1450: 'seed:rec:utilities:1450',
  6000: 'seed:rec:utilities:6000'
};

function repairRecurring(data) {
  if (!data || !Array.isArray(data.recurring)) return false;
  let changed = false;

  for (const r of data.recurring) {
    if (r.id === LEGACY_UTILITIES_ID && LEGACY_RECURRING_IDS[Number(r.amount)]) {
      r.id = LEGACY_RECURRING_IDS[Number(r.amount)];
      changed = true;
    }
  }

  const keep = [];
  const byId = new Map();
  for (const r of data.recurring) {
    const existing = byId.get(r.id);
    if (!existing) {
      byId.set(r.id, r);
      keep.push(r);
      continue;
    }
    changed = true;
    if (Number(r.updatedAt || 0) > Number(existing.updatedAt || 0)) {
      const i = keep.indexOf(existing);
      if (i >= 0) keep[i] = r;
      byId.set(r.id, r);
    }
  }
  if (keep.length !== data.recurring.length) data.recurring = keep;
  return changed;
}

function now() {
  return Date.now();
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function newId() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
}

function num(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function normalizeData(input) {
  const d = input && typeof input === 'object' ? input : {};
  d.version = 2;
  d.updatedAt = num(d.updatedAt, 0);
  d.categories = Array.isArray(d.categories) ? d.categories : [];
  d.operations = Array.isArray(d.operations) ? d.operations : [];
  d.savings = Array.isArray(d.savings) ? d.savings : [];
  d.plans = Array.isArray(d.plans) ? d.plans : [];
  d.recurring = Array.isArray(d.recurring) ? d.recurring : [];

  d.categories = d.categories
    .filter(c => c && c.code)
    .map(c => ({
      code: String(c.code),
      name: String(c.name || c.code),
      kind: num(c.kind, 0) === 1 ? 1 : 0,
      updatedAt: num(c.updatedAt, 0),
      deleted: num(c.deleted, 0) === 1 ? 1 : 0
    }));

  d.operations = d.operations
    .filter(o => o && o.id)
    .map(o => ({
      id: String(o.id),
      date: String(o.date || ''),
      kind: num(o.kind, 0) === 1 ? 1 : 0,
      category: String(o.category || 'other_exp'),
      amount: num(o.amount, 0),
      note: String(o.note || ''),
      updatedAt: num(o.updatedAt, 0),
      deleted: num(o.deleted, 0) === 1 ? 1 : 0
    }));

  d.savings = d.savings
    .filter(s => s && s.id)
    .map(s => ({
      id: String(s.id),
      date: String(s.date || ''),
      amount: num(s.amount, 0),
      note: String(s.note || ''),
      updatedAt: num(s.updatedAt, 0),
      deleted: num(s.deleted, 0) === 1 ? 1 : 0
    }));

  d.plans = d.plans
    .filter(p => p && p.month)
    .map(p => ({
      month: String(p.month),
      amount: num(p.amount, 0),
      updatedAt: num(p.updatedAt, 0),
      deleted: num(p.deleted, 0) === 1 ? 1 : 0
    }));

  d.recurring = d.recurring
    .filter(r => r && r.id)
    .map(r => ({
      id: String(r.id),
      title: String(r.title || ''),
      kind: num(r.kind, 0) === 1 ? 1 : 0,
      category: String(r.category || 'other_exp'),
      amount: num(r.amount, 0),
      day: Math.max(1, Math.min(31, num(r.day, 1))),
      startMonth: String(r.startMonth || ''),
      note: String(r.note || ''),
      updatedAt: num(r.updatedAt, 0),
      deleted: num(r.deleted, 0) === 1 ? 1 : 0,
      active: num(r.active, 1) === 0 ? 0 : 1
    }));

  return d;
}

export class Store {
  constructor(seed) {
    this.storageKey = DATA_KEY;
    this.data = this.load(seed);
  }

  load(seed) {
    let data = null;
    let hadStored = false;
    try {
      const raw = localStorage.getItem(this.storageKey);
      if (raw) {
        data = normalizeData(JSON.parse(raw));
        hadStored = true;
      }
    } catch {
      // если localStorage недоступен или файл повреждён — начнём с seed
    }
    if (!data) data = normalizeData(clone(seed || {}));
    const migrated = repairRecurring(data);
    this.data = data;
    if (migrated || !hadStored) this.save();
    return data;
  }

  save() {
    try {
      this.data.updatedAt = now();
      localStorage.setItem(this.storageKey, JSON.stringify(this.data));
      if (typeof this.onSave === 'function') {
        try {
          this.onSave();
        } catch {
          // автосинхронизация не должна ломать сохранение
        }
      }
      return true;
    } catch (e) {
      console.error('Не удалось сохранить локальные данные', e);
      return false;
    }
  }

  // ---------- операции ----------

  opsForMonth(month) {
    return this.data.operations
      .filter(o => o.deleted === 0 && o.date && o.date.startsWith(month))
      .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  }

  findOp(id) {
    return this.data.operations.find(o => o.id === id) || null;
  }

  saveOp(op) {
    if (!op.id) op.id = newId();
    op.updatedAt = now();
    op.deleted = 0;
    const i = this.data.operations.findIndex(x => x.id === op.id);
    if (i >= 0) this.data.operations[i] = { ...op };
    else this.data.operations.push({ ...op });
    this.save();
    return op;
  }

  deleteOp(id) {
    const op = this.findOp(id);
    if (!op) return;
    op.deleted = 1;
    op.updatedAt = now();
    this.save();
  }

  // ---------- копилка ----------

  savingsList() {
    return this.data.savings
      .filter(s => s.deleted === 0)
      .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
  }

  savingsBalance() {
    return this.data.savings.filter(s => s.deleted === 0).reduce((sum, s) => sum + s.amount, 0);
  }

  savingsInMonth(month) {
    return this.data.savings
      .filter(s => s.deleted === 0 && s.date && s.date.startsWith(month))
      .reduce((sum, s) => sum + s.amount, 0);
  }

  saveSavings(tx) {
    if (!tx.id) tx.id = newId();
    tx.updatedAt = now();
    tx.deleted = 0;
    const i = this.data.savings.findIndex(x => x.id === tx.id);
    if (i >= 0) this.data.savings[i] = { ...tx };
    else this.data.savings.push({ ...tx });
    this.save();
    return tx;
  }

  deleteSavings(id) {
    const tx = this.data.savings.find(x => x.id === id);
    if (!tx) return;
    tx.deleted = 1;
    tx.updatedAt = now();
    this.save();
  }

  // ---------- планы ----------

  getPlan(month) {
    const p = this.data.plans.find(x => x.month === month && x.deleted === 0);
    return p ? p.amount : 0;
  }

  setPlan(month, amount) {
    let p = this.data.plans.find(x => x.month === month);
    if (!p) {
      p = { month, amount: 0, updatedAt: 0, deleted: 0 };
      this.data.plans.push(p);
    }
    p.amount = amount;
    p.deleted = amount > 0 ? 0 : 1;
    p.updatedAt = now();
    this.save();
  }

  // ---------- повторяющиеся ----------

  recurringList() {
    return this.data.recurring
      .filter(r => r.deleted === 0)
      .sort((a, b) => a.day - b.day || a.id.localeCompare(b.id));
  }

  saveRecurring(r) {
    if (!r.id) r.id = newId();
    if (!r.startMonth) r.startMonth = todayMonth();
    r.updatedAt = now();
    r.deleted = 0;
    r.active = r.active === 0 ? 0 : 1;
    const i = this.data.recurring.findIndex(x => x.id === r.id);
    if (i >= 0) this.data.recurring[i] = { ...r };
    else this.data.recurring.push({ ...r });
    this.save();
    return r;
  }

  deleteRecurring(id) {
    const r = this.data.recurring.find(x => x.id === id);
    if (!r) return;
    r.deleted = 1;
    r.updatedAt = now();
    this.save();
  }

  generateRecurring(month) {
    const ids = new Set(this.data.operations.map(o => o.id));
    const days = daysInMonth(month);
    let changed = false;
    for (const r of this.recurringList()) {
      if (r.active === 0) continue;
      if (r.startMonth && month < r.startMonth) continue;
      const id = 'rec:' + r.id + ':' + month;
      if (ids.has(id)) continue;
      const day = Math.max(1, Math.min(r.day > 0 ? r.day : 1, days));
      this.data.operations.push({
        id,
        date: month + '-' + pad2(day),
        kind: r.kind,
        category: r.category,
        amount: r.amount,
        note: r.title || '',
        updatedAt: now(),
        deleted: 0
      });
      ids.add(id);
      changed = true;
    }
    if (changed) this.save();
    return changed;
  }

  // ---------- слияние ----------

  merge(remote) {
    if (!remote || typeof remote !== 'object') return;
    const r = normalizeData(clone(remote));

    this.mergeCategories(r.categories);
    this.mergeById(this.data.operations, r.operations, 'id');
    this.mergeById(this.data.savings, r.savings, 'id');
    this.mergeById(this.data.plans, r.plans, 'month');
    this.mergeById(this.data.recurring, r.recurring, 'id');
    repairRecurring(this.data);
    this.save();
  }

  mergeCategories(remote) {
    if (!Array.isArray(remote) || remote.length === 0) return;
    if (!Array.isArray(this.data.categories)) this.data.categories = [];
    if (this.data.categories.length === 0) {
      this.data.categories = clone(remote);
      return;
    }
    const indexes = new Map();
    this.data.categories.forEach((item, i) => indexes.set(item.code, i));
    for (const item of remote) {
      if (!item || !item.code) continue;
      const i = indexes.get(item.code);
      if (i === undefined) {
        this.data.categories.push(clone(item));
        indexes.set(item.code, this.data.categories.length - 1);
      } else if (Number(item.updatedAt || 0) > Number(this.data.categories[i].updatedAt || 0)) {
        this.data.categories[i] = clone(item);
      }
    }
  }

  mergeById(local, remote, key) {
    const indexes = new Map();
    local.forEach((item, i) => indexes.set(item[key], i));
    for (const item of remote) {
      if (!item[key]) continue;
      const i = indexes.get(item[key]);
      if (i === undefined) {
        local.push(clone(item));
        indexes.set(item[key], local.length - 1);
      } else if (Number(item.updatedAt || 0) > Number(local[i].updatedAt || 0)) {
        local[i] = clone(item);
      }
    }
  }
}
