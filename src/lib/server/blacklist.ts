import type { Song } from '#lib/types.ts';
import type { LibraryContext } from './library';
import { remembered } from './listings';

/** Blacklisted artists in the account's remembered artist listing. */
export async function blacklistedArtistIds(ctx: LibraryContext): Promise<Set<string>> {
	if (!ctx.backend.setBlacklisted) return new Set();
	const artists = await remembered({ accountId: ctx.accountId, credential: ctx.credential }, 'artists', () =>
		ctx.backend.getArtists(ctx.credential)
	);
	return new Set(artists.filter((artist) => artist.blacklisted).map((artist) => artist.id));
}

/** Removes blacklisted songs and songs credited to blacklisted artists. */
export function excludingBlacklistedSongs(songs: Song[], artists: ReadonlySet<string>): Song[] {
	return songs.filter((song) => song.blacklisted !== true && (!song.artistId || !artists.has(song.artistId)));
}

/** Random candidates, over-fetched on servers with blacklist support to replace excluded items. */
export async function randomSongs(ctx: LibraryContext, limit: number): Promise<Song[]> {
	const candidateLimit = ctx.backend.setBlacklisted ? Math.min(500, limit * 4) : limit;
	const [songs, artists] = await Promise.all([
		ctx.backend.getRandomSongs(ctx.credential, candidateLimit),
		blacklistedArtistIds(ctx)
	]);
	return excludingBlacklistedSongs(songs, artists).slice(0, limit);
}
