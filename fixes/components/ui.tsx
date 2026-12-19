import { Ionicons } from '@expo/vector-icons';
import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View, type TextInputProps, type ViewStyle } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { cardGradients, colors, Fonts, radius, type CardTone } from '@/constants/theme';

export function Card({ children, style, tone = 'blue' }: { children: ReactNode; style?: ViewStyle; tone?: CardTone }) {
  const [from, to] = cardGradients[tone] ?? cardGradients.blue;
  return (
    <View style={[s.card, style]}>
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <Svg width="100%" height="100%">
          <Defs>
            <LinearGradient id="cardBg" x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0" stopColor={from} />
              <Stop offset="1" stopColor={to} />
            </LinearGradient>
          </Defs>
          <Rect x="0" y="0" width="100%" height="100%" fill="url(#cardBg)" />
        </Svg>
      </View>
      {children}
    </View>
  );
}

interface BtnProps {
  label: string;
  onPress: () => void;
  testID?: string;
  variant?: 'primary' | 'light' | 'secondary' | 'outline' | 'danger';
  icon?: keyof typeof Ionicons.glyphMap;
  loading?: boolean;
  disabled?: boolean;
  compact?: boolean;
  style?: ViewStyle;
}

export function Button({ label, onPress, testID, variant = 'primary', icon, loading, disabled, compact, style }: BtnProps) {
  const fg = variant === 'light' ? '#0B1230' : variant === 'danger' ? colors.danger : colors.text;
  const glass = variant === 'secondary' || variant === 'outline';
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      disabled={disabled || loading}
      style={({ pressed }) => [
        s.btn, compact && s.btnCompact,
        variant === 'primary' && { backgroundColor: colors.accent },
        variant === 'light' && { backgroundColor: '#F3F6FF' },
        glass && { backgroundColor: 'rgba(255,255,255,0.12)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.22)' },
        variant === 'danger' && { backgroundColor: 'transparent' },
        { opacity: disabled ? 0.5 : pressed ? 0.8 : 1 },
        style,
      ]}
    >
      {loading ? <ActivityIndicator color={fg} /> : icon ? <Ionicons name={icon} size={18} color={fg} /> : null}
      <Text style={[s.btnText, { color: fg }]} numberOfLines={1}>{label}</Text>
    </Pressable>
  );
}

export function Pill({ label, tone = 'blue' }: { label: string; tone?: 'blue' | 'green' | 'gray' }) {
  const bg = tone === 'green' ? 'rgba(52,211,153,0.26)' : tone === 'gray' ? 'rgba(255,255,255,0.18)' : 'rgba(255,255,255,0.2)';
  return (
    <View style={[s.pill, { backgroundColor: bg }]}>
      <Text style={s.pillText}>{label}</Text>
    </View>
  );
}

export function Field({ label, error, hint, ...props }: TextInputProps & { label: string; error?: string | null; hint?: string }) {
  return (
    <View style={s.field}>
      <Text style={s.label}>{label}</Text>
      <TextInput
        placeholderTextColor={colors.textSecondary}
        {...props}
        style={[s.input, props.multiline && s.inputMulti, props.style]}
      />
      {error ? <Text style={s.error} accessibilityRole="alert">{error}</Text> : hint ? <Text style={s.hint}>{hint}</Text> : null}
    </View>
  );
}

export function ScreenTitle({ title, right }: { title: string; right?: ReactNode }) {
  return (
    <View style={s.titleRow}>
      <Text style={s.title} accessibilityRole="header">{title}</Text>
      <View style={s.titleRight}>{right}</View>
    </View>
  );
}

export function Empty({ title, body, children }: { title: string; body: string; children?: ReactNode }) {
  return (
    <View style={s.empty}>
      <Text style={s.emptyTitle}>{title}</Text>
      <Text style={s.emptyBody}>{body}</Text>
      {children}
    </View>
  );
}

export function ErrorBanner({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <View style={s.banner} accessibilityRole="alert">
      <Text style={s.bannerText}>{message}</Text>
      {onRetry ? <Button label="Retry" variant="outline" compact onPress={onRetry} /> : null}
    </View>
  );
}

export function Loading() {
  return (
    <View style={s.center}>
      <ActivityIndicator color={colors.accentSky} />
    </View>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: colors.surface, borderRadius: radius.card, borderWidth: 1, borderColor: colors.border, padding: 16, gap: 12, overflow: 'hidden' },
  btn: { minHeight: 46, borderRadius: radius.button, paddingHorizontal: 18, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  btnCompact: { minHeight: 44, paddingHorizontal: 14 },
  btnText: { fontFamily: Fonts.semiBold, fontSize: 15, letterSpacing: 0.2 },
  pill: { borderRadius: 999, paddingHorizontal: 12, paddingVertical: 4 },
  pillText: { color: colors.text, fontFamily: Fonts.semiBold, fontSize: 12 },
  field: { gap: 6 },
  label: { color: colors.textSecondary, fontFamily: Fonts.semiBold, fontSize: 14 },
  input: { minHeight: 46, borderRadius: 16, borderWidth: 1, borderColor: colors.border, backgroundColor: 'rgba(5,11,34,0.55)', color: colors.text, fontFamily: Fonts.regular, fontSize: 16, paddingHorizontal: 14, paddingVertical: 10 },
  inputMulti: { minHeight: 96, textAlignVertical: 'top' },
  error: { color: colors.danger, fontFamily: Fonts.medium, fontSize: 13 },
  hint: { color: colors.textSecondary, fontFamily: Fonts.regular, fontSize: 13 },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 12 },
  title: { color: colors.text, fontFamily: Fonts.bold, fontSize: 31, flexShrink: 1, letterSpacing: 0.2 },
  titleRight: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  empty: { alignItems: 'center', gap: 10, paddingVertical: 32, paddingHorizontal: 24 },
  emptyTitle: { color: colors.text, fontFamily: Fonts.semiBold, fontSize: 18, textAlign: 'center' },
  emptyBody: { color: colors.textSecondary, fontFamily: Fonts.regular, fontSize: 14, textAlign: 'center' },
  banner: { backgroundColor: 'rgba(60,20,32,0.8)', borderColor: colors.danger, borderWidth: 1, borderRadius: 16, padding: 12, gap: 8 },
  bannerText: { color: colors.text, fontFamily: Fonts.medium, fontSize: 14 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
});
