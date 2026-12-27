// My.JDownloader client. Every call goes through api.jdownloader.org, which relays it to the JDownloader
// you picked. Requests are signed (HMAC-SHA256) and device calls are encrypted end to end (AES-128-CBC).
import { createCipheriv, createDecipheriv, createHash, createHmac } from "node:crypto";

const API = process.env.JD_API_BASE || "https://api.jdownloader.org";
const APP_KEY = "streamdeck-jdownloader-stats";
const TIMEOUT_MS = 15_000;

export interface Login {
	email: string;
	/** hex SHA-256 values derived from email + password; the password itself is never kept */
	loginSecret: string;
	deviceSecret: string;
}

export interface Device {
	id: string;
	name: string;
}

export class JdError extends Error {
	constructor(
		readonly type: string,
		/** true when the call that failed was the sign-in itself */
		readonly onConnect = false,
	) {
		super(type);
	}
}

const sha256 = (...parts: (string | Buffer)[]) => {
	const h = createHash("sha256");
	for (const p of parts) h.update(p);
	return h.digest();
};

export function deriveLogin(email: string, password: string): Login {
	const e = email.trim().toLowerCase();
	return {
		email: email.trim(),
		loginSecret: sha256(e, password, "server").toString("hex"),
		deviceSecret: sha256(e, password, "device").toString("hex"),
	};
}

// A 32-byte token is the IV (first half) followed by the AES key (second half).
function encrypt(token: Buffer, text: string): string {
	const c = createCipheriv("aes-128-cbc", token.subarray(16), token.subarray(0, 16));
	return Buffer.concat([c.update(text, "utf8"), c.final()]).toString("base64");
}
function decrypt(token: Buffer, body: string): string {
	const d = createDecipheriv("aes-128-cbc", token.subarray(16), token.subarray(0, 16));
	return Buffer.concat([d.update(Buffer.from(body, "base64")), d.final()]).toString("utf8");
}

/** fetch() rewrites a bare ' in a query, which would break the signature, so escape it up front. */
const enc = (s: string) => encodeURIComponent(s).replace(/'/g, "%27");

interface Session {
	token: string;
	serverKey: Buffer;
	deviceKey: Buffer;
}

export class MyJd {
	private session?: Session;
	private connecting?: Promise<Session>;
	private rid = Date.now();

	constructor(readonly login: Login) {}

	async listDevices(): Promise<Device[]> {
		const res = await this.withSession((s) => this.get("/my/listdevices", { sessiontoken: s.token }, s.serverKey));
		const list = Array.isArray(res.list) ? (res.list as Record<string, unknown>[]) : [];
		return list.map((d) => ({ id: String(d.id), name: String(d.name ?? "JDownloader") }));
	}

	/** Call a JDownloader API method on one device. */
	async call<T>(deviceId: string, path: string, params: unknown[] = []): Promise<T> {
		return this.withSession(async (s) => {
			const rid = ++this.rid;
			// Each parameter is itself a JSON string.
			const body = JSON.stringify({ apiVer: 1, url: path, params: params.map((p) => JSON.stringify(p)), rid });
			const res = await this.request(`/t_${s.token}_${enc(deviceId)}${path}`, s.deviceKey, rid, encrypt(s.deviceKey, body));
			return res.data as T;
		});
	}

	async disconnect(): Promise<void> {
		const s = this.session;
		this.session = undefined;
		if (s) await this.get("/my/disconnect", { sessiontoken: s.token }, s.serverKey).catch(() => {});
	}

	/** Sessions expire. When the server rejects ours, sign in again once and repeat the call. */
	private async withSession<T>(fn: (s: Session) => Promise<T>): Promise<T> {
		const s = this.session ?? (await this.connect());
		try {
			return await fn(s);
		} catch (e) {
			if (!(e instanceof JdError) || !["TOKEN_INVALID", "AUTH_FAILED", "SESSION"].includes(e.type)) throw e;
			if (this.session === s) this.session = undefined;
			return fn(this.session ?? (await this.connect()));
		}
	}

	private connect(): Promise<Session> {
		this.connecting ??= this.doConnect().finally(() => (this.connecting = undefined));
		return this.connecting;
	}

	private async doConnect(): Promise<Session> {
		const loginSecret = Buffer.from(this.login.loginSecret, "hex");
		try {
			const r = await this.get("/my/connect", { email: this.login.email, appkey: APP_KEY }, loginSecret);
			const token = String(r.sessiontoken);
			const raw = Buffer.from(token, "hex");
			this.session = { token, serverKey: sha256(loginSecret, raw), deviceKey: sha256(Buffer.from(this.login.deviceSecret, "hex"), raw) };
			return this.session;
		} catch (e) {
			throw e instanceof JdError ? new JdError(e.type, true) : e;
		}
	}

	private get(path: string, query: Record<string, string>, key: Buffer): Promise<Record<string, unknown>> {
		const rid = ++this.rid;
		const q = `${path}?${Object.entries(query).map(([k, v]) => `${k}=${enc(v)}`).join("&")}&rid=${rid}`;
		return this.request(`${q}&signature=${createHmac("sha256", key).update(q).digest("hex")}`, key, rid);
	}

	private async request(url: string, key: Buffer, rid: number, body?: string): Promise<Record<string, unknown>> {
		const res = await fetch(API + url, {
			method: body === undefined ? "GET" : "POST",
			headers: body === undefined ? {} : { "content-type": "application/aesjson-jd; charset=utf-8" },
			body,
			signal: AbortSignal.timeout(TIMEOUT_MS),
		});
		const text = await res.text();
		if (!res.ok) throw new JdError(errorType(text, key) ?? `HTTP_${res.status}`);
		const json = JSON.parse(decrypt(key, text)) as Record<string, unknown>;
		if (json.rid !== undefined && Number(json.rid) !== rid) throw new JdError("BAD_REPLY");
		return json;
	}
}

/** Errors from the server are plain JSON; errors from JDownloader itself come back encrypted. */
function errorType(text: string, key: Buffer): string | undefined {
	for (const read of [() => text, () => decrypt(key, text)]) {
		try {
			const t = (JSON.parse(read()) as { type?: string }).type;
			if (t) return t.toUpperCase();
		} catch {
			/* try the next form */
		}
	}
	return undefined;
}
