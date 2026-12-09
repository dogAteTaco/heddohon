import { randomBytes } from 'node:crypto';
import type { Playlist } from '#lib/types.ts';
import type { StoredCredential } from './backends/types';
import { now, store } from './db';

export const MAX_PLAYLIST_COVER_BYTES = 1024 * 1024;
export const MAX_PLAYLIST_COVER_SIDE = 1024;

interface PlaylistCoverRow {
	cover_data: string;
	version: string;
}

export interface StoredPlaylistCover {
	bytes: Buffer;
	version: string;
}

export function playlistCoverArt(id: string, version: string): string {
	return `hh-playlist-cover:${encodeURIComponent(id)}:${version}`;
}

/** Only the owner may change a shared cover. */
export function canEditPlaylistCover(playlist: Playlist, credential: StoredCredential): boolean {
	if (!playlist.editable) return false;
	return credential.kind !== 'subsonic' || Boolean(playlist.owner && playlist.owner.toLowerCase() === credential.username.toLowerCase());
}

/** Replaces music-server artwork with the shared cover, when present. */
export async function withPlaylistCovers<T extends Playlist>(backend: string, playlists: T[]): Promise<T[]> {
	const rows = await (await store()).all<{ playlist_id: string; version: string }>(
		'SELECT playlist_id, version FROM shared_playlist_covers WHERE backend = ?',
		backend
	);
	const versions = new Map(rows.map((row) => [row.playlist_id, row.version]));
	return playlists.map((playlist) => {
		const version = versions.get(playlist.id);
		return (version
			? {
					...playlist,
					coverArtFallback: playlist.coverArt,
					coverArt: playlistCoverArt(playlist.id, version)
				}
			: playlist) as T;
	});
}

export async function readPlaylistCover(backend: string, playlistId: string): Promise<StoredPlaylistCover | null> {
	const row = await (await store()).get<PlaylistCoverRow>(
		'SELECT cover_data, version FROM shared_playlist_covers WHERE backend = ? AND playlist_id = ?',
		backend,
		playlistId
	);
	return row ? { bytes: Buffer.from(row.cover_data, 'base64'), version: row.version } : null;
}

export async function savePlaylistCover(backend: string, playlistId: string, bytes: Uint8Array): Promise<string> {
	const version = randomBytes(12).toString('hex');
	await (await store()).run(
		`INSERT INTO shared_playlist_covers (backend, playlist_id, cover_data, version, updated_at)
		 VALUES (?, ?, ?, ?, ?)
		 ON CONFLICT (backend, playlist_id) DO UPDATE SET
		   cover_data = excluded.cover_data, version = excluded.version, updated_at = excluded.updated_at`,
		backend,
		playlistId,
		Buffer.from(bytes).toString('base64'),
		version,
		now()
	);
	return version;
}

export async function removePlaylistCover(backend: string, playlistId: string): Promise<void> {
	await (await store()).run('DELETE FROM shared_playlist_covers WHERE backend = ? AND playlist_id = ?', backend, playlistId);
}
