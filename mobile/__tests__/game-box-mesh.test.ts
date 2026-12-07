import {
  boxDimensions,
  boxPrintFamily,
  buildBoxPrint,
  buildGameBay,
  planGameBay,
  type BoxArt,
  type BoxPrim,
  type BoxPrint,
  type BoxSpec,
  type GameBayItem,
  type GameBayMode,
} from '../src/shelves/gameBoxMesh';

const DEG = Math.PI / 180;

const ART: BoxArt = {
  base: '#123b46',
  accent: '#e07a4f',
  ink: '#f2dfb9',
  printSeed: 12,
};

const FAMILIES: BoxPrint[] = ['bands', 'orbit', 'blocks', 'grid', 'arcs'];

function spec(overrides: Partial<BoxSpec> = {}): BoxSpec {
  return {
    id: 'box-1',
    width: 1,
    height: 1,
    depth: 0.22,
    art: ART,
    ...overrides,
  };
}

function build(
  specs: BoxSpec[] = [spec()],
  overrides: Partial<Parameters<typeof buildGameBay>[0]> = {},
) {
  return buildGameBay({
    specs,
    width: 320,
    camera: { yaw: 20 * DEG, pitch: 20 * DEG },
    maxHeight: 300,
    ...overrides,
  });
}

function pointsOf(prim: BoxPrim) {
  if (prim.kind === 'line' || prim.kind === 'fill' || prim.kind === 'softShadow') {
    return prim.points;
  }
  return prim.positions;
}

type Textured = Extract<BoxPrim, { kind: 'textured' }>;

function textured(scene: ReturnType<typeof buildGameBay>): Textured[] {
  return scene.prims.filter((prim): prim is Textured => prim.kind === 'textured');
}

function fills(scene: ReturnType<typeof buildGameBay>) {
  return scene.prims.filter(
    (prim): prim is Extract<BoxPrim, { kind: 'fill' }> => prim.kind === 'fill',
  );
}

function rgbOf(hex: string): string {
  const value = Number.parseInt(hex.replace('#', ''), 16);
  return `rgb(${(value >> 16) & 0xff},${(value >> 8) & 0xff},${value & 0xff})`;
}

describe('buildBoxPrint', () => {
  it('starts with the print field and keeps every shape on the face', () => {
    for (const print of FAMILIES) {
      const shapes = buildBoxPrint({ ...ART, print }, 9);
      expect(shapes.length).toBeGreaterThan(2);
      expect(shapes[0].color).toBe(rgbOf(ART.base));
      expect(shapes[0].points).toEqual([
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ]);
      for (const shape of shapes) {
        expect(shape.color).toMatch(/^rgba?\(/);
        for (const [u, v] of shape.points) {
          expect(u).toBeGreaterThanOrEqual(0);
          expect(u).toBeLessThanOrEqual(1);
          expect(v).toBeGreaterThanOrEqual(0);
          expect(v).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it('uses the palette accent on every family', () => {
    for (const print of FAMILIES) {
      const shapes = buildBoxPrint({ ...ART, print }, 3);
      expect(shapes.some((shape) => shape.color === rgbOf(ART.accent))).toBe(true);
    }
  });

  it('is deterministic and varies with the seed', () => {
    const first = buildBoxPrint({ ...ART, print: 'bands' }, 4);
    const second = buildBoxPrint({ ...ART, print: 'bands' }, 4);
    const other = buildBoxPrint({ ...ART, print: 'bands' }, 5);
    expect(second).toEqual(first);
    expect(other).not.toEqual(first);

    const orbitA = buildBoxPrint({ ...ART, print: 'orbit' }, 2);
    const orbitB = buildBoxPrint({ ...ART, print: 'orbit' }, 3);
    expect(orbitA).not.toEqual(orbitB);
  });

  it('picks a family from the seed when none is given', () => {
    expect(boxPrintFamily({ ...ART, print: 'grid' }, 0)).toBe('grid');
    const chosen = new Set<BoxPrint>();
    for (let seed = 0; seed < 10; seed += 1) {
      const family = boxPrintFamily(ART, seed);
      expect(FAMILIES).toContain(family);
      chosen.add(family);
    }
    expect(chosen.size).toBe(5);
  });

  it('handles unreadable colours without throwing', () => {
    const shapes = buildBoxPrint(
      { base: 'nope', accent: 'nope', ink: '', print: 'blocks' },
      1,
    );
    expect(shapes.length).toBeGreaterThan(5);
    for (const shape of shapes) expect(shape.color).toMatch(/^rgba?\(/);
  });
});

describe('boxDimensions', () => {
  it('keeps the edition volume and uses the cover aspect for the face', () => {
    const square = boxDimensions({
      lengthMm: 300,
      widthMm: 300,
      depthMm: 70,
      coverAspect: 1,
    });
    expect(square.width).toBeCloseTo(300, 5);
    expect(square.height).toBeCloseTo(300, 5);
    expect(square.depth).toBeCloseTo(70, 5);
    expect(square.width * square.height * square.depth).toBeCloseTo(300 * 300 * 70, 3);

    const portrait = boxDimensions({
      lengthMm: 300,
      widthMm: 300,
      depthMm: 70,
      coverAspect: 0.65,
    });
    expect(portrait.width / portrait.height).toBeCloseTo(0.65, 5);
    expect(portrait.width * portrait.height * portrait.depth).toBeCloseTo(300 * 300 * 70, 3);
  });

  it('clamps odd cover aspects and very thick or thin boxes', () => {
    const clampedWide = boxDimensions({
      lengthMm: 300, widthMm: 300, depthMm: 70, coverAspect: 4,
    });
    const wide = boxDimensions({
      lengthMm: 300, widthMm: 300, depthMm: 70, coverAspect: 1.4,
    });
    expect(clampedWide.height).toBeCloseTo(wide.height, 8);

    const clampedThick = boxDimensions({
      lengthMm: 300, widthMm: 300, depthMm: 900, coverAspect: 1,
    });
    const thick = boxDimensions({
      lengthMm: 300, widthMm: 300, depthMm: 135, coverAspect: 1,
    });
    expect(clampedThick.depth / clampedThick.height).toBeCloseTo(
      thick.depth / thick.height,
      8,
    );
    expect(clampedThick.depth / clampedThick.height).toBeCloseTo(0.45, 8);

    const thin = boxDimensions({
      lengthMm: 300, widthMm: 300, depthMm: 1, coverAspect: 1,
    });
    expect(thin.depth / thin.height).toBeCloseTo(0.12, 8);
  });
});

describe('buildGameBay fitting', () => {
  it('returns an empty bay with the requested size', () => {
    const scene = build([], { width: 300, maxHeight: 120 });
    expect(scene.prims).toEqual([]);
    expect(scene.hits).toEqual([]);
    expect(scene.width).toBe(300);
    expect(scene.height).toBe(120);

    const natural = build([], { width: 300, maxHeight: undefined });
    expect(natural.height).toBe(150);
  });

  it('fits every primitive inside the canvas and grounds the scene', () => {
    const scene = build();
    expect(scene.width).toBe(320);
    expect(scene.height).toBe(300);
    expect(scene.prims[0].kind).toBe('softShadow');

    for (const prim of scene.prims) {
      for (const point of pointsOf(prim)) {
        expect(Number.isFinite(point.x)).toBe(true);
        expect(Number.isFinite(point.y)).toBe(true);
        expect(point.x).toBeGreaterThanOrEqual(0);
        expect(point.x).toBeLessThanOrEqual(scene.width + 0.01);
        expect(point.y).toBeGreaterThanOrEqual(0);
        expect(point.y).toBeLessThanOrEqual(scene.height + 0.01);
      }
    }
  });

  it('lets the height follow the content or caps it and bottom-aligns', () => {
    const natural = build([spec()], { maxHeight: undefined });
    expect(natural.height).not.toBe(300);
    expect(natural.height).toBeGreaterThan(0);

    const capped = build([spec()], { maxHeight: 120 });
    expect(capped.height).toBe(120);
    const lows = capped.prims
      .flatMap(pointsOf)
      .map((point) => point.y);
    expect(Math.max(...lows)).toBeCloseTo(117, 0);

    const small = build([spec()], { width: 160, maxHeight: 300 });
    expect(small.width).toBe(160);
  });

  it('centres a bay narrower than its canvas', () => {
    const scene = build([spec({ width: 0.3, depth: 0.08 })], { width: 420, maxHeight: 300 });
    const points = scene.prims.flatMap(pointsOf);
    const minX = Math.min(...points.map((point) => point.x));
    const maxX = Math.max(...points.map((point) => point.x));
    expect(minX).toBeGreaterThan(40);
    expect(420 - maxX).toBeGreaterThan(40);
    expect(Math.abs(420 - maxX - minX)).toBeLessThan(1);
  });

  it('tolerates short and invalid colours', () => {
    const scene = build([
      spec({ art: { base: '#abc', accent: 'not-a-colour', ink: '', print: 'bands' } }),
    ]);
    expect(scene.prims.length).toBeGreaterThan(10);
    expect(textured(scene)).toHaveLength(1);
  });
});

describe('buildGameBay faces', () => {
  it('textures only the front cover and tags it with the box id', () => {
    const scene = build();
    expect(textured(scene)).toHaveLength(1);
    const cover = textured(scene)[0];
    expect(cover.texture).toBe('box-1');
    expect(cover.uvs[0]).toEqual([0, 0]);
    expect(cover.uvs[cover.uvs.length - 1]).toEqual([1, 1]);
    expect(cover.indices.length % 3).toBe(0);
    for (const index of cover.indices) {
      expect(index).toBeGreaterThanOrEqual(0);
      expect(index).toBeLessThan(cover.positions.length);
    }
  });

  it('culls the front cover from behind and shows printed edges instead', () => {
    const back = build([spec()], { camera: { yaw: 170 * DEG, pitch: 18 * DEG } });
    expect(textured(back)).toHaveLength(0);
    const pale = fills(back).filter((prim) => prim.color.includes('240,232,212'));
    expect(pale.length).toBeGreaterThan(0);
  });

  it('prints the palette motif on every exposed edge', () => {
    const scene = build();
    const shapes = buildBoxPrint(ART, ART.printSeed as number);
    const accent = rgbOf(ART.accent);
    expect(fills(scene).some((prim) => prim.color === accent)).toBe(true);
    expect(fills(scene).length).toBeGreaterThan(shapes.length);
  });

  it('carries the right cover id into a mixed bay', () => {
    const scene = build([
      spec({ id: 'a', x: -0.7, art: { ...ART, printSeed: 1 } }),
      spec({ id: 'b', x: 0.7, art: { ...ART, printSeed: 2 } }),
    ]);
    const ids = new Set(textured(scene).map((prim) => prim.texture));
    expect(ids).toEqual(new Set(['a', 'b']));
    expect(scene.prims.filter((prim) => prim.kind === 'softShadow')).toHaveLength(2);
  });

  it('tags prims with their box and returns touch targets', () => {
    const scene = build([
      spec({ id: 'a', x: -0.7 }),
      spec({ id: 'b', x: 0.7 }),
    ]);
    expect(new Set(scene.prims.map((prim) => prim.owner))).toEqual(new Set(['a', 'b']));
    expect(scene.hits.map((hit) => hit.id).sort()).toEqual(['a', 'b']);
    for (const hit of scene.hits) {
      expect(hit.x).toBeGreaterThanOrEqual(0);
      expect(hit.y).toBeGreaterThanOrEqual(0);
      expect(hit.x + hit.width).toBeLessThanOrEqual(scene.width + 0.01);
      expect(hit.y + hit.height).toBeLessThanOrEqual(scene.height + 0.01);
      expect(hit.width).toBeGreaterThan(4);
      expect(hit.height).toBeGreaterThan(4);
    }
  });

  it('lays a flat box cover-up with one ground shadow', () => {
    const scene = build(
      [
        spec({ id: 'bottom', mode: 'flat', y: 0 }),
        spec({ id: 'top', mode: 'flat', y: -0.22 }),
      ],
      {
        camera: { yaw: 18 * DEG, pitch: 30 * DEG },
        maxHeight: 260,
      },
    );
    expect(textured(scene).length).toBeGreaterThan(0);
    expect(scene.prims.filter((prim) => prim.kind === 'softShadow')).toHaveLength(1);
  });

  it('handles turn and lean without non-finite points', () => {
    const scene = build([
      spec({ turn: 6 * DEG, lean: 5 * DEG }),
      spec({ id: 'b', x: 0.8, turn: -8 * DEG, lean: 2 * DEG }),
    ]);
    for (const prim of scene.prims) {
      for (const point of pointsOf(prim)) {
        expect(Number.isFinite(point.x)).toBe(true);
        expect(Number.isFinite(point.y)).toBe(true);
      }
    }
  });

  it('never emits a text or label primitive', () => {
    const scene = build([spec(), spec({ id: 'b', x: 0.8 })]);
    const kinds = new Set(scene.prims.map((prim) => prim.kind));
    expect(kinds).toEqual(new Set(['softShadow', 'fill', 'textured', 'line']));
  });
});

const ITEMS: GameBayItem[] = [
  {
    id: 'large',
    title: 'Large Game',
    lengthMm: 300,
    widthMm: 300,
    depthMm: 70,
    coverAspect: 1,
    art: { ...ART, printSeed: 1 },
  },
  {
    id: 'portrait',
    title: 'Portrait Game',
    lengthMm: 220,
    widthMm: 290,
    depthMm: 50,
    coverAspect: 0.72,
    art: { ...ART, printSeed: 2 },
  },
  {
    id: 'small',
    title: 'Small Game',
    lengthMm: 180,
    widthMm: 240,
    depthMm: 40,
    coverAspect: 0.8,
    art: { ...ART, printSeed: 3 },
  },
  {
    id: 'tiny',
    title: 'Tiny Game',
    lengthMm: 140,
    widthMm: 180,
    depthMm: 30,
    coverAspect: 0.9,
    art: { ...ART, printSeed: 4 },
  },
];

describe('planGameBay', () => {
  const modes: GameBayMode[] = ['faceOut', 'spineRow', 'flatStack', 'lean', 'stackDisplay'];

  it('is deterministic for one seed', () => {
    expect(planGameBay(ITEMS, 42, 'faceOut')).toEqual(planGameBay(ITEMS, 42, 'faceOut'));
  });

  it('changes the camera or pose when the seed changes', () => {
    const first = planGameBay(ITEMS, 1, 'faceOut');
    const second = planGameBay(ITEMS, 2, 'faceOut');
    expect(JSON.stringify(second)).not.toBe(JSON.stringify(first));
  });

  it('draws a camera inside the lab range', () => {
    for (const mode of modes) {
      const plan = planGameBay(ITEMS, 7, mode);
      expect(Math.abs(plan.camera.yaw)).toBeGreaterThanOrEqual(13 * DEG);
      expect(Math.abs(plan.camera.yaw)).toBeLessThanOrEqual(28 * DEG);
      expect(plan.camera.pitch).toBeGreaterThanOrEqual(16 * DEG);
      expect(plan.camera.pitch).toBeLessThanOrEqual(35 * DEG);
      expect(plan.camera.distanceFactor).toBeGreaterThanOrEqual(2.8);
      expect(plan.camera.distanceFactor).toBeLessThanOrEqual(3.3);
      expect(plan.mode).toBe(mode);
    }
  });

  it('normalises the tallest box to one and keeps every dimension positive', () => {
    const plan = planGameBay(ITEMS, 11, 'faceOut');
    expect(Math.max(...plan.specs.map((item) => item.height))).toBeCloseTo(1, 6);
    for (const item of plan.specs) {
      expect(item.width).toBeGreaterThan(0);
      expect(item.height).toBeGreaterThan(0);
      expect(item.depth).toBeGreaterThan(0);
    }
  });

  it('fans covers out without hiding any of them', () => {
    const plan = planGameBay(ITEMS, 4, 'faceOut');
    expect(plan.specs).toHaveLength(3);
    const yaw = plan.camera.yaw;
    for (const item of plan.specs) {
      const relative = (item.turn ?? 0) - yaw;
      expect(Math.abs(relative)).toBeLessThan(15 * DEG);
      expect(Math.abs(Math.cos(relative))).toBeGreaterThan(0.7);
    }
    expect(plan.specs[0].turn).not.toBe(plan.specs[2].turn);
    expect(plan.specs.every((item) => (item.mode ?? 'upright') === 'upright')).toBe(true);
  });

  it('turns a row without losing the covers', () => {
    const plan = planGameBay(ITEMS, 5, 'spineRow');
    expect(plan.specs).toHaveLength(4);
    const yaw = plan.camera.yaw;
    const turned = plan.specs.filter(
      (item) => Math.abs((item.turn ?? 0) - yaw) > 25 * DEG,
    );
    expect(turned.length).toBeGreaterThanOrEqual(1);
    for (const item of plan.specs) {
      expect(Math.abs(Math.cos((item.turn ?? 0) - yaw))).toBeGreaterThan(0.5);
    }
    const x = plan.specs.map((item) => item.x ?? 0);
    for (let index = 1; index < x.length; index += 1) {
      expect(x[index]).toBeGreaterThan(x[index - 1]);
    }
  });

  it('keeps all five games on a wide shelf', () => {
    const five = [
      ...ITEMS,
      {
        id: 'fifth',
        title: 'Fifth Game',
        lengthMm: 120,
        widthMm: 160,
        depthMm: 25,
        coverAspect: 1,
        art: { ...ART, printSeed: 5 },
      },
    ];
    const plan = planGameBay(five, 12);
    expect(plan.mode).toBe('spineRow');
    expect(plan.specs).toHaveLength(5);
  });

  it('stacks flat boxes in a fan so every cover keeps an edge', () => {
    const plan = planGameBay(ITEMS, 6, 'flatStack');
    expect(plan.specs).toHaveLength(3);
    expect(plan.specs.every((item) => item.mode === 'flat')).toBe(true);
    const ys = plan.specs.map((item) => item.y ?? 0);
    expect(ys.filter((value) => Math.abs(value) < 1e-9)).toHaveLength(1);
    expect(new Set(ys).size).toBe(3);
    const stacked = [...plan.specs].sort((a, b) => (b.y ?? 0) - (a.y ?? 0));
    expect(stacked[0].x ?? 0).toBeLessThan(0);
    expect(stacked[1].x ?? 0).toBeGreaterThan(0);
    expect(stacked[2].x ?? 0).toBeLessThan(0);
    const turns = plan.specs.map((item) => item.turn ?? 0);
    expect(Math.max(...turns.map(Math.abs))).toBeLessThan(10 * DEG);
    expect(new Set(turns.map((turn) => turn.toFixed(3))).size).toBe(3);

    const scene = buildGameBay({
      specs: plan.specs,
      width: 320,
      camera: plan.camera,
      maxHeight: 280,
    });
    expect(scene.prims.filter((prim) => prim.kind === 'softShadow')).toHaveLength(1);
    expect(scene.prims.some((prim) => prim.kind === 'textured')).toBe(true);
  });

  it('keeps a cover visible in every curated pose', () => {
    for (const mode of modes) {
      const plan = planGameBay(ITEMS.slice(0, 3), 21, mode);
      expect(plan.specs.length).toBe(3);
      const yaw = plan.camera.yaw;
      for (const item of plan.specs) {
        if (item.mode === 'flat') continue;
        expect(Math.abs(Math.cos((item.turn ?? 0) - yaw))).toBeGreaterThan(0.5);
      }
    }
  });

  it('puts every box in a stepped three-quarter profile', () => {
    const plan = planGameBay(ITEMS, 8, 'lean');
    expect(plan.specs).toHaveLength(3);
    const yaw = plan.camera.yaw;
    const angles = plan.specs.map((item) => ((item.turn ?? 0) - yaw) / DEG);
    for (const angle of angles) {
      expect(angle).toBeGreaterThan(15);
      expect(angle).toBeLessThan(50);
      expect(Math.cos(angle * DEG)).toBeGreaterThan(0.6);
    }
    expect(new Set(angles.map((angle) => angle.toFixed(2))).size).toBe(3);
    for (const item of plan.specs) {
      expect(item.lean ?? 0).toBeGreaterThan(0);
    }
  });

  it('stands the largest game beside a sideways stack', () => {
    const plan = planGameBay(ITEMS, 9, 'stackDisplay');
    expect(plan.specs).toHaveLength(3);
    const upright = plan.specs.filter((item) => (item.mode ?? 'upright') === 'upright');
    const flats = plan.specs.filter((item) => item.mode === 'flat');
    expect(upright).toHaveLength(1);
    expect(flats).toHaveLength(2);
    expect(upright[0].id).toBe('large');
    const hero = upright[0];
    const yaw = plan.camera.yaw;
    expect(Math.abs(Math.cos((hero.turn ?? 0) - yaw))).toBeGreaterThan(0.9);

    const stacked = [...flats].sort((a, b) => (b.y ?? 0) - (a.y ?? 0));
    expect(stacked[0].x ?? 0).toBeLessThan(stacked[1].x ?? 0);
    expect(hero.x ?? 0).toBeGreaterThan(Math.max(...flats.map((item) => item.x ?? 0)));
    for (const flat of flats) {
      expect(Math.abs(flat.turn ?? 0)).toBeLessThan(10 * DEG);
    }
  });

  it('works for a single box in every mode', () => {
    for (const mode of modes) {
      const plan = planGameBay([ITEMS[0]], 3, mode);
      expect(plan.specs).toHaveLength(1);
      expect(Number.isFinite(plan.camera.yaw)).toBe(true);
    }
  });

  it('chooses a mode itself when none is given', () => {
    const chosen = new Set<string>();
    const three = ITEMS.slice(0, 3);
    for (let seed = 1; seed <= 30; seed += 1) {
      const plan = planGameBay(three, seed);
      expect(modes).toContain(plan.mode);
      expect(plan.specs.length).toBeGreaterThan(0);
      chosen.add(plan.mode);
    }
    expect(chosen.size).toBeGreaterThanOrEqual(3);
  });
});
