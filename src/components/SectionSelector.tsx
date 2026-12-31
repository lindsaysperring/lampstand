import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SECTION_LABELS, type SectionNumber } from '../state/appStore';
import { colors, radius, spacing } from '../theme';

const SECTIONS: SectionNumber[] = [1, 2, 3];

interface Props {
  value: SectionNumber;
  onChange: (section: SectionNumber) => void;
}

export function SectionSelector({ value, onChange }: Props) {
  return (
    <View style={styles.row} accessibilityRole="tablist">
      {SECTIONS.map((section) => {
        const active = section === value;
        return (
          <Pressable
            key={section}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            accessibilityLabel={`Section ${section} ${SECTION_LABELS[section]}`}
            onPress={() => onChange(section)}
            style={({ pressed }) => [
              styles.pill,
              active && styles.pillActive,
              pressed && !active && styles.pillPressed,
            ]}
          >
            <Text style={[styles.pillTitle, active && styles.pillTitleActive]}>
              Section {section}
            </Text>
            <Text
              style={[styles.pillSub, active && styles.pillSubActive]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.7}
            >
              {SECTION_LABELS[section]}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  pill: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.xs,
    alignItems: 'center',
  },
  pillActive: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  pillPressed: {
    backgroundColor: colors.surfaceMuted,
  },
  pillTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.text,
  },
  pillTitleActive: {
    color: colors.onAccent,
  },
  pillSub: {
    marginTop: 2,
    fontSize: 10,
    color: colors.muted,
  },
  pillSubActive: {
    color: colors.onAccent,
  },
});
