import type { PageServerLoad } from './$types';
import { libraryContext, librarySettled } from '#lib/server/library.ts';
import { withPlaylistCovers } from '#lib/server/playlist-covers.ts';
import { blacklistedArtistIds, excludingBlacklistedAlbums } from '#lib/server/blacklist.ts';

/** Playlists on the shelf under the list: the ones most recently changed. */
const PLAYLISTS_SHOWN = 12;

/**
 * The Library tab on a phone: the ways into the collection, and two shelves
 * under them. Each shelf loads on its own, as on the home page.
 */
export const load: PageServerLoad = async ({ locals }) => {
	const { backend, credential, accountId } = libraryContext(locals);
	const hideBlacklisted = locals.settings?.hideBlacklisted === true && backend.setBlacklisted !== undefined;
	const [shelves, blacklistedArtists] = await Promise.all([
		librarySettled({
			recentlyAdded: backend.getAlbums(credential, { sort: 'recentlyAdded', limit: 12, offset: 0 }),
			playlists: backend.getPlaylists(credential)
		}),
		hideBlacklisted ? blacklistedArtistIds({ backend, credential, accountId }) : Promise.resolve(new Set<string>())
	]);

	const playlists = await withPlaylistCovers(
		credential.kind,
		(shelves.playlists ?? [])
		.toSorted((a, b) => (b.changedAt ?? -Infinity) - (a.changedAt ?? -Infinity))
		.slice(0, PLAYLISTS_SHOWN)
	);

	const recentlyAdded = shelves.recentlyAdded ?? [];
	return {
		recentlyAdded: hideBlacklisted ? excludingBlacklistedAlbums(recentlyAdded, blacklistedArtists) : recentlyAdded,
		playlists
	};
};
