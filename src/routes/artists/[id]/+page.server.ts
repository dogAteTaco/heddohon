import type { PageServerLoad } from './$types';
import { library, libraryContext } from '#lib/server/library.ts';
import { log, reason } from '#lib/server/log.ts';
import { appearsOn, artistDetail } from '#lib/server/details.ts';
import { remembered } from '#lib/server/listings.ts';
import { externalLinks, similarArtists } from '#lib/server/suggestions.ts';
import { excludingBlacklistedAlbums, excludingBlacklistedSongs } from '#lib/server/blacklist.ts';

/**
 * How many cards the "You might like" shelf asks the music server for. The
 * grid wraps them to its width: four across beside an open player panel, seven
 * with it closed, at 1440px.
 */
const SUGGESTION_COUNT = 8;

export const load: PageServerLoad = async (event) => {
	const ctx = libraryContext(event.locals);
	const [detail, [artists, starred]] = await Promise.all([
		library(event, () => artistDetail(ctx, event.params.id)),
		library(event, () =>
			Promise.all([
				remembered({ accountId: ctx.accountId, credential: ctx.credential }, 'artists', () => ctx.backend.getArtists(ctx.credential)),
				remembered({ accountId: ctx.accountId, credential: ctx.credential }, 'starred', () => ctx.backend.getStarred(ctx.credential))
			])
		)
	]);
	const hideBlacklisted = event.locals.settings?.hideBlacklisted === true && ctx.backend.setBlacklisted !== undefined;
	const blacklistedArtists = new Set(
		hideBlacklisted ? artists.filter((item) => item.blacklisted).map((item) => item.id) : []
	);
	const listedArtist = artists.find((item) => item.id === detail.id);
	const starredArtist = starred.artists.find((item) => item.id === detail.id);
	const artist = {
		...detail,
		albums: hideBlacklisted ? excludingBlacklistedAlbums(detail.albums, blacklistedArtists) : detail.albums,
		topSongs: hideBlacklisted ? excludingBlacklistedSongs(detail.topSongs, blacklistedArtists) : detail.topSongs,
		starred: starredArtist !== undefined,
		starredAt: starredArtist?.starredAt ?? null,
		blacklisted: listedArtist?.blacklisted ?? detail.blacklisted
	};

	return {
		artist,
		// Streamed, and the rejection swallowed, as in the album page's loader.
		similar: similarArtists(ctx, artist.id, SUGGESTION_COUNT)
			.then((all) => hideBlacklisted ? all.filter((item) => item.blacklisted !== true) : all)
			.catch((err) => {
				log.warn('similar-artists-failed', { artist: artist.id, detail: reason(err) });
				return [];
			}),
		// A search on Subsonic (`subsonic.ts`), so streamed as well.
		appearsOn: appearsOn(ctx, artist)
			.then((all) => hideBlacklisted ? excludingBlacklistedAlbums(all, blacklistedArtists) : all)
			.catch((err) => {
				log.warn('appears-on-failed', { artist: artist.id, detail: reason(err) });
				return [];
			}),
		// Streamed, as on the album page.
		links: externalLinks(ctx, 'artist', artist.id).catch((err) => {
			log.warn('external-links-failed', { artist: artist.id, detail: reason(err) });
			return [];
		})
	};
};
