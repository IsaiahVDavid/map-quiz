// Share links. The whole quiz is compressed into the link itself, so no server
// or account is needed. A link is a snapshot: later edits don't change it.

const Share = (() => {
  const MAX_LINK = 60000;
  const MAX_TEXT = 80; // same limit as the inputs in the quiz creator

  async function pipe(bytes, transform) {
    return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(transform)).arrayBuffer());
  }
  const toBase64Url = (bytes) => btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const fromBase64Url = (text) =>
    Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

  const lookUp = (key) => (typeof key === 'number' ? Places.city(key) : Places.byCode.get(key));

  async function encode(quiz) {
    // An unedited place is just its key; an edited one also carries its names.
    const items = quiz.items.map((item) => {
      const key = item.type === 'city' ? Number(item.id.slice(1)) : item.id;
      const usual = lookUp(key);
      const same = usual && usual.name === item.name
        && JSON.stringify(usual.aliases) === JSON.stringify(item.aliases);
      return same ? key : [key, item.name, item.aliases];
    });
    const json = JSON.stringify({ v: 1, name: quiz.name, items });
    return toBase64Url(await pipe(new TextEncoder().encode(json), new CompressionStream('deflate-raw')));
  }

  /** Returns a quiz, or null if the link is damaged. Links can come from anyone, so check everything. */
  async function decode(text) {
    try {
      if (!text || text.length > MAX_LINK) return null;
      const bytes = await pipe(fromBase64Url(text), new DecompressionStream('deflate-raw'));
      const data = JSON.parse(new TextDecoder().decode(bytes));
      if (data.v !== 1 || !Array.isArray(data.items)) return null;
      const clean = (value) => (typeof value === 'string' ? value.trim().slice(0, MAX_TEXT) : '');
      const items = new Map();
      for (const entry of data.items) {
        const [key, name, aliases] = Array.isArray(entry) ? entry : [entry];
        const place = lookUp(key);
        if (!place) continue;
        const item = Places.toItem(place);
        if (clean(name)) item.name = clean(name);
        if (Array.isArray(aliases)) item.aliases = aliases.map(clean).filter(Boolean);
        items.set(item.id, item);
      }
      return items.size ? { id: 'shared', name: clean(data.name), items: [...items.values()] } : null;
    } catch {
      return null;
    }
  }

  return { encode, decode };
})();

async function shareDialog(quiz) {
  const link = `${location.href.split('#')[0]}#/share/${await Share.encode(quiz)}`;
  const onlyHere = location.protocol === 'file:' || ['localhost', '127.0.0.1'].includes(location.hostname);

  const field = h('input', { value: link, readonly: true, 'aria-label': 'Share link', onfocus: () => field.select() });
  const copy = h('button', {
    type: 'button', class: 'primary',
    onclick: async () => {
      field.select();
      try {
        await navigator.clipboard.writeText(link);
        copy.textContent = 'Copied';
      } catch {
        copy.textContent = 'Press Ctrl+C to copy';
      }
    },
  }, 'Copy link');

  const dialog = h('dialog', { onclose: () => dialog.remove() },
    h('form', { method: 'dialog' },
      h('h2', {}, `Share ${quiz.name || 'Untitled quiz'}`),
      h('p', { class: 'muted' }, 'Anyone with the link can play this quiz or save their own copy. If you edit the quiz later, share a new link.'),
      field,
      onlyHere && h('p', { class: 'caution' }, 'This site is only on your computer for now, so the link won\'t open for other people until the site is online.'),
      h('div', { class: 'actions' }, copy, h('button', {}, 'Close'))));
  document.body.append(dialog);
  dialog.showModal();
  copy.focus();
}
