import { test, expect, _electron as electron } from '@playwright/test';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Store } from '../../src/main/store';

const { Simulator } = createRequire(import.meta.url)(
  '../../tools/nfc-reader-simulator/simulator.cjs',
);
test('外部模擬讀卡機經真實串流完成學生辨識、助教刷卡借還與未知卡綁定', async () => {
  test.setTimeout(180000);
  const root = mkdtempSync(join(tmpdir(), 'neo-reader-stream-'));
  const data = join(root, 'data');
  mkdirSync(data);
  const store = new Store(join(data, 'tools-neo.db'));
  const admin = store.setup('模擬助教', 'simulator-only-password');
  store.bindStaffCard(admin.id, admin.id, 'A0B0C0D0');
  const member = store.saveMember(admin.id, { studentNo: 'B11510001', name: '模擬學生' });
  store.bindCard(admin.id, member, '0001ABCD');
  store.saveTool(admin.id, { name: '模擬電鑽', category: '工具', total: 10 });
  store.close();
  const simulator = new Simulator();
  const connection = await simulator.start(0, 0);
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key, value]) =>
        value !== undefined && !['ELECTRON_RUN_AS_NODE', 'NEO_DEMO', 'NEO_SMOKE'].includes(key),
    ),
  ) as Record<string, string>;
  const app = await electron.launch({
    args: [resolve('.')],
    env: {
      ...env,
      NEO_TEST: '1',
      NEO_DATA_DIR: data,
      NEO_READER_SIMULATOR_PORT: String(connection.streamPort),
    },
  });
  try {
    const page = await app.firstWindow();
    await expect(page.locator('.student-reader-status')).toContainText('模擬讀卡機：讀卡機就緒');
    const scan = (uid: string, mode = 'normal') => simulator.command({ action: 'scan', uid, mode });
    simulator.command({ action: 'malformed' });
    scan('0001ABCD', 'split');
    await expect(page.getByRole('heading', { name: '借還工具', exact: true })).toBeVisible();
    await expect(page.locator('.student-person')).toContainText('模擬學生');
    await page.getByRole('button', { name: '借工具', exact: true }).click();
    await page.getByLabel('工具名稱', { exact: true }).fill('模擬電鑽');
    await page.getByRole('button', { name: '新增', exact: true }).click();
    await page.getByRole('button', { name: '交給助教確認', exact: true }).click();
    const confirmBorrow = page.getByRole('button', { name: '確認借用', exact: true });
    await expect(confirmBorrow).toBeDisabled();
    scan('A0B0C0D0', 'duplicate');
    await expect(page.locator('.student-card-prompt')).toHaveText('已讀取助教卡：模擬助教');
    await confirmBorrow.click();
    await expect(page.getByRole('heading', { name: '借用成功', exact: true })).toBeVisible();
    await page.getByRole('button', { name: '還工具', exact: true }).click();
    await page.getByRole('button', { name: '全部歸還', exact: true }).click();
    await page.getByRole('button', { name: '交給助教確認', exact: true }).click();
    // A new Ready connection clears the reader's physical scan debounce, just as reconnecting does.
    simulator.command({ action: 'disconnect' });
    await expect(page.locator('.student-reader-status')).toContainText('讀卡機未連接');
    simulator.command({ action: 'reconnect' });
    await expect(page.locator('.student-reader-status')).toContainText('讀卡機就緒');
    scan('A0B0C0D0');
    await page.getByRole('button', { name: '確認歸還', exact: true }).click();
    await expect(page.getByRole('heading', { name: '歸還成功', exact: true })).toBeVisible();
    await page.getByRole('button', { name: '離開', exact: true }).click();
    scan('00000001');
    await page.getByLabel('完整學號', { exact: true }).fill('B11510001');
    await page.getByRole('button', { name: '下一步', exact: true }).click();
    await expect(page.getByRole('heading', { name: '綁定學生證', exact: true })).toBeVisible();
    await page.getByRole('button', { name: '是，交給助教確認', exact: true }).click();
    await expect(page.locator('.student-card-prompt')).toHaveText('請刷助教卡');
    scan('A0B0C0D0');
    await page.getByRole('button', { name: '確認綁定', exact: true }).click();
    await expect(page.getByRole('heading', { name: '借還工具', exact: true })).toBeVisible();
    expect((await page.evaluate(() => window.neo.call<any>('snapshot'))).session).toBeNull();
    await app.close();
    const verify = new Store(join(data, 'tools-neo.db'));
    try {
      expect(verify.resolveCard('00000001')?.id).toBe(member);
      expect(verify.loans()).toHaveLength(1);
      expect(verify.loans()[0].outstanding).toBe(0);
      expect(verify.tools()[0].available).toBe(10);
      expect(verify.db.pragma('quick_check')[0].quick_check).toBe('ok');
    } finally {
      verify.close();
    }
    expect(
      simulator.events.filter(
        (event: any) => event.type === 'feedback' && event.value === 'BEEP:OK',
      ).length,
    ).toBe(3);
    writeFileSync(
      '.local/validation/reader-simulator-e2e-result.json',
      JSON.stringify(
        {
          checkedAt: new Date().toISOString(),
          transport: 'real loopback TCP stream',
          directTestScanCalls: 0,
          studentIdentified: true,
          staffCardApprovedCheckoutAndReturn: true,
          unknownCardLinked: true,
          reconnected: true,
          stock: 10,
          loans: 1,
          outstanding: 0,
          successFeedbacks: 3,
          physicalSerialDriverTested: false,
        },
        null,
        2,
      ),
    );
  } finally {
    await app.close().catch(() => {});
    await simulator.close();
    rmSync(root, { recursive: true, force: true });
  }
});
