import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { completeControl, togetherEnabled } from '#lib/server/together.ts';

export const POST: RequestHandler = async ({ locals, request }) => {
	if (!togetherEnabled()) error(404, 'Not found');
	if (!locals.session) error(401, 'Not signed in');
	const body = (await request.json().catch(() => null)) as { id?: unknown; applied?: unknown } | null;
	if (!body || typeof body.id !== 'string' || body.id.length > 64 || typeof body.applied !== 'boolean') {
		error(400, 'Invalid control acknowledgement.');
	}
	if (!completeControl(locals.session, body.id, body.applied)) error(404, 'Control request not found.');
	return json({ ok: true });
};
