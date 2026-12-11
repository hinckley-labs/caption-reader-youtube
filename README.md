# Caption Reader for YouTube

Built by **Hinckley Labs**.

Chrome extension (Manifest V3) that shows a YouTube video's captions as a clean,
easy-to-skim transcript next to the player, so you can read a video instead of watching it.

- Captions grouped into readable paragraphs, under the video's chapter headings
- Click any line or timestamp to jump the video there; the current line is highlighted as it plays
- Search with highlighted matches (Enter / Shift+Enter to step through them)
- Full-width reading view (expand button, Esc to close)
- Pick any caption track the video has (creator captions or auto-generated, any language)
- Copy or download the transcript as text, with or without timestamps
- Works whether or not captions are switched on in the player; matches YouTube's light/dark theme

## Development

Requires Node 20.11+.

```sh
npm install
npm run dev        # rebuilds dist/ on change
```

Then in Chrome open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**,
and pick the `dist/` folder. After a rebuild, click the reload icon on the extension card
and refresh the YouTube tab.

| Command | What it does |
|---|---|
| `npm run build` | One-off build into `dist/` |
| `npm run typecheck` | TypeScript type check |
| `npm test` | Unit tests (Vitest) |
| `npm run zip` | Build and package `release/*.zip` for the Chrome Web Store |
| `npm run icons` | Render `assets/icon.svg` to the PNG icons |

## How it works

YouTube's caption requests need tokens only its player can generate, so `page-hook.ts`
(running in the page's own JavaScript world) copies captions as the player downloads them.
If the viewer has captions off, it briefly turns them on, hidden, so the player fetches them,
then restores the viewer's caption preference. Other tracks are fetched by reusing the
player's tokens. This is the same approach as the Profanity Filter for YouTube extension.

## Layout

```
public/            manifest.json, content CSS and icons, copied as-is
src/content/       page-hook.ts (runs in YouTube's page), index.ts (content script), panel.ts (UI)
src/engine/        transcript.ts (captions -> paragraphs, chapters, export), tracks.ts
src/popup/         toolbar popup
src/shared/        messages, settings, YouTube helpers
scripts/           build, packaging, icons and store images
store/            Chrome Web Store listing text (listing.md) and images
docs/             website and privacy policy (GitHub Pages)
tests/             unit tests
```
