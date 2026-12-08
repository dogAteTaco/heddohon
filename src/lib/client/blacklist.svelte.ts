import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import type { Song } from '#lib/types.ts';
import { player } from './player.svelte';

export type BlacklistKind = 'song' | 'album' | 'artist';

const changed = new SvelteMap<string, boolean>();
const pending = new SvelteSet<string>();

const keyOf = (kind: BlacklistKind, id: string) => `${kind}:${id}`;

/** The item's state as last set in this tab, or its loaded value. */
export function isBlacklisted(kind: BlacklistKind, id: string, loaded = false): boolean {
	return changed.get(keyOf(kind, id)) ?? loaded;
}

/** True while a change to the item is on its way to the server. */
export function isBlacklistPending(kind: BlacklistKind, id: string): boolean {
	return pending.has(keyOf(kind, id));
}

/** Sets the state optimistically and restores the loaded value if the server refuses. */
export async function setBlacklisted(
	kind: BlacklistKind,
	id: string,
	blacklisted: boolean,
	loaded: boolean
): Promise<void> {
	const key = keyOf(kind, id);
	if (pending.has(key)) return;

	const previous = isBlacklisted(kind, id, loaded);
	const settle = (value: boolean) => {
		changed.set(key, value);
		if (kind === 'song') player.markBlacklisted(id, value);
	};
	settle(blacklisted);
	pending.add(key);
	try {
		const response = await fetch('/api/blacklist', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ id, kind, blacklisted })
		});
		if (!response.ok) throw new Error(`Blacklist request failed with status ${response.status}`);
	} catch (err) {
		settle(previous);
		throw err;
	} finally {
		pending.delete(key);
	}
}

/** Hands blacklist controls back to values loaded with the next page. */
export function settleBlacklisted(): void {
	for (const key of [...changed.keys()]) if (!pending.has(key)) changed.delete(key);
}
