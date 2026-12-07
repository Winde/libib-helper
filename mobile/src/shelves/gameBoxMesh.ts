/**
 * Geometry for a board game box seen from one camera: a textured front cover,
 * printed edges and a contact shadow.
 *
 * The module is renderer agnostic. It emits a flat list of screen-space
 * primitives in painter's order, so the Skia renderer in the app and the
 * Canvas2D lab in `mockups/` draw the same object from the same numbers.
 *
 * Edge art is not a crop of the cover. The caller samples the cover's palette
 * (base, accent, ink) and this module draws an abstract print from it: bands,
 * an orbit, colour blocks, a tile grid or rising arcs. The edges never repeat
 * the cover lettering, so they read as publisher design at shelf size.
 */

export type Point = { x: number; y: number };
type Vec3 = readonly [number, number, number];
type Rgb = readonly [number, number, number];

type PrimMeta = { owner?: string };

export type BoxPrim = PrimMeta &
  (
    | { kind: 'fill'; points: Point[]; color: string }
    | {
        kind: 'textured';
        positions: Point[];
        /** Texture coordinates, 0..1 in the cover image. */
        uvs: [number, number][];
        indices: number[];
        /** Sampled colour shown under the texture while it loads. */
        color: string;
        /** Id of the box spec whose cover this face samples. */
        texture: string;
      }
    | { kind: 'line'; points: Point[]; color: string; width: number }
    | { kind: 'softShadow'; points: Point[]; color: string; blur: number }
  );

/** Families of abstract print used on the exposed edges. */
export type BoxPrint = 'bands' | 'orbit' | 'blocks' | 'grid' | 'arcs';

/** One flat polygon of an edge print, in face coordinates (0..1). */
export type PrintShape = { points: [number, number][]; color: string };

export type BoxArt = {
  /** Print colour of the edge panels. */
  base: string;
  /** Graphic accent taken from the cover. */
  accent: string;
  /** Light or dark ink for rules and small marks. */
  ink: string;
  /** Explicit print family; otherwise picked from the seed. */
  print?: BoxPrint;
  /** Stable seed for motif variation; defaults to the spec id. */
  printSeed?: number;
};

export type BoxMode = 'upright' | 'flat';

export type BoxSpec = {
  id: string;
  /** Front face width, in world units. */
  width: number;
  /** Front face height, in world units. */
  height: number;
  /** Box thickness, in world units. */
  depth: number;
  /** Bottom-centre position. */
  x?: number;
  y?: number;
  z?: number;
  /** Rotation about the vertical axis; 0 faces the viewer. */
  turn?: number;
  /** Tilt back around the bottom edge, radians. */
  lean?: number;
  mode?: BoxMode;
  art: BoxArt;
};

export type BayCamera = {
  yaw: number;
  pitch: number;
  fov?: number;
  /** Camera distance as a multiple of the scene's largest span. */
  distanceFactor?: number;
};

export type GameBayItem = {
  id: string;
  title: string;
  lengthMm: number;
  widthMm: number;
  depthMm: number;
  /** Cover image width / height. */
  coverAspect?: number;
  art: BoxArt;
};

export type GameBayMode = 'faceOut' | 'spineRow' | 'flatStack' | 'lean' | 'stackDisplay';

/** Screen-space rectangle of one box, for touch targets. */
export type BayHit = {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
};

export type GameBay = {
  /** Canvas width in layout points. */
  width: number;
  /** Canvas height in layout points. */
  height: number;
  prims: BoxPrim[];
  /** Touch targets in canvas coordinates, far to near. */
  hits: BayHit[];
  camera: { yaw: number; pitch: number };
  mode?: GameBayMode;
};

export type BuildGameBayOptions = {
  specs: BoxSpec[];
  /** Canvas width in layout points. */
  width: number;
  camera: BayCamera;
  /** Fixed canvas height; boxes stay bottom-aligned so shelves line up. */
  maxHeight?: number;
};

const DEG = Math.PI / 180;

const LIGHT = normalize3([-0.68, -0.5, 0.6]);
const AMBIENT = 0.5;
const DIFFUSE = 0.55;
const DEFAULT_FOV = 24 * DEG;
const DEFAULT_DISTANCE = 3.1;
const COVER_COLS = 6;
const COVER_ROWS = 8;

type FaceId = 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom';

type FaceFrame = {
  id: FaceId;
  origin: Vec3;
  uAxis: Vec3;
  vAxis: Vec3;
  normal: Vec3;
  /** World-space length of one full u / v step. */
  uLen: number;
  vLen: number;
};

type Placement = (p: Vec3, isNormal?: boolean) => Vec3;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function normalize3(v: Vec3): Vec3 {
  const length = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / length, v[1] / length, v[2] / length];
}

function dot3(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross3(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function hexToRgb(hex: string): Rgb {
  const clean = hex.trim().replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((char) => char + char)
          .join('')
      : clean;
  const value = Number.parseInt(full.slice(0, 6), 16);
  if (!Number.isFinite(value)) return [58, 44, 32];
  return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];
}

function css(rgb: Rgb, alpha = 1): string {
  const r = Math.round(clamp(rgb[0], 0, 255));
  const g = Math.round(clamp(rgb[1], 0, 255));
  const b = Math.round(clamp(rgb[2], 0, 255));
  return alpha >= 1 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${alpha.toFixed(3)})`;
}

function scaleRgb(rgb: Rgb, factor: number): Rgb {
  return [rgb[0] * factor, rgb[1] * factor, rgb[2] * factor];
}

/** Diffuse shading factor for a flat surface with an outward normal. */
function lit(normal: Vec3): number {
  return AMBIENT + DIFFUSE * Math.max(0, dot3(normal, LIGHT));
}

function hashString(text: string): number {
  let value = 0;
  for (let index = 0; index < text.length; index += 1) {
    value = (value * 31 + text.charCodeAt(index)) >>> 0;
  }
  return value;
}

function rectPoints(x0: number, y0: number, x1: number, y1: number): [number, number][] {
  return [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ];
}

function circlePoints(cx: number, cy: number, r: number, segments = 26): [number, number][] {
  const points: [number, number][] = [];
  for (let index = 0; index < segments; index += 1) {
    const angle = (Math.PI * 2 * index) / segments;
    points.push([cx + Math.cos(angle) * r, cy + Math.sin(angle) * r]);
  }
  return points;
}

/** Upper half of a disc resting on `cy`; used for stacked arcs. */
function halfDiscPoints(cx: number, cy: number, r: number, segments = 24): [number, number][] {
  const points: [number, number][] = [];
  for (let index = 0; index <= segments; index += 1) {
    const angle = Math.PI + (Math.PI * index) / segments;
    points.push([cx + Math.cos(angle) * r, cy + Math.sin(angle) * r]);
  }
  return points;
}

function diamondPoints(cx: number, cy: number, r: number): [number, number][] {
  return [
    [cx, cy - r],
    [cx + r, cy],
    [cx, cy + r],
    [cx - r, cy],
  ];
}

const PRINT_FAMILIES: BoxPrint[] = ['bands', 'orbit', 'blocks', 'grid', 'arcs'];

/** The family used for a box, explicit or derived from the seed. */
export function boxPrintFamily(art: BoxArt, seed: number): BoxPrint {
  return art.print ?? PRINT_FAMILIES[Math.abs(Math.floor(seed)) % PRINT_FAMILIES.length];
}

/**
 * Build the abstract edge print from a cover palette. Everything is a flat
 * polygon in face coordinates, so the same print can be drawn on a narrow
 * side, a wide top edge or a flat preview without an image.
 */
export function buildBoxPrint(art: BoxArt, seed = 0): PrintShape[] {
  const base = hexToRgb(art.base);
  const accent = hexToRgb(art.accent);
  const ink = hexToRgb(art.ink);
  const light = scaleRgb(base, 1.42);
  const dark = scaleRgb(base, 0.62);
  const family = boxPrintFamily(art, seed);
  const s = Math.abs(Math.floor(seed));
  const shapes: PrintShape[] = [{ points: rectPoints(0, 0, 1, 1), color: css(base) }];

  if (family === 'bands') {
    const drift = (s % 5) * 0.011;
    const bands: [number, number, Rgb][] = [
      [0.08 + drift, 0.22 + drift, accent],
      [0.27 + drift, 0.4 + drift, light],
      [0.45 + drift, 0.6 + drift, dark],
      [0.65 + drift, 0.78 + drift, accent],
    ];
    for (const [y0, y1, color] of bands) {
      shapes.push({ points: rectPoints(0, y0, 1, y1), color: css(color) });
    }
    shapes.push({
      points: rectPoints(0.08, 0.9, 0.92, 0.913),
      color: css(ink, 0.75),
    });
    shapes.push({ points: diamondPoints(0.14, 0.14, 0.045), color: css(ink, 0.9) });
  } else if (family === 'orbit') {
    const flip = s % 2 === 0;
    const cx = flip ? 0.6 : 0.4;
    const cy = 0.42;
    shapes.push({ points: circlePoints(cx, cy, 0.37), color: css(light, 0.3) });
    shapes.push({ points: circlePoints(cx, cy, 0.31), color: css(accent) });
    shapes.push({ points: circlePoints(cx, cy, 0.18), color: css(base) });
    shapes.push({
      points: circlePoints(flip ? 0.23 : 0.77, 0.72, 0.075),
      color: css(ink, 0.85),
    });
    shapes.push({ points: rectPoints(0.08, 0.9, 0.92, 0.913), color: css(ink, 0.75) });
  } else if (family === 'blocks') {
    const swap = s % 2 === 0;
    shapes.push({
      points: rectPoints(0.06, 0.08, 0.56, 0.44),
      color: css(swap ? accent : light),
    });
    shapes.push({
      points: rectPoints(0.62, 0.08, 0.94, 0.28),
      color: css(swap ? light : accent),
    });
    shapes.push({ points: rectPoints(0.62, 0.32, 0.94, 0.44), color: css(dark) });
    shapes.push({ points: rectPoints(0.06, 0.5, 0.36, 0.88), color: css(dark) });
    shapes.push({ points: rectPoints(0.4, 0.5, 0.68, 0.88), color: css(light) });
    shapes.push({ points: rectPoints(0.72, 0.5, 0.94, 0.88), color: css(accent) });
    shapes.push({ points: rectPoints(0.08, 0.93, 0.92, 0.943), color: css(ink, 0.7) });
  } else if (family === 'grid') {
    shapes.push({ points: rectPoints(0.05, 0.08, 0.95, 0.86), color: css(light, 0.24) });
    const cols = 4;
    const rows = 5;
    const x0 = 0.1;
    const x1 = 0.9;
    const y0 = 0.13;
    const y1 = 0.81;
    const cellW = (x1 - x0) / cols;
    const cellH = (y1 - y0) / rows;
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        const pick = (row * 3 + col + s) % 4;
        const color = pick === 0 ? accent : pick === 1 ? dark : pick === 2 ? ink : base;
        const pad = 0.012;
        shapes.push({
          points: rectPoints(
            x0 + col * cellW + pad,
            y0 + row * cellH + pad,
            x0 + (col + 1) * cellW - pad,
            y0 + (row + 1) * cellH - pad,
          ),
          color: css(color, pick === 2 ? 0.55 : 1),
        });
      }
    }
    shapes.push({ points: rectPoints(0.1, 0.91, 0.9, 0.923), color: css(accent) });
  } else {
    const flip = s % 2 === 0;
    const layers: [number, Rgb][] = flip
      ? [
          [0.47, light],
          [0.35, accent],
          [0.23, base],
          [0.12, ink],
        ]
      : [
          [0.47, accent],
          [0.35, light],
          [0.23, base],
          [0.12, ink],
        ];
    for (const [radius, color] of layers) {
      shapes.push({
        points: halfDiscPoints(0.5, 1, radius),
        color: css(color, radius === 0.12 ? 0.82 : 1),
      });
    }
    shapes.push({
      points: circlePoints(flip ? 0.8 : 0.2, 0.18, 0.06),
      color: css(accent),
    });
    shapes.push({ points: rectPoints(0.08, 0.91, 0.92, 0.923), color: css(ink, 0.7) });
  }

  return shapes;
}

function boxPlacement(spec: BoxSpec): Placement {
  const mode = spec.mode ?? 'upright';
  const turn = spec.turn ?? 0;
  const lean = spec.lean ?? 0;
  const cosT = Math.cos(turn);
  const sinT = Math.sin(turn);
  const cosL = Math.cos(lean);
  const sinL = Math.sin(lean);
  const px = spec.x ?? 0;
  const py = spec.y ?? 0;
  const pz = spec.z ?? 0;
  const shift = spec.depth / 2;

  return (p: Vec3, isNormal = false): Vec3 => {
    let x = p[0];
    let y = p[1];
    let z = p[2];

    if (mode === 'flat') {
      const y2 = -z;
      const z2 = y;
      y = y2;
      z = z2;
      // The local y = 0 face becomes the front edge; drop the box so its
      // back cover rests on the shelf.
      if (!isNormal) y -= shift;
    }

    // Lean back around the bottom edge.
    const y3 = y * cosL - z * sinL;
    const z3 = y * sinL + z * cosL;
    // Turn around the vertical axis.
    const x4 = x * cosT + z3 * sinT;
    const z4 = -x * sinT + z3 * cosT;

    return [x4 + px, y3 + py, z4 + pz];
  };
}

function faceFrames(spec: BoxSpec): FaceFrame[] {
  const w = spec.width / 2;
  const h = spec.height;
  const d = spec.depth / 2;
  return [
    {
      id: 'front',
      origin: [-w, -h, d],
      uAxis: [w * 2, 0, 0],
      vAxis: [0, h, 0],
      normal: [0, 0, 1],
      uLen: w * 2,
      vLen: h,
    },
    {
      id: 'back',
      origin: [w, -h, -d],
      uAxis: [-w * 2, 0, 0],
      vAxis: [0, h, 0],
      normal: [0, 0, -1],
      uLen: w * 2,
      vLen: h,
    },
    {
      id: 'right',
      origin: [w, -h, d],
      uAxis: [0, 0, -d * 2],
      vAxis: [0, h, 0],
      normal: [1, 0, 0],
      uLen: d * 2,
      vLen: h,
    },
    {
      id: 'left',
      origin: [-w, -h, -d],
      uAxis: [0, 0, d * 2],
      vAxis: [0, h, 0],
      normal: [-1, 0, 0],
      uLen: d * 2,
      vLen: h,
    },
    {
      id: 'top',
      origin: [-w, -h, -d],
      uAxis: [w * 2, 0, 0],
      vAxis: [0, 0, d * 2],
      normal: [0, -1, 0],
      uLen: w * 2,
      vLen: d * 2,
    },
    {
      id: 'bottom',
      origin: [-w, 0, d],
      uAxis: [w * 2, 0, 0],
      vAxis: [0, 0, -d * 2],
      normal: [0, 1, 0],
      uLen: w * 2,
      vLen: d * 2,
    },
  ];
}

function framePoint(frame: FaceFrame, u: number, v: number): Vec3 {
  return [
    frame.origin[0] + frame.uAxis[0] * u + frame.vAxis[0] * v,
    frame.origin[1] + frame.uAxis[1] * u + frame.vAxis[1] * v,
    frame.origin[2] + frame.uAxis[2] * u + frame.vAxis[2] * v,
  ];
}

type Projector = (p: Vec3) => Point;

type Camera = {
  eye: Vec3;
  forward: Vec3;
  project: Projector;
  depth: (p: Vec3) => number;
};

function makeCamera(
  target: Vec3,
  distance: number,
  yaw: number,
  pitch: number,
  fov: number,
): Camera {
  const eye: Vec3 = [
    target[0] + distance * Math.sin(yaw) * Math.cos(pitch),
    target[1] - distance * Math.sin(pitch),
    target[2] + distance * Math.cos(yaw) * Math.cos(pitch),
  ];
  const forward = normalize3([-eye[0] + target[0], -eye[1] + target[1], -eye[2] + target[2]]);
  const right = normalize3(cross3([0, -1, 0], forward));
  const up = cross3(forward, right);
  const focal = 1 / Math.tan(fov / 2);

  const project: Projector = (p) => {
    const q: Vec3 = [p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]];
    const z = dot3(q, forward);
    const depth = z || 0.0001;
    return {
      x: (focal * dot3(q, right)) / depth,
      y: (-focal * dot3(q, up)) / depth,
    };
  };
  return {
    eye,
    forward,
    project,
    depth: (p) => dot3([p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]], forward),
  };
}

function screenQuad(
  frame: FaceFrame,
  toWorld: Placement,
  project: Projector,
): [Point, Point, Point, Point] {
  return [
    project(toWorld(framePoint(frame, 0, 0))),
    project(toWorld(framePoint(frame, 1, 0))),
    project(toWorld(framePoint(frame, 1, 1))),
    project(toWorld(framePoint(frame, 0, 1))),
  ];
}

/** A soft band along the lowest edge of a projected face, for grounding. */
function emitBottomShade(
  out: BoxPrim[],
  frame: FaceFrame,
  toWorld: Placement,
  project: Projector,
  alpha: number,
): void {
  const quad = screenQuad(frame, toWorld, project);
  let best = 0;
  let bestY = -Infinity;
  for (let i = 0; i < 4; i += 1) {
    const a = quad[i];
    const b = quad[(i + 1) % 4];
    const y = (a.y + b.y) / 2;
    if (y > bestY) {
      bestY = y;
      best = i;
    }
  }
  const a = quad[best];
  const b = quad[(best + 1) % 4];
  const center = quad.reduce(
    (sum, p) => ({ x: sum.x + p.x / 4, y: sum.y + p.y / 4 }),
    { x: 0, y: 0 },
  );
  const inward = (p: Point, t: number) => ({
    x: p.x + (center.x - p.x) * t,
    y: p.y + (center.y - p.y) * t,
  });
  out.push({
    kind: 'fill',
    points: [a, b, inward(b, 0.1), inward(a, 0.1)],
    color: `rgba(0,0,0,${alpha.toFixed(3)})`,
  });
}

function emitTexturedFace(
  out: BoxPrim[],
  frame: FaceFrame,
  toWorld: Placement,
  project: Projector,
  cols: number,
  rows: number,
  fallback: string,
  texture: string,
): void {
  const positions: Point[] = [];
  const uvs: [number, number][] = [];
  const indices: number[] = [];
  for (let row = 0; row <= rows; row += 1) {
    for (let col = 0; col <= cols; col += 1) {
      const u = col / cols;
      const v = row / rows;
      positions.push(project(toWorld(framePoint(frame, u, v))));
      uvs.push([u, v]);
    }
  }
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const a = row * (cols + 1) + col;
      const b = a + 1;
      const c = a + cols + 1;
      const d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }
  out.push({ kind: 'textured', positions, uvs, indices, color: fallback, texture });
}

function emitOutline(
  out: BoxPrim[],
  frame: FaceFrame,
  toWorld: Placement,
  project: Projector,
  color: string,
  width: number,
): void {
  const quad = screenQuad(frame, toWorld, project);
  out.push({ kind: 'line', points: [...quad, quad[0]], color, width });
}

/** Base field plus the abstract print, shaded like the rest of the box. */
function emitEdgePrint(
  out: BoxPrim[],
  spec: BoxSpec,
  frame: FaceFrame,
  toWorld: Placement,
  project: Projector,
): void {
  const seed = spec.art.printSeed ?? hashString(spec.id);
  for (const shape of buildBoxPrint(spec.art, seed)) {
    out.push({
      kind: 'fill',
      points: shape.points.map(([u, v]) => project(toWorld(framePoint(frame, u, v)))),
      color: shape.color,
    });
  }

  const lambert = lit(toWorld(frame.normal, true));
  out.push({
    kind: 'fill',
    points: screenQuad(frame, toWorld, project),
    color: `rgba(0,0,0,${clamp(0.34 * (1 - lambert), 0, 0.36).toFixed(3)})`,
  });
  emitBottomShade(out, frame, toWorld, project, 0.14);
  emitOutline(out, frame, toWorld, project, 'rgba(0,0,0,0.34)', 0.8);
}

function emitFront(
  out: BoxPrim[],
  spec: BoxSpec,
  frame: FaceFrame,
  toWorld: Placement,
  project: Projector,
): void {
  const base = hexToRgb(spec.art.base);
  const lambert = lit(toWorld(frame.normal, true));
  const shadeAmount = clamp(0.34 * (1 - lambert), 0, 0.38);

  emitTexturedFace(
    out,
    frame,
    toWorld,
    project,
    COVER_COLS,
    COVER_ROWS,
    css(scaleRgb(base, 0.85)),
    spec.id,
  );
  out.push({
    kind: 'fill',
    points: screenQuad(frame, toWorld, project),
    color: `rgba(0,0,0,${shadeAmount.toFixed(3)})`,
  });

  // Lid seam, a little above the base: the box below it reads as the tray.
  out.push({
    kind: 'line',
    points: [
      project(toWorld(framePoint(frame, 0.015, 0.945))),
      project(toWorld(framePoint(frame, 0.985, 0.945))),
    ],
    color: 'rgba(0,0,0,0.42)',
    width: 1,
  });
  out.push({
    kind: 'fill',
    points: [
      project(toWorld(framePoint(frame, 0, 0.946))),
      project(toWorld(framePoint(frame, 1, 0.946))),
      project(toWorld(framePoint(frame, 1, 1))),
      project(toWorld(framePoint(frame, 0, 1))),
    ],
    color: 'rgba(0,0,0,0.16)',
  });

  // Lit lip at the head of the lid.
  out.push({
    kind: 'line',
    points: [
      project(toWorld(framePoint(frame, 0.015, 0.008))),
      project(toWorld(framePoint(frame, 0.985, 0.008))),
    ],
    color: 'rgba(255,246,226,0.28)',
    width: 0.8,
  });
  out.push({
    kind: 'line',
    points: [
      project(toWorld(framePoint(frame, 0.012, 0.012))),
      project(toWorld(framePoint(frame, 0.988, 0.012))),
    ],
    color: 'rgba(0,0,0,0.34)',
    width: 0.9,
  });

  emitBottomShade(out, frame, toWorld, project, 0.12);
  emitOutline(out, frame, toWorld, project, 'rgba(0,0,0,0.38)', 0.9);
}

function emitBack(
  out: BoxPrim[],
  spec: BoxSpec,
  frame: FaceFrame,
  toWorld: Placement,
  project: Projector,
): void {
  const base = hexToRgb(spec.art.base);
  const lambert = lit(toWorld(frame.normal, true));
  out.push({
    kind: 'fill',
    points: screenQuad(frame, toWorld, project),
    color: css(scaleRgb(base, 0.7 + 0.16 * clamp(lambert, 0, 1))),
  });

  // Barcode block, kept cheap: a pale plate with dark bars.
  out.push({
    kind: 'fill',
    points: [
      project(toWorld(framePoint(frame, 0.2, 0.66))),
      project(toWorld(framePoint(frame, 0.52, 0.66))),
      project(toWorld(framePoint(frame, 0.52, 0.86))),
      project(toWorld(framePoint(frame, 0.2, 0.86))),
    ],
    color: 'rgba(240,232,212,0.82)',
  });
  for (let i = 0; i < 7; i += 1) {
    const u = 0.225 + i * 0.04;
    out.push({
      kind: 'line',
      points: [
        project(toWorld(framePoint(frame, u, 0.69))),
        project(toWorld(framePoint(frame, u, 0.83))),
      ],
      color: 'rgba(24,18,12,0.72)',
      width: i % 2 === 0 ? 1.6 : 0.8,
    });
  }
  emitBottomShade(out, frame, toWorld, project, 0.2);
  emitOutline(out, frame, toWorld, project, 'rgba(0,0,0,0.34)', 0.8);
}

function emitFace(
  out: BoxPrim[],
  spec: BoxSpec,
  frame: FaceFrame,
  toWorld: Placement,
  project: Projector,
): void {
  if (frame.id === 'front') {
    emitFront(out, spec, frame, toWorld, project);
    return;
  }
  if (frame.id === 'back') {
    emitBack(out, spec, frame, toWorld, project);
    return;
  }
  emitEdgePrint(out, spec, frame, toWorld, project);
}

/** Normalised world box size from a real edition's millimeters and cover. */
export function boxDimensions(item: {
  lengthMm: number;
  widthMm: number;
  depthMm: number;
  coverAspect?: number;
}): { width: number; height: number; depth: number } {
  const aspect = clamp(item.coverAspect ?? 1, 0.55, 1.4);
  const faceMean = Math.max(60, (item.lengthMm + item.widthMm) / 2);
  const ratio = clamp(item.depthMm / faceMean, 0.12, 0.45);
  const volume = item.lengthMm * item.widthMm * item.depthMm;
  const height = Math.cbrt(volume / (aspect * ratio));
  return { width: height * aspect, height, depth: height * ratio };
}

/**
 * Build a whole bay: every box shares one camera, and the boxes are painted
 * far to near. `width` is the only layout size; the canvas height follows the
 * projected content unless `maxHeight` fixes it.
 */
export function buildGameBay({
  specs,
  width,
  camera,
  maxHeight,
}: BuildGameBayOptions): GameBay {
  if (!specs.length) {
    return {
      width,
      height: maxHeight ?? Math.round(width * 0.5),
      prims: [],
      hits: [],
      camera: { yaw: camera.yaw, pitch: camera.pitch },
    };
  }

  const fov = camera.fov ?? DEFAULT_FOV;
  const placements = specs.map((spec) => ({ spec, place: boxPlacement(spec) }));
  const worldCorners = placements.map(({ spec, place }) => {
    const { width: w, height: h, depth: d } = spec;
    const corners: Vec3[] = [];
    for (const x of [-w / 2, w / 2]) {
      for (const y of [-h, 0]) {
        for (const z of [-d / 2, d / 2]) corners.push(place([x, y, z]));
      }
    }
    return corners;
  });

  const all = worldCorners.flat();
  const minX = Math.min(...all.map((p) => p[0]));
  const maxX = Math.max(...all.map((p) => p[0]));
  const minY = Math.min(...all.map((p) => p[1]));
  const maxY = Math.max(...all.map((p) => p[1]));
  const minZ = Math.min(...all.map((p) => p[2]));
  const maxZ = Math.max(...all.map((p) => p[2]));
  const span = Math.max(maxX - minX, maxY - minY, maxZ - minZ, 0.9);
  const target: Vec3 = [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2];
  const distance = (camera.distanceFactor ?? DEFAULT_DISTANCE) * span;
  const view = makeCamera(target, distance, camera.yaw, camera.pitch, fov);
  const { project, depth, eye } = view;

  const prims: BoxPrim[] = [];

  // Contact shadows go under everything.
  for (const { spec, place } of placements) {
    const mode = spec.mode ?? 'upright';
    const w = spec.width / 2;
    const h = spec.height;
    const d = spec.depth / 2;
    if (Math.abs(spec.y ?? 0) > 0.0001) continue;
    const footprint: Vec3[] =
      mode === 'flat'
        ? [
            [-w, -h, -d],
            [w, -h, -d],
            [w, 0, -d],
            [-w, 0, -d],
          ]
        : [
            [-w, 0, -d],
            [w, 0, -d],
            [w, 0, d],
            [-w, 0, d],
          ];
    prims.push({
      kind: 'softShadow',
      points: footprint.map((p) => project(place(p))),
      color: 'rgba(0,0,0,0.5)',
      blur: Math.max(2, width * 0.026),
      owner: spec.id,
    });
  }

  const boxes = placements
    .map(({ spec, place }) => {
      const frames = faceFrames(spec);
      const visible = frames
        .map((frame) => {
          const center = place(framePoint(frame, 0.5, 0.5));
          const normal = place(frame.normal, true);
          const toEye: Vec3 = [eye[0] - center[0], eye[1] - center[1], eye[2] - center[2]];
          const facing = dot3(normal, toEye);
          return { frame, center, facing, depth: depth(center) };
        })
        .filter((entry) => entry.facing > 0.0001 && entry.depth > 0)
        .sort((a, b) => b.depth - a.depth);
      return { spec, place, faces: visible };
    })
    .sort(
      (a, b) =>
        depth(b.place([0, -b.spec.height / 2, 0])) -
        depth(a.place([0, -a.spec.height / 2, 0])),
    );

  for (const { spec, place, faces } of boxes) {
    for (const { frame } of faces) {
      const start = prims.length;
      emitFace(prims, spec, frame, place, project);
      for (let index = start; index < prims.length; index += 1) {
        prims[index].owner = spec.id;
      }
    }
  }

  // Fit the projected scene to the requested width.
  let minPX = Infinity;
  let minPY = Infinity;
  let maxPX = -Infinity;
  let maxPY = -Infinity;
  const include = (p: Point) => {
    minPX = Math.min(minPX, p.x);
    minPY = Math.min(minPY, p.y);
    maxPX = Math.max(maxPX, p.x);
    maxPY = Math.max(maxPY, p.y);
  };
  for (const prim of prims) {
    const points =
      prim.kind === 'line' || prim.kind === 'fill' || prim.kind === 'softShadow'
        ? prim.points
        : prim.positions;
    for (const point of points) include(point);
  }

  const margin = 3;
  const fitWidth = (width - margin * 2) / Math.max(0.001, maxPX - minPX);
  const fitHeight = maxHeight
    ? (maxHeight - margin * 2) / Math.max(0.001, maxPY - minPY)
    : Infinity;
  const scale = Math.min(fitWidth, fitHeight);
  const height = maxHeight ?? (maxPY - minPY) * scale + margin * 2;
  const tx = margin + ((width - margin * 2) - (maxPX - minPX) * scale) / 2 - minPX * scale;
  const ty = maxHeight
    ? maxHeight - margin - maxPY * scale
    : margin - minPY * scale;

  const map = (p: Point): Point => ({ x: p.x * scale + tx, y: p.y * scale + ty });
  for (const prim of prims) {
    if (prim.kind === 'line' || prim.kind === 'fill' || prim.kind === 'softShadow') {
      prim.points = prim.points.map(map);
      if (prim.kind === 'softShadow') prim.blur *= scale;
    } else {
      prim.positions = prim.positions.map(map);
    }
  }

  // Per-box touch targets, in paint order so the nearest box sits on top.
  const hits: BayHit[] = [];
  for (const { spec, place } of boxes) {
    const w = spec.width / 2;
    const h = spec.height;
    const d = spec.depth / 2;
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const x of [-w, w]) {
      for (const y of [-h, 0]) {
        for (const z of [-d, d]) {
          const p = map(project(place([x, y, z])));
          x0 = Math.min(x0, p.x);
          y0 = Math.min(y0, p.y);
          x1 = Math.max(x1, p.x);
          y1 = Math.max(y1, p.y);
        }
      }
    }
    const hit = {
      id: spec.id,
      x: clamp(x0, 0, width),
      y: clamp(y0, 0, height),
      width: clamp(x1, 0, width) - clamp(x0, 0, width),
      height: clamp(y1, 0, height) - clamp(y0, 0, height),
    };
    if (hit.width > 0.5 && hit.height > 0.5) hits.push(hit);
  }

  // Ground shadows first, then boxes in paint order.
  const ground = prims.filter((prim) => prim.kind === 'softShadow');
  const rest = prims.filter((prim) => prim.kind !== 'softShadow');

  return {
    width,
    height,
    prims: [...ground, ...rest],
    hits,
    camera: { yaw: camera.yaw, pitch: camera.pitch },
  };
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Planned = BoxSpec & { faceWidth: number; faceHeight: number };

function laidRow(items: Planned[], gap: number): void {
  const extents = items.map((item) => {
    const turn = item.turn ?? 0;
    return (
      item.mode === 'flat'
        ? item.faceWidth
        : Math.abs(item.faceWidth * Math.cos(turn)) + Math.abs(item.depth * Math.sin(turn))
    );
  });
  const total = extents.reduce((sum, value) => sum + value, 0) + gap * (items.length - 1);
  let cursor = -total / 2;
  items.forEach((item, index) => {
    item.x = cursor + extents[index] / 2;
    cursor += extents[index] + gap;
  });
}

function normalizePlanned(items: Planned[], scale: number): void {
  for (const item of items) {
    item.width = item.faceWidth * scale;
    item.height = item.faceHeight * scale;
    item.depth *= scale;
    item.faceWidth = item.width;
    item.faceHeight = item.height;
  }
}

/**
 * Pick a composition and a camera for a bay. Every bay gets its own gesture
 * and its own angle, so a wall of shelves never repeats the same pose.
 */
export function planGameBay(
  items: GameBayItem[],
  seed: number,
  mode?: GameBayMode,
): { specs: BoxSpec[]; camera: BayCamera; mode: GameBayMode } {
  const random = mulberry32(seed);
  const modes: GameBayMode[] = ['faceOut', 'spineRow', 'flatStack', 'lean', 'stackDisplay'];
  // A bay holds up to five games; only the spine row keeps every box on a
  // wide shelf. The app chunks games into threes, but keep the planner honest.
  const chosen = mode ?? (items.length > 3 ? 'spineRow' : modes[Math.floor(random() * modes.length)]);

  const sorted = [...items].sort((a, b) => {
    const va = a.lengthMm * a.widthMm * a.depthMm;
    const vb = b.lengthMm * b.widthMm * b.depthMm;
    return vb - va || a.id.localeCompare(b.id);
  });

  const planned: Planned[] = sorted.map((item) => {
    const dims = boxDimensions(item);
    return {
      id: item.id,
      width: dims.width,
      height: dims.height,
      depth: dims.depth,
      faceWidth: dims.width,
      faceHeight: dims.height,
      mode: 'upright',
      art: item.art,
    };
  });
  const tallest = Math.max(...planned.map((item) => item.faceHeight), 1);
  normalizePlanned(planned, 1 / tallest);

  const yawSign = random() < 0.5 ? -1 : 1;
  const yaw = yawSign * (14 + random() * 10) * DEG;
  let pitch = (18 + random() * 8) * DEG;
  const distanceFactor = 2.9 + random() * 0.4;
  // Mirror the curated poses against the camera so the row opens the same way.
  const side = yawSign;
  const jitter = (amount = 1.2) => (random() - 0.5) * amount * DEG;

  const pick = (count: number) => planned.slice(0, count);

  if (chosen === 'flatStack') {
    // A natural stack, laterally offset: bottom left, middle right, top left,
    // with slightly different tilts. Each layer exposes a band of the cover
    // below instead of hiding it completely.
    pitch = (30 + random() * 4) * DEG;
    const stack = pick(Math.min(3, planned.length)).sort(
      (a, b) => b.faceWidth * b.faceHeight - a.faceWidth * a.faceHeight,
    );
    const shifts = stack.length === 2 ? [-0.22, 0.22] : [-0.22, 0.2, -0.22];
    const tilts = stack.length === 2 ? [6, -6] : [6, -4, 7];
    let top = 0;
    stack.forEach((item, index) => {
      item.mode = 'flat';
      item.turn = tilts[index] * side * DEG + jitter(1.2);
      item.x = item.faceWidth * shifts[index];
      item.y = -top;
      item.z = 0;
      top += item.depth;
    });
  } else if (chosen === 'spineRow') {
    // Turned row: all covers stay in view, but the edge prints carry the pose.
    const row = pick(Math.min(5, planned.length));
    const turns =
      row.length <= 3
        ? [-32, 0, 30]
        : row.length === 4
          ? [-34, -12, 12, 32]
          : [-34, -17, 0, 17, 34];
    row.forEach((item, index) => {
      item.turn = yaw + turns[index] * DEG + jitter();
      item.lean = (index % 2 === 0 ? 0.4 : -0.4) * DEG;
    });
    laidRow(row, 0.04);
  } else if (chosen === 'lean') {
    // Diagonal profile: every box is in three-quarter view, stepping up the
    // row, instead of a frontal display or a symmetric fan.
    const row = pick(Math.min(3, planned.length));
    const turns = row.length === 2 ? [28, 37] : [24, 33, 42];
    row.forEach((item, index) => {
      item.turn = yaw + turns[index] * DEG + jitter();
      item.lean = (2.5 + index * 0.6) * DEG;
    });
    laidRow(row, 0.05);
  } else if (chosen === 'stackDisplay') {
    // A face-out hero beside a sideways stack: the largest box stands while
    // the other two lie flat, offset enough that both stack covers read.
    pitch = (24 + random() * 4) * DEG;
    const row = pick(Math.min(3, planned.length));
    const hero = row[0];
    const stacked = row
      .slice(1)
      .sort((a, b) => b.faceWidth * b.faceHeight - a.faceWidth * a.faceHeight);
    const shifts = stacked.length === 2 ? [-0.22, 0.22] : [0];
    const tilts = stacked.length === 2 ? [5, -5] : [4];

    hero.mode = 'upright';
    hero.turn = yaw + 6 * DEG + jitter();
    hero.lean = 2 * DEG;

    let top = 0;
    stacked.forEach((item, index) => {
      item.mode = 'flat';
      item.turn = tilts[index] * side * DEG + jitter(1.2);
      item.x = item.faceWidth * shifts[index];
      item.y = -top;
      item.z = 0;
      top += item.depth;
    });

    const maxStackWidth = stacked.length
      ? Math.max(...stacked.map((item) => item.faceWidth))
      : 0;
    const stackWidth = maxStackWidth * (stacked.length > 1 ? 1.46 : 1);
    const heroExtent =
      Math.abs(hero.faceWidth * Math.cos(hero.turn)) +
      Math.abs(hero.depth * Math.sin(hero.turn));
    const gap = 0.08;
    const total = stackWidth + heroExtent + gap;
    const stackCenter = -total / 2 + stackWidth / 2;
    const heroCenter = total / 2 - heroExtent / 2;

    hero.x = heroCenter;
    stacked.forEach((item) => {
      item.x = (item.x ?? 0) + stackCenter;
    });
  } else {
    // Display row: three covers, turned only enough to keep the edges alive.
    const row = pick(Math.min(3, planned.length));
    const turns = row.length === 2 ? [-9, 9] : [-9, 2, 10];
    row.forEach((item, index) => {
      item.turn = yaw + turns[index] * DEG + jitter();
    });
    laidRow(row, 0.07);
  }

  const used =
    chosen === 'flatStack'
      ? Math.min(3, planned.length)
      : chosen === 'stackDisplay'
        ? Math.min(3, planned.length)
        : chosen === 'spineRow'
          ? Math.min(5, planned.length)
          : Math.min(3, planned.length);

  return {
    specs: planned.slice(0, used),
    camera: { yaw, pitch, fov: DEFAULT_FOV, distanceFactor },
    mode: chosen,
  };
}
