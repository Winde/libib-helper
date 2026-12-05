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
import { getAllItems, LibibError, type LibibLibrary, type LibibSession } from './libib';
import type { AdapterSettings } from './adapters/types';
import {
  buildShelves,
  collectionStats,
  normalizeCollectionItems,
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
} from './shelves/shelves';
import { ItemDetail } from './shelves/detail';
import { CoverPicker } from './shelves/CoverPicker';
import { styles } from './shelves/styles';

type Row =
  | { kind: 'header'; key: string; title: string; count: number }
  | { kind: 'shelf'; key: string; items: CollectionItem[] }
  | { kind: 'item'; key: string; item: CollectionItem }
  | { kind: 'gap'; key: string };

export function CollectionScreen({
  session,
  library,
  adapterIds,
  apiKeys = {},
  onClose,
  onLogout,
}: {
  session: LibibSession;
  library: LibibLibrary;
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
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ loaded: number; total?: number }>({
    loaded: 0,
  });
  const [sort, setSort] = useState<SortKey>('title');
  const [view, setView] = useState<ViewMode>('shelves');
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState<CollectionItem | null>(null);
  const [coverItem, setCoverItem] = useState<CollectionItem | null>(null);
  const [boxSizes, setBoxSizes] = useState<BoxSizeMap>({});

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
  const rawGroups = useMemo(() => buildShelves(sizedItems, sort), [sizedItems, sort]);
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

  const updateItemCover = useCallback((itemId: string, coverUrl: string) => {
    setItems((current) =>
      current.map((item) => (item.id === itemId ? { ...item, coverUrl } : item)),
    );
    setSelected((current) =>
      current && current.id === itemId ? { ...current, coverUrl } : current,
    );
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
          ? `Sorted into ${plural(groups.length, 'shelf', 'shelves')}. Tap a ${
              isGameShelf ? 'box' : 'cover'
            } to open the card.`
          : `Every item in one index. Tap a row to open the card.`}
      </Text>
      <View style={styles.introRule} />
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
        case 'item':
          return <IndexRow item={row.item} onOpen={openItem} />;
        case 'gap':
          return <View style={styles.groupGap} />;
        default:
          return null;
      }
    },
    [columns, coverWidth, openItem, shelfKind, usableWidth],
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
            onClose={onClose}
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
      <RoomBackground kind={shelfKind} />
      <View style={{ paddingTop: insets.top + 8 }}>
        <TopBar
          library={library}
          count={stats.items || library.unique_count}
          kind={shelfKind}
          onClose={onClose}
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
        data={rows}
        keyExtractor={(row) => row.key}
        renderItem={renderRow}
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
            <CatalogFooter stats={stats} kind={shelfKind} bottomInset={insets.bottom} />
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
    </View>
  );
}

function TopBar({
  library,
  count,
  kind,
  onClose,
}: {
  library: LibibLibrary;
  count: number;
  kind: ShelfKind;
  onClose: () => void;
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
    if (option.key === 'publisher') return { ...option, hint: 'Studio' };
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
