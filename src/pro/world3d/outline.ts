import * as THREE from 'three';

// Outline of a selected object by the inverted hull technique: the same geometry drawn once more, back faces only,
// every vertex pushed out along its normal by a width that is constant on screen.

/**
 * Turns every triangle so that its front faces where its stored normals point. Mirrored shapes (`scale(-1, 1, 1)`) have
 * the opposite winding: front and back are swapped there, so an outline made of back faces covers the shape itself, and
 * a double-sided material lights it from the wrong side. Changes `g` (and gives it an index when a triangle has to turn).
 */
export function alignWinding(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const pos = g.getAttribute('position');
  const nor = g.getAttribute('normal');
  const index = Array.from({ length: g.index?.count ?? pos.count }, (_, i) => g.index?.getX(i) ?? i);
  const [a, b, c, n] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  let turned = false;
  for (let i = 0; i + 2 < index.length; i += 3) {
    const [ia, ib, ic] = [index[i]!, index[i + 1]!, index[i + 2]!];
    a.fromBufferAttribute(pos, ia);
    b.fromBufferAttribute(pos, ib).sub(a);
    c.fromBufferAttribute(pos, ic).sub(a);
    n.set(nor.getX(ia) + nor.getX(ib) + nor.getX(ic), nor.getY(ia) + nor.getY(ib) + nor.getY(ic), nor.getZ(ia) + nor.getZ(ib) + nor.getZ(ic));
    if (b.cross(c).dot(n) >= 0) continue;
    index[i + 1] = ic;
    index[i + 2] = ib;
    turned = true;
  }
  if (turned) g.setIndex(index);
  return g;
}

/**
 * The shapes for an outline: normals averaged over the corners that share a place, so that pushing every vertex out
 * along its normal keeps hard edges closed. The winding follows the stored normals (see `alignWinding`), because only
 * back faces are drawn.
 */
export function hull(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const nor = g.getAttribute('normal') as THREE.BufferAttribute;
  const key = (i: number) => `${Math.round(pos.getX(i) * 1000)},${Math.round(pos.getY(i) * 1000)},${Math.round(pos.getZ(i) * 1000)}`;
  const sums = new Map<string, THREE.Vector3>();
  for (let i = 0; i < pos.count; i++) {
    const k = key(i);
    const s = sums.get(k) ?? sums.set(k, new THREE.Vector3()).get(k)!;
    s.x += nor.getX(i);
    s.y += nor.getY(i);
    s.z += nor.getZ(i);
  }
  const out = alignWinding(g.clone());
  const n = out.getAttribute('normal') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const s = sums.get(key(i))!.clone().normalize();
    n.setXYZ(i, s.x, s.y, s.z);
  }
  return out;
}

/** One outline geometry per model (see `hull`); the caller owns them, the sources are disposed. */
export function hullsOf<K extends string>(models: Record<K, THREE.BufferGeometry>): Record<K, THREE.BufferGeometry> {
  const out = {} as Record<K, THREE.BufferGeometry>;
  for (const k of Object.keys(models) as K[]) {
    out[k] = hull(models[k]);
    models[k].dispose();
  }
  return out;
}

/** The outline's material: `width.value` is the offset in model units (the instance matrix scales it with the model). */
export function outlineMaterial(width: { value: number }, color: number): THREE.MeshBasicMaterial {
  const mat = new THREE.MeshBasicMaterial({ color, side: THREE.BackSide });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uOutline = width;
    shader.vertexShader = shader.vertexShader
      .replace('void main() {', 'uniform float uOutline;\nvoid main() {')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed += normal * uOutline;');
  };
  return mat;
}
