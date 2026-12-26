import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { compileRules } from '@/lib/adblock';
import { base64ToBytes, iconBase64 } from '@/lib/icon-utils';
import { wrapUserscript } from '@/lib/inject';
import { buildProfile, parseProfile, pascal, type ParseResult } from '@/lib/profile';
import type { ProfileScript } from '@/store/types';

export const MANIFEST_PATH = 'webrap-manifest.json';

export interface BundleInput {
  appName: string;
  bundleId: string;
  url: string;
  rules: string[];
  userscripts: ProfileScript[];
  removedElements?: string[];
  blockRedirects?: boolean;
  /** 1024x1024 PNG data URL (or base64) for the app icon. */
  icon?: string | null;
}

const swiftString = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\r/g, '').replace(/\t/g, '\\t')}"`;

/** WebKit url-filter regexes support no `|` alternation, so each host gets its own rule. */
export const ZAP_FILE = 'zap-elements.txt';

/** WebKit compiles up to 150,000 rules per list. Smaller lists also stop one bad rule from failing the rest. */
export const RULES_PER_LIST = 20000;

export const APP_ICON_FILE = 'icon-1024.png';

function appIconContents(): string {
  return `${JSON.stringify(
    {
      images: [{ filename: APP_ICON_FILE, idiom: 'universal', platform: 'ios', size: '1024x1024' }],
      info: { author: 'xcode', version: 1 },
    },
    null,
    2,
  )}\n`;
}

function assetsContents(): string {
  return `${JSON.stringify({ info: { author: 'xcode', version: 1 } }, null, 2)}\n`;
}

export function zapFileText(removed: string[] = []): string {
  return `! Elements removed from the page on load, one CSS selector per line.\n${removed.join('\n')}${removed.length ? '\n' : ''}`;
}

function contentRuleListItems(rules: string[], removed: string[] = []): object[] {
  const c = compileRules(rules);
  const list: object[] = c.hosts.map((h) => ({
    trigger: { 'url-filter': `^[^:]+://+([^:/]+\\.)?${h.replace(/\./g, '\\.')}[:/]` },
    action: { type: 'block' },
  }));
  const sels = [...c.css, ...removed].filter((s) => !/[{}]/.test(s));
  for (let i = 0; i < sels.length; i += 200) {
    list.push({ trigger: { 'url-filter': '.*' }, action: { type: 'css-display-none', selector: sels.slice(i, i + 200).join(', ') } });
  }
  if (!list.length) {
    list.push({ trigger: { 'url-filter': '^https://webrap\\.invalid/' }, action: { type: 'block' } });
  }
  return list;
}

export function contentRuleListJson(rules: string[], removed: string[] = []): string {
  return JSON.stringify(contentRuleListItems(rules, removed));
}

/** The rules as several JSON lists (rules-0.json, rules-1.json, ...), each small enough for WebKit. */
export function contentRuleListsJson(rules: string[], removed: string[] = []): string[] {
  const items = contentRuleListItems(rules, removed);
  const out: string[] = [];
  for (let i = 0; i < items.length; i += RULES_PER_LIST) out.push(JSON.stringify(items.slice(i, i + RULES_PER_LIST)));
  return out.length ? out : [contentRuleListJson([], [])];
}

function swiftSources(input: BundleInput, target: string): Record<string, string> {
  const scriptFiles: Record<string, string> = {};
  const scripts = input.userscripts
    .filter((s) => s.enabled)
    .map((s, i) => {
      const file = `userscript-${i}`;
      scriptFiles[`Sources/${target}/${file}.js`] = wrapUserscript(s.name, s.code);
      return `    UserscriptItem(name: ${swiftString(s.name)}, atStart: ${s.timing === 'document-start'}, file: ${swiftString(file)})`;
    })
    .join(',\n');
  const ruleLists = contentRuleListsJson(input.rules, input.removedElements ?? []);
  const config = `import Foundation

struct UserscriptItem {
    let name: String
    let atStart: Bool
    /// Base name of a .js file in the app bundle, without the extension.
    let file: String
}

enum WrapperConfig {
    static let appName = ${swiftString(input.appName)}
    static let startURL = ${swiftString(input.url)}
    static let userscripts: [UserscriptItem] = [
${scripts}
    ]
    static let blockRedirects = ${input.blockRedirects === true}
    /// Files in the app bundle holding the adblock rules, one JSON list each.
    static let ruleLists: [String] = [${ruleLists.map((_, i) => `"rules-${i}"`).join(', ')}]
}
`;
  const zapSelectors = (input.removedElements ?? []).map((r) => `        ${swiftString(r)}`).join(',\n');
  const zap = `import Foundation

/// Elements removed from every page on load (zap-elements.txt), kept apart from the adblock rules.
enum ZapElements {
    static let selectors: [String] = [
${zapSelectors}
    ]
}
`;
  const app = `import SwiftUI

@main
struct ${target}App: App {
    var body: some Scene {
        WindowGroup {
            WrapperView()
                .ignoresSafeArea(edges: .bottom)
        }
    }
}
`;
  const view = `import SwiftUI
import WebKit

struct WrapperView: UIViewRepresentable {
    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = WKWebsiteDataStore.default()
        config.allowsInlineMediaPlayback = true
        config.defaultWebpagePreferences.allowsContentJavaScript = true
        let controller = config.userContentController
        for item in WrapperConfig.userscripts {
            guard let url = Bundle.main.url(forResource: item.file, withExtension: "js"),
                  let code = try? String(contentsOf: url, encoding: .utf8) else {
                print("Userscript file missing: \\(item.file)")
                continue
            }
            controller.addUserScript(WKUserScript(
                source: code,
                injectionTime: item.atStart ? .atDocumentStart : .atDocumentEnd,
                forMainFrameOnly: false
            ))
        }
        let webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = context.coordinator
        webView.allowsBackForwardNavigationGestures = true
        let start = {
            if let url = URL(string: WrapperConfig.startURL) {
                webView.load(URLRequest(url: url))
            }
        }
        let group = DispatchGroup()
        guard let store = WKContentRuleListStore.default() else {
            start()
            return webView
        }
        for (index, name) in WrapperConfig.ruleLists.enumerated() {
            guard let file = Bundle.main.url(forResource: name, withExtension: "json"),
                  let json = try? String(contentsOf: file, encoding: .utf8) else {
                print("Rule list file missing: \\(name)")
                continue
            }
            group.enter()
            store.compileContentRuleList(forIdentifier: "WebRapRules-\\(index)", encodedContentRuleList: json) { list, error in
                DispatchQueue.main.async {
                    if let list = list {
                        controller.add(list)
                    } else if let error = error {
                        print("Rule list error: \\(error)")
                    }
                    group.leave()
                }
            }
        }
        group.notify(queue: .main) {
            start()
        }
        return webView
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}

    func makeCoordinator() -> Coordinator { Coordinator() }

    /// Stops navigations that leave the main site when redirect blocking is on.
    final class Coordinator: NSObject, WKNavigationDelegate {
        private func bare(_ host: String?) -> String {
            let h = (host ?? "").lowercased()
            return h.hasPrefix("www.") ? String(h.dropFirst(4)) : h
        }

        func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            guard WrapperConfig.blockRedirects,
                  navigationAction.targetFrame?.isMainFrame ?? true,
                  let target = navigationAction.request.url,
                  let scheme = target.scheme?.lowercased(), scheme == "http" || scheme == "https",
                  let main = URL(string: WrapperConfig.startURL) else {
                decisionHandler(.allow)
                return
            }
            let a = bare(main.host)
            let b = bare(target.host)
            if a == b || a.hasSuffix("." + b) || b.hasSuffix("." + a) {
                decisionHandler(.allow)
            } else {
                decisionHandler(.cancel)
            }
        }
    }
}
`;
  const out: Record<string, string> = {
    [`Sources/${target}/${target}App.swift`]: app,
    [`Sources/${target}/WrapperView.swift`]: view,
    [`Sources/${target}/WrapperConfig.swift`]: config,
    [`Sources/${target}/ZapElements.swift`]: zap,
  };
  ruleLists.forEach((json, i) => {
    out[`Sources/${target}/rules-${i}.json`] = json;
  });
  return { ...out, ...scriptFiles };
}

function packageSwift(input: BundleInput, target: string): string {
  return `// swift-tools-version: 5.9
import PackageDescription
import AppleProductTypes

let package = Package(
    name: ${swiftString(target)},
    platforms: [.iOS("16.0")],
    products: [
        .iOSApplication(
            name: ${swiftString(input.appName)},
            targets: [${swiftString(target)}],
            bundleIdentifier: ${swiftString(input.bundleId)},
            teamIdentifier: "",
            displayVersion: "1.0",
            bundleVersion: "1",
            appIcon: .placeholder(icon: .globe),
            accentColor: .presetColor(.blue),
            supportedDeviceFamilies: [.phone],
            supportedInterfaceOrientations: [.portrait]
        )
    ],
    targets: [
        .executableTarget(name: ${swiftString(target)}, path: "Sources/${target}")
    ]
)
`;
}

function projectYml(input: BundleInput, target: string): string {
  const q = (v: string) => JSON.stringify(v);
  const hasIcon = !!iconBase64(input.icon);
  return `name: ${target}
options:
  bundleIdPrefix: ${q(input.bundleId.split('.').slice(0, -1).join('.') || 'com.webrap')}
  deploymentTarget:
    iOS: "16.0"
settings:
  base:
    SWIFT_VERSION: "5.0"
    MARKETING_VERSION: "1.0"
    CURRENT_PROJECT_VERSION: "1"
targets:
  ${target}:
    type: application
    platform: iOS
    sources:
      - path: Sources/${target}
    info:
      path: Sources/${target}/Info.plist
      properties:
        CFBundleDisplayName: ${q(input.appName)}
        CFBundleName: ${q(target)}
        CFBundleShortVersionString: "1.0"
        CFBundleVersion: "1"
        UILaunchScreen: {}
        UISupportedInterfaceOrientations: [UIInterfaceOrientationPortrait]
        ${hasIcon ? 'CFBundleIconName: AppIcon\n        ' : ''}UIApplicationSceneManifest:
          UIApplicationSupportsMultipleScenes: false
        NSAppTransportSecurity:
          NSAllowsArbitraryLoadsInWebContent: true
    settings:
      base:
        PRODUCT_BUNDLE_IDENTIFIER: ${q(input.bundleId)}
        PRODUCT_NAME: ${q(target)}
        TARGETED_DEVICE_FAMILY: "1"
        ${hasIcon ? 'ASSETCATALOG_COMPILER_APPICON_NAME: AppIcon\n        ' : ''}GENERATE_INFOPLIST_FILE: NO
        CODE_SIGNING_ALLOWED: NO
        CODE_SIGNING_REQUIRED: NO
        CODE_SIGN_IDENTITY: ""
schemes:
  ${target}:
    build:
      targets:
        ${target}: all
    archive:
      config: Release
`;
}

function workflow(input: BundleInput): string {
  const target = pascal(input.appName);
  return `name: Build IPA

on:
  workflow_dispatch:
  push:
    branches: [main]

jobs:
  build:
    runs-on: macos-15
    steps:
      - uses: actions/checkout@v4

      - name: Install XcodeGen
        run: brew install xcodegen

      - name: Verify zap element rules
        run: |
          EXPECTED=$(grep -cv -e '^!' -e '^[[:space:]]*$' ${ZAP_FILE} || true)
          ACTUAL=$(grep -c '^        "' Sources/${target}/ZapElements.swift || true)
          echo "Zap element rules: $EXPECTED in ${ZAP_FILE}, $ACTUAL compiled into ZapElements.swift"
          test "$EXPECTED" = "$ACTUAL"

      - name: Generate Xcode project
        run: xcodegen generate --spec project.yml

      - name: Build for iOS (unsigned)
        run: |
          xcodebuild -project ${target}.xcodeproj \\
            -scheme ${target} \\
            -sdk iphoneos \\
            -destination 'generic/platform=iOS' \\
            -configuration Release \\
            -derivedDataPath build \\
            CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY="" \\
            build

      - name: Package IPA
        run: |
          APP=$(find build/Build/Products -maxdepth 2 -name "*.app" | head -n 1)
          test -n "$APP"
          mkdir -p Payload
          cp -R "$APP" Payload/
          zip -r ${target}.ipa Payload

      - uses: actions/upload-artifact@v4
        with:
          name: ipa
          path: "*.ipa"
`;
}

function readme(input: BundleInput): string {
  return `# ${input.appName}

A pure-Swift WKWebView wrapper for ${input.url}, generated by WebRap.

- Bundle identifier: ${input.bundleId}
- Adblock rules embedded: ${input.rules.length}
- Removed elements (zap-elements.txt): ${(input.removedElements ?? []).length}
- Userscripts embedded: ${input.userscripts.filter((s) => s.enabled).length}
${iconBase64(input.icon) ? '- App icon: included in Assets.xcassets/AppIcon.appiconset\n' : ''}
## Build the IPA on GitHub

1. Create a new GitHub repository and push the contents of this folder to its main branch. The workflow generates the Xcode project from \`project.yml\` with XcodeGen, so no \`.xcodeproj\` is needed.
2. Open the repository's Actions tab and run "Build IPA" (it also runs on every push to main).
3. When it finishes, download the "ipa" artifact from the run page.

The IPA is unsigned. Sign it with your own certificate or a sideloading tool before installing on a device.

## Modify it

\`${MANIFEST_PATH}\` holds the wrapper settings. Import this zip back into WebRap (Import Profile) to edit the rules and scripts, then generate it again.
`;
}

export function bundleFiles(input: BundleInput): Record<string, string> {
  const target = pascal(input.appName);
  const manifest = buildProfile(input.appName, input.url, input.rules, input.userscripts, { removedElements: input.removedElements, blockRedirects: input.blockRedirects });
  const icon = iconBase64(input.icon);
  const assets: Record<string, string> = icon
    ? {
        [`Sources/${target}/Assets.xcassets/Contents.json`]: assetsContents(),
        [`Sources/${target}/Assets.xcassets/AppIcon.appiconset/Contents.json`]: appIconContents(),
        [`Sources/${target}/Assets.xcassets/AppIcon.appiconset/${APP_ICON_FILE}`]: icon,
      }
    : {};
  return {
    'Package.swift': packageSwift(input, target),
    'project.yml': projectYml(input, target),
    'README.md': readme(input),
    '.github/workflows/build-ipa.yml': workflow(input),
    '.gitignore': '.build/\nbuild/\n*.ipa\nPayload/\n*.xcodeproj/\n',
    [MANIFEST_PATH]: JSON.stringify({ ...manifest, bundleId: input.bundleId }, null, 2),
    [ZAP_FILE]: zapFileText(input.removedElements),
    ...swiftSources(input, target),
    ...assets,
  };
}

export function buildBundle(input: BundleInput): Uint8Array {
  const files: Record<string, Uint8Array> = {};
  for (const [path, content] of Object.entries(bundleFiles(input))) {
    files[path] = path.endsWith(`/${APP_ICON_FILE}`) ? base64ToBytes(content) : strToU8(content);
  }
  return zipSync(files);
}

export function profileFromZip(bytes: Uint8Array): ParseResult {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, { filter: (f) => f.name === MANIFEST_PATH || f.name.endsWith(`/${MANIFEST_PATH}`) });
  } catch {
    return { ok: false, error: 'This zip file could not be read.' };
  }
  const key = Object.keys(files)[0];
  if (!key) return { ok: false, error: `This zip has no ${MANIFEST_PATH}; only bundles made by WebRap can be imported.` };
  return parseProfile(strFromU8(files[key]));
}
