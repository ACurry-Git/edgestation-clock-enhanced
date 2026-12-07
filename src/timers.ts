/** A countdown. It runs while `end` is set, and is paused with `left` remaining otherwise. */
export interface Timer {
	id: string;
	name: string;
	/** The length it was started with. */
	ms: number;
	/** When it reaches zero (epoch ms), while it runs. */
	end: number | null;
	/** What remains while it is paused. */
	left: number;
	done: boolean;
}

export type Phase = 'focus' | 'break' | 'long';

/** The pomodoro of one placement. A phase waits for a tap when it begins. */
export interface Pomo {
	phase: Phase;
	/** 1 to ROUNDS: the focus round we are in, or that the break follows. */
	round: number;
	end: number | null;
	left: number;
}

export interface Recent {
	name: string;
	ms: number;
}

export interface Preset {
	name: string;
	ms: number;
}

export const ROUNDS = 4;
export const MIN = 60_000;

/** Reads the presets setting: "Tea=12, 5, 10". Minutes; bad entries are skipped. */
export function parsePresets(text: string): Preset[] {
	const out: Preset[] = [];
	for (const raw of text.split(',')) {
		const part = raw.trim();
		if (!part) continue;
		const eq = part.lastIndexOf('=');
		const name = eq >= 0 ? part.slice(0, eq).trim() : '';
		const min = Number((eq >= 0 ? part.slice(eq + 1) : part).trim());
		if (!Number.isFinite(min) || min <= 0 || min > 24 * 60) continue;
		out.push({ name, ms: Math.round(min * MIN) });
	}
	return out.length ? out : [5, 10, 15, 25, 30, 60].map((m) => ({ name: '', ms: m * MIN }));
}

export const remaining = (t: { end: number | null; left: number }, now: number) =>
	t.end !== null ? Math.max(0, t.end - now) : t.left;

/** 7:42, or 1:05:00 past an hour. Rounds up, so a timer shows 0:00 only when it is done. */
export function fmt(ms: number) {
	const s = Math.max(0, Math.ceil(ms / 1000));
	const h = Math.floor(s / 3600);
	const m = Math.floor((s % 3600) / 60);
	const sec = String(s % 60).padStart(2, '0');
	return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

/** "12 min", "1 h 30", for a length. */
export function short(ms: number) {
	const m = Math.round(ms / MIN);
	if (m < 60) return `${m}m`;
	return m % 60 ? `${Math.floor(m / 60)}h${m % 60}` : `${m / 60}h`;
}

export const nameOf = (t: { name: string; ms: number }) => t.name || 'Timer';

/** The grid cells a card covers. A cell on the Xeneon Edge is about 307 x 342 with 12 px gaps. */
export const CELL_W = 307;
export const CELL_H = 342;
export const GAP = 12;
export function cells(w: number, h: number) {
	const cols = Math.min(4, Math.max(1, Math.round((w + GAP) / (CELL_W + GAP))));
	const rows = Math.min(2, Math.max(1, Math.round((h + GAP) / (CELL_H + GAP))));
	return { cols, rows };
}

/** A short three-note chime through Web Audio. Needs a context that a tap has resumed. */
export function chime(ctx: AudioContext) {
	const t0 = ctx.currentTime + 0.02;
	[0, 0.28, 0.56].forEach((d, i) => {
		const o = ctx.createOscillator();
		const g = ctx.createGain();
		o.type = 'sine';
		o.frequency.value = i === 2 ? 1175 : 880;
		g.gain.setValueAtTime(0, t0 + d);
		g.gain.linearRampToValueAtTime(0.25, t0 + d + 0.02);
		g.gain.exponentialRampToValueAtTime(0.001, t0 + d + 0.45);
		o.connect(g).connect(ctx.destination);
		o.start(t0 + d);
		o.stop(t0 + d + 0.5);
	});
}
