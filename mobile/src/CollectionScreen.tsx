import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { getItemPage, LibibError, type LibibLibrary, type LibibSession } from './libib';
import { getCache, type CacheHandle } from './cache';
import { cacheCovers, deleteCachedCovers } from './coverCache';
import type { AdapterSettings } from './adapters/types';
import {
  buildShelves,
  chunkShelfItems,
  collectionStats,
  coverUrlWithVersion,
  normalizeCollectionItems,
  serverSortKey,
  SORT_OPTIONS,
  type CollectionItem,
  type SortKey,
} from './collection';
import { BackButton } from './BackButton';
import { findBoxSize, loadBoxSizes, type BoxSizeMap } from './boxSizes';
import {
  PAGE_PADDING,
  SHELF_GAP,
  room,
  plural,
  shelfKindForItems,
  shelfKindForTitle,
  type ShelfKind,
  type ViewMode,
} from './shelves/look';
import {
  CatalogFooter,
  EmptyState,
  GroupHeader,
  IndexRow,
  LoadingShelf,
  RoomBackground,
  ShelfRow,
  SkeletonShelfRow,
} from './shelves/shelves';
import { ItemDetail } from './shelves/detail';
import { CoverPicker } from './shelves/CoverPicker';
import { BackupSheet } from './BackupSheet';
import { styles } from './shelves/styles';

type Row =
  | { kind: 'header'; key: string; title: string; count: number }
  | { kind: 'shelf'; key: string; items: CollectionItem[] }
  | { kind: 'item'; key: string; item: CollectionItem }
  | { kind: 'skeleton'; key: string }
  | { kind: 'gap'; key: string };

const PAGE_SIZE = 50;

function relativeTime(from: number): string {
  const minutes = Math.max(0, Math.round((Date.now() - from) / 60_000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

function mergeItems(current: CollectionItem[], next: CollectionItem[]): CollectionItem[] {
  if (!next.length) return current;
  const seen = new Set(current.map((item) => item.id));
  const fresh = next.filter((item) => !seen.has(item.id));
  return fresh.length ? [...current, ...fresh] : current;
}

export function CollectionScreen({
  session,
  library,
  libraries,
  adapterIds,
  apiKeys = {},
  onClose,
  onLogout,
}: {
  session: LibibSession;
  library: LibibLibrary;
  libraries?: LibibLibrary[];
  adapterIds?: string[];
  apiKeys?: AdapterSettings;
  onClose: () => void;
  onLogout: () => void;
}) {
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const listRef = useRef<FlatList<Row>>(null);
  const [items, setItems] = useState<CollectionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [cacheAsOf, setCacheAsOf] = useState<number | null>(null);
  const [sort, setSort] = useState<SortKey>('title');
  const [view, setView] = useState<ViewMode>('shelves');
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState<CollectionItem | null>(null);
  const [coverItem, setCoverItem] = useState<CollectionItem | null>(null);
  const [backupOpen, setBackupOpen] = useState(false);
  const [boxSizes, setBoxSizes] = useState<BoxSizeMap>({});
  /** Bumped by a manual refresh so every cover URL bypasses the image caches. */
  const [coverEpoch, setCoverEpoch] = useState(0);
  /** First item of each loaded page: a shelf row always starts there. */
  const [rowBreakIds, setRowBreakIds] = useState<string[]>([]);

  const offsetRef = useRef(0);
  const hasMoreRef = useRef(true);
  const loadingMoreRef = useRef(false);
  const loadMoreErrorRef = useRef<string | null>(null);
  const generationRef = useRef(0);
  const itemsRef = useRef<CollectionItem[]>([]);
  const cacheRef = useRef<CacheHandle | null>(null);
  /** Cover generation whose saved files were already replaced by a refresh. */
  const clearedEpochRef = useRef(0);

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  const resetPaging = useCallback(() => {
    offsetRef.current = 0;
    hasMoreRef.current = true;
    loadingMoreRef.current = false;
    loadMoreErrorRef.current = null;
    setHasMore(true);
    setLoadingMore(false);
    setLoadMoreError(null);
    setRowBreakIds([]);
  }, []);

  /**
   * A manual refresh appends a version to cover URLs, which also evicts them
   * from React Native's image cache and Skia's decoded-image cache. Libib often
   * keeps the same cover filename after an edit, so a plain reload would show
   * the old bitmap again.
   */
  const stampItems = useCallback(
    (next: CollectionItem[]) =>
      coverEpoch
        ? next.map((item) => ({
            ...item,
            coverUrl: coverUrlWithVersion(item.coverUrl, coverEpoch),
          }))
        : next,
    [coverEpoch],
  );

  useEffect(() => {
    let active = true;
    loadBoxSizes()
      .then((map) => {
        if (active) setBoxSizes(map);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    const clearCovers = coverEpoch !== 0 && clearedEpochRef.current !== coverEpoch;
    const generation = generationRef.current + 1;
    generationRef.current = generation;
    offsetRef.current = 0;
    hasMoreRef.current = true;
    loadingMoreRef.current = false;

    void (async () => {
      let cached: CollectionItem[] = [];

      try {
        const cache = await getCache();
        if (!active || generation !== generationRef.current) return;
        cacheRef.current = cache;
        const snapshot = cache.snapshot(library.id);
        setCacheAsOf(snapshot.lastSeenAt ?? null);
        cached = stampItems(cache.page(library.id, sort, 0, PAGE_SIZE));
        if (cached.length) {
          itemsRef.current = cached;
          setItems(cached);
          offsetRef.current = cached.length;
          setLoading(false);
          setStale(true);
        }
      } catch {
        // Cache is best-effort; the network request below is still attempted.
      }

      try {
        const page = await getItemPage(session, library.id, 0, serverSortKey(sort));
        if (!active || generation !== generationRef.current) return;
        const nextItems = stampItems(normalizeCollectionItems(page.items));
        setItems(nextItems);
        itemsRef.current = nextItems;
        const nextOffset =
          page.nextOffset !== undefined && page.nextOffset > 0
            ? page.nextOffset
            : page.items.length;
        offsetRef.current = nextOffset;
        const done =
          page.items.length === 0 ||
          nextOffset <= 0 ||
          (page.limit !== undefined && page.limit > 0 && page.items.length < page.limit);
        hasMoreRef.current = !done;
        setHasMore(!done);
        setLoading(false);
        setRefreshing(false);
        setError(null);
        setStale(false);
        setCacheAsOf(Date.now());
        const cache = cacheRef.current;
        if (cache) {
          let ready: Promise<void> = Promise.resolve();
          if (clearCovers) {
            clearedEpochRef.current = coverEpoch;
            ready = deleteCachedCovers(await cache.clearCoverPaths(library.id)).catch(
              () => undefined,
            );
          }
          void ready
            .then(() => cache.upsertPage(library.id, nextItems))
            .then(() => cacheCovers(cache, library.id, nextItems))
            .catch(() => undefined);
        }
      } catch (nextError) {
        if (!active || generation !== generationRef.current) return;
        if (nextError instanceof LibibError && nextError.outcome === 'logout') {
          onLogout();
          return;
        }
        if (cached.length) {
          setLoading(false);
          setRefreshing(false);
          setError(null);
          setStale(true);
          return;
        }
        setItems([]);
        hasMoreRef.current = false;
        setHasMore(false);
        setError(nextError instanceof Error ? nextError.message : 'Could not load this collection.');
        setLoading(false);
        setRefreshing(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [attempt, coverEpoch, library.id, onLogout, session, sort, stampItems]);

  const loadMore = useCallback(() => {
    if (loading || loadingMoreRef.current || !hasMoreRef.current || loadMoreErrorRef.current) {
      return;
    }
    loadingMoreRef.current = true;
    setLoadingMore(true);
    setLoadMoreError(null);

    const generation = generationRef.current;
    const offset = offsetRef.current;
    const cache = cacheRef.current;
    const cached = stampItems(cache?.page(library.id, sort, offset, PAGE_SIZE) ?? []);

    if (cached.length) {
      const seen = new Set(itemsRef.current.map((item) => item.id));
      const firstNew = cached.find((item) => !seen.has(item.id));
      if (firstNew) {
        setRowBreakIds((ids) => (ids.includes(firstNew.id) ? ids : [...ids, firstNew.id]));
      }
      setItems((current) => mergeItems(current, cached));
      setStale(true);
    }

    getItemPage(session, library.id, offset, serverSortKey(sort))
      .then((page) => {
        if (generation !== generationRef.current) return;
        const nextItems = stampItems(normalizeCollectionItems(page.items));
        const seen = new Set(itemsRef.current.map((item) => item.id));
        const firstNew = nextItems.find((item) => !seen.has(item.id));
        if (firstNew) {
          setRowBreakIds((ids) =>
            ids.includes(firstNew.id) ? ids : [...ids, firstNew.id],
          );
        }
        setItems((current) => mergeItems(current, nextItems));
        if (cache) {
          void cache
            .upsertPage(library.id, nextItems)
            .then(() => cacheCovers(cache, library.id, nextItems))
            .catch(() => undefined);
        }
        setStale(false);
        setCacheAsOf(Date.now());
        const nextOffset =
          page.nextOffset !== undefined && page.nextOffset > offset
            ? page.nextOffset
            : offset + page.items.length;
        offsetRef.current = nextOffset;
        const done =
          page.items.length === 0 ||
          nextOffset <= offset ||
          (page.limit !== undefined && page.limit > 0 && page.items.length < page.limit);
        hasMoreRef.current = !done;
        setHasMore(!done);
        loadingMoreRef.current = false;
        setLoadingMore(false);
      })
      .catch((nextError) => {
        if (generation !== generationRef.current) return;
        if (nextError instanceof LibibError && nextError.outcome === 'logout') {
          onLogout();
          return;
        }
        if (cached.length) {
          setStale(true);
          return;
        }
        const message =
          nextError instanceof Error ? nextError.message : 'Could not load more items.';
        loadMoreErrorRef.current = message;
        setLoadMoreError(message);
      })
      .finally(() => {
        if (generation === generationRef.current) {
          loadingMoreRef.current = false;
          setLoadingMore(false);
        }
      });
  }, [library.id, loading, onLogout, session, sort, stampItems]);

  const sizedItems = useMemo(
    () =>
      items.map((item) => {
        const box = findBoxSize(boxSizes, item);
        return box ? { ...item, box } : item;
      }),
    [boxSizes, items],
  );
  const stats = useMemo(() => collectionStats(sizedItems), [sizedItems]);
  const shelfKind = useMemo(
    () => shelfKindForItems(items, shelfKindForTitle(library.title)),
    [items, library.title],
  );
  const rawGroups = useMemo(
    () => buildShelves(sizedItems, sort, { preserveOrder: true }),
    [sizedItems, sort],
  );
  const groups = useMemo(() => {
    if (shelfKind !== 'games' || sort !== 'title') return rawGroups;
    // A crate wall reads as one continuous A–Z run; splitting it into A–C,
    // D–F… makes one-item crates and wastes a lot of vertical space.
    const ordered = rawGroups.flatMap((group) => group.items);
    return ordered.length ? [{ key: 'a-z', title: 'A–Z', items: ordered }] : [];
  }, [rawGroups, shelfKind, sort]);
  const isGameShelf = shelfKind === 'games';
  const columns = window.width >= 760 ? 5 : window.width >= 520 ? 4 : 3;
  const usableWidth = window.width - PAGE_PADDING * 2;
  const coverWidth = (usableWidth - SHELF_GAP * (columns - 1)) / columns;
  // Three boxes per bay keeps the edge print legible and every game on screen.
  const shelfColumns = isGameShelf ? Math.min(columns, 3) : columns;

  const columnBreaks = useMemo(() => {
    if (!rowBreakIds.length) return new Set<string>();
    const present = new Set(items.map((item) => item.id));
    return new Set(rowBreakIds.filter((id) => present.has(id)));
  }, [items, rowBreakIds]);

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

    const realRows = groups.flatMap((group) => {
      const chunks = chunkShelfItems(group.items, shelfColumns, columnBreaks);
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

    if (!items.length || !hasMore || loadMoreError || !loadingMore) return realRows;
    return [
      ...realRows,
      ...Array.from({ length: 3 }, (_, index) => ({
        kind: 'skeleton' as const,
        key: `skel:${index}`,
      })),
    ];
  }, [columnBreaks, groups, hasMore, items.length, loadMoreError, loadingMore, shelfColumns, view]);

  const chooseSort = (next: SortKey) => {
    if (next === sort) return;
    void Haptics.selectionAsync().catch(() => {});
    resetPaging();
    setLoading(true);
    setError(null);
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

  const updateItemCover = useCallback(
    (itemId: string, coverUrl: string) => {
      setItems((current) =>
        current.map((item) => (item.id === itemId ? { ...item, coverUrl } : item)),
      );
      setSelected((current) =>
        current && current.id === itemId ? { ...current, coverUrl } : current,
      );
      // The freshly uploaded file is the best local copy until Libib's new URL
      // arrives; record it so the old cached artwork cannot win on next launch.
      void cacheRef.current
        ?.setCoverPath(library.id, itemId, coverUrl, coverUrl)
        .catch(() => undefined);
    },
    [library.id],
  );

  const refresh = useCallback(() => {
    resetPaging();
    setRefreshing(true);
    setError(null);
    setAttempt((value) => value + 1);
  }, [resetPaging]);

  /** Reload the shelf and replace the saved cover files with Libib's current art. */
  const refreshCovers = useCallback(() => {
    void Haptics.selectionAsync().catch(() => {});
    resetPaging();
    setRefreshing(true);
    setError(null);
    setCoverEpoch(Date.now());
    setAttempt((value) => value + 1);
  }, [resetPaging]);

  /**
   * Reload one cover from its remote URL. Clearing the saved file and versioning
   * the URL bypasses both the device cover cache and the image loader caches.
   */
  const refreshItemCover = useCallback(
    (item: CollectionItem) => {
      void Haptics.selectionAsync().catch(() => {});
      const cache = cacheRef.current;
      const stored = cache?.items(library.id).find((entry) => entry.id === item.id);
      const remote =
        stored?.coverUrl && /^https?:\/\//i.test(stored.coverUrl)
          ? stored.coverUrl
          : item.coverUrl;
      const coverUrl = coverUrlWithVersion(remote, Date.now());
      const next = { ...item, coverUrl };

      setItems((current) =>
        current.map((entry) => (entry.id === item.id ? { ...entry, coverUrl } : entry)),
      );
      setSelected((current) =>
        current && current.id === item.id ? { ...current, coverUrl } : current,
      );

      if (!cache || !coverUrl) return;
      void cache
        .clearCoverPath(library.id, item.id)
        .then(async (path) => {
          await deleteCachedCovers(path ? [path] : []);
          await cacheCovers(cache, library.id, [next]);
        })
        .catch(() => undefined);
    },
    [library.id],
  );

  const retry = useCallback(() => {
    resetPaging();
    setLoading(true);
    setError(null);
    setAttempt((value) => value + 1);
  }, [resetPaging]);

  const retryLoadMore = useCallback(() => {
    loadMoreErrorRef.current = null;
    setLoadMoreError(null);
    loadMore();
  }, [loadMore]);

  const loadedSummary =
    library.unique_count > 0
      ? `Showing ${items.length} of ${library.unique_count} items`
      : `Showing ${items.length} ${items.length === 1 ? 'item' : 'items'}`;

  const backupLibraries = libraries && libraries.length ? libraries : [library];

  const listIntro = (
    <View>
      <View style={styles.listIntro}>
        <View style={styles.introRule} />
        <Text style={styles.shelfHint}>
          {hasMore
            ? `${loadedSummary} · scroll for more.`
            : view === 'shelves'
              ? `Sorted into ${plural(groups.length, 'shelf', 'shelves')}. Tap a ${
                  isGameShelf ? 'box' : 'cover'
                } to open the card.`
              : `Every item in one index. Tap a row to open the card.`}
        </Text>
        <View style={styles.introRule} />
      </View>
      {stale ? (
        <Text style={styles.staleNotice}>
          {`Showing the saved copy${
            cacheAsOf ? ` · last seen ${relativeTime(cacheAsOf)}` : ''
          }`}
        </Text>
      ) : null}
    </View>
  );

  const renderRow = useCallback(
    ({ item: row }: { item: Row }) => {
      switch (row.kind) {
        case 'header':
          return <GroupHeader title={row.title} count={row.count} kind={shelfKind} />;
        case 'shelf':
          return (
            <ShelfRow
              items={row.items}
              columns={columns}
              coverWidth={coverWidth}
              usableWidth={usableWidth}
              kind={shelfKind}
              onOpen={openItem}
            />
          );
        case 'skeleton':
          return (
            <SkeletonShelfRow
              columns={columns}
              coverWidth={coverWidth}
              kind={shelfKind}
              loading={loadingMore}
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
    [columns, coverWidth, loadingMore, openItem, shelfKind, usableWidth],
  );

  if (loading) {
    return (
      <View style={styles.screen}>
        <RoomBackground kind={shelfKind} />
        <View style={{ paddingTop: insets.top + 8 }}>
          <TopBar
            library={library}
            count={library.unique_count}
            kind={shelfKind}
            refreshing={refreshing}
            onClose={onClose}
            onRefresh={refreshCovers}
            onBackup={() => setBackupOpen(true)}
          />
          <Controls
            sort={sort}
            view={view}
            kind={shelfKind}
            onSort={chooseSort}
            onView={chooseView}
          />
        </View>
        <View style={styles.loadingState}>
          <LoadingShelf kind={shelfKind} />
          <ActivityIndicator color={room.brass} style={{ marginTop: 30 }} />
          <Text style={styles.loadingTitle}>
            {isGameShelf ? 'Unboxing the collection…' : 'Opening the stacks…'}
          </Text>
          <Text style={styles.loadingMeta}>Asking Libib for the first shelf</Text>
        </View>
        <BackupSheet
          visible={backupOpen}
          session={session}
          libraries={backupLibraries}
          onClose={() => setBackupOpen(false)}
        />
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      <RoomBackground kind={shelfKind} />
      <View style={{ paddingTop: insets.top + 8 }}>
        <TopBar
          library={library}
          count={library.unique_count || stats.items}
          kind={shelfKind}
          refreshing={refreshing}
          onClose={onClose}
          onRefresh={refreshCovers}
          onBackup={() => setBackupOpen(true)}
        />
        <Controls
          sort={sort}
          view={view}
          kind={shelfKind}
          onSort={chooseSort}
          onView={chooseView}
        />
      </View>

      <FlatList
        ref={listRef}
        testID="collection-list"
        data={rows}
        keyExtractor={(row) => row.key}
        renderItem={renderRow}
        onEndReached={loadMore}
        onEndReachedThreshold={1}
        maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
        ListHeaderComponent={listIntro}
        ListEmptyComponent={
          error ? (
            <ErrorState message={error} onRetry={retry} />
          ) : (
            <EmptyState kind={shelfKind} onClose={onClose} />
          )
        }
        ListFooterComponent={
          items.length ? (
            hasMore || loadingMore || loadMoreError ? (
              <LoadMoreFooter
                loading={loadingMore}
                error={loadMoreError}
                loaded={items.length}
                total={library.unique_count}
                bottomInset={insets.bottom}
                onRetry={retryLoadMore}
              />
            ) : (
              <CatalogFooter stats={stats} kind={shelfKind} bottomInset={insets.bottom} />
            )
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

      <ItemDetail
        item={selected}
        kind={shelfKind}
        onClose={() => setSelected(null)}
        onRefreshCover={selected ? () => refreshItemCover(selected) : undefined}
        onCoverPress={
          selected
            ? () => {
                setCoverItem(selected);
              }
            : undefined
        }
      />

      {coverItem ? (
        <CoverPicker
          key={coverItem.id}
          item={coverItem}
          session={session}
          adapterIds={adapterIds}
          apiKeys={apiKeys}
          libraryTitle={library.title}
          onClose={() => setCoverItem(null)}
          onLogout={onLogout}
          onUploaded={(coverUrl) => {
            updateItemCover(coverItem.id, coverUrl);
            setCoverItem(null);
          }}
        />
      ) : null}

      <BackupSheet
        visible={backupOpen}
        session={session}
        libraries={backupLibraries}
        onClose={() => setBackupOpen(false)}
      />
    </View>
  );
}

function TopBar({
  library,
  count,
  kind,
  refreshing,
  onClose,
  onRefresh,
  onBackup,
}: {
  library: LibibLibrary;
  count: number;
  kind: ShelfKind;
  refreshing: boolean;
  onClose: () => void;
  onRefresh: () => void;
  onBackup: () => void;
}) {
  return (
    <View style={styles.topBar}>
      <BackButton
        label="Scanner"
        tone="brass"
        accessibilityLabel="Back to the scanner"
        onPress={onClose}
      />

      <View style={styles.topTitles}>
        <Text style={styles.topKicker}>{kind === 'games' ? 'YOUR GAME SHELF' : 'YOUR LIBRARY'}</Text>
        <Text style={styles.topTitle} numberOfLines={1}>
          {library.title}
        </Text>
      </View>

      <Pressable
        onPress={onRefresh}
        disabled={refreshing}
        accessibilityRole="button"
        accessibilityLabel="Refresh this library and its covers from Libib"
        accessibilityState={{ disabled: refreshing, busy: refreshing }}
        hitSlop={6}
        style={({ pressed }) => [
          styles.refreshButton,
          pressed && styles.backupButtonPressed,
        ]}
      >
        {refreshing ? (
          <ActivityIndicator size="small" color={room.brass} />
        ) : (
          <Text style={styles.refreshButtonText}>↻</Text>
        )}
      </Pressable>

      <Pressable
        onPress={onBackup}
        accessibilityRole="button"
        accessibilityLabel="Back up this library"
        hitSlop={6}
        style={({ pressed }) => [styles.backupButton, pressed && styles.backupButtonPressed]}
      >
        <Text style={styles.backupButtonText}>Back up</Text>
      </Pressable>

      <View style={styles.countPill}>
        <Text style={styles.countPillText}>{count}</Text>
      </View>
    </View>
  );
}

function Controls({
  sort,
  view,
  kind,
  onSort,
  onView,
}: {
  sort: SortKey;
  view: ViewMode;
  kind: ShelfKind;
  onSort: (sort: SortKey) => void;
  onView: (view: ViewMode) => void;
}) {
  const options = SORT_OPTIONS.map((option) => {
    if (kind !== 'games') return option;
    if (option.key === 'creator') return { ...option, label: 'Designer', hint: 'Game designer' };
    return option;
  });
  const selected = options.find((option) => option.key === sort);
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
        {options.map((option) => {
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

function LoadMoreFooter({
  loading,
  error,
  loaded,
  total,
  bottomInset,
  onRetry,
}: {
  loading: boolean;
  error: string | null;
  loaded: number;
  total: number;
  bottomInset: number;
  onRetry: () => void;
}) {
  return (
    <View style={[styles.loadMore, { paddingBottom: bottomInset + 24 }]}>
      {error ? (
        <>
          <Text style={styles.errorBody}>{error}</Text>
          <Pressable
            onPress={onRetry}
            style={({ pressed }) => [styles.emptyButton, pressed && styles.pressed]}
          >
            <Text style={styles.emptyButtonText}>Try again</Text>
          </Pressable>
        </>
      ) : (
        <>
          <View style={styles.loadMoreSpinner}>
            {loading ? <ActivityIndicator color={room.brass} /> : null}
          </View>
          <Text style={styles.loadMoreText}>
            {loading
              ? 'Loading the next shelf'
              : total > 0
                ? `${loaded} of ${total} loaded`
                : `${loaded} loaded`}
          </Text>
        </>
      )}
    </View>
  );
}
