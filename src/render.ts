// Key images as SVG: rounded tile, title along the top, the number in the middle, a caption underneath.
// The key takes its colour while there's something to show and goes slate grey when idle.
import type { CollectorStats, Counts, DownloadStats } from "./stats.js";
import type { KeySettings, Stat } from "./settings.js";

const FONT = "Arial, Helvetica, sans-serif";

export interface Theme {
	bg1: string;
	bg2: string;
	accent: string;
	dim: string;
	track: string;
}

export const IDLE: Theme = { bg1: "#2B3036", bg2: "#121518", accent: "#D5DAE0", dim: "#949DA6", track: "#3A4148" };
export const WARN: Theme = { bg1: "#4A3416", bg2: "#20170A", accent: "#F2B05C", dim: "#D3B48C", track: "#5A4424" };
export const COLORS: Record<string, Theme & { name: string }> = {
	gold: { name: "Gold", bg1: "#463A12", bg2: "#1F1A08", accent: "#F5CF4A", dim: "#D9C88E", track: "#5A4B20" },
	blue: { name: "Sky blue", bg1: "#16384A", bg2: "#0A1820", accent: "#5CC8F2", dim: "#9CC3D3", track: "#24475A" },
	teal: { name: "Teal", bg1: "#123F3C", bg2: "#081B1A", accent: "#4FD8C4", dim: "#93CCC3", track: "#1F4F4A" },
	green: { name: "Green", bg1: "#1B3D1E", bg2: "#0B190C", accent: "#6FDB6A", dim: "#A2CDA0", track: "#2A4E2C" },
	purple: { name: "Purple", bg1: "#2F2148", bg2: "#140E20", accent: "#B48CFF", dim: "#C2B0E0", track: "#3F2E5E" },
	pink: { name: "Pink", bg1: "#47203A", bg2: "#1E0D18", accent: "#FF7AC8", dim: "#E0A9C9", track: "#5C2C4C" },
	orange: { name: "Orange", bg1: "#4A2A14", bg2: "#20120A", accent: "#FF9A4A", dim: "#DDB08E", track: "#5E3A22" },
	red: { name: "Red", bg1: "#4A1C1C", bg2: "#200C0C", accent: "#FF6B6B", dim: "#E0A3A3", track: "#5E2A2A" },
};

export const STAT_NAMES: Record<Stat, string> = {
	collector: "Collector",
	downloads: "Downloads",
	timeleft: "Time left",
	eta: "ETA",
	bytes: "Loaded",
	speed: "Speed",
};

// ---------------------------------------------------------------- formatting

const UNITS = ["B", "KB", "MB", "GB", "TB", "PB"];
/** 1024-based, like JDownloader. `like` forces the unit, so "4.20 / 11.33 GB" shares one. */
export function bytes(n: number, like = n, decimals?: number): [value: string, unit: string] {
	let i = 0;
	for (let x = like; x >= 1000 && i < UNITS.length - 1; x /= 1024) i++;
	const v = n / 1024 ** i;
	return [i === 0 ? String(Math.round(v)) : decimals !== undefined ? v.toFixed(decimals) : v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2), UNITS[i]];
}

export function duration(sec: number): string {
	const s = Math.max(1, Math.round(sec));
	if (s < 60) return `${s}s`;
	const m = Math.floor(s / 60);
	if (m < 60) return m < 10 ? `${m}m ${String(s % 60).padStart(2, "0")}s` : `${m}m`;
	const h = Math.floor(m / 60);
	if (h < 24) return `${h}h ${String(m % 60).padStart(2, "0")}m`;
	return `${Math.floor(h / 24)}d ${h % 24}h`;
}

/** Clock time `sec` from now, plus the day when that isn't today. */
export function clock(sec: number, now = new Date()): [time: string, day: string] {
	const d = new Date(now.getTime() + sec * 1000);
	const days = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 86_400_000);
	const day = days === 0 ? "" : days === 1 ? "TOMORROW" : days < 7 ? d.toLocaleDateString([], { weekday: "long" }) : d.toLocaleDateString([], { month: "short", day: "numeric" });
	return [d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }), day.toUpperCase()];
}

// ---------------------------------------------------------------- drawing

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** Shrink the font so long text still fits. Capitals are wider. */
const fit = (text: string, max: number, width = 124) => Math.max(10, Math.min(max, Math.floor(width / Math.max(text.length * (/[A-Z]{3}/.test(text) ? 0.74 : 0.62), 1))));

function text(s: string, x: number, y: number, size: number, color: string, opts: { weight?: number; anchor?: "start" | "middle" | "end"; width?: number } = {}): string {
	return `<text x="${x}" y="${y}" fill="${color}" font-family="${FONT}" font-weight="${opts.weight ?? 800}" font-size="${fit(s, size, opts.width)}" text-anchor="${opts.anchor ?? "middle"}">${esc(s)}</text>`;
}

function frame(t: Theme, title: string, body: string): string {
	return `<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144">
<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${t.bg1}"/><stop offset="1" stop-color="${t.bg2}"/></linearGradient></defs>
<rect x="0" y="0" width="144" height="144" rx="22" fill="url(#bg)"/>
${title ? text(title.toUpperCase(), 72, 30, 17, t.dim, { weight: 700 }) : ""}${body}</svg>`;
}

const big = (t: Theme, value: string, caption: string, max = 54) =>
	text(value, 72, 88, max, t.accent, { weight: 900, width: 118 }) + (caption ? text(caption, 72, 120, 17, t.dim) : "");

/** Arrow dropping into a tray. */
export const glyph = (cx: number, cy: number, s: number, color: string) =>
	`<g transform="translate(${cx} ${cy}) scale(${s / 20})" fill="none" stroke="${color}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"><path d="M 0 -18 V 6 M -10 -4 L 0 6 L 10 -4"/><path d="M -18 6 V 17 H 18 V 6"/></g>`;

export function renderMessage(title: string, line1: string, line2 = "", t: Theme = IDLE): string {
	return frame(t, title, glyph(72, 66, 20, t.dim) + text(line1, 72, 110, 17, t.accent) + (line2 ? text(line2, 72, 128, 13, t.dim, { weight: 700 }) : ""));
}

const titleOf = (s: KeySettings) => (s.showLabel ? s.label || STAT_NAMES[s.stat] : "");
const themeOf = (s: KeySettings, lit: boolean): Theme => (lit ? (COLORS[s.color] ?? COLORS.gold) : IDLE);
const plural = (n: number, unit: string) => (n === 1 ? unit.slice(0, -1) : unit).toUpperCase();

export function renderCollector(s: KeySettings, c: CollectorStats): string {
	const n = c[s.unit];
	return frame(themeOf(s, n > 0), titleOf(s), big(themeOf(s, n > 0), String(n), plural(n, s.unit)));
}

export function renderDownloads(s: KeySettings, d: DownloadStats): string {
	const c: Counts = d[s.unit];
	if (s.show !== "all") {
		const n = c[s.show];
		const t = themeOf(s, n > 0);
		return frame(t, titleOf(s), big(t, String(n), { running: "RUNNING", waiting: "WAITING", queued: "NOT STARTED" }[s.show]));
	}
	const t = themeOf(s, c.running > 0);
	const row = (label: string, n: number, y: number, color: string) =>
		text(label, 14, y, 15, n ? t.dim : IDLE.dim, { weight: 700, anchor: "start", width: 84 }) + text(String(n), 130, y + 2, 27, n ? color : IDLE.dim, { weight: 900, anchor: "end", width: 48 });
	return frame(t, titleOf(s), row("Running", c.running, 60, t.accent) + row("Waiting", c.waiting, 92, "#FFFFFF") + row("Queued", c.queued, 124, "#FFFFFF"));
}

/** Time left covers the links downloading now; ETA covers everything still to download. */
export function renderTime(s: KeySettings, d: DownloadStats, now = new Date()): string {
	const whole = s.stat === "eta";
	const left = whole ? d.queueLeft : d.runningLeft;
	const caption = whole ? "ALL DOWNLOADS" : "RUNNING";
	const { running, waiting, queued, finished } = d.links;
	const pending = running + waiting + queued;
	if (running > 0 && d.speed > 0 && left > 0) {
		const t = themeOf(s, true);
		const sec = left / d.speed;
		if (s.time === "left") return frame(t, titleOf(s), big(t, duration(sec), caption, 40));
		const [time, day] = clock(sec, now);
		return frame(t, titleOf(s), big(t, time, day || caption, 40));
	}
	if (whole && pending === 0) return frame(IDLE, titleOf(s), finished ? big(IDLE, "DONE", caption, 40) : big(IDLE, "–", "NO DOWNLOADS"));
	if (running === 0) return frame(IDLE, titleOf(s), big(IDLE, whole ? "∞" : "–", "NOT RUNNING"));
	return frame(IDLE, titleOf(s), big(IDLE, "∞", caption));
}

export function renderBytes(s: KeySettings, d: DownloadStats): string {
	const t = themeOf(s, d.links.running > 0);
	if (d.bytesTotal === 0) return frame(IDLE, titleOf(s), big(IDLE, "–", "NO DOWNLOADS"));
	const share = d.bytesLoaded / d.bytesTotal;
	const [loaded] = bytes(d.bytesLoaded, d.bytesTotal, 2);
	const [total, unit] = bytes(d.bytesTotal, d.bytesTotal, 2);
	// Rounded down so it never says 100% while something is still missing.
	const pct = `${Math.floor(share * 100)}%`;
	return frame(
		t,
		titleOf(s),
		text(loaded, 72, 72, 38, t.accent, { weight: 900 }) +
			text(`of ${total} ${unit}`, 72, 96, 18, "#FFFFFF", { weight: 700 }) +
			`<rect x="14" y="106" width="116" height="8" rx="4" fill="${t.track}"/><rect x="14" y="106" width="${(116 * share).toFixed(1)}" height="8" rx="4" fill="${t.accent}"/>` +
			text(pct, 72, 132, 15, t.dim),
	);
}

export function renderSpeed(s: KeySettings, d: DownloadStats): string {
	const t = themeOf(s, d.speed > 0);
	const [v, unit] = bytes(d.speed);
	return frame(t, titleOf(s), big(t, v, `${unit}/s`, 50));
}

export const toDataUrl = (svg: string) => `data:image/svg+xml;charset=utf8,${encodeURIComponent(svg)}`;
