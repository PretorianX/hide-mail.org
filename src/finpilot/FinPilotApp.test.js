import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import FinPilotApp from './FinPilotApp';

async function renderApp() {
  render(<FinPilotApp />);
  await waitFor(() => {
    expect(screen.getByTestId('finpilot-ai-mode')).not.toHaveTextContent('Перевірка моделі');
  });
}

describe('FinPilot app', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  test('loads demo dashboard with Ukrainian KPI labels', async () => {
    await renderApp();
    fireEvent.click(screen.getByText('Показати демо'));
    expect(screen.getByTestId('finpilot-kpis')).toHaveTextContent('Надходження');
    expect(screen.getByTestId('finpilot-kpis')).toHaveTextContent('Витрати');
    expect(screen.getByTestId('finpilot-kpis')).toHaveTextContent('Чистий потік');
    expect(screen.getByTestId('finpilot-kpis')).toHaveTextContent('Залишок');
    expect(screen.getByText(/синтетичні демо-дані/)).toBeInTheDocument();
  });

  test('delete all data clears the local ledger', async () => {
    await renderApp();
    fireEvent.click(screen.getByText('Показати демо'));
    fireEvent.click(screen.getByText('Налаштування'));
    fireEvent.click(screen.getByTestId('finpilot-wipe'));
    fireEvent.click(screen.getByText('Огляд'));
    expect(screen.getByText(/Немає операцій/)).toBeInTheDocument();
  });
});
