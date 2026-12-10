<script lang="ts">
	import type { StarKind } from '#lib/types.ts';
	import { isBacklogged, isBacklogPending, setBacklogged } from '#lib/client/backlog.svelte.ts';
	import Icon from './Icon.svelte';

	let { id, kind, backlogged = false, size = 16, labelled = false }: {
		id: string;
		kind: StarKind;
		backlogged?: boolean;
		size?: number;
		labelled?: boolean;
	} = $props();

	let failed = $state(false);
	const active = $derived(isBacklogged(kind, id, backlogged));
	const name = $derived(active ? `Remove ${kind} from backlog` : `Add ${kind} to backlog`);

	async function toggle() {
		failed = false;
		try {
			await setBacklogged(kind, id, !active, active);
		} catch {
			failed = true;
		}
	}
</script>

<button
	class="backlog"
	class:active
	class:labelled
	type="button"
	data-select-skip
	aria-label={name}
	aria-pressed={active}
	aria-busy={isBacklogPending(kind, id)}
	title={failed ? 'Could not update backlog' : name}
	disabled={isBacklogPending(kind, id)}
	onclick={(event) => {
		event.stopPropagation();
		event.preventDefault();
		void toggle();
	}}
>
	<Icon name="bookmark" {size} />
	{#if labelled}<span>{active ? 'backlogged' : 'backlog'}</span>{/if}
</button>
{#if failed}<span class="hh-visually-hidden" role="alert">Could not update backlog. Try again.</span>{/if}

<style>
	.backlog {
		--backlog-active-color: #e6b83f;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 0.4rem;
		width: 2rem;
		height: 2rem;
		padding: 0.3rem;
		border-radius: var(--r-sm);
		color: var(--text-faint);
		cursor: pointer;
	}
	.backlog:hover, .backlog:focus-visible { color: var(--glow-color); filter: var(--glow-icon); }
	.backlog.active { color: var(--backlog-active-color); }
	.backlog.active :global(svg) { fill: currentColor; }
	.backlog:disabled { cursor: wait; opacity: 0.6; }
	.backlog span { display: none; }
	:global([data-theme='terminal']) .backlog.labelled { width: auto; font-size: 0.875rem; }
	:global([data-theme='terminal']) .backlog.labelled span { display: inline; }
	:global([data-theme='light']) .backlog { --backlog-active-color: #976400; }
	:global([data-theme='terminal']) .backlog.labelled.active { color: var(--backlog-active-color); }
</style>
