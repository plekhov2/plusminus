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

export function categoryList(data) {
  if (data && Array.isArray(data.categories) && data.categories.length > 0) return data.categories;
  return DEFAULT_CATEGORIES;
}

export function categoryByCode(data, code) {
  const found = categoryList(data).find(c => c.code === code);
  return found || { code: code || 'other_exp', name: 'Без категории', kind: 0 };
}

export function categoryName(data, code) {
  return categoryByCode(data, code).name || 'Без категории';
}

export function categoryColor(code) {
  return CATEGORY_COLORS[code] || CATEGORY_COLORS.other_exp;
}

export function categoriesForKind(data, kind) {
  const list = categoryList(data).filter(c => Number(c.kind) === Number(kind));
  return list.length > 0 ? list : categoryList(data).filter(c => Number(c.kind) === 0);
}
