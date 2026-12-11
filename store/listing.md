# Chrome Web Store listing

Copy each section into the matching field of the Chrome Web Store developer dashboard.
Images are in `store/images/` (regenerate with `npm run build && npm run store-images`).

---

## Store listing tab

### Name (from the manifest)

Caption Reader for YouTube

### Summary (132 characters max, from the manifest `description`)

Read any YouTube video's captions as a clean, searchable transcript. Skim it, jump to any line, copy or download it.

> 116 characters. If you change it, update `description` in `public/manifest.json` to match.

### Description

```
Read the video instead of watching it.

Caption Reader for YouTube shows any video's captions as a clean, easy-to-skim transcript right beside the player. Read a 20-minute video in a few minutes, find the part you need, and get on with your day.

MADE FOR SKIMMING
• Captions are tidied into readable paragraphs instead of short, choppy lines.
• If the video has chapters, they become headings you can scan.
• See the word count and reading time at a glance.
• Sound tags like [Music] and [Applause] are hidden (you can turn them back on).

JUMP TO ANY MOMENT
• Click any line or timestamp and the video jumps right there.
• The line being spoken is highlighted as the video plays, and the transcript scrolls along with it.
• Scroll away to read ahead, and one click brings you back to where the video is.

SEARCH THE WHOLE VIDEO
• Every match is highlighted as you type.
• Press Enter for the next match and Shift+Enter for the previous one.

READING VIEW
• Open the transcript full width with bigger text, without leaving the video.
• Press Esc to go back.

TAKE IT WITH YOU
• Copy the whole transcript to your notes, or download it as a text file.
• Include timestamps or leave them out. Chapter headings are kept.

ANY LANGUAGE THE VIDEO HAS
• Choose between the creator's captions and auto-generated captions, in any language the video offers.
• The extension remembers the language you picked.

WORKS THE WAY YOU WATCH
• Works whether or not you have captions turned on. Your caption setting is left exactly as you had it.
• Matches YouTube's light and dark themes.
• Fold the panel away with one click, or switch it off from the toolbar.

PRIVATE BY DESIGN
• No account and no analytics. We don't run any servers, and nothing about what you watch is collected.
• The transcript is built in your browser from the captions YouTube already provides.
• Your settings are saved in Chrome (and synced by Chrome if you use Chrome Sync).

GOOD TO KNOW
• Videos need captions to have a transcript. Most videos have YouTube's auto-generated captions; a few creators turn them off.
• Auto-generated captions can contain mistakes, and some have little punctuation.
• Live streams are not supported.

Caption Reader for YouTube is made by Hinckley Labs. It is an independent project and is not affiliated with, endorsed by, or sponsored by YouTube or Google.
```

### Category

Productivity › **Tools** (alternative: Productivity › Education)

### Language

English

### Graphic assets

| Field | File |
|---|---|
| Store icon (128×128) | `public/icons/icon128.png` |
| Screenshots (1280×800, up to 5) | `store/images/screenshot-1-hero.jpg` … `screenshot-5-privacy.jpg`, in that order |
| Small promo tile (440×280) | `store/images/promo-small-440x280.jpg` |
| Marquee promo tile (1400×560) | `store/images/promo-marquee-1400x560.jpg` |

---

## Privacy practices tab

### Single purpose

Shows the captions of the YouTube video being watched as a readable, searchable transcript next to the player.

### Permission justification

| Permission | Justification |
|---|---|
| `storage` | Saves the user's display settings (panel shown or folded, timestamps, follow-along, sound tags, text size, preferred caption language). |
| Content scripts on `www.youtube.com` | Needed to read the captions of the video being watched and to show the transcript panel next to the video player. The extension runs only on youtube.com. |

### Remote code

No, I am not using remote code. All code is included in the extension package.

### Data usage

- Collected data types: **none**. (Leave every data type unchecked.)
- Certify all three statements:
  - I do not sell or transfer user data to third parties, outside of the approved use cases.
  - I do not use or transfer user data for purposes that are unrelated to my item's single purpose.
  - I do not use or transfer user data to determine creditworthiness or for lending purposes.

### Privacy policy URL

`https://hinckley-labs.github.io/caption-reader-youtube/privacy.html` (source: `docs/privacy.html`; see
"Publishing the website" below).

---

## Before submitting

- [ ] Replace `{{SUPPORT_EMAIL}}` in `docs/index.html` and `docs/privacy.html` with the support email address.
- [ ] Publish the website (below) and check the privacy policy URL loads.
- [ ] Use the support email as the developer account's contact email.
- [ ] Decide on pricing. The copy, the website and screenshot 5 say **free**; change them all if not.
- [ ] Run `npm run zip` and upload `release/caption-reader-for-youtube-1.0.0.zip`.
- [ ] After the listing is approved, point the website's button at the store listing (see the comment in `docs/index.html`).

---

## Publishing the website

The landing page and privacy policy live in `docs/`. This repo is public, so GitHub Pages serves them directly.

One-time setup: in the `hinckley-labs/caption-reader-youtube` repo on GitHub, open Settings → Pages → Source:
"Deploy from a branch", Branch: `main`, folder `/docs`. After a minute the site is live at
https://hinckley-labs.github.io/caption-reader-youtube/ and the privacy policy at
https://hinckley-labs.github.io/caption-reader-youtube/privacy.html.

To update the website later, commit changes to `docs/` and push to `main`.
