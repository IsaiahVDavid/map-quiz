// The zoomable world map. Countries are shapes; small countries and cities are
// pins that keep their size on screen while you zoom. Small island regions get
// close-up boxes along the bottom that move with the map.

const SHAPES = topojson.feature(GEO.atlas, GEO.atlas.objects.countries).features;

// Each box covers west→east and south→north (east may cross the date line).
// reach, reachNorth: how far the box may stretch when a quiz has places out there.
// alsoPin: countries big enough to be shapes on the world map, but whose
// islands are still too thin to click comfortably.
// side: which bottom corner of the map the box goes in.
// minScale: pixels per degree below which its pins would run together.
const INSETS = [
  {
    name: 'Pacific Islands', west: 130, east: 194, south: -24, north: 14,
    reach: 215, reachNorth: 24, alsoPin: ['FJ', 'VU', 'SB', 'NC'], side: 'right', minScale: 2.2,
  },
  {
    name: 'Caribbean', west: -65.2, east: -58.8, south: 9.9, north: 19.8,
    reach: -58.8, reachNorth: 19.8, alsoPin: [], side: 'left', minScale: 11,
  },
];
// Zoomed in this far, the real islands are as easy to click as the boxes, so
// the boxes make way for normal pins.
const BOX_MAX_ZOOM = 6;
const BOX_MAX_HEIGHT = 260, BOX_GOOD_HEIGHT = 180;
const WORLD_MIN_SHARE = 0.88; // the world never shrinks below this to fit the boxes
const EDGE = 8;

const degreesEast = (area, lon) => (((lon - area.west) % 360) + 360) % 360;
function isInside(area, { lat, lon }) {
  return degreesEast(area, lon) <= area.reach - area.west && lat >= area.south && lat <= area.reachNorth;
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
  const shapes = land.selectAll('path').data(SHAPES).join('path')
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
    drawShapes() { shapes.attr('d', path); },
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
  container.append(worldBox);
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

  // ---- Island boxes ----

  const insets = INSETS.map((area) => {
    const insetProjection = d3.geoMercator();
    const box = h('div', { class: 'inset', hidden: true }, h('span', {}, area.name));
    worldBox.append(box);
    const layer = createLayer(box, insetProjection, `Close-up of the ${area.name}`);
    layer.baseRadius = 1;
    let corners;
    const inset = {
      area, box, layer,
      used: false,
      aspect: 1,
      east: area.east,
      north: area.north,
      rect: null, // { x, y, w, h } on the unzoomed map, or null if there's no room
      /** Only stretch as far as this quiz needs, so the islands are drawn bigger. */
      fitTo(pins) {
        const furthest = d3.max(pins, (p) => degreesEast(area, p.lon)) ?? 0;
        inset.east = Math.min(area.reach, Math.max(area.east, area.west + furthest + 5));
        const top = d3.max(pins, (p) => p.lat) ?? area.south;
        inset.north = Math.min(area.reachNorth, Math.max(area.north, top + 6));
        corners = {
          type: 'MultiPoint',
          coordinates: [[area.west, area.south], [inset.east, inset.north]],
        };
        insetProjection.clipExtent(null).rotate([-(area.west + inset.east) / 2, 0]);
        const [[x0, y0], [x1, y1]] = layer.path.bounds(corners);
        inset.aspect = (x1 - x0) / (y1 - y0);
        if (inset.rect) inset.draw();
      },
      draw() {
        const { w, h: tall } = inset.rect;
        insetProjection.clipExtent(null).fitSize([w, tall], corners)
          .clipExtent([[-5, -5], [w + 5, tall + 5]]);
        layer.drawShapes();
      },
      /** Follow the world map as it zooms and pans. */
      follow({ k, x, y }) {
        const { rect } = inset;
        box.hidden = !rect || !inset.used || k >= BOX_MAX_ZOOM;
        if (box.hidden) return;
        const w = rect.w * k, tall = rect.h * k;
        box.style.left = `${rect.x * k + x}px`;
        box.style.top = `${rect.y * k + y}px`;
        box.style.width = `${w}px`;
        box.style.height = `${tall}px`;
        layer.svg.attr('viewBox', `0 0 ${w} ${tall}`);
        layer.transform = d3.zoomIdentity.scale(k);
        layer.move();
      },
    };
    inset.fitTo([]);
    return inset;
  });
  const insetOf = (place) =>
    insets.find((i) => !i.box.hidden && i.layer.pins.some((p) => p.id === place.id));

  function setWorldPins() {
    // Islands shown in a box don't need a crowded pin on the main map as well.
    world.setPins(places.filter((p) => p.pin && !insetOf(p)));
    world.paint(stateOf);
    drawRing();
  }
  function drawRing() {
    const inset = ringedPlace && insetOf(ringedPlace);
    world.ring(inset ? null : ringedPlace);
    for (const i of insets) i.layer.ring(i === inset ? ringedPlace : null);
  }

  /** Fit the world on screen, with the island boxes in the bottom corners. */
  function placeWorld(used) {
    const fit = (top, bottom) => projection.fitExtent([[EDGE, top], [width - EDGE, bottom]], frame);
    const yOf = (lat) => projection([0, lat])[1];
    for (const i of insets) i.rect = null;
    fit(EDGE, height - EDGE);
    if (!used.length) return;

    const aspects = d3.sum(used, (i) => i.aspect);
    const biggest = Math.min(BOX_MAX_HEIGHT, (width - EDGE * (used.length + 1)) / aspects);
    const full = yOf(-57) - yOf(84);

    // How far up the map each box may rise without covering land: the left one
    // into the empty South Pacific, the right one up to New Zealand. On narrow
    // screens a box can reach South America, and then has to stay below it.
    const leftOf = (i, tall) => (i.area.side === 'left' ? EDGE : width - EDGE - i.aspect * tall);
    const ceilingOf = (i) => {
      const left = leftOf(i, biggest);
      const meetsLand = left < projection([-60, -50])[0]
        && left + i.aspect * biggest > projection([-82, -20])[0];
      if (meetsLand) return -57;
      return i.area.side === 'left' ? -12 : -48;
    };
    const boxes = used.map((i) => ({ i, share: (yOf(ceilingOf(i)) - yOf(84)) / full }));
    const lowest = d3.max(boxes, (b) => b.share);

    // Shrink the world a little if that's what it takes, but never by much.
    const room = height - EDGE * 3;
    const wanted = Math.min(biggest, BOX_GOOD_HEIGHT);
    const world = Math.max(full * WORLD_MIN_SHARE, Math.min(full, (room - wanted) / lowest));
    const lowestTall = Math.min(biggest, room - world * lowest);
    for (const b of boxes) {
      b.tall = Math.min(biggest, room - world * b.share, Math.max(lowestTall, BOX_GOOD_HEIGHT));
    }
    const readable = boxes.every(({ i, tall }) =>
      (i.aspect * tall) / (i.east - i.area.west) >= i.area.minScale);
    if (!readable) return; // too small to help, so the islands keep normal pins

    // Any height left over is split above and below.
    const spare = Math.max(0, (room - world * lowest - lowestTall) / 2);
    fit(EDGE + spare, EDGE + spare + world);
    for (const { i, tall } of boxes) {
      i.rect = { x: leftOf(i, tall), y: height - EDGE - spare - tall, w: i.aspect * tall, h: tall };
    }
  }

  // ---- Zoom and layout ----

  const zoom = d3.zoom().scaleExtent([1, 80]).clickDistance(5)
    .filter((event) => !locked && !event.button && (!event.ctrlKey || event.type === 'wheel')
      && !event.target.closest('.zoom'))
    .on('zoom', (event) => {
      const crossed = (world.transform.k < BOX_MAX_ZOOM) !== (event.transform.k < BOX_MAX_ZOOM);
      world.transform = event.transform;
      for (const i of insets) i.follow(world.transform);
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
    ({ width, height } = box);

    const used = insets.filter((i) => i.used);
    world.svg.attr('viewBox', `0 0 ${width} ${height}`);
    placeWorld(used);
    world.drawShapes();
    for (const i of used) if (i.rect) i.draw();
    for (const i of insets) i.follow(world.transform);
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

  /** Where a place is drawn right now, in a box if it has one. */
  function screenOf(place) {
    const inset = insetOf(place);
    if (!inset) return world.screen(place);
    const [x, y] = inset.layer.screen(place);
    const [left, top] = world.transform.apply([inset.rect.x, inset.rect.y]);
    return [left + x, top + y];
  }

  /** Bring a place into view. Returns how long the move takes, in ms. */
  function focus(place, closeUp = false) {
    if (locked) return 0;
    const inset = insetOf(place);
    const [sx, sy] = screenOf(place);
    const visible = sx > 30 && sy > 30 && sx < width - 30 && sy < height - 30;
    const [mx, my] = world.transform.invert([sx, sy]);
    const behindBox = !inset && insets.some(({ box, rect }) => !box.hidden
      && mx > rect.x && mx < rect.x + rect.w && my > rect.y && my < rect.y + rect.h);
    if (visible && !behindBox && (inset || !closeUp)) return 0;
    const goCloser = !inset && (closeUp || behindBox);
    const k = goCloser ? Math.max(world.transform.k, BOX_MAX_ZOOM) : world.transform.k;
    const time = calm ? 0 : 500;
    view.transition().duration(time).call(
      zoom.transform,
      d3.zoomIdentity.translate(width / 2, height / 2).scale(k).translate(-mx, -my)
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
        const pins = list.filter((p) => isInside(i.area, p) && (p.pin || i.area.alsoPin.includes(p.id)));
        const before = `${i.used} ${i.aspect}`;
        i.used = pins.length > 0;
        i.fitTo(pins);
        i.layer.setPins(pins);
        if (before !== `${i.used} ${i.aspect}`) changed = true;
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
