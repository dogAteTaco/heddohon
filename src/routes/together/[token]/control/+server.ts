import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { control, QUEUE_SHOWN, togetherEnabled, type PartyControl } from '#lib/server/together.ts';
import { guestKey } from '#lib/server/together-guests.ts';

export const POST: RequestHandler = async ({ params, locals, cookies, request }) => {
	if (!togetherEnabled()) error(404, 'Not found');
	const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
	if (
		!body || (body.action !== 'skip' && body.action !== 'move' && body.action !== 'play' && body.action !== 'pause') ||
		typeof body.songId !== 'string' || !body.songId || body.songId.length > 255 ||
		!Array.isArray(body.queue) || body.queue.length > QUEUE_SHOWN ||
		body.queue.some((id: unknown) => typeof id !== 'string' || !id || id.length > 255)
	) error(400, 'Invalid party control.');
	const queue: string[] = body.queue;
	let command: PartyControl;
	if (body.action === 'move') {
		if (
			typeof body.from !== 'number' || typeof body.to !== 'number' ||
			!Number.isInteger(body.from) || !Number.isInteger(body.to) ||
			body.from < 0 || body.to < 0 || body.from >= queue.length || body.to >= queue.length ||
			body.from === body.to
		) error(400, 'Invalid queue positions.');
		command = { action: 'move', songId: body.songId, queue, from: body.from, to: body.to };
	} else command = { action: body.action as 'skip' | 'play' | 'pause', songId: body.songId, queue };

	const result = await control(params.token, locals.session, guestKey(cookies), command);
	if (result === 'unknown') error(404, 'This listening session has ended.');
	if (result === 'not_member') error(403, 'Join this listening session first.');
	if (result === 'closed') error(403, 'The host has set this party to listen-only.');
	if (result === 'stale') error(409, 'The queue or playing track changed. Try again.');
	if (result === 'busy') error(409, 'Another party control is in progress. Try again.');
	if (result === 'unavailable') error(503, 'The host player did not respond. Try again.');
	return json({ ok: true });
};
