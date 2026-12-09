import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { sessionByHandle } from '#lib/server/auth.ts';
import { backendFor, UpstreamError } from '#lib/server/backends/index.ts';
import { mapLimited } from '#lib/server/backends/http.ts';
import type { BlacklistOverride, Song } from '#lib/types.ts';
import { blacklistedArtistIds, excludingBlacklistedSongs } from '#lib/server/blacklist.ts';
import { admit, enqueue, enqueueMany, togetherEnabled, type AddRefusal } from '#lib/server/together.ts';

const MAX_BATCH_TRACKS = 50;

function refuse(refusal: AddRefusal): never {
	if (refusal === 'unknown') error(404, 'This listening session has ended.');
	if (refusal === 'not_member') error(403, 'Join this listening session to add to its queue.');
	if (refusal === 'closed') error(403, 'The host lets everyone listen, and nothing more.');
	if (refusal === 'limited') error(429, 'One track every 2 seconds.');
	if (refusal === 'member_full') error(429, 'You have 50 tracks waiting in the queue. Add more once some have played.');
	error(429, 'The queue holds 500 added tracks. Add more once some have played.');
}

/**
 * A member adds a track to the host's queue.
 *
 * The id is looked up with the host's credential: members and guests browse
 * the same library, and the host's browser plays the addition as the host's
 * account reads it.
 */
export const POST: RequestHandler = async (event) => {
	if (!togetherEnabled()) error(404, 'Not found');
	const session = event.locals.session;
	if (!session) error(401, 'Not signed in');
	const body = (await event.request.json().catch(() => null)) as {
		songId?: unknown;
		songIds?: unknown;
		overrideKind?: unknown;
		targetId?: unknown;
	} | null;
	const batch = body?.songIds !== undefined;
	const targetId = typeof body?.targetId === 'string' && body.targetId.length > 0 ? body.targetId : undefined;
	const requestedIds = batch ? body?.songIds : [body?.songId];
	if (!Array.isArray(requestedIds) || requestedIds.length === 0 || requestedIds.length > MAX_BATCH_TRACKS) {
		error(400, `Provide between 1 and ${MAX_BATCH_TRACKS} song ids.`);
	}
	if (requestedIds.some((id) => typeof id !== 'string' || id.length === 0 || id.length > 255)) {
		error(400, 'Every song id must be a non-empty string of at most 255 characters.');
	}
	const songIds = requestedIds as string[];

	const party = admit(event.params.token, session);
	if (typeof party === 'string') refuse(party);

	const host = await sessionByHandle(party.accountId, party.session);
	if (!host) error(404, 'This listening session has ended.');
	const backend = backendFor(host.account.backend);
	const context = { backend, credential: host.credential, accountId: host.account.id };
	let songs: Song[];
	try {
		const [found, blacklistedArtists] = await Promise.all([
			backend.getSongs(host.credential, songIds),
			blacklistedArtistIds(context)
		]);
		const byId = new Map(found.map((song) => [song.id, song]));
		songs = songIds.map((id) => byId.get(id)).filter((song): song is Song => song !== undefined);
		let albums = new Map<string, Awaited<ReturnType<typeof backend.getAlbum>>>();
		if (backend.setBlacklisted) {
			const albumIds = [...new Set(songs.map((song) => song.albumId).filter((id): id is string => id !== null))];
			const details = await mapLimited(
				albumIds,
				(id) => backend.getAlbum(host.credential, id),
				undefined,
				event.request.signal
			);
			albums = new Map(details.map((album) => [album.id, album]));
			const blacklistedAlbumIds = new Set(details.filter((album) => album.blacklisted).map((album) => album.id));
			songs = songs.map((song) => ({
				...song,
				blockedByAlbumBlacklist: song.albumId !== null && blacklistedAlbumIds.has(song.albumId),
				blockedByArtistBlacklist: song.artistId !== null && blacklistedArtists.has(song.artistId),
				blockedByParentBlacklist:
					(song.albumId !== null && blacklistedAlbumIds.has(song.albumId)) ||
					(song.artistId !== null && blacklistedArtists.has(song.artistId))
			}));
		}
		let override: BlacklistOverride | undefined;
		if (body?.overrideKind === 'track') {
			override = 'track';
		} else if (
			batch &&
			body?.overrideKind === 'album' &&
			targetId !== undefined &&
			songs.every((song) => song.albumId === targetId)
		) {
			const album = albums.get(targetId);
			if (album && songs.every((song) => album.songs.some((albumSong) => albumSong.id === song.id))) {
				override = 'album';
				songs = songs.map((song) => ({
					...song,
					blockedByAlbumBlacklist: album.blacklisted === true,
					blockedByParentBlacklist: album.blacklisted === true
				}));
			}
		} else if (
			batch &&
			body?.overrideKind === 'artist' &&
			targetId !== undefined &&
			songs.every((song) => song.artistId === targetId)
		) {
			override = 'artist';
			songs = songs.map((song) => ({
				...song,
				blockedByParentArtistBlacklist: blacklistedArtists.has(targetId),
				blockedByParentBlacklist:
					song.blockedByParentBlacklist === true || blacklistedArtists.has(targetId)
			}));
		}
		if (
			excludingBlacklistedSongs(songs, blacklistedArtists, override, targetId).length !== songs.length
		) {
			error(409, 'Blacklisted tracks require an explicit override to add to the party queue');
		}
	} catch (err) {
		if (err instanceof UpstreamError && err.kind !== 'not_found') error(502, 'The music server did not answer.');
		if (!(err instanceof UpstreamError)) throw err;
		songs = [];
	}
	if (songs.length !== songIds.length) {
		error(404, batch ? "One or more tracks are not in the host's library" : "Not in the host's library");
	}

	const added = batch
		? enqueueMany(event.params.token, session, songs)
		: enqueue(event.params.token, session, songs[0]);
	if (typeof added === 'string') refuse(added);
	return json(added);
};

/** Only the host controls queue removal and ordering. */
export const DELETE: RequestHandler = async ({ locals }) => {
	if (!togetherEnabled()) error(404, 'Not found');
	if (!locals.session) error(401, 'Not signed in');
	error(403, 'Only the host can remove tracks from the queue.');
};
