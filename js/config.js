// Settings you can tweak. Save this file and refresh the page to see a change.

const MAP_SETTINGS = {
  // The small maps under the world map, from left to right.
  //
  //   width, height   Size on screen in pixels. This is the one to change to
  //                   make a small map bigger or smaller.
  //   west, east      The part of the world it shows, in degrees. Bring these
  //   south, north    closer together to zoom in, or further apart to zoom out.
  //                   West longitudes are negative. Past the date line, keep
  //                   counting up: 190 means 170 west.
  //   extraPins       Countries that get a pin here even though they are big
  //                   enough not to need one on the world map.
  //
  // The area is always shown whole, so if its shape doesn't match width and
  // height, you see a little extra sea on two sides.
  minimaps: [
    {
      name: 'Caribbean',
      width: 275, height: 320,
      west: -65.5, east: -57.5, south: 9.9, north: 19,
      extraPins: [],
    },
    {
      name: 'Pacific Islands',
      width: 700, height: 320,
      west: 130.5, east: 211, south: -23.5, north: 12,
      extraPins: ['FJ', 'VU', 'SB', 'NC'],
    },
  ],

  // The small maps keep the sizes above unless the window is too small for
  // them. Then they all shrink together, to at most this share of the map area's
  // height. Raise it for bigger small maps, lower it for a bigger world map.
  minimapMaxShare: 0.4,
  // The same, for phones, where the small maps are stacked.
  minimapMaxShareStacked: 0.6,
  stackBelowWidth: 540,
  gap: 8, // space around the small maps, in pixels

  // From this zoom, islands in the small maps get their pins on the world map too.
  islandPinsZoom: 3,
};
