import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  Image,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  type TextInputProps,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  CameraView,
  useCameraPermissions,
  type BarcodeScanningResult,
  type BarcodeType,
} from 'expo-camera';
import * as Haptics from 'expo-haptics';
import {
  addItemByBarcode,
  createLibrary,
  createManualEntry,
  getLibraries,
  LibibError,
  login,
  uploadCover,
  type CoverFile,
  type LibibItemType,
  type LibibLibrary,
  type LibibSession,
} from './src/libib';
import { extractIdentifier, normalizeBarcode } from './src/isbn';
import {
  adapterSummary,
  defaultAdapterIds,
  orderedAdapters,
  resolveWithAdapters,
  type LookupOutcome,
} from './src/adapters';
import type { AdapterSettings, CoverCandidate } from './src/adapters/types';
import { AdapterSettingsModal } from './src/AdapterSettings';
import {
  chooseCoverFromReviews,
  cropCover,
  reviewCoverCandidates,
  type CoverAnalysis,
  type CoverCandidateReview,
  type CoverCrop,
} from './src/coverScore';
import { CoverCropEditor } from './src/shelves/CoverCropEditor';
import { CollectionScreen } from './src/CollectionScreen';
import { BackButton } from './src/BackButton';
import { boxKeysFor, boxSizeFromItem, rememberBoxSize } from './src/boxSizes';
import { LANGUAGES, languageLabel, replaceLanguageTag, tagsToText } from './src/tags';
import { checkForUpdate, checkForUpdateDetailed, downloadAndInstallUpdate, type AppUpdate } from './src/updater';
import { File, Paths } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import {
  addHistory,
  clearLibrary,
  clearSession,
  loadAdapterConfig,
  loadApiKeys,
  loadLibrary,
  loadSession,
  saveAdapterConfig,
  saveApiKeys,
  saveLibrary,
  saveSession,
  type AdapterConfig,
} from './src/storage';
import { colors, radius } from './src/theme';

const BARCODE_TYPES: BarcodeType[] = [
  'ean13',
  'ean8',
  'upc_a',
  'upc_e',
  'code39',
  'code93',
  'code128',
  'codabar',
  'qr',
];

type ScanResultState = 'working' | 'added' | 'duplicate' | 'not_found' | 'error';

interface ScanResult {
  ean: string;
  state: ScanResultState;
  message: string;
  title?: string;
  coverUrl?: string;
}

interface ReviewDraft {
  itemType: LibibItemType;
  barcode: string;
  title: string;
  creators: string;
  publisher: string;
  publishDate: string;
  isbn13: string;
  isbn10: string;
  players: string;
  playTime: string;
  ageGroup: string;
  description: string;
  price: string;
  tags: string;
  language: string;
  group: string;
  notes: string;
  lengthOf: string;
  coverUrl?: string;
  coverCandidates?: CoverCandidate[];
  sourceName?: string;
  sourceUrl?: string;
  sources?: string;
}

async function downloadCover(url: string): Promise<CoverFile | null> {
  try {
    const match = url.match(/\.(jpe?g|jfif|png|webp|gif)(?:\?|$)/i);
    const extension = (match?.[1] ?? 'jpg').toLowerCase();
    const safeExtension = extension === 'jfif' ? 'jpg' : extension;
    const name = `libib-cover-${Date.now()}.${safeExtension}`;
    const destination = new File(Paths.cache, name);
    await File.downloadFileAsync(url, destination);
    const type =
      safeExtension === 'webp'
        ? 'image/webp'
        : safeExtension === 'png'
          ? 'image/png'
          : safeExtension === 'gif'
            ? 'image/gif'
            : 'image/jpeg';
    return { uri: destination.uri, name, type };
  } catch {
    return null;
  }
}

function draftFromLookup(outcome: LookupOutcome): ReviewDraft {
  const { item, adapter, defaults } = outcome;
  const language = languageLabel(item.language ?? '');
  const tags = new Set(defaults.tags);
  if (language) tags.add(language);

  return {
    itemType: adapter.itemType,
    barcode: item.barcode,
    title: item.title.replace(/\s+/g, ' ').trim(),
    creators: item.creators,
    publisher: item.publisher,
    publishDate: item.publishDate,
    isbn13: item.isbn13 ?? '',
    isbn10: item.isbn10 ?? '',
    players: item.players ?? '',
    playTime: item.playTime ?? '',
    ageGroup: item.ageGroup ?? '',
    description: item.description,
    price: item.price,
    tags: tagsToText(Array.from(tags)),
    language,
    group: defaults.group ?? '',
    notes: defaults.notes ?? (item.sourceName ? `Source: ${item.sourceName}` : ''),
    lengthOf: '',
    coverUrl: item.coverUrl,
    coverCandidates: item.coverCandidates,
    sourceName: item.sourceName,
    sourceUrl: item.sourceUrl,
    sources: outcome.contributors?.join(', '),
  };
}

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <Root />
    </SafeAreaProvider>
  );
}

function Root() {
  const [booting, setBooting] = useState(true);
  const [session, setSession] = useState<LibibSession | null>(null);
  const [library, setLibrary] = useState<LibibLibrary | null>(null);
  const [libraries, setLibraries] = useState<LibibLibrary[] | null>(null);
  const [loadingLibraries, setLoadingLibraries] = useState(false);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const [adapterConfig, setAdapterConfig] = useState<AdapterConfig>({
    version: 1,
    byLibrary: {},
  });
  const [apiKeys, setApiKeys] = useState<AdapterSettings>({});

  useEffect(() => {
    (async () => {
      const [storedSession, storedLibrary, storedAdapters, storedKeys] = await Promise.all([
        loadSession(),
        loadLibrary(),
        loadAdapterConfig(),
        loadApiKeys(),
      ]);
      setSession(storedSession);
      setLibrary(storedLibrary);
      setAdapterConfig(storedAdapters);
      setApiKeys(storedKeys);
      setBooting(false);
    })();
  }, []);

  const refreshLibraries = useCallback(async (activeSession: LibibSession) => {
    setLoadingLibraries(true);
    setLibraryError(null);
    try {
      const next = await getLibraries(activeSession);
      setLibraries(next);
      if (next.length === 1) {
        setLibrary(next[0]);
        await saveLibrary(next[0]);
      }
    } catch (error) {
      if (error instanceof LibibError && error.outcome === 'logout') {
        await clearSession();
        setSession(null);
        return;
      }
      setLibraries([]);
      setLibraryError(error instanceof Error ? error.message : 'Could not load collections.');
    } finally {
      setLoadingLibraries(false);
    }
  }, []);

  useEffect(() => {
    if (session && !library && libraries === null) {
      void refreshLibraries(session);
    }
  }, [session, library, libraries, refreshLibraries]);

  const handleSignedIn = async (nextSession: LibibSession, initial: LibibLibrary[]) => {
    await saveSession(nextSession);
    setSession(nextSession);
    setLibraries(initial);
    setLibraryError(null);
    if (initial.length === 1) {
      setLibrary(initial[0]);
      await saveLibrary(initial[0]);
    }
  };

  const handleSelectLibrary = async (next: LibibLibrary) => {
    setLibrary(next);
    await saveLibrary(next);
  };

  const handleChangeLibrary = async () => {
    await clearLibrary();
    setLibrary(null);
    setLibraries(null);
    if (session) void refreshLibraries(session);
  };

  const handleLogout = async () => {
    await Promise.all([clearSession(), clearLibrary()]);
    setSession(null);
    setLibrary(null);
    setLibraries(null);
  };

  const handleCreateLibrary = async (title: string) => {
    if (!session) return;
    setLibraryError(null);
    try {
      await createLibrary(session, title);
      await refreshLibraries(session);
    } catch (error) {
      setLibraryError(error instanceof Error ? error.message : 'Could not create a collection.');
    }
  };

  const handleSaveAdapters = async (libraryId: number, ids: string[]) => {
    const next: AdapterConfig = {
      version: 1,
      byLibrary: { ...adapterConfig.byLibrary, [String(libraryId)]: ids },
    };
    setAdapterConfig(next);
    await saveAdapterConfig(next);
  };

  const handleSaveApiKeys = async (keys: AdapterSettings) => {
    setApiKeys(keys);
    await saveApiKeys(keys);
  };

  const scanAdapterIds = useMemo(
    () =>
      library
        ? adapterConfig.byLibrary[String(library.id)] ?? defaultAdapterIds(library.title)
        : [],
    [adapterConfig, library],
  );

  if (booting) return <Loading label="Opening your library…" />;
  if (!session) return <LoginScreen onSignedIn={handleSignedIn} />;

  if (!library) {
    return (
      <LibraryScreen
        libraries={libraries}
        loading={loadingLibraries}
        error={libraryError}
        adapterConfig={adapterConfig}
        apiKeys={apiKeys}
        onSaveAdapters={handleSaveAdapters}
        onSaveApiKeys={handleSaveApiKeys}
        onSelect={handleSelectLibrary}
        onRefresh={() => (session ? void refreshLibraries(session) : undefined)}
        onCreate={handleCreateLibrary}
        onLogout={handleLogout}
      />
    );
  }

  return (
    <ScannerScreen
      session={session}
      library={library}
      libraries={libraries ?? []}
      adapterIds={scanAdapterIds}
      apiKeys={apiKeys}
      onSaveAdapters={(ids) => handleSaveAdapters(library.id, ids)}
      onSaveApiKeys={handleSaveApiKeys}
      onChangeLibrary={handleChangeLibrary}
      onLogout={handleLogout}
    />
  );
}

function Loading({ label }: { label: string }) {
  return (
    <View style={styles.screen}>
      <View style={styles.center}>
        <ActivityIndicator color={colors.accent} size="large" />
        <Text style={styles.loadingText}>{label}</Text>
      </View>
    </View>
  );
}

function LoginScreen({
  onSignedIn,
}: {
  onSignedIn: (session: LibibSession, libraries: LibibLibrary[]) => void | Promise<void>;
}) {
  const insets = useSafeAreaInsets();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (!email.trim() || !password) {
      setError('Enter your Libib email and password.');
      return;
    }

    setBusy(true);
    setError(null);

    try {
      const { session } = await login(email, password);
      const libraries = await getLibraries(session);
      await onSignedIn(session, libraries);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : 'Sign-in failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.screen}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentContainerStyle={[
          styles.loginContent,
          { paddingTop: insets.top + 40, paddingBottom: insets.bottom + 24 },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.brandMark}>
          <View style={styles.brandDot} />
          <Text style={styles.brand}>RPG Scanner</Text>
        </View>

        <Text style={styles.h1}>Scan role-playing books into Libib.</Text>
        <Text style={styles.body}>
          Faster than the stock app, with a fallback lookup for editions Libib does not know yet.
        </Text>

        <View style={styles.form}>
          <Field
            label="Libib email"
            value={email}
            onChangeText={setEmail}
            placeholder="you@example.com"
            keyboardType="email-address"
            autoComplete="email"
            textContentType="emailAddress"
          />
          <Field
            label="Password"
            value={password}
            onChangeText={setPassword}
            placeholder="Your Libib password"
            secureTextEntry
            autoComplete="password"
            textContentType="password"
            onSubmitEditing={() => void submit()}
            returnKeyType="go"
          />

          {error ? <Text style={styles.error}>{error}</Text> : null}

          <PrimaryButton label="Sign in to Libib" onPress={() => void submit()} loading={busy} />

          <Text style={styles.finePrint}>
            Your password goes straight to libib.com. Only the session is stored on this phone.
          </Text>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function LibraryScreen({
  libraries,
  loading,
  error,
  adapterConfig,
  apiKeys,
  onSaveAdapters,
  onSaveApiKeys,
  onSelect,
  onRefresh,
  onCreate,
  onLogout,
}: {
  libraries: LibibLibrary[] | null;
  loading: boolean;
  error: string | null;
  adapterConfig: AdapterConfig;
  apiKeys: AdapterSettings;
  onSaveAdapters: (libraryId: number, ids: string[]) => void | Promise<void>;
  onSaveApiKeys: (keys: AdapterSettings) => void | Promise<void>;
  onSelect: (library: LibibLibrary) => void | Promise<void>;
  onRefresh: () => void;
  onCreate: (title: string) => void | Promise<void>;
  onLogout: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [newTitle, setNewTitle] = useState('My Library');
  const [creating, setCreating] = useState(false);
  const [settingsLibrary, setSettingsLibrary] = useState<LibibLibrary | null>(null);

  const create = async () => {
    if (!newTitle.trim()) return;
    setCreating(true);
    await onCreate(newTitle);
    setCreating(false);
  };

  return (
    <View style={[styles.screen, { paddingTop: insets.top + 24 }]}>
      <ScrollView
        contentContainerStyle={{
          paddingHorizontal: 20,
          paddingTop: 8,
          paddingBottom: insets.bottom + 24,
        }}
      >
        <Text style={styles.kicker}>Your collections</Text>
        <Text style={styles.h1}>Pick where scans should go.</Text>

        {loading || libraries === null ? (
          <View style={styles.centerRow}>
            <ActivityIndicator color={colors.accent} />
            <Text style={styles.loadingText}>Loading collections…</Text>
          </View>
        ) : null}

        {error ? <Text style={styles.error}>{error}</Text> : null}

        {libraries?.map((item) => {
          const ids =
            adapterConfig.byLibrary[String(item.id)] ?? defaultAdapterIds(item.title);
          return (
            <View key={item.id} style={styles.libraryRow}>
              <Pressable
                onPress={() => void onSelect(item)}
                style={({ pressed }) => [{ flex: 1 }, pressed && styles.pressed]}
              >
                <Text style={styles.libraryTitle}>{item.title}</Text>
                <Text style={styles.libraryMeta}>
                  {item.unique_count} {item.unique_count === 1 ? 'item' : 'items'}
                  {item.language ? ` · ${item.language}` : ''}
                </Text>
                <Text style={styles.libraryAdapters}>Lookup: {adapterSummary(ids)}</Text>
              </Pressable>
              <Pressable
                onPress={() => setSettingsLibrary(item)}
                style={({ pressed }) => [
                  styles.librarySettingsButton,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.librarySettingsText}>Adapters</Text>
              </Pressable>
              <Text style={styles.chevron}>›</Text>
            </View>
          );
        })}

        {libraries && libraries.length === 0 && !loading ? (
          <View style={styles.emptyPanel}>
            <Text style={styles.emptyTitle}>No collections yet</Text>
            <Text style={styles.body}>
              Create one here, or use the Libib website. Scans will be added to it.
            </Text>
            <Field label="Collection name" value={newTitle} onChangeText={setNewTitle} />
            <PrimaryButton label="Create collection" onPress={() => void create()} loading={creating} />
          </View>
        ) : null}

        <View style={styles.rowButtons}>
          <PrimaryButton label="Refresh" variant="ghost" onPress={onRefresh} style={{ flex: 1 }} />
          <PrimaryButton label="Log out" variant="ghost" onPress={onLogout} style={{ flex: 1 }} />
        </View>
      </ScrollView>

      {settingsLibrary ? (
        <AdapterSettingsModal
          library={settingsLibrary}
          selectedIds={
            adapterConfig.byLibrary[String(settingsLibrary.id)] ??
            defaultAdapterIds(settingsLibrary.title)
          }
          apiKeys={apiKeys}
          onClose={() => setSettingsLibrary(null)}
          onSave={(ids, keys) => {
            void onSaveAdapters(settingsLibrary.id, ids);
            void onSaveApiKeys(keys);
            setSettingsLibrary(null);
          }}
        />
      ) : null}
    </View>
  );
}

function ScannerScreen({
  session,
  library,
  libraries,
  adapterIds,
  apiKeys,
  onSaveAdapters,
  onSaveApiKeys,
  onChangeLibrary,
  onLogout,
}: {
  session: LibibSession;
  library: LibibLibrary;
  libraries: LibibLibrary[];
  adapterIds: string[];
  apiKeys: AdapterSettings;
  onSaveAdapters: (ids: string[]) => void | Promise<void>;
  onSaveApiKeys: (keys: AdapterSettings) => void | Promise<void>;
  onChangeLibrary: () => void;
  onLogout: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [permission, requestPermission] = useCameraPermissions();
  const [torch, setTorch] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ScanResult | null>(null);
  const [review, setReview] = useState<ReviewDraft | null>(null);
  const [locked, setLocked] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [update, setUpdate] = useState<AppUpdate | null>(null);
  const [updating, setUpdating] = useState(false);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [showNotes, setShowNotes] = useState(false);
  const [showCollection, setShowCollection] = useState(false);
  const busyRef = useRef(false);
  const lastScanRef = useRef<{ value: string; at: number } | null>(null);

  useEffect(() => {
    let active = true;
    checkForUpdate()
      .then((next) => {
        if (active) setUpdate(next);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const installUpdate = async () => {
    if (!update || updating) return;
    setUpdating(true);
    setUpdateError(null);
    try {
      await downloadAndInstallUpdate(update);
    } catch (error) {
      setUpdateError(error instanceof Error ? error.message : 'Could not start the update.');
    } finally {
      setUpdating(false);
    }
  };

  const checkUpdates = async () => {
    if (checkingUpdate) return;
    setCheckingUpdate(true);
    try {
      const result = await checkForUpdateDetailed();
      if (result.update) {
        setUpdate(result.update);
        Alert.alert(
          'Update available',
          `v${result.update.version} is ready. Open What's new to review the changes.`,
        );
      } else if (result.error) {
        Alert.alert('Updates', result.message ?? 'Could not check for updates.');
      } else {
        Alert.alert('Updates', result.message ?? 'You are on the latest version.');
      }
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleBarcode = useCallback(
    async (raw: string) => {
      const identifier = extractIdentifier(raw);
      if (!identifier) {
        setResult({
          ean: 'QR',
          state: 'error',
          message: 'That code does not contain an ISBN or UPC.',
        });
        return;
      }

      const normalized = normalizeBarcode(identifier);
      const code = normalized.isbn13 ?? normalized.digits;
      if (!code) return;

      if (busyRef.current) return;
      if (lastScanRef.current?.value === code) return;
      lastScanRef.current = { value: code, at: Date.now() };
      setLocked(true);
      busyRef.current = true;
      setBusy(true);

      const adapters = orderedAdapters(adapterIds);
      const accepting = adapters.find((adapter) => adapter.accepts(normalized));
      const itemType = accepting?.itemType ?? 'book';

      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
      setResult({
        ean: normalized.isbn13 ?? code,
        state: 'working',
        message: `Adding to Libib as ${itemType === 'boardgame' ? 'a board game' : 'a book'}…`,
      });

      try {
        const data = await addItemByBarcode(session, code, library.id, itemType);

        if (data.outcome === 'success') {
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
          const message = typeof data.info === 'string' ? data.info : 'Added to your collection.';
          setResult({ ean: normalized.isbn13 ?? code, state: 'added', message });
          void addHistory({ ean: normalized.isbn13 ?? code, state: 'added', message, at: Date.now() });
          return;
        }

        if (data.outcome === 'duplicate') {
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
          const message = typeof data.info === 'string' ? data.info : 'This item is already in the collection.';
          setResult({ ean: normalized.isbn13 ?? code, state: 'duplicate', message });
          void addHistory({
            ean: normalized.isbn13 ?? code,
            state: 'duplicate',
            message,
            at: Date.now(),
          });
          return;
        }

        const warning = data.error?.[0]?.warning ?? 'Libib could not add this item.';
        setResult({
          ean: normalized.isbn13 ?? code,
          state: 'working',
          message: adapters.length
            ? `Not in Libib. Checking ${adapters.map((adapter) => adapter.shortLabel).join(', ')}…`
            : 'Not in Libib. No lookup adapters are enabled for this collection.',
        });

        const outcome = adapters.length
          ? await resolveWithAdapters(adapterIds, normalized, apiKeys)
          : null;

        if (outcome) {
          const box = boxSizeFromItem(outcome.item);
          if (box) {
            void rememberBoxSize(boxKeysFor(outcome.item), box).catch(() => {});
          }
          setReview(draftFromLookup(outcome));
          setResult(null);
          void addHistory({
            ean: normalized.isbn13 ?? code,
            state: 'not_found',
            title: outcome.item.title,
            message: warning,
            at: Date.now(),
          });
          return;
        }

        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
        const message = !adapters.length
          ? 'Not in Libib, and no lookup adapters are enabled for this collection.'
          : !accepting
            ? 'Not in Libib, and no enabled adapter handles this barcode type.'
            : 'Not in Libib, and none of the enabled adapters found a record for this barcode.';
        setResult({ ean: normalized.isbn13 ?? code, state: 'not_found', message });
        void addHistory({
          ean: normalized.isbn13 ?? code,
          state: 'not_found',
          message: warning,
          at: Date.now(),
        });
      } catch (error) {
        if (error instanceof LibibError && error.outcome === 'logout') {
          onLogout();
          return;
        }
        const message = error instanceof Error ? error.message : 'Request failed.';
        setResult({ ean: normalized.isbn13 ?? code, state: 'error', message });
        void addHistory({ ean: normalized.isbn13 ?? code, state: 'error', message, at: Date.now() });
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    [adapterIds, apiKeys, library.id, onLogout, session],
  );

  if (showCollection) {
    return (
      <CollectionScreen
        key={library.id}
        session={session}
        library={library}
        libraries={libraries}
        adapterIds={adapterIds}
        apiKeys={apiKeys}
        onClose={() => setShowCollection(false)}
        onLogout={onLogout}
      />
    );
  }

  if (review) {
    return (
      <ReviewScreen
        session={session}
        library={library}
        initialDraft={review}
        onCancel={() => setReview(null)}
        onLogout={onLogout}
        onAdded={(draft, coverUploaded) => {
          setReview(null);
          setResult({
            ean: draft.barcode || draft.isbn13,
            state: 'added',
            message: coverUploaded
              ? 'Added to Libib with cover art.'
              : 'Added to Libib, but the cover did not upload.',
            title: draft.title,
            coverUrl: draft.coverUrl,
          });
          void addHistory({
            ean: draft.barcode || draft.isbn13,
            state: 'added',
            title: draft.title,
            message: coverUploaded ? 'Added with cover' : 'Added without cover',
            at: Date.now(),
          });
        }}
      />
    );
  }

  if (!permission) return <Loading label="Preparing the camera…" />;

  if (!permission.granted) {
    return (
      <View style={[styles.screen, { paddingTop: insets.top + 28, paddingBottom: insets.bottom + 16 }]}>
        <Text style={styles.kicker}>Camera</Text>
        <Text style={styles.h1}>Camera access is needed to scan.</Text>
        <Text style={styles.body}>
          Android will ask once. You can still type an ISBN/UPC below without the camera.
        </Text>
        <PrimaryButton
          label="Allow camera"
          onPress={() => void requestPermission()}
          style={{ marginTop: 20 }}
        />
        <PrimaryButton
          label="Browse my collection"
          variant="ghost"
          onPress={() => setShowCollection(true)}
          style={{ marginTop: 10 }}
        />
        <View style={{ flex: 1 }} />
        <ManualEntry onSubmit={(value) => void handleBarcode(value)} disabled={busy} />
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      <View style={[styles.topBar, { paddingTop: insets.top + 10 }]}>
        <View style={{ flex: 1 }}>
          <Text style={styles.brandSmall}>Libib Scanner</Text>
          <Text style={styles.libraryName} numberOfLines={1}>
            {library.title}
          </Text>
          <Pressable onPress={() => setSettingsOpen(true)}>
            <Text style={styles.lookupLink} numberOfLines={1}>
              Lookup: {adapterSummary(adapterIds)}
            </Text>
          </Pressable>
        </View>
        <Pressable
          onPress={() => setShowCollection(true)}
          style={({ pressed }) => [styles.topAction, styles.shelfAction, pressed && styles.pressed]}
        >
          <Text style={styles.shelfActionText}>Shelf</Text>
        </Pressable>
        <Pressable
          onPress={() => void checkUpdates()}
          style={styles.topAction}
          disabled={checkingUpdate}
          accessibilityLabel="Check for updates"
        >
          <Text style={styles.topActionIconText}>{checkingUpdate ? '…' : '⟳'}</Text>
        </Pressable>
        <Pressable onPress={onChangeLibrary} style={styles.topAction}>
          <Text style={styles.topActionText}>Collection</Text>
        </Pressable>
        <Pressable onPress={onLogout} style={styles.topAction}>
          <Text style={styles.topActionText}>Log out</Text>
        </Pressable>
      </View>

      {update ? (
        <View style={styles.updateBanner}>
          <View style={{ flex: 1 }}>
            <Text style={styles.updateTitle}>Update v{update.version} available</Text>
            <Pressable onPress={() => setShowNotes(true)}>
              <Text style={styles.updateNotes}>What's new</Text>
            </Pressable>
            {updateError ? <Text style={styles.updateError}>{updateError}</Text> : null}
          </View>
          <Pressable
            onPress={() => void installUpdate()}
            disabled={updating}
            style={[styles.updateButton, updating && styles.disabled]}
          >
            {updating ? (
              <ActivityIndicator color={colors.accentInk} />
            ) : (
              <Text style={styles.updateButtonText}>Install</Text>
            )}
          </Pressable>
        </View>
      ) : null}

      <View style={styles.cameraWrap}>
        <CameraView
          style={StyleSheet.absoluteFill}
          facing="back"
          enableTorch={torch}
          barcodeScannerSettings={{ barcodeTypes: BARCODE_TYPES }}
          onBarcodeScanned={(scan: BarcodeScanningResult) => void handleBarcode(scan.data)}
        />

        <View pointerEvents="none" style={styles.cameraOverlay}>
          <View style={styles.scanFrame}>
            <View style={[styles.corner, styles.cornerTopLeft]} />
            <View style={[styles.corner, styles.cornerTopRight]} />
            <View style={[styles.corner, styles.cornerBottomLeft]} />
            <View style={[styles.corner, styles.cornerBottomRight]} />
          </View>
          <Text style={styles.cameraHint}>Point at the barcode on the back cover</Text>
        </View>

        <Pressable
          onPress={() => setTorch((value) => !value)}
          style={[styles.torch, torch && styles.torchOn]}
        >
          <Text style={styles.torchText}>{torch ? 'Torch on' : 'Torch'}</Text>
        </Pressable>

        {busy ? (
          <View pointerEvents="none" style={styles.busy}>
            <ActivityIndicator color={colors.accent} />
          </View>
        ) : null}
      </View>

      <View style={[styles.bottom, { paddingBottom: Math.max(insets.bottom, 12) }]}>
        <ResultCard result={result} />
        {locked && !busy ? (
          <Pressable
            onPress={() => {
              lastScanRef.current = null;
              setLocked(false);
              setResult(null);
            }}
          >
            <Text style={styles.rescan}>Scan next</Text>
          </Pressable>
        ) : null}
        <ManualEntry onSubmit={(value) => void handleBarcode(value)} disabled={busy} />
      </View>

      <Modal
        visible={showNotes && Boolean(update)}
        animationType="slide"
        transparent
        onRequestClose={() => setShowNotes(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>What's new</Text>
            <ScrollView style={styles.modalScroll} contentContainerStyle={{ paddingBottom: 8 }}>
              {update && update.releases.length > 0 ? (
                update.releases.map((release) => (
                  <View key={release.version} style={styles.modalRelease}>
                    <Text style={styles.modalVersion}>v{release.version}</Text>
                    <Text style={styles.modalNotes}>
                      {(release.notes || '').replace(/^##\s+[^\n]*\n+/, '').trim() ||
                        'No release notes.'}
                    </Text>
                  </View>
                ))
              ) : (
                <Text style={styles.modalNotes}>{update?.notes || 'No release notes.'}</Text>
              )}
            </ScrollView>

            <Pressable
              onPress={() => {
                if (update) void Linking.openURL(update.releaseUrl).catch(() => {});
              }}
            >
              <Text style={styles.modalLink}>Open on GitHub</Text>
            </Pressable>

            <View style={styles.modalActions}>
              <PrimaryButton
                label="Not now"
                variant="ghost"
                onPress={() => setShowNotes(false)}
                style={{ flex: 1 }}
              />
              <PrimaryButton
                label="Install"
                onPress={() => {
                  setShowNotes(false);
                  void installUpdate();
                }}
                loading={updating}
                style={{ flex: 1 }}
              />
            </View>
          </View>
        </View>
      </Modal>

      {settingsOpen ? (
        <AdapterSettingsModal
          library={library}
          selectedIds={adapterIds}
          apiKeys={apiKeys}
          onClose={() => setSettingsOpen(false)}
          onSave={(ids, keys) => {
            void onSaveAdapters(ids);
            void onSaveApiKeys(keys);
            setSettingsOpen(false);
          }}
        />
      ) : null}
    </View>
  );
}

function ReviewScreen({
  session,
  library,
  initialDraft,
  onCancel,
  onAdded,
  onLogout,
}: {
  session: LibibSession;
  library: LibibLibrary;
  initialDraft: ReviewDraft;
  onCancel: () => void;
  onAdded: (draft: ReviewDraft, coverUploaded: boolean) => void;
  onLogout: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [draft, setDraft] = useState(initialDraft);
  const [localCover, setLocalCover] = useState<CoverFile | null>(null);
  const [coverReviews, setCoverReviews] = useState<CoverCandidateReview[]>([]);
  const [coverChoiceUrl, setCoverChoiceUrl] = useState<string | undefined>(
    initialDraft.coverUrl,
  );
  const [coverReviewing, setCoverReviewing] = useState(
    Boolean(initialDraft.coverCandidates?.length),
  );
  const [joinId, setJoinId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cropEditor, setCropEditor] = useState<{
    uri: string;
    name: string;
    hasAlpha: boolean;
    initialCrop?: CoverCrop;
  } | null>(null);
  const [cropping, setCropping] = useState(false);
  const [manualCover, setManualCover] = useState<{
    cover: CoverFile;
    analysis: CoverAnalysis;
    sourceUri: string;
    name: string;
    hasAlpha: boolean;
  } | null>(null);
  const coverTouched = useRef(false);
  const coverRequest = useRef({
    candidates: initialDraft.coverCandidates,
    current: initialDraft.coverUrl,
  });

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!busy) onCancel();
      return true;
    });
    return () => subscription.remove();
  }, [busy, onCancel]);

  // The form is already visible; score provider images in the background,
  // swap in a clearly better one, and keep every crop as a switchable option.
  useEffect(() => {
    const { candidates, current } = coverRequest.current;
    if (!candidates?.length) return;

    let cancelled = false;
    void reviewCoverCandidates(candidates, {
      defaultUrl: current,
      maxCandidates: 8,
      onReview: (review) => {
        if (cancelled) return;
        setCoverReviews((existing) =>
          existing.some((entry) => entry.url === review.url)
            ? existing
            : [...existing, review],
        );
      },
    })
      .then((reviews) => {
        if (cancelled) return;
        setCoverReviews(reviews);
        setCoverReviewing(false);
        if (coverTouched.current) return;

        const choice = chooseCoverFromReviews(reviews, { defaultUrl: current });
        if (!choice) return;
        if (choice.remove) {
          setLocalCover(null);
          setCoverChoiceUrl(undefined);
          setDraft((currentDraft) => ({ ...currentDraft, coverUrl: undefined }));
          return;
        }

        setCoverChoiceUrl(choice.url);
        if (choice.cover) {
          setLocalCover(choice.cover);
        } else if (choice.url !== current) {
          setLocalCover(null);
          setDraft((currentDraft) => ({ ...currentDraft, coverUrl: choice.url }));
        }
      })
      .catch(() => {
        if (!cancelled) setCoverReviewing(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const update = (key: keyof ReviewDraft, value: string) =>
    setDraft((current) => ({ ...current, [key]: value }));

  const coverUri = manualCover?.cover.uri ?? localCover?.uri ?? draft.coverUrl;
  const isGame = draft.itemType === 'boardgame';
  const showCoverChoices =
    coverReviews.length > 1 ||
    (coverReviews.length === 1 && coverChoiceUrl !== coverReviews[0].url);

  const chooseReview = (review: CoverCandidateReview) => {
    coverTouched.current = true;
    setManualCover(null);
    setCoverChoiceUrl(review.url);
    if (review.cover) {
      setLocalCover(review.cover);
    } else {
      setLocalCover(null);
      setDraft((current) => ({ ...current, coverUrl: review.url }));
    }
  };

  const openCropEditor = () => {
    setError(null);
    if (manualCover) {
      setCropEditor({
        uri: manualCover.sourceUri,
        name: manualCover.name,
        hasAlpha: manualCover.hasAlpha,
        initialCrop: manualCover.analysis.crop,
      });
      return;
    }
    const review = coverReviews.find((entry) => entry.url === coverChoiceUrl);
    if (review?.sourceUri) {
      setCropEditor({
        uri: review.sourceUri,
        name: review.cover?.name ?? `libib-cover-${Date.now()}.jpg`,
        hasAlpha: review.hasAlpha ?? false,
        initialCrop: review.analysis.crop,
      });
      return;
    }
    if (localCover) {
      setCropEditor({
        uri: localCover.uri,
        name: localCover.name,
        hasAlpha: localCover.type === 'image/png',
      });
      return;
    }
    if (draft.coverUrl) {
      setCropEditor({
        uri: draft.coverUrl,
        name: `libib-cover-${Date.now()}.jpg`,
        hasAlpha: false,
      });
      return;
    }
    setError('Choose a cover before cropping it.');
  };

  const applyCrop = async (crop: CoverCrop, aspect: number) => {
    if (!cropEditor || cropping) return;
    setCropping(true);
    setError(null);
    try {
      const cropped = await cropCover(cropEditor.uri, crop, {
        name: cropEditor.name,
        hasAlpha: cropEditor.hasAlpha,
      });
      if (!cropped) {
        setError('That crop could not be applied. Try a different image.');
        return;
      }
      const base =
        manualCover?.analysis ??
        coverReviews.find((entry) => entry.url === coverChoiceUrl)?.analysis;
      const analysis: CoverAnalysis = base
        ? { ...base, crop, aspect }
        : {
            score: 0,
            fullBleed: false,
            flat: false,
            transparent: false,
            width: 0,
            height: 0,
            background: [0, 0, 0],
            bbox: { x: 0, y: 0, width: 1, height: 1 },
            crop,
            fill: 1,
            straight: 1,
            cornerMin: 1,
            aspect,
            margins: { left: 0, right: 0, top: 0, bottom: 0 },
          };
      coverTouched.current = true;
      setManualCover({
        cover: cropped,
        analysis,
        sourceUri: cropEditor.uri,
        name: cropEditor.name,
        hasAlpha: cropEditor.hasAlpha,
      });
      setCropEditor(null);
    } finally {
      setCropping(false);
    }
  };

  const takePhoto = async () => {
    try {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) {
        setError('Camera permission is needed for a cover photo.');
        return;
      }
      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ['images'],
        quality: 0.85,
      });
      if (!result.canceled && result.assets[0]) {
        const asset = result.assets[0];
        coverTouched.current = true;
        setCoverChoiceUrl(undefined);
        setManualCover(null);
        setLocalCover({
          uri: asset.uri,
          name: 'cover.jpg',
          type: asset.mimeType ?? 'image/jpeg',
        });
      }
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : 'Could not open the camera.');
    }
  };

  const submit = async () => {
    if (!draft.title.trim()) {
      setError('A title is required.');
      return;
    }

    setBusy(true);
    setError(null);

    try {
      let id = joinId;

      if (!id) {
        const created = await createManualEntry(session, library.id, {
          itemType: draft.itemType,
          barcode: draft.barcode || draft.isbn13,
          title: draft.title,
          creators: draft.creators,
          publisher: draft.publisher,
          publishDate: draft.publishDate,
          isbn13: draft.isbn13,
          isbn10: draft.isbn10,
          players: draft.players,
          playTime: draft.playTime,
          ageGroup: draft.ageGroup,
          description: draft.description,
          price: draft.price,
          tags: draft.tags,
          language: draft.language,
          group: draft.group,
          notes: draft.notes,
          lengthOf: draft.lengthOf,
        });

        const createdJoin = created.joinId;
        if (!createdJoin) {
          throw new LibibError(
            'Libib created the item but did not return an id, so the cover cannot be attached.',
          );
        }
        id = createdJoin;
        setJoinId(createdJoin);
      }

      let cover = manualCover?.cover ?? localCover;
      if (!cover && draft.coverUrl) {
        cover = await downloadCover(draft.coverUrl);
      }

      let coverUploaded = false;
      if (cover) {
        try {
          await uploadCover(session, id, cover);
          coverUploaded = true;
        } catch (coverError) {
          setError(
            `Item added, but the cover failed: ${
              coverError instanceof Error ? coverError.message : 'upload error'
            }. Tap below to retry the cover.`,
          );
          setBusy(false);
          return;
        }
      }

      onAdded(draft, coverUploaded);
    } catch (nextError) {
      if (nextError instanceof LibibError && nextError.outcome === 'logout') {
        onLogout();
        return;
      }
      setError(nextError instanceof Error ? nextError.message : 'Could not add the item.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.screen}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <View style={[styles.topBar, { paddingTop: insets.top + 10 }]}>
        <View style={{ flex: 1 }}>
          <Text style={styles.brandSmall}>Review & add</Text>
          <Text style={styles.libraryName} numberOfLines={1}>
            {library.title}
          </Text>
        </View>
        <BackButton label="Back" tone="accent" onPress={onCancel} />
      </View>

      <ScrollView
        contentContainerStyle={[styles.reviewContent, { paddingBottom: insets.bottom + 28 }]}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.coverBlock}>
          {coverUri ? (
            <Image source={{ uri: coverUri }} style={styles.reviewCover} />
          ) : (
            <View style={[styles.reviewCover, styles.coverEmpty]}>
              <Text style={styles.coverEmptyText}>No cover</Text>
            </View>
          )}

          {showCoverChoices ? (
            <View style={styles.reviewCoverChoicesWrap}>
              <Text style={styles.reviewCoverChoicesLabel}>Other covers found</Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.reviewCoverChoices}
              >
                {coverReviews.map((review) => {
                  const active = coverChoiceUrl === review.url;
                  return (
                    <Pressable
                      key={review.url}
                      onPress={() => chooseReview(review)}
                      accessibilityRole="button"
                      accessibilityLabel={`Use cover from ${review.source}`}
                      accessibilityState={{ selected: active }}
                      style={[
                        styles.reviewCoverChoice,
                        active && styles.reviewCoverChoiceActive,
                      ]}
                    >
                      <Image
                        source={{ uri: review.previewUrl }}
                        style={styles.reviewCoverChoiceImage}
                        resizeMode="cover"
                      />
                    </Pressable>
                  );
                })}
              </ScrollView>
            </View>
          ) : coverReviewing ? (
            <View style={styles.reviewCoverLoading}>
              <ActivityIndicator color={colors.accent} size="small" />
              <Text style={styles.reviewCoverLoadingText}>Comparing covers…</Text>
            </View>
          ) : null}

          <View style={styles.reviewCoverActions}>
            {coverUri ? (
              <PrimaryButton
                label="Crop cover"
                variant="ghost"
                onPress={openCropEditor}
                style={{ flex: 1 }}
              />
            ) : null}
            <PrimaryButton
              label="Take cover photo"
              variant="ghost"
              onPress={() => void takePhoto()}
              style={{ flex: 1 }}
            />
          </View>
        </View>

        <Text style={styles.reviewSource}>
          {isGame ? 'Board game entry. ' : ''}
          {draft.sources
            ? `Metadata from ${draft.sources}. Check before adding.`
            : draft.sourceName
              ? `Metadata and cover from ${draft.sourceName}. Check before adding.`
              : 'Fill in the fields below before adding.'}
        </Text>

        <Field
          label="Title"
          value={draft.title}
          onChangeText={(value) => update('title', value)}
          autoCapitalize="words"
          multiline
          style={styles.titleInput}
        />
        <Field
          label="Creators"
          value={draft.creators}
          onChangeText={(value) => update('creators', value)}
          autoCapitalize="words"
          placeholder="Comma separated"
        />
        <Field
          label="Publisher"
          value={draft.publisher}
          onChangeText={(value) => update('publisher', value)}
          autoCapitalize="words"
        />

        <View style={styles.field}>
          <Text style={styles.fieldLabel}>Language (optional)</Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chipRow}
          >
            {LANGUAGES.map((option) => {
              const active = draft.language === option.label;
              return (
                <Pressable
                  key={option.code}
                  onPress={() =>
                    setDraft((current) => {
                      const nextLanguage = current.language === option.label ? '' : option.label;
                      return {
                        ...current,
                        language: nextLanguage,
                        tags: replaceLanguageTag(current.tags, nextLanguage),
                      };
                    })
                  }
                  style={[styles.chip, active && styles.chipActive]}
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>
                    {option.label}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
          <Text style={styles.fieldHint}>
            {draft.language
              ? 'Taken from the source. Tap the selected language again to clear it.'
              : 'Not stated by the source. Leave blank if you are unsure.'}
          </Text>
        </View>

        <Field
          label="Publish date (YYYY-MM-DD)"
          value={draft.publishDate}
          onChangeText={(value) => update('publishDate', value)}
          placeholder="2026-11-17"
        />

        {isGame ? (
          <>
            <Field
              label="UPC / EAN"
              value={draft.barcode}
              onChangeText={(value) => update('barcode', value)}
              keyboardType="number-pad"
            />
            <Field
              label="Players"
              value={draft.players}
              onChangeText={(value) => update('players', value)}
              placeholder="1-4"
            />
            <Field
              label="Play time"
              value={draft.playTime}
              onChangeText={(value) => update('playTime', value)}
              placeholder="60-120 min"
            />
            <Field
              label="Age group"
              value={draft.ageGroup}
              onChangeText={(value) => update('ageGroup', value)}
              placeholder="10+"
            />
          </>
        ) : (
          <>
            <Field
              label="ISBN-13"
              value={draft.isbn13}
              onChangeText={(value) => update('isbn13', value)}
              keyboardType="number-pad"
            />
            <Field
              label="ISBN-10"
              value={draft.isbn10}
              onChangeText={(value) => update('isbn10', value)}
            />
            <Field
              label="Pages / length"
              value={draft.lengthOf}
              onChangeText={(value) => update('lengthOf', value)}
              keyboardType="number-pad"
            />
          </>
        )}

        <Field
          label="Price"
          value={draft.price}
          onChangeText={(value) => update('price', value)}
          keyboardType="decimal-pad"
        />
        <Field
          label="Description"
          value={draft.description}
          onChangeText={(value) => update('description', value)}
          multiline
          style={styles.textArea}
        />
        <Field
          label="Tags"
          value={draft.tags}
          onChangeText={(value) => update('tags', value)}
          placeholder="Comma separated"
        />
        <Field
          label="Group / series"
          value={draft.group}
          onChangeText={(value) => update('group', value)}
        />
        <Field
          label="Notes"
          value={draft.notes}
          onChangeText={(value) => update('notes', value)}
          multiline
          style={styles.textArea}
        />

        {error ? <Text style={styles.error}>{error}</Text> : null}

        <PrimaryButton
          label={joinId ? 'Retry cover upload' : 'Add to Libib'}
          onPress={() => void submit()}
          loading={busy}
          disabled={!draft.title.trim()}
        />
        <PrimaryButton label="Back to scanner" variant="ghost" onPress={onCancel} />
      </ScrollView>
      {cropEditor ? (
        <CoverCropEditor
          uri={cropEditor.uri}
          title={draft.title || 'Cover'}
          initialCrop={cropEditor.initialCrop}
          busy={cropping}
          onCancel={() => setCropEditor(null)}
          onApply={(crop, aspect) => void applyCrop(crop, aspect)}
        />
      ) : null}
    </KeyboardAvoidingView>
  );
}

function ResultCard({ result }: { result: ScanResult | null }) {
  if (!result) {
    return (
      <View style={styles.resultCard}>
        <Text style={styles.resultReady}>Ready to scan</Text>
        <Text style={styles.resultMuted}>EAN-13, UPC, ISBN-10, Code 39/128, QR</Text>
      </View>
    );
  }

  const tone =
    result.state === 'added'
      ? colors.success
      : result.state === 'duplicate'
        ? colors.warning
        : result.state === 'error'
          ? colors.error
          : result.state === 'not_found'
            ? colors.warning
            : colors.accent;

  const label =
    result.state === 'added'
      ? 'Added'
      : result.state === 'duplicate'
        ? 'Already there'
        : result.state === 'error'
          ? 'Error'
          : result.state === 'not_found'
            ? 'Not in Libib'
            : 'Working';

  return (
    <View style={[styles.resultCard, { borderColor: tone }]}>
      <View style={styles.resultHeader}>
        <View style={[styles.statusDot, { backgroundColor: tone }]} />
        <Text style={[styles.resultState, { color: tone }]}>{label}</Text>
        <Text style={styles.resultEan}>{result.ean}</Text>
      </View>
      <Text style={styles.resultMessage}>{result.message}</Text>

      {result.title || result.coverUrl ? (
        <View style={styles.bookRow}>
          {result.coverUrl ? (
            <Image source={{ uri: result.coverUrl }} style={styles.cover} />
          ) : (
            <View style={[styles.cover, styles.coverEmpty]}>
              <Text style={styles.coverEmptyText}>?</Text>
            </View>
          )}
          <View style={{ flex: 1 }}>
            <Text style={styles.bookTitle} numberOfLines={2}>
              {result.title ?? 'Added item'}
            </Text>
            <Text style={styles.bookSource}>Added to Libib</Text>
          </View>
        </View>
      ) : null}
    </View>
  );
}

function ManualEntry({
  onSubmit,
  disabled,
}: {
  onSubmit: (value: string) => void;
  disabled?: boolean;
}) {
  const [value, setValue] = useState('');

  const submit = () => {
    const trimmed = value.trim();
    if (!trimmed) return;
    setValue('');
    onSubmit(trimmed);
  };

  return (
    <View style={styles.manualRow}>
      <TextInput
        value={value}
        onChangeText={setValue}
        placeholder="Type an ISBN or UPC"
        placeholderTextColor={colors.muted}
        keyboardType="number-pad"
        autoCorrect={false}
        style={styles.manualInput}
        onSubmitEditing={submit}
        returnKeyType="done"
      />
      <Pressable
        onPress={submit}
        disabled={disabled}
        style={[styles.manualButton, disabled && styles.disabled]}
      >
        <Text style={styles.manualButtonText}>Add</Text>
      </Pressable>
    </View>
  );
}

function Field({ label, onFocus, onBlur, ...props }: TextInputProps & { label: string }) {
  const [focused, setFocused] = useState(false);

  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput
        {...props}
        onFocus={(event) => {
          setFocused(true);
          onFocus?.(event);
        }}
        onBlur={(event) => {
          setFocused(false);
          onBlur?.(event);
        }}
        selection={focused ? undefined : { start: 0, end: 0 }}
        placeholderTextColor={colors.muted}
        autoCapitalize={props.autoCapitalize ?? 'none'}
        style={[styles.input, props.style]}
      />
    </View>
  );
}

function PrimaryButton({
  label,
  onPress,
  loading,
  disabled,
  variant = 'primary',
  style,
}: {
  label: string;
  onPress: () => void;
  loading?: boolean;
  disabled?: boolean;
  variant?: 'primary' | 'ghost';
  style?: object;
}) {
  const isDisabled = disabled || loading;
  return (
    <Pressable
      onPress={onPress}
      disabled={isDisabled}
      style={({ pressed }) => [
        styles.button,
        variant === 'ghost' && styles.buttonGhost,
        isDisabled && styles.disabled,
        pressed && !isDisabled && styles.pressed,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={variant === 'primary' ? colors.accentInk : colors.accent} />
      ) : (
        <Text style={[styles.buttonText, variant === 'ghost' && styles.buttonGhostText]}>{label}</Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  centerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 18,
  },
  loadingText: {
    color: colors.muted,
    fontSize: 14,
  },
  loginContent: {
    flexGrow: 1,
    paddingHorizontal: 24,
  },
  brandMark: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 28,
  },
  brandDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: colors.accent,
  },
  brand: {
    color: colors.text,
    fontSize: 20,
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  brandSmall: {
    color: colors.text,
    fontSize: 16,
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  kicker: {
    color: colors.accent,
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 1.4,
    textTransform: 'uppercase',
    marginBottom: 8,
  },
  h1: {
    color: colors.text,
    fontSize: 28,
    lineHeight: 34,
    fontWeight: '700',
    marginBottom: 12,
  },
  body: {
    color: colors.muted,
    fontSize: 15,
    lineHeight: 22,
  },
  form: {
    marginTop: 28,
    gap: 16,
  },
  finePrint: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 4,
  },
  field: {
    gap: 6,
  },
  fieldLabel: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  chipRow: {
    flexDirection: 'row',
    gap: 8,
    paddingVertical: 2,
    paddingRight: 4,
  },
  chip: {
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.panel,
    borderRadius: radius.pill,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  chipActive: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  chipText: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: '600',
  },
  chipTextActive: {
    color: colors.accentInk,
  },
  fieldHint: {
    color: colors.muted,
    fontSize: 11,
    lineHeight: 16,
  },
  input: {
    backgroundColor: colors.panel,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: 14,
    paddingVertical: 13,
    color: colors.text,
    fontSize: 16,
  },
  error: {
    color: colors.error,
    fontSize: 13,
    lineHeight: 19,
  },
  button: {
    backgroundColor: colors.accent,
    borderRadius: radius.md,
    paddingVertical: 15,
    paddingHorizontal: 18,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 52,
  },
  buttonGhost: {
    backgroundColor: colors.panel,
    borderWidth: 1,
    borderColor: colors.border,
  },
  buttonText: {
    color: colors.accentInk,
    fontSize: 16,
    fontWeight: '700',
    textAlign: 'center',
  },
  buttonGhostText: {
    color: colors.text,
  },
  disabled: {
    opacity: 0.45,
  },
  pressed: {
    opacity: 0.82,
  },
  rowButtons: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 24,
  },
  libraryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.panel,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: 16,
    paddingVertical: 15,
    marginTop: 10,
  },
  libraryTitle: {
    color: colors.text,
    fontSize: 16,
    fontWeight: '600',
  },
  libraryMeta: {
    color: colors.muted,
    fontSize: 13,
    marginTop: 4,
  },
  libraryAdapters: {
    color: colors.accent,
    fontSize: 11,
    fontWeight: '600',
    marginTop: 5,
  },
  librarySettingsButton: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.pill,
    paddingHorizontal: 11,
    paddingVertical: 6,
    marginLeft: 8,
  },
  librarySettingsText: {
    color: colors.muted,
    fontSize: 11,
    fontWeight: '700',
  },
  chevron: {
    color: colors.accent,
    fontSize: 24,
    marginLeft: 12,
  },
  emptyPanel: {
    backgroundColor: colors.panel,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    padding: 18,
    marginTop: 18,
    gap: 12,
  },
  emptyTitle: {
    color: colors.text,
    fontSize: 18,
    fontWeight: '700',
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    paddingHorizontal: 14,
    paddingBottom: 10,
    gap: 4,
  },
  libraryName: {
    color: colors.accent,
    fontSize: 12,
    marginTop: 2,
    fontWeight: '600',
  },
  lookupLink: {
    color: colors.muted,
    fontSize: 10,
    marginTop: 2,
    fontWeight: '600',
  },
  topAction: {
    paddingHorizontal: 6,
    paddingVertical: 6,
  },
  topActionText: {
    color: colors.muted,
    fontSize: 11,
    fontWeight: '600',
  },
  topActionIconText: {
    color: colors.muted,
    fontSize: 17,
    fontWeight: '700',
    lineHeight: 18,
  },
  shelfAction: {
    backgroundColor: colors.accent,
    borderRadius: radius.pill,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  shelfActionText: {
    color: colors.accentInk,
    fontSize: 11,
    fontWeight: '800',
  },
  updateBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginHorizontal: 14,
    marginBottom: 8,
    padding: 12,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.accent,
    backgroundColor: colors.panelAlt,
  },
  updateTitle: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '700',
  },
  updateNotes: {
    color: colors.accent,
    fontSize: 12,
    fontWeight: '600',
    marginTop: 2,
  },
  updateError: {
    color: colors.error,
    fontSize: 11,
    marginTop: 4,
  },
  updateButton: {
    backgroundColor: colors.accent,
    borderRadius: radius.sm,
    paddingHorizontal: 14,
    paddingVertical: 9,
    minWidth: 70,
    alignItems: 'center',
    justifyContent: 'center',
  },
  updateButtonText: {
    color: colors.accentInk,
    fontSize: 13,
    fontWeight: '700',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.72)',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    backgroundColor: colors.panel,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 18,
    maxHeight: '85%',
  },
  modalTitle: {
    color: colors.text,
    fontSize: 20,
    fontWeight: '700',
    marginBottom: 12,
  },
  modalScroll: {
    maxHeight: 420,
  },
  modalRelease: {
    marginBottom: 16,
  },
  modalVersion: {
    color: colors.accent,
    fontSize: 14,
    fontWeight: '700',
    marginBottom: 4,
  },
  modalNotes: {
    color: colors.muted,
    fontSize: 13,
    lineHeight: 19,
  },
  modalLink: {
    color: colors.accent,
    fontSize: 13,
    fontWeight: '600',
    marginTop: 4,
  },
  modalActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 14,
  },
  cameraWrap: {
    flex: 1,
    minHeight: 260,
    backgroundColor: '#000',
    overflow: 'hidden',
  },
  cameraOverlay: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scanFrame: {
    width: '78%',
    height: 170,
    borderRadius: 18,
    backgroundColor: 'rgba(75,193,210,0.06)',
  },
  corner: {
    position: 'absolute',
    width: 26,
    height: 26,
    borderColor: colors.accent,
  },
  cornerTopLeft: {
    top: -2,
    left: -2,
    borderTopWidth: 3,
    borderLeftWidth: 3,
    borderTopLeftRadius: 14,
  },
  cornerTopRight: {
    top: -2,
    right: -2,
    borderTopWidth: 3,
    borderRightWidth: 3,
    borderTopRightRadius: 14,
  },
  cornerBottomLeft: {
    bottom: -2,
    left: -2,
    borderBottomWidth: 3,
    borderLeftWidth: 3,
    borderBottomLeftRadius: 14,
  },
  cornerBottomRight: {
    bottom: -2,
    right: -2,
    borderBottomWidth: 3,
    borderRightWidth: 3,
    borderBottomRightRadius: 14,
  },
  cameraHint: {
    marginTop: 16,
    color: colors.white,
    fontSize: 13,
    backgroundColor: 'rgba(0,0,0,0.55)',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.pill,
    overflow: 'hidden',
  },
  torch: {
    position: 'absolute',
    right: 14,
    bottom: 14,
    backgroundColor: 'rgba(0,0,0,0.55)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.25)',
    borderRadius: radius.pill,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  torchOn: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  torchText: {
    color: colors.white,
    fontSize: 12,
    fontWeight: '700',
  },
  busy: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.4)',
  },
  bottom: {
    paddingHorizontal: 14,
    paddingTop: 12,
    gap: 10,
    backgroundColor: colors.bg,
  },
  resultCard: {
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.panel,
    borderRadius: radius.md,
    padding: 14,
  },
  resultHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  resultState: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.1,
    textTransform: 'uppercase',
  },
  resultEan: {
    marginLeft: 'auto',
    color: colors.muted,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  resultReady: {
    color: colors.text,
    fontSize: 15,
    fontWeight: '600',
  },
  resultMuted: {
    color: colors.muted,
    fontSize: 12,
    marginTop: 4,
  },
  resultMessage: {
    color: colors.text,
    fontSize: 14,
    lineHeight: 20,
    marginTop: 8,
  },
  bookRow: {
    flexDirection: 'row',
    gap: 12,
    marginTop: 12,
  },
  cover: {
    width: 56,
    height: 80,
    borderRadius: radius.sm,
    backgroundColor: colors.panelAlt,
  },
  coverEmpty: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  coverEmptyText: {
    color: colors.muted,
    fontSize: 20,
  },
  bookTitle: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '600',
    lineHeight: 19,
  },
  bookMeta: {
    color: colors.muted,
    fontSize: 12,
    marginTop: 3,
  },
  bookSource: {
    color: colors.accent,
    fontSize: 11,
    marginTop: 6,
    fontWeight: '600',
  },
  manualRow: {
    flexDirection: 'row',
    gap: 8,
  },
  manualInput: {
    flex: 1,
    backgroundColor: colors.panel,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: colors.text,
    fontSize: 16,
  },
  manualButton: {
    backgroundColor: colors.accent,
    borderRadius: radius.md,
    paddingHorizontal: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  manualButtonText: {
    color: colors.accentInk,
    fontSize: 15,
    fontWeight: '700',
  },
  reviewContent: {
    paddingHorizontal: 20,
    paddingTop: 8,
    gap: 14,
  },
  coverBlock: {
    alignItems: 'center',
    gap: 10,
    marginBottom: 4,
  },
  reviewCover: {
    width: 150,
    height: 205,
    borderRadius: radius.md,
    backgroundColor: colors.panelAlt,
  },
  reviewCoverActions: {
    flexDirection: 'row',
    alignSelf: 'stretch',
    gap: 8,
  },
  reviewCoverChoicesWrap: {
    alignSelf: 'stretch',
    gap: 6,
    marginTop: 2,
  },
  reviewCoverChoicesLabel: {
    color: colors.muted,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1,
    textAlign: 'center',
    textTransform: 'uppercase',
  },
  reviewCoverChoices: {
    gap: 8,
    paddingHorizontal: 4,
    paddingVertical: 2,
  },
  reviewCoverChoice: {
    width: 58,
    height: 76,
    borderRadius: radius.sm,
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: colors.border,
    backgroundColor: colors.panelAlt,
  },
  reviewCoverChoiceActive: {
    borderColor: colors.accent,
  },
  reviewCoverChoiceImage: {
    width: '100%',
    height: '100%',
  },
  reviewCoverLoading: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 4,
  },
  reviewCoverLoadingText: {
    color: colors.muted,
    fontSize: 11,
  },
  reviewSource: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 17,
    textAlign: 'center',
    marginBottom: 4,
  },
  textArea: {
    minHeight: 96,
    textAlignVertical: 'top',
  },
  titleInput: {
    minHeight: 56,
    textAlignVertical: 'top',
  },
  rescan: {
    color: colors.accent,
    fontSize: 13,
    fontWeight: '700',
    textAlign: 'center',
    paddingVertical: 4,
  },
});
