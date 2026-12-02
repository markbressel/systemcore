// Self-check for the Games page modes (run by `npm run test:ui`).
import assert from "node:assert/strict";
import { modeOf, pickExe, withMode } from "./modes.ts";

const standard = { gpu: 0, priority: "normal", fsoDisabled: false, powerPlan: false } as const;
assert.equal(modeOf(standard), "standard");
const max = withMode(standard, "maximum");
assert.deepEqual(max, { gpu: 2, priority: "high", fsoDisabled: false, powerPlan: true });
assert.equal(modeOf(max), "maximum");
assert.equal(modeOf({ ...max, powerPlan: false }), "custom", "changed one by one");
assert.equal(withMode({ ...standard, fsoDisabled: true }, "performance").fsoDisabled, true, "modes leave fullscreen optimizations alone");

const exes = [String.raw`C:\G\Bin\Game-Win64-Shipping.exe`, String.raw`C:\G\Game.exe`];
assert.equal(pickExe(exes, undefined, []), exes[0], "scanner's guess");
assert.equal(pickExe(exes, undefined, ["GAME.EXE"]), exes[1], "the one seen running");
assert.equal(pickExe(exes, exes[0], ["game.exe"]), exes[0], "the user's choice wins");
assert.equal(pickExe(exes, String.raw`C:\gone.exe`, []), exes[0], "a stale choice is ignored");
assert.equal(pickExe([], undefined, []), null);
console.log("game modes: ok");
