import { describe, expect, it } from 'vitest';
import { densify, palette, THICKNESS, type XY } from './deck';
import { archAt, ARCH_STEPS, bridgeForm, buildForm, mainSpan, planArches, planCables, planForm, planPylons, planTruss, trussHeight, type FormInput, type Seg } from './forms';

/** a straight deck of `len` m along x at `h` over flat ground at 0 (top of the deck), piers at `stations` */
const input = (o: Partial<FormInput> & { len?: number; h?: number; half?: number } = {}): FormInput => {
  const { p, s } = densify([[0, 0], [o.len ?? 120, 0]] as XY[]);
  const half = o.half ?? 5;
  return { p, s, z: p.map(() => o.h ?? 14), ground: p.map(() => 0), left: p.map(() => half), right: p.map(() => half), wallL: p.map(() => true), wallR: p.map(() => true), kind: 'road', stations: [], ...o };
};

describe('bridgeForm: the form from the hints', () => {
  it('knows the structures, and a bridge with none (or an unknown one) is a beam', () => {
    for (const [v, f] of [['arch', 'arch'], ['truss', 'truss'], ['suspension', 'suspension'], ['cable_stayed', 'cable-stayed'], ['simple_suspension', 'simple-suspension'], ['beam', 'beam'], ['humpback', 'beam'], ['floating', 'beam']] as const) expect(bridgeForm(v).form).toBe(f);
    expect(bridgeForm(undefined).form).toBe('beam');
    expect(bridgeForm('zeppelin').form).toBe('beam');
  });
  it('takes the first known value of several', () => {
    expect(bridgeForm('arch;beam').form).toBe('arch');
    expect(bridgeForm('zeppelin;truss').form).toBe('truss');
    expect(bridgeForm('Beam;arch').form).toBe('beam');
  });
  it('reads pylons from the support', () => {
    expect(bridgeForm('cable-stayed', 'pylon').pylon).toBe(true);
    expect(bridgeForm('cable-stayed', 'pier;pylon').pylon).toBe(true);
    expect(bridgeForm('cable-stayed').pylon).toBe(false);
  });
  it('a plan of a beam, a humpback or an unknown form adds nothing', () => {
    for (const structure of [undefined, 'beam', 'humpback', 'nonsense']) {
      const plan = planForm(input({ structure }));
      expect(plan.form).toBe('beam');
      expect(buildForm(input({ structure }))).toBeNull();
    }
  });
});

describe('arches', () => {
  const under = (i: FormInput) => i.z[0]! - THICKNESS[i.kind];
  it('stay under the deck and over the ground, one per span', () => {
    const i = input({ len: 120, h: 14, stations: [40, 80], structure: 'arch' });
    const arches = planArches(i);
    expect(arches).toHaveLength(3);
    for (const a of arches) {
      expect(a.rise).toBeGreaterThanOrEqual(2);
      for (let k = 0; k <= ARCH_STEPS; k++) {
        const q = archAt(a, k);
        expect(q.z + a.ring).toBeLessThanOrEqual(under(i) + 1e-6);
        expect(q.z).toBeGreaterThanOrEqual(0);
      }
    }
    const mesh = buildForm(i)!;
    let top = -Infinity, low = Infinity;
    for (let k = 2; k < mesh.pos.length; k += 3) { top = Math.max(top, mesh.pos[k]!); low = Math.min(low, mesh.pos[k]!); }
    expect(top).toBeLessThanOrEqual(under(i) + 0.2);
    expect(low).toBeGreaterThanOrEqual(0);
  });
  it('have no room under a low deck', () => {
    expect(planArches(input({ h: 3, stations: [40, 80], structure: 'arch' }))).toHaveLength(0);
    expect(buildForm(input({ h: 3, structure: 'arch' }))).toBeNull();
  });
  it('are left out where the ground rises into the ring (a deck over a bank)', () => {
    const i = input({ len: 60, h: 12, structure: 'arch' });
    const hill = { ...i, ground: i.p.map(([x]) => (x > 20 && x < 40 ? 11 : 0)) };
    expect(planArches(hill)).toHaveLength(0);
  });
  it('close the spandrel on a short span and put columns on a long one', () => {
    const short = planArches(input({ len: 18, h: 9, structure: 'arch' }));
    expect(short[0]?.closed).toBe(true);
    const long = planArches(input({ len: 100, h: 30, structure: 'arch' }));
    expect(long[0]?.closed).toBe(false);
    expect(buildForm(input({ len: 18, h: 9, structure: 'arch' }))).not.toBeNull();
  });
});

describe('trusses', () => {
  it('are an eighth of the span high, between 3 and 12 m', () => {
    expect(trussHeight(8)).toBe(3);
    expect(trussHeight(40)).toBe(5);
    expect(trussHeight(400)).toBe(12);
  });
  it('stand on the deck edge on both sides, as high as asked, outside the parapet', () => {
    const i = input({ len: 64, h: 6, structure: 'truss' });
    const segs = planTruss(i);
    expect(segs.length).toBeGreaterThan(20);
    const maxZ = Math.max(...segs.flatMap((s) => [s.a[2], s.b[2]]));
    expect(maxZ - 6).toBeCloseTo(8, 6);
    expect(new Set(segs.map((s) => Math.sign(s.a[1]))).size).toBe(2);
    for (const s of segs) expect(Math.abs(s.a[1])).toBeGreaterThanOrEqual(5);
  });
  it('are left out on a side where the deck meets another', () => {
    const i = input({ len: 64, h: 6, structure: 'truss' });
    const one = planTruss({ ...i, wallR: i.p.map(() => false) });
    expect(one.length).toBe(planTruss(i).length / 2);
    expect(one.every((s) => s.a[1] > 0)).toBe(true);
  });
});

describe('pylons and cables', () => {
  it('stand at the ends of the main span', () => {
    expect(mainSpan(350, [50, 250, 300])).toEqual({ from: 50, to: 250 });
    expect(planPylons('suspension', 350, [50, 250, 300]).at).toEqual([50, 250]);
    expect(planPylons('cable-stayed', 350, [50, 250, 300]).at).toEqual([50, 250]);
  });
  it('count a span over water as longer', () => {
    expect(mainSpan(300, [100, 190], [{ from: 100, to: 190 }])).toEqual({ from: 100, to: 190 });
    expect(mainSpan(300, [100, 190])).toEqual({ from: 190, to: 300 });
  });
  it('are put at the ends of the deck a seventh in where there are no piers, and with support=pylon at every long span', () => {
    expect(planPylons('suspension', 140, []).at.map(Math.round)).toEqual([20, 120]);
    expect(planPylons('cable-stayed', 100, []).at).toEqual([50]);
    expect(planPylons('cable-stayed', 600, [100, 250, 400, 500], [], false).at).toEqual([100, 250]);
    expect(planPylons('cable-stayed', 600, [100, 250, 400, 500], [], true).at).toEqual([100, 250, 400, 500]);
  });
  it('have a footbridge on cables its towers at the ends', () => {
    const { at, height } = planPylons('simple-suspension', 40, []);
    expect(at).toEqual([2.5, 37.5]);
    expect(height).toBe(4);
  });

  const onEdge = (c: [number, number, number], half: number) => Math.abs(Math.abs(c[1]) - half);
  it('a suspension bridge has its main cables from pylon top to pylon top, hangers on the deck edge', () => {
    const i = input({ len: 400, h: 20, stations: [100, 300], structure: 'suspension', half: 6 });
    const { pylons, cables } = planCables(i, 'suspension');
    expect(pylons.map((p) => p.at)).toEqual([100, 300]);
    expect(pylons[0]!.legs).toHaveLength(2);
    const tops = pylons.flatMap((p) => p.legs.map((l) => l.top));
    const near = (a: [number, number, number], list: [number, number, number][]) => list.some((b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 1e-6);
    // the main cable starts and ends on pylon tops
    const mainIn = cables.filter((c) => near(c.a, tops) || near(c.b, tops));
    expect(mainIn.length).toBeGreaterThanOrEqual(4);
    // the tops are above the deck by the pylon height; cables never dip under the deck
    for (const t of tops) expect(t[2]).toBeCloseTo(20 + pylons[0]!.height, 6);
    for (const c of cables) { expect(c.a[2]).toBeGreaterThanOrEqual(20 - 1e-6); expect(c.b[2]).toBeGreaterThanOrEqual(20 - 1e-6); }
    // hangers (short vertical members) stand just outside the deck edge, at the deck's height
    const hangers = cables.filter((c) => c.a[0] === c.b[0] && c.a[1] === c.b[1]);
    expect(hangers.length).toBeGreaterThan(10);
    for (const h of hangers) { expect(h.a[2]).toBeCloseTo(20.1, 6); expect(onEdge(h.a, 6)).toBeLessThan(2.7); }
  });
  it('a cable-stayed bridge has stays from the pylon to the deck edge, the far ones higher', () => {
    const i = input({ len: 400, h: 20, stations: [100, 300], structure: 'cable-stayed', half: 6 });
    const { pylons, cables } = planCables(i, 'cable-stayed');
    expect(pylons).toHaveLength(2);
    const tops = pylons[0]!.legs.map((l) => l.top);
    expect(cables.length).toBeGreaterThan(20);
    for (const c of cables) {
      // one end on the deck (a metre or so outside its edge, a decimetre over it), the other on the pylon's leg below its top
      expect(c.b[2]).toBeCloseTo(20.1, 6);
      expect(onEdge(c.b, 6)).toBeLessThan(2.7);
      expect(c.a[2]).toBeLessThanOrEqual(tops[0]![2] + 1e-6);
      expect(c.a[2]).toBeGreaterThan(20 + pylons[0]!.height * 0.49);
      expect(pylons.some((p) => p.legs.some((l) => Math.hypot(l.top[0] - c.a[0], l.top[1] - c.a[1]) < 1e-6))).toBe(true);
    }
  });
  it('has one leg and one cable side where the deck has one edge of its own', () => {
    const i = input({ len: 400, h: 20, stations: [100, 300], structure: 'cable-stayed' });
    const { pylons, cables } = planCables({ ...i, wallR: i.p.map(() => false) }, 'cable-stayed');
    expect(pylons[0]!.legs).toHaveLength(1);
    expect(cables.every((c: Seg) => c.a[1] > 0)).toBe(true);
  });
});

describe('palette: concrete, steel, slab', () => {
  const road = { asphalt: '#8b9099', mark: '#f8f6f2', foot: '#d8d2c8', cycle: '#a3c7b2', bridgeKerb: '#5f646d' };
  const lum = (c: readonly number[]) => 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
  it('has steel and cables, light on a dark map and dark on a light one', () => {
    const [light, dark] = [palette(road, false), palette(road, true)];
    for (const p of [light, dark]) { expect(lum(p.steel)).toBeGreaterThan(0); expect(lum(p.cable)).toBeGreaterThan(0); }
    expect(lum(dark.steel)).toBeLessThan(lum(light.steel));
    expect(lum(dark.cable)).toBeGreaterThan(lum(dark.steel) * 0.8);
  });
  it('has piers slightly darker than the underside of the deck, on both maps', () => {
    for (const dark of [true, false]) {
      const p = palette(road, dark);
      expect(lum(p.pier)).toBeLessThan(lum(p.under));
      expect(lum(p.pier)).toBeGreaterThan(lum(p.under) * 0.6);
    }
  });
  it('has the top of the slab nearly the asphalt', () => {
    for (const dark of [true, false]) {
      const p = palette(road, dark);
      expect(Math.abs(lum(p.slab) - lum(p.road))).toBeLessThan(Math.abs(lum(p.concrete) - lum(p.road)) * 0.2);
    }
  });
});

describe('what a form costs', () => {
  const tris = (o: Parameters<typeof input>[0]) => buildForm(input(o))!.tris;
  it('stays light: an arch bridge, a truss and a cable-stayed bridge of the usual sizes', () => {
    const arch = tris({ len: 120, h: 14, stations: [40, 80], structure: 'arch' });
    const truss = tris({ len: 80, h: 8, stations: [40], structure: 'truss' });
    const stayed = tris({ len: 400, h: 20, stations: [100, 300], structure: 'cable-stayed', half: 6 });
    const hung = tris({ len: 400, h: 20, stations: [100, 300], structure: 'suspension', half: 6 });
    if (process.env.FORM_COUNTS) console.log({ arch, truss, stayed, hung });
    expect(arch).toBeLessThan(1000);
    expect(truss).toBeLessThan(1000);
    expect(stayed).toBeLessThan(2500);
    expect(hung).toBeLessThan(2500);
  });
});
