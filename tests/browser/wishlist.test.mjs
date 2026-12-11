import assert from 'node:assert/strict';
import { test } from 'node:test';
import { app, context, setUpSuite } from './suite.mjs';

setUpSuite();

test('wishlist dialog resets and rows can be reordered and removed', async () => {
	const page = await context.newPage();
	try {
		await page.goto(`${app.url}/wishlist`);
		await page.getByRole('heading', { name: 'No wishlist items yet' }).waitFor();
		await page.getByRole('button', { name: 'Add item', exact: true }).click();
		let dialog = page.getByRole('dialog', { name: 'Add to wishlist' });
		assert.equal(await dialog.getByLabel('Name').evaluate((input) => document.activeElement === input), true);
		await dialog.getByLabel('Name').fill('Discard me');
		await dialog.getByLabel('Type').selectOption('album');
		await dialog.getByLabel('Artist').fill('Discarded artist');
		await dialog.getByRole('button', { name: 'Close' }).click();
		await page.getByRole('button', { name: 'Add item', exact: true }).click();
		assert.equal(await dialog.getByLabel('Name').inputValue(), '');
		assert.equal(await dialog.getByLabel('Type').inputValue(), 'unassigned');
		assert.equal(await dialog.getByLabel('Artist').count(), 0);

		await dialog.getByLabel('Type').selectOption('track');
		await dialog.getByLabel('Name').fill('First track');
		await dialog.getByLabel('Artist').fill('A musician');
		await dialog.getByRole('button', { name: 'Add item' }).click();
		await page.getByText('First track', { exact: true }).waitFor();
		assert.equal(await page.getByText('Albums 0', { exact: true }).count(), 0);
		assert.equal(await page.getByText('A musician', { exact: true }).count(), 1);
		assert.equal(await page.getByText('Added by testuser', { exact: true }).count(), 1);

		await page.getByRole('button', { name: 'Add item', exact: true }).click();
		assert.equal(await dialog.getByLabel('Type').inputValue(), 'unassigned');
		await dialog.getByLabel('Type').selectOption('track');
		await dialog.getByLabel('Name').fill('Second track');
		await dialog.getByRole('button', { name: 'Add item' }).click();
		await page.getByText('Second track', { exact: true }).waitFor();
		await page.getByRole('button', { name: 'Move Second track up' }).click();
		await page.waitForFunction(() => document.querySelector('ol[aria-label="Wishlist in priority order"] li h2')?.textContent === 'Second track');
		await page.reload();
		assert.equal(await page.locator('ol[aria-label="Wishlist in priority order"] li h2').first().textContent(), 'Second track');

		await page.getByRole('button', { name: 'Remove Second track' }).click();
		dialog = page.getByRole('dialog', { name: 'Remove from wishlist?' });
		await dialog.getByRole('button', { name: 'Cancel' }).click();
		assert.equal(await page.getByText('Second track', { exact: true }).count(), 1);
		await page.getByRole('button', { name: 'Remove Second track' }).click();
		await dialog.getByRole('button', { name: 'Remove', exact: true }).click();
		await page.getByText('Second track', { exact: true }).waitFor({ state: 'detached' });
	} finally {
		await page.close();
	}
});
