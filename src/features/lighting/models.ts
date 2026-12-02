// The two lighting scenes, built from the shared Kit (1 unit ≈ 1 cm).
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { DEFAULT_LAYOUT, fanSlots, geometry, mountsOf, type Mount, type PcLayout } from "./layout";
import type { Kit, View } from "./stage";

/** Part id → device kinds (as reported by the backend) that drive it. */
export const PC_PARTS: Record<string, string[]> = {
  motherboard: ["motherboard"],
  cooler: ["cooler"],
  ram: ["ram"],
  gpu: ["gpu"],
  fans: ["case", "fan"],
  strip: ["strip"],
};
export const PERIPHERAL_PARTS: Record<string, string[]> = {
  keyboard: ["keyboard"],
  mouse: ["mouse"],
  headset: ["headset"],
  mousepad: ["mousepad"],
};
export const PART_LABELS: Record<string, string> = {
  motherboard: "Motherboard",
  cooler: "CPU cooler",
  ram: "Memory",
  gpu: "Graphics card",
  fans: "Case fans",
  strip: "LED strip",
  keyboard: "Keyboard",
  mouse: "Mouse",
  headset: "Headset",
  mousepad: "Mouse pad",
};

type Vec3 = [number, number, number];

/** Turns a fan (built facing +z) to face out of / into its mount. */
function orient(f: THREE.Object3D, mount: Mount) {
  if (mount === "top" || mount === "bottom") f.rotation.x = -Math.PI / 2;
  if (mount === "rear") f.rotation.y = Math.PI;
  if (mount === "side") f.rotation.y = -Math.PI / 2;
}

/** Perforated front panel of an airflow case: the alpha map leaves round holes, so lit fans shine through. */
function meshPanel(h: number): THREE.Material {
  const c = document.createElement("canvas");
  c.width = c.height = 32;
  const g = c.getContext("2d")!;
  g.fillStyle = "#fff";
  g.fillRect(0, 0, 32, 32);
  g.fillStyle = "#333";
  for (const [x, y] of [[8, 8], [24, 24], [24, 8], [8, 24]]) {
    g.beginPath();
    g.arc(x, y, 5.5, 0, Math.PI * 2);
    g.fill();
  }
  const alpha = new THREE.CanvasTexture(c);
  alpha.wrapS = alpha.wrapT = THREE.RepeatWrapping;
  alpha.repeat.set(22, h);
  return new THREE.MeshStandardMaterial({ color: "#16191e", metalness: 0.5, roughness: 0.6, alphaMap: alpha, transparent: true, side: THREE.DoubleSide, depthWrite: false });
}

/** The user's PC: case size and style, cooler, fans, graphics card mount, memory and strip (see layout.ts). */
export function buildPc(k: Kit, layout: PcLayout = DEFAULT_LAYOUT): View {
  const { m } = k;
  const style = layout.case;
  const g = geometry(layout);
  const { h: H, d: D, y, z } = g;
  const cm = layout.fanSize / 10;
  const slots = (mount: Mount, n: number) => fanSlots(mount, n, layout.fanSize, style, layout.size);
  const shroud = style !== "panoramic" && g.shroud > 0;

  // ---- case shell ----
  // Right side (motherboard tray), bottom and back are always there.
  k.box([0.6, H, D], [10.2, H / 2, 0], m.chassis);
  k.box([21, 0.6, D], [0, 0.3, 0], m.chassis);
  k.box([21, H, 0.6], [0, H / 2, -D / 2 + 0.3], m.chassis);
  for (const [x, fz] of [[-7, 1], [7, 1], [-7, -1], [7, -1]]) k.box([3, 1, 4], [x, -0.5, fz * (D / 2 - 4.5)], m.rubber);
  let side: THREE.Mesh | null = null;
  if (style === "open") {
    // Open frame: posts and top rails only.
    for (const pz of [D / 2 - 0.4, -D / 2 + 0.4]) k.box([0.8, H, 0.8], [-10.1, H / 2, pz], m.chassis);
    k.box([0.8, H, 0.8], [10.1, H / 2, D / 2 - 0.4], m.chassis);
    for (const pz of [D / 2 - 0.4, -D / 2 + 0.4]) k.box([20.4, 0.8, 0.8], [-0.2, H - 0.4, pz], m.chassis);
    for (const px of [-10.1, 10.1]) k.box([0.8, 0.8, D - 1], [px, H - 0.4, 0], m.chassis);
  } else {
    k.box([21, 0.6, D], [0, H - 0.3, 0], m.chassis);
    // The glass side is the removable panel (own material so it can fade out).
    side = k.box([0.4, H - 1, D - 1], [-10.3, H / 2, 0], m.glass.clone(), undefined, 0);
    k.box([21, H - 1, 0.4], [0, H / 2, D / 2 - 0.2], style === "airflow" ? meshPanel(H) : m.glass, undefined, 0);
    // Panoramic: corner glass meets without a front pillar.
    for (const pz of style === "panoramic" ? [-D / 2 + 0.4] : [D / 2 - 0.4, -D / 2 + 0.4]) k.box([0.8, H, 0.8], [-10.1, H / 2, pz], m.chassis);
    for (const pz of [D / 2 - 0.4, -D / 2 + 0.4]) k.box([20.4, 0.8, 0.8], [-0.2, H - 0.4, pz], m.chassis);
  }
  // Work lamp inside the case so the parts read even with every LED off.
  const lamp = new THREE.PointLight(0xe6edf5, 260, 70, 2);
  lamp.position.set(-6, y(34), 4);
  k.scene.add(lamp);
  // PSU shroud (a panoramic case keeps the PSU behind the motherboard; small cases have none).
  const shroudLen = D - 9.1;
  if (shroud) k.box([19.8, g.shroud, shroudLen], [0, g.shroud / 2 + 0.6, -D / 2 + 0.6 + shroudLen / 2], m.chassis, undefined, 0.3);

  let stripAnchor: Vec3 | null = null;
  if (layout.strip) {
    const strip = k.part("strip");
    if (shroud) {
      k.glow(new THREE.BoxGeometry(0.25, 0.25, shroudLen - 1), [-9.75, g.shroud + 0.7, -D / 2 + 0.6 + shroudLen / 2], strip);
      stripAnchor = [-9.7, g.shroud + 0.8, 8];
    } else {
      k.glow(new THREE.BoxGeometry(0.25, 0.25, D - 3), [-9.75, 1, 0], strip);
      stripAnchor = [-9.7, 1.2, 4];
    }
    k.glow(new THREE.BoxGeometry(0.25, H - 12, 0.25), [-9.55, (H - 12) / 2 + 10, D / 2 - 0.9], strip);
  }

  // ---- motherboard: VRM and chipset follow the board's top-rear corner and its bottom-front ----
  const b = g.board;
  const mb = k.part("motherboard");
  k.box([0.3, b.h, b.d], [9.6, (b.top + b.bottom) / 2, (b.rear + b.front) / 2], m.pcb, mb, 0.1);
  k.box([2.5, Math.min(13, b.h - 4), 3.5], [8.2, b.top - 7.25, z(-19.5)], m.chassis, mb, 0.4);
  k.glow(new THREE.BoxGeometry(0.2, Math.min(12, b.h - 5), 0.2), [6.9, b.top - 7.25, z(-17.7)], mb);
  k.box([2, 3, Math.min(10, b.d - 8)], [8.4, b.top - 1.75, z(-11)], m.heatsink, mb, 0.3);
  k.box([1.2, 5, 5], [8.9, b.bottom + 4.25, b.front - 6.7], m.heatsink, mb, 0.3);
  k.glow(new THREE.BoxGeometry(0.15, 0.2, 5), [8.25, b.bottom + 6.85, b.front - 6.7], mb);
  for (const sy of [y(21.6), y(14)].filter((v) => v > b.bottom + 1)) k.box([0.8, 0.8, Math.min(9, b.d - 6)], [9.1, sy, z(-12)], m.rubber, mb, 0.1);

  // ---- CPU cooler ----
  const cooler = k.part("cooler");
  const cpu: Vec3 = [7.9, y(33), z(-10)];
  let coolerAnchor: Vec3;
  if (layout.cooler === "aio") {
    const pump = k.mesh(new THREE.CylinderGeometry(3.2, 3.2, 2.6, 48), cpu, m.plastic, cooler);
    pump.rotation.z = Math.PI / 2;
    for (const r of [3.1, 1.6]) {
      const ring = k.glow(new THREE.TorusGeometry(r, 0.14, 10, 64), [6.55, cpu[1], cpu[2]], cooler);
      ring.rotation.y = Math.PI / 2;
    }
    // Radiator with its fans on the chosen mount; the fans light with the cooler.
    const fans = slots(layout.radiator, layout.radiatorFans);
    const mid = (i: number) => fans.reduce((s, p) => s + p[i], 0) / fans.length;
    const len = (cm + 0.3) * fans.length + 0.1;
    const w = cm + 0.4;
    const [fx, fy, fz] = fans[0];
    const rad: Record<Mount, [Vec3, Vec3]> = {
      front: [[w, len, 2.8], [0, mid(1), fz - 2.8]],
      top: [[w, 2.8, len], [-1, fy - 2.7, mid(2)]],
      rear: [[w, w, 2.8], [-1, fy, fz + 2.8]],
      side: [[2.8, len, w], [fx - 2.8, mid(1), fz]],
      bottom: [[w, 2.8, len], [-1, fy + 2.7, mid(2)]],
    };
    const [size, at] = rad[layout.radiator];
    k.box(size, at, m.heatsink, cooler, 0.2);
    for (const p of fans) {
      const f = k.fan(cm, cooler);
      f.position.set(...p);
      orient(f, layout.radiator);
    }
    // Hoses from the pump to the radiator's near end (in front of the graphics card when going down).
    const end: Record<Mount, Vec3[]> = {
      front: [[2, y(40), z(-2)], [1, y(41), (z(-2) + at[2]) / 2], [3, y(40), at[2] - 1.1]],
      top: [[4, y(38.5), z(-7)], [2, at[1] - 1.4, mid(2)]],
      rear: [[4, y(35), z(-13)], [1, fy, at[2] + 1.5]],
      side: [[5, y(36), z(-2)], [at[0] - 1.5, mid(1), fz - 3]],
      bottom: [[5, y(30), z(0)], [4, g.gpuY, z(-7) + g.gpuLen / 2 + 2.5], [2, at[1] + 1.4, mid(2) + 3]],
    };
    for (const dy of [-1.2, 1.2]) {
      const pts = [[6.8, cpu[1] + 1 + dy, cpu[2] + 2], ...end[layout.radiator].map(([x, py, pz]) => [x, py + dy, pz])].map(([x, py, pz]) => new THREE.Vector3(x, py, pz));
      k.mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 48, 0.55, 12), [0, 0, 0], m.rubber, cooler);
    }
    coolerAnchor = [6.4, cpu[1], cpu[2]];
  } else {
    // Air tower: fin stack standing off the board, fans pushing front to back, lit top cap.
    for (let fz = -2.3; fz <= 2.3; fz += 0.46) k.box([14, 12, 0.18], [1.8, cpu[1], cpu[2] + fz], m.heatsink, cooler, 0);
    for (const x of [-2, 1.8, 5.6]) k.mesh(new THREE.CylinderGeometry(0.35, 0.35, 13, 12), [x, cpu[1], cpu[2]], m.heatsink, cooler).rotation.x = Math.PI / 2;
    k.glow(new RoundedBoxGeometry(13.6, 0.4, 4.6, 2, 0.15), [1.8, cpu[1] + 6.2, cpu[2]], cooler);
    for (const dz of [3.6, -3.6].slice(0, layout.towerFans)) k.fan(12, cooler).position.set(1.8, cpu[1], cpu[2] + dz);
    coolerAnchor = [-3.5, cpu[1] + 3.5, cpu[2] + 4.8];
  }

  // ---- memory ----
  const ram = k.part("ram");
  const ramLen = Math.min(14, b.h - 3);
  for (const [i, rz] of [-3.6, -2.6, -1.6, -0.6].entries()) {
    k.box([0.6, ramLen, 0.9], [9.2, g.ramY, z(rz)], m.rubber, ram, 0.05);
    if (layout.ramSticks === 4 || i % 2 === 1) {
      k.box([3.0, ramLen - 0.7, 0.7], [7.6, g.ramY, z(rz)], m.heatsink, ram, 0.15);
      k.glow(new RoundedBoxGeometry(0.6, ramLen - 1.2, 0.6, 2, 0.2), [5.9, g.ramY, z(rz)], ram);
    }
  }

  // ---- graphics card: built around its own center, then laid in the slot or stood up on a vertical mount ----
  const gpu = k.part("gpu");
  const card = new THREE.Group();
  gpu.add(card);
  const L = g.gpuLen;
  k.box([12, 5, L], [0, 0, 0], m.plastic, card, 0.6);
  k.box([12, 0.3, L - 1], [0, 2.65, 0], m.heatsink, card, 0.1);
  k.glow(new RoundedBoxGeometry(0.2, 0.9, L - 4, 2, 0.08), [-6.05, 0.8, 0], card);
  const gpuFans = L >= 26 ? [-L / 2 + 4, 0, L / 2 - 4] : [-L / 4, L / 4];
  for (const fz of gpuFans) {
    const f = k.fan(8.5, card);
    f.position.set(0, -2.7, fz);
    f.rotation.x = Math.PI / 2;
  }
  let gpuAnchor: Vec3;
  if (layout.gpuMount === "vertical") {
    // Fans toward the glass, backplate toward the board.
    card.position.set(-5.5, Math.max(g.gpuY + 0.5, 6.8 + (shroud ? g.shroud : 0)), z(-6));
    card.rotation.z = -Math.PI / 2;
    gpuAnchor = [-8.6, card.position.y + 3.5, z(-12)];
  } else {
    card.position.set(3.3, g.gpuY, z(-7));
    gpuAnchor = [-2.8, g.gpuY + 0.8, z(-13)];
  }

  // ---- case fans (no part at all when there are none, so no hotspot points at empty space) ----
  const placed = mountsOf(layout, "fans").flatMap((mount) => slots(mount, layout.fans[mount]).map((p) => ({ mount, p })));
  let fansAnchor: Vec3 | null = null;
  if (placed.length) {
    const fans = k.part("fans");
    for (const { mount, p } of placed) {
      const f = k.fan(cm, fans);
      f.position.set(...p);
      orient(f, mount);
    }
    const [x, py, pz] = placed[0].p;
    fansAnchor = [x - 3, py + 2, pz + (placed[0].mount === "front" ? 0.6 : 0)];
  }

  // Camera distances scale with the case, so a full tower and an ITX box both fill the view.
  const s = Math.max(H, D) / 46;
  return {
    camera: [-78 * s, H / 2 + 17 * s, 60 * s],
    target: [0, H / 2, 0],
    minDistance: 45 * s,
    maxDistance: 180 * s,
    // Panel slides off to the back-left; lifted parts float in front of the open side.
    // Hotspots on the visible face of each part, spread so labels do not overlap.
    anchors: {
      motherboard: [8.5, b.bottom + 4.75, z(-17)],
      cooler: coolerAnchor,
      ram: [5.8, g.ramY + ramLen / 2 + 0.5, z(-1.6)],
      gpu: gpuAnchor,
      ...(fansAnchor ? { fans: fansAnchor } : {}),
      ...(stripAnchor ? { strip: stripAnchor } : {}),
    },
    lift: { ...(side ? { panel: { mesh: side, off: [-30 * s, H / 2, -38 * s] } } : {}), showcase: [-34 * s, H / 2 + 3, 8], look: [-1, 0.35, 0.45], restCamera: [-92 * s, H / 2 + 17 * s, 30 * s] },
  };
}

/** Desk: TKL keyboard, gaming mouse, headset on a stand, RGB mouse pad. */
export function buildPeripherals(k: Kit): View {
  const { m } = k;

  const pad = k.part("mousepad");
  k.box([80, 0.4, 32], [0, 0.2, 0], m.rubber, pad, 0.15);
  for (const z of [-16.1, 16.1]) k.glow(new THREE.BoxGeometry(80.4, 0.3, 0.3), [0, 0.25, z], pad);
  for (const x of [-40.1, 40.1]) k.glow(new THREE.BoxGeometry(0.3, 0.3, 32.4), [x, 0.25, 0], pad);

  const kb = k.part("keyboard");
  kb.position.set(-14, 0.4, 1);
  kb.rotation.x = 0.06;
  k.box([36.5, 2.2, 13.4], [0, 1.1, 0], m.chassis, kb, 0.8);
  k.glow(new THREE.BoxGeometry(35.6, 0.2, 12.6), [0, 2.25, 0], kb);
  // TKL layout in key units: [x, row, width]. Rows: 0 = F row, 1..5 = main rows.
  const keys: [number, number, number][] = [];
  const row = (r: number, widths: number[], start = 0) => widths.reduce((x, w) => (w > 0 && keys.push([x, r, w]), x + Math.abs(w)), start);
  row(0, [1, -1, 1, 1, 1, 1, -0.5, 1, 1, 1, 1, -0.5, 1, 1, 1, 1]);
  row(1, [...Array(13).fill(1), 2]);
  row(2, [1.5, ...Array(12).fill(1), 1.5]);
  row(3, [1.75, ...Array(11).fill(1), 2.25]);
  row(4, [2.25, ...Array(10).fill(1), 2.75]);
  row(5, [1.25, 1.25, 1.25, 6.25, 1.25, 1.25, 1.25, 1.25]);
  for (const r of [0, 1, 2]) row(r, [1, 1, 1], 15.25);
  row(4, [1], 16.25);
  row(5, [1, 1, 1], 15.25);
  const u = 1.905;
  const caps = new THREE.InstancedMesh(new RoundedBoxGeometry(1, 0.9, 1, 2, 0.12), m.keycap, keys.length);
  const t = new THREE.Matrix4();
  keys.forEach(([x, r, w], i) => {
    const z = r === 0 ? -5.6 : -5.6 + 0.4 * u + r * u;
    t.compose(new THREE.Vector3(-17.4 + (x + w / 2) * u, 2.75, z), new THREE.Quaternion(), new THREE.Vector3(w * u - 0.28, 1, u - 0.28));
    caps.setMatrixAt(i, t);
  });
  kb.add(caps);

  const mouse = k.part("mouse");
  mouse.position.set(17, 0.4, 3);
  mouse.rotation.y = -0.12;
  k.box([6.2, 0.6, 12.6], [0, 0.3, 0], m.rubber, mouse, 0.28);
  const shell = k.mesh(new THREE.SphereGeometry(1, 48, 24, 0, Math.PI * 2, 0, Math.PI / 2), [0, 0.5, 0.4], m.plastic, mouse);
  shell.scale.set(3.1, 3.4, 6.3);
  const wheel = k.mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.6, 24), [0, 3.35, -3], m.chrome, mouse);
  wheel.rotation.z = Math.PI / 2;
  k.box([0.08, 0.6, 4], [0, 3.4, -3.6], m.rubber, mouse, 0);
  const logo = k.glow(new THREE.CylinderGeometry(0.6, 0.6, 0.06, 32), [0, 3.88, 1.6], mouse);
  logo.rotation.x = 0.12;
  for (let i = 0; i < 3; i++) k.glow(new RoundedBoxGeometry(0.2, 0.14, 0.45, 1, 0.05), [-1.75, 2.85, -2.4 + i * 0.6], mouse);
  const cable = new THREE.CatmullRomCurve3([new THREE.Vector3(0, 1, -6.2), new THREE.Vector3(0, 1.5, -10), new THREE.Vector3(-3, 0.6, -16), new THREE.Vector3(-4, 0.5, -26)]);
  k.mesh(new THREE.TubeGeometry(cable, 40, 0.2, 8), [0, 0, 0], m.rubber, mouse);

  // Headset on its stand (the stand itself is not a lit part).
  k.mesh(new THREE.CylinderGeometry(5, 5.4, 0.8, 48), [33, 0.4, -6], m.chassis);
  k.mesh(new THREE.CylinderGeometry(0.6, 0.6, 22, 24), [33, 11.5, -6], m.heatsink);
  k.box([2.4, 1.2, 4], [33, 22.6, -6], m.chassis, undefined, 0.5);
  const hs = k.part("headset");
  hs.position.set(33, 15, -6);
  const band = k.mesh(new THREE.TorusGeometry(8.4, 0.9, 16, 64, Math.PI), [0, 0, 0], m.plastic, hs);
  band.scale.set(1, 1, 1.5);
  for (const s of [-1, 1]) {
    k.mesh(new THREE.BoxGeometry(0.8, 4, 1.4), [s * 8.4, -1.5, 0], m.heatsink, hs);
    const cup = k.mesh(new THREE.CylinderGeometry(4.2, 4.2, 3, 48), [s * 8.7, -5.8, 0], m.plastic, hs);
    cup.rotation.z = Math.PI / 2;
    const cushion = k.mesh(new THREE.TorusGeometry(3.4, 1, 16, 48), [s * 6.9, -5.8, 0], m.rubber, hs);
    cushion.rotation.y = Math.PI / 2;
    const ring = k.glow(new THREE.TorusGeometry(3, 0.2, 10, 64), [s * 10.25, -5.8, 0], hs);
    ring.rotation.y = Math.PI / 2;
  }

  return {
    camera: [-10, 48, 72],
    target: [6, 4, 0],
    minDistance: 30,
    maxDistance: 170,
    // Picked-up devices float above the front of the desk, facing the viewer.
    anchors: { keyboard: [-14, 4, -2], mouse: [17, 5, 3], headset: [33, 24.5, -6], mousepad: [-34, 0.6, 14] },
    lift: { showcase: [4, 16, 26], look: [0, 0.5, 1], restCamera: [-10, 48, 72] },
  };
}
