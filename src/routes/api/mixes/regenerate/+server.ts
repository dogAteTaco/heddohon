import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { library } from '#lib/server/library.ts';
import { forgetDetails } from '#lib/server/details.ts';
import { forgetListings } from '#lib/server/listings.ts';
import { clearMixes, dailyMixes } from '#lib/server/mixes.ts';

/** Throws away today's daily mixes and makes them again from the music server as it is now. */
export const POST: RequestHandler = async ({ locals }) => {
	if (!locals.session) error(401, 'Not signed in');

	return library({ locals }, async (ctx) => {
		await clearMixes(ctx.accountId);
		forgetDetails(ctx.accountId);
		forgetListings(ctx.accountId, 'starred');
		forgetListings(ctx.accountId, 'artists');
		const mixes = await dailyMixes(ctx);
		return json({ mixes: mixes.length });
	});
};
