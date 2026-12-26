import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Alert, FlatList, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, Card, Empty, ErrorBanner, Loading, Pill, ScreenTitle } from '@/components/ui';
import { colors, Fonts, radius, toneFor } from '@/constants/theme';
import { domainOf } from '@/lib/profile';
import { parseRules } from '@/lib/adblock';
import { retryLoading, retrySaving, rulesForWrapper, useAppStore } from '@/store/useAppStore';
import { useStorageStatus } from '@/store/storage';
import type { Wrapper } from '@/store/types';

export default function WrappersScreen() {
  const insets = useSafeAreaInsets();
  const wrappers = useAppStore((s) => s.wrappers);
  const lists = useAppStore((s) => s.filterLists);
  const scripts = useAppStore((s) => s.userscripts);
  const removeWrapper = useAppStore((s) => s.removeWrapper);
  const loadExamples = useAppStore((s) => s.loadExamples);
  const removeExamples = useAppStore((s) => s.removeExamples);
  const phase = useStorageStatus((s) => s.phase);
  const saveFailed = useStorageStatus((s) => s.saveFailed);
  const [query, setQuery] = useState('');

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return wrappers
      .map((w) => {
        if (!q) return { w, match: null as string | null };
        if (w.name.toLowerCase().includes(q) || w.url.toLowerCase().includes(q)) return { w, match: null };
        const rule = parseRules(w.customRules).find((r) => r.toLowerCase().includes(q));
        if (rule) return { w, match: `Rule: ${rule}` };
        const sc = scripts.find((u) => w.userscriptIds.includes(u.id) && (u.name.toLowerCase().includes(q) || u.code.toLowerCase().includes(q)));
        if (sc) return { w, match: `Script: ${sc.name}` };
        const list = lists.find((l) => w.filterListIds.includes(l.id) && l.name.toLowerCase().includes(q));
        if (list) return { w, match: `List: ${list.name}` };
        return null;
      })
      .filter((r): r is { w: Wrapper; match: string | null } => r !== null);
  }, [wrappers, lists, scripts, query]);

  const confirmDelete = useCallback(
    (w: Wrapper) => {
      const run = () => removeWrapper(w.id);
      if (Platform.OS === 'web') {
        run();
        return;
      }
      Alert.alert('Delete wrapper', `Remove "${w.name}" from this phone?`, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: run },
      ]);
    },
    [removeWrapper],
  );

  const hasExamples = wrappers.some((w) => w.isExample);

  if (phase === 'loading') return <Loading />;
  if (phase === 'error')
    return (
      <View style={[styles.root, { paddingTop: insets.top }]}>
        <ScreenTitle title="WebRap" />
        <View style={styles.pad}><ErrorBanner message="Your saved wrappers could not be loaded." onRetry={retryLoading} /></View>
      </View>
    );

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      <ScreenTitle
        title="WebRap"
        right={
          <>
            <Button testID="import-button" label="Import" variant="secondary" onPress={() => router.push('/modal/import-profile')} />
            <Button testID="add-wrapper" label="+ Wrapper" onPress={() => router.push('/modal/wrapper-form')} />
          </>
        }
      />
      {saveFailed ? <View style={styles.pad}><ErrorBanner message="The latest changes could not be saved on this phone." onRetry={retrySaving} /></View> : null}
      <View style={styles.searchWrap}>
        <Ionicons name="search" size={18} color={colors.textSecondary} />
        <TextInput
          testID="search-input"
          value={query}
          onChangeText={setQuery}
          placeholder="Search wrappers, rules, scripts"
          placeholderTextColor={colors.textSecondary}
          style={styles.search}
          autoCapitalize="none"
          autoCorrect={false}
        />
        {query ? (
          <Pressable onPress={() => setQuery('')} hitSlop={12} accessibilityLabel="Clear search">
            <Ionicons name="close-circle" size={18} color={colors.textSecondary} />
          </Pressable>
        ) : null}
      </View>
      <FlatList
        data={rows}
        keyExtractor={(r) => r.w.id}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={[styles.list, { paddingBottom: 110 }]}
        ListEmptyComponent={
          wrappers.length === 0 ? (
            <Empty title="No wrappers yet" body="Add a website by its HTTPS address, or import a profile.">
              <Image source={require('@/assets/images/empty-wrappers.jpg')} style={styles.art} contentFit="cover" />
              <Button testID="load-examples" label="Add example wrappers" variant="outline" onPress={loadExamples} />
            </Empty>
          ) : (
            <Empty title="No matches" body={`Nothing matches "${query.trim()}".`} />
          )
        }
        ListFooterComponent={
          hasExamples ? <Button testID="remove-examples" label="Remove example wrappers" variant="danger" onPress={removeExamples} /> : null
        }
        renderItem={({ item: { w, match } }) => {
          const ruleCount = rulesForWrapper(w, lists).length;
          const scriptCount = scripts.filter((u) => w.userscriptIds.includes(u.id) && u.enabled).length;
          return (
            <Card style={styles.card} tone={toneFor(w.name)}>
              <View testID={`wrapper-card-${w.name}`} style={styles.head}>
                <View style={styles.avatar}>
                  {w.icon ? <Image source={{ uri: w.icon }} style={styles.avatarImg} contentFit="cover" /> : <Text style={styles.avatarText}>{w.name.slice(0, 1).toUpperCase()}</Text>}
                </View>
                <View style={styles.headText}>
                  <View style={styles.nameRow}>
                    <Text style={styles.name} numberOfLines={1}>{w.name}</Text>
                    {w.isExample ? <Pill label="Example" tone="gray" /> : null}
                  </View>
                  <Text style={styles.url} numberOfLines={1}>{domainOf(w.url)}</Text>
                  <View style={styles.pills}>
                    <Pill label={`${ruleCount} ${ruleCount === 1 ? 'rule' : 'rules'}`} />
                    <Pill label={`${scriptCount} ${scriptCount === 1 ? 'script' : 'scripts'}`} tone="green" />
                  </View>
                  {match ? <Text style={styles.match} numberOfLines={1}>{match}</Text> : null}
                </View>
              </View>
              <Button testID={`launch-${w.name}`} label="Launch" variant="light" onPress={() => router.push({ pathname: '/wrapper/[id]', params: { id: w.id } })} />
              <View style={styles.actions}>
                <Pressable testID={`edit-${w.name}`} style={styles.action} accessibilityRole="button" onPress={() => router.push({ pathname: '/modal/wrapper-form', params: { id: w.id } })}>
                  <Ionicons name="pencil" size={18} color={colors.text} />
                  <Text style={styles.actionText}>Edit</Text>
                </Pressable>
                <View style={styles.sep} />
                <Pressable testID={`delete-${w.name}`} style={styles.action} accessibilityRole="button" onPress={() => confirmDelete(w)}>
                  <Ionicons name="trash-outline" size={18} color={colors.danger} />
                  <Text style={[styles.actionText, { color: colors.danger }]}>Delete</Text>
                </Pressable>
              </View>
            </Card>
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  pad: { paddingHorizontal: 16, paddingBottom: 8 },
  searchWrap: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 16, marginBottom: 12, paddingHorizontal: 16, minHeight: 48, borderRadius: radius.button, backgroundColor: 'rgba(28,43,99,0.7)', borderWidth: 1, borderColor: colors.border },
  search: { flex: 1, color: colors.text, fontFamily: Fonts.regular, fontSize: 15, minHeight: 44 },
  list: { paddingHorizontal: 16, gap: 14, flexGrow: 1 },
  card: { padding: 16, borderRadius: 24 },
  head: { flexDirection: 'row', gap: 14, alignItems: 'flex-start' },
  avatar: { width: 56, height: 56, borderRadius: 16, backgroundColor: 'rgba(255,255,255,0.2)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.24)', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  avatarImg: { width: '100%', height: '100%' },
  avatarText: { color: '#fff', fontFamily: Fonts.bold, fontSize: 26 },
  headText: { flex: 1, gap: 4 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  name: { color: colors.text, fontFamily: Fonts.bold, fontSize: 18, flexShrink: 1 },
  url: { color: colors.textSecondary, fontFamily: Fonts.regular, fontSize: 14 },
  pills: { flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginTop: 2 },
  match: { color: colors.accent, fontFamily: Fonts.medium, fontSize: 12 },
  actions: { flexDirection: 'row', alignItems: 'center' },
  action: { flex: 1, minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  actionText: { color: colors.text, fontFamily: Fonts.medium, fontSize: 15 },
  sep: { width: 1, height: 28, backgroundColor: colors.border },
  art: { width: 160, height: 160, borderRadius: 24 },
});
