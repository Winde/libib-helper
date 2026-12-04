#!/usr/bin/env node
//
// Release gate. Runs typecheck, lint and the test suite before touching the
// version. If any of them fail, no commit or tag is created, so the tag-based
// release workflow cannot start.
//
// Usage:
//   npm run release -- patch
//   npm run release -- minor
//   npm run release -- major
//   npm run release -- 1.6.0

import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const packagePath = path.join(root, 'package.json');
const appPath = path.join(root, 'app.json');
const lockPath = path.join(root, 'package-lock.json');

function fail(message) {
  console.error(`\nrelease: ${message}\n`);
  process.exit(1);
}

function git(args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
}

function run(command, args) {
  const result = spawnSync(command, args, {
    cwd: root,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (result.status !== 0) {
    fail(`${command} ${args.join(' ')} failed; release stopped.`);
  }
}

function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

function writeJson(file, value) {
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function parseVersion(value) {
  const match = String(value).match(/^(\d+)\.(\d+)\.(\d+)$/);
  return match ? match.slice(1).map(Number) : null;
}

function compareVersions(a, b) {
  for (let index = 0; index < 3; index += 1) {
    if (a[index] !== b[index]) return a[index] - b[index];
  }
  return 0;
}

function nextVersion(current, spec) {
  const parts = parseVersion(current);
  if (!parts) fail(`current version "${current}" is not X.Y.Z.`);

  if (spec === 'patch') return [parts[0], parts[1], parts[2] + 1];
  if (spec === 'minor') return [parts[0], parts[1] + 1, 0];
  if (spec === 'major') return [parts[0] + 1, 0, 0];

  const explicit = parseVersion(spec);
  if (!explicit) fail('pass patch, minor, major or an explicit X.Y.Z version.');
  if (compareVersions(explicit, parts) <= 0) {
    fail(`new version ${spec} must be greater than ${current}.`);
  }
  return explicit;
}

const spec = process.argv[2];
if (!spec) fail('usage: npm run release -- patch|minor|major|X.Y.Z');

const dirty = git(['status', '--porcelain']);
if (dirty) {
  fail('working tree is not clean; commit or stash your changes first.');
}

const pkg = readJson(packagePath);
const app = readJson(appPath);
const currentVersion = app?.expo?.version;
if (!currentVersion) fail('app.json is missing expo.version.');
if (pkg.version !== currentVersion) {
  fail(`package.json (${pkg.version}) and app.json (${currentVersion}) disagree.`);
}
if (!app.expo.android || typeof app.expo.android.versionCode !== 'number') {
  fail('app.json is missing expo.android.versionCode.');
}

const versionParts = nextVersion(currentVersion, spec);
const version = versionParts.join('.');
const tag = `v${version}`;

if (git(['tag', '--list', tag])) {
  fail(`${tag} already exists.`);
}

console.log(`\nrelease: verifying ${currentVersion} before creating ${tag}\n`);
run(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'verify']);

const versionCode = app.expo.android.versionCode + 1;
app.expo.version = version;
app.expo.android.versionCode = versionCode;
pkg.version = version;

const lock = readJson(lockPath);
lock.version = version;
if (lock.packages?.[''] && typeof lock.packages[''] === 'object') {
  lock.packages[''].version = version;
}

writeJson(appPath, app);
writeJson(packagePath, pkg);
writeJson(lockPath, lock);

git(['add', 'package.json', 'package-lock.json', 'app.json']);
git(['commit', '-m', `chore: release ${version}`]);
git(['tag', tag]);

console.log(`
release: created ${tag} (versionCode ${versionCode}).

The release workflow only runs after the tag is pushed:
  git push
  git push origin ${tag}
`);
