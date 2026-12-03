// node src/features/license/license.check.ts
import assert from "node:assert/strict";
import { b64url, daysLeft, encodePayload, formatKey, isActive, verifyKey, type LicenseInfo } from "./license.ts";

// A throwaway key pair, so the check never needs the real private key.
const pair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
const pub = b64url(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)));
const sign = async (info: LicenseInfo) => {
  const payload = encodePayload(info);
  return formatKey(payload, new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, pair.privateKey, payload)));
};

const lifetime: LicenseInfo = { id: "a1", name: "Buyer", plan: "pro-lifetime", issued: "2026-12-03", expires: null };
const key = await sign(lifetime);
assert.deepEqual(await verifyKey(key, pub), lifetime);
// Spaces and line breaks from copying are fine.
assert.deepEqual(await verifyKey(`  ${key.slice(0, 20)}\n${key.slice(20)} `, pub), lifetime);

// Changing the payload breaks the signature.
const forged = formatKey(encodePayload({ ...lifetime, name: "Someone else" }), new Uint8Array(64));
await assert.rejects(verifyKey(forged, pub), /not valid/);
await assert.rejects(verifyKey("hello", pub), /not a SystemCore license key/);
await assert.rejects(verifyKey("SC1-abc", pub), /not a SystemCore license key/);

// The real public key rejects a key signed with another key.
await assert.rejects(verifyKey(key), /not valid/);

// End dates.
const now = Date.parse("2027-01-01");
assert.equal(isActive(lifetime, now), true);
assert.equal(daysLeft(lifetime, now), null);
const yearly: LicenseInfo = { ...lifetime, plan: "pro-yearly", expires: "2027-01-11" };
assert.equal(isActive(yearly, now), true);
assert.equal(daysLeft(yearly, now), 10);
assert.equal(isActive(yearly, Date.parse("2027-02-01")), false);
assert.equal(daysLeft(yearly, Date.parse("2027-02-01")), 0);

console.log("license ok");
