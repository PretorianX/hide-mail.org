const SESSION_OPTIONS = {
  expectedInputs: [{ type: 'text', languages: ['en'] }],
  expectedOutputs: [{ type: 'text', languages: ['en'] }],
};

function languageModelApi() {
  return typeof window !== 'undefined' ? window.LanguageModel : undefined;
}

export async function detectOnDeviceAi() {
  const LanguageModel = languageModelApi();
  if (typeof LanguageModel === 'undefined') {
    return {
      supported: false,
      availability: 'unavailable',
      mode: 'rules',
      label: 'Правила без моделі',
      detail: 'У цьому браузері немає вбудованого Prompt API. Категорії та відповіді будуються правилами й формулами на ваших даних.',
    };
  }

  try {
    const availability = await LanguageModel.availability(SESSION_OPTIONS);
    if (availability === 'unavailable') {
      return {
        supported: true,
        availability,
        mode: 'rules',
        label: 'Правила без моделі',
        detail: 'Prompt API є, але модель на цьому пристрої недоступна. Працює резервний режим на правилах.',
      };
    }
    return {
      supported: true,
      availability,
      mode: availability === 'available' ? 'on-device' : 'downloadable',
      label: availability === 'available' ? 'Вбудована модель браузера' : 'Модель можна завантажити',
      detail: availability === 'available'
        ? 'Відповіді може уточнювати локальна модель браузера. Арифметика лишається в коді сторінки.'
        : 'Щоб увімкнути локальну модель, потрібна дія користувача і завантаження моделі браузером. Дані нікуди не надсилаються.',
    };
  } catch (error) {
    return {
      supported: true,
      availability: 'unavailable',
      mode: 'rules',
      label: 'Правила без моделі',
      detail: 'Не вдалося перевірити вбудовану модель. Використовується резервний режим.',
    };
  }
}

export async function createOnDeviceSession(monitor) {
  const LanguageModel = languageModelApi();
  if (typeof LanguageModel === 'undefined') {
    return null;
  }
  return LanguageModel.create({
    ...SESSION_OPTIONS,
    monitor,
  });
}

export async function explainWithModel(session, grounded) {
  const prompt = [
    'You explain cash-flow figures for a small Ukrainian business.',
    'Use ONLY the facts below. If a fact is missing, say the data is insufficient.',
    'Do not invent numbers. Reply in Ukrainian. Keep it short.',
    'This is an estimate, not accounting, tax, or investment advice.',
    `Question: ${grounded.question}`,
    `Computed answer: ${grounded.text}`,
    `Basis: ${grounded.basis.join(' | ')}`,
  ].join('\n');
  return session.prompt(prompt);
}
