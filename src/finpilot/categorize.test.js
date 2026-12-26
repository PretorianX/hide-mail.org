import { categorizeOperation, rememberCorrection, CATEGORIES } from './categorize';

describe('FinPilot categorization', () => {
  test('uses Ukrainian business categories and remembers a user correction', () => {
    expect(CATEGORIES).toContain('Оренда');
    const first = categorizeOperation(
      { description: 'Оренда офісу Поділ', amount: -18000, mcc: '' },
      {}
    );
    expect(first.category).toBe('Оренда');
    expect(first.source).toBe('rule');

    const memory = rememberCorrection({}, 'оренда офісу поділ', 'Підрядники');
    const second = categorizeOperation(
      { description: 'Оренда офісу Поділ', amount: -18000 },
      memory
    );
    expect(second.category).toBe('Підрядники');
    expect(second.source).toBe('memory');
  });

  test('falls back to other income or other expense when no rule matches', () => {
    expect(categorizeOperation({ description: 'xyz-unknown', amount: 10 }, {}).category)
      .toBe('Інше надходження');
    expect(categorizeOperation({ description: 'xyz-unknown', amount: -10 }, {}).category)
      .toBe('Інші витрати');
  });
});
