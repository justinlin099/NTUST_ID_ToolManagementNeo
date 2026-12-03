import {
  test,
  expect,
  _electron as electron,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import { mkdtempSync, rmSync, mkdirSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { legacyHomeTiles } from '../../src/shared/home-tiles';

let app: ElectronApplication, page: Page, dir: string;
function environment(demo = true) {
  const env: Record<string, string> = Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] =>
        entry[1] !== undefined && entry[0] !== 'ELECTRON_RUN_AS_NODE',
    ),
  );
  return { ...env, NEO_DEMO: demo ? '1' : '0', NEO_TEST: '1', NEO_DATA_DIR: dir };
}
test.beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'neo-e2e-'));
  app = await electron.launch({ args: [resolve('.')], env: environment() });
  page = await app.firstWindow();
  await expect(page.getByRole('heading', { name: '工作台' })).toBeVisible();
});
test.afterEach(async () => {
  if (app) await app.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});
async function nav(label: string) {
  await page.locator('nav').getByRole('button', { name: label, exact: true }).click();
}
async function scan(uid: string) {
  await page.evaluate((uid) => window.neo.call('test.scan', { uid }), uid);
}
test('1650×1050 工作台、縮放視窗與全部功能頁面沒有水平溢出', async () => {
  test.setTimeout(240000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  for (const [width, height] of [
    [1650, 1050],
    [1366, 768],
    [1320, 840],
    [1100, 700],
    [800, 600],
  ]) {
    await app.evaluate(
      ({ BrowserWindow }, { width, height }) =>
        BrowserWindow.getAllWindows()[0].setContentSize(width, height),
      { width, height },
    );
    for (const label of [
      '工作台',
      '借用工具',
      '歸還工具',
      '學生與卡片',
      '工具管理',
      '借還紀錄',
      '使用概況',
      '系統設定',
    ]) {
      await nav(label);
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
        .toBe(true);
    }
  }
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setContentSize(1650, 1050),
  );
  await nav('工作台');
  await page.screenshot({ path: 'test-results/workspace-1650x1050.png', fullPage: true });
  expect(errors).toEqual([]);
  expect(
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()),
  ).toBe(false);
});
test('程式內 125% 與 150% 文字大小在桌面和窄視窗可操作且保留設定', async () => {
  test.setTimeout(240000);
  for (const scale of ['125', '150']) {
    await nav('系統設定');
    await page.getByRole('combobox', { name: '文字大小', exact: true }).selectOption(scale);
    await page.getByRole('button', { name: '儲存首頁設定', exact: true }).click();
    await expect
      .poll(() => page.evaluate(() => getComputedStyle(document.documentElement).fontSize))
      .toBe(`${(15 * Number(scale)) / 100}px`);
    for (const [width, height] of [
      [1650, 1050],
      [800, 600],
    ]) {
      await app.evaluate(
        ({ BrowserWindow }, size) => {
          BrowserWindow.getAllWindows()[0].setContentSize(size.width, size.height);
        },
        { width, height },
      );
      for (const label of [
        '工作台',
        '借用工具',
        '歸還工具',
        '學生與卡片',
        '工具管理',
        '借還紀錄',
        '使用概況',
        '系統設定',
      ]) {
        await nav(label);
        await expect
          .poll(() =>
            page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
          )
          .toBe(true);
      }
    }
  }
  await nav('工作台');
  await page.screenshot({ path: '.local/validation/scale150-800.png' });
  await page.getByRole('button', { name: '登出', exact: true }).click();
  await page.getByRole('button', { name: '管理登入', exact: true }).click();
  await expect(page.getByRole('heading', { name: '管理登入' })).toBeVisible();
  await app.close();
  app = await electron.launch({ args: [resolve('.')], env: environment() });
  page = await app.firstWindow();
  await expect
    .poll(() => page.evaluate(() => getComputedStyle(document.documentElement).fontSize))
    .toBe('22.5px');
  await nav('系統設定');
  await expect(page.getByRole('combobox', { name: '文字大小', exact: true })).toHaveValue('150');
});
test('新增學生、實際走綁卡事件、借出與部分歸還', async () => {
  await nav('學生與卡片');
  await page.getByRole('button', { name: '新增學生', exact: true }).click();
  const form = page.getByRole('dialog');
  await form.getByLabel('學號', { exact: true }).fill('B11508099');
  await form.getByLabel('姓名', { exact: true }).fill('端對端測試同學');
  await form.getByRole('button', { name: '儲存學生' }).click();
  await expect(form).toBeHidden();
  await page.getByRole('button', { name: '綁定端對端測試同學學生證', exact: true }).click();
  await scan('00010203');
  await expect(page.getByLabel('學生證 UID（十六進位）')).toHaveValue('00010203');
  await page.getByRole('button', { name: '確認綁定', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await nav('借用工具');
  await scan('00010203');
  await expect(page.getByLabel('選擇借用學生')).not.toHaveValue('');
  await page
    .locator('.tool-card')
    .filter({ has: page.getByText('F 夾（小）', { exact: true }) })
    .click();
  await page
    .locator('.tool-card')
    .filter({ has: page.getByText('F 夾（小）', { exact: true }) })
    .click();
  await page.getByRole('button', { name: '確認借用', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('端對端測試同學');
  await page.getByRole('button', { name: '完成借用', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await nav('歸還工具');
  const card = page.locator('.return-card').filter({ hasText: '端對端測試同學' });
  await expect(card).toContainText('2 件未還');
  await card.getByRole('button', { name: '辦理歸還' }).click();
  await page.getByLabel('F 夾（小）本次歸還數量').fill('1');
  await page.getByRole('button', { name: '確認歸還 1 件', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(card).toContainText('1 件未還');
  const snapshot = await page.evaluate(() => window.neo.call<any>('snapshot'));
  expect(snapshot.tools.find((t: any) => t.name === 'F 夾（小）').available).toBe(21);
});
test('首頁新增公告、隱藏與排序，重新開啟保留設定', async () => {
  const original = await page.evaluate(() => window.neo.call<any>('snapshot'));
  const expectedTitles = original.tiles
    .filter((tile: any) => tile.enabled && tile.id !== 'history')
    .map((tile: any) => tile.title);
  expectedTitles.splice(2, 0, '工廠開放時間');
  await nav('系統設定');
  await page.getByRole('button', { name: '新增圖塊', exact: true }).click();
  await page.getByLabel('圖塊標題').fill('工廠開放時間');
  await page.getByLabel('動作類型').selectOption('notice');
  await page.getByLabel('公告內容').fill('週一至週五 09:00–18:00');
  await page.getByRole('button', { name: '套用圖塊' }).click();
  for (let i = 0; i < original.tiles.length - 2; i++)
    await page.getByRole('button', { name: '上移工廠開放時間', exact: true }).click();
  await page.getByRole('button', { name: '編輯圖塊借還紀錄', exact: true }).click();
  await page.getByLabel('顯示在首頁').uncheck();
  await page.getByRole('button', { name: '套用圖塊' }).click();
  await page.getByRole('button', { name: '儲存圖塊', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('圖塊已儲存');
  await nav('工作台');
  await expect(page.locator('.tile strong')).toHaveText(expectedTitles);
  await page.locator('.tile').filter({ hasText: '工廠開放時間' }).click();
  await expect(page.getByRole('dialog')).toContainText('09:00–18:00');
  await page.getByRole('button', { name: '知道了' }).click();
  await app.close();
  app = await electron.launch({ args: [resolve('.')], env: environment() });
  page = await app.firstWindow();
  await expect(page.locator('.tile').filter({ hasText: '工廠開放時間' })).toBeVisible();
  await expect(page.locator('.tile strong')).toHaveText(expectedTitles);
});

test('免登入首頁還原六個原版入口，逐一開啟正確網址，隱藏後重啟不再出現', async () => {
  const original = await page.evaluate(() => window.neo.call<any>('snapshot'));
  await app.evaluate(({ shell }) => {
    (globalThis as any).openedTileUrls = [];
    shell.openExternal = async (url) => {
      (globalThis as any).openedTileUrls.push(url);
    };
  });
  await page.getByRole('button', { name: '登出', exact: true }).click();
  await expect(page.locator('.student-extra-tiles > button')).toHaveText(
    legacyHomeTiles.map((tile) => tile.title),
  );
  for (const tile of legacyHomeTiles) {
    await page.getByRole('button', { name: tile.title, exact: true }).click();
    await expect
      .poll(() => app.evaluate(() => (globalThis as any).openedTileUrls.at(-1)))
      .toBe(new URL(tile.target).href);
  }
  expect(
    await page.evaluate(async () => (await window.neo.call<any>('snapshot')).session),
  ).toBeNull();
  await page.getByRole('button', { name: '管理登入', exact: true }).click();
  await page.getByRole('button', { name: '帳號密碼', exact: true }).click();
  await page.getByLabel('帳號', { exact: true }).selectOption(original.session.name);
  await page.getByLabel('密碼', { exact: true }).fill('demo12345');
  await page.getByRole('button', { name: '登入工作台', exact: true }).click();
  await page.evaluate(async () => {
    const data = await window.neo.call<any>('snapshot');
    await window.neo.call('settings.save', {
      tiles: data.tiles.map((tile: any) =>
        tile.id === 'legacy-woodworking' ? { ...tile, enabled: false } : tile,
      ),
    });
  });
  await app.close();
  app = await electron.launch({ args: [resolve('.')], env: { ...environment(), NEO_DEMO: '0' } });
  page = await app.firstWindow();
  await expect(page.locator('.student-extra-tiles > button')).toHaveCount(5);
  await expect(page.getByRole('button', { name: '危險木工機具使用', exact: true })).toHaveCount(0);
});

test('首次建立管理員、離線使用與重啟登入保留資料', async () => {
  await app.close();
  const fresh = join(dir, 'fresh');
  mkdirSync(fresh);
  const env = { ...environment(false), NEO_DATA_DIR: fresh };
  app = await electron.launch({ args: [resolve('.')], env });
  page = await app.firstWindow();
  await page.context().setOffline(true);
  await expect(page.getByRole('heading', { name: '初始設定' })).toBeVisible();
  const denied = await page.evaluate(async () => {
    try {
      await window.neo.call('tool.save', { name: '不能寫入', category: '測試', total: 1 });
      return false;
    } catch {
      return true;
    }
  });
  expect(denied).toBe(true);
  await page.getByLabel('管理員名稱').fill('值班管理員');
  await page.getByLabel('密碼', { exact: true }).fill('offline-test-password');
  await page.getByLabel('再次輸入密碼').fill('offline-test-password');
  await page.getByRole('button', { name: '建立工作台', exact: true }).click();
  await nav('學生與卡片');
  await page.getByRole('button', { name: '新增學生', exact: true }).click();
  await page.getByLabel('學號', { exact: true }).fill('B11500001');
  await page.getByLabel('姓名', { exact: true }).fill('離線測試同學');
  await page.getByRole('button', { name: '儲存學生' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await app.close();
  app = await electron.launch({ args: [resolve('.')], env });
  page = await app.firstWindow();
  await page.context().setOffline(true);
  await page.getByRole('button', { name: '管理登入', exact: true }).click();
  await expect(page.getByRole('heading', { name: '管理登入' })).toBeVisible();
  await page.getByRole('button', { name: '帳號密碼', exact: true }).click();
  await page.getByLabel('帳號', { exact: true }).selectOption('值班管理員');
  await page.getByLabel('密碼', { exact: true }).fill('offline-test-password');
  await page.getByRole('button', { name: '登入工作台', exact: true }).click();
  await nav('學生與卡片');
  await expect(page.getByText('離線測試同學', { exact: true })).toBeVisible();
});

test('未列入庫存的物品可手動借出並在未還清單顯示', async () => {
  await nav('借用工具');
  const snapshot = await page.evaluate(() => window.neo.call<any>('snapshot'));
  await page.getByLabel('選擇借用學生').selectOption(snapshot.members[0].id);
  await page.getByRole('button', { name: '手動新增項目', exact: true }).click();
  await page.getByLabel('項目名稱').fill('課程工具袋');
  await page.getByLabel('借用數量', { exact: true }).fill('2');
  await page.getByRole('button', { name: '加入借用清單' }).click();
  await page.getByRole('button', { name: '確認借用', exact: true }).click();
  await page.getByRole('button', { name: '完成借用', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await nav('歸還工具');
  await expect(page.locator('.return-card').filter({ hasText: '課程工具袋' })).toContainText(
    '2 件未還',
  );
});
test('未綁定刷卡不會自動借出；停用卡片不能辨識；權限由主程序檢查', async () => {
  await nav('借用工具');
  await scan('ABCDEF12');
  await expect(page.getByText('這張學生證尚未綁定', { exact: true })).toBeVisible();
  const before = await page.evaluate(() => window.neo.call<any>('snapshot'));
  expect(before.loans).toHaveLength(2);
  const denied = await page.evaluate(async () => {
    await window.neo.call('card.revoke', { uid: '04A1B2C3' });
    if ((await window.neo.call('card.lookup', { uid: '04A1B2C3' })) !== null) return false;
    const snap = await window.neo.call<any>('snapshot');
    const id = await window.neo.call<string>('staff.save', {
      name: '測試助教',
      password: 'assistant-password',
      role: 'assistant',
      enabled: true,
    });
    await window.neo.call('logout');
    await window.neo.call('login', { name: '測試助教', password: 'assistant-password' });
    try {
      await window.neo.call('tool.save', { name: '無權限工具', category: '測試', total: 1 });
      return false;
    } catch {
      return true;
    }
  });
  expect(denied).toBe(true);
});

test('完整備份、取消與拒絕損壞檔案、還原前備份、重新登入及重啟持久化', async () => {
  const backupPath = join(dir, 'operator-backup.db');
  const invalidPath = join(dir, 'invalid-backup.db');
  writeFileSync(invalidPath, 'not a SQLite backup');
  // Replace only native dialog selection/confirmation in this isolated Electron process.
  // The UI buttons, IPC, backup files and restore implementation all run normally.
  await app.evaluate(({ dialog }, path) => {
    const state = { path, response: 0, confirmationCount: 0, defaultCancel: false };
    (globalThis as any).restoreDialogTest = state;
    (dialog as any).showSaveDialog = async () => ({ canceled: false, filePath: path });
    (dialog as any).showOpenDialog = async () => ({ canceled: false, filePaths: [state.path] });
    (dialog as any).showMessageBox = async (_window: unknown, options: any) => {
      state.confirmationCount++;
      state.defaultCancel = options.defaultId === 0 && options.cancelId === 0;
      return { response: state.response, checkboxChecked: false };
    };
  }, backupPath);
  await nav('系統設定');
  await page.getByRole('button', { name: '資料與備份', exact: true }).click();
  await page.getByRole('button', { name: '建立完整備份', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('完整備份已儲存');
  const original = await page.evaluate(() => window.neo.call<any>('snapshot'));
  await page.evaluate(() =>
    window.neo.call('member.save', {
      studentNo: 'B11509999',
      name: '備份後新增',
      enabled: true,
    }),
  );
  await page.getByRole('button', { name: '從備份還原', exact: true }).click();
  await expect(page.getByRole('button', { name: '從備份還原', exact: true })).toBeEnabled();
  expect(
    await page.evaluate(async () => (await window.neo.call<any>('snapshot')).members.length),
  ).toBe(original.members.length + 1);
  expect(await app.evaluate(() => (globalThis as any).restoreDialogTest.defaultCancel)).toBe(true);
  expect(existsSync(join(dir, 'backups')) ? readdirSync(join(dir, 'backups')) : []).toEqual([]);
  await app.evaluate((_electron, path) => {
    (globalThis as any).restoreDialogTest.path = path;
    (globalThis as any).restoreDialogTest.response = 1;
  }, invalidPath);
  await page.getByRole('button', { name: '從備份還原', exact: true }).click();
  await expect(page.getByRole('button', { name: '從備份還原', exact: true })).toBeEnabled();
  expect(await app.evaluate(() => (globalThis as any).restoreDialogTest.confirmationCount)).toBe(1);
  expect(
    await page.evaluate(async () => (await window.neo.call<any>('snapshot')).members.length),
  ).toBe(original.members.length + 1);
  await app.evaluate((_electron, path) => {
    (globalThis as any).restoreDialogTest.path = path;
  }, backupPath);
  await page.getByRole('button', { name: '從備份還原', exact: true }).click();
  await page.getByRole('button', { name: '管理登入', exact: true }).click();
  await expect(page.getByRole('heading', { name: '管理登入' })).toBeVisible();
  expect(
    await page.evaluate(async () => (await window.neo.call<any>('snapshot')).session),
  ).toBeNull();
  const beforeRestore = readdirSync(join(dir, 'backups')).filter((name) =>
    name.startsWith('before-restore-'),
  );
  expect(beforeRestore).toHaveLength(1);
  const safetyBackup = new DatabaseSync(join(dir, 'backups', beforeRestore[0]), { readOnly: true });
  try {
    expect(
      safetyBackup.prepare("SELECT name FROM members WHERE student_no='B11509999'").get()?.name,
    ).toBe('備份後新增');
  } finally {
    safetyBackup.close();
  }
  await page.getByRole('button', { name: '帳號密碼', exact: true }).click();
  await page.getByLabel('帳號', { exact: true }).selectOption('示範管理員');
  await page.getByLabel('密碼', { exact: true }).fill('demo12345');
  await page.getByRole('button', { name: '登入工作台', exact: true }).click();
  await expect(page.getByRole('heading', { name: '工作台' })).toBeVisible();
  const restored = await page.evaluate(() => window.neo.call<any>('snapshot'));
  expect(restored.members).toEqual(original.members);
  expect(restored.loans).toEqual(original.loans);
  await app.close();
  app = await electron.launch({ args: [resolve('.')], env: environment() });
  page = await app.firstWindow();
  await expect(page.getByRole('heading', { name: '工作台' })).toBeVisible();
  expect(await page.evaluate(async () => (await window.neo.call<any>('snapshot')).members)).toEqual(
    original.members,
  );
});

test('設定頁一次封存資料庫與 CSV，取消不建立資料夾', async () => {
  await app.evaluate(({ dialog }, destination) => {
    const selection = { canceled: true, destination, directoryDialog: false };
    (globalThis as any).archiveDialogTest = selection;
    (dialog as any).showOpenDialog = async (_window: unknown, options: any) => {
      selection.directoryDialog =
        options.title === '選擇封存資料夾' && options.properties.includes('openDirectory');
      return { canceled: selection.canceled, filePaths: [selection.destination] };
    };
  }, dir);
  const original = await page.evaluate(() => window.neo.call<any>('snapshot'));
  await nav('系統設定');
  await page.getByRole('button', { name: '資料與備份', exact: true }).click();
  const button = page.getByRole('button', { name: '封存資料庫與 CSV', exact: true });
  await button.click();
  await expect(button).toBeEnabled();
  expect(readdirSync(dir).filter((name) => name.startsWith('Neo-backup-'))).toHaveLength(0);
  await app.evaluate(() => {
    (globalThis as any).archiveDialogTest.canceled = false;
  });
  await button.click();
  await expect(page.getByRole('status')).toContainText('資料庫與 CSV 已封存');
  expect(await app.evaluate(() => (globalThis as any).archiveDialogTest.directoryDialog)).toBe(
    true,
  );
  const folders = readdirSync(dir).filter((name) => name.startsWith('Neo-backup-'));
  expect(folders).toHaveLength(1);
  const manifest = JSON.parse(
    await (
      await import('node:fs/promises')
    ).readFile(join(dir, folders[0], 'manifest.json'), 'utf8'),
  );
  expect(manifest.files.map((file: any) => file.name)).toEqual([
    'ToolManagementNeo.db',
    '成員.csv',
    '借還記錄.csv',
    '歸還紀錄.csv',
    '工具.csv',
    '笑話.csv',
  ]);
  const database = new DatabaseSync(join(dir, folders[0], 'ToolManagementNeo.db'), {
    readOnly: true,
  });
  try {
    expect(database.prepare('SELECT count(*) count FROM members').get()?.count).toBe(
      original.members.length,
    );
    expect(database.prepare('PRAGMA integrity_check').get()?.integrity_check).toBe('ok');
  } finally {
    database.close();
  }
  const after = await page.evaluate(() => window.neo.call<any>('snapshot'));
  expect(after.members).toEqual(original.members);
  expect(after.loans).toEqual(original.loans);
});

async function studentEntry(number: string) {
  await page.getByRole('button', { name: '工具借還', exact: true }).click();
  await page.getByLabel('完整學號', { exact: true }).fill(number);
  await page.getByRole('button', { name: '下一步', exact: true }).click();
}
async function studentSizeProof() {
  for (const [width, height] of [
    [1650, 1050],
    [800, 600],
  ]) {
    await app.evaluate(
      ({ BrowserWindow }, size) =>
        BrowserWindow.getAllWindows()[0].setContentSize(size.width, size.height),
      { width, height },
    );
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      .toBe(true);
  }
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setContentSize(1650, 1050),
  );
}

test('短畫面的學生首頁、借還選項與單項助教確認完整顯示', async () => {
  const original = await page.evaluate(() => window.neo.call<any>('snapshot'));
  const member = original.members.find((m: any) => m.enabled);
  const tool = original.tools.find((t: any) => t.enabled && t.available >= 1);
  await page.getByRole('button', { name: '登出', exact: true }).click();
  const sizes = [
    [1650, 1010],
    [1320, 901],
    [1320, 900],
    [1320, 840],
    [1320, 790],
    [1100, 800],
    [1320, 740],
    [1100, 600],
    [800, 600],
  ];
  async function fitsViewport(selector: string) {
    await expect
      .poll(() =>
        page.locator(selector).evaluate((element) => {
          const rect = element.getBoundingClientRect();
          return {
            selector: element.className,
            viewport: [innerWidth, innerHeight],
            bounds: [rect.left, rect.top, rect.right, rect.bottom],
            fits:
              rect.top >= 0 &&
              rect.left >= 0 &&
              rect.bottom <= innerHeight &&
              rect.right <= innerWidth,
          };
        }),
      )
      .toEqual(expect.objectContaining({ fits: true }));
  }
  async function checkSizes(selectors: string[]) {
    for (const [width, height] of sizes) {
      await app.evaluate(
        ({ BrowserWindow }, size) =>
          BrowserWindow.getAllWindows()[0].setContentSize(size.width, size.height),
        { width, height },
      );
      for (const selector of selectors) await fitsViewport(selector);
    }
  }
  await checkSizes(['.student-main-tile', '.student-extra-tiles', '.student-footer']);
  await studentEntry(member.studentNo);
  await checkSizes(['.student-choice', '.student-footer']);
  await page.getByRole('button', { name: '借工具', exact: true }).click();
  await page.getByLabel('工具名稱', { exact: true }).fill(tool.name);
  await page.getByRole('button', { name: '新增', exact: true }).click();
  await page.getByRole('button', { name: '交給助教確認', exact: true }).click();
  await checkSizes(['.student-approval-method', '.student-review .student-next']);
  await page.getByRole('button', { name: '助教帳號', exact: true }).click();
  await checkSizes(['.student-account-fields', '.student-review .student-next']);
  await page.screenshot({ path: '.local/validation/student-short-review.png' });
  expect((await page.evaluate(() => window.neo.call<any>('snapshot'))).session).toBeNull();
});

test('學生免登入逐頁借還、最後助教確認；原版黑白灰元素與響應式畫面', async () => {
  const original = await page.evaluate(() => window.neo.call<any>('snapshot'));
  const student = original.members.find((m: any) => m.enabled);
  const reviewer = original.staff.find((s: any) => s.enabled);
  const tool = original.tools.find((t: any) => t.enabled && t.available >= 2);
  await page.getByRole('button', { name: '登出', exact: true }).click();
  await expect(page.locator('.student-app')).toBeVisible();
  await expect(page.locator('nav')).toHaveCount(0);
  await expect(page.locator('.stats-grid')).toHaveCount(0);
  await studentSizeProof();
  await page.screenshot({ path: '.local/validation/student-step-home.png', fullPage: true });
  await studentEntry(student.studentNo.toLowerCase());
  await expect(page.getByRole('heading', { name: '借還工具', exact: true })).toBeVisible();
  await expect(page.locator('.student-person')).toContainText(student.name);
  await studentSizeProof();
  await page.getByRole('button', { name: '借工具', exact: true }).click();
  await page.getByLabel('工具名稱', { exact: true }).fill(tool.name);
  await page.getByLabel('借用數量', { exact: true }).fill('2');
  await page.getByRole('button', { name: '新增', exact: true }).click();
  await page.getByRole('button', { name: '交給助教確認', exact: true }).click();
  await expect(page.getByRole('heading', { name: '確認工具借用', exact: true })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '確認借用', exact: true })).toBeDisabled();
  const before = await page.evaluate(() => window.neo.call<any>('snapshot'));
  expect(before.session).toBeNull();
  expect(before.members).toHaveLength(1);
  expect(before.members[0].phone).toBe('');
  expect(before.loans.every((l: any) => l.memberId === student.id)).toBe(true);
  await approveByAccount(reviewer.name);
  await page.getByLabel('助教密碼', { exact: true }).fill('incorrect-password');
  await page.getByRole('button', { name: '確認借用', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('帳號或密碼不正確');
  expect((await page.evaluate(() => window.neo.call<any>('snapshot'))).loans).toHaveLength(
    before.loans.length,
  );
  await page.getByLabel('助教密碼', { exact: true }).fill('demo12345');
  await studentSizeProof();
  await page.screenshot({ path: '.local/validation/student-step-review.png', fullPage: true });
  await page.getByRole('button', { name: '確認借用', exact: true }).click();
  await expect(page.getByRole('heading', { name: '借用成功', exact: true })).toBeVisible();
  expect((await page.evaluate(() => window.neo.call<any>('snapshot'))).members).toHaveLength(0);
  await page.getByRole('button', { name: '還工具', exact: true }).click();
  await expect(page.getByRole('heading', { name: '工具歸還', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '全部歸還', exact: true }).click();
  await page.getByRole('button', { name: '交給助教確認', exact: true }).click();
  await expect(page.getByRole('button', { name: '確認歸還', exact: true })).toBeDisabled();
  await approveByAccount(reviewer.name);
  await page.getByRole('button', { name: '確認歸還', exact: true }).click();
  await expect(page.getByRole('heading', { name: '歸還成功', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '離開', exact: true }).click();
  await expect(page.getByRole('button', { name: '工具借還', exact: true })).toBeVisible();
  const final = await page.evaluate(() => window.neo.call<any>('snapshot'));
  expect(final.session).toBeNull();
  expect(final.members).toHaveLength(0);
  expect(final.loans).toHaveLength(0);
});

test('學生查紀錄顯示自己的未還、部分歸還及已還時間，切換學生與逾時清除資料', async () => {
  const fixture = await page.evaluate(async () => {
    const snapshot = await window.neo.call<any>('snapshot');
    const [member, other] = snapshot.members;
    for (const [student, name, quantity] of [
      [member, '歷史查詢測試夾具', 2],
      [member, '歷史已還清測試', 1],
      [other, '其他學生測試工具', 1],
    ] as const) {
      const loanId = await window.neo.call<string>('loan.checkout', {
        memberId: student.id,
        items: [],
        manualItems: [{ name, quantity }],
        requestId: crypto.randomUUID(),
      });
      if (student.id === member.id) {
        const updated = await window.neo.call<any>('snapshot');
        const loan = updated.loans.find((value: any) => value.id === loanId);
        await window.neo.call('loan.return', {
          items: [{ itemId: loan.items[0].id, quantity: 1 }],
          requestId: crypto.randomUUID(),
        });
      }
    }
    return { member, other };
  });
  await page.getByRole('button', { name: '登出', exact: true }).click();
  await studentEntry(fixture.member.studentNo);
  await page.getByRole('button', { name: '查紀錄', exact: true }).click();
  await expect(page.getByRole('heading', { name: '查紀錄', exact: true })).toBeVisible();
  const outstanding = page.getByRole('region', { name: '尚未歸還', exact: true });
  await expect(outstanding).toContainText('歷史查詢測試夾具 × 1');
  await expect(outstanding).not.toContainText('歷史已還清測試');
  const rows = page.getByRole('region', { name: '所有借還紀錄', exact: true });
  const partial = rows.getByRole('row').filter({ hasText: '歷史查詢測試夾具' });
  await expect(partial).toContainText('歸還 1 件');
  await expect(partial).toContainText('尚未歸還 1 件');
  const complete = rows.getByRole('row').filter({ hasText: '歷史已還清測試' });
  await expect(complete).toContainText('歸還 1 件');
  await expect(complete).not.toContainText('尚未歸還');
  const state = await page.evaluate(() => window.neo.call<any>('snapshot'));
  const returned = state.loans
    .flatMap((loan: any) => loan.items)
    .find((item: any) => item.toolName === '歷史已還清測試');
  await expect(complete.locator('time').last()).toHaveAttribute(
    'datetime',
    returned.returns[0].returnedAt,
  );
  expect(state.session).toBeNull();
  expect(state.loans.every((loan: any) => loan.memberId === fixture.member.id)).toBe(true);
  await expect(page.locator('.student-history')).not.toContainText('其他學生測試工具');
  await studentSizeProof();
  await page.screenshot({ path: '.local/validation/student-history-1650.png', fullPage: true });
  await page.getByRole('button', { name: '返回', exact: true }).click();
  await page.getByRole('button', { name: '返回', exact: true }).click();
  await page.getByLabel('完整學號', { exact: true }).fill(fixture.other.studentNo);
  await page.getByRole('button', { name: '下一步', exact: true }).click();
  await page.getByRole('button', { name: '查紀錄', exact: true }).click();
  await expect(page.locator('.student-history')).toContainText('其他學生測試工具');
  await expect(page.locator('.student-history')).not.toContainText('歷史查詢測試夾具');
  await page.clock.install();
  await page.getByRole('button', { name: '返回', exact: true }).click();
  await page.getByRole('button', { name: '查紀錄', exact: true }).click();
  await page.clock.fastForward(120001);
  await expect(page.getByRole('button', { name: '工具借還', exact: true })).toBeVisible();
  const cleared = await page.evaluate(() => window.neo.call<any>('snapshot'));
  expect(cleared.members).toHaveLength(0);
  expect(cleared.loans).toHaveLength(0);
});

test('未知刷卡與新學號逐頁建檔、確認綁卡、取消與閒置不保留個人資料', async () => {
  const original = await page.evaluate(() => window.neo.call<any>('snapshot'));
  const member = original.members[0],
    reviewer = original.staff.find((s: any) => s.enabled);
  await page.getByRole('button', { name: '登出', exact: true }).click();
  await scan('0A0B0C0D');
  await expect(page.getByRole('heading', { name: '學號', exact: true })).toBeVisible();
  await page.getByLabel('完整學號', { exact: true }).fill(member.studentNo);
  await page.getByRole('button', { name: '下一步', exact: true }).click();
  await expect(page.getByRole('heading', { name: '綁定學生證', exact: true })).toBeVisible();
  await expect(page.locator('.student-person')).toContainText(member.name);
  await page.getByRole('button', { name: '是，交給助教確認', exact: true }).click();
  await approveByAccount(reviewer.name);
  await page.getByRole('button', { name: '確認綁定', exact: true }).click();
  await expect(page.getByRole('heading', { name: '借還工具', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '返回', exact: true }).click();
  await page.getByRole('button', { name: '返回', exact: true }).click();
  await scan('0A0B0C0D');
  await expect(page.getByRole('heading', { name: '借還工具', exact: true })).toBeVisible();
  await expect(page.locator('.student-person')).toContainText(member.name);
  await page.getByRole('button', { name: '返回', exact: true }).click();
  await page.getByRole('button', { name: '返回', exact: true }).click();
  await studentEntry('M11510088');
  await expect(page.getByRole('heading', { name: '新增學生', exact: true })).toBeVisible();
  await page.getByLabel('姓名', { exact: true }).fill('新測試同學');
  await page.getByLabel('電話（選填）', { exact: true }).fill('0900000000');
  await studentSizeProof();
  await page.screenshot({
    path: '.local/validation/student-step-registration.png',
    fullPage: true,
  });
  await page.getByRole('button', { name: '交給助教確認', exact: true }).click();
  await expect(page.getByRole('button', { name: '確認建立', exact: true })).toBeDisabled();
  await approveByAccount(reviewer.name);
  await page.getByRole('button', { name: '確認建立', exact: true }).click();
  await expect(page.locator('.student-person')).toContainText('新測試同學');
  expect((await page.evaluate(() => window.neo.call<any>('snapshot'))).session).toBeNull();
  await page.getByRole('button', { name: '返回', exact: true }).click();
  await page.getByRole('button', { name: '返回', exact: true }).click();
  await page.clock.install();
  await studentEntry('M11510089');
  await expect(page.getByRole('heading', { name: '新增學生', exact: true })).toBeVisible();
  await page.clock.fastForward(120001);
  await expect(page.getByRole('button', { name: '工具借還', exact: true })).toBeVisible();
  expect((await page.evaluate(() => window.neo.call<any>('snapshot'))).members).toHaveLength(0);
});

async function approveByAccount(name: string) {
  await page.getByRole('button', { name: '助教帳號', exact: true }).click();
  await page.getByLabel('助教帳號', { exact: true }).fill(name);
  await page.getByLabel('助教密碼', { exact: true }).fill('demo12345');
}

test('助教卡由管理員綁定，學生最後刷卡確認而不建立管理登入', async () => {
  const original = await page.evaluate(() => window.neo.call<any>('snapshot'));
  const admin = original.staff.find((s: any) => s.role === 'admin');
  const member = original.members[0];
  await nav('系統設定');
  await page.getByRole('button', { name: '助教帳號', exact: true }).click();
  await page.getByRole('button', { name: `綁定${admin.name}助教卡`, exact: true }).click();
  await scan('A1B2C3D4');
  await expect(page.getByRole('dialog')).toContainText('A1B2C3D4');
  await page.getByRole('button', { name: '確認綁定助教卡', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await page.evaluate(
    (memberId) => window.neo.call('card.bind', { memberId, uid: 'A1B2C3D4' }),
    member.id,
  );
  await page.getByRole('button', { name: '登出', exact: true }).click();
  await studentEntry(member.studentNo);
  await page.getByRole('button', { name: '借工具', exact: true }).click();
  await page.getByLabel('工具名稱', { exact: true }).fill('電鑽');
  await page.getByRole('button', { name: '新增', exact: true }).click();
  await page.getByRole('button', { name: '交給助教確認', exact: true }).click();
  await expect(page.getByRole('button', { name: '確認借用', exact: true })).toBeDisabled();
  await scan('A1B2C3D4');
  await expect(page.locator('.student-card-prompt')).toContainText(admin.name);
  await expect(page.getByRole('button', { name: '確認借用', exact: true })).toBeEnabled();
  await page.screenshot({ path: '.local/validation/student-card-review.png', fullPage: true });
  await page.getByRole('button', { name: '確認借用', exact: true }).click();
  await expect(page.getByRole('heading', { name: '借用成功', exact: true })).toBeVisible();
  expect((await page.evaluate(() => window.neo.call<any>('snapshot'))).session).toBeNull();
});

test('搜尋工具先刷助教卡登入；一般刷卡與取消不登入，助教權限不升級', async () => {
  const original = await page.evaluate(() => window.neo.call<any>('snapshot'));
  const assistant = await page.evaluate(async () => {
    const id = await window.neo.call<string>('staff.save', {
      name: '查詢值班助教',
      password: 'card-login-test-password',
      role: 'assistant',
      enabled: true,
    });
    await window.neo.call('staff.card.bind', { staffId: id, uid: '04A1B2C3' });
    return id;
  });
  await page.getByRole('button', { name: '登出', exact: true }).click();
  await scan('04A1B2C3');
  expect((await page.evaluate(() => window.neo.call<any>('snapshot'))).session).toBeNull();
  await expect(page.locator('.student-app')).toBeVisible();
  await expect(page.locator('.student-person')).toContainText(original.members[0].studentNo);
  await page.getByRole('button', { name: '搜尋工具', exact: true }).click();
  const prompt = page.getByRole('region', { name: '助教學生證登入', exact: true });
  await expect(prompt).toHaveAttribute('data-ready', 'true');
  await page.screenshot({ path: '.local/validation/staff-card-login.png', fullPage: true });
  expect((await page.evaluate(() => window.neo.call<any>('snapshot'))).loans).toHaveLength(0);
  await scan('00010203');
  await expect(prompt).toContainText('這張卡不是已啟用的助教卡');
  expect((await page.evaluate(() => window.neo.call<any>('snapshot'))).session).toBeNull();
  await scan('04A1B2C3');
  await expect(page.getByRole('heading', { name: '借還紀錄', exact: true })).toBeVisible();
  const state = await page.evaluate(() => window.neo.call<any>('snapshot'));
  expect(state.session.id).toBe(assistant);
  expect(state.session.role).toBe('assistant');
  await page
    .getByRole('textbox', { name: '搜尋學生、工具、學號或助教', exact: true })
    .fill(original.loans[0].items[0].toolName);
  await expect(page.locator('tbody')).toContainText(original.loans[0].memberName);
  await expect(page.locator('tbody')).toContainText(original.loans[0].phone);
  expect(
    await page.evaluate(async () => {
      try {
        await window.neo.call('archive');
        return false;
      } catch {
        return true;
      }
    }),
  ).toBe(true);
  await page.getByRole('button', { name: '登出', exact: true }).click();
  await page.getByRole('button', { name: '搜尋工具', exact: true }).click();
  await expect(prompt).toHaveAttribute('data-ready', 'true');
  await page.getByRole('button', { name: '返回學生借還', exact: true }).click();
  await scan('04A1B2C3');
  const cancelled = await page.evaluate(() => window.neo.call<any>('snapshot'));
  expect(cancelled.session).toBeNull();
  expect(cancelled.members).toHaveLength(1);
  expect(cancelled.loans.every((loan: any) => loan.memberId === cancelled.members[0].id)).toBe(
    true,
  );
});

test('成功頁笑話預設關閉，管理員開關與內容重啟保留，學生成功後才顯示', async () => {
  test.setTimeout(180000);
  const original = await page.evaluate(() => window.neo.call<any>('snapshot'));
  const student = original.members.find((m: any) => m.enabled);
  const reviewer = original.staff.find((s: any) => s.role === 'admin');
  const tool = original.tools.find((t: any) => t.enabled && t.available >= 2);
  const message = '測試第一行\n測試第二行';
  await nav('系統設定');
  await expect(page.getByLabel('借還成功後顯示笑話')).not.toBeChecked();
  await page.locator('summary').filter({ hasText: '笑話內容' }).click();
  await page.getByRole('button', { name: '新增笑話', exact: true }).click();
  await page.getByLabel('笑話 1', { exact: true }).fill(message);
  await page.getByRole('button', { name: '儲存笑話設定', exact: true }).click();
  expect(
    (await page.evaluate(() => window.neo.call<any>('snapshot'))).settings.showSuccessJokes,
  ).toBe('false');
  await page.getByLabel('借還成功後顯示笑話').check();
  await page.getByRole('button', { name: '儲存笑話設定', exact: true }).click();
  await expect
    .poll(
      async () =>
        (await page.evaluate(() => window.neo.call<any>('snapshot'))).settings.showSuccessJokes,
    )
    .toBe('true');
  await app.close();
  app = await electron.launch({ args: [resolve('.')], env: environment() });
  page = await app.firstWindow();
  await expect(page.getByRole('heading', { name: '工作台', exact: true })).toBeVisible();
  await nav('系統設定');
  await expect(page.getByLabel('借還成功後顯示笑話')).toBeChecked();
  await page.locator('summary').filter({ hasText: '笑話內容' }).click();
  await expect(page.getByLabel('笑話 1', { exact: true })).toHaveValue(message);
  await page.screenshot({ path: '.local/validation/success-jokes-settings.png', fullPage: true });
  async function borrow() {
    await page.getByRole('button', { name: '登出', exact: true }).click();
    await studentEntry(student.studentNo);
    await page.getByRole('button', { name: '借工具', exact: true }).click();
    await expect(page.locator('.student-success-joke')).toHaveCount(0);
    await page.getByLabel('工具名稱', { exact: true }).fill(tool.name);
    await page.getByRole('button', { name: '新增', exact: true }).click();
    await page.getByRole('button', { name: '交給助教確認', exact: true }).click();
    await approveByAccount(reviewer.name);
    await page.getByRole('button', { name: '確認借用', exact: true }).click();
    await expect(page.getByRole('heading', { name: '借用成功', exact: true })).toBeVisible();
  }
  await borrow();
  await expect(page.locator('.student-success-joke')).toHaveText(message);
  await page.screenshot({ path: '.local/validation/success-jokes-student.png', fullPage: true });
  await app.close();
  app = await electron.launch({ args: [resolve('.')], env: environment() });
  page = await app.firstWindow();
  await expect(page.getByRole('heading', { name: '工作台', exact: true })).toBeVisible();
  await nav('系統設定');
  await page.getByLabel('借還成功後顯示笑話').uncheck();
  await page.getByRole('button', { name: '儲存笑話設定', exact: true }).click();
  await expect
    .poll(
      async () =>
        (await page.evaluate(() => window.neo.call<any>('snapshot'))).settings.showSuccessJokes,
    )
    .toBe('false');
  await borrow();
  await expect(page.locator('.student-success-joke')).toHaveCount(0);
  const publicState = await page.evaluate(() => window.neo.call<any>('snapshot'));
  expect(publicState.settings.successJokes).toBe('[]');
});
