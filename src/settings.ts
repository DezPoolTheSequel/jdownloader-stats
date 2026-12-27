import type { JsonObject } from "@elgato/utils";
import type { Need } from "./monitor.js";
import type { Login } from "./myjd.js";

/** Plugin-wide settings: the login, shared by every key. Never part of an exported profile. */
export type GlobalSettings = Partial<Login>;

export const STATS = ["collector", "downloads", "timeleft", "eta", "bytes", "speed"] as const;
export type Stat = (typeof STATS)[number];

export interface KeySettings {
	device: string;
	stat: Stat;
	/** collector + downloads: count packages or links */
	unit: "links" | "packages";
	/** downloads: all three counts, or one of them */
	show: "all" | "running" | "waiting" | "queued";
	/** time left + eta: a countdown, or the clock time it finishes */
	time: "left" | "clock";
	/** text along the top; blank = the stat's name */
	label: string;
	showLabel: boolean;
	color: string;
	press: "refresh" | "web";
}

const bool = (v: unknown, d: boolean) => (v === undefined ? d : v === true || v === "true");
const pick = <T extends string>(v: unknown, allowed: readonly T[]): T => (allowed.includes(v as T) ? (v as T) : allowed[0]);

export function resolveSettings(raw: JsonObject | undefined): KeySettings {
	const r = (raw ?? {}) as Record<string, unknown>;
	return {
		device: String(r.device ?? ""),
		stat: pick(r.stat, ["speed", ...STATS]),
		unit: pick(r.unit, ["links", "packages"]),
		show: pick(r.show, ["all", "running", "waiting", "queued"]),
		time: pick(r.time, ["left", "clock"]),
		label: String(r.label ?? "").trim(),
		showLabel: bool(r.showLabel, true),
		color: String(r.color ?? "gold"),
		press: pick(r.press, ["refresh", "web"]),
	};
}

export const needOf = (s: KeySettings): Need => (s.stat === "collector" ? "collector" : "downloads");
