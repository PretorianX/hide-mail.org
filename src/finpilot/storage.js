const STORAGE_KEY = 'finpilot.poc.v1';

const EMPTY_STATE = {
  companyName: '',
  businessType: 'Послуги',
  currency: 'UAH',
  openingBalance: 0,
  transactions: [],
  expected: [],
  categoryMemory: {},
  demo: false,
};

export function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return { ...EMPTY_STATE };
    }
    return { ...EMPTY_STATE, ...JSON.parse(raw) };
  } catch (error) {
    return { ...EMPTY_STATE };
  }
}

export function saveState(state) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

export function clearState() {
  localStorage.removeItem(STORAGE_KEY);
}

export { EMPTY_STATE, STORAGE_KEY };
