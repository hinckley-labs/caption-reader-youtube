import type { CaptionTrackInfo } from '../shared/messages';

export const trackKey = (t: Pick<CaptionTrackInfo, 'languageCode' | 'kind'>) => `${t.languageCode}:${t.kind}`;

/**
 * Creator captions in the viewer's language, else auto-captions in it, else the video's
 * own language (creator captions first, since they're punctuated and accurate).
 * `preferred` is a language code like "en" or "pt-BR".
 */
export function chooseTrack(tracks: CaptionTrackInfo[], preferred: string): CaptionTrackInfo | undefined {
  const lang = preferred.toLowerCase();
  const base = lang.split('-')[0];
  const code = (t: CaptionTrackInfo) => t.languageCode.toLowerCase();
  const baseOf = (t: CaptionTrackInfo) => code(t).split('-')[0];
  const creator = tracks.filter((t) => t.kind !== 'asr');
  const auto = tracks.find((t) => t.kind === 'asr');
  return (
    creator.find((t) => code(t) === lang) ??
    creator.find((t) => baseOf(t) === base) ??
    (auto && baseOf(auto) === base ? auto : undefined) ??
    (auto && creator.find((t) => baseOf(t) === baseOf(auto))) ??
    auto ??
    creator[0]
  );
}

export function trackLabel(t: CaptionTrackInfo): string {
  const name = t.name || t.languageCode;
  return t.kind === 'asr' && !/auto/i.test(name) ? `${name} (auto-generated)` : name;
}
