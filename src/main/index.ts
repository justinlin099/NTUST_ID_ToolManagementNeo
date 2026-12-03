import { app, BrowserWindow, ipcMain, dialog, shell, screen } from 'electron';
import { join, resolve, dirname, extname } from 'node:path';
import {
  mkdirSync,
  copyFileSync,
  renameSync,
  existsSync,
  readFileSync,
  realpathSync,
  writeFileSync,
  unlinkSync,
} from 'node:fs';
import { pathToFileURL } from 'node:url';
import { Store } from './store';
import Database from './sqlite';
import { Reader } from './reader';
import { simulatorPort } from './simulator-config';
import { Kiosk } from './kiosk';
import { validateRequest } from '../shared/contracts';
import { protectActiveDatabase, validateBackup } from './backup';
import { createArchive } from './archive';
import { StaffCardLogin } from './card-login';
import { csv, decodeCsv, importMembers, previewLegacy, importLegacy } from './transfer';
import type { Snapshot, Tile, Staff } from '../shared/types';

const demo = process.env.NEO_DEMO === '1';
const test = process.env.NEO_TEST === '1';
const defaultDataPath = resolve(app.getPath('userData')).toLowerCase();
const simulatedReaderPort = simulatorPort(process.env, defaultDataPath);
if (
  (demo || test) &&
  (!process.env.NEO_DATA_DIR || resolve(process.env.NEO_DATA_DIR).toLowerCase() === defaultDataPath)
) {
  console.error('示範與測試模式必須指定獨立的 NEO_DATA_DIR，不能使用正式資料目錄。');
  process.exit(1);
}
if (process.env.NEO_DATA_DIR) app.setPath('userData', resolve(process.env.NEO_DATA_DIR));
if (!app.requestSingleInstanceLock() && !test) app.quit();
let window: BrowserWindow | null = null,
  store: Store,
  kiosk: Kiosk,
  session: Staff | null = null;
const reader = new Reader({ simulatorPort: simulatedReaderPort });
const cardLogin = new StaffCardLogin(() => store);
let cardSession: { challengeId: string; staffId: string } | null = null;
let importPath: string | null = null;
let importFingerprint = '';
let loginAttempts = 0,
  loginBlockedUntil = 0;
function snapshot(): Snapshot {
  if (session) {
    try {
      session = store.actor(session.id);
    } catch {
      session = null;
    }
  }
  const current = !session ? kiosk.member() : null;
  const members = session ? store.members() : current ? [{ ...current, phone: '', cards: [] }] : [],
    tools = session ? store.tools() : store.tools().filter((t) => t.enabled),
    loans = session
      ? store.loans()
      : current
        ? store
            .loans()
            .filter((l) => l.memberId === current.id)
            .map((l) => ({ ...l, phone: '' }))
        : [];
  const settings = store.settings();
  const publicTiles = (JSON.parse(settings.tiles) as Tile[]).filter(
    (t) => t.kind !== 'internal' || ['home', 'checkout', 'returns'].includes(t.target),
  );
  const dateKey = (date: string) =>
    new Date(date).toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' });
  const today = dateKey(new Date().toISOString());
  return {
    members,
    tools,
    loans,
    staff: session
      ? store.staff()
      : store
          .staff()
          .filter((s) => s.enabled)
          .map((s) => ({ id: s.id, name: s.name, enabled: s.enabled, role: 'assistant' })),
    tiles: session ? (JSON.parse(settings.tiles) as Tile[]) : publicTiles,
    settings: session
      ? settings
      : {
          title: settings.title,
          subtitle: settings.subtitle,
          announcement: settings.announcement,
          showSuccessJokes: settings.showSuccessJokes,
          successJokes: settings.showSuccessJokes === 'true' ? settings.successJokes : '[]',
          textScale: settings.textScale,
          tiles: JSON.stringify(publicTiles),
        },
    session,
    reader: reader.state,
    dataPath: session?.role === 'admin' ? store.path : '',
    setupRequired: store.setupRequired(),
    kiosk: !session && !store.setupRequired(),
    demo,
    stats: {
      outstanding: loans.reduce((s, l) => s + l.outstanding, 0),
      borrowers: new Set(loans.filter((l) => l.outstanding > 0).map((l) => l.memberId)).size,
      today: loans.filter((l) => dateKey(l.borrowedAt) === today).length,
      overdue: loans.filter((l) => l.outstanding > 0 && l.dueAt && Date.parse(l.dueAt) < Date.now())
        .length,
    },
    recent: loans.slice(0, 5),
  };
}
async function openFile(filters: Electron.FileFilter[]) {
  const result = await dialog.showOpenDialog(window!, { properties: ['openFile'], filters });
  return result.canceled ? null : result.filePaths[0];
}
async function saveFile(defaultPath: string, filters: Electron.FileFilter[]) {
  const result = await dialog.showSaveDialog(window!, { defaultPath, filters });
  return result.canceled ? null : result.filePath;
}
async function backupAuto(label: string) {
  const root = join(app.getPath('userData'), 'backups');
  mkdirSync(root, { recursive: true });
  const path = join(root, `${label}-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);
  await store.backup(path);
  return path;
}
async function call(action: string, payload: any) {
  if (typeof action !== 'string' || (payload && JSON.stringify(payload).length > 1024 * 1024))
    throw new Error('請求格式不正確');
  payload = validateRequest(action, payload);
  if (action === 'snapshot') return snapshot();
  if (action === 'setup') {
    cardLogin.reset();
    cardSession = null;
    session = store.setup(payload.name, payload.password);
    return snapshot();
  }
  if (action === 'login') {
    cardLogin.reset();
    cardSession = null;
    if (Date.now() < loginBlockedUntil) throw new Error('登入嘗試過多，請稍候 30 秒');
    try {
      session = store.login(String(payload.name ?? ''), String(payload.password ?? ''));
      loginAttempts = 0;
      return snapshot();
    } catch (error) {
      if (++loginAttempts >= 5) {
        loginBlockedUntil = Date.now() + 30000;
        loginAttempts = 0;
      }
      throw error;
    }
  }
  if (action === 'logout') {
    cardLogin.reset();
    cardSession = null;
    session = null;
    kiosk.reset();
    return snapshot();
  }
  if (action === 'login.card.begin') {
    if (session || store.setupRequired()) throw new Error('請先進入助教登入頁');
    if (Date.now() < loginBlockedUntil) throw new Error('登入嘗試過多，請稍候 30 秒');
    kiosk.reset();
    return cardLogin.begin();
  }
  if (action === 'login.card.cancel') {
    cardLogin.cancel(payload.challengeId);
    if (
      cardSession &&
      cardSession.challengeId === payload.challengeId &&
      session?.id === cardSession.staffId
    ) {
      session = null;
      cardSession = null;
      kiosk.reset();
    }
    return true;
  }
  if (action === 'login.card.complete') {
    if (session) throw new Error('助教已登入');
    if (Date.now() < loginBlockedUntil) throw new Error('登入嘗試過多，請稍候 30 秒');
    try {
      session = cardLogin.complete(payload.challengeId, payload.token);
      cardSession = { challengeId: payload.challengeId, staffId: session.id };
      loginAttempts = 0;
      return snapshot();
    } catch (error) {
      if (++loginAttempts >= 5) {
        loginBlockedUntil = Date.now() + 30000;
        loginAttempts = 0;
      }
      throw error;
    }
  }
  if (action === 'test.scan' && test) {
    reader.feed(payload.uid + '\n');
    return true;
  }
  if (!session && action.startsWith('kiosk.')) {
    const reviewed = (operation: string): any => {
      const { reviewId, approval, ...draft } = payload;
      const staff = kiosk.authorizeReview(operation, draft, reviewId, approval);
      return { ...draft, reviewerId: staff.id };
    };
    switch (action) {
      case 'kiosk.review.begin': {
        const checked = validateRequest('kiosk.' + payload.operation, {
          ...payload.draft,
          reviewId: 'prepare',
          approval: { kind: 'account', name: 'prepare', password: 'prepare' },
        });
        const { reviewId: _id, approval: _proof, ...draft } = checked;
        return kiosk.prepareReview(payload.operation, draft);
      }
      case 'kiosk.register':
        kiosk.register(reviewed('register'));
        kiosk.finishReview();
        return snapshot();
      case 'kiosk.card.bind':
        {
          const input = reviewed('card.bind');
          kiosk.bindPendingCard(input.reviewerId, input.scanToken);
          kiosk.finishReview();
        }
        reader.feedback(true);
        return snapshot();
      case 'kiosk.card.dismiss':
        kiosk.dismissCard();
        return true;
      case 'kiosk.identify':
        kiosk.identify(payload);
        return snapshot();
      case 'kiosk.reset':
        kiosk.reset();
        return snapshot();
      case 'kiosk.checkout': {
        const result = kiosk.checkout(reviewed('checkout'));
        kiosk.reset();
        reader.feedback(true);
        return result;
      }
      case 'kiosk.return':
        kiosk.returnItems(reviewed('return'));
        kiosk.reset();
        reader.feedback(true);
        return true;
      default:
        throw new Error('不支援的學生操作');
    }
  }
  if (!session && action === 'tile.open') {
    const tile = (JSON.parse(store.settings().tiles) as Tile[]).find(
      (t) => t.id === payload.id && t.enabled,
    );
    if (!tile || tile.kind === 'internal') throw new Error('此圖塊需要管理登入');
    if (tile.kind === 'url') {
      const url = new URL(tile.target);
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
        throw new Error('不允許的網址');
      await shell.openExternal(url.href);
    } else if (tile.kind === 'file') {
      if (
        !['.pdf', '.txt', '.png', '.jpg', '.jpeg', '.docx', '.xlsx', '.pptx'].includes(
          extname(tile.target).toLowerCase(),
        )
      )
        throw new Error('僅可開啟文件或圖片');
      const error = await shell.openPath(tile.target);
      if (error) throw new Error(error);
    }
    return true;
  }
  const actor = store.actor(session?.id ?? null);
  switch (action) {
    case 'member.save':
      return store.saveMember(actor.id, payload);
    case 'card.bind': {
      const result = store.bindCard(actor.id, payload.memberId, payload.uid);
      reader.feedback(true);
      return result;
    }
    case 'card.revoke':
      return store.revokeCard(actor.id, payload.uid);
    case 'card.lookup':
      return store.resolveCard(payload.uid);
    case 'tool.save':
      return store.saveTool(actor.id, payload);
    case 'loan.checkout': {
      const result = store.checkout(actor.id, payload);
      reader.feedback(true);
      return result;
    }
    case 'loan.return': {
      const result = store.returnItems(actor.id, payload);
      reader.feedback(true);
      return result;
    }
    case 'staff.save':
      return store.saveStaff(actor.id, payload);
    case 'staff.card.bind':
      return store.bindStaffCard(actor.id, payload.staffId, payload.uid);
    case 'staff.card.revoke':
      return store.revokeStaffCard(actor.id, payload.uid);
    case 'settings.legacyJokes':
      return store.legacyJokes(actor.id);
    case 'settings.save':
      store.saveSettings(actor.id, payload);
      if ('readerPort' in payload || 'readerBaud' in payload) {
        const s = store.settings();
        if (!test || simulatedReaderPort) void reader.start(s.readerPort, Number(s.readerBaud));
      }
      return true;
    case 'reader.ports':
      return reader.ports();
    case 'reader.reconnect': {
      store.actor(actor.id, true);
      const s = store.settings();
      if (!test || simulatedReaderPort) void reader.start(s.readerPort, Number(s.readerBaud));
      return true;
    }
    case 'audit':
      store.actor(actor.id, true);
      return store.auditRows();
    case 'returns.list':
      return store.returnRows();
    case 'tile.open': {
      const tile = (JSON.parse(store.settings().tiles) as Tile[]).find(
        (t) => t.id === payload.id && t.enabled,
      );
      if (!tile) throw new Error('圖塊不存在');
      if (tile.kind === 'url') {
        const url = new URL(tile.target);
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
          throw new Error('不允許的網址');
        await shell.openExternal(url.href);
      }
      if (tile.kind === 'file') {
        if (
          !['.pdf', '.txt', '.png', '.jpg', '.jpeg', '.docx', '.xlsx', '.pptx'].includes(
            extname(tile.target).toLowerCase(),
          )
        )
          throw new Error('僅可開啟文件或圖片');
        if (!existsSync(tile.target)) throw new Error('檔案不存在');
        const error = await shell.openPath(tile.target);
        if (error) throw new Error(error);
      }
      return true;
    }
    case 'file.choose':
      store.actor(actor.id, true);
      return openFile([
        {
          name: '文件與圖片',
          extensions: ['pdf', 'txt', 'png', 'jpg', 'jpeg', 'docx', 'xlsx', 'pptx'],
        },
      ]);
    case 'members.import': {
      const path = await openFile([{ name: 'CSV', extensions: ['csv'] }]);
      if (!path) return null;
      const buffer = readFileSync(path);
      if (buffer.length > 20 * 1024 * 1024) throw new Error('CSV 超過 20 MB');
      return importMembers(store, actor.id, decodeCsv(buffer));
    }
    case 'export': {
      let rows: unknown[][];
      const kind = payload.kind;
      if (kind === 'legacy') {
        store.actor(actor.id, true);
        if (!store.db.prepare("SELECT name FROM sqlite_master WHERE name='legacy_raw'").get())
          throw new Error('尚未移轉舊版資料');
        rows = [
          ['來源表', '來源列', '原始資料 JSON'],
          ...store.db
            .prepare(
              'SELECT source_table,source_row,raw_json FROM legacy_raw ORDER BY import_id,source_table,source_row',
            )
            .all()
            .map((row) => [row.source_table, row.source_row, row.raw_json]),
        ];
      } else if (kind === 'members')
        rows = [
          ['學號', '姓名', '電話', '系級', '啟用', '已綁定 UID'],
          ...store
            .members()
            .map((m) => [m.studentNo, m.name, m.phone, m.department, m.enabled, m.cards.join(';')]),
        ];
      else if (kind === 'returns')
        rows = [
          ['學號', '姓名', '工具', '歸還數量', '歸還時間', '歸還助教', '備註'],
          ...(store.returnRows() as any[]).map((r) => [
            r.studentNo,
            r.memberName,
            r.toolName,
            r.quantity,
            r.returnedAt,
            r.staffName,
            r.note,
          ]),
        ];
      else
        rows = [
          [
            '借用編號',
            '學號',
            '姓名',
            '電話',
            '工具',
            '借用數量',
            '已還數量',
            '未還數量',
            '借出時間',
            '預計歸還時間',
            '借出助教',
            '備註',
          ],
          ...store
            .loans()
            .flatMap((l) =>
              l.items.map((i) => [
                l.id,
                l.studentNo,
                l.memberName,
                l.phone,
                i.toolName,
                i.quantity,
                i.returned,
                i.quantity - i.returned,
                l.borrowedAt,
                l.dueAt,
                l.staffName,
                l.note,
              ]),
            ),
        ];
      const path = await saveFile(`Neo-${kind}-${new Date().toISOString().slice(0, 10)}.csv`, [
        { name: 'CSV', extensions: ['csv'] },
      ]);
      if (path) {
        protectActiveDatabase(path, store.path);
        writeFileSync(path, csv(rows), 'utf8');
      }
      return path;
    }
    case 'archive': {
      store.actor(actor.id, true);
      const selection = await dialog.showOpenDialog(window!, {
        properties: ['openDirectory', 'createDirectory'],
        title: '選擇封存資料夾',
      });
      if (selection.canceled || !selection.filePaths[0]) return null;
      return createArchive(store, actor.id, selection.filePaths[0]);
    }
    case 'backup': {
      store.actor(actor.id, true);
      const path = await saveFile(`Neo-backup-${new Date().toISOString().slice(0, 10)}.db`, [
        { name: 'Neo 完整備份', extensions: ['db'] },
      ]);
      if (!path) return null;
      protectActiveDatabase(path, store.path);
      await store.backup(path);
      store.audit(actor.id, 'backup', {});
      return path;
    }
    case 'restore': {
      store.actor(actor.id, true);
      const path = await openFile([{ name: 'Neo 完整備份', extensions: ['db'] }]);
      if (!path) return null;
      protectActiveDatabase(path, store.path);
      validateBackup(path);
      const answer = await dialog.showMessageBox(window!, {
        title: '還原完整備份',
        type: 'warning',
        buttons: ['取消', '還原備份'],
        defaultId: 0,
        cancelId: 0,
        message: '將以備份取代目前資料',
        detail: '會先自動備份目前資料，還原完成後需重新登入。',
      });
      if (answer.response !== 1) return null;
      const previous = await backupAuto('before-restore');
      const staging = join(dirname(store.path), 'restore-staging.db');
      const source = new Database(path, { readonly: true });
      try {
        await source.backup(staging);
      } finally {
        source.close();
      }
      // Check the staged copy too: the selected file may change while the user confirms.
      validateBackup(staging);
      reader.stop();
      store.close();
      for (const suffix of ['-wal', '-shm'])
        if (existsSync(store.path + suffix)) unlinkSync(store.path + suffix);
      try {
        renameSync(staging, store.path);
      } catch (error) {
        copyFileSync(previous, store.path);
        store = new Store(store.path);
        kiosk = new Kiosk(store);
        throw error;
      }
      store = new Store(store.path);
      kiosk = new Kiosk(store);
      session = null;
      const s = store.settings();
      if (!test || simulatedReaderPort) void reader.start(s.readerPort, Number(s.readerBaud));
      return { previous };
    }
    case 'legacy.preview': {
      store.actor(actor.id, true);
      importPath = await openFile([{ name: '舊版 Tools.db', extensions: ['db'] }]);
      if (!importPath) {
        importFingerprint = '';
        return null;
      }
      const preview = previewLegacy(importPath);
      importFingerprint = preview.fingerprint;
      return preview;
    }
    case 'legacy.import': {
      store.actor(actor.id, true);
      if (!importPath) throw new Error('請先選擇並預覽舊資料庫');
      if (previewLegacy(importPath).fingerprint !== importFingerprint) {
        importPath = null;
        throw new Error('舊資料庫在預覽後有變更，請重新選擇並確認');
      }
      await backupAuto('before-legacy-import');
      const result = importLegacy(store, actor.id, importPath);
      importPath = null;
      return result;
    }
    case 'test.scan':
      if (test) {
        reader.feed(payload.uid + '\n');
        return true;
      }
      throw new Error('測試模式未啟用');
    default:
      throw new Error('不支援的操作');
  }
}

app.whenReady().then(() => {
  mkdirSync(app.getPath('userData'), { recursive: true });
  store = new Store(join(app.getPath('userData'), 'tools-neo.db'), demo);
  kiosk = new Kiosk(store);
  if (demo) session = store.staff().find((s) => s.role === 'admin') ?? null;
  const area = screen.getPrimaryDisplay().workAreaSize;
  // Chromium's ASAR file loader needs the physical archive path, not an 8.3 alias.
  // Windows TEMP can point to e.g. C:\Users\NEOTES~1 on an otherwise normal profile.
  const applicationRoot = realpathSync.native(app.getAppPath());
  window = new BrowserWindow({
    width: Math.min(1500, area.width),
    height: Math.min(960, area.height),
    minWidth: 680,
    minHeight: 560,
    show: !test,
    backgroundColor: '#f5f7f8',
    title: simulatedReaderPort ? 'Tool Management Neo — 模擬讀卡機測試' : 'Tool Management Neo',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(applicationRoot, 'dist/main/preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: !test,
    },
  });
  const devUrl = process.env.NEO_DEV_URL;
  const renderer = join(applicationRoot, 'dist/renderer/index.html');
  const allowedUrl = devUrl || pathToFileURL(renderer).href;
  const trusted = (url: string) =>
    devUrl ? new URL(url).origin === new URL(devUrl).origin : url.split('#')[0] === allowedUrl;
  window.webContents.on('will-navigate', (event, url) => {
    if (!trusted(url)) event.preventDefault();
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.session.setPermissionRequestHandler((_wc, _permission, callback) =>
    callback(false),
  );
  ipcMain.handle('neo:call', async (event, action, payload) => {
    try {
      if (
        event.sender !== window?.webContents ||
        event.senderFrame !== window.webContents.mainFrame ||
        !trusted(event.senderFrame.url)
      )
        throw new Error('不允許的呼叫來源');
      return { ok: true, value: await call(action, payload) };
    } catch (error) {
      const raw = error instanceof Error ? error.message : '操作失敗';
      const message = /UNIQUE constraint failed/.test(raw)
        ? '學號、卡號、工具或帳號名稱重複，請確認資料'
        : raw;
      return { ok: false, error: message };
    }
  });
  reader.on('status', (state) => window?.webContents.send('neo:reader', state));
  reader.on('scan', (event) => {
    if (!window?.isDestroyed()) {
      const loginProof = !session ? cardLogin.scanned(event.uid) : null;
      if (loginProof) {
        window?.webContents.send('neo:scan', { ...event, member: null, loginProof });
        return;
      }
      const member = store.resolveCard(event.uid);
      const staff = store.resolveStaffCard(event.uid);
      const reviewProof = !session && staff ? kiosk.approveCard(event.uid) : null;
      const reviewer =
        !session && staff && (reviewProof || !member)
          ? (reviewProof ?? { id: staff.id, name: staff.name })
          : undefined;
      const bindingToken = !session && !reviewer ? kiosk.scanned(event.uid) : undefined;
      window?.webContents.send('neo:scan', {
        ...event,
        bindingToken,
        reviewer,
        member: session || !member ? member : { ...member, phone: '', cards: [] },
      });
    }
  });
  if (test && process.env.NEO_SMOKE === '1') {
    window.webContents.session.webRequest.onBeforeRequest(
      { urls: ['http://*/*', 'https://*/*'] },
      (_details, callback) => callback({ cancel: true }),
    );
    window.webContents.once('did-finish-load', async () => {
      try {
        const heading = await window!.webContents.executeJavaScript(
          'new Promise((resolve,reject)=>{const start=Date.now();function check(){const heading=document.querySelector(".page-heading h1")?.textContent;if(heading)resolve(heading);else if(Date.now()-start>10000)reject(new Error("工作台未載入"));else setTimeout(check,50);}check();})',
        );
        const bridge = await window!.webContents.executeJavaScript(
          'typeof window.neo?.call === "function"',
        );
        await reader.ports();
        writeFileSync(
          join(app.getPath('userData'), 'smoke-result.json'),
          JSON.stringify({
            version: app.getVersion(),
            heading,
            bridge,
            visible: window!.isVisible(),
            members: store.members().length,
            loans: store.loans().length,
            networkBlocked: true,
            nativeBindingLoaded: true,
          }),
        );
      } finally {
        setTimeout(() => app.quit(), 150);
      }
    });
  }
  if (devUrl) void window.loadURL(devUrl);
  else void window.loadFile(renderer);
  if (!test || simulatedReaderPort) {
    const settings = store.settings();
    void reader.start(settings.readerPort, Number(settings.readerBaud));
  }
  window.on('closed', () => {
    window = null;
  });
});
app.on('second-instance', () => {
  if (window) {
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  }
});
app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => {
  reader.stop();
  if (store?.db) {
    try {
      store.close();
    } catch {
      /* Already closed. */
    }
  }
});
