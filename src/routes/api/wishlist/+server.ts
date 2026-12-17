import { error, json } from '@sveltejs/kit';
import { addWishlistItem, countWishlist, moveWishlistItem, removeWishlistItem, WISHLIST_TYPES, type WishlistType } from '#lib/server/wishlist.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals }) => {
	if (!locals.session) error(401, 'Not signed in');
	return json({ count: await countWishlist() }, { headers: { 'cache-control': 'no-store' } });
};

export const POST: RequestHandler = async ({ locals, request }) => {
	if (!locals.session) error(401, 'Not signed in');
	const body: unknown = await request.json().catch(() => null);
	if (!body || typeof body !== 'object' || Array.isArray(body)) error(400, 'Invalid item');
	const values = body as Record<string, unknown>;
	if (typeof values.name !== 'string' || !values.name.trim() || values.name.trim().length > 200) {
		error(400, 'Name is required and must be at most 200 characters');
	}
	const type = values.type ?? 'unassigned';
	if (typeof type !== 'string' || !WISHLIST_TYPES.includes(type as WishlistType)) error(400, 'Invalid type');
	if (values.artist !== undefined && (typeof values.artist !== 'string' || values.artist.length > 200)) {
		error(400, 'Artist must be at most 200 characters');
	}
	if (typeof values.artist === 'string' && values.artist.trim() && type !== 'album' && type !== 'track') {
		error(400, 'Artist can only be set for albums and tracks');
	}
	if (values.comment !== undefined && (typeof values.comment !== 'string' || values.comment.length > 2000)) {
		error(400, 'Comment must be at most 2000 characters');
	}
	if (values.url !== undefined && (typeof values.url !== 'string' || values.url.length > 2048)) {
		error(400, 'Invalid URL');
	}
	const url = typeof values.url === 'string' ? values.url.trim() : '';
	if (url) {
		let parsed: URL;
		try {
			parsed = new URL(url);
		} catch {
			error(400, 'Enter a valid HTTP or HTTPS URL');
		}
		if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') error(400, 'Enter a valid HTTP or HTTPS URL');
	}
	const added = await addWishlistItem({
		name: values.name.trim(),
		type: type as WishlistType,
		comment: typeof values.comment === 'string' ? values.comment.trim() : '',
		url,
		added_by: locals.session.account.username,
		artist: typeof values.artist === 'string' ? values.artist.trim() || null : null
	});
	if (!added) error(409, 'An item with this name, type and artist is already on the wishlist');
	return json({ added: true }, { status: 201 });
};

export const PATCH: RequestHandler = async ({ locals, request }) => {
	if (!locals.session) error(401, 'Not signed in');
	const body: unknown = await request.json().catch(() => null);
	if (!body || typeof body !== 'object' || !('id' in body) || typeof body.id !== 'string' || !body.id ||
		!('direction' in body) || (body.direction !== 'up' && body.direction !== 'down')) {
		error(400, 'Item ID and direction are required');
	}
	if (!(await moveWishlistItem(body.id, body.direction))) error(409, 'Item cannot be moved in that direction');
	return json({ moved: true });
};

export const DELETE: RequestHandler = async ({ locals, request }) => {
	if (!locals.session) error(401, 'Not signed in');
	const body: unknown = await request.json().catch(() => null);
	if (!body || typeof body !== 'object' || !('id' in body) || typeof body.id !== 'string' || !body.id) {
		error(400, 'Item ID is required');
	}
	if (!(await removeWishlistItem(body.id))) error(404, 'Item not found');
	return json({ removed: true });
};
