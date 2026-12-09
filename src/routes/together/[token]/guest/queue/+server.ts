import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { backendFor } from '#lib/server/backends/index.ts';
import { blacklistedArtistIds, excludingBlacklistedSongs } from '#lib/server/blacklist.ts';
import { admitGuest, enqueueGuest, guestsEnabled } from '#lib/server/together.ts';
import { asHost, guestKey, hostSession, refuseGuest } from '#lib/server/together-guests.ts';

/**
 * A guest adds a track to the host's queue, while the host lets the party add.
 * The track is looked up as the host's account reads it: a guest adds from
 * the host's library, and everyone's audio comes through the host's account.
 */
export const POST: RequestHandler = async (event) => {
	if (!guestsEnabled()) error(404, 'Not found');
	const body = (await event.request.json().catch(() => null)) as {
		songId?: unknown;
		overrideKind?: unknown;
	} | null;
	const songId = body?.songId;
	if (typeof songId !== 'string' || songId.length === 0 || songId.length > 255) error(400, 'songId is required');
	const key = guestKey(event.cookies);
	const party = admitGuest(event.params.token, key);
	if (party === 'limited') error(429, 'One track every 2 seconds.');
	if (typeof party === 'string') refuseGuest(party);
	const host = await hostSession(party);
	const backend = backendFor(host.account.backend);
	const [song] = await asHost(host, () => backend.getSongs(host.credential, [songId]));
	if (!song) error(404, "Not in the host's library");
	const context = { backend, credential: host.credential, accountId: host.account.id };
	const [artists, album] = await Promise.all([
		asHost(host, () => blacklistedArtistIds(context)),
		backend.setBlacklisted && song.albumId
			? asHost(host, () => backend.getAlbum(host.credential, song.albumId!))
			: null
	]);
	const checkedSong = {
		...song,
		blockedByAlbumBlacklist: album?.blacklisted === true,
		blockedByArtistBlacklist: song.artistId !== null && artists.has(song.artistId),
		blockedByParentBlacklist:
			album?.blacklisted === true || (song.artistId !== null && artists.has(song.artistId))
	};
	const override = body?.overrideKind === 'track' ? 'track' : undefined;
	if (excludingBlacklistedSongs([checkedSong], artists, override).length === 0) {
		error(409, 'Blacklisted tracks require an explicit override to add to the party queue');
	}
	const added = enqueueGuest(event.params.token, key, checkedSong);
	if (typeof added === 'string') refuseGuest(added);
	return json(added);
};

/** Only the host controls queue removal and ordering. */
export const DELETE: RequestHandler = async () => {
	if (!guestsEnabled()) error(404, 'Not found');
	error(403, 'Only the host can remove tracks from the queue.');
};
