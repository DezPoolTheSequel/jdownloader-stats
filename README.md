# JDownloader Stats

A Stream Deck plugin that shows live numbers from **JDownloader 2** through your
[My.JDownloader](https://my.jdownloader.org) account. It works with a JDownloader running anywhere,
such as on a NAS, as long as it's linked to that account.

## Install

Download `com.dez.jdstats.streamDeckPlugin` from the
[latest release](https://github.com/DezPoolTheSequel/jdownloader-stats/releases/latest) and
double-click it.

## Setup

1. Drag **JDownloader Stat** onto a key.
2. Sign in with your My.JDownloader email and password. You do this once; every key shares it.
3. Pick a JDownloader and what the key should show.

## What a key can show

| Show | On the key |
| --- | --- |
| **LinkCollector count** | Links or packages in the LinkCollector |
| **Downloads count** | Links or packages: running, waiting and queued together, or just one of them |
| **Time left** | For the downloads running now, as a countdown or a finish time |
| **ETA** | For everything still to download, as a countdown or a finish time |
| **Bytes loaded / total** | Amount loaded, total size, a bar and a percentage |
| **Speed** | Current download speed |

Each key also has a colour, an optional title, and a choice of what a press does: refresh now, or open
my.jdownloader.org. Keys turn grey when nothing is happening.

How downloads are counted:

- **Running**: JDownloader is working on it now.
- **Waiting**: JDownloader is holding it back, for example a hoster limit or a captcha.
- **Queued / not started**: nothing has happened yet.
- Finished, failed and disabled links aren't in any of those. A package counts as its busiest link.
- Bytes include finished links that are still in the list, but not disabled ones.
- Time left and ETA are the bytes left divided by the current speed. Links whose size isn't known yet
  can't be included.

Numbers update every 5 seconds while something is downloading and every 10 seconds otherwise, and only
while a key is visible.

## Your login

The password isn't saved. The plugin stores two SHA-256 keys made from your email and password in Stream
Deck's global settings, which aren't part of exported profiles. Those keys are enough to use your
My.JDownloader account, so treat that file as private. Requests to your JDownloader are encrypted with
them and relayed by api.jdownloader.org.

## Development

```
npm install
npm run build       # bundle into com.dez.jdstats.sdPlugin/bin
npm test            # runs the plugin against a fake Stream Deck and a fake My.JDownloader
npm run icons       # regenerate the icons
npm run pack        # dist/com.dez.jdstats.streamDeckPlugin
```

- `src/myjd.ts`: My.JDownloader client (sign-in, signing, encryption)
- `src/monitor.ts`: polling, shared by all keys
- `src/stats.ts`: turns the raw lists into counts, bytes and speed
- `src/render.ts`: draws the keys
- `src/action.ts`: the key and the settings panel messages

## Troubleshooting

- **LOGIN FAILED**: check that the same email and password work at my.jdownloader.org.
- **OFFLINE**: that JDownloader isn't connected to My.JDownloader. Check that it's running.
- **It isn't in the list**: link it in JDownloader under Settings → My.JDownloader, then click ⟳.

## License

Do whatever you want with it.
