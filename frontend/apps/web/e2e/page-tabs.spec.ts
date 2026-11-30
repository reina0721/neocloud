import type { Page } from '@playwright/test';
import { expect, test } from '@playwright/test';

async function resetAll(page: Page) {
  await page.goto('/settings/navigation');
  await page.evaluate(() => {
    window.localStorage.removeItem('neocloud.shell');
    window.sessionStorage.removeItem('neocloud.page-tabs');
  });
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-hydrated', 'true');
}

async function enterManagement(page: Page) {
  await page
    .getByRole('navigation', { name: '个人中心导航', exact: true })
    .getByRole('link', { name: '进入管理面板', exact: true })
    .click();
  await expect(page).toHaveURL('/workspace');
}

async function openManagementPage(page: Page, name: string, path: string) {
  await page
    .getByRole('navigation', { name: '主导航', exact: true })
    .getByRole('link', { name, exact: true })
    .click();
  await expect(page).toHaveURL(path);
  await expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeVisible();
}

test('顶部页面标签默认关：不显示标签条', async ({ page }) => {
  await resetAll(page);
  await enterManagement(page);
  await openManagementPage(page, '参考资源', '/reference-resources');
  await expect(page.getByRole('navigation', { name: '页面标签' })).not.toBeVisible();
});

test('开启 顶部页面标签：访问页面显示标签、可切换与关闭', async ({ page }) => {
  await resetAll(page);
  // 设置 → 导航 → 顶部页面标签 = 开。
  await page.goto('/settings/navigation');
  await page.getByRole('heading', { name: '导航' }).first().scrollIntoViewIfNeeded();
  const enabled = page.getByRole('switch', { name: '顶部页面标签' });
  await enabled.focus();
  await page.keyboard.press('Space');
  await expect(enabled).toBeChecked();

  await enterManagement(page);
  await openManagementPage(page, '参考资源', '/reference-resources');
  const strip = page.getByRole('navigation', { name: '页面标签' });
  const resources = strip.getByRole('button', { name: '参考资源', exact: true });
  await expect(resources).toHaveAttribute('aria-current', 'page');

  await openManagementPage(page, '分析', '/analytics');
  const analytics = strip.getByRole('button', { name: '分析', exact: true });
  await expect(analytics).toHaveAttribute('aria-current', 'page');
  await resources.click();
  await expect(page).toHaveURL('/reference-resources');
  await expect(resources).toHaveAttribute('aria-current', 'page');
  await analytics.click();
  await expect(page).toHaveURL('/analytics');

  await strip.getByRole('button', { name: '关闭 参考资源', exact: true }).click();
  await expect(resources).toHaveCount(0);
  await expect(analytics).toHaveAttribute('aria-current', 'page');
  await expect(page).toHaveURL('/analytics');
});

test('关闭当前激活标签按策略导航到最近其他标签（默认 recent）', async ({ page }) => {
  await resetAll(page);
  // 开启标签（导航分类页）。
  await page.goto('/settings/navigation');
  await page.getByRole('heading', { name: '导航' }).first().scrollIntoViewIfNeeded();
  const enabled = page.getByRole('switch', { name: '顶部页面标签' });
  await enabled.focus();
  await page.keyboard.press('Space');
  await expect(enabled).toBeChecked();

  await enterManagement(page);
  await openManagementPage(page, '分析', '/analytics');
  const strip = page.getByRole('navigation', { name: '页面标签' });
  const analytics = strip.getByRole('button', { name: '分析', exact: true });
  await expect(analytics).toHaveAttribute('aria-current', 'page');
  await openManagementPage(page, '参考资源', '/reference-resources');
  const resources = strip.getByRole('button', { name: '参考资源', exact: true });
  await expect(resources).toHaveAttribute('aria-current', 'page');
  await strip.getByRole('button', { name: '关闭 参考资源', exact: true }).click();
  await expect(page).toHaveURL('/analytics');
  await expect(analytics).toHaveAttribute('aria-current', 'page');
  await expect(resources).toHaveCount(0);
});

test('关闭后跳转策略选择器存在并持久化（右邻优先）', async ({ page }) => {
  await resetAll(page);
  await page.goto('/settings/navigation');
  await page.getByRole('heading', { name: '导航' }).first().scrollIntoViewIfNeeded();
  // 选择 右邻优先。
  const select = page.getByRole('combobox', { name: '关闭当前标签后跳转', exact: true });
  await select.click();
  await page.getByRole('option', { name: '右邻优先' }).click();
  await page.waitForTimeout(300);
  // 持久化：重载后仍为 右邻优先。
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-hydrated', 'true');
  await page.getByRole('heading', { name: '导航' }).first().scrollIntoViewIfNeeded();
  await expect(select).toContainText('右邻优先');
});

test('恢复上次打开的标签：重载后标签保持（默认关时清除）', async ({ page }) => {
  await resetAll(page);
  // 开启 顶部页面标签 + 恢复上次打开的标签。
  await page.goto('/settings/navigation');
  await page.getByRole('heading', { name: '导航' }).first().scrollIntoViewIfNeeded();
  for (const label of ['顶部页面标签', '恢复上次打开的标签']) {
    const sw = page.getByRole('switch', { name: label });
    await sw.focus();
    await page.keyboard.press('Space');
    await expect(sw).toBeChecked();
  }
  await enterManagement(page);
  await openManagementPage(page, '参考资源', '/reference-resources');
  const strip = page.getByRole('navigation', { name: '页面标签' });
  const resources = strip.getByRole('button', { name: '参考资源', exact: true });
  await expect(resources).toHaveAttribute('aria-current', 'page');
  await openManagementPage(page, '分析', '/analytics');
  const analytics = strip.getByRole('button', { name: '分析', exact: true });
  await expect(analytics).toHaveAttribute('aria-current', 'page');
  // 重载 → 两个标签都恢复。
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-hydrated', 'true');
  await expect(resources).toBeVisible();
  await expect(analytics).toHaveAttribute('aria-current', 'page');
});
