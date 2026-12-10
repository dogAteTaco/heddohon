/**
 * Lyrics fetching and the state behind the lyrics view. Results are memoised
 * per track: the view is opened and closed more often than the track changes.
 */
import type { Lyrics, Song } from '#lib/types.ts';
import { untrack } from 'svelte';

const cache = new Map<string, Lyrics | null>();
const MAX_CACHE_ENTRIES = 80;
const requests = new Map<string, symbol>();

async function fetchLyrics(songId: string, refresh = false): Promise<Lyrics | null> {
	if (refresh) cache.delete(songId);
	else {
		const cached = cache.get(songId);
		if (cached !== undefined) return cached;
	}

	const request = Symbol();
	requests.set(songId, request);
	try {
		const response = await fetch(`/api/lyrics/${encodeURIComponent(songId)}${refresh ? '?refresh=1' : ''}`, {
			headers: { accept: 'application/json' },
			cache: 'no-store'
		});
		if (!response.ok) throw new Error(`Could not load lyrics (${response.status})`);

		const payload = (await response.json()) as { lyrics: Lyrics | null };
		if (requests.get(songId) === request) {
			if (cache.size >= MAX_CACHE_ENTRIES) {
				const oldest = cache.keys().next().value;
				if (oldest !== undefined) cache.delete(oldest);
			}
			cache.set(songId, payload.lyrics);
		}
		return payload.lyrics;
	} finally {
		if (requests.get(songId) === request) requests.delete(songId);
	}
}

class LyricsWindow {
	open = $state(false);
	loading = $state(false);
	error = $state<string | null>(null);
	lyrics = $state<Lyrics | null>(null);
	/** The track the loaded lyric belongs to, so a track change refetches. */
	songId = $state<string | null>(null);
	/**
	 * False while the reader scrolls the lyrics. Following the playhead would
	 * drag the view back every few seconds.
	 */
	following = $state(true);
	#requestId = 0;

	toggle(song: Song | null) {
		if (this.open) this.close();
		else this.show(song);
	}

	show(song: Song | null) {
		this.open = true;
		this.following = true;
		void this.load(song);
	}

	close() {
		this.open = false;
	}

	async load(song: Song | null, refresh = false) {
		if (!song) {
			this.#requestId += 1;
			this.lyrics = null;
			this.songId = null;
			this.loading = false;
			return;
		}
		if (!refresh && this.songId === song.id && (this.lyrics !== null || untrack(() => this.loading))) return;

		const requestId = ++this.#requestId;
		this.following = true;
		if (this.songId !== song.id) this.lyrics = null;
		this.songId = song.id;
		this.loading = true;
		this.error = null;
		try {
			const result = await fetchLyrics(song.id, refresh);
			if (this.#requestId === requestId) this.lyrics = result;
		} catch (err) {
			if (this.#requestId === requestId) {
				this.error = err instanceof Error ? err.message : 'Could not load lyrics';
			}
		} finally {
			if (this.#requestId === requestId) this.loading = false;
		}
	}
}

export const lyricsWindow = new LyricsWindow();

/**
 * The index of the line to highlight now, or -1: the last line already
 * reached, the lines being in ascending time order.
 */
export function activeLineIndex(lyrics: Lyrics | null, positionSeconds: number): number {
	if (!lyrics?.synced) return -1;
	const positionMs = positionSeconds * 1000;
	let active = -1;
	for (let i = 0; i < lyrics.lines.length; i += 1) {
		const time = lyrics.lines[i].timeMs;
		if (time === null || time > positionMs) break;
		active = i;
	}
	return active;
}
