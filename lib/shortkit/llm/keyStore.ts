const SESSION_KEY_STORAGE = 'jexra.openrouter.key';
const LOCAL_KEY_STORAGE = 'jexra.openrouter.key';
const LOCAL_REMEMBER_STORAGE = 'jexra.openrouter.remember';
const LOCAL_MODEL_STORAGE = 'jexra.openrouter.model';

function getSession(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

function getLocal(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function getKey(): string {
  try {
    const sess = getSession()?.getItem(SESSION_KEY_STORAGE);
    if (sess && sess.trim().length > 0) return sess.trim();
    const loc = getLocal()?.getItem(LOCAL_KEY_STORAGE);
    if (loc && loc.trim().length > 0) return loc.trim();
    return '';
  } catch {
    return '';
  }
}

export function isRemembered(): boolean {
  try {
    const flag = getLocal()?.getItem(LOCAL_REMEMBER_STORAGE);
    if (flag === '1') return true;
    const loc = getLocal()?.getItem(LOCAL_KEY_STORAGE);
    return Boolean(loc && loc.trim().length > 0);
  } catch {
    return false;
  }
}

export function setKey(key: string, remember: boolean): void {
  const trimmed = key.trim();
  if (!trimmed) {
    clearKey();
    return;
  }
  try {
    if (remember) {
      getLocal()?.setItem(LOCAL_KEY_STORAGE, trimmed);
      getLocal()?.setItem(LOCAL_REMEMBER_STORAGE, '1');
      getSession()?.removeItem(SESSION_KEY_STORAGE);
    } else {
      getSession()?.setItem(SESSION_KEY_STORAGE, trimmed);
      getLocal()?.removeItem(LOCAL_KEY_STORAGE);
      getLocal()?.removeItem(LOCAL_REMEMBER_STORAGE);
    }
  } catch {
    // ignore storage errors in restricted contexts
  }
}

export function clearKey(): void {
  try {
    getSession()?.removeItem(SESSION_KEY_STORAGE);
    getLocal()?.removeItem(LOCAL_KEY_STORAGE);
    getLocal()?.removeItem(LOCAL_REMEMBER_STORAGE);
  } catch {
    // ignore storage errors
  }
}

export function maskKey(key: string): string {
  const k = key.trim();
  if (!k) return '';
  if (k.length <= 10) return '••••';
  const prefix = k.startsWith('sk-or-') ? 'sk-or-...' : `${k.slice(0, 4)}...`;
  return `${prefix}${k.slice(-4)}`;
}

export function getModel(): string {
  try {
    return getLocal()?.getItem(LOCAL_MODEL_STORAGE)?.trim() ?? '';
  } catch {
    return '';
  }
}

export function setModel(modelId: string): void {
  const trimmed = modelId.trim();
  try {
    if (!trimmed) {
      getLocal()?.removeItem(LOCAL_MODEL_STORAGE);
    } else {
      getLocal()?.setItem(LOCAL_MODEL_STORAGE, trimmed);
    }
  } catch {
    // ignore storage errors
  }
}
