import { categoryTotals, summarizePeriod } from './money';
import { formatMoney, MONTHS_UA } from './formatUa';

function mentionedMonth(question) {
  const lower = question.toLowerCase();
  const yearMatch = lower.match(/20\d{2}/);
  const year = yearMatch ? Number(yearMatch[0]) : null;
  const monthIndex = MONTHS_UA.findIndex((name) => lower.includes(name) || lower.includes(name.slice(0, 4)));
  if (monthIndex === -1) {
    return null;
  }
  return { month: monthIndex + 1, year };
}

function periodFromQuestion(question, fallback) {
  const mentioned = mentionedMonth(question);
  if (!mentioned) {
    return fallback;
  }
  const year = mentioned.year || Number((fallback.from || '2026-01-01').slice(0, 4));
  const month = String(mentioned.month).padStart(2, '0');
  const lastDay = new Date(Date.UTC(year, mentioned.month, 0)).getUTCDate();
  return {
    from: `${year}-${month}-01`,
    to: `${year}-${month}-${String(lastDay).padStart(2, '0')}`,
  };
}

function findCategory(question) {
  const lower = question.toLowerCase();
  const pairs = [
    ['реклам', 'Реклама'],
    ['оренд', 'Оренда'],
    ['зарплат', 'Зарплата'],
    ['подат', 'Податки'],
    ['підряд', 'Підрядники'],
    ['транспорт', 'Транспорт'],
  ];
  const found = pairs.find(([needle]) => lower.includes(needle));
  return found ? found[1] : null;
}

export function answerFromData(question, ledger, period) {
  const transactions = ledger.transactions || [];
  if (transactions.length === 0) {
    return {
      insufficient: true,
      text: 'Недостатньо даних: спочатку завантажте виписку або увімкніть демо-режим.',
      basis: ['Немає жодної операції в локальному журналі.'],
    };
  }

  const range = periodFromQuestion(question, period);
  const inPeriod = transactions.filter((row) => row.date >= range.from && row.date <= range.to);
  if (inPeriod.length === 0) {
    return {
      insufficient: true,
      text: `Недостатньо даних за період ${range.from} — ${range.to}. У завантажених виписках немає операцій за ці дати, тому цифри не оцінюються.`,
      basis: [`Запитаний період: ${range.from}…${range.to}`, `Операцій у журналі загалом: ${transactions.length}`],
    };
  }

  const summary = summarizePeriod(transactions, {
    from: range.from,
    to: range.to,
    openingBalance: ledger.openingBalance || 0,
  });
  const category = findCategory(question);
  const totals = categoryTotals(transactions, range);
  const asksWhyGrew = /чому|зрос|витрат/i.test(question) && !category;
  const basis = [
    `Період розрахунку: ${range.from}…${range.to}`,
    `Операцій у періоді: ${summary.count}`,
    `Надходження = сума додатних операцій = ${formatMoney(summary.inflows)}`,
    `Витрати = сума модулів від’ємних операцій = ${formatMoney(summary.outflows)}`,
    `Чистий потік = надходження − витрати = ${formatMoney(summary.netFlow)}`,
  ];

  if (category) {
    const row = totals.find((item) => item.category === category);
    const spent = row ? row.outflows : 0;
    const income = row ? row.inflows : 0;
    basis.push(`Категорія «${category}»: витрати ${formatMoney(spent)}, надходження ${formatMoney(income)}`);
    const samples = inPeriod
      .filter((item) => item.category === category)
      .slice(0, 5)
      .map((item) => `${item.date} · ${item.description} · ${formatMoney(item.amount)}`);
    return {
      insufficient: false,
      text: `За категорією «${category}» у періоді ${range.from}…${range.to} витрати становлять ${formatMoney(spent)}, надходження — ${formatMoney(income)}. Це оцінка за завантаженими операціями, не бухгалтерський висновок.`,
      basis: [...basis, ...samples],
      facts: { summary, category, spent, income },
    };
  }

  if (asksWhyGrew) {
    const top = totals.filter((row) => row.outflows > 0).slice(0, 3);
    if (top.length === 0) {
      return {
        insufficient: true,
        text: 'Недостатньо даних: у цьому періоді немає витратних операцій, тож зростання пояснити не можна.',
        basis,
      };
    }
    const lines = top.map((row) => `«${row.category}»: ${formatMoney(row.outflows)}`);
    return {
      insufficient: false,
      text: `За період ${range.from}…${range.to} найбільші витрати такі: ${lines.join('; ')}. Це підсумок завантажених операцій, не висновок про причину змін поза цими даними.`,
      basis: [...basis, ...lines],
      facts: { summary, totals },
    };
  }

  return {
    insufficient: false,
    text: `За період ${range.from}…${range.to} надходження ${formatMoney(summary.inflows)}, витрати ${formatMoney(summary.outflows)}, чистий потік ${formatMoney(summary.netFlow)}. Залишок від початкового сальдо: ${formatMoney(summary.closingBalance)}. Це оцінка, не гарантія і не податкова консультація.`,
    basis,
    facts: { summary, totals },
  };
}
