// SystemCore Pro licenses: offline keys signed with the developer's Ed25519 key (scripts/license-key.mjs issues them),
// checked here with the public key. Standalone (no app imports) so Node can run the self-check and the key script.
// shortcut: keys are checked offline only (no revocation, a subscription is a key with an end date); move to a
// license server or the payment provider's license API when the shop exists.

export type PlanId = "free" | "pro-yearly" | "pro-lifetime";

export interface Plan {
  id: PlanId;
  name: string;
  /** null: free. */
  price: string | null;
  period: string | null;
  features: string[];
}

/** Prices and what each plan gives; change them here. */
export const PLANS: Plan[] = [
  {
    id: "free",
    name: "Free",
    price: null,
    period: null,
    features: ["Every monitoring page and tool", "Fan curves, lighting and the overlay", "Shows ads and some limits"],
  },
  {
    id: "pro-yearly",
    name: "Pro",
    price: "$4.99",
    period: "per year",
    features: ["No ads, no limits", "Every Pro feature as it arrives", "Supports the development"],
  },
  {
    id: "pro-lifetime",
    name: "Pro Lifetime",
    price: "$9.99",
    period: "one-time",
    features: ["Everything in Pro, forever", "One payment, no renewal", "Every future version"],
  },
];

/** Where the Buy buttons lead; empty until the shop is set up. */
export const STORE_URL = "";

/** Public half of the license signing key (raw Ed25519, base64url). The private half never leaves the developer's PC. */
export const LICENSE_PUBLIC_KEY = "LdE1AM34R7BxvcJjQsyKxqCj3E7Om1n5fKePh46hZg0";

export interface LicenseInfo {
  /** Short random id, to tell keys apart. */
  id: string;
  /** Whom it was sold to (name or e-mail). */
  name: string;
  plan: Exclude<PlanId, "free">;
  /** ISO date. */
  issued: string;
  /** ISO date; null for a lifetime license. */
  expires: string | null;
}

const PREFIX = "SC1-";

export const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export function unb64url(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "="));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/** The text that gets signed: the payload as compact JSON. */
export const encodePayload = (info: LicenseInfo) => new TextEncoder().encode(JSON.stringify(info));

/** A license key from a payload and its signature. */
export const formatKey = (payload: Uint8Array, signature: Uint8Array) => `${PREFIX}${b64url(payload)}.${b64url(signature)}`;

/** Checks a key's signature and shape; throws an English message (translated where shown). */
export async function verifyKey(key: string, publicKey = LICENSE_PUBLIC_KEY): Promise<LicenseInfo> {
  const text = key.replace(/\s+/g, "");
  const [body, sig] = text.startsWith(PREFIX) ? text.slice(PREFIX.length).split(".") : [];
  if (!body || !sig) throw new Error("This is not a SystemCore license key");
  let payload: Uint8Array<ArrayBuffer>, signature: Uint8Array<ArrayBuffer>;
  try {
    payload = unb64url(body);
    signature = unb64url(sig);
  } catch {
    throw new Error("This is not a SystemCore license key");
  }
  const pk = await crypto.subtle.importKey("raw", unb64url(publicKey), { name: "Ed25519" }, false, ["verify"]);
  if (!(await crypto.subtle.verify({ name: "Ed25519" }, pk, signature, payload))) throw new Error("This license key is not valid");
  const info = JSON.parse(new TextDecoder().decode(payload)) as LicenseInfo;
  if (!["pro-yearly", "pro-lifetime"].includes(info.plan) || typeof info.name !== "string") throw new Error("This license key is not valid");
  return info;
}

/** Whether a verified license gives Pro now. */
export const isActive = (info: LicenseInfo, now = Date.now()) => info.expires == null || Date.parse(info.expires) > now;

/** Days left on a license with an end date (0 when over); null for lifetime. */
export const daysLeft = (info: LicenseInfo, now = Date.now()) =>
  info.expires == null ? null : Math.max(0, Math.ceil((Date.parse(info.expires) - now) / 86_400_000));
