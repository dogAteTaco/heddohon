import { mapLimited } from './backends/http.ts';
import type { Artist, Song } from '#lib/types.ts';
import { soundIndex } from './analysis/results.ts';
import type { LibraryContext } from './library.ts';
import { remembered } from './listings.ts';
import { log, reason } from './log.ts';
import { similarArtists } from './suggestions.ts';

const MAX_SUGGESTIONS = 8;

export interface PlaylistSuggestionGroup {
	title: string;
	songs: Song[];
}

export type PlaylistSuggestionTitle = 'Similar sound' | 'Same artists' | 'Similar artists' | 'Same genres';

function shuffled<T>(items: readonly T[]): T[] {
	const result = [...items];
	for (let i = result.length - 1; i > 0; i--) {
		const j = Math.floor(Math.random() * (i + 1));
		[result[i], result[j]] = [result[j], result[i]];
	}
	return result;
}

export async function playlistSuggestions(
	ctx: LibraryContext,
	playlistSongs: Song[],
	excludeIds: readonly string[] = [],
	onlyGroup?: PlaylistSuggestionTitle
): Promise<PlaylistSuggestionGroup[]> {
	const { backend, credential, accountId } = ctx;
	const wants = (title: PlaylistSuggestionTitle) => onlyGroup === undefined || onlyGroup === title;
	const excluded = new Set([...playlistSongs.map((song) => song.id), ...excludeIds]);
	const seedArtists = [
		...new Map(
			playlistSongs
				.filter((song): song is Song & { artistId: string; artist: string } => Boolean(song.artistId && song.artist))
				.map((song) => [song.artistId, { id: song.artistId, name: song.artist }])
		).values()
	].slice(0, 8);
	const seedGenres = [...new Set(playlistSongs.map((song) => song.genre).filter((genre): genre is string => Boolean(genre)))].slice(
		0,
		5
	);

	if (seedArtists.length === 0 && seedGenres.length === 0) return [];

	const [libraryArtists, genres] = await Promise.all([
		wants('Similar artists')
			? remembered({ accountId, credential }, 'artists', () => backend.getArtists(credential))
			: Promise.resolve([]),
		wants('Same genres')
			? remembered({ accountId, credential }, 'genres', () => backend.getGenres(credential))
			: Promise.resolve([])
	]);
	const knownArtists = new Map(libraryArtists.map((artist) => [artist.id, artist]));
	const used = new Set(excluded);

	const collectArtistSongs = async (
		artists: Pick<Artist, 'id' | 'name'>[],
		albumsPerArtist: number
	): Promise<Song[]> => {
		const albums = (
			await mapLimited(
				artists,
				async (artist) => {
					try {
						return shuffled(await backend.getArtistAlbums(credential, artist.id)).slice(0, albumsPerArtist);
					} catch (err) {
						log.warn('playlist-suggestions-artist-failed', { artist: artist.id, detail: reason(err) });
						return [];
					}
				},
				4
			)
		).flat();
		const details = await mapLimited(
			albums,
			async (album) => {
				try {
					return await backend.getAlbum(credential, album.id);
				} catch (err) {
					log.warn('playlist-suggestions-album-failed', { album: album.id, detail: reason(err) });
					return null;
				}
			},
			4
		);
		return details.flatMap((album) => album?.songs ?? []);
	};

	const diverse = (songs: Song[], perArtist: number, limit = MAX_SUGGESTIONS): Song[] => {
		const buckets = new Map<string, Song[]>();
		for (const song of songs) {
			const key = song.artistId ?? song.artist?.toLocaleLowerCase() ?? song.id;
			const bucket = buckets.get(key) ?? [];
			bucket.push(song);
			buckets.set(key, bucket);
		}
		const chosen: Song[] = [];
		const counts = new Map<string, number>();
		while (chosen.length < limit) {
			let found = false;
			for (const [artist, bucket] of buckets) {
				if ((counts.get(artist) ?? 0) >= perArtist) continue;
				while (bucket.length > 0) {
					const song = bucket.shift()!;
					if (used.has(song.id)) continue;
					used.add(song.id);
					counts.set(artist, (counts.get(artist) ?? 0) + 1);
					chosen.push(song);
					found = true;
					break;
				}
				if (chosen.length === limit) break;
			}
			if (!found) break;
		}
		return chosen;
	};

	const groups: PlaylistSuggestionGroup[] = [];

	if (wants('Similar sound')) {
		const index = soundIndex(backend.kind);
		if (index) {
			try {
				const nearest = index.nearest(
					playlistSongs.map((song) => song.id),
					MAX_SUGGESTIONS * 12
				);
				const tracks = new Map((await backend.getSongs(credential, nearest)).map((song) => [song.id, song]));
				groups.push({
					title: 'Similar sound',
					songs: diverse(nearest.flatMap((id) => (tracks.has(id) ? [tracks.get(id)!] : [])), 2)
				});
			} catch (err) {
				log.warn('playlist-suggestions-sound-failed', { detail: reason(err) });
				groups.push({ title: 'Similar sound', songs: [] });
			}
		} else if (onlyGroup === 'Similar sound') {
			groups.push({ title: 'Similar sound', songs: [] });
		}
	}

	if (wants('Same artists')) {
		groups.push({
			title: 'More from the same artists',
			songs: diverse(await collectArtistSongs(seedArtists, 3), 3)
		});
	}

	if (wants('Similar artists')) {
		const similar = (
			await mapLimited(
				seedArtists,
				async (artist) => {
					try {
						return await similarArtists(ctx, artist.id, 30);
					} catch (err) {
						log.warn('playlist-suggestions-similar-artists-failed', {
							artist: artist.id,
							detail: reason(err)
						});
						return [];
					}
				},
				4
			)
		)
			.flat()
			.filter((artist) => knownArtists.has(artist.id) && !seedArtists.some((seed) => seed.id === artist.id));
		const similarArtistsInLibrary = shuffled(
			[...new Map(similar.map((artist) => [artist.id, knownArtists.get(artist.id)!])).values()]
		).slice(0, 12);
		groups.push({
			title: 'From similar artists',
			songs: diverse(await collectArtistSongs(similarArtistsInLibrary, 2), 1)
		});
	}

	if (wants('Same genres')) {
		const genreIds = seedGenres
			.map((name) => genres.find((genre) => genre.name.toLocaleLowerCase() === name.toLocaleLowerCase())?.id)
			.filter((id): id is string => Boolean(id));
		const songs = (
			await mapLimited(
				genreIds,
				async (id) => {
					try {
						return await backend.getGenreSongs(credential, id, MAX_SUGGESTIONS * 4);
					} catch (err) {
						log.warn('playlist-suggestions-genre-failed', { genre: id, detail: reason(err) });
						return [];
					}
				},
				3
			)
		).flat();
		groups.push({ title: 'From the same genres', songs: diverse(shuffled(songs), 1) });
	}

	return onlyGroup ? groups : groups.filter((group) => group.songs.length > 0);
}
