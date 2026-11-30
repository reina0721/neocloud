import type { Page } from '@playwright/test';
import { expect, test } from '@playwright/test';

async function resetAll(page: Page) {
  await page.goto('/settings/data-display');
  await page.evaluate(() => {
    window.localStorage.removeItem('neocloud.shell');
    window.localStorage.removeItem('neocloud.page-archetypes.column-layout');
  });
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-hydrated', 'true');
}

async function openColumnSettings(page: Page) {
  const trigger = page.getByRole('button', { name: '列设置', exact: true });
  await trigger.click();
  const dialog = page.getByRole('alertdialog', { name: '列设置', exact: true });
  await expect(dialog).toBeVisible();
  return dialog;
}

test('列设置：隐藏"状态"列后立即消失', async ({ page }) => {
  await resetAll(page);
  await page.goto('/page-archetypes/resource-list');
  const dialog = await openColumnSettings(page);
  const status = dialog.getByRole('checkbox', { name: '状态', exact: true });
  await expect(status).toBeChecked();
  await status.click();
  await expect(status).not.toBeChecked();
  await dialog.getByRole('button', { name: '确认' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('columnheader', { name: '状态' })).not.toBeVisible();
});

test('列设置持久化：隐藏"状态"列后重载仍隐藏', async ({ page }) => {
  await resetAll(page);
  await page.goto('/page-archetypes/resource-list');
  const dialog = await openColumnSettings(page);
  await dialog.getByRole('checkbox', { name: '状态', exact: true }).click();
  await dialog.getByRole('button', { name: '确认' }).click();
  await expect(dialog).toHaveCount(0);
  await page.reload();
  const reopened = await openColumnSettings(page);
  await expect(reopened.getByRole('checkbox', { name: '状态', exact: true })).not.toBeChecked();
  await reopened.getByRole('button', { name: '确认' }).click();
  await expect(reopened).toHaveCount(0);
  await expect(page.getByRole('columnheader', { name: '状态' })).not.toBeVisible();
});
