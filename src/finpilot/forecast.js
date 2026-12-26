import { addDays, forecastCashGap, roundMoney } from './money';

export function buildForecast({ asOf, openingBalance, expected = [] }) {
  const horizonDays = 30;
  const days = [];
  let balance = roundMoney(openingBalance);
  const itemsByDate = new Map();

  expected.forEach((item) => {
    if (!item?.date) {
      return;
    }
    if (!itemsByDate.has(item.date)) {
      itemsByDate.set(item.date, []);
    }
    itemsByDate.get(item.date).push(item);
  });

  for (let offset = 0; offset <= horizonDays; offset += 1) {
    const date = addDays(asOf, offset);
    const dayItems = itemsByDate.get(date) || [];
    const delta = dayItems.reduce((sum, item) => sum + Number(item.amount || 0), 0);
    balance = roundMoney(balance + delta);
    days.push({
      date,
      delta: roundMoney(delta),
      balance,
      items: dayItems,
    });
  }

  return {
    days,
    cashGap: forecastCashGap(days),
    assumptions: {
      horizonDays,
      asOf,
      openingBalance: roundMoney(openingBalance),
      method: 'Поточний залишок плюс лише введені очікувані надходження і платежі з датами в межах 30 днів. Історичний середній темп не додається автоматично.',
    },
  };
}
