import React, { useState } from 'react';
import {
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ADAPTERS, adapterById } from './adapters';
import type { AdapterSettings, LookupAdapter } from './adapters/types';
import type { LibibLibrary } from './libib';
import { colors, radius } from './theme';

interface AdapterSettingsModalProps {
  library: LibibLibrary;
  selectedIds: string[];
  apiKeys: AdapterSettings;
  onClose: () => void;
  onSave: (ids: string[], keys: AdapterSettings) => void;
}

export function AdapterSettingsModal({
  library,
  selectedIds,
  apiKeys,
  onClose,
  onSave,
}: AdapterSettingsModalProps) {
  const insets = useSafeAreaInsets();
  const [enabled, setEnabled] = useState<string[]>(() =>
    selectedIds.length ? selectedIds : ADAPTERS.map((adapter) => adapter.id),
  );
  const [bggToken, setBggToken] = useState(apiKeys.bggToken ?? '');
  const [gameUpcKey, setGameUpcKey] = useState(apiKeys.gameUpcKey ?? '');
  const [showKeys, setShowKeys] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggle = (id: string, on: boolean) => {
    setError(null);
    setEnabled((current) =>
      on ? [...current, id] : current.filter((candidate) => candidate !== id),
    );
  };

  const move = (index: number, direction: -1 | 1) => {
    setEnabled((current) => {
      const target = index + direction;
      if (target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  const save = () => {
    if (enabled.length === 0) {
      setError('Enable at least one adapter for this collection.');
      return;
    }

    onSave(enabled, {
      bggToken: bggToken.trim() || undefined,
      gameUpcKey: gameUpcKey.trim() || undefined,
    });
  };

  const available = ADAPTERS.filter((adapter) => !enabled.includes(adapter.id));

  const renderAdapter = (adapter: LookupAdapter, index: number | null) => (
    <View
      key={adapter.id}
      style={[styles.adapterRow, index === null && styles.adapterRowOff]}
    >
      <View style={styles.adapterText}>
        <Text style={styles.adapterName}>
          {index === null ? adapter.label : `${index + 1}. ${adapter.label}`}
        </Text>
        <Text style={styles.adapterDescription}>{adapter.description}</Text>
      </View>

      {index !== null ? (
        <View style={styles.orderButtons}>
          <Pressable
            onPress={() => move(index, -1)}
            disabled={index === 0}
            style={[styles.orderButton, index === 0 && styles.orderButtonDisabled]}
          >
            <Text style={styles.orderText}>↑</Text>
          </Pressable>
          <Pressable
            onPress={() => move(index, 1)}
            disabled={index === enabled.length - 1}
            style={[
              styles.orderButton,
              index === enabled.length - 1 && styles.orderButtonDisabled,
            ]}
          >
            <Text style={styles.orderText}>↓</Text>
          </Pressable>
        </View>
      ) : null}

      <Switch
        value={index !== null}
        onValueChange={(value) => toggle(adapter.id, value)}
        trackColor={{ false: colors.border, true: colors.accent }}
        thumbColor={colors.white}
      />
    </View>
  );

  return (
    <Modal
      visible
      transparent
      animationType="slide"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />

        <KeyboardAvoidingView
          style={styles.sheetWrap}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={[styles.sheet, { paddingBottom: insets.bottom + 16 }]}>
            <View style={styles.header}>
              <View style={{ flex: 1 }}>
                <Text style={styles.kicker}>Lookup adapters</Text>
                <Text style={styles.title} numberOfLines={1}>
                  {library.title}
                </Text>
              </View>
              <Pressable onPress={onClose} style={styles.closeButton}>
                <Text style={styles.closeText}>Close</Text>
              </Pressable>
            </View>

            <ScrollView
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={styles.content}
              showsVerticalScrollIndicator={false}
            >
              <Text style={styles.help}>
                Adapters run from top to bottom. The upper adapter has priority when two
                sources disagree, so an RPG collection stays on RPG metadata and a tabletop
                collection stays on game metadata.
              </Text>

              <Text style={styles.sectionTitle}>Enabled</Text>
              {enabled.map((id, index) => {
                const adapter = adapterById(id);
                return adapter ? renderAdapter(adapter, index) : null;
              })}

              {available.length > 0 ? (
                <>
                  <Text style={styles.sectionTitle}>Available</Text>
                  {available.map((adapter) => renderAdapter(adapter, null))}
                </>
              ) : null}

              <Text style={styles.sectionTitle}>API keys</Text>
              <View style={styles.keyHeader}>
                <Text style={styles.fieldLabel}>BoardGameGeek token</Text>
                <Pressable onPress={() => setShowKeys((value) => !value)}>
                  <Text style={styles.showText}>{showKeys ? 'Hide' : 'Show'}</Text>
                </Pressable>
              </View>
              <TextInput
                value={bggToken}
                onChangeText={setBggToken}
                placeholder="Token from a registered BGG application"
                placeholderTextColor={colors.muted}
                secureTextEntry={!showKeys}
                autoCapitalize="none"
                autoCorrect={false}
                style={styles.input}
              />
              <Pressable
                onPress={() =>
                  void Linking.openURL('https://boardgamegeek.com/applications').catch(() => {})
                }
              >
                <Text style={styles.link}>Register a BGG application and create a token</Text>
              </Pressable>
              <Text style={styles.hint}>
                With a token, the tabletop adapter can fill designers, player count, play time
                and age from BoardGameGeek. Without it, GameUPC and shops still provide the
                title, year, cover and description.
              </Text>

              <Text style={[styles.fieldLabel, styles.keyLabel]}>GameUPC API key</Text>
              <TextInput
                value={gameUpcKey}
                onChangeText={setGameUpcKey}
                placeholder="Optional; the public test key is used by default"
                placeholderTextColor={colors.muted}
                secureTextEntry={!showKeys}
                autoCapitalize="none"
                autoCorrect={false}
                style={styles.input}
              />
              <Pressable
                onPress={() => void Linking.openURL('https://gameupc.com/').catch(() => {})}
              >
                <Text style={styles.link}>gameupc.com</Text>
              </Pressable>

              <Text style={styles.hint}>
                Keys are stored only on this device in the system secure store.
              </Text>

              {error ? <Text style={styles.error}>{error}</Text> : null}

              <Pressable onPress={save} style={styles.saveButton}>
                <Text style={styles.saveText}>Save lookup</Text>
              </Pressable>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.72)',
    justifyContent: 'flex-end',
  },
  sheetWrap: {
    width: '100%',
    maxHeight: '92%',
  },
  sheet: {
    backgroundColor: colors.panel,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 18,
    paddingTop: 18,
    maxHeight: '100%',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    marginBottom: 8,
  },
  kicker: {
    color: colors.accent,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.2,
    textTransform: 'uppercase',
    marginBottom: 4,
  },
  title: {
    color: colors.text,
    fontSize: 20,
    fontWeight: '700',
  },
  closeButton: {
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  closeText: {
    color: colors.muted,
    fontSize: 13,
    fontWeight: '600',
  },
  content: {
    paddingBottom: 10,
    gap: 8,
  },
  help: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
    marginBottom: 4,
  },
  sectionTitle: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '700',
    marginTop: 12,
  },
  adapterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: colors.panelAlt,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  adapterRowOff: {
    opacity: 0.7,
  },
  adapterText: {
    flex: 1,
    gap: 3,
  },
  adapterName: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '600',
  },
  adapterDescription: {
    color: colors.muted,
    fontSize: 11,
    lineHeight: 16,
  },
  orderButtons: {
    gap: 4,
  },
  orderButton: {
    width: 28,
    height: 24,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  orderButtonDisabled: {
    opacity: 0.3,
  },
  orderText: {
    color: colors.accent,
    fontSize: 13,
    fontWeight: '700',
  },
  keyHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  fieldLabel: {
    color: colors.muted,
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  keyLabel: {
    marginTop: 8,
  },
  showText: {
    color: colors.accent,
    fontSize: 12,
    fontWeight: '600',
  },
  input: {
    backgroundColor: colors.panelAlt,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    paddingVertical: 11,
    color: colors.text,
    fontSize: 14,
    marginTop: 4,
  },
  link: {
    color: colors.accent,
    fontSize: 12,
    fontWeight: '600',
    marginTop: 5,
  },
  hint: {
    color: colors.muted,
    fontSize: 11,
    lineHeight: 16,
    marginTop: 4,
  },
  error: {
    color: colors.error,
    fontSize: 13,
    marginTop: 8,
  },
  saveButton: {
    backgroundColor: colors.accent,
    borderRadius: radius.md,
    paddingVertical: 15,
    alignItems: 'center',
    marginTop: 16,
  },
  saveText: {
    color: colors.accentInk,
    fontSize: 16,
    fontWeight: '700',
  },
});
