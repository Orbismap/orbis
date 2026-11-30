// Voice guidance: when to say what (pure), and the browser's speech synthesis to say it (German voice if the device has one).
import { formatNumber } from '../../core/format';
import type { NavStep } from './route';

/** Apple's "Sprachsteuerung": everything, only warnings (cameras, rerouting), or silent. */
export type VoiceMode = 'on' | 'alerts' | 'off';
export const VOICE_MODES: { id: VoiceMode; label: string }[] = [
  { id: 'on', label: 'Ton an' },
  { id: 'alerts', label: 'Nur Warnungen' },
  { id: 'off', label: 'Stumm' },
];
export const nextVoiceMode = (m: VoiceMode): VoiceMode => VOICE_MODES[(VOICE_MODES.findIndex((v) => v.id === m) + 1) % VOICE_MODES.length]!.id;

/** At which distances a maneuver is announced: farther out when faster (m/s), so there is time to react. */
export function announceAt(speed: number): number[] {
  if (speed > 22) return [1500, 600, 150];
  if (speed > 12) return [800, 300, 80];
  return [300, 80];
}

/** The announcement bucket (index into `announceAt`) a distance has reached, or -1 while it is still too far. The last one means "now". */
export function bucketFor(toStep: number, speed: number): number {
  const at = announceAt(speed);
  let b = -1;
  for (let i = 0; i < at.length; i++) if (toStep <= at[i]!) b = i;
  return b;
}

/** "300 Metern", "1,5 Kilometern": the distance for "In … " (dative). */
export function spokenDistance(m: number): string {
  if (m < 1000) return `${Math.max(50, Math.round(m / 50) * 50)} Metern`;
  const km = Math.round(m / 100) / 10;
  return km === 1 ? 'einem Kilometer' : `${formatNumber(km, km % 1 ? 1 : 0)} Kilometern`;
}

/** The sentence for a maneuver at a distance: "In 300 Metern links abbiegen auf Ballindamm", and "Jetzt …" at the last mark. */
export function phrase(step: NavStep, toStep: number, now: boolean, then?: NavStep): string {
  const verb = step.spoken.charAt(0).toUpperCase() + step.spoken.slice(1);
  if (step.last) return now ? `${verb}.` : `In ${spokenDistance(toStep)} ${step.spoken}.`;
  const head = now ? `${verb}.` : `In ${spokenDistance(toStep)} ${step.spoken}.`;
  return then ? `${head} Danach ${then.spoken}.` : head;
}

let voice: SpeechSynthesisVoice | undefined;
function german(): SpeechSynthesisVoice | undefined {
  if (voice) return voice;
  const all = window.speechSynthesis?.getVoices() ?? [];
  voice = all.find((v) => v.lang === 'de-DE') ?? all.find((v) => v.lang.startsWith('de'));
  return voice;
}

/** Says a sentence, replacing whatever is still being said (the old advice is out of date by now). */
export function speak(text: string): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'de-DE';
  const v = german();
  if (v) u.voice = v;
  u.rate = 1.02;
  window.speechSynthesis.cancel();
  window.speechSynthesis.speak(u);
}

export const silence = () => typeof window !== 'undefined' && window.speechSynthesis?.cancel();
