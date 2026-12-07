/**
 * Geometry for a hardcover seen from one camera: a perspective-projected cover,
 * a half-cylinder spine, boards and a recessed page block.
 *
 * The module is renderer agnostic. It emits a flat list of screen-space
 * primitives (fills, meshes, textured meshes, lines) in painter's order, so the
 * Skia renderer in the app and the Canvas2D lab in `mockups/` draw the same
 * object from the same numbers.
 */

export type Point = { x: number; y: number };
type Vec3 = readonly [number, number, number];
type Rgb = readonly [number, number, number];

export type Prim =
  | { kind: 'fill'; points: Point[]; color: string }
  | { kind: 'mesh'; positions: Point[]; colors: string[]; indices: number[] }
  | {
      kind: 'textured';
      positions: Point[];
      /** Texture coordinates, 0..1 in the cover image. */
      uvs: [number, number][];
      indices: number[];
      /** Sampled colour shown under the texture while it loads. */
      color: string;
    }
  | { kind: 'line'; points: Point[]; color: string; width: number }
  | { kind: 'softShadow'; points: Point[]; color: string; blur: number };

export type BookRender = {
  /** Canvas width in layout points. */
  width: number;
  /** Canvas height in layout points. */
  height: number;
  prims: Prim[];
};

export type BuildBookOptions = {
  /** Cell width in layout points. */
  width: number;
  /** Cover image width / height. */
  aspect?: number;
  /** Colour of the jacket at the spine, sampled from the cover. */
  spineColor?: string;
};

const DEG = Math.PI / 180;

/** Camera: a shelf seen slightly from the left and above. */
const YAW = -24 * DEG;
const PITCH = 26 * DEG;
const DISTANCE = 6.5;
const FOV = 22 * DEG;

/** Book thickness as a fraction of the cover width. */
const THICKNESS = 0.19;
/** Fore-edge and head/tail squares: how far the boards overhang the pages. */
const PAD_X = 0.035;
const PAD_Z = 0.026;
const PAD_Y = 0.03;
const SPINE_SEGMENTS = 24;
const COVER_COLS = 9;
const COVER_ROWS = 14;
const DEFAULT_SPINE = '#3A2C20';
const PAGE = '#E4D8C0';
/** Key light: from the left, above, slightly in front of the shelf. */
const LIGHT = normalize3([-0.68, -0.5, 0.6]);
const AMBIENT = 0.5;
const DIFFUSE = 0.55;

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

function addRgb(a: Rgb, b: Rgb, amount: number): Rgb {
  return [a[0] + b[0] * amount, a[1] + b[1] * amount, a[2] + b[2] * amount];
}

/** Diffuse shading for a flat surface with an outward normal. */
function shade(rgb: Rgb, normal: Vec3, ambient = AMBIENT, diffuse = DIFFUSE): Rgb {
  const lambert = ambient + diffuse * Math.max(0, dot3(normal, LIGHT));
  return scaleRgb(rgb, lambert);
}

function makeCamera() {
  const eye: Vec3 = [
    DISTANCE * Math.sin(YAW) * Math.cos(PITCH),
    -DISTANCE * Math.sin(PITCH),
    DISTANCE * Math.cos(YAW) * Math.cos(PITCH),
  ];
  const forward = normalize3([-eye[0], -eye[1], -eye[2]]);
  const right = normalize3(cross3([0, -1, 0], forward));
  const up = cross3(forward, right);
  const focal = 1 / Math.tan(FOV / 2);

  const project = (p: Vec3): Point => {
    const q: Vec3 = [p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]];
    const z = dot3(q, forward);
    const depth = z || 0.0001;
    return {
      x: (focal * dot3(q, right)) / depth,
      y: (-focal * dot3(q, up)) / depth,
    };
  };
  const viewDir = (p: Vec3): Vec3 => normalize3([eye[0] - p[0], eye[1] - p[1], eye[2] - p[2]]);
  return { project, viewDir };
}

/** Soft cylinder shading for one spine-shell vertex. */
function spineColorAt(base: Rgb, normal: Vec3, view: Vec3, feet: number, joint: number): Rgb {
  const lambert = (0.44 + 0.64 * Math.max(0, dot3(normal, LIGHT))) * (0.6 + 0.4 * joint);
  const half = normalize3([
    LIGHT[0] + view[0],
    LIGHT[1] + view[1],
    LIGHT[2] + view[2],
  ]);
  const specular = Math.pow(Math.max(0, dot3(normal, half)), 24) * 0.55;
  const lit = scaleRgb(base, lambert * (1 - 0.1 * feet));
  return addRgb(lit, [255, 246, 226], specular * (1 - 0.3 * feet));
}

/**
 * Build one book. The cover width does not change with the image aspect, so all
 * books on a shelf keep the same width; a taller jacket simply gets a taller
 * canvas and the row bottom-aligns them.
 */
export function buildBook({ width, aspect, spineColor }: BuildBookOptions): BookRender {
  const safeAspect = aspect && Number.isFinite(aspect) ? clamp(aspect, 0.55, 0.95) : 0.68;
  const W = 1;
  const H = clamp(1 / safeAspect, 1.18, 1.78);
  const r = THICKNESS / 2;
  const canvas = makeCamera();
  const { project, viewDir } = canvas;

  const base = hexToRgb(spineColor ?? DEFAULT_SPINE);
  const pageBase = hexToRgb(PAGE);
  const covering = shade(base, [0, -1, 0]);
  const pageTop = shade(pageBase, [0, -1, 0], 0.62, 0.5);

  const prims: Prim[] = [];
  const y0 = -H / 2;
  const y1 = H / 2;
  const z0 = -r;
  const z1 = r;

  // ---- spine shell -------------------------------------------------------
  {
    const positions: Point[] = [];
    const colors: string[] = [];
    const indices: number[] = [];
    for (let i = 0; i <= SPINE_SEGMENTS; i += 1) {
      const a = (Math.PI * i) / SPINE_SEGMENTS;
      const x = -W / 2 - r * Math.sin(a);
      const z = r * Math.cos(a);
      const normal: Vec3 = [-Math.sin(a), 0, Math.cos(a)];
      const joint = clamp(a / 0.55, 0, 1);
      const top = project([x, y0, z]);
      const bottom = project([x, y1, z]);
      const topColor = css(spineColorAt(base, normal, viewDir([x, y0, z]), 0, joint));
      const bottomColor = css(spineColorAt(base, normal, viewDir([x, y1, z]), 1, joint));
      positions.push(top, bottom);
      colors.push(topColor, bottomColor);
      if (i > 0) {
        const k = (i - 1) * 2;
        indices.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
      }
    }
    prims.push({ kind: 'mesh', positions, colors, indices });

    // Tail: the covering turns in at the foot and sits in its own shadow.
    const tail: Point[] = [];
    const tailShadow: Point[] = [];
    for (let i = 0; i <= SPINE_SEGMENTS; i += 1) {
      const a = (Math.PI * i) / SPINE_SEGMENTS;
      const x = -W / 2 - r * Math.sin(a);
      const z = r * Math.cos(a);
      tail.push(project([x, y1 - 0.014, z]));
      tailShadow.push(project([x, y1, z]));
    }
    prims.push({
      kind: 'fill',
      points: [...tail, ...tailShadow.slice().reverse()],
      color: 'rgba(0,0,0,0.34)',
    });
    prims.push({
      kind: 'line',
      points: tailShadow,
      color: 'rgba(0,0,0,0.5)',
      width: 0.8,
    });
  }

  // ---- head: covering over the spine curve, then the recessed page block --
  {
    const arc: Point[] = [];
    const discBase = scaleRgb(covering, 1.02);
    for (let i = 0; i <= SPINE_SEGMENTS; i += 1) {
      const a = (Math.PI * i) / SPINE_SEGMENTS;
      arc.push(
        project([-W / 2 - r * Math.sin(a), y0, r * Math.cos(a)]),
      );
    }
    prims.push({
      kind: 'fill',
      points: [project([-W / 2, y0, 0]), ...arc],
      color: css(discBase),
    });
    prims.push({
      kind: 'line',
      points: arc,
      color: 'rgba(255,242,218,0.24)',
      width: 0.7,
    });

    // Covering turn-in over both boards: the full head area, later framed by
    // the board edges so the page block reads as recessed.
    const head = [
      project([-W / 2, y0, z0]),
      project([W / 2, y0, z0]),
      project([W / 2, y0, z1]),
      project([-W / 2, y0, z1]),
    ];
    prims.push({ kind: 'fill', points: head, color: css(covering) });

    const px0 = -W / 2 + 0.016;
    const px1 = W / 2 - PAD_X;
    const pz0 = z0 + PAD_Z;
    const pz1 = z1 - PAD_Z;
    const py = y0 + PAD_Y * 0.4;

    // Pages sit below the covering, inside the squares.
    prims.push({
      kind: 'fill',
      points: [
        project([px0, py, pz0]),
        project([px1, py, pz0]),
        project([px1, py, pz1]),
        project([px0, py, pz1]),
      ],
      color: css(pageTop),
    });

    // Page striations run from the spine to the fore edge.
    for (let i = 1; i < 9; i += 1) {
      const t = i / 9;
      const z = pz0 + (pz1 - pz0) * t;
      prims.push({
        kind: 'line',
        points: [project([px0, py, z]), project([px1, py, z])],
        color: 'rgba(92,70,44,0.38)',
        width: 1,
      });
    }

    // Gutter shadow along the spine.
    const gutter = 9;
    for (let i = 0; i < gutter; i += 1) {
      const t0 = i / gutter;
      const t1 = (i + 1) / gutter;
      const xa = px0 + (px1 - px0) * 0.075 * t0;
      const xb = px0 + (px1 - px0) * 0.075 * t1;
      prims.push({
        kind: 'fill',
        points: [
          project([xa, py, pz0]),
          project([xb, py, pz0]),
          project([xb, py, pz1]),
          project([xa, py, pz1]),
        ],
        color: `rgba(38,22,9,${(0.42 * (1 - t1) ** 1.5).toFixed(3)})`,
      });
    }

    // Board edges frame the pages: drawn after them, so the covering occludes
    // the page edges and the block reads as sitting inside the boards.
    const frame = css(scaleRgb(covering, 0.92));
    const frameDark = css(scaleRgb(covering, 0.74));
    const bands: { x0: number; x1: number; z0: number; z1: number; color: string }[] = [
      { x0: px0, x1: px1, z0: pz1, z1, color: frame },
      { x0: px0, x1: px1, z0, z1: pz0, color: frameDark },
      { x0: -W / 2, x1: px0, z0, z1, color: frameDark },
      { x0: px1, x1: W / 2, z0, z1, color: frame },
    ];
    for (const band of bands) {
      prims.push({
        kind: 'fill',
        points: [
          project([band.x0, y0, band.z0]),
          project([band.x1, y0, band.z0]),
          project([band.x1, y0, band.z1]),
          project([band.x0, y0, band.z1]),
        ],
        color: band.color,
      });
    }

    // A dark seam where the covering folds down onto the page block.
    prims.push({
      kind: 'line',
      points: [project([px0, y0, pz1]), project([px1, y0, pz1])],
      color: 'rgba(24,14,6,0.45)',
      width: 0.7,
    });
    prims.push({
      kind: 'line',
      points: [project([px0, y0, pz0]), project([px1, y0, pz0])],
      color: 'rgba(20,12,6,0.35)',
      width: 0.7,
    });

    // Headband tucked against the spine at the head.
    prims.push({
      kind: 'fill',
      points: [
        project([px0 + 0.003, y0 - 0.002, pz0 + 0.02]),
        project([px0 + 0.008, y0 - 0.002, pz0 + 0.02]),
        project([px0 + 0.008, y0 - 0.002, pz1 - 0.02]),
        project([px0 + 0.003, y0 - 0.002, pz1 - 0.02]),
      ],
      color: 'rgba(208,174,120,0.55)',
    });

    // Board edges separate the covering from the jacket and the page block.
    prims.push({
      kind: 'line',
      points: [project([-W / 2, y0, z0]), project([W / 2, y0, z0])],
      color: 'rgba(255,240,214,0.16)',
      width: 0.7,
    });
  }

  // ---- front cover -------------------------------------------------------
  {
    const positions: Point[] = [];
    const uvs: [number, number][] = [];
    const indices: number[] = [];
    for (let row = 0; row <= COVER_ROWS; row += 1) {
      for (let col = 0; col <= COVER_COLS; col += 1) {
        const u = col / COVER_COLS;
        const v = row / COVER_ROWS;
        positions.push(
          project([-W / 2 + u * W, y0 + v * H, z1]),
        );
        uvs.push([u, v]);
      }
    }
    for (let row = 0; row < COVER_ROWS; row += 1) {
      for (let col = 0; col < COVER_COLS; col += 1) {
        const a = row * (COVER_COLS + 1) + col;
        const b = a + 1;
        const c = a + COVER_COLS + 1;
        const d = c + 1;
        indices.push(a, b, c, b, d, c);
      }
    }
    prims.push({
      kind: 'textured',
      positions,
      uvs,
      indices,
      color: css(scaleRgb(base, 0.85)),
    });

    // Hinge groove: a soft dark band where the board meets the spine.
    const hinge = 10;
    for (let i = 0; i < hinge; i += 1) {
      const t0 = i / hinge;
      const t1 = (i + 1) / hinge;
      const xa = -W / 2 + W * 0.07 * t0;
      const xb = -W / 2 + W * 0.07 * t1;
      prims.push({
        kind: 'fill',
        points: [
          project([xa, y0, z1]),
          project([xb, y0, z1]),
          project([xb, y1, z1]),
          project([xa, y1, z1]),
        ],
        color: `rgba(0,0,0,${(0.36 * (1 - t1) ** 1.8).toFixed(3)})`,
      });
    }

    // Base shade so the jacket sits on the shelf rather than floating.
    const baseBands = 8;
    for (let i = 0; i < baseBands; i += 1) {
      const t0 = i / baseBands;
      const t1 = (i + 1) / baseBands;
      const ya = y1 - H * 0.12 * (1 - t0);
      const yb = y1 - H * 0.12 * (1 - t1);
      prims.push({
        kind: 'fill',
        points: [
          project([-W / 2, ya, z1]),
          project([W / 2, ya, z1]),
          project([W / 2, yb, z1]),
          project([-W / 2, yb, z1]),
        ],
        color: `rgba(0,0,0,${(0.26 * t1 ** 1.7).toFixed(3)})`,
      });
    }

    // The jacket's top edge is the front board lip: a lit rim with a shallow
    // shadow below it, drawn after the jacket so it reads as a board edge.
    prims.push({
      kind: 'line',
      points: [project([-W / 2, y0, z1]), project([W / 2, y0, z1])],
      color: 'rgba(255,243,219,0.34)',
      width: 0.8,
    });
    prims.push({
      kind: 'line',
      points: [project([-W / 2, y0 + 0.006, z1]), project([W / 2, y0 + 0.006, z1])],
      color: 'rgba(0,0,0,0.34)',
      width: 1,
    });
    prims.push({
      kind: 'line',
      points: [project([-W / 2, y1, z1]), project([W / 2, y1, z1])],
      color: 'rgba(0,0,0,0.4)',
      width: 1,
    });

    // Lit shoulder where the spine meets the front board.
    prims.push({
      kind: 'line',
      points: [project([-W / 2, y0, z1]), project([-W / 2, y1, z1])],
      color: 'rgba(255,244,222,0.22)',
      width: 0.8,
    });
  }

  // ---- contact shadow on the shelf --------------------------------------
  {
    const footprint: Point[] = [];
    for (let i = 0; i <= SPINE_SEGMENTS; i += 1) {
      const a = (Math.PI * i) / SPINE_SEGMENTS;
      footprint.push(
        project([-W / 2 - r * Math.sin(a), y1, r * Math.cos(a)]),
      );
    }
    footprint.push(project([W / 2, y1, z0]));
    footprint.push(project([W / 2, y1, z1]));
    prims.push({
      kind: 'softShadow',
      points: footprint,
      color: 'rgba(0,0,0,0.52)',
      blur: Math.max(2, width * 0.05),
    });
  }

  // ---- fit the projected object to the cell width -----------------------
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const prim of prims) {
    const pts =
      prim.kind === 'line' || prim.kind === 'fill' || prim.kind === 'softShadow'
        ? prim.points
        : prim.positions;
    for (const point of pts) {
      minX = Math.min(minX, point.x);
      minY = Math.min(minY, point.y);
      maxX = Math.max(maxX, point.x);
      maxY = Math.max(maxY, point.y);
    }
  }
  const margin = 1;
  const scale = (width - margin * 2) / Math.max(0.001, maxX - minX);
  const basePad = 6;
  const tx = margin - minX * scale;
  const ty = -minY * scale;
  const height = (maxY - minY) * scale + basePad;

  const map = (point: Point): Point => ({ x: point.x * scale + tx, y: point.y * scale + ty });
  for (const prim of prims) {
    if (prim.kind === 'line' || prim.kind === 'fill' || prim.kind === 'softShadow') {
      prim.points = prim.points.map(map);
    } else {
      prim.positions = prim.positions.map(map);
    }
  }

  // Ground the book first, under every other primitive.
  const shadow = prims.pop();
  if (shadow) prims.unshift(shadow);

  return { width, height, prims };
}
