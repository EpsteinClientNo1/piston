/* Release version guard.
 *
 *   node scripts/check-release-version.mjs          the three version files agree
 *   node scripts/check-release-version.mjs v0.1.0   ...and the tag names that same version
 *
 * The version the installer and the updater use is the one in src-tauri/tauri.conf.json, so a release tag that
 * disagrees with it would publish "Piston 0.1.0" under a different number. The release workflow runs this first.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = p => readFileSync(join(root, p), 'utf8');

const versions = {
  'package.json': JSON.parse(read('package.json')).version,
  'src-tauri/tauri.conf.json': JSON.parse(read('src-tauri/tauri.conf.json')).version,
  'src-tauri/Cargo.toml': (read('src-tauri/Cargo.toml').match(/^\[package\][\s\S]*?^version\s*=\s*"([^"]+)"/m) || [])[1],
};

const problems = [];
const distinct = new Set(Object.values(versions));
if (distinct.size !== 1 || distinct.has(undefined)) {
  problems.push('The version files disagree:\n' + Object.entries(versions).map(([f, v]) => `  ${f}: ${v}`).join('\n'));
}

const tag = process.argv[2];
const version = versions['src-tauri/tauri.conf.json'];
if (tag !== undefined) {
  /* v1.2.3 or v1.2.3-alpha.1: a leading v and a semantic version, nothing else */
  if (!/^v\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(tag)) problems.push(`"${tag}" is not a release tag. Use v<major>.<minor>.<patch>, for example v0.1.0 or v0.1.0-alpha.1.`);
  else if (tag.slice(1) !== version) problems.push(`The tag is ${tag} but the app's version is ${version}. Change the version in package.json, src-tauri/tauri.conf.json and src-tauri/Cargo.toml (then \`cargo check\` to refresh Cargo.lock), commit, and tag that commit.`);
}

if (problems.length) { console.error(problems.join('\n\n')); process.exit(1); }
console.log(`Version ${version}${tag ? ` matches tag ${tag}` : ': package.json, tauri.conf.json and Cargo.toml agree'}.`);
