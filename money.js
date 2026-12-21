export function formatNumber(value) {
  const n = Math.round(Number(value) || 0);
  return Math.abs(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

export function formatMoney(value) {
  const n = Number(value) || 0;
  return (n < 0 ? '−' : '') + formatNumber(n) + ' ₽';
}

export function formatSigned(value) {
  const n = Number(value) || 0;
  return (n > 0 ? '+' : n < 0 ? '−' : '') + formatNumber(n) + ' ₽';
}

export function parseAmount(text) {
  const digits = String(text == null ? '' : text).replace(/\D/g, '');
  if (!digits) return 0;
  const n = Number(digits);
  return Number.isSafeInteger(n) ? n : 0;
}
