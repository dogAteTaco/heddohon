import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { Client, startApp } from './harness.mjs';
import { startJellyfin, startSubsonic } from './mocks.mjs';

let subsonic;
let jellyfin;
let app;
let owner;
let other;

before(async () => {
	subsonic = await startSubsonic();
	jellyfin = await startJellyfin();
	app = await startApp({ subsonicUrl: subsonic.url, jellyfinUrl: jellyfin.url });
	owner = new Client(app.url);
	other = new Client(app.url);
	assert.equal((await owner.signIn({ username: 'testuser', password: 'testpass', backend: 'subsonic' })).status, 303);
	assert.equal((await other.signIn({ username: 'seconduser', password: 'secondpass', backend: 'subsonic' })).status, 303);
});

after(async () => {
	await app?.stop();
	await subsonic?.close();
	await jellyfin?.close();
});

test('wishlist is shared, validates input and retains its priority', async () => {
	const anonymous = new Client(app.url);
	assert.equal((await anonymous.json('/api/wishlist', 'POST', { name: 'Hidden' })).status, 401);
	assert.equal((await owner.json('/api/wishlist', 'POST', { name: '   ' })).status, 400);
	assert.equal((await owner.json('/api/wishlist', 'POST', { name: 'Bad', type: 'artist', artist: 'Other' })).status, 400);
	assert.equal((await owner.json('/api/wishlist', 'POST', { name: 'Bad', url: 'javascript:alert(1)' })).status, 400);
	assert.equal((await owner.json('/api/wishlist', 'POST', { name: 'Record', type: 'album', artist: 'Band', comment: 'Find this', url: 'https://example.com' })).status, 201);
	assert.equal((await other.json('/api/wishlist', 'POST', { name: '  RECORD  ', type: 'album', artist: ' band ' })).status, 409);
	assert.equal((await other.json('/api/wishlist', 'POST', { name: 'Record', type: 'album', artist: 'Other Band' })).status, 201);
	assert.equal((await other.json('/api/wishlist', 'POST', { name: 'Record', type: 'track' })).status, 201);
	assert.equal((await other.json('/api/wishlist', 'POST', { name: 'Loose idea' })).status, 201);
	assert.equal((await other.json('/api/wishlist', 'POST', { name: 'Another record', type: 'album' })).status, 201);

	const { default: Database } = await import('better-sqlite3');
	const db = new Database(`${app.dataDir}/heddohon.db`, { readonly: true });
	try {
		const rows = db.prepare("SELECT id, name, artist, added_by FROM wishlist WHERE type = 'album' ORDER BY sort_key").all();
		assert.equal(rows.length, 3);
		assert.deepEqual(rows.find((row) => row.name === 'Record').artist, 'Band');
		assert.equal(rows.find((row) => row.name === 'Record').added_by, 'testuser');
		assert.equal((await other.json('/api/wishlist', 'PATCH', { id: rows[1].id, direction: 'up' })).status, 200);
		assert.deepEqual(db.prepare("SELECT id FROM wishlist WHERE type = 'album' ORDER BY sort_key").all().map((row) => row.id), [rows[1].id, rows[0].id, rows[2].id]);
		assert.equal((await owner.json('/api/wishlist', 'PATCH', { id: rows[1].id, direction: 'up' })).status, 409);
		const page = await other.page('/wishlist?tab=album');
		assert.match(page.html, /Record/);
		assert.match(page.html, /Band/);
		assert.match(page.html, /testuser/);
		assert.equal((await other.json('/api/wishlist', 'DELETE', { id: rows[0].id })).status, 200);
		assert.equal((await owner.json('/api/wishlist', 'DELETE', { id: rows[0].id })).status, 404);
		assert.doesNotMatch((await owner.page('/wishlist?tab=album')).html, /Find this/);
	} finally {
		db.close();
	}
});
