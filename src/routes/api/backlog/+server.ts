import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { backendFor, UpstreamError } from '#lib/server/backends/index.ts';
import { forgetDetails } from '#lib/server/details.ts';
import { forgetListings } from '#lib/server/listings.ts';
import { refusedCredential } from '#lib/server/library.ts';

export const POST: RequestHandler = async ({ locals, request }) => {
	const session = locals.session;
	if (!session) error(401, 'Not signed in');

	const body = (await request.json().catch(() => null)) as {
		id?: unknown;
		kind?: unknown;
		backlogged?: unknown;
	} | null;
	if (!body || typeof body.id !== 'string' || body.id.length === 0 || body.id.length >= 256) {
		error(400, 'id is required');
	}
	if (body.kind !== 'song' && body.kind !== 'album' && body.kind !== 'artist') {
		error(400, 'kind must be song, album or artist');
	}
	if (typeof body.backlogged !== 'boolean') error(400, 'backlogged must be a boolean');
	const backend = backendFor(session.account.backend);
	if (!backend.setBacklogged) error(404, 'This music server does not support backlog');
	try {
		await backend.setBacklogged(session.credential, body.id, body.kind, body.backlogged);
		forgetListings(session.account.id, 'backlog');
		forgetListings(session.account.id, 'starred');
		forgetListings(session.account.id, 'blacklisted');
		if (body.kind === 'artist') forgetListings(session.account.id, 'artists');
		forgetDetails(session.account.id);
		return json({ id: body.id, kind: body.kind, backlogged: body.backlogged });
	} catch (err) {
		await refusedCredential(locals, err);
		if (err instanceof UpstreamError) error(err.status === 404 ? 404 : 502, err.message);
		throw err;
	}
};
