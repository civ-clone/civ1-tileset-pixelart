// Contact sheet of every building's icon at 3×, on a dark background and then a pale one, as the interface has both:
//  the city improvements, seven to a row, then the Wonders, also seven to a row, each in SPEC.md's order:
//  `node tools/sheet-buildings.js [out.png]`.
const { Spr, png } = require('../src/lib');
const buildings = require('../src/buildings');

const COLS = 7,
  CELL = { w: 22, h: 16 },
  GAP = 6;
const groups = ['city-improvements/', 'wonders/'].map((prefix) =>
  Object.entries(buildings)
    .filter(([name]) => name.startsWith(prefix))
    .map(([, f]) => f())
);
const rows = groups.map((g) => Math.ceil(g.length / COLS)),
  w = COLS * CELL.w + GAP,
  h = (rows[0] + rows[1]) * CELL.h + GAP * 2;
const sheet = new Spr(w * 2, h);
['#1f242d', '#e9e4d6'].forEach((background, side) => {
  sheet.rect(side * w, 0, w, h, background);
  let y = GAP / 2;
  groups.forEach((group, g) => {
    group.forEach((s, i) =>
      sheet.over(
        s,
        side * w + GAP / 2 + (i % COLS) * CELL.w + (CELL.w - s.w) / 2,
        y + Math.floor(i / COLS) * CELL.h + (CELL.h - s.h) / 2
      )
    );
    y += rows[g] * CELL.h + GAP;
  });
});
png(sheet, 3, process.argv[2] || 'out/buildings-sheet.png');
