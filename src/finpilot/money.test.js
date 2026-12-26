import {
  summarizePeriod,
  bucketByWeek,
  bucketByMonth,
  runningBalance,
  categoryTotals,
  detectGrowingExpenseCategories,
  forecastCashGap,
} from './money';

const tx = (date, amount, category = 'Інше') => ({
  id: `${date}-${amount}-${category}`,
  date,
  amount,
  category,
  description: category,
});

describe('FinPilot money formulas', () => {
  const rows = [
    tx('2026-11-03', 12000, 'Надходження від клієнтів'),
    tx('2026-11-05', -3500, 'Оренда'),
    tx('2026-11-12', -1800, 'Реклама'),
    tx('2026-11-20', 8000, 'Надходження від клієнтів'),
    tx('2026-12-02', 5000, 'Надходження від клієнтів'),
    tx('2026-12-04', -4200, 'Реклама'),
    tx('2026-12-10', -3500, 'Оренда'),
  ];

  test('inflows, outflows, net flow and closing balance use signed amounts', () => {
    const summary = summarizePeriod(rows, {
      from: '2026-11-01',
      to: '2026-11-30',
      openingBalance: 10000,
    });

    expect(summary.inflows).toBe(20000);
    expect(summary.outflows).toBe(5300);
    expect(summary.netFlow).toBe(14700);
    expect(summary.closingBalance).toBe(24700);
    expect(summary.count).toBe(4);
  });

  test('period filter is inclusive and ignores rows outside the range', () => {
    const summary = summarizePeriod(rows, {
      from: '2026-12-02',
      to: '2026-12-04',
      openingBalance: 0,
    });
    expect(summary.inflows).toBe(5000);
    expect(summary.outflows).toBe(4200);
    expect(summary.netFlow).toBe(800);
  });

  test('weekly buckets start on Monday and keep inflow/outflow/net', () => {
    const weeks = bucketByWeek(rows.filter((row) => row.date.startsWith('2026-11')));
    expect(weeks[0].start).toBe('2026-11-02');
    expect(weeks[0].inflows).toBe(12000);
    expect(weeks[0].outflows).toBe(3500);
    expect(weeks[0].netFlow).toBe(8500);
  });

  test('monthly buckets aggregate by calendar month', () => {
    const months = bucketByMonth(rows);
    expect(months).toHaveLength(2);
    expect(months[0]).toMatchObject({
      key: '2026-11',
      inflows: 20000,
      outflows: 5300,
      netFlow: 14700,
    });
    expect(months[1].key).toBe('2026-12');
    expect(months[1].outflows).toBe(7700);
  });

  test('running balance walks transactions in date order from the opening amount', () => {
    const series = runningBalance(
      [tx('2026-11-05', -100), tx('2026-11-03', 50)],
      1000
    );
    expect(series.map((point) => point.balance)).toEqual([1050, 950]);
  });

  test('category totals split income and expense', () => {
    const totals = categoryTotals(rows, { from: '2026-12-01', to: '2026-12-31' });
    const ads = totals.find((row) => row.category === 'Реклама');
    expect(ads.outflows).toBe(4200);
    expect(ads.inflows).toBe(0);
  });

  test('growing expense warning fires when a category rises at least 25% and 1000 UAH', () => {
    const warnings = detectGrowingExpenseCategories(rows, {
      currentFrom: '2026-12-01',
      currentTo: '2026-12-31',
      previousFrom: '2026-11-01',
      previousTo: '2026-11-30',
    });
    expect(warnings).toEqual([
      expect.objectContaining({
        category: 'Реклама',
        previous: 1800,
        current: 4200,
      }),
    ]);
  });

  test('cash-gap warning uses the forecast series, not a guessed balance', () => {
    const gap = forecastCashGap([
      { date: '2026-12-26', balance: 4000 },
      { date: '2026-12-28', balance: 500 },
      { date: '2026-12-30', balance: -200 },
    ]);
    expect(gap).toEqual({ date: '2026-12-30', balance: -200 });
    expect(forecastCashGap([{ date: '2026-12-26', balance: 10 }])).toBeNull();
  });
});
