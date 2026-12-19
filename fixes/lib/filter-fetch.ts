import { normalizeList } from '@/lib/adblock';
import { saveFilterListFile } from '@/lib/filter-files';
import { log } from '@/lib/logger';
import type { FilterList } from '@/store/types';

/** Lists are fetched at most this often unless the person asks for a refresh. */
export const AUTO_REFRESH_MS = 6 * 60 * 60 * 1000;
/** Even a manual refresh waits this long after the last request to the same list. */
export const MIN_MANUAL_MS = 60 * 1000;
/** A list download that takes longer than this is stopped and reported as an error. */
export const FETCH_TIMEOUT_MS = 25000;

export type FetchOutcome =
  | { kind: 'updated'; rules: string[]; etag: string | null; lastModified: string | null; at: string }
  | { kind: 'unchanged'; at: string }
  | { kind: 'tooSoon'; waitSeconds: number }
  | { kind: 'error'; message: string; at: string };

class FetchError extends Error {
  kind: 'timeout' | 'status' | 'network';
  constructor(kind: 'timeout' | 'status' | 'network', message: string) {
    super(message);
    this.name = 'FetchError';
    this.kind = kind;
  }
}

/** Downloads a URL to text with XMLHttpRequest, which uses the phone's own network code. */
function downloadText(url: string, timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const xhr = new XMLHttpRequest();
    xhr.open('GET', url, true);
    xhr.timeout = timeoutMs;
    xhr.onload = () => {
      const ms = Date.now() - started;
      log('fetch', 'response', `status=${xhr.status}`, `chars=${xhr.responseText ? xhr.responseText.length : 0}`, `ms=${ms}`);
      if (xhr.status >= 200 && xhr.status < 300) resolve(xhr.responseText ?? '');
      else reject(new FetchError('status', `status ${xhr.status}`));
    };
    xhr.onerror = () => {
      log('fetch', 'network error', `status=${xhr.status}`, `ms=${Date.now() - started}`);
      reject(new FetchError('network', 'network error'));
    };
    xhr.ontimeout = () => {
      log('fetch', 'timeout', `ms=${Date.now() - started}`);
      reject(new FetchError('timeout', 'timeout'));
    };
    xhr.onabort = () => {
      log('fetch', 'aborted', `ms=${Date.now() - started}`);
      reject(new FetchError('timeout', 'aborted'));
    };
    log('fetch', 'start', url, `timeoutMs=${timeoutMs}`);
    try {
      xhr.send();
    } catch (e) {
      log('fetch', 'send failed', e);
      reject(new FetchError('network', e instanceof Error ? e.message : String(e)));
    }
  });
}

export async function fetchFilterList(
  list: Pick<FilterList, 'name' | 'url' | 'etag' | 'lastModified' | 'checkedAt'>,
  manual: boolean,
  now = Date.now(),
): Promise<FetchOutcome> {
  const at = new Date(now).toISOString();
  if (!list.url) return { kind: 'error', message: 'This list has no address to refresh.', at };
  if (list.checkedAt) {
    const age = now - new Date(list.checkedAt).getTime();
    const min = manual ? MIN_MANUAL_MS : AUTO_REFRESH_MS;
    if (age < min) return { kind: 'tooSoon', waitSeconds: Math.ceil((min - age) / 1000) };
  }
  try {
    const text = await downloadText(list.url, FETCH_TIMEOUT_MS);
    saveFilterListFile(list.name || 'filter-list', text);
    const rules = normalizeList(text);
    log('fetch', 'done', `rules=${rules.length}`, `chars=${text.length}`);
    return { kind: 'updated', rules, etag: null, lastModified: null, at };
  } catch (e) {
    console.error('Filter list fetch failed', e);
    if (e instanceof FetchError) {
      if (e.kind === 'timeout') return { kind: 'error', message: 'The list did not load in time. Check the connection and try again.', at };
      if (e.kind === 'status') {
        const m = /(\d{3})/.exec(e.message);
        return { kind: 'error', message: `The list server answered ${m ? m[1] : 'an error'}.`, at };
      }
      return { kind: 'error', message: 'Could not reach the list. Check the connection and try again. (network error)', at };
    }
    const raw = e instanceof Error ? e.message : String(e);
    return { kind: 'error', message: `Could not reach the list. Check the connection and try again. (${raw.slice(0, 120)})`, at };
  }
}
