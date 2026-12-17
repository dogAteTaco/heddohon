import { randomUUID } from 'node:crypto';
import { store } from './db';

export const WISHLIST_TYPES = ['album', 'artist', 'track', 'unassigned'] as const;
export type WishlistType = (typeof WISHLIST_TYPES)[number];

export interface WishlistItem {
	id: string;
	name: string;
	type: WishlistType;
	comment: string;
	url: string;
	created_at: number;
	added_by: string | null;
	artist: string | null;
}

export async function listWishlist(): Promise<WishlistItem[]> {
	return (await store()).all<WishlistItem>(
		'SELECT id, name, type, comment, url, created_at, added_by, artist FROM wishlist ORDER BY sort_key, id'
	);
}

export async function countWishlist(): Promise<number> {
	const row = await (await store()).get<{ count: number | string }>('SELECT COUNT(*) AS count FROM wishlist');
	if (!row) throw new Error('Could not count wishlist items');
	return Number(row.count);
}

export async function addWishlistItem(item: Omit<WishlistItem, 'id' | 'created_at'>): Promise<boolean> {
	const id = randomUUID();
	const created = Date.now();
	const database = await store();
	const result = await database.exclusive('wishlist-priority', (db) => db.run(
		`INSERT INTO wishlist (id, name, name_key, type, comment, url, created_at, added_by, sort_key, artist, normalized_name, normalized_artist)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
		id, item.name, id, item.type, item.comment, item.url, created, item.added_by,
		`${created}-${id}`, item.artist, item.name.normalize('NFKC').toLowerCase(),
		(item.artist ?? '').normalize('NFKC').toLowerCase()
	));
	return result.changes === 1;
}

export async function removeWishlistItem(id: string): Promise<boolean> {
	const database = await store();
	return (await database.exclusive('wishlist-priority', (db) => db.run('DELETE FROM wishlist WHERE id = ?', id))).changes === 1;
}

export async function moveWishlistItem(id: string, direction: 'up' | 'down'): Promise<boolean> {
	const comparison = direction === 'up' ? '<' : '>';
	const order = direction === 'up' ? 'DESC' : 'ASC';
	const database = await store();
	const result = await database.exclusive('wishlist-priority', (db) => db.run(
		`WITH target AS MATERIALIZED (SELECT id, type, sort_key FROM wishlist WHERE id = ?),
		 neighbour AS MATERIALIZED (
		   SELECT id, sort_key FROM wishlist
		   WHERE type = (SELECT type FROM target) AND sort_key ${comparison} (SELECT sort_key FROM target)
		   ORDER BY sort_key ${order} LIMIT 1
		 )
		 UPDATE wishlist SET sort_key = CASE WHEN id = (SELECT id FROM target)
		   THEN (SELECT sort_key FROM neighbour) ELSE (SELECT sort_key FROM target) END
		 WHERE id IN (SELECT id FROM target UNION ALL SELECT id FROM neighbour)
		   AND EXISTS (SELECT 1 FROM neighbour)`,
		id
	));
	return result.changes === 2;
}
