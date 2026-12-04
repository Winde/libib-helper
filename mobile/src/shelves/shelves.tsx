import React, { useState } from 'react';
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
      <View
        pointerEvents="none"
        style={[styles.panelLine, { left: '25%' }, games && styles.panelLineGame]}
      />
      <View
        pointerEvents="none"
        style={[styles.panelLine, { left: '50%' }, games && styles.panelLineGame]}
      />
      <View
        pointerEvents="none"
        style={[styles.panelLine, { left: '75%' }, games && styles.panelLineGame]}
      />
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
    return <GameCrateRow items={items} usableWidth={usableWidth} onOpen={onOpen} />;
  }

  const spacerCount = Math.max(0, columns - items.length);
  return (
    <View style={styles.shelfBlock}>
      <View style={styles.coverRow}>
        {items.map((item) => (
          <BookCover key={item.id} item={item} width={coverWidth} onOpen={onOpen} />
        ))}
        {spacerCount > 0 ? (
          <View style={{ width: coverWidth, alignItems: 'center', justifyContent: 'flex-end' }}>
            <Bookend height={coverWidth * 0.54} />
          </View>
        ) : null}
        {Array.from({ length: Math.max(0, spacerCount - 1) }).map((_, index) => (
          <View key={`spacer-${index}`} style={{ width: coverWidth }} />
        ))}
      </View>

      <ShelfPlank kind="books" />

      <View style={styles.captionRow}>
        {items.map((item) => (
          <Text key={item.id} style={[styles.caption, { width: coverWidth }]} numberOfLines={2}>
            {item.title}
          </Text>
        ))}
        {spacerCount > 0 ? <View style={{ width: coverWidth }} /> : null}
        {Array.from({ length: Math.max(0, spacerCount - 1) }).map((_, index) => (
          <View key={`caption-spacer-${index}`} style={{ width: coverWidth }} />
        ))}
      </View>
    </View>
  );
}

/** Board game boxes face out in a wooden crate; width/length/depth come from the cached edition profile. */
function GameCrateRow({
  items,
  usableWidth,
  onOpen,
}: {
  items: CollectionItem[];
  usableWidth: number;
  onOpen: (item: CollectionItem) => void;
}) {
  const count = items.length;
  const innerWidth = Math.max(180, usableWidth - 56);
  const maxHeight = Math.min(innerWidth / (0.72 * count + 0.28), 190);
  const profiles = items.map((item) => {
    const lengthMm = item.box?.lengthMm ?? 305;
    const widthMm = item.box?.widthMm ?? 305;
    const depthMm = item.box?.depthMm ?? 70;
    // Long rectangular boxes are usually displayed landscape; square boxes
    // stay upright. This also makes a Power Grid-style box read wide and low
    // instead of pretending every box has the same portrait face.
    const landscape = lengthMm / widthMm >= 1.15;
    return {
      item,
      depthMm,
      verticalMm: landscape ? widthMm : lengthMm,
      horizontalMm: landscape ? lengthMm : widthMm,
    };
  });
  const referenceLength = Math.max(305, ...profiles.map((profile) => profile.verticalMm));
  const boxes = profiles.map((profile) => {
    const height = Math.max(72, maxHeight * Math.min(1, profile.verticalMm / referenceLength));
    const faceWidth = Math.max(52, height * (profile.horizontalMm / profile.verticalMm));
    // Keep thickness readable without letting a Gloomhaven-sized box eat the row.
    const side = Math.max(10, Math.min(34, 10 + (profile.depthMm / 190) * 24));
    return { item: profile.item, height, faceWidth, side };
  });

  const overlap = Math.min(maxHeight * 0.34, 46);
  const rawTotal =
    boxes.reduce((sum, box) => sum + box.faceWidth + box.side, 0) -
    overlap * Math.max(0, count - 1);
  const fit =
    count > 1
      ? Math.min(1.35, innerWidth / rawTotal)
      : Math.min(1, innerWidth / rawTotal);
  const tallest = Math.max(...boxes.map((box) => box.height)) * fit;
  const totalWidth = rawTotal * fit;
  // Full-width crates line up with each other; a one-item crate can shrink.
  const frameWidth =
    count > 1 ? usableWidth : Math.min(usableWidth, totalWidth + 56);
  const startX = Math.max(0, (frameWidth - 48 - totalWidth) / 2);

  const placed = boxes.reduce(
    (acc, box, index) => {
      const width = (box.faceWidth + box.side) * fit;
      const previous = acc[index - 1];
      const left = previous
        ? previous.left + previous.width - overlap * fit
        : startX;
      return [
        ...acc,
        {
          ...box,
          left,
          width,
          height: box.height * fit,
          faceWidth: box.faceWidth * fit,
          side: box.side * fit,
          tilt: -1.6 - (hash(box.item.id) % 4) * 0.42,
        },
      ];
    },
    [] as {
      item: CollectionItem;
      height: number;
      faceWidth: number;
      side: number;
      left: number;
      width: number;
      tilt: number;
    }[],
  );

  return (
    <View style={styles.crateBlock}>
      <View style={[styles.crateFrame, { height: tallest + 24, width: frameWidth }]}>
        <LinearGradient
          colors={['#3B2617', '#1A0F08']}
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
        />
        <View pointerEvents="none" style={styles.cratePlankLines}>
          {[25, 50, 75].map((left) => (
            <View key={left} style={[styles.cratePlankLine, { left: `${left}%` }]} />
          ))}
        </View>
        <LinearGradient
          colors={['#3A2415', '#7A5132', '#2A1A10']}
          style={[styles.crateSide, styles.crateSideLeft]}
          pointerEvents="none"
        />
        <LinearGradient
          colors={['#3A2415', '#7A5132', '#2A1A10']}
          style={[styles.crateSide, styles.crateSideRight]}
          pointerEvents="none"
        />

        <View style={[styles.crateBoxRow, { height: tallest }]}>
          {placed.map((box, index) => (
            <Pressable
              key={box.item.id}
              onPress={() => onOpen(box.item)}
              accessibilityRole="button"
              accessibilityLabel={box.item.title}
              style={({ pressed }) => [
                styles.crateBox,
                {
                  position: 'absolute',
                  left: box.left,
                  bottom: 0,
                  width: box.width,
                  height: box.height,
                  zIndex: 2 + index,
                  transform: [{ rotate: `${box.tilt}deg` }],
                },
                pressed && styles.crateBoxPressed,
              ]}
            >
              <LinearGradient
                colors={['#A87C52', '#6B452B', '#2E1B0F']}
                style={[styles.crateBoxSide, { width: box.side }]}
              >
                <View pointerEvents="none" style={styles.crateBoxSideHighlight} />
                <View pointerEvents="none" style={styles.crateBoxSideSeam} />
              </LinearGradient>
              <View style={[styles.crateBoxFace, { width: box.faceWidth }]}>
                <CoverArt
                  item={box.item}
                  width={Math.max(1, box.faceWidth - 2)}
                  height={Math.max(1, box.height - 2)}
                />
                <View pointerEvents="none" style={styles.crateBoxRim} />
              </View>
              <View pointerEvents="none" style={styles.crateBoxLid} />
              <View pointerEvents="none" style={styles.crateBoxLidShadow} />
            </Pressable>
          ))}
        </View>

        <LinearGradient
          colors={['#8A5F3E', '#5B3A24', '#301D11']}
          style={styles.crateFront}
        >
          <View pointerEvents="none" style={styles.crateFrontRail} />
          <Text style={styles.crateFrontLabel}>GAME CRATE</Text>
        </LinearGradient>
      </View>
      <View
        pointerEvents="none"
        style={[styles.crateShadow, { width: Math.max(0, frameWidth - 16) }]}
      />
    </View>
  );
}

function Bookend({ height }: { height: number }) {
  return (
    <View style={[styles.bookend, { height }]}>
      <View style={styles.bookendArm} />
      <View style={styles.bookendBase} />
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
      {games ? <View style={styles.plankFrontEdge} /> : null}
      <View style={[styles.plankBracketLeft, games && styles.plankBracketGame]} />
      <View style={[styles.plankBracketRight, games && styles.plankBracketGame]} />
      <LinearGradient
        colors={['rgba(0,0,0,0.55)', 'rgba(0,0,0,0)']}
        style={[styles.plankShadow, games && styles.plankShadowGame]}
      />
    </View>
  );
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
  const isGame = item.itemType === 'boardgame';
  const seed = hash(item.id);
  const coverHeight = isGame
    ? width * (0.86 + (seed % 4) * 0.07)
    : width * (1.25 + (seed % 5) * 0.035);
  const tilt = isGame ? ((seed % 3) - 1) * 0.12 : ((seed % 5) - 2) * 0.28;
  const edge = isGame ? 7 : 3;
  const innerWidth = width - edge;
  const bodyHeight = coverHeight + (isGame ? 6 : 2);
  const showSticker = isGame && width >= 92 && Boolean(item.players);

  return (
    <Pressable
      onPress={() => onOpen(item)}
      accessibilityRole="button"
      accessibilityLabel={item.title}
      style={({ pressed }) => [
        { width, transform: [{ rotate: `${tilt}deg` }] },
        styles.coverPress,
        pressed && styles.coverPressed,
      ]}
    >
      <View
        style={[
          styles.bookShadow,
          isGame ? styles.gameBody : styles.bookBody,
          { width, height: bodyHeight },
        ]}
      >
        {isGame ? (
          <>
            <LinearGradient
              colors={['#4A2E1B', '#2A180D', '#150C06']}
              style={styles.gameSide}
            />
            <View style={styles.gameSideEdge} />
            <View style={styles.gameTopEdge} />
          </>
        ) : null}
        <View style={styles.coverClip}>
          <CoverArt item={item} width={innerWidth} height={coverHeight} />
          {isGame ? (
            <>
              <View pointerEvents="none" style={styles.gameGloss} />
              <View pointerEvents="none" style={styles.gameLid} />
              <View pointerEvents="none" style={styles.gameRim} />
              {showSticker ? (
                <View pointerEvents="none" style={styles.gameSticker}>
                  <Text style={styles.gameStickerCount} numberOfLines={1}>
                    {item.players}
                  </Text>
                  <Text style={styles.gameStickerLabel}>PLAYERS</Text>
                </View>
              ) : null}
            </>
          ) : (
            <>
              <View pointerEvents="none" style={styles.coverSpine} />
              <View pointerEvents="none" style={styles.coverSpineBandTop} />
              <View pointerEvents="none" style={styles.coverSpineBandBottom} />
              <View pointerEvents="none" style={styles.coverSheen} />
            </>
          )}
        </View>
        {isGame ? <View pointerEvents="none" style={styles.gameBottomEdge} /> : null}
      </View>
    </Pressable>
  );
}

export function CoverArt({
  item,
  width,
  height,
}: {
  item: CollectionItem;
  width: number;
  height: number;
}) {
  const [failedUrl, setFailedUrl] = useState<string | undefined>(undefined);
  const failed = failedUrl !== undefined && failedUrl === item.coverUrl;

  if (item.coverUrl && !failed) {
    return (
      <Image
        source={{ uri: item.coverUrl }}
        style={{ width, height }}
        resizeMode="cover"
        onError={() => setFailedUrl(item.coverUrl)}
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
