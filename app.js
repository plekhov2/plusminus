import * as D from './dates.js';
import { formatMoney, formatSigned, parseAmount } from './money.js';
import { categoryName, categoryColor, categoriesForKind, DEFAULT_CATEGORIES, categoryList } from './categories.js';
import { Store } from './store.js';
import { loadSettings, updateSettings } from './settings.js';
import {
  getToken, setToken, clearToken, takeOAuthError, takeOAuthReturn, markOAuthReturn
} from './auth.js';
import { buildAuthUrl, BOT_PROXY } from './config.js';
import { syncStore } from './sync.js';
import { exportToExcel, exportToBase64, parseImportWorkbook, mergeImportedData } from './excel.js';

const $ = id => document.getElementById(id);

const state = {
  store: null,
  settings: loadSettings(),
  tg: window.Telegram && window.Telegram.WebApp ? window.Telegram.WebApp : null,
  month: D.todayMonth(),
  tab: 'month',
  pageStack: ['main'],
  editor: null,
  modal: null,
  syncing: false,
  lastError: '',
  autoSyncSuppress: false,
  renderKey: '',
  pageKey: ''
};

let toastTimer = null;
let autoSyncTimer = null;

/* ------------------------------------------------------------------ */
/*  Утилиты                                                            */
/* ------------------------------------------------------------------ */

function esc(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

function page() {
  return state.pageStack[state.pageStack.length - 1];
}

function toast(message, error = false, duration = 0) {
  const el = $('toast');
  if (!el) return;
  el.textContent = message;
  el.classList.toggle('error', error);
  el.classList.remove('hidden');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), duration || (error ? 7000 : 3200));
}

function canUseTelegramBot() {
  return !!(state.tg && state.tg.initData && state.tg.initDataUnsafe && state.tg.initDataUnsafe.user);
}

function emptyState(text) {
  return '<div class="card empty-card">' + esc(text) + '</div>';
}

function breakableName(text) {
  return esc(String(text || '').replace(/\+/g, '+\u200B').replace(/\//g, '/\u200B'));
}

function formatDateTime(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  return D.pad2(d.getDate()) + '.' + D.pad2(d.getMonth() + 1) + '.' + d.getFullYear()
    + ' ' + D.pad2(d.getHours()) + ':' + D.pad2(d.getMinutes());
}

function themeColors(dark) {
  return {
    bg: dark ? '#0B1220' : '#F5F7FA'
  };
}

function isDark() {
  if (state.settings.theme === 'dark') return true;
  if (state.settings.theme === 'light') return false;
  if (state.tg && state.tg.colorScheme) return state.tg.colorScheme === 'dark';
  return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function applyTheme() {
  const dark = isDark();
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
  const colors = themeColors(dark);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', colors.bg);
  if (state.tg) {
    try {
      state.tg.setHeaderColor(colors.bg);
      state.tg.setBackgroundColor(colors.bg);
    } catch {
      // старые версии Telegram не поддерживают эти методы
    }
  }
}

function setupTelegram() {
  const tg = state.tg;
  if (!tg) return;
  try {
    tg.ready();
    tg.expand();
  } catch {
    // вне Telegram
  }
  try {
    if (tg.BackButton) tg.BackButton.onClick(() => handleBack());
  } catch {
    // ignore
  }
  try {
    tg.onEvent('themeChanged', () => {
      if (state.settings.theme === 'auto') applyTheme();
    });
  } catch {
    // ignore
  }
}

function updateBackButton() {
  const tg = state.tg;
  if (!tg || !tg.BackButton) return;
  try {
    if (state.modal || state.pageStack.length > 1) tg.BackButton.show();
    else tg.BackButton.hide();
  } catch {
    // ignore
  }
}

/* ------------------------------------------------------------------ */
/*  Инициализация                                                      */
/* ------------------------------------------------------------------ */

async function init() {
  state.settings = loadSettings();
  setupTelegram();
  applyTheme();

  let seed;
  try {
    const res = await fetch('seed.json', { cache: 'no-store' });
    seed = res.ok ? await res.json() : null;
  } catch {
    seed = null;
  }
  if (!seed) {
    seed = {
      version: 2,
      updatedAt: 0,
      categories: DEFAULT_CATEGORIES,
      operations: [],
      savings: [],
      plans: [],
      recurring: []
    };
  }
  state.store = new Store(seed);

  state.store.generateRecurring(state.month);
  $('loading').classList.add('hidden');
  $('mainShell').classList.remove('hidden');

  const oauthError = takeOAuthError();
  if (oauthError) toast('Яндекс: ' + oauthError, true);
  const returned = takeOAuthReturn();

  render();
  state.store.onSave = () => {
    if (state.autoSyncSuppress) return;
    scheduleAutoSync();
  };
  if (returned && getToken()) {
    await performSync(true);
  } else if (getToken()) {
    scheduleAutoSync(800);
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.store && getToken()) {
      scheduleAutoSync(1200);
    }
  });
  window.addEventListener('online', () => {
    if (state.store && getToken()) scheduleAutoSync(800);
  });
}

/* ------------------------------------------------------------------ */
/*  Рендер                                                             */
/* ------------------------------------------------------------------ */

function render() {
  if (!state.store) return;
  renderMain();

  const current = page();
  const overlay = $('pageOverlay');
  if (current === 'main') {
    overlay.classList.add('hidden');
    overlay.innerHTML = '';
    state.pageKey = '';
  } else {
    const oldScroll = state.pageKey === current ? overlay.scrollTop : 0;
    overlay.classList.remove('hidden');
    overlay.innerHTML = current === 'settings' ? settingsPageHtml()
      : current === 'categories' ? categoriesPageHtml()
      : recurringPageHtml();
    overlay.scrollTop = state.pageKey === current ? oldScroll : 0;
    state.pageKey = current;
  }
  updateBackButton();
}

function renderMain() {
  const view = $('view');
  const title = $('monthTitle');
  if (!view || !title) return;

  state.store.generateRecurring(state.month);
  title.textContent = D.monthLabel(state.month);

  const connected = !!getToken();
  const syncBtn = $('syncBtn');
  if (syncBtn) syncBtn.classList.toggle('connected', connected);

  document.querySelectorAll('#bottomNav .nav-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.tab === state.tab);
  });

  const fab = $('fab');
  if (fab) {
    fab.setAttribute('aria-label', state.tab === 'savings' ? 'Добавить в копилку' : 'Добавить операцию');
    fab.title = state.tab === 'savings' ? 'Добавить в копилку' : 'Добавить операцию';
  }

  const key = state.tab + '|' + state.month;
  const oldScroll = state.renderKey === key ? view.scrollTop : 0;

  if (state.tab === 'month') view.innerHTML = monthHtml();
  else if (state.tab === 'ops') view.innerHTML = opsHtml();
  else view.innerHTML = savingsHtml();

  view.scrollTop = oldScroll;
  state.renderKey = key;
}

function monthHtml() {
  const month = state.month;
  const ops = state.store.opsForMonth(month);
  const income = ops.filter(o => o.kind === 1).reduce((s, o) => s + o.amount, 0);
  const expense = ops.filter(o => o.kind === 0).reduce((s, o) => s + o.amount, 0);
  const balance = income - expense;
  const plan = state.store.getPlan(month);
  const saved = state.store.savingsInMonth(month);
  const wallet = state.store.savingsBalance();

  const catTotals = new Map();
  for (const o of ops) {
    if (o.kind !== 0) continue;
    catTotals.set(o.category, (catTotals.get(o.category) || 0) + o.amount);
  }
  const cats = [...catTotals.entries()].sort((a, b) => b[1] - a[1]);
  const maxCat = cats.length ? cats[0][1] : 0;

  const weekTotals = new Map();
  for (const o of ops) {
    if (o.kind !== 0) continue;
    const ws = D.weekStart(D.parseDate(o.date));
    const key = D.formatDate(ws);
    const item = weekTotals.get(key);
    if (item) item.sum += o.amount;
    else weekTotals.set(key, { weekStart: ws, sum: o.amount });
  }
  const weeks = [...weekTotals.values()].sort((a, b) => a.weekStart - b.weekStart);
  const ms = D.monthStart(month);
  const me = D.monthEnd(month);

  const summary = `
    <section class="card summary-card">
      <div class="metrics">
        <div class="metric">
          <div class="metric-label">Доходы</div>
          <div class="metric-value green">${formatMoney(income)}</div>
        </div>
        <div class="metric">
          <div class="metric-label">Расходы</div>
          <div class="metric-value red">${formatMoney(expense)}</div>
        </div>
        <div class="metric">
          <div class="metric-label">Баланс</div>
          <div class="metric-value ${balance >= 0 ? 'green' : 'red'}">${formatMoney(balance)}</div>
        </div>
      </div>
    </section>`;

  const planHtml = planCardHtml(plan, saved, wallet);

  const categoriesHtml = cats.length ? `
    <section class="card">
      <h2>Расходы по категориям</h2>
      <div class="category-list">
        ${cats.map(([code, sum]) => {
          const width = maxCat > 0 ? Math.round(sum / maxCat * 100) : 0;
          return `
            <div class="cat-item">
              <div class="cat-line">
                <span class="cat-name">${breakableName(categoryName(state.store.data, code))}</span>
                <span class="cat-sum">${formatMoney(sum)}</span>
              </div>
              <div class="bar"><span style="width:${width}%;background:${categoryColor(code)}"></span></div>
            </div>`;
        }).join('')}
      </div>
    </section>` : '';

  const weeksHtml = weeks.length ? `
    <section class="card">
      <h2>Недели</h2>
      <div class="week-list">
        ${weeks.map(w => {
          const from = w.weekStart < ms ? ms : w.weekStart;
          const endWeek = new Date(w.weekStart.getFullYear(), w.weekStart.getMonth(), w.weekStart.getDate() + 6);
          const to = endWeek > me ? me : endWeek;
          return `
            <div class="week-row">
              <span>Неделя ${D.weekNumber(w.weekStart)} · ${D.rangeLabel(from, to)}</span>
              <strong>${formatMoney(w.sum)}</strong>
            </div>`;
        }).join('')}
      </div>
    </section>` : '';

  const noData = state.store.data.operations.length === 0
    && state.store.data.savings.length === 0
    && state.store.data.plans.length === 0
    && state.store.data.recurring.length === 0;
  let empty = '';
  if (ops.length === 0) {
    empty = noData && !getToken()
      ? `<div class="card empty-card">
           <div>Данные пока пусты.</div>
           <button type="button" class="btn primary" data-action="open-settings">Подключить Яндекс</button>
         </div>`
      : emptyState('За этот месяц операций нет. Добавьте первую кнопкой «＋».');
  }

  return summary + planHtml + categoriesHtml + weeksHtml + empty;
}

function planCardHtml(plan, saved, wallet) {
  let progress = 0;
  if (plan > 0) progress = Math.max(0, Math.min(100, saved / plan * 100));
  const diff = saved - plan;
  let status = '<span class="muted">План не задан</span>';
  if (plan > 0) {
    status = diff >= 0
      ? '<span class="green">Профицит ' + formatSigned(diff) + '</span>'
      : '<span class="red">Дефицит ' + formatSigned(diff) + '</span>';
  }
  return `
    <section class="card plan-card">
      <div class="section-head">
        <h2>Накопления</h2>
        <button type="button" class="text-btn" data-action="edit-plan">Изменить</button>
      </div>
      <div class="plan-lines">
        <span>План: <b>${formatMoney(plan)}</b></span>
        <span>Отложено: <b>${formatMoney(saved)}</b></span>
      </div>
      <div class="progress"><span style="width:${progress}%"></span></div>
      <div class="plan-status">${status}</div>
      <div class="plan-total muted">В копилке: ${formatMoney(wallet)}</div>
    </section>`;
}

function opsHtml() {
  const ops = state.store.opsForMonth(state.month);
  if (ops.length === 0) return emptyState('За этот месяц операций нет');

  const groups = new Map();
  for (const o of ops) {
    const g = groups.get(o.date);
    if (g) g.push(o);
    else groups.set(o.date, [o]);
  }

  return [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([date, list]) => `
    <section class="day-group">
      <div class="day-head">${esc(D.dayLabel(date))}</div>
      <div class="card op-card">
        ${list.map(o => `
          <button type="button" class="op-row" data-action="edit-op" data-id="${esc(o.id)}">
            <span class="cat-dot" style="background:${categoryColor(o.category)}"></span>
            <span class="op-main">
              <span class="op-title">${esc(categoryName(state.store.data, o.category))}</span>
              ${o.note ? `<span class="op-note">${esc(o.note)}</span>` : ''}
            </span>
            <span class="op-amount ${o.kind === 1 ? 'green' : 'red'}">${formatSigned(o.kind === 1 ? o.amount : -o.amount)}</span>
          </button>`).join('')}
      </div>
    </section>`).join('');
}

function savingsHtml() {
  const month = state.month;
  const wallet = state.store.savingsBalance();
  const saved = state.store.savingsInMonth(month);
  const plan = state.store.getPlan(month);
  const list = state.store.savingsList().filter(s => s.date && s.date.startsWith(month));

  const summary = `
    <section class="card savings-summary">
      <div class="muted">В копилке</div>
      <div class="big-number">${formatMoney(wallet)}</div>
      <div class="savings-month ${saved >= 0 ? 'green' : 'red'}">За ${esc(D.monthLabel(month))}: ${formatSigned(saved)}</div>
    </section>`;

  const listHtml = list.length ? `
    <section class="card list-card">
      <h2>Переводы за месяц</h2>
      <div class="savings-list">
        ${list.map(s => `
          <button type="button" class="savings-row" data-action="edit-saving" data-id="${esc(s.id)}">
            <span class="saving-main">
              <span class="saving-date">${esc(D.dateLabel(s.date))}</span>
              ${s.note ? `<span class="saving-note">${esc(s.note)}</span>` : ''}
            </span>
            <strong class="${s.amount >= 0 ? 'green' : 'red'}">${formatSigned(s.amount)}</strong>
          </button>`).join('')}
      </div>
    </section>` : emptyState('За этот месяц переводов в копилку не было');

  return summary + planCardHtml(plan, saved, wallet) + listHtml;
}

function settingsPageHtml() {
  const token = getToken();
  const connected = !!token;
  const last = state.settings.lastSync;
  const active = state.settings.theme;
  const bot = canUseTelegramBot();
  const categoriesCount = categoryList(state.store.data).length;

  return `
    <div class="page-header">
      <button type="button" class="icon-btn small" data-action="back" aria-label="Назад">‹</button>
      <h1>Настройки</h1>
    </div>
    <div class="page-content">
      <section class="card">
        <h2>Тема</h2>
        <div class="segmented">
          ${themeButton('auto', 'Авто', active)}
          ${themeButton('light', 'Светлая', active)}
          ${themeButton('dark', 'Тёмная', active)}
        </div>
      </section>

      <section class="card">
        <h2>Яндекс.Диск</h2>
        <div class="status-line">
          <span class="status-dot ${connected ? 'ok' : ''}"></span>
          <span class="${connected ? 'green' : 'muted'}">${connected ? 'Подключено' : 'Не подключено'}</span>
        </div>
        <div class="muted small">${last ? 'Последняя синхронизация: ' + formatDateTime(last) : 'Синхронизация ещё не выполнялась'}</div>
        ${state.lastError ? `<div class="hint red">Ошибка синхронизации: ${esc(state.lastError)}</div>` : ''}
        <div class="button-row">
          <button type="button" class="btn ${connected ? 'secondary' : 'primary'}" data-action="login-yandex">${connected ? 'Войти заново' : 'Войти в Яндекс'}</button>
          <button type="button" class="btn secondary" data-action="sync" ${connected ? '' : 'disabled'}>Синхронизировать</button>
          ${connected ? '<button type="button" class="btn ghost" data-action="logout-yandex">Отключить</button>' : ''}
        </div>
        <p class="hint">Приложение работает только с папкой приложения на Диске. Остальные файлы ему недоступны. Загрузка и скачивание идут через облачную функцию Яндекс Облака; данные хранятся только в вашем Яндекс.Диске.</p>
        <p class="hint">Синхронизация сама запускается после изменений с небольшой задержкой и при открытии приложения. Кнопка «Синхронизировать» запускает её вручную.</p>
      </section>

      <section class="card">
        <h2>Экспорт и импорт</h2>
        <p class="hint">Обмен данными через Excel. Импорт понимает файл, созданный этим приложением, а также экспорт Android/Windows-версии.</p>
        <div class="button-row">
          <button type="button" class="btn primary" data-action="export-excel">Экспорт в Excel</button>
          <button type="button" class="btn secondary" data-action="import-excel">Импорт из Excel</button>
        </div>
        ${bot ? `
          <p class="hint">Через Telegram-бота: экспорт придёт файлом в чат с @PlusMinusFinBot. Для импорта отправьте .xlsx в этот чат и нажмите «Взять Excel из чата».</p>
          <div class="button-row">
            <button type="button" class="btn secondary" data-action="export-bot">Отправить Excel в чат</button>
            <button type="button" class="btn secondary" data-action="import-bot">Взять Excel из чата</button>
          </div>` : ''}
        <p class="hint">Импорт добавляет новые записи и обновляет совпадающие, текущие данные не удаляет. После импорта нажмите «Синхронизировать», чтобы отправить данные на Диск.</p>
      </section>

      <button type="button" class="card row-card" data-action="open-categories">
        <span>
          <b>Категории</b>
          <span class="muted small">${categoriesCount} · редактировать, добавлять и удалять</span>
        </span>
        <span class="chevron">›</span>
      </button>

      <button type="button" class="card row-card" data-action="open-recurring">
        <span>
          <b>Повторяющиеся платежи</b>
          <span class="muted small">Автоматические операции каждый месяц</span>
        </span>
        <span class="chevron">›</span>
      </button>

      <details class="card details-card">
        <summary>Вставить токен вручную</summary>
        <p class="hint">Если окно входа Яндекса не открывается, можно вставить OAuth-токен вручную.</p>
        <input id="manualToken" class="input" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="OAuth-токен">
        <button type="button" class="btn secondary" data-action="connect-manual-token">Подключить</button>
      </details>

      <section class="card about-card">
        <h2>Плюс-Минус 1.0</h2>
        <p class="hint">Доходы, расходы, недели, копилка и повторяющиеся платежи. Данные хранятся в браузере и синхронизируются через файл plusminus.json в папке приложения на Яндекс.Диске.</p>
      </section>
    </div>`;
}

function themeButton(value, label, active) {
  return `<button type="button" class="segment ${active === value ? 'active' : ''}" data-action="set-theme" data-theme="${value}">${label}</button>`;
}

function recurringPageHtml() {
  const list = state.store.recurringList();
  const rows = list.length ? list.map(r => `
    <button type="button" class="rec-row" data-action="edit-recurring" data-id="${esc(r.id)}">
      <span class="rec-main">
        <b>${esc(r.title || categoryName(state.store.data, r.category))}</b>
        <span class="muted small">${esc(categoryName(state.store.data, r.category))} · день ${r.day} · с ${esc(D.monthLabelGenitive(r.startMonth))}</span>
      </span>
      <strong class="${r.kind === 1 ? 'green' : 'red'}">${formatMoney(r.amount)}</strong>
    </button>`).join('') : '';

  return `
    <div class="page-header">
      <button type="button" class="icon-btn small" data-action="back" aria-label="Назад">‹</button>
      <h1>Повторяющиеся</h1>
    </div>
    <div class="page-content">
      <p class="hint page-intro">Создаются автоматически каждый месяц, начиная с указанного.</p>
      <section class="card">
        ${rows || '<div class="empty-inline">Пока нет повторяющихся платежей</div>'}
      </section>
      <button type="button" class="btn primary full" data-action="add-recurring">＋ Добавить платёж</button>
      <p class="hint">Уже созданные операции можно редактировать в разделе «Операции». Изменение шаблона влияет на будущие месяцы.</p>
    </div>`;
}

/* ------------------------------------------------------------------ */
/*  Категории                                                          */
/* ------------------------------------------------------------------ */

function categoryUsage(code) {
  const data = state.store.data;
  return {
    operations: (data.operations || []).filter(o => o.category === code && o.deleted === 0).length,
    recurring: (data.recurring || []).filter(r => r.category === code && r.deleted === 0).length
  };
}

function isFallbackCategory(code) {
  return code === 'other_exp' || code === 'other_income';
}

function fallbackCategoryName(kind) {
  const code = kind === 1 ? 'other_income' : 'other_exp';
  const found = categoryList(state.store.data).find(c => c.code === code);
  return found ? found.name : (kind === 1 ? 'Прочий доход' : 'Прочие расходы');
}

function ensureFallbackCategory(kind) {
  const data = state.store.data;
  if (!Array.isArray(data.categories)) data.categories = [];
  const normalizedKind = kind === 1 ? 1 : 0;
  const code = normalizedKind === 1 ? 'other_income' : 'other_exp';
  let category = data.categories.find(c => c.code === code);
  const now = Date.now();
  if (!category) {
    category = {
      code,
      name: normalizedKind === 1 ? 'Прочий доход' : 'Прочие расходы',
      kind: normalizedKind,
      updatedAt: now,
      deleted: 0
    };
    data.categories.push(category);
  } else {
    if (Number(category.deleted) === 1) {
      category.deleted = 0;
      category.updatedAt = now;
    }
    if (Number(category.kind) !== normalizedKind) {
      category.kind = normalizedKind;
      category.updatedAt = now;
    }
  }
  return category;
}

function newCategoryCode() {
  const used = new Set((state.store.data.categories || []).map(c => c.code));
  let code;
  do {
    code = 'cat_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  } while (used.has(code));
  return code;
}

function categoryKindChips(kind, locked = false) {
  const style = locked ? ' style="opacity:.5;cursor:default"' : '';
  return `
    <div class="chips">
      <button type="button" class="chip ${kind === 0 ? 'active' : ''}" data-action="category-kind" data-kind="0"${locked ? ' disabled' : ''}${style}>Расход</button>
      <button type="button" class="chip ${kind === 1 ? 'active' : ''}" data-action="category-kind" data-kind="1"${locked ? ' disabled' : ''}${style}>Доход</button>
    </div>`;
}

function categoryKindLocked(editor) {
  return !!(editor && (editor.fallback || (editor.usage && editor.usage.operations + editor.usage.recurring > 0)));
}

function categoriesPageHtml() {
  const cats = categoryList(state.store.data);
  const rows = kind => {
    const list = cats.filter(c => Number(c.kind) === kind);
    if (!list.length) return '<div class="empty-inline">Нет категорий</div>';
    return list.map(c => `
      <button type="button" class="op-row" data-action="edit-category" data-code="${esc(c.code)}">
        <span class="cat-dot" style="background:${categoryColor(c.code)}"></span>
        <span class="op-main">
          <span class="op-title">${esc(c.name)}</span>
          ${isFallbackCategory(c.code) ? '<span class="muted small">базовая</span>' : ''}
        </span>
        <span class="chevron">›</span>
      </button>`).join('');
  };

  return `
    <div class="page-header">
      <button type="button" class="icon-btn small" data-action="back" aria-label="Назад">‹</button>
      <h1>Категории</h1>
    </div>
    <div class="page-content">
      <p class="hint page-intro">Названия видны в операциях и списках. При удалении категории её записи переносятся в «Прочие».</p>
      <section class="card">
        <h2>Расходы</h2>
        ${rows(0)}
      </section>
      <section class="card">
        <h2>Доходы</h2>
        ${rows(1)}
      </section>
      <button type="button" class="btn primary full" data-action="add-category">＋ Добавить категорию</button>
    </div>`;
}

function openCategoryEditor(code) {
  const data = state.store.data;
  const existing = code
    ? (data.categories || []).find(c => c.code === code && Number(c.deleted || 0) !== 1)
    : null;
  if (code && !existing) {
    toast('Категория не найдена', true);
    return;
  }
  const usage = existing ? categoryUsage(existing.code) : { operations: 0, recurring: 0 };
  const locked = existing ? (isFallbackCategory(existing.code) || usage.operations + usage.recurring > 0) : false;
  state.editor = {
    type: 'category',
    code: existing ? existing.code : '',
    name: existing ? existing.name : '',
    kind: existing ? (Number(existing.kind) === 1 ? 1 : 0) : 0,
    usage,
    fallback: existing ? isFallbackCategory(existing.code) : false,
    existing: !!existing
  };

  let hint;
  if (!existing) {
    hint = 'Название будет отображаться в операциях и списках.';
  } else if (state.editor.fallback) {
    hint = 'Базовая категория: её можно переименовать, но нельзя удалить или сменить тип.';
  } else if (usage.operations + usage.recurring > 0) {
    hint = 'Используется: операций — ' + usage.operations + ', повторяющихся — ' + usage.recurring +
      '. Переименовать можно; тип менять нельзя. При удалении записи перенесутся в «' +
      fallbackCategoryName(state.editor.kind) + '».';
  } else {
    hint = 'Категорию можно переименовать или сменить тип.';
  }

  showModal(existing ? 'Категория' : 'Новая категория', `
    <div class="form">
      <label class="field"><span>Название</span><input id="catName" class="input" type="text" maxlength="60" autocomplete="off" value="${esc(state.editor.name)}"></label>
      <div class="field"><span>Тип</span>${categoryKindChips(state.editor.kind, locked)}</div>
      <p class="hint">${esc(hint)}</p>
      <div class="form-actions">
        ${existing && !state.editor.fallback ? '<button type="button" class="btn ghost danger-text" data-action="delete-category">Удалить</button>' : ''}
        <span class="spacer"></span>
        <button type="button" class="btn secondary" data-action="close-modal">Отмена</button>
        <button type="button" class="btn primary" data-action="save-category">Сохранить</button>
      </div>
    </div>`);
}

function updateCategoryKindUi() {
  if (!state.editor || state.editor.type !== 'category') return;
  document.querySelectorAll('[data-action="category-kind"]').forEach(btn => {
    btn.classList.toggle('active', Number(btn.dataset.kind) === state.editor.kind);
  });
}

function saveCategory() {
  const editor = state.editor;
  if (!editor || editor.type !== 'category') return;
  const input = $('catName');
  const name = input ? input.value.trim() : '';
  if (!name) {
    toast('Введите название', true);
    return;
  }
  const data = state.store.data;
  const duplicate = categoryList(data).some(c =>
    c.code !== editor.code && Number(c.kind) === editor.kind &&
    String(c.name || '').toLowerCase() === name.toLowerCase());
  if (duplicate) {
    toast('Категория с таким названием уже есть', true);
    return;
  }

  const now = Date.now();
  if (editor.existing) {
    const category = (data.categories || []).find(c => c.code === editor.code);
    if (!category) {
      toast('Категория не найдена', true);
      closeModal();
      return;
    }
    if (Number(category.kind) !== editor.kind) {
      if (categoryKindLocked(editor)) {
        toast('Тип этой категории менять нельзя', true);
        return;
      }
      category.kind = editor.kind;
    }
    category.name = name;
    category.updatedAt = now;
    if (Number(category.deleted || 0) !== 0) category.deleted = 0;
  } else {
    if (!Array.isArray(data.categories)) data.categories = [];
    data.categories.push({
      code: newCategoryCode(),
      name,
      kind: editor.kind,
      updatedAt: now,
      deleted: 0
    });
  }
  state.store.save();
  closeModal();
  render();
  toast('Категория сохранена');
}

async function deleteCategory() {
  const editor = state.editor;
  if (!editor || editor.type !== 'category' || !editor.existing) return;
  const data = state.store.data;
  const category = (data.categories || []).find(c => c.code === editor.code);
  if (!category) return;
  if (isFallbackCategory(category.code)) {
    toast('Базовую категорию удалить нельзя', true);
    return;
  }

  const usage = categoryUsage(category.code);
  let message = 'Удалить категорию «' + category.name + '»?';
  if (usage.operations + usage.recurring > 0) {
    message += '\n\nЗаписи будут перенесены в «' + fallbackCategoryName(category.kind) +
      '»: операций — ' + usage.operations + ', повторяющихся — ' + usage.recurring + '.';
  }
  if (!(await confirmDialog(message))) return;

  const now = Date.now();
  for (const operation of data.operations || []) {
    if (operation.category !== category.code) continue;
    operation.category = ensureFallbackCategory(operation.kind).code;
    operation.updatedAt = now;
  }
  for (const recurring of data.recurring || []) {
    if (recurring.category !== category.code) continue;
    recurring.category = ensureFallbackCategory(recurring.kind).code;
    recurring.updatedAt = now;
  }
  category.deleted = 1;
  category.updatedAt = now;
  state.store.save();
  closeModal();
  render();
  toast('Категория удалена');
}

/* ------------------------------------------------------------------ */
/*  Месяцы и вкладки                                                   */
/* ------------------------------------------------------------------ */

function setMonth(ym) {
  if (!ym || ym === state.month) return;
  state.month = ym;
  state.store.generateRecurring(ym);
  render();
}

function setTab(tab) {
  if (tab !== 'month' && tab !== 'ops' && tab !== 'savings') return;
  state.tab = tab;
  render();
}

function openPage(name) {
  if (page() !== name) {
    state.pageStack.push(name);
    render();
  }
}

function handleBack() {
  if (state.modal) {
    closeModal();
    return;
  }
  if (state.pageStack.length > 1) {
    state.pageStack.pop();
    render();
  }
}

/* ------------------------------------------------------------------ */
/*  Модальные окна                                                     */
/* ------------------------------------------------------------------ */

function showModal(title, bodyHtml) {
  state.modal = { title };
  const overlay = $('modalOverlay');
  overlay.innerHTML = `
    <div class="modal-backdrop" data-action="close-modal"></div>
    <div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="sheet-head">
        <h2>${esc(title)}</h2>
        <button type="button" class="icon-btn small" data-action="close-modal" aria-label="Закрыть">✕</button>
      </div>
      <div class="sheet-body">${bodyHtml}</div>
    </div>`;
  overlay.classList.remove('hidden');
  document.body.classList.add('modal-open');
  updateBackButton();
  const first = overlay.querySelector('input, select, textarea');
  if (first) setTimeout(() => first.focus(), 80);
}

function closeModal() {
  state.modal = null;
  state.editor = null;
  const overlay = $('modalOverlay');
  overlay.classList.add('hidden');
  overlay.innerHTML = '';
  document.body.classList.remove('modal-open');
  updateBackButton();
}

function confirmDialog(message) {
  if (state.tg && typeof state.tg.showConfirm === 'function') {
    return new Promise(resolve => {
      try {
        state.tg.showConfirm(message, ok => resolve(!!ok));
        return;
      } catch {
        // fallback
      }
      resolve(window.confirm(message));
    });
  }
  return Promise.resolve(window.confirm(message));
}

function typeChips(kind) {
  return `
    <div class="chips">
      <button type="button" class="chip ${kind === 0 ? 'active' : ''}" data-action="editor-kind" data-kind="0">Расход</button>
      <button type="button" class="chip ${kind === 1 ? 'active' : ''}" data-action="editor-kind" data-kind="1">Доход</button>
    </div>`;
}

function savingsTypeChips(kind) {
  return `
    <div class="chips">
      <button type="button" class="chip ${kind === 0 ? 'active' : ''}" data-action="editor-kind" data-kind="0">Отложить</button>
      <button type="button" class="chip ${kind === 1 ? 'active' : ''}" data-action="editor-kind" data-kind="1">Снять</button>
    </div>`;
}

function categoryChipsHtml(kind, selected) {
  return categoriesForKind(state.store.data, kind).map(c => `
    <button type="button" class="chip ${c.code === selected ? 'active' : ''}" data-action="editor-category" data-code="${esc(c.code)}">${esc(c.name)}</button>`).join('');
}

function updateEditorKindUi() {
  if (!state.editor) return;
  document.querySelectorAll('[data-action="editor-kind"]').forEach(btn => {
    btn.classList.toggle('active', Number(btn.dataset.kind) === state.editor.kind);
  });
  const box = $('editorCategories');
  if (box) box.innerHTML = categoryChipsHtml(state.editor.kind, state.editor.category);
}

function openOperationEditor(id) {
  const existing = id ? state.store.findOp(id) : null;
  const kind = existing ? existing.kind : 0;
  let category = existing ? existing.category : 'food';
  const categories = categoriesForKind(state.store.data, kind);
  if (!categories.some(c => c.code === category)) category = categories[0] ? categories[0].code : 'other_exp';

  state.editor = {
    type: 'op',
    id: existing ? existing.id : '',
    kind,
    category,
    date: existing ? existing.date : (state.month === D.todayMonth() ? D.todayDate() : state.month + '-01'),
    amount: existing ? String(existing.amount) : '',
    note: existing ? (existing.note || '') : ''
  };

  showModal(existing ? 'Операция' : 'Новая операция', `
    <div class="form">
      ${typeChips(state.editor.kind)}
      <label class="field"><span>Сумма, ₽</span><input id="opAmount" class="input" type="text" inputmode="numeric" autocomplete="off" value="${esc(state.editor.amount)}" placeholder="0"></label>
      <div class="field"><span>Категория</span><div id="editorCategories" class="chips">${categoryChipsHtml(state.editor.kind, state.editor.category)}</div></div>
      <label class="field"><span>Дата</span><input id="opDate" class="input" type="date" value="${esc(state.editor.date)}"></label>
      <label class="field"><span>Комментарий</span><input id="opNote" class="input" type="text" autocomplete="off" value="${esc(state.editor.note)}"></label>
      <div class="form-actions">
        ${state.editor.id ? '<button type="button" class="btn ghost danger-text" data-action="delete-operation">Удалить</button>' : ''}
        <span class="spacer"></span>
        <button type="button" class="btn secondary" data-action="close-modal">Отмена</button>
        <button type="button" class="btn primary" data-action="save-operation">Сохранить</button>
      </div>
    </div>`);
}

function openSavingsEditor(id) {
  const existing = id ? state.store.data.savings.find(s => s.id === id && s.deleted === 0) : null;
  state.editor = {
    type: 'savings',
    id: existing ? existing.id : '',
    kind: existing && existing.amount < 0 ? 1 : 0,
    date: existing ? existing.date : (state.month === D.todayMonth() ? D.todayDate() : state.month + '-01'),
    amount: existing ? String(Math.abs(existing.amount)) : '',
    note: existing ? (existing.note || '') : ''
  };

  showModal(existing ? 'Перевод в копилку' : 'Копилка', `
    <div class="form">
      ${savingsTypeChips(state.editor.kind)}
      <label class="field"><span>Сумма, ₽</span><input id="opAmount" class="input" type="text" inputmode="numeric" autocomplete="off" value="${esc(state.editor.amount)}" placeholder="0"></label>
      <label class="field"><span>Дата</span><input id="opDate" class="input" type="date" value="${esc(state.editor.date)}"></label>
      <label class="field"><span>Комментарий</span><input id="opNote" class="input" type="text" autocomplete="off" value="${esc(state.editor.note)}"></label>
      <div class="form-actions">
        ${state.editor.id ? '<button type="button" class="btn ghost danger-text" data-action="delete-saving">Удалить</button>' : ''}
        <span class="spacer"></span>
        <button type="button" class="btn secondary" data-action="close-modal">Отмена</button>
        <button type="button" class="btn primary" data-action="save-saving">Сохранить</button>
      </div>
    </div>`);
}

function openPlanEditor() {
  const current = state.store.getPlan(state.month);
  state.editor = { type: 'plan', amount: current > 0 ? String(current) : '' };
  showModal('План накоплений · ' + D.monthLabel(state.month), `
    <div class="form">
      <p class="hint">Сколько хотите отложить за месяц, ₽</p>
      <label class="field"><span>План, ₽</span><input id="planAmount" class="input" type="text" inputmode="numeric" autocomplete="off" value="${esc(state.editor.amount)}" placeholder="0"></label>
      <div class="form-actions">
        ${current > 0 ? '<button type="button" class="btn ghost danger-text" data-action="remove-plan">Убрать</button>' : ''}
        <span class="spacer"></span>
        <button type="button" class="btn secondary" data-action="close-modal">Отмена</button>
        <button type="button" class="btn primary" data-action="save-plan">Сохранить</button>
      </div>
    </div>`);
}

function openRecurringEditor(id) {
  const existing = id ? state.store.data.recurring.find(r => r.id === id && r.deleted === 0) : null;
  const kind = existing ? existing.kind : 0;
  let category = existing ? existing.category : 'utilities';
  const categories = categoriesForKind(state.store.data, kind);
  if (!categories.some(c => c.code === category)) category = categories[0] ? categories[0].code : 'other_exp';

  state.editor = {
    type: 'recurring',
    id: existing ? existing.id : '',
    kind,
    category,
    title: existing ? (existing.title || '') : '',
    amount: existing ? String(existing.amount) : '',
    day: existing ? existing.day : 1,
    startMonth: existing ? existing.startMonth : D.todayMonth()
  };

  showModal(existing ? 'Платёж' : 'Новый платёж', `
    <div class="form">
      ${typeChips(state.editor.kind)}
      <label class="field"><span>Название</span><input id="recTitle" class="input" type="text" autocomplete="off" value="${esc(state.editor.title)}"></label>
      <label class="field"><span>Сумма, ₽</span><input id="recAmount" class="input" type="text" inputmode="numeric" autocomplete="off" value="${esc(state.editor.amount)}" placeholder="0"></label>
      <div class="field"><span>Категория</span><div id="editorCategories" class="chips">${categoryChipsHtml(state.editor.kind, state.editor.category)}</div></div>
      <label class="field"><span>День месяца (1–31)</span><input id="recDay" class="input" type="number" min="1" max="31" inputmode="numeric" value="${esc(state.editor.day)}"></label>
      <div class="field"><span>Начало</span><div class="static-value">с ${esc(D.monthLabelGenitive(state.editor.startMonth))}</div></div>
      <div class="form-actions">
        ${state.editor.id ? '<button type="button" class="btn ghost danger-text" data-action="delete-recurring">Удалить</button>' : ''}
        <span class="spacer"></span>
        <button type="button" class="btn secondary" data-action="close-modal">Отмена</button>
        <button type="button" class="btn primary" data-action="save-recurring">Сохранить</button>
      </div>
    </div>`);
}

/* ------------------------------------------------------------------ */
/*  Сохранение и удаление                                              */
/* ------------------------------------------------------------------ */

function readDateInput(id) {
  const value = $(id) ? $(id).value : '';
  const d = D.tryParseDate(value);
  if (!d) {
    toast('Укажите дату', true);
    return '';
  }
  return D.formatDate(d);
}

function saveOperation() {
  const ed = state.editor;
  if (!ed) return;
  const amount = parseAmount($('opAmount').value);
  if (amount <= 0) {
    toast('Введите сумму', true);
    return;
  }
  const date = readDateInput('opDate');
  if (!date) return;
  if (!ed.category) {
    toast('Выберите категорию', true);
    return;
  }
  state.store.saveOp({
    id: ed.id || undefined,
    date,
    kind: ed.kind,
    category: ed.category,
    amount,
    note: ($('opNote').value || '').trim(),
    updatedAt: 0,
    deleted: 0
  });
  closeModal();
  toast('Операция сохранена');
  render();
}

async function deleteOperation() {
  const ed = state.editor;
  if (!ed || !ed.id) return;
  if (!(await confirmDialog('Удалить операцию?'))) return;
  state.store.deleteOp(ed.id);
  closeModal();
  render();
}

function saveSaving() {
  const ed = state.editor;
  if (!ed) return;
  const amount = parseAmount($('opAmount').value);
  if (amount <= 0) {
    toast('Введите сумму', true);
    return;
  }
  const date = readDateInput('opDate');
  if (!date) return;
  state.store.saveSavings({
    id: ed.id || undefined,
    date,
    amount: ed.kind === 1 ? -amount : amount,
    note: ($('opNote').value || '').trim(),
    updatedAt: 0,
    deleted: 0
  });
  closeModal();
  toast('Перевод сохранён');
  render();
}

async function deleteSaving() {
  const ed = state.editor;
  if (!ed || !ed.id) return;
  if (!(await confirmDialog('Удалить перевод?'))) return;
  state.store.deleteSavings(ed.id);
  closeModal();
  render();
}

function savePlan() {
  const amount = parseAmount($('planAmount').value);
  state.store.setPlan(state.month, amount);
  closeModal();
  toast('План изменён');
  render();
}

function removePlan() {
  state.store.setPlan(state.month, 0);
  closeModal();
  toast('План убран');
  render();
}

function saveRecurring() {
  const ed = state.editor;
  if (!ed) return;
  const amount = parseAmount($('recAmount').value);
  if (amount <= 0) {
    toast('Введите сумму', true);
    return;
  }
  const day = Number($('recDay').value);
  if (!Number.isFinite(day) || day < 1 || day > 31) {
    toast('День месяца должен быть от 1 до 31', true);
    return;
  }
  if (!ed.category) {
    toast('Выберите категорию', true);
    return;
  }
  const title = ($('recTitle').value || '').trim() || categoryName(state.store.data, ed.category);
  state.store.saveRecurring({
    id: ed.id || undefined,
    title,
    kind: ed.kind,
    category: ed.category,
    amount,
    day,
    startMonth: ed.startMonth,
    note: '',
    updatedAt: 0,
    deleted: 0,
    active: 1
  });
  state.store.generateRecurring(D.todayMonth());
  closeModal();
  toast('Платёж сохранён');
  render();
}

async function deleteRecurring() {
  const ed = state.editor;
  if (!ed || !ed.id) return;
  if (!(await confirmDialog('Удалить повторяющийся платёж?'))) return;
  state.store.deleteRecurring(ed.id);
  closeModal();
  render();
}

/* ------------------------------------------------------------------ */
/*  Синхронизация и вход                                               */
/* ------------------------------------------------------------------ */

function setSyncBusy(busy) {
  state.syncing = busy;
  const btn = $('syncBtn');
  if (btn) {
    btn.disabled = busy;
    btn.classList.toggle('busy', busy);
  }
}

function scheduleAutoSync(delay = 2000) {
  if (!state.store || !getToken()) return;
  if (autoSyncTimer) clearTimeout(autoSyncTimer);
  autoSyncTimer = setTimeout(() => {
    autoSyncTimer = null;
    runAutoSync();
  }, delay);
}

async function runAutoSync() {
  if (!state.store || !getToken()) return;
  if (state.syncing) {
    scheduleAutoSync(1200);
    return;
  }
  await performSync(true, true);
}

async function performSync(auto = false, silent = false) {
  if (state.syncing) return;
  if (!silent && autoSyncTimer) {
    clearTimeout(autoSyncTimer);
    autoSyncTimer = null;
  }
  const token = getToken();
  if (!token) {
    if (!auto && !silent) {
      toast('Подключите Яндекс в настройках', true);
      openPage('settings');
    }
    return;
  }

  setSyncBusy(true);
  state.autoSyncSuppress = true;
  if (!auto && !silent) toast('Синхронизация…');
  try {
    await syncStore(state.store, token, state.month);
    state.settings = updateSettings({ lastSync: Date.now() });
    const hadError = !!state.lastError;
    state.lastError = '';
    if (!silent) {
      toast(auto ? 'Яндекс подключён, данные синхронизированы' : 'Синхронизировано');
    } else if (hadError) {
      toast('Синхронизация восстановлена', false, 4000);
    }
  } catch (e) {
    const status = e && e.status;
    const message = e && e.message ? e.message : 'Не удалось синхронизировать';
    const wasError = !!state.lastError;
    state.lastError = message;
    if (status === 401 || status === 403) {
      clearToken();
      toast('Яндекс просит войти заново', true);
    } else if (!silent || !wasError) {
      toast(message, true);
    }
  } finally {
    state.autoSyncSuppress = false;
    setSyncBusy(false);
    render();
  }
}

function loginYandex() {
  markOAuthReturn();
  window.location.href = buildAuthUrl();
}

async function logoutYandex() {
  if (!(await confirmDialog('Отключить Яндекс на этом устройстве? Локальные данные останутся.'))) return;
  clearToken();
  state.lastError = '';
  state.settings = updateSettings({ lastSync: 0 });
  toast('Яндекс отключён');
  render();
}

async function connectManualToken() {
  const input = $('manualToken');
  const token = input ? input.value.trim() : '';
  if (!token) {
    toast('Вставьте токен', true);
    return;
  }
  setToken(token);
  toast('Токен сохранён');
  await performSync(true);
}

function exportExcel() {
  try {
    exportToExcel(state.store);
    toast('Excel сохранён');
  } catch (e) {
    toast('Не удалось экспортировать: ' + (e && e.message ? e.message : 'ошибка'), true);
  }
}

function readFileBuffer(file) {
  if (file && typeof file.arrayBuffer === 'function') return file.arrayBuffer();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || new Error('Не удалось прочитать файл'));
    reader.readAsArrayBuffer(file);
  });
}

function importResultText(result) {
  const parts = [];
  if (result.operationsAdded || result.operationsUpdated) {
    parts.push('операций: +' + result.operationsAdded + (result.operationsUpdated ? ', обновлено ' + result.operationsUpdated : ''));
  }
  if (result.savingsAdded || result.savingsUpdated) {
    parts.push('копилка: +' + result.savingsAdded + (result.savingsUpdated ? ', обновлено ' + result.savingsUpdated : ''));
  }
  if (result.recurringAdded || result.recurringUpdated) {
    parts.push('платежей: +' + result.recurringAdded + (result.recurringUpdated ? ', обновлено ' + result.recurringUpdated : ''));
  }
  if (result.plansUpdated) parts.push('планов: ' + result.plansUpdated);
  if (result.categoriesAdded) parts.push('новых категорий: ' + result.categoriesAdded);
  const skipped = result.operationsSkipped + result.savingsSkipped + result.recurringSkipped;
  if (skipped) parts.push('дублей пропущено: ' + skipped);
  return parts.length ? 'Импортировано — ' + parts.join('; ') : 'Импорт завершён: новых данных нет';
}

function importFoundText(parsed) {
  const found = [];
  if (parsed.operations.length) found.push('операций: ' + parsed.operations.length);
  if (parsed.savings.length) found.push('копилка: ' + parsed.savings.length);
  if (parsed.recurring.length) found.push('платежей: ' + parsed.recurring.length);
  if (parsed.plans.length) found.push('месяцев с планом: ' + parsed.plans.length);
  return found.join(', ');
}

async function applyImportedWorkbook(parsed, sourceLabel) {
  const ok = await confirmDialog(
    'Импортировать данные ' + sourceLabel + '?\n\n' +
    'Найдено: ' + importFoundText(parsed) + '.\n\n' +
    'Новые записи добавятся к текущим, дубликаты будут пропущены.'
  );
  if (!ok) return false;
  const result = mergeImportedData(state.store, parsed);
  render();
  toast(importResultText(result), false, 6000);
  return true;
}

async function importExcelFile(file) {
  try {
    if (!file) return;
    if (typeof XLSX === 'undefined') throw new Error('Библиотека Excel не загрузилась');
    const buffer = await readFileBuffer(file);
    const workbook = XLSX.read(buffer, { type: 'array' });
    const parsed = parseImportWorkbook(workbook);
    await applyImportedWorkbook(parsed, 'из файла «' + file.name + '»');
  } catch (e) {
    toast('Не удалось импортировать: ' + (e && e.message ? e.message : 'ошибка'), true);
  }
}

async function botRequest(action, payload) {
  let response;
  try {
    response = await fetch(BOT_PROXY + '?action=' + action, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
  } catch {
    throw new Error('Нет связи с облачной функцией');
  }
  let data = null;
  try {
    data = await response.json();
  } catch {
    // ответ может быть не JSON
  }
  if (!response.ok) throw new Error(data && data.error ? data.error : 'Ошибка сервера ' + response.status);
  return data || {};
}

async function exportExcelToBot() {
  if (!canUseTelegramBot()) {
    toast('Откройте приложение через Telegram', true);
    return;
  }
  try {
    const { filename, base64 } = exportToBase64(state.store);
    toast('Отправляю Excel в чат с ботом…', false, 6000);
    const data = await botRequest('telegram-export', {
      initData: state.tg.initData,
      filename,
      contentBase64: base64
    });
    if (!data.ok) throw new Error(data.error || 'Telegram не принял файл');
    toast('Excel отправлен в чат с ботом', false, 6000);
  } catch (e) {
    toast('Не удалось отправить Excel: ' + (e && e.message ? e.message : 'ошибка'), true);
  }
}

async function importExcelFromBot() {
  if (!canUseTelegramBot()) {
    toast('Откройте приложение через Telegram', true);
    return;
  }
  try {
    toast('Ищу Excel в чате с ботом…', false, 6000);
    const data = await botRequest('telegram-import', { initData: state.tg.initData });
    if (!data.ok || !data.contentBase64) throw new Error(data.error || 'Файл не получен');
    if (typeof XLSX === 'undefined') throw new Error('Библиотека Excel не загрузилась');
    const workbook = XLSX.read(data.contentBase64, { type: 'base64' });
    const parsed = parseImportWorkbook(workbook);
    await applyImportedWorkbook(
      parsed,
      'из чата с ботом' + (data.filename ? ' («' + data.filename + '»)' : '')
    );
  } catch (e) {
    toast('Не удалось импортировать из чата: ' + (e && e.message ? e.message : 'ошибка'), true);
  }
}

function importExcel() {
  if (typeof XLSX === 'undefined') {
    toast('Библиотека Excel не загрузилась', true);
    return;
  }
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel';
  input.style.position = 'fixed';
  input.style.left = '-10000px';
  input.addEventListener('change', async () => {
    const file = input.files && input.files[0];
    if (file) await importExcelFile(file);
    input.remove();
  });
  input.addEventListener('cancel', () => input.remove());
  document.body.appendChild(input);
  input.click();
}

/* ------------------------------------------------------------------ */
/*  Действия                                                           */
/* ------------------------------------------------------------------ */

async function handleAction(action, el) {
  switch (action) {
    case 'prev-month':
      setMonth(D.shiftMonth(state.month, -1));
      break;
    case 'next-month':
      setMonth(D.shiftMonth(state.month, 1));
      break;
    case 'current-month':
      setMonth(D.todayMonth());
      break;
    case 'set-tab':
      setTab(el.dataset.tab);
      break;
    case 'open-settings':
      openPage('settings');
      break;
    case 'open-categories':
      openPage('categories');
      break;
    case 'open-recurring':
      openPage('recurring');
      break;
    case 'back':
      handleBack();
      break;
    case 'set-theme':
      state.settings = updateSettings({ theme: el.dataset.theme });
      applyTheme();
      render();
      break;
    case 'login-yandex':
      loginYandex();
      break;
    case 'logout-yandex':
      await logoutYandex();
      break;
    case 'sync':
      await performSync(false);
      break;
    case 'connect-manual-token':
      await connectManualToken();
      break;
    case 'export-excel':
      exportExcel();
      break;
    case 'import-excel':
      importExcel();
      break;
    case 'export-bot':
      await exportExcelToBot();
      break;
    case 'import-bot':
      await importExcelFromBot();
      break;
    case 'add-current':
      if (state.tab === 'savings') openSavingsEditor(null);
      else openOperationEditor(null);
      break;
    case 'edit-plan':
      openPlanEditor();
      break;
    case 'edit-op':
      openOperationEditor(el.dataset.id);
      break;
    case 'edit-saving':
      openSavingsEditor(el.dataset.id);
      break;
    case 'edit-recurring':
      openRecurringEditor(el.dataset.id);
      break;
    case 'edit-category':
      openCategoryEditor(el.dataset.code);
      break;
    case 'add-category':
      openCategoryEditor(null);
      break;
    case 'category-kind':
      if (!state.editor || state.editor.type !== 'category') break;
      if (categoryKindLocked(state.editor)) {
        toast('Тип этой категории менять нельзя', true);
        break;
      }
      state.editor.kind = Number(el.dataset.kind) === 1 ? 1 : 0;
      updateCategoryKindUi();
      break;
    case 'save-category':
      saveCategory();
      break;
    case 'delete-category':
      await deleteCategory();
      break;
    case 'add-recurring':
      openRecurringEditor(null);
      break;
    case 'editor-kind':
      if (state.editor) {
        state.editor.kind = Number(el.dataset.kind) === 1 ? 1 : 0;
        const categories = categoriesForKind(state.store.data, state.editor.kind);
        if (!categories.some(c => c.code === state.editor.category)) {
          state.editor.category = categories[0] ? categories[0].code : 'other_exp';
        }
        updateEditorKindUi();
      }
      break;
    case 'editor-category':
      if (state.editor) {
        state.editor.category = el.dataset.code;
        document.querySelectorAll('[data-action="editor-category"]').forEach(btn => {
          btn.classList.toggle('active', btn.dataset.code === state.editor.category);
        });
      }
      break;
    case 'close-modal':
      closeModal();
      break;
    case 'save-operation':
      saveOperation();
      break;
    case 'delete-operation':
      await deleteOperation();
      break;
    case 'save-saving':
      saveSaving();
      break;
    case 'delete-saving':
      await deleteSaving();
      break;
    case 'save-plan':
      savePlan();
      break;
    case 'remove-plan':
      removePlan();
      break;
    case 'save-recurring':
      saveRecurring();
      break;
    case 'delete-recurring':
      await deleteRecurring();
      break;
    default:
      break;
  }
}

/* ------------------------------------------------------------------ */
/*  События                                                            */
/* ------------------------------------------------------------------ */

document.addEventListener('click', e => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  handleAction(el.dataset.action, el).catch(err => {
    console.error(err);
    toast('Ошибка: ' + (err && err.message ? err.message : 'неизвестная'), true);
  });
});

document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  if (state.modal) {
    closeModal();
  } else if (state.pageStack.length > 1) {
    handleBack();
  }
});

if (window.matchMedia) {
  try {
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      if (state.settings.theme === 'auto') applyTheme();
    });
  } catch {
    // старый браузер
  }
}

init().catch(err => {
  console.error(err);
  const loading = $('loading');
  if (loading) loading.textContent = 'Ошибка запуска. Обновите страницу.';
});
