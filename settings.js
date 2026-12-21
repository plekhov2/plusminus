const KEY = 'pm.settings.v1';

const DEFAULTS = {
  theme: 'auto',
  lastSync: 0
};

export function loadSettings() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULTS };
    const parsed = JSON.parse(raw);
    return { ...DEFAULTS, ...(parsed && typeof parsed === 'object' ? parsed : {}) };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(settings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // localStorage может быть недоступен в приватном режиме
  }
}

export function updateSettings(patch) {
  const current = loadSettings();
  const next = { ...current, ...patch };
  saveSettings(next);
  return next;
}
