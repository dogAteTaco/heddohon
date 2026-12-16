import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { livePartiesFor, livePartiesWithHandlesFor, togetherEnabled } from '#lib/server/together.ts';

/** Lists live parties the signed-in account may join. */
export const GET: RequestHandler = async ({ locals, url }) => {
	if (!locals.session) error(401, 'Not signed in');
	if (!togetherEnabled()) error(404, 'Not found');
	return json({ parties: url.searchParams.get('profiles') === '1'
		? await livePartiesWithHandlesFor(locals.session)
		: livePartiesFor(locals.session) });
};
