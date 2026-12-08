const SAFE_TAG = /<\/?(?:b|strong|i|em|u|s|del|strike|sub|sup|small|span|br)\s*\/?>/gi;

function escapeText(text: string): string {
	return text.replace(/[&<>]/g, (character) => {
		switch (character) {
			case '&':
				return '&amp;';
			case '<':
				return '&lt;';
			default:
				return '&gt;';
		}
	});
}

/** Keeps simple inline formatting in lyrics and escapes every other HTML construct. */
export function lyricsMarkup(text: string): string {
	let markup = '';
	let offset = 0;
	for (const match of text.matchAll(SAFE_TAG)) {
		const start = match.index ?? offset;
		const tag = match[0].toLowerCase().replace(/\s*\/?>$/, '>');
		markup += escapeText(text.slice(offset, start)) + tag;
		offset = start + match[0].length;
	}
	return markup + escapeText(text.slice(offset));
}
