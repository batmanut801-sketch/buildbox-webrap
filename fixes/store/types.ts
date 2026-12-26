export interface Preferences {
  [key: string]: unknown;
}

export type ScriptTiming = 'document-start' | 'document-end';

export interface Userscript {
  id: string;
  name: string;
  code: string;
  timing: ScriptTiming;
  enabled: boolean;
}

export interface FilterList {
  id: string;
  name: string;
  /** HTTPS address for subscribed lists; null for lists imported from a file or typed. */
  url: string | null;
  rules: string[];
  enabled: boolean;
  /** ISO time the rules were last received (or imported). */
  updatedAt: string | null;
  /** ISO time of the last request to the address, used to stay polite. */
  checkedAt: string | null;
  etag: string | null;
  lastModified: string | null;
  lastError: string | null;
}

export interface Wrapper {
  id: string;
  name: string;
  url: string;
  customRules: string;
  filterListIds: string[];
  userscriptIds: string[];
  /** CSS selectors (one per line) removed from the page on load. */
  removedElements?: string;
  /** Block navigations that leave the wrapper's main site. */
  blockRedirects?: boolean;
  /** Site or chosen app icon, as a 1024x1024 PNG data URL. */
  icon?: string | null;
  isExample: boolean;
  github?: GithubLink | null;
  createdAt: string;
}

export interface ProfileScript {
  name: string;
  code: string;
  timing: ScriptTiming;
  enabled: boolean;
}

export interface Profile {
  format: 'webrap-profile';
  version: 1;
  name: string;
  url: string;
  rules: string[];
  userscripts: ProfileScript[];
  removedElements: string[];
  blockRedirects: boolean;
}

export interface GithubLink {
  owner: string;
  repo: string;
  branch: string;
}

export interface BuildRun {
  id: number;
  number: number;
  status: string;
  conclusion: string | null;
  createdAt: string;
  updatedAt: string;
  htmlUrl: string;
  sha: string;
  artifacts: { id: number; name: string; expired: boolean; sizeBytes: number }[];
}

export interface BuildRecord {
  runs: BuildRun[];
  etag: string | null;
  /** ISO time GitHub last answered with records. */
  fetchedAt: string | null;
  /** Epoch ms before which GitHub must not be asked again. */
  waitUntil: number;
  /** Repository the records came from. */
  repoKey: string;
}
