// Self-check against a running API: `npm run check` (API_URL defaults to http://localhost:8787).
import assert from "node:assert/strict";

const API = process.env.API_URL ?? "http://localhost:8787";
const call = async (method: string, path: string, body?: unknown, token?: string) => {
  const res = await fetch(API + path, {
    method,
    headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, json: await res.json() };
};

const name = `check_${Date.now()}`;
assert.equal((await call("GET", "/health")).status, 200);
assert.equal((await call("POST", "/register", { username: name, password: "short" })).status, 400);
assert.equal((await call("POST", "/register", { username: "a", password: "longenough" })).status, 400);

const reg = await call("POST", "/register", { username: name, password: "longenough" });
assert.equal(reg.status, 201);
assert.equal(reg.json.user.username, name);
assert.equal(reg.json.user.password_hash, undefined, "the hash never leaves the server");
assert.equal((await call("POST", "/register", { username: name, password: "longenough" })).status, 409);

assert.equal((await call("POST", "/login", { username: name, password: "wrongpass" })).status, 401);
const login = await call("POST", "/login", { username: name, password: "longenough" });
assert.equal(login.status, 200);
assert.equal(login.json.user.login_count, 2);

assert.equal((await call("GET", "/me")).status, 401);
assert.equal((await call("PATCH", "/me", { color: "red" }, login.json.token)).status, 400);
const patched = await call("PATCH", "/me", { display_name: "Tester", color: "#22aaff" }, login.json.token);
assert.equal(patched.json.display_name, "Tester");
assert.equal(patched.json.color, "#22aaff");

// Licenses: refused unless signed in and validly signed (the happy path is in license.check.ts and tested by hand).
assert.equal(login.json.user.license_key, null);
assert.equal((await call("POST", "/license", { key: "SC1-abc.def" })).status, 401);
assert.equal((await call("POST", "/license", { key: "SC1-abc.def" }, login.json.token)).status, 400);
assert.equal((await call("DELETE", "/license", undefined, login.json.token)).status, 200);

const resumed = await call("POST", "/resume", undefined, login.json.token);
assert.equal(resumed.json.login_count, 3);

const other = (await call("POST", "/login", { username: name, password: "longenough" })).json.token;
assert.equal((await call("POST", "/me/password", { current: "wrongpass", next: "newpass12" }, login.json.token)).status, 403);
assert.equal((await call("POST", "/me/password", { current: "longenough", next: "short" }, login.json.token)).status, 400);
assert.equal((await call("POST", "/me/password", { current: "longenough", next: "newpass12" }, login.json.token)).status, 200);
assert.equal((await call("GET", "/me", undefined, other)).status, 401, "other sessions end on a password change");
assert.equal((await call("GET", "/me", undefined, login.json.token)).status, 401, "and this one too");
assert.equal((await call("POST", "/login", { username: name.toUpperCase(), password: "newpass12" })).status, 200, "names match regardless of case");

await call("POST", "/logout", undefined, login.json.token);
assert.equal((await call("GET", "/me", undefined, login.json.token)).status, 401);
const doomed = (await call("POST", "/login", { username: name, password: "newpass12" })).json.token;
assert.equal((await call("DELETE", "/me", { password: "wrongpass" }, doomed)).status, 403);
assert.equal((await call("DELETE", "/me", { password: "newpass12" }, doomed)).status, 200);
assert.equal((await call("POST", "/login", { username: name, password: "newpass12" })).status, 401, "deleted");
assert.equal((await fetch(API + "/login", { method: "OPTIONS" })).headers.get("access-control-allow-origin"), "*");
console.log("API check passed");
