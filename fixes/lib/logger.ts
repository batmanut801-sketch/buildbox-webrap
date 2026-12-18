import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';

/** Name of the log file in the app's Documents folder (visible in the Files app). */
export const LOG_FILE_NAME = 'webrap-log.txt';
const MAX_BYTES = 400000;
let installed = false;

function logFile(): File | null {
  if (Platform.OS === 'web') return null;
  try {
    return new File(Paths.document, LOG_FILE_NAME);
  } catch {
    return null;
  }
}

function fmt(v: unknown): string {
  if (v instanceof Error) return `${v.name}: ${v.message}`;
  if (typeof v === 'string') return v;
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

function appendLine(line: string): void {
  const f = logFile();
  if (!f) return;
  try {
    if (!f.exists) f.create({ intermediates: true });
    else if (f.size > MAX_BYTES) f.write(`--- log trimmed ${new Date().toISOString()} ---\n`);
    f.write(`${line}\n`, { append: true });
  } catch {}
}

/** Writes one line to the console and to the log file. Never throws. */
export function log(tag: string, ...parts: unknown[]): void {
  const line = `[${new Date().toISOString()}] [${tag}] ${parts.map(fmt).join(' ')}`;
  try {
    console.log(line);
  } catch {}
  appendLine(line);
}

/** Logs uncaught errors and console errors into the log file. Call once at app start. */
export function installLogger(): void {
  if (installed) return;
  installed = true;
  for (const level of ['error', 'warn'] as const) {
    const orig = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      try {
        orig(...args);
      } catch {}
      const line = `[${new Date().toISOString()}] [${level}] ${args.map(fmt).join(' ')}`;
      appendLine(line);
    };
  }
  log('app', 'started', `platform=${Platform.OS}`, `version=${String(Platform.Version)}`);
}

/** Path of the log file, or null when not available (web). */
export function logPath(): string | null {
  const f = logFile();
  return f ? f.uri : null;
}

/** Opens the system share sheet for the log file. */
export async function shareLog(): Promise<void> {
  const f = logFile();
  if (!f) throw new Error('The log file is not available here.');
  if (!f.exists) {
    f.create({ intermediates: true });
    f.write(`[${new Date().toISOString()}] empty log\n`);
  }
  if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available on this device.');
  log('log', 'shared');
  await Sharing.shareAsync(f.uri, { mimeType: 'text/plain', dialogTitle: LOG_FILE_NAME });
}

export function clearLog(): void {
  const f = logFile();
  if (!f) return;
  try {
    if (f.exists) f.write(`[${new Date().toISOString()}] log cleared\n`);
  } catch {}
}
