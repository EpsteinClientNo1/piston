/* The "Experimental (undocumented)" list: one switch per feature in data/experimental/index.js, all off by default,
 * each with what it adds, what can go wrong and exactly what it reads. `experimentalSection()` is the block the Settings
 * page embeds; `openExperimentalDialog()` shows the same block in a dialog from anywhere else (the account menu, the
 * store). Turning a feature ON asks for consent first; turning it OFF is immediate. */
import { esc, inTauri } from '../lib/util.js';
import { FEATURES, enabled, available, feature, setEnabled } from '../data/experimental/index.js';

const E = () => window.EnigmaDS;

const sw = f => {
  const on = enabled(f.id), can = available(f.id);
  return `<button class="xsw${on ? ' on' : ''}" type="button" role="switch" aria-checked="${on}" aria-label="${esc(f.title)}" data-act="xtoggle" data-arg="${esc(f.id)}"${can ? '' : ' disabled'}><span class="xk"></span></button>`;
};
const rowOf = f => {
  const on = enabled(f.id), can = available(f.id);
  return `<div class="xrow" data-feature="${esc(f.id)}"><div class="xt">
      <div class="t3">${esc(f.title)} <span class="chip">${on ? 'On' : 'Off'}</span></div>
      <div class="cap">${esc(f.summary)}</div>
      <div class="cap xrisk">Risk: ${esc(f.risk)}</div>
      ${can ? '' : `<div class="cap">Needs the desktop app${inTauri() ? '' : ' (npm run app); the browser view cannot use it'}.</div>`}
      <details class="xmore"><summary>What it reads</summary><ul>${f.endpoints.map(e => `<li><code>${esc(e)}</code></li>`).join('')}</ul><div class="cap">Each request carries ${esc(f.sends)}</div></details>
    </div><div class="xc">${sw(f)}</div></div>`;
};

export const experimentalSection = () => `<section class="card xsec" id="set-experimental" aria-labelledby="set-experimental-h">
    <h2 class="t2" id="set-experimental-h">Experimental (undocumented)</h2>
    <p class="cap">Everything else in Piston uses data Steam documents for apps. These features read things Steam does not document, so Valve can change or block them without notice. Every one is off until you turn it on, and nothing here is mixed in without a label.</p>
    ${FEATURES.map(rowOf).join('')}
  </section>`;

/* a confirmation before a feature turns on: what it is, what can go wrong, what is sent */
function consent(f) {
  return new Promise(resolve => {
    const body = document.createElement('div');
    body.innerHTML = `<ul class="xpoints">${f.points.map(p => `<li>${esc(p)}</li>`).join('')}</ul>
      <div class="cap" style="margin-top:10px">Reads: ${f.endpoints.map(e => `<code>${esc(e)}</code>`).join(', ')}</div>`;
    const dlg = document.createElement('dialog'); dlg.className = 'eg-modal key-dlg';
    const d = E().Dialog({ title: `Turn on ${f.title}?`, text: f.summary, children: [body], actions: [{ label: 'Not now', variant: 'ghost' }, { label: 'Turn on', variant: 'raised' }] });
    dlg.append(d); document.body.append(dlg);
    const done = v => { dlg.close(); dlg.remove(); resolve(v); };
    const [no, yes] = d.querySelectorAll('.eg-dialog__foot button'), x = d.querySelector('.eg-dialog__head button');
    yes.addEventListener('click', () => done(true)); no.addEventListener('click', () => done(false)); x.addEventListener('click', () => done(false));
    dlg.addEventListener('cancel', e => { e.preventDefault(); done(false); });
    dlg.showModal(); no.focus();
  });
}

/* Flip one switch. Resolves to true when the state changed. Errors from Rust are thrown to the caller. */
export async function toggleFeature(id) {
  const f = feature(id);
  if (!f || !available(id)) return false;
  if (enabled(id)) { await setEnabled(id, false); return true; }
  if (!await consent(f)) return false;
  await setEnabled(id, true);
  return true;
}

let dlg = null;
export const refreshExperimentalDialog = () => { if (dlg) { const s = dlg.querySelector('.xhost'); if (s) s.innerHTML = experimentalSection(); } };
export function openExperimentalDialog() {
  if (dlg) return;
  const host = document.createElement('div'); host.className = 'xhost'; host.innerHTML = experimentalSection();
  dlg = document.createElement('dialog'); dlg.className = 'eg-modal key-dlg xdlg';
  const d = E().Dialog({ title: 'Experimental features', children: [host], actions: [{ label: 'Done', variant: 'raised' }] });
  dlg.append(d); document.body.append(dlg);
  const close = () => { dlg.close(); dlg.remove(); dlg = null; };
  d.querySelector('.eg-dialog__foot button').addEventListener('click', close);
  d.querySelector('.eg-dialog__head button').addEventListener('click', close);
  dlg.addEventListener('cancel', e => { e.preventDefault(); close(); });
  dlg.showModal();
}
