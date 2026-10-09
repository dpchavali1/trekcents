import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import resources from '../../src/i18n/resources.json';
// Catch new authored messages missing either pre-release translation.
// Dynamic keys (plurals and built-in labels) are exercised by T11 screen tests.
test('all literal translation keys in V2 source exist in the checked-in resources', () => {
  const missing: string[] = [];
  function walk(path: string) {
    for (const file of readdirSync(path, { withFileTypes: true })) {
      const full = join(path, file.name);
      if (file.isDirectory()) walk(full);
      else if (/\.tsx?$/.test(file.name)) {
        const ast = ts.createSourceFile(full, readFileSync(full, 'utf8'), ts.ScriptTarget.Latest, true);
        function visit(node: ts.Node) {
          if (ts.isCallExpression(node) && node.expression.getText(ast) === 'tr' && node.arguments.length && ts.isStringLiteralLike(node.arguments[0])) {
            const key = node.arguments[0].text;
            if (!(key in resources)) missing.push(`${file.name}: ${key}`);
          }
          ts.forEachChild(node, visit);
        }
        visit(ast);
      }
    }
  }
  for (const folder of ['features', 'components', 'i18n', 'app']) walk(join(__dirname, '../../src', folder));
  expect(missing).toEqual([]);
});
