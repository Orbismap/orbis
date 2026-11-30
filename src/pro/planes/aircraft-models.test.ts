import { describe, expect, it } from 'vitest';
import { GLB_MODELS, glbFor, TYPE_MODEL } from './aircraft-models';

describe('aircraft models', () => {
  it('every type points at a known model', () => {
    for (const [type, [id]] of Object.entries(TYPE_MODEL)) expect(GLB_MODELS[id], type).toBeDefined();
  });
  it('stretches a model to the length of the type', () => {
    expect(glbFor('B738')).toMatchObject({ id: 'fg-b738', length: 39.5 });
    expect(glbFor('B78X')!.factor).toBeCloseTo(68.3 / GLB_MODELS['fg-b789']!.length);
    expect(glbFor('A20N')).toEqual({ id: 'a320neo', length: 37.57, factor: 1, livery: false });
  });
  it('shows military aircraft in their own paint', () => {
    for (const [type, id] of [['EUFI', 'mil-eurofighter'], ['A400', 'mil-a400m'], ['C17', 'mil-c17'], ['C30J', 'mil-c130']]) {
      expect(glbFor(type), type).toMatchObject({ id, livery: true });
    }
    // a civil model does not become a military one
    expect(glbFor('A332')!.livery).toBe(false);
  });
  it('knows nothing of other types', () => {
    expect(glbFor('XXXX')).toBeUndefined();
    expect(glbFor(undefined)).toBeUndefined();
    expect(glbFor('')).toBeUndefined();
  });
});
