// SystemCore API: the only thing that talks to MySQL. The app signs in here and gets a token (Bearer) for later calls.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import mysql from "mysql2/promise";
import { verifyLicense } from "./license.ts";

const db = mysql.createPool({
  host: process.env.DB_HOST,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  connectionLimit: 10,
  // MySQL 8 sends its key for the password exchange; safe here: the database is only on the compose network.
  allowPublicKeyRetrieval: true,
});

// Same limits as the app (src/features/auth/accounts.ts).
const USERNAME = /^[\p{L}\p{N}_.-]{3,32}$/u;
const PASSWORD_MIN = 8;
const SESSION_DAYS = 30;
const BODY_MAX = 1_000_000; // an avatar data URL fits
const PROFILE_FIELDS = { display_name: 32, bio: 160, color: 7, avatar: BODY_MAX, banner: 32, start_page: 32 } as const;

const scryptAsync = promisify(scrypt) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;

async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16);
  return `${salt.toString("hex")}:${(await scryptAsync(pw, salt, 64)).toString("hex")}`;
}

async function checkPassword(pw: string, stored: string): Promise<boolean> {
  const [salt, hash] = stored.split(":");
  const got = await scryptAsync(pw, Buffer.from(salt, "hex"), 64);
  return timingSafeEqual(got, Buffer.from(hash, "hex"));
}

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

// Failed sign-ins per address: 10 in 15 minutes, then refused until the window passes.
// shortcut: in memory, forgotten on restart and per API instance; fine for one NAS container.
const failures = new Map<string, number[]>();
const WINDOW_MS = 15 * 60_000;
function tooManyFailures(ip: string): boolean {
  const recent = (failures.get(ip) ?? []).filter((t) => Date.now() - t < WINDOW_MS);
  failures.set(ip, recent);
  return recent.length >= 10;
}

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > BODY_MAX) throw new HttpError(413, "Request too large");
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    if (typeof body !== "object" || body === null || Array.isArray(body)) throw new Error();
    return body;
  } catch {
    throw new HttpError(400, "Invalid JSON");
  }
}

// license_key: the account's best key (lifetime first, then the latest end date); revoked keys never.
const USER_COLUMNS = `id, username, display_name, bio, color, avatar, banner, start_page, created_at, last_login_at, login_count,
  (SELECT license_key FROM licenses WHERE user_id = users.id AND NOT revoked ORDER BY expires IS NULL DESC, expires DESC LIMIT 1) AS license_key`;

async function getUser(id: number) {
  const [rows] = await db.query<mysql.RowDataPacket[]>(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`, [id]);
  return rows[0];
}

async function newSession(userId: number): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await db.query("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, NOW() + INTERVAL ? DAY)", [sha256(token), userId, SESSION_DAYS]);
  await db.query("UPDATE users SET last_login_at = NOW(), login_count = login_count + 1 WHERE id = ?", [userId]);
  return token;
}

const bearer = (req: IncomingMessage) => req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];

async function signedInUser(req: IncomingMessage): Promise<number> {
  const token = bearer(req);
  if (!token) throw new HttpError(401, "Not signed in");
  const [rows] = await db.query<mysql.RowDataPacket[]>("SELECT user_id FROM sessions WHERE token_hash = ? AND expires_at > NOW()", [sha256(token)]);
  if (!rows[0]) throw new HttpError(401, "Not signed in");
  return rows[0].user_id;
}

async function requirePassword(id: number, password: string, message: string) {
  const [rows] = await db.query<mysql.RowDataPacket[]>("SELECT password_hash FROM users WHERE id = ?", [id]);
  if (!(await checkPassword(password, rows[0].password_hash))) throw new HttpError(403, message);
}

function credentials(body: Record<string, unknown>) {
  const { username, password } = body;
  if (typeof username !== "string" || typeof password !== "string") throw new HttpError(400, "username and password are required");
  return { username: username.trim(), password };
}

async function handle(req: IncomingMessage, res: ServerResponse, ip: string): Promise<unknown> {
  const route = `${req.method} ${new URL(req.url ?? "/", "http://x").pathname}`;
  switch (route) {
    case "GET /health":
      await db.query("SELECT 1");
      return { ok: true };

    case "POST /register": {
      const { username, password } = credentials(await readJson(req));
      if (!USERNAME.test(username)) throw new HttpError(400, "The username must be 3–32 letters, digits, _ . or -");
      if (password.length < PASSWORD_MIN) throw new HttpError(400, `The password must be at least ${PASSWORD_MIN} characters long`);
      try {
        const [r] = await db.query<mysql.ResultSetHeader>("INSERT INTO users (username, password_hash) VALUES (?, ?)", [username, await hashPassword(password)]);
        res.statusCode = 201;
        return { token: await newSession(r.insertId), user: await getUser(r.insertId) };
      } catch (e) {
        if ((e as { code?: string }).code === "ER_DUP_ENTRY") throw new HttpError(409, "This username is already taken");
        throw e;
      }
    }

    case "POST /login": {
      if (tooManyFailures(ip)) throw new HttpError(429, "Too many failed sign-ins, try again later");
      const { username, password } = credentials(await readJson(req));
      const [rows] = await db.query<mysql.RowDataPacket[]>("SELECT id, password_hash FROM users WHERE username = ?", [username]);
      // Unknown name and wrong password get the same answer, as in the app.
      if (!rows[0] || !(await checkPassword(password, rows[0].password_hash))) {
        failures.get(ip)!.push(Date.now());
        throw new HttpError(401, "Wrong username or password");
      }
      return { token: await newSession(rows[0].id), user: await getUser(rows[0].id) };
    }

    case "POST /logout": {
      const token = bearer(req);
      if (token) await db.query("DELETE FROM sessions WHERE token_hash = ?", [sha256(token)]);
      return { ok: true };
    }

    case "GET /me":
      return getUser(await signedInUser(req));

    // A remembered sign-in: counts as a login without the password.
    case "POST /resume": {
      const id = await signedInUser(req);
      await db.query("UPDATE users SET last_login_at = NOW(), login_count = login_count + 1 WHERE id = ?", [id]);
      return getUser(id);
    }

    case "POST /me/password": {
      const id = await signedInUser(req);
      const { current, next } = await readJson(req);
      if (typeof current !== "string" || typeof next !== "string") throw new HttpError(400, "current and next are required");
      await requirePassword(id, current, "The current password is wrong");
      if (next.length < PASSWORD_MIN) throw new HttpError(400, `The password must be at least ${PASSWORD_MIN} characters long`);
      await db.query("UPDATE users SET password_hash = ? WHERE id = ?", [await hashPassword(next), id]);
      // Signed out everywhere, this app too: the next sign-in needs the new password.
      await db.query("DELETE FROM sessions WHERE user_id = ?", [id]);
      return { ok: true };
    }

    case "DELETE /me": {
      const id = await signedInUser(req);
      const { password } = await readJson(req);
      await requirePassword(id, typeof password === "string" ? password : "", "The password is wrong");
      await db.query("DELETE FROM users WHERE id = ?", [id]);
      return { ok: true };
    }

    case "PATCH /me": {
      const id = await signedInUser(req);
      const body = await readJson(req);
      const sets: string[] = [];
      const values: unknown[] = [];
      for (const [field, max] of Object.entries(PROFILE_FIELDS)) {
        if (!(field in body)) continue;
        const v = body[field];
        if (v !== null && (typeof v !== "string" || v.length > max)) throw new HttpError(400, `${field}: text of at most ${max} characters, or null`);
        if (field === "color" && v !== null && !/^#[0-9a-f]{6}$/i.test(v as string)) throw new HttpError(400, "color: #rrggbb");
        sets.push(`${field} = ?`);
        values.push(v);
      }
      if (sets.length) await db.query(`UPDATE users SET ${sets.join(", ")} WHERE id = ?`, [...values, id]);
      return getUser(id);
    }

    // A key belongs to one account: the first that activates it.
    case "POST /license": {
      const id = await signedInUser(req);
      const { key } = await readJson(req);
      // LICENSE_PUBLIC_KEY in the environment: only for testing with a throwaway key pair.
      const info = typeof key === "string" ? verifyLicense(key, process.env.LICENSE_PUBLIC_KEY || undefined) : null;
      if (!info) throw new HttpError(400, "This license key is not valid");
      const [rows] = await db.query<mysql.RowDataPacket[]>("SELECT user_id, revoked FROM licenses WHERE id = ?", [info.id]);
      if (rows[0]?.revoked) throw new HttpError(403, "This license key has been revoked");
      if (rows[0]?.user_id && rows[0].user_id !== id) throw new HttpError(409, "This license key is already used by another account");
      await db.query(
        `INSERT INTO licenses (id, license_key, plan, sold_to, issued, expires, user_id) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE user_id = VALUES(user_id)`,
        [info.id, (key as string).replace(/\s+/g, ""), info.plan, info.name, info.issued, info.expires, id],
      );
      return getUser(id);
    }

    // Frees the account's keys, so they can be activated on another account.
    case "DELETE /license": {
      const id = await signedInUser(req);
      await db.query("UPDATE licenses SET user_id = NULL WHERE user_id = ?", [id]);
      return getUser(id);
    }

    default:
      throw new HttpError(404, "Not found");
  }
}

createServer(async (req, res) => {
  res.setHeader("Content-Type", "application/json");
  // The app's window is its own origin (tauri.localhost); tokens travel in a header, not cookies, so any origin is safe.
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE");
  if (req.method === "OPTIONS") return void res.end();
  try {
    // Behind Tailscale Funnel every request comes from the proxy; the caller is the last X-Forwarded-For entry (the one
    // the proxy added; earlier ones the caller could have made up). The port is open to this PC only, so the header is ours.
    const forwarded = String(req.headers["x-forwarded-for"] ?? "").split(",").at(-1)?.trim();
    const result = await handle(req, res, forwarded || req.socket.remoteAddress || "");
    res.end(JSON.stringify(result));
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    if (status === 500) console.error(e);
    res.statusCode = status;
    res.end(JSON.stringify({ error: status === 500 ? "Server error" : (e as Error).message }));
  }
}).listen(8787, () => console.log("SystemCore API on :8787"));
