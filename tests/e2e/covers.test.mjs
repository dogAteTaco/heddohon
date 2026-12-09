import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import Database from 'better-sqlite3';
import { join } from 'node:path';
import { Client, startApp } from './harness.mjs';
import { startJellyfin, startSubsonic } from './mocks.mjs';

let subsonic;
let jellyfin;
let app;
let owner;
let viewer;

const jpeg = (width = 2, height = width) => Buffer.from([
	0xff, 0xd8,
	0xff, 0xe1, 0x00, 0x08, 0x73, 0x65, 0x63, 0x72, 0x65, 0x74,
	0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 255, width >> 8, width & 255, 0x03, 0x01, 0x11, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01,
	0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00,
	0x00, 0xff, 0xd9
]);
const put = (client, path, body = jpeg()) => client.request(path, { method: 'PUT', headers: { 'content-type': 'image/jpeg' }, body });

before(async () => {
	subsonic = await startSubsonic();
	jellyfin = await startJellyfin();
	subsonic.state.radio = [{ id: 'one', name: 'One', streamUrl: 'https://radio.example/live' }];
	app = await startApp({ subsonicUrl: subsonic.url, jellyfinUrl: jellyfin.url });
	owner = new Client(app.url);
	viewer = new Client(app.url);
	await owner.signIn({ username: 'seconduser', password: 'secondpass', backend: 'subsonic' });
	await viewer.signIn({ username: 'testuser', password: 'testpass', backend: 'subsonic' });
});

after(async () => {
	await app?.stop();
	await subsonic?.close();
	await jellyfin?.close();
});

test('radio images are shared, replaceable, validated and removable', async () => {
	const path = '/api/radio/one/cover';
	assert.equal((await put(new Client(app.url), path)).status, 401);
	assert.equal((await put(owner, '/api/radio/missing/cover')).status, 404);
	assert.equal((await put(owner, path, Buffer.from('not an image'))).status, 400);
	assert.equal((await put(owner, path, jpeg(2, 3))).status, 400);
	assert.equal((await put(owner, path, Buffer.alloc(1024 * 1024 + 1))).status, 413);
	const first = await (await put(owner, path)).json();
	assert.match(first.coverArt, /^hh-radio-cover:one:[a-f0-9]{24}$/);
	const version = first.coverArt.split(':')[2];
	const image = await viewer.request(`${path}?v=${version}`);
	assert.equal(image.status, 200);
	assert.equal(image.headers.get('content-type'), 'image/jpeg');
	assert.equal(image.headers.get('x-content-type-options'), 'nosniff');
	assert.ok(!Buffer.from(await image.arrayBuffer()).includes('secret'), 'EXIF is stripped');
	assert.ok((await viewer.page('/radio')).html.includes(`/api/radio/one/cover?v=${version}`));
	const second = await (await put(viewer, path)).json();
	assert.notEqual(second.coverArt, first.coverArt);
	assert.equal((await owner.request(`${path}?v=${version}`)).status, 404);
	assert.equal((await viewer.request(path, { method: 'DELETE' })).status, 200);
	assert.equal((await owner.request(`${path}?v=${second.coverArt.split(':')[2]}`)).status, 404);
});

test('playlist covers are shared with viewers but only the owner may change them', async () => {
	const path = '/api/playlists/pl2/cover';
	const saved = await put(owner, path);
	assert.equal(saved.status, 200);
	const { coverArt } = await saved.json();
	const version = coverArt.split(':')[2];
	const playlists = (await (await viewer.request('/api/playlists')).json()).playlists;
	assert.equal(playlists.find((playlist) => playlist.id === 'pl2').coverArt, coverArt);
	assert.doesNotMatch((await viewer.page('/playlists/pl2')).html, /Choose playlist cover/);
	assert.match((await owner.page('/playlists/pl2')).html, /Choose playlist cover/);
	assert.equal((await viewer.request(`${path}?v=${version}`)).status, 200);
	assert.equal((await put(viewer, path)).status, 403);
	assert.equal((await viewer.request(path, { method: 'DELETE' })).status, 403);
	assert.equal((await owner.request(`${path}?v=${version}`)).status, 200);
	assert.equal((await owner.request(path, { method: 'DELETE' })).status, 200);
	assert.equal((await viewer.request(`${path}?v=${version}`)).status, 404);
	subsonic.state.playlistOwner = '';
	try {
		assert.equal((await put(viewer, '/api/playlists/pl1/cover')).status, 403, 'an unknown owner is not sufficient');
	} finally {
		subsonic.state.playlistOwner = null;
	}
});

test('legacy playlist covers migrate once and removed images do not reappear', async () => {
	let server = await startApp({ subsonicUrl: subsonic.url, jellyfinUrl: jellyfin.url });
	const dataDir = server.dataDir;
	try {
		const first = new Client(server.url);
		const second = new Client(server.url);
		await first.signIn({ username: 'testuser', password: 'testpass', backend: 'subsonic' });
		await second.signIn({ username: 'seconduser', password: 'secondpass', backend: 'subsonic' });
		await server.stop({ keepData: true });
		const db = new Database(join(dataDir, 'heddohon.db'));
		try {
			const ids = db.prepare('SELECT id, username FROM accounts').all();
			const insert = db.prepare('INSERT INTO playlist_covers (account_id, playlist_id, cover_data, version, updated_at) VALUES (?, ?, ?, ?, ?)');
			insert.run(ids.find((row) => row.username === 'testuser').id, 'pl2', jpeg().toString('base64'), 'aa'.repeat(12), 1);
			insert.run(ids.find((row) => row.username === 'seconduser').id, 'pl2', jpeg().toString('base64'), 'bb'.repeat(12), 2);
			db.prepare('DELETE FROM meta WHERE key = ?').run('shared_playlist_covers_v1');
		} finally {
			db.close();
		}
		server = await startApp({ subsonicUrl: subsonic.url, jellyfinUrl: jellyfin.url, dataDir });
		const migratedOwner = new Client(server.url);
		await migratedOwner.signIn({ username: 'seconduser', password: 'secondpass', backend: 'subsonic' });
		const playlists = (await (await migratedOwner.request('/api/playlists')).json()).playlists;
		assert.equal(playlists.find((playlist) => playlist.id === 'pl2').coverArt, `hh-playlist-cover:pl2:${'bb'.repeat(12)}`);
		assert.equal((await migratedOwner.request('/api/playlists/pl2/cover', { method: 'DELETE' })).status, 200);
		await server.stop({ keepData: true });
		server = await startApp({ subsonicUrl: subsonic.url, jellyfinUrl: jellyfin.url, dataDir });
		const again = new Client(server.url);
		await again.signIn({ username: 'seconduser', password: 'secondpass', backend: 'subsonic' });
		const afterRestart = (await (await again.request('/api/playlists')).json()).playlists;
		assert.notEqual(afterRestart.find((playlist) => playlist.id === 'pl2').coverArt, `hh-playlist-cover:pl2:${'bb'.repeat(12)}`);
	} finally {
		await server.stop();
	}
});
