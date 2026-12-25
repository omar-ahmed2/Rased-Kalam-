export function safeStorageGet<T>(key: string, fallback: T): T {
  try {
    if (typeof window === "undefined" || !window.localStorage) return fallback;
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch (err) {
    console.warn(`[safeStorageGet] Failed reading key "${key}":`, err);
    return fallback;
  }
}

export function safeStorageGetString(key: string, fallback: string): string {
  try {
    if (typeof window === "undefined" || !window.localStorage) return fallback;
    return window.localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}

export function safeStorageSet(key: string, value: unknown): boolean {
  try {
    if (typeof window === "undefined" || !window.localStorage) return false;
    const serialized = typeof value === "string" ? value : JSON.stringify(value);
    window.localStorage.setItem(key, serialized);
    return true;
  } catch (err) {
    console.warn(`[safeStorageSet] Failed writing key "${key}":`, err);
    return false;
  }
}

export function safeStorageRemove(key: string): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) return;
    window.localStorage.removeItem(key);
  } catch {
    // ignore storage errors
  }
}
