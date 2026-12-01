#!/usr/bin/env node
/**
 * Guard the legacy checksum-only updater from being wired into production/build
 * entrypoints until its crash-recovery lock and publisher-authenticity contracts
 * have been replaced and independently accepted.
 *
 * This is a source-level static reference audit, not proof against computed
 * loaders, reflection, external host loading, or code outside this repository.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TARGET_FILE = path.join(REPOSITORY_ROOT, 'src/lifecycle/ProductionReleaseAndBetaEngine.ts');
const TARGET_MODULE = 'ProductionReleaseAndBetaEngine';
const TARGET_SYMBOL = 'AvapardazPackageUpdateManager';
const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs']);
const SOURCE_ROOTS = ['src', 'backend/src', 'companion', 'packages', 'scripts', 'cloudflare', 'sdk', 'public', 'benchmarks'];
const ROOT_SOURCE_FILES = ['server.ts', 'vite.config.ts', 'vitest.config.ts', 'playwright.config.ts'];
const EXCLUDED_DIRECTORIES = new Set([
  '.git', 'node_modules', 'dist', 'coverage', '__tests__', '__fixtures__',
  'test', 'tests', 'fixtures', 'e2e',
]);
const TEST_FILE = /(?:\.test|\.spec)\.[cm]?[jt]sx?$/i;

function isSourceFile(filePath) {
  return SOURCE_EXTENSIONS.has(path.extname(filePath).toLowerCase()) &&
    !filePath.endsWith('.d.ts') &&
    !TEST_FILE.test(filePath);
}

function collectSourceFiles(directory, output = []) {
  if (!fs.existsSync(directory)) return output;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (!EXCLUDED_DIRECTORIES.has(entry.name)) collectSourceFiles(fullPath, output);
    } else if (entry.isFile() && isSourceFile(fullPath)) {
      output.push(fullPath);
    }
  }
  return output;
}

function resolvesToTarget(importerPath, specifier, targetFile = TARGET_FILE) {
  if (specifier.includes(TARGET_MODULE)) return true;
  if (!specifier.startsWith('.')) return false;

  const base = path.resolve(path.dirname(importerPath), specifier);
  const candidates = [
    base,
    ...[...SOURCE_EXTENSIONS].map((extension) => base + extension),
    ...[...SOURCE_EXTENSIONS].map((extension) => path.join(base, 'index' + extension)),
  ];
  return candidates.some((candidate) => path.resolve(candidate) === path.resolve(targetFile));
}

function analyzeSource(sourceText, fileName, targetFile = TARGET_FILE) {
  const extension = path.extname(fileName).toLowerCase();
  const scriptKind = extension === '.tsx' ? ts.ScriptKind.TSX
    : extension === '.jsx' ? ts.ScriptKind.JSX
      : extension === '.js' || extension === '.mjs' || extension === '.cjs' ? ts.ScriptKind.JS
        : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(fileName, sourceText, ts.ScriptTarget.Latest, true, scriptKind);
  const references = [];

  function add(kind, node, specifier) {
    const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
    references.push({ kind, line: line + 1, specifier: specifier ?? null });
  }

  function visit(node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const moduleSpecifier = node.moduleSpecifier;
      if (moduleSpecifier && ts.isStringLiteralLike(moduleSpecifier) &&
          resolvesToTarget(fileName, moduleSpecifier.text, targetFile)) {
        add(ts.isImportDeclaration(node) ? 'import' : 're-export', node, moduleSpecifier.text);
      }
    } else if (ts.isImportEqualsDeclaration(node) &&
        ts.isExternalModuleReference(node.moduleReference)) {
      const expression = node.moduleReference.expression;
      if (expression && ts.isStringLiteralLike(expression) &&
          resolvesToTarget(fileName, expression.text, targetFile)) {
        add('import-equals', node, expression.text);
      }
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) &&
        ts.isStringLiteralLike(node.argument.literal) &&
        resolvesToTarget(fileName, node.argument.literal.text, targetFile)) {
      add('type-import', node, node.argument.literal.text);
    } else if (ts.isCallExpression(node)) {
      const isDynamicImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
      const isRequire = ts.isIdentifier(node.expression) && node.expression.text === 'require';
      if ((isDynamicImport || isRequire) && node.arguments.length > 0) {
        const argument = node.arguments[0];
        if (ts.isStringLiteralLike(argument) && resolvesToTarget(fileName, argument.text, targetFile)) {
          add(isDynamicImport ? 'dynamic-import' : 'require', node, argument.text);
        } else if (!ts.isStringLiteralLike(argument)) {
          const expressionText = argument.getText(sourceFile);
          if (expressionText.includes(TARGET_MODULE) || expressionText.includes(TARGET_SYMBOL)) {
            add(isDynamicImport ? 'computed-dynamic-import' : 'computed-require', node, expressionText);
          }
        }
      }
    }

    if (ts.isIdentifier(node) && node.text === TARGET_SYMBOL) {
      add('legacy-symbol-reference', node, TARGET_SYMBOL);
    }
    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return references;
}

function runSelfTests() {
  const cases = [
    ['static import', "import { AvapardazPackageUpdateManager } from './ProductionReleaseAndBetaEngine';", true],
    ['re-export', "export * from './ProductionReleaseAndBetaEngine';", true],
    ['literal dynamic import', "void import('./ProductionReleaseAndBetaEngine');", true],
    ['literal require', "const legacy = require('./ProductionReleaseAndBetaEngine');", true],
    ['aliased symbol use', 'const LegacyUpdater = AvapardazPackageUpdateManager;', true],
    ['import-equals', "import Legacy = require('./ProductionReleaseAndBetaEngine');", true],
    ['type import', "type Legacy = import('./ProductionReleaseAndBetaEngine').AvapardazPackageUpdateManager;", true],
    ['computed dynamic import with target literal', "void import('./' + 'ProductionReleaseAndBetaEngine');", true],
    ['computed require with target literal', "require('./' + 'ProductionReleaseAndBetaEngine');", true],
    ['unrelated module', "void import('./SafeModule');", false],
  ];
  const pathResolutionImporter = path.join(REPOSITORY_ROOT, 'src/feature/entry.ts');
  const pathResolutionTarget = path.join(REPOSITORY_ROOT, 'src/lifecycle/__audit_target__.ts');
  if (!resolvesToTarget(pathResolutionImporter, '../lifecycle/__audit_target__', pathResolutionTarget)) {
    throw new Error('Static-audit self-test failed for relative path resolution without a target-name substring.');
  }

  for (const [name, fixture, expected] of cases) {
    const actual = analyzeSource(fixture, path.join(REPOSITORY_ROOT, 'fixture.ts')).length > 0;
    if (actual !== expected) {
      throw new Error(`Static-audit self-test failed for ${name}: expected ${expected}, received ${actual}`);
    }
  }
}

function main() {
  if (!fs.existsSync(TARGET_FILE) || !fs.statSync(TARGET_FILE).isFile()) {
    throw new Error(`Required legacy updater target file is missing or is not a regular file: ${TARGET_FILE}`);
  }

  runSelfTests();

  const sourceFiles = [
    ...SOURCE_ROOTS.flatMap((directory) => collectSourceFiles(path.join(REPOSITORY_ROOT, directory))),
    ...ROOT_SOURCE_FILES.map((fileName) => path.join(REPOSITORY_ROOT, fileName)),
  ].filter((filePath) => fs.existsSync(filePath) && isSourceFile(filePath))
    .filter((filePath) => path.resolve(filePath) !== TARGET_FILE)
    .map((filePath) => path.resolve(filePath))
    .sort();

  if (sourceFiles.length === 0) {
    throw new Error('No production/build source files were discovered; refusing an empty audit.');
  }

  const findings = [];
  for (const filePath of sourceFiles) {
    const sourceText = fs.readFileSync(filePath, 'utf8');
    for (const reference of analyzeSource(sourceText, filePath)) {
      findings.push({
        file: path.relative(REPOSITORY_ROOT, filePath).split(path.sep).join('/'),
        ...reference,
      });
    }
  }

  if (findings.length > 0) {
    process.stderr.write('Legacy updater production-reference audit FAILED.\n');
    for (const finding of findings) {
      process.stderr.write(
        `- ${finding.file}:${finding.line} [${finding.kind}] ${finding.specifier ?? ''}\n`,
      );
    }
    process.exitCode = 1;
    return;
  }

  process.stdout.write(
    `Legacy updater production-reference audit PASS: scanned ${sourceFiles.length} non-test source files; ` +
    'no static imports/re-exports, literal dynamic imports, require() calls, or symbol references found.\n' +
    'Boundary: computed loaders without a literal updater reference, reflection, external host loading, ' +
    'and code outside this repository are not proven absent.\n',
  );
}

main();
