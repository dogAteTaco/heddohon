import { json } from '@sveltejs/kit';
import { library } from '#lib/server/library.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async (event) => {
	const album = await library(event, ({ backend, credential }) => backend.getAlbum(credential, event.params.id));
	const covers = [...new Set(album.songs.map((song) => song.coverArt).filter((cover): cover is string => Boolean(cover)))];
	return json({ covers }, { headers: { 'cache-control': 'no-store' } });
};
