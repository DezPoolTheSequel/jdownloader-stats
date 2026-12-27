// Polls the JDownloaders that visible keys point at, and only the lists those keys need. Keys share the
// results, so ten keys for one JDownloader cost the same as one.
import { EventEmitter } from "node:events";
import { type Device, JdError, type Login, MyJd } from "./myjd.js";
import { type CollectorStats, type DownloadStats, fetchCollector, fetchDownloads } from "./stats.js";

const ACTIVE_MS = 5_000;
const IDLE_MS = 10_000;
const MAX_BACKOFF_MS = 60_000;
/** Keep showing the last numbers through a short network blip. */
const STALE_MS = 45_000;

export type Need = "downloads" | "collector";
export interface DeviceState {
	downloads?: DownloadStats;
	collector?: CollectorStats;
	/** last time everything we asked for arrived */
	okAt: number;
	error: "" | "offline" | "error";
	/** an unreachable JDownloader is retried less and less often, without slowing down the others */
	fails: number;
	retryAt: number;
}

const MESSAGES: Record<string, string> = {
	AUTH_FAILED: "Sign-in failed: wrong email or password",
	EMAIL_INVALID: "Sign-in failed: My.JDownloader doesn't know this email",
	EMAIL_FORBIDDEN: "Sign-in failed: My.JDownloader doesn't accept this email",
	ERROR_EMAIL_NOT_CONFIRMED: "Sign-in failed: confirm your My.JDownloader email first",
	TOO_MANY_REQUESTS: "My.JDownloader is limiting requests, retrying soon",
	MAINTENANCE: "My.JDownloader is down for maintenance",
	OVERLOAD: "My.JDownloader is overloaded, retrying soon",
};
const backoff = (base: number, fails: number) => Math.min(MAX_BACKOFF_MS, base * 2 ** Math.min(fails, 5));
const LOGIN_ERRORS = ["AUTH_FAILED", "EMAIL_INVALID", "EMAIL_FORBIDDEN", "ERROR_EMAIL_NOT_CONFIRMED"];

export class Monitor extends EventEmitter {
	state: "SIGNED_OUT" | "CONNECTING" | "READY" | "ERROR" = "SIGNED_OUT";
	error = "";
	/** the login was rejected, so retrying is pointless until the user signs in again */
	loginRejected = false;
	devices: Device[] = [];
	log: (msg: string) => void = () => {};

	private jd?: MyJd;
	private readonly watchers = new Map<string, { device: string; need: Need }>();
	private readonly states = new Map<string, DeviceState>();
	private timer?: NodeJS.Timeout;
	private busy = false;
	private again = false;
	private reloadDevices = true;
	private failures = 0;

	configure(login: Login | undefined): void {
		const old = this.jd?.login;
		if (login?.loginSecret === old?.loginSecret && login?.email === old?.email) return;
		void this.jd?.disconnect();
		this.jd = login && new MyJd(login);
		this.states.clear();
		this.devices = [];
		this.error = "";
		this.loginRejected = false;
		this.failures = 0;
		this.reloadDevices = true;
		this.state = login ? "CONNECTING" : "SIGNED_OUT";
		this.emit("update");
		this.kick();
	}

	watch(key: string, device: string, need: Need): void {
		this.watchers.set(key, { device, need });
		if (!device) return;
		const s = this.states.get(device);
		if (!s || (s[need] === undefined && !s.error) || Date.now() - Math.max(s.okAt, s.retryAt) > IDLE_MS) this.kick();
		else if (!this.timer && !this.busy) this.schedule(); // polling had stopped because nothing was visible
	}
	unwatch(key: string): void {
		this.watchers.delete(key);
	}

	/** Poll now. With `devices`, also reload the list of linked JDownloaders. */
	refresh(devices = false): void {
		if (devices) this.reloadDevices = true;
		for (const s of this.states.values()) s.retryAt = 0;
		this.kick();
	}

	get(device: string): DeviceState | undefined {
		const s = this.states.get(device);
		if (!s || s.error === "offline" || (!s.error && this.state !== "ERROR")) return s;
		return { ...s, error: Date.now() - s.okAt < STALE_MS ? "" : "error" };
	}

	async stop(): Promise<void> {
		this.clearTimer();
		await this.jd?.disconnect();
	}

	private kick(): void {
		if (this.busy) {
			this.again = true;
			return;
		}
		this.clearTimer();
		void this.poll();
	}

	private clearTimer(): void {
		clearTimeout(this.timer);
		this.timer = undefined;
	}

	private async poll(): Promise<void> {
		this.timer = undefined;
		const jd = this.jd;
		if (!jd || this.loginRejected) return;
		this.busy = true;
		this.again = false;
		let failed = false;
		try {
			if (this.reloadDevices) {
				const list = await jd.listDevices();
				if (jd !== this.jd) return;
				this.devices = list.sort((a, b) => a.name.localeCompare(b.name));
				this.reloadDevices = false;
			}
			for (const [device, needs] of this.wanted()) {
				if ((this.states.get(device)?.retryAt ?? 0) > Date.now()) continue;
				await this.pollDevice(jd, device, needs);
				if (jd !== this.jd) return;
			}
			this.state = "READY";
			this.error = "";
		} catch (e) {
			if (jd !== this.jd) return;
			failed = true;
			this.fail(e);
		} finally {
			this.busy = false;
			this.failures = failed ? this.failures + 1 : 0;
			this.schedule();
		}
		this.emit("update");
	}

	private wanted(): Map<string, Set<Need>> {
		const out = new Map<string, Set<Need>>();
		for (const { device, need } of this.watchers.values()) {
			if (!device) continue;
			if (!out.has(device)) out.set(device, new Set());
			out.get(device)!.add(need);
		}
		return out;
	}

	/** Problems with this one JDownloader are kept in its state; account-wide problems are thrown. */
	private async pollDevice(jd: MyJd, device: string, needs: Set<Need>): Promise<void> {
		const s: DeviceState = this.states.get(device) ?? { okAt: 0, error: "", fails: 0, retryAt: 0 };
		this.states.set(device, s);
		try {
			if (needs.has("downloads")) s.downloads = await fetchDownloads(jd, device);
			if (needs.has("collector")) s.collector = await fetchCollector(jd, device);
			s.okAt = Date.now();
			s.error = "";
			s.fails = 0;
			s.retryAt = 0;
		} catch (e) {
			const type = e instanceof JdError ? e.type : "";
			const accountWide = e instanceof JdError ? e.onConnect || !!MESSAGES[type] : (e as Error).name === "TypeError"; // TypeError: fetch couldn't connect
			if (accountWide) throw e;
			this.log(`device poll failed: ${type || (e as Error).message}`);
			s.error = type === "OFFLINE" ? "offline" : "error";
			s.retryAt = Date.now() + backoff(IDLE_MS / 2, ++s.fails);
		}
	}

	private fail(e: unknown): void {
		const type = e instanceof JdError ? e.type : "";
		this.log(`My.JDownloader: ${type || (e as Error).message}`);
		this.loginRejected = e instanceof JdError && e.onConnect && LOGIN_ERRORS.includes(type);
		this.error = MESSAGES[type] ?? (type ? `My.JDownloader error: ${type}` : "Can't reach My.JDownloader, retrying");
		this.state = "ERROR";
	}

	private schedule(): void {
		this.clearTimer();
		if (!this.jd || this.loginRejected) return;
		if (this.again) {
			this.timer = setTimeout(() => void this.poll(), 0);
			return;
		}
		// Nothing on screen needs data; watch() starts things up again.
		if (this.wanted().size === 0 && this.failures === 0) return;
		const active = [...this.states.values()].some((s) => (s.downloads?.links.running ?? 0) > 0);
		this.timer = setTimeout(() => void this.poll(), backoff(active ? ACTIVE_MS : IDLE_MS, this.failures));
	}
}

export const monitor = new Monitor();
