// Free for All Shooter: Waffen, Figuren und Kisten aus Quadern. Ein Quader: [x, y, z, Breite, Höhe, Tiefe, Farbe], Mitte in Metern, vorn ist −z.
// Dieselben Listen ergeben die 3D-Modelle (ffa-gfx.js) und die Seitenansicht als Symbol (gunIcon, ffa.js).
const M = 0x3A3F4B, D = 0x23262E, L = 0x6B7280, W = 0x9A6A3C, W2 = 0x7C5230, A = 0x5B5BF0;
export const GUNS = {
  pistol: { muzzle: -.2, boxes: [[0, .03, -.05, .045, .055, .27, M], [0, .062, -.05, .035, .012, .25, L], [0, .03, -.195, .025, .025, .03, D], [0, -.06, .045, .04, .13, .06, D], [0, -.015, -.02, .012, .045, .06, D], [0, .075, .06, .012, .016, .02, A]] },
  rifle: { muzzle: -.52, boxes: [[0, .02, 0, .06, .09, .4, M], [0, .03, -.27, .045, .05, .2, L], [0, .03, -.44, .022, .022, .18, D], [0, -.1, -.07, .038, .17, .07, D], [0, -.075, .1, .038, .12, .055, D], [0, .005, .29, .045, .1, .2, M], [0, .085, -.02, .03, .05, .12, D], [0, .085, -.085, .02, .03, .012, A], [0, -.01, -.27, .05, .03, .16, A]] },
  shotgun: { muzzle: -.5, boxes: [[0, .035, -.26, .036, .036, .5, D], [0, -.008, -.22, .03, .03, .4, L], [0, -.01, -.24, .056, .05, .15, W], [0, .015, .06, .055, .09, .2, M], [0, -.02, .24, .046, .09, .22, W], [0, -.055, .15, .04, .07, .06, W2], [0, .058, -.49, .01, .014, .012, 0xF5A524]] },
  sniper: { muzzle: -.74, boxes: [[0, .01, .02, .055, .08, .42, 0x3F5B46], [0, .02, -.42, .026, .026, .56, D], [0, .02, -.71, .04, .04, .06, D], [0, -.02, .31, .05, .11, .22, 0x3F5B46], [0, -.07, .13, .04, .1, .055, 0x30473A], [0, -.06, -.04, .036, .08, .09, D], [0, .105, -.02, .046, .046, .24, D], [0, .105, -.145, .056, .056, .03, L], [0, .105, .105, .056, .056, .03, L], [0, .07, -.02, .02, .03, .05, M]] },
};
const hex = c => '#' + c.toString(16).padStart(6, '0');
export function gunIcon(key) {
  const b = GUNS[key].boxes, x0 = Math.min(...b.map(q => q[2] - q[5] / 2)), x1 = Math.max(...b.map(q => q[2] + q[5] / 2)), y0 = Math.min(...b.map(q => q[1] - q[4] / 2)), y1 = Math.max(...b.map(q => q[1] + q[4] / 2));
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', `${-x1 * 100 - 2} ${-y1 * 100 - 2} ${(x1 - x0) * 100 + 4} ${(y1 - y0) * 100 + 4}`); s.setAttribute('aria-hidden', 'true'); s.setAttribute('class', 'ffa-gun');
  // von rechts gesehen: Lauf zeigt nach rechts
  b.forEach(([, y, z, , h, d, c]) => { const r = document.createElementNS(s.namespaceURI, 'rect'); r.setAttribute('x', (-(z + d / 2) * 100).toFixed(1)); r.setAttribute('y', (-(y + h / 2) * 100).toFixed(1)); r.setAttribute('width', (d * 100).toFixed(1)); r.setAttribute('height', (h * 100).toFixed(1)); r.setAttribute('fill', hex(c === M || c === D ? c + 0x1A1A1E : c)); s.append(r); });
  return s;
}
const SKIN = 0xF0C49A, HAIR = [0x4A3222, 0x2B2B33, 0xC98A3C, 0x8A3B2A, 0xE5D3A0], PANTS = 0x343A4A, SHOE = 0x22252D;
const mix = (c, k) => { const f = v => Math.max(0, Math.min(255, Math.round(v * k))); return (f(c >> 16) << 16) | (f(c >> 8 & 255) << 8) | f(c & 255); };
// Teile der Figur, jeweils um ihr Gelenk: Kopf (Hals), Rumpf (Hüfte), Arm (Schulter), Bein (Hüfte)
export function figure(color, i) {
  const h = HAIR[i % HAIR.length], dk = mix(color, .72), lt = mix(color, 1.25);
  return {
    head: [[0, .23, 0, .46, .46, .46, SKIN], [0, .42, .02, .5, .12, .5, h], [0, .3, .2, .5, .24, .1, h], [-.11, .23, -.235, .07, .1, .02, 0x24262C], [.11, .23, -.235, .07, .1, .02, 0x24262C], [0, .09, -.235, .14, .03, .02, 0xB5764F], ...(i % 3 === 0 ? [[0, .41, -.02, .54, .07, .54, color], [0, .39, -.32, .36, .04, .14, dk]] : i % 3 === 1 ? [[0, .35, 0, .52, .08, .52, color]] : [])],
    body: [[0, .32, 0, .5, .64, .28, color], [0, .05, 0, .52, .1, .3, SHOE], [0, .42, -.145, .3, .22, .02, lt], [0, .36, .22, .36, .42, .18, dk], [0, .5, .22, .3, .08, .2, lt]],
    arm: [[0, -.14, 0, .17, .36, .18, color], [0, -.42, 0, .15, .24, .16, SKIN]],
    leg: [[0, -.3, 0, .2, .6, .22, PANTS], [0, -.66, -.03, .22, .14, .3, SHOE]],
  };
}
export const CHEST = { base: [[0, .24, 0, .92, .48, .62, 0xA8713A], [0, .24, 0, .96, .1, .66, 0xF0B93A], [-.36, .24, 0, .1, .5, .66, 0xF0B93A], [.36, .24, 0, .1, .5, .66, 0xF0B93A], [0, .36, -.33, .16, .2, .04, 0xFFE08A]], lid: [[0, .11, -.31, .92, .22, .62, 0xB97F45], [-.36, .115, -.31, .1, .24, .66, 0xF0B93A], [.36, .115, -.31, .1, .24, .66, 0xF0B93A]] };
export const HEAL_BOX = { band: [[0, 0, 0, .13, .13, .1, 0xF4F4F4], [0, 0, -.052, .08, .025, .01, 0xE5484D], [0, 0, -.052, .025, .08, .01, 0xE5484D]], shield: [[0, -.02, 0, .09, .16, .09, 0x4CC3FF], [0, .08, 0, .05, .06, .05, 0xDDF4FF], [0, .12, 0, .06, .03, .06, 0x8E6C4A]], medi: [[0, 0, 0, .24, .16, .1, 0xE5484D], [0, 0, -.052, .1, .03, .01, 0xFFFFFF], [0, 0, -.052, .03, .1, .01, 0xFFFFFF], [0, .1, 0, .1, .03, .03, 0x9A2B30]] };
export const SHIPM = [[0, 6.2, 0, 3.4, 3.4, 11, 0x5B5BF0], [0, 6.2, 0, 4.2, 2.4, 9.4, 0x6C6CF5], [0, 6.2, 0, 2.4, 4.2, 9.4, 0x5050DE], [0, 6.2, 0, 4.4, .8, 6, 0xF5C542], [0, 6.2, 5.9, .3, 3.6, 1.8, 0xE5484D], [0, 6.2, 5.9, 3.6, .3, 1.8, 0xE5484D], [0, -.15, 0, 2.6, .3, 5.6, 0xB98B50], [-1.35, .4, 0, .14, .9, 5.6, 0x7C5230], [1.35, .4, 0, .14, .9, 5.6, 0x7C5230], [0, .4, -2.8, 2.6, .9, .14, 0x7C5230], [0, .4, 2.8, 2.6, .9, .14, 0x7C5230], [-1.25, 2.4, -2.6, .1, 4, .1, 0xE8E0CF], [1.25, 2.4, -2.6, .1, 4, .1, 0xE8E0CF], [-1.25, 2.4, 2.6, .1, 4, .1, 0xE8E0CF], [1.25, 2.4, 2.6, .1, 4, .1, 0xE8E0CF]];
