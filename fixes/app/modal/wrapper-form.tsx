import { Ionicons } from '@expo/vector-icons';
import * as Crypto from 'expo-crypto';
import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, Card, ErrorBanner, Field, Pill } from '@/components/ui';
import { colors, Fonts, radius } from '@/constants/theme';
import { parseRules } from '@/lib/adblock';
import { pickFile } from '@/lib/files';
import { fetchSiteIcon, makeIconFromImage } from '@/lib/icon';
import { log } from '@/lib/logger';
import { parseSelectors, validateUrl } from '@/lib/profile';
import { useAppStore } from '@/store/useAppStore';
import type { ScriptTiming, Userscript } from '@/store/types';

interface Draft {
  id: string | null;
  name: string;
  code: string;
  timing: ScriptTiming;
}
const emptyDraft: Draft = { id: null, name: '', code: '', timing: 'document-end' };

export default function WrapperForm() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const insets = useSafeAreaInsets();
  const existing = useAppStore((s) => (id ? s.wrappers.find((w) => w.id === id) : undefined));
  const lists = useAppStore((s) => s.filterLists);
  const allScripts = useAppStore((s) => s.userscripts);
  const wrappers = useAppStore((s) => s.wrappers);
  const addWrapper = useAppStore((s) => s.addWrapper);
  const updateWrapper = useAppStore((s) => s.updateWrapper);
  const saveUserscript = useAppStore((s) => s.saveUserscript);
  const removeUserscript = useAppStore((s) => s.removeUserscript);

  const [name, setName] = useState('');
  const [url, setUrl] = useState('https://');
  const [rules, setRules] = useState('');
  const [removed, setRemoved] = useState('');
  const [blockRedirects, setBlockRedirects] = useState(false);
  const [listIds, setListIds] = useState<string[]>([]);
  const [scripts, setScripts] = useState<Userscript[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [errors, setErrors] = useState<{ name?: string; url?: string; form?: string }>({});
  const [importMsg, setImportMsg] = useState<string | null>(null);
  const [ready, setReady] = useState(!id);
  const [icon, setIcon] = useState<string | null>(null);
  const [iconBusy, setIconBusy] = useState(false);
  const [iconError, setIconError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const iconSeq = useRef(0);
  const iconPromise = useRef<Promise<string | null> | null>(null);
  const lastAutoUrl = useRef<string | null>(null);
  const autoStarted = useRef(false);
  const autoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const _existingId = existing?.id;
  useEffect(() => {
    if (!existing || ready) return;
    setName(existing.name);
    setUrl(existing.url);
    setRules(existing.customRules);
    setRemoved(existing.removedElements ?? '');
    setBlockRedirects(existing.blockRedirects === true);
    setListIds(existing.filterListIds);
    setScripts(useAppStore.getState().userscripts.filter((u) => existing.userscriptIds.includes(u.id)));
    setIcon(existing.icon ?? null);
    setReady(true);
  }, [existing, ready]);

  const loadIcon = useCallback((targetUrl: string): Promise<string | null> => {
    const seq = ++iconSeq.current;
    setIconBusy(true);
    setIconError(null);
    const p = fetchSiteIcon(targetUrl)
      .then((data) => {
        if (seq === iconSeq.current) setIcon(data);
        return data;
      })
      .catch((e) => {
        log('icon', 'fetch failed', targetUrl, e);
        if (seq === iconSeq.current) setIconError('Could not fetch an icon for this site. Try Refetch or choose an image.');
        return null;
      })
      .finally(() => {
        if (seq === iconSeq.current) setIconBusy(false);
      });
    iconPromise.current = p;
    return p;
  }, []);

  // Fetch the site icon when a valid URL is entered (also for a saved wrapper with no icon yet).
  useEffect(() => {
    if (!ready) return;
    if (!autoStarted.current) {
      autoStarted.current = true;
      if (existing) {
        lastAutoUrl.current = existing.url;
        if (existing.icon) return;
        lastAutoUrl.current = null;
      }
    }
    const value = url.trim();
    if (validateUrl(value) || lastAutoUrl.current === value) return;
    autoTimer.current = setTimeout(() => {
      autoTimer.current = null;
      lastAutoUrl.current = value;
      void loadIcon(value);
    }, 700);
    return () => {
      if (autoTimer.current) {
        clearTimeout(autoTimer.current);
        autoTimer.current = null;
      }
    };
  }, [ready, url, existing, loadIcon]);

  const refetchIcon = useCallback(() => {
    const value = url.trim();
    const err = validateUrl(value);
    if (err) {
      setIconError(err);
      return;
    }
    if (autoTimer.current) {
      clearTimeout(autoTimer.current);
      autoTimer.current = null;
    }
    lastAutoUrl.current = value;
    void loadIcon(value);
  }, [url, loadIcon]);

  const chooseIcon = useCallback(async () => {
    setIconError(null);
    try {
      const f = await pickFile(['image/*']);
      if (!f) return;
      const seq = ++iconSeq.current;
      setIconBusy(true);
      try {
        const data = await makeIconFromImage(f.uri);
        if (seq === iconSeq.current) setIcon(data);
      } catch (e) {
        log('icon', 'chosen image failed', e);
        if (seq === iconSeq.current) setIconError('That image could not be used. Choose a PNG or JPEG image.');
      } finally {
        if (seq === iconSeq.current) setIconBusy(false);
      }
    } catch (e) {
      log('icon', 'pick image failed', e);
      setIconError('That image could not be used. Choose a PNG or JPEG image.');
    }
  }, []);

  const otherScripts = useMemo(() => allScripts.filter((u) => !scripts.some((x) => x.id === u.id)), [allScripts, scripts]);
  const removedCount = useMemo(() => parseSelectors(removed).length, [removed]);
  const ruleCount = useMemo(() => parseRules(rules).length, [rules]);

  const importRules = useCallback(async () => {
    setImportMsg(null);
    try {
      const f = await pickFile(['text/plain', 'text/*']);
      if (!f) return;
      const parsed = parseRules(f.text);
      if (!parsed.length) {
        setImportMsg(`${f.name} has no rules (empty or comments only).`);
        return;
      }
      setRules((prev) => parseRules(`${prev}\n${parsed.join('\n')}`).join('\n'));
      setImportMsg(`Added ${parsed.length} rules from ${f.name}.`);
    } catch (e) {
      console.error('Import rules failed', e);
      setImportMsg(e instanceof Error ? e.message : 'Import failed.');
    }
  }, []);

  const importScript = useCallback(async () => {
    setImportMsg(null);
    try {
      const f = await pickFile(['text/javascript', 'application/javascript', 'text/plain', 'text/*']);
      if (!f) return;
      if (!f.text.trim()) {
        setImportMsg(`${f.name} is empty.`);
        return;
      }
      const nameMatch = /@name\s+(.+)/.exec(f.text);
      setScripts((prev) => [
        ...prev,
        { id: Crypto.randomUUID(), name: (nameMatch?.[1] ?? f.name.replace(/\.(user\.)?(js|txt)$/i, '')).trim(), code: f.text, timing: /@run-at\s+document-start/.test(f.text) ? 'document-start' : 'document-end', enabled: true },
      ]);
      setImportMsg(`Imported script ${f.name}.`);
    } catch (e) {
      console.error('Import script failed', e);
      setImportMsg(e instanceof Error ? e.message : 'Import failed.');
    }
  }, []);

  const saveDraft = useCallback(() => {
    if (!draft) return;
    if (!draft.name.trim()) return setDraftError('Give the script a name.');
    if (!draft.code.trim()) return setDraftError('Write some JavaScript.');
    setDraftError(null);
    const script: Userscript = { id: draft.id ?? Crypto.randomUUID(), name: draft.name.trim(), code: draft.code, timing: draft.timing, enabled: true };
    setScripts((prev) => (prev.some((p) => p.id === script.id) ? prev.map((p) => (p.id === script.id ? { ...script, enabled: p.enabled } : p)) : [...prev, script]));
    setDraft(null);
  }, [draft]);

  const save = useCallback(async () => {
    if (saving) return;
    const next: typeof errors = {};
    const value = url.trim();
    if (!name.trim()) next.name = 'Enter a name.';
    const urlErr = validateUrl(value);
    if (urlErr) next.url = urlErr;
    if (next.name || next.url) {
      setErrors(next);
      return;
    }
    setSaving(true);
    setErrors({});
    let finalIcon = icon;
    try {
      if (autoTimer.current) {
        clearTimeout(autoTimer.current);
        autoTimer.current = null;
      }
      if (lastAutoUrl.current !== value) {
        lastAutoUrl.current = value;
        const got = await loadIcon(value);
        if (got) finalIcon = got;
      } else if (iconBusy && iconPromise.current) {
        const got = await iconPromise.current;
        if (got) finalIcon = got;
      }
      for (const sc of scripts) saveUserscript(sc);
      const input = { name: name.trim(), url: value, customRules: parseRules(rules).join('\n'), removedElements: parseSelectors(removed).join('\n'), blockRedirects, filterListIds: listIds, userscriptIds: scripts.map((s) => s.id), icon: finalIcon };
      if (existing) {
        updateWrapper(existing.id, input);
        const dropped = existing.userscriptIds.filter((sid) => !scripts.some((s) => s.id === sid));
        for (const sid of dropped) {
          const used = wrappers.some((w) => w.id !== existing.id && w.userscriptIds.includes(sid));
          if (!used) removeUserscript(sid);
        }
      } else {
        addWrapper(input);
      }
      router.back();
    } catch (e) {
      console.error('Save wrapper failed', e);
      setErrors({ form: 'The wrapper could not be saved. Try again.' });
    } finally {
      setSaving(false);
    }
  }, [saving, name, url, rules, removed, blockRedirects, listIds, scripts, existing, wrappers, addWrapper, updateWrapper, saveUserscript, removeUserscript, icon, iconBusy, loadIcon]);

  if (id && !existing && !ready) {
    return (
      <View style={[styles.root, { padding: 16, paddingTop: insets.top + 16 }]}>
        <ErrorBanner message="This wrapper no longer exists." />
        <Button label="Close" onPress={() => router.back()} />
      </View>
    );
  }

  return (
    <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={[styles.header, { paddingTop: Platform.OS === 'ios' ? 16 : insets.top + 8 }]}>
        <Pressable testID="form-cancel" onPress={() => router.back()} style={styles.headBtn} accessibilityRole="button">
          <Text style={styles.cancel}>Cancel</Text>
        </Pressable>
        <Text style={styles.headTitle}>{existing ? 'Edit Wrapper' : 'Add Wrapper'}</Text>
        <Button testID="form-save" label="Save" compact loading={saving} disabled={saving} onPress={save} />
      </View>
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 32 }]} keyboardShouldPersistTaps="handled">
        {errors.form ? <ErrorBanner message={errors.form} /> : null}
        <Card>
          <Field testID="field-name" label="Name" value={name} onChangeText={(t) => { setName(t); setErrors((e) => ({ ...e, name: undefined })); }} placeholder="My News" error={errors.name} />
        </Card>
        <Card>
          <Field testID="field-url" label="HTTPS URL" value={url} onChangeText={(t) => { setUrl(t); setErrors((e) => ({ ...e, url: undefined })); }} placeholder="https://example.com" autoCapitalize="none" autoCorrect={false} keyboardType="url" error={errors.url} />
        </Card>
        <Card>
          <View style={styles.iconRow}>
            <View style={styles.iconPreview}>
              {icon ? <Image source={{ uri: icon }} style={styles.iconImg} contentFit="cover" /> : <Ionicons name="globe-outline" size={30} color={colors.textSecondary} />}
              {iconBusy ? <View style={styles.iconBusy}><ActivityIndicator color={colors.accent} /></View> : null}
            </View>
            <View style={styles.iconText}>
              <Text style={styles.rowText}>App Icon</Text>
              <Text style={styles.muted}>Fetched from the site, or pick your own image. It is baked into the built app.</Text>
              <View style={styles.iconBtns}>
                <Button testID="icon-refetch" label="Refetch" variant="secondary" compact disabled={iconBusy} onPress={refetchIcon} />
                <Button testID="icon-choose" label="Choose Image" variant="outline" compact disabled={iconBusy} onPress={chooseIcon} />
              </View>
              {iconError ? <Text testID="icon-error" style={styles.err}>{iconError}</Text> : null}
            </View>
          </View>
        </Card>
        <Card>
          <Field testID="field-rules" label="Custom Adblock Rules" value={rules} onChangeText={setRules} multiline placeholder="||doubleclick.net^" autoCapitalize="none" autoCorrect={false} style={styles.mono} hint={`One rule per line (e.g. ||ads.example.com^). ${ruleCount} ${ruleCount === 1 ? 'rule' : 'rules'}.`} />
          <Button testID="import-rules" label="Import Rules" variant="outline" icon="folder-open-outline" onPress={importRules} />
        </Card>
        <Card>
          <Text style={styles.section}>Zapped Elements ({removedCount})</Text>
          <Field testID="field-removed" label="Saved zap / element-removal selectors" value={removed} onChangeText={setRemoved} multiline placeholder=".cookie-banner" autoCapitalize="none" autoCorrect={false} style={styles.mono} hint={`CSS selectors, one per line; matching elements are removed on load. ${removedCount} ${removedCount === 1 ? 'selector' : 'selectors'}.`} />
        </Card>
        <Card>
          <View style={styles.switchRow}>
            <View style={styles.switchText}>
              <Text style={styles.rowText}>Block redirects off the main site</Text>
              <Text style={styles.muted}>Navigations that leave this site's domain are stopped.</Text>
            </View>
            <Switch testID="toggle-block-redirects" accessibilityLabel="Block redirects off the main site" value={blockRedirects} onValueChange={setBlockRedirects} trackColor={{ true: colors.accent, false: colors.border }} />
          </View>
        </Card>
        <Card>
          <Text style={styles.section}>Subscribed Filter Lists</Text>
          {lists.length === 0 ? <Text style={styles.muted}>No filter lists yet. Add one in the Filter Lists tab.</Text> : null}
          {lists.map((l) => (
            <View key={l.id} style={styles.switchRow}>
              <Text style={styles.rowText} numberOfLines={1}>{l.name} · {l.rules.length}</Text>
              <Switch testID={`list-${l.name}`} value={listIds.includes(l.id)} onValueChange={(v) => setListIds((p) => (v ? [...p, l.id] : p.filter((x) => x !== l.id)))} trackColor={{ true: colors.accent, false: colors.border }} />
            </View>
          ))}
        </Card>
        <Card>
          <Text style={styles.section}>Userscripts</Text>
          {scripts.map((sc) => (
            <View key={sc.id} style={styles.scriptRow}>
              <Pressable style={styles.scriptMain} onPress={() => setDraft({ id: sc.id, name: sc.name, code: sc.code, timing: sc.timing })} accessibilityRole="button" accessibilityLabel={`Edit ${sc.name}`} testID={`script-${sc.name}`}>
                <Text style={styles.rowText} numberOfLines={1}>{sc.name}</Text>
                <Text style={styles.muted} numberOfLines={1}>{sc.code.split('\n')[0]}</Text>
              </Pressable>
              <Switch value={sc.enabled} onValueChange={(v) => setScripts((p) => p.map((x) => (x.id === sc.id ? { ...x, enabled: v } : x)))} trackColor={{ true: colors.accent, false: colors.border }} />
              <Pressable testID={`remove-script-${sc.name}`} style={styles.iconBtn} onPress={() => setScripts((p) => p.filter((x) => x.id !== sc.id))} accessibilityRole="button" accessibilityLabel={`Remove ${sc.name}`}>
                <Ionicons name="trash-outline" size={20} color={colors.danger} />
              </Pressable>
            </View>
          ))}
          {otherScripts.map((sc) => (
            <Pressable key={sc.id} style={styles.scriptRow} onPress={() => setScripts((p) => [...p, sc])} accessibilityRole="button">
              <Text style={[styles.muted, { flex: 1 }]} numberOfLines={1}>Attach saved script: {sc.name}</Text>
              <Ionicons name="add-circle-outline" size={22} color={colors.accent} />
            </Pressable>
          ))}
          {draft ? (
            <View style={styles.draft}>
              <Field testID="script-name" label="Script Name" value={draft.name} onChangeText={(t) => setDraft({ ...draft, name: t })} placeholder="Dark Mode Fix" />
              <Field testID="script-code" label="JavaScript" value={draft.code} onChangeText={(t) => setDraft({ ...draft, code: t })} multiline autoCapitalize="none" autoCorrect={false} style={styles.mono} placeholder="document.body.style.background = '#000';" />
              <View style={styles.timing}>
                {(['document-start', 'document-end'] as ScriptTiming[]).map((t) => (
                  <Pressable key={t} testID={`timing-${t}`} onPress={() => setDraft({ ...draft, timing: t })} style={[styles.chip, draft.timing === t && styles.chipOn]} accessibilityRole="button" accessibilityState={{ selected: draft.timing === t }}>
                    <Text style={styles.chipText}>{t === 'document-start' ? 'At document start' : 'At document end'}</Text>
                  </Pressable>
                ))}
              </View>
              {draftError ? <Text style={styles.err}>{draftError}</Text> : null}
              <View style={styles.row2}>
                <Button label="Discard" variant="secondary" compact onPress={() => { setDraft(null); setDraftError(null); }} />
                <Button testID="script-save" label="Save Script" compact onPress={saveDraft} />
              </View>
            </View>
          ) : (
            <Pressable testID="add-userscript" style={styles.addRow} onPress={() => setDraft(emptyDraft)} accessibilityRole="button">
              <Ionicons name="add" size={22} color={colors.accent} />
              <Text style={styles.addText}>Add Userscript</Text>
            </Pressable>
          )}
          <Button testID="import-userscript" label="Import Userscript" variant="outline" icon="folder-open-outline" onPress={importScript} />
          {importMsg ? <Text style={styles.muted}>{importMsg}</Text> : null}
          <View style={styles.row2}><Pill label={`${scripts.filter((s) => s.enabled).length} active`} tone="green" /></View>
        </Card>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingBottom: 12, gap: 8 },
  headBtn: { minHeight: 44, justifyContent: 'center', minWidth: 60 },
  cancel: { color: colors.accent, fontFamily: Fonts.semiBold, fontSize: 17 },
  headTitle: { color: colors.text, fontFamily: Fonts.bold, fontSize: 18 },
  content: { padding: 16, gap: 14 },
  mono: { fontFamily: Platform.select({ ios: 'Menlo', default: 'monospace' }), fontSize: 14 },
  section: { color: colors.text, fontFamily: Fonts.semiBold, fontSize: 18 },
  muted: { color: colors.textSecondary, fontFamily: Fonts.regular, fontSize: 13 },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, minHeight: 44 },
  switchText: { flex: 1, gap: 2 },
  rowText: { color: colors.text, fontFamily: Fonts.medium, fontSize: 16, flexShrink: 1 },
  scriptRow: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderColor: colors.border, borderRadius: radius.button, paddingHorizontal: 12, minHeight: 56 },
  scriptMain: { flex: 1, minHeight: 44, justifyContent: 'center' },
  iconBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  addRow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 },
  addText: { color: colors.accent, fontFamily: Fonts.semiBold, fontSize: 16 },
  draft: { gap: 12, backgroundColor: colors.surfaceElevated, borderRadius: radius.button, padding: 12 },
  timing: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  chip: { minHeight: 44, paddingHorizontal: 14, borderRadius: 999, borderWidth: 1, borderColor: colors.border, justifyContent: 'center' },
  chipOn: { backgroundColor: colors.accentSoft, borderColor: colors.accent },
  chipText: { color: colors.text, fontFamily: Fonts.medium, fontSize: 13 },
  err: { color: colors.danger, fontFamily: Fonts.medium, fontSize: 13 },
  row2: { flexDirection: 'row', gap: 8, justifyContent: 'flex-end' },
  iconRow: { flexDirection: 'row', gap: 14, alignItems: 'flex-start' },
  iconPreview: { width: 64, height: 64, borderRadius: 16, backgroundColor: 'rgba(5,11,34,0.55)', borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  iconImg: { width: 64, height: 64 },
  iconBusy: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(5,11,34,0.55)' },
  iconText: { flex: 1, gap: 6 },
  iconBtns: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
});
