// Playing a quiz.
//   click: a name is shown, find it on the map.
//   name:  a place is highlighted, type its name.
//   type:  type as many places as you can, in any order.
// In click and name, three wrong tries reveal the answer, and you then have to
// click or type it to move on.

const MAX_TRIES = 3;
const MODES = { click: 'Find on map', name: 'Type highlighted', type: 'Type all' };
const formatTime = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

/** home: the page the back arrow and results lead to. */
function gameView(root, quiz, mode, home = '#/') {
  const items = new Map(quiz.items.map((i) => [i.id, i]));
  const total = items.size;
  const mixed = new Set(quiz.items.map((i) => i.type)).size > 1;
  const oneByOne = mode !== 'type';
  const results = new Map(); // id -> wrong tries before it was found (MAX_TRIES = missed)
  const queue = oneByOne ? d3.shuffle([...items.keys()]) : [];
  let target = null, tries = 0, seconds = 0, finished = false;

  const mapBox = h('div', { class: 'map-box' });
  const prompt = h('div', { class: 'prompt' });
  const progress = h('span', { class: 'stat' });
  const clock = h('span', { class: 'stat' }, '0:00');

  const found = () => [...results.values()].filter((t) => t < MAX_TRIES).length;

  const stateOf = (id) => {
    if (!items.has(id)) return 'off';
    if (results.has(id)) return `try${results.get(id)}`;
    if (id === target && tries >= MAX_TRIES) return 'flash';
    if (id === target && mode === 'name') return 'asked';
    return '';
  };

  function update() {
    map.paint(stateOf);
    const marked = target && (mode === 'name' || tries >= MAX_TRIES);
    map.ring(marked ? locate(items.get(target)) : null);
    placeBubble();
    progress.textContent = `${oneByOne && !finished ? results.size : found()} / ${total}`;
  }

  // ---- One place at a time (click and name modes) ----

  function nextTarget() {
    target = queue.pop() ?? null;
    tries = 0;
    if (!target) return finish();
    const item = items.get(target);
    const city = mixed && item.type === 'city';
    if (mode === 'name') {
      answerInput.value = '';
      answerInput.placeholder = city ? "Type this city's name" : `Type this ${item.type}'s name`;
      map.focus(locate(item));
    } else {
      prompt.replaceChildren(
        h('span', { class: 'ask' }, city ? 'Click on the city ' : 'Click on '),
        h('strong', {}, item.name));
    }
  }

  function correct() {
    results.set(target, tries);
    nextTarget();
    update();
  }

  function wrong() {
    tries = Math.min(tries + 1, MAX_TRIES);
    if (tries === MAX_TRIES) map.focus(locate(items.get(target)));
    update();
  }

  function clicked(ids, event) {
    if (finished || mode !== 'click') return;
    if (ids.includes(target)) return correct();
    const other = ids.find((id) => items.has(id));
    if (!other) return; // places outside the quiz don't count against you
    map.noteAt(event, `That's ${items.get(other).name}`);
    wrong();
  }

  // ---- Typing ----

  // Name mode keeps the answer box right next to the highlighted place.
  const bubble = h('div', { class: 'bubble', hidden: true });

  function placeBubble() {
    bubble.hidden = mode !== 'name' || !target;
    if (bubble.hidden) return;
    const { x, top, bottom } = map.extentOf(locate(items.get(target)));
    const gap = 12, edge = 8;
    const { clientWidth, clientHeight } = mapBox;
    const { offsetWidth, offsetHeight } = bubble;
    // Above the place if it fits, otherwise below, otherwise as high as possible.
    const above = top - gap - offsetHeight;
    const below = bottom + gap;
    const side = above >= edge ? 'above' : below + offsetHeight <= clientHeight - edge ? 'below' : 'over';
    const wanted = { above, below, over: edge }[side];
    const y = Math.max(edge, Math.min(clientHeight - offsetHeight - edge, wanted));
    const left = Math.max(edge, Math.min(clientWidth - offsetWidth - edge, x - offsetWidth / 2));
    bubble.className = `bubble ${side}`;
    bubble.style.left = `${left}px`;
    bubble.style.top = `${y}px`;
    const arrow = Math.max(16, Math.min(offsetWidth - 16, x - left));
    bubble.style.setProperty('--arrow', `${arrow}px`);
  }

  const answers = new Map(); // normalized name -> ids that accept it
  for (const item of quiz.items) {
    for (const key of new Set([item.name, ...item.aliases].map(normalize))) {
      if (key) answers.set(key, [...(answers.get(key) || []), item.id]);
    }
  }
  const hint = h('span', { class: 'hint', 'aria-live': 'polite' });
  const answerInput = h('input', {
    class: 'answer', placeholder: 'Type a place name', 'aria-label': 'Type a place name',
    autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false',
    oninput: () => { if (mode === 'type') checkAny(false); },
    onkeydown: (e) => {
      if (e.key !== 'Enter') return;
      if (mode === 'type') checkAny(true);
      else checkTarget();
    },
  });

  function say(text, kind = '') {
    hint.textContent = text;
    hint.className = `hint ${kind}`;
  }

  /** Name mode: is this the highlighted place? */
  function checkTarget() {
    const key = normalize(answerInput.value);
    if (finished || !key) return;
    const { name } = items.get(target);
    if (answers.get(key)?.includes(target)) {
      prompt.replaceChildren(h('strong', { class: 'got' }, `✓ ${name}`));
      say('');
      return correct();
    }
    const typed = answerInput.value.trim();
    wrong();
    const left = MAX_TRIES - tries;
    say(left ? `Not ${typed}. ${left} ${left === 1 ? 'try' : 'tries'} left`
      : `It's ${name}. Type it to continue`, 'wrong');
    if (left) answerInput.select();
    else answerInput.value = '';
    placeBubble();
  }

  /** Type mode: does this match any place that's still left? */
  function checkAny(enterPressed) {
    if (finished) return;
    say('');
    const key = normalize(answerInput.value);
    if (!key) return;
    const matches = answers.get(key) || [];
    const fresh = matches.filter((id) => !results.has(id));
    if (!fresh.length) {
      if (enterPressed) {
        say(matches.length ? `You already have ${items.get(matches[0]).name}` : 'No match');
        answerInput.select();
      }
      return;
    }
    if (!enterPressed) {
      // "Niger" could be the start of "Nigeria", so wait for Enter.
      for (const [other, ids] of answers) {
        if (other !== key && other.startsWith(key) && ids.some((id) => !results.has(id) && !fresh.includes(id))) {
          say(`Press Enter for ${items.get(fresh[0]).name}`);
          return;
        }
      }
    }
    for (const id of fresh) results.set(id, 0);
    say(`✓ ${fresh.map((id) => items.get(id).name).join(', ')}`, 'right');
    answerInput.value = '';
    if (results.size === total) finish();
    update();
  }

  // ---- End of the game ----

  function finish() {
    if (finished) return;
    finished = true;
    clearInterval(timer);
    target = null;
    for (const id of items.keys()) if (!results.has(id)) results.set(id, MAX_TRIES);
    update();

    // Part marks when going one by one: 3 points first try, then 2, 1 and 0.
    const points = [...results.values()].reduce((sum, t) => sum + (MAX_TRIES - t), 0);
    const percent = Math.floor((points / (total * MAX_TRIES)) * 100);
    const missed = [...items.values()].filter((i) => results.get(i.id) === MAX_TRIES)
      .sort((a, b) => a.name.localeCompare(b.name));

    map.reset();
    prompt.replaceChildren(h('strong', {}, `Finished: ${percent}%`));
    endButton.replaceWith(h('button', { class: 'primary', onclick: () => App.render() }, 'Play again'));
    const card = h('section', { class: 'results-card', 'aria-label': 'Results' },
      h('button', { class: 'close', 'aria-label': 'Close results', onclick: () => card.remove() }, '×'),
      h('p', { class: 'score' }, `${percent}%`),
      h('p', {}, `${found()} of ${total} found in ${formatTime(seconds)}`),
      missed.length > 0 && h('details', {},
        h('summary', {}, `${missed.length} missed`),
        h('ul', {}, missed.map((i) => h('li', {},
          h('button', { class: 'link', onclick: () => map.pointOut(locate(i), i.name) }, i.name))))));
    mapBox.append(card);
  }

  const endButton = h('button', { class: 'end', onclick: finish }, 'Give up');

  root.replaceChildren(
    h('div', { class: 'game' },
      h('header', {},
        h('a', { href: home, class: 'back', 'aria-label': 'Back' }, '←'),
        prompt,
        h('div', { class: 'stats' }, progress, clock, endButton)),
      mapBox));

  if (mode === 'type') prompt.replaceChildren(answerInput, hint);
  if (mode === 'name') {
    prompt.replaceChildren(h('span', { class: 'ask' }, 'Name the highlighted place'));
    bubble.append(hint, answerInput);
    mapBox.append(bubble);
    // Clicking the map shouldn't stop you typing.
    mapBox.addEventListener('click', () => { if (!finished) answerInput.focus({ preventScroll: true }); });
  }

  const map = createMap(mapBox, {
    onPick: clicked,
    tooltip: (id) => (results.has(id) ? items.get(id).name : ''),
    onMove: () => { if (target) placeBubble(); },
  });
  map.setPlaces(quiz.items.map(locate));

  const timer = setInterval(() => { clock.textContent = formatTime(++seconds); }, 1000);

  if (oneByOne) nextTarget();
  update();
  if (mode !== 'click') answerInput.focus({ preventScroll: true });

  return () => { clearInterval(timer); map.destroy(); };
}
