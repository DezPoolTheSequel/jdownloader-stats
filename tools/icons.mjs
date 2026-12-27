// Generates the plugin/category/action icons and the default key image from the plugin's own renderer.
import { Resvg } from "@resvg/resvg-js";
import { build } from "esbuild";
import fs from "node:fs";
import { pathToFileURL } from "node:url";

const out = "com.dez.jdstats.sdPlugin/imgs";
fs.mkdirSync("tools/out", { recursive: true });
await build({ entryPoints: ["src/render.ts"], outfile: "tools/out/render.mjs", bundle: true, format: "esm", platform: "node", logLevel: "warning" });
const R = await import(pathToFileURL("tools/out/render.mjs").href);

const png = (svg, w, file) => {
	fs.mkdirSync(file.replace(/\/[^/]+$/, ""), { recursive: true });
	fs.writeFileSync(file, new Resvg(svg, { fitTo: { mode: "width", value: w }, font: { loadSystemFonts: true } }).render().asPng());
};
const both = (svg, w, base) => (png(svg, w, `${base}.png`), png(svg, w * 2, `${base}@2x.png`));

const mono = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40">${R.glyph(20, 20, 16, "#FFFFFF")}</svg>`;
both(mono, 28, `${out}/plugin/category-icon`);
both(mono, 20, `${out}/actions/stat/icon`);
const t = R.COLORS.gold;
const tile = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 144 144"><defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${t.bg1}"/><stop offset="1" stop-color="${t.bg2}"/></linearGradient></defs><rect width="144" height="144" rx="22" fill="url(#bg)"/>${R.glyph(72, 72, 40, t.accent)}</svg>`;
both(tile, 72, `${out}/actions/stat/key`);
both(tile, 288, `${out}/plugin/marketplace`);
console.log("icons ok");
