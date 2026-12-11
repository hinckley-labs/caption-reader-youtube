import { describe, expect, it } from 'vitest';
import {
  buildSections,
  cleanCue,
  formatTime,
  parseChapters,
  parseCues,
  transcriptToText,
  wordCount,
  type Cue,
} from '../src/engine/transcript';
import { chooseTrack, trackLabel } from '../src/engine/tracks';
import type { CaptionTrackInfo } from '../src/shared/messages';

const opts = { hideSoundTags: true };
const cue = (startMs: number, text: string, endMs = startMs + 2000): Cue => ({ startMs, endMs, text });

describe('parseCues', () => {
  it('joins segments, skips blank events and trims overlapping ends', () => {
    const body = JSON.stringify({
      events: [
        { tStartMs: 0, dDurationMs: 5000, segs: [{ utf8: 'hello' }, { utf8: ' there' }] },
        { tStartMs: 1000, dDurationMs: 100, segs: [{ utf8: '\n' }] },
        { tStartMs: 2000, dDurationMs: 3000, segs: [{ utf8: 'general\nkenobi' }] },
        { tStartMs: 6000 },
      ],
    });
    expect(parseCues(body)).toEqual([
      { startMs: 0, endMs: 2000, text: 'hello there' },
      { startMs: 2000, endMs: 5000, text: 'general kenobi' },
    ]);
  });

  it('returns nothing for bad input', () => {
    expect(parseCues('<xml/>')).toEqual([]);
  });
});

describe('cleanCue', () => {
  it('removes sound tags but keeps the profanity mask', () => {
    expect(cleanCue(cue(0, '[Music] well [ __ ] that ♪'), opts)?.text).toBe('well [ __ ] that');
    expect(cleanCue(cue(0, '[Applause]'), opts)).toBeNull();
    expect(cleanCue(cue(0, '[Music]'), { hideSoundTags: false })?.text).toBe('[Music]');
  });

  it('marks speaker changes', () => {
    expect(cleanCue(cue(0, '>> Who is it?'), opts)).toMatchObject({ text: 'Who is it?', newSpeaker: true });
    expect(cleanCue(cue(0, '- No idea.'), opts)).toMatchObject({ text: 'No idea.', newSpeaker: true });
  });
});

describe('buildSections', () => {
  const sentence = 'This is a sentence that goes on for a little while to fill space.';

  it('breaks paragraphs at sentence ends once long enough', () => {
    const cues = Array.from({ length: 12 }, (_, i) => cue(i * 2000, sentence));
    const [section] = buildSections(cues, [], opts);
    expect(section.title).toBeUndefined();
    expect(section.paragraphs.length).toBeGreaterThan(1);
    for (const p of section.paragraphs.slice(0, -1)) {
      expect(p.cues.map((c) => c.text).join(' ').length).toBeGreaterThanOrEqual(320);
    }
  });

  it('breaks unpunctuated captions eventually', () => {
    const cues = Array.from({ length: 200 }, (_, i) => cue(i * 1000, 'so then we went to the', i * 1000 + 1000));
    const [section] = buildSections(cues, [], opts);
    expect(section.paragraphs.length).toBeGreaterThan(3);
  });

  it('starts a paragraph on a speaker change and groups by chapter', () => {
    const cues = [cue(0, 'Hi.'), cue(2000, '>> Hello.'), cue(65000, 'Second part.'), cue(130000, 'Third.')];
    const chapters = [
      { startMs: 0, title: 'Intro' },
      { startMs: 60000, title: 'Middle' },
      { startMs: 90000, title: 'Empty' },
      { startMs: 120000, title: 'End' },
    ];
    const sections = buildSections(cues, chapters, opts);
    expect(sections.map((s) => s.title)).toEqual(['Intro', 'Middle', 'End']);
    expect(sections[0].paragraphs).toHaveLength(2);
    expect(wordCount(sections)).toBe(5);
  });
});

describe('parseChapters', () => {
  it('reads common timestamp formats', () => {
    const description = [
      'Great video!',
      '',
      '0:00 Intro',
      '1:30 - The setup',
      '(12:05) Results',
      'Wrap up – 1:02:03',
      '',
      'Follow me at 5:00 pm',
    ].join('\n');
    expect(parseChapters(description)).toEqual([
      { startMs: 0, title: 'Intro' },
      { startMs: 90000, title: 'The setup' },
      { startMs: 725000, title: 'Results' },
      { startMs: 3723000, title: 'Wrap up' },
    ]);
  });

  it('needs at least three entries starting at 0:00', () => {
    expect(parseChapters('1:00 A\n2:00 B\n3:00 C')).toEqual([]);
    expect(parseChapters('0:00 A\n2:00 B')).toEqual([]);
  });
});

describe('formatTime and export', () => {
  it('formats times', () => {
    expect(formatTime(75000)).toBe('1:15');
    expect(formatTime(3723000)).toBe('1:02:03');
    expect(formatTime(5000, true)).toBe('0:00:05');
  });

  it('exports text with and without timestamps', () => {
    const sections = buildSections([cue(0, 'Hello.'), cue(70000, '>> Bye.')], [], opts);
    expect(transcriptToText(sections, { title: 'T', url: 'U', timestamps: true })).toBe(
      'T\nU\n\n[0:00] Hello.\n\n[1:10] Bye.\n',
    );
    expect(transcriptToText(sections, { timestamps: false })).toBe('Hello.\n\nBye.\n');
  });
});

describe('chooseTrack', () => {
  const track = (languageCode: string, kind = '', name = ''): CaptionTrackInfo => ({
    languageCode,
    kind,
    name,
    vssId: '',
    baseUrl: '',
  });

  it('prefers creator captions in the viewer language', () => {
    const tracks = [track('en', 'asr'), track('es'), track('en-GB')];
    expect(chooseTrack(tracks, 'en-US')?.languageCode).toBe('en-GB');
  });

  it('falls back to auto-captions in the viewer language', () => {
    expect(chooseTrack([track('fr'), track('en', 'asr')], 'en')?.kind).toBe('asr');
  });

  it("otherwise uses the video's own language, creator first", () => {
    expect(chooseTrack([track('ja', 'asr'), track('de'), track('ja')], 'en')?.languageCode).toBe('ja');
    expect(chooseTrack([track('ja', 'asr'), track('ja')], 'en')?.kind).toBe('');
    expect(chooseTrack([track('ja', 'asr')], 'en')?.kind).toBe('asr');
    expect(chooseTrack([], 'en')).toBeUndefined();
  });

  it('labels auto-captions', () => {
    expect(trackLabel(track('en', 'asr', 'English'))).toBe('English (auto-generated)');
    expect(trackLabel(track('en', 'asr', 'English (auto-generated)'))).toBe('English (auto-generated)');
  });
});
