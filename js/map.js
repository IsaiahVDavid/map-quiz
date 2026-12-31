// The zoomable world map, with small close-up maps of island regions under it.
// Countries are shapes; small countries and cities are pins that keep their
// size on screen. Island countries also have a dotted outline of their sea zone.
// Sizes and areas of the small maps are set in config.js.

const SHAPES = topojson.feature(GEO.atlas, GEO.atlas.objects.countries).features;

function isInside(area, { lat, lon }) {
  const fromWest = (((lon - area.west) % 360) + 360) % 360;
  return fromWest <= area.east - area.west && lat >= area.south && lat <= area.north;
}

const ViewLock = {
  KEY: 'map-quiz.view-locked',
  get() { try { return localStorage.getItem(this.KEY) === '1'; } catch { return false; } },
  set(on) { try { localStorage.setItem(this.KEY, on ? '1' : '0'); } catch { /* only lasts for this page */ } },
};

/** The biggest single piece of a country, e.g. France without French Guiana. */
const mainlands = new Map();
function mainland(id) {
  if (!mainlands.has(id)) {
    const pieces = SHAPES.filter((s) => s.id === id).flatMap(({ geometry: g }) =>
      (g.type === 'Polygon' ? [g.coordinates] : g.coordinates)
        .map((coordinates) => ({ type: 'Polygon', coordinates })));
    mainlands.set(id, d3.greatest(pieces, (p) => d3.geoArea(p)));
  }
  return mainlands.get(id);
}

/** One drawing of the map: shapes, pins, and a ring that marks a hard-to-see place. */
function createLayer(parent, projection, label) {
  const path = d3.geoPath(projection);
  const svg = d3.select(parent).append('svg').attr('class', 'map').attr('role', 'img').attr('aria-label', label);
  const land = svg.append('g');
  const pinGroup = svg.append('g');
  const ring = svg.append('circle').attr('class', 'ring').attr('r', 15).attr('display', 'none');
  // Sea zones go underneath, so land is always on top.
  const zones = land.append('g').selectAll('path').data(GEO.zones).join('path')
    .attr('class', 'zone').attr('data-id', (d) => d.id);
  const shapes = land.append('g').selectAll('path').data(SHAPES).join('path')
    .attr('class', 'land').attr('data-id', (d) => d.id || null);
  let circles = pinGroup.selectAll('circle');
  let pins = [];
  let ringed = null;

  const layer = {
    svg, path,
    transform: d3.zoomIdentity,
    baseRadius: 0,
    get pins() { return pins; },

    radius(type) {
      const grow = layer.transform.k * 0.25 + layer.baseRadius;
      return type === 'city' ? Math.min(5.5, 3 + grow) : Math.min(7.5, 4 + grow);
    },
    screen({ lon, lat }) {
      return layer.transform.apply(projection([lon, lat]));
    },
    drawShapes() { zones.attr('d', path); shapes.attr('d', path); },
    setPins(list) {
      // Countries first so that a city at the same spot is drawn on top.
      pins = [...list].sort((a, b) => (a.type === 'city') - (b.type === 'city'));
      circles = pinGroup.selectAll('circle').data(pins, (d) => d.id).join('circle')
        .attr('data-id', (d) => d.id).order();
      layer.move();
    },
    /** Reposition everything after a zoom or resize. */
    move() {
      land.attr('transform', layer.transform);
      circles.each(function (d) {
        const [x, y] = layer.screen(d);
        d3.select(this).attr('cx', x).attr('cy', y).attr('r', layer.radius(d.type));
      });
      layer.ring(ringed);
    },
    paint(stateOf) {
      zones.attr('class', (d) => `zone ${stateOf(d.id) || ''}`);
      shapes.attr('class', (d) => `land ${(d.id && stateOf(d.id)) || ''}`);
      circles.attr('class', (d) => `pin ${d.type} ${stateOf(d.id) || ''}`);
    },
    ring(place) {
      ringed = place;
      let show = Boolean(place);
      if (place && !pins.some((p) => p.id === place.id)) {
        // Shapes only need the ring while they are small on screen.
        const shape = SHAPES.find((s) => s.id === place.id);
        show = Boolean(shape) && path.area(shape) * layer.transform.k ** 2 < 260;
      }
      ring.attr('display', show ? null : 'none');
      if (!show) return;
      const [x, y] = layer.screen(place);
      ring.attr('cx', x).attr('cy', y);
    },
    /** Everything the pointer could mean: close pins first, then the shape underneath. */
    idsAt(event) {
      const [x, y] = d3.pointer(event, svg.node());
      const shapeId = event.target.dataset?.id;
      const reach = shapeId ? 3 : 14; // forgiving when a pin sits in open sea
      const near = pins
        .map((p) => {
          const [px, py] = layer.screen(p);
          return { p, d: Math.hypot(px - x, py - y) };
        })
        .filter(({ p, d }) => d <= layer.radius(p.type) + reach)
        .sort((a, b) => a.d - b.d);
      const ids = near.filter(({ d }) => d <= near[0].d + 1).map(({ p }) => p.id);
      if (shapeId && !ids.includes(shapeId)) ids.push(shapeId);
      return ids;
    },
  };
  return layer;
}

/**
 * onPick(ids, event): ids under the pointer, best match first.
 * tooltip(id): text to show while hovering, or a falsy value for none.
 * onMove(): called whenever places may have moved on screen.
 */
function createMap(container, { onPick, tooltip, onMove = () => {} }) {
  const worldBox = h('div', { class: 'world' });
  const minimapRow = h('div', { class: 'minimaps' });
  container.append(worldBox, minimapRow);
  const view = d3.select(worldBox);

  const projection = d3.geoNaturalEarth1();
  const world = createLayer(worldBox, projection, 'World map');
  // Leaves out most of Antarctica so the rest of the world gets the space.
  const frame = { type: 'MultiPoint', coordinates: [[-180, 0], [180, 0], [0, 84], [0, -57]] };
  let places = [];
  let stateOf = () => '';
  let ringedPlace = null;
  let width = 0, height = 0;
  let locked = ViewLock.get();

  // ---- Small maps ----

  const insets = MAP_SETTINGS.minimaps.map((area) => {
    const insetProjection = d3.geoMercator().rotate([-(area.west + area.east) / 2, 0]);
    const corners = {
      type: 'MultiPoint',
      coordinates: [[area.west, area.south], [area.east, area.north]],
    };
    const box = h('div', { class: 'inset', hidden: true }, h('span', {}, area.name));
    minimapRow.append(box);
    const layer = createLayer(box, insetProjection, `Close-up of the ${area.name}`);
    layer.baseRadius = 1;
    return {
      area, box, layer,
      used: false, // whether the quiz has places here
      draw(scale) {
        const w = Math.round(area.width * scale), tall = Math.round(area.height * scale);
        box.style.width = `${w}px`;
        box.style.height = `${tall}px`;
        layer.svg.attr('viewBox', `0 0 ${w} ${tall}`);
        insetProjection.clipExtent(null).fitSize([w, tall], corners)
          .clipExtent([[-5, -5], [w + 5, tall + 5]]);
        layer.drawShapes();
        layer.move();
      },
    };
  });
  const insetOf = (place) =>
    insets.find((i) => !i.box.hidden && i.layer.pins.some((p) => p.id === place.id));

  function setWorldPins() {
    // Until you zoom in, islands in a small map don't get a crowded pin here too.
    const far = world.transform.k < MAP_SETTINGS.islandPinsZoom;
    world.setPins(places.filter((p) => p.pin && !(far && insetOf(p))));
    world.paint(stateOf);
    drawRing();
  }
  function drawRing() {
    const inset = ringedPlace && insetOf(ringedPlace);
    world.ring(inset ? null : ringedPlace);
    for (const i of insets) i.layer.ring(i === inset ? ringedPlace : null);
  }

  /** Show the small maps this quiz needs, at their set size if the window allows. */
  function placeMinimaps(boxWidth, boxHeight) {
    const { gap, stackBelowWidth, minimapMaxShare, minimapMaxShareStacked } = MAP_SETTINGS;
    const used = insets.filter((i) => i.used);
    const stacked = boxWidth < stackBelowWidth;
    const gaps = gap * (used.length + 1);
    const widths = used.map((i) => i.area.width), heights = used.map((i) => i.area.height);
    const scale = Math.min(1, ...(stacked
      ? [(boxWidth - gap * 2) / d3.max(widths), (boxHeight * minimapMaxShareStacked - gaps) / d3.sum(heights)]
      : [(boxWidth - gaps) / d3.sum(widths), (boxHeight * minimapMaxShare - gap * 2) / d3.max(heights)]));
    // Too small to help (say, a phone with its keyboard open): use normal pins.
    const show = used.length > 0 && scale > 0.38;
    minimapRow.hidden = !show;
    minimapRow.classList.toggle('stacked', stacked);
    minimapRow.style.gap = minimapRow.style.padding = `${gap}px`;
    for (const i of insets) i.box.hidden = !show || !i.used;
    if (show) for (const i of used) i.draw(scale);
  }

  // ---- Zoom and layout ----

  const zoom = d3.zoom().scaleExtent([1, 80]).clickDistance(5)
    .filter((event) => !locked && !event.button && (!event.ctrlKey || event.type === 'wheel')
      && !event.target.closest('.zoom'))
    .on('zoom', (event) => {
      const { islandPinsZoom } = MAP_SETTINGS;
      const crossed = (world.transform.k < islandPinsZoom) !== (event.transform.k < islandPinsZoom);
      world.transform = event.transform;
      world.move();
      if (crossed) setWorldPins();
      tip.classed('show', false);
      onMove();
    });
  view.call(zoom).on('dblclick.zoom', null);

  function layout() {
    const box = container.getBoundingClientRect();
    if (!box.width || !box.height) return;
    // Keep looking at the same spot when the window changes size.
    const center = width && world.transform.k > 1
      ? projection.invert(world.transform.invert([width / 2, height / 2])) : null;

    placeMinimaps(box.width, box.height);
    ({ width, height } = worldBox.getBoundingClientRect());
    world.svg.attr('viewBox', `0 0 ${width} ${height}`);
    projection.fitExtent([[8, 8], [width - 8, height - 4]], frame);
    world.drawShapes();
    setWorldPins();

    zoom.extent([[0, 0], [width, height]])
      .translateExtent([[0, 0], [width, Math.max(height, world.path.bounds({ type: 'Sphere' })[1][1])]]);
    if (center) view.call(zoom.translateTo, ...projection(center));
    else view.call(zoom.transform, d3.zoomIdentity);
  }
  const observer = new ResizeObserver(layout);

  // ---- Pointer ----

  const tip = d3.select(container).append('div').attr('class', 'tip');
  let noteTimer;

  function showTip(text, [x, y], className = '') {
    if (!className && tip.classed('note')) return; // don't replace feedback on a click
    tip.text(text).attr('class', `tip show ${className}`);
    const half = tip.node().offsetWidth / 2 + 6;
    tip.style('left', `${Math.max(half, Math.min(container.clientWidth - half, x))}px`)
      .style('top', `${y < 50 ? y + 50 : y}px`);
  }
  function note(text, position, className) {
    clearTimeout(noteTimer);
    showTip(text, position, `note ${className}`);
    noteTimer = setTimeout(() => tip.attr('class', 'tip'), 1600);
  }

  for (const layer of [world, ...insets.map((i) => i.layer)]) {
    layer.svg
      .on('click', (event) => {
        const ids = layer.idsAt(event);
        if (ids.length) onPick(ids, event);
      })
      .on('pointermove', (event) => {
        if (event.pointerType === 'touch') return;
        const ids = layer.idsAt(event);
        layer.svg.classed('pointing', ids.length > 0);
        const text = ids.length ? tooltip(ids[0]) : '';
        if (text) showTip(text, d3.pointer(event, container));
        else if (!tip.classed('note')) tip.classed('show', false);
      })
      .on('pointerleave', () => { if (!tip.classed('note')) tip.classed('show', false); });
  }

  // ---- Moving around ----

  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

  /** Where a place is drawn right now, in a small map if it has one. */
  function screenOf(place) {
    const inset = insetOf(place);
    if (!inset) return world.screen(place);
    const [x, y] = inset.layer.screen(place);
    const from = inset.box.getBoundingClientRect(), to = container.getBoundingClientRect();
    return [from.left - to.left + x, from.top - to.top + y];
  }

  /** Bring a place into view. Returns how long the move takes, in ms. */
  function focus(place, closeUp = false) {
    if (locked || insetOf(place)) return 0;
    const [sx, sy] = world.screen(place);
    const visible = sx > 30 && sy > 30 && sx < width - 30 && sy < height - 30;
    if (visible && !closeUp) return 0;
    const [x, y] = projection([place.lon, place.lat]);
    const k = closeUp ? Math.max(world.transform.k, 5) : world.transform.k;
    const time = calm ? 0 : 500;
    view.transition().duration(time).call(
      zoom.transform,
      d3.zoomIdentity.translate(width / 2, height / 2).scale(k).translate(-x, -y)
    );
    return time;
  }
  const reset = () => view.transition().duration(calm ? 0 : 300).call(zoom.transform, d3.zoomIdentity);
  const zoomBy = (factor) => view.transition().duration(200).call(zoom.scaleBy, factor);

  const zoomIn = h('button', { 'aria-label': 'Zoom in', onclick: () => zoomBy(1.8) }, '+');
  const zoomOut = h('button', { 'aria-label': 'Zoom out', onclick: () => zoomBy(1 / 1.8) }, '−');
  const lock = h('button', { class: 'wide', onclick: () => { ViewLock.set(!locked); setLocked(!locked); } });
  const whole = h('button', { class: 'wide', onclick: reset }, 'World');

  function setLocked(on) {
    locked = on;
    lock.textContent = on ? 'Unlock view' : 'Lock view';
    lock.title = on ? 'Allow zooming and moving the map' : 'Keep the whole world in view';
    for (const button of [zoomIn, zoomOut, whole]) button.hidden = on;
    worldBox.classList.toggle('locked', on);
    if (on) reset();
  }
  worldBox.append(h('div', { class: 'zoom' }, zoomIn, zoomOut, whole, lock));

  layout();
  setLocked(locked);
  observer.observe(container);

  return {
    /** Tell the map which places matter: a list from locate(). */
    setPlaces(list) {
      places = list;
      let changed = false;
      for (const i of insets) {
        const pins = list.filter((p) => isInside(i.area, p) && (p.pin || i.area.extraPins.includes(p.id)));
        if (i.used !== pins.length > 0) changed = true;
        i.used = pins.length > 0;
        i.layer.setPins(pins);
      }
      if (changed) layout();
      else setWorldPins();
    },
    /** Colour every place with a state name returned by getState(id). */
    paint(getState) {
      stateOf = getState;
      world.paint(stateOf);
      for (const i of insets) i.layer.paint(stateOf);
    },
    /** Draw attention to a place that may be tiny, or pass null to stop. */
    ring(place) { ringedPlace = place; drawRing(); },
    /** The space a place takes up on screen: its middle, top and bottom. */
    extentOf(place) {
      const [x, y] = screenOf(place);
      const around = { x, top: y - 18, bottom: y + 18 }; // room for a pin and its ring
      if (insetOf(place) || world.pins.some((p) => p.id === place.id)) return around;
      const [[x0, y0], [x1, y1]] = world.path.bounds(mainland(place.id))
        .map((p) => world.transform.apply(p));
      if (y1 - y0 < 30 && x1 - x0 < 30) return around;
      return { x: (x0 + x1) / 2, top: y0, bottom: y1 };
    },
    /** Short message at the pointer, e.g. the name of a wrong guess. */
    noteAt(event, text) { note(text, d3.pointer(event, container), 'wrong'); },
    /** Go to a place and show its name there. */
    pointOut(place, text) {
      const wait = focus(place, true);
      clearTimeout(noteTimer);
      noteTimer = setTimeout(() => note(text, screenOf(place), ''), wait + 30);
    },
    focus,
    reset,
    destroy() { observer.disconnect(); clearTimeout(noteTimer); view.interrupt(); },
  };
}

/** Where a quiz item sits on the map, and whether it needs a pin. */
function locate(item) {
  const { lat, lon, pin } = item.type === 'city' ? { ...item, pin: true } : Places.byCode.get(item.id);
  return { id: item.id, type: item.type, lat, lon, pin };
}
