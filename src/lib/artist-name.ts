const IGNORED_ARTICLE = /^(the|an|el|la|los|las|le|les|os|as|o)\s+/i;

export const ARTIST_LETTERS = ['#', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'] as const;
export type ArtistLetter = (typeof ARTIST_LETTERS)[number];

/** Sort and group by the artist name, except for traditional leading articles other than "A". */
export function artistSortName(name: string): string {
	return name.trim().replace(IGNORED_ARTICLE, '');
}

/** The letter group an artist belongs to, with non-letter names under #. */
export function artistLetter(name: string): ArtistLetter {
	const first = artistSortName(name)[0]?.toUpperCase() ?? '#';
	return ARTIST_LETTERS.find((letter) => letter === first) ?? '#';
}
