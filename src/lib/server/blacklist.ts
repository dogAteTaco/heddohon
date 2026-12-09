import type { Album, BlacklistOverride, SearchResults, Song } from '#lib/types.ts';
import { UpstreamError } from './backends/http';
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

/** Blacklisted tracks among the given ids, including tracks by blacklisted artists. */
export async function blacklistedSongIds(ctx: LibraryContext, ids: string[]): Promise<Set<string>> {
	if (!ctx.backend.setBlacklisted || ids.length === 0) return new Set();
	const [songs, artists] = await Promise.all([ctx.backend.getSongs(ctx.credential, ids), blacklistedArtistIds(ctx)]);
	return new Set(
		songs
			.filter((song) => song.blacklisted === true || (song.artistId !== null && artists.has(song.artistId)))
			.map((song) => song.id)
	);
}

/** Removes blacklisted songs and songs credited to blacklisted artists. */
export function excludingBlacklistedSongs(
	songs: Song[],
	artists: ReadonlySet<string>,
	override?: BlacklistOverride,
	overrideId?: string
): Song[] {
	return songs.filter(
		(song) =>
			(override === 'track' || song.blacklisted !== true) &&
			(override === 'album' || song.blockedByAlbumBlacklist !== true) &&
			(song.blockedByArtistBlacklist !== true ||
				(override === 'artist' && song.artistId === overrideId)) &&
			(!song.artistId ||
				!artists.has(song.artistId) ||
				(override === 'artist' && song.artistId === overrideId)) &&
			(song.blockedByParentArtistBlacklist !== true || (override === 'artist' && overrideId !== undefined)) &&
			(song.blockedByParentBlacklist !== true ||
				song.blockedByAlbumBlacklist === true ||
				song.blockedByArtistBlacklist === true ||
				song.blockedByParentArtistBlacklist === true)
	);
}

/** Removes blacklisted albums and albums credited to blacklisted artists. */
export function excludingBlacklistedAlbums(albums: Album[], artists: ReadonlySet<string>): Album[] {
	return albums.filter((album) => album.blacklisted !== true && (!album.artistId || !artists.has(album.artistId)));
}

/** Removes blacklist matches from search results, including items credited to blacklisted artists. */
export async function excludingBlacklistedSearchResults(
	ctx: LibraryContext,
	results: SearchResults
): Promise<SearchResults> {
	const artists = await blacklistedArtistIds(ctx);
	return {
		songs: excludingBlacklistedSongs(results.songs, artists),
		albums: excludingBlacklistedAlbums(results.albums, artists),
		artists: results.artists.filter((artist) => artist.blacklisted !== true)
	};
}

/**
 * Reads enough album pages to fill a page after hidden items are removed.
 * The offset is in visible albums, rather than raw upstream results.
 */
export async function albumsWithoutBlacklist(
	ctx: LibraryContext,
	fetchPage: (offset: number, limit: number) => Promise<Album[]>,
	offset: number,
	limit: number
): Promise<Album[]> {
	if (!ctx.backend.setBlacklisted) return fetchPage(offset, limit);
	const artists = await blacklistedArtistIds(ctx);
	const pageSize = 500;
	const visible: Album[] = [];
	const seen = new Set<string>();
	let skipped = 0;

	for (let sourceOffset = 0; visible.length < limit; sourceOffset += pageSize) {
		const page = await fetchPage(sourceOffset, pageSize);
		let added = 0;
		for (const album of page) {
			if (seen.has(album.id)) continue;
			seen.add(album.id);
			added += 1;
			if (album.blacklisted || (album.artistId !== null && artists.has(album.artistId))) continue;
			if (skipped < offset) {
				skipped += 1;
				continue;
			}
			visible.push(album);
			if (visible.length === limit) break;
		}
		if (page.length < pageSize || added === 0) return visible;
	}
	return visible;
}

/** Every blacklisted item in the library; songs arrive in pages from the backend. */
export async function blacklistedItems(ctx: LibraryContext): Promise<SearchResults> {
	if (ctx.backend.getBlacklisted) {
		try {
			return await ctx.backend.getBlacklisted(ctx.credential);
		} catch (err) {
			if (!(err instanceof UpstreamError) || err.kind !== 'not_found') throw err;
		}
	}

	const scope = { accountId: ctx.accountId, credential: ctx.credential };
	const albums = async (): Promise<Album[]> => {
		const blacklisted: Album[] = [];
		const seen = new Set<string>();
		const pageSize = 500;
		for (let offset = 0; ; offset += pageSize) {
			const page = await ctx.backend.getAlbums(ctx.credential, {
				sort: 'alphabetical',
				limit: pageSize,
				offset
			});
			let added = 0;
			for (const album of page) {
				if (seen.has(album.id)) continue;
				seen.add(album.id);
				added += 1;
				if (album.blacklisted) blacklisted.push(album);
			}
			if (page.length < pageSize || added === 0) return blacklisted;
		}
	};
	const songs = async (): Promise<Song[]> => {
		const blacklisted: Song[] = [];
		await ctx.backend.forEachSong(ctx.credential, (page) => {
			blacklisted.push(...page.filter((song) => song.blacklisted));
		});
		return blacklisted;
	};
	const artists = remembered(scope, 'artists', () => ctx.backend.getArtists(ctx.credential)).then((all) =>
		all.filter((artist) => artist.blacklisted)
	);
	const [listedSongs, listedAlbums, listedArtists] = await Promise.all([songs(), albums(), artists]);
	return { songs: listedSongs, albums: listedAlbums, artists: listedArtists };
}

/** Random album candidates, over-fetched to replace blacklisted albums and artists. */
export async function randomAlbums(ctx: LibraryContext, limit: number, offset: number): Promise<Album[]> {
	const candidateLimit = Math.min(500, (offset + limit) * (ctx.backend.setBlacklisted ? 4 : 1));
	const [albums, artists] = await Promise.all([
		ctx.backend.getAlbums(ctx.credential, { sort: 'random', limit: candidateLimit, offset: 0 }),
		blacklistedArtistIds(ctx)
	]);
	return excludingBlacklistedAlbums(albums, artists).slice(offset, offset + limit);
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
