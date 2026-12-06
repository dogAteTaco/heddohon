import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { sessionByHandle } from '#lib/server/auth.ts';
import { backendFor, UpstreamError } from '#lib/server/backends/index.ts';
import type { Song } from '#lib/types.ts';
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
	const body = (await event.request.json().catch(() => null)) as { songId?: unknown; songIds?: unknown } | null;
	const batch = body?.songIds !== undefined;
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
	let songs: Song[];
	try {
		const found = await backendFor(host.account.backend).getSongs(host.credential, songIds);
		const byId = new Map(found.map((song) => [song.id, song]));
		songs = songIds.map((id) => byId.get(id)).filter((song): song is Song => song !== undefined);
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
