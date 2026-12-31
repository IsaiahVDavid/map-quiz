// The quiz creator. Every change is saved straight away.

function editorView(root, quiz) {
  const preset = Quizzes.isPreset(quiz.id);
  let selected = null;
  let filter = '';

  const mapBox = h('div', { class: 'map-box' });
  const list = h('ul', { class: 'places' });
  const count = h('p', { class: 'muted count' });
  const results = h('ul', { class: 'results' });
  const [modeSelect, playButton] = playControls(quiz);
  const playLinks = h('div', { class: 'actions' }, modeSelect, playButton);
  const resetSlot = h('div', { class: 'reset' });

  const find = (id) => quiz.items.find((i) => i.id === id);

  function save() {
    Quizzes.save(quiz);
    refreshSummary();
  }

  function refreshSummary() {
    count.textContent = describeQuiz(quiz);
    playButton.disabled = !quiz.items.length;
    resetSlot.replaceChildren(h('button', {
      class: 'link', disabled: !quiz.items.length, onclick: () => shareDialog(quiz),
    }, 'Share quiz'), preset
      ? h('button', {
          class: 'link', disabled: !Quizzes.isEdited(quiz.id),
          onclick: () => {
            if (!confirm('Undo all of your changes to this quiz?')) return;
            Quizzes.remove(quiz.id);
            App.render();
          },
        }, 'Reset to original')
      : h('button', {
          class: 'link danger',
          onclick: () => {
            if (!confirm(`Delete "${quiz.name || 'Untitled quiz'}"?`)) return;
            Quizzes.remove(quiz.id);
            location.hash = '#/';
          },
        }, 'Delete quiz'));
  }

  // ---- Places ----

  function add(place) {
    if (!find(place.id)) {
      quiz.items.push(Places.toItem(place));
      save();
    }
    filter = filterInput.value = '';
    select(place.id);
  }

  function removeItem(item) {
    const index = quiz.items.indexOf(item);
    quiz.items.splice(index, 1);
    if (selected === item.id) selected = null;
    save();
    refresh();
    toast(`Removed ${item.name}`, 'Undo', () => {
      if (find(item.id)) return;
      quiz.items.splice(index, 0, item);
      save();
      if (root.contains(list)) refresh();
    });
  }

  function select(id, moveMap = true) {
    selected = id;
    refresh();
    if (!id) return;
    list.querySelector('.open')?.scrollIntoView({ block: 'nearest' });
    if (moveMap) {
      const item = find(id);
      const place = locate(item);
      map.focus(place, place.pin);
    }
  }

  function refresh() {
    const query = normalize(filter);
    const shown = quiz.items
      .filter((i) => [i.name, ...i.aliases].some((n) => normalize(n).includes(query)))
      .sort((a, b) => a.name.localeCompare(b.name));
    list.replaceChildren(...shown.map(row));
    if (!shown.length) {
      list.append(h('li', { class: 'empty' }, quiz.items.length
        ? 'No places match that filter.'
        : 'Search above or click the map to add your first place.'));
    }
    filterInput.hidden = quiz.items.length < 8;
    drawMap();
  }

  function row(item) {
    const open = item.id === selected;
    return h('li', { class: open ? 'open' : '' },
      h('div', { class: 'row' },
        h('button', {
          class: 'name', 'aria-expanded': String(open),
          onclick: () => select(open ? null : item.id),
        },
          h('span', {}, item.name),
          h('small', {}, item.type === 'city' ? 'City' : item.aliases.slice(0, 3).join(', '))),
        h('button', { class: 'remove', 'aria-label': `Remove ${item.name}`, onclick: () => removeItem(item) }, '×')),
      open && details(item));
  }

  function details(item) {
    const chips = h('div', { class: 'chips' });
    const warning = h('p', { class: 'warning' });

    const nameInput = h('input', {
      value: item.name, maxlength: 80,
      onchange: () => {
        const name = nameInput.value.trim();
        if (!name) { nameInput.value = item.name; return; }
        // The place's usual name still counts as an answer after a rename.
        const usualName = Places.byCode.get(item.id)?.name;
        const others = item.aliases.filter((a) => normalize(a) !== normalize(name));
        if (item.name === usualName && normalize(name) !== normalize(usualName)) others.unshift(usualName);
        item.aliases = others;
        item.name = name;
        save();
        // Update the row heading in place so focus isn't lost.
        nameInput.closest('li').querySelector('.name span').textContent = name;
        drawDetails();
      },
      onkeydown: (e) => { if (e.key === 'Enter') nameInput.blur(); },
    });

    const aliasInput = h('input', {
      placeholder: 'Add another name', maxlength: 80,
      onkeydown: (e) => {
        if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addAlias(); }
      },
      onblur: () => addAlias(),
    });

    function addAlias() {
      const alias = aliasInput.value.trim();
      aliasInput.value = '';
      if (!alias) return;
      if ([item.name, ...item.aliases].some((n) => normalize(n) === normalize(alias))) {
        toast(`"${alias}" is already accepted for ${item.name}.`);
        return;
      }
      item.aliases.push(alias);
      save();
      drawDetails();
    }

    function drawDetails() {
      chips.replaceChildren(...item.aliases.map((alias) =>
        h('span', { class: 'chip' }, alias,
          h('button', {
            'aria-label': `Remove the name ${alias}`,
            onclick: () => {
              item.aliases = item.aliases.filter((a) => a !== alias);
              save();
              drawDetails();
            },
          }, '×'))));
      const mine = new Set([item.name, ...item.aliases].map(normalize));
      const clash = quiz.items.find((o) =>
        o !== item && [o.name, ...o.aliases].some((n) => mine.has(normalize(n))));
      warning.textContent = clash
        ? `${clash.name} accepts one of the same names, so typing it will count for both.` : '';
    }

    drawDetails();
    return h('div', { class: 'details' },
      h('label', {}, 'Name shown in the quiz', nameInput),
      h('label', {}, 'Other accepted answers', aliasInput),
      chips, warning);
  }

  // ---- Search ----

  const searchInput = h('input', {
    type: 'search', placeholder: 'Search countries and cities', 'aria-label': 'Search for a place to add',
    oninput: drawResults,
    onkeydown: (e) => {
      if (e.key === 'Enter') results.querySelector('button:not(:disabled)')?.click();
      if (e.key === 'Escape') { searchInput.value = ''; drawResults(); }
    },
  });

  function drawResults() {
    const found = Places.search(searchInput.value);
    results.replaceChildren(...found.map((place) => {
      const added = Boolean(find(place.id));
      const country = place.type === 'city' ? Places.byCode.get(place.cc)?.name : '';
      const where = place.type === 'country' ? 'Country' : [place.state, country].filter(Boolean).join(', ');
      return h('li', {}, h('button', {
        disabled: added,
        onclick: () => { add(place); searchInput.value = ''; drawResults(); searchInput.focus(); },
      }, h('span', {}, place.name), h('small', {}, added ? 'Already added' : where)));
    }));
    if (!found.length && normalize(searchInput.value)) {
      results.append(h('li', { class: 'empty' }, 'No country, or city over 50,000 people, has that name.'));
    }
  }

  const filterInput = h('input', {
    type: 'search', class: 'filter', placeholder: 'Filter this list', 'aria-label': 'Filter this list',
    oninput: () => { filter = filterInput.value; refresh(); },
  });

  const nameInput = h('input', {
    class: 'title', value: quiz.name, placeholder: 'Name your quiz', 'aria-label': 'Quiz name', maxlength: 80,
    oninput: () => { quiz.name = nameInput.value; save(); },
  });

  // ---- Map ----

  function drawMap() {
    const cities = quiz.items.filter((i) => i.type === 'city').map(locate);
    map.setPlaces([...Places.countries.map(locate), ...cities]);
    const inQuiz = new Set(quiz.items.map((i) => i.id));
    map.paint((id) => (id === selected ? 'selected' : inQuiz.has(id) ? 'included' : ''));
  }

  root.replaceChildren(
    h('div', { class: 'editor' },
      h('section', { class: 'panel' },
        h('a', { href: '#/', class: 'back' }, '← All quizzes'),
        nameInput,
        h('div', { class: 'search' }, searchInput, results),
        h('div', { class: 'list-head' }, count, filterInput),
        list,
        h('footer', {}, playLinks, resetSlot)),
      mapBox));

  const map = createMap(mapBox, {
    onPick: ([id]) => {
      if (find(id)) select(id, false);
      else if (Places.byCode.has(id)) add(Places.byCode.get(id));
    },
    tooltip: (id) => {
      const item = find(id);
      return item ? item.name : `Add ${Places.byCode.get(id)?.name}`;
    },
  });
  refreshSummary();
  refresh();
  if (!quiz.name) nameInput.focus();

  return () => map.destroy();
}
