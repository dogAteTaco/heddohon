import type { PageServerLoad } from './$types';
import { library } from '#lib/server/library.ts';
import { artistListing, availableArtistLetters, filterArtists } from '#lib/server/artist-listing.ts';
import { paginate, readPageNumber } from '#lib/server/paging.ts';

export const load: PageServerLoad = async (event) => {
	const all = await library(event, async (ctx) => {
		const artists = await artistListing(ctx);
		return event.locals.settings?.hideBlacklisted === true && ctx.backend.setBlacklisted
			? artists.filter((artist) => artist.blacklisted !== true)
			: artists;
	});

	// Filtered before slicing, so a search covers the whole library.
	const query = (event.url.searchParams.get('q') ?? '').trim();
	const matches = filterArtists(all, query);

	return {
		...paginate(matches, readPageNumber(event.url.searchParams)),
		query,
		libraryTotal: all.length,
		availableLetters: availableArtistLetters(matches)
	};
};
