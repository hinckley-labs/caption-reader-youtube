// Turns YouTube's caption data into a readable transcript: caption lines ("cues") grouped
// into paragraphs, and paragraphs grouped under the video's chapters.

export interface Cue {
  startMs: number;
  endMs: number;
  text: string;
  /** The line starts with a speaker change marker (">>" or "- "). */
  newSpeaker?: boolean;
}

export interface Paragraph {
  startMs: number;
  cues: Cue[];
}

export interface Chapter {
  startMs: number;
  title: string;
}

export interface Section {
  /** Chapter title; absent when the video has no chapters. */
  title?: string;
  startMs: number;
  paragraphs: Paragraph[];
}

export interface TranscriptOptions {
  /** Drop sound descriptions like [Music] or (applause). */
  hideSoundTags: boolean;
}

interface Json3 {
  events?: {
    tStartMs?: number;
    dDurationMs?: number;
    segs?: { utf8?: string }[];
  }[];
}

/**
 * Parses YouTube's json3 caption format into caption lines.
 *
 * Auto-generated captions send each new word or phrase as its own event (the rolling two-line
 * display is the player's doing), so no text repeats between events.
 */
export function parseCues(body: string): Cue[] {
  let data: Json3;
  try {
    data = JSON.parse(body);
  } catch {
    return [];
  }

  const cues: Cue[] = [];
  for (const event of data.events ?? []) {
    if (!event.segs) continue;
    const raw = event.segs.map((s) => s.utf8 ?? '').join('');
    const text = raw.replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const startMs = event.tStartMs ?? 0;
    cues.push({ startMs, endMs: startMs + (event.dDurationMs ?? 0), text });
  }
  cues.sort((a, b) => a.startMs - b.startMs);

  // Auto-caption lines stay on screen after the next one starts; end each where the next begins.
  for (let i = 0; i + 1 < cues.length; i++) {
    cues[i].endMs = Math.max(cues[i].startMs, Math.min(cues[i].endMs, cues[i + 1].startMs));
  }
  return cues;
}

/** [Music], [Applause], (laughs), ♪ and the like. Not YouTube's "[ __ ]" profanity mask. */
const SOUND_TAG = /\[\s*[a-z][^\]]{0,40}\]|\(\s*[a-z][a-z ]{0,30}\)(?=\s|$)|♪+/gi;
const SPEAKER = /^(?:>>+|-\s|–\s|—\s)\s*/;

/** Tidies caption text for reading and marks speaker changes. Returns null for an empty line. */
export function cleanCue(cue: Cue, options: TranscriptOptions): Cue | null {
  let text = cue.text;
  let newSpeaker = false;
  if (SPEAKER.test(text)) {
    newSpeaker = true;
    text = text.replace(SPEAKER, '');
  }
  if (options.hideSoundTags) text = text.replace(SOUND_TAG, ' ');
  text = text.replace(/\s+/g, ' ').trim();
  if (!text || /^[-–—.,…]+$/.test(text)) return null;
  return newSpeaker ? { ...cue, text, newSpeaker } : { ...cue, text };
}

const SENTENCE_END = /[.!?…]["'”’)\]]*$/;

/** Roughly how much text makes a comfortable paragraph. */
const TARGET_CHARS = 320;
/** A pause this long (after enough text) is a natural break even mid-thought. */
const PAUSE_MS = 1500;

function shouldBreak(length: number, prev: Cue, next: Cue): boolean {
  if (next.newSpeaker) return true;
  const ended = SENTENCE_END.test(prev.text);
  const gap = next.startMs - prev.endMs;
  if (ended && length >= TARGET_CHARS) return true;
  if (gap >= PAUSE_MS && length >= TARGET_CHARS / 2) return true;
  // Captions with no punctuation: break at the next small pause, or eventually anywhere.
  if (length >= TARGET_CHARS * 2.5) return ended || gap >= 400 || length >= TARGET_CHARS * 4;
  return false;
}

/** Groups cleaned caption lines into paragraphs, and those under chapter headings. */
export function buildSections(rawCues: Cue[], chapters: Chapter[], options: TranscriptOptions): Section[] {
  const cues = rawCues.map((c) => cleanCue(c, options)).filter((c): c is Cue => !!c);
  const sections: Section[] = [];
  let section: Section | null = null;
  let paragraph: Paragraph | null = null;
  let length = 0;
  let chapterIndex = -1;

  const startSection = (title: string | undefined, startMs: number) => {
    section = { startMs, paragraphs: [] };
    if (title !== undefined) section.title = title;
    sections.push(section);
    paragraph = null;
  };

  if (!chapters.length) startSection(undefined, 0);

  for (const cue of cues) {
    // Move to the chapter this line falls in (skipping chapters with no captions).
    let next = chapterIndex;
    while (next + 1 < chapters.length && chapters[next + 1].startMs <= cue.startMs) next++;
    if (next !== chapterIndex || !section) {
      chapterIndex = Math.max(next, 0);
      const chapter = chapters[chapterIndex];
      startSection(chapter?.title, chapter?.startMs ?? 0);
    }

    const current = paragraph as Paragraph | null;
    const prev = current?.cues[current.cues.length - 1];
    if (!current || !prev || shouldBreak(length, prev, cue)) {
      paragraph = { startMs: cue.startMs, cues: [cue] };
      section!.paragraphs.push(paragraph);
      length = cue.text.length;
    } else {
      current.cues.push(cue);
      length += cue.text.length + 1;
    }
  }
  return sections.filter((s) => s.paragraphs.length);
}

/** "0:00 Intro", "1:02:03 - Wrap up", "Intro (0:00)" and similar lines. */
const LEADING_TIME = /^\s*[-•*▶►]?\s*[([]?((?:\d{1,2}:)?\d{1,2}:\d{2})[)\]]?\s*[-–—:|.)]*\s*(.+?)\s*$/;
const TRAILING_TIME = /^\s*[-•*]?\s*(.+?)\s*[-–—:|]*\s*[([]?((?:\d{1,2}:)?\d{1,2}:\d{2})[)\]]?\s*$/;

export function parseTimestamp(text: string): number {
  return text.split(':').reduce((total, part) => total * 60 + Number(part), 0) * 1000;
}

/**
 * Chapters from a video description, following YouTube's own rules: a list of timestamps
 * that starts at 0:00, has at least three entries, and goes up in order.
 */
export function parseChapters(description: string): Chapter[] {
  const found: Chapter[] = [];
  for (const line of description.split('\n')) {
    let match = line.match(LEADING_TIME);
    let time: string | undefined;
    let title: string | undefined;
    if (match) [, time, title] = match;
    else if ((match = line.match(TRAILING_TIME))) [, title, time] = match;
    if (!time || !title) continue;
    const startMs = parseTimestamp(time);
    // A new list starting over at 0:00 (e.g. a second set of timestamps) wins only if the first was too short.
    if (startMs === 0 && found.length >= 3) break;
    if (startMs === 0) found.length = 0;
    if (found.length && startMs <= found[found.length - 1].startMs) continue;
    found.push({ startMs, title });
  }
  return found.length >= 3 && found[0].startMs === 0 ? found : [];
}

/** 75000 -> "1:15", 3723000 -> "1:02:03". Pass long to always include hours. */
export function formatTime(ms: number, long = false): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h || long ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

export const paragraphText = (p: Paragraph) => p.cues.map((c) => c.text).join(' ');

export function wordCount(sections: Section[]): number {
  let count = 0;
  for (const s of sections) for (const p of s.paragraphs) for (const c of p.cues) count += c.text.split(' ').length;
  return count;
}

/** Plain-text export of the transcript. */
export function transcriptToText(
  sections: Section[],
  { title, url, timestamps }: { title?: string; url?: string; timestamps: boolean },
): string {
  const lastMs = sections.at(-1)?.paragraphs.at(-1)?.startMs ?? 0;
  const long = lastMs >= 3600_000;
  const out: string[] = [];
  if (title) out.push(title);
  if (url) out.push(url);
  if (out.length) out.push('');
  for (const section of sections) {
    if (section.title) out.push(`## ${section.title} (${formatTime(section.startMs, long)})`, '');
    for (const p of section.paragraphs) {
      out.push(timestamps ? `[${formatTime(p.startMs, long)}] ${paragraphText(p)}` : paragraphText(p), '');
    }
  }
  return out.join('\n').trimEnd() + '\n';
}
