// node src/features/fans/thermal.check.ts
import assert from "node:assert/strict";
import { tempColor, trend } from "./thermal.ts";

assert.equal(tempColor(10), "#2b7bff", "cold end clamps");
assert.equal(tempColor(25), "#2b7bff");
assert.equal(tempColor(85), "#ff3b30");
assert.equal(tempColor(120), "#ff3b30", "hot end clamps");
assert.equal(tempColor(60), "#96d14b", "halfway between green and yellow");

assert.equal(trend([], 60_000), null);
assert.equal(trend([{ at: 0, t: 50 }], 60_000), null);
// Oldest sample at least a minute old is the base.
assert.equal(trend([{ at: 0, t: 60 }, { at: 30_000, t: 58 }, { at: 70_000, t: 52 }], 60_000), -8);
// Not a minute of history yet: the oldest there is.
assert.equal(trend([{ at: 0, t: 40 }, { at: 10_000, t: 43 }], 60_000), 3);

console.log("cooling map: ok");
