// The Pro license of this PC (not of an account: whoever uses SystemCore here gets it).
// Early access: until paid licenses start, every installation is Pro for a year from its first start.
import { useSyncExternalStore } from "react";
import { isActive, verifyKey, type LicenseInfo } from "../features/license/license";

const KEY = "systemcore.license";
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

/** The saved key, checked again at every start. */
export function startLicense() {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(KEY);
  } catch {
    // no storage
  }
  set(fallback());
  if (saved) verifyKey(saved).then((info) => set(stateOf(info)), () => set(fallback()));
}

/** Checks and saves a key; throws the reason when it is refused. */
export async function activateLicense(key: string) {
  const info = await verifyKey(key);
  localStorage.setItem(KEY, key.replace(/\s+/g, ""));
  set(stateOf(info));
  return info;
}

export function removeLicense() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // nothing saved
  }
  set(fallback());
}

export const useLicense = () =>
  useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => state,
  );
