import * as DocumentPicker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';

export interface PickedFile {
  name: string;
  uri: string;
  text: string;
  bytes: Uint8Array;
}

/** Opens the system picker; null when cancelled. Throws a readable Error on failure. */
export async function pickFile(types: string[]): Promise<PickedFile | null> {
  const res = await DocumentPicker.getDocumentAsync({ type: types.length ? types : '*/*', copyToCacheDirectory: true });
  if (res.canceled || !res.assets?.[0]) return null;
  const asset = res.assets[0];
  try {
    let bytes: Uint8Array;
    if (Platform.OS === 'web') {
      bytes = new Uint8Array(await (await fetch(asset.uri)).arrayBuffer());
    } else {
      bytes = await new File(asset.uri).bytes();
    }
    return { name: asset.name, uri: asset.uri, bytes, text: new TextDecoder('utf-8').decode(bytes) };
  } catch (e) {
    console.error('Could not read file', e);
    throw new Error('The file could not be read.');
  }
}

export const safeFileName = (s: string) => s.replace(/[^A-Za-z0-9._-]+/g, '_') || 'file';

/** Saves the content into the app's cache and opens the share sheet (a download on web). */
export async function saveAndShare(fileName: string, content: string | Uint8Array, mime: string): Promise<void> {
  const name = safeFileName(fileName);
  if (Platform.OS === 'web') {
    const part = typeof content === 'string' ? content : (content.buffer as ArrayBuffer).slice(content.byteOffset, content.byteOffset + content.byteLength);
    const url = URL.createObjectURL(new Blob([part], { type: mime }));
    const a = window.document.createElement('a');
    a.href = url;
    a.download = name;
    window.document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    return;
  }
  const file = new File(Paths.cache, name);
  if (file.exists) file.delete();
  file.create();
  file.write(content);
  if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available on this device.');
  await Sharing.shareAsync(file.uri, { mimeType: mime, dialogTitle: name });
}
