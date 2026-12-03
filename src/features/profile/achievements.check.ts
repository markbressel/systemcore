// node src/features/profile/achievements.check.ts
import assert from "node:assert/strict";
import { achievements, unlocked } from "./achievements.ts";

const now = Date.parse("2027-01-31");
const base = { createdAt: Date.parse("2027-01-01"), loginCount: 0, hasPicture: false, hasBio: false, benchmarks: 0, sessionLengths: [], pro: false, now };
const byId = (input: typeof base) => Object.fromEntries(achievements(input).map((a) => [a.id, a]));

// A brand-new account has only the welcome badge.
const fresh = byId(base);
assert.deepEqual(achievements(base).filter(unlocked).map((a) => a.id), ["welcome", "month"]); // 30 days since Jan 1
assert.equal(fresh.regular.progress, 0);

// Progress never goes past the goal.
const busy = byId({ ...base, loginCount: 250, benchmarks: 2, sessionLengths: [3_600_000, 5 * 3_600_000], hasPicture: true, pro: true });
assert.equal(busy.veteran.progress, 100);
assert.ok(unlocked(busy.veteran) && unlocked(busy.bench) && !unlocked(busy.bench5));
assert.equal(busy.bench5.progress, 2);
assert.ok(unlocked(busy.marathon) && unlocked(busy.gamer) && unlocked(busy.supporter));
assert.equal(busy.style.progress, 1);
assert.ok(!unlocked(busy.style));

// No creation date (older accounts): no day count.
assert.equal(byId({ ...base, createdAt: undefined }).month.progress, 0);
// 90 minutes of play is half way to the marathon.
assert.equal(byId({ ...base, sessionLengths: [90 * 60_000] }).marathon.progress, 1.5);

console.log("achievements ok");
