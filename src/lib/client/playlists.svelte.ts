/**
 * Playlist mutations, and the state behind the "add to playlist" picker.
 *
 * The picker is one dialog mounted in the root layout, not one per track row:
 * a library page renders hundreds of rows, each of which would fetch the
 * playlist list.
 */
import type { Playlist, Song } from '#lib/types.ts';
import type { SmartRules } from '#lib/smartrules.ts';

interface AddRequest {
	songIds: string[];
	/** What the user thinks they are adding, for the dialog's heading. */
	label: string;
	returnFocus: HTMLElement | null;
}

async function send(url: string, method: string, body?: unknown): Promise<unknown> {
	const response = await fetch(url, {
		method,
		headers: body === undefined ? {} : { 'content-type': 'application/json' },
		body: body === undefined ? undefined : JSON.stringify(body)
	});
	if (!response.ok) {
		const payload = (await response.json().catch(() => null)) as { message?: string } | null;
		throw new Error(payload?.message ?? `Request failed (${response.status})`);
	}
	return response.json().catch(() => ({}));
}

async function fetchPlaylists(): Promise<Playlist[]> {
	const payload = (await send('/api/playlists', 'GET')) as { playlists?: Playlist[] };
	// The picker adds to a playlist, which the music server allows to its owner
	// alone, and not to one it fills itself (a smart playlist).
	return (payload.playlists ?? []).filter((playlist) => playlist.tracksEditable);
}

export async function createPlaylist(name: string, songIds: string[] = []): Promise<string> {
	const payload = (await send('/api/playlists', 'POST', { name, songIds })) as { id: string };
	return payload.id;
}

export async function createSmartPlaylist(name: string, rules: SmartRules): Promise<string> {
	const payload = (await send('/api/playlists/smart', 'POST', { name, rules })) as { id: string };
	return payload.id;
}

export async function setPlaylistRules(id: string, rules: SmartRules): Promise<void> {
	await send(`/api/playlists/${encodeURIComponent(id)}/rules`, 'PUT', { rules });
}

export async function setPlaylistPublic(id: string, isPublic: boolean): Promise<void> {
	await send(`/api/playlists/${encodeURIComponent(id)}`, 'PATCH', { public: isPublic });
}

export async function renamePlaylist(id: string, name: string): Promise<void> {
	await send(`/api/playlists/${encodeURIComponent(id)}`, 'PATCH', { name });
}

export async function deletePlaylist(id: string): Promise<void> {
	await send(`/api/playlists/${encodeURIComponent(id)}`, 'DELETE');
}

/** Uploads the resized JPEG cover and returns its versioned image URL marker. */
export async function setPlaylistCover(id: string, cover: Blob): Promise<string> {
	const response = await fetch(`/api/playlists/${encodeURIComponent(id)}/cover`, {
		method: 'PUT',
		headers: { 'content-type': 'image/jpeg' },
		body: cover
	});
	const payload = (await response.json().catch(() => null)) as { coverArt?: string; message?: string } | null;
	if (!response.ok || !payload?.coverArt) {
		throw new Error(payload?.message ?? `Request failed (${response.status})`);
	}
	return payload.coverArt;
}

export async function clearPlaylistCover(id: string): Promise<void> {
	await send(`/api/playlists/${encodeURIComponent(id)}/cover`, 'DELETE');
}

async function addTracks(id: string, songIds: string[]): Promise<void> {
	await send(`/api/playlists/${encodeURIComponent(id)}/tracks`, 'POST', { songIds });
}

/** Adds tracks directly to a known editable playlist. */
export async function addTracksToPlaylist(id: string, songIds: string[]): Promise<void> {
	if (songIds.length === 0) return;
	await addTracks(id, [...new Set(songIds)]);
}

/** Removes by position; see the API route for why not by song id. */
export async function removeTracks(id: string, indices: number[]): Promise<void> {
	await send(`/api/playlists/${encodeURIComponent(id)}/tracks`, 'DELETE', { indices });
}

/**
 * Moves one entry. `songId` and `count` are what the page shows, so a playlist
 * changed in another player since is refused, not overwritten.
 */
export async function moveTrack(
	id: string,
	move: { from: number; to: number; songId: string; count: number }
): Promise<void> {
	await send(`/api/playlists/${encodeURIComponent(id)}/tracks`, 'PATCH', move);
}

class PlaylistPicker {
	request = $state<AddRequest | null>(null);
	playlists = $state<Playlist[]>([]);
	loading = $state(false);
	busy = $state(false);
	error = $state<string | null>(null);
	/** Set briefly after a successful add, for the confirmation line. */
	done = $state<string | null>(null);

	/**
	 * Whether the dialog is showing. `request` is kept until the closing fade
	 * has finished: cleared on close, it emptied the dialog on the first frame
	 * of its fade-out.
	 */
	visible = $state(false);
	#clearTimer: ReturnType<typeof setTimeout> | undefined;
	#focusTarget: (() => HTMLElement | null) | null = null;

	/** Sets the default focus target while a page is mounted. */
	setFocusTarget(target: () => HTMLElement | null): () => void {
		this.#focusTarget = target;
		return () => {
			if (this.#focusTarget === target) this.#focusTarget = null;
		};
	}

	open(songIds: string[], label: string, returnFocus?: HTMLElement | null) {
		if (songIds.length === 0) return;
		clearTimeout(this.#clearTimer);
		this.request = { songIds, label, returnFocus: returnFocus === undefined ? this.#focusTarget?.() ?? null : returnFocus };
		this.error = null;
		this.done = null;
		this.visible = true;
		void this.refresh();
	}

	close() {
		if (!this.visible) return;
		this.visible = false;
		// The fade in app.css is 150ms.
		this.#clearTimer = setTimeout(() => {
			this.request = null;
			this.done = null;
			this.error = null;
		}, 200);
	}

	async refresh() {
		this.loading = true;
		try {
			this.playlists = await fetchPlaylists();
		} catch (err) {
			this.error = err instanceof Error ? err.message : 'Could not load your playlists';
		} finally {
			this.loading = false;
		}
	}

	async addTo(playlist: Playlist) {
		if (!this.request || this.busy) return;
		this.busy = true;
		this.error = null;
		try {
			await addTracks(playlist.id, this.request.songIds);
			this.done = playlist.name;
		} catch (err) {
			this.error = err instanceof Error ? err.message : 'Could not add to that playlist';
		} finally {
			this.busy = false;
		}
	}

	async createWith(name: string) {
		if (!this.request || this.busy) return;
		this.busy = true;
		this.error = null;
		try {
			await createPlaylist(name, this.request.songIds);
			this.done = name;
			await this.refresh();
		} catch (err) {
			this.error = err instanceof Error ? err.message : 'Could not create that playlist';
		} finally {
			this.busy = false;
		}
	}
}

export const playlistPicker = new PlaylistPicker();

/** Convenience for the common call site: a row, an album, the queue. */
export function addSongsToPlaylist(songs: Song[], label: string, returnFocus?: HTMLElement | null) {
	playlistPicker.open(
		songs.map((song) => song.id),
		label,
		returnFocus
	);
}
