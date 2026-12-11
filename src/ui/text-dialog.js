/* A small modal that asks for one line of text: a collection's name, a Steam folder. The caller's `save` runs when the
 * person confirms; if it throws, the message is shown under the field and the dialog stays open. */
const E = () => window.EnigmaDS;
let open = null;

export function closeTextDialog() {
  if (!open) return;
  open.querySelector('input').value = '';
  open.close(); open.remove(); open = null;
}

/* o: { title, text, label, placeholder, initial, action, save(value), help } */
export function askText(o) {
  closeTextDialog();
  const input = E().TextInput({ placeholder: o.placeholder || '', value: o.initial || '' });
  input.autocomplete = 'off'; input.spellcheck = false; input.setAttribute('aria-label', o.label);
  if (o.max) input.maxLength = o.max;
  const err = document.createElement('p'); err.className = 'cap key-err'; err.setAttribute('role', 'alert'); err.hidden = true;
  const children = [E().FormField({ label: o.label, control: input }), err];
  if (o.help) { const h = document.createElement('p'); h.className = 'cap'; h.textContent = o.help; children.push(h); }
  const dlg = document.createElement('dialog'); dlg.className = 'eg-modal key-dlg';
  const d = E().Dialog({ title: o.title, text: o.text || '', children, actions: [{ label: 'Cancel', variant: 'ghost' }, { label: o.action || 'Save', variant: 'raised' }] });
  dlg.append(d); document.body.append(dlg); open = dlg;
  const [cancel, save] = d.querySelectorAll('.eg-dialog__foot button'), x = d.querySelector('.eg-dialog__head button');
  const submit = async () => {
    err.hidden = true; save.disabled = cancel.disabled = true;
    try { await o.save(input.value); closeTextDialog(); }
    catch (e) { err.textContent = String((e && e.message) || e); err.hidden = false; save.disabled = cancel.disabled = false; input.focus(); input.select(); }
  };
  save.addEventListener('click', submit); cancel.addEventListener('click', closeTextDialog); x.addEventListener('click', closeTextDialog);
  input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
  dlg.addEventListener('cancel', e => { e.preventDefault(); closeTextDialog(); });
  dlg.showModal(); input.focus(); input.select();
}
