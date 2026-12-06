import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { ARTIST_LETTERS, artistLetter } from '#lib/artist-name.ts';
import { artistListing, availableArtistLetters, filterArtists } from '#lib/server/artist-listing.ts';
import { library } from '#lib/server/library.ts';
import { paginate, readPageNumber } from '#lib/server/paging.ts';

export const GET: RequestHandler = async (event) => {
	const artists = await library(event, artistListing);
	const query = (event.url.searchParams.get('q') ?? '').trim();
	const matches = filterArtists(artists, query);
	const letter = event.url.searchParams.get('letter');

	if (letter !== null) {
		if (!ARTIST_LETTERS.some((candidate) => candidate === letter)) error(400, 'Invalid artist letter');
		return json({
			items: matches.filter((artist) => artistLetter(artist.name) === letter),
			letter,
			query
		});
	}

	return json({
		...paginate(matches, readPageNumber(event.url.searchParams)),
		query,
		availableLetters: availableArtistLetters(matches)
	});
};
