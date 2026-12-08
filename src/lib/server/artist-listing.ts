import { remembered } from './listings';
import { ARTIST_LETTERS, artistLetter, artistSortName } from '../artist-name';
import type { Artist } from '../types';
import type { LibraryContext } from './library';

const nameOrder = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

export async function artistListing({ backend, credential, accountId }: LibraryContext): Promise<Artist[]> {
	const scope = { accountId, credential };
	const [artists, starred] = await Promise.all([
		remembered(scope, 'artists', () => backend.getArtists(credential)),
		remembered(scope, 'starred', () => backend.getStarred(credential))
	]);
	const starredArtists = new Map(starred.artists.map((artist) => [artist.id, artist]));

	return artists
		.map((artist) => {
			const favourite = starredArtists.get(artist.id);
			return {
				...artist,
				starred: favourite !== undefined,
				starredAt: favourite?.starredAt ?? null
			};
		})
		.sort((a, b) => nameOrder.compare(artistSortName(a.name), artistSortName(b.name)) || a.id.localeCompare(b.id));
}

export function filterArtists(artists: readonly Artist[], query: string): Artist[] {
	const needle = query.toLowerCase();
	return needle ? artists.filter((artist) => artist.name.toLowerCase().includes(needle)) : [...artists];
}

export function availableArtistLetters(artists: readonly Artist[]): string[] {
	const present = new Set(artists.map((artist) => artistLetter(artist.name)));
	return ARTIST_LETTERS.filter((letter) => present.has(letter));
}
