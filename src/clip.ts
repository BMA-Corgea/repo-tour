// T-73: a stub, so each test in test/clip.test.ts is seen red on its own assertion. Replaced by the real module.
export class ClipRefusal extends Error {}
export interface WavFormat { audioFormat: number; channels: number; sampleRate: number; bitsPerSample: number; blockAlign: number }
export interface ClipStop { stop: number; duration: number; beats: { t: number; text: string }[]; master: string | null }
export interface ClipTimeline { duration: number; stops: { stop: number; start: number; duration: number }[]; beats: { t: number; text: string; stop: number }[] }
export interface Joined { timeline: ClipTimeline; wav: string; timings: string; voiced: number[]; silent: number[] }
export function parseStops(_spec: string | null, _count: number): { from: number; to: number } { return { from: 0, to: 0 }; }
export function outDir(_o: { out: string | null; repoName: string; from: number; to: number; home?: string; repoPath?: string | null }): string { return ''; }
export function readWav(_b: Buffer): { format: WavFormat; fmt: Buffer; data: Buffer } { return { format: { audioFormat: 0, channels: 0, sampleRate: 0, bitsPerSample: 0, blockAlign: 0 }, fmt: Buffer.alloc(0), data: Buffer.alloc(0) }; }
export function writeWav(_f: Buffer, _d: Buffer): Buffer { return Buffer.alloc(0); }
export function clipTimeline(_s: ClipStop[], _rate?: number | null): ClipTimeline { return { duration: 0, stops: [], beats: [] }; }
export function joinVoice(_s: ClipStop[], _out: string): Joined | null { return null; }
export function clipShim(_count: number, _tl: ClipTimeline, _narrated: boolean): string { return ''; }
export function clipPage(html: string, _shim: string): string { return html; }
export function readPlay(_html: string): { duration: number; beats: { t: number; text: string }[] }[] | null { return null; }
