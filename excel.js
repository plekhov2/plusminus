import {
  dateLabel, monthLabel, monthStart, monthEnd, weekStart, weekNumber, rangeLabel,
  todayMonth, todayDate, parseDate
} from './dates.js';
import { categoryName } from './categories.js';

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
    ['Дата', 'Тип', 'Категория', 'Сумма, ₽', 'Комментарий'],
    ...ops.map(o => [
      dateLabel(o.date),
      o.kind === 1 ? 'Доход' : 'Расход',
      categoryName(data, o.category),
      o.amount,
      o.note || ''
    ])
  ];
  XLSX.utils.book_append_sheet(wb, sheetFromAoa(opsAoa, {
    moneyCols: [3],
    widths: [12, 10, 34, 14, 40]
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
    ['Дата', 'Сумма, ₽', 'Комментарий'],
    ...savings.map(s => [dateLabel(s.date), s.amount, s.note || ''])
  ];
  XLSX.utils.book_append_sheet(wb, sheetFromAoa(savingsAoa, {
    moneyCols: [1],
    widths: [12, 14, 40]
  }), 'Копилка');

  const recurringAoa = [
    ['Название', 'Тип', 'Категория', 'Сумма, ₽', 'День месяца', 'Начало', 'Активно'],
    ...data.recurring.filter(r => r.deleted === 0)
      .sort((a, b) => a.day - b.day || a.title.localeCompare(b.title))
      .map(r => [
        r.title || '',
        r.kind === 1 ? 'Доход' : 'Расход',
        categoryName(data, r.category),
        r.amount,
        r.day,
        monthLabel(r.startMonth),
        r.active !== 0 ? 'да' : 'нет'
      ])
  ];
  XLSX.utils.book_append_sheet(wb, sheetFromAoa(recurringAoa, {
    moneyCols: [3],
    widths: [34, 10, 34, 14, 13, 16, 10]
  }), 'Повторяющиеся');

  return wb;
}

export function exportToExcel(store) {
  if (typeof XLSX === 'undefined') throw new Error('Библиотека Excel не загрузилась');
  const wb = buildWorkbook(store);
  XLSX.writeFile(wb, 'PlusMinus-' + todayDate() + '.xlsx', { compression: true });
}
