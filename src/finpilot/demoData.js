import { applyCategories } from './categorize';

function isoOffset(asOf, daysAgo) {
  const [year, month, day] = asOf.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day - daysAgo));
  return date.toISOString().slice(0, 10);
}

export function buildDemoLedger(asOf = new Date().toISOString().slice(0, 10)) {
  const raw = [
    [62, 42000, 'Оплата від ТОВ Альфа Медіа', 'Надходження від клієнтів'],
    [58, -18000, 'Оренда офісу Поділ', 'Оренда'],
    [55, -6400, 'Google Ads', 'Реклама'],
    [52, 27500, 'Оплата від ФОП Коваль', 'Надходження від клієнтів'],
    [49, -1299.5, 'Adobe Systems', 'Програмне забезпечення'],
    [47, -860, 'Київстар бізнес', 'Зв’язок та інтернет'],
    [44, -22000, 'Зарплата команди жовтень', 'Зарплата'],
    [40, 18000, 'Оплата від ТОВ Бета Софт', 'Надходження від клієнтів'],
    [38, -3500, 'ФОП Мельник дизайн', 'Підрядники'],
    [35, -410, 'WOG пальне', 'Транспорт'],
    [33, 9600, 'Оплата від ТОВ Альфа Медіа', 'Надходження від клієнтів'],
    [31, -18000, 'Оренда офісу Поділ', 'Оренда'],
    [28, -9800, 'Meta Ads', 'Реклама'],
    [26, -1500, 'ЄСВ та єдиний податок', 'Податки'],
    [24, 31000, 'Оплата від ТОВ Гама Лаб', 'Надходження від клієнтів'],
    [21, -22000, 'Зарплата команди листопад', 'Зарплата'],
    [19, -1299.5, 'Adobe Systems', 'Програмне забезпечення'],
    [17, -7200, 'ФОП Мельник дизайн', 'Підрядники'],
    [14, 14500, 'Оплата від ФОП Коваль', 'Надходження від клієнтів'],
    [12, -540, 'Комісія банку', 'Банківські комісії'],
    [10, -18000, 'Оренда офісу Поділ', 'Оренда'],
    [8, -11200, 'Google Ads', 'Реклама'],
    [6, 22000, 'Оплата від ТОВ Бета Софт', 'Надходження від клієнтів'],
    [4, -860, 'Київстар бізнес', 'Зв’язок та інтернет'],
    [2, -390, 'Uklon поїздки', 'Транспорт'],
    [1, 8000, 'Оплата від ТОВ Гама Лаб', 'Надходження від клієнтів'],
  ];

  const transactions = applyCategories(
    raw.map(([daysAgo, amount, description], index) => ({
      id: `demo-${index + 1}`,
      date: isoOffset(asOf, daysAgo),
      amount,
      description,
      currency: 'UAH',
      mcc: '',
      bankCategory: '',
      counterparty: '',
    })),
    {}
  );

  return {
    companyName: 'Студія «Північ»',
    businessType: 'Дизайн і маркетинг',
    currency: 'UAH',
    openingBalance: 26500,
    asOf,
    demo: true,
    transactions,
    expected: [
      { id: 'exp-1', date: isoOffset(asOf, -5), amount: 18000, label: 'Очікувана оплата ТОВ Альфа Медіа' },
      { id: 'exp-2', date: isoOffset(asOf, -9), amount: -22000, label: 'Зарплата команди' },
      { id: 'exp-3', date: isoOffset(asOf, -12), amount: -18000, label: 'Оренда офісу' },
    ],
    categoryMemory: {},
  };
}
