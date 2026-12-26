import * as Crypto from 'expo-crypto';
import { persist } from 'zustand/middleware';
import { createWithEqualityFn } from 'zustand/traditional';
import { parseRules } from '@/lib/adblock';
import type { FetchOutcome } from '@/lib/filter-fetch';
import { readFilterListRules, saveFilterListFile } from '@/lib/filter-files';
import { fetchSiteIcon } from '@/lib/icon';
import { log } from '@/lib/logger';
import { startFreshForEachAccount } from './account';
import { appStorage, trackLoading, useStorageStatus } from './storage';
import type { BuildRecord, BuildRun, FilterList, GithubLink, Preferences, Profile, Userscript, Wrapper } from './types';

export interface WrapperInput {
  name: string;
  url: string;
  customRules: string;
  filterListIds: string[];
  userscriptIds: string[];
  removedElements?: string;
  blockRedirects?: boolean;
  icon?: string | null;
}

export interface AppStore {
  preferences: Preferences;
  wrappers: Wrapper[];
  filterLists: FilterList[];
  userscripts: Userscript[];
  addWrapper: (input: WrapperInput) => string;
  updateWrapper: (id: string, input: WrapperInput) => void;
  /** Fetches the site's icon and saves it on the wrapper. Never throws; returns null on failure. */
  refreshWrapperIcon: (id: string) => Promise<string | null>;
  removeWrapper: (id: string) => void;
  addFilterList: (list: { name: string; url: string | null; rules: string[] }) => string;
  applyFetch: (id: string, outcome: FetchOutcome) => void;
  toggleFilterList: (id: string) => void;
  removeFilterList: (id: string) => void;
  saveUserscript: (script: Omit<Userscript, 'id'> & { id?: string }) => string;
  toggleUserscript: (id: string) => void;
  removeUserscript: (id: string) => void;
  importProfile: (profile: Profile, replaceId?: string) => string;
  setGithubLink: (id: string, link: GithubLink | null) => void;
  applyPull: (id: string, profile: Profile) => void;
  builds: Record<string, BuildRecord>;
  mergeBuilds: (id: string, repoKey: string, runs: BuildRun[], etag: string | null) => void;
  touchBuilds: (id: string, repoKey: string, patch: Partial<BuildRecord>) => void;
  loadExamples: () => void;
  removeExamples: () => void;
}

const uid = () => Crypto.randomUUID();

export const useAppStore = createWithEqualityFn<AppStore>()(
  persist(
    (set, get) => ({
      preferences: {},
      wrappers: [],
      builds: {},
      filterLists: [],
      userscripts: [],
      addWrapper: (input) => {
        const id = uid();
        set((s) => ({
          wrappers: [{ ...input, id, isExample: false, createdAt: new Date().toISOString() }, ...s.wrappers],
        }));
        if (input.icon === undefined) void get().refreshWrapperIcon(id);
        return id;
      },
      updateWrapper: (id, input) =>
        set((s) => ({ wrappers: s.wrappers.map((w) => (w.id === id ? { ...w, ...input } : w)) })),
      refreshWrapperIcon: async (id) => {
        const w = get().wrappers.find((x) => x.id === id);
        if (!w) return null;
        try {
          const icon = await fetchSiteIcon(w.url);
          set((s) => ({ wrappers: s.wrappers.map((x) => (x.id === id ? { ...x, icon } : x)) }));
          return icon;
        } catch (e) {
          log('icon', 'auto fetch failed', w.url, e);
          return null;
        }
      },
      removeWrapper: (id) =>
        set((s) => {
          const { [id]: _gone, ...builds } = s.builds;
          return { wrappers: s.wrappers.filter((w) => w.id !== id), builds };
        }),
      addFilterList: ({ name, url, rules }) => {
        const id = uid();
        const now = new Date().toISOString();
        const list: FilterList = {
          id, name, url, rules, enabled: true, updatedAt: now, checkedAt: url ? now : null,
          etag: null, lastModified: null, lastError: null,
        };
        // Keep the rules in the list's .txt file in the app folder.
        saveFilterListFile(name, rules.join('\n'));
        set((s) => ({ filterLists: [list, ...s.filterLists] }));
        return id;
      },
      applyFetch: (id, outcome) =>
        set((s) => ({
          filterLists: s.filterLists.map((l) => {
            if (l.id !== id) return l;
            if (outcome.kind === 'updated')
              return { ...l, rules: outcome.rules, etag: outcome.etag, lastModified: outcome.lastModified, updatedAt: outcome.at, checkedAt: outcome.at, lastError: null };
            if (outcome.kind === 'unchanged') return { ...l, checkedAt: outcome.at, lastError: null };
            if (outcome.kind === 'error') return { ...l, checkedAt: outcome.at, lastError: outcome.message };
            return l;
          }),
        })),
      toggleFilterList: (id) =>
        set((s) => ({ filterLists: s.filterLists.map((l) => (l.id === id ? { ...l, enabled: !l.enabled } : l)) })),
      removeFilterList: (id) =>
        set((s) => ({
          filterLists: s.filterLists.filter((l) => l.id !== id),
          wrappers: s.wrappers.map((w) => ({ ...w, filterListIds: w.filterListIds.filter((x) => x !== id) })),
        })),
      saveUserscript: (script) => {
        const id = script.id ?? uid();
        const next: Userscript = { ...script, id };
        set((s) => ({
          userscripts: s.userscripts.some((u) => u.id === id)
            ? s.userscripts.map((u) => (u.id === id ? next : u))
            : [...s.userscripts, next],
        }));
        return id;
      },
      toggleUserscript: (id) =>
        set((s) => ({ userscripts: s.userscripts.map((u) => (u.id === id ? { ...u, enabled: !u.enabled } : u)) })),
      removeUserscript: (id) =>
        set((s) => ({
          userscripts: s.userscripts.filter((u) => u.id !== id),
          wrappers: s.wrappers.map((w) => ({ ...w, userscriptIds: w.userscriptIds.filter((x) => x !== id) })),
        })),
      importProfile: (profile, replaceId) => {
        const scriptIds: string[] = [];
        const created: Userscript[] = profile.userscripts.map((p) => {
          const id = uid();
          scriptIds.push(id);
          return { id, name: p.name, code: p.code, timing: p.timing, enabled: p.enabled };
        });
        const input: WrapperInput = {
          name: profile.name, url: profile.url, customRules: profile.rules.join('\n'),
          filterListIds: [], userscriptIds: scriptIds,
          removedElements: profile.removedElements.join('\n'), blockRedirects: profile.blockRedirects,
        };
        set((s) => ({ userscripts: [...s.userscripts, ...created] }));
        const existing = replaceId ? get().wrappers.find((w) => w.id === replaceId) : undefined;
        if (existing) {
          const urlChanged = existing.url !== profile.url;
          set((s) => ({
            wrappers: s.wrappers.map((w) => (w.id === existing.id ? { ...w, ...input, filterListIds: w.filterListIds, icon: urlChanged ? undefined : w.icon } : w)),
          }));
          if (urlChanged || existing.icon === undefined) void get().refreshWrapperIcon(existing.id);
          return existing.id;
        }
        return get().addWrapper(input);
      },
      setGithubLink: (id, link) =>
        set((s) => ({ wrappers: s.wrappers.map((w) => (w.id === id ? { ...w, github: link } : w)) })),
      applyPull: (id, profile) => {
        const w = get().wrappers.find((x) => x.id === id);
        if (!w) return;
        const created: Userscript[] = profile.userscripts.map((p) => ({ id: uid(), name: p.name, code: p.code, timing: p.timing, enabled: p.enabled }));
        const old = new Set(w.userscriptIds);
        const urlChanged = w.url !== profile.url;
        set((s) => ({
          userscripts: [...s.userscripts.filter((u) => !old.has(u.id)), ...created],
          wrappers: s.wrappers.map((x) =>
            x.id === id ? { ...x, name: profile.name, url: profile.url, customRules: profile.rules.join('\n'), userscriptIds: created.map((c) => c.id), removedElements: profile.removedElements.join('\n'), blockRedirects: profile.blockRedirects, icon: urlChanged ? undefined : x.icon } : x,
          ),
        }));
        if (urlChanged || w.icon === undefined) void get().refreshWrapperIcon(id);
      },
      mergeBuilds: (id, repoKey, runs, etag) =>
        set((s) => {
          const prev = s.builds[id]?.repoKey === repoKey ? s.builds[id] : undefined;
          const byId = new Map<number, BuildRun>((prev?.runs ?? []).map((r) => [r.id, r]));
          for (const r of runs) byId.set(r.id, r);
          const merged = [...byId.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 30);
          return { builds: { ...s.builds, [id]: { runs: merged, etag, fetchedAt: new Date().toISOString(), waitUntil: prev?.waitUntil ?? 0, repoKey } } };
        }),
      touchBuilds: (id, repoKey, patch) =>
        set((s) => {
          const prev = s.builds[id]?.repoKey === repoKey ? s.builds[id] : { runs: [], etag: null, fetchedAt: null, waitUntil: 0, repoKey };
          return { builds: { ...s.builds, [id]: { ...prev, ...patch } } };
        }),
      loadExamples: () => {
        const have = new Set(get().wrappers.map((w) => w.url));
        const examples = [
          { name: 'Hacker News', url: 'https://news.ycombinator.com', rules: '||doubleclick.net^\n||googlesyndication.com^' },
          { name: 'MDN Docs', url: 'https://developer.mozilla.org', rules: '||google-analytics.com^\n##.ad-banner' },
        ].filter((e) => !have.has(e.url));
        const created = examples.map((e) => ({
          id: uid(), name: e.name, url: e.url, customRules: e.rules, filterListIds: [], userscriptIds: [],
          isExample: true, createdAt: new Date().toISOString(),
        }));
        set((s) => ({ wrappers: [...created, ...s.wrappers] }));
        for (const w of created) void get().refreshWrapperIcon(w.id);
      },
      removeExamples: () => set((s) => ({ wrappers: s.wrappers.filter((w) => !w.isExample) })),
    }),
    {
      name: 'app-storage',
      storage: appStorage(),
      onRehydrateStorage: trackLoading,
      // The rules live in the list .txt files. Saved data keeps only the list details.
      partialize: (state) => ({
        ...state,
        filterLists: state.filterLists.map((l) => ({ ...l, rules: [] })),
      }) as AppStore,
    }
  )
);

startFreshForEachAccount(useAppStore);

/** Waits until the saved data has been read (or failed to load). */
function whenStorageReady(): Promise<void> {
  if (useStorageStatus.getState().phase !== 'loading') return Promise.resolve();
  return new Promise((resolve) => {
    const unsub = useStorageStatus.subscribe((s) => {
      if (s.phase !== 'loading') {
        unsub();
        resolve();
      }
    });
  });
}

/**
 * Loads each filter list's rules from its .txt file in the app folder.
 * If a list has no file yet, its rules are written to one.
 */
export async function loadFilterListsFromFiles(): Promise<void> {
  await whenStorageReady();
  if (useStorageStatus.getState().phase !== 'ready') return;
  const lists = useAppStore.getState().filterLists;
  if (!lists.length) return;
  const next: FilterList[] = [];
  let changed = false;
  for (const l of lists) {
    const fromFile = await readFilterListRules(l.name);
    if (fromFile) {
      next.push({ ...l, rules: fromFile });
      changed = true;
      log('filter', 'loaded list from file', l.name, `rules=${fromFile.length}`);
    } else if (l.rules.length) {
      saveFilterListFile(l.name, l.rules.join('\n'));
      next.push(l);
      log('filter', 'saved list to file', l.name, `rules=${l.rules.length}`);
    } else {
      next.push(l);
    }
  }
  if (changed) useAppStore.setState({ filterLists: next });
  log('filter', 'list files loaded', `lists=${lists.length}`);
}

export const retryLoading = () => {
  if (useStorageStatus.getState().phase === 'error') void useAppStore.persist.rehydrate();
};
export const retrySaving = () => useAppStore.setState({});

/** All rule lines applying to a wrapper: its own rules plus enabled attached lists. */
export function rulesForWrapper(w: Wrapper, lists: FilterList[]): string[] {
  const out = parseRules(w.customRules);
  for (const l of lists) {
    if (!l.enabled || !w.filterListIds.includes(l.id)) continue;
    // A plain loop, not push(...rules): a big list has more rules than the JS engine
    // allows as function arguments, and the spread would crash the app.
    for (const r of l.rules) out.push(r);
  }
  return out;
}

export function scriptsForWrapper(w: Wrapper, scripts: Userscript[]): Userscript[] {
  return scripts.filter((s) => w.userscriptIds.includes(s.id));
}
