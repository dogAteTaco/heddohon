import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { radioEnabled, stationMetadata } from '#lib/server/radio.ts';

export const GET: RequestHandler = ({ locals, params, url }) => {
	const session = locals.session;
	if (!session) error(401, 'Not signed in');
	if (!radioEnabled(session)) error(404, 'Not found');
	return json(
		{ title: stationMetadata(session, params.id, url.searchParams.get('playback') ?? '') },
		{ headers: { 'cache-control': 'no-store' } }
	);
};
