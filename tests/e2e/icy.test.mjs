import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { IcyMetadata } from '../../src/lib/server/icy.ts';
import { radioTitle } from '../../src/lib/client/radio.ts';

function block(text) {
	const bytes = Buffer.from(text);
	const length = Math.ceil(bytes.length / 16);
	return Buffer.concat([Buffer.from([length]), bytes, Buffer.alloc(length * 16 - bytes.length)]);
}

test('ICY metadata is stripped across arbitrary boundaries and titles change or clear', async () => {
	const titles = [];
	const audio = [];
	const parser = new IcyMetadata(4, (title) => titles.push(title));
	parser.on('data', (chunk) => audio.push(chunk));
	const input = Buffer.concat([
		Buffer.from('abcd'), block("StreamTitle='Artist - Song';"),
		Buffer.from('efgh'), Buffer.from([0]),
		Buffer.from('ijkl'), block("StreamUrl='https://example.test';"),
		Buffer.from('mnop'), block("StreamTitle='D\\'Angelo - Café';"),
		Buffer.from('qrst'), block("StreamTitle='';"),
		Buffer.from('uv')
	]);
	for (const byte of input) parser.write(Buffer.from([byte]));
	parser.end();
	await once(parser, 'end');
	assert.equal(Buffer.concat(audio).toString(), 'abcdefghijklmnopqrstuv');
	assert.deepEqual(titles, ['Artist - Song', "D'Angelo - Café", '']);
});

test('ICY metadata accepts legacy single-byte text', async () => {
	const titles = [];
	const parser = new IcyMetadata(1, (title) => titles.push(title));
	parser.resume();
	const text = Buffer.from("StreamTitle='Beyonc\xe9 - Song';", 'latin1');
	const length = Math.ceil(text.length / 16);
	parser.end(Buffer.concat([Buffer.from('a'), Buffer.from([length]), text, Buffer.alloc(length * 16 - text.length)]));
	await once(parser, 'end');
	assert.deepEqual(titles, ['Beyoncé - Song']);
});

test('radio titles preserve unsplit station text and split the usual artist - title format', () => {
	assert.deepEqual(radioTitle('Artist - Song - Remix', 'Station'), { artist: 'Artist', title: 'Song - Remix', album: 'Station' });
	assert.deepEqual(radioTitle('News bulletin', 'Station'), { artist: 'Station', title: 'News bulletin', album: '' });
	assert.deepEqual(radioTitle('Artist - ', 'Station'), { artist: 'Station', title: 'Artist - ', album: '' });
});
