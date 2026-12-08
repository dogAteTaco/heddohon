import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { livePartiesFor, togetherEnabled } from '#lib/server/together.ts';

/** Lists live parties the signed-in account may join. */
export const GET: RequestHandler = async ({ locals }) => {
	if (!locals.session) error(401, 'Not signed in');
	if (!togetherEnabled()) error(404, 'Not found');
	return json({ parties: livePartiesFor(locals.session) });
};
