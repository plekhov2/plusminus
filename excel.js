import {
  dateLabel, monthLabel, monthStart, monthEnd, weekStart, weekNumber, rangeLabel,
  todayMonth, todayDate, parseDate, pad2, formatDate, tryParseDate, MONTHS_NOM
} from './dates.js';
import { categoryName, categoryList } from './categories.js';

function sheetFromAoa(aoa, options = {}) {
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const rows = aoa.length;
  const cols = rows > 0 ? aoa[0].length : 0;
  if (options.moneyCols) {
    for (let r = 1; r < rows; r++) {
      for (const c of options.moneyCols) {
        const cell = ws[XLSX.utils.encode_cell({ r, c })];
        if (cell && cell.t === 'n') cell.z = '#,##0';
      }
    }
  }
  if (options.widths) {
    ws['!cols'] = options.widths.map(wch => ({ wch }));
  }
  if (rows > 1 && cols > 0) {
    ws['!autofilter'] = {
      ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows - 1, c: cols - 1 } })
    };
  }
  return ws;
}

export function buildWorkbook(store) {
  const data = store.data;
  const ops = data.operations.filter(o => o.deleted === 0)
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const savings = data.savings.filter(s => s.deleted === 0)
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));

  const monthSet = new Set();
  for (const o of ops) if (o.date && o.date.length >= 7) monthSet.add(o.date.slice(0, 7));
  for (const s of savings) if (s.date && s.date.length >= 7) monthSet.add(s.date.slice(0, 7));
  for (const p of data.plans) if (p.deleted === 0 && p.amount > 0) monthSet.add(p.month);
  monthSet.add(todayMonth());
  const months = [...monthSet].sort();

  const wb = XLSX.utils.book_new();

  const opsAoa = [
    ['Дата', 'Тип', 'Категория', 'Сумма, ₽', 'Комментарий', 'ID'],
    ...ops.map(o => [
      dateLabel(o.date),
      o.kind === 1 ? 'Доход' : 'Расход',
      categoryName(data, o.category),
      o.amount,
      o.note || '',
      o.id
    ])
  ];
  XLSX.utils.book_append_sheet(wb, sheetFromAoa(opsAoa, {
    moneyCols: [3],
    widths: [12, 10, 34, 14, 40, 30]
  }), 'Операции');

  const monthsAoa = [
    ['Месяц', 'Доходы, ₽', 'Расходы, ₽', 'Баланс, ₽', 'План, ₽', 'Отложено, ₽', 'Отклонение, ₽', 'В копилке, ₽']
  ];
  let cumulative = 0;
  for (const month of months) {
    const mops = ops.filter(o => o.date && o.date.startsWith(month));
    const income = mops.filter(o => o.kind === 1).reduce((s, o) => s + o.amount, 0);
    const expense = mops.filter(o => o.kind === 0).reduce((s, o) => s + o.amount, 0);
    const plan = store.getPlan(month);
    const saved = savings.filter(s => s.date && s.date.startsWith(month)).reduce((s, x) => s + x.amount, 0);
    cumulative += saved;
    monthsAoa.push([
      monthLabel(month),
      income,
      expense,
      income - expense,
      plan,
      saved,
      plan > 0 ? saved - plan : null,
      cumulative
    ]);
  }
  XLSX.utils.book_append_sheet(wb, sheetFromAoa(monthsAoa, {
    moneyCols: [1, 2, 3, 4, 5, 6, 7],
    widths: [16, 14, 14, 14, 14, 14, 16, 16]
  }), 'Месяцы');

  const catMap = new Map();
  for (const o of ops) {
    const key = o.date.slice(0, 7) + '|' + o.kind + '|' + o.category;
    const item = catMap.get(key);
    if (item) item.sum += o.amount;
    else catMap.set(key, { month: o.date.slice(0, 7), kind: o.kind, category: o.category, sum: o.amount });
  }
  const cats = [...catMap.values()].sort((a, b) =>
    a.month.localeCompare(b.month) || a.kind - b.kind || a.category.localeCompare(b.category));
  const catsAoa = [
    ['Месяц', 'Тип', 'Категория', 'Сумма, ₽'],
    ...cats.map(c => [
      monthLabel(c.month),
      c.kind === 1 ? 'Доход' : 'Расход',
      categoryName(data, c.category),
      c.sum
    ])
  ];
  XLSX.utils.book_append_sheet(wb, sheetFromAoa(catsAoa, {
    moneyCols: [3],
    widths: [16, 10, 34, 14]
  }), 'Категории');

  const weeksAoa = [['Месяц', 'Неделя', 'Даты', 'Сумма, ₽']];
  for (const month of months) {
    const mops = ops.filter(o => o.kind === 0 && o.date && o.date.startsWith(month));
    if (mops.length === 0) continue;
    const ms = monthStart(month);
    const me = monthEnd(month);
    const groups = new Map();
    for (const o of mops) {
      const ws = weekStart(parseDate(o.date));
      const key = ws.getFullYear() + '-' + ws.getMonth() + '-' + ws.getDate();
      const g = groups.get(key);
      if (g) g.sum += o.amount;
      else groups.set(key, { weekStart: ws, sum: o.amount });
    }
    const sorted = [...groups.values()].sort((a, b) => a.weekStart - b.weekStart);
    for (const g of sorted) {
      const from = g.weekStart < ms ? ms : g.weekStart;
      const endWeek = new Date(g.weekStart.getFullYear(), g.weekStart.getMonth(), g.weekStart.getDate() + 6);
      const to = endWeek > me ? me : endWeek;
      weeksAoa.push([
        monthLabel(month),
        weekNumber(g.weekStart),
        rangeLabel(from, to),
        g.sum
      ]);
    }
  }
  XLSX.utils.book_append_sheet(wb, sheetFromAoa(weeksAoa, {
    moneyCols: [3],
    widths: [16, 10, 20, 14]
  }), 'Недели');

  const savingsAoa = [
    ['Дата', 'Сумма, ₽', 'Комментарий', 'ID'],
    ...savings.map(s => [dateLabel(s.date), s.amount, s.note || '', s.id])
  ];
  XLSX.utils.book_append_sheet(wb, sheetFromAoa(savingsAoa, {
    moneyCols: [1],
    widths: [12, 14, 40, 30]
  }), 'Копилка');

  const recurringAoa = [
    ['Название', 'Тип', 'Категория', 'Сумма, ₽', 'День месяца', 'Начало', 'Активно', 'ID'],
    ...data.recurring.filter(r => r.deleted === 0)
      .sort((a, b) => a.day - b.day || a.title.localeCompare(b.title))
      .map(r => [
        r.title || '',
        r.kind === 1 ? 'Доход' : 'Расход',
        categoryName(data, r.category),
        r.amount,
        r.day,
        monthLabel(r.startMonth),
        r.active !== 0 ? 'да' : 'нет',
        r.id
      ])
  ];
  XLSX.utils.book_append_sheet(wb, sheetFromAoa(recurringAoa, {
    moneyCols: [3],
    widths: [34, 10, 34, 14, 13, 16, 10, 30]
  }), 'Повторяющиеся');

  return wb;
}

export function exportToExcel(store) {
  if (typeof XLSX === 'undefined') throw new Error('Библиотека Excel не загрузилась');
  const wb = buildWorkbook(store);
  XLSX.writeFile(wb, 'PlusMinus-' + todayDate() + '.xlsx', { compression: true });
}

export function exportToBase64(store) {
  if (typeof XLSX === 'undefined') throw new Error('Библиотека Excel не загрузилась');
  const wb = buildWorkbook(store);
  return {
    filename: 'PlusMinus-' + todayDate() + '.xlsx',
    base64: XLSX.write(wb, { bookType: 'xlsx', type: 'base64', compression: true })
  };
}

/* ------------------------------------------------------------------ */
/*  Импорт Excel                                                       */
/* ------------------------------------------------------------------ */

const IMPORT_HEADER_ALIASES = {
  date: ['дата', 'date'],
  type: ['тип', 'type'],
  category: ['категория', 'category'],
  amount: ['сумма', 'amount'],
  note: ['комментарий', 'comment', 'note'],
  id: ['id', 'ид'],
  month: ['месяц', 'month'],
  plan: ['план', 'plan'],
  title: ['название', 'наименование', 'title'],
  day: ['день месяца', 'день', 'day'],
  start: ['начало', 'start'],
  active: ['активно', 'active']
};

function importText(value) {
  return value == null ? '' : String(value).replace(/\u00a0/g, ' ').trim();
}

function importHeaderKey(value) {
  return importText(value).toLowerCase().replace(/\s+/g, ' ');
}

function importColumn(header, field) {
  const normalized = header.map(importHeaderKey);
  const aliases = IMPORT_HEADER_ALIASES[field] || [field];
  for (let i = 0; i < normalized.length; i++) {
    const h = normalized[i];
    if (!h) continue;
    if (aliases.some(a => h === a || h.startsWith(a + ' ') || h.startsWith(a + ',') || h.startsWith(a + ':'))) return i;
  }
  for (let i = 0; i < normalized.length; i++) {
    const h = normalized[i];
    if (aliases.some(a => h.startsWith(a))) return i;
  }
  return -1;
}

function importFindHeader(rows, fields) {
  for (let r = 0; r < Math.min(rows.length, 12); r++) {
    const row = Array.isArray(rows[r]) ? rows[r] : [];
    if (fields.every(field => importColumn(row, field) >= 0)) return r;
  }
  return -1;
}

function importDate(value) {
  if (value == null || value === '') return '';
  if (value instanceof Date && !Number.isNaN(value.getTime())) return formatDate(value);
  if (typeof value === 'number' && Number.isFinite(value)) {
    const parsed = XLSX.SSF && XLSX.SSF.parse_date_code ? XLSX.SSF.parse_date_code(value) : null;
    if (parsed && parsed.y && parsed.m && parsed.d) {
      return parsed.y + '-' + pad2(parsed.m) + '-' + pad2(parsed.d);
    }
  }
  const s = importText(value);
  let d = tryParseDate(s);
  if (d) return formatDate(d);
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:\D.*)?$/);
  if (iso) {
    d = tryParseDate(iso[1] + '-' + iso[2] + '-' + iso[3]);
    if (d) return formatDate(d);
  }
  const ru = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:\D.*)?$/);
  if (ru) {
    d = tryParseDate(ru[1] + '.' + ru[2] + '.' + ru[3]);
    if (d) return formatDate(d);
  }
  return '';
}

function importAmount(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  let s = importText(value).replace(/\u00a0/g, '').replace(/\s/g, '');
  if (!s) return 0;
  s = s.replace(/₽/g, '').replace(/[^\d,.\-]/g, '');
  if (s.includes(',') && s.includes('.')) s = s.replace(/\./g, '').replace(',', '.');
  else s = s.replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

function importMonth(value) {
  if (value == null || value === '') return '';
  if (value instanceof Date && !Number.isNaN(value.getTime())) return formatDate(value).slice(0, 7);
  const s = importText(value);
  if (/^\d{4}-\d{2}$/.test(s)) return s;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 7);
  const m = s.match(/^([А-Яа-яЁё]+)\s+(\d{4})/);
  if (m) {
    const idx = MONTHS_NOM.findIndex(name => name.toLowerCase() === m[1].toLowerCase());
    if (idx >= 0) return m[2] + '-' + pad2(idx + 1);
  }
  return '';
}

function importKind(value) {
  const s = importText(value).toLowerCase();
  if (s.startsWith('доход') || s.startsWith('income') || s === 'приход') return 1;
  if (s.startsWith('расход') || s.startsWith('expense') || s === 'списание') return 0;
  return null;
}

function importActive(value) {
  const s = importText(value).toLowerCase();
  if (s === 'нет' || s === 'no' || s === 'false' || s === '0') return 0;
  return 1;
}

function importSheetRows(workbook, name) {
  if (!workbook || !workbook.Sheets) return null;
  let sheet = workbook.Sheets[name];
  if (!sheet) {
    const key = Object.keys(workbook.Sheets).find(k => importHeaderKey(k) === importHeaderKey(name));
    if (key) sheet = workbook.Sheets[key];
  }
  if (!sheet) return null;
  return XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: '', blankrows: false });
}

export function parseImportWorkbook(workbook) {
  if (typeof XLSX === 'undefined') throw new Error('Библиотека Excel не загрузилась');
  if (!workbook) throw new Error('Файл не открылся');

  const operations = [];
  const savings = [];
  const recurring = [];
  const plans = [];

  const opsRows = importSheetRows(workbook, 'Операции');
  if (!opsRows) throw new Error('В файле нет листа «Операции». Нужен Excel-файл, созданный приложением.');

  const opHeaderRow = importFindHeader(opsRows, ['date', 'type', 'category', 'amount']);
  if (opHeaderRow < 0) throw new Error('На листе «Операции» не найдены нужные колонки');

  const opHeader = opsRows[opHeaderRow] || [];
  const opCols = {
    date: importColumn(opHeader, 'date'),
    type: importColumn(opHeader, 'type'),
    category: importColumn(opHeader, 'category'),
    amount: importColumn(opHeader, 'amount'),
    note: importColumn(opHeader, 'note'),
    id: importColumn(opHeader, 'id')
  };

  for (let r = opHeaderRow + 1; r < opsRows.length; r++) {
    const row = opsRows[r] || [];
    const date = importDate(row[opCols.date]);
    const kind = importKind(row[opCols.type]);
    const category = importText(row[opCols.category]);
    const amount = Math.abs(importAmount(row[opCols.amount]));
    const note = opCols.note >= 0 ? importText(row[opCols.note]) : '';
    const id = opCols.id >= 0 ? importText(row[opCols.id]) : '';
    if (!date || kind === null || !category || !(amount > 0)) continue;
    operations.push({ id, date, kind, category, amount, note });
  }

  const savingsRows = importSheetRows(workbook, 'Копилка');
  if (savingsRows) {
    const headerRow = importFindHeader(savingsRows, ['date', 'amount']);
    if (headerRow >= 0) {
      const header = savingsRows[headerRow] || [];
      const cols = {
        date: importColumn(header, 'date'),
        amount: importColumn(header, 'amount'),
        note: importColumn(header, 'note'),
        id: importColumn(header, 'id')
      };
      for (let r = headerRow + 1; r < savingsRows.length; r++) {
        const row = savingsRows[r] || [];
        const date = importDate(row[cols.date]);
        const amount = importAmount(row[cols.amount]);
        const note = cols.note >= 0 ? importText(row[cols.note]) : '';
        const id = cols.id >= 0 ? importText(row[cols.id]) : '';
        if (!date || amount === 0) continue;
        savings.push({ id, date, amount, note });
      }
    }
  }

  const recurringRows = importSheetRows(workbook, 'Повторяющиеся');
  if (recurringRows) {
    const headerRow = importFindHeader(recurringRows, ['title', 'type', 'category', 'amount', 'day', 'start']);
    if (headerRow >= 0) {
      const header = recurringRows[headerRow] || [];
      const cols = {
        title: importColumn(header, 'title'),
        type: importColumn(header, 'type'),
        category: importColumn(header, 'category'),
        amount: importColumn(header, 'amount'),
        day: importColumn(header, 'day'),
        start: importColumn(header, 'start'),
        active: importColumn(header, 'active'),
        id: importColumn(header, 'id')
      };
      for (let r = headerRow + 1; r < recurringRows.length; r++) {
        const row = recurringRows[r] || [];
        const title = importText(row[cols.title]);
        const kind = importKind(row[cols.type]);
        const category = importText(row[cols.category]);
        const amount = Math.abs(importAmount(row[cols.amount]));
        const day = Math.max(1, Math.min(31, Math.trunc(importAmount(row[cols.day])) || 1));
        const startMonth = importMonth(row[cols.start]);
        const active = cols.active >= 0 ? importActive(row[cols.active]) : 1;
        const id = cols.id >= 0 ? importText(row[cols.id]) : '';
        if (kind === null || !category || !(amount > 0) || !startMonth) continue;
        recurring.push({ id, title, kind, category, amount, day, startMonth, active });
      }
    }
  }

  const monthsRows = importSheetRows(workbook, 'Месяцы');
  if (monthsRows) {
    const headerRow = importFindHeader(monthsRows, ['month', 'plan']);
    if (headerRow >= 0) {
      const header = monthsRows[headerRow] || [];
      const monthCol = importColumn(header, 'month');
      const planCol = importColumn(header, 'plan');
      for (let r = headerRow + 1; r < monthsRows.length; r++) {
        const row = monthsRows[r] || [];
        const month = importMonth(row[monthCol]);
        if (!month) continue;
        plans.push({ month, amount: Math.max(0, importAmount(row[planCol])) });
      }
    }
  }

  if (!operations.length && !savings.length && !recurring.length && !plans.length) {
    throw new Error('В файле не найдено данных для импорта');
  }

  return { operations, savings, recurring, plans };
}

function importHash(value) {
  let h = 2166136261;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function importNewId(prefix) {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
    return 'import:' + prefix + ':' + globalThis.crypto.randomUUID();
  }
  return 'import:' + prefix + ':' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
}

function importAddCount(map, key, delta) {
  const next = (map.get(key) || 0) + delta;
  if (next > 0) map.set(key, next);
  else map.delete(key);
}

function importOperationSignature(op) {
  return [op.date, op.kind, op.category, Number(op.amount || 0).toFixed(2), importText(op.note)].join('|');
}

function importSavingsSignature(tx) {
  return [tx.date, Number(tx.amount || 0).toFixed(2), importText(tx.note)].join('|');
}

function importRecurringSignature(item) {
  return [
    item.title || '', Number(item.kind) === 1 ? 1 : 0, item.category,
    Number(item.amount || 0).toFixed(2), Number(item.day || 1),
    item.startMonth || '', Number(item.active) === 0 ? 0 : 1
  ].join('|');
}

function createImportCategoryResolver(store) {
  const source = Array.isArray(store.data.categories) && store.data.categories.length > 0
    ? store.data.categories
    : categoryList(store.data);
  const categories = source.map(c => ({
    code: String(c.code),
    name: String(c.name || c.code),
    kind: Number(c.kind) === 1 ? 1 : 0,
    updatedAt: Number(c.updatedAt || 0),
    deleted: Number(c.deleted || 0) === 1 ? 1 : 0
  }));
  const byKindName = new Map();
  for (const c of categories) {
    if (Number(c.deleted) === 1) continue;
    byKindName.set(String(c.kind) + '|' + importText(c.name).toLowerCase(), c.code);
  }
  const codes = new Set(categories.map(c => c.code));
  let added = 0;

  function codeFor(name, kind) {
    const n = importText(name) || (kind === 1 ? 'Прочий доход' : 'Прочие расходы');
    const key = String(kind) + '|' + n.toLowerCase();
    let code = byKindName.get(key);
    if (code) return code;
    const base = 'imp_' + (kind === 1 ? 'in_' : 'out_') + importHash(key);
    code = base;
    let suffix = 2;
    while (codes.has(code)) code = base + '_' + (suffix++);
    categories.push({ code, name: n, kind, updatedAt: Date.now(), deleted: 0 });
    codes.add(code);
    byKindName.set(key, code);
    added++;
    return code;
  }

  function commit() {
    store.data.categories = categories;
    return added;
  }

  return { codeFor, commit };
}

export function mergeImportedData(store, parsed) {
  if (!store || !store.data) throw new Error('Хранилище не готово');
  const resolver = createImportCategoryResolver(store);
  const result = {
    operationsAdded: 0, operationsUpdated: 0, operationsSkipped: 0,
    savingsAdded: 0, savingsUpdated: 0, savingsSkipped: 0,
    recurringAdded: 0, recurringUpdated: 0, recurringSkipped: 0,
    plansUpdated: 0, plansSkipped: 0, categoriesAdded: 0
  };
  const stamp = Date.now();

  const opsById = new Map(store.data.operations.map(o => [o.id, o]));
  const opSigCounts = new Map();
  for (const o of store.data.operations) if (o.deleted === 0) importAddCount(opSigCounts, importOperationSignature(o), 1);

  for (const item of parsed.operations || []) {
    const category = resolver.codeFor(item.category, item.kind);
    const incoming = {
      id: item.id || '',
      date: item.date,
      kind: item.kind,
      category,
      amount: item.amount,
      note: item.note || ''
    };
    const target = incoming.id ? opsById.get(incoming.id) : null;
    if (target) {
      const same = target.deleted === 0
        && target.date === incoming.date
        && Number(target.kind) === incoming.kind
        && target.category === incoming.category
        && Number(target.amount) === Number(incoming.amount)
        && (target.note || '') === incoming.note;
      if (same) {
        result.operationsSkipped++;
        continue;
      }
      if (target.deleted === 0) importAddCount(opSigCounts, importOperationSignature(target), -1);
      target.date = incoming.date;
      target.kind = incoming.kind;
      target.category = incoming.category;
      target.amount = incoming.amount;
      target.note = incoming.note;
      target.deleted = 0;
      target.updatedAt = stamp;
      importAddCount(opSigCounts, importOperationSignature(target), 1);
      result.operationsUpdated++;
      continue;
    }
    const sig = importOperationSignature(incoming);
    if ((opSigCounts.get(sig) || 0) > 0) {
      importAddCount(opSigCounts, sig, -1);
      result.operationsSkipped++;
      continue;
    }
    const id = incoming.id || importNewId('op');
    const operation = {
      id, date: incoming.date, kind: incoming.kind, category, amount: incoming.amount,
      note: incoming.note, updatedAt: stamp, deleted: 0
    };
    store.data.operations.push(operation);
    opsById.set(id, operation);
    result.operationsAdded++;
  }

  const savingsById = new Map(store.data.savings.map(s => [s.id, s]));
  const savingsSigCounts = new Map();
  for (const s of store.data.savings) if (s.deleted === 0) importAddCount(savingsSigCounts, importSavingsSignature(s), 1);

  for (const item of parsed.savings || []) {
    const incoming = { id: item.id || '', date: item.date, amount: item.amount, note: item.note || '' };
    const target = incoming.id ? savingsById.get(incoming.id) : null;
    if (target) {
      const same = target.deleted === 0
        && target.date === incoming.date
        && Number(target.amount) === Number(incoming.amount)
        && (target.note || '') === incoming.note;
      if (same) {
        result.savingsSkipped++;
        continue;
      }
      if (target.deleted === 0) importAddCount(savingsSigCounts, importSavingsSignature(target), -1);
      target.date = incoming.date;
      target.amount = incoming.amount;
      target.note = incoming.note;
      target.deleted = 0;
      target.updatedAt = stamp;
      importAddCount(savingsSigCounts, importSavingsSignature(target), 1);
      result.savingsUpdated++;
      continue;
    }
    const sig = importSavingsSignature(incoming);
    if ((savingsSigCounts.get(sig) || 0) > 0) {
      importAddCount(savingsSigCounts, sig, -1);
      result.savingsSkipped++;
      continue;
    }
    const id = incoming.id || importNewId('saving');
    const saving = { id, date: incoming.date, amount: incoming.amount, note: incoming.note, updatedAt: stamp, deleted: 0 };
    store.data.savings.push(saving);
    savingsById.set(id, saving);
    result.savingsAdded++;
  }

  const recurringById = new Map(store.data.recurring.map(r => [r.id, r]));
  const recurringSigCounts = new Map();
  for (const r of store.data.recurring) if (r.deleted === 0) importAddCount(recurringSigCounts, importRecurringSignature(r), 1);

  for (const item of parsed.recurring || []) {
    const category = resolver.codeFor(item.category, item.kind);
    const incoming = {
      id: item.id || '',
      title: item.title || '',
      kind: item.kind,
      category,
      amount: item.amount,
      day: Math.max(1, Math.min(31, Number(item.day) || 1)),
      startMonth: item.startMonth,
      active: Number(item.active) === 0 ? 0 : 1
    };
    const target = incoming.id ? recurringById.get(incoming.id) : null;
    if (target) {
      const same = target.deleted === 0
        && (target.title || '') === incoming.title
        && Number(target.kind) === incoming.kind
        && target.category === incoming.category
        && Number(target.amount) === Number(incoming.amount)
        && Number(target.day) === incoming.day
        && (target.startMonth || '') === incoming.startMonth
        && (Number(target.active) === 0 ? 0 : 1) === incoming.active;
      if (same) {
        result.recurringSkipped++;
        continue;
      }
      if (target.deleted === 0) importAddCount(recurringSigCounts, importRecurringSignature(target), -1);
      const oldNote = target.note || '';
      target.title = incoming.title;
      target.kind = incoming.kind;
      target.category = incoming.category;
      target.amount = incoming.amount;
      target.day = incoming.day;
      target.startMonth = incoming.startMonth;
      target.active = incoming.active;
      target.note = oldNote;
      target.deleted = 0;
      target.updatedAt = stamp;
      importAddCount(recurringSigCounts, importRecurringSignature(target), 1);
      result.recurringUpdated++;
      continue;
    }
    const sig = importRecurringSignature(incoming);
    if ((recurringSigCounts.get(sig) || 0) > 0) {
      importAddCount(recurringSigCounts, sig, -1);
      result.recurringSkipped++;
      continue;
    }
    const id = incoming.id || importNewId('recurring');
    const itemOut = {
      id, title: incoming.title, kind: incoming.kind, category,
      amount: incoming.amount, day: incoming.day, startMonth: incoming.startMonth,
      note: '', updatedAt: stamp, deleted: 0, active: incoming.active
    };
    store.data.recurring.push(itemOut);
    recurringById.set(id, itemOut);
    result.recurringAdded++;
  }

  const plansByMonth = new Map(store.data.plans.map(p => [p.month, p]));
  for (const item of parsed.plans || []) {
    if (!item.month) continue;
    const amount = Math.max(0, Number(item.amount) || 0);
    const target = plansByMonth.get(item.month);
    if (target) {
      const same = Number(target.amount) === amount && (Number(target.deleted) === 1) === (amount === 0);
      if (same) {
        result.plansSkipped++;
        continue;
      }
      target.amount = amount;
      target.deleted = amount > 0 ? 0 : 1;
      target.updatedAt = stamp;
      result.plansUpdated++;
    } else {
      const plan = { month: item.month, amount, updatedAt: stamp, deleted: amount > 0 ? 0 : 1 };
      store.data.plans.push(plan);
      plansByMonth.set(item.month, plan);
      result.plansUpdated++;
    }
  }

  result.categoriesAdded = resolver.commit();
  store.save();
  return result;
}
