// node src/features/fans/curve.check.ts
import assert from "node:assert/strict";
import { defaultCurve, movePoint, speedAt } from "./curve.ts";

const limits = { minTemp: 20, maxTemp: 100, minPercent: 30, maxPercent: 100 };
const c = defaultCurve(limits);
assert.deepEqual(c.map((p) => p.temp), [30, 50, 65, 75, 85]);
assert.equal(c[0].percent, 30);

// A squeezed temperature range still gives rising temperatures.
const tight = defaultCurve({ minTemp: 25, maxTemp: 40, minPercent: 15, maxPercent: 100 });
for (let i = 1; i < tight.length; i++) assert.ok(tight[i].temp > tight[i - 1].temp);

// Dragging stays between the neighbours.
const moved = movePoint(c, 2, 10, 5, limits);
assert.deepEqual(moved[2], { temp: 51, percent: 40 });
const up = movePoint(c, 2, 99, 99, limits);
assert.deepEqual(up[2], { temp: 74, percent: 75 });
assert.deepEqual(movePoint(c, 4, 200, 200, limits)[4], { temp: 100, percent: 100 });

// Interpolation matches the backend's.
assert.equal(speedAt(c, 10), 30);
assert.equal(speedAt(c, 40), 35);
assert.equal(speedAt(c, 95), 100);

console.log("fan curves: ok");
