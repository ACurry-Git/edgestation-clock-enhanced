<script lang="ts">
	import type { WidgetApi } from '@edgestation/sdk';
	import { onMount } from 'svelte';
	import {
		CELL_H, CELL_W, GAP, MIN, ROUNDS, cells, chime, fmt, nameOf, parsePresets, remaining, short,
		type Phase, type Pomo, type Preset, type Recent, type Timer
	} from './timers.ts';

	let props: { api: WidgetApi } = $props();
	// `api` does not change. A changed setting mounts the widget again.
	// svelte-ignore state_referenced_locally
	const { api } = props;
	const s = api.settings;
	const analogFace = s.face !== 'digital';
	const theme = s.colors === 'mint' ? 'mint' : 'blue';
	const presets = parsePresets(String(s.presets ?? ''));
	const sound = s.sound !== 'off';
	const phaseMs: Record<Phase, number> = {
		focus: (Number(s.focus) || 25) * MIN,
		break: (Number(s.break) || 5) * MIN,
		long: (Number(s.longBreak) || 15) * MIN
	};
	const ambient = api.surface === 'ambient';

	// ---- Time and formats
	let now = $state(Date.now());
	const hourCycle = s.hours === '12' ? 'h12' : s.hours === '24' ? 'h23' : undefined;
	const timeFmt = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', hourCycle });
	const hourFmt = new Intl.DateTimeFormat(undefined, { hour: '2-digit', hourCycle });
	const dateFmt = new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
	const sideFmt = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
	const date = $derived(new Date(now));
	const timeParts = $derived(timeFmt.formatToParts(date));
	const timeMain = $derived(timeParts.filter((p) => p.type !== 'dayPeriod').map((p) => p.value).join('').trim());
	const period = $derived(timeParts.find((p) => p.type === 'dayPeriod')?.value ?? '');
	const hh = $derived(hourFmt.formatToParts(date).find((p) => p.type === 'hour')?.value.padStart(2, '0') ?? '');
	const mm = $derived(String(date.getMinutes()).padStart(2, '0'));
	const dateText = $derived(dateFmt.format(date));
	const sideText = $derived(sideFmt.format(date).replace(/,/g, '').toUpperCase());
	const angH = $derived(((date.getHours() % 12) + date.getMinutes() / 60) * 30);
	const angM = $derived((date.getMinutes() + date.getSeconds() / 60) * 6);
	const angS = $derived(date.getSeconds() * 6);

	// ---- Saved state
	let timers = $state<Timer[]>([]);
	let pomo = $state<Pomo>({ phase: 'focus', round: 1, end: null, left: phaseMs.focus });
	let mode = $state<'clock' | 'focus'>('clock');
	let recents = $state<Recent[]>([]);
	let loaded = false;

	function save() {
		if (!loaded) return;
		api.storage.instance.set('state', { timers: $state.snapshot(timers), pomo: $state.snapshot(pomo), mode });
	}
	function saveRecents() {
		api.storage.widget.set('recents', $state.snapshot(recents));
	}

	// ---- Sound. Web Audio needs a tap before it may play, so every tap resumes it.
	let audio: AudioContext | null = null;
	function wake() {
		if (!sound) return;
		try {
			audio ??= new AudioContext();
			if (audio.state === 'suspended') audio.resume();
		} catch {
			audio = null;
		}
	}
	function ring() {
		if (sound && audio) chime(audio);
	}

	// ---- Timers
	const live = $derived(timers.filter((t) => !t.done).sort((a, b) => (a.end === null ? 1 : 0) - (b.end === null ? 1 : 0) || remaining(a, now) - remaining(b, now)));
	const doneTimer = $derived(timers.find((t) => t.done) ?? null);
	const next = $derived(live.find((t) => t.end !== null) ?? live[0] ?? null);
	/** Minutes left on the next running timer, for the arc on the analog face. */
	const arcMin = $derived(next && next.end !== null ? Math.min(59.9, remaining(next, now) / MIN) : null);

	function start(name: string, ms: number) {
		const t: Timer = { id: Math.random().toString(36).slice(2), name, ms, end: Date.now() + ms, left: ms, done: false };
		timers = [...timers, t];
		recents = [{ name, ms }, ...recents.filter((r) => r.name !== name || r.ms !== ms)].slice(0, 3);
		saveRecents();
		save();
	}
	function toggle(t: Timer) {
		const n = Date.now();
		if (t.end !== null) {
			t.left = Math.max(0, t.end - n);
			t.end = null;
		} else {
			t.end = n + t.left;
		}
		save();
	}
	function remove(t: Timer) {
		timers = timers.filter((x) => x.id !== t.id);
		save();
	}
	function snooze(t: Timer) {
		t.done = false;
		t.left = MIN;
		t.end = Date.now() + MIN;
		save();
	}

	// ---- Pomodoro
	const pomoLeft = $derived(remaining(pomo, now));
	const pomoFrac = $derived(pomoLeft / phaseMs[pomo.phase]);
	const pomoRunning = $derived(pomo.end !== null);
	const phaseLabel = $derived(pomo.phase === 'focus' ? 'FOCUS' : pomo.phase === 'long' ? 'LONG BREAK' : 'BREAK');
	function pomoToggle() {
		if (pomo.end !== null) {
			pomo.left = Math.max(0, pomo.end - Date.now());
			pomo.end = null;
		} else {
			pomo.end = Date.now() + pomo.left;
		}
		save();
	}
	function pomoAdvance() {
		const p = pomo.phase;
		const next: Pomo =
			p === 'focus'
				? { phase: pomo.round >= ROUNDS ? 'long' : 'break', round: pomo.round, end: null, left: 0 }
				: { phase: 'focus', round: p === 'long' ? 1 : pomo.round + 1, end: null, left: 0 };
		next.left = phaseMs[next.phase];
		pomo = next;
		save();
	}
	function pomoReset() {
		pomo = { ...pomo, end: null, left: phaseMs[pomo.phase] };
		save();
	}
	const pomoNote = $derived(
		pomoRunning ? (pomo.phase === 'focus' ? `then ${Math.round(phaseMs[pomo.round >= ROUNDS ? 'long' : 'break'] / MIN)} min break` : `next: focus ${pomo.phase === 'long' ? 1 : pomo.round + 1} of ${ROUNDS}`)
			: pomoLeft === phaseMs[pomo.phase] ? 'tap to start' : 'paused'
	);

	function tick() {
		now = Date.now();
		let rang = false;
		for (const t of timers) {
			if (!t.done && t.end !== null && t.end <= now) {
				t.done = true;
				t.end = null;
				t.left = 0;
				rang = true;
			}
		}
		if (pomo.end !== null && pomo.end <= now) {
			pomoAdvance();
			rang = true;
		}
		if (rang) {
			ring();
			save();
		}
	}

	// ---- Picker
	let picking = $state(false);
	let pickMin = $state(10);
	function openPicker() {
		pickMin = Math.max(1, Math.round((recents[0]?.ms ?? 10 * MIN) / MIN));
		picking = true;
	}
	function pickStart(name: string, ms: number) {
		start(name, ms);
		picking = false;
	}
	let dialEl = $state<SVGSVGElement>();
	let dragging = false;
	function dialAt(e: PointerEvent) {
		if (!dialEl) return;
		const r = dialEl.getBoundingClientRect();
		const a = (Math.atan2(e.clientX - (r.left + r.width / 2), -(e.clientY - (r.top + r.height / 2))) * 180) / Math.PI;
		const from = angM;
		let m = Math.round(((((a - from) % 360) + 360) % 360) / 6);
		// Keep the arc from jumping between a full hour and nothing when the finger passes the hand.
		if (pickMin >= 50 && m <= 10) m = 60;
		else if (pickMin <= 10 && m >= 50) m = 1;
		pickMin = Math.min(60, Math.max(1, m));
	}
	let swipeY: number | null = null;
	let swipeBase = 0;

	// ---- Size: the design is drawn for whole grid cells, then scaled to the card.
	let root = $state<HTMLDivElement>();
	let box = $state({ w: CELL_W * 2 + GAP, h: CELL_H });
	const size = $derived(cells(box.w, box.h));
	const W = $derived(size.cols * CELL_W + (size.cols - 1) * GAP);
	const H = $derived(size.rows * CELL_H + (size.rows - 1) * GAP);
	const scale = $derived(Math.min(box.w / W, box.h / H));
	const lay = $derived(`${size.cols}x${size.rows}`);
	const overlayScale = $derived(size.rows === 2 ? 1.6 : 1);

	onMount(() => {
		const ro = new ResizeObserver(([e]) => {
			const { width, height } = e.contentRect;
			if (width && height) box = { w: width, h: height };
		});
		if (root) ro.observe(root);
		api.loading(
			Promise.all([
				api.storage.instance.get<{ timers: Timer[]; pomo: Pomo; mode: 'clock' | 'focus' }>('state'),
				api.storage.widget.get<Recent[]>('recents')
			]).then(([st, rec]) => {
				if (st) {
					timers = st.timers ?? [];
					if (st.pomo) pomo = st.pomo;
					mode = st.mode === 'focus' ? 'focus' : 'clock';
				}
				recents = rec ?? [];
				loaded = true;
				tick();
			})
		);
		api.every(1000, tick);
		return () => ro.disconnect();
	});

	const lastUsed = $derived<Recent>(recents[0] ?? { name: presets[0].name, ms: presets[0].ms });
	const presetLabel = (p: Preset) => (p.name ? `${p.name} ` : '') + short(p.ms);
</script>

<!-- ======================= pieces ======================= -->

{#snippet icon(kind: string, sz: number)}
	<svg width={sz} height={sz} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
		{#if kind === 'play'}<path d="M7 4.5v15l12-7.5z" fill="currentColor" stroke="none" />
		{:else if kind === 'pause'}<rect x="6" y="4.5" width="4" height="15" rx="1" fill="currentColor" stroke="none" /><rect x="14" y="4.5" width="4" height="15" rx="1" fill="currentColor" stroke="none" />
		{:else if kind === 'restart'}<path d="M3 12a9 9 0 1 0 3-6.7" /><path d="M3 4v5h5" />
		{:else if kind === 'plus'}<path d="M12 5v14M5 12h14" />
		{:else if kind === 'skip'}<path d="M5 5l9 7-9 7z" /><path d="M19 5v14" />
		{:else if kind === 'x'}<path d="M6 6l12 12M18 6L6 18" />
		{:else if kind === 'bell'}<path d="M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8" /><path d="M10 20a2 2 0 0 0 4 0" />
		{:else if kind === 'focus'}<circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="3" />
		{:else if kind === 'cup'}<path d="M4 9h13v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z" /><path d="M17 11h1.5a2.5 2.5 0 0 1 0 5H17" /><path d="M8 3v3M12 3v3" />
		{:else if kind === 'clock'}<circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" />
		{:else}<circle cx="12" cy="13" r="8" /><path d="M12 9v4l2.5 2.5" /><path d="M9 2h6" />{/if}
	</svg>
{/snippet}

{#snippet dialSvg(d: number, arc: number | null, sec: boolean)}
	{@const a0 = angM}
	{@const a1 = angM + (arc ?? 0) * 6}
	{@const pt = (a: number, r: number) => [100 + r * Math.sin((a * Math.PI) / 180), 100 - r * Math.cos((a * Math.PI) / 180)]}
	{@const [sx, sy] = pt(a0, 88)}
	{@const [ex, ey] = pt(a1, 88)}
	{@const large = (arc ?? 0) * 6 > 180 ? 1 : 0}
	{@const [hx, hy] = pt(angH, 46)}
	{@const [mx, my] = pt(angM, 70)}
	{@const [qx, qy] = pt(angS, 78)}
	<svg width={d} height={d} viewBox="0 0 200 200" aria-hidden="true" class="dial">
		<circle cx="100" cy="100" r="96" class="dial-bg" />
		{#if arc !== null && arc > 0}
			<path d="M100 100 L{sx} {sy} A88 88 0 {large} 1 {ex} {ey} Z" class="arc-fill" />
			<path d="M{sx} {sy} A88 88 0 {large} 1 {ex} {ey}" class="arc" />
			<circle cx={ex} cy={ey} r="4.5" class="acc-fill" />
		{/if}
		{#each [0, 90, 180, 270] as a (a)}
			{@const [x0, y0] = pt(a, 76)}
			{@const [x1, y1] = pt(a, 86)}
			<line x1={x0} y1={y0} x2={x1} y2={y1} class="mark" />
		{/each}
		<line x1="100" y1="100" x2={hx} y2={hy} class="hand" stroke-width="5" />
		<line x1="100" y1="100" x2={mx} y2={my} class="hand" stroke-width="3" />
		{#if sec}
			<line x1="100" y1="100" x2={qx} y2={qy} class="sec" />
		{/if}
		<circle cx="100" cy="100" r="3.5" class="acc-fill" />
	</svg>
{/snippet}

{#snippet line(fs: number)}
	<div class="tn digital" style:font-size="{fs}px">{timeMain}{#if period}<span class="period" style:font-size="{Math.round(fs * 0.24)}px">{period}</span>{/if}</div>
{/snippet}

{#snippet stacked(fs: number)}
	<div class="stacked" style:gap="{Math.round(fs * 0.12)}px">
		<div class="tn stack-num" style:font-size="{fs}px"><span>{hh}</span><span>{mm}</span></div>
		<div class="stack-side" style:padding="{Math.round(fs * 0.06)}px 0">
			<div class="pill" style:width="{Math.max(8, Math.round(fs * 0.075))}px" style:height="{Math.round(fs * 0.3)}px"></div>
			<div class="side-date" style:font-size="{Math.max(13, Math.round(fs * 0.13))}px">{sideText}</div>
		</div>
	</div>
{/snippet}

<!-- The clock face for the size: tap it to start a timer. -->
{#snippet face(d: number, digital: 'line' | 'stacked', fs: number)}
	<button class="face" onclick={openPicker} aria-label="Clock, {timeMain} {period}. Tap to start a timer">
		{#if analogFace}{@render dialSvg(d, arcMin, true)}{:else if digital === 'stacked'}{@render stacked(fs)}{:else}{@render line(fs)}{/if}
	</button>
{/snippet}

{#snippet dateEl(fs: number)}<div class="date" style:font-size="{fs}px">{dateText}</div>{/snippet}

{#snippet label(t: string)}<div class="label">{t}</div>{/snippet}

{#snippet lastBar(h: number, width: string)}
	<button class="bar" style:height="{h}px" style:width={width} style:border-radius="{h / 2}px" onclick={() => start(lastUsed.name, lastUsed.ms)} aria-label="Restart {nameOf(lastUsed)} {fmt(lastUsed.ms)}">
		<span class="acc">{@render icon('timer', 18)}</span><span class="b-name">{nameOf(lastUsed)}</span><span class="tn dim">{fmt(lastUsed.ms)}</span>
		<span class="grow"></span><span class="b-div" style:height="{h / 2}px"></span>
		<span class="b-go" style:width="{h - 16}px" style:height="{h - 16}px">{@render icon('restart', 16)}</span>
	</button>
{/snippet}

{#snippet runPill(t: Timer, h: number, width: string)}
	<div class="bar" style:height="{h}px" style:width={width} style:border-radius="{h / 2}px">
		<span class="acc">{@render icon('timer', 18)}</span><span class="b-name">{nameOf(t)}</span>
		<span class="tn strong">{fmt(remaining(t, now))}</span>
		<span class="grow"></span>
		{#if t.end === null}<button class="rb sm" aria-label="Remove {nameOf(t)}" onclick={() => remove(t)}>{@render icon('x', 14)}</button>{/if}
		<button class="rb" style:width="{h - 16}px" style:height="{h - 16}px" aria-label="{t.end === null ? 'Resume' : 'Pause'} {nameOf(t)}" onclick={() => toggle(t)}>{@render icon(t.end === null ? 'play' : 'pause', 15)}</button>
	</div>
{/snippet}

<!-- The next timer if one runs, else the last used one. -->
{#snippet barOrRun(h: number, width: string)}
	{#if next}{@render runPill(next, h, width)}{:else}{@render lastBar(h, width)}{/if}
{/snippet}

{#snippet timerRow(t: Timer, h: number)}
	{@const run = t.end !== null}
	<div class="trow" style:height="{h}px">
		<span class="acc">{@render icon('timer', 20)}</span>
		<div class="trow-main">
			<div class="trow-top"><span class="b-name">{nameOf(t)}</span><span class="tn trow-t" class:dim={!run}>{fmt(remaining(t, now))}</span></div>
			<div class="track"><div class="tfill" class:paused={!run} style:width="{(remaining(t, now) / t.ms) * 100}%"></div></div>
		</div>
		{#if !run}<button class="rb sm" aria-label="Remove {nameOf(t)}" onclick={() => remove(t)}>{@render icon('x', 14)}</button>{/if}
		<button class="rb" style:width="36px" style:height="36px" aria-label="{run ? 'Pause' : 'Resume'} {nameOf(t)}" onclick={() => toggle(t)}>{@render icon(run ? 'pause' : 'play', 15)}</button>
	</div>
{/snippet}

{#snippet timerList(n: number, h: number)}
	{#if live.length}
		{#each live.slice(0, n) as t (t.id)}{@render timerRow(t, h)}{/each}
		{#if live.length > n}<div class="hint">+{live.length - n} more</div>{/if}
	{:else}
		<div class="hint">No timers running. Tap the clock or a quick timer.</div>
	{/if}
{/snippet}

{#snippet presetGrid(list: Preset[], cols: number, h: number, fs: number)}
	<div class="grid" style:grid-template-columns="repeat({cols}, minmax(0, 1fr))">
		{#each list as p, i (i)}
			<button class="preset tn" style:height="{h}px" style:font-size="{fs}px" onclick={() => start(p.name, p.ms)} aria-label="Start {nameOf(p)} {short(p.ms)}">{presetLabel(p)}</button>
		{/each}
	</div>
{/snippet}

{#snippet dots(sz: number)}
	<div class="dots" style:gap="{sz / 2 + 2}px" aria-label="Round {pomo.round} of {ROUNDS}">
		{#each Array(ROUNDS) as _, i (i)}
			{@const r = i + 1}
			<div class="dot" style:width="{sz}px" style:height="{sz}px" class:on={r < pomo.round || (r === pomo.round && pomo.phase !== 'focus')} class:cur={r === pomo.round && pomo.phase === 'focus'}></div>
		{/each}
	</div>
{/snippet}

{#snippet focusRing(d: number, stroke: number, big: boolean)}
	{@const r = 50 - stroke / 2 - 1}
	{@const c = 2 * Math.PI * r}
	<button class="ring" style:width="{d}px" style:height="{d}px" onclick={pomoToggle} aria-label="{phaseLabel} {fmt(pomoLeft)}, {pomoRunning ? 'tap to pause' : 'tap to start'}">
		<svg width={d} height={d} viewBox="0 0 100 100" aria-hidden="true">
			<circle cx="50" cy="50" {r} fill="none" class="ring-track" stroke-width={stroke} />
			<circle cx="50" cy="50" {r} fill="none" class="ring-fill" class:brk={pomo.phase !== 'focus'} stroke-width={stroke} stroke-linecap="round" stroke-dasharray="{c * pomoFrac} {c}" transform="rotate(-90 50 50)" />
		</svg>
		<div class="ring-in">
			{#if pomo.phase !== 'focus'}<span class="dim">{@render icon('cup', big ? 24 : 20)}</span>{/if}
			<div class="phase" class:brk={pomo.phase !== 'focus'} style:font-size="{big ? 15 : 12}px">{phaseLabel}</div>
			<div class="tn ring-t" style:font-size="{big ? 84 : Math.round(d * 0.2)}px">{fmt(pomoLeft)}</div>
			{#if big}<div class="dim note">{pomoNote}</div>{:else}{@render dots(8)}{/if}
		</div>
	</button>
{/snippet}

{#snippet pomoBtns(d: number, big: number, vertical: boolean)}
	<div class="btns" class:vertical>
		{#if !vertical}<button class="rb" style:width="{d}px" style:height="{d}px" aria-label="Reset" onclick={pomoReset}>{@render icon('restart', d * 0.42)}</button>{/if}
		<button class="rb primary" style:width="{big}px" style:height="{big}px" aria-label={pomoRunning ? 'Pause' : 'Start'} onclick={pomoToggle}>{@render icon(pomoRunning ? 'pause' : 'play', big * 0.42)}</button>
		<button class="rb" style:width="{d}px" style:height="{d}px" aria-label="Skip to next phase" onclick={pomoAdvance}>{@render icon('skip', d * 0.42)}</button>
		{#if vertical}<button class="rb" style:width="{d}px" style:height="{d}px" aria-label="Reset" onclick={pomoReset}>{@render icon('restart', d * 0.42)}</button>{/if}
	</div>
{/snippet}

{#snippet modeToggle()}
	<div class="seg">
		<button class:on={mode === 'clock'} onclick={() => ((mode = 'clock'), save())}>Clock</button>
		<button class:on={mode === 'focus'} onclick={() => ((mode = 'focus'), save())}>Focus</button>
	</div>
{/snippet}

{#snippet modeIcon()}
	<button class="rb corner" aria-label={mode === 'clock' ? 'Show pomodoro' : 'Show clock'} onclick={() => ((mode = mode === 'clock' ? 'focus' : 'clock'), save())}>{@render icon(mode === 'clock' ? 'focus' : 'clock', 16)}</button>
{/snippet}

{#snippet sep()}<div class="sep"></div>{/snippet}

<!-- ======================= layouts ======================= -->

{#if ambient}
	<div class="ambient {theme}">
		{#if pomoRunning}<span class="acc">{@render icon('focus', 16)}</span><span class="b-name">{pomo.phase === 'focus' ? 'Focus' : 'Break'}</span><span class="tn strong">{fmt(pomoLeft)}</span><span class="grow"></span><span class="tn dim">{timeMain}</span>
		{:else if next && next.end !== null}<span class="acc">{@render icon('timer', 16)}</span><span class="b-name">{nameOf(next)}</span><span class="tn strong">{fmt(remaining(next, now))}</span><span class="grow"></span><span class="tn dim">{timeMain}</span>
		{:else}<span class="tn strong amb-time">{timeMain}{#if period}<span class="dim amb-p">{period}</span>{/if}</span>{/if}
	</div>
{:else}
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="root {theme}" bind:this={root} onpointerdown={wake}>
	<div class="stage" style:width="{W}px" style:height="{H}px" style:transform="translate({(box.w - W * scale) / 2}px, {(box.h - H * scale) / 2}px) scale({scale})">
		{#if lay === '1x1'}
			<div class="col fill" style:padding="16px" style:gap="12px">
				{#if mode === 'focus'}
					<div class="col center grow">{@render focusRing(232, 7, false)}<div class="hint">{timeMain} {period} · {pomoNote}</div></div>
				{:else}
					<div class="col center grow">{@render face(214, 'stacked', 112)}</div>
					{@render barOrRun(52, '100%')}
				{/if}
				{@render modeIcon()}
			</div>
		{:else if lay === '2x1'}
			<div class="row fill" style:padding="22px" style:gap="20px">
				{#if analogFace}<div class="col center grow">{@render face(262, 'line', 0)}</div>
				{:else}<div class="col grow" style:justify-content="center" style:gap="8px" style:padding-left="8px">{@render face(0, 'line', 96)}{@render dateEl(16)}</div>{/if}
				<div class="col" style:width="290px" style:gap="12px"><div class="col center">{@render focusRing(196, 7, false)}</div>{@render barOrRun(52, '100%')}</div>
			</div>
		{:else if lay === '3x1'}
			<div class="row fill" style:padding="24px" style:gap="22px">
				{#if analogFace}<div class="col center">{@render face(250, 'line', 0)}</div>
				{:else}<div class="col" style:width="250px" style:gap="8px" style:padding-left="6px">{@render face(0, 'line', 88)}{@render dateEl(15)}</div>{/if}
				{@render sep()}
				<div class="row" style:gap="12px">{@render focusRing(210, 7, false)}{@render pomoBtns(44, 44, true)}</div>
				{@render sep()}
				<div class="col grow" style:gap="10px">{@render label('Start a timer')}{@render presetGrid(presets.slice(0, 6), 3, 50, 17)}{@render barOrRun(52, '100%')}</div>
			</div>
		{:else if lay === '4x1'}
			<div class="row fill" style:padding="22px" style:gap="24px">
				{#if analogFace}<div class="col center" style:width="320px">{@render face(286, 'line', 0)}</div>
				{:else}<div class="col" style:width="340px" style:gap="8px" style:padding-left="8px">{@render face(0, 'line', 104)}{@render dateEl(16)}</div>{/if}
				{@render sep()}
				<div class="row" style:gap="18px">{@render focusRing(236, 7, false)}{@render pomoBtns(52, 52, true)}</div>
				{@render sep()}
				<div class="col grow" style:gap="10px">
					{@render label('Timers')}
					{#if live.length}{#each live.slice(0, 2) as t (t.id)}{@render timerRow(t, 56)}{/each}
					{:else}{@render presetGrid(presets.slice(0, 6), 3, 52, 17)}{/if}
					<div class="row" style:gap="8px"><div class="grow">{@render lastBar(52, '100%')}</div><button class="rb" style:width="52px" style:height="52px" aria-label="New timer" onclick={openPicker}>{@render icon('plus', 20)}</button></div>
				</div>
			</div>
		{:else if lay === '1x2'}
			<div class="col fill" style:padding="18px" style:gap="10px">
				{#if mode === 'focus'}
					<div class="col center" style:gap="14px" style:padding-top="20px">{@render focusRing(250, 7, false)}{@render pomoBtns(48, 56, false)}</div>
				{:else if analogFace}
					<div class="col center" style:gap="14px">{@render face(250, 'line', 0)}{@render dateEl(15)}</div>
				{:else}
					<div class="col center" style:padding-top="18px">{@render face(0, 'stacked', 150)}</div>
				{/if}
				<div class="grow"></div>
				{@render label('Running')}
				{@render timerList(2, 56)}
				{@render lastBar(52, '100%')}
				{@render modeIcon()}
			</div>
		{:else if lay === '2x2'}
			<div class="col fill" style:padding="20px" style:gap="10px">
				<div class="row">{@render dateEl(16)}<div class="grow"></div>{@render modeToggle()}</div>
				<div class="col center grow" style:gap="16px">
					{#if mode === 'focus'}{@render focusRing(400, 6, true)}{@render pomoBtns(52, 64, false)}
					{:else}
						{#if analogFace}{@render face(392, 'line', 0)}{:else}{@render face(0, 'line', 168)}{/if}
						{#if next}{@render runPill(next, 48, 'auto')}{/if}
					{/if}
				</div>
				<div class="row" style:gap="10px"><div class="grow">{@render presetGrid(presets.slice(0, 4), 4, 52, 17)}</div>{@render lastBar(52, '220px')}</div>
			</div>
		{:else if lay === '3x2'}
			<div class="row fill" style:padding="26px" style:gap="28px">
				<div class="col center" style:width="470px">
					{#if mode === 'focus'}{@render focusRing(440, 6, true)}<div style:height="16px"></div>{@render pomoBtns(52, 64, false)}
					{:else if analogFace}{@render face(470, 'line', 0)}
					{:else}{@render face(0, 'stacked', 210)}{/if}
				</div>
				<div class="col grow" style:gap="10px" style:align-self="stretch">
					<div class="row">{@render dateEl(17)}<div class="grow"></div>{@render modeToggle()}</div>
					<div style:height="8px"></div>
					{@render label('Timers')}
					{@render timerList(3, 62)}
					<div class="grow"></div>
					{@render label('Last used')}
					{@render lastBar(52, '100%')}
					{#if recents.length > 1}
						<div class="row" style:gap="8px">
							{#each recents.slice(1, 3) as r, i (i)}
								<button class="chip" onclick={() => start(r.name, r.ms)}><span class="acc">{@render icon('restart', 16)}</span>{nameOf(r)}<span class="tn dim">{fmt(r.ms)}</span></button>
							{/each}
						</div>
					{/if}
					<div style:height="4px"></div>
					{@render presetGrid(presets.slice(0, 6), 6, 48, 16)}
				</div>
			</div>
		{:else}
			<div class="row fill" style:padding="24px" style:gap="24px">
				{#if analogFace}
					<div class="col" style:width="350px" style:align-self="stretch" style:align-items="center" style:gap="10px">{@render dateEl(18)}<div class="col center grow">{@render face(340, 'line', 0)}</div></div>
				{:else}
					<div class="col center" style:width="350px" style:align-self="stretch" style:gap="22px">{@render face(0, 'stacked', 200)}{@render dateEl(18)}</div>
				{/if}
				<div class="sep full"></div>
				<div class="col grow" style:align-self="stretch" style:gap="12px">
					<div class="row">{@render label('Pomodoro')}<div class="grow"></div>{@render dots(10)}</div>
					<div class="col center grow">{@render focusRing(380, 6, true)}</div>
					<div class="row" style:justify-content="center">{@render pomoBtns(52, 64, false)}</div>
				</div>
				<div class="sep full"></div>
				<div class="col" style:width="340px" style:align-self="stretch" style:gap="10px">
					{@render label('Timers')}
					{@render timerList(3, 62)}
					<div class="grow"></div>
					{@render label('Last used')}
					{@render lastBar(52, '100%')}
					{#if recents.length > 1}
						<div class="row" style:gap="8px">
							{#each recents.slice(1, 3) as r, i (i)}
								<button class="chip" onclick={() => start(r.name, r.ms)}><span class="acc">{@render icon('restart', 16)}</span>{nameOf(r)}<span class="tn dim">{fmt(r.ms)}</span></button>
							{/each}
						</div>
					{/if}
					<div style:height="4px"></div>
					{@render label('Quick start')}
					{@render presetGrid(presets.slice(0, 6), 3, 46, 16)}
				</div>
			</div>
		{/if}

		<!-- Picker: set a timer -->
		{#if picking}
			<div class="overlay">
				<div class="sheet" style:transform="scale({overlayScale})">
					<div class="row" style:gap="12px">
						<button class="rb corner-x" aria-label="Close" onclick={() => (picking = false)}>{@render icon('x', 16)}</button>
						{#if analogFace}<div class="grow"></div><div class="tn pick-t">{pickMin}:00</div>{:else}{@render label('New timer')}{/if}
					</div>
					{#if analogFace}
						<div class="col center grow">
							<svg bind:this={dialEl} width="178" height="178" viewBox="0 0 200 200" class="pickdial" role="slider" aria-label="Minutes" aria-valuenow={pickMin} aria-valuemin={1} aria-valuemax={60} tabindex="0"
								onpointerdown={(e) => { dragging = true; (e.currentTarget as Element).setPointerCapture(e.pointerId); dialAt(e); }}
								onpointermove={(e) => dragging && dialAt(e)}
								onpointerup={() => (dragging = false)}
								onpointercancel={() => (dragging = false)}>
								{@render dialArc(pickMin)}
							</svg>
						</div>
					{:else}
						<div class="row center grow" style:gap="8px">
							<button class="rb step" aria-label="One minute less" onclick={() => (pickMin = Math.max(1, pickMin - 1))}>−</button>
							<div class="tn pick-big" role="slider" aria-label="Minutes" aria-valuenow={pickMin} aria-valuemin={1} aria-valuemax={180} tabindex="0"
								onpointerdown={(e) => { swipeY = e.clientY; swipeBase = pickMin; (e.currentTarget as Element).setPointerCapture(e.pointerId); }}
								onpointermove={(e) => { if (swipeY !== null) pickMin = Math.min(180, Math.max(1, swipeBase + Math.round((swipeY - e.clientY) / (12 * overlayScale * scale)))); }}
								onpointerup={() => (swipeY = null)}
								onpointercancel={() => (swipeY = null)}>{pickMin}:00</div>
							<button class="rb step" aria-label="One minute more" onclick={() => (pickMin = Math.min(180, pickMin + 1))}>+</button>
						</div>
						<div class="hint center-t">Swipe on the time to change it</div>
					{/if}
					<div class="row" style:gap="8px">
						<div class="grow">
							<div class="grid" style:grid-template-columns="repeat(3, minmax(0, 1fr))">
								{#each presets.slice(0, 3) as p, i (i)}
									<button class="preset tn" style:height="40px" style:font-size="15px" onclick={() => pickStart(p.name, p.ms)}>{presetLabel(p)}</button>
								{/each}
							</div>
						</div>
						<button class="rb primary" style:width="40px" style:height="40px" aria-label="Start {pickMin} minute timer" onclick={() => pickStart('', pickMin * MIN)}>{@render icon('play', 17)}</button>
					</div>
				</div>
			</div>
		{/if}

		<!-- A timer ended -->
		{#if doneTimer}
			<div class="overlay done">
				<div class="sheet center-sheet" style:transform="scale({overlayScale})">
					<div class="bell">{@render icon('bell', 42)}</div>
					<div class="done-t">{doneTimer.name ? `${doneTimer.name} is done` : "Time's up"}</div>
					<div class="hint">{fmt(doneTimer.ms)} timer</div>
					<div style:height="6px"></div>
					<div class="row" style:gap="10px">
						<button class="txtbtn" onclick={() => snooze(doneTimer)}>+1 min</button>
						<button class="txtbtn primary" onclick={() => remove(doneTimer)}>Dismiss</button>
					</div>
				</div>
			</div>
		{/if}
	</div>
</div>
{/if}

{#snippet dialArc(min: number)}
	{@const pt = (a: number, r: number) => [100 + r * Math.sin((a * Math.PI) / 180), 100 - r * Math.cos((a * Math.PI) / 180)]}
	{@const a1 = angM + Math.min(59.9, min) * 6}
	{@const [sx, sy] = pt(angM, 88)}
	{@const [ex, ey] = pt(a1, 88)}
	{@const large = min * 6 > 180 ? 1 : 0}
	<circle cx="100" cy="100" r="96" class="dial-bg" />
	<path d="M100 100 L{sx} {sy} A88 88 0 {large} 1 {ex} {ey} Z" class="arc-fill" />
	<path d="M{sx} {sy} A88 88 0 {large} 1 {ex} {ey}" class="arc" />
	{#each [0, 90, 180, 270] as a (a)}
		{@const [x0, y0] = pt(a, 76)}
		{@const [x1, y1] = pt(a, 86)}
		<line x1={x0} y1={y0} x2={x1} y2={y1} class="mark" />
	{/each}
	{@const [hx, hy] = pt(angH, 46)}
	{@const [mx, my] = pt(angM, 70)}
	<line x1="100" y1="100" x2={hx} y2={hy} class="hand" stroke-width="5" />
	<line x1="100" y1="100" x2={mx} y2={my} class="hand" stroke-width="3" />
	<circle cx={ex} cy={ey} r="9" class="acc-fill knob" />
	<circle cx="100" cy="100" r="3.5" class="acc-fill" />
{/snippet}

<style>
	.root {
		position: relative;
		width: 100%;
		height: 100%;
		overflow: hidden;
		user-select: none;
		-webkit-user-select: none;
	}
	.root, .ambient {
		color: var(--ce-text);
		font-family: inherit;
	}
	.blue {
		--ce-text: var(--card-foreground, var(--foreground, #fafafa));
		--ce-dim: var(--muted-foreground, #a1a1a1);
		--ce-acc: var(--primary, #62a2ff);
		--ce-on-acc: var(--primary-foreground, #0a1629);
	}
	.mint {
		--ce-text: #f2f4f5;
		--ce-dim: #a1a7ab;
		--ce-acc: #4fe3b5;
		--ce-on-acc: #052117;
	}
	.root, .ambient {
		--ce-s1: color-mix(in oklab, var(--ce-text) 5%, transparent);
		--ce-s2: color-mix(in oklab, var(--ce-text) 9%, transparent);
		--ce-line: color-mix(in oklab, var(--ce-text) 13%, transparent);
	}
	.stage {
		position: absolute;
		left: 0;
		top: 0;
		transform-origin: 0 0;
	}
	.fill { position: absolute; inset: 0; box-sizing: border-box; }
	.row { display: flex; align-items: center; }
	.col { display: flex; flex-direction: column; }
	.center { align-items: center; justify-content: center; }
	.grow { flex: 1; min-width: 0; }
	.tn { font-variant-numeric: tabular-nums; }
	.dim { color: var(--ce-dim); }
	.acc { color: var(--ce-acc); display: flex; }
	.strong { font-weight: 700; font-size: 17px; }
	.sep { width: 1px; align-self: stretch; background: var(--ce-s2); margin: 8px 0; }
	.sep.full { margin: 0; }
	.hint { font-size: 13px; font-weight: 500; color: var(--ce-dim); }
	.center-t { text-align: center; }
	.label { font-size: 12px; font-weight: 700; letter-spacing: 1.6px; text-transform: uppercase; color: var(--ce-dim); }
	.date { font-weight: 500; color: var(--ce-dim); white-space: nowrap; }
	button {
		font: inherit;
		color: inherit;
		cursor: pointer;
		-webkit-tap-highlight-color: transparent;
	}
	button:active { filter: brightness(1.25); }

	/* faces */
	.face { background: none; border: none; padding: 0; display: flex; align-items: center; justify-content: center; }
	.dial { display: block; }
	.dial-bg { fill: var(--ce-s1); }
	.mark { stroke: color-mix(in oklab, var(--ce-text) 42%, transparent); stroke-width: 3; stroke-linecap: round; }
	.hand { stroke: var(--ce-text); stroke-linecap: round; }
	.sec { stroke: var(--ce-acc); stroke-width: 1.5; stroke-linecap: round; }
	.acc-fill { fill: var(--ce-acc); }
	.arc { stroke: var(--ce-acc); stroke-width: 3; fill: none; stroke-linecap: round; }
	.arc-fill { fill: var(--ce-acc); fill-opacity: 0.12; }
	.digital { font-weight: 300; line-height: 0.95; letter-spacing: -0.03em; white-space: nowrap; }
	.period { font-weight: 500; color: var(--ce-dim); letter-spacing: 0; margin-left: 0.3em; }
	.stacked { display: flex; align-items: stretch; }
	.stack-num { display: flex; flex-direction: column; font-weight: 300; line-height: 0.86; letter-spacing: -0.03em; }
	.stack-side { display: flex; flex-direction: column; justify-content: space-between; align-items: center; }
	.pill { border-radius: 99px; background: var(--ce-acc); }
	.side-date { writing-mode: vertical-rl; transform: rotate(180deg); font-weight: 600; letter-spacing: 1.5px; color: var(--ce-dim); }

	/* bars and rows */
	.bar {
		box-sizing: border-box;
		flex: none;
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 0 8px 0 16px;
		border: 1px solid var(--ce-line);
		background: var(--ce-s1);
		font-size: 15px;
		white-space: nowrap;
	}
	.b-name { font-weight: 600; overflow: hidden; text-overflow: ellipsis; }
	.b-div { width: 1px; background: var(--ce-line); }
	.b-go { border-radius: 50%; background: var(--ce-acc); color: var(--ce-on-acc); display: flex; align-items: center; justify-content: center; }
	.trow { display: flex; align-items: center; gap: 12px; padding: 0 10px 0 14px; border-radius: 14px; background: var(--ce-s1); border: 1px solid var(--ce-s2); flex: none; }
	.trow-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 6px; }
	.trow-top { display: flex; justify-content: space-between; align-items: baseline; font-size: 15px; }
	.trow-t { font-size: 17px; font-weight: 700; }
	.track { height: 4px; border-radius: 2px; background: var(--ce-s2); }
	.tfill { height: 4px; border-radius: 2px; background: var(--ce-acc); }
	.tfill.paused { opacity: 0.45; }
	.rb {
		flex: none;
		border-radius: 50%;
		border: 1px solid var(--ce-line);
		background: var(--ce-s2);
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 0;
	}
	.rb.sm { width: 28px; height: 28px; }
	.rb.primary { background: var(--ce-acc); color: var(--ce-on-acc); border: none; }
	.corner { position: absolute; top: 12px; right: 12px; width: 36px; height: 36px; }
	.corner-x { width: 36px; height: 36px; }
	.grid { display: grid; gap: 8px; }
	.preset { border-radius: 12px; border: 1px solid var(--ce-s2); background: var(--ce-s1); font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
	.chip { flex: 1; min-width: 0; height: 44px; border-radius: 22px; border: 1px solid var(--ce-line); background: var(--ce-s2); display: flex; align-items: center; justify-content: center; gap: 8px; font-size: 15px; font-weight: 600; white-space: nowrap; }
	.seg { display: inline-flex; padding: 4px; border-radius: 22px; background: var(--ce-s1); border: 1px solid var(--ce-s2); }
	.seg button { height: 36px; padding: 0 14px; border-radius: 18px; border: none; background: transparent; font-size: 14px; font-weight: 700; color: var(--ce-dim); }
	.seg button.on { background: var(--ce-s2); color: var(--ce-text); }

	/* pomodoro */
	.ring { position: relative; flex: none; padding: 0; border: none; background: none; display: flex; align-items: center; justify-content: center; }
	.ring svg { position: absolute; inset: 0; }
	.ring-track { stroke: var(--ce-s2); }
	.ring-fill { stroke: var(--ce-acc); }
	.ring-fill.brk { stroke: var(--ce-dim); }
	.ring-in { position: relative; display: flex; flex-direction: column; align-items: center; gap: 2px; }
	.phase { font-weight: 700; letter-spacing: 1.6px; color: var(--ce-acc); }
	.phase.brk { color: var(--ce-dim); }
	.ring-t { font-weight: 300; line-height: 1; }
	.note { font-size: 15px; font-weight: 500; }
	.dots { display: flex; }
	.dot { border-radius: 50%; background: var(--ce-s2); }
	.dot.on { background: var(--ce-acc); }
	.dot.cur { background: transparent; box-shadow: inset 0 0 0 2px var(--ce-acc); }
	.btns { display: flex; align-items: center; gap: 18px; }
	.btns.vertical { flex-direction: column; gap: 10px; }

	/* overlays */
	.overlay {
		position: absolute;
		inset: 0;
		background: var(--card, #171717);
		display: flex;
		align-items: center;
		justify-content: center;
		border-radius: 12px;
	}
	.overlay.done { box-shadow: inset 0 0 0 3px var(--ce-acc); }
	.sheet { width: 307px; height: 342px; box-sizing: border-box; padding: 16px; display: flex; flex-direction: column; gap: 10px; flex: none; }
	.center-sheet { align-items: center; justify-content: center; gap: 8px; }
	.pick-t { font-size: 26px; }
	.pick-big { font-size: 60px; font-weight: 300; letter-spacing: -0.03em; touch-action: none; cursor: ns-resize; }
	.pickdial { touch-action: none; cursor: grab; }
	.pickdial:focus, .pick-big:focus { outline: none; }
	.knob { stroke: var(--card, #171717); stroke-width: 3; }
	.step { width: 48px; height: 48px; font-size: 24px; }
	.bell { width: 88px; height: 88px; border-radius: 50%; background: var(--ce-acc); color: var(--ce-on-acc); display: flex; align-items: center; justify-content: center; }
	.done-t { font-size: 28px; font-weight: 600; text-align: center; }
	.txtbtn { height: 48px; padding: 0 20px; border-radius: 24px; border: 1px solid var(--ce-line); background: var(--ce-s2); font-size: 15px; font-weight: 700; }
	.txtbtn.primary { background: var(--ce-acc); color: var(--ce-on-acc); border: none; }

	/* closed ambient: one line */
	.ambient { height: 100%; box-sizing: border-box; padding: 0 12px; display: flex; align-items: center; gap: 8px; font-size: 14px; white-space: nowrap; overflow: hidden; }
	.amb-time { font-size: 18px; margin: 0 auto; }
	.amb-p { font-size: 12px; margin-left: 4px; font-weight: 500; }
</style>
