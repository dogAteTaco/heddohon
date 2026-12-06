import { randomBytes } from 'node:crypto';
import type { Playlist } from '#lib/types.ts';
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

/** Replaces music-server artwork with an account-owned cover, when present. */
export async function withPlaylistCovers<T extends Playlist>(accountId: string, playlists: T[]): Promise<T[]> {
	const rows = await (await store()).all<{ playlist_id: string; version: string }>(
		'SELECT playlist_id, version FROM playlist_covers WHERE account_id = ?',
		accountId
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

export async function readPlaylistCover(accountId: string, playlistId: string): Promise<StoredPlaylistCover | null> {
	const row = await (await store()).get<PlaylistCoverRow>(
		'SELECT cover_data, version FROM playlist_covers WHERE account_id = ? AND playlist_id = ?',
		accountId,
		playlistId
	);
	return row ? { bytes: Buffer.from(row.cover_data, 'base64'), version: row.version } : null;
}

export async function savePlaylistCover(accountId: string, playlistId: string, bytes: Uint8Array): Promise<string> {
	const version = randomBytes(12).toString('hex');
	await (await store()).run(
		`INSERT INTO playlist_covers (account_id, playlist_id, cover_data, version, updated_at)
		 VALUES (?, ?, ?, ?, ?)
		 ON CONFLICT (account_id, playlist_id) DO UPDATE SET
		   cover_data = excluded.cover_data, version = excluded.version, updated_at = excluded.updated_at`,
		accountId,
		playlistId,
		Buffer.from(bytes).toString('base64'),
		version,
		now()
	);
	return version;
}

export async function removePlaylistCover(accountId: string, playlistId: string): Promise<void> {
	await (await store()).run('DELETE FROM playlist_covers WHERE account_id = ? AND playlist_id = ?', accountId, playlistId);
}
