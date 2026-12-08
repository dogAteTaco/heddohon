<script lang="ts">
	import { onMount } from 'svelte';

	let {
		text,
		class: className = '',
		speed = 55,
		delay = 12
	}: { text: string; class?: string; speed?: number; delay?: number } = $props();

	let viewport: HTMLSpanElement;
	let measureElement: HTMLSpanElement;
	let overflowing = $state(false);
	let scale = $state(1);
	let travel = $state(0);
	let duration = $state(12);
	let fitText = () => {};

	function lineCount(element: HTMLElement): number {
		const range = document.createRange();
		range.selectNodeContents(element);
		return range.getClientRects().length;
	}

	function measure() {
		if (!viewport.clientWidth) return;

		const baseSize = Number.parseFloat(getComputedStyle(viewport).fontSize);
		measureElement.style.fontSize = `${baseSize}px`;
		measureElement.style.width = '100%';
		measureElement.style.whiteSpace = 'normal';

		let nextScale = 1;
		let nextTravel = 0;
		let needsScroll = lineCount(measureElement) > 2;
		if (needsScroll) {
			measureElement.style.fontSize = `${baseSize * 0.75}px`;
			if (lineCount(measureElement) <= 2) {
				let low = 0.75;
				let high = 1;
				for (let i = 0; i < 9; i++) {
					const middle = (low + high) / 2;
					measureElement.style.fontSize = `${baseSize * middle}px`;
					if (lineCount(measureElement) <= 2) low = middle;
					else high = middle;
				}
				nextScale = low;
				needsScroll = false;
			} else {
				nextScale = 0.75;
				measureElement.style.fontSize = `${baseSize * nextScale}px`;
				measureElement.style.width = 'max-content';
				measureElement.style.whiteSpace = 'nowrap';
				nextTravel = Math.max(0, measureElement.getBoundingClientRect().width - viewport.clientWidth);
				measureElement.style.width = '100%';
				measureElement.style.whiteSpace = 'normal';
			}
		}

		scale = nextScale;
		travel = nextTravel;
		overflowing = needsScroll && nextTravel > 1;
		duration = Math.max(12, (nextTravel * 2) / speed / (1 - (3 * delay) / 100));
	}

	onMount(() => {
		const observer = new ResizeObserver(measure);
		observer.observe(viewport);
		observer.observe(measureElement);
		fitText = measure;
		measure();
		return () => {
			observer.disconnect();
			fitText = () => {};
		};
	});

	$effect(() => {
		text;
		const frame = requestAnimationFrame(() => fitText());
		return () => cancelAnimationFrame(frame);
	});
</script>

<span
	bind:this={viewport}
	class="window {className}"
	class:overflowing
	tabindex={overflowing ? 0 : undefined}
	data-overflowing={overflowing}
	data-scale={scale}
	style:--scale={scale}
	style:--duration="{duration}s"
	style:--travel="{travel}px"
>
	<span class="ticker" class:scrolling={overflowing} class:short-delay={delay === 8}>{text}</span>
	<span bind:this={measureElement} class="measure" aria-hidden="true">{text}</span>
</span>

<style>
	.window {
		position: relative;
		display: block;
		min-width: 0;
		max-width: 100%;
		overflow: hidden;
	}

	.ticker {
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		overflow: hidden;
		font-size: calc(1em * var(--scale));
		line-height: inherit;
		overflow-wrap: anywhere;
	}

	.ticker.scrolling {
		display: block;
		width: max-content;
		max-width: none;
		overflow: visible;
		white-space: nowrap;
		animation: ticker var(--duration) ease-in-out infinite;
	}

	.ticker.short-delay.scrolling {
		animation-name: ticker-short-delay;
	}

	.measure {
		position: absolute;
		inset: 0 auto auto 0;
		width: 100%;
		visibility: hidden;
		pointer-events: none;
		font-size: calc(1em * var(--scale));
		line-height: inherit;
		overflow-wrap: anywhere;
	}

	@keyframes ticker {
		0%,
		12%,
		88%,
		100% {
			transform: translateX(0);
		}
		44%,
		56% {
			transform: translateX(calc(0px - var(--travel)));
		}
	}

	@keyframes ticker-short-delay {
		0%,
		8%,
		92%,
		100% {
			transform: translateX(0);
		}
		46%,
		54% {
			transform: translateX(calc(0px - var(--travel)));
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.window.overflowing {
			overflow-x: auto;
			scrollbar-width: thin;
		}

		.ticker.scrolling {
			animation: none;
		}
	}
</style>
