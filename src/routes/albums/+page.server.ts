import type { PageServerLoad } from './$types';
import { library } from '#lib/server/library.ts';
import { blacklistedArtistIds, excludingBlacklistedAlbums } from '#lib/server/blacklist.ts';
import { newSeed, paginate, readPageNumber, readSeed, shuffled } from '#lib/server/paging.ts';
import type { Album, AlbumSort } from '#lib/types.ts';

const SORTS: AlbumSort[] = [
	'recentlyAdded',
	'alphabetical',
	'byArtist',
	'byYear',
	'mostPlayed',
	'recentlyPlayed',
	'starred',
	'random'
];

const PAGE_SIZE = 60;

export const load: PageServerLoad = async (event) => {
	const requested = event.url.searchParams.get('sort');
	const sort = SORTS.includes(requested as AlbumSort)
		? (requested as AlbumSort)
		: ((event.locals.settings?.defaultAlbumSort as AlbumSort) ?? 'recentlyAdded');

	const page = readPageNumber(event.url.searchParams);
	const seed = sort === 'random' ? (readSeed(event.url.searchParams) ?? newSeed()) : null;
	const reshuffleSeed = newSeed();

	// Subsonic does not provide a count for album lists, so read the selected
	// listing before filtering and slicing it.
	const albums = await library(event, (ctx) => {
		return (async () => {
			const all: Album[] = [];
			const seen = new Set<string>();
			const batchSize = 500;
			const sourceSort = sort === 'random' ? 'alphabetical' : sort;
			for (let offset = 0; ; offset += batchSize) {
				const batch = await ctx.backend.getAlbums(ctx.credential, { sort: sourceSort, limit: batchSize, offset });
				let added = 0;
				for (const album of batch) {
					if (seen.has(album.id)) continue;
					seen.add(album.id);
					all.push(album);
					added++;
				}
				if (batch.length < batchSize || added === 0) break;
			}
			const hide = (sort === 'random' || event.locals.settings?.hideBlacklisted === true) && ctx.backend.setBlacklisted;
			const visible = hide ? excludingBlacklistedAlbums(all, await blacklistedArtistIds(ctx)) : all;
			return seed === null ? visible : visible.sort(shuffled<Album>(seed));
		})();
	});

	return {
		albums: paginate(albums, page, PAGE_SIZE),
		sort,
		sorts: SORTS,
		seed,
		reshuffleSeed
	};
};
