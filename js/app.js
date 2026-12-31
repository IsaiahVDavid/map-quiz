// Home page and page switching. Pages live at #/, #/edit/<id>, #/play/<id>/<mode>
// and #/share/<quiz packed into text>/<mode>.

const LastMode = {
  KEY: 'map-quiz.mode',
  get() {
    try {
      const mode = localStorage.getItem(this.KEY);
      return Object.hasOwn(MODES, mode) ? mode : 'click';
    } catch { return 'click'; }
  },
  set(mode) { try { localStorage.setItem(this.KEY, mode); } catch { /* just not remembered */ } },
};

/** A dropdown of game modes and a Play button. The last mode used is preselected. */
function playControls(quiz, base = `#/play/${quiz.id}`) {
  const last = LastMode.get();
  const select = h('select', { 'aria-label': 'Game mode' },
    Object.entries(MODES).map(([mode, label]) =>
      h('option', { value: mode, selected: mode === last }, label)));
  const play = h('button', {
    class: 'primary', disabled: !quiz.items.length,
    onclick: () => {
      LastMode.set(select.value);
      location.hash = `${base}/${select.value}`;
    },
  }, 'Play');
  return [select, play];
}

function homeView(root) {
  const card = (quiz) => h('li', { class: 'quiz' },
    h('div', {},
      h('h3', {}, quiz.name || 'Untitled quiz'),
      h('p', { class: 'muted' }, describeQuiz(quiz) + (Quizzes.isEdited(quiz.id) ? ' · edited' : ''))),
    h('div', { class: 'actions' },
      ...playControls(quiz),
      h('a', { class: 'button', href: `#/edit/${quiz.id}` }, 'Edit'),
      h('button', { disabled: !quiz.items.length, onclick: () => shareDialog(quiz) }, 'Share')));

  const all = Quizzes.list();
  const mine = all.filter((q) => !Quizzes.isPreset(q.id));
  root.replaceChildren(
    h('div', { class: 'home' },
      h('header', {},
        h('h1', {}, 'Map Quiz'),
        h('a', { class: 'button primary', href: `#/edit/new` }, 'Create a quiz')),
      h('h2', {}, 'Ready to play'),
      h('ul', { class: 'quizzes' }, all.filter((q) => Quizzes.isPreset(q.id)).map(card)),
      h('h2', {}, 'Your quizzes'),
      mine.length
        ? h('ul', { class: 'quizzes' }, mine.map(card))
        : h('p', { class: 'muted' }, 'Quizzes you create are saved in this browser and show up here.'),
      h('footer', { class: 'muted' },
        'Map: Natural Earth. Cities: ',
        h('a', { href: 'https://www.geonames.org/' }, 'GeoNames'), ' (CC BY 4.0). Countries: ',
        h('a', { href: 'https://github.com/mledoze/countries' }, 'mledoze/countries'), ' (ODbL). Dotted sea zones are approximate, not official borders.')));
}

/** What someone sees when they open a shared link. quiz is null if the link is broken. */
function sharedView(root, quiz, base) {
  const saveCopy = () => {
    const copy = { ...quiz, id: Quizzes.blank().id };
    Quizzes.save(copy);
    location.hash = `#/edit/${copy.id}`;
  };
  root.replaceChildren(h('div', { class: 'home shared' }, quiz
    ? [
        h('p', { class: 'muted' }, 'Someone shared a quiz with you'),
        h('h1', {}, quiz.name || 'Untitled quiz'),
        h('p', { class: 'muted' }, describeQuiz(quiz)),
        h('div', { class: 'actions' }, playControls(quiz, base)),
        h('p', {}, h('button', { class: 'link', onclick: saveCopy }, 'Save a copy to edit')),
      ]
    : [
        h('h1', {}, "This link doesn't work"),
        h('p', {}, 'Part of it may be missing. Ask for the link again and copy all of it.'),
      ],
  h('p', {}, h('a', { href: '#/' }, 'All quizzes'))));
}

const App = (() => {
  const root = document.getElementById('app');
  let cleanup = null;
  let visit = 0;

  function render() {
    cleanup?.();
    cleanup = null;
    const thisVisit = ++visit;
    const [page, id, mode] = location.hash.replace(/^#\/?/, '').split('/');
    if (page === 'edit' && id === 'new') {
      // Not saved until something is added, so backing out leaves nothing behind.
      const quiz = Quizzes.blank();
      history.replaceState(null, '', `#/edit/${quiz.id}`);
      cleanup = editorView(root, quiz);
      return;
    }
    if (page === 'share') {
      Share.decode(id || '').then((quiz) => {
        if (thisVisit !== visit) return; // moved on while it was unpacking
        const base = `#/share/${id}`;
        if (quiz && Object.hasOwn(MODES, mode)) cleanup = gameView(root, quiz, mode, base);
        else sharedView(root, quiz, base);
      });
      return;
    }
    const quiz = id && Quizzes.get(id);
    if (page === 'edit' && quiz) cleanup = editorView(root, quiz);
    else if (page === 'play' && quiz?.items.length) cleanup = gameView(root, quiz, Object.hasOwn(MODES, mode) ? mode : 'click');
    else homeView(root);
  }

  window.addEventListener('hashchange', render);
  return { render };
})();

App.render();
