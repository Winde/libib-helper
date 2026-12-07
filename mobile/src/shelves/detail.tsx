import React from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { typeLabel, type CollectionItem } from '../collection';
import { formatBoxSize, formatBoxWeight } from '../boxSizes';
import { type ShelfKind } from './look';
import { CoverArt } from './shelves';
import { styles } from './styles';

export function ItemDetail({
  item,
  kind,
  onClose,
  onCoverPress,
  onRefreshCover,
}: {
  item: CollectionItem | null;
  kind: ShelfKind;
  onClose: () => void;
  onCoverPress?: () => void;
  onRefreshCover?: () => void;
}) {
  const insets = useSafeAreaInsets();
  if (!item) return null;

  const isGame = item.itemType === 'boardgame';
  const detailCoverWidth = isGame ? 138 : 112;
  const detailCoverHeight = isGame ? 138 : 164;
  const gameStats = (
    [
      ['Players', item.players],
      ['Play time', item.playTime],
      ['Age', item.ageGroup],
    ] as [string, string][]
  ).filter(([, value]) => Boolean(value));
  const identifierFacts: [string, string][] = isGame
    ? [['UPC / EAN', item.isbn13 || item.upc]]
    : [
        ['ISBN-13', item.isbn13],
        ['UPC / ISBN-10', item.upc],
      ];
  const boxFacts: [string, string][] = isGame
    ? [
        [item.box?.source === 'bgg-representative' ? 'Box (typical)' : 'Box', formatBoxSize(item.box)],
        ['Weight', formatBoxWeight(item.box)],
      ]
    : [];
  const facts: [string, string][] = [
    ['Publisher', item.publisher],
    ['Language', item.language ? item.language[0].toUpperCase() + item.language.slice(1) : ''],
    ['Year', item.year],
    ['Series / group', item.group],
    ...identifierFacts,
    ...boxFacts,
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
              <Pressable
                onPress={onCoverPress}
                disabled={!onCoverPress}
                accessibilityRole={onCoverPress ? 'button' : undefined}
                accessibilityLabel={onCoverPress ? 'Change cover image' : undefined}
                style={({ pressed }) => [
                  styles.detailCover,
                  isGame && styles.detailCoverGame,
                  pressed && onCoverPress ? styles.pressed : null,
                ]}
              >
                {isGame ? (
                  <>
                    <LinearGradient
                      colors={['#4A2E1B', '#2A180D', '#150C06']}
                      style={styles.detailGameSide}
                    />
                    <View style={styles.detailGameBottom} />
                  </>
                ) : null}
                <View style={styles.detailCoverClip}>
                  <CoverArt item={item} width={detailCoverWidth} height={detailCoverHeight} />
                  {isGame ? (
                    <View pointerEvents="none" style={styles.detailGameLid} />
                  ) : null}
                  {onCoverPress ? (
                    <View pointerEvents="none" style={styles.detailCoverEdit}>
                      <View style={styles.detailCoverEditPill}>
                        <Text style={styles.detailCoverEditText}>Change</Text>
                      </View>
                    </View>
                  ) : null}
                </View>
              </Pressable>
              <View style={styles.detailHeadline}>
                <Text style={styles.detailKicker}>
                  {kind === 'games' ? 'FROM THE GAME SHELF' : 'FROM THE SHELF'}
                </Text>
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

            {gameStats.length ? (
              <View style={styles.gameStatsStrip}>
                {gameStats.map(([label, value], index) => (
                  <React.Fragment key={label}>
                    {index > 0 ? <View style={styles.gameStatsDivider} /> : null}
                    <View style={styles.gameStat}>
                      <Text style={styles.gameStatValue}>{value}</Text>
                      <Text style={styles.gameStatLabel}>{label}</Text>
                    </View>
                  </React.Fragment>
                ))}
              </View>
            ) : null}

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

          <View style={styles.sheetActions}>
            {onRefreshCover ? (
              <Pressable
                onPress={onRefreshCover}
                accessibilityRole="button"
                accessibilityLabel="Reload this item's cover from Libib"
                style={({ pressed }) => [styles.sheetRefresh, pressed && styles.pressed]}
              >
                <Text style={styles.sheetRefreshText}>↻ Refresh cover</Text>
              </Pressable>
            ) : null}
            <Pressable
              onPress={onClose}
              style={({ pressed }) => [styles.sheetClose, pressed && styles.pressed]}
            >
              <Text style={styles.sheetCloseText}>Close</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}
