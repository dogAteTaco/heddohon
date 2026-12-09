import { error } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { library } from '#lib/server/library.ts';
import { remembered } from '#lib/server/listings.ts';
import { albumsWithoutBlacklist } from '#lib/server/blacklist.ts';

const PAGE_SIZE = 60;

export const load: PageServerLoad = async (event) => {
	const id = event.params.id;
	if (id.length === 0 || id.length > 200) error(404, 'That genre does not exist.');
	const page = Math.max(1, Number(event.url.searchParams.get('page')) || 1);

	// The list is read alongside for the name and the counts: on Jellyfin the id
	// in the path is an item id. It is the listing the genres page holds for 30
	// seconds, so a page turn asks the music server only for the albums.
	const [genres, albums] = await library(event, async (ctx) => {
		const { backend, credential, accountId } = ctx;
		const albumOffset = (page - 1) * PAGE_SIZE;
		const fetchPage = (offset: number, limit: number) =>
			backend.getGenreAlbums(credential, id, limit, offset);
		return Promise.all([
			remembered({ accountId, credential }, 'genres', () => backend.getGenres(credential)),
			event.locals.settings?.hideBlacklisted === true && backend.setBlacklisted
				? albumsWithoutBlacklist(ctx, fetchPage, albumOffset, PAGE_SIZE + 1)
				: fetchPage(albumOffset, PAGE_SIZE + 1)
		]);
	});
	const genre = genres.find((candidate) => candidate.id === id);
	if (!genre) error(404, 'That genre does not exist.');

	return { genre, albums: albums.slice(0, PAGE_SIZE), hasMore: albums.length > PAGE_SIZE, page };
};
