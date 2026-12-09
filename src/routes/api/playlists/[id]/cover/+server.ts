import { error, json, type RequestHandler } from '@sveltejs/kit';
import { jpegSize, stripJpeg } from '#lib/server/listening.ts';
import { library } from '#lib/server/library.ts';
import {
	MAX_PLAYLIST_COVER_BYTES,
	MAX_PLAYLIST_COVER_SIDE,
	canEditPlaylistCover,
	playlistCoverArt,
	readPlaylistCover,
	removePlaylistCover,
	savePlaylistCover
} from '#lib/server/playlist-covers.ts';

export const GET: RequestHandler = async (event) => {
	const { locals, params, url } = event;
	const session = locals.session;
	if (!session) error(401, 'Not signed in');
	const playlistId = params.id;
	if (!playlistId) error(404, 'Playlist not found');
	await library(event, ({ backend, credential }) => backend.getPlaylist(credential, playlistId));
	const cover = await readPlaylistCover(session.account.backend, playlistId);
	if (!cover || cover.version !== url.searchParams.get('v')) error(404, 'Playlist cover not found');
	const body = new Uint8Array(cover.bytes.byteLength);
	body.set(cover.bytes);
	return new Response(body.buffer, {
		headers: {
			'content-type': 'image/jpeg',
			'content-length': String(cover.bytes.byteLength),
			'cache-control': 'private, max-age=31536000, immutable',
			'etag': `"${cover.version}"`,
			'x-content-type-options': 'nosniff'
		}
	});
};

/** Replaces the shared cover on a playlist owned by this account. */
export const PUT: RequestHandler = async (event) => {
	const { locals, params, request } = event;
	const session = locals.session;
	if (!session) error(401, 'Not signed in');
	const playlistId = params.id;
	if (!playlistId) error(404, 'Playlist not found');
	if (Number(request.headers.get('content-length') ?? 0) > MAX_PLAYLIST_COVER_BYTES) {
		error(413, 'The picture is too large');
	}
	const bytes = new Uint8Array(await request.arrayBuffer().catch(() => new ArrayBuffer(0)));
	if (bytes.length > MAX_PLAYLIST_COVER_BYTES) error(413, 'The picture is too large');
	const picture = stripJpeg(bytes);
	const size = picture && jpegSize(picture);
	if (!picture || !size) error(400, 'The picture must be a JPEG');
	if (size.width !== size.height || size.width > MAX_PLAYLIST_COVER_SIDE) {
		error(400, `The picture must be square and at most ${MAX_PLAYLIST_COVER_SIDE} pixels a side`);
	}

	const version = await library(event, async ({ backend, credential }) => {
		const playlist = await backend.getPlaylist(credential, playlistId);
		if (!canEditPlaylistCover(playlist, credential)) error(403, 'Only your own playlists can have a custom cover');
		return savePlaylistCover(session.account.backend, playlistId, picture);
	});
	return json({ coverArt: playlistCoverArt(playlistId, version), version });
};

/** Removes the shared cover, revealing the music-server artwork. */
export const DELETE: RequestHandler = async (event) => {
	const { params } = event;
	const playlistId = params.id;
	if (!playlistId) error(404, 'Playlist not found');
	await library(event, async ({ backend, credential }) => {
		const playlist = await backend.getPlaylist(credential, playlistId);
		if (!canEditPlaylistCover(playlist, credential)) error(403, 'Only your own playlists can have a custom cover');
		await removePlaylistCover(credential.kind, playlistId);
	});
	return json({ removed: true });
};
