// Self-check for the PC layout rules (run by `npm run test:ui`): valid layouts, and every case size, style and
// fan size keeps every fan inside the case without touching another fan, the board or the graphics card.
import assert from "node:assert/strict";
import { CASE_SIZES, CASE_STYLES, changeLayout, DEFAULT_LAYOUT, fanBox, fanSlots, geometry, maxFans, MOUNTS, mountsOf, normalizeLayout, type Mount } from "./layout.ts";

assert.deepEqual(normalizeLayout(undefined), DEFAULT_LAYOUT, "nothing stored: the old scene");
const old = normalizeLayout({ cooler: "aio", radiator: "front", radiatorFans: 3, towerFans: 1, fans: { front: 0, top: 2, rear: 1, bottom: 0 } });
assert.deepEqual(old, DEFAULT_LAYOUT, "a layout saved before sizes and styles existed loads as before");
assert.deepEqual(normalizeLayout({ cooler: "x", fans: { top: 99, rear: -3, front: "a", side: 3 } }).fans, { front: 0, top: 3, rear: 0, bottom: 0, side: 0 }, "garbage is clamped; no side mount in a classic case");

const rear = changeLayout(DEFAULT_LAYOUT, { radiator: "rear" });
assert.equal(rear.radiatorFans, 1, "the rear only takes a 120 mm radiator");
assert.equal(rear.fans.rear, 0, "the radiator takes the rear fan's place");

const air = changeLayout(DEFAULT_LAYOUT, { cooler: "air", fans: { front: 3 } as never });
assert.equal(air.fans.front, 3, "front fans are free again without a radiator there");
assert.equal(changeLayout(air, { cooler: "aio" }).fans.front, 0, "back to liquid: the radiator takes the front again");

const pano = changeLayout(DEFAULT_LAYOUT, { case: "panoramic" });
assert.equal(pano.radiator, "top", "no front radiator behind corner glass: first allowed mount");
assert.equal(changeLayout(pano, { fans: { side: 3 } as never }).fans.side, 3);

const big = changeLayout(changeLayout(DEFAULT_LAYOUT, { radiator: "top" }), { fanSize: 140, fans: { bottom: 3 } as never });
assert.equal(big.radiatorFans, 2, "a 420 mm radiator does not fit on top");
assert.equal(big.fans.bottom, 2, "only two 140 mm fans on the shroud");

const itx = changeLayout(DEFAULT_LAYOUT, { size: "itx", fans: { bottom: 2, top: 3 } as never });
assert.equal(itx.radiatorFans, 2, "a small case takes a 240 mm radiator in front at most");
assert.deepEqual([itx.fans.bottom, itx.fans.top], [0, 2], "no bottom fans, two on top");
assert.ok(!mountsOf(itx, "fans").includes("bottom"), "the editor does not offer the bottom of an ITX case");
assert.equal(changeLayout(DEFAULT_LAYOUT, { size: "full", fans: { front: 4 } as never, cooler: "air" }).fans.front, 4, "a full tower takes four front fans");

// ---- every combination fits ----
type Box = { c: [number, number, number]; half: [number, number, number]; what: string };
const overlap = (a: Box, b: Box) => a.c.every((v, i) => Math.abs(v - b.c[i]) < a.half[i] + b.half[i] - 0.05);
for (const size of CASE_SIZES) {
  const g = geometry({ size });
  assert.ok(g.board.bottom > (g.shroud || 0.6), `${size}: the board clears the shroud/floor`);
  assert.ok(g.gpuY - 2.5 > (g.shroud || 0.6), `${size}: the graphics card clears the shroud/floor`);
  for (const style of CASE_STYLES) {
    for (const fanSize of [120, 140] as const) {
      const tag = `${size} ${style} ${fanSize}`;
      const fans: Box[] = mountsOf({ size, case: style, fanSize }, "fans").flatMap((m: Mount) =>
        fanSlots(m, 9, fanSize, style, size).map((p, i) => ({ ...fanBox(m, p, fanSize), what: `${m} fan ${i + 1}` })),
      );
      const parts: Box[] = [
        { c: [3.3, g.gpuY, g.z(-7)], half: [6, 2.5, g.gpuLen / 2], what: "graphics card" },
        { c: [9.6, (g.board.top + g.board.bottom) / 2, (g.board.rear + g.board.front) / 2], half: [0.15, g.board.h / 2, g.board.d / 2], what: "motherboard" },
      ];
      for (const f of fans) {
        f.c.forEach((v, i) => {
          const [lo, hi] = [[-10.5, 10.5], [0, g.h], [-g.d / 2, g.d / 2]][i];
          assert.ok(v - f.half[i] > lo - 0.01 && v + f.half[i] < hi + 0.01, `${tag}: ${f.what} sticks out of the case`);
        });
        for (const o of [...fans, ...parts]) if (o !== f) assert.ok(!overlap(f, o), `${tag}: ${f.what} runs into the ${o.what}`);
      }
    }
  }
}
for (const m of MOUNTS) assert.equal(fanSlots(m, 9, 120, "panoramic", "mid").length, maxFans(m, 120, "mid"), `a slot for every allowed ${m} fan`);
assert.deepEqual(fanSlots("front", 1), [[0, 39.1, 20.4]], "mid tower: the first fan goes to the top of the front, as before");
console.log("pc layout: ok");
