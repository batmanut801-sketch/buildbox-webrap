import { bundleFiles } from '@/lib/bundle';
import { parseProfile, parseSelectors, slug, type ParseResult } from '@/lib/profile';
import { getGithubKey } from '@/lib/githubKey';
import type { BuildRun, GithubLink, Profile, ProfileScript, ScriptTiming } from '@/store/types';

export const MIN_REFRESH_MS = 20000;

export interface GithubFailure {
  message: string;
  rateLimited: boolean;
  retryAfter: number;
}

export class GithubError extends Error {
  rateLimited: boolean;
  retryAfter: number;
  constructor(f: GithubFailure) {
    super(f.message);
    this.rateLimited = f.rateLimited;
    this.retryAfter = f.retryAfter;
  }
}

const API = 'https://api.github.com';
const WORKFLOW = 'build-ipa.yml';
const NO_KEY = 'Enter your GitHub personal access token in Export & Build before using GitHub.';

interface Res { status: number; ok: boolean; text: string; data: any; etag: string | null }

function fail(message: string, extra: Partial<GithubFailure> = {}): never {
  throw new GithubError({ message, rateLimited: false, retryAfter: 0, ...extra });
}

function failFrom(res: Res, headers: (k: string) => string | null): never {
  const bodyText = res.text;
  if (res.status === 429 || (res.status === 403 && (headers('x-ratelimit-remaining') === '0' || headers('retry-after') || /rate limit|abuse|secondary/i.test(bodyText)))) {
    let wait = Number(headers('retry-after'));
    if (!wait) {
      const reset = Number(headers('x-ratelimit-reset'));
      wait = reset ? Math.max(1, reset - Math.floor(Date.now() / 1000)) : 60;
    }
    return fail('GitHub is limiting requests right now.', { rateLimited: true, retryAfter: Math.min(wait, 3600) });
  }
  if (res.status === 401) return fail('GitHub turned down the access key. Check the key entered in Export & Build.');
  if (res.status === 404) return fail('GitHub could not find that repository, branch or file. Check the owner, name and branch.');
  if (res.status === 403) return fail('The GitHub key is not allowed to do this. It needs repository and workflow access.');
  if (res.status === 422) {
    const detail = Array.isArray(res.data?.errors) ? res.data.errors.map((e: any) => (typeof e === 'string' ? e : e?.message ?? e?.code)).filter(Boolean).join('; ') : '';
    return fail(`GitHub rejected the request (422): ${[res.data?.message, detail].filter(Boolean).join(' - ') || 'invalid data'}`);
  }
  const msg = typeof res.data?.message === 'string' ? ` ${res.data.message}` : '';
  return fail(`GitHub answered an error (${res.status}).${msg}`);
}

type Gh = (path: string, init?: RequestInit, extra?: Record<string, string>) => Promise<Res & { fail: () => never }>;

async function makeGh(): Promise<Gh> {
  const token = await getGithubKey();
  if (!token) return fail(NO_KEY);
  return async (path, init = {}, extra = {}) => {
    let response: Response;
    try {
      response = await fetch(`${API}${path}`, {
        ...init,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          ...(init.body ? { 'Content-Type': 'application/json' } : {}),
          ...extra,
        },
      });
    } catch (e) {
      console.warn('GitHub call failed', e);
      return fail('GitHub could not be reached. Check your connection and try again.');
    }
    const text = await response.text();
    let data: any = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    const res: Res = { status: response.status, ok: response.ok, text, data, etag: response.headers.get('etag') };
    return { ...res, fail: () => failFrom(res, (k) => response.headers.get(k)) };
  };
}

const toB64 = (s: string) => btoa(unescape(encodeURIComponent(s)));
const fromB64 = (b: string) => decodeURIComponent(escape(atob(b.replace(/\n/g, ''))));
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const T = (l: GithubLink) => ({ owner: l.owner.trim(), repo: l.repo.trim(), branch: l.branch.trim() || 'main' });
type Target = ReturnType<typeof T>;

function checkTarget(l: GithubLink): Target {
  const err = validateLink(l);
  if (err) return fail(err);
  return T(l);
}

export const repoKey = (l: GithubLink) => `${l.owner}/${l.repo}@${l.branch}`.toLowerCase();

export function validateLink(l: GithubLink): string | null {
  if (!/^[A-Za-z0-9-]{1,39}$/.test(l.owner.trim())) return 'Enter the GitHub owner (user or organization name).';
  if (!/^[A-Za-z0-9_.-]{1,100}$/.test(l.repo.trim())) return 'Enter a repository name using letters, numbers, dots, dashes or underscores.';
  if (!/^[A-Za-z0-9_./-]{1,100}$/.test(l.branch.trim())) return 'Enter a branch name, such as main.';
  return null;
}

export function suggestRepo(name: string): string {
  return `${slug(name)}-wrapper`.slice(0, 80);
}

export interface PushInput {
  appName: string;
  bundleId: string;
  url: string;
  rules: string[];
  userscripts: ProfileScript[];
  removedElements?: string[];
  blockRedirects?: boolean;
  icon?: string | null;
}

const scriptFileName = (s: ProfileScript, i: number) => `${String(i + 1).padStart(2, '0')}-${slug(s.name)}.js`;

export function scriptToFile(s: ProfileScript): string {
  return `// ==UserScript==\n// @name ${s.name.replace(/\n/g, ' ')}\n// @run-at ${s.timing}\n// @enabled ${s.enabled}\n// ==/UserScript==\n${s.code}`;
}

export function scriptFromFile(file: string, text: string): ProfileScript {
  const head = /\/\/ ==UserScript==([\s\S]*?)\/\/ ==\/UserScript==\n?/.exec(text);
  const meta = (k: string) => new RegExp(`^// @${k}\\s+(.+)$`, 'm').exec(head?.[1] ?? '')?.[1]?.trim();
  const timing: ScriptTiming = meta('run-at') === 'document-start' ? 'document-start' : 'document-end';
  return {
    name: meta('name') ?? file.replace(/\.js$/, ''),
    code: head ? text.slice(head[0].length) : text,
    timing,
    enabled: meta('enabled') !== 'false',
  };
}

export function repoFiles(input: PushInput): { path: string; content: string; encoding?: 'base64' }[] {
  const files = bundleFiles(input);
  const out: { path: string; content: string; encoding?: 'base64' }[] = Object.entries(files).map(([path, content]) =>
    path.endsWith('.png') && input.icon ? { path, content, encoding: 'base64' as const } : { path, content },
  );
  out.push({ path: 'rules.txt', content: `${input.rules.join('\n')}\n` });
  for (const [i, s] of input.userscripts.entries()) out.push({ path: `scripts/${scriptFileName(s, i)}`, content: scriptToFile(s) });
  return out;
}

export async function pushWrapper(link: GithubLink, input: PushInput, isPrivate: boolean): Promise<{ created: boolean; owner: string; htmlUrl: string; url: string; commit: string }> {
  const t0 = checkTarget(link);
  const t = { ...t0 };
  const files = repoFiles(input);
  const message = `Update ${input.appName} from WebRap`.slice(0, 200);
  const gh = await makeGh();
  let repoRes = await gh(`/repos/${t.owner}/${t.repo}`);
  let created = false;
  if (repoRes.status === 404) {
    const me = await gh('/user');
    if (!me.ok) return me.fail();
    const login = String(me.data?.login ?? '');
    if (!login) return fail('GitHub did not say which account the key belongs to.');
    let path = '/user/repos';
    if (login.toLowerCase() !== t.owner.toLowerCase()) {
      const org = await gh(`/orgs/${t.owner}`);
      if (org.ok) path = `/orgs/${t.owner}/repos`;
      else if (org.status === 404) {
        // Owner is neither the key's user nor an organization: use the key's own account.
        t.owner = login;
        const own = await gh(`/repos/${login}/${t.repo}`);
        if (own.ok) repoRes = own;
      } else return org.fail();
    } else t.owner = login;
    if (!repoRes.ok) {
      const mk = await gh(path, { method: 'POST', body: JSON.stringify({ name: t.repo, private: isPrivate, auto_init: true, description: 'Generated by WebRap' }) });
      if (mk.status === 422) {
        const again = await gh(`/repos/${t.owner}/${t.repo}`);
        if (again.ok) repoRes = again;
        else return mk.fail();
      } else if (!mk.ok) {
        if (mk.status === 403 || mk.status === 404) return fail('GitHub would not create the repository. The key needs permission to create repositories (the repo scope, or Administration: write for a fine-grained key).');
        return mk.fail();
      }
      if (mk.ok) {
        created = true;
        repoRes = mk;
      }
    }
  } else if (!repoRes.ok) {
    return repoRes.fail();
  }
  const base = `/repos/${t.owner}/${t.repo}`;
  const branch = t.branch;
  let ref = await gh(`${base}/git/ref/heads/${branch}`);
  for (let i = 0; created && ref.status === 404 && i < 3; i++) {
    await sleep(1000);
    ref = await gh(`${base}/git/ref/heads/${branch}`);
  }
  let parent: string | null = null;
  if (ref.ok) parent = ref.data.object.sha;
  else if (ref.status === 404) {
    const def = repoRes.data?.default_branch ?? 'main';
    const dref = await gh(`${base}/git/ref/heads/${def}`);
    if (dref.ok) parent = dref.data.object.sha;
    else if (dref.status !== 404 && dref.status !== 409) return dref.fail();
  } else if (ref.status !== 409) return ref.fail();

  if (!parent) {
    const first = files[0];
    const put = await gh(`${base}/contents/${first.path}`, { method: 'PUT', body: JSON.stringify({ message, content: toB64(first.content), branch }) });
    if (!put.ok) return put.fail();
    parent = put.data.commit.sha as string;
  }
  const entries: { path: string; mode: string; type: string; sha: string }[] = [];
  for (const f of files) {
    const blob = await gh(`${base}/git/blobs`, { method: 'POST', body: JSON.stringify({ content: f.encoding === 'base64' ? f.content : toB64(f.content), encoding: 'base64' }) });
    if (!blob.ok) return blob.fail();
    entries.push({ path: f.path, mode: '100644', type: 'blob', sha: blob.data.sha });
  }
  let refExists = ref.ok;
  let commitSha = '';
  for (let attempt = 0; ; attempt++) {
    const parentCommit = await gh(`${base}/git/commits/${parent}`);
    if (!parentCommit.ok) return parentCommit.fail();
    const tree = await gh(`${base}/git/trees`, { method: 'POST', body: JSON.stringify({ base_tree: parentCommit.data.tree.sha, tree: entries }) });
    if (!tree.ok) return tree.status === 404 || tree.status === 403 ? fail('GitHub would not accept the project files, including the build workflow. The key needs the workflow scope (classic key) or Workflows: write (fine-grained key).') : tree.fail();
    const commit = await gh(`${base}/git/commits`, { method: 'POST', body: JSON.stringify({ message, tree: tree.data.sha, parents: [parent] }) });
    if (!commit.ok) return commit.fail();
    commitSha = commit.data.sha as string;
    const upd = refExists
      ? await gh(`${base}/git/refs/heads/${branch}`, { method: 'PATCH', body: JSON.stringify({ sha: commitSha }) })
      : await gh(`${base}/git/refs`, { method: 'POST', body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: commitSha }) });
    if (upd.ok) break;
    if (upd.status !== 422 || attempt >= 3) return upd.fail();
    // The branch moved (or appeared) since it was read: take its latest head and build on it again.
    await sleep(500);
    const latest = await gh(`${base}/git/ref/heads/${branch}`);
    if (latest.ok) {
      parent = latest.data.object.sha as string;
      refExists = true;
    } else if (latest.status !== 404) return latest.fail();
  }
  return {
    created,
    owner: t.owner,
    commit: commitSha,
    url: `https://github.com/${t.owner}/${t.repo}/tree/${branch}`,
    htmlUrl: repoRes.data?.html_url ?? `https://github.com/${t.owner}/${t.repo}`,
  };
}

export function profileFromRepo(r: { manifest: string; rules: string | null; zap?: string | null; scripts: { path: string; text: string }[] }): ParseResult {
  const base = parseProfile(r.manifest);
  if (!base.ok) return base;
  const profile: Profile = { ...base.profile };
  if (r.rules !== null) {
    const lines = r.rules.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
    profile.rules = lines;
  }
  if (r.zap !== undefined && r.zap !== null) profile.removedElements = parseSelectors(r.zap);
  if (r.scripts.length) {
    profile.userscripts = [...r.scripts].sort((a, b) => a.path.localeCompare(b.path)).map((f) => scriptFromFile(f.path, f.text));
  }
  return { ok: true, profile };
}

export async function pullWrapper(link: GithubLink): Promise<ParseResult> {
  const t = checkTarget(link);
  const gh = await makeGh();
  const base = `/repos/${t.owner}/${t.repo}/contents`;
  const q = `?ref=${encodeURIComponent(t.branch)}`;
  const file = async (path: string): Promise<string | null> => {
    const r = await gh(`${base}/${path}${q}`);
    if (r.status === 404) return null;
    if (!r.ok) return r.fail();
    if (Array.isArray(r.data) || typeof r.data?.content !== 'string') return null;
    return fromB64(r.data.content);
  };
  const manifest = await file('webrap-manifest.json');
  if (manifest === null) return fail('This repository has no webrap-manifest.json. Push a wrapper to it first.');
  const rules = await file('rules.txt');
  const zap = await file('zap-elements.txt');
  const dir = await gh(`${base}/scripts${q}`);
  const scripts: { path: string; text: string }[] = [];
  if (dir.ok && Array.isArray(dir.data)) {
    const names = (dir.data as { name: string; type: string }[]).filter((x) => x.type === 'file' && x.name.endsWith('.js')).slice(0, 50);
    for (const f of names) {
      const text = await file(`scripts/${f.name}`);
      if (text !== null) scripts.push({ path: f.name, text });
    }
  } else if (!dir.ok && dir.status !== 404) return dir.fail();
  return profileFromRepo({ manifest, rules, zap, scripts });
}

export async function dispatchBuild(link: GithubLink): Promise<void> {
  const t = checkTarget(link);
  const gh = await makeGh();
  const d = await gh(`/repos/${t.owner}/${t.repo}/actions/workflows/${WORKFLOW}/dispatches`, { method: 'POST', body: JSON.stringify({ ref: t.branch }) });
  if (d.status === 204) return;
  if (d.status === 404) return fail('The build workflow was not found. Push the wrapper to this repository first.');
  if (d.status === 422) return fail('GitHub could not start the build on that branch. Push the wrapper to it first.');
  return d.fail();
}

export async function fetchRuns(link: GithubLink, etag: string | null) {
  const t = checkTarget(link);
  const gh = await makeGh();
  const r = await gh(`/repos/${t.owner}/${t.repo}/actions/workflows/${WORKFLOW}/runs?per_page=10&branch=${encodeURIComponent(t.branch)}`, {}, etag ? { 'If-None-Match': etag } : {});
  if (r.status === 304) return { notModified: true, runs: [] as BuildRun[], etag };
  if (!r.ok) {
    if (r.status === 404) return fail('No build workflow was found in this repository. Push the wrapper first.');
    return r.fail();
  }
  const list = (r.data?.workflow_runs ?? []) as Record<string, any>[];
  const runs: BuildRun[] = [];
  for (const w of list) {
    let artifacts: { id: number; name: string; expired: boolean; sizeBytes: number }[] = [];
    if (w.status === 'completed' && w.conclusion === 'success') {
      const a = await gh(`/repos/${t.owner}/${t.repo}/actions/runs/${w.id}/artifacts`);
      if (a.ok) artifacts = (a.data?.artifacts ?? []).map((x: any) => ({ id: x.id, name: x.name, expired: !!x.expired, sizeBytes: x.size_in_bytes }));
      else if (a.status === 429 || a.status === 403) return a.fail();
    }
    runs.push({ id: w.id, number: w.run_number, status: w.status, conclusion: w.conclusion, event: w.event, createdAt: w.created_at, updatedAt: w.updated_at, htmlUrl: w.html_url, sha: String(w.head_sha ?? '').slice(0, 7), artifacts } as BuildRun);
  }
  return { notModified: false, runs, etag: r.etag ?? etag };
}

export function describeRun(r: Pick<BuildRun, 'status' | 'conclusion'>): { label: string; tone: 'blue' | 'green' | 'gray' | 'red' } {
  if (r.status === 'completed') {
    if (r.conclusion === 'success') return { label: 'Succeeded', tone: 'green' };
    if (r.conclusion === 'cancelled') return { label: 'Cancelled', tone: 'gray' };
    return { label: 'Failed', tone: 'red' };
  }
  if (r.status === 'in_progress') return { label: 'In progress', tone: 'blue' };
  return { label: 'Queued', tone: 'gray' };
}
