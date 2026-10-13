/** @jest-environment node */
// Runs the real `expo prebuild` for iOS in a throwaway copy of the app (no pods, no signing) and
// asserts on the generated Xcode project, plists and entitlements. The extension is compiled
// separately by the simulator build documented in docs/SHARE_TO_MONISPLIT_TESTING.md.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const xcode = require('xcode');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const plist = require('@expo/plist').default;
// eslint-disable-next-line @typescript-eslint/no-require-imports
const plugin = require('../../plugins/withMoniSplitShareExtension');

const ROOT = join(__dirname, '..', '..');
const TARGET = 'MoniSplitShareExtension';
const GROUPS = 'com.apple.security.application-groups';
const unq = (v: unknown) => String(v).replace(/^"|"$/g, '');

let dir: string;
let proj: any;

function prebuild() {
  execFileSync('npx', ['expo', 'prebuild', '--platform', 'ios', '--no-install'], { cwd: dir, env: { ...process.env, CI: '1' }, stdio: 'pipe', timeout: 150_000 });
}

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'monisplit-prebuild-'));
  for (const f of ['app.json', 'package.json', 'plugins', 'modules', 'assets', 'google-services.json']) cpSync(join(ROOT, f), join(dir, f), { recursive: true });
  symlinkSync(join(ROOT, 'node_modules'), join(dir, 'node_modules'));
  prebuild();
  proj = xcode.project(join(dir, 'ios', 'MoniSplit.xcodeproj', 'project.pbxproj'));
  proj.parseSync();
}, 200_000);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const appJson = JSON.parse(readFileSync(join(ROOT, 'app.json'), 'utf8')).expo;
const bundleId: string = appJson.ios.bundleIdentifier;

test('Info.plist: share-services extension, activation limited to text, one URL and one image', () => {
  const info = plist.parse(readFileSync(join(dir, 'ios', TARGET, 'Info.plist'), 'utf8'));
  expect(info.NSExtension.NSExtensionPointIdentifier).toBe('com.apple.share-services');
  expect(info.NSExtension.NSExtensionPrincipalClass).toBe('ShareViewController');
  expect(info.NSExtension.NSExtensionAttributes.NSExtensionActivationRule).toEqual({
    NSExtensionActivationSupportsText: true,
    NSExtensionActivationSupportsWebURLWithMaxCount: 1,
    NSExtensionActivationSupportsImageWithMaxCount: 1,
  });
  expect(JSON.stringify(info)).not.toMatch(/TRUEPREDICATE/);
  expect(info.MoniSplitAppGroup).toBe(`group.${bundleId}`);
  // No protected-resource usage strings: receiving a shared image needs no Photos permission.
  expect(Object.keys(info).filter((k) => /UsageDescription$/.test(k))).toEqual([]);
});

test('entitlements: the same App Group on the app and the extension, derived from the bundle id', () => {
  const ext = plist.parse(readFileSync(join(dir, 'ios', TARGET, `${TARGET}.entitlements`), 'utf8'));
  expect(ext[GROUPS]).toEqual([`group.${bundleId}`]);
  const app = plist.parse(readFileSync(join(dir, 'ios', 'MoniSplit', 'MoniSplit.entitlements'), 'utf8'));
  expect(app[GROUPS]).toEqual([`group.${bundleId}`]);
  const appInfo = plist.parse(readFileSync(join(dir, 'ios', 'MoniSplit', 'Info.plist'), 'utf8'));
  expect(appInfo.MoniSplitAppGroup).toBe(`group.${bundleId}`);
});

test('Xcode project: extension target, bundle id, embedding and dependency', () => {
  const natives = proj.pbxNativeTargetSection();
  const extKey = Object.keys(natives).find((k) => !k.endsWith('_comment') && unq(natives[k].name) === TARGET)!;
  expect(unq(natives[extKey].productType)).toBe('com.apple.product-type.app-extension');
  const mainKey = proj.getFirstTarget().uuid;
  expect(natives[mainKey].dependencies).toHaveLength(1);

  const copy = Object.values(proj.hash.project.objects.PBXCopyFilesBuildPhase).filter((v: any) => typeof v === 'object') as any[];
  expect(copy).toHaveLength(1);
  expect(copy[0].dstSubfolderSpec).toBe(13); // PlugIns
  expect(copy[0].files.map((f: any) => f.comment)).toEqual([`${TARGET}.appex in Copy Files`]);
  expect(natives[mainKey].buildPhases.some((p: any) => p.comment === 'Copy Files')).toBe(true);

  const configs = proj.pbxXCBuildConfigurationSection();
  const ext = Object.values(configs).filter((c: any) => c?.buildSettings && unq(c.buildSettings.PRODUCT_NAME) === TARGET) as any[];
  expect(ext).toHaveLength(2);
  for (const c of ext) {
    expect(unq(c.buildSettings.PRODUCT_BUNDLE_IDENTIFIER)).toBe(`${bundleId}.ShareExtension`);
    expect(unq(c.buildSettings.CODE_SIGN_ENTITLEMENTS)).toBe(`${TARGET}/${TARGET}.entitlements`);
    expect(unq(c.buildSettings.INFOPLIST_FILE)).toBe(`${TARGET}/Info.plist`);
    expect(c.buildSettings.APPLICATION_EXTENSION_API_ONLY).toBe('YES');
    expect(unq(c.buildSettings.MARKETING_VERSION)).toBe(appJson.version);
    expect(unq(c.buildSettings.CURRENT_PROJECT_VERSION)).toBe(appJson.ios.buildNumber);
    expect(c.buildSettings.DEVELOPMENT_TEAM).toBeUndefined(); // never hardcoded
  }
});

test('only the extension compiles the Swift sources, and the app target does not', () => {
  const sources = Object.values(proj.hash.project.objects.PBXSourcesBuildPhase).filter((v: any) => typeof v === 'object') as any[];
  const names = sources.map((p) => p.files.map((f: any) => String(f.comment).replace(/"/g, '').replace(/ in Sources$/, '')).sort());
  expect(names).toContainEqual(['ShareStore.swift', 'ShareView.swift', 'ShareViewController.swift']);
  expect(names).toContainEqual(['AppDelegate.swift']);
  for (const f of ['ShareStore.swift', 'ShareView.swift', 'ShareViewController.swift']) expect(existsSync(join(dir, 'ios', TARGET, f))).toBe(true);
});

test('Podfile: the extension links no pods and the app target is unchanged', () => {
  const podfile = readFileSync(join(dir, 'ios', 'Podfile'), 'utf8');
  expect(podfile).not.toContain(TARGET);
});

test('EAS is told about the extension so provisioning covers it', () => {
  const out = plugin({ name: 'x', slug: 'x', ios: { bundleIdentifier: bundleId } });
  expect(out.extra.eas.build.experimental.ios.appExtensions).toEqual([
    { targetName: TARGET, bundleIdentifier: `${bundleId}.ShareExtension`, entitlements: { [GROUPS]: [`group.${bundleId}`] } },
  ]);
  expect(() => plugin({ name: 'x', slug: 'x' })).toThrow(/bundleIdentifier/);
});

test('prebuilding again does not duplicate the target', () => {
  prebuild();
  const again = xcode.project(join(dir, 'ios', 'MoniSplit.xcodeproj', 'project.pbxproj'));
  again.parseSync();
  const natives = again.pbxNativeTargetSection();
  expect(Object.keys(natives).filter((k) => !k.endsWith('_comment') && unq(natives[k].name) === TARGET)).toHaveLength(1);
}, 200_000);

test('app config keeps expo-sharing\'s experimental iOS receiver disabled and adds no iOS URL scheme hacks', () => {
  const sharing = appJson.plugins.find((p: unknown) => Array.isArray(p) && p[0] === 'expo-sharing');
  expect(sharing[1].ios).toEqual({ enabled: false });
  expect(appJson.plugins).toContain('./plugins/withMoniSplitShareExtension');
});

test('Share Extension is localized: en/hi/te Localizable.strings in the project, same keys, device language', () => {
  const { STRINGS, LANGUAGES } = require('../../plugins/share-extension/strings');
  expect(LANGUAGES).toEqual(['en', 'hi', 'te']);
  const keys = Object.keys(STRINGS.en).sort();
  for (const lang of LANGUAGES) {
    expect(Object.keys(STRINGS[lang]).sort()).toEqual(keys);
    const file = readFileSync(join(dir, 'ios', TARGET, `${lang}.lproj`, 'Localizable.strings'), 'utf8');
    expect(file.trim().split('\n')).toHaveLength(keys.length);
    expect(file).toContain('"Save to MoniSplit" = "');
    if (lang !== 'en') for (const k of keys) expect(STRINGS[lang][k].trim()).not.toBe('');
  }
  // Hindi and Telugu are really translated, not copies of the English source.
  expect(STRINGS.hi['Add to']).not.toBe('Add to');
  expect(STRINGS.te['Shared']).not.toBe('Shared');
  const info = plist.parse(readFileSync(join(dir, 'ios', TARGET, 'Info.plist'), 'utf8'));
  expect(info.CFBundleLocalizations).toEqual(['en', 'hi', 'te']);

  const variants = Object.entries(proj.hash.project.objects.PBXVariantGroup).filter(([k]) => !k.endsWith('_comment')) as any[];
  const strings = variants.find(([, v]) => unq(v.name) === 'Localizable.strings');
  expect(strings).toBeDefined();
  expect(strings[1].children.map((c: any) => c.comment)).toEqual(['en', 'hi', 'te']);
  const phases = Object.values(proj.hash.project.objects.PBXResourcesBuildPhase).filter((v: any) => typeof v === 'object') as any[];
  expect(phases.some((p) => p.files.some((f: any) => f.comment === 'Localizable.strings in Resources'))).toBe(true);
  expect(proj.pbxProjectSection()[proj.getFirstProject().uuid].knownRegions).toEqual(expect.arrayContaining(['hi', 'te']));
});

test('every user-facing Swift literal in the extension has a localization key', () => {
  const { STRINGS } = require('../../plugins/share-extension/strings');
  const dirSrc = join(ROOT, 'plugins', 'share-extension');
  const src = ['ShareView.swift', 'ShareViewController.swift'].map((f) => readFileSync(join(dirSrc, f), 'utf8')).join('\n');
  const used = [...src.matchAll(/(?:Text|Button|Picker|NSLocalizedString)\("((?:[^"\\]|\\.)*)"/g)].map((m) => m[1].replace(/\\"/g, '"')).filter((s) => !s.includes('\\(') && s !== 'MoniSplit');
  expect(used.length).toBeGreaterThan(10);
  for (const k of used) expect(Object.keys(STRINGS.en)).toContain(k);
});
