<script lang="ts">
	import type { QueueRow } from '#lib/server/together.ts';
	import Cover from './Cover.svelte';
	import Icon from './Icon.svelte';

	let {
		base, queue, total, canControl, busy = false, viewerId = null, onmove
	}: {
		base: string;
		queue: QueueRow[];
		total: number;
		canControl: boolean;
		busy?: boolean;
		viewerId?: string | null;
		onmove: (from: number, to: number) => void;
	} = $props();

	let list = $state<HTMLOListElement | null>(null);
	let drag = $state<{ from: number; to: number; offset: number; startY: number; height: number; snapshot: string } | null>(null);
	const keys = $derived.by(() => {
		const seen = new Map<string, number>();
		return queue.map((row) => {
			const id = row.entry ?? `song:${row.songId}`;
			const count = seen.get(id) ?? 0;
			seen.set(id, count + 1);
			return `${id}#${count}`;
		});
	});
	const signature = () => JSON.stringify(queue.map((row) => [row.songId, row.entry]));

	function start(event: PointerEvent, index: number) {
		if (!canControl || busy || event.button !== 0) return;
		const row = (event.currentTarget as HTMLElement).closest('li');
		if (!row) return;
		event.preventDefault();
		(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
		drag = { from: index, to: index, offset: 0, startY: event.clientY, height: row.offsetHeight, snapshot: signature() };
	}

	function move(event: PointerEvent) {
		if (!drag) return;
		const offset = event.clientY - drag.startY;
		const to = Math.max(0, Math.min(queue.length - 1, drag.from + Math.round(offset / drag.height)));
		drag = { ...drag, offset, to };
		if (list) {
			const box = list.getBoundingClientRect();
			if (event.clientY < box.top + 36) list.scrollTop -= 8;
			else if (event.clientY > box.bottom - 36) list.scrollTop += 8;
		}
	}

	function end() {
		if (!drag) return;
		const { from, to, snapshot } = drag;
		drag = null;
		if (canControl && !busy && snapshot === signature() && from !== to) onmove(from, to);
	}

	function nudge(event: KeyboardEvent, index: number) {
		const to = event.key === 'ArrowUp' ? index - 1 : event.key === 'ArrowDown' ? index + 1 : null;
		if (to === null) return;
		event.preventDefault();
		if (!canControl || busy || to < 0 || to >= queue.length) return;
		onmove(index, to);
	}

	function shift(index: number) {
		if (!drag) return undefined;
		if (index === drag.from) return `0 ${drag.offset}px`;
		if (drag.from < index && index <= drag.to) return `0 ${-drag.height}px`;
		if (drag.to <= index && index < drag.from) return `0 ${drag.height}px`;
		return undefined;
	}
</script>

<section class="queue" aria-label="Shared queue">
	<div class="queue-head"><h2 class="hh-eyebrow">Queue</h2><span class="hh-muted hh-numeric">{total}</span></div>
	{#if queue.length === 0}
		<p class="hh-muted empty">Nothing is queued.</p>
	{:else}
		<ol class="queue-list" bind:this={list}>
			{#each queue as row, index (keys[index])}
				<li class:dragged={drag?.from === index} style:translate={shift(index)}>
					<div class="row">
						{#if canControl}
							<button class="grip" type="button" aria-label="Move {row.title}. Use the up and down arrow keys."
								title="Drag to reorder" onpointerdown={(event) => start(event, index)}
								onpointermove={move} onpointerup={end} onpointercancel={() => (drag = null)}
								onkeydown={(event) => nudge(event, index)}><Icon name="grip" size={14} /></button>
						{/if}
						<div class="art"><Cover coverArt={canControl ? row.coverArt : null} source={canControl && row.coverArt ? `${base}/cover?art=${encodeURIComponent(row.coverArt)}&size=96` : null} size={96} alt="" radius="var(--r-sm)" /></div>
						<span class="text">
							<span class="title hh-truncate">{row.title}</span>
							<span class="sub hh-truncate hh-muted">{row.artist ?? 'Unknown artist'}{#if row.by}{` · Added by ${row.by.id === viewerId ? 'you' : row.by.name}`}{/if}</span>
						</span>
					</div>
				</li>
			{/each}
		</ol>
		{#if total > queue.length}<p class="hh-muted empty">and {total - queue.length} more</p>{/if}
	{/if}
</section>

<style>
	.queue { display: flex; flex-direction: column; min-height: 0; gap: var(--space-2); }
	.queue-head { display: flex; align-items: baseline; gap: var(--space-3); padding-bottom: var(--space-2); border-bottom: 1px solid var(--border-hairline); }
	.queue-head h2, .empty { margin: 0; }
	.queue-list { list-style: none; margin: 0; padding: 0; overflow-y: auto; min-height: 0; flex: 1; }
	.queue-list > li { position: relative; transition: translate var(--dur-hover) var(--ease-out); }
	.queue-list > li.dragged { z-index: 2; transition: none; background: var(--bg-raised); border-radius: var(--r-sm); box-shadow: var(--shadow-mid); }
	.row { display: flex; align-items: center; gap: var(--space-3); min-width: 0; padding: 0.3rem 0; }
	.grip { display: grid; place-items: center; width: 1.25rem; height: 2.25rem; color: var(--text-faint); cursor: grab; touch-action: none; border-radius: var(--r-sm); flex: none; }
	.grip:hover, .grip:focus-visible, .dragged .grip { color: var(--glow-color); }
	.dragged .grip { cursor: grabbing; }
	.art { width: 2.25rem; flex: none; }
	.text { display: grid; min-width: 0; }
	.title { color: var(--text-strong); font-size: 0.8125rem; }
	.sub, .empty { font-size: 0.75rem; }
</style>
