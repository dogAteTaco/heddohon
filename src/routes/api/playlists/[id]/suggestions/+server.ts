import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { library } from '#lib/server/library.ts';
import { playlistSuggestions, type PlaylistSuggestionTitle } from '#lib/server/playlist-suggestions.ts';

const MAX_EXCLUDED = 1000;
const GROUPS: PlaylistSuggestionTitle[] = ['Similar sound', 'Same artists', 'Similar artists', 'Same genres'];

export const POST: RequestHandler = async (event) => {
	const body = (await event.request.json().catch(() => null)) as { excludeIds?: unknown; group?: unknown } | null;
	const excludeIds = Array.isArray(body?.excludeIds)
		? body.excludeIds
				.filter((id): id is string => typeof id === 'string' && id.length > 0 && id.length < 256)
				.slice(0, MAX_EXCLUDED)
		: [];
	const group = body?.group;
	if (group !== undefined && !GROUPS.includes(group as PlaylistSuggestionTitle)) {
		error(400, `group must be one of ${GROUPS.join(', ')}`);
	}

	const groups = await library(event, async (ctx) => {
		const playlist = await ctx.backend.getPlaylist(ctx.credential, event.params.id);
		if (!playlist.tracksEditable) error(409, 'This playlist does not allow tracks to be added');
		return playlistSuggestions(ctx, playlist.songs, excludeIds, group as PlaylistSuggestionTitle | undefined);
	});

	return json({ groups });
};
