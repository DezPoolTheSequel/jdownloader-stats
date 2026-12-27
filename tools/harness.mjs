// Fake Stream Deck app + fake My.JDownloader server. Runs the built plugin, signs in through the settings
// panel messages, checks what the keys show, and renders every key to tools/out/sheet.png.
// The parts below don't depend on each other, so each gets its own process, ports and plugin, all at once.
// Run one with `node tools/harness.mjs <part>`.
import { WebSocketServer } from "ws";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import http from "node:http";
import fs from "node:fs";
import { Resvg } from "@resvg/resvg-js";

const PARTS = ["display", "updates", "visibility", "comeback", "outage"];
const part = process.argv[2];
if (!part) {
	const codes = await Promise.all(PARTS.map((p) => new Promise((done) => spawn(process.execPath, [process.argv[1], p], { stdio: "inherit" }).on("exit", done))));
	process.exit(codes.some((c) => c !== 0) ? 1 : 0);
}
const SD_PORT = 28135 + PARTS.indexOf(part), JD_PORT = 18995 + PARTS.indexOf(part);
const EMAIL = "Me+jd'test@example.com", PASSWORD = "hunter2 ü";
const ACTION = "com.dez.jdstats.stat";
const NAS = "a".repeat(32), BIG = "b".repeat(32), OFF = "c".repeat(32);
const GB = 1024 ** 3, MB = 1024 ** 2;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, extra = "") => results.push(`${ok ? "PASS" : "FAIL"} [${part}] ${name}${!ok && extra ? ` | ${extra}` : ""}`);

// ---------------------------------------------------------------- fake My.JDownloader
const sha = (b) => crypto.createHash("sha256").update(b).digest();
const secret = (domain) => sha(Buffer.from(EMAIL.toLowerCase() + PASSWORD + domain));
const aes = (mode, key, data) => {
	const c = crypto[mode]("aes-128-cbc", key.subarray(16, 32), key.subarray(0, 16));
	return Buffer.concat([c.update(data), c.final()]);
};
const L = (packageUUID, o) => ({ packageUUID, uuid: Math.random(), enabled: true, finished: false, running: false, skipped: false, bytesTotal: GB, bytesLoaded: 0, speed: 0, ...o });
const data = {
	[NAS]: {
		links: [
			L(1, { running: true, bytesTotal: 4 * GB, bytesLoaded: GB, speed: 10 * MB }),
			L(1, { running: true, bytesTotal: 2 * GB, bytesLoaded: GB, speed: 2.5 * MB }),
			L(1, {}),
			L(2, { advancedStatus: { ConditionalSkipReason: { id: "WaitingSkipReason" } } }),
			L(2, { skipped: true, advancedStatus: { SkipReason: { id: "CAPTCHA" } } }),
			L(3, {}), L(3, {}), L(4, { bytesTotal: -1 }),
			L(5, { finished: true, bytesLoaded: GB, advancedStatus: { FinalLinkState: { id: "FINISHED" } } }),
			L(6, { advancedStatus: { FinalLinkState: { id: "OFFLINE" } } }),
			L(7, { enabled: false, bytesTotal: 500 * GB }),
		],
		grabber: [{ childCount: 12 }, { childCount: 1 }],
	},
	[BIG]: { links: [L(1, { finished: true, bytesTotal: 11.33 * GB, bytesLoaded: 11.33 * GB })], grabber: [] },
};
let session, connects = 0, badLogins = 0, polls = 0, badSignature = 0, down = false;
const asked = new Set();
const server = http.createServer((req, res) => {
	let body = "";
	req.on("data", (c) => (body += c));
	req.on("end", () => {
		const fail = (status, type) => (res.writeHead(status, { "content-type": "application/json" }), res.end(JSON.stringify({ src: "MYJD", type })));
		if (down) return req.socket.destroy();
		const url = new URL(req.url, "http://x");
		const reply = (key, o) => res.end(aes("createCipheriv", key, JSON.stringify(o)).toString("base64"));
		if (req.method === "GET") {
			const [signed, sig] = req.url.split("&signature=");
			const rid = Number(url.searchParams.get("rid"));
			const isConnect = url.pathname === "/my/connect";
			if (!isConnect && url.searchParams.get("sessiontoken") !== session?.token) return fail(403, "TOKEN_INVALID");
			const key = isConnect ? secret("server") : session.server;
			if (crypto.createHmac("sha256", key).update(signed).digest("hex") !== sig) {
				if (isConnect) badLogins++; else badSignature++;
				return fail(403, "AUTH_FAILED");
			}
			if (isConnect) {
				if (url.searchParams.get("email") !== EMAIL) return fail(500, "EMAIL_INVALID");
				connects++;
				const token = crypto.randomBytes(32);
				session = { token: token.toString("hex"), server: sha(Buffer.concat([key, token])), device: sha(Buffer.concat([secret("device"), token])) };
				return reply(key, { sessiontoken: session.token, regaintoken: "00", rid });
			}
			if (url.pathname === "/my/listdevices") return reply(key, { list: [{ id: NAS, name: "JDownloader@NAS", type: "jd" }, { id: BIG, name: "Desktop", type: "jd" }], rid });
			return reply(key, { rid });
		}
		const [, token, dev, path] = /^\/t_([0-9a-f]+)_([0-9a-f]+)(\/.*)$/.exec(url.pathname) ?? [];
		if (token !== session?.token) return fail(403, "TOKEN_INVALID");
		if (!data[dev]) return fail(504, "OFFLINE");
		const m = JSON.parse(aes("createDecipheriv", session.device, Buffer.from(body, "base64")).toString());
		const q = JSON.parse(m.params[0]);
		polls++;
		asked.add(`${dev[0]}${path}`);
		if (m.url !== path || q.maxResults !== -1) return fail(400, "BAD_PARAMETERS");
		reply(session.device, { data: path === "/downloadsV2/queryLinks" ? data[dev].links : path === "/linkgrabberv2/queryPackages" ? data[dev].grabber : null, rid: m.rid });
	});
}).listen(JD_PORT);

// ---------------------------------------------------------------- fake Stream Deck
const keys = {
	"collector-links": { device: NAS, stat: "collector" },
	"collector-packages": { device: NAS, stat: "collector", unit: "packages", color: "teal" },
	"downloads-links": { device: NAS, stat: "downloads", color: "blue" },
	"downloads-packages": { device: NAS, stat: "downloads", unit: "packages", color: "blue" },
	"links-running": { device: NAS, stat: "downloads", show: "running", color: "green" },
	"links-waiting": { device: NAS, stat: "downloads", show: "waiting", color: "orange" },
	"links-queued": { device: NAS, stat: "downloads", show: "queued", color: "purple" },
	"timeleft": { device: NAS, stat: "timeleft" },
	"eta": { device: NAS, stat: "eta" },
	"eta-clock": { device: NAS, stat: "eta", time: "clock", label: "Done at" },
	"bytes": { device: NAS, stat: "bytes", color: "pink" },
	"speed": { device: NAS, stat: "speed" },
	"idle-collector": { device: BIG, stat: "collector" },
	"idle-downloads": { device: BIG, stat: "downloads" },
	"idle-timeleft": { device: BIG, stat: "timeleft" },
	"idle-eta": { device: BIG, stat: "eta" },
	"idle-bytes": { device: BIG, stat: "bytes" },
	"idle-speed": { device: BIG, stat: "speed", showLabel: false },
	"offline": { device: OFF, stat: "speed" },
	"no-device": {},
};
const images = {}, shots = [], toPI = [];
let globals = {}, sock;
const wss = new WebSocketServer({ port: SD_PORT });
const send = (o) => sock.send(JSON.stringify({ action: ACTION, device: "dev1", ...o }));
const coords = { column: 0, row: 0 };
const appear = (n) => send({ event: "willAppear", context: n, payload: { controller: "Keypad", coordinates: coords, isInMultiAction: false, settings: keys[n] } });
const pi = (payload) => send({ event: "sendToPlugin", context: "speed", payload });
const svg = (n) => decodeURIComponent((images[n] ?? "").replace(/^data:image\/svg\+xml;charset=utf8,/, ""));
const words = (n) => [...svg(n).matchAll(/<text[^>]*>([^<]*)</g)].map((m) => m[1]).join("|");
const expect = (n, want) => check(`${n}: ${want}`, words(n) === want, words(n));
const snap = (label, names) => names.forEach((n) => shots.push([label ? `${n} (${label})` : n, svg(n)]));
wss.on("connection", (ws) => {
	sock = ws;
	ws.on("message", (raw) => {
		const m = JSON.parse(raw);
		if (m.event === "registerPlugin") setTimeout(() => run().catch((e) => (check("harness", false, e.stack), finish())), 200);
		else if (m.event === "getGlobalSettings") send({ event: "didReceiveGlobalSettings", payload: { settings: globals } });
		else if (m.event === "setGlobalSettings") globals = m.payload;
		else if (m.event === "setImage") images[m.context] = m.payload.image;
		else if (m.event === "sendToPropertyInspector") toPI.push(m.payload);
	});
});

async function run() {
	await parts[part]();
	finish();
}
const press = () => send({ event: "keyDown", context: "speed", payload: { settings: {}, coordinates: coords, isInMultiAction: false } });
async function signedIn() {
	for (const n in keys) appear(n);
	send({ event: "propertyInspectorDidAppear", context: "speed" });
	pi({ cmd: "signin", email: EMAIL, password: PASSWORD });
	await sleep(2000);
	expect("speed", "SPEED|12.5|MB/s");
}

const parts = {
async display() {
	for (const n in keys) appear(n);
	await sleep(400);
	expect("speed", "SPEED|SIGN IN|in key settings");
	snap("signed out", ["speed"]);

	send({ event: "propertyInspectorDidAppear", context: "speed" });
	pi({ cmd: "signin", email: EMAIL, password: "wrong" });
	await sleep(1200);
	expect("speed", "SPEED|LOGIN FAILED|check key settings");
	check("wrong password is tried once, then stops", badLogins === 1, String(badLogins));
	check("panel says the login was rejected", toPI.at(-1)?.account.rejected && /wrong email or password/.test(toPI.at(-1).account.error), JSON.stringify(toPI.at(-1)?.account));

	pi({ cmd: "signin", email: EMAIL, password: PASSWORD });
	await sleep(1500);
	check("signed in, one session, signatures accepted", connects === 1 && badSignature === 0, `${connects}/${badSignature}`);
	check("password isn't stored", globals.email === EMAIL && !JSON.stringify(globals).includes("hunter2"));
	check("panel lists linked JDownloaders", toPI.at(-1).devices.map((d) => d.name).join() === "Desktop,JDownloader@NAS", JSON.stringify(toPI.at(-1).devices));
	check("panel shows the new email", toPI.at(-1).account.email === EMAIL && toPI.at(-1).account.state === "READY");

	expect("collector-links", "COLLECTOR|13|LINKS");
	expect("collector-packages", "COLLECTOR|2|PACKAGES");
	expect("downloads-links", "DOWNLOADS|Running|2|Waiting|2|Queued|4");
	expect("downloads-packages", "DOWNLOADS|Running|1|Waiting|1|Queued|2");
	expect("links-running", "DOWNLOADS|2|RUNNING");
	expect("links-waiting", "DOWNLOADS|2|WAITING");
	expect("links-queued", "DOWNLOADS|4|NOT STARTED");
	expect("timeleft", "TIME LEFT|5m 28s|RUNNING"); // 4 GB left at 12.5 MB/s
	expect("eta", "ETA|12m|ALL DOWNLOADS"); // + 5 GB not started or waiting
	check("eta-clock shows a time", /^DONE AT\|\d{1,2}:\d\d.*\|(ALL DOWNLOADS|TOMORROW)$/.test(words("eta-clock")), words("eta-clock"));
	expect("bytes", "LOADED|3.00|of 13.00 GB|23%");
	expect("speed", "SPEED|12.5|MB/s");
	expect("idle-collector", "COLLECTOR|0|LINKS");
	expect("idle-eta", "ETA|DONE|ALL DOWNLOADS");
	expect("idle-timeleft", "TIME LEFT|–|NOT RUNNING");
	expect("idle-bytes", "LOADED|11.33|of 11.33 GB|100%");
	expect("idle-speed", "0|B/s");
	expect("offline", "SPEED|OFFLINE|JDownloader");
	expect("no-device", "SPEED|PICK A JD|in key settings");
	snap("", Object.keys(keys));

	pi({ cmd: "signout" });
	await sleep(500);
	expect("speed", "SPEED|SIGN IN|in key settings");
	check("sign out clears the login", Object.keys(globals).length === 0, JSON.stringify(globals));
},

async updates() {
	await signedIn();
	// Expired session: signs in again by itself. Press = refresh now.
	session = undefined;
	data[NAS].links[0].speed = 0.5 * MB;
	press();
	await sleep(1000);
	expect("speed", "SPEED|3.00|MB/s");
	check("expired session reconnects once", connects === 2, String(connects));

	// Automatic updates while downloading, even though another JDownloader is offline
	data[NAS].links[0].speed = 97.5 * MB;
	await sleep(6000);
	expect("speed", "SPEED|100|MB/s");

},

async visibility() {
	await signedIn();
	// Nothing visible → no polling; back on screen → polling again
	for (const n in keys) send({ event: "willDisappear", context: n, payload: { controller: "Keypad", coordinates: coords, settings: {} } });
	await sleep(6000);
	const quiet = polls;
	await sleep(6000);
	check("no polling while no key is visible", polls === quiet, `${polls - quiet}`);
	asked.clear();
	data[NAS].links[0].speed = 47.5 * MB;
	appear("speed");
	await sleep(1000);
	expect("speed", "SPEED|50.0|MB/s");
	check("only asks for the lists it needs", [...asked].join() === "a/downloadsV2/queryLinks", [...asked].join());

},

async comeback() {
	await signedIn();
	// Returning while the numbers are still fresh must also keep updating
	send({ event: "willDisappear", context: "speed", payload: { controller: "Keypad", coordinates: coords, settings: {} } });
	await sleep(5500);
	appear("speed");
	data[NAS].links[0].speed = 17.5 * MB;
	await sleep(6500);
	expect("speed", "SPEED|20.0|MB/s");

},

async outage() {
	await signedIn();
	// Short outage keeps the last numbers and then recovers
	down = true;
	await sleep(6000);
	expect("speed", "SPEED|12.5|MB/s");
	check("panel reports the outage", /Can't reach/.test(toPI.at(-1).account.error), JSON.stringify(toPI.at(-1).account));
	down = false;
	data[NAS].links[0].speed = 7.5 * MB;
	press();
	await sleep(1000);
	expect("speed", "SPEED|10.0|MB/s");

},
};

const info = {
	application: { font: "x", language: "en", platform: "windows", platformVersion: "10", version: "6.9.0.0" },
	plugin: { uuid: "com.dez.jdstats", version: "1.0.0.0" },
	devicePixelRatio: 2, colors: {},
	devices: [{ id: "dev1", name: "SD", size: { columns: 8, rows: 4 }, type: 7 }],
};
const child = spawn(process.execPath, ["bin/plugin.js", "-port", String(SD_PORT), "-pluginUUID", "u1", "-registerEvent", "registerPlugin", "-info", JSON.stringify(info)], {
	cwd: "com.dez.jdstats.sdPlugin", stdio: "inherit", env: { ...process.env, JD_API_BASE: `http://127.0.0.1:${JD_PORT}` },
});

function finish() {
	fs.mkdirSync("tools/out", { recursive: true });
	const cols = 6;
	if (shots.length) {
	const sheet = `<svg xmlns="http://www.w3.org/2000/svg" width="${cols * 160}" height="${Math.ceil(shots.length / cols) * 172}"><rect width="100%" height="100%" fill="#222"/>${shots.map(([name, s], i) => {
		const x = (i % cols) * 160 + 8, y = Math.floor(i / cols) * 172 + 4;
		return `<svg x="${x}" y="${y}" width="144" height="144" viewBox="0 0 144 144">${s.replace(/^<svg[^>]*>|<\/svg>$/g, "").replace('id="bg"', `id="bg${i}"`).replace("url(#bg)", `url(#bg${i})`)}</svg><text x="${x + 72}" y="${y + 160}" fill="#bbb" font-family="Arial" font-size="11" text-anchor="middle">${name}</text>`;
	}).join("")}</svg>`;
	fs.writeFileSync("tools/out/sheet.png", new Resvg(sheet, { font: { loadSystemFonts: true } }).render().asPng());
	}
	console.log(results.join("\n"));
	child.kill();
	process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
}
