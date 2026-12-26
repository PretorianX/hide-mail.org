import { formatDate, formatMoney } from './formatUa';
import { summarizePeriod } from './money';

export function buildCsvReport(state, period) {
  const summary = summarizePeriod(state.transactions, {
    from: period.from,
    to: period.to,
    openingBalance: state.openingBalance,
  });
  const lines = [
    ['FinPilot CSV'],
    ['Компанія', state.companyName || 'Без назви'],
    ['Період', `${period.from} — ${period.to}`],
    ['Валюта', state.currency || 'UAH'],
    ['Надходження', summary.inflows],
    ['Витрати', summary.outflows],
    ['Чистий потік', summary.netFlow],
    ['Залишок', summary.closingBalance],
    [],
    ['Дата', 'Опис', 'Категорія', 'Сума', 'Валюта'],
    ...state.transactions
      .filter((row) => row.date >= period.from && row.date <= period.to)
      .map((row) => [row.date, row.description, row.category, row.amount, row.currency || 'UAH']),
  ];
  return `\uFEFF${lines.map((line) => line.map(csvCell).join(';')).join('\n')}`;
}

function csvCell(value) {
  const text = String(value ?? '');
  if (/[;"\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function downloadCsv(filename, csv) {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export function printPdfReport(state, period) {
  const summary = summarizePeriod(state.transactions, {
    from: period.from,
    to: period.to,
    openingBalance: state.openingBalance,
  });
  const rows = state.transactions
    .filter((row) => row.date >= period.from && row.date <= period.to)
    .map((row) => `<tr><td>${formatDate(row.date)}</td><td>${escapeHtml(row.description)}</td><td>${escapeHtml(row.category)}</td><td>${formatMoney(row.amount)}</td></tr>`)
    .join('');
  const popup = window.open('', '_blank', 'noopener,noreferrer');
  if (!popup) {
    return false;
  }
  popup.document.write(`<!DOCTYPE html><html lang="uk"><head><meta charset="utf-8"><title>Звіт FinPilot</title>
    <style>body{font-family:sans-serif;padding:24px} table{border-collapse:collapse;width:100%} td,th{border:1px solid #ccc;padding:6px;text-align:left}</style>
    </head><body>
    <h1>Звіт FinPilot</h1>
    <p>${escapeHtml(state.companyName || 'Без назви')} · ${period.from} — ${period.to}</p>
    <p>Надходження: ${formatMoney(summary.inflows)} · Витрати: ${formatMoney(summary.outflows)} · Чистий потік: ${formatMoney(summary.netFlow)} · Залишок: ${formatMoney(summary.closingBalance)}</p>
    <p>Це оцінка на основі завантажених файлів, не бухгалтерська, податкова чи інвестиційна консультація.</p>
    <table><thead><tr><th>Дата</th><th>Опис</th><th>Категорія</th><th>Сума</th></tr></thead><tbody>${rows}</tbody></table>
    </body></html>`);
  popup.document.close();
  popup.focus();
  popup.print();
  return true;
}

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}
