import { saveEvidenceScreenshot } from './evidence-screenshot';
import { waitForVisualReadiness } from './visual-readiness';
import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { defaultPreferences, PREFERENCES_VERSION } from '@neocloud/surface/preferences-model';

async function setup(page: Page, pinned = true) {
  await page.addInitScript(
    ({ preferences, version, pinned }) => {
      if (localStorage.getItem('neocloud.shell')) return;
      localStorage.setItem(
        'neocloud.shell',
        JSON.stringify({
          version,
          state: {
            preferences: {
              ...preferences,
              navigation: {
                ...preferences.navigation,
                pageTabsEnabled: true,
                pageTabsPinned: pinned,
              },
            },
          },
        }),
      );
    },
    { preferences: defaultPreferences, version: PREFERENCES_VERSION, pinned },
  );
}

const personalMenu = (page: Page) =>
  page.getByRole('button', { name: '打开个人菜单', exact: true });
const personalDrawer = (page: Page) => page.getByRole('dialog', { name: '个人中心', exact: true });

async function chooseCategory(page: Page, name: string, heading = name) {
  const mobile = (page.viewportSize()?.width ?? 0) < 1024;
  const drawer = personalDrawer(page);
  if (mobile) {
    await personalMenu(page).click();
    await expect(drawer).toBeVisible();
  }
  const nav = (mobile ? drawer : page).getByRole('navigation', {
    name: '个人中心导航',
    exact: true,
  });
  await expect(nav).toBeVisible();
  const link = nav.getByRole('link', { name, exact: true });
  if (!(await link.isVisible()))
    await nav.getByRole('button', { name: '更多界面选项', exact: true }).click();
  await link.click();
  if (mobile) await expect(drawer).not.toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: heading, exact: true })).toBeVisible();
}

for (const width of [1440, 390, 320]) {
  for (const language of ['zh-CN', 'en']) {
    test(`Theme tiles adapt while retaining pointer, keyboard and persistence: ${width}, ${language}`, async ({
      browser,
    }) => {
      const context = await browser.newContext({
        viewport: { width, height: 900 },
        colorScheme: 'light',
        hasTouch: width < 768,
      });
      const page = await context.newPage();
      if (language === 'en') {
        await page.goto('/settings/locale');
        await page
          .getByRole('radiogroup', { name: '界面语言' })
          .getByText('English', { exact: true })
          .click();
      }
      await page.goto('/settings');
      const group = page.getByRole('radiogroup', {
        name: language === 'en' ? 'Theme mode' : '主题模式',
        exact: true,
      });
      const names: readonly [string, string, string] =
        language === 'en'
          ? ['Light theme', 'Dark theme', 'Follow system']
          : ['浅色主题', '深色主题', '跟随系统'];
      await expect(group.getByRole('radio')).toHaveCount(3);
      await expect(group).toHaveAccessibleDescription(
        language === 'en'
          ? 'Switch to light, dark, or system; preview takes effect immediately.'
          : '切换浅色、深色或跟随系统，立即预览。',
      );
      const boxes = await group
        .locator('label')
        .filter({ has: page.getByRole('radio') })
        .evaluateAll((es) =>
          es.map((e) => {
            const r = e.getBoundingClientRect();
            return { x: r.x, y: r.y, width: r.width, height: r.height };
          }),
        );
      expect(boxes).toHaveLength(3);
      const firstBox = boxes[0];
      if (!firstBox) throw new Error('Theme tiles missing');
      for (const box of boxes) {
        if (width >= 768) expect(Math.abs(box.y - firstBox.y)).toBeLessThan(1);
        else expect(Math.abs(box.x - firstBox.x)).toBeLessThan(1);
        expect(box.width).toBeGreaterThanOrEqual(44);
        expect(box.height).toBeGreaterThanOrEqual(44);
      }
      if (width < 768) {
        for (let index = 1; index < boxes.length; index++) {
          const previous = boxes[index - 1];
          const current = boxes[index];
          if (!previous || !current) throw new Error('Theme choice missing');
          expect(current.y).toBeGreaterThanOrEqual(previous.y + previous.height);
        }
      }
      const dark = group.getByRole('radio', { name: names[1], exact: true });
      const darkIcon = group
        .locator('label')
        .filter({ has: page.getByRole('radio', { name: names[1], exact: true }) })
        .locator('.ui-choice-icon svg');
      if (width < 768) await darkIcon.tap();
      else await darkIcon.click();
      await expect(dark).toBeChecked();
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
      expect(
        (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze())
          .violations,
      ).toEqual([]);
      await saveEvidenceScreenshot(page, {
        animations: 'disabled',
        path: `semantic-final/theme-tiles-${width}-${language}-dark.png`,
      });
      await dark.focus();
      await page.keyboard.press('ArrowRight');
      const system = group.getByRole('radio', { name: names[2], exact: true });
      await expect(system).toBeChecked();
      const light = group.getByRole('radio', { name: names[0], exact: true });
      await group
        .locator('label')
        .filter({ has: page.getByRole('radio', { name: names[0], exact: true }) })
        .click({ position: { x: 4, y: 4 } });
      await expect(light).toBeChecked();
      await page.reload();
      await expect(light).toBeChecked();
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
      await group
        .locator('label')
        .filter({ has: page.getByRole('radio', { name: names[2], exact: true }) })
        .click();
      await expect(system).toBeChecked();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
      await page.getByRole('heading', { level: 1 }).click();
      await saveEvidenceScreenshot(page, {
        animations: 'disabled',
        path: `semantic-final/theme-tiles-${width}-${language}-system.png`,
      });
      await context.close();
    });
  }
}

test('Choice tiles authority retains disabled state and keyboard focus on the card', async ({
  page,
}) => {
  await page.goto('/ui-elements/forms#element-radiogroupfield');
  const group = page.getByRole('radiogroup', { name: '图标选择卡片', exact: true });
  const disabled = group.getByRole('radio', { name: '自动执行', exact: true });
  await expect(disabled).toBeDisabled();
  const observe = group.getByRole('radio', { name: '仅观察', exact: true });
  await observe.click();
  await expect(observe).toBeChecked();
  await observe.focus();
  await page.keyboard.press('ArrowRight');
  const guided = group.getByRole('radio', { name: '引导执行', exact: true });
  await expect(guided).toBeChecked();
  await expect(guided).toBeFocused();
  await expect(
    group.locator('label').filter({
      has: page.getByRole('radio', { name: '引导执行', exact: true }),
    }),
  ).toHaveCSS('outline-style', 'solid');
  await page.keyboard.press('ArrowRight');
  await expect(observe).toBeChecked();
  expect(
    (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze())
      .violations,
  ).toEqual([]);
});

async function expectSwitchGeometry(page: Page) {
  await expect
    .poll(() =>
      page.locator('.ui-switch').evaluateAll((controls) =>
        controls.every((control) => {
          const thumb = control.querySelector('.ui-switch-thumb');
          if (!thumb) return false;
          const track = control.getBoundingClientRect();
          const circle = thumb.getBoundingClientRect();
          const selected = control.querySelector('input')?.checked === true;
          const rtl = getComputedStyle(control).direction === 'rtl';
          const left = circle.left - track.left;
          const right = track.right - circle.right;
          const endpoint = selected !== rtl ? right : left;
          const top = circle.top - track.top;
          const bottom = track.bottom - circle.bottom;
          return (
            Math.abs(endpoint - top) < 0.5 &&
            Math.abs(top - bottom) < 0.5 &&
            Math.abs(circle.width - circle.height) < 0.5 &&
            endpoint > 0
          );
        }),
      ),
    )
    .toBe(true);
}

test('Switch thumb endpoint inset matches vertical inset in row, card and disabled states', async ({
  page,
}) => {
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      await page.goto('/ui-elements/forms#element-switchfield');
      await expect(page.getByRole('switch').first()).toBeVisible();
      await expectSwitchGeometry(page);
      const switches = page.getByRole('switch');
      for (const input of await switches.all()) {
        if (await input.isEnabled()) {
          const before = await input.isChecked();
          await input.focus();
          await page.keyboard.press('Space');
          await expect(input).toBeChecked({ checked: !before });
          await expectSwitchGeometry(page);
        }
      }
      await page.getByRole('heading', { level: 1 }).click();
      await saveEvidenceScreenshot(page, {
        animations: 'disabled',
        path: `semantic-final/switch-geometry-${width}-${colorScheme}.png`,
      });
    }
  }
});

for (const width of [1440, 390, 320]) {
  for (const density of ['紧凑', '标准', '宽松']) {
    test(`Switch row hover encloses text and control with clickable inset: ${width}, ${density}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/settings');
      await page
        .getByRole('radiogroup', { name: '界面密度', exact: true })
        .getByText(density, { exact: true })
        .click();
      await page.goto('/settings/navigation');
      const input = page.getByRole('switch', { name: '跳转后自动滚动到顶部', exact: true });
      const row = page.locator('label').filter({ has: input });
      await row.hover();
      await expect.poll(() => row.evaluate((element) => element.matches(':hover'))).toBe(true);
      await expect(row).toHaveCSS(
        'background-color',
        await row.evaluate((element) => {
          const probe = document.createElement('span');
          probe.style.color = 'var(--color-surface-muted)';
          element.append(probe);
          const color = getComputedStyle(probe).color;
          probe.remove();
          return color;
        }),
      );
      const surface = await row.boundingBox();
      const text = await row.getByText('跳转后自动滚动到顶部', { exact: true }).boundingBox();
      const control = await row.locator('.ui-switch').boundingBox();
      expect((text?.x ?? 0) - (surface?.x ?? 0)).toBeGreaterThanOrEqual(10);
      expect(
        (surface?.x ?? 0) + (surface?.width ?? 0) - (control?.x ?? 0) - (control?.width ?? 0),
      ).toBeGreaterThanOrEqual(10);
      const before = await input.isChecked();
      await expectSwitchGeometry(page);
      await row.click({ position: { x: 5, y: (surface?.height ?? 44) / 2 } });
      await expect(input).toBeChecked({ checked: !before });
      await expectSwitchGeometry(page);
      await input.focus();
      await page.keyboard.press('Space');
      await expect(input).toBeChecked({ checked: before });
      await page.getByRole('heading', { level: 1, name: '导航', exact: true }).click();
      await row.hover();
      await saveEvidenceScreenshot(page, {
        animations: 'disabled',
        path: `semantic-final/switch-row-hover-${width}-${density}.png`,
      });
    });
  }
}

test('Personal settings keep sticky chrome and fit the viewport independently of page tabs', async ({
  page,
}) => {
  await setup(page);
  for (const width of [1440, 2560, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/settings/navigation');
    await expect(page.getByRole('switch', { name: '固定页面标签', exact: true })).toBeChecked();
    const banner = page.getByRole('banner');
    const nav = page.getByRole('navigation', { name: '个人中心导航', exact: true });
    await expect(banner).toBeVisible();
    await expect(page.getByRole('navigation', { name: '页面标签', exact: true })).toBeHidden();
    if (width >= 1024) {
      await expect(nav).toBeVisible();
      await expect
        .poll(async () => {
          const header = await banner.boundingBox();
          const bounds = await nav.boundingBox();
          return header && bounds ? Math.abs(bounds.y - header.y - header.height) : Infinity;
        })
        .toBeLessThan(1);
    } else {
      await expect(nav).toBeHidden();
      await expect(personalMenu(page)).toBeInViewport();
    }
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect
      .poll(async () => Math.abs((await banner.boundingBox())?.y ?? Infinity))
      .toBeLessThan(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
    await saveEvidenceScreenshot(page, {
      path: `semantic-final/layout-${width}-personal.png`,
    });
  }
});

test('Split detail shares the dynamic sticky contract without settings-specific offsets', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await setup(page);
  await page.goto('/page-archetypes/create-edit');
  const detail = page.locator('.surface-split-detail');
  await expect(detail).toBeVisible();
  await expect
    .poll(() =>
      detail.evaluate((element) => {
        const style = getComputedStyle(element);
        return (
          Number.parseFloat(style.top) -
          Number.parseFloat(style.getPropertyValue('--shell-chrome-height'))
        );
      }),
    )
    .toBe(16);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const tabs = await page.getByRole('navigation', { name: '页面标签' }).boundingBox();
  const bounds = await detail.boundingBox();
  expect(bounds?.y).toBeGreaterThanOrEqual((tabs?.y ?? 0) + (tabs?.height ?? 0));
});

test('Short desktop window retains access to the last settings category', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 500 });
  await setup(page);
  await page.goto('/settings/actions');
  const nav = page.getByRole('navigation', { name: '个人中心导航', exact: true });
  const advanced = nav.getByRole('button', { name: '更多界面选项', exact: true });
  await advanced.focus();
  await page.keyboard.press('Enter');
  await expect(advanced).toHaveAttribute('aria-expanded', 'true');
  const last = nav.getByRole('link', { name: '高级导航', exact: true });
  for (let index = 0; index < 5; index++) await page.keyboard.press('Tab');
  await expect(last).toBeFocused();
  await expect(last).toBeInViewport();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL('/settings/navigation');
  await expect(page.getByRole('heading', { name: '导航', level: 1, exact: true })).toBeVisible();
  await saveEvidenceScreenshot(page, {
    animations: 'disabled',
    path: 'semantic-final/layout-short-desktop.png',
  });
});

test('Settings switches share one pointer and keyboard press boundary', async ({ page }) => {
  await page.goto('/settings/navigation');
  const input = page.getByRole('switch', { name: '顶部页面标签', exact: true });
  const label = page.locator('label').filter({ has: input });
  await label.locator('.ui-switch').click();
  await expect(input).toBeChecked();
  await label.getByText('顶部页面标签', { exact: true }).click();
  await expect(input).not.toBeChecked();
  await label.click({ position: { x: 5, y: 5 } });
  await expect(input).toBeChecked();
  await input.focus();
  await page.keyboard.press('Space');
  await expect(input).not.toBeChecked();
  await expect(page.getByRole('switch', { name: '固定页面标签', exact: true })).toBeDisabled();
  await expect(page.getByText('先启用顶部页面标签，即可选择是否固定。')).toBeVisible();
});

test('Radio indicator and card edge select the same option and arrows retain selection', async ({
  page,
}) => {
  await page.goto('/ui-elements/forms#element-radiogroupfield');
  const group = page.getByRole('radiogroup', { name: '反馈密度', exact: true });
  const compact = group.getByRole('radio', { name: '仅观察', exact: true });
  await compact.locator('..').click();
  await expect(compact).toBeChecked();
  const comfortable = group.getByRole('radio', { name: '引导执行', exact: true });
  const card = group
    .locator('label')
    .filter({ has: page.getByRole('radio', { name: '引导执行', exact: true }) });
  const size = await card.boundingBox();
  expect(size).not.toBeNull();
  await card.click({ position: { x: (size?.width ?? 30) - 5, y: 5 } });
  await expect(comfortable).toBeChecked();
  await comfortable.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(compact).toBeChecked();
});

test('Checkbox indicator works in the shared form authority and disabled option stays disabled', async ({
  page,
}) => {
  await page.goto('/ui-elements/forms');
  const input = page.getByRole('checkbox', { name: '复选项', exact: true });
  const initial = await input.isChecked();
  await input.locator('..').click();
  await expect(input).toBeChecked({ checked: !initial });
  await input.focus();
  await page.keyboard.press('Space');
  await expect(input).toBeChecked({ checked: initial });
  const disabled = page.getByRole('checkbox', { name: '禁用复选项', exact: true });
  await expect(disabled).toBeDisabled();
});

for (const width of [320, 390, 430, 768, 1024, 1279]) {
  test(`Settings category navigation stays reachable through continuous tasks at ${width}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
    await setup(page);
    await page.goto('/settings/actions');
    await expect(page.locator('html')).toHaveAttribute('data-hydrated', 'true');
    const mobile = width < 1024;
    const nav = page.getByRole('navigation', { name: '个人中心导航', exact: true });
    const banner = page.getByRole('banner');
    await expect(banner).toBeVisible();
    for (const offset of [650, 1600, 3000]) {
      await page.evaluate((y) => window.scrollTo(0, y), offset);
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(100);
      if (mobile) {
        await expect(nav).toBeHidden();
        await expect(personalMenu(page)).toBeInViewport();
      } else {
        await expect(nav).toBeInViewport();
        const header = await banner.boundingBox();
        const position = await nav.boundingBox();
        expect(position?.y).toBeGreaterThanOrEqual((header?.y ?? 0) + (header?.height ?? 0) - 1);
      }
    }
    await chooseCategory(page, '通知提醒', '通知');
    await page.evaluate(() => window.scrollTo(0, 800));
    await chooseCategory(page, '可访问性');
    await page.getByRole('link', { name: '前往外观分类' }).click();
    await expect(page).toHaveURL('/settings');
    await page.evaluate(() => window.scrollTo(0, 1200));
    await chooseCategory(page, '操作偏好');
    if (mobile) {
      await personalMenu(page).click();
      await expect(personalDrawer(page)).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(personalDrawer(page)).not.toBeVisible();
      await expect(personalMenu(page)).toBeFocused();
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
    await saveEvidenceScreenshot(page, {
      path: `semantic-final/settings-${width}.png`,
    });
  });
}

test('Pinned page tabs track the header; unpinned tabs scroll and persist after reload', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await setup(page);
  await page.goto('/settings/navigation');
  await expect(page.locator('html')).toHaveAttribute('data-hydrated', 'true');
  const enabled = page.getByRole('switch', { name: '顶部页面标签', exact: true });
  await expect(enabled).toBeChecked();
  const pinned = page.getByRole('switch', { name: '固定页面标签', exact: true });
  await expect(pinned).toBeChecked();
  const tabs = page.getByRole('navigation', { name: '页面标签', exact: true });
  await expect(tabs).toBeHidden();
  const openForms = async () => {
    await page.goto('/ui-elements/forms');
    await expect(
      page
        .getByRole('main')
        .getByRole('heading', { level: 1, name: 'Fields 与 Pickers', exact: true }),
    ).toBeVisible();
  };
  const scrollForms = async (top: number) => {
    await expect
      .poll(() => page.evaluate(() => (document.scrollingElement?.scrollHeight ?? 0) - innerHeight))
      .toBeGreaterThan(100);
    await page.evaluate((position) => window.scrollTo({ top: position, behavior: 'instant' }), top);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(100);
  };
  await openForms();
  await expect(tabs).toBeVisible();
  await scrollForms(700);
  const pinnedBounds = await tabs.boundingBox();
  const headerBounds = await page.getByRole('banner').boundingBox();
  expect(pinnedBounds?.y).toBe((headerBounds?.y ?? 0) + (headerBounds?.height ?? 0));
  await page.goto('/settings/navigation');
  await pinned.focus();
  await page.keyboard.press('Space');
  await expect(pinned).not.toBeChecked();
  await openForms();
  await expect(tabs).toBeVisible();
  await scrollForms(900);
  await expect.poll(async () => (await tabs.boundingBox())?.y ?? Infinity).toBeLessThan(0);
  await page.goto('/settings/navigation');
  await expect(pinned).not.toBeChecked();
  await page.reload();
  await expect(pinned).not.toBeChecked();
  await enabled.focus();
  await page.keyboard.press('Space');
  await expect(enabled).not.toBeChecked();
  await openForms();
  await expect(tabs).toBeHidden();
});

test('All page tabs stay manageable on desktop and closing active restores useful focus', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await setup(page);
  await page.goto('/workspace');
  const nav = page.getByRole('navigation', { name: '主导航', exact: true });
  const tabs = page.getByRole('navigation', { name: '页面标签', exact: true });
  const active = tabs.locator('[aria-current="page"]');
  for (const href of [
    '/reference-resources',
    '/foundations',
    '/motion',
    '/states',
    '/system-tools/icons',
    '/analytics',
  ]) {
    await nav.locator(`a[href="${href}"]`).click();
    await expect(page).toHaveURL(href);
    await expect(active).toBeVisible();
  }
  const bounds = await active.boundingBox();
  expect(bounds?.x).toBeGreaterThanOrEqual(0);
  expect((bounds?.x ?? 2000) + (bounds?.width ?? 0)).toBeLessThan(1440);
  await tabs.getByRole('button', { name: `关闭 ${await active.innerText()}`, exact: true }).click();
  await expect(page).toHaveURL('/system-tools/icons');
  await expect(tabs.locator('[aria-current="page"]')).toBeFocused();
  await tabs.getByRole('button', { name: '页面标签', exact: true }).click();
  await page.getByRole('menuitem', { name: '关闭其他页面标签', exact: true }).click();
  await expect(tabs.getByRole('button', { name: /^关闭 / })).toHaveCount(1);
});

test('Settings drawer and form authority retain WCAG AA semantics in dark English', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setup(page);
  await page.goto('/settings');
  await personalMenu(page).click();
  await expect(personalDrawer(page)).toBeVisible();
  await waitForVisualReadiness(page);
  expect(
    (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze())
      .violations,
  ).toEqual([]);
  await page.keyboard.press('Escape');
  await page
    .getByRole('radiogroup', { name: '主题模式' })
    .getByText('深色主题', { exact: true })
    .click();
  await chooseCategory(page, '语言与地区');
  await page
    .getByRole('radiogroup', { name: '界面语言' })
    .getByText('English', { exact: true })
    .click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Language & region', exact: true }),
  ).toBeVisible();
  await waitForVisualReadiness(page);
  expect(
    (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze())
      .violations,
  ).toEqual([]);
  await saveEvidenceScreenshot(page, {
    path: 'semantic-final/settings-dark-en.png',
  });
});

test.describe('Touch settings tasks', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  test('Touch control and category entry work without hover at different scroll positions', async ({
    page,
  }) => {
    await page.goto('/settings/navigation');
    const input = page.getByRole('switch', { name: '顶部页面标签', exact: true });
    const label = page.locator('label').filter({ has: input });
    await label.locator('.ui-switch').tap();
    await expect(input).toBeChecked();
    await page.evaluate(() => window.scrollTo(0, 1200));
    await personalMenu(page).tap();
    const drawer = personalDrawer(page);
    await expect(drawer).toBeVisible();
    const alerts = drawer.getByRole('link', { name: '通知提醒', exact: true });
    if (!(await alerts.isVisible()))
      await drawer.getByRole('button', { name: '更多界面选项', exact: true }).tap();
    await alerts.tap();
    await expect(page).toHaveURL('/settings/notifications');
    await expect(drawer).not.toBeVisible();
    await expect(page.getByRole('heading', { name: '通知', level: 1, exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: '返回我的文件', exact: true })).toHaveAttribute(
      'href',
      '/home',
    );
  });
});

test('Settings keep search context, same-category position, and native Back continuity', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/settings/actions');
  await page.evaluate(() => window.scrollTo(0, 1100));
  const before = await page.evaluate(() => window.scrollY);
  await chooseCategory(page, '操作偏好');
  expect(await page.evaluate(() => window.scrollY)).toBe(before);
  await chooseCategory(page, '通知提醒', '通知');
  await page.goBack();
  await expect(page).toHaveURL('/settings/actions');
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(before);
  const content = page.getByRole('main');
  const search = content.getByRole('searchbox', { name: '搜索设置项', exact: true });
  await search.fill('固定');
  await content.getByRole('link', { name: '固定页面标签', exact: true }).click();
  await expect(page).toHaveURL(/#settings-navigation-pageTabsPinned$/);
  await expect(search).toHaveValue('固定');
});
