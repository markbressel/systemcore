// Accounts live on the SystemCore server (src/lib/api.ts); these are the shared rules and the shape the app uses.

export interface Account {
  username: string;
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

export const USERNAME_MIN = 3;
export const USERNAME_MAX = 32;
export const PASSWORD_MIN = 8;

/** The first problem with a sign-up form, or null. English text (translated where shown). */
export function signUpProblem(username: string, password: string, confirm: string): string | null {
  const name = username.trim();
  if (name.length < USERNAME_MIN || name.length > USERNAME_MAX) return "The username must be 3–32 characters long";
  if (!/^[\p{L}\p{N}._-]+$/u.test(name)) return "The username may contain letters, digits, dot, dash and underscore";
  return passwordProblem(password, confirm);
}

/** The first problem with a new password, or null. */
export function passwordProblem(password: string, confirm: string): string | null {
  if (password.length < PASSWORD_MIN) return "The password must be at least 8 characters long";
  if (password !== confirm) return "The two passwords do not match";
  return null;
}
