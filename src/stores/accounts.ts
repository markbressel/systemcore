// The signed-in account, from the SystemCore server; every view (sign-in, sidebar, profile) reads it here so a change
// shows everywhere at once. "Remember my password" keeps the server's sign-in token on this PC, never the password.
import { useSyncExternalStore } from "react";
import { api } from "../lib/api";
import type { Account } from "../features/auth/accounts";
import { verifyKey } from "../features/license/license";
import { setAccountLicense } from "./license";

const REMEMBER_KEY = "systemcore.session";

/** A user as the server sends it. */
interface ServerUser {
  username: string;
  display_name: string | null;
  bio: string | null;
  color: string | null;
  avatar: string | null;
  banner: string | null;
  start_page: string | null;
  created_at: string;
  last_login_at: string | null;
  login_count: number;
  license_key: string | null;
}

const toAccount = (u: ServerUser): Account => ({
  username: u.username,
  displayName: u.display_name ?? undefined,
  bio: u.bio ?? undefined,
  color: u.color ?? undefined,
  avatar: u.avatar ?? undefined,
  banner: u.banner ?? undefined,
  startPage: u.start_page ?? undefined,
  createdAt: Date.parse(u.created_at),
  lastLoginAt: u.last_login_at ? Date.parse(u.last_login_at) : undefined,
  loginCount: u.login_count,
});

/** The server's name for each profile field the app can change. */
const SERVER_FIELDS = { displayName: "display_name", bio: "bio", color: "color", avatar: "avatar", banner: "banner", startPage: "start_page" } as const;
export type ProfilePatch = Partial<Pick<Account, keyof typeof SERVER_FIELDS>>;

type Remembered = { username: string; token: string };

function loadRemembered(): Remembered | null {
  try {
    const r = JSON.parse(localStorage.getItem(REMEMBER_KEY) ?? "null");
    return typeof r?.username === "string" && typeof r?.token === "string" ? r : null;
  } catch {
    return null;
  }
}

let account: Account | null = null;
let token: string | null = null;
let remembered = loadRemembered();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => (listeners.add(l), () => listeners.delete(l));

export const getAccount = () => account;
/** The name of the remembered account, to fill in on the sign-in screen. */
export const getRememberedName = () => remembered?.username ?? null;

/** Keeps (or forgets) the current sign-in on this PC. */
export function setRemembered(on: boolean) {
  remembered = on && account && token ? { username: account.username, token } : null;
  if (remembered) localStorage.setItem(REMEMBER_KEY, JSON.stringify(remembered));
  else localStorage.removeItem(REMEMBER_KEY);
  emit();
}

/** Takes the server's answer about the signed-in user: profile and license. */
function apply(u: ServerUser): Account {
  account = toAccount(u);
  setAccountLicense(u.license_key);
  emit();
  return account;
}

function signedIn(r: { token: string; user: ServerUser }, rememberMe: boolean): Account {
  token = r.token;
  apply(r.user);
  setRemembered(rememberMe);
  return account!;
}

export async function logIn(username: string, password: string, rememberMe: boolean): Promise<Account> {
  return signedIn(await api("POST", "/login", { username: username.trim(), password }), rememberMe);
}

export async function signUp(username: string, password: string, rememberMe: boolean): Promise<Account> {
  return signedIn(await api("POST", "/register", { username: username.trim(), password }), rememberMe);
}

/** Signs in with the remembered token; forgets it when the server no longer accepts it. */
export async function resume(rememberMe: boolean): Promise<Account> {
  if (!remembered) throw new Error("Wrong username or password");
  try {
    return signedIn({ token: remembered.token, user: await api("POST", "/resume", undefined, remembered.token) }, rememberMe);
  } catch (e) {
    if ((e as { status?: number }).status === 401) {
      remembered = null;
      localStorage.removeItem(REMEMBER_KEY);
      emit();
      throw new Error("Your saved sign-in has expired, type your password");
    }
    throw e;
  }
}

/** Back to no account; the server forgets the token unless this PC remembers it. */
export function signOut() {
  if (token && remembered?.token !== token) void api("POST", "/logout", undefined, token).catch(() => {});
  account = null;
  token = null;
  setAccountLicense(null);
  emit();
}

export async function patchAccount(patch: ProfilePatch) {
  const body: Record<string, string | null> = {};
  for (const [field, value] of Object.entries(patch)) body[SERVER_FIELDS[field as keyof ProfilePatch]] = value ?? null;
  apply(await api("PATCH", "/me", body, token));
}

/** Ties a key to the signed-in account; another account can then no longer use it. */
export async function activateLicense(key: string) {
  if (!token) throw new Error("Sign in to activate a license key");
  await verifyKey(key); // the app's own check first, for its clearer messages
  apply(await api("POST", "/license", { key }, token));
}

/** Frees the account's key, so it can be activated on another account. */
export async function removeLicense() {
  apply(await api("DELETE", "/license", undefined, token));
}

/** The server then ends every sign-in of this account, so a remembered one is forgotten too. */
export async function changePassword(current: string, next: string) {
  await api("POST", "/me/password", { current, next }, token);
  setRemembered(false);
}

export async function deleteAccount(password: string) {
  await api("DELETE", "/me", { password }, token);
  if (remembered?.token === token) setRemembered(false);
  signOut();
}

/** The signed-in account when it is this user's (null for a guest). */
export const useAccount = (username: string | null) => useSyncExternalStore(subscribe, () => (username && account?.username === username ? account : null));

/** Whether the current sign-in is remembered on this PC. */
export const useRemembered = () => useSyncExternalStore(subscribe, () => !!token && remembered?.token === token);
