import streamDeck, {
	action,
	type DidReceiveSettingsEvent,
	type KeyAction,
	type KeyDownEvent,
	type PropertyInspectorDidAppearEvent,
	type PropertyInspectorDidDisappearEvent,
	type SendToPluginEvent,
	SingletonAction,
	type TitleParametersDidChangeEvent,
	type WillAppearEvent,
	type WillDisappearEvent,
} from "@elgato/streamdeck";
import type { JsonObject, JsonValue } from "@elgato/utils";
import { monitor } from "./monitor.js";
import { deriveLogin, type Login } from "./myjd.js";
import { COLORS, renderBytes, renderCollector, renderDownloads, renderMessage, renderSpeed, renderTime, STAT_NAMES, toDataUrl, WARN } from "./render.js";
import { type GlobalSettings, type KeySettings, needOf, resolveSettings } from "./settings.js";

const WEB_UI = "https://my.jdownloader.org";

let email = "";
export function applyLogin(g: GlobalSettings | undefined): void {
	email = g?.email ?? "";
	monitor.configure(g?.email && g.loginSecret && g.deviceSecret ? (g as Login) : undefined);
}

async function saveLogin(login: GlobalSettings): Promise<void> {
	await streamDeck.settings.setGlobalSettings(login as JsonObject);
	applyLogin(login);
}

interface Instance {
	action: KeyAction<JsonObject>;
	settings: KeySettings;
	lastImage?: string;
}

@action({ UUID: "com.dez.jdstats.stat" })
export class StatAction extends SingletonAction<JsonObject> {
	private readonly items = new Map<string, Instance>();
	private openPI?: string;

	constructor() {
		super();
		monitor.on("update", () => {
			for (const it of this.items.values()) void this.redraw(it);
			void this.sendToPI();
		});
	}

	override async onWillAppear(ev: WillAppearEvent<JsonObject>): Promise<void> {
		if (!ev.action.isKey()) return;
		const it: Instance = { action: ev.action, settings: resolveSettings(ev.payload.settings) };
		this.items.set(ev.action.id, it);
		await ev.action.setTitle("");
		await this.redraw(it);
		monitor.watch(ev.action.id, it.settings.device, needOf(it.settings));
	}

	override onWillDisappear(ev: WillDisappearEvent<JsonObject>): void {
		this.items.delete(ev.action.id);
		monitor.unwatch(ev.action.id);
	}

	override async onDidReceiveSettings(ev: DidReceiveSettingsEvent<JsonObject>): Promise<void> {
		const it = this.items.get(ev.action.id);
		if (!it) return;
		it.settings = resolveSettings(ev.payload.settings);
		monitor.watch(ev.action.id, it.settings.device, needOf(it.settings));
		await this.redraw(it);
	}

	override async onTitleParametersDidChange(ev: TitleParametersDidChangeEvent<JsonObject>): Promise<void> {
		// The title is drawn inside the image; a Stream Deck title would sit on top of it.
		if (ev.action.isKey() && ev.payload.title) await ev.action.setTitle("");
	}

	override async onKeyDown(ev: KeyDownEvent<JsonObject>): Promise<void> {
		if (this.items.get(ev.action.id)?.settings.press === "web") await streamDeck.system.openUrl(WEB_UI);
		else monitor.refresh();
	}

	override onPropertyInspectorDidAppear(ev: PropertyInspectorDidAppearEvent<JsonObject>): void {
		this.openPI = ev.action.id;
	}
	override onPropertyInspectorDidDisappear(ev: PropertyInspectorDidDisappearEvent<JsonObject>): void {
		if (this.openPI === ev.action.id) this.openPI = undefined;
	}

	override async onSendToPlugin(ev: SendToPluginEvent<JsonValue, JsonObject>): Promise<void> {
		const msg = (ev.payload ?? {}) as Record<string, string>;
		this.openPI = ev.action.id;
		if (msg.cmd === "signin") await saveLogin(deriveLogin(msg.email ?? "", msg.password ?? ""));
		else if (msg.cmd === "signout") await saveLogin({});
		else if (msg.cmd === "hello" || msg.cmd === "refresh") monitor.refresh(true);
		await this.sendToPI();
	}

	private async sendToPI(): Promise<void> {
		if (!this.openPI) return;
		await streamDeck.ui
			.sendToPropertyInspector({
				event: "state",
				account: { state: monitor.state, error: monitor.error, rejected: monitor.loginRejected, email },
				devices: monitor.devices,
				colors: Object.entries(COLORS).map(([id, c]) => ({ id, name: c.name, accent: c.accent, bg: c.bg1 })),
			} as unknown as JsonValue)
			.catch(() => {}); // settings panel closed
	}

	private async redraw(it: Instance): Promise<void> {
		try {
			const img = toDataUrl(draw(it.settings));
			if (img === it.lastImage) return;
			it.lastImage = img;
			await it.action.setImage(img);
		} catch (e) {
			streamDeck.logger.warn(`draw failed: ${(e as Error).message}`);
		}
	}
}

function draw(s: KeySettings): string {
	const title = s.showLabel ? s.label || STAT_NAMES[s.stat] : "";
	if (monitor.state === "SIGNED_OUT") return renderMessage(title, "SIGN IN", "in key settings", WARN);
	if (monitor.loginRejected) return renderMessage(title, "LOGIN FAILED", "check key settings", WARN);
	if (!s.device) return renderMessage(title, "PICK A JD", "in key settings", WARN);
	const st = monitor.get(s.device);
	if (st?.error === "offline") return renderMessage(title, "OFFLINE", "JDownloader");
	if (st?.error === "error" || (monitor.state === "ERROR" && !st)) return renderMessage(title, "NO CONNECTION", "retrying…", WARN);
	if (s.stat === "collector") return st?.collector ? renderCollector(s, st.collector) : renderMessage(title, "LOADING…");
	if (!st?.downloads) return renderMessage(title, "LOADING…");
	if (s.stat === "downloads") return renderDownloads(s, st.downloads);
	if (s.stat === "bytes") return renderBytes(s, st.downloads);
	if (s.stat === "speed") return renderSpeed(s, st.downloads);
	return renderTime(s, st.downloads);
}
