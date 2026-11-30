import { expect, test } from '@playwright/test';

test('最近访问记录：页面入口导航写入 workbench recents（LRU 去重）', async ({ page }) => {
  // 清空 workbench（保持确定性）。
  await page.goto('/settings');
  await page.evaluate(() => window.localStorage.removeItem('neocloud.workbench'));
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-hydrated', 'true');

  // 访问两个页面入口（设置 + 参考资源）。
  await page.goto('/settings');
  await expect(page.locator('html')).toHaveAttribute('data-hydrated', 'true');
  await expect(page.getByRole('heading', { level: 1, name: '外观', exact: true })).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('neocloud.workbench')))
    .toContain('"/settings"');
  await page.goto('/reference-resources');
  await expect(page.locator('html')).toHaveAttribute('data-hydrated', 'true');
  await expect(
    page.getByRole('heading', { level: 1, name: '参考资源', exact: true }),
  ).toBeVisible();

  // workbench localStorage：recents 含最近访问（reference-resources 在前）。
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('neocloud.workbench')))
    .toContain('"/reference-resources"');
  // state-foundation 持久化信封：{ state: {...}, version }。
  const workbench = await page.evaluate(() => {
    const raw = window.localStorage.getItem('neocloud.workbench');
    return raw
      ? (JSON.parse(raw) as { state?: { recents?: Array<{ pathname: string; title: string }> } })
      : null;
  });
  expect(workbench?.state).not.toBeNull();
  const recents = workbench?.state?.recents ?? [];
  const pathnames = recents.map((entry) => entry.pathname);
  expect(pathnames).toContain('/settings');
  expect(pathnames).toContain('/reference-resources');
  expect(pathnames[0]).toBe('/reference-resources'); // 最近在前
  expect(recents[0]?.title.length ?? 0).toBeGreaterThan(0); // 标题非空（i18n 解析）

  await page.goto('/');
  const recentPages = page.locator('#workbench-recents');
  await expect(recentPages.getByRole('link', { name: '个人偏好', exact: true })).toHaveAttribute(
    'href',
    '/settings',
  );
  await recentPages.getByRole('link', { name: '参考资源', exact: true }).click();
  for (const [index, id] of ['resource-alpha', 'resource-beta'].entries()) {
    const href = `/reference-resources/detail?id=${id}`;
    await page.getByRole('link', { name: '查看', exact: true }).nth(index).click();
    await expect(page).toHaveURL(href);
    await expect
      .poll(() => page.evaluate(() => localStorage.getItem('neocloud.workbench')))
      .toContain(`"${href}"`);
    await page.goBack();
  }
  await page.goto('/');
  const details = recentPages.getByRole('link', { name: '参考资源详情', exact: true });
  await expect(details).toHaveCount(2);
  await expect(details.first()).toHaveAttribute(
    'href',
    '/reference-resources/detail?id=resource-beta',
  );
  await expect(details.last()).toHaveAttribute(
    'href',
    '/reference-resources/detail?id=resource-alpha',
  );
});
