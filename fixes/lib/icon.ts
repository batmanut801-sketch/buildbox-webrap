import { File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { Platform } from 'react-native';
import { bytesToBase64, iconLinksFromHtml } from '@/lib/icon-utils';
import { log } from '@/lib/logger';

/** App icon files from iOS need 1024x1024 pixels. */
export const ICON_SIZE = 1024;
const REQUEST_TIMEOUT_MS = 8000;
const MAX_ICON_BYTES = 5 * 1024 * 1024;
const MAX_HTML_CHARS = 400000;
const MAX_LINK_TRIES = 6;

function originOf(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.origin : null;
  } catch {
    return null;
  }
}

async function fetchWithTimeout(url: string, timeoutMs: number): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, {
      signal: ctrl.signal,
      redirect: 'follow',
      headers: {
        Accept: '*/*',
        'User-Agent':
          'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchHtml(url: string): Promise<{ html: string; base: string } | null> {
  try {
    const res = await fetchWithTimeout(url, REQUEST_TIMEOUT_MS);
    if (!res.ok) return null;
    const type = res.headers.get('content-type') ?? '';
    if (type && !/html|xml|text/i.test(type)) return null;
    const html = (await res.text()).slice(0, MAX_HTML_CHARS);
    return { html, base: res.url || url };
  } catch (e) {
    log('icon', 'page fetch failed', url, e);
    return null;
  }
}

async function downloadBytes(url: string): Promise<Uint8Array | null> {
  try {
    const res = await fetchWithTimeout(url, REQUEST_TIMEOUT_MS);
    if (!res.ok) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (!bytes.length || bytes.length > MAX_ICON_BYTES) return null;
    return bytes;
  } catch (e) {
    log('icon', 'download failed', url, e);
    return null;
  }
}

function extFromBytes(b: Uint8Array): string {
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png';
  if (b[0] === 0xff && b[1] === 0xd8) return 'jpg';
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'gif';
  if (b[0] === 0x00 && b[1] === 0x00 && b[2] === 0x01 && b[3] === 0x00) return 'ico';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46) return 'webp';
  return 'img';
}

/** Resizes any local image to a 1024x1024 PNG data URL. Throws a readable error on failure. */
export async function makeIconFromImage(uri: string): Promise<string> {
  try {
    const ref = await ImageManipulator.manipulate(uri).resize({ width: ICON_SIZE, height: ICON_SIZE }).renderAsync();
    const result = await ref.saveAsync({ format: SaveFormat.PNG, base64: true, compress: 1 });
    if (!result.base64) throw new Error('No image data');
    return `data:image/png;base64,${result.base64}`;
  } catch (e) {
    log('icon', 'image convert failed', e);
    throw new Error('That image could not be used.');
  }
}

async function iconFromBytes(bytes: Uint8Array): Promise<string | null> {
  let tmp: File | null = null;
  try {
    if (Platform.OS === 'web') {
      return await makeIconFromImage(`data:image/png;base64,${bytesToBase64(bytes)}`);
    }
    tmp = new File(Paths.cache, `webrap-icon-src-${Date.now()}-${Math.random().toString(36).slice(2)}.${extFromBytes(bytes)}`);
    if (!tmp.exists) tmp.create({ intermediates: true });
    tmp.write(bytes);
    return await makeIconFromImage(tmp.uri);
  } catch (e) {
    log('icon', 'convert failed', e);
    return null;
  } finally {
    try {
      if (tmp?.exists) tmp.delete();
    } catch {}
  }
}

/**
 * Finds and downloads a site icon like a browser bookmark:
 * apple-touch-icon links (largest size), standard icon links, /favicon.ico,
 * then Google and DuckDuckGo favicon services. Returns a 1024x1024 PNG data URL.
 */
export async function fetchSiteIcon(pageUrl: string): Promise<string> {
  const page = pageUrl.trim();
  if (!originOf(page)) throw new Error('Enter a valid HTTPS address first.');
  const tried = new Set<string>();
  const tryUrl = async (url: string): Promise<string | null> => {
    if (tried.has(url)) return null;
    tried.add(url);
    const bytes = await downloadBytes(url);
    return bytes ? iconFromBytes(bytes) : null;
  };

  let host = '';
  let origin = originOf(page) ?? '';
  const pageData = await fetchHtml(page);
  if (pageData) {
    try {
      const u = new URL(pageData.base);
      origin = u.origin;
      host = u.hostname;
    } catch {}
    const links = iconLinksFromHtml(pageData.html, pageData.base);
    for (const url of [...links.apple, ...links.icons].slice(0, MAX_LINK_TRIES)) {
      const got = await tryUrl(url);
      if (got) return got;
    }
  }
  if (!host) {
    try {
      const u = new URL(page);
      origin = u.origin;
      host = u.hostname;
    } catch {}
  }

  const fallbacks = [
    `${origin}/favicon.ico`,
    `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=180`,
    `https://icons.duckduckgo.com/ip3/${encodeURIComponent(host)}.ico`,
  ];
  for (const url of fallbacks) {
    const got = await tryUrl(url);
    if (got) return got;
  }
  throw new Error('Could not fetch an icon for this site.');
}
