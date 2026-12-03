// Local accounts and the remembered login, in localStorage; every view (sign-in, sidebar, profile) reads them here so
// a change shows everywhere at once.
import { useSyncExternalStore } from "react";
import { remember, type Account, type Remembered } from "../features/auth/accounts";

const ACCOUNTS_KEY = "systemcore.accounts";
const REMEMBER_KEY = "systemcore.rememberLogin";

function load<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null") ?? fallback;
  } catch {
    return fallback;
  }
}

/** Throws when the browser refuses (e.g. storage full with a big picture), so the caller can say so. */
function store(key: string, value: unknown) {
  if (value == null) localStorage.removeItem(key);
  else localStorage.setItem(key, JSON.stringify(value));
}

let accounts: Account[] = load(ACCOUNTS_KEY, []);
let remembered: Remembered | null = load(REMEMBER_KEY, null);
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => (listeners.add(l), () => listeners.delete(l));

export const getAccounts = () => accounts;
export const getRemembered = () => remembered;

export function setAccounts(next: Account[]) {
  store(ACCOUNTS_KEY, next);
  accounts = next;
  emit();
}

export function setRemembered(a: Account | null) {
  remembered = a && remember(a);
  try {
    store(REMEMBER_KEY, remembered);
  } catch {
    // Not remembered; signing in still works.
  }
  emit();
}

/** Changes one account; keeps a remembered login pointing at it valid when its password changes. */
export function patchAccount(username: string, patch: Partial<Account>) {
  const before = accounts.find((a) => a.username === username);
  if (!before) return;
  const after = { ...before, ...patch };
  setAccounts(accounts.map((a) => (a === before ? after : a)));
  if (remembered?.username === username && remembered.hash === before.hash) setRemembered(after);
}

export function removeAccount(username: string) {
  setAccounts(accounts.filter((a) => a.username !== username));
  if (remembered?.username === username) setRemembered(null);
}

export const useAccount = (username: string | null) =>
  useSyncExternalStore(subscribe, () => (username ? (accounts.find((a) => a.username === username) ?? null) : null));

/** Whether this account's login is remembered on this PC. */
export const useRemembered = (username: string | null) =>
  useSyncExternalStore(subscribe, () => !!username && remembered?.username === username && accounts.some((a) => a.username === username && a.hash === remembered?.hash));
