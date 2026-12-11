// The transcript panel shown beside (or under) the YouTube player, and its full-screen
// reading view. All caption text goes in through textContent, never innerHTML.
import { formatTime, type Section } from '../engine/transcript';
import type { Settings } from '../shared/settings';

export interface TrackOption {
  key: string;
  label: string;
}

export interface PanelHandlers {
  selectTrack(key: string): void;
  updateSettings(patch: Partial<Settings>): void;
  retry(): void;
  seek(ms: number): void;
  /** Text for copy/download. */
  exportText(): string;
}

type Status = { kind: 'loading' | 'empty' | 'error'; message: string };

const ICONS = {
  chevron: '<path d="m6 9 6 6 6-6"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  up: '<path d="m6 15 6-6 6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  follow: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.5"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/>',
  download: '<path d="M12 4v11m-5-5 5 5 5-5M5 20h14"/>',
  expand: '<path d="M14 4h6v6M10 20H4v-6M20 4l-6.5 6.5M4 20l6.5-6.5"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7"/>',
};

function icon(name: keyof typeof ICONS): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function iconButton(name: keyof typeof ICONS, label: string, className = ''): HTMLButtonElement {
  const button = el('button', `ytcr-icon-button ${className}`.trim());
  button.type = 'button';
  button.innerHTML = icon(name);
  button.title = label;
  button.setAttribute('aria-label', label);
  return button;
}

/** Last index whose value is <= target, or -1. */
function findLast(sorted: number[], target: number): number {
  let lo = 0;
  let hi = sorted.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] <= target) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

const MATCH_HIGHLIGHT = 'ytcr-match';
const CURRENT_HIGHLIGHT = 'ytcr-match-current';
const hasHighlights = typeof CSS !== 'undefined' && 'highlights' in CSS;

export class TranscriptPanel {
  readonly root = el('section', 'ytcr-panel');
  private settings: Settings | null = null;

  private readonly meta = el('span', 'ytcr-meta');
  private readonly title = el('span', 'ytcr-title');
  private readonly collapseButton = el('button', 'ytcr-collapse');
  private readonly readerButton = iconButton('expand', 'Open reading view');
  private readonly closeButton = iconButton('close', 'Close reading view', 'ytcr-close');
  private readonly content = el('div', 'ytcr-content');
  private readonly searchInput = el('input', 'ytcr-search-input');
  private readonly searchCount = el('span', 'ytcr-search-count');
  private readonly prevButton = iconButton('up', 'Previous match (Shift+Enter)');
  private readonly nextButton = iconButton('down', 'Next match (Enter)');
  private readonly trackSelect = el('select', 'ytcr-track');
  private readonly timesButton = iconButton('clock', 'Show timestamps', 'ytcr-toggle');
  private readonly followButton = iconButton('follow', 'Follow along as the video plays', 'ytcr-toggle');
  private readonly copyButton = iconButton('copy', 'Copy transcript');
  private readonly downloadButton = iconButton('download', 'Download transcript (.txt)');
  private readonly body = el('div', 'ytcr-body');
  private readonly resumeButton = el('button', 'ytcr-resume', 'Back to current line');

  private cueEls: HTMLElement[] = [];
  private cueStarts: number[] = [];
  private textEls: HTMLElement[] = [];
  private currentCue = -1;
  /** The viewer scrolled the transcript themselves, so follow-along waits until they ask. */
  private followPaused = false;
  private lastTimeMs = 0;

  private matches: Range[] = [];
  private matchIndex = -1;
  private searchTimer = 0;

  private reader: { backdrop: HTMLElement; placeholder: Comment } | null = null;
  private hasTranscript = false;

  constructor(private readonly handlers: PanelHandlers) {
    this.build();
  }

  // --- Building -----------------------------------------------------------------------

  private build() {
    const header = el('header', 'ytcr-header');
    this.collapseButton.type = 'button';
    this.collapseButton.innerHTML = `${icon('chevron')}<span>Transcript</span>`;
    this.collapseButton.addEventListener('click', () => {
      if (this.reader) return;
      this.handlers.updateSettings({ collapsed: !this.settings?.collapsed });
    });
    this.readerButton.addEventListener('click', () => this.openReader());
    this.closeButton.addEventListener('click', () => this.closeReader());
    const actions = el('div', 'ytcr-header-actions');
    actions.append(this.readerButton, this.closeButton);
    const heading = el('div', 'ytcr-heading');
    heading.append(this.title, this.meta);
    header.append(this.collapseButton, heading, actions);

    // Search
    const search = el('div', 'ytcr-search');
    const searchIcon = el('span', 'ytcr-search-icon');
    searchIcon.innerHTML = icon('search');
    this.searchInput.type = 'search';
    this.searchInput.placeholder = 'Search transcript';
    this.searchInput.setAttribute('aria-label', 'Search transcript');
    this.searchInput.spellcheck = false;
    this.searchInput.addEventListener('input', () => {
      clearTimeout(this.searchTimer);
      this.searchTimer = window.setTimeout(() => this.runSearch(), 120);
    });
    // Keep YouTube's keyboard shortcuts (k, j, f, m…) from firing while typing.
    for (const type of ['keydown', 'keyup', 'keypress'] as const) {
      this.searchInput.addEventListener(type, (event) => event.stopPropagation());
    }
    this.searchInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        this.stepMatch(event.shiftKey ? -1 : 1);
      } else if (event.key === 'Escape') {
        if (this.searchInput.value) {
          event.preventDefault();
          this.searchInput.value = '';
          this.runSearch();
        } else if (this.reader) this.closeReader();
      }
    });
    this.prevButton.addEventListener('click', () => this.stepMatch(-1));
    this.nextButton.addEventListener('click', () => this.stepMatch(1));
    search.append(searchIcon, this.searchInput, this.searchCount, this.prevButton, this.nextButton);

    // Tools
    const tools = el('div', 'ytcr-tools');
    this.trackSelect.setAttribute('aria-label', 'Caption track');
    this.trackSelect.addEventListener('change', () => this.handlers.selectTrack(this.trackSelect.value));
    this.trackSelect.addEventListener('keydown', (event) => event.stopPropagation());
    this.timesButton.addEventListener('click', () =>
      this.handlers.updateSettings({ timestamps: !this.settings?.timestamps }),
    );
    this.followButton.addEventListener('click', () => {
      const follow = !this.settings?.follow;
      this.handlers.updateSettings({ follow });
      if (follow) this.resumeFollow();
    });
    this.copyButton.addEventListener('click', () => this.copy());
    this.downloadButton.addEventListener('click', () => this.download());
    const spacer = el('span', 'ytcr-spacer');
    tools.append(this.trackSelect, spacer, this.timesButton, this.followButton, this.copyButton, this.downloadButton);

    // Transcript
    this.body.tabIndex = -1;
    this.body.addEventListener('click', (event) => this.onBodyClick(event));
    for (const type of ['wheel', 'touchmove'] as const) {
      this.body.addEventListener(type, () => this.onUserScroll(), { passive: true });
    }
    this.body.addEventListener('mousedown', (event) => {
      // Dragging the scrollbar.
      if (event.target === this.body && event.offsetX > this.body.clientWidth) this.onUserScroll();
    });
    this.body.addEventListener('keydown', (event) => {
      if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) {
        event.stopPropagation();
        this.onUserScroll();
      }
    });
    this.resumeButton.type = 'button';
    this.resumeButton.hidden = true;
    this.resumeButton.addEventListener('click', () => this.resumeFollow());

    this.content.append(search, tools, this.body, this.resumeButton);
    this.root.append(header, this.content);
    this.setStatus({ kind: 'loading', message: 'Reading captions…' });
  }

  // --- Placement ---------------------------------------------------------------------

  /**
   * Puts the panel at the top of the right-hand column, or under the video's title when
   * the window is narrow enough that YouTube shows one column.
   */
  place() {
    if (this.reader) return;
    const flexy = document.querySelector('ytd-watch-flexy');
    if (!flexy) return;
    const secondary = flexy.querySelector<HTMLElement>('#secondary');
    const secondaryInner = flexy.querySelector<HTMLElement>('#secondary-inner') ?? secondary;
    const twoColumns = !!secondary && secondary.offsetWidth > 0 && !!secondaryInner;

    if (twoColumns) {
      if (this.root.parentElement !== secondaryInner) secondaryInner!.prepend(this.root);
      const player = document.getElementById('player-container-outer') ?? document.getElementById('movie_player');
      const height = player?.getBoundingClientRect().height ?? 0;
      this.root.style.setProperty('--ytcr-max-height', `${Math.round(Math.max(420, height))}px`);
    } else {
      const below = flexy.querySelector<HTMLElement>('#below');
      if (!below) return;
      const metadata = below.querySelector('ytd-watch-metadata');
      if (this.root.parentElement !== below) {
        if (metadata?.parentElement === below) metadata.after(this.root);
        else below.prepend(this.root);
      }
      this.root.style.removeProperty('--ytcr-max-height');
    }
  }

  remove() {
    this.closeReader();
    this.root.remove();
  }

  // --- State from the controller -----------------------------------------------------------

  setSettings(settings: Settings) {
    const previous = this.settings;
    this.settings = settings;
    this.root.dataset.size = settings.textSize;
    this.root.classList.toggle('ytcr-collapsed', settings.collapsed);
    this.root.classList.toggle('ytcr-no-times', !settings.timestamps);
    this.collapseButton.setAttribute('aria-expanded', String(!settings.collapsed));
    this.setPressed(this.timesButton, settings.timestamps);
    this.setPressed(this.followButton, settings.follow);
    if (!settings.follow) this.resumeButton.hidden = true;
    if (previous?.follow === false && settings.follow) this.resumeFollow();
    const reflowed =
      previous && (previous.timestamps !== settings.timestamps || previous.textSize !== settings.textSize);
    if ((previous?.collapsed && !settings.collapsed) || reflowed) {
      requestAnimationFrame(() => this.scrollToCurrent(false));
    }
  }

  /** The video's title, shown in the reading view. */
  setTitle(title: string) {
    this.title.textContent = title;
  }

  setTracks(options: TrackOption[], selected: string | null) {
    this.trackSelect.replaceChildren(
      ...options.map(({ key, label }) => {
        const option = el('option', '', label);
        option.value = key;
        return option;
      }),
    );
    if (selected) this.trackSelect.value = selected;
    this.trackSelect.hidden = options.length === 0;
    this.trackSelect.disabled = options.length < 2;
  }

  setStatus(status: Status) {
    this.hasTranscript = false;
    this.resetTranscriptState();
    this.meta.textContent = '';
    this.root.classList.remove('ytcr-ready');
    const box = el('div', `ytcr-status ytcr-status-${status.kind}`);
    if (status.kind === 'loading') box.append(el('span', 'ytcr-spinner'));
    box.append(el('p', '', status.message));
    if (status.kind === 'error') {
      const retry = el('button', 'ytcr-button', 'Try again');
      retry.type = 'button';
      retry.addEventListener('click', () => this.handlers.retry());
      box.append(retry);
    }
    this.body.replaceChildren(box);
  }

  setTranscript(sections: Section[], words: number) {
    const keepScroll = this.hasTranscript ? this.body.scrollTop : 0;
    this.resetTranscriptState();
    this.hasTranscript = true;
    this.root.classList.add('ytcr-ready');
    const minutes = Math.max(1, Math.round(words / 238));
    this.meta.textContent = `${words.toLocaleString()} words · ${minutes} min read`;

    const long = (sections.at(-1)?.paragraphs.at(-1)?.startMs ?? 0) >= 3600_000;
    const doc = el('div', 'ytcr-transcript');
    for (const section of sections) {
      // Its own box, so the next chapter's sticky heading pushes this one off the top.
      const box = el('div', 'ytcr-section');
      doc.append(box);
      if (section.title) {
        const heading = el('h3', 'ytcr-chapter');
        const button = el('button', 'ytcr-seek');
        button.type = 'button';
        button.dataset.ms = String(section.startMs);
        button.append(el('span', 'ytcr-chapter-time', formatTime(section.startMs, long)), el('span', '', section.title));
        heading.append(button);
        box.append(heading);
      }
      for (const paragraph of section.paragraphs) {
        const para = el('div', 'ytcr-para');
        const time = el('button', 'ytcr-time ytcr-seek', formatTime(paragraph.startMs, long));
        time.type = 'button';
        time.dataset.ms = String(paragraph.startMs);
        time.title = 'Jump to this point';
        const text = el('p', 'ytcr-text');
        paragraph.cues.forEach((cue, i) => {
          if (i) text.append(' ');
          const span = el('span', 'ytcr-cue', cue.text);
          span.dataset.ms = String(cue.startMs);
          text.append(span);
          this.cueEls.push(span);
          this.cueStarts.push(cue.startMs);
        });
        para.append(time, text);
        box.append(para);
        this.textEls.push(text);
      }
    }
    if (!this.cueEls.length) {
      this.setStatus({ kind: 'empty', message: 'These captions are empty.' });
      return;
    }
    this.body.replaceChildren(doc);
    this.body.scrollTop = keepScroll;
    this.onTime(this.lastTimeMs, true);
    if (this.searchInput.value.trim()) this.runSearch(false);
  }

  private resetTranscriptState() {
    this.cueEls = [];
    this.cueStarts = [];
    this.textEls = [];
    this.currentCue = -1;
    this.clearSearch();
  }

  // --- Playback -------------------------------------------------------------------------

  onTime(ms: number, force = false) {
    this.lastTimeMs = ms;
    const index = findLast(this.cueStarts, ms + 150);
    if (index === this.currentCue && !force) return;
    const previous = this.cueEls[this.currentCue];
    previous?.classList.remove('ytcr-now');
    previous?.closest('.ytcr-para')?.classList.remove('ytcr-now');
    this.currentCue = index;
    const cue = this.cueEls[index];
    if (!cue) return;
    cue.classList.add('ytcr-now');
    cue.closest('.ytcr-para')?.classList.add('ytcr-now');
    this.scrollToCurrent(true);
  }

  private get following(): boolean {
    return !!this.settings?.follow && !this.followPaused && !this.matches.length && this.isVisible();
  }

  private isVisible(): boolean {
    return !!this.reader || (!this.settings?.collapsed && this.root.isConnected && this.body.clientHeight > 0);
  }

  /** Brings the current line into view if it has drifted out of the comfortable middle. */
  private scrollToCurrent(onlyIfNeeded: boolean) {
    const cue = this.cueEls[this.currentCue];
    if (!cue || !this.following) return;
    const bodyRect = this.body.getBoundingClientRect();
    const rect = cue.getBoundingClientRect();
    const top = rect.top - bodyRect.top;
    const height = this.body.clientHeight;
    if (onlyIfNeeded && top > height * 0.12 && rect.bottom - bodyRect.top < height * 0.7) return;
    let target = this.body.scrollTop + top - height * 0.3;
    // Show the paragraph from its start, just below any sticky chapter heading, when the line still fits.
    const para = cue.closest<HTMLElement>('.ytcr-para');
    if (para) {
      const heading = para.parentElement?.querySelector<HTMLElement>('.ytcr-chapter')?.offsetHeight ?? 0;
      const paraTop = this.body.scrollTop + para.getBoundingClientRect().top - bodyRect.top - heading;
      if (paraTop < target && rect.bottom - bodyRect.top - (paraTop - this.body.scrollTop) < height * 0.85) {
        target = paraTop;
      }
    }
    this.body.scrollTo({ top: target, behavior: 'smooth' });
  }

  private onUserScroll() {
    if (!this.settings?.follow || this.followPaused || !this.hasTranscript) return;
    this.followPaused = true;
    this.resumeButton.hidden = false;
  }

  private resumeFollow() {
    this.followPaused = false;
    this.resumeButton.hidden = true;
    this.scrollToCurrent(false);
  }

  private onBodyClick(event: MouseEvent) {
    const target = (event.target as HTMLElement).closest<HTMLElement>('.ytcr-seek, .ytcr-cue');
    if (!target?.dataset.ms) return;
    // Selecting text to copy shouldn't jump the video.
    if (!target.matches('button') && !(window.getSelection()?.isCollapsed ?? true)) return;
    this.handlers.seek(Number(target.dataset.ms));
    if (this.settings?.follow) {
      this.followPaused = false;
      this.resumeButton.hidden = true;
    }
  }

  // --- Search ------------------------------------------------------------------------------

  private runSearch(scroll = true) {
    this.clearSearch();
    const query = this.searchInput.value.trim().toLowerCase();
    if (!query) return;

    for (const textEl of this.textEls) {
      const nodes: Text[] = [];
      const walker = document.createTreeWalker(textEl, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) nodes.push(walker.currentNode as Text);
      const starts: number[] = [];
      let joined = '';
      for (const node of nodes) {
        starts.push(joined.length);
        joined += node.data;
      }
      const haystack = joined.toLowerCase();
      for (let at = haystack.indexOf(query); at !== -1; at = haystack.indexOf(query, at + query.length)) {
        const end = at + query.length;
        const startNode = findLast(starts, at);
        const endNode = findLast(starts, end - 1);
        const range = document.createRange();
        range.setStart(nodes[startNode], at - starts[startNode]);
        range.setEnd(nodes[endNode], end - starts[endNode]);
        this.matches.push(range);
      }
    }

    if (!this.matches.length) {
      this.searchCount.textContent = 'No matches';
      this.root.classList.add('ytcr-searching');
      return;
    }
    if (hasHighlights) CSS.highlights.set(MATCH_HIGHLIGHT, new Highlight(...this.matches));
    // Start from the first match at or after the current line, which is usually what's wanted.
    const nowMs = this.cueStarts[this.currentCue] ?? 0;
    const first = this.matches.findIndex((range) => {
      const cue = (range.startContainer.parentElement as HTMLElement | null)?.closest<HTMLElement>('.ytcr-cue');
      return Number(cue?.dataset.ms ?? 0) >= nowMs;
    });
    this.root.classList.add('ytcr-searching');
    this.showMatch(first === -1 ? 0 : first, scroll);
  }

  private clearSearch() {
    this.matches = [];
    this.matchIndex = -1;
    this.searchCount.textContent = '';
    this.root.classList.remove('ytcr-searching');
    if (hasHighlights) {
      CSS.highlights.delete(MATCH_HIGHLIGHT);
      CSS.highlights.delete(CURRENT_HIGHLIGHT);
    }
  }

  private stepMatch(step: number) {
    if (!this.matches.length) return;
    this.showMatch((this.matchIndex + step + this.matches.length) % this.matches.length, true);
  }

  private showMatch(index: number, scroll: boolean) {
    this.matchIndex = index;
    const range = this.matches[index];
    this.searchCount.textContent = `${index + 1} of ${this.matches.length}`;
    if (hasHighlights) CSS.highlights.set(CURRENT_HIGHLIGHT, new Highlight(range));
    if (!scroll) return;
    const bodyRect = this.body.getBoundingClientRect();
    const top = range.getBoundingClientRect().top - bodyRect.top;
    this.body.scrollTo({ top: this.body.scrollTop + top - this.body.clientHeight / 3, behavior: 'smooth' });
  }

  // --- Reading view ----------------------------------------------------------------------

  openReader() {
    if (this.reader || !this.root.isConnected) return;
    const placeholder = document.createComment('ytcr-panel');
    this.root.before(placeholder);
    const backdrop = el('div', 'ytcr-backdrop');
    backdrop.addEventListener('click', () => this.closeReader());
    document.body.append(backdrop, this.root);
    this.reader = { backdrop, placeholder };
    this.root.classList.add('ytcr-reader');
    document.documentElement.classList.add('ytcr-reader-open');
    document.addEventListener('keydown', this.onReaderKey, true);
    this.body.focus({ preventScroll: true });
    this.followPaused = false;
    this.resumeButton.hidden = true;
    requestAnimationFrame(() => this.scrollToCurrent(false));
  }

  closeReader() {
    if (!this.reader) return;
    const { backdrop, placeholder } = this.reader;
    this.reader = null;
    document.removeEventListener('keydown', this.onReaderKey, true);
    document.documentElement.classList.remove('ytcr-reader-open');
    this.root.classList.remove('ytcr-reader');
    backdrop.remove();
    if (placeholder.isConnected) placeholder.replaceWith(this.root);
    else {
      placeholder.remove();
      this.place();
    }
    requestAnimationFrame(() => this.scrollToCurrent(false));
  }

  private onReaderKey = (event: KeyboardEvent) => {
    const inSearch = event.target === this.searchInput;
    if (event.key === 'Escape') {
      // The search box clears itself first.
      if (inSearch && this.searchInput.value) return;
      event.preventDefault();
      event.stopPropagation();
      this.closeReader();
    } else if ((event.key === 'f' && (event.ctrlKey || event.metaKey)) || (event.key === '/' && !inSearch)) {
      // Ctrl/Cmd+F or "/" searches the transcript while reading.
      event.preventDefault();
      event.stopPropagation();
      this.searchInput.focus();
      this.searchInput.select();
    }
  };

  // --- Copy and download --------------------------------------------------------------------

  private async copy() {
    try {
      await navigator.clipboard.writeText(this.handlers.exportText());
      this.flash(this.copyButton, 'copy', 'Copied');
    } catch {
      this.copyButton.title = "Couldn't copy";
    }
  }

  private download() {
    const text = this.handlers.exportText();
    const firstLine = text.split('\n', 1)[0] || 'transcript';
    const name = firstLine.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '').trim().slice(0, 100) || 'transcript';
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
    const link = el('a');
    link.href = url;
    link.download = `${name} (transcript).txt`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    this.flash(this.downloadButton, 'download', 'Downloaded');
  }

  private flash(button: HTMLButtonElement, name: keyof typeof ICONS, label: string) {
    const original = button.title;
    button.innerHTML = icon('check');
    button.title = label;
    button.classList.add('ytcr-done');
    setTimeout(() => {
      button.innerHTML = icon(name);
      button.title = original;
      button.classList.remove('ytcr-done');
    }, 1500);
  }

  private setPressed(button: HTMLButtonElement, pressed: boolean) {
    button.setAttribute('aria-pressed', String(pressed));
  }

  get transcriptReady(): boolean {
    return this.hasTranscript;
  }
}
