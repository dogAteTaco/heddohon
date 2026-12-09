import { randomBytes } from 'node:crypto';
import { now, store } from './db';

export const MAX_RADIO_COVER_BYTES = 1024 * 1024;
export const MAX_RADIO_COVER_SIDE = 1024;

export function radioCoverArt(id: string, version: string): string {
	return `hh-radio-cover:${encodeURIComponent(id)}:${version}`;
}

export async function radioCoverVersions(backend: string): Promise<Map<string, string>> {
	const rows = await (await store()).all<{ station_id: string; version: string }>(
		'SELECT station_id, version FROM radio_covers WHERE backend = ?',
		backend
	);
	return new Map(rows.map((row) => [row.station_id, row.version]));
}

export async function readRadioCover(backend: string, stationId: string): Promise<{ bytes: Buffer; version: string } | null> {
	const row = await (await store()).get<{ cover_data: string; version: string }>(
		'SELECT cover_data, version FROM radio_covers WHERE backend = ? AND station_id = ?',
		backend,
		stationId
	);
	return row ? { bytes: Buffer.from(row.cover_data, 'base64'), version: row.version } : null;
}

export async function saveRadioCover(backend: string, stationId: string, bytes: Uint8Array): Promise<string> {
	const version = randomBytes(12).toString('hex');
	await (await store()).run(
		`INSERT INTO radio_covers (backend, station_id, cover_data, version, updated_at)
		 VALUES (?, ?, ?, ?, ?)
		 ON CONFLICT (backend, station_id) DO UPDATE SET
		   cover_data = excluded.cover_data, version = excluded.version, updated_at = excluded.updated_at`,
		backend, stationId, Buffer.from(bytes).toString('base64'), version, now()
	);
	return version;
}

export async function removeRadioCover(backend: string, stationId: string): Promise<void> {
	await (await store()).run('DELETE FROM radio_covers WHERE backend = ? AND station_id = ?', backend, stationId);
}
