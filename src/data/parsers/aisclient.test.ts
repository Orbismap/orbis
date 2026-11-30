import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AisClient, HIDDEN_MS, type AisBoxes } from './aisclient';

const BOXES: AisBoxes = [[[53, 9], [54, 11]]];

class FakeSocket {
  static OPEN = 1;
  static all: FakeSocket[] = [];
  readyState = 0;
  sent: string[] = [];
  closed = false;
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  constructor(public url: string) { FakeSocket.all.push(this); }
  send(text: string) { this.sent.push(text); }
  close() { this.closed = true; this.readyState = 3; }
  open() { this.readyState = 1; this.onopen?.(); }
}

describe('AisClient', () => {
  const doc = { hidden: false, listener: undefined as (() => void) | undefined, addEventListener(_: string, f: () => void) { this.listener = f; }, removeEventListener() { this.listener = undefined; } };
  const hide = (hidden: boolean) => { doc.hidden = hidden; doc.listener?.(); };
  const states: string[] = [];
  let client: AisClient;

  beforeEach(() => {
    vi.useFakeTimers();
    FakeSocket.all = [];
    states.length = 0;
    doc.hidden = false;
    vi.stubGlobal('document', doc);
    vi.stubGlobal('WebSocket', FakeSocket);
    client = new AisClient({ onMessage() {}, onState: (s) => { states.push(s); } });
  });
  afterEach(() => { client.destroy(); vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('only ever connects to the proxy, also after many failures', async () => {
    client.setBoxes(BOXES);
    for (let i = 0; i < 6; i++) {
      FakeSocket.all.at(-1)!.onclose?.();
      await vi.advanceTimersByTimeAsync(60_000);
    }
    expect(FakeSocket.all).toHaveLength(7);
    for (const ws of FakeSocket.all) expect(ws.url).toMatch(/^wss:\/\/[^/]+\/ais$/);
    expect(states).toContain('down');
  });

  it('disconnects in the background and comes back with the latest area', async () => {
    client.setBoxes(BOXES);
    const first = FakeSocket.all[0]!;
    first.open();
    expect(JSON.parse(first.sent[0]!)).toEqual({ BoundingBoxes: BOXES });
    hide(true);
    await vi.advanceTimersByTimeAsync(HIDDEN_MS / 2);
    hide(false);
    await vi.advanceTimersByTimeAsync(HIDDEN_MS);
    expect(first.closed).toBe(false); // a short switch
    hide(true);
    await vi.advanceTimersByTimeAsync(HIDDEN_MS);
    expect(first.closed).toBe(true);
    const moved: AisBoxes = [[[35, 139], [36, 140]]];
    client.setBoxes(moved);
    expect(FakeSocket.all).toHaveLength(1);
    hide(false);
    expect(FakeSocket.all).toHaveLength(2);
    FakeSocket.all[1]!.open();
    expect(JSON.parse(FakeSocket.all[1]!.sent[0]!)).toEqual({ BoundingBoxes: moved });
  });

  it('stays closed without an area or after destroy', async () => {
    client.setBoxes(BOXES);
    FakeSocket.all[0]!.onclose?.();
    client.setBoxes(null);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(FakeSocket.all).toHaveLength(1);
    client.setBoxes(BOXES);
    client.destroy();
    hide(true);
    hide(false);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(FakeSocket.all).toHaveLength(2);
    expect(FakeSocket.all[1]!.closed).toBe(true);
  });
});
