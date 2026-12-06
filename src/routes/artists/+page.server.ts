import type { PageServerLoad } from './$types';
import { library } from '#lib/server/library.ts';
import { remembered } from '#lib/server/listings.ts';
import { paginate, readPageNumber } from '#lib/server/paging.ts';

export const load: PageServerLoad = async (event) => {
	// The whole list comes back from upstream on every call, and this page loads
	// again on every page turn and filter keystroke. `remembered` serves those
	// from one fetch; see `listings.ts`.
	const all = await library(event, async ({ backend, credential, accountId }) => {
		const scope = { accountId, credential };
		const [artists, starred] = await Promise.all([
			remembered(scope, 'artists', () => backend.getArtists(credential)),
			remembered(scope, 'starred', () => backend.getStarred(credential))
		]);
		const starredArtists = new Map(starred.artists.map((artist) => [artist.id, artist]));
		return artists.map((artist) => {
			const favourite = starredArtists.get(artist.id);
			return {
				...artist,
				starred: favourite !== undefined,
				starredAt: favourite?.starredAt ?? null
			};
		});
	});

	// Filtered before slicing, so a search covers the whole library.
	const query = (event.url.searchParams.get('q') ?? '').trim();
	const matches = query
		? all.filter((artist) => artist.name.toLowerCase().includes(query.toLowerCase()))
		: all;

	return {
		...paginate(matches, readPageNumber(event.url.searchParams)),
		query,
		libraryTotal: all.length
	};
};
