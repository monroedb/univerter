/**
 * Settings panel (the gear in the top bar): it opens, a change applies at once and is still there after a reload,
 * and Esc closes it and puts focus back on the gear. ⌘K from inside Settings closes it before the converter search
 * opens, so the converter picked there isn't left covered by Settings.
 */
import { expect, test } from '@playwright/test';

test('settings: open, change, reload, still there; Esc closes', async ({ page }) => {
	await page.goto('/');
	const gear = page.getByRole('button', { name: 'Settings' });
	const dialog = page.getByRole('dialog', { name: /Settings/ });

	await gear.click();
	await expect(dialog).toBeVisible();
	await expect(page.getByRole('searchbox', { name: 'Search settings' })).toBeFocused();

	const autoDownload = dialog.getByRole('switch', { name: "Download each file when it's done" });
	await expect(autoDownload).toHaveAttribute('aria-checked', 'false');
	await autoDownload.click();
	await expect(autoDownload).toHaveAttribute('aria-checked', 'true');
	await dialog.getByRole('combobox', { name: 'Files at once' }).selectOption('2');

	await page.reload();
	await gear.click();
	await expect(dialog.getByRole('switch', { name: "Download each file when it's done" })).toHaveAttribute('aria-checked', 'true');
	await expect(dialog.getByRole('combobox', { name: 'Files at once' })).toHaveValue('2');

	await page.keyboard.press('Escape');
	await expect(dialog).toBeHidden();
	await expect(gear).toBeFocused();
});

test('settings: ⌘K closes Settings and opens the converter search', async ({ page }) => {
	await page.goto('/');
	const dialog = page.getByRole('dialog', { name: /Settings/ });
	await page.getByRole('button', { name: 'Settings' }).click();
	await expect(dialog).toBeVisible();

	await page.keyboard.press('ControlOrMeta+k');
	const palette = page.getByRole('dialog', { name: 'Search converters' });
	await expect(palette).toBeVisible();
	await expect(dialog).toBeHidden();
	await expect(palette.getByRole('combobox')).toBeFocused();

	await palette.getByRole('combobox').fill('heic jpg');
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(/\/convert\/heic-to-jpg\/$/);
	await expect(palette).toBeHidden();
	await expect(dialog).toBeHidden();
});
