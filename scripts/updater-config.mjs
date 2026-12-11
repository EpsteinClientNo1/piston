/* Writes the build-time updater config, or says why it did not.
 *
 *   TAURI_UPDATER_PUBKEY=<contents of the .pub file>  GITHUB_REPOSITORY=owner/repo  node scripts/updater-config.mjs <out.json>
 *
 * The public key is not secret, but keeping it out of tauri.conf.json is what keeps ordinary builds (and every
 * contributor's `npm run app`) free of an updater: Rust only starts the updater plugin when this section exists. The
 * release workflow runs this and passes the file to `tauri build --config`. With no key it writes nothing and exits 0,
 * so the build simply has no updater.
 */
import { writeFileSync } from 'node:fs';

const [out] = process.argv.slice(2);
const pubkey = (process.env.TAURI_UPDATER_PUBKEY || '').trim();
const repo = (process.env.GITHUB_REPOSITORY || '').trim();

if (!out) { console.error('usage: updater-config.mjs <out.json>'); process.exit(2); }
if (!pubkey) { console.log('No TAURI_UPDATER_PUBKEY: this build has no updater.'); process.exit(0); }
if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) { console.error('GITHUB_REPOSITORY must look like owner/repo.'); process.exit(1); }
/* the .pub file is base64 text of a minisign key; refuse anything that is plainly something else */
if (!/^[A-Za-z0-9+/=\s]{40,}$/.test(pubkey)) { console.error('TAURI_UPDATER_PUBKEY does not look like the contents of a Tauri .pub file. Paste the whole file, not the path.'); process.exit(1); }

const config = {
  bundle: { createUpdaterArtifacts: true },
  plugins: {
    updater: {
      pubkey,
      /* "latest" is the newest published release that is not a draft or a pre-release */
      endpoints: [`https://github.com/${repo}/releases/latest/download/latest.json`],
      windows: { installMode: 'passive' },
    },
  },
};
writeFileSync(out, JSON.stringify(config, null, 2) + '\n');
console.log(`Wrote ${out}: updates read https://github.com/${repo}/releases/latest/download/latest.json`);
