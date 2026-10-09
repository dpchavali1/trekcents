// AT-041: the app must not upload receipts with the Firebase JS Storage SDK,
// which does not support uploads on React Native (spec 7.1). The approved
// path is a server-issued target + expo-file-system upload (ADR-003). The
// eslint rule catches static imports; this also catches require()/import().
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';

const ROOT = join(__dirname, '..');

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return sources(p);
    return /\.(js|jsx|ts|tsx)$/.test(name) ? [p] : [];
  });
}

const APP_SOURCES = sources(join(ROOT, 'src'));
const STORAGE_SDK = /(?:from\s+|require\(\s*|import\(\s*)['"](?:firebase|@firebase)\/storage['"]/;

test('AT-045: V2 runtime logging goes through the privacy-safe diagnostics boundary', () => {
  const files = ['app', 'components', 'data', 'domain', 'features', 'i18n', 'theme'].flatMap(dir => sources(join(ROOT, 'src', dir)));
  files.push(...sources(join(ROOT, 'functions/src')));
  const offenders: string[] = [];
  for (const file of files.filter(f => !f.endsWith('/data/diagnostics.ts'))) {
    const ast = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
    function visit(node: ts.Node) {
      if (ts.isCallExpression(node) && /^(?:console|logger)(?:\.|\[)/.test(node.expression.getText(ast))) offenders.push(file);
      ts.forEachChild(node, visit);
    }
    visit(ast);
  }
  expect(offenders).toEqual([]);
});

test('AT-041: no app code loads the Firebase JS Storage SDK', () => {
  const offenders = APP_SOURCES.filter((f) => STORAGE_SDK.test(readFileSync(f, 'utf8')));
  expect(offenders).toEqual([]);
});

test('AT-041: the check itself catches each way of loading it', () => {
  for (const line of [
    "import { uploadBytes } from 'firebase/storage';",
    'const s = require("@firebase/storage");',
    "await import('firebase/storage')",
  ]) {
    expect(STORAGE_SDK.test(line)).toBe(true);
  }
  expect(STORAGE_SDK.test("// never `firebase/storage`")).toBe(false);
});

test('AT-041: receipts upload through expo-file-system to a server-issued target', () => {
  const src = readFileSync(join(ROOT, 'src/data/receiptFiles.ts'), 'utf8');
  expect(src).toMatch(/from 'expo-file-system'/);
  expect(src).toMatch(/\.upload\(reachable\(target\.url\), \{ httpMethod: target\.method, headers: target\.headers \}\)/);
});

// T09 / spec 2.2: only two top-level screens (Home, Group) and no tabs.
// join/[token] only redirects to Home; legacy is the V1 app until cutover.
test('T09: routes are Home and Group only, and nothing uses tabs', () => {
  const routes = sources(join(ROOT, 'src/app')).map((f) => f.slice(join(ROOT, 'src/app').length + 1)).sort();
  expect(routes).toEqual(['_layout.tsx', 'group/[id].tsx', 'index.tsx', 'join/[token].tsx', 'legacy.tsx']);
  expect(readFileSync(join(ROOT, 'src/app/join/[token].tsx'), 'utf8')).toMatch(/<Redirect href=\{\{ pathname: '\/'/);
  const V2 = APP_SOURCES.filter((f) => !/\/src\/(screens|tabs|legacy)\//.test(f));
  const TABS = /(?:from\s+|require\(\s*)['"](?:@react-navigation\/(?:bottom|material-top)-tabs|expo-router\/(?:unstable-native-)?tabs)['"]|\bTabs\b/;
  expect(V2.filter((f) => TABS.test(readFileSync(f, 'utf8')))).toEqual([]);
});
