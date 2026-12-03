// SystemCore Pro license keys.
//   node scripts/license-key.mjs init                                  creates the signing key (once)
//   node scripts/license-key.mjs issue "Buyer Name" lifetime           a lifetime key
//   node scripts/license-key.mjs issue "buyer@mail.com" yearly [12]    a key for 12 months (default)
// The private key stays at %USERPROFILE%\.tauri\systemcore-license.key (outside the repo). Losing it means no new
// keys can be issued that the released versions accept; leaking it lets anyone make keys.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { b64url, encodePayload, formatKey, verifyKey } from "../src/features/license/license.ts";

const KEY_FILE = join(homedir(), ".tauri", "systemcore-license.key");
const [cmd, name, plan = "lifetime", months = "12"] = process.argv.slice(2);

if (cmd === "init") {
  if (existsSync(KEY_FILE)) {
    console.error(`${KEY_FILE} already exists; refusing to replace it (every key issued so far would stop working).`);
    process.exit(1);
  }
  const pair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  mkdirSync(join(homedir(), ".tauri"), { recursive: true });
  writeFileSync(KEY_FILE, b64url(new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey))));
  console.log(`Private key saved to ${KEY_FILE}`);
  console.log(`Public key (LICENSE_PUBLIC_KEY in src/features/license/license.ts):\n${b64url(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)))}`);
} else if (cmd === "issue" && name) {
  if (plan !== "lifetime" && plan !== "yearly") throw new Error('plan must be "lifetime" or "yearly"');
  const privateKey = await crypto.subtle.importKey("pkcs8", Buffer.from(readFileSync(KEY_FILE, "utf8").trim(), "base64url"), { name: "Ed25519" }, true, ["sign"]);
  const now = new Date();
  const end = new Date(now);
  end.setMonth(end.getMonth() + Number(months));
  const info = {
    id: b64url(crypto.getRandomValues(new Uint8Array(6))),
    name,
    plan: plan === "lifetime" ? "pro-lifetime" : "pro-yearly",
    issued: now.toISOString().slice(0, 10),
    expires: plan === "lifetime" ? null : end.toISOString().slice(0, 10),
  };
  const payload = encodePayload(info);
  const key = formatKey(payload, new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, privateKey, payload)));
  await verifyKey(key); // with the public key built into the app
  console.log(key);
} else {
  console.log(readFileSync(new URL(import.meta.url), "utf8").split("\n").slice(0, 5).join("\n"));
}
