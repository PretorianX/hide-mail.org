import { parseStatementText, parseStatementWorkbook } from './parseStatement';
import { buildXlsx } from './xlsx';
import { MONOBANK_CSV, PRIVATBANK_CSV, GENERIC_CSV } from './sampleStatements';

describe('FinPilot statement parsers', () => {
  test('parses a Ukrainian Monobank CSV and keeps card-currency amounts', () => {
    const result = parseStatementText(MONOBANK_CSV, { fileName: 'monobank.csv' });
    expect(result.format).toBe('monobank');
    expect(result.errors).toEqual([]);
    expect(result.rows).toHaveLength(3);
    expect(result.rows[0]).toMatchObject({
      date: '2026-11-03',
      description: 'ТОВ Клієнт Альфа',
      amount: 18500,
      balance: 41200.55,
      currency: 'UAH',
    });
    expect(result.rows[1].amount).toBe(-1299.5);
    expect(result.preview).toHaveLength(3);
  });

  test('parses PrivatBank card CSV with separate date and time columns', () => {
    const result = parseStatementText(PRIVATBANK_CSV, { fileName: 'privat.csv' });
    expect(result.format).toBe('privatbank');
    expect(result.errors).toEqual([]);
    expect(result.rows[0]).toMatchObject({
      date: '2026-11-04',
      amount: 9200,
      description: 'Оплата від ТОВ Бета',
    });
    expect(result.rows[1].amount).toBe(-640);
  });

  test('parses a generic semicolon CSV with Ukrainian decimals', () => {
    const result = parseStatementText(GENERIC_CSV, { fileName: 'generic.csv' });
    expect(result.format).toBe('generic');
    expect(result.rows.map((row) => row.amount)).toEqual([15000, -2100.4]);
  });

  test('reports row errors for bad dates and amounts instead of inventing values', () => {
    const csv = [
      'Дата,Опис,Сума',
      'не дата,Кава,-12',
      '03.11.2026,Оренда,-1000',
    ].join('\n');
    const result = parseStatementText(csv, { fileName: 'broken.csv' });
    expect(result.rows).toHaveLength(1);
    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.errors[0].row).toBe(2);
  });

  test('flags duplicate operations inside one file', () => {
    const csv = [
      'Дата,Опис,Сума',
      '03.11.2026,Оренда,-1000',
      '03.11.2026,Оренда,-1000',
    ].join('\n');
    const result = parseStatementText(csv, { fileName: 'dups.csv' });
    expect(result.rows).toHaveLength(2);
    expect(result.warnings.some((item) => item.code === 'duplicate')).toBe(true);
  });

  test('rejects an empty file and a file without amount column', () => {
    expect(parseStatementText('', { fileName: 'empty.csv' }).errors[0].code).toBe('empty');
    const missing = parseStatementText('Дата,Опис\n03.11.2026,Кава', { fileName: 'no-amount.csv' });
    expect(missing.errors[0].code).toBe('missing_columns');
  });

  test('parses Monobank and PrivatBank XLSX workbooks from the same column layouts', () => {
    const mono = buildXlsx([
      ['Дата i час операції', 'Деталі операції', 'MCC', 'Сума в валюті картки (UAH)', 'Сума в валюті операції', 'Валюта', 'Курс', 'Сума комісій (UAH)', 'Сума кешбеку (UAH)', 'Залишок після операції'],
      ['03.11.2026 10:11:12', 'ТОВ Клієнт Альфа', '7399', '18500,00', '18500,00', 'UAH', '1', '0', '0', '41200,55'],
    ]);
    const privat = buildXlsx([
      ['Дата', 'Категорія', 'Картка', 'Опис операції', 'Сума в валюті картки', 'Валюта картки', 'Сума в валюті транзакції', 'Валюта транзакції', 'Залишок на кінець періоду', 'Валюта залишку'],
      ['04.11.2026 09:00:00', 'Зарахування', '4149****1111', 'Оплата від ТОВ Бета', '9200,00', 'UAH', '9200,00', 'UAH', '25000,00', 'UAH'],
    ]);

    const monoResult = parseStatementWorkbook(mono, { fileName: 'mono.xlsx' });
    const privatResult = parseStatementWorkbook(privat, { fileName: 'privat.xlsx' });
    expect(monoResult.format).toBe('monobank');
    expect(monoResult.rows[0].amount).toBe(18500);
    expect(privatResult.format).toBe('privatbank');
    expect(privatResult.rows[0].amount).toBe(9200);
    expect(privatResult.rows[0].bankCategory).toBe('Зарахування');
  });
});
