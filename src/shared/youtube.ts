// Where things are on YouTube's pages. Shared by page-hook.ts and the content script.

/** Video ID on a watch page (/watch?v=ID); null elsewhere. */
export function currentVideoId(): string | null {
  return location.pathname === '/watch' ? new URLSearchParams(location.search).get('v') : null;
}

export const currentPlayer = (): HTMLElement | null => document.getElementById('movie_player');

export const watchUrl = (videoId: string) => `https://www.youtube.com/watch?v=${videoId}`;
