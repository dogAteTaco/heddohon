import { error } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { library, libraryContext } from '#lib/server/library.ts';
import { listingHeld, remembered } from '#lib/server/listings.ts';
import { paginate, readPageNumber } from '#lib/server/paging.ts';

export const load: PageServerLoad = async (event) => {
	const context = libraryContext(event.locals);
	if (!context.backend.getBacklog) error(404, 'This music server does not support backlog');
	const scope = { accountId: context.accountId, credential: context.credential };
	const held = listingHeld(scope, 'backlog');
	const params = new URLSearchParams(event.url.searchParams);
	const view = library(event, ({ backend, credential }) => {
		if (!backend.getBacklog) error(404, 'This music server does not support backlog');
		return remembered(scope, 'backlog', () => backend.getBacklog!(credential));
	}).then((items) => {
		const requested = params.get('tab');
		const tab = requested === 'songs' || requested === 'albums' || requested === 'artists'
			? requested
			: items.songs.length ? 'songs' : items.albums.length ? 'albums' : 'artists';
		const page = readPageNumber(params);
		const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
		return {
			tab,
			counts: { songs: items.songs.length, albums: items.albums.length, artists: items.artists.length },
			songs: tab === 'songs' ? paginate([...items.songs].sort((a, b) => collator.compare(a.title, b.title)), page) : null,
			albums: tab === 'albums' ? paginate([...items.albums].sort((a, b) => collator.compare(a.name, b.name)), page) : null,
			artists: tab === 'artists' ? paginate([...items.artists].sort((a, b) => collator.compare(a.name, b.name)), page) : null
		};
	});
	return { view: held ? await view : view };
};
