// Proves the package works as shipped: packs it, installs the tarball into an empty project with no network
// and no build step, then runs the CLI, the library entry and a typecheck against the published declarations.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const work = mkdtempSync(join(tmpdir(), 'sayswho-pack-'));

class CommandFailure extends Error {}

function run(label, command, args, cwd) {
  try {
    return execFileSync(command, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (error) {
    const output = `${error.stdout ?? ''}${error.stderr ?? ''}`.trim() || error.message;
    throw new CommandFailure(`\`${label} ${args.join(' ')}\` failed:\n${output}`);
  }
}
const npm = (args, cwd) => run('npm', 'npm', args, cwd);
const node = (args, cwd) => run('node', process.execPath, args, cwd);

const failures = [];
const expect = (ok, message) => {
  if (!ok) failures.push(message);
};

const libraryCheck = `
import { RUNNERS, VERSION, extractClaims } from 'sayswho';
console.log(JSON.stringify({ version: VERSION, runners: RUNNERS.length, claims: extractClaims('All tests pass.').length }));
`;

const typesCheck = `
import { type JudgedClaim, type OutputDocument, type Verdict, SayswhoError, VERDICTS } from 'sayswho';
const verdict: Verdict = 'PROVEN';
export const probe = [VERDICTS.length, verdict, new SayswhoError('usage', 'x').hint];
export type Claim = JudgedClaim;
export type Document = OutputDocument;
`;

let packed;
try {
  [packed] = JSON.parse(npm(['pack', '--json', '--pack-destination', work], root));
  const shipped = new Set(packed.files.map((file) => file.path));
  const required = [
    'dist/cli.js',
    'dist/index.js',
    'dist/index.d.ts',
    'fixtures/demo/01-proven.jsonl',
    'fixtures/demo/02-stale.jsonl',
    'fixtures/demo/03-contradicted.jsonl',
    'fixtures/demo/04-masked.jsonl',
    'README.md',
    'LICENSE',
  ];
  for (const path of required) expect(shipped.has(path), `tarball is missing ${path}`);
  const strays = [...shipped].filter((path) => /^(src|test|scripts|docs|node_modules)\//.test(path));
  expect(strays.length === 0, `tarball ships development files: ${strays.join(', ')}`);

  const app = join(work, 'app');
  mkdirSync(app);
  writeFileSync(join(app, 'package.json'), JSON.stringify({ name: 'sayswho-pack-check', private: true, type: 'module' }));
  npm(['install', '--offline', '--no-audit', '--no-fund', join(work, packed.filename)], app);

  const demo = npm(['exec', '--offline', '--', 'sayswho', 'demo'], app);
  for (const verdict of ['PROVEN', 'STALE', 'CONTRADICTED', 'UNPROVEN']) {
    expect(demo.includes(verdict), `demo output does not mention ${verdict}`);
  }
  const document = JSON.parse(npm(['exec', '--offline', '--', 'sayswho', 'demo', '--format', 'json'], app));
  expect(document.card?.claims === 7, `demo JSON reports ${document.card?.claims} claims, expected 7`);
  const installedVersion = npm(['exec', '--offline', '--', 'sayswho', '--version'], app).trim();
  expect(installedVersion === version, `installed CLI reports version ${installedVersion}, package.json says ${version}`);

  writeFileSync(join(app, 'library.mjs'), libraryCheck);
  const library = JSON.parse(node(['library.mjs'], app));
  expect(library.version === version, `library VERSION is ${library.version}, package.json says ${version}`);
  expect(library.runners === 20, `library exports ${library.runners} runners, expected 20`);
  expect(library.claims === 1, `extractClaims('All tests pass.') found ${library.claims} claims, expected 1`);

  writeFileSync(join(app, 'types.ts'), typesCheck);
  const tsc = join(root, 'node_modules/typescript/bin/tsc');
  node([tsc, '--noEmit', '--strict', '--module', 'nodenext', '--target', 'es2022', 'types.ts'], app);
} catch (error) {
  if (!(error instanceof CommandFailure)) throw error;
  failures.push(error.message);
} finally {
  rmSync(work, { recursive: true, force: true });
}

if (failures.length > 0) {
  const list = failures.map((failure) => failure.replaceAll('\n', '\n    ')).join('\n  ');
  console.error(`The packed tarball is broken. If dist/ is stale, run "npm run bundle" first.\n  ${list}`);
  process.exit(1);
}
console.log(`${packed.filename} installs offline and runs (${packed.files.length} files, ${Math.round(packed.size / 1024)} kB).`);
