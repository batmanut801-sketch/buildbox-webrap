import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, Card, Empty, ErrorBanner, Field, ScreenTitle } from '@/components/ui';
import { colors, Fonts, radius } from '@/constants/theme';
import { describeRun, dispatchBuild, fetchRuns, GithubError, MIN_REFRESH_MS, pullWrapper, pushWrapper, repoKey, suggestRepo, validateLink } from '@/lib/github';
import { slug } from '@/lib/profile';
import type { BuildRun, GithubLink } from '@/store/types';
import { parseSelectors } from '@/lib/profile';
import { rulesForWrapper, scriptsForWrapper, useAppStore } from '@/store/useAppStore';

const toneColor = { green: colors.success, red: colors.danger, blue: colors.accent, gray: colors.textSecondary } as const;

function ago(iso: string | null, now: number): string {
  if (!iso) return 'never';
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString();
}

export default function GithubScreen() {
  const insets = useSafeAreaInsets();
  const wrappers = useAppStore((s) => s.wrappers);
  const lists = useAppStore((s) => s.filterLists);
  const allScripts = useAppStore((s) => s.userscripts);
  const builds = useAppStore((s) => s.builds);
  const setGithubLink = useAppStore((s) => s.setGithubLink);
  const applyPull = useAppStore((s) => s.applyPull);
  const mergeBuilds = useAppStore((s) => s.mergeBuilds);
  const touchBuilds = useAppStore((s) => s.touchBuilds);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [owner, setOwner] = useState('');
  const [repo, setRepo] = useState('');
  const [branch, setBranch] = useState('main');
  const [isPrivate, setIsPrivate] = useState(true);
  const [busy, setBusy] = useState<'push' | 'pull' | 'build' | 'refresh' | null>(null);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const seq = useRef(0);

  const wrapper = useMemo(() => wrappers.find((w) => w.id === selectedId) ?? wrappers[0], [wrappers, selectedId]);
  const wid = wrapper?.id;
  const wname = wrapper?.name;
  const link = wrapper?.github ?? null;
  const key = link ? repoKey(link) : '';
  const rec = wid && builds[wid]?.repoKey === key ? builds[wid] : undefined;

  const linkOwner = link?.owner;
  const linkRepo = link?.repo;
  const linkBranch = link?.branch;
  useEffect(() => {
    if (!wid) return;
    setOwner(linkOwner ?? '');
    setRepo(linkRepo ?? (wname ? suggestRepo(wname) : ''));
    setBranch(linkBranch ?? 'main');
    setMessage(null);
    setFormError(null);
    setRefreshError(null);
    seq.current += 1;
  }, [wid, wname, linkOwner, linkRepo, linkBranch]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(t);
  }, []);

  const currentLink = useCallback((): GithubLink | null => {
    const l = { owner: owner.trim(), repo: repo.trim(), branch: branch.trim() || 'main' };
    const err = validateLink(l);
    setFormError(err);
    return err ? null : l;
  }, [owner, repo, branch]);

  const saveLink = useCallback(() => {
    if (!wid) return;
    const l = currentLink();
    if (!l) return;
    setGithubLink(wid, l);
    setMessage({ text: `Linked to ${l.owner}/${l.repo} on ${l.branch}.`, ok: true });
  }, [wid, currentLink, setGithubLink]);

  const unlink = useCallback(() => {
    if (!wid) return;
    setGithubLink(wid, null);
    setMessage({ text: 'Repository unlinked.', ok: true });
  }, [wid, setGithubLink]);

  const fail = useCallback((e: unknown, id: string, k: string) => {
    const err = e instanceof GithubError ? e : null;
    if (err?.rateLimited) touchBuilds(id, k, { waitUntil: Date.now() + Math.max(err.retryAfter, 1) * 1000 });
    return err?.rateLimited
      ? `GitHub is limiting requests. Try again in ${Math.max(1, Math.ceil(err.retryAfter / 60))} min.`
      : e instanceof Error ? e.message : 'GitHub answered an error.';
  }, [touchBuilds]);

  const refresh = useCallback(async (manual: boolean) => {
    if (!wid || !link) return;
    const k = repoKey(link);
    const cur = useAppStore.getState().builds[wid];
    const same = cur?.repoKey === k ? cur : undefined;
    const t = Date.now();
    if (same && same.waitUntil > t) {
      if (manual) setRefreshError(`GitHub asked to wait. Try again in ${Math.ceil((same.waitUntil - t) / 1000)} s.`);
      return;
    }
    if (same?.fetchedAt && t - new Date(same.fetchedAt).getTime() < MIN_REFRESH_MS) return;
    const my = ++seq.current;
    setBusy('refresh');
    try {
      const r = await fetchRuns(link, same?.etag ?? null);
      if (my !== seq.current) return;
      if (r.notModified) touchBuilds(wid, k, { fetchedAt: new Date().toISOString() });
      else mergeBuilds(wid, k, r.runs, r.etag);
      setRefreshError(null);
    } catch (e) {
      console.warn('Builds refresh failed', e);
      if (my === seq.current) setRefreshError(fail(e, wid, k));
    } finally {
      if (my === seq.current) setBusy(null);
    }
  }, [wid, link, fail, mergeBuilds, touchBuilds]);

  useFocusEffect(
    useCallback(() => {
      void refresh(false);
    }, [refresh]),
  );

  const active = rec?.runs.some((r) => r.status !== 'completed') ?? false;
  useFocusEffect(
    useCallback(() => {
      if (!active) return undefined;
      const t = setInterval(() => void refresh(false), 30000);
      return () => clearInterval(t);
    }, [active, refresh]),
  );

  const gather = useCallback(() => {
    if (!wrapper) return null;
    return {
      appName: wrapper.name,
      bundleId: `com.webrap.${slug(wrapper.name)}`,
      url: wrapper.url,
      rules: rulesForWrapper(wrapper, lists),
      removedElements: parseSelectors(wrapper.removedElements ?? ''),
      blockRedirects: wrapper.blockRedirects === true,
      icon: wrapper.icon ?? null,
      userscripts: scriptsForWrapper(wrapper, allScripts).map((s) => ({ name: s.name, code: s.code, timing: s.timing, enabled: s.enabled })),
    };
  }, [wrapper, lists, allScripts]);

  const doPush = useCallback(async () => {
    const input = gather();
    const l = currentLink();
    if (!wid || !input || !l) return;
    setBusy('push');
    setMessage(null);
    try {
      const r = await pushWrapper(l, input, isPrivate);
      const linked = { ...l, owner: r.owner };
      setGithubLink(wid, linked);
      setOwner(r.owner);
      const moved = r.owner.toLowerCase() !== l.owner.toLowerCase() ? ` ${l.owner} is not your account or an organization, so it was created under ${r.owner}.` : '';
      setMessage({ text: `${r.created ? `Created ${r.owner}/${l.repo} and pushed the project.` : `Pushed the project to ${r.owner}/${l.repo}.`}${moved}`, ok: true });
    } catch (e) {
      console.warn('Push failed', e);
      setMessage({ text: fail(e, wid, repoKey(l)), ok: false });
    } finally {
      setBusy(null);
    }
  }, [gather, currentLink, wid, isPrivate, setGithubLink, fail]);

  const doPull = useCallback(async () => {
    if (!wid || !link) return;
    setBusy('pull');
    setMessage(null);
    try {
      const r = await pullWrapper(link);
      if (!r.ok) {
        setMessage({ text: r.error, ok: false });
        return;
      }
      applyPull(wid, r.profile);
      setMessage({ text: `Pulled ${r.profile.rules.length} rules and ${r.profile.userscripts.length} scripts from GitHub.`, ok: true });
    } catch (e) {
      console.warn('Pull failed', e);
      setMessage({ text: fail(e, wid, repoKey(link)), ok: false });
    } finally {
      setBusy(null);
    }
  }, [wid, link, applyPull, fail]);

  const doBuild = useCallback(async () => {
    if (!wid || !link) return;
    setBusy('build');
    setMessage(null);
    try {
      await dispatchBuild(link);
      setMessage({ text: 'Build started on GitHub. It will appear below once queued.', ok: true });
      setBusy(null);
      touchBuilds(wid, repoKey(link), { fetchedAt: null });
      setTimeout(() => void refresh(false), 4000);
    } catch (e) {
      console.warn('Build dispatch failed', e);
      setMessage({ text: fail(e, wid, repoKey(link)), ok: false });
    } finally {
      setBusy((b) => (b === 'build' ? null : b));
    }
  }, [wid, link, refresh, fail, touchBuilds]);

  const open = useCallback((url: string) => {
    Linking.openURL(url).catch((e) => {
      console.warn('Could not open link', e);
      setMessage({ text: 'The link could not be opened.', ok: false });
    });
  }, []);

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      <ScreenTitle title="GitHub" />
      {!wrapper ? (
        <Empty title="No wrappers yet" body="Add a wrapper first, then push it to GitHub to build its IPA there." />
      ) : (
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Card style={styles.card}>
            <Text style={styles.section}>Wrapper</Text>
            <Pressable testID="gh-select-wrapper" style={styles.select} onPress={() => setPickerOpen((o) => !o)} accessibilityRole="button">
              <Ionicons name="globe-outline" size={22} color={colors.text} />
              <Text style={styles.selectText} numberOfLines={1}>{wrapper.name}</Text>
              <Ionicons name={pickerOpen ? 'chevron-up' : 'chevron-down'} size={20} color={colors.textSecondary} />
            </Pressable>
            {pickerOpen
              ? wrappers.map((w) => (
                  <Pressable key={w.id} testID={`gh-pick-${w.name}`} style={styles.option} onPress={() => { setSelectedId(w.id); setPickerOpen(false); }} accessibilityRole="button">
                    <Text style={[styles.selectText, w.id === wrapper.id && { color: colors.accent }]}>{w.name}</Text>
                  </Pressable>
                ))
              : null}
          </Card>

          <Card style={styles.card}>
            <Text style={styles.section}>Repository</Text>
            <Field testID="gh-owner" label="Owner" value={owner} onChangeText={setOwner} autoCapitalize="none" autoCorrect={false} placeholder="your-github-name" />
            <Field testID="gh-repo" label="Repository name" value={repo} onChangeText={setRepo} autoCapitalize="none" autoCorrect={false} />
            <Field testID="gh-branch" label="Branch" value={branch} onChangeText={setBranch} autoCapitalize="none" autoCorrect={false} />
            <View style={styles.toggle}>
              <Text style={styles.toggleText}>Private repository when created</Text>
              <Switch testID="gh-private" value={isPrivate} onValueChange={setIsPrivate} trackColor={{ true: colors.accent, false: colors.border }} />
            </View>
            {formError ? <Text testID="gh-form-error" style={styles.err} accessibilityRole="alert">{formError}</Text> : null}
            <View style={styles.row}>
              <Button testID="gh-save-link" label={link ? 'Update Link' : 'Link Repository'} variant="secondary" icon="link-outline" onPress={saveLink} style={styles.flex} />
              {link ? <Button testID="gh-unlink" label="Unlink" variant="outline" onPress={unlink} /> : null}
            </View>
            {link ? <Text testID="gh-linked" style={styles.muted}>Linked: {link.owner}/{link.repo} · {link.branch}</Text> : <Text style={styles.muted}>Not linked to a repository.</Text>}
          </Card>

          <Card style={styles.card}>
            <Text style={styles.section}>Sync & Build</Text>
            <Button testID="gh-push" label={link ? 'Push to GitHub' : 'Create Repository & Push'} icon="cloud-upload-outline" loading={busy === 'push'} disabled={busy !== null} onPress={doPush} />
            <Button testID="gh-pull" label="Pull from GitHub" variant="secondary" icon="cloud-download-outline" loading={busy === 'pull'} disabled={busy !== null || !link} onPress={doPull} />
            <Button testID="gh-build" label="Build IPA" variant="secondary" icon="hammer-outline" loading={busy === 'build'} disabled={busy !== null || !link} onPress={doBuild} />
            {message ? <Text testID="gh-message" style={[styles.msg, { color: message.ok ? colors.success : colors.danger }]} accessibilityRole="alert">{message.text}</Text> : null}
          </Card>

          <Card style={styles.card}>
            <View style={styles.row}>
              <Text style={[styles.section, styles.flex]}>GitHub Builds</Text>
              <Button testID="gh-refresh" label="Refresh" variant="outline" compact icon="refresh" loading={busy === 'refresh'} disabled={!link || busy === 'refresh'} onPress={() => void refresh(true)} />
            </View>
            {!link ? (
              <Text style={styles.muted}>Link a repository to see its builds.</Text>
            ) : (
              <>
                <Text testID="gh-updated" style={styles.muted}>Last updated: {ago(rec?.fetchedAt ?? null, now)}</Text>
                {refreshError ? <ErrorBanner message={refreshError} onRetry={() => void refresh(true)} /> : null}
                {busy === 'refresh' && !rec ? <Text style={styles.muted}>Loading builds…</Text> : null}
                {rec && rec.runs.length === 0 && !refreshError ? <Text style={styles.muted}>No builds yet. Tap Build IPA to start one.</Text> : null}
                {rec?.runs.map((r) => <RunRow key={r.id} run={r} onOpen={open} />)}
              </>
            )}
          </Card>
        </ScrollView>
      )}
    </View>
  );
}

function RunRow({ run, onOpen }: { run: BuildRun; onOpen: (u: string) => void }) {
  const d = describeRun(run);
  const ipa = run.artifacts.find((a) => !a.expired);
  return (
    <View testID={`run-${run.number}`} style={styles.run}>
      <View style={styles.row}>
        <Text style={[styles.runTitle, styles.flex]}>Build #{run.number} · {run.sha}</Text>
        <Text style={[styles.status, { color: toneColor[d.tone] }]}>{d.label}</Text>
      </View>
      <Text style={styles.muted}>{new Date(run.createdAt).toLocaleString()}</Text>
      <View style={styles.row}>
        <Button label="View Run" variant="outline" compact icon="open-outline" onPress={() => onOpen(run.htmlUrl)} style={styles.flex} />
        {ipa ? <Button label="IPA Artifact" variant="secondary" compact icon="cube-outline" onPress={() => onOpen(run.htmlUrl)} style={styles.flex} /> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  content: { padding: 16, gap: 12, paddingBottom: 32 },
  card: { gap: 10, padding: 14 },
  section: { color: colors.text, fontFamily: Fonts.semiBold, fontSize: 17 },
  muted: { color: colors.textSecondary, fontFamily: Fonts.regular, fontSize: 13 },
  select: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48, paddingHorizontal: 12, borderRadius: radius.button, backgroundColor: colors.surfaceElevated },
  selectText: { flex: 1, color: colors.text, fontFamily: Fonts.medium, fontSize: 16 },
  option: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 12 },
  toggle: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, minHeight: 44 },
  toggleText: { flex: 1, color: colors.text, fontFamily: Fonts.medium, fontSize: 15 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  flex: { flex: 1 },
  err: { color: colors.danger, fontFamily: Fonts.medium, fontSize: 13 },
  msg: { fontFamily: Fonts.medium, fontSize: 14 },
  run: { gap: 6, paddingTop: 10, borderTopWidth: 1, borderTopColor: colors.border },
  runTitle: { color: colors.text, fontFamily: Fonts.semiBold, fontSize: 15 },
  status: { fontFamily: Fonts.bold, fontSize: 13 },
});
