// Turns JDownloader's raw lists into the numbers shown on keys.
import type { MyJd } from "./myjd.js";

export interface RawLink {
	packageUUID?: number;
	enabled?: boolean;
	finished?: boolean;
	running?: boolean;
	skipped?: boolean;
	bytesTotal?: number;
	bytesLoaded?: number;
	speed?: number;
	advancedStatus?: Record<string, unknown> | null;
}

/** running: downloading now. waiting: JDownloader is holding it back (hoster limit, captcha, no account
 *  traffic…). queued: not started. */
export type LinkState = "running" | "waiting" | "queued" | "failed" | "finished" | "disabled";
export type Counts = Record<LinkState, number>;

export interface DownloadStats {
	links: Counts;
	packages: Counts;
	bytesTotal: number;
	bytesLoaded: number;
	/** bytes per second */
	speed: number;
	/** bytes left in the links downloading right now */
	runningLeft: number;
	/** bytes left in everything that can still download */
	queueLeft: number;
}

export interface CollectorStats {
	links: number;
	packages: number;
}

const emptyCounts = (): Counts => ({ running: 0, waiting: 0, queued: 0, failed: 0, finished: 0, disabled: 0 });
const pos = (n: unknown) => Math.max(0, Number(n) || 0); // unknown sizes are reported as -1

export function linkState(l: RawLink): LinkState {
	if (l.finished) return "finished";
	if (l.running) return "running";
	if (l.enabled === false) return "disabled";
	if (l.advancedStatus?.FinalLinkState) return "failed";
	if (l.skipped || l.advancedStatus?.ConditionalSkipReason || l.advancedStatus?.SkipReason) return "waiting";
	return "queued";
}

/** A package is as busy as its busiest link, and only finished once nothing else is left in it. */
const PACKAGE_ORDER: LinkState[] = ["running", "waiting", "queued", "failed", "finished", "disabled"];

export function summarize(raw: RawLink[]): DownloadStats {
	const out: DownloadStats = { links: emptyCounts(), packages: emptyCounts(), bytesTotal: 0, bytesLoaded: 0, speed: 0, runningLeft: 0, queueLeft: 0 };
	const packages = new Map<unknown, LinkState>();
	for (const l of raw) {
		const st = linkState(l);
		out.links[st]++;
		const prev = packages.get(l.packageUUID);
		if (!prev || PACKAGE_ORDER.indexOf(st) < PACKAGE_ORDER.indexOf(prev)) packages.set(l.packageUUID, st);
		if (st === "disabled") continue;
		const loaded = pos(l.bytesLoaded);
		const total = Math.max(pos(l.bytesTotal), loaded);
		out.bytesTotal += total;
		out.bytesLoaded += loaded;
		if (st === "running") {
			out.speed += pos(l.speed);
			out.runningLeft += total - loaded;
		}
		if (st === "running" || st === "waiting" || st === "queued") out.queueLeft += total - loaded;
	}
	for (const st of packages.values()) out.packages[st]++;
	return out;
}

export async function fetchDownloads(jd: MyJd, device: string): Promise<DownloadStats> {
	const query = { bytesTotal: true, bytesLoaded: true, enabled: true, finished: true, running: true, skipped: true, speed: true, status: true, advancedStatus: true, maxResults: -1, startAt: 0 };
	return summarize((await jd.call<RawLink[] | null>(device, "/downloadsV2/queryLinks", [query])) ?? []);
}

export async function fetchCollector(jd: MyJd, device: string): Promise<CollectorStats> {
	const list = (await jd.call<{ childCount?: number }[] | null>(device, "/linkgrabberv2/queryPackages", [{ childCount: true, maxResults: -1, startAt: 0 }])) ?? [];
	return { packages: list.length, links: list.reduce((n, p) => n + pos(p.childCount), 0) };
}
