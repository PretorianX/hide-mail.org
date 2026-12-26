import { buildForecast } from './forecast';

describe('FinPilot 30-day forecast', () => {
  test('starts from the current balance and applies dated expected items only', () => {
    const result = buildForecast({
      asOf: '2026-12-26',
      openingBalance: 10000,
      expected: [
        { id: '1', date: '2026-12-28', amount: 5000, label: 'Клієнт' },
        { id: '2', date: '2026-12-30', amount: -12000, label: 'Зарплата' },
        { id: '3', date: '2027-02-01', amount: -1, label: 'Поза горизонтом' },
      ],
    });

    expect(result.days).toHaveLength(31);
    expect(result.days[0]).toMatchObject({ date: '2026-12-26', balance: 10000 });
    const day28 = result.days.find((day) => day.date === '2026-12-28');
    const day30 = result.days.find((day) => day.date === '2026-12-30');
    expect(day28.balance).toBe(15000);
    expect(day30.balance).toBe(3000);
    expect(result.assumptions.horizonDays).toBe(30);
    expect(result.cashGap).toBeNull();
  });

  test('reports a cash gap on the first day the projected balance is negative', () => {
    const result = buildForecast({
      asOf: '2026-12-26',
      openingBalance: 1000,
      expected: [{ id: '1', date: '2026-12-27', amount: -1500, label: 'Оренда' }],
    });
    expect(result.cashGap).toEqual({ date: '2026-12-27', balance: -500 });
  });
});
