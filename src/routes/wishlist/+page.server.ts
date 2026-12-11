import { error } from '@sveltejs/kit';
import { listWishlist } from '#lib/server/wishlist.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	if (!locals.session) error(401, 'Not signed in');
	return { items: await listWishlist() };
};
