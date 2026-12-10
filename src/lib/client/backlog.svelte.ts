import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import type { StarKind } from '#lib/types.ts';
import { player } from './player.svelte.ts';

const changed = new SvelteMap<string, boolean>();
const pending = new SvelteSet<string>();
const keyOf = (kind: StarKind, id: string) => `${kind}:${id}`;

export function isBacklogged(kind: StarKind, id: string, loaded = false): boolean {
	return changed.get(keyOf(kind, id)) ?? loaded;
}

export function isBacklogPending(kind: StarKind, id: string): boolean {
	return pending.has(keyOf(kind, id));
}

export async function setBacklogged(kind: StarKind, id: string, backlogged: boolean, loaded: boolean): Promise<void> {
	const key = keyOf(kind, id);
	if (pending.has(key)) return;
	const previous = isBacklogged(kind, id, loaded);
	const settle = (value: boolean) => {
		changed.set(key, value);
		if (kind === 'song') player.markBacklogged(id, value);
	};
	settle(backlogged);
	pending.add(key);
	try {
		const response = await fetch('/api/backlog', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ id, kind, backlogged })
		});
		if (!response.ok) throw new Error(`Backlog request failed with status ${response.status}`);
	} catch (err) {
		settle(previous);
		throw err;
	} finally {
		pending.delete(key);
	}
}

export function settleBacklogged(): void {
	for (const key of [...changed.keys()]) if (!pending.has(key)) changed.delete(key);
}
