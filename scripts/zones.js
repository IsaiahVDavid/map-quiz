// Works out an approximate sea zone for each small island country, so that its
// scattered islands can be drawn as one shape: everywhere within 200 nautical
// miles of its land, split halfway where two countries are closer than that.
// These are computed from coastlines. They are not official maritime borders.
const topojson = require('topojson-client');
const atlas = require('world-atlas/countries-10m.json'); // the 50m map lacks some atolls

const ISLANDS = [
  // Pacific
  'FJ', 'VU', 'SB', 'NC', 'PW', 'FM', 'MH', 'NR', 'KI', 'TV', 'WS', 'TO',
  'NU', 'CK', 'AS', 'WF', 'PF', 'GU', 'MP', 'PN',
  // Caribbean and Atlantic
  'KN', 'AG', 'DM', 'LC', 'VC', 'BB', 'GD', 'TT', 'AI', 'MS', 'VG', 'VI',
  'CW', 'AW', 'BS', 'TC', 'KY', 'BM', 'CV', 'ST',
  // Indian Ocean
  'MV', 'SC', 'MU', 'KM',
];
// Inhabited atolls missing from the coastline data, as [longitude, latitude].
const EXTRA_ISLANDS = {
  FM: [[139.7, 10.0], [140.4, 8.1], [143.0, 6.7], [143.9, 7.4], [144.5, 8.6], [147.0, 7.4]], // Ulithi to Satawal
  PW: [[132.2, 5.3], [131.2, 3.0]], // Sonsorol, Tobi
};
const REACH = 370; // km, 200 nautical miles
const STEP = 0.2; // degrees between sample points
const BIN = 4; // degrees; must be wider than REACH at these latitudes

const wrap = (lon) => ((((lon + 180) % 360) + 360) % 360) - 180;
const toVector = (lon, lat) => {
  const l = (lon * Math.PI) / 180, p = (lat * Math.PI) / 180;
  return [Math.cos(p) * Math.cos(l), Math.cos(p) * Math.sin(l), Math.sin(p)];
};
const toKm = (dot) => Math.acos(Math.min(1, dot)) * 6371;

/** Drop points that are within `tolerance` of the line between their neighbours. */
function simplify(points, tolerance) {
  if (points.length < 3) return points;
  const [a, b] = [points[0], points[points.length - 1]];
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const length = Math.hypot(dx, dy);
  let far = 0, at = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const [px, py] = [points[i][0] - a[0], points[i][1] - a[1]];
    const d = length ? Math.abs(px * dy - py * dx) / length : Math.hypot(px, py);
    if (d > far) { far = d; at = i; }
  }
  if (far <= tolerance) return [a, b];
  return [...simplify(points.slice(0, at + 1), tolerance).slice(0, -1), ...simplify(points.slice(at), tolerance)];
}

module.exports = async function buildZones(codeByNumber) {
  const { contours, geoArea } = await import('d3');

  // Coastline points of every country, thinned out and grouped into bins.
  const bins = new Map();
  const coast = new Map();
  for (const f of topojson.feature(atlas, atlas.objects.countries).features) {
    const code = codeByNumber.get(f.id) || `other:${f.properties.name}`;
    const extra = EXTRA_ISLANDS[code] || [];
    const seen = new Set();
    const polygons = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    for (const [lon, lat] of [...polygons.flat(2), ...extra]) {
      const key = `${Math.round(lon / 0.05)},${Math.round(lat / 0.05)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const bin = `${Math.floor((wrap(lon) + 180) / BIN)},${Math.floor((lat + 90) / BIN)}`;
      if (!bins.has(bin)) bins.set(bin, []);
      bins.get(bin).push({ code, v: toVector(lon, lat) });
      if (!coast.has(code)) coast.set(code, []);
      coast.get(code).push([lon, lat]);
    }
  }

  const columns = 360 / BIN;
  function nearby(lon, lat) {
    const x = Math.floor((wrap(lon) + 180) / BIN), y = Math.floor((lat + 90) / BIN);
    const found = [];
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      found.push(...(bins.get(`${(x + i + columns) % columns},${y + j}`) || []));
    }
    return found;
  }

  const zones = [];
  for (const code of ISLANDS) {
    const points = coast.get(code);
    if (!points) { console.warn(`No coastline for ${code}`); continue; }

    // Longitudes are measured from one of the islands, to cross the date line safely.
    const origin = points[0][0];
    const xs = points.map(([lon]) => wrap(lon - origin)), ys = points.map(([, lat]) => lat);
    const x0 = Math.min(...xs) - BIN, y0 = Math.min(...ys) - BIN;
    const w = Math.ceil((Math.max(...xs) + BIN - x0) / STEP), tall = Math.ceil((Math.max(...ys) + BIN - y0) / STEP);

    // Positive inside the zone, negative outside, zero on its edge.
    const values = new Array(w * tall);
    let cell = null, close = [];
    for (let j = 0; j < tall; j++) for (let i = 0; i < w; i++) {
      const lon = origin + x0 + (i + 0.5) * STEP, lat = y0 + (j + 0.5) * STEP;
      const here = `${Math.floor((wrap(lon) + 180) / BIN)},${Math.floor((lat + 90) / BIN)}`;
      if (here !== cell) { cell = here; close = nearby(lon, lat); }
      const p = toVector(lon, lat);
      let own = -1, other = -1; // cosines, so bigger means closer
      for (const { code: c, v } of close) {
        const dot = p[0] * v[0] + p[1] * v[1] + p[2] * v[2];
        if (c === code) { if (dot > own) own = dot; } else if (dot > other) other = dot;
      }
      const d = toKm(own);
      values[j * w + i] = Math.min(REACH - d, (toKm(other) - d) / 2);
    }

    const { coordinates } = contours().size([w, tall]).thresholds([0])(values)[0];
    const polygons = coordinates.map((rings) => rings.slice(0, 1).map((ring) => {
      const line = ring.map(([x, y]) => [x0 + x * STEP, y0 + y * STEP]);
      const half = Math.floor(line.length / 2); // a closed ring has no ends to anchor on
      const slim = [...simplify(line.slice(0, half + 1), 0.04).slice(0, -1), ...simplify(line.slice(half), 0.04)]
        .map(([x, y]) => [Math.round(wrap(origin + x) * 100) / 100, Math.round(y * 100) / 100]);
      // d3 reads a ring wound the wrong way as "everything but this area".
      return geoArea({ type: 'Polygon', coordinates: [slim] }) > 2 * Math.PI ? slim.reverse() : slim;
    })).filter(([ring]) => ring.length > 3);
    zones.push({ type: 'Feature', id: code, geometry: { type: 'MultiPolygon', coordinates: polygons } });
  }
  return zones;
};
