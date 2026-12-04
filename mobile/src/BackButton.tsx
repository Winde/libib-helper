import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { colors } from './theme';

type Tone = 'brass' | 'accent';

const PALETTES: Record<
  Tone,
  {
    plate: [string, string];
    border: string;
    arrow: string;
    label: string;
    sheen: string;
  }
> = {
  brass: {
    plate: ['#3B2A19', '#1A1009'],
    border: 'rgba(201, 162, 74, 0.52)',
    arrow: '#EAD09A',
    label: '#EAD09A',
    sheen: 'rgba(255, 232, 184, 0.22)',
  },
  accent: {
    plate: ['#143A40', '#0A1D21'],
    border: 'rgba(75, 193, 210, 0.45)',
    arrow: colors.accent,
    label: colors.accent,
    sheen: 'rgba(160, 240, 250, 0.18)',
  },
};

/**
 * A drawn chevron on a small metal plate. Text glyphs such as "‹" sit on
 * wildly different baselines across Android fonts, so the arrow is built from
 * two borders instead.
 */
export function BackButton({
  label,
  onPress,
  tone = 'accent',
  accessibilityLabel,
}: {
  label: string;
  onPress: () => void;
  tone?: Tone;
  accessibilityLabel?: string;
}) {
  const palette = PALETTES[tone];

  return (
    <Pressable
      onPress={onPress}
      hitSlop={12}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? `Back to ${label}`}
      style={({ pressed }) => [styles.press, pressed && styles.pressed]}
    >
      <LinearGradient
        colors={palette.plate}
        style={[styles.plate, { borderColor: palette.border }]}
      >
        <View style={styles.plateInset} pointerEvents="none" />
        <View style={[styles.chevron, { borderColor: palette.arrow }]} />
        <View
          pointerEvents="none"
          style={[styles.sheen, { backgroundColor: palette.sheen }]}
        />
      </LinearGradient>
      <Text style={[styles.label, { color: palette.label }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  press: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingVertical: 2,
  },
  pressed: {
    opacity: 0.72,
    transform: [{ scale: 0.97 }],
  },
  plate: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.45,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
    elevation: 4,
  },
  plateInset: {
    position: 'absolute',
    top: 2,
    left: 2,
    right: 2,
    bottom: 2,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: 'rgba(0, 0, 0, 0.35)',
  },
  chevron: {
    width: 8,
    height: 8,
    borderLeftWidth: 2,
    borderBottomWidth: 2,
    transform: [{ rotate: '45deg' }],
    marginLeft: 2,
    marginTop: -1,
  },
  sheen: {
    position: 'absolute',
    top: 1,
    left: 5,
    right: 5,
    height: 1.5,
    borderRadius: 1,
  },
  label: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1,
    textTransform: 'uppercase',
  },
});
