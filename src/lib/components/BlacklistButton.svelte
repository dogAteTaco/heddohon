<script lang="ts">
	import { isBlacklisted, isBlacklistPending, setBlacklisted, type BlacklistKind } from '#lib/client/blacklist.svelte.ts';
	import Icon from './Icon.svelte';

	let {
		id,
		kind,
		blacklisted = false,
		labelled = false,
		size = 16,
		compact = false
	}: {
		id: string;
		kind: BlacklistKind;
		blacklisted?: boolean;
		labelled?: boolean;
		compact?: boolean;
		size?: number;
	} = $props();

	let failed = $state(false);
	const active = $derived(isBlacklisted(kind, id, blacklisted));
	const name = $derived(active ? `Remove ${kind} from blacklist` : `Blacklist ${kind}`);

	async function toggle() {
		failed = false;
		try {
			await setBlacklisted(kind, id, !active, active);
		} catch {
			failed = true;
		}
	}
</script>

<button
	class="blacklist"
	class:labelled
	class:compact
	class:active
	type="button"
	data-select-skip
	aria-label={name}
	aria-pressed={active}
	aria-busy={isBlacklistPending(kind, id)}
	title={failed ? 'Could not update blacklist' : name}
	disabled={isBlacklistPending(kind, id)}
	onclick={(event) => {
		event.stopPropagation();
		event.preventDefault();
		void toggle();
	}}
>
	<Icon name="ban" size={size} />
	{#if labelled}<span class="label">{active ? 'blacklisted' : 'blacklist'}</span>{/if}
</button>
{#if failed}<span class="hh-visually-hidden" role="alert">Could not update blacklist. Try again.</span>{/if}

<style>
	.blacklist {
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
		transition:
			color var(--transition),
			background var(--transition);
	}

	.blacklist:hover,
	.blacklist:focus-visible {
		color: var(--glow-color);
		filter: var(--glow-icon);
	}

	.blacklist.active {
		color: var(--danger);
	}

	.blacklist:disabled {
		cursor: wait;
		opacity: 0.6;
	}

	.label {
		display: none;
	}

	:global([data-theme='terminal']) .blacklist.labelled {
		width: auto;
		height: auto;
		padding: 0.5rem 0.125rem;
		border-radius: 0;
		color: var(--text-strong);
		font-size: 0.875rem;
		text-transform: lowercase;
		white-space: nowrap;
	}

	:global([data-theme='terminal']) .blacklist.labelled .label {
		display: inline;
	}

	:global([data-theme='terminal']) .blacklist.labelled::before {
		content: '[';
		content: '[' / '';
		margin-right: -0.35rem;
		color: var(--text-faint);
	}

	:global([data-theme='terminal']) .blacklist.labelled::after {
		content: ']';
		content: ']' / '';
		margin-left: -0.35rem;
		color: var(--text-faint);
	}

	:global([data-theme='terminal']) .blacklist.labelled:hover,
	:global([data-theme='terminal']) .blacklist.labelled:focus-visible {
		color: var(--accent);
	}

	@media (max-width: 36rem) {
		:global([data-theme='terminal']) .blacklist.labelled {
			width: 2.75rem;
			height: 2.75rem;
			padding: 0;
			border: 1px solid var(--border-strong);
			border-radius: var(--r-sm);
		}

		:global([data-theme='terminal']) .blacklist.labelled .label,
		:global([data-theme='terminal']) .blacklist.labelled::before,
		:global([data-theme='terminal']) .blacklist.labelled::after {
			display: none;
			content: none;
		}
	}
</style>
