import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { getAllItems, LibibError, type LibibLibrary, type LibibSession } from './libib';
import {
  buildShelves,
  collectionStats,
  normalizeCollectionItems,
  SORT_OPTIONS,
  typeLabel,
  type CollectionItem,
  type CollectionStats,
  type SortKey,
} from './collection';
import { colors, radius } from './theme';

const PAGE_PADDING = 20;
const SHELF_GAP = 10;

const serif = Platform.select({ ios: 'Georgia', android: 'serif', default: 'serif' });

const room = {
  top: '#2A1B12',
  middle: '#150E09',
  bottom: '#060403',
  woodDark: '#24140C',
  wood: '#5B3A24',
  woodLight: '#9B6A45',
  woodEdge: '#C18A5C',
  brass: '#C9A24A',
  brassSoft: '#EAD09A',
  brassInk: '#25190A',
  paper: '#F2E5CE',
  paperMuted: '#C8B395',
  paperInk: '#2B1B10',
  page: '#E9DDC4',
  shadow: '#000000',
};

const COVER_COLORS = [
  { top: '#7B3A33', bottom: '#421C19', ink: '#F7E9D0', accent: '#D7B36A' },
  { top: '#37576A', bottom: '#1B2F3B', ink: '#EDE7D6', accent: '#D7B36A' },
  { top: '#5A4570', bottom: '#2E2340', ink: '#F2E8D6', accent: '#D7B36A' },
  { top: '#46634A', bottom: '#223622', ink: '#EEE7D2', accent: '#D7B36A' },
  { top: '#7A5B30', bottom: '#3F2C14', ink: '#F6E9CF', accent: '#E8C97F' },
  { top: '#65384A', bottom: '#351A25', ink: '#F1E3D2', accent: '#D7B36A' },
  { top: '#315D58', bottom: '#17312E', ink: '#EAE9D6', accent: '#D7B36A' },
  { top: '#584836', bottom: '#2B2219', ink: '#F2E8D5', accent: '#D7B36A' },
];

type ViewMode = 'shelves' | 'index';

type Row =
  | { kind: 'header'; key: string; title: string; count: number }
  | { kind: 'shelf'; key: string; items: CollectionItem[] }
  | { kind: 'item'; key: string; item: CollectionItem }
  | { kind: 'gap'; key: string };

function hash(text: string): number {
  let value = 0;
  for (let index = 0; index < text.length; index += 1) {
    value = (value * 31 + text.charCodeAt(index)) >>> 0;
  }
  return value;
}

function coverPalette(title: string) {
  return COVER_COLORS[hash(title) % COVER_COLORS.length];
}

function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

export function CollectionScreen({
  session,
  library,
  onClose,
  onLogout,
}: {
  session: LibibSession;
  library: LibibLibrary;
  onClose: () => void;
  onLogout: () => void;
}) {
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const listRef = useRef<FlatList<Row>>(null);
  const [items, setItems] = useState<CollectionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ loaded: number; total?: number }>({
    loaded: 0,
  });
  const [sort, setSort] = useState<SortKey>('title');
  const [view, setView] = useState<ViewMode>('shelves');
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState<CollectionItem | null>(null);

  useEffect(() => {
    let active = true;

    getAllItems(session, library.id, (next) => {
      if (active) setProgress(next);
    })
      .then((raw) => {
        if (!active) return;
        setItems(normalizeCollectionItems(raw));
        setLoading(false);
        setRefreshing(false);
      })
      .catch((nextError) => {
        if (!active) return;
        if (nextError instanceof LibibError && nextError.outcome === 'logout') {
          onLogout();
          return;
        }
        setError(nextError instanceof Error ? nextError.message : 'Could not load this collection.');
        setLoading(false);
        setRefreshing(false);
      });

    return () => {
      active = false;
    };
  }, [attempt, library.id, onLogout, session]);

  const stats = useMemo(() => collectionStats(items), [items]);
  const groups = useMemo(() => buildShelves(items, sort), [items, sort]);
  const columns = window.width >= 760 ? 5 : window.width >= 520 ? 4 : 3;
  const usableWidth = window.width - PAGE_PADDING * 2;
  const coverWidth = (usableWidth - SHELF_GAP * (columns - 1)) / columns;

  const rows = useMemo<Row[]>(() => {
    if (view === 'index') {
      return groups.flatMap((group) => [
        {
          kind: 'header' as const,
          key: `h:${group.key}`,
          title: group.title,
          count: group.items.length,
        },
        ...group.items.map((item) => ({
          kind: 'item' as const,
          key: `i:${group.key}:${item.id}`,
          item,
        })),
      ]);
    }

    return groups.flatMap((group) => {
      const chunks: CollectionItem[][] = [];
      for (let index = 0; index < group.items.length; index += columns) {
        chunks.push(group.items.slice(index, index + columns));
      }
      return [
        {
          kind: 'header' as const,
          key: `h:${group.key}`,
          title: group.title,
          count: group.items.length,
        },
        ...chunks.map((chunk, index) => ({
          kind: 'shelf' as const,
          key: `s:${group.key}:${index}`,
          items: chunk,
        })),
        { kind: 'gap' as const, key: `g:${group.key}` },
      ];
    });
  }, [columns, groups, view]);

  const chooseSort = (next: SortKey) => {
    if (next === sort) return;
    void Haptics.selectionAsync().catch(() => {});
    setSort(next);
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
  };

  const chooseView = (next: ViewMode) => {
    if (next === view) return;
    void Haptics.selectionAsync().catch(() => {});
    setView(next);
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
  };

  const openItem = useCallback((item: CollectionItem) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    setSelected(item);
  }, []);

  const refresh = useCallback(() => {
    setRefreshing(true);
    setError(null);
    setAttempt((value) => value + 1);
  }, []);

  const retry = useCallback(() => {
    setLoading(true);
    setError(null);
    setAttempt((value) => value + 1);
  }, []);

  const listIntro = (
    <View style={styles.listIntro}>
      <View style={styles.introRule} />
      <Text style={styles.shelfHint}>
        {view === 'shelves'
          ? `Sorted into ${plural(groups.length, 'shelf', 'shelves')}. Tap a cover to open the card.`
          : `Every item in one index. Tap a row to open the card.`}
      </Text>
      <View style={styles.introRule} />
    </View>
  );

  const renderRow = useCallback(
    ({ item: row }: { item: Row }) => {
      switch (row.kind) {
        case 'header':
          return <GroupHeader title={row.title} count={row.count} />;
        case 'shelf':
          return (
            <ShelfRow
              items={row.items}
              columns={columns}
              coverWidth={coverWidth}
              onOpen={openItem}
            />
          );
        case 'item':
          return <IndexRow item={row.item} onOpen={openItem} />;
        case 'gap':
          return <View style={styles.groupGap} />;
        default:
          return null;
      }
    },
    [columns, coverWidth, openItem],
  );

  if (loading) {
    return (
      <View style={styles.screen}>
        <RoomBackground />
        <View style={{ paddingTop: insets.top + 8 }}>
          <TopBar library={library} count={library.unique_count} onClose={onClose} />
          <Controls sort={sort} view={view} onSort={chooseSort} onView={chooseView} />
        </View>
        <View style={styles.loadingState}>
          <View style={styles.loadingShelf}>
            {[0.82, 0.64, 0.94, 0.72, 0.88].map((height, index) => (
              <LinearGradient
                key={index}
                colors={[COVER_COLORS[index % COVER_COLORS.length].top, COVER_COLORS[index % COVER_COLORS.length].bottom]}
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
          <ActivityIndicator color={room.brass} style={{ marginTop: 30 }} />
          <Text style={styles.loadingTitle}>Opening the stacks…</Text>
          <Text style={styles.loadingMeta}>
            {progress.loaded
              ? `Read ${progress.loaded}${progress.total ? ` of ${progress.total}` : ''} items`
              : 'Asking Libib for your collection'}
          </Text>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      <RoomBackground />
      <View style={{ paddingTop: insets.top + 8 }}>
        <TopBar library={library} count={stats.items || library.unique_count} onClose={onClose} />
        <Controls sort={sort} view={view} onSort={chooseSort} onView={chooseView} />
      </View>

      <FlatList
        ref={listRef}
        data={rows}
        keyExtractor={(row) => row.key}
        renderItem={renderRow}
        ListHeaderComponent={listIntro}
        ListEmptyComponent={
          error ? <ErrorState message={error} onRetry={retry} /> : <EmptyState onClose={onClose} />
        }
        ListFooterComponent={
          items.length ? (
            <CatalogFooter stats={stats} bottomInset={insets.bottom} />
          ) : (
            <View style={{ height: insets.bottom + 30 }} />
          )
        }
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={refresh}
            tintColor={room.brass}
            colors={[room.brass]}
            progressBackgroundColor={'#1A110B'}
          />
        }
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
        initialNumToRender={12}
        windowSize={9}
      />

      <ItemDetail item={selected} onClose={() => setSelected(null)} />
    </View>
  );
}

function RoomBackground() {
  return (
    <>
      <LinearGradient
        colors={[room.top, room.middle, room.bottom]}
        locations={[0, 0.4, 1]}
        style={StyleSheet.absoluteFill}
      />
      <LinearGradient
        pointerEvents="none"
        colors={['rgba(214, 170, 90, 0.16)', 'rgba(214, 170, 90, 0)']}
        style={styles.topGlow}
      />
      <View pointerEvents="none" style={[styles.panelLine, { left: '25%' }]} />
      <View pointerEvents="none" style={[styles.panelLine, { left: '50%' }]} />
      <View pointerEvents="none" style={[styles.panelLine, { left: '75%' }]} />
      <LinearGradient
        pointerEvents="none"
        colors={['#2C1B11', '#120B07', '#050302']}
        style={styles.leftRail}
      />
      <LinearGradient
        pointerEvents="none"
        colors={['#2C1B11', '#120B07', '#050302']}
        style={styles.rightRail}
      />
    </>
  );
}

function TopBar({
  library,
  count,
  onClose,
}: {
  library: LibibLibrary;
  count: number;
  onClose: () => void;
}) {
  return (
    <View style={styles.topBar}>
      <Pressable
        onPress={onClose}
        hitSlop={12}
        accessibilityRole="button"
        accessibilityLabel="Back to the scanner"
        style={({ pressed }) => [styles.backButton, pressed && styles.pressed]}
      >
        <Text style={styles.backChevron}>‹</Text>
        <Text style={styles.backLabel}>Scanner</Text>
      </Pressable>

      <View style={styles.topTitles}>
        <Text style={styles.topKicker}>YOUR LIBRARY</Text>
        <Text style={styles.topTitle} numberOfLines={1}>
          {library.title}
        </Text>
      </View>

      <View style={styles.countPill}>
        <Text style={styles.countPillText}>{count}</Text>
      </View>
    </View>
  );
}

function Controls({
  sort,
  view,
  onSort,
  onView,
}: {
  sort: SortKey;
  view: ViewMode;
  onSort: (sort: SortKey) => void;
  onView: (view: ViewMode) => void;
}) {
  const selected = SORT_OPTIONS.find((option) => option.key === sort);
  return (
    <View style={styles.controls}>
      <View style={styles.controlsTop}>
        <Text style={styles.controlsLabel}>
          Arrange by <Text style={styles.controlsHint}>· {selected?.hint}</Text>
        </Text>
        <View style={styles.segmented}>
          <Pressable
            onPress={() => onView('shelves')}
            accessibilityRole="button"
            accessibilityState={{ selected: view === 'shelves' }}
            style={[styles.segment, view === 'shelves' && styles.segmentActive]}
          >
            <Text style={[styles.segmentText, view === 'shelves' && styles.segmentTextActive]}>
              Shelves
            </Text>
          </Pressable>
          <Pressable
            onPress={() => onView('index')}
            accessibilityRole="button"
            accessibilityState={{ selected: view === 'index' }}
            style={[styles.segment, view === 'index' && styles.segmentActive]}
          >
            <Text style={[styles.segmentText, view === 'index' && styles.segmentTextActive]}>
              Index
            </Text>
          </Pressable>
        </View>
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chipRow}
      >
        {SORT_OPTIONS.map((option) => {
          const active = option.key === sort;
          return (
            <Pressable
              key={option.key}
              onPress={() => onSort(option.key)}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              style={[styles.chip, active && styles.chipActive]}
            >
              <Text style={[styles.chipText, active && styles.chipTextActive]}>{option.label}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

function GroupHeader({ title, count }: { title: string; count: number }) {
  return (
    <View style={styles.groupHeader}>
      <View style={styles.plaque}>
        <View style={styles.plaquePin} />
        <Text style={styles.groupTitle} numberOfLines={1}>
          {title}
        </Text>
        <View style={styles.plaqueDivider} />
        <Text style={styles.groupCount}>{count}</Text>
        <View style={styles.plaquePin} />
      </View>
      <View style={styles.groupRule} />
    </View>
  );
}

function ShelfRow({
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
  return (
    <View style={styles.shelfBlock}>
      <View style={styles.coverRow}>
        {items.map((item) => (
          <BookCover key={item.id} item={item} width={coverWidth} onOpen={onOpen} />
        ))}
        {spacerCount > 0 ? (
          <View style={{ width: coverWidth, alignItems: 'center' }}>
            <Bookend height={coverWidth * 0.54} />
          </View>
        ) : null}
        {Array.from({ length: Math.max(0, spacerCount - 1) }).map((_, index) => (
          <View key={`spacer-${index}`} style={{ width: coverWidth }} />
        ))}
      </View>

      <ShelfPlank />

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

function Bookend({ height }: { height: number }) {
  return (
    <View style={[styles.bookend, { height }]}>
      <View style={styles.bookendArm} />
      <View style={styles.bookendBase} />
    </View>
  );
}

function ShelfPlank() {
  return (
    <View style={styles.plankWrap}>
      <LinearGradient
        colors={['#A4714B', '#6C452A', '#3B2415']}
        locations={[0, 0.34, 1]}
        style={styles.plank}
      />
      <View style={styles.plankHighlight} />
      <View style={styles.plankInset} />
      <View style={styles.plankBracketLeft} />
      <View style={styles.plankBracketRight} />
      <LinearGradient
        colors={['rgba(0,0,0,0.55)', 'rgba(0,0,0,0)']}
        style={styles.plankShadow}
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
    ? width * (0.98 + (seed % 3) * 0.03)
    : width * (1.25 + (seed % 5) * 0.035);
  const tilt = ((seed % 5) - 2) * 0.28;
  const edge = isGame ? 4 : 3;
  const innerWidth = width - edge;
  const bodyHeight = coverHeight + (isGame ? 4 : 2);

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
        <View style={styles.coverClip}>
          <CoverArt item={item} width={innerWidth} height={coverHeight} />
          {isGame ? (
            <>
              <View pointerEvents="none" style={styles.gameGloss} />
              <View pointerEvents="none" style={styles.gameLid} />
            </>
          ) : (
            <>
              <View pointerEvents="none" style={styles.coverSpine} />
              <View pointerEvents="none" style={styles.coverSheen} />
            </>
          )}
        </View>
      </View>
    </Pressable>
  );
}

function CoverArt({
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
  const showText = width >= 78;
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

function IndexRow({
  item,
  onOpen,
}: {
  item: CollectionItem;
  onOpen: (item: CollectionItem) => void;
}) {
  const meta = [item.publisher, item.year].filter(Boolean).join(' · ');
  const isGame = item.itemType === 'boardgame';
  return (
    <Pressable
      onPress={() => onOpen(item)}
      accessibilityRole="button"
      accessibilityLabel={item.title}
      style={({ pressed }) => [styles.indexRow, pressed && styles.indexRowPressed]}
    >
      <View style={styles.indexCover}>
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

function MiniStat({ value, label }: { value: number; label: string }) {
  return (
    <View style={styles.miniStat}>
      <Text style={styles.miniStatValue}>{value}</Text>
      <Text style={styles.miniStatLabel}>{label}</Text>
    </View>
  );
}

function CatalogFooter({
  stats,
  bottomInset,
}: {
  stats: CollectionStats;
  bottomInset: number;
}) {
  return (
    <View style={[styles.catalogFooterWrap, { marginBottom: bottomInset + 24 }]}>
      <View style={styles.catalogCard}>
        <View style={styles.catalogPin} />
        <Text style={styles.catalogKicker}>CATALOGUE</Text>
        <View style={styles.catalogStats}>
          <MiniStat value={stats.items} label="Volumes" />
          <View style={styles.catalogDivider} />
          <MiniStat value={stats.publishers} label="Publishers" />
          <View style={styles.catalogDivider} />
          <MiniStat value={stats.languages} label="Languages" />
          <View style={styles.catalogDivider} />
          <MiniStat value={stats.tags} label="Tags" />
        </View>
        <Text style={styles.catalogNote}>A pocket library, catalogued by hand.</Text>
      </View>
    </View>
  );
}

function EmptyState({ onClose }: { onClose: () => void }) {
  return (
    <View style={styles.empty}>
      <View style={styles.emptyShelf}>
        {[64, 84, 72, 90].map((height, index) => (
          <LinearGradient
            key={index}
            colors={[COVER_COLORS[index % COVER_COLORS.length].top, COVER_COLORS[index % COVER_COLORS.length].bottom]}
            style={[styles.emptySpine, { height }]}
          />
        ))}
      </View>
      <View style={styles.emptyPlank} />
      <Text style={styles.emptyTitle}>This shelf is waiting</Text>
      <Text style={styles.emptyBody}>
        Scan a book or game into this collection and it will appear here, sorted however you like.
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

function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <View style={styles.empty}>
      <Text style={styles.emptyTitle}>The shelf could not be loaded</Text>
      <Text style={styles.errorBody}>{message}</Text>
      <Pressable
        onPress={onRetry}
        style={({ pressed }) => [styles.emptyButton, pressed && styles.pressed]}
      >
        <Text style={styles.emptyButtonText}>Try again</Text>
      </Pressable>
    </View>
  );
}

function ItemDetail({ item, onClose }: { item: CollectionItem | null; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  if (!item) return null;

  const isGame = item.itemType === 'boardgame';
  const detailCoverWidth = isGame ? 138 : 112;
  const detailCoverHeight = isGame ? 138 : 164;
  const facts: [string, string][] = [
    ['Publisher', item.publisher],
    ['Language', item.language ? item.language[0].toUpperCase() + item.language.slice(1) : ''],
    ['Year', item.year],
    ['Series / group', item.group],
    ...(isGame
      ? ([
          ['Players', item.players],
          ['Play time', item.playTime],
          ['Age', item.ageGroup],
        ] as [string, string][])
      : []),
    ['ISBN-13', item.isbn13],
    ['UPC / ISBN-10', item.upc],
    ['Tags', item.tags.length ? item.tags.join(', ') : ''],
  ];
  const visibleFacts = facts.filter(([, value]) => Boolean(value));

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.modalBackdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 16) }]}>
          <LinearGradient
            colors={['#F7EDDA', '#EADABC']}
            style={StyleSheet.absoluteFill}
            pointerEvents="none"
          />
          <View style={styles.sheetGrip} />
          <ScrollView
            contentContainerStyle={styles.sheetContent}
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.detailTop}>
              <View style={styles.detailCover}>
                <View style={styles.detailCoverClip}>
                  <CoverArt item={item} width={detailCoverWidth} height={detailCoverHeight} />
                </View>
              </View>
              <View style={styles.detailHeadline}>
                <Text style={styles.detailKicker}>FROM THE SHELF</Text>
                <Text style={styles.detailTitle}>{item.title}</Text>
                {item.creators ? (
                  <Text style={styles.detailCreators}>{item.creators}</Text>
                ) : null}
                <View style={styles.detailChips}>
                  {item.language ? (
                    <View style={styles.detailChip}>
                      <Text style={styles.detailChipText}>{item.language}</Text>
                    </View>
                  ) : null}
                  {item.year ? (
                    <View style={styles.detailChip}>
                      <Text style={styles.detailChipText}>{item.year}</Text>
                    </View>
                  ) : null}
                  <View style={[styles.detailChip, styles.detailChipWarm]}>
                    <Text style={[styles.detailChipText, styles.detailChipTextWarm]}>
                      {typeLabel(item.itemType)}
                    </Text>
                  </View>
                </View>
              </View>
            </View>

            <View style={styles.detailRule} />

            {visibleFacts.map(([label, value]) => (
              <View key={label} style={styles.factRow}>
                <Text style={styles.factLabel}>{label}</Text>
                <Text style={styles.factValue}>{value}</Text>
              </View>
            ))}

            {item.description ? (
              <View style={styles.detailSection}>
                <Text style={styles.detailSectionTitle}>About this item</Text>
                <Text style={styles.detailProse}>{item.description}</Text>
              </View>
            ) : null}

            {item.notes ? (
              <View style={styles.detailSection}>
                <Text style={styles.detailSectionTitle}>Notes</Text>
                <Text style={styles.detailProse}>{item.notes}</Text>
              </View>
            ) : null}
          </ScrollView>

          <Pressable
            onPress={onClose}
            style={({ pressed }) => [styles.sheetClose, pressed && styles.pressed]}
          >
            <Text style={styles.sheetCloseText}>Close</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: room.bottom,
  },
  listContent: {
    paddingBottom: 16,
  },
  pressed: {
    opacity: 0.78,
  },
  topGlow: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 240,
  },
  panelLine: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 1,
    backgroundColor: 'rgba(255, 225, 180, 0.035)',
  },
  leftRail: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    width: 9,
    borderRightWidth: 1,
    borderRightColor: 'rgba(201, 162, 74, 0.16)',
  },
  rightRail: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    right: 0,
    width: 9,
    borderLeftWidth: 1,
    borderLeftColor: 'rgba(201, 162, 74, 0.16)',
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: PAGE_PADDING,
    paddingBottom: 10,
    gap: 10,
  },
  backButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingVertical: 4,
    paddingRight: 4,
  },
  backChevron: {
    color: room.brass,
    fontSize: 28,
    lineHeight: 30,
    marginTop: -2,
  },
  backLabel: {
    color: room.brass,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.4,
  },
  topTitles: {
    flex: 1,
  },
  topKicker: {
    color: room.brass,
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 2.1,
  },
  topTitle: {
    color: room.paper,
    fontSize: 24,
    fontFamily: serif,
    fontWeight: '700',
    letterSpacing: 0.2,
    marginTop: 1,
  },
  countPill: {
    minWidth: 36,
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(20, 13, 8, 0.72)',
    borderWidth: 1,
    borderColor: 'rgba(201, 162, 74, 0.42)',
    alignItems: 'center',
  },
  countPillText: {
    color: room.brassSoft,
    fontSize: 13,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  controls: {
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(201, 162, 74, 0.22)',
    backgroundColor: 'rgba(12, 8, 5, 0.55)',
  },
  controlsTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: PAGE_PADDING,
    paddingTop: 2,
    paddingBottom: 9,
  },
  controlsLabel: {
    color: 'rgba(234, 208, 154, 0.72)',
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.1,
    textTransform: 'uppercase',
  },
  controlsHint: {
    color: room.brass,
    fontWeight: '600',
    textTransform: 'none',
    letterSpacing: 0,
  },
  segmented: {
    flexDirection: 'row',
    padding: 2,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(8, 5, 3, 0.7)',
    borderWidth: 1,
    borderColor: 'rgba(201, 162, 74, 0.24)',
  },
  segment: {
    paddingHorizontal: 13,
    paddingVertical: 5,
    borderRadius: radius.pill,
  },
  segmentActive: {
    backgroundColor: room.brass,
  },
  segmentText: {
    color: room.paperMuted,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.3,
  },
  segmentTextActive: {
    color: room.brassInk,
  },
  chipRow: {
    gap: 7,
    paddingHorizontal: PAGE_PADDING,
    paddingRight: PAGE_PADDING + 8,
  },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 3,
    backgroundColor: 'rgba(30, 19, 12, 0.85)',
    borderWidth: 1,
    borderColor: 'rgba(201, 162, 74, 0.22)',
  },
  chipActive: {
    backgroundColor: room.brass,
    borderColor: room.brass,
  },
  chipText: {
    color: room.paperMuted,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  chipTextActive: {
    color: room.brassInk,
  },
  listIntro: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: PAGE_PADDING,
    paddingTop: 14,
    paddingBottom: 2,
  },
  introRule: {
    flex: 1,
    height: 1,
    backgroundColor: 'rgba(201, 162, 74, 0.14)',
  },
  shelfHint: {
    color: 'rgba(200, 179, 149, 0.72)',
    fontSize: 10,
    lineHeight: 14,
    textAlign: 'center',
    flexShrink: 1,
  },
  groupHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: PAGE_PADDING,
    marginTop: 24,
    marginBottom: 12,
    gap: 10,
  },
  plaque: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 2,
    backgroundColor: 'rgba(18, 11, 7, 0.82)',
    borderWidth: 1,
    borderColor: 'rgba(201, 162, 74, 0.38)',
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
    elevation: 3,
  },
  plaquePin: {
    width: 3,
    height: 3,
    borderRadius: 2,
    backgroundColor: room.brass,
    opacity: 0.8,
  },
  plaqueDivider: {
    width: 1,
    height: 11,
    backgroundColor: 'rgba(201, 162, 74, 0.3)',
  },
  groupTitle: {
    color: room.paper,
    fontSize: 15,
    fontFamily: serif,
    fontWeight: '700',
    letterSpacing: 0.2,
    maxWidth: '62%',
  },
  groupCount: {
    color: room.brass,
    fontSize: 10,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  groupRule: {
    flex: 1,
    height: 1,
    backgroundColor: 'rgba(201, 162, 74, 0.16)',
  },
  shelfBlock: {
    paddingHorizontal: PAGE_PADDING,
    marginBottom: 2,
  },
  coverRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: SHELF_GAP,
  },
  coverPress: {
    borderRadius: 3,
  },
  coverPressed: {
    opacity: 0.84,
    transform: [{ scale: 0.97 }],
  },
  bookShadow: {
    shadowColor: '#000',
    shadowOpacity: 0.62,
    shadowRadius: 7,
    shadowOffset: { width: 0, height: 8 },
    elevation: 9,
  },
  bookBody: {
    paddingRight: 3,
    paddingBottom: 2,
    borderRadius: 2,
    backgroundColor: room.page,
  },
  gameBody: {
    paddingRight: 4,
    paddingBottom: 4,
    borderRadius: 2,
    backgroundColor: '#160D08',
  },
  coverClip: {
    flex: 1,
    borderRadius: 1,
    overflow: 'hidden',
    backgroundColor: '#0A0705',
  },
  coverSpine: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    width: 5,
    backgroundColor: 'rgba(0,0,0,0.25)',
    borderRightWidth: 1,
    borderRightColor: 'rgba(255,255,255,0.16)',
  },
  coverSheen: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    height: 1.5,
    backgroundColor: 'rgba(255,255,255,0.28)',
  },
  gameGloss: {
    position: 'absolute',
    left: '58%',
    top: -20,
    width: 14,
    height: '150%',
    backgroundColor: 'rgba(255,255,255,0.10)',
    transform: [{ rotate: '20deg' }],
  },
  gameLid: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    height: 2,
    backgroundColor: 'rgba(255,255,255,0.18)',
  },
  bookend: {
    width: 12,
    justifyContent: 'flex-end',
    alignItems: 'center',
    opacity: 0.9,
  },
  bookendArm: {
    position: 'absolute',
    left: 2,
    bottom: 3,
    width: 4,
    height: '100%',
    borderRadius: 1,
    backgroundColor: '#3B2A1B',
    borderLeftWidth: 1,
    borderLeftColor: 'rgba(201, 162, 74, 0.35)',
  },
  bookendBase: {
    width: 12,
    height: 3,
    borderRadius: 1,
    backgroundColor: '#2A1B10',
  },
  plankWrap: {
    height: 23,
    marginTop: 2,
  },
  plank: {
    height: 13,
    borderRadius: 2,
  },
  plankHighlight: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 2,
    backgroundColor: 'rgba(255, 225, 185, 0.34)',
  },
  plankInset: {
    position: 'absolute',
    top: 5,
    left: 0,
    right: 0,
    height: 1,
    backgroundColor: 'rgba(0,0,0,0.32)',
  },
  plankBracketLeft: {
    position: 'absolute',
    top: 13,
    left: 6,
    width: 9,
    height: 9,
    backgroundColor: '#1D110A',
    borderTopLeftRadius: 1,
    borderTopRightRadius: 1,
  },
  plankBracketRight: {
    position: 'absolute',
    top: 13,
    right: 6,
    width: 9,
    height: 9,
    backgroundColor: '#1D110A',
    borderTopLeftRadius: 1,
    borderTopRightRadius: 1,
  },
  plankShadow: {
    position: 'absolute',
    top: 13,
    left: 2,
    right: 2,
    height: 10,
  },
  captionRow: {
    flexDirection: 'row',
    gap: SHELF_GAP,
    paddingTop: 6,
    minHeight: 28,
  },
  caption: {
    color: 'rgba(200, 179, 149, 0.68)',
    fontSize: 9.5,
    lineHeight: 12,
    fontWeight: '600',
  },
  groupGap: {
    height: 12,
  },
  fallbackCover: {
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 9,
    justifyContent: 'space-between',
    overflow: 'hidden',
  },
  fallbackBook: {
    borderColor: 'rgba(255,255,255,0.08)',
  },
  fallbackGame: {
    borderColor: 'rgba(0,0,0,0.35)',
  },
  fallbackInset: {
    position: 'absolute',
    top: 4,
    left: 4,
    right: 4,
    bottom: 4,
    borderWidth: 1,
    opacity: 0.22,
  },
  fallbackMonogram: {
    position: 'absolute',
    right: -4,
    bottom: -12,
    fontSize: 54,
    fontWeight: '800',
    opacity: 0.12,
  },
  clothBand: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    width: 5,
    opacity: 0.7,
  },
  gameBand: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    height: 7,
    opacity: 0.75,
  },
  fallbackBody: {
    marginTop: 8,
    gap: 6,
    flex: 1,
    justifyContent: 'center',
    paddingLeft: 2,
  },
  fallbackTitle: {
    fontFamily: serif,
    fontWeight: '700',
  },
  fallbackFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingLeft: 2,
  },
  fallbackRule: {
    height: 1,
    flex: 1,
    opacity: 0.45,
  },
  fallbackType: {
    fontSize: 6.5,
    fontWeight: '800',
    letterSpacing: 1.1,
    opacity: 0.8,
  },
  indexRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: PAGE_PADDING,
    marginBottom: 8,
    padding: 10,
    borderRadius: 3,
    backgroundColor: 'rgba(22, 14, 9, 0.88)',
    borderWidth: 1,
    borderColor: 'rgba(201, 162, 74, 0.16)',
    gap: 12,
  },
  indexRowPressed: {
    backgroundColor: 'rgba(38, 24, 15, 0.92)',
  },
  indexCover: {
    borderRadius: 2,
    overflow: 'hidden',
    backgroundColor: '#0A0705',
    shadowColor: '#000',
    shadowOpacity: 0.45,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 3 },
    elevation: 4,
  },
  indexBody: {
    flex: 1,
    gap: 3,
  },
  indexTitle: {
    color: room.paper,
    fontSize: 15,
    fontFamily: serif,
    fontWeight: '700',
    lineHeight: 19,
  },
  indexCreator: {
    color: room.paperMuted,
    fontSize: 12,
  },
  indexMeta: {
    color: room.brass,
    fontSize: 10,
    fontWeight: '600',
  },
  indexSide: {
    alignItems: 'flex-end',
    gap: 6,
    maxWidth: 78,
  },
  languageBadge: {
    borderRadius: radius.pill,
    backgroundColor: 'rgba(10, 6, 4, 0.7)',
    borderWidth: 1,
    borderColor: 'rgba(201, 162, 74, 0.2)',
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  languageBadgeText: {
    color: room.paperMuted,
    fontSize: 9,
    fontWeight: '700',
    textTransform: 'capitalize',
  },
  indexType: {
    color: 'rgba(201, 162, 74, 0.55)',
    fontSize: 8,
    fontWeight: '800',
    letterSpacing: 0.9,
    textTransform: 'uppercase',
  },
  catalogFooterWrap: {
    paddingHorizontal: PAGE_PADDING + 10,
    paddingTop: 30,
  },
  catalogCard: {
    borderRadius: 4,
    backgroundColor: '#EEDFC2',
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 12,
    borderWidth: 1,
    borderColor: '#C9AE80',
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
    elevation: 5,
  },
  catalogPin: {
    position: 'absolute',
    top: 7,
    alignSelf: 'center',
    width: 5,
    height: 5,
    borderRadius: 3,
    backgroundColor: '#9B7B4D',
    opacity: 0.6,
  },
  catalogKicker: {
    color: '#8B6B40',
    fontSize: 8,
    fontWeight: '800',
    letterSpacing: 2.2,
    textAlign: 'center',
    marginBottom: 10,
  },
  catalogStats: {
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  miniStat: {
    flex: 1,
    alignItems: 'center',
    gap: 1,
  },
  miniStatValue: {
    color: room.paperInk,
    fontSize: 17,
    fontFamily: serif,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  miniStatLabel: {
    color: '#8B6B40',
    fontSize: 7.5,
    fontWeight: '800',
    letterSpacing: 0.7,
    textTransform: 'uppercase',
  },
  catalogDivider: {
    width: 1,
    backgroundColor: 'rgba(139, 107, 64, 0.28)',
    marginVertical: 2,
  },
  catalogNote: {
    color: '#9B7B4D',
    fontSize: 9,
    fontStyle: 'italic',
    textAlign: 'center',
    marginTop: 10,
  },
  loadingState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
    paddingBottom: 40,
  },
  loadingShelf: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 5,
    opacity: 0.8,
  },
  loadingSpine: {
    width: 24,
    borderRadius: 1,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
  },
  loadingPlankWrap: {
    width: 170,
    height: 20,
    marginTop: 2,
  },
  loadingPlank: {
    height: 12,
    borderRadius: 2,
  },
  loadingTitle: {
    color: room.paper,
    fontSize: 21,
    fontFamily: serif,
    fontWeight: '700',
    marginTop: 16,
  },
  loadingMeta: {
    color: room.paperMuted,
    fontSize: 12,
    marginTop: 6,
    textAlign: 'center',
  },
  empty: {
    marginHorizontal: PAGE_PADDING + 10,
    marginTop: 38,
    padding: 22,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: 'rgba(201, 162, 74, 0.22)',
    backgroundColor: 'rgba(20, 13, 8, 0.82)',
    alignItems: 'center',
  },
  emptyShelf: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 4,
  },
  emptySpine: {
    width: 22,
    borderRadius: 1,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  emptyPlank: {
    width: 140,
    height: 8,
    borderRadius: 2,
    backgroundColor: room.wood,
    marginTop: 2,
    marginBottom: 22,
  },
  emptyTitle: {
    color: room.paper,
    fontSize: 22,
    fontFamily: serif,
    fontWeight: '700',
    textAlign: 'center',
  },
  emptyBody: {
    color: room.paperMuted,
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
    marginTop: 8,
  },
  errorBody: {
    color: colors.error,
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
    marginTop: 10,
  },
  emptyButton: {
    marginTop: 18,
    backgroundColor: room.brass,
    borderRadius: 3,
    paddingHorizontal: 18,
    paddingVertical: 11,
  },
  emptyButtonText: {
    color: room.brassInk,
    fontSize: 13,
    fontWeight: '800',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(2, 1, 1, 0.78)',
    justifyContent: 'flex-end',
  },
  sheet: {
    maxHeight: '89%',
    backgroundColor: '#F2E5CE',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderWidth: 1,
    borderColor: '#C9AE80',
    paddingTop: 10,
    overflow: 'hidden',
  },
  sheetGrip: {
    alignSelf: 'center',
    width: 42,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#B79B70',
    marginBottom: 4,
  },
  sheetContent: {
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 12,
  },
  detailTop: {
    flexDirection: 'row',
    gap: 16,
  },
  detailCover: {
    borderRadius: 2,
    backgroundColor: '#0A0705',
    shadowColor: '#000',
    shadowOpacity: 0.5,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 8 },
    elevation: 8,
  },
  detailCoverClip: {
    borderRadius: 2,
    overflow: 'hidden',
  },
  detailHeadline: {
    flex: 1,
    gap: 6,
  },
  detailKicker: {
    color: '#9B3A2E',
    fontSize: 8,
    fontWeight: '800',
    letterSpacing: 1.8,
  },
  detailTitle: {
    color: room.paperInk,
    fontSize: 22,
    fontFamily: serif,
    fontWeight: '700',
    lineHeight: 27,
  },
  detailCreators: {
    color: '#6E5438',
    fontSize: 13,
    lineHeight: 18,
  },
  detailChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 4,
  },
  detailChip: {
    borderRadius: radius.pill,
    backgroundColor: 'rgba(255,255,255,0.32)',
    borderWidth: 1,
    borderColor: '#C7AA7A',
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  detailChipWarm: {
    backgroundColor: '#E6D0AA',
    borderColor: '#B38B55',
  },
  detailChipText: {
    color: '#6E5438',
    fontSize: 9,
    fontWeight: '700',
    textTransform: 'capitalize',
  },
  detailChipTextWarm: {
    color: '#5C3D1E',
  },
  detailRule: {
    height: 1,
    backgroundColor: '#C7AA7A',
    opacity: 0.8,
    marginVertical: 16,
  },
  factRow: {
    flexDirection: 'row',
    paddingVertical: 7,
    gap: 14,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(199, 170, 122, 0.28)',
  },
  factLabel: {
    width: 104,
    color: '#8B6B40',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.7,
    textTransform: 'uppercase',
  },
  factValue: {
    flex: 1,
    color: room.paperInk,
    fontSize: 13,
    lineHeight: 19,
  },
  detailSection: {
    marginTop: 18,
    gap: 6,
  },
  detailSectionTitle: {
    color: '#9B3A2E',
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 1.4,
    textTransform: 'uppercase',
  },
  detailProse: {
    color: room.paperInk,
    fontSize: 13,
    lineHeight: 21,
  },
  sheetClose: {
    marginHorizontal: 20,
    marginTop: 6,
    paddingVertical: 13,
    borderRadius: 3,
    backgroundColor: '#2C1A10',
    alignItems: 'center',
  },
  sheetCloseText: {
    color: room.paper,
    fontSize: 14,
    fontWeight: '800',
  },
});
