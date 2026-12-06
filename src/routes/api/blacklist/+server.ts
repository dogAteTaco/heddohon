import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { backendFor, UpstreamError } from '#lib/server/backends/index.ts';
import { forgetDetails } from '#lib/server/details.ts';
import { forgetListings, remembered } from '#lib/server/listings.ts';
import { clearMixes } from '#lib/server/mixes.ts';
import { library, refusedCredential } from '#lib/server/library.ts';

type BlacklistKind = 'song' | 'artist';

export const GET: RequestHandler = async ({ locals, url }) => {
	const session = locals.session;
	if (!session) error(401, 'Not signed in');

	const artistId = url.searchParams.get('artistId');
	if (!artistId || artistId.length >= 256) error(400, 'artistId is required');

	const backend = backendFor(session.account.backend);
	if (!backend.setBlacklisted) error(404, 'This music server does not support blacklists');

	return library({ locals }, async ({ credential, accountId }) => {
		const artists = await remembered({ accountId, credential }, 'artists', () => backend.getArtists(credential));
		const artist = artists.find((item) => item.id === artistId);
		if (!artist) error(404, 'Artist not found');
		return json({ id: artistId, blacklisted: artist.blacklisted === true });
	});
};

export const POST: RequestHandler = async ({ locals, request }) => {
	const session = locals.session;
	if (!session) error(401, 'Not signed in');

	const body = (await request.json().catch(() => null)) as {
		id?: unknown;
		kind?: unknown;
		blacklisted?: unknown;
	} | null;

	if (!body || typeof body.id !== 'string' || body.id.length === 0 || body.id.length >= 256) {
		error(400, 'id is required');
	}
	if (body.kind !== 'song' && body.kind !== 'artist') error(400, 'kind must be song or artist');
	if (typeof body.blacklisted !== 'boolean') error(400, 'blacklisted must be a boolean');

	const backend = backendFor(session.account.backend);
	if (!backend.setBlacklisted) error(404, 'This music server does not support blacklists');

	try {
		await backend.setBlacklisted(session.credential, body.id, body.kind as BlacklistKind, body.blacklisted);
		forgetDetails(session.account.id);
		if (body.kind === 'artist') forgetListings(session.account.id, 'artists');
		await clearMixes(session.account.id);
		return json({ id: body.id, kind: body.kind, blacklisted: body.blacklisted });
	} catch (err) {
		await refusedCredential(locals, err);
		if (err instanceof UpstreamError) error(err.status === 404 ? 404 : 502, err.message);
		throw err;
	}
};
