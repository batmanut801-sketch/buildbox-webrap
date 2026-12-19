import { File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';
import { normalizeList } from '@/lib/adblock';
import { log } from '@/lib/logger';

/** Turns a list name into a safe .txt file name in the app's Documents folder. */
export function listFileName(name: string): string {
  const base = name
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
  const safe = base || 'filter-list';
  return safe.endsWith('.txt') ? safe : `${safe}.txt`;
}

function listFile(name: string): File | null {
  if (Platform.OS === 'web') return null;
  try {
    return new File(Paths.document, listFileName(name));
  } catch {
    return null;
  }
}

/** Saves the raw list text as a .txt file in the app folder. Returns its path. */
export function saveFilterListFile(name: string, text: string): string | null {
  const f = listFile(name);
  if (!f) return null;
  try {
    if (!f.exists) f.create({ intermediates: true });
    f.write(text);
    log('filter', 'saved list file', f.uri, `chars=${text.length}`);
    return f.uri;
  } catch (e) {
    log('filter', 'save list file failed', e);
    return null;
  }
}

/** Reads a saved list .txt file from the app folder, or null if it is not there. */
export async function readFilterListFile(name: string): Promise<string | null> {
  const f = listFile(name);
  if (!f) return null;
  try {
    if (!f.exists) return null;
    return await f.text();
  } catch (e) {
    log('filter', 'read list file failed', e);
    return null;
  }
}

/**
 * Reads a list .txt file from the app folder and returns its rules, or null if
 * the file is not there. The file is the saved copy of the list; WebRap loads
 * its rules from it on start.
 */
export async function readFilterListRules(name: string): Promise<string[] | null> {
  const text = await readFilterListFile(name);
  if (text === null) return null;
  return normalizeList(text);
}

export function filterListFilePath(name: string): string | null {
  const f = listFile(name);
  return f ? f.uri : null;
}
