import { error, json, type RequestHandler } from '@sveltejs/kit';
import { library } from '#lib/server/library.ts';
import { jpegSize, stripJpeg } from '#lib/server/listening.ts';
import { radioEnabled, radioStations } from '#lib/server/radio.ts';
import {
	MAX_RADIO_COVER_BYTES,
	MAX_RADIO_COVER_SIDE,
	radioCoverArt,
	readRadioCover,
	removeRadioCover,
	saveRadioCover
} from '#lib/server/radio-covers.ts';

export const GET: RequestHandler = async (event) => {
	const { params, url } = event;
	const session = await station(event);
	const id = params.id;
	if (!id) error(404, 'Station not found');
	const cover = await readRadioCover(session.account.backend, id);
	if (!cover || cover.version !== url.searchParams.get('v')) error(404, 'Station cover not found');
	return new Response(new Uint8Array(cover.bytes), {
		headers: {
			'content-type': 'image/jpeg',
			'content-length': String(cover.bytes.length),
			'cache-control': 'private, max-age=31536000, immutable',
			'etag': `"${cover.version}"`,
			'x-content-type-options': 'nosniff'
		}
	});
};

async function station(event: Parameters<RequestHandler>[0]) {
	const session = event.locals.session;
	if (!session) error(401, 'Not signed in');
	if (!radioEnabled(session)) error(404, 'Not found');
	const stations = await library(event, () => radioStations(session));
	if (!stations.some((item) => item.id === event.params.id)) error(404, 'Station not found');
	return session;
}

export const PUT: RequestHandler = async (event) => {
	const session = await station(event);
	const { request } = event;
	const id = event.params.id;
	if (!id) error(404, 'Station not found');
	if (Number(request.headers.get('content-length') ?? 0) > MAX_RADIO_COVER_BYTES) error(413, 'The picture is too large');
	if (!request.body) error(400, 'The picture must be a JPEG');
	const reader = request.body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	try {
		for (;;) {
			const { value, done } = await reader.read();
			if (done) break;
			total += value.length;
			if (total > MAX_RADIO_COVER_BYTES) {
				await reader.cancel();
				error(413, 'The picture is too large');
			}
			chunks.push(value);
		}
	} finally {
		reader.releaseLock();
	}
	const picture = stripJpeg(Buffer.concat(chunks));
	const size = picture && jpegSize(picture);
	if (!picture || !size) error(400, 'The picture must be a JPEG');
	if (size.width !== size.height || size.width > MAX_RADIO_COVER_SIDE) {
		error(400, `The picture must be square and at most ${MAX_RADIO_COVER_SIDE} pixels a side`);
	}
	const version = await saveRadioCover(session.account.backend, id, picture);
	return json({ coverArt: radioCoverArt(id, version) });
};

export const DELETE: RequestHandler = async (event) => {
	const session = await station(event);
	const id = event.params.id;
	if (!id) error(404, 'Station not found');
	await removeRadioCover(session.account.backend, id);
	return json({ removed: true });
};
