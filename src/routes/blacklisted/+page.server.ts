import { error } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { blacklistedItems } from '#lib/server/blacklist.ts';
import { library, libraryContext } from '#lib/server/library.ts';
import { listingHeld, remembered } from '#lib/server/listings.ts';
import { paginate, readPageNumber } from '#lib/server/paging.ts';
import type { Album, Artist, SearchResults, Song } from '#lib/types.ts';

const TABS = ['songs', 'albums', 'artists'] as const;
type Tab = (typeof TABS)[number];
type SongSort = 'alphabetical' | 'byArtist' | 'byAlbum' | 'mostPlayed' | 'recentlyAdded';
type AlbumSort = 'alphabetical' | 'byArtist' | 'byYear' | 'recentlyAdded';
type ArtistSort = 'alphabetical' | 'mostAlbums';
type BlacklistSort = SongSort | AlbumSort | ArtistSort;
type Compare<T> = (a: T, b: T) => number;

const SORTS: Record<Tab, readonly BlacklistSort[]> = {
	songs: ['alphabetical', 'byArtist', 'byAlbum', 'mostPlayed', 'recentlyAdded'],
	albums: ['alphabetical', 'byArtist', 'byYear', 'recentlyAdded'],
	artists: ['alphabetical', 'mostAlbums']
};

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

function byText(a: string | null, b: string | null): number {
	if (a === b) return 0;
	if (a === null) return 1;
	if (b === null) return -1;
	return collator.compare(a, b);
}

function byNumberDescending(a: number | null, b: number | null): number {
	return (b ?? -Infinity) - (a ?? -Infinity);
}

function ordered<T>(items: readonly T[], order: Compare<T>, name: (item: T) => string): T[] {
	return [...items].sort((a, b) => order(a, b) || collator.compare(name(a), name(b)));
}

const SONG_ORDER: Record<SongSort, Compare<Song>> = {
	alphabetical: (a, b) => byText(a.title, b.title),
	byArtist: (a, b) =>
		byText(a.albumArtist ?? a.artist, b.albumArtist ?? b.artist) ||
		byText(a.album, b.album) ||
		(a.disc ?? 0) - (b.disc ?? 0) ||
		(a.track ?? 0) - (b.track ?? 0),
	byAlbum: (a, b) =>
		byText(a.album, b.album) || (a.disc ?? 0) - (b.disc ?? 0) || (a.track ?? 0) - (b.track ?? 0),
	mostPlayed: (a, b) => byNumberDescending(a.playCount, b.playCount),
	recentlyAdded: (a, b) => byNumberDescending(a.createdAt, b.createdAt)
};

const ALBUM_ORDER: Record<AlbumSort, Compare<Album>> = {
	alphabetical: (a, b) => byText(a.name, b.name),
	byArtist: (a, b) => byText(a.artist, b.artist) || byNumberDescending(a.year, b.year),
	byYear: (a, b) => byNumberDescending(a.year, b.year),
	recentlyAdded: (a, b) => byNumberDescending(a.createdAt, b.createdAt)
};

const ARTIST_ORDER: Record<ArtistSort, Compare<Artist>> = {
	alphabetical: (a, b) => byText(a.name, b.name),
	mostAlbums: (a, b) => byNumberDescending(a.albumCount, b.albumCount)
};

function viewOf(items: SearchResults, params: URLSearchParams) {
	const fallback: Tab =
		items.songs.length > 0 ? 'songs' : items.albums.length > 0 ? 'albums' : 'artists';
	const requestedTab = params.get('tab');
	const tab: Tab = TABS.includes(requestedTab as Tab) ? (requestedTab as Tab) : fallback;
	const sorts = SORTS[tab];
	const sort = sorts.find((option) => option === params.get('sort')) ?? sorts[0];
	const page = readPageNumber(params);

	return {
		tab,
		tabs: TABS,
		sort,
		sorts,
		counts: {
			songs: items.songs.length,
			albums: items.albums.length,
			artists: items.artists.length
		},
		songs:
			tab === 'songs'
				? paginate(ordered(items.songs, SONG_ORDER[sort as SongSort], (song) => song.title), page)
				: null,
		albums:
			tab === 'albums'
				? paginate(ordered(items.albums, ALBUM_ORDER[sort as AlbumSort], (album) => album.name), page)
				: null,
		artists:
			tab === 'artists'
				? paginate(ordered(items.artists, ARTIST_ORDER[sort as ArtistSort], (artist) => artist.name), page)
				: null
	};
}

export type BlacklistedView = ReturnType<typeof viewOf>;

export const load: PageServerLoad = async (event) => {
	const context = libraryContext(event.locals);
	if (!context.backend.setBlacklisted) error(404, 'This music server does not support blacklists');

	const scope = { accountId: context.accountId, credential: context.credential };
	const held = listingHeld(scope, 'blacklisted');
	const params = new URLSearchParams(event.url.searchParams);
	const view = library(event, ({ backend, credential }) =>
		remembered(scope, 'blacklisted', () =>
			blacklistedItems({ accountId: context.accountId, credential, backend })
		).then((items) => viewOf(items, params))
	);

	return { view: held ? await view : view };
};
