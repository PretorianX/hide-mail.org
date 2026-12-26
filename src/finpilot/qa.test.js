import { answerFromData } from './qa';

const ledger = {
  companyName: 'Студія Північ',
  currency: 'UAH',
  openingBalance: 10000,
  transactions: [
    { date: '2026-12-02', amount: 5000, category: 'Надходження від клієнтів', description: 'Клієнт А' },
    { date: '2026-12-04', amount: -4200, category: 'Реклама', description: 'Meta Ads' },
    { date: '2026-11-12', amount: -1800, category: 'Реклама', description: 'Google Ads' },
  ],
};

describe('FinPilot grounded Q&A', () => {
  test('answers expense questions from computed totals and cites the basis', () => {
    const answer = answerFromData('Скільки витратили на рекламу в грудні?', ledger, {
      from: '2026-12-01',
      to: '2026-12-31',
    });
    expect(answer.insufficient).toBe(false);
    expect(answer.text).toMatch(/4[\s\u00a0]?200/);
    expect(answer.basis.length).toBeGreaterThan(0);
    expect(answer.basis.join(' ')).toMatch(/Реклама/);
  });

  test('explains expense growth from category totals when asked why spending rose', () => {
    const answer = answerFromData('Чому зросли витрати?', ledger, {
      from: '2026-12-01',
      to: '2026-12-31',
    });
    expect(answer.insufficient).toBe(false);
    expect(answer.text).toMatch(/Реклама/);
    expect(answer.basis.join(' ')).toMatch(/Реклама/);
  });

  test('says when data is insufficient instead of inventing figures', () => {
    const answer = answerFromData('Яка виручка в березні 2024?', ledger, {
      from: '2026-12-01',
      to: '2026-12-31',
    });
    expect(answer.insufficient).toBe(true);
    expect(answer.text).toMatch(/недостатньо даних/i);
  });
});
