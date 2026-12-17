<script lang="ts">
	/**
	 * The menu a right click opens on a song, album or artist: what the row's
	 * and page actions do, in one list at the pointer. Mounted once in the root
	 * layout; see `context-menu.svelte.ts`.
	 *
	 * It is a `menu` for a screen reader and the keyboard: the arrow keys, Home
	 * and End move through it, Escape leaves it and returns the focus to what
	 * it was opened on, and the menu key or Shift+F10 on a focused row or card
	 * opens it there.
	 */
	import type { ComponentProps } from 'svelte';
	import type { Song } from '#lib/types.ts';
	import { beforeNavigate } from '$app/navigation';
	import { page } from '$app/state';
	import { fetchTracks, playContainer, playInstantMix, queueContainer } from '#lib/client/actions.ts';
	import { contextMenu } from '#lib/client/context-menu.svelte.ts';
	import { isStarred, setStarred } from '#lib/client/favourites.svelte.ts';
	import { isBlacklisted, setBlacklisted, type BlacklistKind } from '#lib/client/blacklist.svelte.ts';
	import { isBacklogged, setBacklogged } from '#lib/client/backlog.svelte.ts';
	import { ratingOf, setRating } from '#lib/client/ratings.svelte.ts';
	import { player } from '#lib/client/player.svelte.ts';
	import { addSongsToPlaylist } from '#lib/client/playlists.svelte.ts';
	import { selection, selectionActions } from '#lib/client/selection.svelte.ts';
	import { shareComposer } from '#lib/client/share.svelte.ts';
	import { together } from '#lib/client/together.svelte.ts';
	import { albumCovers } from '#lib/client/album-cover.svelte.ts';
	import Icon from './Icon.svelte';

	type IconName = ComponentProps<typeof Icon>['name'];
	type Item =
		| { kind: 'rule' }
		| { kind: 'link'; label: string; icon: IconName; href: string }
		| {
				kind: 'action';
				label: string;
				icon: IconName;
				run: () => unknown;
				danger?: boolean;
				disabled?: boolean;
				busy?: boolean;
				/** Stays open and reports in its own line; see `mix`. */
				stays?: boolean;
		  };

	const subject = $derived(contextMenu.subject);
	const blocked = (song: Song) =>
		song.blockedByParentBlacklist === true || isBlacklisted('song', song.id, song.blacklisted);

	/*
	 * An instant mix can come back empty (on Navidrome without an external
	 * agent every one does) or not at all. The menu is the only place to say
	 * so, as the button on the album page is there: the item stays, says what
	 * happened for four seconds, and the menu closes on a mix that started.
	 */
	let mix = $state<'idle' | 'busy' | 'empty' | 'failed'>('idle');
	let favouriteState = $state<'idle' | 'busy' | 'failed'>('idle');
	let blacklistState = $state<'idle' | 'busy' | 'failed'>('idle');
	let backlogState = $state<'idle' | 'busy' | 'failed'>('idle');
	let coverState = $state<'idle' | 'busy' | 'failed'>('idle');
	let artistBlacklist = $state<{ id: string; blacklisted: boolean } | null>(null);
	let artistBlacklistStatus = $state<'idle' | 'loading' | 'ready' | 'failed'>('idle');
	let albumBlacklist = $state<{ id: string; blacklisted: boolean } | null>(null);
	let albumBlacklistStatus = $state<'idle' | 'loading' | 'ready' | 'failed'>('idle');
	/** Which of the two mixes `mix` reports on: the music server's, or "Sounds like this" (#323). */
	let mixing = $state<'mix' | 'sound'>('mix');
	let mixTimer: ReturnType<typeof setTimeout> | undefined;
	let favouriteTimer: ReturnType<typeof setTimeout> | undefined;
	let blacklistTimer: ReturnType<typeof setTimeout> | undefined;
	let backlogTimer: ReturnType<typeof setTimeout> | undefined;
	let coverTimer: ReturnType<typeof setTimeout> | undefined;
	const labelOf = (which: 'mix' | 'sound') =>
		mixing !== which || mix === 'idle'
			? which === 'sound'
				? 'Sounds like this'
				: 'Start instant mix'
			: mix === 'busy'
				? 'Finding similar music…'
				: mix === 'empty'
					? which === 'sound'
						? 'Nothing measured sounds like it'
						: 'Nothing similar on your music server'
					: 'The music server did not answer';
	const mixLabel = $derived(labelOf('mix'));
	const soundLabel = $derived(labelOf('sound'));

	async function startMix(of: 'song' | 'album' | 'sound', id: string) {
		if (mix === 'busy') return;
		clearTimeout(mixTimer);
		const asked = subject;
		mixing = of === 'sound' ? 'sound' : 'mix';
		mix = 'busy';
		let outcome: 'idle' | 'empty' | 'failed';
		try {
			outcome = (await playInstantMix(of, id)) ? 'idle' : 'empty';
		} catch {
			outcome = 'failed';
		}
		// Closed, or opened on something else, while the answer was out.
		if (contextMenu.subject !== asked) return;
		mix = outcome;
		if (outcome === 'idle') contextMenu.close();
		else mixTimer = setTimeout(() => (mix = 'idle'), 4000);
	}

	// A menu opened on something else starts with nothing to report.
	$effect.pre(() => {
		void subject;
		clearTimeout(mixTimer);
		clearTimeout(favouriteTimer);
		clearTimeout(blacklistTimer);
		clearTimeout(backlogTimer);
		clearTimeout(coverTimer);
		mix = 'idle';
		favouriteState = 'idle';
		blacklistState = 'idle';
		backlogState = 'idle';
		coverState = 'idle';
	});

	async function refreshCover(id: string) {
		const openedOn = subject;
		clearTimeout(coverTimer);
		coverState = 'busy';
		try {
			await albumCovers.refresh(id);
			if (contextMenu.subject === openedOn) contextMenu.close();
		} catch {
			if (contextMenu.subject !== openedOn) return;
			coverState = 'failed';
			coverTimer = setTimeout(() => (coverState = 'idle'), 4000);
		}
	}

	function backlogAction(kind: BlacklistKind, id: string, loaded: boolean): Item {
		const active = isBacklogged(kind, id, loaded);
		return {
			kind: 'action',
			label: backlogState === 'busy' ? 'Updating backlog…' : backlogState === 'failed'
				? 'Could not update backlog'
				: active ? `Remove ${kind} from backlog` : `Add ${kind} to backlog`,
			icon: 'bookmark',
			stays: true,
			busy: backlogState === 'busy',
			disabled: backlogState === 'busy',
			run: async () => {
				const openedOn = subject;
				clearTimeout(backlogTimer);
				backlogState = 'busy';
				try {
					await setBacklogged(kind, id, !active, active);
					if (contextMenu.subject !== openedOn) return;
					backlogState = 'idle';
					contextMenu.close();
				} catch {
					if (contextMenu.subject !== openedOn) return;
					backlogState = 'failed';
					backlogTimer = setTimeout(() => (backlogState = 'idle'), 4000);
				}
			}
		};
	}

	$effect(() => {
		const id = subject?.kind === 'album' && page.data.blacklisting ? subject.album.artistId : null;
		artistBlacklist = null;
		artistBlacklistStatus = id ? 'loading' : 'idle';
		if (!id) return;

		const controller = new AbortController();
		fetch(`/api/blacklist?artistId=${encodeURIComponent(id)}`, { signal: controller.signal })
			.then(async (response) => {
				if (!response.ok) throw new Error(`Blacklist status request failed with status ${response.status}`);
				const result: { id: string; blacklisted: boolean } = await response.json();
				if (result.id !== id || typeof result.blacklisted !== 'boolean') throw new Error('Invalid blacklist status response');
				if (contextMenu.subject?.kind === 'album' && contextMenu.subject.album.artistId === id) {
					artistBlacklist = result;
					artistBlacklistStatus = 'ready';
				}
			})
			.catch(() => {
				if (!controller.signal.aborted) artistBlacklistStatus = 'failed';
			});
		return () => controller.abort();
	});

	$effect(() => {
		const album = subject?.kind === 'album' && page.data.blacklisting ? subject.album : null;
		const id = album && typeof album.blacklisted !== 'boolean' ? album.id : null;
		albumBlacklist = album && typeof album.blacklisted === 'boolean'
			? { id: album.id, blacklisted: album.blacklisted }
			: null;
		albumBlacklistStatus = id ? 'loading' : album ? 'ready' : 'idle';
		if (!id) return;

		const controller = new AbortController();
		fetch(`/api/blacklist?albumId=${encodeURIComponent(id)}`, { signal: controller.signal })
			.then(async (response) => {
				if (!response.ok) throw new Error(`Blacklist status request failed with status ${response.status}`);
				const result: { id: string; blacklisted: boolean } = await response.json();
				if (result.id !== id || typeof result.blacklisted !== 'boolean') throw new Error('Invalid blacklist status response');
				if (contextMenu.subject?.kind === 'album' && contextMenu.subject.album.id === id) {
					albumBlacklist = result;
					albumBlacklistStatus = 'ready';
				}
			})
			.catch(() => {
				if (!controller.signal.aborted) albumBlacklistStatus = 'failed';
			});
		return () => controller.abort();
	});

	async function changeBlacklist(kind: BlacklistKind, id: string, active: boolean) {
		const openedOn = subject;
		clearTimeout(blacklistTimer);
		blacklistState = 'busy';
		try {
			await setBlacklisted(kind, id, !active, active);
			if (contextMenu.subject !== openedOn) return;
			blacklistState = 'idle';
			contextMenu.close();
		} catch {
			if (contextMenu.subject !== openedOn) return;
			blacklistState = 'failed';
			blacklistTimer = setTimeout(() => (blacklistState = 'idle'), 4000);
		}
	}

	async function changeFavourite(kind: 'song' | 'album' | 'artist', id: string, active: boolean) {
		if (favouriteState === 'busy') return;
		const openedOn = subject;
		clearTimeout(favouriteTimer);
		favouriteState = 'busy';
		const saved = await setStarred(kind, id, !active);
		if (contextMenu.subject !== openedOn) return;
		if (saved) {
			favouriteState = 'idle';
			contextMenu.close();
			return;
		}
		favouriteState = 'failed';
		favouriteTimer = setTimeout(() => (favouriteState = 'idle'), 4000);
	}

	function favouriteActionLabel(active: boolean): string {
		if (favouriteState === 'busy') return 'Updating favourite…';
		if (favouriteState === 'failed') return 'Could not update favourite';
		return active ? 'Remove from favourites' : 'Add to favourites';
	}

	function blacklistActionLabel(kind: BlacklistKind, active: boolean): string {
		if (blacklistState === 'busy') return 'Updating blacklist…';
		if (blacklistState === 'failed') return 'Could not update blacklist';
		return active ? `Remove ${kind} from blacklist` : `Blacklist ${kind}`;
	}

	/*
	 * Sound analysis of one album (issue #330): asked of the server when the
	 * menu opens on an album while the server analyses, since only it knows
	 * whether this account administers the music server and an analysis
	 * account is named. Offered where it says so; the item stays open and
	 * says what happened, as the mix does.
	 */
	let analysis = $state<{ id: string; offered: boolean; measured: number; total: number; waiting: boolean } | null>(null);
	let analysing = $state<'idle' | 'busy' | 'queued' | 'waiting' | 'failed'>('idle');
	$effect(() => {
		const id = subject?.kind === 'album' && page.data.analysis ? subject.album.id : null;
		analysing = 'idle';
		if (!id) return;
		const controller = new AbortController();
		fetch(`/api/analysis/album/${encodeURIComponent(id)}`, { signal: controller.signal })
			.then((response) => (response.ok ? response.json() : null))
			.then((body) => {
				if (body) analysis = { id, ...body };
			})
			.catch(() => {});
		return () => controller.abort();
	});
	const analysisItem = $derived.by((): Item | null => {
		if (subject?.kind !== 'album' || analysis?.id !== subject.album.id || !analysis.offered) return null;
		const label =
			analysing === 'busy'
				? 'Asking…'
				: analysing === 'queued'
					? 'Analysing this album'
					: analysing === 'waiting' || analysis.waiting
						? 'Another album is being analysed'
						: analysing === 'failed'
							? 'The server did not take it'
							: analysis.total > 0 && analysis.measured === analysis.total
								? 'Analyse again'
								: 'Analyse this album';
		const id = analysis.id;
		return { kind: 'action', label, icon: 'wave', stays: true, run: () => analyseAlbum(id) };
	});
	async function analyseAlbum(id: string) {
		if (analysing !== 'idle' || analysis?.waiting) return;
		analysing = 'busy';
		try {
			const response = await fetch(`/api/analysis/album/${encodeURIComponent(id)}`, { method: 'POST' });
			analysing = response.status === 202 ? 'queued' : response.status === 409 ? 'waiting' : 'failed';
		} catch {
			analysing = 'failed';
		}
	}

	/** An album's tracks, then something done with them. The menu has closed by then. */
	async function withTracks(
		source: 'album' | 'artist',
		id: string,
		then: (songs: Awaited<ReturnType<typeof fetchTracks>>) => unknown,
		override?: 'album' | 'artist'
	) {
		const songs = await fetchTracks(source, id, undefined, override);
		if (songs.length > 0) await then(songs);
	}

	const items = $derived.by((): Item[] => {
		if (!subject) return [];
		const party = page.data.party;
		if (party) {
			if (party.access !== 'add') return [];
			if (subject.kind === 'selection') {
				const songs = selection.songs().filter((song) => !song.live);
				return songs.length > 0
					? [{ kind: 'action', label: 'Add selection to party queue', icon: 'queue', run: () => together.addMany(songs, 'track') }]
					: [];
			}
			if (subject.kind === 'song') {
				return subject.song.live
					? []
					: [{ kind: 'action', label: 'Add to party queue', icon: 'queue', run: () => together.add(subject.song) }];
			}
			if (subject.kind === 'artist') {
				return [
					{
						kind: 'action',
						label: 'Add artist to party queue',
						icon: 'queue',
						run: () =>
							withTracks(
								'artist',
								subject.artist.id,
								(songs) => together.addMany(songs, 'artist', subject.artist.id),
								'artist'
							)
					}
				];
			}
			return [
				{
					kind: 'action',
					label: 'Add album to party queue',
					icon: 'queue',
					run: () =>
						withTracks(
							'album',
							subject.album.id,
							(songs) => together.addMany(songs, 'album', subject.album.id),
							'album'
						)
				}
			];
		}
		const sharing = page.data.sharing === true;
		const here = page.url.pathname;
		const list: Item[] = [];

		if (subject.kind === 'selection') {
			const actions = selectionActions();
			const removal = actions.findIndex((action) => action.danger);
			for (const [index, action] of actions.entries()) {
				// The same groups as a single song's.
				if (index === 3 || index === removal) list.push({ kind: 'rule' });
				list.push({ kind: 'action', ...action });
			}
			return list;
		}

		if (subject.kind === 'song') {
			const { song, play, remove } = subject;
			const playing = player.current?.id === song.id && player.running;
			const starred = isStarred('song', song.id, song.starred);
			const blacklisted = isBlacklisted('song', song.id, song.blacklisted);
			const blockedSong = blocked(song);
			list.push(
				{ kind: 'action', label: playing ? 'Pause' : 'Play', icon: playing ? 'pause' : 'play', run: play },
				{ kind: 'action', label: 'Play next', icon: 'skip', run: () => player.playNext([song]) },
				{
					kind: 'action',
					label: blockedSong ? 'Add to queue anyway' : 'Add to queue',
					icon: 'queue',
					run: () => player.addToQueue([song], true, 'track')
				}
			);
			// A radio station stands in the queue as a track, and is none of what follows.
			if (!song.live) {
				list.push(
					{ kind: 'rule' },
					{
						kind: 'action',
						label: 'Add to playlist…',
						icon: 'plus',
						run: () => addSongsToPlaylist([song], song.title),
						disabled: blockedSong
					},
					{
						kind: 'action',
						label: favouriteActionLabel(starred),
						icon: starred ? 'heart-filled' : 'heart',
						stays: true,
						busy: favouriteState === 'busy',
						disabled: favouriteState === 'busy',
						run: () => changeFavourite('song', song.id, starred)
					},
					...(page.data.backlogging ? [backlogAction('song', song.id, song.backlogged === true)] : []),
					...(page.data.blacklisting
						? [
								{
									kind: 'action' as const,
									label: blacklistActionLabel('song', blacklisted),
									icon: 'ban' as IconName,
									stays: true,
									busy: blacklistState === 'busy',
									disabled: blacklistState === 'busy',
									run: () => changeBlacklist('song', song.id, blacklisted)
								}
							]
						: []),
					{ kind: 'action', label: mixLabel, icon: 'radio', run: () => startMix('song', song.id), stays: true }
				);
				// Where sound analysis has measured it (#323).
				if (song.analysed) list.push({ kind: 'action', label: soundLabel, icon: 'radio', run: () => startMix('sound', song.id), stays: true });
				if (together.joined) {
					list.push({ kind: 'action', label: 'Add to listen together', icon: 'radio', run: () => together.add(song) });
				}
				if (sharing) list.push({ kind: 'action', label: 'Share…', icon: 'share', run: () => shareComposer.open(song) });
				const album = song.albumId ? `/albums/${song.albumId}` : null;
				const artist = song.artistId ? `/artists/${song.artistId}` : null;
				if ((album && album !== here) || (artist && artist !== here)) list.push({ kind: 'rule' });
				if (album && album !== here) list.push({ kind: 'link', label: 'Go to album', icon: 'album', href: album });
				if (artist && artist !== here) list.push({ kind: 'link', label: 'Go to artist', icon: 'artist', href: artist });
			}
			if (remove) {
				list.push({ kind: 'rule' }, { kind: 'action', label: remove.label, icon: 'close', run: remove.run, danger: true });
			}
			return list;
		}

		if (subject.kind === 'artist') {
			const { artist } = subject;
			const starred = isStarred('artist', artist.id, artist.starred);
			const blacklisted = isBlacklisted('artist', artist.id, artist.blacklisted === true);
			list.push(
				{ kind: 'action', label: 'Play', icon: 'play', run: () => playContainer('artist', artist.id) },
				{ kind: 'action', label: 'Play next', icon: 'skip', run: () => withTracks('artist', artist.id, (songs) => player.playNext(songs)) },
				{ kind: 'action', label: 'Add to queue', icon: 'queue', run: () => queueContainer('artist', artist.id) },
				{ kind: 'rule' },
				{
					kind: 'action',
					label: favouriteActionLabel(starred),
					icon: starred ? 'heart-filled' : 'heart',
					stays: true,
					busy: favouriteState === 'busy',
					disabled: favouriteState === 'busy',
					run: () => changeFavourite('artist', artist.id, starred)
				}
			);
			if (page.data.blacklisting) {
				list.push({
					kind: 'action',
					label: blacklistActionLabel('artist', blacklisted),
					icon: 'ban',
					stays: true,
					busy: blacklistState === 'busy',
					disabled: blacklistState === 'busy',
					run: () => changeBlacklist('artist', artist.id, blacklisted)
				});
			}
			if (page.data.backlogging) list.push(backlogAction('artist', artist.id, artist.backlogged === true));
			if (`/artists/${artist.id}` !== here) {
				list.push({ kind: 'rule' }, { kind: 'link', label: 'Go to artist', icon: 'artist', href: `/artists/${artist.id}` });
			}
			return list;
		}

		const { album } = subject;
		const starred = album.starred === undefined ? null : isStarred('album', album.id, album.starred);
		const artistId = album.artistId;
		const artistStatus = artistBlacklist;
		const artistBlacklistKnown = artistId != null && artistBlacklistStatus === 'ready';
		const artistBlacklisted =
			artistId != null &&
			isBlacklisted('artist', artistId, artistStatus && artistStatus.id === artistId ? artistStatus.blacklisted : false);
		const albumBlacklistKnown = albumBlacklist?.id === album.id && albumBlacklistStatus === 'ready';
		const albumBlacklisted = isBlacklisted(
			'album',
			album.id,
			albumBlacklistKnown && albumBlacklist?.id === album.id ? albumBlacklist.blacklisted : false
		);
		list.push(
			{ kind: 'action', label: 'Play', icon: 'play', run: () => playContainer('album', album.id) },
			{ kind: 'action', label: 'Shuffle', icon: 'shuffle', run: () => withTracks('album', album.id, (songs) => player.playShuffled(songs)) },
			{ kind: 'action', label: 'Play next', icon: 'skip', run: () => withTracks('album', album.id, (songs) => player.playNext(songs)) },
			{ kind: 'action', label: 'Add to queue', icon: 'queue', run: () => queueContainer('album', album.id) },
			{ kind: 'rule' },
			{
				kind: 'action',
				label: 'Add to playlist…',
				icon: 'plus',
				run: () => withTracks('album', album.id, (songs) => addSongsToPlaylist(songs, album.name))
			},
			...(starred === null
				? []
				: [
						{
							kind: 'action' as const,
							label: favouriteActionLabel(starred),
							icon: (starred ? 'heart-filled' : 'heart') as IconName,
							stays: true,
							busy: favouriteState === 'busy',
							disabled: favouriteState === 'busy',
							run: () => changeFavourite('album', album.id, starred)
						}
					]),
			...(page.data.backlogging && album.backlogged !== undefined
				? [backlogAction('album', album.id, album.backlogged)]
				: []),
			...(page.data.blacklisting
				? [
						{
							kind: 'action' as const,
							label: albumBlacklistKnown
								? blacklistActionLabel('album', albumBlacklisted)
								: albumBlacklistStatus === 'failed'
									? 'Could not read blacklist status'
									: 'Checking album blacklist…',
							icon: 'ban' as IconName,
							stays: true,
							disabled: !albumBlacklistKnown || blacklistState !== 'idle',
							busy: blacklistState === 'busy' || albumBlacklistStatus === 'loading',
							run: () => albumBlacklistKnown && changeBlacklist('album', album.id, albumBlacklisted)
						}
					]
				: []),
			...(page.data.blacklisting && album.artistId
				? [
						{
							kind: 'action' as const,
							label: artistBlacklistKnown
								? blacklistActionLabel('artist', artistBlacklisted)
								: artistBlacklistStatus === 'failed'
									? 'Could not read blacklist status'
									: 'Checking artist blacklist…',
							icon: 'ban' as IconName,
							stays: true,
							disabled: !artistBlacklistKnown || blacklistState !== 'idle',
							busy: blacklistState === 'busy' || artistBlacklistStatus === 'loading',
							run: () => artistBlacklistKnown && changeBlacklist('artist', artistId!, artistBlacklisted)
						}
					]
				: []),
			{ kind: 'action', label: mixLabel, icon: 'radio', run: () => startMix('album', album.id), stays: true }
		);
		if (analysisItem) list.push(analysisItem);
		list.push({
			kind: 'action',
			label: coverState === 'busy' ? 'Looking for cover art…' : coverState === 'failed' ? 'Could not find track cover art' : 'Find cover art in tracks',
			icon: 'refresh',
			stays: true,
			busy: coverState === 'busy',
			disabled: coverState === 'busy',
			run: () => refreshCover(album.id)
		});
		if (sharing) {
			list.push({
				kind: 'action',
				label: 'Share…',
				icon: 'share',
				run: () =>
					shareComposer.open({ kind: 'album', id: album.id, title: album.name, subtitle: album.artist, coverArt: album.coverArt })
			});
		}
		const albumPage = `/albums/${album.id}`;
		const artistPage = album.artistId ? `/artists/${album.artistId}` : null;
		if (albumPage !== here || (artistPage && artistPage !== here)) list.push({ kind: 'rule' });
		if (albumPage !== here) list.push({ kind: 'link', label: 'Go to album', icon: 'album', href: albumPage });
		if (artistPage && artistPage !== here) list.push({ kind: 'link', label: 'Go to artist', icon: 'artist', href: artistPage });
		return list;
	});

	const heading = $derived(
		subject?.kind === 'selection'
			? { kind: 'Selection', name: `${selection.count} ${selection.count === 1 ? 'song' : 'songs'}`, by: null }
			: subject?.kind === 'song'
				? { kind: 'Song', name: subject.song.title, by: subject.song.artist }
				: subject?.kind === 'artist'
					? { kind: 'Artist', name: subject.artist.name, by: null }
					: subject
						? { kind: 'Album', name: subject.album.name, by: subject.album.artist }
						: null
	);

	/**
	 * A song's five stars, under its name and artist in the head, where the
	 * music server keeps ratings, as the player's stars are. See `rate`.
	 */
	const rating = $derived(
		!page.data.ratings
			? null
			: subject?.kind === 'song' && !subject.song.live
				? { kind: 'song' as const, id: subject.song.id, current: ratingOf('song', subject.song.id, subject.song.rating ?? 0) }
				: subject?.kind === 'album' && subject.album.rating !== undefined
					? { kind: 'album' as const, id: subject.album.id, current: ratingOf('album', subject.album.id, subject.album.rating ?? 0) }
					: null
	);

	function choose(item: Extract<Item, { kind: 'action' }>) {
		if (item.disabled) return;
		// Closed first: an action that opens a dialog moves the focus there, and
		// the menu's own return of it would take it back.
		if (!item.stays) contextMenu.close();
		void item.run();
	}

	/*
	 * Placed at the pointer, then moved to fit: left of it where it would pass
	 * the right edge, above it where it would pass the foot, and never closer
	 * than 8px to an edge. Measured and moved in the effect, which runs before
	 * the frame is drawn, so it is not seen at the first place.
	 */
	const EDGE = 8;
	let menu = $state<HTMLDivElement | null>(null);
	let left = $state(0);
	let top = $state(0);

	$effect(() => {
		if (!menu || !subject) return;
		const { x, y, keyboard } = contextMenu;
		const width = menu.offsetWidth;
		const height = menu.offsetHeight;
		left = Math.max(EDGE, x + width > innerWidth - EDGE ? x - width : x);
		top = Math.max(EDGE, y + height > innerHeight - EDGE ? Math.min(y - height, innerHeight - EDGE - height) : y);
		// The menu holds the focus while it is open, so its keys reach it. From
		// the keyboard the first item has it; after a click the menu itself, with
		// nothing marked until an arrow key is pressed.
		const first = keyboard ? menu.querySelector<HTMLElement>('[role="menuitem"]') : null;
		(first ?? menu).focus({ preventScroll: true });
	});

	/** Sets a song's rating from the menu's stars, and closes it. The star that is the rating clears it, as in the player. */
	function rate(kind: 'song' | 'album', id: string, stars: number, current: number) {
		contextMenu.close(true);
		void setRating(kind, id, stars === current ? 0 : stars, current);
	}

	function starKey(event: KeyboardEvent) {
		const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
		if (step === 0) return;
		event.preventDefault();
		event.stopPropagation();
		const star = event.currentTarget as HTMLElement;
		const next = step > 0 ? star.nextElementSibling : star.previousElementSibling;
		if (next instanceof HTMLElement) next.focus();
	}

	/*
	 * The stops the up and down arrows move through: each item, and the five
	 * stars of the rating as one, entered at the star that is the rating (or
	 * the first). Left and right move between the stars (`starKey`).
	 */
	function step(event: KeyboardEvent) {
		if (!menu) return;
		const all = [...menu.querySelectorAll<HTMLElement>('[role="menuitem"], [data-stop]')];
		let active = document.activeElement as HTMLElement | null;
		if (active?.getAttribute('role') === 'menuitemradio') active = menu.querySelector<HTMLElement>('[data-stop]');
		const at = active ? all.indexOf(active) : -1;
		let to: number | null = null;
		if (event.key === 'ArrowDown') to = at < 0 ? 0 : (at + 1) % all.length;
		else if (event.key === 'ArrowUp') to = at < 0 ? all.length - 1 : (at - 1 + all.length) % all.length;
		else if (event.key === 'Home') to = 0;
		else if (event.key === 'End') to = all.length - 1;
		else if (event.key === 'Escape') {
			event.preventDefault();
			// Not on to the dialog or the sheet under it.
			event.stopPropagation();
			contextMenu.close(true);
			return;
		} else if (event.key === 'Tab') {
			// A menu is one stop: Tab leaves it for what it was opened on.
			event.preventDefault();
			contextMenu.close(true);
			return;
		}
		if (to === null) return;
		event.preventDefault();
		all[to]?.focus();
	}

	/*
	 * Anything outside it closes it: a press, the page scrolling under it, the
	 * window changing size or losing the focus. The press is caught on its way
	 * down, so a right click on another row closes this menu and that row's
	 * `contextmenu` opens the next.
	 *
	 * Only a scroll that moves what it was opened on. The lyrics scroll
	 * themselves at every line, and closed a menu on any page within a line's
	 * length while a track played.
	 */
	$effect(() => {
		if (!subject) return;
		const outside = (event: Event) => {
			if (menu && event.target instanceof Node && menu.contains(event.target)) return;
			contextMenu.close();
		};
		const away = () => contextMenu.close();
		const scrolled = (event: Event) => {
			if (event.target instanceof Node && contextMenu.isIn(event.target)) contextMenu.close();
		};
		addEventListener('pointerdown', outside, true);
		addEventListener('scroll', scrolled, { capture: true, passive: true });
		addEventListener('resize', away);
		addEventListener('blur', away);
		return () => {
			removeEventListener('pointerdown', outside, true);
			removeEventListener('scroll', scrolled, true);
			removeEventListener('resize', away);
			removeEventListener('blur', away);
		};
	});

	// A menu for a selection that has ended (its list changed under it) has nothing to act on.
	$effect(() => {
		if (subject?.kind === 'selection' && selection.count === 0) contextMenu.close();
	});

	/*
	 * One highlight that glides from item to item under the pointer and the
	 * arrow keys, as Svelte Bits' GlideSelect moves its own; it appears where
	 * it is first wanted, without travelling there. Measured from each item,
	 * since a rule between them makes the rows uneven. A translate inside the
	 * glass, which leaves its blur alone.
	 */
	let glide = $state<HTMLSpanElement | null>(null);

	function glideTo(item: Element | null) {
		const pill = glide;
		if (!pill) return;
		if (!(item instanceof HTMLElement)) {
			pill.style.opacity = '0';
			return;
		}
		if (pill.style.opacity !== '1') pill.dataset.jump = '';
		else delete pill.dataset.jump;
		pill.style.height = `${item.offsetHeight}px`;
		pill.style.transform = `translateY(${item.offsetTop}px)`;
		pill.style.opacity = '1';
	}

	const itemOf = (target: EventTarget | null) => (target instanceof Element ? target.closest('.item') : null);

	// Not for the sheet's own entry, a shallow `goto` in SvelteKit 3.
	beforeNavigate(({ shallow, type }) => {
		if (!(shallow && type === 'goto')) contextMenu.close();
	});
</script>

{#if subject && heading}
	<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
	<div
		bind:this={menu}
		class="menu hh-glass"
		role="menu"
		tabindex="-1"
		aria-label="{heading.kind}: {heading.name}"
		style:left="{left}px"
		style:top="{top}px"
		onkeydown={step}
		oncontextmenu={(event) => event.preventDefault()}
		onpointerover={(event) => glideTo(itemOf(event.target))}
		onfocusin={(event) => glideTo(itemOf(event.target))}
		onpointerleave={() => glideTo(itemOf(document.activeElement))}
	>
		<span class="glide" bind:this={glide} aria-hidden="true"></span>
		<div class="head">
			<span class="name hh-truncate" aria-hidden="true">{heading.name}</span>
			{#if heading.by}<span class="by hh-truncate" aria-hidden="true">{heading.by}</span>{/if}
			{#if rating}
				{@const { kind, id, current } = rating}
				<span class="stars" role="group" aria-label="Rating">
					{#each [1, 2, 3, 4, 5] as stars (stars)}
						<button
							class="star"
							class:lit={stars <= current}
							role="menuitemradio"
							tabindex="-1"
							type="button"
							aria-checked={stars === current}
							aria-label={stars === current ? `${stars} of 5, press to clear` : `Rate ${stars} of 5`}
							data-stop={stars === Math.max(1, current) ? '' : undefined}
							onclick={() => rate(kind, id, stars, current)}
							onkeydown={starKey}
						>
							<Icon name={stars <= current ? 'star-filled' : 'star'} size={16} />
						</button>
					{/each}
				</span>
			{/if}
		</div>
		{#each items as item, index (index)}
			{#if item.kind === 'rule'}
				<div class="rule" role="separator"></div>
			{:else if item.kind === 'link'}
				<a class="item" role="menuitem" tabindex="-1" href={item.href} style:--i={index} onclick={() => contextMenu.close()}>
					<Icon name={item.icon} size={16} />
					<span class="label">{item.label}</span>
				</a>
			{:else}
				<button
					class="item"
					class:danger={item.danger}
					class:quiet={item.stays && (mix === 'empty' || mix === 'failed')}
					role="menuitem"
					tabindex="-1"
					type="button"
					disabled={item.disabled}
					aria-busy={item.busy || (item.stays && mix === 'busy') ? 'true' : undefined}
					style:--i={index}
					onclick={() => choose(item)}
				>
					<Icon name={item.icon} size={16} />
					<span class="label" aria-live={item.stays ? 'polite' : undefined}>{item.label}</span>
				</button>
			{/if}
		{/each}
	</div>
{/if}

<style>
	/*
	 * Over the page, the rail, the player and the phone's dock (60), and under
	 * a dialog, which is in the browser's top layer. It fades in by its own
	 * opacity: a transform would be on glass.
	 */
	.menu {
		position: fixed;
		z-index: 70;
		display: grid;
		min-width: 13.5rem;
		max-width: min(19rem, calc(100vw - 1rem));
		max-height: calc(100dvh - 1rem);
		overflow-y: auto;
		padding: var(--space-1);
		border: 1px solid var(--border-strong);
		border-radius: var(--r-md);
		box-shadow: var(--float-shadow);
		outline: none;
		animation: menu-in var(--dur-hover) var(--ease-out);
	}

	@keyframes menu-in {
		from {
			opacity: 0;
		}
	}

	/* What it is a menu for, so a click that landed on the wrong row shows. */
	.head {
		display: grid;
		padding: var(--space-2) var(--space-3);
		margin-bottom: var(--space-1);
		border-bottom: 1px solid var(--border-hairline);
	}

	.name {
		color: var(--text-strong);
		font-size: 0.875rem;
		font-weight: 600;
	}

	.by {
		color: var(--text-muted);
		font-size: 0.75rem;
	}

	/* The highlight that glides between the items; see `glideTo`. */
	.glide {
		position: absolute;
		top: 0;
		left: var(--space-1);
		right: var(--space-1);
		border-radius: var(--r-sm);
		background: var(--bg-hover);
		opacity: 0;
		pointer-events: none;
		transition:
			transform var(--dur-hover) var(--ease-out),
			opacity var(--dur-press) var(--ease-out);
	}

	.glide:global([data-jump]) {
		transition: opacity var(--dur-press) var(--ease-out);
	}

	/*
	 * The items come in as Svelte Bits' AnimatedList brings its rows in, from
	 * 70 percent and transparent, after 100ms, here 20ms apart down the menu.
	 */
	@keyframes item-in {
		from {
			opacity: 0;
			scale: 0.7;
		}
	}

	.item {
		position: relative;
		animation: item-in 200ms var(--ease-out) backwards;
		animation-delay: calc(100ms + var(--i, 0) * 20ms);
		display: flex;
		align-items: center;
		gap: var(--space-3);
		width: 100%;
		padding: 0.45rem var(--space-3);
		border-radius: var(--r-sm);
		color: var(--text-default);
		font-size: 0.875rem;
		text-align: left;
		text-decoration: none;
		white-space: nowrap;
		cursor: default;
	}

	.item :global(svg) {
		flex: none;
		color: var(--text-muted);
	}

	/* The item under the pointer and the one the arrow keys are on look the
	   same, and the keys' own ring is not drawn over it. */
	.item:hover,
	.item:focus-visible {
		color: var(--text-strong);
		outline: none;
	}

	.item:hover :global(svg),
	.item:focus-visible :global(svg) {
		color: var(--accent);
	}

	.item.danger,
	.item.danger :global(svg) {
		color: var(--danger);
	}

	.item.quiet {
		color: var(--text-muted);
	}

	.item[aria-busy='true'] {
		cursor: progress;
	}

	/* The rating, under the artist: its stars are the items. The first star's
	   glyph lines up with the text above it. */
	.stars {
		display: flex;
		margin: 0.2rem 0 0 -0.25rem;
	}

	.star {
		display: grid;
		place-items: center;
		padding: 0.25rem;
		border-radius: var(--r-sm);
		color: var(--text-faint);
		cursor: default;
	}

	.star.lit {
		color: var(--glow-color);
	}

	/* As in the player: pointing at a star lights it and those before it. */
	.stars:hover .star {
		color: var(--glow-color);
	}

	.stars .star:hover ~ .star {
		color: var(--text-faint);
	}

	.star:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: -1px;
	}

	.rule {
		height: 1px;
		margin: var(--space-1) var(--space-2);
		background: var(--border-hairline);
	}

	@media (prefers-reduced-motion: reduce) {
		.menu,
		.item {
			animation: none;
		}

		.glide {
			transition: opacity var(--dur-press) var(--ease-out);
		}
	}

	/* ── Terminal ────────────────────────────────────────────────────────────── */

	/* In lower case, as its buttons are, and the chosen item is the accent on
	   the pane: there is no lighter face to raise it to. */
	:global([data-theme='terminal']) .item {
		text-transform: lowercase;
	}

	:global([data-theme='terminal']) .glide {
		border-radius: 0;
		background: var(--accent);
	}

	:global([data-theme='terminal']) .item:hover,
	:global([data-theme='terminal']) .item:focus-visible {
		color: var(--accent-contrast);
	}

	:global([data-theme='terminal']) .item:hover :global(svg),
	:global([data-theme='terminal']) .item:focus-visible :global(svg) {
		color: var(--accent-contrast);
	}
</style>
