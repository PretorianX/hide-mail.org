export const CATEGORIES = [
  'Надходження від клієнтів',
  'Інше надходження',
  'Оренда',
  'Зарплата',
  'Підрядники',
  'Реклама',
  'Програмне забезпечення',
  'Податки',
  'Банківські комісії',
  'Зв’язок та інтернет',
  'Транспорт',
  'Інші витрати',
];

const RULES = [
  { category: 'Оренда', patterns: [/оренд/i, /rent/i, /landlord/i] },
  { category: 'Зарплата', patterns: [/зарплат/i, /salary/i, /payroll/i, /заробітн/i] },
  { category: 'Реклама', patterns: [/реклам/i, /meta ads/i, /google ads/i, /facebook/i, /instagram/i, /target/i] },
  { category: 'Програмне забезпечення', patterns: [/adobe/i, /google workspace/i, /microsoft/i, /github/i, /figma/i, /notion/i, /zoom/i, /aws/i, /digitalocean/i] },
  { category: 'Податки', patterns: [/подат/i, /єсв/i, /дпс/i, /tax/i, /єдиний внесок/i] },
  { category: 'Банківські комісії', patterns: [/комісі/i, /commission/i, /fee/i] },
  { category: 'Зв’язок та інтернет', patterns: [/київстар/i, /vodafone/i, /lifecell/i, /інтернет/i, /internet/i] },
  { category: 'Транспорт', patterns: [/wog/i, /okko/i, /upg/i, /uklon/i, /bolt/i, /uber/i, /азс/i] },
  { category: 'Підрядники', patterns: [/фоп /i, /підряд/i, /freelance/i, /upwork/i] },
  { category: 'Надходження від клієнтів', patterns: [/клієнт/i, /оплата від/i, /invoice/i, /тов /i, /client/i], incomeOnly: true },
];

const MCC_MAP = {
  6513: 'Оренда',
  7311: 'Реклама',
  5734: 'Програмне забезпечення',
  5732: 'Програмне забезпечення',
  4814: 'Зв’язок та інтернет',
  5541: 'Транспорт',
  4121: 'Транспорт',
};

export function memoryKey(description) {
  return String(description || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export function rememberCorrection(memory, description, category) {
  return { ...memory, [memoryKey(description)]: category };
}

export function categorizeOperation(operation, memory = {}) {
  const key = memoryKey(operation.description);
  if (memory[key]) {
    return { category: memory[key], source: 'memory' };
  }

  if (operation.bankCategory) {
    const mapped = CATEGORIES.find((category) => category.toLowerCase() === operation.bankCategory.toLowerCase());
    if (mapped) {
      return { category: mapped, source: 'bank' };
    }
  }

  const mcc = Number(operation.mcc);
  if (MCC_MAP[mcc] && operation.amount < 0) {
    return { category: MCC_MAP[mcc], source: 'rule' };
  }

  const haystack = `${operation.description || ''} ${operation.counterparty || ''}`;
  for (const rule of RULES) {
    if (rule.incomeOnly && operation.amount < 0) {
      continue;
    }
    if (rule.patterns.some((pattern) => pattern.test(haystack))) {
      return { category: rule.category, source: 'rule' };
    }
  }

  return {
    category: operation.amount >= 0 ? 'Інше надходження' : 'Інші витрати',
    source: 'default',
  };
}

export function applyCategories(rows, memory = {}) {
  return rows.map((row) => {
    const result = categorizeOperation(row, memory);
    return { ...row, category: result.category, categorySource: result.source };
  });
}
