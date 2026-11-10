#!/usr/bin/env node
/**
 * Repository-boundary check for the ACL (ADR-0007).
 *
 * The ACL is a standalone service: it must never import internals from
 * ocr-service or paperless-legacy, and it must not declare local dependency
 * links (file:, link:, workspace:, path or git specifiers) that would couple
 * its build to a sibling checkout. This script enforces both rules:
 *
 *   1. Every import/export specifier in src/, test/ and scripts/ is checked:
 *      relative specifiers must resolve inside this repository root, and no
 *      specifier may reference a sibling repository name.
 *   2. Every dependency specifier in package.json is checked: only registry
 *      ranges are allowed; local/git/URL specifiers are rejected.
 *
 * Exit code 0 = clean, 1 = violations found (each one printed).
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SCAN_DIRS = ['src', 'test', 'scripts'];
const SCAN_EXTENSIONS = new Set(['.ts', '.js', '.mts', '.cts', '.mjs', '.cjs']);

/** Names that must never appear in an import specifier or a dependency. */
const BANNED_REFERENCES = [
  'ocr-service',
  'paperless-legacy',
  'acl-poc',
  'pocs',
  'paperless-plugin',
];

/** Dependency specifier schemes that mean "local or non-registry code". */
const LOCAL_DEP_RE =
  /^(file:|link:|workspace:|portal:|patch:|\.{0,2}\/|\/|git\+|git:|ssh:|https?:)/;

/**
 * Matches: import/export ... from 'spec', require('spec'), import('spec')
 * and side-effect imports: import 'spec'.
 */
const SPECIFIER_RE =
  /(?:import|export)\b[^'"]*?\bfrom\s*['"]([^'"]+)['"]|(?:import|require)\s*\(\s*['"]([^'"]+)['"]|import\s*['"]([^'"]+)['"]/g;

function extractSpecifiers(source) {
  const found = [];
  for (const match of source.matchAll(SPECIFIER_RE)) {
    found.push(match[1] ?? match[2] ?? match[3]);
  }
  return found;
}

/**
 * Returns a violation string for the specifier, or null when it is allowed.
 * fileDir is the directory of the importing file (for relative resolution).
 */
function violationForSpecifier(spec, fileDir, root = ROOT) {
  for (const banned of BANNED_REFERENCES) {
    if (spec.includes(banned)) {
      return `specifier "${spec}" references "${banned}" (sibling repository or PoC code is off-limits)`;
    }
  }
  if (path.isAbsolute(spec)) {
    return `absolute import "${spec}" is not allowed`;
  }
  if (spec.startsWith('.')) {
    const resolved = path.resolve(fileDir, spec);
    if (resolved !== root && !resolved.startsWith(root + path.sep)) {
      return `import "${spec}" resolves outside this repository (${resolved})`;
    }
  }
  return null;
}

/** Returns manifest violations: dependency specifiers that are not registry ranges. */
function checkManifest(pkg, manifestName = 'package.json') {
  const violations = [];
  for (const section of [
    'dependencies',
    'devDependencies',
    'peerDependencies',
    'optionalDependencies',
  ]) {
    for (const [name, spec] of Object.entries(pkg[section] ?? {})) {
      if (LOCAL_DEP_RE.test(spec) || BANNED_REFERENCES.some((b) => spec.includes(b))) {
        violations.push(
          `${manifestName} ${section}.${name} = "${spec}": only registry version ranges are allowed`,
        );
      }
    }
  }
  return violations;
}

function* walk(dir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules' && !entry.name.startsWith('.')) {
        yield* walk(full);
      }
    } else if (SCAN_EXTENSIONS.has(path.extname(entry.name))) {
      yield full;
    }
  }
}

function checkFileImports(file, root = ROOT) {
  const rel = path.relative(root, file);
  return extractSpecifiers(fs.readFileSync(file, 'utf8'))
    .map((spec) => violationForSpecifier(spec, path.dirname(file), root))
    .filter(Boolean)
    .map((violation) => `${rel}: ${violation}`);
}

function scanRepository(root = ROOT) {
  const violations = [];
  for (const dir of SCAN_DIRS) {
    for (const file of walk(path.join(root, dir))) {
      violations.push(...checkFileImports(file, root));
    }
  }
  const manifestPath = path.join(root, 'package.json');
  if (fs.existsSync(manifestPath)) {
    violations.push(
      ...checkManifest(JSON.parse(fs.readFileSync(manifestPath, 'utf8'))),
    );
  }
  return violations;
}

function main() {
  const violations = scanRepository(ROOT);
  if (violations.length > 0) {
    console.error(
      `Repository-boundary check failed (${violations.length} violation(s)):`,
    );
    for (const v of violations) console.error(`  - ${v}`);
    process.exit(1);
  }
  console.log('Repository-boundary check passed: no cross-repo imports or local dependencies.');
}

if (require.main === module) {
  main();
}

module.exports = {
  ROOT,
  BANNED_REFERENCES,
  extractSpecifiers,
  violationForSpecifier,
  checkManifest,
  checkFileImports,
  scanRepository,
  main,
};
