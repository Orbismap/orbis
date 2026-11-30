import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { hullGeometries, planeGeometries } from '../planes/models';
import { alignWinding, hull } from './outline';

/** Triangles whose front faces away from their normals. */
function turnedAway(g: THREE.BufferGeometry): number {
  const pos = g.getAttribute('position');
  const nor = g.getAttribute('normal');
  const at = (i: number) => g.index?.getX(i) ?? i;
  let n = 0;
  for (let i = 0; i < (g.index?.count ?? pos.count); i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => new THREE.Vector3().fromBufferAttribute(pos, at(i + k))) as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
    const sum = new THREE.Vector3();
    for (const k of [0, 1, 2]) sum.add(new THREE.Vector3(nor.getX(at(i + k)), nor.getY(at(i + k)), nor.getZ(at(i + k))));
    if (b.sub(a).cross(c.sub(a)).dot(sum) < -1e-9) n++;
  }
  return n;
}

describe('alignWinding', () => {
  it('turns the triangles of a mirrored shape, with and without an index', () => {
    for (const g of [new THREE.BoxGeometry(1, 2, 3), new THREE.BoxGeometry(1, 2, 3).toNonIndexed()]) {
      g.scale(-1, 1, 1);
      expect(turnedAway(g)).toBe(12);
      expect(turnedAway(alignWinding(g))).toBe(0);
    }
  });
  it('leaves a correct shape alone', () => {
    const g = new THREE.BoxGeometry(1, 1, 1).toNonIndexed();
    expect(alignWinding(g).index).toBeNull();
  });
});

describe('outline of the selected aircraft', () => {
  it('a mirrored shape gets a correct hull and stays as it is itself', () => {
    const g = new THREE.BoxGeometry(1, 1, 1).scale(-1, 1, 1);
    expect(turnedAway(hull(g))).toBe(0);
    expect(turnedAway(g)).toBe(12);
  });
  // a back face that is really a front face would cover the aircraft with the colour of the outline (its left wing was white)
  it('no model is covered by its own outline', () => {
    for (const [key, g] of Object.entries({ ...planeGeometries() })) expect(turnedAway(g), key).toBe(0);
    for (const [key, g] of Object.entries(hullGeometries())) {
      const solid = planeGeometries()[key]!;
      expect((g.index?.count ?? g.getAttribute('position').count), key).toBe(solid.index?.count ?? solid.getAttribute('position').count);
    }
  });
});
