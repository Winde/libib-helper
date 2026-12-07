import React, { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { createBackup, type BackupProgress, type BackupResult } from './backup';
import { saveBackupToFolder } from './backupExport';
import type { LibibLibrary, LibibSession } from './libib';
import { room } from './shelves/look';

function progressLabel(progress: BackupProgress): string {
  switch (progress.phase) {
    case 'libraries':
      return 'Checking your collections…';
    case 'export':
      return `Exporting ${progress.library ?? 'collection'} · ${progress.libraryIndex + 1}/${progress.libraryCount}`;
    case 'covers':
      return `Checking covers for ${progress.library ?? 'collection'}…`;
    case 'snapshot':
      return `Writing the snapshot for ${progress.library ?? 'collection'}…`;
    case 'done':
      return 'Backup complete.';
    default:
      return 'Working…';
  }
}

export function BackupSheet({
  visible,
  session,
  libraries,
  onClose,
}: {
  visible: boolean;
  session: LibibSession;
  libraries: LibibLibrary[];
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<BackupProgress | null>(null);
  const [result, setResult] = useState<BackupResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);

  const close = useCallback(() => {
    setSaved(null);
    onClose();
  }, [onClose]);

  const run = useCallback(async () => {
    setRunning(true);
    setError(null);
    setResult(null);
    setSaved(null);
    setProgress(null);

    try {
      const next = await createBackup(session, {
        libraries,
        onProgress: setProgress,
      });
      setResult(next);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The backup could not be written.');
    } finally {
      setRunning(false);
    }
  }, [libraries, session]);

  const save = useCallback(async () => {
    if (!result) return;
    setSaving(true);
    setError(null);
    try {
      const folder = await saveBackupToFolder(result);
      setSaved(folder);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save to that folder.');
    } finally {
      setSaving(false);
    }
  }, [result]);

  const busy = running || saving;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      statusBarTranslucent
      onRequestClose={() => {
        if (!busy) close();
      }}
    >
      <View style={styles.overlay}>
        <Pressable
          style={styles.backdrop}
          accessibilityRole="button"
          accessibilityLabel="Close backup"
          onPress={() => {
            if (!busy) close();
          }}
        />
        <View style={[styles.panel, { paddingBottom: insets.bottom + 20 }]}>
          <View style={styles.header}>
            <View style={styles.headerText}>
              <Text style={styles.kicker}>SAFETY COPY</Text>
              <Text style={styles.title}>Back up library</Text>
            </View>
            <Pressable
              onPress={close}
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel="Close backup"
              hitSlop={10}
              style={({ pressed }) => [styles.close, pressed && styles.pressed]}
            >
              <Text style={styles.closeText}>Close</Text>
            </Pressable>
          </View>

          <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
            <Text style={styles.copy}>
              Libib&apos;s CSV export is the authoritative copy when it works. If Libib is
              unreachable or the account is gone, the backup is built from the saved copy on this
              phone.
            </Text>
            <Text style={styles.copy}>
              Covers already stored on the device are copied as-is. Only missing covers are fetched.
            </Text>

            {running ? (
              <View style={styles.status}>
                <ActivityIndicator color={room.brass} />
                <Text style={styles.statusText}>
                  {progress ? progressLabel(progress) : 'Starting…'}
                </Text>
                {progress?.detail ? (
                  <Text style={styles.detail}>{progress.detail}</Text>
                ) : null}
              </View>
            ) : null}

            {error ? <Text style={styles.error}>{error}</Text> : null}

            {result ? (
              <View style={styles.result}>
                <Text style={styles.resultHead}>
                  {`${result.totals.libraries} ${
                    result.totals.libraries === 1 ? 'collection' : 'collections'
                  } · ${result.totals.rows} ${
                    result.totals.rows === 1 ? 'item' : 'items'
                  } · ${result.totals.covers} ${
                    result.totals.covers === 1 ? 'cover' : 'covers'
                  }`}
                </Text>
                {result.totals.missing > 0 ? (
                  <Text style={styles.warn}>
                    {`${result.totals.missing} ${
                      result.totals.missing === 1 ? 'item' : 'items'
                    } without a cover`}
                  </Text>
                ) : null}

                {result.libraries.map((library) => (
                  <View key={library.id} style={styles.library}>
                    <View style={styles.libraryTop}>
                      <Text style={styles.libraryTitle} numberOfLines={1}>
                        {library.title}
                      </Text>
                      <Text
                        style={[
                          styles.badge,
                          library.source === 'libib' ? styles.badgeFresh : styles.badgeCache,
                        ]}
                      >
                        {library.source === 'libib' ? 'LIBIB CSV' : 'SAVED COPY'}
                      </Text>
                    </View>
                    <Text style={styles.libraryMeta}>
                      {`${library.rows} ${library.rows === 1 ? 'item' : 'items'} · ${
                        library.covers.copied
                      } ${library.covers.copied === 1 ? 'cover' : 'covers'}${
                        library.covers.missing > 0
                          ? ` · ${library.covers.missing} missing`
                          : ''
                      }${library.purged > 0 ? ` · ${library.purged} removed` : ''}`}
                    </Text>
                    {library.warning ? <Text style={styles.warn}>{library.warning}</Text> : null}
                    {library.error ? <Text style={styles.error}>{library.error}</Text> : null}
                  </View>
                ))}

                {saved ? (
                  <Text style={styles.saved}>Saved to the folder you picked.</Text>
                ) : null}
                {saved === null && result ? (
                  <Text style={styles.detail}>
                    The snapshot is also kept inside the app until you save or share it.
                  </Text>
                ) : null}
              </View>
            ) : null}
          </ScrollView>

          <View style={styles.actions}>
            {result ? (
              <Pressable
                onPress={() => void save()}
                disabled={busy}
                accessibilityRole="button"
                accessibilityLabel="Save the backup to a folder"
                style={({ pressed }) => [
                  styles.button,
                  styles.secondary,
                  busy && styles.disabled,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.secondaryText}>
                  {saving ? 'Saving…' : 'Save to folder'}
                </Text>
              </Pressable>
            ) : null}
            <Pressable
              onPress={() => void run()}
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel={result ? 'Back up again' : 'Back up now'}
              style={({ pressed }) => [
                styles.button,
                styles.primary,
                busy && styles.disabled,
                pressed && styles.pressed,
              ]}
            >
              <Text style={styles.primaryText}>
                {running ? 'Backing up…' : result ? 'Back up again' : 'Back up now'}
              </Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0, 0, 0, 0.62)',
  },
  backdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  panel: {
    maxHeight: '88%',
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderWidth: 1,
    borderColor: 'rgba(201, 162, 74, 0.32)',
    backgroundColor: '#171009',
    paddingTop: 18,
    paddingHorizontal: 20,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  headerText: {
    flex: 1,
  },
  kicker: {
    color: room.brass,
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 1.6,
  },
  title: {
    color: room.paper,
    fontSize: 24,
    fontWeight: '700',
    letterSpacing: 0.2,
    marginTop: 4,
  },
  close: {
    paddingVertical: 6,
    paddingHorizontal: 4,
  },
  closeText: {
    color: room.paperMuted,
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.4,
  },
  body: {
    paddingTop: 14,
    paddingBottom: 16,
    gap: 10,
  },
  copy: {
    color: room.paperMuted,
    fontSize: 12,
    lineHeight: 18,
  },
  status: {
    marginTop: 6,
    padding: 14,
    gap: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(201, 162, 74, 0.22)',
    backgroundColor: 'rgba(201, 162, 74, 0.06)',
    alignItems: 'center',
  },
  statusText: {
    color: room.paper,
    fontSize: 12,
    textAlign: 'center',
  },
  detail: {
    color: room.paperMuted,
    fontSize: 11,
    lineHeight: 16,
  },
  result: {
    marginTop: 6,
    gap: 8,
  },
  resultHead: {
    color: room.paper,
    fontSize: 13,
    fontWeight: '700',
  },
  library: {
    padding: 12,
    gap: 4,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(201, 162, 74, 0.14)',
    backgroundColor: 'rgba(255, 255, 255, 0.02)',
  },
  libraryTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  libraryTitle: {
    flex: 1,
    color: room.paper,
    fontSize: 13,
    fontWeight: '700',
  },
  badge: {
    fontSize: 8,
    fontWeight: '800',
    letterSpacing: 0.8,
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: 4,
    overflow: 'hidden',
  },
  badgeFresh: {
    color: room.brassInk,
    backgroundColor: room.brass,
  },
  badgeCache: {
    color: room.brassSoft,
    backgroundColor: 'rgba(201, 162, 74, 0.18)',
  },
  libraryMeta: {
    color: room.paperMuted,
    fontSize: 11,
  },
  warn: {
    color: '#E7C27A',
    fontSize: 11,
    lineHeight: 15,
  },
  error: {
    color: '#F2A08F',
    fontSize: 11,
    lineHeight: 15,
  },
  saved: {
    color: '#9FD3A6',
    fontSize: 11,
    lineHeight: 15,
  },
  actions: {
    flexDirection: 'row',
    gap: 10,
    paddingTop: 8,
  },
  button: {
    flex: 1,
    minHeight: 46,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  primary: {
    backgroundColor: room.brass,
  },
  primaryText: {
    color: room.brassInk,
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  secondary: {
    borderWidth: 1,
    borderColor: 'rgba(201, 162, 74, 0.38)',
    backgroundColor: 'rgba(201, 162, 74, 0.08)',
  },
  secondaryText: {
    color: room.brassSoft,
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  disabled: {
    opacity: 0.45,
  },
  pressed: {
    opacity: 0.75,
  },
});
