// SystemCore Pro keys (made by scripts/license-key.mjs), checked the same way as the app does
// (src/features/license/license.ts), with node:crypto instead of WebCrypto.
import { createPublicKey, verify } from "node:crypto";

/** Public half of the signing key; the same as LICENSE_PUBLIC_KEY in the app. */
export const LICENSE_PUBLIC_KEY = "LdE1AM34R7BxvcJjQsyKxqCj3E7Om1n5fKePh46hZg0";

export interface LicenseInfo {
  id: string;
  name: string;
  plan: "pro-yearly" | "pro-lifetime";
  issued: string;
  expires: string | null;
}

/** The key's contents when its signature and shape are right, else null. */
export function verifyLicense(key: string, publicKey = LICENSE_PUBLIC_KEY): LicenseInfo | null {
  const text = key.replace(/\s+/g, "");
  if (!text.startsWith("SC1-")) return null;
  const [body, sig] = text.slice(4).split(".");
  if (!body || !sig) return null;
  try {
    const pk = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: publicKey }, format: "jwk" });
    const payload = Buffer.from(body, "base64url");
    if (!verify(null, payload, pk, Buffer.from(sig, "base64url"))) return null;
    const info = JSON.parse(payload.toString("utf8"));
    const ok =
      ["pro-yearly", "pro-lifetime"].includes(info.plan) &&
      typeof info.id === "string" &&
      typeof info.name === "string" &&
      typeof info.issued === "string" &&
      (info.expires === null || typeof info.expires === "string");
    return ok ? info : null;
  } catch {
    return null;
  }
}
