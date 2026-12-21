export const DEFAULT_CATEGORIES = [
  { code: 'salary', name: 'Зарплата', kind: 1 },
  { code: 'other_income', name: 'Прочий доход', kind: 1 },
  { code: 'health', name: 'Здоровье', kind: 0 },
  { code: 'food', name: 'Питание+Стики', kind: 0 },
  { code: 'clothes', name: 'Одежда', kind: 0 },
  { code: 'utilities', name: 'Коммунальные+Паркинг+Связь+Мойка', kind: 0 },
  { code: 'transport', name: 'Транспорт', kind: 0 },
  { code: 'fun', name: 'Развлечения', kind: 0 },
  { code: 'market', name: 'Маркетплейс', kind: 0 },
  { code: 'subs', name: 'Подписка', kind: 0 },
  { code: 'beauty', name: 'Beauty', kind: 0 },
  { code: 'tech', name: 'Техника+Авито', kind: 0 },
  { code: 'fines', name: 'Штрафы/Налоги/Долги', kind: 0 },
  { code: 'cat', name: 'Кошечка', kind: 0 },
  { code: 'other_exp', name: 'Прочие расходы', kind: 0 }
];

export const CATEGORY_COLORS = {
  salary: '#16A34A',
  other_income: '#22C55E',
  health: '#F97316',
  food: '#EF4444',
  clothes: '#EC4899',
  utilities: '#8B5CF6',
  transport: '#3B82F6',
  fun: '#06B6D4',
  market: '#F59E0B',
  subs: '#14B8A6',
  beauty: '#D946EF',
  tech: '#0EA5E9',
  fines: '#64748B',
  cat: '#A855F7',
  other_exp: '#94A3B8'
};

const CATEGORY_PALETTE = [
  '#16A34A', '#F97316', '#EF4444', '#EC4899', '#8B5CF6', '#3B82F6',
  '#06B6D4', '#F59E0B', '#14B8A6', '#D946EF', '#0EA5E9', '#64748B',
  '#A855F7', '#22C55E'
];

export function categoryList(data) {
  if (data && Array.isArray(data.categories) && data.categories.length > 0) {
    return data.categories.filter(c => c && Number(c.deleted || 0) !== 1);
  }
  return DEFAULT_CATEGORIES;
}

export function categoryByCode(data, code) {
  const list = data && Array.isArray(data.categories) && data.categories.length > 0
    ? data.categories
    : DEFAULT_CATEGORIES;
  const found = list.find(c => c.code === code && Number(c.deleted || 0) !== 1)
    || list.find(c => c.code === code);
  return found || { code: code || 'other_exp', name: 'Без категории', kind: 0 };
}

export function categoryName(data, code) {
  return categoryByCode(data, code).name || 'Без категории';
}

export function categoryColor(code) {
  if (CATEGORY_COLORS[code]) return CATEGORY_COLORS[code];
  if (!code) return CATEGORY_COLORS.other_exp;
  let hash = 0;
  for (let i = 0; i < String(code).length; i++) {
    hash = (hash * 31 + String(code).charCodeAt(i)) >>> 0;
  }
  return CATEGORY_PALETTE[hash % CATEGORY_PALETTE.length];
}

export function categoriesForKind(data, kind) {
  const list = categoryList(data).filter(c => Number(c.kind) === Number(kind));
  return list.length > 0 ? list : categoryList(data).filter(c => Number(c.kind) === 0);
}
