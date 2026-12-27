import streamDeck from "@elgato/streamdeck";
import { applyLogin, StatAction } from "./action.js";
import { monitor } from "./monitor.js";
import type { GlobalSettings } from "./settings.js";

streamDeck.logger.setLevel("info");
// Works on Stream Deck 6.x and 7.x.
streamDeck.settings.useLegacySettingsBehavior = true;
monitor.log = (msg) => streamDeck.logger.warn(msg);
streamDeck.actions.registerAction(new StatAction());

streamDeck.settings.onDidReceiveGlobalSettings<GlobalSettings>((ev) => applyLogin(ev.settings));
await streamDeck.connect();
applyLogin(await streamDeck.settings.getGlobalSettings<GlobalSettings>());

for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => void monitor.stop().finally(() => process.exit(0)));
