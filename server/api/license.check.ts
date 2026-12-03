// node license.check.ts: key checking with a throwaway key pair (the real private key is never needed).
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { verifyLicense, type LicenseInfo } from "./license.ts";

const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const pub = publicKey.export({ format: "jwk" }).x!;
const make = (info: object, key = privateKey) => {
  const payload = Buffer.from(JSON.stringify(info));
  return `SC1-${payload.toString("base64url")}.${sign(null, payload, key).toString("base64url")}`;
};

const info: LicenseInfo = { id: "a1", name: "Buyer", plan: "pro-lifetime", issued: "2026-12-03", expires: null };
assert.deepEqual(verifyLicense(make(info), pub), info);
assert.deepEqual(verifyLicense(` ${make(info).slice(0, 15)}\n${make(info).slice(15)} `, pub), info, "spaces from copying are fine");
assert.equal(verifyLicense(make(info, generateKeyPairSync("ed25519").privateKey), pub), null, "another signer");
assert.equal(verifyLicense(make({ ...info, plan: "free" }), pub), null, "bad plan");
assert.equal(verifyLicense(make(info), undefined), null, "the real public key rejects a test key");
assert.equal(verifyLicense("hello", pub), null);
assert.equal(verifyLicense("SC1-abc", pub), null);
assert.equal(verifyLicense("SC1-!!!.???", pub), null);

// The app's format (src/features/license/license.ts) is accepted: same JSON, base64url, Ed25519.
const appKey = make({ id: "Xy_9", name: "Márk", plan: "pro-yearly", issued: "2026-12-03", expires: "2027-12-03" });
assert.equal(verifyLicense(appKey, pub)?.name, "Márk");

console.log("license ok");
