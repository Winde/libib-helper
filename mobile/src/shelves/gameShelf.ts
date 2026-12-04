import type { BoxSize } from '../boxSizes';

/** A typical 305 mm box fills most of a bay at the reference scale. */
export const GAME_BAY_REFERENCE_SIZE = 220;
export const GAME_BAY_GAP_PX = 10;
export const MIN_SPINE_PX = 18;

export interface GameShelfDimensions {
  lengthMm: number;
  widthMm: number;
  depthMm: number;
}

export interface GameShelfInput extends GameShelfDimensions {
  id: string;
  /** Natural cover aspect (width / height), when the image is known. */
  coverAspect?: number;
}

export type GameShelfRole = 'hero' | 'spine' | 'small' | 'stackTop' | 'stackEdge';

export interface GameShelfPlacement {
  id: string;
  role: GameShelfRole;
  width: number;
  height: number;
}

export interface GameShelfStack {
  top: GameShelfPlacement;
  edge: GameShelfPlacement;
  width: number;
  height: number;
}

export interface GameShelfPlan {
  scale: number;
  width: number;
  height: number;
  hero: GameShelfPlacement;
  spines: GameShelfPlacement[];
  smalls: GameShelfPlacement[];
  stack?: GameShelfStack;
}

export function dimensionsFromBox(box?: BoxSize): GameShelfDimensions {
  return {
    lengthMm: box?.lengthMm && box.lengthMm > 0 ? box.lengthMm : 305,
    widthMm: box?.widthMm && box.widthMm > 0 ? box.widthMm : 305,
    depthMm: box?.depthMm && box.depthMm > 0 ? box.depthMm : 70,
  };
}

interface Profile extends GameShelfInput {
  coverAspect: number;
  size: number;
  faceWidthMm: number;
  faceHeightMm: number;
  volume: number;
}

function profileOf(item: GameShelfInput): Profile {
  // The registered dimensions decide how big the game is relative to its
  // neighbours. The cover's natural aspect decides the shape of the visible
  // face, so a portrait cover never gets a made-up square frame.
  const volume = item.lengthMm * item.widthMm * item.depthMm;
  const size = Math.cbrt(volume);
  const coverAspect = Math.min(1.8, Math.max(0.45, item.coverAspect ?? 0.72));
  return {
    ...item,
    volume,
    size,
    coverAspect,
    faceWidthMm: size * coverAspect,
    faceHeightMm: size,
  };
}

function byVolumeDesc(a: Profile, b: Profile): number {
  return b.volume - a.volume || a.id.localeCompare(b.id);
}

function chooseStackPair(
  items: Profile[],
): { top: Profile; edge: Profile; score: number; widthDiff: number } | undefined {
  let best: { top: Profile; edge: Profile; score: number; widthDiff: number } | undefined;
  for (let first = 0; first < items.length; first += 1) {
    for (let second = first + 1; second < items.length; second += 1) {
      const a = items[first];
      const b = items[second];
      const maxWidth = Math.max(a.faceWidthMm, b.faceWidthMm);
      const widthDiff = Math.abs(a.faceWidthMm - b.faceWidthMm) / Math.max(1, maxWidth);
      const top = a.volume >= b.volume ? a : b;
      const edge = top === a ? b : a;
      const score = widthDiff * 4 + (top.faceHeightMm + edge.depthMm) / 2000;
      if (!best || score < best.score) best = { top, edge, score, widthDiff };
    }
  }
  return best;
}

function placement(
  profile: Profile,
  role: GameShelfRole,
  width: number,
  height: number,
): GameShelfPlacement {
  return { id: profile.id, role, width, height };
}

/**
 * Chooses a realistic composition for one shelf bay and derives every size
 * from one pixels-per-millimetre factor. Nothing is stretched independently.
 */
export function planGameShelf(
  items: GameShelfInput[],
  innerWidth: number,
  maxHeight: number,
): GameShelfPlan {
  if (!items.length) {
    throw new Error('A shelf bay needs at least one item.');
  }

  const profiles = items.map(profileOf).sort(byVolumeDesc);
  const hero = profiles[0];
  const rest = profiles.slice(1);

  let spines: Profile[] = [];
  let smalls: Profile[] = [];
  let stackTop: Profile | undefined;
  let stackEdge: Profile | undefined;

  if (profiles.length >= 5) {
    // A five-item bay: hero, two spines, and a two-box stack. Pick the pair
    // with the closest face widths so the stack looks like two boxes of the
    // same size, then leave the bigger volume on top.
    const best = chooseStackPair(rest);
    if (best) {
      stackTop = best.top;
      stackEdge = best.edge;
      const used = new Set([stackTop.id, stackEdge.id]);
      spines = rest.filter((item) => !used.has(item.id)).slice(0, 2);
    }
  } else if (profiles.length === 4) {
    // Hero, two spines, one small face-out.
    spines = rest.slice(0, 2);
    smalls = [rest[rest.length - 1]];
  } else if (profiles.length === 3) {
    // If the two remaining boxes are close in width, show them as a stack;
    // otherwise two spines read better.
    const best = chooseStackPair(rest);
    if (best && best.widthDiff <= 0.35) {
      stackTop = best.top;
      stackEdge = best.edge;
    } else {
      spines = rest.slice(0, 2);
    }
  } else {
    spines = rest.slice(0, 2);
  }

  const stackWidthMm = stackTop && stackEdge
    ? Math.max(stackTop.faceWidthMm, stackEdge.faceWidthMm)
    : 0;

  const measure = (spineItems: Profile[], smallItems: Profile[]) => {
    const widthMm =
      hero.faceWidthMm +
      spineItems.reduce((sum, item) => sum + item.depthMm, 0) +
      smallItems.reduce((sum, item) => sum + item.faceWidthMm, 0) +
      stackWidthMm;
    const heightMm = Math.max(
      hero.faceHeightMm,
      ...spineItems.map((item) => item.size),
      ...smallItems.map((item) => item.faceHeightMm),
      stackTop && stackEdge ? stackTop.faceHeightMm + stackEdge.depthMm : 0,
    );
    const columns =
      1 + spineItems.length + smallItems.length + (stackTop && stackEdge ? 1 : 0);
    const gapPx = Math.max(0, columns - 1) * GAME_BAY_GAP_PX;
    const baseScale = maxHeight / GAME_BAY_REFERENCE_SIZE;
    const scale = Math.max(
      0.01,
      Math.min(
        baseScale,
        (innerWidth - gapPx) / Math.max(1, widthMm),
        maxHeight / Math.max(1, heightMm),
      ),
    );
    return { scale, gapPx };
  };

  // A spine narrower than a finger is not readable. Turn it into a small
  // face-out and re-solve the bay; the new face may change the fit again.
  let layout = measure(spines, smalls);
  for (let pass = 0; pass < 4; pass += 1) {
    const thin = spines.filter((item) => item.depthMm * layout.scale < MIN_SPINE_PX);
    if (!thin.length) break;
    spines = spines.filter((item) => !thin.includes(item));
    smalls = [...smalls, ...thin];
    layout = measure(spines, smalls);
  }
  const scale = layout.scale;
  const gapPx = layout.gapPx;

  const heroPlacement = placement(
    hero,
    'hero',
    hero.faceWidthMm * scale,
    hero.faceHeightMm * scale,
  );
  const spinePlacements = spines.map((item) =>
    placement(item, 'spine', item.depthMm * scale, item.size * scale),
  );
  const smallPlacements = smalls.map((item) =>
    placement(item, 'small', item.faceWidthMm * scale, item.faceHeightMm * scale),
  );

  let stack: GameShelfStack | undefined;
  if (stackTop && stackEdge) {
    const stackWidth = stackWidthMm * scale;
    const topWidth = stackTop.faceWidthMm * scale;
    const topHeight = stackTop.faceHeightMm * scale;
    const edgeHeight = stackEdge.depthMm * scale;
    stack = {
      top: placement(stackTop, 'stackTop', topWidth, topHeight),
      edge: placement(stackEdge, 'stackEdge', stackWidth, edgeHeight),
      width: stackWidth,
      height: topHeight + edgeHeight,
    };
  }

  return {
    scale,
    width:
      heroPlacement.width +
      spinePlacements.reduce((sum, item) => sum + item.width, 0) +
      smallPlacements.reduce((sum, item) => sum + item.width, 0) +
      (stack?.width ?? 0) +
      gapPx,
    height: Math.max(
      heroPlacement.height,
      ...spinePlacements.map((item) => item.height),
      ...smallPlacements.map((item) => item.height),
      stack?.height ?? 0,
    ),
    hero: heroPlacement,
    spines: spinePlacements,
    smalls: smallPlacements,
    stack,
  };
}
