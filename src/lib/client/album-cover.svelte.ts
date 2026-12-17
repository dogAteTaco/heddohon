import { coverUrl } from './format';

class AlbumCovers {
	#covers = $state<Record<string, { coverArt: string; version: number }>>({});

	url(albumId: string | null, coverArt: string | null | undefined, size: number): string {
		const refreshed = albumId ? this.#covers[albumId] : undefined;
		if (!refreshed) return coverUrl(coverArt, size);
		return `${coverUrl(refreshed.coverArt, size)}&refresh=${refreshed.version}`;
	}

	async refresh(albumId: string): Promise<void> {
		const response = await fetch(`/api/album-cover/${encodeURIComponent(albumId)}`, { method: 'POST', cache: 'no-store' });
		if (!response.ok) throw new Error('Could not refresh album artwork');
		const result: { covers: string[] } = await response.json();
		if (!Array.isArray(result.covers)) throw new Error('Invalid album artwork response');
		const version = Date.now();
		for (const coverArt of result.covers) {
			if (typeof coverArt !== 'string' || !coverArt) continue;
			const src = `${coverUrl(coverArt, 384)}&refresh=${version}`;
			const image = new Image();
			image.src = src;
			try {
				await image.decode();
				this.#covers[albumId] = { coverArt, version };
				return;
			} catch {
				// Try the next available artwork.
			}
		}
		throw new Error('No usable album artwork was found');
	}
}

export const albumCovers = new AlbumCovers();
