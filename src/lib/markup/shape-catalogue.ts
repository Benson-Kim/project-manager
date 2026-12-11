/**
 * The shape gallery (ADR-0087): every shape a note picture can be marked up with, drawn as an
 * SVG path in a 100 × 100 box. The same path draws the gallery's icon (scaled into its button) and
 * the mark on the picture (stretched to the box the mark was dragged out to), so what is picked is
 * what is drawn. `detail` holds lines drawn over the shape but never filled (a cylinder's rim, a
 * cube's edges, a smiley's face).
 *
 * Kept free of React and the DOM, so it is tested on its own.
 */

export interface ShapeDef {
  d: string;
  detail?: string;
  /** An open outline (a bracket, an arc): stroked, never filled. */
  open?: boolean;
  /** Holes stay holes when filled (a frame, a ring). */
  evenOdd?: boolean;
}

const r = (n: number) => Math.round(n * 100) / 100;

/** A closed polygon from points. */
function poly(points: readonly (readonly [number, number])[]): string {
  return `M${points.map(([x, y]) => `${r(x)} ${r(y)}`).join("L")}Z`;
}

/** Stretches points so they fill the 100 × 100 box, as a shape fills the box it is drawn in. */
function fit(points: readonly (readonly [number, number])[]): [number, number][] {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  return points.map(([x, y]) => [((x - x0) / (x1 - x0)) * 100, ((y - y0) / (y1 - y0)) * 100]);
}

/** A regular polygon with `n` sides, a point (or a flat side for even counts) at the top. */
export function regular(n: number): string {
  const start = n % 2 === 0 ? -Math.PI / 2 + Math.PI / n : -Math.PI / 2;
  const points = Array.from({ length: n }, (_, i) => {
    const a = start + (i * 2 * Math.PI) / n;
    return [Math.cos(a), Math.sin(a)] as const;
  });
  return poly(fit(points));
}

/** A star with `n` points; `inner` is the inner radius as a share of the outer one. */
export function star(n: number, inner: number): string {
  const points = Array.from({ length: n * 2 }, (_, i) => {
    const a = -Math.PI / 2 + (i * Math.PI) / n;
    const radius = i % 2 === 0 ? 1 : inner;
    return [Math.cos(a) * radius, Math.sin(a) * radius] as const;
  });
  return poly(fit(points));
}

/** A star with uneven points, like a burst: radii repeat around it. */
function burst(radii: readonly number[], turn = 0): string {
  const n = radii.length;
  const points = radii.map((radius, i) => {
    const a = -Math.PI / 2 + turn + (i * 2 * Math.PI) / n;
    return [Math.cos(a) * radius, Math.sin(a) * radius] as const;
  });
  return poly(fit(points));
}

/** A circle as a path (two arcs). */
function circle(cx: number, cy: number, radius: number): string {
  return `M${cx - radius} ${cy}A${radius} ${radius} 0 1 1 ${cx + radius} ${cy}A${radius} ${radius} 0 1 1 ${cx - radius} ${cy}Z`;
}

/** A rounded rectangle from (x, y), size (w, h), corner radius `k`. */
function roundRect(x: number, y: number, w: number, h: number, k: number): string {
  return (
    `M${x + k} ${y}H${x + w - k}A${k} ${k} 0 0 1 ${x + w} ${y + k}V${y + h - k}` +
    `A${k} ${k} 0 0 1 ${x + w - k} ${y + h}H${x + k}A${k} ${k} 0 0 1 ${x} ${y + h - k}` +
    `V${y + k}A${k} ${k} 0 0 1 ${x + k} ${y}Z`
  );
}

/**
 * A cloud: round billows around an ellipse, each the arc of a circle through two neighbouring
 * points, then stretched so its widest billows touch the edges of the box from y0 to y1.
 */
function cloud(y0 = 0, y1 = 100): string {
  const sizes = [1.1, 0.8, 1.2, 0.9, 1, 1.25, 0.85, 1.05, 0.95];
  const total = sizes.reduce((a, b) => a + b, 0);
  let angle = Math.PI * 0.62;
  const points = sizes.map((size) => {
    const point = [Math.cos(angle) * 40, Math.sin(angle) * 30] as const;
    angle += (size / total) * Math.PI * 2;
    return point;
  });
  const lobes = points.map((a, i) => {
    const b = points[(i + 1) % points.length]!;
    const half = Math.hypot(b[0] - a[0], b[1] - a[1]) / 2;
    const radius = half * 1.08;
    const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    // Outward: away from the ellipse's middle; the circle's centre sits that far back inside.
    const length = Math.hypot(mid[0]!, mid[1]!) || 1;
    const out = [mid[0]! / length, mid[1]! / length];
    const back = Math.sqrt(Math.max(0, radius * radius - half * half));
    const centre = [mid[0]! - out[0]! * back, mid[1]! - out[1]! * back];
    return { b, radius, reach: [centre[0]! + out[0]! * radius, centre[1]! + out[1]! * radius] };
  });
  const xs = lobes.map((l) => l.reach[0]!);
  const ys = lobes.map((l) => l.reach[1]!);
  const [minX, maxX, minY, maxY] = [
    Math.min(...xs),
    Math.max(...xs),
    Math.min(...ys),
    Math.max(...ys),
  ];
  const sx = 100 / (maxX - minX);
  const sy = (y1 - y0) / (maxY - minY);
  const px = (x: number) => r((x - minX) * sx);
  const py = (y: number) => r(y0 + (y - minY) * sy);
  const start = points[0]!;
  return (
    `M${px(start[0])} ${py(start[1])}` +
    lobes
      .map((l) => `A${r(l.radius * sx)} ${r(l.radius * sy)} 0 0 1 ${px(l.b[0])} ${py(l.b[1])}`)
      .join("") +
    "Z"
  );
}

/** A sun: a disc and eight pointed rays. */
function sun(): string {
  const rays = Array.from({ length: 8 }, (_, i) => {
    const a = (i * Math.PI) / 4;
    const tip = [50 + Math.cos(a) * 50, 50 + Math.sin(a) * 50] as const;
    const left = [50 + Math.cos(a - 0.22) * 32, 50 + Math.sin(a - 0.22) * 32] as const;
    const right = [50 + Math.cos(a + 0.22) * 32, 50 + Math.sin(a + 0.22) * 32] as const;
    return poly([left, tip, right]);
  });
  return `${circle(50, 50, 24)}${rays.join("")}`;
}

const RECT = "M0 0H100V100H0Z";
const OVAL = circle(50, 50, 50);
const TRIANGLE = "M50 0L100 100H0Z";
const DIAMOND = "M50 0L100 50L50 100L0 50Z";
const PARALLELOGRAM = "M25 0H100L75 100H0Z";
const CAN = "M0 12A50 12 0 0 1 100 12V88A50 12 0 0 1 0 88Z";

export const SHAPES = {
  // ── Basic ──
  rect: { d: RECT },
  "rounded-rect": { d: roundRect(0, 0, 100, 100, 16) },
  "snip-1": { d: "M0 0H80L100 20V100H0Z" },
  "snip-2-same": { d: "M20 0H80L100 20V100H0V20Z" },
  "snip-2-diag": { d: "M0 0H80L100 20V100H20L0 80Z" },
  "snip-round": { d: "M16 0H80L100 20V100H0V16A16 16 0 0 1 16 0Z" },
  "round-1": { d: "M0 0H84A16 16 0 0 1 100 16V100H0Z" },
  "round-2-same": { d: "M16 0H84A16 16 0 0 1 100 16V100H0V16A16 16 0 0 1 16 0Z" },
  "round-2-diag": { d: "M0 0H84A16 16 0 0 1 100 16V100H16A16 16 0 0 1 0 84Z" },
  oval: { d: OVAL },
  triangle: { d: TRIANGLE },
  "right-triangle": { d: "M0 0L100 100H0Z" },
  parallelogram: { d: PARALLELOGRAM },
  trapezoid: { d: "M25 0H75L100 100H0Z" },
  diamond: { d: DIAMOND },
  pentagon: { d: regular(5) },
  hexagon: { d: "M25 0H75L100 50L75 100H25L0 50Z" },
  heptagon: { d: regular(7) },
  octagon: { d: "M30 0H70L100 30V70L70 100H30L0 70V30Z" },
  decagon: { d: regular(10) },
  dodecagon: { d: regular(12) },
  pie: { d: "M50 50L100 50A50 50 0 1 1 50 0Z" },
  chord: { d: "M100 50A50 50 0 1 1 50 0Z" },
  teardrop: { d: "M50 0H100V50A50 50 0 1 1 50 0Z" },
  frame: { d: `${RECT}M14 14V86H86V14Z`, evenOdd: true },
  "half-frame": { d: "M0 0H100L86 14H14V86L0 100Z" },
  "l-shape": { d: "M0 0H40V60H100V100H0Z" },
  "diagonal-stripe": { d: "M0 50L50 0H100L0 100Z" },
  cross: { d: "M33 0H67V33H100V67H67V100H33V67H0V33H33Z" },
  plaque: {
    d: "M16 0H84A16 16 0 0 0 100 16V84A16 16 0 0 0 84 100H16A16 16 0 0 0 0 84V16A16 16 0 0 0 16 0Z",
  },
  can: { d: CAN, detail: "M0 12A50 12 0 0 0 100 12" },
  cube: { d: "M0 25L25 0H100V75L75 100H0Z", detail: "M0 25H75V100M75 25L100 0" },
  bevel: { d: RECT, detail: "M14 14H86V86H14ZM0 0L14 14M100 0L86 14M100 100L86 86M0 100L14 86" },
  donut: { d: `${OVAL}${circle(50, 50, 26)}`, evenOdd: true },
  "no-symbol": {
    d: `${OVAL}${circle(50, 50, 36)}`,
    detail: "M24.5 24.5L75.5 75.5",
    evenOdd: true,
  },
  "block-arc": { d: "M0 50A50 50 0 0 1 100 50H78A28 28 0 0 0 22 50Z" },
  "folded-corner": { d: "M0 0H100V78L78 100H0Z", detail: "M78 100V78H100" },
  smiley: {
    d: OVAL,
    detail: `${circle(34, 36, 6)}${circle(66, 36, 6)}M28 62Q50 82 72 62`,
  },
  heart: { d: "M50 94C20 72 0 52 0 30A25 25 0 0 1 50 20A25 25 0 0 1 100 30C100 52 80 72 50 94Z" },
  lightning: {
    d: "M39.2 0L59.7 27.3L51.1 31.7L76.7 55.6L68.4 59.8L100 100L46.2 69.1L56.5 64.4L23.1 45L35 38.9L0 18.2Z",
  },
  sun: { d: sun() },
  moon: { d: "M80 0A50 50 0 1 0 80 100A50 56 0 0 1 80 0Z" },
  cloud: { d: cloud() },
  arc: { d: "M0 100A100 100 0 0 1 100 0", open: true },
  "left-bracket": { d: "M100 0C40 0 0 4 0 14V86C0 96 40 100 100 100", open: true },
  "right-bracket": { d: "M0 0C60 0 100 4 100 14V86C100 96 60 100 0 100", open: true },
  "left-brace": {
    d: "M100 0C66 0 50 4 50 14V40C50 46 40 50 0 50C40 50 50 54 50 60V86C50 96 66 100 100 100",
    open: true,
  },
  "right-brace": {
    d: "M0 0C34 0 50 4 50 14V40C50 46 60 50 100 50C60 50 50 54 50 60V86C50 96 34 100 0 100",
    open: true,
  },
  "double-bracket": {
    d: "M20 0Q0 0 0 14V86Q0 100 20 100M80 0Q100 0 100 14V86Q100 100 80 100",
    open: true,
  },
  "double-brace": {
    d:
      "M24 0Q12 0 12 12V38Q12 50 0 50Q12 50 12 62V88Q12 100 24 100" +
      "M76 0Q88 0 88 12V38Q88 50 100 50Q88 50 88 62V88Q88 100 76 100",
    open: true,
  },

  // ── Block arrows ──
  "arrow-right": { d: "M0 30H62V0L100 50L62 100V70H0Z" },
  "arrow-left": { d: "M100 30H38V0L0 50L38 100V70H100Z" },
  "arrow-up": { d: "M30 100V38H0L50 0L100 38H70V100Z" },
  "arrow-down": { d: "M30 0V62H0L50 100L100 62H70V0Z" },
  "arrow-left-right": { d: "M0 50L26 0V30H74V0L100 50L74 100V70H26V100Z" },
  "arrow-up-down": { d: "M50 0L100 26H70V74H100L50 100L0 74H30V26H0Z" },
  "arrow-quad": {
    d: "M50 0L66 16H57V43H84V34L100 50L84 66V57H57V84H66L50 100L34 84H43V57H16V66L0 50L16 34V43H43V16H34Z",
  },
  "arrow-left-right-up": {
    d: "M50 0L66 18H57V52H82V42L100 60L82 78V68H18V78L0 60L18 42V52H43V18H34Z",
  },
  "arrow-bent": { d: "M0 100V42Q0 26 16 26H68V4L100 36L68 68V46H22V100Z" },
  "arrow-u-turn": {
    d: "M0 100V42A38 38 0 0 1 76 42V56H96L66 90L36 56H56V42A18 18 0 0 0 20 42V100Z",
  },
  "arrow-left-up": { d: "M0 76L24 52V66H66V24H52L76 0L100 24H86V86H24V100Z" },
  "arrow-bent-up": { d: "M0 72H64V26H50L74 0L98 26H84V100H0Z" },
  "arrow-curved-right": { d: "M0 100C0 40 40 16 72 16V0L100 26L72 52V36C48 36 20 56 20 100Z" },
  "arrow-curved-left": {
    d: "M100 100C100 40 60 16 28 16V0L0 26L28 52V36C52 36 80 56 80 100Z",
  },
  "arrow-curved-up": { d: "M0 100C60 100 84 60 84 28H100L74 0L48 28H64C64 52 48 80 0 80Z" },
  "arrow-curved-down": { d: "M0 0C60 0 84 40 84 72H100L74 100L48 72H64C64 48 48 20 0 20Z" },
  "arrow-striped": { d: "M0 30H5V70H0ZM13 30H19V70H13ZM28 30H62V0L100 50L62 100V70H28Z" },
  "arrow-notched": { d: "M0 30H62V0L100 50L62 100V70H0L14 50Z" },
  "arrow-pentagon": { d: "M0 0H74L100 50L74 100H0Z" },
  "arrow-chevron": { d: "M0 0H74L100 50L74 100H0L26 50Z" },
  "callout-arrow-right": { d: "M0 0H58V30H74V14L100 50L74 86V70H58V100H0Z" },
  "callout-arrow-left": { d: "M100 0H42V30H26V14L0 50L26 86V70H42V100H100Z" },
  "callout-arrow-up": { d: "M0 100V42H30V26H14L50 0L86 26H70V42H100V100Z" },
  "callout-arrow-down": { d: "M0 0V58H30V74H14L50 100L86 74H70V58H100V0Z" },
  "arrow-circular": {
    d: "M0 56A46 46 0 0 1 92 56H100L82 94L64 56H72A26 26 0 0 0 20 56Z",
  },

  // ── Callouts ──
  "callout-rect": { d: "M0 0H100V74H42L18 100L24 74H0Z" },
  "callout-rounded": {
    d: "M12 0H88A12 12 0 0 1 100 12V62A12 12 0 0 1 88 74H42L18 100L24 74H12A12 12 0 0 1 0 62V12A12 12 0 0 1 12 0Z",
  },
  "callout-oval": { d: "M30 70.9L18 100L45 73.8A50 37 0 1 0 30 70.9Z" },
  "callout-cloud": {
    d: `${cloud(0, 82)}${circle(20, 88, 5)}${circle(10, 97, 3)}`,
  },
  "callout-line": { d: "M32 0H100V62H32Z", detail: "M32 46L0 100" },
  "callout-line-bent": { d: "M32 0H100V62H32Z", detail: "M32 46H16L0 100" },
  "callout-line-accent": { d: "M32 0H100V62H32Z", detail: "M26 0V62M26 46L0 100" },
  "callout-line-border": { d: "M32 0H100V62H32Z", detail: "M32 46L12 78H0" },
  note: { d: "M0 0H100V78L78 100H0Z", detail: "M78 100V78H100" },

  // ── Symbols ──
  "math-plus": { d: "M38 8H62V38H92V62H62V92H38V62H8V38H38Z" },
  "math-minus": { d: "M8 38H92V62H8Z" },
  "math-multiply": {
    d: "M18 4L50 36L82 4L96 18L64 50L96 82L82 96L50 64L18 96L4 82L36 50L4 18Z",
  },
  "math-divide": { d: `M8 40H92V60H8Z${circle(50, 16, 11)}${circle(50, 84, 11)}` },
  "math-equal": { d: "M8 20H92V42H8ZM8 58H92V80H8Z" },
  "math-not-equal": { d: "M8 20H92V42H8ZM8 58H92V80H8Z", detail: "M70 2L30 98" },
  check: { d: "M0 56L16 40L38 62L84 10L100 26L38 94Z" },
  "cross-mark": {
    d: "M18 4L50 36L82 4L96 18L64 50L96 82L82 96L50 64L18 96L4 82L36 50L4 18Z",
  },
  warning: { d: TRIANGLE, detail: `M50 38V66${circle(50, 79, 2.5)}` },
  info: { d: OVAL, detail: `M44 44H51V76M43 76H58${circle(50, 28, 2.5)}` },
  question: {
    d: OVAL,
    detail: `M36 38A14 14 0 1 1 57 50Q50 54 50 62V65${circle(50, 77, 2.5)}`,
  },
  flag: { d: "M8 0H92L76 26L92 52H22V100H8Z" },
  pin: { d: "M50 100L20 58A36 36 0 1 1 80 58Z", detail: circle(50, 36, 12) },
  clock: { d: OVAL, detail: "M50 18V50L72 62" },

  // ── Flowchart ──
  "fc-alternate": { d: roundRect(0, 0, 100, 100, 12) },
  "fc-predefined": { d: RECT, detail: "M12 0V100M88 0V100" },
  "fc-internal-storage": { d: RECT, detail: "M16 0V100M0 16H100" },
  "fc-document": { d: "M0 0H100V82C80 70 66 72 50 86C34 100 16 98 0 88Z" },
  "fc-multidocument": {
    d: "M0 20H80V88C62 80 52 82 40 92C28 100 12 100 0 94Z",
    detail: "M10 20V10H90V78H80M20 10V0H100V68H90",
  },
  "fc-terminator": { d: "M25 0H75A25 50 0 0 1 75 100H25A25 50 0 0 1 25 0Z" },
  "fc-preparation": { d: "M20 0H80L100 50L80 100H20L0 50Z" },
  "fc-manual-input": { d: "M0 26L100 0V100H0Z" },
  "fc-manual-operation": { d: "M0 0H100L80 100H20Z" },
  "fc-off-page": { d: "M0 0H100V70L50 100L0 70Z" },
  "fc-card": { d: "M20 0H100V100H0V20Z" },
  "fc-punched-tape": {
    d: "M0 10C25 26 25 -6 50 10C75 26 75 -6 100 10V90C75 74 75 106 50 90C25 74 25 106 0 90Z",
  },
  "fc-summing-junction": { d: OVAL, detail: "M15 15L85 85M85 15L15 85" },
  "fc-or": { d: OVAL, detail: "M50 0V100M0 50H100" },
  "fc-collate": { d: "M0 0H100L0 100H100Z" },
  "fc-sort": { d: DIAMOND, detail: "M0 50H100" },
  "fc-merge": { d: "M0 0H100L50 100Z" },
  "fc-stored-data": { d: "M20 0H100A20 50 0 0 0 100 100H20A20 50 0 0 1 20 0Z" },
  "fc-delay": { d: "M0 0H50A50 50 0 0 1 50 100H0Z" },
  "fc-direct-access": {
    d: "M12 0H88A12 50 0 0 1 88 100H12A12 50 0 0 1 12 0Z",
    detail: "M88 0A12 50 0 0 0 88 100",
  },
  "fc-display": { d: "M0 50L20 0H80A20 50 0 0 1 80 100H20Z" },
  "fc-sequential-access": { d: "M50 100A50 50 0 1 1 100 50V100Z" },

  // ── Stars and banners ──
  "explosion-1": {
    d: burst(
      [1, 0.42, 0.78, 0.5, 0.95, 0.36, 0.7, 0.48, 1, 0.4, 0.62, 0.5, 0.88, 0.34, 0.74, 0.46],
      0.1,
    ),
  },
  "explosion-2": {
    d: burst(
      [
        1, 0.5, 0.66, 0.38, 0.9, 0.52, 0.58, 0.4, 0.96, 0.46, 0.7, 0.34, 0.84, 0.5, 0.6, 0.42, 0.92,
        0.36, 0.64, 0.48,
      ],
      0.35,
    ),
  },
  "star-4": { d: star(4, 0.3) },
  "star-5": { d: star(5, 0.4) },
  "star-6": { d: star(6, 0.55) },
  "star-7": { d: star(7, 0.6) },
  "star-8": { d: star(8, 0.65) },
  "star-10": { d: star(10, 0.7) },
  "star-12": { d: star(12, 0.75) },
  "star-16": { d: star(16, 0.8) },
  "star-24": { d: star(24, 0.84) },
  "star-32": { d: star(32, 0.87) },
  ribbon: {
    d: "M18 0H82V24H100L88 62L100 100H70V80H30V100H0L12 62L0 24H18Z",
    detail: "M18 24V80H30M82 24V80H70M18 80L30 92M82 80L70 92",
  },
  "scroll-horizontal": {
    d: "M16 12V8A8 8 0 0 0 0 8V92A8 8 0 0 0 16 92V88H84V92A8 8 0 0 0 100 92V8A8 8 0 0 0 84 8V12Z",
    detail: `M16 12V88M84 12V88${circle(8, 8, 2.5)}${circle(92, 92, 2.5)}`,
  },
  "scroll-vertical": {
    d: "M12 16H8A8 8 0 0 1 8 0H92A8 8 0 0 1 92 16H88V84H92A8 8 0 0 1 92 100H8A8 8 0 0 1 8 84H12Z",
    detail: `M12 16H88M12 84H88${circle(8, 8, 2.5)}${circle(92, 92, 2.5)}`,
  },
  wave: { d: "M0 16C25 -4 40 36 60 16S90 -4 100 16V84C75 104 60 64 40 84S10 104 0 84Z" },
  "double-wave": {
    d: "M0 14C16 2 26 26 42 14S70 2 84 14S96 20 100 14V86C84 98 74 74 58 86S30 98 16 86S4 80 0 86Z",
  },
} as const satisfies Record<string, ShapeDef>;

export type ShapeId = keyof typeof SHAPES;

export const isShapeId = (id: string): id is ShapeId => Object.hasOwn(SHAPES, id);

/** How a line runs between its two ends. */
export const LINE_ROUTES = ["straight", "elbow", "curve"] as const;
export type LineRoute = (typeof LINE_ROUTES)[number];
/** Which ends of a line carry an arrowhead. */
export const LINE_HEADS = ["none", "end", "both"] as const;
export type LineHeads = (typeof LINE_HEADS)[number];

/** One choice in the gallery: a shape, a line, or a drawing tool that sits with them. */
export type GalleryItem =
  /** name: the message key it is called by when not its own, e.g. "Process" for a flowchart rectangle. */
  | { key: string; type: "shape"; shape: ShapeId; name?: string }
  | { key: string; type: "line"; route: LineRoute; heads: LineHeads }
  | { key: string; type: "tool"; tool: "pen" | "highlight" | "text" };

/** The message key a gallery choice is called by. */
export const galleryName = (item: GalleryItem): string =>
  (item.type === "shape" ? item.name : undefined) ?? item.key;

const shape = (id: ShapeId): GalleryItem => ({ key: `shape:${id}`, type: "shape", shape: id });
const line = (route: LineRoute, heads: LineHeads): GalleryItem => ({
  key: `line:${route}-${heads}`,
  type: "line",
  route,
  heads,
});
const tool = (t: "pen" | "highlight" | "text"): GalleryItem => ({
  key: `tool:${t}`,
  type: "tool",
  tool: t,
});

/** Basic shapes the flowchart reuses, which go by their flowchart names there (Process, Decision…). */
const FLOWCHART_NAMED = new Set<ShapeId>([
  "rect",
  "diamond",
  "parallelogram",
  "oval",
  "triangle",
  "can",
]);

export const GALLERY_GROUPS = [
  "basic",
  "lines",
  "arrows",
  "callouts",
  "symbols",
  "flowchart",
  "stars",
] as const;
export type GalleryGroup = (typeof GALLERY_GROUPS)[number];

/** The gallery's sections, in the order they are shown. */
export const GALLERY: Record<GalleryGroup, readonly GalleryItem[]> = {
  basic: [
    tool("text"),
    ...(
      [
        "rect",
        "rounded-rect",
        "snip-1",
        "snip-2-same",
        "snip-2-diag",
        "snip-round",
        "round-1",
        "round-2-same",
        "round-2-diag",
        "oval",
        "triangle",
        "right-triangle",
        "parallelogram",
        "trapezoid",
        "diamond",
        "pentagon",
        "hexagon",
        "heptagon",
        "octagon",
        "decagon",
        "dodecagon",
        "pie",
        "chord",
        "teardrop",
        "frame",
        "half-frame",
        "l-shape",
        "diagonal-stripe",
        "cross",
        "plaque",
        "can",
        "cube",
        "bevel",
        "donut",
        "no-symbol",
        "block-arc",
        "folded-corner",
        "smiley",
        "heart",
        "lightning",
        "sun",
        "moon",
        "cloud",
        "arc",
        "double-bracket",
        "double-brace",
        "left-bracket",
        "right-bracket",
        "left-brace",
        "right-brace",
      ] as const
    ).map(shape),
  ],
  lines: [
    line("straight", "none"),
    line("straight", "end"),
    line("straight", "both"),
    line("elbow", "none"),
    line("elbow", "end"),
    line("elbow", "both"),
    line("curve", "none"),
    line("curve", "end"),
    line("curve", "both"),
    tool("pen"),
    tool("highlight"),
    shape("arc"),
    shape("left-bracket"),
    shape("right-bracket"),
    shape("left-brace"),
    shape("right-brace"),
  ],
  arrows: (
    [
      "arrow-right",
      "arrow-left",
      "arrow-up",
      "arrow-down",
      "arrow-left-right",
      "arrow-up-down",
      "arrow-quad",
      "arrow-left-right-up",
      "arrow-bent",
      "arrow-u-turn",
      "arrow-left-up",
      "arrow-bent-up",
      "arrow-curved-right",
      "arrow-curved-left",
      "arrow-curved-up",
      "arrow-curved-down",
      "arrow-striped",
      "arrow-notched",
      "arrow-pentagon",
      "arrow-chevron",
      "callout-arrow-right",
      "callout-arrow-left",
      "callout-arrow-up",
      "callout-arrow-down",
      "arrow-circular",
    ] as const
  ).map(shape),
  callouts: (
    [
      "callout-rect",
      "callout-rounded",
      "callout-oval",
      "callout-cloud",
      "callout-line",
      "callout-line-bent",
      "callout-line-accent",
      "callout-line-border",
      "note",
    ] as const
  ).map(shape),
  symbols: (
    [
      "check",
      "cross-mark",
      "warning",
      "info",
      "question",
      "flag",
      "pin",
      "clock",
      "math-plus",
      "math-minus",
      "math-multiply",
      "math-divide",
      "math-equal",
      "math-not-equal",
    ] as const
  ).map(shape),
  flowchart: (
    [
      "rect",
      "fc-alternate",
      "diamond",
      "parallelogram",
      "fc-predefined",
      "fc-internal-storage",
      "fc-document",
      "fc-multidocument",
      "fc-terminator",
      "fc-preparation",
      "fc-manual-input",
      "fc-manual-operation",
      "oval",
      "fc-off-page",
      "fc-card",
      "fc-punched-tape",
      "fc-summing-junction",
      "fc-or",
      "fc-collate",
      "fc-sort",
      "triangle",
      "fc-merge",
      "fc-stored-data",
      "fc-delay",
      "can",
      "fc-direct-access",
      "fc-display",
      "fc-sequential-access",
    ] as const
  ).map((id) => (FLOWCHART_NAMED.has(id) ? { ...shape(id), name: `fc:${id}` } : shape(id))),
  stars: (
    [
      "explosion-1",
      "explosion-2",
      "star-4",
      "star-5",
      "star-6",
      "star-7",
      "star-8",
      "star-10",
      "star-12",
      "star-16",
      "star-24",
      "star-32",
      "ribbon",
      "scroll-vertical",
      "scroll-horizontal",
      "wave",
      "double-wave",
    ] as const
  ).map(shape),
};

const ALL_ITEMS = new Map(
  Object.values(GALLERY)
    .flat()
    .map((item) => [item.key, item]),
);

/** A gallery choice from its key (as kept in the recently used list); null when unknown. */
export function galleryItem(key: string): GalleryItem | null {
  return ALL_ITEMS.get(key) ?? null;
}

/** The most recently used shapes the gallery leads with. */
export const RECENT_MAX = 20;

/** Puts a choice at the front of the recently used list, dropping repeats and unknown keys. */
export function withRecent(recent: readonly string[], key: string): string[] {
  return [key, ...recent.filter((k) => k !== key)]
    .filter((k) => ALL_ITEMS.has(k))
    .slice(0, RECENT_MAX);
}

/** Reads the stored recently used list; anything unreadable is an empty list. */
export function readRecent(stored: string | null): string[] {
  try {
    const parsed: unknown = JSON.parse(stored ?? "[]");
    return Array.isArray(parsed)
      ? parsed
          .filter((k): k is string => typeof k === "string" && ALL_ITEMS.has(k))
          .slice(0, RECENT_MAX)
      : [];
  } catch {
    return [];
  }
}

// ── Lines ──────────────────────────────────────────────────────────────────────────────

/**
 * Which way a line leaves its start and meets its end: across ("h") or up and down ("v"). A free
 * end runs across; an end held to the top or bottom of a shape runs up and down, so an elbow or a
 * curve meets the shape square on.
 */
export type LineAxes = { start: "h" | "v"; end: "h" | "v" };
export const ACROSS: LineAxes = { start: "h", end: "h" };

type XY = [number, number];

/**
 * An elbow's corners, or a curve's two control points, between (x1, y1) and (x2, y2): two bends
 * when both ends run the same way, one when they run differently.
 */
export function lineCourse(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  route: "elbow" | "curve",
  axes: LineAxes = ACROSS,
): XY[] {
  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2;
  const { start, end } = axes;
  if (route === "elbow") {
    if (start === "h" && end === "h")
      return [
        [mx, y1],
        [mx, y2],
      ];
    if (start === "v" && end === "v")
      return [
        [x1, my],
        [x2, my],
      ];
    return start === "h" ? [[x2, y1]] : [[x1, y2]];
  }
  const same = start === end;
  const c1: XY = start === "h" ? [same ? mx : x2, y1] : [x1, same ? my : y2];
  const c2: XY = end === "h" ? [same ? mx : x1, y2] : [x2, same ? my : y1];
  return [c1, c2];
}

/** The SVG path of a line from (x1, y1) to (x2, y2) along its route, in the same units. */
export function linePath(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  route: LineRoute,
  axes: LineAxes = ACROSS,
): string {
  if (route === "straight") return `M${x1} ${y1}L${x2} ${y2}`;
  const course = lineCourse(x1, y1, x2, y2, route, axes);
  if (route === "elbow")
    return `M${x1} ${y1}${course.map(([x, y]) => `L${x} ${y}`).join("")}L${x2} ${y2}`;
  const [c1, c2] = course as [XY, XY];
  return `M${x1} ${y1}C${c1[0]} ${c1[1]} ${c2[0]} ${c2[1]} ${x2} ${y2}`;
}

/**
 * The direction (radians) a line arrives at its end, and leaves its start: an elbow or a curve
 * meets each end the way that end runs, a straight line along itself.
 */
export function lineAngles(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  route: LineRoute,
  axes: LineAxes = ACROSS,
): { end: number; start: number } {
  const along = Math.atan2(y2 - y1, x2 - x1);
  if (route === "straight") return { end: along, start: along + Math.PI };
  // Ends level with each other along the way they run: the line is straight there.
  const flat = (axis: "h" | "v") => (axis === "h" ? x1 === x2 : y1 === y2);
  const toward = (axis: "h" | "v") =>
    axis === "h" ? (x2 > x1 ? 0 : Math.PI) : y2 > y1 ? Math.PI / 2 : -Math.PI / 2;
  const end = flat(axes.end) ? along : toward(axes.end);
  const start = flat(axes.start) ? along + Math.PI : toward(axes.start) + Math.PI;
  return { end, start };
}
