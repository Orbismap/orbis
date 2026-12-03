import { describe, expect, it, vi } from 'vitest';
import { tileOf } from '../../data/tilePoints';
import type { HintReader } from './hints';
import { StepHintSource } from './step-hints';

const [X, Y] = tileOf(13.4, 52.5, 14);
const reader = (o: Partial<HintReader> = {}): HintReader & { read: ReturnType<typeof vi.fn> } => ({ ready: async () => true, read: vi.fn(async () => null), ...o }) as never;
const box = (): [number, number, number, number] => [13.4, 52.5, 13.401, 52.501];

describe('StepHintSource', () => {
  it('reads nothing where there is no hint file', async () => {
    const r = reader({ ready: async () => false });
    expect(await new StepHintSource(r).around(box())).toEqual([]);
    expect(r.read).not.toHaveBeenCalled();
  });
  it('reads the tiles around a box once, and keeps them (a place without a hint tile is an empty one)', async () => {
    const r = reader();
    const src = new StepHintSource(r);
    const first = await src.around(box());
    expect(first.length).toBeGreaterThanOrEqual(1);
    const reads = r.read.mock.calls.length;
    expect(r.read.mock.calls.some(([x, y]) => x === X && y === Y)).toBe(true);
    await src.around(box());
    expect(r.read.mock.calls.length).toBe(reads);
  });
  it('leaves a tile that cannot be read out for now, and asks for it again the next time', async () => {
    let fail = true;
    const r = reader({ read: vi.fn(async () => { if (fail) throw new Error('offline'); return null; }) as never });
    const src = new StepHintSource(r);
    expect(await src.around(box())).toEqual([]);
    fail = false;
    expect((await src.around(box())).length).toBeGreaterThanOrEqual(1);
  });
  it('does not read for a view of a whole region', async () => {
    const r = reader();
    expect(await new StepHintSource(r).around([12, 51, 15, 54])).toEqual([]);
    expect(r.read).not.toHaveBeenCalled();
  });
});
