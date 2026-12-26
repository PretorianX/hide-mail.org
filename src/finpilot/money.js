function inRange(date, from, to) {
  return (!from || date >= from) && (!to || date <= to);
}

function roundMoney(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

export function summarizePeriod(transactions, { from, to, openingBalance = 0 } = {}) {
  const rows = transactions.filter((row) => inRange(row.date, from, to));
  let inflows = 0;
  let outflows = 0;
  rows.forEach((row) => {
    if (row.amount > 0) {
      inflows += row.amount;
    } else {
      outflows += Math.abs(row.amount);
    }
  });
  inflows = roundMoney(inflows);
  outflows = roundMoney(outflows);
  const netFlow = roundMoney(inflows - outflows);
  return {
    inflows,
    outflows,
    netFlow,
    openingBalance: roundMoney(openingBalance),
    closingBalance: roundMoney(openingBalance + netFlow),
    count: rows.length,
  };
}

function mondayOf(isoDate) {
  const [year, month, day] = isoDate.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  const weekday = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() - weekday + 1);
  return date.toISOString().slice(0, 10);
}

function addDays(isoDate, days) {
  const [year, month, day] = isoDate.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return date.toISOString().slice(0, 10);
}

function emptyBucket(key, start, end) {
  return { key, start, end, inflows: 0, outflows: 0, netFlow: 0 };
}

function addToBucket(bucket, amount) {
  if (amount > 0) {
    bucket.inflows = roundMoney(bucket.inflows + amount);
  } else {
    bucket.outflows = roundMoney(bucket.outflows + Math.abs(amount));
  }
  bucket.netFlow = roundMoney(bucket.inflows - bucket.outflows);
}

export function bucketByWeek(transactions) {
  const buckets = new Map();
  [...transactions]
    .sort((a, b) => a.date.localeCompare(b.date))
    .forEach((row) => {
      const start = mondayOf(row.date);
      if (!buckets.has(start)) {
        buckets.set(start, emptyBucket(start, start, addDays(start, 6)));
      }
      addToBucket(buckets.get(start), row.amount);
    });
  return [...buckets.values()];
}

export function bucketByMonth(transactions) {
  const buckets = new Map();
  [...transactions]
    .sort((a, b) => a.date.localeCompare(b.date))
    .forEach((row) => {
      const key = row.date.slice(0, 7);
      if (!buckets.has(key)) {
        buckets.set(key, emptyBucket(key, `${key}-01`, row.date));
      }
      const bucket = buckets.get(key);
      bucket.end = row.date;
      addToBucket(bucket, row.amount);
    });
  return [...buckets.values()];
}

export function runningBalance(transactions, openingBalance = 0) {
  let balance = roundMoney(openingBalance);
  return [...transactions]
    .sort((a, b) => a.date.localeCompare(b.date) || String(a.id).localeCompare(String(b.id)))
    .map((row) => {
      balance = roundMoney(balance + row.amount);
      return { date: row.date, amount: row.amount, balance, id: row.id };
    });
}

export function categoryTotals(transactions, { from, to } = {}) {
  const map = new Map();
  transactions
    .filter((row) => inRange(row.date, from, to))
    .forEach((row) => {
      const category = row.category || 'Без категорії';
      if (!map.has(category)) {
        map.set(category, { category, inflows: 0, outflows: 0, netFlow: 0, count: 0 });
      }
      const item = map.get(category);
      item.count += 1;
      if (row.amount > 0) {
        item.inflows = roundMoney(item.inflows + row.amount);
      } else {
        item.outflows = roundMoney(item.outflows + Math.abs(row.amount));
      }
      item.netFlow = roundMoney(item.inflows - item.outflows);
    });
  return [...map.values()].sort((a, b) => b.outflows - a.outflows);
}

export function detectGrowingExpenseCategories(transactions, ranges) {
  const previous = categoryTotals(transactions, {
    from: ranges.previousFrom,
    to: ranges.previousTo,
  });
  const current = categoryTotals(transactions, {
    from: ranges.currentFrom,
    to: ranges.currentTo,
  });
  const previousMap = new Map(previous.map((row) => [row.category, row.outflows]));
  return current
    .filter((row) => row.outflows > 0)
    .map((row) => {
      const prev = previousMap.get(row.category) || 0;
      return {
        category: row.category,
        previous: prev,
        current: row.outflows,
        delta: roundMoney(row.outflows - prev),
        ratio: prev === 0 ? null : row.outflows / prev,
      };
    })
    .filter((row) => row.delta >= 1000 && (row.previous === 0 || row.ratio >= 1.25));
}

export function forecastCashGap(series) {
  const point = series.find((item) => item.balance < 0);
  return point ? { date: point.date, balance: point.balance } : null;
}

export function currentBalance(transactions, openingBalance = 0) {
  const series = runningBalance(transactions, openingBalance);
  if (series.length === 0) {
    return roundMoney(openingBalance);
  }
  return series[series.length - 1].balance;
}

export { roundMoney, addDays };
