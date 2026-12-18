import assert from 'node:assert/strict';
import { test } from 'node:test';
import { app, browser, context, setUpSuite } from './suite.mjs';

setUpSuite();

test('wishlist dialog resets and rows can be reordered and removed', async () => {
	const page = await context.newPage();
	try {
		await page.goto(`${app.url}/wishlist`);
		const wishlistLink = page.locator('nav.rail a[href="/wishlist"]');
		const badge = wishlistLink.locator('.count');
		assert.equal(await badge.count(), 0);
		await page.getByRole('heading', { name: 'No wishlist items yet' }).waitFor();
		await page.getByRole('button', { name: 'Add item', exact: true }).click();
		let dialog = page.getByRole('dialog', { name: 'Add to wishlist' });
		assert.equal(await dialog.getByLabel('Name').evaluate((input) => document.activeElement === input), true);
		await dialog.getByLabel('Name').fill('Discard me');
		await dialog.getByLabel('Type').selectOption('album');
		await dialog.getByLabel('Artist').fill('Discarded artist');
		await page.mouse.click(2, 2);
		await dialog.waitFor({ state: 'hidden' });
		await page.getByRole('button', { name: 'Add item', exact: true }).click();
		assert.equal(await dialog.getByLabel('Name').inputValue(), '');
		assert.equal(await dialog.getByLabel('Type').inputValue(), 'unassigned');
		assert.equal(await dialog.getByLabel('Artist').count(), 0);

		await dialog.getByLabel('Type').selectOption('track');
		await dialog.getByLabel('Name').fill('First track');
		await dialog.getByLabel('Artist').fill('A musician');
		await dialog.getByRole('button', { name: 'Add item' }).click();
		await page.getByText('First track', { exact: true }).waitFor();
		await page.waitForFunction(() => document.querySelector('nav.rail a[href="/wishlist"] .count')?.textContent === '1');
		assert.equal(await page.getByRole('link', { name: 'Wishlist, 1 item', exact: true }).count(), 1);
		assert.equal(await page.getByText('Albums 0', { exact: true }).count(), 0);
		assert.equal(await page.getByText('A musician', { exact: true }).count(), 1);
		assert.equal(await page.getByText('Added by testuser', { exact: true }).count(), 1);

		await page.getByRole('button', { name: 'Add item', exact: true }).click();
		assert.equal(await dialog.getByLabel('Type').inputValue(), 'unassigned');
		await dialog.getByLabel('Type').selectOption('track');
		await dialog.getByLabel('Name').fill('Second track');
		await dialog.getByRole('button', { name: 'Add item' }).click();
		await page.getByText('Second track', { exact: true }).waitFor();
		await page.waitForFunction(() => document.querySelector('nav.rail a[href="/wishlist"] .count')?.textContent === '2');
		await page.getByRole('button', { name: 'Move Second track up' }).click();
		await page.waitForFunction(() => document.querySelector('ol[aria-label="Wishlist in priority order"] li h2')?.textContent === 'Second track');
		await page.reload();
		assert.equal(await badge.textContent(), '2');
		assert.equal(await page.locator('ol[aria-label="Wishlist in priority order"] li h2').first().textContent(), 'Second track');

		await page.getByRole('button', { name: 'Remove Second track' }).click();
		dialog = page.getByRole('dialog', { name: 'Remove from wishlist?' });
		await page.mouse.click(2, 2);
		await dialog.waitFor({ state: 'hidden' });
		assert.equal(await page.getByText('Second track', { exact: true }).count(), 1);
		await page.getByRole('button', { name: 'Remove Second track' }).click();
		await dialog.getByRole('button', { name: 'Remove', exact: true }).click();
		await page.getByText('Second track', { exact: true }).waitFor({ state: 'detached' });
		await page.waitForFunction(() => document.querySelector('nav.rail a[href="/wishlist"] .count')?.textContent === '1');
		await page.getByRole('button', { name: 'Remove First track' }).click();
		await dialog.getByRole('button', { name: 'Remove', exact: true }).click();
		await page.getByText('First track', { exact: true }).waitFor({ state: 'detached' });
		assert.equal(await badge.count(), 0);
	} finally {
		await page.close();
	}
});

test('the sidebar count follows changes made by another account without reloading', async () => {
	const viewer = await context.newPage();
	const other = await browser.newContext();
	const writer = await other.newPage();
	try {
		const signIn = await other.request.post(`${app.url}/login`, {
			form: { username: 'seconduser', password: 'secondpass', backend: 'subsonic', next: '/' },
			headers: { origin: app.url, accept: 'text/html' },
			maxRedirects: 0
		});
		assert.equal(signIn.status(), 303);
		await viewer.clock.install();
		const initialCheck = viewer.waitForResponse((response) => response.url().endsWith('/api/wishlist') && response.request().method() === 'GET');
		await viewer.goto(`${app.url}/albums/al1`);
		await initialCheck;
		await writer.goto(`${app.url}/wishlist`);
		const badge = viewer.locator('nav.rail a[href="/wishlist"] .count');
		assert.equal(await badge.count(), 0);

		await writer.getByRole('button', { name: 'Add item', exact: true }).click();
		const add = writer.getByRole('dialog', { name: 'Add to wishlist' });
		await add.getByLabel('Name').fill('Shared item');
		await add.getByRole('button', { name: 'Add item' }).click();
		await writer.getByText('Shared item', { exact: true }).waitFor();
		await viewer.clock.fastForward(30_000);
		await viewer.waitForFunction(() => document.querySelector('nav.rail a[href="/wishlist"] .count')?.textContent === '1');
		assert.ok(viewer.url().endsWith('/albums/al1'));

		await writer.getByRole('button', { name: 'Remove Shared item' }).click();
		await writer.getByRole('dialog', { name: 'Remove from wishlist?' }).getByRole('button', { name: 'Remove', exact: true }).click();
		await writer.getByText('Shared item', { exact: true }).waitFor({ state: 'detached' });
		await viewer.evaluate(() => window.dispatchEvent(new Event('focus')));
		await viewer.waitForFunction(() => !document.querySelector('nav.rail a[href="/wishlist"] .count'));
	} finally {
		await viewer.close();
		await other.close();
	}
});
