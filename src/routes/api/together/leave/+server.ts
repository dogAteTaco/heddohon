import { redirect, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { forgetActiveParty } from '#lib/server/together-guests.ts';
import { togetherEnabled } from '#lib/server/together.ts';

/** Leaves this member's party view without ending the host's session. */
export const POST: RequestHandler = async (event) => {
	if (!togetherEnabled()) error(404, 'Not found');
	if (!event.locals.session) error(401, 'Not signed in');
	forgetActiveParty(event);
	redirect(303, '/');
};
