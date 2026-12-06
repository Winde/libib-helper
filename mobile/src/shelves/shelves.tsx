import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { typeLabel, type CollectionItem, type CollectionStats } from '../collection';
import {
  COVER_COLORS,
  coverPalette,
  gameRoom,
  hash,
  room,
  type ShelfKind,
} from './look';
import {
  dimensionsFromBox,
  GAME_BAY_GAP_PX,
  planGameShelf,
  type GameShelfPlacement,
} from './gameShelf';
import { cachedSpineColor, loadSpineColor } from './spineColor';
import { styles } from './styles';

export function RoomBackground({ kind }: { kind: ShelfKind }) {
  const games = kind === 'games';
  return (
    <>
      <LinearGradient
        colors={
          games ? [gameRoom.top, gameRoom.middle, gameRoom.bottom] : [room.top, room.middle, room.bottom]
        }
        locations={[0, 0.4, 1]}
        style={StyleSheet.absoluteFill}
      />
      {games ? (
        <View pointerEvents="none" style={styles.feltWeave}>
          {Array.from({ length: 26 }).map((_, index) => (
            <View key={`weft-${index}`} style={styles.feltWeft} />
          ))}
        </View>
      ) : null}
      <LinearGradient
        pointerEvents="none"
        colors={['rgba(214, 170, 90, 0.16)', 'rgba(214, 170, 90, 0)']}
        style={styles.topGlow}
      />
      {games ? (
        <>
          <View pointerEvents="none" style={[styles.panelLine, { left: '25%' }, styles.panelLineGame]} />
          <View pointerEvents="none" style={[styles.panelLine, { left: '50%' }, styles.panelLineGame]} />
          <View pointerEvents="none" style={[styles.panelLine, { left: '75%' }, styles.panelLineGame]} />
        </>
      ) : null}
      <LinearGradient
        pointerEvents="none"
        colors={games ? ['#24382B', '#0B1710', '#050B07'] : ['#2C1B11', '#120B07', '#050302']}
        style={styles.leftRail}
      />
      <LinearGradient
        pointerEvents="none"
        colors={games ? ['#24382B', '#0B1710', '#050B07'] : ['#2C1B11', '#120B07', '#050302']}
        style={styles.rightRail}
      />
      {games ? (
        <>
          <View pointerEvents="none" style={[styles.railBrass, styles.railBrassLeft]} />
          <View pointerEvents="none" style={[styles.railBrass, styles.railBrassRight]} />
        </>
      ) : null}
    </>
  );
}

export function LoadingShelf({ kind }: { kind: ShelfKind }) {
  if (kind === 'games') {
    return (
      <View style={styles.loadingGame}>
        <BoxStack />
      </View>
    );
  }

  return (
    <>
      <View style={styles.loadingShelf}>
        {[0.82, 0.64, 0.94, 0.72, 0.88].map((height, index) => (
          <LinearGradient
            key={index}
            colors={[
              COVER_COLORS[index % COVER_COLORS.length].top,
              COVER_COLORS[index % COVER_COLORS.length].bottom,
            ]}
            style={[styles.loadingSpine, { height: 52 + height * 34 }]}
          />
        ))}
      </View>
      <View style={styles.loadingPlankWrap}>
        <LinearGradient
          colors={[room.woodLight, room.wood, room.woodDark]}
          locations={[0, 0.35, 1]}
          style={styles.loadingPlank}
        />
      </View>
    </>
  );
}

function BoxStack() {
  const boxes = [
    { width: 96, height: 30, top: '#46634A', bottom: '#223622' },
    { width: 112, height: 26, top: '#7B3A33', bottom: '#421C19' },
    { width: 88, height: 24, top: '#37576A', bottom: '#1B2F3B' },
  ];
  return (
    <View style={styles.boxStack}>
      {boxes.map((box, index) => (
        <LinearGradient
          key={index}
          colors={[box.top, box.bottom]}
          style={[
            styles.stackedBox,
            { width: box.width, height: box.height, marginTop: index === 0 ? 0 : -2 },
          ]}
        >
          <View style={styles.stackedBoxLid} />
          <View style={styles.stackedBoxLabel} />
        </LinearGradient>
      ))}
    </View>
  );
}

export function GroupHeader({
  title,
  count,
  kind,
}: {
  title: string;
  count: number;
  kind: ShelfKind;
}) {
  const paper = kind === 'games';
  return (
    <View style={styles.groupHeader}>
      <View style={[styles.plaque, paper && styles.plaquePaper]}>
        {paper ? (
          <>
            <View style={[styles.plaqueTape, styles.plaqueTapeLeft]} />
            <View style={[styles.plaqueTape, styles.plaqueTapeRight]} />
          </>
        ) : (
          <View style={styles.plaquePin} />
        )}
        <Text
          style={[styles.groupTitle, paper && styles.groupTitlePaper]}
          numberOfLines={1}
        >
          {title}
        </Text>
        <View style={[styles.plaqueDivider, paper && styles.plaqueDividerPaper]} />
        <Text style={[styles.groupCount, paper && styles.groupCountPaper]}>{count}</Text>
        {paper ? null : <View style={styles.plaquePin} />}
      </View>
      <View style={[styles.groupRule, paper && styles.groupRuleGame]} />
    </View>
  );
}

export function ShelfRow({
  items,
  columns,
  coverWidth,
  usableWidth,
  kind,
  onOpen,
}: {
  items: CollectionItem[];
  columns: number;
  coverWidth: number;
  usableWidth: number;
  kind: ShelfKind;
  onOpen: (item: CollectionItem) => void;
}) {
  if (kind === 'games') {
    return <GameShelfBay items={items} usableWidth={usableWidth} onOpen={onOpen} />;
  }

  return (
    <BookShelfBay
      items={items}
      columns={columns}
      coverWidth={coverWidth}
      onOpen={onOpen}
    />
  );
}

function BookShelfBay({
  items,
  columns,
  coverWidth,
  onOpen,
}: {
  items: CollectionItem[];
  columns: number;
  coverWidth: number;
  onOpen: (item: CollectionItem) => void;
}) {
  const spacerCount = Math.max(0, columns - items.length);
  const spacers = Array.from({ length: spacerCount });
  const captionSize = Math.max(10, Math.min(12, coverWidth * 0.09));
  const shelfTopAngle = (Math.atan2(0.12, 0.055) * 180) / Math.PI;

  return (
    <View style={styles.shelfBlock}>
      <View style={styles.coverRow}>
        {/* A receding top surface, then the books, then their contact shadows. */}
        <View
          pointerEvents="none"
          style={[
            styles.shelfTopSurface,
            { transform: [{ skewX: `${shelfTopAngle}deg` }] },
          ]}
        >
          <LinearGradient
            colors={['#B27C52', '#7A4E30', '#3B2415']}
            locations={[0, 0.55, 1]}
            style={StyleSheet.absoluteFill}
          />
          <View style={styles.shelfTopGrain} />
        </View>
        {items.map((item) => (
          <BookCover key={item.id} item={item} width={coverWidth} onOpen={onOpen} />
        ))}
        {spacers.map((_, index) => (
          <View key={`spacer-${index}`} style={{ width: coverWidth }} />
        ))}
        <View pointerEvents="none" style={styles.contactRow}>
          {items.map((item) => (
            <View key={item.id} style={[styles.contactCell, { width: coverWidth }]}>
              <LinearGradient
                colors={['rgba(0, 0, 0, 0.58)', 'rgba(0, 0, 0, 0)']}
                style={styles.contactShadow}
              />
            </View>
          ))}
          {spacers.map((_, index) => (
            <View key={`contact-spacer-${index}`} style={{ width: coverWidth }} />
          ))}
        </View>
      </View>

      <ShelfPlank kind="books" />

      {/* The label rail is the shelf fascia: book on the shelf, caption on the shelf. */}
      <View style={styles.captionRow}>
        {items.map((item) => (
          <Pressable
            key={item.id}
            onPress={() => onOpen(item)}
            accessibilityRole="button"
            accessibilityLabel={item.title}
            hitSlop={6}
            style={({ pressed }) => [
              styles.captionCell,
              { width: coverWidth },
              pressed && styles.captionPressed,
            ]}
          >
            <Text
              style={[
                styles.caption,
                { fontSize: captionSize, lineHeight: Math.round(captionSize * 1.3) },
              ]}
              numberOfLines={2}
              ellipsizeMode="tail"
              maxFontSizeMultiplier={1.3}
            >
              {item.title}
            </Text>
          </Pressable>
        ))}
        {spacers.map((_, index) => (
          <View key={`caption-spacer-${index}`} style={{ width: coverWidth }} />
        ))}
      </View>
    </View>
  );
}

/** One flat shelf bay: a hero cover, printed spines, a stack and a small box. */
function useCoverAspects(items: CollectionItem[]): Record<string, number> {
  const [aspects, setAspects] = useState<Record<string, number>>({});
  const requested = useRef(new Set<string>());

  useEffect(() => {
    let active = true;
    for (const item of items) {
      if (!item.coverUrl || aspects[item.id] || requested.current.has(item.id)) continue;
      const url = item.coverUrl;
      requested.current.add(item.id);
      try {
        Image.getSize(
          url,
          (width, height) => {
            if (!active || !width || !height) return;
            setAspects((current) =>
              current[item.id] ? current : { ...current, [item.id]: width / height },
            );
          },
          () => {
            requested.current.delete(item.id);
          },
        );
      } catch {
        requested.current.delete(item.id);
      }
    }
    return () => {
      active = false;
    };
  }, [aspects, items]);

  return aspects;
}

function GameShelfBay({
  items,
  usableWidth,
  onOpen,
}: {
  items: CollectionItem[];
  usableWidth: number;
  onOpen: (item: CollectionItem) => void;
}) {
  const bayHeight = Math.max(190, Math.min(usableWidth * 0.6, 320));
  const innerWidth = Math.max(180, usableWidth - 28);
  const aspects = useCoverAspects(items);
  const plan = planGameShelf(
    items.map((item) => ({
      id: item.id,
      ...dimensionsFromBox(item.box),
      coverAspect: aspects[item.id],
    })),
    innerWidth,
    bayHeight - 20,
  );
  const byId = new Map(items.map((item) => [item.id, item]));
  const itemFor = (placement: GameShelfPlacement) => byId.get(placement.id) as CollectionItem;
  const hero = itemFor(plan.hero);
  const stackTop = plan.stack ? itemFor(plan.stack.top) : null;
  const stackEdge = plan.stack ? itemFor(plan.stack.edge) : null;

  return (
    <View style={styles.gameBayBlock}>
      <View style={[styles.gameBay, { height: bayHeight }]}>
        <LinearGradient
          colors={['#241810', '#0D0906']}
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
        />
        <View pointerEvents="none" style={styles.gameBayPlanks}>
          {[20, 40, 60, 80].map((left) => (
            <View key={left} style={[styles.gameBayPlank, { left: `${left}%` }]} />
          ))}
        </View>
        <View style={[styles.gameBayRow, { height: bayHeight - 20, gap: GAME_BAY_GAP_PX }]}>
          <FaceBox
            item={hero}
            width={plan.hero.width}
            height={plan.hero.height}
            onOpen={onOpen}
          />
          {plan.spines.map((placement) => {
            const item = itemFor(placement);
            return (
              <SpineBox
                key={item.id}
                item={item}
                width={placement.width}
                height={placement.height}
                onOpen={onOpen}
              />
            );
          })}
          {plan.stack && stackTop && stackEdge ? (
            <StackBox
              topItem={stackTop}
              edgeItem={stackEdge}
              top={plan.stack.top}
              edge={plan.stack.edge}
              width={plan.stack.width}
              onOpen={onOpen}
            />
          ) : null}
          {plan.smalls.map((placement) => {
            const item = itemFor(placement);
            return (
              <FaceBox
                key={item.id}
                item={item}
                width={placement.width}
                height={placement.height}
                onOpen={onOpen}
              />
            );
          })}
        </View>
        <LinearGradient
          colors={['#8A5F3E', '#5B3A24', '#301D11']}
          style={styles.gameBayRail}
          pointerEvents="none"
        >
          <View style={styles.gameBayRailHighlight} />
        </LinearGradient>
      </View>
    </View>
  );
}

function FaceBox({
  item,
  width,
  height,
  onOpen,
}: {
  item: CollectionItem;
  width: number;
  height: number;
  onOpen: (item: CollectionItem) => void;
}) {
  return (
    <Pressable
      onPress={() => onOpen(item)}
      accessibilityRole="button"
      accessibilityLabel={item.title}
      style={({ pressed }) => [
        styles.faceBox,
        { width, height },
        pressed && styles.boxPressed,
      ]}
    >
      <View pointerEvents="none" style={styles.faceMat} />
      <CoverArt
        item={item}
        width={Math.max(1, width - 2)}
        height={Math.max(1, height - 2)}
        resizeMode="cover"
      />
      <View pointerEvents="none" style={styles.faceRim} />
    </Pressable>
  );
}

function SpineBox({
  item,
  width,
  height,
  onOpen,
}: {
  item: CollectionItem;
  width: number;
  height: number;
  onOpen: (item: CollectionItem) => void;
}) {
  const palette = coverPalette(item.title);
  const titleSize = Math.max(6, Math.min(9, width * 0.2));
  const imageWidth = Math.max(width, height * 0.7);
  const textWidth = Math.max(1, height - 16);

  return (
    <Pressable
      onPress={() => onOpen(item)}
      accessibilityRole="button"
      accessibilityLabel={item.title}
      style={({ pressed }) => [
        styles.spineBox,
        { width, height },
        pressed && styles.boxPressed,
      ]}
    >
      <LinearGradient
        colors={[palette.top, palette.bottom]}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />
      {item.coverUrl ? (
        <Image
          source={{ uri: item.coverUrl }}
          resizeMode="cover"
          style={{
            position: 'absolute',
            top: 0,
            left: -(imageWidth - width) / 2,
            width: imageWidth,
            height,
          }}
        />
      ) : null}
      <LinearGradient
        colors={['rgba(0,0,0,0.04)', 'rgba(0,0,0,0.55)', 'rgba(0,0,0,0.04)']}
        locations={[0, 0.5, 1]}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />
      <View
        pointerEvents="none"
        style={[
          styles.spineTitleLayer,
          {
            width: textWidth,
            height: width,
            left: (width - textWidth) / 2,
            top: (height - width) / 2,
            transform: [{ rotate: '-90deg' }],
          },
        ]}
      >
        <Text
          style={[styles.spineTitle, { fontSize: titleSize }]}
          numberOfLines={1}
          ellipsizeMode="tail"
        >
          {item.title}
        </Text>
      </View>
      <View pointerEvents="none" style={styles.spineTopLine} />
      <View pointerEvents="none" style={styles.spineBottomLine} />
    </Pressable>
  );
}

function StackBox({
  topItem,
  edgeItem,
  top,
  edge,
  width,
  onOpen,
}: {
  topItem: CollectionItem;
  edgeItem: CollectionItem;
  top: GameShelfPlacement;
  edge: GameShelfPlacement;
  width: number;
  onOpen: (item: CollectionItem) => void;
}) {
  const palette = coverPalette(edgeItem.title);

  return (
    <View style={[styles.stackBox, { width }]}>
      <Pressable
        onPress={() => onOpen(topItem)}
        accessibilityRole="button"
        accessibilityLabel={topItem.title}
        style={({ pressed }) => [
          styles.stackTop,
          { width: top.width, height: top.height, alignSelf: 'center' },
          pressed && styles.boxPressed,
        ]}
      >
        <View pointerEvents="none" style={styles.faceMat} />
        <CoverArt
          item={topItem}
          width={Math.max(1, top.width - 2)}
          height={Math.max(1, top.height - 2)}
          resizeMode="cover"
        />
        <View pointerEvents="none" style={styles.faceRim} />
      </Pressable>
      <Pressable
        onPress={() => onOpen(edgeItem)}
        accessibilityRole="button"
        accessibilityLabel={edgeItem.title}
        style={({ pressed }) => [
          styles.stackEdge,
          { width: edge.width, height: edge.height },
          pressed && styles.boxPressed,
        ]}
      >
        <LinearGradient
          colors={[palette.top, palette.bottom]}
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
        />
        {edgeItem.coverUrl ? (
          <Image
            source={{ uri: edgeItem.coverUrl }}
            resizeMode="cover"
            style={StyleSheet.absoluteFill}
          />
        ) : null}
        <LinearGradient
          colors={['rgba(0,0,0,0.55)', 'rgba(0,0,0,0.12)']}
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
        />
        <View pointerEvents="none" style={styles.stackEdgeLabel}>
          <Text style={styles.stackEdgeText} numberOfLines={1} ellipsizeMode="tail">
            {edgeItem.title}
          </Text>
        </View>
      </Pressable>
    </View>
  );
}

function ShelfPlank({ kind }: { kind: ShelfKind }) {
  const games = kind === 'games';
  return (
    <View style={[styles.plankWrap, games && styles.plankWrapGame]}>
      <LinearGradient
        colors={
          games ? ['#9A6B4A', '#5F3D26', '#301D11'] : ['#A4714B', '#6C452A', '#3B2415']
        }
        locations={[0, 0.34, 1]}
        style={[styles.plank, games && styles.plankGame]}
      />
      {games ? (
        <LinearGradient
          colors={[gameRoom.feltLight, gameRoom.felt, gameRoom.feltDark]}
          style={styles.plankFelt}
        />
      ) : null}
      <View style={[styles.plankHighlight, games && styles.plankHighlightGame]} />
      <View style={[styles.plankInset, games && styles.plankInsetGame]} />
      {games ? (
        <View style={styles.plankFrontEdge} />
      ) : (
        <>
          <View pointerEvents="none" style={styles.plankLipLight} />
          <View pointerEvents="none" style={styles.plankLip} />
        </>
      )}
      <View style={[styles.plankBracketLeft, games && styles.plankBracketGame]} />
      <View style={[styles.plankBracketRight, games && styles.plankBracketGame]} />
      <LinearGradient
        colors={['rgba(0,0,0,0.55)', 'rgba(0,0,0,0)']}
        style={[styles.plankShadow, games && styles.plankShadowGame]}
      />
    </View>
  );
}

/** Jacket aspect ratios learned from onLoad, keyed by URL, so remounts do not jump. */
const BOOK_ASPECTS = new Map<string, number>();

function cachedAspect(url?: string): number | undefined {
  if (!url) return undefined;
  const aspect = BOOK_ASPECTS.get(url);
  return aspect && aspect > 0.55 && aspect < 0.9 ? aspect : undefined;
}

function BookCover({
  item,
  width,
  onOpen,
}: {
  item: CollectionItem;
  width: number;
  onOpen: (item: CollectionItem) => void;
}) {
  const [measured, setMeasured] = useState<{ url?: string; aspect?: number }>({});
  const [spineColor, setSpineColor] = useState<string | undefined>(() =>
    cachedSpineColor(item.coverUrl),
  );
  const aspect =
    cachedAspect(item.coverUrl) ??
    (measured.url === item.coverUrl ? measured.aspect : undefined);

  useEffect(() => {
    if (!item.coverUrl) return;
    let active = true;
    void loadSpineColor(item.coverUrl).then((color) => {
      if (active && color) setSpineColor(color);
    });
    return () => {
      active = false;
    };
  }, [item.coverUrl]);
  const seed = hash(item.id);
  const fallbackRatio = 1.34 + (seed % 4) * 0.035;
  const measuredRatio = aspect && aspect > 0 ? 1 / aspect : fallbackRatio;
  const heightRatio = Math.max(1.18, Math.min(1.72, measuredRatio));

  const rememberAspect = (next: number) => {
    if (!Number.isFinite(next) || next <= 0.55 || next >= 0.9) return;
    if (!item.coverUrl || BOOK_ASPECTS.get(item.coverUrl) === next) return;
    BOOK_ASPECTS.set(item.coverUrl, next);
    setMeasured((current) =>
      current.url === item.coverUrl && current.aspect === next
        ? current
        : { url: item.coverUrl, aspect: next },
    );
  };
  const spineWidth = Math.max(9, Math.min(18, width * 0.12));
  const topDepth = Math.max(4, Math.min(8, width * 0.055));
  const coverWidth = width - spineWidth;
  const coverHeight = coverWidth * heightRatio;
  const bookHeight = coverHeight + topDepth;
  // The spine and the top page face share this depth vector. The cover stays square.
  const topAngle = (Math.atan2(spineWidth, topDepth) * 180) / Math.PI;
  const spineAngle = (Math.atan2(topDepth, spineWidth) * 180) / Math.PI;
  const tilt = ((seed % 5) - 2) * 0.2;

  return (
    <Pressable
      onPress={() => onOpen(item)}
      accessibilityRole="button"
      accessibilityLabel={item.title}
      style={({ pressed }) => [
        { width, height: bookHeight, transform: [{ rotate: `${tilt}deg` }], zIndex: 1 },
        styles.coverPress,
        pressed && styles.coverPressed,
      ]}
    >
      <View style={[styles.bookShadow, { width, height: bookHeight }]}>
        {/* Top page face. Same depth vector as the spine. */}
        <View
          pointerEvents="none"
          style={[
            styles.bookTopFace,
            {
              width: coverWidth,
              height: topDepth,
              transformOrigin: 'left top',
              transform: [{ skewX: `${topAngle}deg` }],
            },
          ]}
        >
          <View style={styles.bookTopFacePages}>
            <LinearGradient
              colors={['#F5EAD4', '#DCC7A7', '#B99A72']}
              locations={[0, 0.55, 1]}
              style={StyleSheet.absoluteFill}
            />
            <View style={[styles.bookTopFacePageLine, { top: '20%' }]} />
            <View style={[styles.bookTopFacePageLine, { top: '42%' }]} />
            <View style={[styles.bookTopFacePageLine, { top: '64%' }]} />
            <View style={[styles.bookTopFacePageLine, { top: '86%' }]} />
          </View>
          <View style={styles.bookTopFaceEdge} />
          <View style={styles.bookTopFaceBack} />
        </View>

        {/* Solid board spine, sharing the depth vector with the top face. */}
        <View
          pointerEvents="none"
          style={[
            styles.bookSpine,
            {
              width: spineWidth,
              height: coverHeight,
              backgroundColor: spineColor ?? '#2A1B12',
              transformOrigin: 'left top',
              transform: [{ skewY: `${spineAngle}deg` }],
            },
          ]}
        >
          <LinearGradient
            colors={['rgba(0,0,0,0.42)', 'rgba(255,255,255,0.10)', 'rgba(0,0,0,0.30)']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={styles.bookSpineShade}
          />
          <LinearGradient
            colors={['rgba(255,255,255,0.06)', 'rgba(0,0,0,0)', 'rgba(0,0,0,0.18)']}
            locations={[0, 0.42, 1]}
            style={styles.bookSpineVerticalShade}
          />
          <LinearGradient
            colors={['rgba(0,0,0,0)', 'rgba(0,0,0,0.30)']}
            style={styles.bookSpineBaseShade}
          />
          <View style={styles.bookSpineOuter} />
          <View style={styles.bookSpineTop} />
          <View style={styles.bookSpineBottom} />
          <View style={styles.bookSpineHeadband} />
          <View style={styles.bookSpineTailband} />
          <View style={styles.bookSpineJoint} />
          <View style={styles.bookSpineTitleWrap}>
            <Text
              style={[styles.bookSpineTitle, { width: coverHeight }]}
              numberOfLines={1}
              maxFontSizeMultiplier={1.1}
            >
              {item.title}
            </Text>
          </View>
        </View>

        {/* Square jacket, no perspective warp. */}
        <View
          pointerEvents="none"
          style={[
            styles.bookFace,
            { left: spineWidth, top: topDepth, width: coverWidth, height: coverHeight },
          ]}
        >
          <CoverArt
            item={item}
            width={coverWidth}
            height={coverHeight}
            onAspect={rememberAspect}
          />
          <LinearGradient
            colors={['rgba(0,0,0,0)', 'rgba(0,0,0,0.30)']}
            style={styles.bookBaseShade}
          />
          <View style={styles.bookTopEdge} />
          <View style={styles.bookBottomEdge} />
          <View style={styles.bookRightEdge} />
          <View style={styles.bookRightEdgeLight} />
        </View>
        <LinearGradient
          colors={['rgba(0,0,0,0.30)', 'rgba(0,0,0,0)']}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={[styles.bookSpineCast, { left: spineWidth, top: topDepth, height: coverHeight }]}
        />
        <View
          style={[styles.bookSpineHingeLight, { left: spineWidth, top: topDepth, height: coverHeight }]}
        />
        <View
          style={[styles.bookHingeStrip, { left: spineWidth, top: topDepth, height: coverHeight }]}
        />
      </View>
    </Pressable>
  );
}

export function CoverArt({
  item,
  width,
  height,
  resizeMode = 'cover',
  onAspect,
}: {
  item: CollectionItem;
  width: number;
  height: number;
  resizeMode?: 'cover' | 'contain';
  onAspect?: (aspect: number) => void;
}) {
  const [failedUrl, setFailedUrl] = useState<string | undefined>(undefined);
  const failed = failedUrl !== undefined && failedUrl === item.coverUrl;
  const source = useMemo(
    () => (item.coverUrl ? { uri: item.coverUrl } : undefined),
    [item.coverUrl],
  );

  if (item.coverUrl && !failed) {
    return (
      <Image
        source={source}
        style={{ width, height }}
        resizeMode={resizeMode}
        onError={() => setFailedUrl(item.coverUrl)}
        onLoad={
          onAspect
            ? (event) => {
                const source = event.nativeEvent?.source;
                if (source && source.width > 0 && source.height > 0) {
                  onAspect(source.width / source.height);
                }
              }
            : undefined
        }
      />
    );
  }

  return <FallbackCover item={item} width={width} height={height} />;
}

function FallbackCover({
  item,
  width,
  height,
}: {
  item: CollectionItem;
  width: number;
  height: number;
}) {
  const palette = coverPalette(item.title);
  const isGame = item.itemType === 'boardgame';
  const showText = width >= 54;
  const titleSize = Math.max(10, Math.min(17, width * 0.12));
  const mono = item.title
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase())
    .join('');

  return (
    <LinearGradient
      colors={[palette.top, palette.bottom]}
      style={[
        styles.fallbackCover,
        isGame ? styles.fallbackGame : styles.fallbackBook,
        { width, height },
      ]}
    >
      <View style={[styles.fallbackInset, { borderColor: palette.accent }]} />
      <Text style={[styles.fallbackMonogram, { color: palette.ink }]}>{mono}</Text>

      {isGame ? <View style={[styles.gameBand, { backgroundColor: palette.accent }]} /> : null}
      {!isGame ? <View style={[styles.clothBand, { backgroundColor: palette.accent }]} /> : null}

      {showText ? (
        <>
          <View style={styles.fallbackBody}>
            <Text
              numberOfLines={3}
              style={[
                styles.fallbackTitle,
                {
                  color: palette.ink,
                  fontSize: titleSize,
                  lineHeight: titleSize * 1.28,
                },
              ]}
            >
              {item.title}
            </Text>
          </View>
          <View style={styles.fallbackFooter}>
            <View style={[styles.fallbackRule, { backgroundColor: palette.accent }]} />
            <Text style={[styles.fallbackType, { color: palette.ink }]}>
              {isGame ? 'GAME' : item.itemType === 'book' ? 'BOOK' : 'ITEM'}
            </Text>
          </View>
        </>
      ) : null}
    </LinearGradient>
  );
}

export function IndexRow({
  item,
  onOpen,
}: {
  item: CollectionItem;
  onOpen: (item: CollectionItem) => void;
}) {
  const meta = [item.publisher, item.year].filter(Boolean).join(' · ');
  const isGame = item.itemType === 'boardgame';
  const gameMeta = isGame
    ? [
        item.players ? `${item.players} players` : '',
        item.playTime,
        item.ageGroup ? `Age ${item.ageGroup}` : '',
      ]
        .filter(Boolean)
        .join(' · ')
    : '';
  return (
    <Pressable
      onPress={() => onOpen(item)}
      accessibilityRole="button"
      accessibilityLabel={item.title}
      style={({ pressed }) => [styles.indexRow, pressed && styles.indexRowPressed]}
    >
      <View style={[styles.indexCover, isGame && styles.indexCoverGame]}>
        <CoverArt item={item} width={isGame ? 50 : 44} height={isGame ? 50 : 64} />
      </View>
      <View style={styles.indexBody}>
        <Text style={styles.indexTitle} numberOfLines={2}>
          {item.title}
        </Text>
        {item.creators ? (
          <Text style={styles.indexCreator} numberOfLines={1}>
            {item.creators}
          </Text>
        ) : null}
        {meta ? (
          <Text style={styles.indexMeta} numberOfLines={1}>
            {meta}
          </Text>
        ) : null}
        {gameMeta ? (
          <Text style={styles.indexGameMeta} numberOfLines={1}>
            {gameMeta}
          </Text>
        ) : null}
      </View>
      <View style={styles.indexSide}>
        {item.language ? (
          <View style={styles.languageBadge}>
            <Text style={styles.languageBadgeText}>{item.language}</Text>
          </View>
        ) : null}
        <Text style={styles.indexType}>{typeLabel(item.itemType)}</Text>
      </View>
    </Pressable>
  );
}

export function EmptyState({ kind, onClose }: { kind: ShelfKind; onClose: () => void }) {
  const games = kind === 'games';
  return (
    <View style={styles.empty}>
      {games ? (
        <View style={styles.emptyGame}>
          <BoxStack />
        </View>
      ) : (
        <>
          <View style={styles.emptyShelf}>
            {[64, 84, 72, 90].map((height, index) => (
              <LinearGradient
                key={index}
                colors={[
                  COVER_COLORS[index % COVER_COLORS.length].top,
                  COVER_COLORS[index % COVER_COLORS.length].bottom,
                ]}
                style={[styles.emptySpine, { height }]}
              />
            ))}
          </View>
          <View style={styles.emptyPlank} />
        </>
      )}
      <Text style={styles.emptyTitle}>
        {games ? 'No games on this shelf yet' : 'This shelf is waiting'}
      </Text>
      <Text style={styles.emptyBody}>
        {games
          ? 'Scan a board game into this collection and it will take its place here, box and all.'
          : 'Scan a book or game into this collection and it will appear here, sorted however you like.'}
      </Text>
      <Pressable
        onPress={onClose}
        style={({ pressed }) => [styles.emptyButton, pressed && styles.pressed]}
      >
        <Text style={styles.emptyButtonText}>Back to the scanner</Text>
      </Pressable>
    </View>
  );
}


function MiniStat({ value, label }: { value: number; label: string }) {
  return (
    <View style={styles.miniStat}>
      <Text style={styles.miniStatValue}>{value}</Text>
      <Text style={styles.miniStatLabel}>{label}</Text>
    </View>
  );
}

export function CatalogFooter({
  stats,
  kind,
  bottomInset,
}: {
  stats: CollectionStats;
  kind: ShelfKind;
  bottomInset: number;
}) {
  const games = kind === 'games';
  return (
    <View style={[styles.catalogFooterWrap, { marginBottom: bottomInset + 24 }]}>
      <View style={styles.catalogCard}>
        <View style={styles.catalogPin} />
        <Text style={styles.catalogKicker}>{games ? 'GAME CATALOGUE' : 'CATALOGUE'}</Text>
        <View style={styles.catalogStats}>
          <MiniStat value={stats.items} label={games ? (stats.items === 1 ? 'Game' : 'Games') : stats.items === 1 ? 'Volume' : 'Volumes'} />
          <View style={styles.catalogDivider} />
          <MiniStat
            value={games ? stats.creators : stats.publishers}
            label={
              games
                ? stats.creators === 1
                  ? 'Designer'
                  : 'Designers'
                : stats.publishers === 1
                  ? 'Publisher'
                  : 'Publishers'
            }
          />
          <View style={styles.catalogDivider} />
          <MiniStat
            value={games ? stats.publishers : stats.languages}
            label={
              games
                ? stats.publishers === 1
                  ? 'Publisher'
                  : 'Publishers'
                : stats.languages === 1
                  ? 'Language'
                  : 'Languages'
            }
          />
          <View style={styles.catalogDivider} />
          <MiniStat value={stats.tags} label={stats.tags === 1 ? 'Tag' : 'Tags'} />
        </View>
        <Text style={styles.catalogNote}>
          {games
            ? 'Worlds in boxes, waiting for the table.'
            : 'A pocket library, catalogued by hand.'}
        </Text>
        {games ? (
          <View pointerEvents="none" style={styles.gameStamp}>
            <Text style={styles.gameStampText}>GAME{'\n'}SHELF</Text>
          </View>
        ) : null}
      </View>
    </View>
  );
}
