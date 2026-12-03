// The Pro license: a key belongs to an account on the SystemCore server (activated in stores/accounts.ts).
// Early access: until paid licenses start, every installation is Pro for a year from its first start.
import { useSyncExternalStore } from "react";
import { isActive, verifyKey, type LicenseInfo } from "../features/license/license";

const FIRST_START_KEY = "systemcore.firstStart";
const EARLY_ACCESS_DAYS = 365;

export type LicenseState =
  | { status: "free" }
  /** earlyAccess: the free year every installation gets, not a bought key. */
  | { status: "pro"; info: LicenseInfo; earlyAccess?: boolean }
  | { status: "expired"; info: LicenseInfo };

let state: LicenseState = { status: "free" };
const listeners = new Set<() => void>();
const set = (s: LicenseState) => {
  state = s;
  listeners.forEach((l) => l());
};

/** The early-access year of this installation, counted from its first start (null once it is over). */
function earlyAccess(now = Date.now()): LicenseState | null {
  let first = now;
  try {
    first = Number(localStorage.getItem(FIRST_START_KEY)) || now;
    localStorage.setItem(FIRST_START_KEY, String(first));
  } catch {
    // no storage: the year starts now
  }
  const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const info: LicenseInfo = { id: "early-access", name: "Early access", plan: "pro-yearly", issued: day(first), expires: day(first + EARLY_ACCESS_DAYS * 86_400_000) };
  return isActive(info, now) ? { status: "pro", info, earlyAccess: true } : null;
}

const fallback = (): LicenseState => earlyAccess() ?? { status: "free" };

/** A bought key that has run out still gets the early-access year if that is longer. */
const stateOf = (info: LicenseInfo): LicenseState => (isActive(info) ? { status: "pro", info } : (earlyAccess() ?? { status: "expired", info }));

/** At start: no account yet, so the early-access year or the free version. */
export function startLicense() {
  set(fallback());
}

let applied: string | null = null;

/** The signed-in account's key from the server (null: none, or signed out), checked here again before it counts. */
export function setAccountLicense(key: string | null) {
  applied = key;
  if (!key) return set(fallback());
  verifyKey(key).then(
    (info) => applied === key && set(stateOf(info)),
    () => applied === key && set(fallback()),
  );
}

export const useLicense = () =>
  useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => state,
  );
