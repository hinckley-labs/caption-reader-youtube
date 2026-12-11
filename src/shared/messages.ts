// window.postMessage traffic between page-hook.ts (YouTube's page) and the content script.
export const PAGE_SOURCE = 'ytcr-page';
export const CONTENT_SOURCE = 'ytcr-content';

export interface CaptionTrackInfo {
  languageCode: string;
  /** "asr" for auto-generated captions, "" for uploaded ones. */
  kind: string;
  name: string;
  vssId: string;
  baseUrl: string;
}

export interface VideoInfo {
  videoId: string;
  title: string;
  author: string;
  description: string;
  lengthSeconds: number;
  tracks: CaptionTrackInfo[];
  /** The viewer has captions on, so the player is fetching them itself. */
  captionsOn: boolean;
}

export type PageMessage =
  | ({ type: 'video' } & VideoInfo)
  | {
      type: 'captions';
      videoId: string;
      languageCode: string;
      kind: string;
      /** The player asked YouTube to translate the track (auto-translate), so it's not the original. */
      translated: boolean;
      body: string;
    };

export type ContentMessage =
  | { type: 'requestVideo' }
  /** Have the player load captions (hidden if the viewer has them off). */
  | { type: 'loadCaptions'; videoId: string; track: CaptionTrackInfo }
  /** Fetch a track in the background, reusing the player's tokens. */
  | { type: 'fetchTrack'; videoId: string; track: CaptionTrackInfo };

// chrome.runtime messaging between the popup and the content script.
export type ReaderState = 'idle' | 'loading' | 'ready' | 'no-captions' | 'error' | 'off';

export interface TabStatus {
  state: ReaderState;
  words?: number;
}

export type PopupMessage = { type: 'status' } | { type: 'openReader' };
