// Shared helpers, the list of known places, and saving/loading quizzes.

/** Build a DOM element: h('button', { class: 'x', onclick: fn }, 'text', child) */
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'value') el.value = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

let toastTimer;
function toast(message, actionLabel, action) {
  const box = document.getElementById('toast');
  const hide = () => box.classList.remove('show');
  box.replaceChildren(
    message,
    actionLabel ? h('button', { onclick: () => { hide(); action(); } }, actionLabel) : ''
  );
  box.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hide, actionLabel ? 7000 : 3500);
}

/** Reduce a name to the form used for comparing answers. */
function normalize(text) {
  return text
    .normalize('NFD').replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[.'’‘ʻʼ`]/g, '')
    .replace(/ı/g, 'i').replace(/ø/g, 'o').replace(/ł/g, 'l').replace(/đ/g, 'd')
    .replace(/ß/g, 'ss').replace(/æ/g, 'ae')
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
    .replace(/^the /, '')
    .replace(/\bsaint\b/g, 'st');
}

const Places = (() => {
  const countries = GEO.countries.map((c) => ({ ...c, id: c.code, type: 'country' }));
  const byCode = new Map(countries.map((c) => [c.code, c]));
  let searchable = null;

  function cityFromRow([id, name, cc, lat, lon, population, state, aliases = []]) {
    return { id: 'c' + id, type: 'city', name, aliases, cc, lat, lon, population, state };
  }

  function search(query, limit = 12) {
    const q = normalize(query);
    if (!q) return [];
    // Countries come first, then cities from largest to smallest.
    searchable ||= [...countries, ...GEO.cities.map(cityFromRow)]
      .map((place) => ({ place, keys: [place.name, ...place.aliases].map(normalize) }));
    const exact = [], starts = [], contains = [];
    for (const { place, keys } of searchable) {
      if (keys.includes(q)) exact.push(place);
      else if (keys.some((k) => k.startsWith(q))) starts.push(place);
      else if (keys.some((k) => k.includes(' ' + q))) contains.push(place);
    }
    return [...exact, ...starts, ...contains].slice(0, limit);
  }

  /** The copy of a place that is stored in a quiz, free to be edited. */
  function toItem(place) {
    const item = { id: place.id, type: place.type, name: place.name, aliases: [...place.aliases] };
    if (place.type === 'city') Object.assign(item, { cc: place.cc, lat: place.lat, lon: place.lon });
    return item;
  }

  function city(geonamesId) {
    const row = GEO.cities.find((r) => r[0] === geonamesId);
    return row && cityFromRow(row);
  }

  return { countries, byCode, city, search, toItem };
})();

const Quizzes = (() => {
  const KEY = 'map-quiz.quizzes';
  const presets = {
    'un-members': () => ({
      id: 'un-members',
      name: 'UN member states',
      items: Places.countries.filter((c) => c.un).map(Places.toItem),
    }),
  };

  function readSaved() {
    try {
      return JSON.parse(localStorage.getItem(KEY)) || {};
    } catch {
      return {};
    }
  }
  function writeSaved(saved) {
    try {
      localStorage.setItem(KEY, JSON.stringify(saved));
    } catch {
      toast('Your changes could not be saved in this browser.');
    }
  }

  const isPreset = (id) => Object.hasOwn(presets, id);
  const isEdited = (id) => isPreset(id) && Object.hasOwn(readSaved(), id);

  function get(id) {
    const saved = readSaved();
    if (Object.hasOwn(saved, id)) return saved[id];
    return isPreset(id) ? presets[id]() : null;
  }
  function list() {
    const saved = readSaved();
    return [
      ...Object.keys(presets).map(get),
      ...Object.values(saved).filter((q) => !isPreset(q.id)),
    ];
  }
  function save(quiz) {
    writeSaved({ ...readSaved(), [quiz.id]: quiz });
  }
  /** Deletes a custom quiz, or puts a preset back to its original version. */
  function remove(id) {
    const saved = readSaved();
    delete saved[id];
    writeSaved(saved);
  }
  const blank = () => ({ id: 'q' + Date.now().toString(36), name: '', items: [] });

  return { get, list, save, remove, blank, isPreset, isEdited };
})();

function describeQuiz(quiz) {
  const cities = quiz.items.filter((i) => i.type === 'city').length;
  const countries = quiz.items.length - cities;
  const parts = [];
  if (countries) parts.push(`${countries} ${countries === 1 ? 'country' : 'countries'}`);
  if (cities) parts.push(`${cities} ${cities === 1 ? 'city' : 'cities'}`);
  return parts.join(', ') || 'No places yet';
}
