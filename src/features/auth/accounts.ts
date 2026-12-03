// Local accounts: kept on this PC only (no server yet). Passwords are stored as salted PBKDF2-SHA256 hashes.
// shortcut: accounts live in this PC's localStorage; move them to a server when online accounts are wanted.

export interface Account {
  username: string;
  /** Hex. */
  salt: string;
  /** Hex PBKDF2-SHA256 of the password. */
  hash: string;
  // Profile (all optional: accounts made before the profile page have none of them).
  /** Shown instead of the username. */
  displayName?: string;
  bio?: string;
  /** Avatar background when there is no picture, #rrggbb. */
  color?: string;
  /** Small square picture as a data URL. */
  avatar?: string;
  /** Profile banner preset (see BANNERS in the profile page). */
  banner?: string;
  /** Page (PageId) opened after signing in. */
  startPage?: string;
  /** Epoch ms. */
  createdAt?: number;
  lastLoginAt?: number;
  loginCount?: number;
}

export const DISPLAY_NAME_MAX = 32;
export const BIO_MAX = 160;

/** The name to show for an account. */
export const shownName = (a: Pick<Account, "username" | "displayName">) => a.displayName?.trim() || a.username;

const ITERATIONS = 150_000;

export const USERNAME_MIN = 3;
export const USERNAME_MAX = 32;
export const PASSWORD_MIN = 8;

const hex = (b: ArrayBuffer | Uint8Array) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, "0")).join("");
const bytes = (h: string) => new Uint8Array(h.match(/../g)?.map((x) => parseInt(x, 16)) ?? []);

async function derive(password: string, salt: Uint8Array<ArrayBuffer>): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  return hex(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: ITERATIONS }, key, 256));
}

/** Same name regardless of case and surrounding spaces. */
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The first problem with a sign-up form, or null. English text (translated where shown). */
export function signUpProblem(accounts: Account[], username: string, password: string, confirm: string): string | null {
  const name = username.trim();
  if (name.length < USERNAME_MIN || name.length > USERNAME_MAX) return "The username must be 3–32 characters long";
  if (!/^[\p{L}\p{N}._-]+$/u.test(name)) return "The username may contain letters, digits, dot, dash and underscore";
  if (accounts.some((a) => sameName(a.username, name))) return "This username is already taken";
  return passwordProblem(password, confirm);
}

/** The first problem with a new password, or null. */
export function passwordProblem(password: string, confirm: string): string | null {
  if (password.length < PASSWORD_MIN) return "The password must be at least 8 characters long";
  if (password !== confirm) return "The two passwords do not match";
  return null;
}

export async function createAccount(username: string, password: string): Promise<Account> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return { username: username.trim(), salt: hex(salt), hash: await derive(password, salt), createdAt: Date.now() };
}

/** "Remember my password": the account's name and hash. It stops working when the account or its password changes. */
export type Remembered = Pick<Account, "username" | "hash">;

export const remember = (a: Account): Remembered => ({ username: a.username, hash: a.hash });

export function rememberedAccount(accounts: Account[], r: Remembered | null): Account | null {
  return (r && accounts.find((a) => a.username === r.username && a.hash === r.hash)) || null;
}

/** The matching account, or null for an unknown name or a wrong password (deliberately not told apart). */
export async function checkLogin(accounts: Account[], username: string, password: string): Promise<Account | null> {
  const a = accounts.find((x) => sameName(x.username, username));
  if (!a) return null;
  return (await derive(password, bytes(a.salt))) === a.hash ? a : null;
}
