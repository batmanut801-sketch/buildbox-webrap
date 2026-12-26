import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, Card, Empty, Field, ScreenTitle } from '@/components/ui';
import { colors, Fonts, radius } from '@/constants/theme';
import { buildBundle } from '@/lib/bundle';
import { clearGithubKey, getGithubKey, saveGithubKey } from '@/lib/githubKey';
import { saveAndShare } from '@/lib/files';
import { buildProfile, parseSelectors, slug, validateBundleId } from '@/lib/profile';
import { rulesForWrapper, scriptsForWrapper, useAppStore } from '@/store/useAppStore';

export default function ExportScreen() {
  const insets = useSafeAreaInsets();
  const scrollRef = useRef<ScrollView>(null);
  const scrollToEnd = useCallback(() => {
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 250);
  }, []);
  const wrappers = useAppStore((s) => s.wrappers);
  const lists = useAppStore((s) => s.filterLists);
  const allScripts = useAppStore((s) => s.userscripts);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [keyInput, setKeyInput] = useState('');
  const [hasKey, setHasKey] = useState(false);
  const [keyMsg, setKeyMsg] = useState<{ text: string; ok: boolean } | null>(null);

  useEffect(() => {
    getGithubKey().then((k) => setHasKey(!!k)).catch((e) => console.error('Key check failed', e));
  }, []);

  const onSaveKey = useCallback(async () => {
    try {
      await saveGithubKey(keyInput);
      setKeyInput('');
      setHasKey(true);
      setKeyMsg({ text: 'GitHub key saved on this phone.', ok: true });
    } catch (e) {
      console.error('Saving the GitHub key failed', e);
      setKeyMsg({ text: e instanceof Error ? e.message : 'The key could not be saved.', ok: false });
    }
  }, [keyInput]);

  const onClearKey = useCallback(async () => {
    try {
      await clearGithubKey();
      setKeyInput('');
      setHasKey(false);
      setKeyMsg({ text: 'GitHub key removed.', ok: true });
    } catch (e) {
      console.error('Clearing the GitHub key failed', e);
      setKeyMsg({ text: 'The key could not be removed.', ok: false });
    }
  }, []);
  const [appName, setAppName] = useState('');
  const [bundleId, setBundleId] = useState('');
  const [skipRules, setSkipRules] = useState<string[]>([]);
  const [skipScripts, setSkipScripts] = useState<string[]>([]);
  const [busy, setBusy] = useState<'profile' | 'zip' | null>(null);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);

  const wrapper = useMemo(() => wrappers.find((w) => w.id === selectedId) ?? wrappers[0], [wrappers, selectedId]);
  const wid = wrapper?.id;
  const wname = wrapper?.name;

  useEffect(() => {
    if (!wid) return;
    setAppName(wname ?? '');
    setBundleId(`com.webrap.${slug(wname ?? '')}`);
    setSkipRules([]);
    setSkipScripts([]);
    setMessage(null);
  }, [wid, wname]);

  const attachedLists = useMemo(() => (wrapper ? lists.filter((l) => wrapper.filterListIds.includes(l.id)) : []), [wrapper, lists]);
  const scripts = useMemo(() => (wrapper ? scriptsForWrapper(wrapper, allScripts) : []), [wrapper, allScripts]);
  const zapSelectors = useMemo(() => parseSelectors(wrapper?.removedElements ?? ''), [wrapper?.removedElements]);
  const customCount = useMemo(() => (wrapper ? rulesForWrapper({ ...wrapper, filterListIds: [] }, []).length : 0), [wrapper]);

  const gather = useCallback(() => {
    if (!wrapper) return null;
    const rules = rulesForWrapper(
      { ...wrapper, customRules: skipRules.includes('custom') ? '' : wrapper.customRules },
      lists.filter((l) => !skipRules.includes(l.id)).map((l) => ({ ...l, enabled: true })),
    );
    const sc = scripts.filter((s) => !skipScripts.includes(s.id)).map((s) => ({ name: s.name, code: s.code, timing: s.timing, enabled: s.enabled }));
    return { rules, sc };
  }, [wrapper, lists, scripts, skipRules, skipScripts]);

  const toggleIn = (arr: string[], set: (v: string[]) => void, id: string, on: boolean) => set(on ? arr.filter((x) => x !== id) : [...arr, id]);

  const run = useCallback(
    async (kind: 'profile' | 'zip') => {
      if (!wrapper) return;
      const g = gather();
      if (!g) return;
      const name = appName.trim();
      if (!name) return setMessage({ text: 'Enter an app name.', ok: false });
      if (kind === 'zip') {
        const idErr = validateBundleId(bundleId);
        if (idErr) return setMessage({ text: idErr, ok: false });
      }
      setBusy(kind);
      setMessage(null);
      try {
        if (kind === 'profile') {
          const json = JSON.stringify(buildProfile(name, wrapper.url, g.rules, g.sc, { removedElements: skipRules.includes('zap') ? [] : zapSelectors, blockRedirects: wrapper.blockRedirects === true }), null, 2);
          await saveAndShare(`${slug(name)}.webrap.json`, json, 'application/json');
          setMessage({ text: `Exported ${slug(name)}.webrap.json with ${g.rules.length} rules and ${g.sc.length} scripts.`, ok: true });
        } else {
          const zip = buildBundle({ appName: name, bundleId: bundleId.trim(), url: wrapper.url, rules: g.rules, userscripts: g.sc, removedElements: skipRules.includes('zap') ? [] : zapSelectors, blockRedirects: wrapper.blockRedirects === true, icon: wrapper.icon ?? null });
          await saveAndShare(`${slug(name)}-ios-project.zip`, zip, 'application/zip');
          setMessage({ text: `Generated ${slug(name)}-ios-project.zip (${Math.round(zip.length / 1024)} KB).`, ok: true });
        }
      } catch (e) {
        console.error('Export failed', e);
        setMessage({ text: e instanceof Error ? e.message : 'The export failed.', ok: false });
      } finally {
        setBusy(null);
      }
    },
    [wrapper, gather, appName, bundleId, skipRules, zapSelectors],
  );

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      <ScreenTitle title="Export & Build" />
      {!wrapper ? (
        <Empty title="Nothing to export" body="Add a wrapper first, or import a profile.">
          <Button testID="import-profile-empty" label="Import Profile" variant="outline" icon="download-outline" onPress={() => router.push('/modal/import-profile')} />
        </Empty>
      ) : (
        <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView ref={scrollRef} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive" automaticallyAdjustKeyboardInsets>
          <Card style={styles.card}>
            <Text style={styles.label}>Select Wrapper</Text>
            <Pressable testID="select-wrapper" style={styles.select} onPress={() => setPickerOpen((o) => !o)} accessibilityRole="button">
              <Ionicons name="globe-outline" size={22} color={colors.text} />
              <Text style={styles.selectText} numberOfLines={1}>{wrapper.name}</Text>
              <Ionicons name={pickerOpen ? 'chevron-up' : 'chevron-down'} size={20} color={colors.textSecondary} />
            </Pressable>
            {pickerOpen
              ? wrappers.map((w) => (
                  <Pressable key={w.id} testID={`pick-${w.name}`} style={styles.option} onPress={() => { setSelectedId(w.id); setPickerOpen(false); }} accessibilityRole="button">
                    <Text style={[styles.selectText, w.id === wrapper.id && { color: colors.accent }]}>{w.name}</Text>
                  </Pressable>
                ))
              : null}
          </Card>
          <Card style={styles.card}>
            <Field testID="app-name" label="Custom App Name" value={appName} onChangeText={setAppName} />
          </Card>
          <Card style={styles.card}>
            <Field testID="bundle-id" label="Bundle Identifier" value={bundleId} onChangeText={setBundleId} autoCapitalize="none" autoCorrect={false} />
          </Card>
          <Card style={styles.card}>
            <Text style={styles.section}>Included Adblock Rules & Filter Lists</Text>
            <Text style={styles.muted}>Choose which adblock rules and filter lists to include.</Text>
            <ToggleRow label={`Custom rules (${customCount})`} value={!skipRules.includes('custom')} onChange={(v) => toggleIn(skipRules, setSkipRules, 'custom', v)} />
            <ToggleRow label={`Zapped Elements (${zapSelectors.length})`} value={!skipRules.includes('zap')} onChange={(v) => toggleIn(skipRules, setSkipRules, 'zap', v)} />
            {attachedLists.map((l) => (
              <ToggleRow key={l.id} label={`${l.name} (${l.rules.length.toLocaleString()})`} value={!skipRules.includes(l.id)} onChange={(v) => toggleIn(skipRules, setSkipRules, l.id, v)} />
            ))}
          </Card>
          <Card style={styles.card}>
            <Text style={styles.section}>Included Userscripts</Text>
            <Text style={styles.muted}>Choose which userscripts to include.</Text>
            {scripts.length === 0 ? <Text style={styles.muted}>This wrapper has no userscripts.</Text> : null}
            {scripts.map((s) => (
              <ToggleRow key={s.id} label={s.name} value={!skipScripts.includes(s.id)} onChange={(v) => toggleIn(skipScripts, setSkipScripts, s.id, v)} />
            ))}
          </Card>
          <Card style={styles.card}>
            <View style={styles.exportHead}>
              <Ionicons name="document-text-outline" size={44} color={colors.accent} />
              <View style={{ flex: 1 }}>
                <Text style={styles.section}>Export Profile (.json)</Text>
                <Text style={styles.muted}>Export the wrapper's URL, rules, and userscripts as a portable .json file.</Text>
              </View>
            </View>
            <Button testID="export-profile" label="Export Profile" loading={busy === 'profile'} disabled={busy !== null} onPress={() => run('profile')} />
          </Card>
          <Card style={styles.card}>
            <View style={styles.exportHead}>
              <Ionicons name="cube-outline" size={44} color={colors.accent} />
              <View style={{ flex: 1 }}>
                <Text style={styles.section}>Generate IPA Project (.zip)</Text>
                <Text style={styles.muted}>Build a pure-Swift project with a GitHub Actions workflow that compiles the IPA.</Text>
              </View>
            </View>
            <Button testID="generate-ipa" label="Generate IPA Project" loading={busy === 'zip'} disabled={busy !== null} onPress={() => run('zip')} />
          </Card>
          <Card style={styles.card}>
            <Text style={styles.section}>GitHub Key</Text>
            <Text style={styles.muted}>{hasKey ? 'A personal access token is saved on this phone and used for push, pull and builds.' : 'Enter a personal access token with repository and workflow access. Push, pull and builds need it.'}</Text>
            <Field testID="gh-key-input" label={hasKey ? 'Replace key' : 'Personal access token'} value={keyInput} onChangeText={setKeyInput} secureTextEntry autoCapitalize="none" autoCorrect={false} placeholder="ghp_… or github_pat_…" onFocus={scrollToEnd} />
            {keyMsg ? <Text testID="gh-key-message" style={[styles.msg, { color: keyMsg.ok ? colors.success : colors.danger }]} accessibilityRole="alert">{keyMsg.text}</Text> : null}
            <Button testID="gh-key-save" label={hasKey ? 'Update Key' : 'Save Key'} onPress={onSaveKey} disabled={!keyInput.trim()} />
            {hasKey ? <Button testID="gh-key-clear" label="Clear Key" variant="outline" onPress={onClearKey} /> : null}
          </Card>
          {message ? (
            <Text testID="export-message" style={[styles.msg, { color: message.ok ? colors.success : colors.danger }]} accessibilityRole="alert">{message.text}</Text>
          ) : null}
          <Button testID="import-profile" label="Import Profile" variant="secondary" icon="download-outline" onPress={() => router.push('/modal/import-profile')} />
        </ScrollView>
        </KeyboardAvoidingView>
      )}
    </View>
  );
}

function ToggleRow({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <View style={styles.toggle}>
      <Text style={styles.toggleText} numberOfLines={1}>{label}</Text>
      <Switch testID={`include-${label}`} value={value} onValueChange={onChange} trackColor={{ true: colors.accent, false: colors.border }} />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  root: { flex: 1, backgroundColor: colors.background },
  content: { padding: 16, gap: 12, paddingBottom: 32 },
  card: { gap: 8, padding: 14 },
  label: { color: colors.text, fontFamily: Fonts.semiBold, fontSize: 17 },
  section: { color: colors.text, fontFamily: Fonts.semiBold, fontSize: 17 },
  muted: { color: colors.textSecondary, fontFamily: Fonts.regular, fontSize: 13 },
  select: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48, paddingHorizontal: 12, borderRadius: radius.button, backgroundColor: colors.surfaceElevated },
  selectText: { flex: 1, color: colors.text, fontFamily: Fonts.medium, fontSize: 16 },
  option: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 12 },
  toggle: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, minHeight: 44 },
  toggleText: { flex: 1, color: colors.text, fontFamily: Fonts.medium, fontSize: 15 },
  exportHead: { flexDirection: 'row', gap: 14, alignItems: 'center' },
  msg: { fontFamily: Fonts.medium, fontSize: 14 },
});
