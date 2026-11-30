// WebSocket client for live ships (not a parser; lives here because every .ts in a category folder is a layer).
// It talks only to `<PROXY>/ais`, where all visitors share one connection to aisstream.io (aisstream allows three per
// account and none from browsers). Reconnects with back-off (2 s doubling to 60 s), resubscribes on box changes, and
// disconnects while the tab is in the background, because the proxy's connection counts towards a daily limit.
import { PROXY } from '../endpoints';

export type AisBoxes = [[number, number], [number, number]][];
export type AisState = 'live' | 'down' | 'idle';
export interface AisClientOptions {
  onMessage(text: string): void;
  /** 'live' while messages arrive, 'down' while the proxy cannot be reached, 'idle' when closed */
  onState(state: AisState): void;
}

export const relayUrl = (proxy = PROXY): string => {
  const u = new URL(proxy);
  u.protocol = u.protocol === 'http:' ? 'ws:' : 'wss:'; // http: a local proxy
  u.pathname = `${u.pathname.replace(/\/$/, '')}/ais`;
  u.search = '';
  return u.toString();
};

/** A tab in the background keeps the connection this long (short switches between tabs). */
export const HIDDEN_MS = 60_000;

export class AisClient {
  private ws: WebSocket | null = null;
  private boxes: AisBoxes | null = null;
  private retry = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private hiddenTimer: ReturnType<typeof setTimeout> | undefined;
  private asleep = false;
  private gotData = false;

  constructor(private o: AisClientOptions) {
    document.addEventListener('visibilitychange', this.onVisibility);
    this.onVisibility();
  }

  setBoxes(boxes: AisBoxes | null): void {
    this.boxes = boxes;
    if (!boxes) this.disconnect();
    else if (this.ws?.readyState === WebSocket.OPEN) this.subscribe();
    else if (!this.ws && !this.timer) this.connect();
  }

  destroy(): void {
    document.removeEventListener('visibilitychange', this.onVisibility);
    clearTimeout(this.hiddenTimer);
    this.setBoxes(null);
  }

  private onVisibility = (): void => {
    clearTimeout(this.hiddenTimer);
    if (document.hidden) {
      this.hiddenTimer = setTimeout(() => { this.asleep = true; this.disconnect(); }, HIDDEN_MS);
    } else if (this.asleep) {
      this.asleep = false;
      if (!this.ws && !this.timer) this.connect();
    }
  };

  private disconnect(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    const ws = this.ws;
    this.ws = null;
    if (ws) { ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null; try { ws.close(); } catch { /* already closed */ } }
    this.o.onState('idle');
  }

  private subscribe(): void {
    if (this.ws?.readyState === WebSocket.OPEN && this.boxes) this.ws.send(JSON.stringify({ BoundingBoxes: this.boxes }));
  }

  private connect(): void {
    if (!this.boxes || this.asleep) return;
    let ws: WebSocket;
    try { ws = new WebSocket(relayUrl()); } catch { this.fail(); return; }
    this.ws = ws;
    this.gotData = false;
    ws.onopen = () => { this.subscribe(); };
    ws.onmessage = async (ev) => {
      const text = typeof ev.data === 'string' ? ev.data : await (ev.data as Blob).text();
      if (this.ws !== ws) return;
      if (!this.gotData) {
        this.gotData = true;
        this.retry = 0;
        this.o.onState('live');
      }
      this.o.onMessage(text);
    };
    ws.onerror = () => { /* onclose follows */ };
    ws.onclose = () => { this.ws = null; this.fail(); };
  }

  private fail(): void {
    this.o.onState('down');
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.timer = undefined; this.connect(); }, Math.min(60_000, 2000 * 2 ** this.retry++));
  }
}
