import {
  dimensionsFromBox,
  GAME_BAY_GAP_PX,
  planGameShelf,
  type GameShelfInput,
} from '../src/shelves/gameShelf';

function input(
  id: string,
  lengthMm: number,
  widthMm: number,
  depthMm: number,
  coverAspect?: number,
): GameShelfInput {
  return { id, lengthMm, widthMm, depthMm, coverAspect };
}

describe('dimensionsFromBox', () => {
  it('uses a standard box when dimensions are missing', () => {
    expect(dimensionsFromBox(undefined)).toEqual({
      lengthMm: 305,
      widthMm: 305,
      depthMm: 70,
    });
  });
});

describe('planGameShelf', () => {
  it('makes the biggest box the hero and keeps a small box small', () => {
    const plan = planGameShelf(
      [
        input('gloom', 305, 305, 190),
        input('brass', 300, 300, 70),
        input('coloretto', 119, 94, 20),
      ],
      318,
      200,
    );

    expect(plan.hero.id).toBe('gloom');
    expect(plan.spines.map((item) => item.id)).toEqual(['brass']);
    expect(plan.smalls.map((item) => item.id)).toEqual(['coloretto']);
    expect(plan.hero.height).toBeGreaterThan(plan.spines[0].height);
    expect(plan.hero.height).toBeLessThanOrEqual(200);
    expect(plan.width).toBeLessThanOrEqual(318);
    expect(plan.smalls[0].height).toBeLessThan(plan.hero.height);
  });

  it('turns a long cover into a landscape face', () => {
    const plan = planGameShelf([input('power', 370, 272, 56, 1.36)], 318, 200);

    expect(plan.hero.id).toBe('power');
    expect(plan.hero.width).toBeGreaterThan(plan.hero.height);
  });

  it('uses the cover aspect instead of the box aspect', () => {
    const plan = planGameShelf([input('stormlight', 305, 305, 80, 0.62)], 318, 200);

    expect(plan.hero.width / plan.hero.height).toBeCloseTo(0.62, 5);
    expect(plan.hero.width).toBeLessThan(plan.hero.height);
  });

  it('keeps a card box small instead of scaling it to the whole bay', () => {
    const plan = planGameShelf([input('coloretto', 119, 94, 20)], 318, 200);

    expect(plan.hero.height).toBeLessThan(90);
    expect(plan.height).toBe(plan.hero.height);
  });

  it('adds a stack when three boxes leave two similar widths', () => {
    const plan = planGameShelf(
      [
        input('gloom', 305, 305, 190),
        input('power', 370, 272, 56),
        input('ticket', 297, 297, 71),
      ],
      318,
      200,
    );

    expect(plan.stack).toBeDefined();
    expect(plan.spines).toHaveLength(0);
    expect(plan.stack?.top.id).toBe('ticket');
    expect(plan.stack?.edge.id).toBe('power');
  });

  it('adds a two-box stack for a five-item bay', () => {
    const plan = planGameShelf(
      [
        input('gloom', 305, 305, 190),
        input('brass', 300, 300, 70),
        input('power', 370, 272, 56),
        input('ticket', 297, 297, 71),
        input('coloretto', 119, 94, 20),
      ],
      318,
      200,
    );

    expect(plan.stack).toBeDefined();
    expect(plan.stack?.top.id).toBe('brass');
    expect(plan.stack?.edge.id).toBe('ticket');
    expect(plan.spines.map((item) => item.id)).toEqual(['power']);
    expect(plan.smalls.map((item) => item.id)).toEqual(['coloretto']);
    expect(plan.width).toBeLessThanOrEqual(318);
    expect(plan.height).toBeLessThanOrEqual(200);
    expect(plan.stack?.height).toBe(
      (plan.stack?.top.height ?? 0) + (plan.stack?.edge.height ?? 0),
    );
  });

  it('shrinks the bay to fit a tall stack without distorting a box', () => {
    const plan = planGameShelf(
      [
        input('a', 305, 305, 70),
        input('b', 300, 300, 70),
        input('c', 297, 297, 70),
        input('d', 300, 300, 70),
        input('e', 300, 300, 71),
      ],
      250,
      160,
    );

    expect(plan.height).toBeLessThanOrEqual(160);
    expect(plan.width).toBeLessThanOrEqual(250);
    const expectedColumns = 1 + plan.spines.length + plan.smalls.length + (plan.stack ? 1 : 0);
    const gaps = Math.max(0, expectedColumns - 1) * GAME_BAY_GAP_PX;
    const columnWidths =
      plan.hero.width +
      plan.spines.reduce((sum, item) => sum + item.width, 0) +
      plan.smalls.reduce((sum, item) => sum + item.width, 0) +
      (plan.stack?.width ?? 0);
    expect(columnWidths + gaps).toBeCloseTo(plan.width, 5);
  });
});
