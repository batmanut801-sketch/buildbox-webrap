import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, FlatList, Modal, Platform, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, Card, Empty, ErrorBanner, Field, Loading, ScreenTitle } from '@/components/ui';
import { colors, Fonts, toneFor } from '@/constants/theme';
import { parseRules } from '@/lib/adblock';
import { AUTO_REFRESH_MS, fetchFilterList } from '@/lib/filter-fetch';
import { saveFilterListFile } from '@/lib/filter-files';
import { pickFile } from '@/lib/files';
import { log, logPath, logsEnabled, readLog, setLogsEnabled, shareLog } from '@/lib/logger';
import { validateUrl } from '@/lib/profile';
import { useStorageStatus } from '@/store/storage';
import { retryLoading, useAppStore } from '@/store/useAppStore';
import type { FilterList } from '@/store/types';

const fmt = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'never';

export default function FiltersScreen() {
  const insets = useSafeAreaInsets();
  const lists = useAppStore((s) => s.filterLists);
  const addFilterList = useAppStore((s) => s.addFilterList);
  const applyFetch = useAppStore((s) => s.applyFetch);
  const toggle = useAppStore((s) => s.toggleFilterList);
  const remove = useAppStore((s) => s.removeFilterList);
  const phase = useStorageStatus((s) => s.phase);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [url, setUrl] = useState('https://');
  const [formError, setFormError] = useState<{ name?: string; url?: string; form?: string }>({});
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const [logText, setLogText] = useState('');
  const [logsOn, setLogsOn] = useState(logsEnabled());
  const autoDone = useRef(false);

  const refresh = useCallback(
    async (l: FilterList, manual: boolean) => {
      setBusy((b) => ({ ...b, [l.id]: true }));
      try {
        const out = await fetchFilterList(l, manual);
        if (out.kind === 'tooSoon') {
          if (manual) setNotice(`${l.name} was just checked. Try again in ${out.waitSeconds}s.`);
        } else {
          applyFetch(l.id, out);
          if (manual && out.kind === 'unchanged') setNotice(`${l.name} has not changed since the last refresh.`);
          if (manual && out.kind === 'updated') setNotice(out.rules.length ? null : `${l.name} answered with no rules (empty or comments only). Kept as an empty list.`);
        }
      } finally {
        setBusy((b) => ({ ...b, [l.id]: false }));
      }
    },
    [applyFetch],
  );

  useEffect(() => {
    if (phase !== 'ready' || autoDone.current) return;
    autoDone.current = true;
    for (const l of useAppStore.getState().filterLists) {
      if (l.url && (!l.checkedAt || Date.now() - new Date(l.checkedAt).getTime() > AUTO_REFRESH_MS)) void refresh(l, false);
    }
  }, [phase, refresh]);

  const submit = useCallback(async () => {
    const errs: typeof formError = {};
    if (!name.trim()) errs.name = 'Enter a name.';
    const ue = validateUrl(url);
    if (ue) errs.url = ue;
    if (errs.name || errs.url) return setFormError(errs);
    setFormError({});
    setSubmitting(true);
    try {
      const out = await fetchFilterList({ name: name.trim(), url: url.trim(), etag: null, lastModified: null, checkedAt: null }, true);
      if (out.kind === 'error') return setFormError({ form: out.message });
      if (out.kind !== 'updated') return setFormError({ form: 'The list could not be read.' });
      addFilterList({ name: name.trim(), url: url.trim(), rules: out.rules });
      if (!out.rules.length) setNotice(`${name.trim()} answered with no rules (empty or comments only). Kept as an empty list.`);
      setAdding(false);
      setName('');
      setUrl('https://');
    } catch (e) {
      console.error('Add filter list failed', e);
      setFormError({ form: 'The list could not be added.' });
    } finally {
      setSubmitting(false);
    }
  }, [name, url, addFilterList]);

  const importRules = useCallback(async () => {
    try {
      const f = await pickFile(['text/plain', 'text/*']);
      if (!f) return;
      const rules = parseRules(f.text);
      const listName = f.name.replace(/\.txt$/i, '');
      saveFilterListFile(listName, f.text);
      addFilterList({ name: listName, url: null, rules });
      setNotice(rules.length ? `Imported ${rules.length} rules from ${f.name}.` : `${f.name} has no rules (empty or comments only).`);
    } catch (e) {
      console.error('Import list failed', e);
      setNotice(e instanceof Error ? e.message : 'Import failed.');
    }
  }, [addFilterList]);

  const loadLog = useCallback(async () => {
    try {
      setLogText(await readLog());
    } catch (e) {
      setLogText(`Could not read the log: ${e instanceof Error ? e.message : String(e)}`);
    }
  }, []);

  const onOpenLog = useCallback(() => {
    setLogOpen(true);
    void loadLog();
  }, [loadLog]);

  const onToggleLogs = useCallback(async (on: boolean) => {
    setLogsOn(on);
    await setLogsEnabled(on);
    setNotice(on ? 'Logs are on. WebRap writes webrap-log.txt in the app folder.' : 'Logs are off. WebRap does not write a log file.');
  }, []);

  const onShareLog = useCallback(async () => {
    try {
      await shareLog();
    } catch (e) {
      log('log', 'share failed', e);
      setNotice(e instanceof Error ? e.message : 'The log file could not be shared.');
    }
  }, []);

  const confirmDelete = useCallback(
    (l: FilterList) => {
      if (Platform.OS === 'web') return remove(l.id);
      Alert.alert('Delete filter list', `Remove "${l.name}"?`, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: () => remove(l.id) },
      ]);
    },
    [remove],
  );

  if (phase === 'loading') return <Loading />;

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      <ScreenTitle
        title="Filter Lists"
        right={
          <>
            <Button testID="import-list" label="Import Rules" variant="secondary" onPress={importRules} />
            <Button testID="add-list" label="+ Filter List" onPress={() => setAdding((a) => !a)} />
          </>
        }
      />
      {phase === 'error' ? <View style={styles.pad}><ErrorBanner message="Saved lists could not be loaded." onRetry={retryLoading} /></View> : null}
      <FlatList
        data={lists}
        keyExtractor={(l) => l.id}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={[styles.list, { paddingBottom: 110 }]}
        ListHeaderComponent={
          <View style={{ gap: 12 }}>
            {adding ? (
              <Card>
                <Field testID="list-name" label="List Name" value={name} onChangeText={setName} placeholder="EasyList" error={formError.name} />
                <Field testID="list-url" label="HTTPS URL" value={url} onChangeText={setUrl} autoCapitalize="none" autoCorrect={false} keyboardType="url" placeholder="https://easylist.to/easylist/easylist.txt" error={formError.url} />
                {formError.form ? <ErrorBanner message={formError.form} /> : null}
                <View style={styles.row}>
                  <Button label="Cancel" variant="secondary" onPress={() => { setAdding(false); setFormError({}); }} />
                  <Button testID="list-submit" label="Subscribe" loading={submitting} onPress={submit} />
                </View>
              </Card>
            ) : null}
            {notice ? <Text style={styles.notice} testID="filters-notice">{notice}</Text> : null}
            <View style={styles.row}>
              <Button testID="view-log" label="View Log" variant="secondary" icon="document-text-outline" onPress={onOpenLog} />
              <Button testID="share-log" label="Share Log" variant="secondary" onPress={onShareLog} />
            </View>
            <View style={styles.row}>
              <Text style={styles.meta}>Save log file</Text>
              <Switch testID="log-toggle" value={logsOn} onValueChange={(v) => void onToggleLogs(v)} trackColor={{ true: colors.accent, false: colors.border }} />
            </View>
          </View>
        }
        ListEmptyComponent={<Empty title="No filter lists" body="Subscribe to a public list URL such as EasyList, or import a rules file." />}
        renderItem={({ item: l }) => (
          <Card style={styles.card} tone={toneFor(l.name)}>
            <View style={styles.head}>
              <Text style={styles.name} numberOfLines={1}>{l.name}</Text>
              <Switch testID={`toggle-${l.name}`} value={l.enabled} onValueChange={() => toggle(l.id)} trackColor={{ true: colors.accent, false: colors.border }} />
            </View>
            <Text style={styles.meta} numberOfLines={1}>{l.url ?? 'Imported from a file'}</Text>
            <Text style={styles.meta}>{l.url ? 'Last refreshed' : 'Imported'}: {fmt(l.updatedAt)}</Text>
            <Text style={styles.meta} testID={`count-${l.name}`}>{l.rules.length.toLocaleString()} rules</Text>
            {l.lastError ? <Text style={styles.err}>{l.lastError} Showing the last rules received.</Text> : null}
            <View style={styles.row}>
              {l.url ? (
                <Button testID={`refresh-${l.name}`} label="Refresh" icon="refresh" loading={busy[l.id]} onPress={() => refresh(l, true)} style={styles.refresh} />
              ) : null}
              <Button testID={`delete-${l.name}`} label="Delete" variant="danger" icon="trash-outline" onPress={() => confirmDelete(l)} />
            </View>
          </Card>
        )}
      />
      <Modal visible={logOpen} animationType="slide" onRequestClose={() => setLogOpen(false)}>
        <View style={[styles.logWrap, { paddingTop: insets.top + 12 }]}>
          <Text style={styles.logTitle}>WebRap Log</Text>
          <Text style={styles.logPath} numberOfLines={2}>{logPath() ?? 'No log file path'}</Text>
          <View style={styles.row}>
            <Text style={styles.meta}>Save log file</Text>
            <Switch testID="log-toggle-modal" value={logsOn} onValueChange={(v) => { void onToggleLogs(v); setTimeout(() => void loadLog(), 300); }} trackColor={{ true: colors.accent, false: colors.border }} />
          </View>
          <ScrollView style={styles.logScroll} contentContainerStyle={styles.logContent}>
            <Text style={styles.logText} selectable testID="log-text">{logText || 'Loading...'}</Text>
          </ScrollView>
          <View style={styles.row}>
            <Button label="Refresh" variant="secondary" onPress={() => void loadLog()} />
            <Button label="Share" variant="secondary" onPress={onShareLog} />
            <Button label="Close" onPress={() => setLogOpen(false)} />
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  pad: { paddingHorizontal: 16 },
  list: { padding: 16, gap: 12 },
  card: { gap: 6 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  name: { color: colors.text, fontFamily: Fonts.bold, fontSize: 18, flexShrink: 1 },
  meta: { color: colors.textSecondary, fontFamily: Fonts.regular, fontSize: 14 },
  err: { color: colors.danger, fontFamily: Fonts.medium, fontSize: 13 },
  notice: { color: colors.textSecondary, fontFamily: Fonts.medium, fontSize: 13 },
  row: { flexDirection: 'row', gap: 12, marginTop: 6, alignItems: 'center' },
  refresh: { flex: 1, backgroundColor: 'rgba(255,255,255,0.16)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.22)' },
  logWrap: { flex: 1, backgroundColor: colors.background, paddingHorizontal: 16, paddingBottom: 24, gap: 8 },
  logTitle: { color: colors.text, fontFamily: Fonts.bold, fontSize: 22 },
  logPath: { color: colors.textSecondary, fontFamily: Fonts.regular, fontSize: 11 },
  logScroll: { flex: 1, backgroundColor: colors.surface, borderRadius: 12 },
  logContent: { padding: 12 },
  logText: { color: colors.text, fontFamily: Fonts.regular, fontSize: 11, lineHeight: 16 },
});
