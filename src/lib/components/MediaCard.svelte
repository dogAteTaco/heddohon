<script lang="ts">
	import type { Snippet } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import Cover from './Cover.svelte';
	import Icon from './Icon.svelte';
	import Sleeve from './Sleeve.svelte';
	import { LAUNCH_MS, sleeveToken, sleeveTransition } from '#lib/client/sleeve-transition.svelte.ts';
	import { ambience } from '#lib/client/ambience.svelte.ts';
	import { warmAlbumCover } from '#lib/client/format.ts';
	import { contextMenu, type MenuAlbum, type MenuArtist } from '#lib/client/context-menu.svelte.ts';
	import { fetchTracks, playContainer } from '#lib/client/actions.ts';
	import { player } from '#lib/client/player.svelte.ts';
	import { together } from '#lib/client/together.svelte.ts';
	import FavouriteButton from './FavouriteButton.svelte';
	import BlacklistButton from './BlacklistButton.svelte';
	import Busy from './Busy.svelte';

	let {
		href,
		title,
		subtitle = null,
		coverArt,
		/** An artist's photo: square at the cards' corner like a cover, with no sleeve and no tilt. */
		portrait = false,
		transitionId = null,
		onplay = null,
		album = null,
		artist = null,
		detail
	}: {
		href: string;
		title: string;
		subtitle?: string | null;
		/** Under the title and subtitle, for what a shelf of its own says of each album. */
		detail?: Snippet;
		coverArt: string | null | undefined;
		portrait?: boolean;
		/** Album id, if this card should carry its sleeve into the next page. */
		transitionId?: string | null;
		/** May return a promise; the button shows it is busy until it settles. */
		onplay?: (() => unknown) | null;
		/** The album the card is of, for the menu a right click opens on it. */
		album?: MenuAlbum | null;
		/** The artist the card is of, for its quick actions and context menu. */
		artist?: MenuArtist | null;
	} = $props();

	let launching = $state(false);
	let pointerInside = $state(false);
	let focusedWithin = $state(false);
	let quickBusy = $state<'play' | 'next' | 'queue' | null>(null);
	let quickError = $state<string | null>(null);
	let artistStatus = $state<'loading' | 'ready' | 'failed'>('loading');
	let artistBlacklisted = $state<{ id: string; blacklisted: boolean } | null>(null);
	const quickVisible = $derived(pointerInside || focusedWithin);
	const partyMode = $derived(Boolean(page.data.party));
	const partyCanAdd = $derived(page.data.party?.access === 'add');

	/*
	 * Play resolves the album or artist to its tracks before anything sounds:
	 * one upstream call for an album, one per album for an artist. A second
	 * click during that started a second fetch and a second `playNow`. While it
	 * is out the button stays up, ignores clicks and, past 150ms, turns its icon
	 * into a spinner (the delay is in the CSS, so a fast answer shows none).
	 */
	let pending = $state(false);

	async function play() {
		if (pending) return;
		const run = onplay ?? (album ? () => playContainer('album', album.id) : artist ? () => playContainer('artist', artist.id) : null);
		if (!run) return;
		pending = true;
		quickError = null;
		try {
			await run();
		} catch {
			quickError = 'Could not play this selection';
		} finally {
			pending = false;
		}
	}

	async function queueAction(action: 'next' | 'queue') {
		if (quickBusy) return;
		const source = artist ? 'artist' : album ? 'album' : null;
		const id = artist?.id ?? album?.id;
		if (!source || !id) return;
		quickBusy = action;
		quickError = null;
		try {
			const songs = await fetchTracks(source, id);
			if (songs.length === 0) {
				quickError = 'No tracks available';
				return;
			}
			if (partyMode && action === 'queue') await together.addMany(songs);
			else if (action === 'next') player.playNext(songs);
			else player.addToQueue(songs);
		} catch {
			quickError = 'Could not load tracks';
		} finally {
			quickBusy = null;
		}
	}

	$effect(() => {
		const id = !partyMode && page.data.blacklisting && quickVisible && album?.artistId ? album.artistId : null;
		artistBlacklisted = null;
		artistStatus = 'loading';
		if (!id) return;

		const controller = new AbortController();
		fetch(`/api/blacklist?artistId=${encodeURIComponent(id)}`, { signal: controller.signal })
			.then(async (response) => {
				if (!response.ok) throw new Error(`Blacklist status request failed with status ${response.status}`);
				const result: { id: string; blacklisted: boolean } = await response.json();
				if (result.id !== id || typeof result.blacklisted !== 'boolean') throw new Error('Invalid blacklist status response');
				if (!controller.signal.aborted) {
					artistBlacklisted = result;
					artistStatus = 'ready';
				}
			})
			.catch(() => {
				if (!controller.signal.aborted) artistStatus = 'failed';
			});
		return () => controller.abort();
	});

	function stopCardAction(event: MouseEvent) {
		event.preventDefault();
		event.stopPropagation();
	}

	function preventButtonNavigation(event: MouseEvent) {
		if (event.target instanceof Element && event.target.closest('button')) event.preventDefault();
	}

	function focusOut(event: FocusEvent) {
		if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null)) focusedWithin = false;
	}
	/*
	 * The sleeve tilts a few degrees toward the pointer while it is lifted, and
	 * settles flat when the pointer leaves. Written as two numbers on the art.
	 * The transform is in CSS, so a card in flight (`launching`) can drop it
	 * before the sleeve is captured.
	 */
	let art = $state<HTMLDivElement | null>(null);
	function tilt(event: PointerEvent) {
		if (!art || event.pointerType !== 'mouse' || portrait) return;
		const box = art.getBoundingClientRect();
		const x = (event.clientX - box.left) / box.width - 0.5;
		const y = (event.clientY - box.top) / box.height - 0.5;
		art.style.setProperty('--tilt-x', (x * 10).toFixed(2));
		art.style.setProperty('--tilt-y', (y * -10).toFixed(2));
	}
	function untilt() {
		art?.style.removeProperty('--tilt-x');
		art?.style.removeProperty('--tilt-y');
	}

	/** Only for a card that opens an album page, which is one carrying a sleeve. */
	function warm() {
		if (transitionId) warmAlbumCover(coverArt);
	}

	// Stable for this card's lifetime, so a duplicate album in another shelf
	// cannot claim the same view-transition-name.
	const token = sleeveToken();

	/**
	 * Takes over the anchor's navigation, so the record has time to leave the
	 * sleeve before the page changes. Modified clicks are left alone, so
	 * opening in a new tab keeps working.
	 */
	function open(event: MouseEvent) {
		if (!transitionId) return;
		if (event.defaultPrevented) return;
		if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

		event.preventDefault();
		launching = true;
		sleeveTransition.begin(transitionId, token, location.pathname + location.search);
		// This cover is on screen and decoded, so the room starts moving to its
		// colour now and not when its page has loaded.
		ambience.arriving(coverArt, href);
		setTimeout(() => void goto(href), LAUNCH_MS);
	}
</script>

<!-- Album cards fetch the album page's cover size on the way in; see
     `warmAlbumCover`. -->
<a
	class="card"
	class:portrait
	class:launching
	class:quick-card={album || artist}
	{href}
	data-sveltekit-preload-data={album || artist ? 'off' : undefined}
	onclick={open}
	onclickcapture={preventButtonNavigation}
	onpointerenter={() => {
		pointerInside = true;
		warm();
	}}
	onfocusin={() => {
		focusedWithin = true;
		warm();
	}}
	onfocusout={focusOut}
	onpointerleave={() => {
		pointerInside = false;
		untilt();
	}}
	onpointerdown={warm}
	onpointermove={tilt}
	oncontextmenu={
		artist
			? (event) => contextMenu.open(event, { kind: 'artist', artist })
			: album
				? (event) => contextMenu.open(event, { kind: 'album', album })
				: undefined
	}
>
	<div class="art" bind:this={art}>
		{#if portrait}
			<Cover {coverArt} size={384} alt="" radius="var(--r-md)" />
		{:else}
			<Sleeve
				{coverArt}
				size={384}
				alt=""
				{transitionId}
				transitionToken={token}
				{launching}
				radius="var(--r-md)"
			/>
		{/if}
		{#if (album || artist) && !partyMode}
			<div class="quick-tools" role="group" aria-label="{title} quick actions">
				<FavouriteButton
					id={artist?.id ?? album!.id}
					kind={artist ? 'artist' : 'album'}
					starred={artist?.starred ?? album?.starred ?? false}
					size={18}
				/>
				{#if page.data.blacklisting}
					{#if artist}
						<BlacklistButton id={artist.id} kind="artist" blacklisted={artist.blacklisted} compact />
					{:else if album?.artistId}
						{#if artistBlacklisted?.id === album.artistId && artistStatus === 'ready'}
							<BlacklistButton id={album.artistId} kind="artist" blacklisted={artistBlacklisted.blacklisted} compact />
						{:else}
							<button
								class="quick-icon"
								type="button"
								disabled
								aria-label={artistStatus === 'failed' ? 'Could not read blacklist status' : 'Checking blacklist status'}
								aria-busy={artistStatus === 'loading'}
								title={artistStatus === 'failed' ? 'Could not read blacklist status' : 'Checking blacklist status'}
							><Icon name="ban" size={16} /></button>
						{/if}
					{/if}
				{/if}
			</div>
		{/if}
		{#if (partyMode && (album || artist) && partyCanAdd) || (!partyMode && (onplay || album || artist))}
			<div
				class="playback-tools"
				class:party-mode={partyMode}
				role="group"
				aria-label={partyMode ? `${title} listening party actions` : `${title} playback actions`}
			>
				{#if partyMode}
					<button
						class="quick-icon"
						type="button"
						disabled={quickBusy !== null}
						aria-label="Add {title} to the listening party queue"
						title="Add to party queue"
						aria-busy={quickBusy === 'queue'}
						onclick={() => void queueAction('queue')}
					><Icon name="queue" size={16} /></button>
				{:else}
					{#if album || artist}
						<button
							class="quick-icon"
							type="button"
							disabled={quickBusy !== null}
							aria-label="Play {title} next"
							title="Play next"
							aria-busy={quickBusy === 'next'}
							onclick={() => void queueAction('next')}
						><Icon name="skip" size={16} /></button>
					{/if}
					<button
						class="play"
						class:pending={pending || quickBusy === 'play'}
						onclick={(event) => {
							stopCardAction(event);
							void play();
						}}
						aria-label="Play {title}"
						aria-busy={pending || quickBusy === 'play'}
					>
						<span class="glyph"><Icon name="play" size={16} /></span>
						{#if pending || quickBusy === 'play'}<span class="spinner"><Busy cell={3} /></span>{/if}
					</button>
					{#if album || artist}
						<button
							class="quick-icon"
							type="button"
							disabled={quickBusy !== null}
							aria-label="Add {title} to the queue"
							title="Add to queue"
							aria-busy={quickBusy === 'queue'}
							onclick={() => void queueAction('queue')}
						><Icon name="queue" size={16} /></button>
					{/if}
				{/if}
			</div>
		{/if}
	</div>
	{#if quickError}<span class="quick-error" role="status">{quickError}</span>{/if}
	<div class="text">
		<span class="title hh-clamp-2">{title}</span>
		{#if subtitle}
			<span class="subtitle hh-truncate hh-muted">{subtitle}</span>
		{/if}
		{@render detail?.()}
	</div>
</a>

<style>
	.card {
		display: grid;
		gap: var(--space-3);
		padding: var(--space-2) var(--space-2) var(--space-3);
		border-radius: var(--r-md);
	}

	/* The record slides out past the card's box, so hovering raises the whole
	   card above its neighbours, or the next one clips the disc. Stacking only. */
	.card:hover,
	.card:focus-within,
	.card.launching {
		position: relative;
		z-index: 3;
	}

	/* The lift and the settle back are on the spring. */
	.art {
		position: relative;
		transition:
			transform var(--dur-state) var(--ease-spring),
			scale var(--dur-state) var(--ease-spring);
	}

	/*
	 * The glow under a lifted cover: a shadow of its own, faded by opacity,
	 * under the cover, which is positioned and comes after it.
	 *
	 * As a `drop-shadow` filter on `.art` transitioned from `none`, in Chromium
	 * on 29 September 2026 it drew no shadow for the 340ms transition and then
	 * all of it (brightness under the cover 42, then 65 in one frame). The same
	 * filter at zero at rest did fade, but settled at 81 where the shadow drawn
	 * without a transition is 65. The filter also shaded the sleeve's own drop
	 * below it. 57% here, against its 38%, settles at 64.
	 */
	.art::before {
		content: '';
		position: absolute;
		inset: 0;
		border-radius: var(--r-md);
		box-shadow: 0 0.75rem 1.5rem color-mix(in srgb, var(--accent) 57%, transparent);
		opacity: 0;
		transition: opacity var(--dur-state) var(--ease-out);
		pointer-events: none;
	}

	.portrait .art::before {
		border-radius: var(--r-md);
	}

	.card:hover .art::before {
		opacity: 1;
	}

	/* Pressed, the sleeve gives a little under the pointer before the launch
	   takes it. Touch screens get the opacity cue in `app.css`. */
	@media (hover: hover) {
		.card:active:not(.launching) .art {
			scale: 0.97;
			transition-duration: var(--dur-press);
		}
	}

	/*
	 * The hover cue is the sleeve lifting a couple of pixels, not a wash behind
	 * the card: a tinted panel under one card competes with the single coloured
	 * field the interface is lit by.
	 */
	.card:hover .art {
		transform: perspective(40rem) rotateY(calc(var(--tilt-x, 0) * 1deg)) rotateX(calc(var(--tilt-y, 0) * 1deg))
			translateY(-0.25rem);
	}

	/*
	 * Paper (the light theme): a ring of the pale accent around the cover and
	 * a shade in the brown of the ink below it, in place of the coloured glow,
	 * which on a pale ground read as a stain. See "Paper finish" in app.css.
	 */
	:global([data-theme='light']) .art::before {
		box-shadow: 0 0.6rem 0.9rem rgb(74 52 30 / 0.22);
	}

	:global([data-theme='light']) .card:hover .art :global(.cover) {
		box-shadow:
			0 0 0 3px color-mix(in srgb, var(--accent-quiet) 85%, transparent),
			0 0 14px 2px color-mix(in srgb, var(--accent-quiet) 60%, transparent);
	}

	/*
	 * A band of light crosses the cover as it lifts, from off its left edge to
	 * off its right, once per hover. At rest it waits off the left edge with no
	 * transition, so leaving and coming back sweeps again. The cover clips it.
	 */
	.art :global(.cover::after) {
		content: '';
		position: absolute;
		inset: 0;
		border-radius: inherit;
		background: linear-gradient(
			105deg,
			transparent 30%,
			rgb(255 255 255 / 0.2) 48%,
			rgb(255 255 255 / 0.06) 55%,
			transparent 70%
		);
		translate: -130% 0;
		pointer-events: none;
	}

	.card:hover .art :global(.cover::after) {
		translate: 130% 0;
		/* Steady across, on the colour curve: on the out curve the band crossed
		   most of the cover in the first 130ms. */
		transition: translate 1.1s var(--ease-colour);
	}

	/* A card in flight hands its sleeve to the next page, and an offset on the
	   ancestor would shift the geometry the morph is captured from. */
	.card.launching .art {
		transform: none;
	}

	/* The offset stays: three pixels is a position. The travel between the two
	   positions goes. */
	@media (prefers-reduced-motion: reduce) {
		.art {
			transition: none;
		}
	}

	.playback-tools {
		position: absolute;
		top: 50%;
		left: 50%;
		z-index: 4;
		display: flex;
		align-items: center;
		gap: 0.25rem;
		opacity: 0;
		pointer-events: none;
		transform: translate(-50%, calc(-50% + 0.2rem));
		transition:
			opacity var(--dur-hover) var(--ease-out),
			transform var(--dur-state) var(--ease-out);
	}

	.playback-tools.party-mode {
		top: auto;
		right: 0.45rem;
		bottom: 0.45rem;
		left: auto;
		transform: translateY(0.2rem);
	}

	.play {
		display: grid;
		flex: none;
		place-items: center;
		width: 2.5rem;
		height: 2.5rem;
		border-radius: 50%;
		background: var(--text-strong);
		color: var(--bg-base);
		box-shadow: var(--shadow-mid);
		padding: 0.35rem;
	}

	.card:hover .playback-tools,
	.card:focus-within .playback-tools {
		opacity: 1;
		pointer-events: auto;
		transform: translate(-50%, -50%);
	}

	.card:hover .playback-tools.party-mode,
	.card:focus-within .playback-tools.party-mode {
		transform: translateY(0);
	}

	.quick-tools {
		position: absolute;
		z-index: 4;
		display: flex;
		align-items: center;
		gap: 0.4rem;
		opacity: 0;
		pointer-events: none;
		transform: translateY(-0.2rem);
		transition:
			opacity var(--dur-hover) var(--ease-out),
			transform var(--dur-state) var(--ease-out);
	}

	.quick-tools {
		top: 0.45rem;
		right: 0.45rem;
	}

	.card:hover .quick-tools,
	.card:focus-within .quick-tools {
		opacity: 1;
		pointer-events: auto;
		transform: translateY(0);
	}

	.quick-tools :global(.fav),
	.quick-tools :global(.blacklist),
	.quick-icon {
		display: grid;
		place-items: center;
		width: 2rem;
		height: 2rem;
		padding: 0.35rem;
		border-radius: 50%;
		background: color-mix(in srgb, var(--bg-base) 82%, transparent);
		color: var(--text-strong);
		box-shadow: var(--shadow-mid);
		backdrop-filter: blur(0.5rem);
	}

	.quick-tools :global(.blacklist.active) {
		color: var(--danger);
	}

	.quick-icon:hover,
	.quick-icon:focus-visible {
		color: var(--glow-color);
	}

	.quick-icon:disabled {
		cursor: wait;
		opacity: 0.75;
	}

	.quick-error {
		position: absolute;
		z-index: 5;
		right: 0.45rem;
		bottom: 0.45rem;
		max-width: calc(100% - 3.5rem);
		padding: 0.25rem 0.4rem;
		border-radius: var(--r-sm);
		background: var(--bg-raised);
		color: var(--danger);
		font-size: 0.6875rem;
	}

	.glyph,
	.spinner {
		grid-area: 1 / 1;
	}

	.glyph {
		display: grid;
	}

	/* Both halves wait 150ms before they move, so an answer inside that shows
	   the play icon throughout. The spinner is the now-playing panel's, at the
	   button's scale. */
	.pending .glyph {
		animation: pending-hide 0s 150ms forwards;
	}

	/* Shown after 150ms, so a play that starts at once never shows it. */
	.spinner {
		display: grid;
		place-items: center;
		opacity: 0;
		animation: pending-show 0s 150ms forwards;
	}

	@keyframes pending-hide {
		to {
			opacity: 0;
		}
	}

	@keyframes pending-show {
		to {
			opacity: 1;
		}
	}

	.text {
		display: grid;
		gap: 0.1rem;
		min-width: 0;
	}

	.portrait .text {
		text-align: center;
	}

	.title {
		color: var(--text-strong);
		font-weight: 500;
		font-size: 0.9375rem;
		line-height: 1.25;
	}

	.subtitle {
		font-size: 0.8125rem;
	}

	/* Three to a row on a phone leaves each card about 110px, and the desktop
	   padding and type took a third of that. */
	@media (max-width: 36rem) {
		.card {
			gap: var(--space-2);
			padding: var(--space-1) var(--space-1) var(--space-2);
		}

		.title {
			font-size: 0.8125rem;
		}

		.subtitle {
			font-size: 0.75rem;
		}

		.quick-card .playback-tools {
			opacity: 1;
			pointer-events: auto;
			transform: translate(-50%, -50%);
		}

		.quick-card .playback-tools.party-mode {
			transform: none;
		}

		.quick-card:not(:hover):not(:focus-within) .quick-tools {
			opacity: 1;
			pointer-events: auto;
			transform: none;
		}
	}

	/* ── Terminal ────────────────────────────────────────────────────────────── */

	/*
	 * A card under the pointer is outlined in the accent. The cover stays flat
	 * and in place: the lift, the tilt, the glow under it and the light crossing
	 * it are not drawn.
	 */
	:global([data-theme='terminal']) .art::before,
	:global([data-theme='terminal']) .art :global(.cover::after) {
		display: none;
	}

	:global([data-theme='terminal']) .card:hover .art,
	:global([data-theme='terminal']) .card:active:not(.launching) .art {
		transform: none;
		scale: none;
	}

	:global([data-theme='terminal']) .card:hover .art :global(.cover),
	:global([data-theme='terminal']) .card:focus-visible .art :global(.cover) {
		box-shadow: 0 0 0 1px var(--accent);
	}

	:global([data-theme='terminal']) .play {
		background: var(--accent);
		color: var(--accent-contrast);
		transform: none;
	}

	:global([data-theme='terminal']) .title {
		font-weight: 500;
		letter-spacing: 0;
	}
</style>
