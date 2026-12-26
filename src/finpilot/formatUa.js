const MONTHS_UA = [
  'січень',
  'лютий',
  'березень',
  'квітень',
  'травень',
  'червень',
  'липень',
  'серпень',
  'вересень',
  'жовтень',
  'листопад',
  'грудень',
];

export function formatMoney(amount, currency = 'UAH') {
  const value = Number(amount) || 0;
  const formatted = new Intl.NumberFormat('uk-UA', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
  return currency === 'UAH' ? `${formatted} ₴` : `${formatted} ${currency}`;
}

export function formatDate(isoDate) {
  if (!isoDate) {
    return '';
  }
  const [year, month, day] = isoDate.split('-').map(Number);
  return new Intl.DateTimeFormat('uk-UA', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(new Date(Date.UTC(year, month - 1, day)));
}

export function formatMonthKey(monthKey) {
  const [year, month] = monthKey.split('-').map(Number);
  return `${MONTHS_UA[month - 1]} ${year}`;
}

export { MONTHS_UA };
