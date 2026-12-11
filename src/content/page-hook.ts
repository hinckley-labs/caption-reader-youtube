// Runs in YouTube's own JavaScript world (manifest "world": "MAIN") at document_start.
//
// YouTube's /api/timedtext requests need tokens only the player can generate, so instead
// of fetching captions ourselves we copy them as the player downloads them. When the
// viewer has captions off, we briefly turn them on (hidden) so the player fetches them,
// then turn them back off.
import {
  CONTENT_SOURCE,
  PAGE_SOURCE,
  type CaptionTrackInfo,
  type ContentMessage,
  type PageMessage,
} from '../shared/messages';
import { currentPlayer, currentVideoId } from '../shared/youtube';

interface YouTubePlayer extends HTMLElement {
  getPlayerResponse?(): any;
  getVideoData?(): { video_id?: string };
  loadModule?(name: string): void;
  unloadModule?(name: string): void;
  getOption?(module: string, key: string): any;
  setOption?(module: string, key: string, value: unknown): void;
}

const HIDE_CLASS = 'ytcr-hide-captions';
/**
 * YouTube remembers "captions on" (and the language) in localStorage, e.g.
 * yt-player-caption-persistence and yt-player-caption-sticky-language. Key names have
 * changed over time, so match the pattern rather than exact names.
 */
const CAPTION_PREF_KEY = /^yt-player-.*(caption|subtitle)/i;
const FORCED_LOAD_TIMEOUT_MS = 8000;
const AD_WAIT_MS = 120000;

type StorageSnapshot = Map<string, string>;

function snapshotCaptionPrefs(): StorageSnapshot {
  const snapshot: StorageSnapshot = new Map();
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)!;
      if (CAPTION_PREF_KEY.test(key)) snapshot.set(key, localStorage.getItem(key)!);
    }
  } catch {
    // Storage can be unavailable.
  }
  return snapshot;
}

function restoreCaptionPrefs(snapshot: StorageSnapshot) {
  try {
    for (const key of Object.keys(localStorage)) {
      if (CAPTION_PREF_KEY.test(key) && !snapshot.has(key)) localStorage.removeItem(key);
    }
    for (const [key, value] of snapshot) localStorage.setItem(key, value);
  } catch {
    // Worst case YouTube remembers captions as on.
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const getPlayer = () => currentPlayer() as YouTubePlayer | null;

function post(message: PageMessage) {
  window.postMessage({ source: PAGE_SOURCE, ...message }, location.origin);
}

// --- Caption capture --------------------------------------------------------------

const isTimedText = (url: string) => url.includes('/api/timedtext');

/** Last caption URL the player requested for each video; it carries the tokens YouTube requires. */
const capturedUrls = new Map<string, string>();
/** When captions for each video last arrived, so a retry can tell it's no longer needed. */
const capturedAt = new Map<string, number>();

function onCaptionResponse(url: string, body: string) {
  let params: URLSearchParams;
  try {
    params = new URL(url, location.href).searchParams;
  } catch {
    return;
  }
  const videoId = params.get('v');
  if (!videoId || !body) return;
  capturedUrls.set(videoId, url);
  capturedAt.set(videoId, performance.now());
  post({
    type: 'captions',
    videoId,
    languageCode: params.get('lang') ?? '',
    kind: params.get('kind') ?? '',
    translated: params.has('tlang'),
    body,
  });
  endForcedLoad(videoId);
}

const originalFetch = window.fetch;
window.fetch = async function (this: unknown, input: RequestInfo | URL, init?: RequestInit) {
  const response = await originalFetch.call(this, input, init);
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (isTimedText(url) && response.ok) {
    response
      .clone()
      .text()
      .then((body) => onCaptionResponse(url, body), () => {});
  }
  return response;
};

/**
 * The player's caption request sometimes stalls or fails, and the player doesn't retry until
 * captions are switched on again. If no captions for the video have arrived a moment after
 * the request, fetch it ourselves.
 */
const RETRY_AFTER_MS = 2500;
const RETRY_TIMEOUT_MS = 6000;
const RETRY_ATTEMPTS = 2;
const retrying = new Set<string>();

async function retryCaptionRequest(url: string, sentAt: number) {
  const videoId = new URL(url).searchParams.get('v');
  const arrived = () => (capturedAt.get(videoId!) ?? -1) >= sentAt;
  if (!videoId || videoId !== currentVideoId() || arrived() || retrying.has(url)) return;
  retrying.add(url);
  try {
    for (let attempt = 0; attempt < RETRY_ATTEMPTS && !arrived(); attempt++) {
      try {
        const response = await originalFetch(url, {
          credentials: 'include',
          signal: AbortSignal.timeout(RETRY_TIMEOUT_MS),
        });
        const body = response.ok ? await response.text() : '';
        // An empty body means the request lacked a token; asking again won't help.
        if (body && !arrived()) onCaptionResponse(url, body);
        if (response.ok) return;
      } catch {
        // Timed out or failed; try again.
      }
    }
  } finally {
    retrying.delete(url);
  }
}

function xhrBody(xhr: XMLHttpRequest): string {
  if (xhr.responseType === '' || xhr.responseType === 'text') return xhr.responseText;
  if (typeof xhr.response === 'string') return xhr.response;
  return xhr.responseType === 'json' ? JSON.stringify(xhr.response) : '';
}

const originalOpen = XMLHttpRequest.prototype.open;
XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, ...args: any[]) {
  const url = new URL(String(args[1]), location.href).href;
  if (isTimedText(url)) {
    const sentAt = performance.now();
    const retry = window.setTimeout(() => retryCaptionRequest(url, sentAt), RETRY_AFTER_MS);
    this.addEventListener('loadend', () => {
      if (this.status !== 200) return;
      clearTimeout(retry);
      onCaptionResponse(url, xhrBody(this));
    });
  }
  return (originalOpen as (...a: any[]) => void).apply(this, args);
} as typeof XMLHttpRequest.prototype.open;

// --- Video info ---------------------------------------------------------------------

let announcing = false;

const text = (t: any): string => t?.simpleText ?? t?.runs?.map((r: any) => r.text).join('') ?? '';

/** Waits until the player has loaded the video in the URL, then reports it and its caption tracks. */
async function announceVideo() {
  if (announcing) return;
  announcing = true;
  try {
    for (let attempt = 0; attempt < 40; attempt++) {
      const wanted = currentVideoId();
      if (!wanted) return;
      const response = getPlayer()?.getPlayerResponse?.();
      const details = response?.videoDetails;
      if (details?.videoId === wanted) {
        const raw: any[] = response.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? [];
        const tracks: CaptionTrackInfo[] = raw.map((t) => ({
          languageCode: t.languageCode ?? '',
          kind: t.kind ?? '',
          name: text(t.name),
          vssId: t.vssId ?? '',
          baseUrl: t.baseUrl ?? '',
        }));
        post({
          type: 'video',
          videoId: wanted,
          title: details.title ?? '',
          author: details.author ?? '',
          description: details.shortDescription ?? '',
          lengthSeconds: Number(details.lengthSeconds) || 0,
          tracks,
          captionsOn: captionsOn(getPlayer()!),
        });
        return;
      }
      await sleep(250);
    }
  } finally {
    announcing = false;
  }
}

// --- Loading captions while they're switched off ----------------------------------------

let forced: { videoId: string; timer: number; prefs: StorageSnapshot } | null = null;

/**
 * Whether the viewer has captions on. Right after a video loads the player may not have
 * switched them on yet, so also check YouTube's remembered preference.
 */
function captionsOn(player: YouTubePlayer): boolean {
  if (player.getOption?.('captions', 'track')?.languageCode) return true;
  if (player.querySelector('.ytp-subtitles-button')?.getAttribute('aria-pressed') === 'true') return true;
  try {
    const pref = localStorage.getItem('yt-player-caption-persistence');
    return !!pref && JSON.parse(pref).data === 'true';
  } catch {
    return false;
  }
}

let waitingForAd = false;

async function loadCaptions(videoId: string, track: CaptionTrackInfo) {
  const player = getPlayer();
  if (!player?.setOption || waitingForAd) return;

  // The player loads nothing for the video while an ad plays.
  if (player.classList.contains('ad-showing')) {
    waitingForAd = true;
    try {
      for (let waited = 0; player.classList.contains('ad-showing') && waited < AD_WAIT_MS; waited += 500) {
        await sleep(500);
      }
    } finally {
      waitingForAd = false;
    }
  }
  if (player.getVideoData?.().video_id !== videoId || currentVideoId() !== videoId) return;

  // A hidden load for an earlier video blocks this one; finish it now.
  if (forced && forced.videoId !== videoId) endForcedLoad(forced.videoId);

  if (forced) {
    // Retrying: the first attempt fetched nothing. Reload captions, keeping the original prefs.
    clearTimeout(forced.timer);
    player.unloadModule?.('captions');
  } else {
    // If the viewer already has captions on, leave their choice alone.
    if (captionsOn(player)) return;
    document.documentElement.classList.add(HIDE_CLASS);
    // Turning captions on makes YouTube remember "captions on" for later videos.
    forced = { videoId, prefs: snapshotCaptionPrefs(), timer: 0 };
  }
  forced.timer = window.setTimeout(() => endForcedLoad(videoId), FORCED_LOAD_TIMEOUT_MS);

  player.loadModule?.('captions');
  // Prefer the exact track from the player's list, but don't hold up loading for it: the list
  // is often still empty here.
  for (let attempt = 0; attempt < 3; attempt++) {
    const list: any[] = player.getOption?.('captions', 'tracklist') ?? [];
    const match =
      list.find((t) => t.vss_id === track.vssId) ??
      list.find((t) => t.languageCode === track.languageCode && (t.kind ?? '') === track.kind);
    if (match) {
      player.setOption('captions', 'track', match);
      return;
    }
    await sleep(100);
  }
  player.setOption('captions', 'track', {
    languageCode: track.languageCode,
    ...(track.kind ? { kind: track.kind } : {}),
  });
}

function endForcedLoad(videoId: string) {
  if (!forced || forced.videoId !== videoId) return;
  clearTimeout(forced.timer);
  const { prefs } = forced;
  forced = null;

  getPlayer()?.unloadModule?.('captions');
  restoreCaptionPrefs(prefs);
  setTimeout(() => {
    // Again, in case the player saved its preference after unloading.
    restoreCaptionPrefs(prefs);
    // Unless a hidden load for the next video has started meanwhile.
    if (!forced) document.documentElement.classList.remove(HIDE_CLASS);
  }, 500);
}

// --- Fetching another track in the background --------------------------------------------

/** Params from the player's request we must not copy: they'd translate or rename the track. */
const SKIP_PARAMS = new Set(['tlang', 'name']);

/**
 * Requests a track the viewer isn't watching (e.g. another language). Starts from that track's
 * signed URL and adds the player's tokens from a request it already made. The response is
 * captured by the fetch wrapper above like any other.
 */
async function fetchTrack(videoId: string, track: CaptionTrackInfo) {
  const captured = capturedUrls.get(videoId);
  if (!captured || !track.baseUrl) return;
  const url = new URL(track.baseUrl, location.href);
  for (const [key, value] of new URL(captured, location.href).searchParams) {
    if (!url.searchParams.has(key) && !SKIP_PARAMS.has(key)) url.searchParams.set(key, value);
  }
  url.searchParams.set('fmt', 'json3');
  try {
    await window.fetch(url.href, { credentials: 'include' });
  } catch {
    // The content script notices nothing arrived.
  }
}

// --- Messages from the content script ------------------------------------------------

// Report new videos as soon as they load (media events don't bubble, so listen in capture).
document.addEventListener('loadedmetadata', () => announceVideo(), true);
window.addEventListener('yt-navigate-finish', () => announceVideo());

window.addEventListener('message', (event) => {
  if (event.source !== window || event.data?.source !== CONTENT_SOURCE) return;
  const message = event.data as ContentMessage;
  if (message.type === 'requestVideo') announceVideo();
  if (message.type === 'loadCaptions') loadCaptions(message.videoId, message.track);
  if (message.type === 'fetchTrack') fetchTrack(message.videoId, message.track);
});
