import AsyncStorage from '@react-native-async-storage/async-storage';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';

/** Name of the log file in the app's Documents folder (visible in the Files app). */
export const LOG_FILE_NAME = 'webrap-log.txt';
/** Name of the example file in the app's Documents folder. It makes the folder show in the Files app. */
export const EXAMPLE_FILE_NAME = 'example.txt';
const LOG_SETTING_KEY = 'webrap.logsEnabled';
const EXAMPLE_TEXT = [
  'WebRap example file',
  '',
  'WebRap made this file so the WebRap folder shows in the Files app.',
  'WebRap saves your filter lists here as .txt files, such as easylist.txt.',
  'You can delete this file if you want.',
  '',
].join('\n');
const MAX_BYTES = 400000;
const MAX_MEMORY_LINES = 600;
let installed = false;
let logsOn = true;
const memory: string[] = [];
let fileError: string | null = null;

function logFile(): File | null {
  if (Platform.OS === 'web') return null;
  try {
    return new File(Paths.document, LOG_FILE_NAME);
  } catch {
    return null;
  }
}

function exampleFile(): File | null {
  if (Platform.OS === 'web') return null;
  try {
    return new File(Paths.document, EXAMPLE_FILE_NAME);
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

function remember(line: string): void {
  memory.push(line);
  if (memory.length > MAX_MEMORY_LINES) memory.splice(0, memory.length - MAX_MEMORY_LINES);
}

function appendLine(line: string): void {
  if (!logsOn) return;
  remember(line);
  const f = logFile();
  if (!f) {
    fileError = 'log file is not available';
    return;
  }
  try {
    if (!f.exists) f.create({ intermediates: true });
    else if (f.size > MAX_BYTES) f.write(`--- log trimmed ${new Date().toISOString()} ---\n`);
    f.write(`${line}\n`, { append: true });
    fileError = null;
  } catch (e) {
    fileError = e instanceof Error ? e.message : String(e);
  }
}

/** Writes one line to the console, memory and the log file. Never throws. */
export function log(tag: string, ...parts: unknown[]): void {
  const line = `[${new Date().toISOString()}] [${tag}] ${parts.map(fmt).join(' ')}`;
  try {
    console.log(line);
  } catch {}
  appendLine(line);
}

/** True when the user has logs on. */
export function logsEnabled(): boolean {
  return logsOn;
}

/** Reads the saved log on/off setting. Call at app start. */
export async function loadLogSetting(): Promise<void> {
  try {
    const v = await AsyncStorage.getItem(LOG_SETTING_KEY);
    logsOn = v !== 'off';
  } catch {}
}

/** Turns file logging on or off and saves the setting. */
export async function setLogsEnabled(on: boolean): Promise<void> {
  logsOn = on;
  try {
    await AsyncStorage.setItem(LOG_SETTING_KEY, on ? 'on' : 'off');
  } catch {}
  if (on) {
    ensureLogFile();
    log('log', 'logs enabled');
  }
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
  ensureExampleFile();
}

/** Loads the log setting, makes the example file, and writes the start line when logs are on. */
export async function startLogging(): Promise<string | null> {
  await loadLogSetting();
  ensureExampleFile();
  if (!logsOn) return null;
  const path = ensureLogFile();
  log('app', 'started', `platform=${Platform.OS}`, `version=${String(Platform.Version)}`, `log=${path ?? 'none'}`);
  return path;
}

/** Creates the example file if it is missing, so the app folder shows in the Files app. Never throws. */
export function ensureExampleFile(): string | null {
  const f = exampleFile();
  if (!f) return null;
  try {
    if (!f.exists) f.create({ intermediates: true });
    if (f.size === 0) f.write(EXAMPLE_TEXT);
    return f.uri;
  } catch {
    return null;
  }
}

/** Creates the log file if it is missing. Returns its path, or null when logs are off or not available. */
export function ensureLogFile(): string | null {
  if (!logsOn) return null;
  const f = logFile();
  if (!f) {
    fileError = 'log file is not available';
    return null;
  }
  try {
    if (!f.exists) f.create({ intermediates: true });
    if (f.size === 0) {
      f.write(`[${new Date().toISOString()}] [app] WebRap files folder is ready\n`);
    }
    fileError = null;
    return f.uri;
  } catch (e) {
    fileError = e instanceof Error ? e.message : String(e);
    return null;
  }
}

/** Path of the log file, or null when not available (web). */
export function logPath(): string | null {
  const f = logFile();
  return f ? f.uri : null;
}

/** Reads the log text for the in-app log screen. Falls back to memory. */
export async function readLog(): Promise<string> {
  if (!logsOn) return 'Logs are off. Turn on Save log file to start logging.';
  const parts: string[] = [];
  const f = logFile();
  if (f) {
    try {
      if (f.exists) parts.push(await f.text());
    } catch (e) {
      parts.push(`(could not read log file: ${e instanceof Error ? e.message : String(e)})`);
    }
  }
  if (fileError) parts.push(`(log file write error: ${fileError})`);
  if (!parts.length || !parts[0].trim()) parts.push(memory.join('\n'));
  if (!memory.length && !parts.length) parts.push('No log lines yet.');
  return parts.join('\n').trim();
}

/** Opens the system share sheet for the log file. */
export async function shareLog(): Promise<void> {
  if (!logsOn) throw new Error('Logs are off. Turn on Save log file first.');
  ensureLogFile();
  const f = logFile();
  if (!f) throw new Error('The log file is not available here.');
  if (!f.exists) {
    f.create({ intermediates: true });
    f.write(memory.length ? `${memory.join('\n')}\n` : `[${new Date().toISOString()}] empty log\n`);
  }
  if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available on this device.');
  log('log', 'shared');
  await Sharing.shareAsync(f.uri, { mimeType: 'text/plain', dialogTitle: LOG_FILE_NAME });
}

export function clearLog(): void {
  memory.length = 0;
  const f = logFile();
  if (!f) return;
  try {
    if (f.exists) f.write(`[${new Date().toISOString()}] log cleared\n`);
  } catch {}
}
