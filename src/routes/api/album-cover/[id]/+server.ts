import { error, json } from '@sveltejs/kit';
import { library } from '#lib/server/library.ts';
import { coverScope, invalidateCover } from '#lib/server/covercache.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async (event) => {
	const album = await library(event, ({ backend, credential }) => backend.getAlbum(credential, event.params.id));
	const covers = [...new Set([...album.songs.map((song) => song.coverArt), album.coverArt].filter((cover): cover is string => Boolean(cover)))];
	const session = event.locals.session;
	if (!session) error(401, 'Not signed in');
	const scope = coverScope(session.account);
	for (const cover of covers) await invalidateCover(scope, cover);
	return json({ covers }, { headers: { 'cache-control': 'no-store' } });
};
