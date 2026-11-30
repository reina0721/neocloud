import { test, expect, type Page } from './preview-test';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { readPreviewAccess, fileCollectionAction } from './reading-fixture';

test.use({ actionTimeout: 15_000 });
async function login(page: Page) {
  const access = JSON.parse(
    (await readFile(resolve(__dirname, readPreviewAccess().path), 'utf8')).replace(/^\uFEFF/, ''),
  ) as { username: string; password: string };
  await page.goto('/login?returnTo=%2Fhome');
  await page.getByLabel('邮箱', { exact: true }).fill(access.username);
  await page.getByLabel('密码', { exact: true }).fill(access.password);
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(page).toHaveURL(/\/home$/);
}
async function api(
  page: Page,
  path: string,
  method = 'GET',
  body?: unknown,
): Promise<Record<string, unknown>> {
  const response = await page.evaluate(
    async ({ path, method, body }) => {
      const csrf = (await (
        await fetch('/api/console/v1/auth/csrf', { credentials: 'include', cache: 'no-store' })
      ).json()) as { token: string };
      const response = await fetch('/api/console/v1/native/files' + path, {
        method,
        credentials: 'include',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf.token },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return { status: response.status, value: (await response.json()) as Record<string, unknown> };
    },
    { path, method, body },
  );
  expect(response.status, method + ' ' + path).toBe(200);
  return response.value;
}

async function fixture(page: Page) {
  const suffix = randomUUID().slice(0, 8),
    root = await api(page, '/folders', 'POST', { name: '浏览-' + suffix, parentId: '' }),
    from = await api(page, '/folders', 'POST', { name: '源-' + suffix, parentId: root.id }),
    dest = await api(page, '/folders', 'POST', { name: '目标-' + suffix, parentId: root.id });
  const file = await api(page, '/text', 'POST', {
    name: 'a-' + suffix + '.txt',
    parentId: from.id,
    text: 'hello',
    key: randomUUID(),
  });
  return { suffix, root, from, dest, file };
}
const row = (page: Page, id: unknown) => page.locator('[data-file-item="' + String(id) + '"]');
async function up(page: Page) {
  await page.getByRole('button', { name: '上级目录', exact: true }).click();
  await expect(page.locator('section[aria-busy]')).toHaveAttribute('aria-busy', 'false');
}
async function open(page: Page, name: unknown) {
  await page.getByRole('button', { name: String(name), exact: true }).click();
  await expect(page.getByRole('region', { name: String(name), exact: true })).toHaveAttribute(
    'aria-busy',
    'false',
  );
}
async function choose(page: Page, name: unknown) {
  await page
    .getByRole('button', { name: String(name), exact: true })
    .click({ modifiers: ['Control'] });
}

test('紧凑导航、路径、搜索及选择菜单真实可用', async ({ page, context }, info) => {
  await login(page);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const f = await fixture(page);
  await page.goto('/home?parent=' + String(f.from.id));
  await expect(row(page, f.file.id)).toBeVisible();
  await page.getByRole('button', { name: '视图', exact: true }).click();
  await page.getByRole('menuitemradio', { name: '列表', exact: true }).click();
  const table = page.getByRole('table', { name: String(f.from.name), exact: true });
  await expect(table).toBeVisible();
  const size = table.getByRole('columnheader').filter({
    has: page.getByRole('button', { name: '大小', exact: true }),
  });
  await size.getByRole('button', { name: '大小', exact: true }).click();
  await fileCollectionAction(page, '降序', 'menuitemradio');
  await expect(size).toHaveAttribute('aria-sort', 'descending');
  await fileCollectionAction(page, '复制当前路径');
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe('/' + String(f.root.name) + '/' + String(f.from.name));
  await page.getByRole('button', { name: '完整目录路径', exact: true }).click();
  await page
    .getByRole('menu', { name: '完整目录路径', exact: true })
    .getByRole('menuitem', { name: String(f.root.name), exact: true })
    .click();
  await expect(row(page, f.from.id)).toBeVisible();
  await fileCollectionAction(page, '全选');
  const selection = page.getByRole('region', { name: '选择操作', exact: true });
  await expect(selection.getByText('已选择 2 项', { exact: true })).toBeVisible();
  await fileCollectionAction(page, '反选本页');
  await expect(selection).toHaveCount(0);
  await choose(page, f.from.name);
  await fileCollectionAction(page, '反选本页');
  await expect(row(page, f.dest.id).getByRole('checkbox')).toBeChecked();
  await expect(row(page, f.from.id).getByRole('checkbox')).not.toBeChecked();
  await fileCollectionAction(page, '取消选择');
  await open(page, f.from.name);
  await choose(page, f.file.name);
  await expect(selection).toContainText(/已选择 1 项\s*·\s*5 B/);
  const search = page.getByRole('searchbox', { name: '搜索文件', exact: true });
  await search.fill('未提交草稿');
  await search.press('Escape');
  await expect(search).toHaveValue('');
  await expect(page.locator('#main-content')).toBeFocused();
  await search.fill(String(f.file.name));
  await search.press('Enter');
  await expect(page).toHaveURL(/search=/);
  await expect(page.getByText(/全部自有文件 · 共 1 项/)).toBeVisible();
  await page
    .locator('[data-file-workspace-search]')
    .getByRole('button', { name: '清空', exact: true })
    .click();
  await expect(page).not.toHaveURL(/search=/);
  await page.locator('#main-content').focus();
  await expect(page.getByRole('button', { name: '上级目录', exact: true })).toBeEnabled();
  await page.keyboard.press('Alt+ArrowUp');
  await expect(row(page, f.dest.id)).toBeVisible();
  await page.screenshot({ path: info.outputPath('explorer-desktop.png'), fullPage: false });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('button', { name: '文件导航', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: '回收站', exact: true })).toHaveCount(0);
  const mainTop = await page
    .locator('#main-content')
    .evaluate((e) => e.getBoundingClientRect().top);
  const headerBottom = await page
    .locator('[data-file-workspace-header]')
    .evaluate((e) => e.getBoundingClientRect().bottom);
  await expect(page.getByRole('navigation', { name: '按文件类型浏览', exact: true })).toBeHidden();
  await expect(page.getByRole('button', { name: '按文件类型浏览', exact: true })).toBeVisible();
  await expect(page.getByRole('navigation', { name: '主要目的地', exact: true })).toBeVisible();
  expect(mainTop).toBeGreaterThanOrEqual(headerBottom);
  expect(mainTop - headerBottom).toBeLessThanOrEqual(24);
  await page.screenshot({ path: info.outputPath('explorer-mobile.png'), fullPage: false });
  await page.getByRole('button', { name: '文件导航', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '文件导航', exact: true })).toBeVisible();
  await page.getByRole('dialog').getByRole('link', { name: '图片', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page).toHaveURL(/category=image/);
  await expect(page.locator('#main-content')).toBeFocused();
  await page.getByRole('button', { name: '文件导航', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('#main-content')).toBeFocused();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    .toBe(true);
});

test('文件右键在单项与多选间切换，并支持各视图与两级键盘焦点', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await login(page);
  const f = await fixture(page);
  const third = await api(page, '/text', 'POST', {
    name: '单项-' + f.suffix + '.txt',
    parentId: f.root.id,
    text: '第三项',
    key: randomUUID(),
  });
  await page.goto('/home?parent=' + String(f.root.id));
  const selectView = async (label: string) => {
    await page.getByRole('button', { name: '视图', exact: true }).click();
    await page.getByRole('menuitemradio', { name: label, exact: true }).click();
  };
  await selectView('列表');
  const checkbox = (name: unknown) =>
    page.getByRole('checkbox', { name: '选择 ' + String(name), exact: true });
  const first = page.getByRole('button', { name: String(f.from.name), exact: true });
  await row(page, f.from.id).click({ position: { x: 2, y: 8 } });
  await expect(first).toBeFocused();
  await expect(checkbox(f.from.name)).toBeChecked();
  await checkbox(f.dest.name).press('Space');
  await expect(checkbox(f.dest.name)).toBeChecked();
  const firstActions = String(f.from.name) + ' 的操作';
  await first.click({ button: 'right' });
  const batch = page.getByRole('menu', { name: '已选择 2 项', exact: true });
  await expect(batch.getByRole('menuitem', { name: '移动', exact: true })).toBeVisible();
  await expect(batch.getByRole('menuitem', { name: '重命名', exact: true })).toHaveCount(0);
  await expect(batch.getByRole('menuitem', { name: '分享', exact: true })).toHaveCount(0);
  await expect(batch.getByRole('menuitem', { name: '创建 ZIP 压缩包', exact: true })).toHaveCount(
    0,
  );
  const batchArchives = batch.getByRole('menuitem', { name: '归档与链接', exact: true });
  await batchArchives.press('ArrowRight');
  const batchArchiveMenu = page.getByRole('menu', { name: '归档与链接', exact: true });
  await expect(
    batchArchiveMenu.getByRole('menuitem', { name: '创建 ZIP 压缩包', exact: true }),
  ).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(batchArchiveMenu).toBeHidden();
  await expect(batchArchives).toBeFocused();
  await page.mouse.click(8, 8);
  await expect(batch).toBeHidden();
  await expect(checkbox(f.from.name)).toBeChecked();
  await expect(checkbox(f.dest.name)).toBeChecked();
  await first.click({ button: 'right' });
  await batch.getByRole('menuitem', { name: '复制到剪贴板', exact: true }).click();
  await expect(page.getByRole('region', { name: '已复制 2 项', exact: true })).toBeVisible();

  const dots = page.getByRole('button', { name: firstActions, exact: true });
  await dots.click();
  const item = page.getByRole('menu', { name: firstActions, exact: true });
  await expect(item.getByRole('menuitem', { name: '重命名', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dots).toBeFocused();
  await expect(checkbox(f.from.name)).toBeChecked();
  await expect(checkbox(f.dest.name)).toBeChecked();

  const title = page.getByRole('button', { name: String(third.name), exact: true });
  const single = page.getByRole('menu', { name: String(third.name) + ' 的操作', exact: true });
  const anchor = await title.boundingBox();
  if (!anchor) throw new Error('第三项文件名没有布局位置');
  await title.click({ button: 'right', position: { x: 8, y: 8 } });
  await expect(single).toBeVisible();
  const anchoredMenu = await single.boundingBox();
  if (!anchoredMenu) throw new Error('文件菜单没有布局位置');
  expect(Math.abs(anchoredMenu.x - (anchor.x + 8))).toBeLessThan(24);
  await page.mouse.click(8, 8);
  await expect(single).toBeHidden();
  await expect(title).toBeFocused();
  await expect(checkbox(f.from.name)).not.toBeChecked();
  await expect(checkbox(f.dest.name)).not.toBeChecked();
  await expect(checkbox(third.name)).toBeChecked();

  await title.press('Shift+F10');
  await expect(single.getByRole('menuitem', { name: '打开', exact: true })).toBeFocused();
  const branch = single.getByRole('menuitem', { name: '详情与版本', exact: true });
  await branch.press('ArrowRight');
  const child = page.getByRole('menu', { name: '详情与版本', exact: true });
  await expect(child.getByRole('menuitem', { name: '属性', exact: true })).toBeFocused();
  await expect(child.getByRole('menuitemradio')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(child).toBeHidden();
  await expect(branch).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(single).toBeHidden();
  await expect(title).toBeFocused();

  await title.press('ContextMenu');
  await expect(single).toBeVisible();
  await branch.press('ArrowRight');
  await expect(child).toBeVisible();
  await page.keyboard.press('ArrowLeft');
  await expect(child).toBeHidden();
  await expect(branch).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(title).toBeFocused();

  const itemRow = row(page, third.id);
  const rowBounds = await itemRow.boundingBox();
  if (!rowBounds) throw new Error('文件行没有布局位置');
  await itemRow.click({ button: 'right', position: { x: rowBounds.width - 2, y: 8 } });
  await expect(single).toBeVisible();
  const menuAtEdge = await single.boundingBox();
  if (!menuAtEdge) throw new Error('右边缘的文件菜单没有布局位置');
  expect(menuAtEdge.x + menuAtEdge.width).toBeLessThanOrEqual(1280);
  await branch.press('ArrowRight');
  await expect(child).toBeVisible();
  const childAtEdge = await child.boundingBox();
  if (!childAtEdge) throw new Error('右边缘的文件子菜单没有布局位置');
  expect(childAtEdge.x).toBeGreaterThanOrEqual(0);
  expect(childAtEdge.x + childAtEdge.width).toBeLessThanOrEqual(1280);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(single).toBeHidden();

  for (const [label, view] of [
    ['网格', 'grid'],
    ['画廊', 'gallery'],
  ]) {
    await selectView(label);
    await expect(row(page, third.id)).toHaveAttribute('data-file-view', view);
    await title.click({ button: 'right' });
    await expect(single.getByRole('menuitem', { name: '下载', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(title).toBeFocused();
  }
});

test.describe('触屏文件操作', () => {
  test.use({ hasTouch: true });

  test('窄屏可通过三点菜单点击动作子菜单', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await login(page);
    const f = await fixture(page);
    await page.goto('/home?parent=' + String(f.from.id));
    const actionsName = String(f.file.name) + ' 的操作';
    const dots = page.getByRole('button', { name: actionsName, exact: true });
    await dots.tap();
    const menu = page.getByRole('menu', { name: actionsName, exact: true });
    await menu.getByRole('menuitem', { name: '详情与版本', exact: true }).tap();
    const child = page.getByRole('menu', { name: '详情与版本', exact: true });
    await expect(child).toBeVisible();
    const bounds = await child.boundingBox();
    if (!bounds) throw new Error('窄屏子菜单没有布局位置');
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(390);
    await child.getByRole('menuitem', { name: '属性', exact: true }).tap();
    await expect(
      page.getByRole('dialog', { name: String(f.file.name), exact: true }),
    ).toBeVisible();
    await expect(menu).toBeHidden();
  });
});

test('复制待处理跨目录使用新名称，冲突不覆盖且可取消', async ({ page }, info) => {
  await login(page);
  const f = await fixture(page);
  await page.goto('/home?parent=' + String(f.from.id));
  await expect(row(page, f.file.id)).toBeVisible();
  await row(page, f.file.id).click({ button: 'right' });
  await page.getByRole('menuitem', { name: '复制到剪贴板', exact: true }).click();
  await expect(page.getByRole('region', { name: '已复制 1 项', exact: true })).toBeVisible();
  await api(page, '/' + String(f.file.id), 'PATCH', { name: 'renamed-' + f.suffix + '.txt' });
  await up(page);
  await open(page, f.dest.name);
  await page.getByRole('button', { name: '粘贴到当前目录', exact: true }).click();
  await expect(page.getByText('已完成 1 项', { exact: true })).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'renamed-' + f.suffix + '.txt', exact: true }),
  ).toBeVisible();
  const files = (await api(page, '?parent=' + String(f.dest.id))).items as {
    id: string;
    name: string;
  }[];
  expect(files).toHaveLength(1);
  expect(files[0]?.id).not.toBe(f.file.id);
  expect((await api(page, '/' + String(f.file.id))).entry).toMatchObject({ parentId: f.from.id });
  await up(page);
  await open(page, f.from.name);
  await choose(page, 'renamed-' + f.suffix + '.txt');
  await page.locator('#main-content').focus();
  await page.keyboard.press('Control+c');
  await up(page);
  await open(page, f.dest.name);
  await page.locator('#main-content').focus();
  await page.keyboard.press('Control+v');
  await expect(page.locator('#main-content').getByRole('alert')).toContainText(
    'renamed-' + f.suffix + '.txt',
  );
  expect((await api(page, '?parent=' + String(f.dest.id))).items as unknown[]).toHaveLength(1);
  await page.screenshot({ path: info.outputPath('clipboard-conflict.png'), fullPage: false });
  await page.getByRole('button', { name: '清空剪贴板', exact: true }).click();
  await expect(page.getByRole('region', { name: '已复制 1 项', exact: true })).toHaveCount(0);
});

test('批量剪切部分成功保留失败项，刷新清空与输入快捷键隔离', async ({ page }, info) => {
  await login(page);
  const f = await fixture(page),
    second = await api(page, '/text', 'POST', {
      name: 'b-' + f.suffix + '.txt',
      parentId: f.from.id,
      text: 'second',
      key: randomUUID(),
    });
  await api(page, '/text', 'POST', {
    name: second.name,
    parentId: f.dest.id,
    text: 'conflict-original',
    key: randomUUID(),
  });
  await page.goto('/home?parent=' + String(f.from.id));
  await expect(row(page, second.id)).toBeVisible();
  await choose(page, f.file.name);
  await choose(page, second.name);
  await page.locator('#main-content').focus();
  await page.keyboard.press('Control+x');
  await expect(row(page, f.file.id)).toHaveAttribute('data-file-cut', 'true');
  await expect(page.getByRole('region', { name: '已剪切 2 项', exact: true })).toBeVisible();
  await up(page);
  await open(page, f.dest.name);
  await page.getByRole('button', { name: '粘贴到当前目录', exact: true }).click();
  await expect(page.locator('#main-content').getByRole('alert')).toContainText(String(second.name));
  await expect(page.getByText('已完成 1 项', { exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: '已剪切 1 项', exact: true })).toBeVisible();
  expect((await api(page, '/' + String(f.file.id))).entry).toMatchObject({ parentId: f.dest.id });
  expect((await api(page, '/' + String(second.id))).entry).toMatchObject({ parentId: f.from.id });
  await page.screenshot({ path: info.outputPath('clipboard-partial.png'), fullPage: false });
  const search = page.getByRole('searchbox', { name: '搜索文件', exact: true });
  await search.fill('草稿');
  await search.press('Control+x');
  await expect(page.getByRole('region', { name: '已剪切 1 项', exact: true })).toBeVisible();
  await search.press('Escape');
  await page.reload();
  await expect(page.getByRole('region', { name: /已剪切/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: String(f.file.name), exact: true })).toBeVisible();
  await choose(page, f.file.name);
  await fileCollectionAction(page, '复制到剪贴板');
  await fileCollectionAction(page, '高级搜索');
  await page.keyboard.press('Control+v');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: '取消', exact: true }).click();
  await expect(page.getByRole('region', { name: '已复制 1 项', exact: true })).toBeVisible();
  await api(page, '/' + String(f.file.id) + '/trash', 'POST');
  await page.getByRole('button', { name: '粘贴到当前目录', exact: true }).click();
  await expect(page.getByText('文件或目录不存在，或已移入回收站。', { exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: '已复制 1 项', exact: true })).toBeVisible();
});

test('空目录直接上传复用真实队列，筛选空结果不伪装为空目录', async ({ page, context }) => {
  await login(page);
  const f = await fixture(page);
  await page.goto('/home?parent=' + String(f.dest.id));
  await expect(
    page.getByRole('region', { name: String(f.dest.name), exact: true }),
  ).toHaveAttribute('aria-busy', 'false');
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.evaluate(async () => {
    await navigator.clipboard.writeText('native clipboard remains available');
    document.addEventListener(
      'paste',
      () => {
        document.documentElement.dataset.nativePasteObserved = 'true';
      },
      { once: true },
    );
  });
  await page.locator('#main-content').focus();
  await page.keyboard.press('Control+v');
  await expect(page.locator('html')).toHaveAttribute('data-native-paste-observed', 'true');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '上传文件', exact: true }).click();
  await (
    await chooser
  ).setFiles({
    name: 'empty-action-' + f.suffix + '.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('real uploaded content'),
  });
  await expect(
    page.getByRole('button', { name: 'empty-action-' + f.suffix + '.txt', exact: true }),
  ).toBeVisible();
  if (!(await page.getByRole('dialog', { name: '上传队列', exact: true }).isVisible()))
    await page.getByRole('button', { name: /^上传队列/ }).click();
  await expect(page.getByText('上传完成', { exact: true })).toHaveCount(1);
  await page
    .getByRole('dialog', { name: '上传队列', exact: true })
    .getByRole('button', { name: '关闭', exact: true })
    .click();
  const search = page.getByRole('searchbox', { name: '搜索文件', exact: true });
  await search.fill('no-match-' + f.suffix);
  await search.press('Enter');
  await expect(page.getByText('没有找到文件', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '上传文件', exact: true })).toHaveCount(0);
});
