/**
 * 2026-12-04 のレビューで見つかった画面の欠陥に対する回帰テスト。
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

async function openAssignWithSample(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByTestId('load-sample').click();
  await expect(page.getByTestId('stat-layers')).toHaveText('20');
  await page.getByTestId('next').click();
  await expect(page.getByTestId('layer-table')).toBeVisible();
}

async function generateParts(page: Page): Promise<void> {
  await page.getByTestId('bulk-confirm').click();
  await page.locator('select[data-testid="select-Layer3"]').selectOption('045');
  await page.getByTestId('next').click();
  await page.getByTestId('apply-all-notes').click();
  await page.getByTestId('next').click();
  await page.getByTestId('generate').click();
  await expect(page.getByTestId('part-count')).toHaveText('29');
}

const smallDxf = [
  '0',
  'SECTION',
  '2',
  'HEADER',
  '9',
  '$INSUNITS',
  '70',
  '6',
  '0',
  'ENDSEC',
  '0',
  'SECTION',
  '2',
  'ENTITIES',
  '0',
  'LWPOLYLINE',
  '8',
  'E2E-OTHER',
  '90',
  '4',
  '70',
  '1',
  '10',
  '0',
  '20',
  '0',
  '10',
  '10',
  '20',
  '0',
  '10',
  '10',
  '20',
  '10',
  '10',
  '0',
  '20',
  '10',
  '0',
  'ENDSEC',
  '0',
  'EOF',
].join('\n');

test.describe('regressions (2026-12-04)', () => {
  test('changing elevations after 3D generation discards the stale parts', async ({ page }) => {
    await openAssignWithSample(page);
    await generateParts(page);
    await page.getByTestId('step-3').click();
    await page.getByTestId('enabled-040').uncheck();
    await expect(page.getByTestId('step-5')).toHaveAttribute('aria-disabled', 'true');
    await page.getByTestId('step-4').click();
    await page.getByTestId('generate').click();
    // 040（ケーソン5函）を外したので 29 - 5 = 24
    await expect(page.getByTestId('part-count')).toHaveText('24');
  });

  test('keyboard focus stays on the work-type select after a change', async ({ page }) => {
    await openAssignWithSample(page);
    const select = page.locator('select[data-testid="select-Layer3"]');
    await select.focus();
    await select.selectOption('045');
    await expect(page.locator('select[data-testid="select-Layer3"]')).toBeFocused();
  });

  test('an excluded layer can be brought back', async ({ page }) => {
    await openAssignWithSample(page);
    await page.locator('select[data-testid="select-Layer3"]').selectOption('__excluded__');
    await expect(page.locator('select[data-testid="select-Layer3"]')).toHaveCount(0);
    await page.locator('[data-unexclude="Layer3"]').click();
    await expect(page.locator('select[data-testid="select-Layer3"]')).toBeVisible();
  });

  test('saving a different drawing under an existing case code asks before overwriting', async ({ page }) => {
    await openAssignWithSample(page);
    await page.locator('#btn-save').click();
    await page.locator('#case-code').fill('E2E-OVERWRITE');
    await page.locator('#case-name').fill('上書き確認（元）');
    await page.locator('#save-submit').click();
    await expect(page.locator('#toast')).toContainText('保存しました');

    await page.getByTestId('step-1').click();
    await page.locator('#file-input').setInputFiles({
      name: 'other.dxf',
      mimeType: 'application/dxf',
      buffer: Buffer.from(smallDxf),
    });
    await expect(page.getByTestId('stat-layers')).toHaveText('1');
    await page.locator('#btn-save').click();
    await page.locator('#case-code').fill('E2E-OVERWRITE');
    await page.locator('#case-name').fill('上書き確認（別図面）');
    await page.locator('#save-submit').click();

    const confirm = page.locator('#confirm-dialog');
    await expect(confirm).toBeVisible();
    await expect(confirm).toContainText('上書き');
    await expect(page.locator('#confirm-ok')).toHaveClass(/danger/);
    await page.locator('#confirm-ok').click();
    await expect(page.locator('#toast')).toContainText('上書き確認（別図面）');
  });
});

test.describe('decisions (2026-12-04)', () => {
  test('K-06: dictionary learning runs once, with the last choice, when the select loses focus', async ({
    page,
  }) => {
    const learned: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'POST' && request.url().includes('/api/dictionary/learn')) {
        learned.push(request.postData() ?? '');
      }
    });
    await openAssignWithSample(page);
    const select = page.locator('select[data-testid="select-Layer3"]');
    await select.focus();
    await select.selectOption('040');
    await select.selectOption('045');
    await expect(page.locator('select[data-testid="select-Layer3"]')).toHaveValue('045');
    expect(learned).toHaveLength(0);

    await page.getByTestId('layer-table').locator('th').first().click();
    await expect.poll(() => learned.length).toBe(1);
    expect(JSON.parse(learned[0] ?? '{}')).toMatchObject({ pattern: 'Layer3', workTypeCode: '045' });
  });
});

test.describe('known issues K-08〜K-10 (2026-12-04)', () => {
  test('K-08: the open dialog says when the server list could not be loaded', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#api-status')).toHaveAttribute('data-state', 'online');
    await page.route('**/api/cases', (route) => route.abort());
    await page.locator('#btn-open').click();
    const list = page.locator('#open-list');
    await expect(list).toContainText('サーバの案件一覧を取得できませんでした');
    await expect(list).not.toContainText('保存された案件はありません');
  });

  test('K-09: the work-type highlight survives a re-render (theme switch)', async ({ page }) => {
    await openAssignWithSample(page);
    await generateParts(page);
    await page.getByTestId('next').click();
    await expect(page.getByTestId('screen-4d')).toBeVisible();
    await page.locator('[data-legend-code="040"]').click();
    await expect(page.getByTestId('canvas-3d')).toHaveAttribute('data-highlighted', '040');
    await page.locator('#btn-theme').click();
    await expect(page.getByTestId('canvas-3d')).toHaveAttribute('data-highlighted', '040');
    await expect(page.locator('[data-legend-code="040"]')).toHaveClass(/on/);
  });

  test('K-10: saving over a case that exists only on the server asks first', async ({ page }) => {
    await page.goto('/');
    await page.locator('#file-input').setInputFiles({
      name: 'other.dxf',
      mimeType: 'application/dxf',
      buffer: Buffer.from(smallDxf),
    });
    await expect(page.getByTestId('stat-layers')).toHaveText('1');
    await page.locator('#btn-save').click();
    await page.locator('#case-code').fill('SAMPLE-KANPEKI');
    await page.locator('#case-name').fill('サーバにだけある案件');
    await page.locator('#save-submit').click();
    const confirm = page.locator('#confirm-dialog');
    await expect(confirm).toBeVisible();
    await expect(confirm).toContainText('上書き');
    // 元のサンプルを壊さないよう、ここでは上書きしない
    await page.getByRole('button', { name: '戻る' }).click();
    await expect(confirm).not.toBeVisible();
  });
});
