import type { Page } from '@playwright/test';
import { expect, test } from '@playwright/test';

const sourceTop = 800;

async function resetPreferences(page: Page) {
  await page.goto('/settings/navigation');
  await page.evaluate(() => window.localStorage.removeItem('neocloud.shell'));
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-hydrated', 'true');
}

async function spaToSettings(page: Page) {
  const nav = page.getByRole('navigation', { name: '主导航' });
  await nav.getByRole('link', { name: '个人偏好', exact: true }).click();
  await page.waitForURL(/\/settings$/);
  await expect(page.getByRole('radiogroup', { name: '主题模式', exact: true })).toBeVisible();
}

async function openScrollableSource(page: Page) {
  await page.goto('/page-archetypes/resource-list');
  await expect(page.locator('html')).toHaveAttribute('data-hydrated', 'true');
  await expect(page.getByRole('grid').getByRole('row')).toHaveCount(21);
}

function documentScrollTop(page: Page) {
  return page.evaluate(() => window.scrollY);
}

async function scrollSource(page: Page) {
  await page.evaluate((top) => window.scrollTo({ top, behavior: 'instant' }), sourceTop);
  await expect.poll(() => documentScrollTop(page)).toBe(sourceTop);
}

test('跳转后自动滚顶默认开：长页滚下后导航到设置 → 回到顶部', async ({ page }) => {
  await resetPreferences(page);
  await openScrollableSource(page);
  await scrollSource(page);
  await spaToSettings(page);
  await expect.poll(() => documentScrollTop(page)).toBe(0);
});

for (const crossingShell of [false, true]) {
  test(`关闭跳转后自动滚顶：${crossingShell ? '进入个人偏好' : '在管理壳内导航'}后保持长页位置`, async ({
    page,
  }) => {
    await resetPreferences(page);
    const scrollPref = page.getByRole('switch', { name: '跳转后自动滚动到顶部' });
    await scrollPref.press('Space');
    await expect(scrollPref).not.toBeChecked();

    await openScrollableSource(page);
    const nav = page.getByRole('navigation', { name: '主导航' });
    if (!crossingShell) {
      await nav.getByRole('button', { name: '展开或收起UI Elements', exact: true }).click();
    }
    await scrollSource(page);

    if (crossingShell) {
      await spaToSettings(page);
    } else {
      await nav.getByRole('link', { name: '表单控件', exact: true }).click();
      await page.waitForURL(/\/ui-elements\/forms$/);
      await expect(page.getByText('DatePicker', { exact: true })).toBeVisible();
    }
    await expect.poll(() => documentScrollTop(page)).toBe(sourceTop);
  });
}
