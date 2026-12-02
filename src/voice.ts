// T-72 stub: the interface only, so each test is seen red on its own assertion before the code exists.
export interface VoiceScript { voice: string; speed: number; beats: string[] }
export interface StopVoice { key: string; dir: string; mp3: string; wav: string; duration: number; starts: number[]; mp3Bytes: number }
export interface VoiceResult {
  stops: (StopVoice | null)[]; made: number; fromCache: number; rejected: number[]; silent: number[];
  cannot: string | null; missing: boolean;
}
export function speakable(text: string): string { return text; }
export function voiceScript(_beats: string[]): VoiceScript | null { return null; }
export function voiceKey(_s: VoiceScript, _kit: string): string { return ''; }
export function base64Size(_n: number): number { return 0; }
export function fitBudget(sizes: (number | null)[], _budget: number): ('inline' | 'beside' | null)[] { return sizes.map(() => null); }
export function savedTourServes(_r: { voice?: { voiced: number; stops: number } }, _want: boolean): boolean { return true; }
export async function voiceStops(stops: string[][], _o: { cacheDir: string; narrate: string | null; env?: Record<string, string> }): Promise<VoiceResult> {
  return { stops: stops.map(() => null), made: 0, fromCache: 0, rejected: [], silent: [], cannot: null, missing: false };
}
export function voiceLine(_r: VoiceResult, _b?: { beside: number[]; folder: string }): string { return ''; }
