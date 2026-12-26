import { readXlsx } from './xlsx';

const HEADER_ALIASES = {
  date: ['дата i час операції', 'дата і час операції', 'date and time', 'дата', 'date', 'booking date'],
  time: ['час', 'time'],
  description: ['деталі операції', 'опис операції', 'опис', 'description', 'details', 'призначення платежу', 'призначення'],
  amount: [
    'сума в валюті картки (uah)',
    'сума в валюті картки',
    'card currency amount, (uah)',
    'card currency amount (uah)',
    'card currency amount',
    'сума',
    'amount',
  ],
  debit: ['дебет', 'debit', 'витрата'],
  credit: ['кредит', 'credit', 'надходження'],
  currency: ['валюта', 'валюта картки', 'валюта операції', 'operation currency', 'currency'],
  balance: ['залишок після операції', 'залишок на кінець періоду', 'залишок', 'balance'],
  mcc: ['mcc'],
  category: ['категорія', 'category'],
  counterparty: ['контрагент', 'назва контрагента', 'кореспондент'],
};

function normalizeHeader(value) {
  return String(value || '')
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function detectDelimiter(text) {
  const first = text.split(/\r?\n/).find((line) => line.trim()) || '';
  const commas = (first.match(/,/g) || []).length;
  const semis = (first.match(/;/g) || []).length;
  const tabs = (first.match(/\t/g) || []).length;
  if (tabs > commas && tabs > semis) {
    return '\t';
  }
  return semis > commas ? ';' : ',';
}

export function parseCsv(text) {
  const delimiter = detectDelimiter(text);
  const rows = [];
  let current = '';
  let row = [];
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    const next = text[i + 1];
    if (inQuotes) {
      if (char === '"' && next === '"') {
        current += '"';
        i += 1;
      } else if (char === '"') {
        inQuotes = false;
      } else {
        current += char;
      }
    } else if (char === '"') {
      inQuotes = true;
    } else if (char === delimiter) {
      row.push(current);
      current = '';
    } else if (char === '\n') {
      row.push(current);
      rows.push(row);
      row = [];
      current = '';
    } else if (char !== '\r') {
      current += char;
    }
  }
  if (current.length > 0 || row.length > 0) {
    row.push(current);
    rows.push(row);
  }
  return rows.filter((item) => item.some((cell) => String(cell).trim() !== ''));
}

function findColumn(headers, aliases) {
  return headers.findIndex((header) => aliases.includes(header));
}

function findAmountColumn(headers) {
  const cardAmount = headers.findIndex((header) => header.startsWith('сума в валюті картки')
    || header.startsWith('card currency amount'));
  if (cardAmount !== -1) {
    return cardAmount;
  }
  return findColumn(headers, HEADER_ALIASES.amount);
}

export function parseAmount(raw) {
  if (raw == null || String(raw).trim() === '') {
    return null;
  }
  let text = String(raw).trim().replace(/\s/g, '').replace(/₴/g, '');
  const negative = /^\(.*\)$/.test(text) || text.startsWith('-');
  text = text.replace(/[()]/g, '').replace(/^\+/, '').replace(/^-/, '');
  if (text.includes(',') && text.includes('.')) {
    if (text.lastIndexOf(',') > text.lastIndexOf('.')) {
      text = text.replace(/\./g, '').replace(',', '.');
    } else {
      text = text.replace(/,/g, '');
    }
  } else if (text.includes(',')) {
    text = text.replace(',', '.');
  }
  if (!/^\d+(\.\d+)?$/.test(text)) {
    return null;
  }
  const value = Number(text);
  return negative ? -value : value;
}

export function parseDate(raw, timeRaw) {
  const text = String(raw || '').trim();
  const time = String(timeRaw || '').trim();
  const combined = time && !text.includes(':') ? `${text} ${time}` : text;
  let match = combined.match(/^(\d{2})\.(\d{2})\.(\d{4})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (match) {
    return `${match[3]}-${match[2]}-${match[1]}`;
  }
  match = combined.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) {
    return `${match[1]}-${match[2]}-${match[3]}`;
  }
  match = combined.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (match) {
    return `${match[3]}-${match[2]}-${match[1]}`;
  }
  if (/^\d+(\.\d+)?$/.test(text)) {
    const serial = Number(text);
    if (serial > 20000 && serial < 80000) {
      const utc = Date.UTC(1899, 11, 30) + Math.round(serial) * 86400000;
      return new Date(utc).toISOString().slice(0, 10);
    }
  }
  return null;
}

function detectFormat(headers) {
  const joined = headers.join('|');
  if (joined.includes('сума в валюті картки (uah)') || joined.includes('card currency amount')
    || joined.includes('деталі операції') || joined.includes('дата i час операції')
    || joined.includes('дата і час операції')) {
    return 'monobank';
  }
  if (joined.includes('опис операції') || joined.includes('сума в валюті картки')
    || (joined.includes('дата') && joined.includes('час') && joined.includes('залишок після операції'))) {
    return 'privatbank';
  }
  return 'generic';
}

function currencyFromHeader(header) {
  const match = String(header || '').toUpperCase().match(/\(([A-Z]{3})\)/);
  return match ? match[1] : 'UAH';
}

function rowFingerprint(row) {
  return `${row.date}|${row.amount}|${row.description}`;
}

function emptyResult(code, message) {
  return {
    format: 'unknown',
    rows: [],
    preview: [],
    errors: [{ code, message, row: 0 }],
    warnings: [],
  };
}

export function parseStatementRows(table, { fileName = '' } = {}) {
  if (!table || table.length === 0) {
    return emptyResult('empty', 'Файл порожній.');
  }

  const headers = table[0].map(normalizeHeader);
  const dateCol = findColumn(headers, HEADER_ALIASES.date);
  const timeCol = findColumn(headers, HEADER_ALIASES.time);
  const descCol = findColumn(headers, HEADER_ALIASES.description);
  const amountCol = findAmountColumn(headers);
  const debitCol = findColumn(headers, HEADER_ALIASES.debit);
  const creditCol = findColumn(headers, HEADER_ALIASES.credit);
  const balanceCol = findColumn(headers, HEADER_ALIASES.balance);
  const currencyCol = findColumn(headers, HEADER_ALIASES.currency);
  const mccCol = findColumn(headers, HEADER_ALIASES.mcc);
  const categoryCol = findColumn(headers, HEADER_ALIASES.category);
  const counterpartyCol = findColumn(headers, HEADER_ALIASES.counterparty);

  if (dateCol === -1 || (amountCol === -1 && debitCol === -1 && creditCol === -1)) {
    return emptyResult(
      'missing_columns',
      'Не знайдено обов’язкові колонки дати та суми. Перевірте, що це CSV/XLSX виписка Monobank, ПриватБанку або таблиця з колонками Дата, Опис, Сума.'
    );
  }

  const format = detectFormat(headers);
  const defaultCurrency = amountCol !== -1 ? currencyFromHeader(table[0][amountCol]) : 'UAH';
  const rows = [];
  const preview = [];
  const errors = [];
  const warnings = [];
  const seen = new Map();

  for (let i = 1; i < table.length; i += 1) {
    const line = table[i];
    const excelRow = i + 1;
    const date = parseDate(line[dateCol], timeCol === -1 ? '' : line[timeCol]);
    let amount = null;
    if (amountCol !== -1) {
      amount = parseAmount(line[amountCol]);
    } else {
      const debit = debitCol === -1 ? 0 : (parseAmount(line[debitCol]) || 0);
      const credit = creditCol === -1 ? 0 : (parseAmount(line[creditCol]) || 0);
      if (debit || credit) {
        amount = credit - Math.abs(debit);
      }
    }

    const description = descCol === -1
      ? (counterpartyCol === -1 ? '' : String(line[counterpartyCol] || '').trim())
      : String(line[descCol] || '').trim();

    const previewRow = {
      row: excelRow,
      dateRaw: line[dateCol],
      description,
      amountRaw: amountCol === -1 ? '' : line[amountCol],
      status: 'ok',
    };

    if (!date) {
      errors.push({ code: 'bad_date', message: `Рядок ${excelRow}: некоректна дата.`, row: excelRow });
      previewRow.status = 'error';
      preview.push(previewRow);
      continue;
    }
    if (amount == null || Number.isNaN(amount)) {
      errors.push({ code: 'bad_amount', message: `Рядок ${excelRow}: некоректна сума.`, row: excelRow });
      previewRow.status = 'error';
      preview.push(previewRow);
      continue;
    }
    if (amount === 0) {
      warnings.push({ code: 'zero_amount', message: `Рядок ${excelRow}: нульова сума, рядок пропущено.`, row: excelRow });
      previewRow.status = 'skipped';
      preview.push(previewRow);
      continue;
    }

    const parsed = {
      id: `${fileName}-${excelRow}-${date}-${amount}`,
      date,
      description: description || 'Без опису',
      amount,
      currency: currencyCol === -1 ? defaultCurrency : (String(line[currencyCol] || defaultCurrency).trim() || defaultCurrency),
      balance: balanceCol === -1 ? null : parseAmount(line[balanceCol]),
      mcc: mccCol === -1 ? '' : String(line[mccCol] || '').trim(),
      bankCategory: categoryCol === -1 ? '' : String(line[categoryCol] || '').trim(),
      counterparty: counterpartyCol === -1 ? '' : String(line[counterpartyCol] || '').trim(),
      sourceRow: excelRow,
    };

    const fingerprint = rowFingerprint(parsed);
    if (seen.has(fingerprint)) {
      warnings.push({
        code: 'duplicate',
        message: `Рядок ${excelRow}: схоже на дубль рядка ${seen.get(fingerprint)}.`,
        row: excelRow,
      });
      previewRow.status = 'duplicate';
    } else {
      seen.set(fingerprint, excelRow);
    }

    rows.push(parsed);
    preview.push({ ...previewRow, date, amount });
  }

  if (rows.length === 0 && errors.length === 0) {
    errors.push({ code: 'no_rows', message: 'У файлі немає операцій для імпорту.', row: 0 });
  }

  return { format, rows, preview, errors, warnings };
}

export function parseStatementText(text, options = {}) {
  const cleaned = String(text || '').replace(/^\uFEFF/, '');
  if (!cleaned.trim()) {
    return emptyResult('empty', 'Файл порожній.');
  }
  return parseStatementRows(parseCsv(cleaned), options);
}

export function parseStatementWorkbook(buffer, options = {}) {
  try {
    const table = readXlsx(buffer);
    return parseStatementRows(table, options);
  } catch (error) {
    return emptyResult('xlsx_unreadable', error.message || 'Не вдалося прочитати XLSX.');
  }
}

export async function parseStatementFile(file) {
  const fileName = file.name || 'statement';
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
    if (lower.endsWith('.xls')) {
      return emptyResult('xls_legacy', 'Старий формат .xls не підтримується. Експортуйте виписку в CSV або XLSX.');
    }
    const buffer = await file.arrayBuffer();
    return parseStatementWorkbook(buffer, { fileName });
  }
  const text = await file.text();
  return parseStatementText(text, { fileName });
}
