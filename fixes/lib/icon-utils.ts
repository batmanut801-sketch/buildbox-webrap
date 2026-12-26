/** Pure helpers for icon links and base64. No native modules, so tests can load this file. */

export interface IconLinkLists {
  apple: string[];
  icons: string[];
}

function attr(tag: string, name: string): string | null {
  const m = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
  return m ? (m[1] ?? m[2] ?? m[3] ?? '').trim() : null;
}

function sizeScore(sizes: string | null): number {
  if (!sizes) return 0;
  let best = 0;
  for (const part of sizes.toLowerCase().split(/\s+/)) {
    const m = /^(\d+)x(\d+)$/.exec(part);
    if (m) best = Math.max(best, Number(m[1]) * Number(m[2]));
    else if (part === 'any') best = Math.max(best, 1);
  }
  return best;
}

function isSvg(url: string, type: string | null): boolean {
  return (type ?? '').toLowerCase().includes('svg') || /\.svg(\?|$)/i.test(url);
}

function resolveUrl(href: string, base: string): string | null {
  try {
    return new URL(href, base).toString();
  } catch {
    return null;
  }
}

/**
 * Finds icon links in page HTML like a browser does for a bookmark.
 * Apple touch icons come first (largest size first), then standard icon links (largest first).
 */
export function iconLinksFromHtml(html: string, baseUrl: string): IconLinkLists {
  const apple: { url: string; score: number; order: number }[] = [];
  const icons: { url: string; score: number; order: number }[] = [];
  const re = /<link\b[^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const tag = m[0];
    const rel = (attr(tag, 'rel') ?? '').toLowerCase().split(/\s+/).filter(Boolean);
    if (!rel.length) continue;
    const href = attr(tag, 'href');
    if (!href || /^(data|javascript):/i.test(href)) continue;
    const resolved = resolveUrl(href, baseUrl);
    if (!resolved || !/^https?:/i.test(resolved)) continue;
    const type = attr(tag, 'type');
    if (isSvg(resolved, type)) continue;
    const entry = { url: resolved, score: sizeScore(attr(tag, 'sizes')), order: m.index };
    if (rel.includes('apple-touch-icon') || rel.includes('apple-touch-icon-precomposed')) apple.push(entry);
    else if (rel.includes('icon')) icons.push(entry);
  }
  const sorted = (list: typeof apple) =>
    list.sort((a, b) => b.score - a.score || a.order - b.order).map((x) => x.url);
  return { apple: sorted(apple), icons: sorted(icons) };
}

/** Returns the base64 part of an icon data URL (or the value itself if it has no prefix). */
export function iconBase64(icon: string | null | undefined): string | null {
  if (!icon) return null;
  const m = /^data:image\/[a-zA-Z0-9.+-]+;base64,(.+)$/s.exec(icon);
  return (m ? m[1] : icon).replace(/\s/g, '') || null;
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64.replace(/\s/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    const part = bytes.subarray(i, i + chunk);
    let s = '';
    for (let j = 0; j < part.length; j++) s += String.fromCharCode(part[j]);
    binary += s;
  }
  return btoa(binary);
}
