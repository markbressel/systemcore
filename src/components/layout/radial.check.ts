// node src/components/layout/radial.check.ts
import assert from "node:assert/strict";
import { polar, slice, spread, VIEW_H } from "./radial.ts";

const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≈ ${b}`);

// The core is on the left edge, halfway down; -90° is straight up, 0° straight right.
close(polar(100, -90)[0], 0);
close(polar(100, -90)[1], VIEW_H / 2 - 100);
close(polar(100, 0)[0], 100);
close(polar(100, 0)[1], VIEW_H / 2);

// Slices fill the half circle in order, with gaps, symmetric around 0°.
const four = spread(4);
assert.equal(four.length, 4);
close(four[0][0], -89.25);
close(four[3][1], 89.25);
close(four[1][1] + four[2][0], 0);
for (const [a0, a1, mid] of four) {
  assert.ok(a0 < mid && mid < a1);
}

// A slice path starts on the outer arc and closes.
const cy = VIEW_H / 2;
assert.ok(slice(30, 100, -45, 45).startsWith(`M70.71 ${(cy - 70.71).toFixed(2)} A100 100 0 0 1 70.71 ${(cy + 70.71).toFixed(2)}`));
assert.ok(slice(30, 100, -45, 45).endsWith("Z"));

console.log("radial menu: ok");
