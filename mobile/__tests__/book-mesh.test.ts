import { buildBook, type Prim } from '../src/shelves/bookMesh';

function pointsOf(prim: Prim) {
  if (prim.kind === 'shadow') return [{ x: prim.cx, y: prim.cy }];
  if (prim.kind === 'line' || prim.kind === 'fill') return prim.points;
  return prim.positions;
}

describe('buildBook', () => {
  it('fits the whole book into the cell width', () => {
    const book = buildBook({ width: 90, aspect: 0.66, spineColor: '#1d3a56' });
    expect(book.width).toBe(90);
    expect(book.height).toBeGreaterThan(120);
    expect(book.height).toBeLessThan(200);

    for (const prim of book.prims) {
      for (const point of pointsOf(prim)) {
        expect(Number.isFinite(point.x)).toBe(true);
        expect(Number.isFinite(point.y)).toBe(true);
        expect(point.x).toBeGreaterThanOrEqual(0);
        expect(point.x).toBeLessThanOrEqual(book.width);
        expect(point.y).toBeGreaterThanOrEqual(0);
        expect(point.y).toBeLessThanOrEqual(book.height);
      }
    }
  });

  it('perspective-maps the jacket through a subdivided mesh', () => {
    const book = buildBook({ width: 90, aspect: 0.66 });
    const cover = book.prims.find((prim) => prim.kind === 'textured');
    expect(cover).toBeDefined();
    if (!cover || cover.kind !== 'textured') throw new Error('missing cover');

    expect(cover.positions.length).toBeGreaterThan(20);
    expect(cover.indices.length).toBeGreaterThan(cover.positions.length);
    expect(cover.indices.length % 3).toBe(0);
    for (const index of cover.indices) {
      expect(index).toBeGreaterThanOrEqual(0);
      expect(index).toBeLessThan(cover.positions.length);
    }
    for (const [u, v] of cover.uvs) {
      expect(u).toBeGreaterThanOrEqual(0);
      expect(u).toBeLessThanOrEqual(1);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it('draws a curved spine as one shaded mesh', () => {
    const book = buildBook({ width: 90, aspect: 0.66, spineColor: '#7b3a33' });
    const spine = book.prims.find(
      (prim) => prim.kind === 'mesh' && prim.colors.length === prim.positions.length,
    );
    expect(spine).toBeDefined();
    if (!spine || spine.kind !== 'mesh') throw new Error('missing spine');
    expect(spine.positions.length).toBeGreaterThan(30);
    expect(new Set(spine.colors).size).toBeGreaterThan(5);
  });

  it('rests the book on a soft contact shadow', () => {
    const book = buildBook({ width: 90, aspect: 0.66 });
    const shadow = book.prims[0];
    expect(shadow.kind).toBe('shadow');
    if (shadow.kind !== 'shadow') throw new Error('missing shadow');
    expect(shadow.ry).toBeGreaterThan(1);
    expect(shadow.cy).toBeGreaterThan(book.height * 0.9);
  });

  it('clamps odd aspects and tolerates unreadable spine colours', () => {
    const tooWide = buildBook({ width: 90, aspect: 3 });
    const narrow = buildBook({ width: 90, aspect: 0.1 });
    const square = buildBook({ width: 90, aspect: 1 });
    expect(tooWide.height).toBe(square.height);
    expect(narrow.height).toBe(buildBook({ width: 90, aspect: 0.55 }).height);
    expect(narrow.height).toBeGreaterThan(square.height);

    for (const spineColor of ['#abc', 'not-a-colour', '']) {
      const book = buildBook({ width: 60, aspect: 0.7, spineColor });
      expect(book.prims.length).toBeGreaterThan(10);
    }
  });
});
