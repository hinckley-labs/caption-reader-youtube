// Isolated-world content script on youtube.com: receives captions from page-hook.ts and
// shows them in the transcript panel.
import {
  buildSections,
  parseChapters,
  parseCues,
  transcriptToText,
  wordCount,
  type Chapter,
  type Cue,
  type Section,
} from '../engine/transcript';
import {
  CONTENT_SOURCE,
  PAGE_SOURCE,
  type CaptionTrackInfo,
  type ContentMessage,
  type PageMessage,
  type PopupMessage,
  type ReaderState,
  type TabStatus,
  type VideoInfo,
} from '../shared/messages';
import { getSettings, onSettingsChanged, updateSettings, type Settings } from '../shared/settings';
import { currentPlayer, currentVideoId, watchUrl } from '../shared/youtube';
import { chooseTrack, trackKey, trackLabel } from '../engine/tracks';
import { TranscriptPanel } from './panel';

/** Give the player a moment to fetch captions on its own before we ask it to. */
const LOAD_DELAY_MS = 1200;
/** If captions haven't arrived by then, ask again (the player's request can stall or fail). */
const LOAD_RETRY_MS = 3000;
const LOAD_ATTEMPTS = 3;
/** How long a background fetch of another track gets before we fall back. */
const FETCH_TIMEOUT_MS = 4000;
const VIDEO_INFO_ATTEMPTS = 15;
const STORED_VIDEOS = 5;

interface CurrentVideo {
  id: string;
  info: VideoInfo | null;
  chapters: Chapter[];
  /** Track key ("lang:kind") we want to show. */
  selected: string | null;
  /** Track key on screen now. */
  shown: string | null;
  sections: Section[];
  state: ReaderState;
  loadAttempts: number;
  /** Tracks already fetched in the background. */
  fetched: Set<string>;
  timers: number[];
}

let settings: Settings | null = null;
let current: CurrentVideo | null = null;
/** videoId -> track key -> caption lines. Captions can arrive before we know the video. */
const captionStore = new Map<string, Map<string, Cue[]>>();
/** Videos the player has fetched captions for, so its tokens can be reused for other tracks. */
const haveTokens = new Set<string>();

const isAdShowing = () => !!currentPlayer()?.classList.contains('ad-showing');
const getVideo = () => currentPlayer()?.querySelector('video') ?? null;

const panel = new TranscriptPanel({
  selectTrack(key) {
    if (!current) return;
    current.selected = key;
    const track = current.info?.tracks.find((t) => trackKey(t) === key);
    if (track) updateSettings({ language: track.languageCode }).catch(() => {});
    showSelected();
  },
  updateSettings(patch) {
    if (settings) applySettings({ ...settings, ...patch });
    updateSettings(patch).catch(() => {});
  },
  retry() {
    if (!current) return;
    current.loadAttempts = 0;
    current.fetched.clear();
    if (!current.info) askForVideo();
    else showSelected();
  },
  seek(ms) {
    const video = getVideo();
    if (video && !isAdShowing()) video.currentTime = ms / 1000;
  },
  exportText() {
    if (!current) return '';
    return transcriptToText(current.sections, {
      title: current.info?.title,
      url: watchUrl(current.id),
      timestamps: settings?.timestamps ?? true,
    });
  },
});

function toPage(message: ContentMessage) {
  window.postMessage({ source: CONTENT_SOURCE, ...message }, location.origin);
}

function later(ms: number, fn: () => void) {
  const video = current;
  video?.timers.push(window.setTimeout(() => current === video && fn(), ms));
}

// --- Video lifecycle -------------------------------------------------------------------

function startVideo(videoId: string) {
  for (const timer of current?.timers ?? []) clearTimeout(timer);
  current = {
    id: videoId,
    info: null,
    chapters: [],
    selected: null,
    shown: null,
    sections: [],
    state: 'loading',
    loadAttempts: 0,
    fetched: new Set(),
    timers: [],
  };
  panel.setTitle('');
  panel.setTracks([], null);
  panel.setStatus({ kind: 'loading', message: 'Reading captions…' });
  panel.place();
  askForVideo();
  // Captions captured before we knew the video (e.g. the viewer has captions on).
  const stored = captionStore.get(videoId);
  if (stored?.size) showSelected();
}

function askForVideo(attempt = 1) {
  if (!current || current.info) return;
  toPage({ type: 'requestVideo' });
  later(1000, () => {
    if (current!.info) return;
    if (attempt < VIDEO_INFO_ATTEMPTS) askForVideo(attempt + 1);
    else if (!current!.shown) fail();
  });
}

function onVideoInfo(info: VideoInfo) {
  if (!settings?.enabled || info.videoId !== currentVideoId()) return;
  if (current?.id !== info.videoId) startVideo(info.videoId);
  if (current!.info) return;
  const video = current!;
  video.info = info;
  video.chapters = parseChapters(info.description);
  panel.setTitle(info.title);

  if (!info.tracks.length) {
    video.state = 'no-captions';
    panel.setTracks([], null);
    panel.setStatus({ kind: 'empty', message: "This video doesn't have captions, so there's no transcript to show." });
    return;
  }
  const chosen = chooseTrack(info.tracks, settings.language || navigator.language || 'en');
  video.selected = video.selected ?? (chosen ? trackKey(chosen) : null);
  setTrackOptions();
  // Chapters may change how already-shown captions are laid out.
  if (video.shown) render();
  showSelected(info.captionsOn ? LOAD_RETRY_MS : LOAD_DELAY_MS);
}

function setTrackOptions() {
  const tracks = current?.info?.tracks ?? [];
  panel.setTracks(
    tracks.map((t) => ({ key: trackKey(t), label: trackLabel(t) })),
    current?.selected ?? null,
  );
}

function onCaptions(message: Extract<PageMessage, { type: 'captions' }>) {
  const { videoId } = message;
  haveTokens.add(videoId);
  if (!message.translated) {
    const cues = parseCues(message.body);
    if (cues.length) {
      if (!captionStore.has(videoId)) {
        captionStore.set(videoId, new Map());
        if (captionStore.size > STORED_VIDEOS) captionStore.delete(captionStore.keys().next().value!);
      }
      captionStore.get(videoId)!.set(trackKey(message), cues);
    }
  }
  if (!settings?.enabled) return;
  if (current?.id !== videoId) {
    if (videoId === currentVideoId()) startVideo(videoId);
    return;
  }
  showSelected();
}

/**
 * Shows the wanted track if we have it; otherwise gets it: from a background fetch once the
 * player has made a request we can borrow tokens from, else by having the player load it.
 * `waitMs` gives the player time to fetch on its own first.
 */
function showSelected(waitMs = 0) {
  const video = current;
  if (!video) return;
  const stored = captionStore.get(video.id);

  // Tracks not known yet: show whatever arrived.
  if (!video.selected) {
    const first = stored?.keys().next().value;
    if (first) {
      video.shown = first;
      render();
    }
    return;
  }

  if (stored?.has(video.selected)) {
    if (video.shown !== video.selected || video.state !== 'ready') {
      video.shown = video.selected;
      render();
    }
    return;
  }

  const track = video.info?.tracks.find((t) => trackKey(t) === video.selected);
  if (!track) return;
  if (!video.shown) panel.setStatus({ kind: 'loading', message: 'Reading captions…' });

  if (haveTokens.has(video.id)) {
    if (video.fetched.has(video.selected)) return;
    video.fetched.add(video.selected);
    const wanted = video.selected;
    toPage({ type: 'fetchTrack', videoId: video.id, track });
    later(FETCH_TIMEOUT_MS, () => {
      if (captionStore.get(video.id)?.has(wanted) || video.selected !== wanted) return;
      // Couldn't get that track. Keep what's on screen, else show any track we have,
      // else have the player load the wanted one itself.
      const fallback = video.shown ?? captionStore.get(video.id)?.keys().next().value;
      if (!fallback) return requestLoad(track);
      video.selected = fallback;
      setTrackOptions();
      showSelected();
    });
    return;
  }

  if (waitMs) later(waitMs, () => showSelected());
  else requestLoad(track);
}

function requestLoad(track: CaptionTrackInfo) {
  const video = current;
  if (!video || video.state === 'ready') return;
  video.loadAttempts++;
  toPage({ type: 'loadCaptions', videoId: video.id, track });
  later(LOAD_RETRY_MS, () => {
    if (captionStore.get(video.id)?.size || video.state === 'ready') return;
    // page-hook waits for an ad to finish before loading, so don't count this attempt.
    if (isAdShowing()) video.loadAttempts--;
    if (video.loadAttempts < LOAD_ATTEMPTS) requestLoad(track);
    else fail();
  });
}

function fail() {
  if (!current) return;
  current.state = 'error';
  panel.setStatus({
    kind: 'error',
    message: "Couldn't load this video's captions. Try again, or turn on captions (CC) in the player.",
  });
}

function render() {
  const video = current;
  if (!video?.shown || !settings) return;
  const cues = captionStore.get(video.id)?.get(video.shown);
  if (!cues) return;
  video.sections = buildSections(cues, video.chapters, { hideSoundTags: settings.hideSoundTags });
  video.state = 'ready';
  panel.setTranscript(video.sections, wordCount(video.sections));
}

// --- Page events --------------------------------------------------------------------------

function onNavigate() {
  if (!settings?.enabled) return;
  const videoId = currentVideoId();
  if (!videoId) {
    panel.closeReader();
    return;
  }
  if (current?.id !== videoId) startVideo(videoId);
  else panel.place();
}

function onTime(event: Event) {
  const target = event.target;
  if (!(target instanceof HTMLVideoElement) || !current || current.state !== 'ready') return;
  if (!target.closest('#movie_player') || isAdShowing()) return;
  panel.onTime(target.currentTime * 1000);
}

function applySettings(next: Settings) {
  const previous = settings;
  settings = next;
  if (!next.enabled) {
    panel.remove();
    for (const timer of current?.timers ?? []) clearTimeout(timer);
    current = null;
    return;
  }
  panel.setSettings(next);
  if (!previous?.enabled) onNavigate();
  else if (previous.hideSoundTags !== next.hideSoundTags) render();
}

window.addEventListener('message', (event) => {
  if (event.source !== window || event.data?.source !== PAGE_SOURCE) return;
  const message = event.data as PageMessage;
  if (message.type === 'captions') onCaptions(message);
  else onVideoInfo(message);
});

window.addEventListener('yt-navigate-finish', onNavigate);
document.addEventListener('timeupdate', onTime, true);
document.addEventListener('seeked', onTime, true);

let resizeTimer = 0;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(() => current && panel.place(), 200);
});
// YouTube re-renders parts of the page (and switches layouts) without telling anyone.
setInterval(() => {
  if (current && settings?.enabled && currentVideoId() === current.id) panel.place();
}, 1000);

chrome.runtime.onMessage.addListener((message: PopupMessage, _sender, sendResponse) => {
  if (message.type === 'status') {
    const status: TabStatus = !settings?.enabled
      ? { state: 'off' }
      : !current || currentVideoId() !== current.id
        ? { state: 'idle' }
        : { state: current.state, words: current.state === 'ready' ? wordCount(current.sections) : undefined };
    sendResponse(status);
  } else if (message.type === 'openReader') {
    if (current && settings?.enabled) {
      panel.place();
      panel.openReader();
    }
    sendResponse(null);
  }
});

getSettings().then((loaded) => {
  applySettings(loaded);
  onSettingsChanged((next) => {
    // Our own writes come back here too; only act on what changed.
    if (settings && JSON.stringify(settings) === JSON.stringify(next)) return;
    applySettings(next);
  });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', onNavigate, { once: true });
  else onNavigate();
});
