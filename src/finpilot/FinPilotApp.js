import React, { useEffect, useMemo, useState } from 'react';
import './FinPilotApp.css';
import { CATEGORIES, applyCategories, rememberCorrection } from './categorize';
import { buildDemoLedger } from './demoData';
import { buildCsvReport, downloadCsv, printPdfReport } from './exportReport';
import { formatDate, formatMoney, formatMonthKey } from './formatUa';
import { buildForecast } from './forecast';
import {
  bucketByMonth,
  bucketByWeek,
  currentBalance,
  detectGrowingExpenseCategories,
  summarizePeriod,
} from './money';
import { detectOnDeviceAi, createOnDeviceSession, explainWithModel } from './onDeviceAi';
import { parseStatementFile } from './parseStatement';
import { answerFromData } from './qa';
import { MONOBANK_CSV, PRIVATBANK_CSV, GENERIC_CSV, PRIVATBANK_XLSX_ROWS } from './sampleStatements';
import { clearState, loadState, saveState } from './storage';
import { buildXlsx } from './xlsx';

const NAV = [
  ['overview', 'Огляд'],
  ['import', 'Імпорт'],
  ['transactions', 'Операції'],
  ['forecast', 'Прогноз'],
  ['assistant', 'Помічник'],
  ['reports', 'Звіти'],
  ['settings', 'Налаштування'],
];

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

function monthBounds(isoDate) {
  const key = isoDate.slice(0, 7);
  const [year, month] = key.split('-').map(Number);
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const prevMonth = month === 1 ? 12 : month - 1;
  const prevYear = month === 1 ? year - 1 : year;
  const prevLast = new Date(Date.UTC(prevYear, prevMonth, 0)).getUTCDate();
  return {
    currentFrom: `${key}-01`,
    currentTo: `${key}-${String(last).padStart(2, '0')}`,
    previousFrom: `${prevYear}-${String(prevMonth).padStart(2, '0')}-01`,
    previousTo: `${prevYear}-${String(prevMonth).padStart(2, '0')}-${String(prevLast).padStart(2, '0')}`,
  };
}

function downloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export default function FinPilotApp() {
  const [state, setState] = useState(() => loadState());
  const [view, setView] = useState('overview');
  const [chartMode, setChartMode] = useState('week');
  const [preview, setPreview] = useState(null);
  const [question, setQuestion] = useState('Чому витрати на рекламу зросли цього місяця?');
  const [answer, setAnswer] = useState(null);
  const [aiStatus, setAiStatus] = useState(null);
  const [busyAi, setBusyAi] = useState(false);

  useEffect(() => {
    document.title = 'FinPilot';
    document.documentElement.lang = 'uk';
    let robots = document.querySelector('meta[name="robots"]');
    if (!robots) {
      robots = document.createElement('meta');
      robots.setAttribute('name', 'robots');
      document.head.appendChild(robots);
    }
    robots.setAttribute('content', 'noindex, nofollow');
    detectOnDeviceAi().then(setAiStatus);
  }, []);

  useEffect(() => {
    saveState(state);
  }, [state]);

  const asOf = todayIso();
  const bounds = monthBounds(asOf);
  const period = { from: bounds.currentFrom, to: bounds.currentTo };
  const summary = useMemo(
    () => summarizePeriod(state.transactions, {
      from: period.from,
      to: period.to,
      openingBalance: state.openingBalance,
    }),
    [state.transactions, state.openingBalance, period.from, period.to]
  );
  const balance = currentBalance(state.transactions, state.openingBalance);
  const weeks = bucketByWeek(state.transactions);
  const months = bucketByMonth(state.transactions);
  const chart = chartMode === 'week' ? weeks : months;
  const growing = detectGrowingExpenseCategories(state.transactions, bounds);
  const forecast = buildForecast({
    asOf,
    openingBalance: balance,
    expected: state.expected,
  });

  const update = (patch) => setState((prev) => ({ ...prev, ...patch }));

  const loadDemo = () => {
    setState(buildDemoLedger(asOf));
    setPreview(null);
    setView('overview');
  };

  const wipe = () => {
    clearState();
    setState(loadState());
    setPreview(null);
    setAnswer(null);
  };

  const onFile = async (file) => {
    if (!file) {
      return;
    }
    const result = await parseStatementFile(file);
    setPreview(result);
  };

  const confirmImport = () => {
    if (!preview || preview.rows.length === 0) {
      return;
    }
    const categorized = applyCategories(preview.rows, state.categoryMemory);
    const lastBalance = [...categorized].reverse().find((row) => row.balance != null);
    update({
      demo: false,
      transactions: [...state.transactions, ...categorized],
      openingBalance: state.transactions.length === 0 && lastBalance
        ? lastBalance.balance - categorized.reduce((sum, row) => sum + row.amount, 0)
        : state.openingBalance,
    });
    setPreview(null);
    setView('overview');
  };

  const changeCategory = (id, category) => {
    const row = state.transactions.find((item) => item.id === id);
    if (!row) {
      return;
    }
    update({
      transactions: state.transactions.map((item) => (
        item.id === id ? { ...item, category, categorySource: 'user' } : item
      )),
      categoryMemory: rememberCorrection(state.categoryMemory, row.description, category),
    });
  };

  const ask = async () => {
    const grounded = answerFromData(question, state, period);
    if (grounded.insufficient || !aiStatus || aiStatus.mode === 'rules') {
      setAnswer({ ...grounded, mode: 'rules' });
      return;
    }
    setBusyAi(true);
    try {
      const session = await createOnDeviceSession();
      const text = await explainWithModel(session, { question, ...grounded });
      setAnswer({ ...grounded, text, mode: 'on-device' });
    } catch (error) {
      setAnswer({ ...grounded, mode: 'rules' });
    } finally {
      setBusyAi(false);
    }
  };

  const enableModel = async () => {
    setBusyAi(true);
    try {
      await createOnDeviceSession();
      setAiStatus(await detectOnDeviceAi());
    } catch (error) {
      setAiStatus(await detectOnDeviceAi());
    } finally {
      setBusyAi(false);
    }
  };

  return (
    <div className="fp-shell" data-testid="finpilot-app">
      <header className="fp-top">
        <div>
          <p className="fp-kicker">Прихований POC · лише у браузері</p>
          <h1>FinPilot</h1>
          <p className="fp-sub">
            {state.companyName || 'Компанія не вказана'} · {state.currency || 'UAH'} · {formatMonthKey(asOf.slice(0, 7))}
            {state.demo ? ' · синтетичні демо-дані' : ''}
          </p>
        </div>
        <div className="fp-ai-badge" data-testid="finpilot-ai-mode">
          {aiStatus ? aiStatus.label : 'Перевірка моделі…'}
        </div>
      </header>

      <nav className="fp-nav" aria-label="Розділи FinPilot">
        {NAV.map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={view === id ? 'active' : ''}
            onClick={() => setView(id)}
          >
            {label}
          </button>
        ))}
      </nav>

      <p className="fp-disclaimer">
        Усі суми рахує звичайний код за фіксованими формулами. Це оцінка руху коштів, не бухгалтерська,
        податкова чи інвестиційна консультація і не гарантія точності прогнозу.
      </p>

      {view === 'overview' && (
        <section>
          {state.transactions.length === 0 ? (
            <div className="fp-empty">
              <p>Немає операцій. Завантажте виписку або увімкніть демо для інтерв’ю.</p>
              <button type="button" onClick={loadDemo}>Показати демо</button>
            </div>
          ) : (
            <>
              <div className="fp-cards" data-testid="finpilot-kpis">
                <article><span>Надходження</span><strong>{formatMoney(summary.inflows)}</strong></article>
                <article><span>Витрати</span><strong>{formatMoney(summary.outflows)}</strong></article>
                <article><span>Чистий потік</span><strong>{formatMoney(summary.netFlow)}</strong></article>
                <article><span>Залишок</span><strong>{formatMoney(balance)}</strong></article>
              </div>
              <div className="fp-panel">
                <div className="fp-panel-head">
                  <h2>Рух грошей</h2>
                  <div>
                    <button type="button" className={chartMode === 'week' ? 'active' : ''} onClick={() => setChartMode('week')}>Тижні</button>
                    <button type="button" className={chartMode === 'month' ? 'active' : ''} onClick={() => setChartMode('month')}>Місяці</button>
                  </div>
                </div>
                <Chart buckets={chart} mode={chartMode} />
              </div>
              <div className="fp-panel">
                <h2>Попередження</h2>
                {growing.length === 0 && !forecast.cashGap ? (
                  <p>Немає попереджень за поточними правилами: зростання категорії від 25% і 1000 ₴, або від’ємний залишок у 30-денному прогнозі.</p>
                ) : (
                  <ul className="fp-warnings">
                    {growing.map((item) => (
                      <li key={item.category}>
                        Категорія «{item.category}» зросла з {formatMoney(item.previous)} до {formatMoney(item.current)}.
                      </li>
                    ))}
                    {forecast.cashGap && (
                      <li>
                        Можливий касовий розрив {formatDate(forecast.cashGap.date)}: прогнозований залишок {formatMoney(forecast.cashGap.balance)} за введених очікуваних платежів.
                      </li>
                    )}
                  </ul>
                )}
              </div>
            </>
          )}
        </section>
      )}

      {view === 'import' && (
        <section className="fp-panel">
          <h2>Імпорт виписки</h2>
          <p>Файл лишається в браузері. Підтримуються CSV/XLSX Monobank, ПриватБанк і таблиця з колонками Дата, Опис, Сума.</p>
          <input
            data-testid="finpilot-file"
            type="file"
            accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={(event) => onFile(event.target.files[0])}
          />
          <div className="fp-samples">
            <button type="button" onClick={() => downloadBlob('monobank-sample.csv', new Blob([MONOBANK_CSV], { type: 'text/csv' }))}>Зразок Monobank CSV</button>
            <button type="button" onClick={() => downloadBlob('privatbank-sample.csv', new Blob([PRIVATBANK_CSV], { type: 'text/csv' }))}>Зразок ПриватБанк CSV</button>
            <button type="button" onClick={() => downloadBlob('generic-sample.csv', new Blob([GENERIC_CSV], { type: 'text/csv' }))}>Зразок загального CSV</button>
            <button type="button" onClick={() => downloadBlob('privatbank-sample.xlsx', new Blob([buildXlsx(PRIVATBANK_XLSX_ROWS)]))}>Зразок ПриватБанк XLSX</button>
          </div>
          {preview && (
            <div data-testid="finpilot-preview">
              <p>Розпізнано: {preview.format}. Рядків до імпорту: {preview.rows.length}.</p>
              {preview.errors.map((item) => <p key={`${item.code}-${item.row}`} className="fp-error">{item.message}</p>)}
              {preview.warnings.map((item) => <p key={`${item.code}-${item.row}`} className="fp-warn">{item.message}</p>)}
              <table>
                <thead><tr><th>Рядок</th><th>Дата</th><th>Опис</th><th>Сума</th><th>Статус</th></tr></thead>
                <tbody>
                  {preview.preview.slice(0, 50).map((row) => (
                    <tr key={row.row}>
                      <td>{row.row}</td>
                      <td>{row.date ? formatDate(row.date) : row.dateRaw}</td>
                      <td>{row.description}</td>
                      <td>{row.amount == null ? row.amountRaw : formatMoney(row.amount)}</td>
                      <td>{row.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <button type="button" onClick={confirmImport} disabled={preview.rows.length === 0}>Імпортувати перевірені рядки</button>
            </div>
          )}
        </section>
      )}

      {view === 'transactions' && (
        <section className="fp-panel">
          <h2>Операції</h2>
          <table>
            <thead><tr><th>Дата</th><th>Опис</th><th>Категорія</th><th>Сума</th></tr></thead>
            <tbody>
              {state.transactions.map((row) => (
                <tr key={row.id}>
                  <td>{formatDate(row.date)}</td>
                  <td>{row.description}</td>
                  <td>
                    <select value={row.category} onChange={(event) => changeCategory(row.id, event.target.value)}>
                      {CATEGORIES.map((category) => <option key={category} value={category}>{category}</option>)}
                    </select>
                  </td>
                  <td>{formatMoney(row.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {view === 'forecast' && (
        <section className="fp-panel">
          <h2>Прогноз на 30 днів</h2>
          <p>{forecast.assumptions.method}</p>
          <form
            className="fp-forecast-form"
            onSubmit={(event) => {
              event.preventDefault();
              const data = new FormData(event.target);
              const amount = Number(String(data.get('amount')).replace(',', '.'));
              if (!data.get('date') || Number.isNaN(amount)) {
                return;
              }
              update({
                expected: [
                  ...state.expected,
                  { id: `exp-${Date.now()}`, date: data.get('date'), amount, label: data.get('label') || 'Очікувана операція' },
                ],
              });
              event.target.reset();
            }}
          >
            <input name="date" type="date" required />
            <input name="label" placeholder="Опис" />
            <input name="amount" placeholder="Сума, + надходження / − платіж" required />
            <button type="submit">Додати</button>
          </form>
          <ul>
            {state.expected.map((item) => (
              <li key={item.id}>
                {formatDate(item.date)} · {item.label} · {formatMoney(item.amount)}
                <button type="button" onClick={() => update({ expected: state.expected.filter((row) => row.id !== item.id) })}>Прибрати</button>
              </li>
            ))}
          </ul>
          <table>
            <thead><tr><th>Дата</th><th>Зміна</th><th>Залишок</th></tr></thead>
            <tbody>
              {forecast.days.map((day) => (
                <tr key={day.date} className={day.balance < 0 ? 'fp-neg' : ''}>
                  <td>{formatDate(day.date)}</td>
                  <td>{formatMoney(day.delta)}</td>
                  <td>{formatMoney(day.balance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {view === 'assistant' && (
        <section className="fp-panel">
          <h2>Питання до даних</h2>
          <p>{aiStatus?.detail}</p>
          {aiStatus?.mode === 'downloadable' && (
            <button type="button" onClick={enableModel} disabled={busyAi}>Завантажити локальну модель браузера</button>
          )}
          <textarea value={question} onChange={(event) => setQuestion(event.target.value)} rows={3} />
          <button type="button" onClick={ask} disabled={busyAi}>Запитати</button>
          {answer && (
            <div data-testid="finpilot-answer">
              <p>{answer.text}</p>
              <h3>Підстава</h3>
              <ul>{answer.basis.map((line) => <li key={line}>{line}</li>)}</ul>
            </div>
          )}
        </section>
      )}

      {view === 'reports' && (
        <section className="fp-panel">
          <h2>Експорт</h2>
          <button type="button" onClick={() => downloadCsv('finpilot-report.csv', buildCsvReport(state, period))}>Завантажити CSV</button>
          <button type="button" onClick={() => printPdfReport(state, period)}>Друк / PDF</button>
        </section>
      )}

      {view === 'settings' && (
        <section className="fp-panel">
          <h2>Профіль компанії</h2>
          <label>Назва<input value={state.companyName} onChange={(event) => update({ companyName: event.target.value })} /></label>
          <label>Тип бізнесу<input value={state.businessType} onChange={(event) => update({ businessType: event.target.value })} /></label>
          <label>Початковий залишок, ₴
            <input
              type="number"
              value={state.openingBalance}
              onChange={(event) => update({ openingBalance: Number(event.target.value) })}
            />
          </label>
          <p>Валюта за замовчуванням: гривня. Дані зберігаються лише в localStorage цього браузера.</p>
          <button type="button" onClick={loadDemo}>Увімкнути демо</button>
          <button type="button" className="fp-danger" data-testid="finpilot-wipe" onClick={wipe}>Видалити всі дані</button>
        </section>
      )}
    </div>
  );
}

function Chart({ buckets, mode }) {
  const max = Math.max(1, ...buckets.map((item) => Math.max(item.inflows, item.outflows)));
  return (
    <div className="fp-chart" data-testid="finpilot-chart">
      {buckets.map((item) => (
        <div key={item.key} className="fp-bar-group">
          <div className="fp-bars">
            <span className="in" style={{ height: `${(item.inflows / max) * 100}%` }} title={formatMoney(item.inflows)} />
            <span className="out" style={{ height: `${(item.outflows / max) * 100}%` }} title={formatMoney(item.outflows)} />
          </div>
          <small>{mode === 'week' ? formatDate(item.start) : formatMonthKey(item.key)}</small>
        </div>
      ))}
    </div>
  );
}
