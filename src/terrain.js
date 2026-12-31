// Terrain: the land and ocean bases, every terrain's 16 join variants, the coast strip, river mouths, specials, the
//  tile improvements and fog. Every texture repeats every 32px, so a sprite meets its own neighbours (and the other
//  join variants of its terrain) without a seam.
const {
  S,
  OUTLINE,
  ramp,
  R,
  Spr,
  hash,
  channel,
  riverColour,
  RIVER,
  BANKS,
  BAYER,
  softGround,
  clamp01,
} = require('./lib');

const wrap = (v) => ((v % S) + S) % S;
// Value noise that repeats every 32px; `f` divides 32.
const pnoise = (x, y, f, s) => {
  const n = S / f,
    m = (v) => ((v % n) + n) % n,
    e = (t) => t * t * (3 - 2 * t);
  const xi = Math.floor(x / f),
    yi = Math.floor(y / f),
    tx = e(x / f - xi),
    ty = e(y / f - yi);
  const a = hash(m(xi), m(yi), s),
    b = hash(m(xi + 1), m(yi), s),
    c = hash(m(xi), m(yi + 1), s),
    d = hash(m(xi + 1), m(yi + 1), s);
  return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
};
const pfbm = (x, y, s) =>
  pnoise(x, y, 8, s) * 0.55 + pnoise(x, y, 4, s + 7) * 0.3 + hash(wrap(x), wrap(y), s + 13) * 0.15;
const pick = (n, cs) => cs[Math.max(0, Math.min(cs.length - 1, Math.floor(n * cs.length)))];
const h1 = (x, y, s) => hash(wrap(x), wrap(y), s);

const DIRS = ['n', 'e', 's', 'w'];
const MASKS = [...Array(16).keys()].map((m) => DIRS.filter((d, i) => m & (1 << i)));

// ---------- coverage ----------
// How much of a terrain overlay is drawn at each pixel, from 0 (the land base shows) to 1: the whole tile, less a
//  ragged fringe along every edge whose neighbour is not the same terrain. The fringe has small ragged bites and
//  broad, rounded ones, and fades in over 3px about its line rather than stopping there; where two unjoined edges meet,
//  the corner is rounded off and fades the same way. It is about 6px deep along an edge and 7px at a corner, inside the
//  8px (9px at corners) that lets features cross a joined edge (see `overlay`).
const FADE = 3,
  ROUND = 9;
const coverage = (mask, seed) => {
  const c = new Array(S * S).fill(1);
  const edge = { n: (x, y) => [y, x], s: (x, y) => [S - 1 - y, x], w: (x, y) => [x, y], e: (x, y) => [S - 1 - x, y] };
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      let v = 1;
      const past = {};
      for (const d of DIRS) {
        if (mask.includes(d)) continue;
        const [dist, t] = edge[d](x, y),
          depth = 1 + pnoise(t, DIRS.indexOf(d) * 8, 4, seed) * 1.5 + pnoise(t, DIRS.indexOf(d) * 8, 16, seed + 9) * 2;
        // How far past where the fade starts: half of it before the fringe's line and half after, but never in the
        //  edge's own pixel, so the land always shows there.
        past[d] = dist + 0.5 - Math.max(1, depth - FADE / 2); // + 0.5: from the pixel's centre, as hex and iso measure
        v = Math.min(v, clamp01(past[d] / FADE));
      }
      for (const [a, b] of [
        ['n', 'w'],
        ['n', 'e'],
        ['s', 'w'],
        ['s', 'e'],
      ])
        if (past[a] !== undefined && past[b] !== undefined && past[a] < ROUND && past[b] < ROUND)
          v = Math.min(v, clamp01((ROUND - Math.hypot(ROUND - past[a], ROUND - past[b])) / FADE));
      c[y * S + x] = v;
    }
  return c;
};

// Whether a feature wholly inside the tile is drawn: in the usual sprites, as the join variant's hash says; in a
//  variant of the fully joined sprite (`variant` 1 and up), as that variant's own, keeping fewer, so a stretch of the
//  terrain mixes them up. Features that reach into a neighbour aren't chosen here, so every variant meets its
//  neighbours as the usual sprite does. One given `ALWAYS` for its chance is in every sprite: what the terrain is.
const ALWAYS = Infinity;
const keepInside = (variant, mi, id, seed, p) =>
  variant ? hash(16 * variant + mi, id, seed + 1) < (p ?? 1) * 0.65 : !(hash(mi, id, seed + 1) >= p);
// Up to `max` variants of the fully joined sprite that differ from it and from each other, drawn by `draw(mask, k)`.
const variantsOf = (draw, full, max = 2) => {
  const kept = [draw(full, 0)],
    same = (a, b) => a.p.every((c, i) => c === b.p[i]);
  for (let k = 1; k <= 6 && kept.length <= max; k++) {
    const v = draw(full, k);
    if (!kept.some((o) => same(o, v))) kept.push(v);
  }
  return kept.slice(1);
};

// ---------- overlay ----------
// A terrain sprite for `mask`: its ground where the coverage is, and its features. Features repeat every tile, and one
//  that crosses into a neighbour is drawn by both tiles, so one is kept only when it is the same either side: it may
//  cross one joined edge, keeping 8px clear of the corners.
const overlay = (def) => {
  const layers = [];
  for (const d of def.features ?? [])
    for (let ty = 0; ty < 3; ty++)
      for (let tx = 0; tx < 3; tx++) {
        const l = new Spr(S * 3, S * 3);
        d.draw(l, d.x + tx * S, d.y + ty * S);
        l.outline(def.outline ?? OUTLINE);
        let x0 = 99,
          y0 = 99,
          x1 = -1,
          y1 = -1;
        l.p.forEach((c, i) => {
          if (!c) return;
          const x = i % l.w,
            y = Math.floor(i / l.w);
          x0 = Math.min(x0, x);
          y0 = Math.min(y0, y);
          x1 = Math.max(x1, x);
          y1 = Math.max(y1, y);
        });
        if (x1 < S || x0 >= 2 * S || y1 < S || y0 >= 2 * S) continue;
        layers.push({ l, x0, y0, x1, y1, ay: d.y + ty * S, ax: d.x + tx * S, p: d.p, id: def.features.indexOf(d) });
      }
  layers.sort((a, b) => a.ay - b.ay || a.ax - b.ax);

  return (mask, variant = 0) => {
    const cov = coverage(mask, def.seed),
      out = new Spr();
    if (def.ground)
      for (let y = 0; y < S; y++)
        for (let x = 0; x < S; x++) {
          const a = cov[y * S + x];
          if (a > 0) out.set(x, y, softGround(a, BAYER[(y % 4) * 4 + (x % 4)] / 16, def.ground(x, y), land(x, y)));
        }
    const big = new Spr(S * 3, S * 3);
    const mi = MASKS.findIndex((m) => m.join('') === mask.join(''));
    for (const { l, x0, y0, x1, y1, p, id } of layers) {
      const tiles = new Set();
      for (const ty of [Math.floor(y0 / S), Math.floor(y1 / S)])
        for (const tx of [Math.floor(x0 / S), Math.floor(x1 / S)]) tiles.add(`${tx},${ty}`);
      tiles.delete('1,1');
      if (tiles.size > 1) continue;
      if (tiles.size === 1) {
        const [tx, ty] = [...tiles][0].split(',').map(Number);
        if (tx !== 1 && ty !== 1) continue;
        const dir = ty === 0 ? 'n' : ty === 2 ? 's' : tx === 0 ? 'w' : 'e';
        if (!mask.includes(dir)) continue;
        const [a0, a1] = dir === 'n' || dir === 's' ? [x0, x1] : [y0, y1];
        if (a0 < S + 8 || a1 > 2 * S - 9) continue;
        if (dir === 'n' && y1 >= 2 * S - 9) continue;
        if (dir === 's' && y0 < S + 9) continue;
        if (dir === 'w' && x1 >= 2 * S - 9) continue;
        if (dir === 'e' && x0 < S + 9) continue;
      } else {
        // Wholly inside this tile, so no neighbour draws it: some are left out of some variants, for variety.
        if (!keepInside(variant, mi, id, def.seed, p)) continue;
      }
      big.over(l);
    }
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) out.set(x, y, big.get(x + S, y + S));
    return out;
  };
};

// ---------- features ----------
const peak =
  (h, w, snow = true) =>
  (d, x, base) => {
    const k = (v) => Math.round(v);
    const left = [
      [x - w, base],
      [x - w * 0.62, base - h * 0.38],
      [x - w * 0.42, base - h * 0.52],
      [x - w * 0.18, base - h * 0.84],
    ];
    const right = [
      [x + w * 0.22, base - h * 0.8],
      [x + w * 0.45, base - h * 0.62],
      [x + w * 0.6, base - h * 0.4],
      [x + w, base],
    ];
    const top = [x, base - h];
    d.poly([...left, top, ...right], '#7c7264');
    d.poly([...left, top, [x + 1, base - h * 0.55], [x - w * 0.1, base]], '#a89e8c');
    d.line(k(x - w * 0.45), k(base - h * 0.2), k(x - w * 0.15), k(base - h * 0.45), '#c2b8a4');
    d.line(k(x + w * 0.35), k(base - h * 0.3), k(x + w * 0.55), k(base - 1), '#625a4e');
    if (snow) {
      d.poly(
        [
          top,
          [x + w * 0.22, base - h * 0.8],
          [x + w * 0.38, base - h * 0.6],
          [x + w * 0.12, base - h * 0.66],
          [x - w * 0.05, base - h * 0.56],
          [x - w * 0.2, base - h * 0.66],
          [x - w * 0.32, base - h * 0.6],
          [x - w * 0.18, base - h * 0.84],
        ],
        '#eef2f8'
      );
      d.poly(
        [
          top,
          [x + w * 0.22, base - h * 0.8],
          [x + w * 0.38, base - h * 0.6],
          [x + w * 0.12, base - h * 0.66],
          [x + 1, base - h * 0.75],
        ],
        '#b8c4dc'
      );
    }
  };
// A dark cone with its top blown off, lava in the crater and running down its lit face.
const volcano = (h, w) => (d, x, base) => {
  const k = (v) => Math.round(v),
    rim = w * 0.3,
    top = base - h;
  d.poly(
    [
      [x - w, base],
      [x - w * 0.6, base - h * 0.36],
      [x - rim, top],
      [x + rim, top],
      [x + w * 0.58, base - h * 0.4],
      [x + w, base],
    ],
    '#4a4048'
  );
  d.poly(
    [
      [x - w, base],
      [x - w * 0.6, base - h * 0.36],
      [x - rim, top],
      [x, top],
      [x + 1, base - h * 0.5],
      [x - w * 0.12, base],
    ],
    '#74666a'
  );
  d.line(k(x - w * 0.55), k(base - h * 0.18), k(x - w * 0.32), k(base - h * 0.6), '#8c7c7e');
  d.line(k(x + w * 0.4), k(base - h * 0.35), k(x + w * 0.6), k(base - 1), '#383038');
  // The stream forks half-way down.
  for (const [x0, y0, x1, y1, c] of [
    [0, 1, -1, 0.6, '#f8a030'],
    [-1, 0.6, -w * 0.4, 0.22, '#e85a20'],
    [-1, 0.6, 1, 0.3, '#e85a20'],
    [1, 0.3, 0, 0.12, '#b83018'],
  ])
    d.line(k(x + x0), k(base - h * y0), k(x + x1), k(base - h * y1), c);
  d.ellipse(x, top, rim, 1.5, '#c83c18');
  d.ellipse(x, top, rim * 0.6, 0.8, '#fcd050');
};
const hillR = ramp('#5a6a22', '#7a8c30', '#9cae44', '#c0cc68');
const mound = (rx, h) => (d, cx, base) => {
  const m = new Spr(d.w, d.h);
  m.ball(cx, base, rx, h, hillR);
  for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) if (y >= base) m.p[y * m.w + x] = null;
  for (let i = 0; i < Math.round(rx / 2); i++) {
    const x = Math.floor(cx - rx * 0.6 + hash(i, rx, 50) * rx * 1.2),
      y = Math.floor(base - 2 - hash(i, h, 51) * h * 0.6);
    if (m.get(x, y) && m.get(x + 2, y))
      m.set(x, y, hillR.d)
        .set(x + 1, y, hillR.d)
        .set(x + 2, y - 1, hillR.d);
  }
  d.over(m);
};
const conifer =
  (h, cs = ['#174e20', '#1f6228', '#2a7832', '#3a8c3a']) =>
  (d, x, base) => {
    d.rect(x, base - 2, 2, 3, R.wood.d);
    for (let i = 0; i < 3; i++) {
      const top = base - h + i * (h / 4),
        bot = base - 2 - (2 - i) * (h / 5),
        w = 2 + i * 1.6;
      d.poly(
        [
          [x + 1, top],
          [x + 1 + w, bot],
          [x + 1 - w, bot],
        ],
        cs[i]
      );
      d.line(Math.round(x + 1), Math.round(top + 1), Math.round(x + 1 - w * 0.6), Math.round(bot - 1), cs[3]);
    }
  };
const broadleaf =
  (r, rp = ramp('#1a521c', '#2a7224', '#40922e', '#62ae44')) =>
  (d, x, base) => {
    d.rect(x - 1, base - 3, 2, 4, R.wood.m);
    d.ball(x, base - 3 - r * 0.8, r, r * 0.85, rp);
    d.ball(x - r * 0.45, base - 3 - r * 0.6, r * 0.55, r * 0.5, rp);
  };
const palm =
  (h, lean = 1) =>
  (d, x, base) => {
    for (let i = 0; i <= h; i++)
      d.set(x + Math.round(lean * Math.sin((i / h) * 1.4) * 2.5), base - i, i % 3 ? R.wood.l : R.wood.d);
    const tx = x + Math.round(lean * Math.sin(1.4) * 2.5),
      ty = base - h;
    for (const [dx, dy] of [
      [-5, 2],
      [5, 2],
      [-4, -2],
      [4, -2],
      [0, -3],
    ])
      d.line(tx, ty, tx + dx, ty + dy, '#2e8a2a', 1);
    for (const [dx, dy] of [
      [-5, 3],
      [5, 3],
    ])
      d.set(tx + dx, ty + dy, '#1e6a1e');
    d.set(tx, ty + 1, '#7a4a22').set(tx + 1, ty + 1, '#5a3010');
  };
const fern = (r) => (d, x, base) => {
  const rp = ramp('#1e6a1c', '#2e8a26', '#4caa32', '#78c44a');
  d.ball(x, base - r * 0.7, r, r * 0.75, rp);
  d.set(x - 1, base - r, '#e04060').set(x + 2, base - r * 0.5, '#f07090');
};
const reeds = (d, x, base) => {
  for (const [dx, hgt, lean] of [
    [0, 7, 0],
    [3, 9, 1],
    [-3, 5, -1],
  ]) {
    d.line(x + dx, base, x + dx + lean, base - hgt, '#8a9a40');
    if (hgt > 6) d.rect(x + dx + lean, base - hgt - 1, 1, 3, '#7a4a20');
  }
};
// Rushes as `reeds`, greener and without cattails: what a flood leaves growing.
const rushes = (d, x, base) => {
  for (const [dx, hgt, lean, c] of [
    [0, 6, 0, '#7cc048'],
    [3, 7, 1, '#9ad860'],
    [-3, 5, -1, '#6cae3c'],
  ])
    d.line(x + dx, base, x + dx + lean, base - hgt, c);
};
const rock = (r) => (d, x, base) => d.ball(x, base - r * 0.6, r, r * 0.7, R.stone);
const cactus = (d, x, base) => {
  const g = ramp('#2a5a20', '#3e7a2c', '#5a9a3c', '#7ab452');
  d.rect(x, base - 8, 3, 8, g.m)
    .rect(x - 3, base - 6, 2, 3, g.m)
    .rect(x - 2, base - 5, 2, 1, g.m)
    .rect(x + 4, base - 5, 2, 3, g.m)
    .rect(x + 3, base - 3, 2, 1, g.m)
    .bevel(g);
};
const shrub = (d, x, base) => d.ball(x, base - 2, 2.6, 2.2, ramp('#3a4a24', '#56643a', '#74804a', '#8a9658'));
const ice = (d, x, base) => {
  const r = ramp('#7a9ac8', '#a8c4e8', '#d4e4f6', '#ffffff');
  d.poly(
    [
      [x - 6, base],
      [x - 4, base - 3],
      [x - 1, base - 4],
      [x + 2, base - 2],
      [x + 4, base - 3],
      [x + 6, base],
    ],
    r.m
  ).bevel(r);
};
const F = (x, y, draw, p = 1) => ({ x, y, draw, p });

// ---------- terrains ----------
const landColours = ['#4c8a2c', '#539230', '#5a9c33', '#62a437'];
const land = (x, y) => (h1(x, y, 5) > 0.94 && h1(x, y + 1, 5) < 0.7 ? '#3e7a24' : pick(pfbm(x, y, 1), landColours));

const defs = {
  grassland: {
    seed: 100,
    ground: (x, y) => {
      if (h1(x, y, 102) > 0.988) return pick(h1(x, y, 103), ['#f4e468', '#ffffff', '#ec7a96']);
      if (pnoise(x, y, 8, 101) > 0.58)
        return h1(x, y, 104) > 0.9 ? '#447e26' : pick(pnoise(x, y, 4, 105), ['#6cb23c', '#74ba40', '#7cc246']);
      return null;
    },
    features: [F(6, 12, shrub, 0.4), F(24, 26, shrub, 0.4)],
  },
  plains: {
    seed: 110,
    ground: (x, y) => {
      if ((x + Math.floor(y / 4)) % 4 === 0 && pnoise(x, y, 4, 111) > 0.42) return y % 4 === 0 ? '#eed678' : '#b0922c';
      return pick(pfbm(x, y, 112), ['#b0a43e', '#b8ac46', '#c2b44e', '#ccbc56']);
    },
    features: [F(26, 9, shrub, 0.4)],
  },
  desert: {
    seed: 120,
    ground: (x, y) => {
      const v = y + 2.5 * Math.sin((2 * Math.PI * x) / S) + 1.2 * Math.sin((4 * Math.PI * x) / S + 1);
      const band = ((Math.floor(v) % 8) + 8) % 8;
      if (band === 0) return '#c4a050';
      if (band === 1) return '#f6e2a4';
      if (h1(x, y, 121) > 0.96) return '#b08c44';
      return pick(pfbm(x, y, 122), ['#dab866', '#e2c070', '#e8c87a', '#eccf84']);
    },
    features: [F(23, 14, cactus, 0.2), F(9, 26, rock(2), 0.5), F(8, 12, rock(1.5), 0.4), F(24, 27, cactus, 0.1)],
  },
  tundra: {
    seed: 130,
    ground: (x, y) => {
      if (h1(x, y, 131) > 0.975) return '#dce4e8';
      if (h1(x, y, 132) < 0.04) return '#a8964a';
      return pick(pfbm(x, y, 133), ['#76866a', '#808c6e', '#8a9476', '#949c7e']);
    },
    features: [F(8, 11, shrub, 0.6), F(22, 22, shrub, 0.6), F(15, 28, rock(1.6), 0.5)],
  },
  arctic: {
    seed: 140,
    ground: (x, y) => {
      if (Math.abs(pnoise(x, y, 4, 141) - 0.5) < 0.03) return '#a4bcdc';
      return pick(pfbm(x, y, 142), ['#c4d6ec', '#d4e2f2', '#e2ecf8', '#f2f6fc']);
    },
    outline: '#5a7aa8',
    features: [F(13, 13, ice, 0.35), F(22, 27, ice, 0.25)],
  },
  swamp: {
    seed: 150,
    ground: (x, y) => {
      const w = pnoise(x, y, 8, 151);
      if (w > 0.6) return h1(x, y, 152) > 0.9 ? '#7a9a88' : w > 0.68 ? '#2e4c40' : '#3a5a4a';
      return pick(pfbm(x, y, 153), ['#46562a', '#50602e', '#5a6834', '#647238']);
    },
    outline: '#26301a',
    features: [F(7, 12, reeds, 0.7), F(22, 18, reeds, 0.7), F(13, 28, reeds, 0.7)],
  },
  forest: {
    seed: 160,
    ground: (x, y) => pick(pfbm(x, y, 161), ['#1c461a', '#22521e', '#2a5e22', '#326a26']),
    outline: '#0e2410',
    features: [
      F(7, 13, conifer(11)),
      F(22, 10, broadleaf(4.5)),
      F(14, 22, broadleaf(5)),
      F(27, 24, conifer(10)),
      F(5, 30, broadleaf(4)),
      F(19, 31, conifer(9)),
      F(0, 21, broadleaf(4)),
      F(15, 3, conifer(10)),
    ],
  },
  jungle: {
    seed: 170,
    ground: (x, y) =>
      h1(x, y, 171) > 0.92 ? '#5aaa38' : pick(pfbm(x, y, 172), ['#1c5a1e', '#226822', '#2a7626', '#32842a']),
    outline: '#0c2a0e',
    features: [
      F(8, 14, palm(10, 1)),
      F(22, 12, fern(4.5)),
      F(15, 24, fern(5)),
      F(26, 27, palm(9, -1)),
      F(5, 29, fern(3.5)),
      F(0, 21, fern(4)),
      F(16, 3, palm(9, 1)),
    ],
  },
  hills: {
    seed: 180,
    ground: (x, y) => pick(pfbm(x, y, 181), ['#6e7a34', '#76823a', '#7e8a40', '#869246']),
    outline: '#2a3410',
    features: [
      F(16, 27, mound(11, 13)),
      F(0, 21, mound(8, 9)),
      F(16, 4, mound(7, 8)),
      F(6, 13, mound(5, 5), 0.6),
      F(26, 13, mound(5, 6), 0.6),
    ],
  },
  mountains: {
    seed: 190,
    ground: (x, y) =>
      h1(x, y, 191) > 0.93 ? '#6a6252' : pick(pfbm(x, y, 192), ['#78705e', '#827a66', '#8c846e', '#968e78']),
    features: [
      F(16, 26, peak(21, 13)),
      F(0, 22, peak(12, 8)),
      F(16, 4, peak(12, 7)),
      F(6, 14, peak(8, 5, false), 0.6),
      F(27, 13, peak(9, 5, false), 0.6),
    ],
  },
  // Civilization III's.
  volcano: {
    seed: 210,
    ground: (x, y) => {
      if (h1(x, y, 211) > 0.985) return '#d8501c';
      return h1(x, y, 212) > 0.92 ? '#342e34' : pick(pfbm(x, y, 213), ['#4c444a', '#564c52', '#60565a', '#6c6064']);
    },
    features: [F(16, 27, volcano(20, 13), ALWAYS), F(6, 14, rock(2), 0.6), F(27, 13, rock(1.6), 0.6)],
  },
  floodplain: {
    seed: 220,
    outline: '#4c6a22',
    ground: (x, y) => {
      const v = y + 2 * Math.sin((2 * Math.PI * x) / S + 2),
        band = ((Math.floor(v) % 8) + 8) % 8;
      if (band < 2 && pnoise(x, y, 8, 221) > 0.35) return band === 0 ? '#7a5c30' : '#8e6e3a';
      if (h1(x, y, 222) > 0.96) return '#d8d070';
      return pick(pfbm(x, y, 223), ['#7c9434', '#8aa03c', '#9cae48', '#b4b658']);
    },
    features: [F(8, 13, rushes, 0.8), F(23, 11, rushes, 0.8), F(15, 24, rushes, 0.8), F(26, 27, rushes, 0.6)],
  },
};

const terrainSprites = {},
  // How many variants of its fully joined sprite each terrain has, by sprite name (`{terrain}_v{n}`).
  variantCounts = {};
for (const [name, def] of Object.entries(defs)) {
  const draw = overlay(def);
  for (const m of MASKS) terrainSprites[m.length ? `${name}_${m.join('')}` : name] = draw(m);
  variantsOf(draw, MASKS[15]).forEach((v, i) => (terrainSprites[`${name}_v${i + 1}`] = v));
  variantCounts[name] = Object.keys(terrainSprites).filter((k) => k.startsWith(`${name}_v`)).length;
}

// ---------- rivers ----------
// The channel (`channel` in lib.js) from the middle of the tile to the middle of each joined edge.
const WATER = RIVER.water,
  BANK = BANKS.mud;
const MIDS = { n: [16, 0], e: [S, 16], s: [16, S], w: [0, 16] };
const riverSprite = (mask) => {
  const ch = channel({ w: S, h: S, centre: [16, 16], mids: MIDS, mask, r: 2.8 }),
    out = new Spr();
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++)
      out.set(x, y, riverColour(ch, x, y, pnoise(x, y, 4, 200), h1(x, y, 201), h1(x, y, 202)));
  return out;
};
for (const m of MASKS) terrainSprites[m.length ? `river_${m.join('')}` : 'river'] = riverSprite(m);

// ---------- bases ----------
const base = (fn) => {
  const t = new Spr();
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) t.set(x, y, fn(x, y));
  return t;
};
const OCEAN = ['#22408c', '#28489a', '#2e50a6', '#3458b0'];
const ocean = (x, y) => {
  const cx = Math.floor(x / 8),
    cy = Math.floor(y / 8);
  if (hash(cx & 3, cy & 3, 40) > 0.4) {
    const len = 3 + Math.floor(hash(cx & 3, cy & 3, 43) * 3),
      lx = x - cx * 8 - Math.floor(hash(cx & 3, cy & 3, 41) * 3),
      ly = y - cy * 8 - 2 - Math.floor(hash(cx & 3, cy & 3, 42) * 4);
    if (ly === -1 && lx === Math.floor(len / 2)) return '#c8dcf8';
    if (ly === 0 && lx >= 0 && lx < len) return lx === 0 || lx === len - 1 ? '#6a90d8' : '#a8c4f0';
    if (ly === 1 && lx >= 1 && lx < len + 1) return '#1c3478';
  }
  return pick(pfbm(x, y, 3), OCEAN);
};
terrainSprites.land = base(land);
terrainSprites.ocean = base(ocean);

// ---------- coast ----------
// The strip the renderer cuts coast quarters from: 8 cells, cell c holding, in each quarter, the coast for that
//  corner's three neighbours as the bits of c (counter-clockwise edge, diagonal, clockwise edge).
const QUARTERS = { tl: ['w', 'nw', 'n'], tr: ['n', 'ne', 'e'], br: ['e', 'se', 's'], bl: ['s', 'sw', 'w'] };
const distTo = (x, y, dir) => {
  const px = x + 0.5,
    py = y + 0.5;
  const dx = dir.includes('w') ? px : dir.includes('e') ? S - px : 0,
    dy = dir.includes('n') ? py : dir.includes('s') ? S - py : 0;
  if (dir.length === 2) return Math.hypot(dx, dy);
  return dir === 'n' || dir === 's' ? dy : dx;
};
const coastTile = (landDirs) => {
  const t = new Spr();
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      // A smooth minimum of the edges' shores, so where two meet in a bay the beach curves round; a corner's own shore,
      //  a point, by the plain minimum, so a straight shore doesn't thicken at every corner. And a broad swell as well
      //  as a fine one, so the beach widens and narrows along the shore.
      const edges = landDirs.filter((dir) => dir.length === 1),
        d = Math.min(
          edges.length ? -2 * Math.log(edges.reduce((s, dir) => s + Math.exp(-distTo(x, y, dir) / 2), 0)) : 99,
          ...landDirs.filter((dir) => dir.length === 2).map((dir) => distTo(x, y, dir))
        ),
        n = pnoise(x, y, 4, 60) * 1 + pnoise(x, y, 16, 64) * 2.4 - 0.6;
      if (d < 1.2 + n) t.set(x, y, h1(x, y, 61) > 0.85 ? '#c8b06a' : '#e4d090');
      else if (d < 2.2 + n) t.set(x, y, '#b8a46a');
      else if (d < 3.2 + n) t.set(x, y, h1(x, y, 62) > 0.45 ? '#e8f0fc' : '#7ea4e0');
      else if (d < 6.5 + n * 1.5)
        t.set(x, y, (x + y) % 2 && d > 5 + n ? null : h1(x, y, 63) > 0.92 ? '#8cb0e8' : '#3e74c4');
    }
  return t;
};
const coastStrip = new Spr(S * 8, S);
for (let c = 0; c < 8; c++)
  for (const [q, dirs] of Object.entries(QUARTERS)) {
    const t = coastTile(dirs.filter((d, i) => c & (1 << i))),
      ox = q[1] === 'l' ? 0 : S / 2,
      oy = q[0] === 't' ? 0 : S / 2;
    for (let y = oy; y < oy + S / 2; y++)
      for (let x = ox; x < ox + S / 2; x++) coastStrip.set(c * S + x, y, t.get(x, y));
  }
terrainSprites.coast_sprite = coastStrip;

// The river's own channel carrying on from an edge into the sea: in its colours and at its width where it crosses the
//  edge, widening as it goes, then fading into the sea's water through an ordered dither, with a little wet sand at the
//  shore. The same 4 × 4 ordered dither as the fog's.
// Where the river crosses the edge `dir` of the ocean tile: the middle and half the width of the water in the river
//  tile's own edge row beyond it, as its channel towards this tile (the opposite edge) draws it.
const OPPOSITE = { n: 's', s: 'n', e: 'w', w: 'e' };
const crossing = (dir) => {
  const river = riverSprite([OPPOSITE[dir]]),
    at = (i) =>
      dir === 'n'
        ? river.get(i, S - 1)
        : dir === 's'
        ? river.get(i, 0)
        : dir === 'w'
        ? river.get(S - 1, i)
        : river.get(0, i),
    wet = [...Array(S).keys()].filter((i) => [...RIVER.water, RIVER.deep, RIVER.line, RIVER.glint].includes(at(i)));
  return { middle: (wet[0] + wet[wet.length - 1] + 1) / 2, half: (wet[wet.length - 1] - wet[0] + 1) / 2 };
};
const riverMouth = (dir) => {
  const t = new Spr(),
    { middle, half } = crossing(dir);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const along = dir === 'n' ? y : dir === 's' ? S - 1 - y : dir === 'w' ? x : S - 1 - x,
        across = Math.abs((dir === 'n' || dir === 's' ? x : y) + 0.5 - middle),
        // As wide as the channel where it crosses, the noise coming in over the first few pixels so the two meet.
        w = half + Math.max(0, along - 2) * 0.25 + (pnoise(x, y, 4, 70) - 0.5) * 1.4 * Math.min(1, along / 3),
        fade = (along - 2) / 6;
      if (across > w + 1.2) continue;
      if (across > w) {
        if (along < 3) t.set(x, y, h1(x, y, 72) > 0.5 ? '#b8a46a' : BANK);
        continue;
      }
      if (fade > 0 && BAYER[(y % 4) * 4 + (x % 4)] / 16 < fade) continue;
      t.set(
        x,
        y,
        across > w - 1 && along < 3
          ? '#2c54a4'
          : along < 2 && (x + 2 * y) % 7 === 0 && h1(x, y, 71) > 0.4
          ? '#a8c8f4'
          : along >= 2
          ? '#3e74c4'
          : pick(pnoise(x, y, 4, 200), WATER)
      );
    }
  return t;
};
for (const d of DIRS) terrainSprites[`river_mouth_${d}`] = riverMouth(d);

// ---------- specials ----------
const special = (draw, ox = 0, oy = 0, w = S, h = S) => {
  const s = new Spr(w, h);
  draw(s);
  s.outline();
  return s;
};
const specials = {
  shield: special(
    (s) => {
      s.poly(
        [
          [1, 1],
          [9, 1],
          [9, 6],
          [5, 10],
          [1, 6],
        ],
        R.bronze.m
      ).bevel(R.bronze);
      s.rect(4, 3, 2, 4, R.bronze.d);
    },
    0,
    0,
    11,
    12
  ),
  fish: special((s) => {
    const r = ramp('#1e5a6a', '#3a8aa0', '#6ab8c8', '#c0ecf4');
    s.ball(22, 21, 4, 2, r);
    s.poly(
      [
        [18, 21],
        [15, 18],
        [15, 24],
      ],
      r.m
    );
    s.set(24, 20, OUTLINE);
    s.line(15, 26, 19, 26, '#e8f0fc').line(25, 26, 29, 26, '#e8f0fc').line(20, 27, 24, 27, '#a8c4f0');
  }),
  horse: special((s) => {
    s.ball(21, 22, 6, 3.4, R.horse);
    s.poly(
      [
        [25, 21],
        [27, 15],
        [30, 15],
        [30, 18],
        [28, 19],
        [27, 23],
      ],
      R.horse.m
    ).bevel(R.horse);
    for (const x of [17, 19, 23, 25]) s.line(x, 24, x, 29, x % 2 ? R.horse.d : R.horse.m);
    s.line(15, 20, 13, 26, R.horse.d).line(26, 14, 27, 19, R.fur.d);
  }),
  doe: special((s) => {
    const r = ramp('#6a3a18', '#a0602c', '#c8844a', '#e0a066');
    s.ball(20, 22, 5.5, 3, r);
    s.poly(
      [
        [24, 21],
        [26, 15],
        [29, 15],
        [29, 17],
        [27, 18],
        [26, 22],
      ],
      r.m
    ).bevel(r);
    s.line(26, 14, 26, 13, r.d).line(28, 14, 28, 13, r.d);
    for (const x of [16, 18, 22, 24]) s.line(x, 24, x, 29, r.d);
    s.set(18, 21, '#f0e0c0').set(21, 20, '#f0e0c0');
  }),
  game: special((s) => {
    const r = ramp('#3c2c1c', '#6a5034', '#8c6c48', '#a8885e');
    s.ball(20, 23, 6, 3.4, r);
    s.poly(
      [
        [25, 22],
        [27, 17],
        [30, 17],
        [30, 20],
        [27, 24],
      ],
      r.m
    ).bevel(r);
    s.line(27, 17, 24, 11, '#e0d4b0').line(25, 13, 23, 13, '#e0d4b0').line(29, 17, 31, 11, '#e0d4b0');
    for (const x of [16, 18, 22, 24]) s.line(x, 25, x, 30, r.d);
    s.rect(22, 20, 4, 3, '#d8ccb0');
  }),
  coal: special((s) => {
    for (const [x, y, r] of [
      [18, 26, 3.2],
      [24, 27, 2.8],
      [21, 22, 2.6],
      [27, 23, 2],
    ])
      s.ball(x, y, r, r * 0.8, R.dark);
    s.set(17, 24, '#8a8c98').set(23, 25, '#8a8c98');
  }),
  gold: special((s) => {
    for (const [x, y, r] of [
      [19, 26, 2.6],
      [24, 27, 2.2],
      [22, 23, 2],
    ])
      s.ball(x, y, r, r * 0.8, R.bronze);
    s.line(27, 18, 27, 22, '#ffffff').line(25, 20, 29, 20, '#ffffff');
  }),
  gems: special((s) => {
    const gem = (x, y, c) =>
      s
        .poly(
          [
            [x, y - 3],
            [x + 3, y],
            [x, y + 3],
            [x - 3, y],
          ],
          c.m
        )
        .bevel(c);
    gem(19, 25, ramp('#6a0a2a', '#c0204a', '#f05a7a', '#ffb0c0'));
    gem(25, 24, ramp('#0a3a6a', '#2060c0', '#5a9af0', '#b0d4ff'));
    gem(22, 19, ramp('#0a5a2a', '#1aa050', '#50d080', '#b0f0c8'));
  }),
  oil: special((s) => {
    s.line(18, 30, 23, 14, R.dark.l)
      .line(28, 30, 23, 14, R.dark.l)
      .line(19, 26, 27, 26, R.dark.l)
      .line(21, 20, 25, 20, R.dark.l);
    s.ellipse(23, 30, 5, 1.5, '#141418');
  }),
  oasis: special((s) => {
    s.ellipse(20, 27, 7, 3, '#3a78c8').ellipse(19, 26, 4, 1.5, '#78a8e8');
    palm(10, 1)(s, 24, 25);
  }),
  seal: special((s) => {
    const r = ramp('#3a3a44', '#5c5c6a', '#86869a', '#a8a8b8');
    s.ball(21, 26, 7, 3, r);
    s.ball(16, 22, 3, 3, r);
    s.poly(
      [
        [27, 26],
        [31, 23],
        [31, 29],
      ],
      r.m
    );
    s.set(15, 21, OUTLINE);
  }),
  // Civilization II's specials (SPEC.md).
  buffalo: special((s) => {
    const r = ramp('#24180e', '#4a3220', '#6c4c30', '#8a6644');
    s.ball(20, 23, 6.5, 3.6, r);
    // shaggy hump and head
    s.ball(24, 20, 4, 3.6, r);
    s.ball(27.5, 23, 2.6, 2.4, r);
    s.line(26, 20, 25, 18, '#e0d4b0').line(29, 20, 30, 18, '#e0d4b0');
    for (const x of [15, 17, 22, 24]) s.line(x, 25, x, 29, r.d);
    s.line(14, 21, 13, 25, r.d);
    s.set(28, 22, OUTLINE);
  }),
  wheat: special((s) => {
    const sheaf = (x) => {
      s.line(x, 30, x, 21, R.straw.d)
        .line(x - 2, 30, x - 1, 21, R.straw.m)
        .line(x + 2, 30, x + 1, 21, R.straw.m);
      s.ball(x, 19, 2.2, 3.4, R.straw);
      s.set(x - 1, 16, R.straw.h).set(x + 1, 17, R.straw.d);
      s.line(x - 2, 26, x + 2, 26, R.wood.d);
    };
    sheaf(18);
    sheaf(27);
    sheaf(22.5);
  }),
  fruit: special((s) => {
    const leaf = ramp('#1a4a14', '#2e7a24', '#4ca036', '#78c850');
    s.ball(19, 21, 4, 2.4, leaf).ball(27, 20, 4, 2.4, leaf);
    s.line(16, 21, 22, 21, leaf.d).line(24, 20, 30, 20, leaf.d);
    for (const [x, y, c] of [
      [20, 25, R.red],
      [24, 24, R.fire],
      [27, 27, R.red],
      [22, 28, R.fire],
    ])
      s.ball(x, y, 2.2, 2.2, c);
  }),
  furs: special((s) => {
    const r = ramp('#3a2414', '#6a4628', '#946a40', '#b88c5c');
    // a rolled pelt
    s.ball(20, 24, 6.5, 3.4, r);
    s.ellipse(14, 24, 1.5, 3, r.d).ellipse(14, 24, 0.8, 1.6, r.l);
    s.line(16, 22, 24, 22, r.h);
    // the striped tail hanging from it, kept inside the corner every pack draws specials in
    s.line(22, 26, 23, 30, r.m, 2);
    s.set(22, 27, r.d).set(23, 29, r.d);
  }),
  iron: special((s) => {
    const ore = ramp('#4a1a0c', '#8a3418', '#b4542c', '#d8784c');
    for (const [x, y, r] of [
      [18, 27, 2.8],
      [23, 26, 2.4],
      [20, 23, 2.2],
    ])
      s.ball(x, y, r, r * 0.8, ore);
    // an ingot
    s.poly(
      [
        [24, 28],
        [30, 28],
        [29, 25],
        [25, 25],
      ],
      R.steel.m
    ).bevel(R.steel);
  }),
  ivory: special((s) => {
    // two cream tusks rising from their roots and curving in, so they cross near the tips: yellowed, so they show on ice
    const tusk = ramp('#7a6438', '#c4a868', '#e4d09c', '#fff4d0');
    for (const [x0, dir] of [
      [18, 1],
      [28, -1],
    ])
      for (let i = 0; i <= 12; i++) {
        const t = i / 12,
          x = Math.round(x0 + dir * 9 * t * t),
          y = Math.round(29 - 11 * t);
        s.rect(x, y, i < 8 ? 2 : 1, 1, i < 3 ? tusk.m : i > 9 ? tusk.h : tusk.l);
        if (i < 8) s.set(x + 1, y, i < 3 ? tusk.d : tusk.m);
      }
  }),
  peat: special((s) => {
    const r = ramp('#1c120a', '#3a2614', '#563a20', '#70502e');
    // cut blocks stacked to dry, each lit along its top and shaded down its right
    for (const [x, y] of [
      [16, 26],
      [21, 26],
      [26, 26],
      [18, 22],
      [23, 22],
      [20.5, 18],
    ]) {
      s.rect(x, y, 5, 4, r.m);
      s.rect(x, y, 5, 1, r.l)
        .rect(x + 4, y + 1, 1, 3, r.d)
        .rect(x, y + 3, 4, 1, r.d);
    }
  }),
  pheasant: special((s) => {
    const body = ramp('#5a2a0c', '#9a4a18', '#c8702c', '#e89a50');
    // long barred tail behind
    s.line(13, 22, 20, 25, body.d, 2);
    for (let x = 14; x < 20; x += 2) s.set(x, 22 + Math.round((x - 13) * 0.43), R.straw.l);
    s.ball(23, 25, 4.5, 3, body);
    s.line(20, 28, 20, 30, R.dark.l).line(24, 28, 24, 30, R.dark.l);
    // green neck, white ring, red face
    s.ball(27, 21, 1.8, 2.4, ramp('#0a3a2a', '#1a6a4a', '#30907a', '#60c0a0'));
    s.line(26, 23, 28, 23, R.white.h);
    s.rect(27, 19, 2, 2, R.red.m).set(29, 20, R.straw.l);
  }),
  silk: special((s) => {
    const r = ramp('#7a2a5a', '#c04a8a', '#e87ab4', '#ffc4e4');
    // the bolt
    s.ball(19, 21, 3.2, 3.2, r);
    s.ellipse(19, 21, 1.2, 1.2, r.d);
    // cloth unrolled from it, catching the light
    s.poly(
      [
        [19, 24],
        [30, 23],
        [29, 29],
        [17, 29],
      ],
      r.m
    ).bevel(r);
    s.line(20, 26, 28, 25, r.h);
  }),
  spice: special((s) => {
    // the sack
    s.ball(20, 24, 4.5, 5, R.canvas);
    s.rect(18, 18, 4, 2, R.canvas.d);
    s.line(18, 20, 22, 20, R.wood.d);
    // spice spilling out in a heap
    s.ball(26, 28, 4, 2, R.fire);
    s.set(25, 27, R.fire.h).set(28, 28, R.red.m);
    for (const [x, y] of [
      [23, 29],
      [29, 27],
    ])
      s.rect(x, y, 2, 1, R.wood.d);
  }),
  whales: special((s) => {
    const r = ramp('#2a3440', '#4a5a6a', '#6c8090', '#94a8b8');
    // the back breaking the water
    s.ball(19, 26, 6, 2.6, r);
    // the tail fluke, raised
    s.line(26, 26, 27, 21, r.m, 2);
    s.poly(
      [
        [24, 20],
        [27, 21],
        [30, 19],
        [29, 22],
        [26, 23],
      ],
      r.m
    );
    // a spout of spray
    s.line(17, 23, 17, 18, '#e8f0fc').set(16, 17, '#e8f0fc').set(18, 17, '#e8f0fc').set(15, 18, '#a8c4f0');
    s.line(13, 28, 26, 28, '#e8f0fc').line(15, 29, 23, 29, '#a8c4f0');
  }),
  wine: special((s) => {
    const grape = ramp('#2a0a2a', '#5a1a5a', '#8a3a8a', '#b870b8'),
      leaf = ramp('#1a4a14', '#2e7a24', '#4ca036', '#78c850');
    // the leaf and stalk
    s.poly(
      [
        [18, 19],
        [23, 16],
        [28, 18],
        [24, 21],
      ],
      leaf.m
    ).bevel(leaf);
    s.line(23, 17, 23, 21, leaf.d);
    // the bunch, tapering down
    for (const [x, y] of [
      [20, 23],
      [23, 23],
      [26, 23],
      [21.5, 26],
      [24.5, 26],
      [23, 29],
    ])
      s.ball(x, y, 1.6, 1.6, grape);
  }),
  // Civilization III's resources (SPEC.md): what neither of the others has.
  aluminium: special((s) => {
    // ingots stacked two and one, their ends towards us
    const r = ramp('#5a6878', '#8fa3b5', '#c3d2de', '#f4fafe');
    for (const [x, y] of [
      [12, 24],
      [20, 24],
      [16, 19],
    ]) {
      s.poly(
        [
          [x + 1, y],
          [x + 7, y],
          [x + 8, y + 5],
          [x, y + 5],
        ],
        r.m
      ).bevel(r);
      s.line(x + 2, y + 1, x + 5, y + 1, r.h);
    }
  }),
  cattle: special((s) => {
    const r = ramp('#8a8078', '#d8d0c4', '#f0eae0', '#ffffff');
    s.ball(20, 23, 6.5, 3.4, r);
    // the head, held up, with short horns and a pink muzzle
    s.ball(27.5, 20, 2.4, 2.4, r);
    s.set(25, 17, '#e0d4b0').set(29, 17, '#e0d4b0');
    s.rect(28, 21, 2, 1, '#d89a90').set(27, 19, OUTLINE);
    // black patches
    s.rect(16, 21, 3, 3, R.dark.m).rect(21, 22, 3, 2, R.dark.m).set(19, 22, R.dark.m).set(26, 18, R.dark.m);
    for (const x of [15, 17, 22, 24]) s.line(x, 25, x, 29, r.d);
    s.line(13, 22, 13, 26, r.d);
    s.rect(20, 26, 2, 1, '#d89a90');
  }),
  dyes: special((s) => {
    // three pots of colour
    const pot = (x, y, c) => {
      s.ball(x, y + 2, 3.4, 2.9, R.roof2);
      s.ellipse(x, y - 1, 3, 1.4, R.roof2.d).ellipse(x, y - 1, 2.2, 1, c);
    };
    pot(20.5, 19, '#f0c020');
    pot(16, 25, '#e02818');
    pot(25, 25, '#2060e0');
  }),
  incense: special((s) => {
    // a bronze burner on its foot, smoke curling from it
    s.ball(22, 25, 5, 3, R.bronze);
    s.ellipse(22, 23, 4.5, 1.2, R.bronze.d).rect(20, 22, 4, 1, R.fire.m);
    s.rect(21, 28, 2, 1, R.bronze.d).rect(19, 29, 6, 1, R.bronze.m);
    for (const [x, y] of [
      [22, 20],
      [23, 19],
      [23, 18],
      [22, 17],
      [21, 16],
      [21, 15],
      [22, 14],
      [23, 13],
    ])
      s.set(x, y, '#e8e4f0').set(x + 1, y, '#b8b4c4');
  }),
  rubber: special((s) => {
    // a tyre: black tread notched all round, a grey wall, and the ground showing through it
    for (let y = 14; y < 30; y++)
      for (let x = 13; x < 29; x++) {
        const dx = x + 0.5 - 21,
          dy = y + 0.5 - 22,
          d = Math.hypot(dx, dy),
          notch = Math.floor(((Math.atan2(dy, dx) + Math.PI) / (2 * Math.PI)) * 20) % 2;
        if (d > 7.6 || d < 2.8) continue;
        s.set(
          x,
          y,
          d > 6.4
            ? notch
              ? R.dark.l
              : R.dark.d
            : d > 5.2
            ? R.dark.m
            : d > 4
            ? dx + dy < 0
              ? '#8a8c98'
              : R.dark.l
            : R.dark.d
        );
      }
  }),
  saltpeter: special((s) => {
    // a heap of white powder, shaded down its right, with a wooden scoop stuck in it
    for (let y = 20; y < 30; y++) {
      const half = 1 + Math.round((y - 20) * 0.75);
      for (let x = 20 - half; x <= 20 + half; x++)
        s.set(x, y, x > 20 + half * 0.45 ? '#b4bcc8' : x > 20 + half * 0.05 ? '#dce2ea' : '#ffffff');
    }
    for (const [x, y] of [
      [18, 25],
      [16, 28],
      [21, 27],
      [23, 25],
      [19, 22],
    ])
      s.set(x, y, '#a0a8b4');
    s.line(23, 23, 27, 15, R.wood.m, 2).line(23, 23, 27, 15, R.wood.l);
  }),
  sugar: special((s) => {
    // jointed green canes with long leaves
    const cane = ramp('#4a6a1c', '#86a83a', '#b8d060', '#dcec98'),
      leaf = ramp('#1a5a1c', '#35882c', '#5cb444', '#90d870');
    for (const [x, top] of [
      [18, 17],
      [22, 14],
      [26, 18],
    ]) {
      s.rect(x, top, 2, 31 - top, cane.m).rect(x, top, 1, 31 - top, cane.l);
      for (let y = top + 3; y < 30; y += 4) s.rect(x, y, 2, 1, cane.d);
      s.line(x, top, x - 4, top + 3, leaf.m)
        .line(x + 1, top, x + 5, top + 3, leaf.l)
        .line(x, top, x + 1, top - 3, leaf.l);
    }
  }),
  tobacco: special((s) => {
    // broad leaves in a low rosette, under a head of pink flowers
    const leaf = ramp('#3a5a1a', '#648a2c', '#90b048', '#b8d070');
    for (const [x, y, rx, ry] of [
      [17, 26, 4.5, 2.2],
      [28, 26, 4.5, 2.2],
      [18.5, 22, 4, 1.9],
      [26.5, 22, 4, 1.9],
      [22.5, 28, 3, 2.4],
    ])
      s.ball(x, y, rx, ry, leaf);
    s.line(14, 26, 20, 26, leaf.d)
      .line(25, 26, 31, 26, leaf.d)
      .line(16, 22, 21, 22, leaf.d)
      .line(24, 22, 29, 22, leaf.d);
    s.line(22, 17, 22, 28, leaf.d);
    for (const [x, y] of [
      [20, 16],
      [22, 14],
      [24, 16],
    ])
      s.rect(x, y, 2, 2, '#f0a0c0').set(x, y, '#ffd8e8');
  }),
  uranium: special((s) => {
    // dark ore shot through with a glowing green
    const glow = ramp('#2a7a10', '#58d020', '#a0ff50', '#e8ffc0');
    for (const [x, y, r] of [
      [18, 26, 3.8],
      [26, 27, 3.2],
      [22, 21, 3.4],
    ])
      s.ball(x, y, r, r * 0.85, R.dark);
    for (const [x, y] of [
      [17, 25],
      [21, 20],
      [25, 26],
    ])
      s.rect(x, y, 2, 2, glow.l)
        .set(x, y, glow.h)
        .set(x + 2, y + 2, glow.m)
        .set(x - 1, y + 2, glow.m)
        .set(x + 2, y - 1, glow.d);
  }),
};

// ---------- improvements ----------
const imp = {};
imp.irrigation = (() => {
  const t = new Spr();
  for (let y = 5; y < 27; y++)
    for (let x = 5; x < 27; x++) {
      if ((x + y) % 6 === 0) t.set(x, y, (x + y) % 12 === 0 ? '#5a90e0' : '#3a6ec0');
      else if ((x + y) % 6 === 1) t.set(x, y, '#6a5a2a');
    }
  t.rect(4, 4, 24, 1, '#6a5a2a')
    .rect(4, 27, 24, 1, '#6a5a2a')
    .rect(4, 4, 1, 24, '#6a5a2a')
    .rect(27, 4, 1, 24, '#6a5a2a');
  return t;
})();
// Farmland, drawn in place of the irrigation: the same channels and ridges, with rows of ripe wheat planted between
//  them. `farmBand(k, x, y)` gives the colour for a pixel `k` steps (0–5) across one channel's band, so each grid can
//  run the bands its own way; 0 is water, 1 the ridge, 2–4 wheat and 5 a dark furrow.
const WHEAT = { stalk: '#7a6a1c', ear: '#d8b040', ripe: '#f0d468' };
const farmBand = (k, x, y) => {
  if (k === 0) return (x + y) % 4 === 0 ? '#5a90e0' : '#3a6ec0';
  if (k === 1) return '#6a5a2a';
  if (k === 5) return '#4a3c1a';
  // Ears every other pixel along the row, lighter in the middle of the band, on darker stalks between.
  if ((x + 2 * y + k) % 2) return WHEAT.stalk;
  return k === 3 ? WHEAT.ripe : WHEAT.ear;
};
imp.farmland = (() => {
  const t = new Spr();
  for (let y = 5; y < 27; y++) for (let x = 5; x < 27; x++) t.set(x, y, farmBand((x + y) % 6, x, y));
  t.rect(4, 4, 24, 1, '#6a5a2a')
    .rect(4, 27, 24, 1, '#6a5a2a')
    .rect(4, 4, 1, 24, '#6a5a2a')
    .rect(27, 4, 1, 24, '#6a5a2a');
  return t;
})();
// Airbase: a tarmac runway across the middle with a dashed white centre line and striped thresholds, a corrugated
//  hangar on an apron behind it, and a windsock on a pole. Open elsewhere, so the terrain shows round it. Each grid
//  places the parts itself (`airbase`), keeping the runway to its own tile with `keep`.
const TARMAC = ramp('#26262c', '#3c3c44', '#50505a', '#6a6a74');
const airbase = {
  // 7 rows from y0: dark edge lines, tarmac, a dash every 4px along the middle, striped thresholds at each end. The
  //  ends are where `keep` stops the runway, so a runway kept inside a hex or diamond has its thresholds too.
  runway: (s, x0, x1, y0, keep = () => true) => {
    for (let y = y0; y < y0 + 7; y++)
      for (let x = x0; x <= x1; x++) {
        if (!keep(x, y)) continue;
        const edge = y === y0 || y === y0 + 6,
          from = (d) => keep(x + d, y0 + 3) && x + d >= x0 && x + d <= x1,
          end = !from(-2) || !from(2);
        let c = edge ? TARMAC.d : TARMAC.m;
        if (!edge && end && (y - y0) % 2) c = R.white.h;
        else if (y === y0 + 3 && from(-5) && from(5) && (x - x0) % 4 < 2) c = R.white.l;
        s.set(x, y, c);
      }
  },
  // An arched, ribbed roof 14px wide with its top left at (x, y), over a dark doorway, on a 5-row apron from its 7th row.
  hangar: (s, x, y) => {
    s.rect(x + 2, y + 6, 10, 5, TARMAC.l);
    for (let j = 0; j <= 6; j++)
      for (let i = 0; i <= 13; i++) {
        const dx = (i + 0.5 - 7) / 7,
          dy = (j + 0.5 - 7) / 7;
        if (dx * dx + dy * dy <= 1) s.set(x + i, y + j, i % 2 ? R.metal.d : i < 7 ? R.metal.l : R.metal.m);
      }
    s.rect(x + 4, y + 3, 6, 4, '#18181c');
  },
  // A pole 9px tall at (x, y) with a red and white striped sock blowing to the right.
  windsock: (s, x, y) => {
    s.rect(x, y, 1, 9, R.metal.d);
    s.rect(x + 1, y, 4, 2, R.red.l)
      .rect(x + 2, y, 1, 2, R.white.h)
      .set(x + 4, y + 1, R.white.h);
  },
};
imp.airbase = (() => {
  const s = new Spr();
  airbase.hangar(s, 4, 3);
  airbase.runway(s, 2, 29, 13);
  airbase.windsock(s, 25, 3);
  return s.outline();
})();
imp.mine = special((s) => {
  s.ball(16, 26, 9, 6, R.stone);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) if (y > 27) s.p[y * S + x] = null;
  s.rect(12, 18, 9, 10, '#141418');
  s.rect(11, 16, 2, 12, R.wood.m).rect(20, 16, 2, 12, R.wood.m).rect(10, 15, 13, 2, R.wood.l);
  s.line(23, 27, 28, 20, R.wood.l).line(26, 19, 30, 22, R.metal.l, 1);
});
imp.pollution = special((s) => {
  for (const [x, y, r] of [
    [10, 12, 4],
    [21, 9, 3.5],
    [16, 21, 5],
    [25, 22, 3.6],
    [8, 25, 3],
  ]) {
    s.ellipse(x, y, r, r * 0.7, '#4a4a2a');
    s.ellipse(x - 0.5, y - 0.5, r * 0.6, r * 0.4, '#7a7a3a');
    s.set(x + 1, y - 1, '#b8b860');
  }
});
const roadLine = (dir) => {
  const [dx, dy] = { n: [0, -1], ne: [1, -1], e: [1, 0], se: [1, 1], s: [0, 1], sw: [-1, 1], w: [-1, 0], nw: [-1, -1] }[
    dir
  ];
  return { dx, dy, len: 16.5 * Math.max(Math.abs(dx), Math.abs(dy)) };
};
// How far each direction's lane bends to one side, and the smaller wiggle on top, as fractions of its length.
const BEND = {
  n: [0.16, 0.06],
  ne: [-0.2, 0.05],
  e: [0.22, -0.06],
  se: [0.08, 0.07],
  s: [-0.1, -0.07],
  sw: [0.24, -0.04],
  w: [-0.06, 0.06],
  nw: [0.18, -0.05],
};
for (const dir of ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw']) {
  const { dx, dy } = roadLine(dir),
    road = new Spr(),
    rail = new Spr();
  const steps = 18;
  // The track's width and edges wander by noise that repeats every tile, read where each step of it is, so a
  //  neighbour's road meets it at the same width; darker ruts run either side of the middle, with the odd stone.
  // The lane bends to one side and back as it goes, coming in square on at the edge or corner, where the neighbour's
  //  carries on. Each direction bends its own way and by its own amount, with a smaller wiggle on top (`BEND`), so a run
  //  through a tile is a gentle S, a C or nearly straight, and a long road wanders like a lane.
  const step = Math.hypot(dx, dy),
    len = 16 * step,
    lane = (i) => {
      const s = (i / 2) * step,
        t = Math.min(1, s / len),
        [big, small] = BEND[dir],
        o = len * (big * Math.sin(Math.PI * t) + small * Math.sin(2 * Math.PI * t)) * (1 - t);
      return [15.5 + (dx * i) / 2 - (dy / step) * o, 15.5 + (dy * i) / 2 + (dx / step) * o];
    },
    wide = (x, y) => 0.6 + pnoise(x, y, 8, 95) * 0.6 + pnoise(x, y, 2, 97) * 0.3;
  for (let i = 0; i <= steps * 2; i++) {
    const [x, y] = lane(i);
    const k = wide(x, y);
    road.ellipse(x + 0.5, y + 0.5, 2.3 * k, 2.3 * k, '#8a6a3c');
  }
  for (let i = 0; i <= steps * 2; i++) {
    const [x, y] = lane(i);
    const k = wide(x, y);
    road.ellipse(x + 0.5, y + 0.5, 1.4 * k, 1.4 * k, '#b89460');
  }
  {
    for (let i = 0; i <= steps * 2; i++) {
      // Either side of the lane as it bends, not of the straight line.
      const [x, y] = lane(i),
        [ax, ay] = lane(i + 1),
        [bx, by] = lane(i - 1),
        tl = Math.hypot(ax - bx, ay - by) || 1;
      for (const side of [-1, 1]) {
        const rx = Math.round(x - ((ay - by) / tl) * side),
          ry = Math.round(y + ((ax - bx) / tl) * side);
        if (h1(rx, ry, 91) > 0.4 && road.get(rx, ry)) road.set(rx, ry, '#8e6e42');
      }
      if (h1(Math.round(x), Math.round(y), 90) > 0.93) road.set(x, y, '#d8c49a');
    }
  }
  // sleepers every 4px measured from the edge, so neighbouring tiles' sleepers line up
  const px = -dy,
    py = dx,
    norm = Math.hypot(px, py) || 1,
    ux = px / norm,
    uy = py / norm;
  for (let i = 0; i <= steps; i++) {
    const x = 15.5 + dx * i,
      y = 15.5 + dy * i,
      along = dx ? wrap(Math.round(x)) : wrap(Math.round(y));
    if (along % 4 === 2)
      for (let k = -3; k <= 3; k++) rail.set(Math.round(x + ux * k), Math.round(y + uy * k), R.wood.m);
  }
  for (let i = 0; i <= steps * 2; i++) {
    const x = 15.5 + (dx * i) / 2,
      y = 15.5 + (dy * i) / 2;
    for (const k of [-2, 2]) rail.set(Math.round(x + ux * k), Math.round(y + uy * k), '#c4ccd4');
  }
  imp[`road_${dir}`] = road;
  imp[`railroad_${dir}`] = rail;
}

// ---------- fog ----------
const fog = {};
for (const d of DIRS) {
  const t = new Spr();
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const dist = d === 'n' ? y : d === 's' ? S - 1 - y : d === 'w' ? x : S - 1 - x;
      const along = d === 'n' || d === 's' ? x : y,
        depth = 7 + pnoise(along, DIRS.indexOf(d) * 8, 4, 80) * 5;
      if (BAYER[(y % 4) * 4 + (x % 4)] / 16 < 1 - dist / depth) t.set(x, y, '#000000');
    }
  fog[`fog_${d}`] = t;
}

module.exports = {
  terrainSprites,
  variantCounts,
  specials,
  imp,
  fog,
  MASKS,
  defs,
  coverage,
  keepInside,
  variantsOf,
  farmBand,
  airbase,
};
