import Database from './sqlite';
import { validateRequest } from '../shared/contracts';
import { randomUUID, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Loan, LoanItem, Member, ReturnEvent, Staff, Tile, Tool } from '../shared/types';
import { legacyHomeTiles } from '../shared/home-tiles';

const id = () => randomUUID();
const now = () => new Date().toISOString();
const text = (value: unknown, label: string, max = 250) => {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max)
    throw new Error(`${label}不可空白，且最多 ${max} 字`);
  return value.trim();
};
const qty = (value: unknown) => {
  if (!Number.isSafeInteger(value) || Number(value) < 1 || Number(value) > 99999)
    throw new Error('數量須為 1–99999 的整數');
  return Number(value);
};
export function normalizeUid(input: string) {
  if (typeof input !== 'string') throw new Error('UID 必須為文字');
  const uid = input.replace(/[\s:-]/g, '').toUpperCase();
  if (!/^(?:[0-9A-F]{8}|[0-9A-F]{14}|[0-9A-F]{20})$/.test(uid))
    throw new Error('UID 必須為 4、7 或 10 位元組的十六進位卡號');
  return uid;
}
function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(password, salt, 64).toString('hex')}`;
}
function verifyPassword(password: string, hash: string) {
  const [salt, stored] = hash.split(':');
  if (!salt || !stored) return false;
  const expected = Buffer.from(stored, 'hex');
  const result = scryptSync(password, salt, 64);
  return expected.length === result.length && timingSafeEqual(expected, result);
}
const initialTiles: Tile[] = [
  {
    id: 'checkout',
    title: '借用工具',
    subtitle: '刷學生證，開始借用',
    kind: 'internal',
    target: 'checkout',
    icon: 'tool',
    color: 'mint',
    enabled: true,
    order: 0,
  },
  {
    id: 'returns',
    title: '歸還工具',
    subtitle: '查看未還項目，完成歸還',
    kind: 'internal',
    target: 'returns',
    icon: 'return',
    color: 'blue',
    enabled: true,
    order: 1,
  },
  {
    id: 'members',
    title: '學生與卡片',
    subtitle: '管理成員與學生證綁定',
    kind: 'internal',
    target: 'members',
    icon: 'users',
    color: 'violet',
    enabled: true,
    order: 2,
  },
  {
    id: 'history',
    title: '借還紀錄',
    subtitle: '搜尋與匯出歷史資料',
    kind: 'internal',
    target: 'history',
    icon: 'history',
    color: 'amber',
    enabled: true,
    order: 3,
  },
  ...legacyHomeTiles,
];

export class Store {
  db: Database;
  constructor(
    public path: string,
    demo = false,
  ) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new Database(path);
    if (
      this.db
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='schema_version'")
        .get()
    ) {
      const versions = this.db.prepare('SELECT version FROM schema_version').all();
      if (versions.length !== 1 || versions[0].version !== 1) {
        this.db.close();
        throw new Error('資料庫版本不相容，請使用對應版本的程式');
      }
    }
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
    this.db.pragma('busy_timeout = 5000');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS schema_version (version INTEGER PRIMARY KEY);
      INSERT OR IGNORE INTO schema_version VALUES (1);
      CREATE TABLE IF NOT EXISTS members (id TEXT PRIMARY KEY, student_no TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '', department TEXT NOT NULL DEFAULT '', enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN(0,1)), created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS cards (uid TEXT PRIMARY KEY, member_id TEXT NOT NULL REFERENCES members(id), active INTEGER NOT NULL DEFAULT 1, bound_at TEXT NOT NULL, bound_by TEXT NOT NULL, revoked_at TEXT);
      CREATE TABLE IF NOT EXISTS staff (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN('admin','assistant')), enabled INTEGER NOT NULL DEFAULT 1);
      CREATE TABLE IF NOT EXISTS staff_cards (uid TEXT PRIMARY KEY, staff_id TEXT NOT NULL REFERENCES staff(id), active INTEGER NOT NULL DEFAULT 1 CHECK(active IN(0,1)), bound_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS tools (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, category TEXT NOT NULL DEFAULT '一般工具', total INTEGER NOT NULL CHECK(total>=0), valuable INTEGER NOT NULL DEFAULT 0, quick INTEGER NOT NULL DEFAULT 0, enabled INTEGER NOT NULL DEFAULT 1, note TEXT NOT NULL DEFAULT '');
      CREATE TABLE IF NOT EXISTS loans (id TEXT PRIMARY KEY, member_id TEXT NOT NULL REFERENCES members(id), member_name TEXT NOT NULL, student_no TEXT NOT NULL, phone TEXT NOT NULL, borrowed_at TEXT NOT NULL, due_at TEXT, staff_id TEXT REFERENCES staff(id), staff_name TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', legacy INTEGER NOT NULL DEFAULT 0, request_id TEXT NOT NULL UNIQUE);
      CREATE TABLE IF NOT EXISTS loan_items (id TEXT PRIMARY KEY, loan_id TEXT NOT NULL REFERENCES loans(id), tool_id TEXT REFERENCES tools(id), tool_name TEXT NOT NULL, quantity INTEGER NOT NULL CHECK(quantity>0));
      CREATE TABLE IF NOT EXISTS returns (id TEXT PRIMARY KEY, item_id TEXT NOT NULL REFERENCES loan_items(id), quantity INTEGER NOT NULL CHECK(quantity>0), returned_at TEXT NOT NULL, staff_id TEXT REFERENCES staff(id), staff_name TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', request_id TEXT NOT NULL, UNIQUE(item_id,request_id));
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS audit (id TEXT PRIMARY KEY, at TEXT NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, detail TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS legacy_imports (fingerprint TEXT PRIMARY KEY, at TEXT NOT NULL, report TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS app_migrations (name TEXT PRIMARY KEY, at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS idx_loan_member ON loans(member_id);
      CREATE INDEX IF NOT EXISTS idx_items_loan ON loan_items(loan_id);
      CREATE INDEX IF NOT EXISTS idx_returns_item ON returns(item_id);
    `);
    const insert = this.db.prepare('INSERT OR IGNORE INTO settings VALUES (?,?)');
    for (const [key, value] of Object.entries({
      title: '設計工廠',
      subtitle: 'TOOL MANAGEMENT NEO',
      announcement: '',
      showSuccessJokes: 'false',
      successJokes: '[]',
      tiles: JSON.stringify(initialTiles),
      readerPort: '',
      readerBaud: '9600',
      textScale: '100',
    }))
      insert.run(key, value);
    this.restoreHomeLinks();
    this.db
      .prepare("UPDATE settings SET value='' WHERE key='announcement' AND value=?")
      .run('讓每一次創作，從工具就緒開始。');
    if (demo && !this.db.prepare('SELECT id FROM staff LIMIT 1').get()) this.seedDemo();
  }
  private restoreHomeLinks() {
    this.db.transaction(() => {
      const migration = 'legacy-home-links-v1';
      if (this.db.prepare('SELECT name FROM app_migrations WHERE name=?').get(migration)) return;
      const tiles = JSON.parse(this.settings().tiles) as Tile[];
      const missing = legacyHomeTiles.filter(
        (original) =>
          !tiles.some(
            (tile) =>
              tile.id === original.id ||
              tile.title === original.title ||
              (tile.kind === 'url' && tile.target.trim() === original.target),
          ),
      );
      // Preserve customized entries, including disabled ones, and stay within the tile limit.
      if (tiles.length + missing.length > 100) return;
      const order = Math.max(-1, ...tiles.map((tile) => tile.order)) + 1;
      if (missing.length)
        this.db
          .prepare("UPDATE settings SET value=? WHERE key='tiles'")
          .run(
            JSON.stringify([
              ...tiles,
              ...missing.map((tile, index) => ({ ...tile, order: order + index })),
            ]),
          );
      this.db.prepare('INSERT INTO app_migrations VALUES(?,?)').run(migration, now());
    })();
  }
  close() {
    this.db.close();
  }
  settings() {
    return Object.fromEntries(
      (this.db.prepare('SELECT * FROM settings').all() as { key: string; value: string }[]).map(
        (r) => [r.key, r.value],
      ),
    );
  }
  staff(): Staff[] {
    const staff = this.db
      .prepare('SELECT id,name,role,enabled FROM staff ORDER BY name')
      .all() as unknown as Staff[];
    const cards = this.db.prepare('SELECT uid,staff_id FROM staff_cards WHERE active=1').all() as {
      uid: string;
      staff_id: string;
    }[];
    return staff.map((s) => ({
      ...s,
      cards: cards.filter((c) => c.staff_id === s.id).map((c) => c.uid),
    }));
  }
  bindStaffCard(actorId: string, staffId: string, rawUid: string) {
    this.actor(actorId, true);
    this.actor(staffId);
    const uid = normalizeUid(rawUid);
    const existing = this.db
      .prepare('SELECT staff_id,active FROM staff_cards WHERE uid=?')
      .get(uid) as { staff_id: string; active: number } | undefined;
    if (existing?.active && existing.staff_id !== staffId)
      throw new Error('這張卡已綁定其他助教，請先停用舊綁定');
    this.db
      .prepare(
        'INSERT INTO staff_cards VALUES(?,?,1,?) ON CONFLICT(uid) DO UPDATE SET staff_id=excluded.staff_id,active=1,bound_at=excluded.bound_at',
      )
      .run(uid, staffId, now());
    this.audit(actorId, 'staff.card.bind', { staffId, uid });
  }
  revokeStaffCard(actorId: string, rawUid: string) {
    this.actor(actorId, true);
    const uid = normalizeUid(rawUid);
    this.db.prepare('UPDATE staff_cards SET active=0 WHERE uid=?').run(uid);
    this.audit(actorId, 'staff.card.revoke', { uid });
  }
  resolveStaffCard(rawUid: string): Staff | null {
    const uid = normalizeUid(rawUid);
    const row = this.db
      .prepare(
        'SELECT s.id,s.name,s.role,s.enabled FROM staff_cards c JOIN staff s ON s.id=c.staff_id WHERE c.uid=? AND c.active=1 AND s.enabled=1',
      )
      .get(uid);
    return (row as Staff | undefined) ?? null;
  }
  setupRequired() {
    return !this.db.prepare('SELECT id FROM staff LIMIT 1').get();
  }
  actor(staffId: string | null, admin = false): Staff {
    const staff = this.db
      .prepare('SELECT id,name,role,enabled FROM staff WHERE id=? AND enabled=1')
      .get(staffId ?? '') as Staff | undefined;
    if (!staff) throw new Error('請先登入助教帳號');
    if (admin && staff.role !== 'admin') throw new Error('此操作需要管理員權限');
    return staff;
  }
  audit(actor: string, action: string, detail: unknown) {
    this.db
      .prepare('INSERT INTO audit VALUES(?,?,?,?,?)')
      .run(id(), now(), actor, action, JSON.stringify(detail));
  }
  setup(name: string, password: string) {
    return this.db.transaction(() => {
      if (!this.setupRequired()) throw new Error('系統已完成初始設定');
      const staffId = id();
      if (password.length < 8 || password.length > 128) throw new Error('密碼須為 8–128 字');
      this.db
        .prepare('INSERT INTO staff VALUES(?,?,?,?,1)')
        .run(staffId, text(name, '管理員名稱', 50), hashPassword(password), 'admin');
      this.audit(staffId, 'setup', {});
      return this.actor(staffId);
    })();
  }
  authenticate(name: string, password: string): Staff {
    const staff = this.db.prepare('SELECT * FROM staff WHERE name=? AND enabled=1').get(name) as
      { id: string; password_hash: string } | undefined;
    if (!staff || !verifyPassword(password, staff.password_hash))
      throw new Error('帳號或密碼不正確');
    return this.actor(staff.id);
  }
  login(name: string, password: string): Staff {
    const staff = this.authenticate(name, password);
    this.audit(staff.id, 'login', {});
    return staff;
  }
  saveStaff(
    actorId: string,
    input: { id?: string; name: string; password?: string; role: Staff['role']; enabled: boolean },
  ) {
    this.actor(actorId, true);
    const staffId = input.id || id();
    const existing = this.staff().find((s) => s.id === staffId);
    if (!['admin', 'assistant'].includes(input.role)) throw new Error('無效的角色');
    if (
      existing?.role === 'admin' &&
      (input.role !== 'admin' || !input.enabled) &&
      this.staff().filter((s) => s.role === 'admin' && s.enabled).length <= 1
    )
      throw new Error('至少須保留一名啟用的管理員');
    let passwordHash: string | undefined;
    if (input.password) {
      if (input.password.length < 8 || input.password.length > 128)
        throw new Error('密碼須為 8–128 字');
      passwordHash = hashPassword(input.password);
    }
    if (!existing && !passwordHash) throw new Error('新帳號必須設定密碼');
    this.db.transaction(() => {
      if (existing) {
        this.db
          .prepare('UPDATE staff SET name=?,role=?,enabled=? WHERE id=?')
          .run(text(input.name, '名稱', 50), input.role, +input.enabled, staffId);
        if (passwordHash)
          this.db.prepare('UPDATE staff SET password_hash=? WHERE id=?').run(passwordHash, staffId);
      } else
        this.db
          .prepare('INSERT INTO staff VALUES(?,?,?,?,?)')
          .run(staffId, text(input.name, '名稱', 50), passwordHash!, input.role, +input.enabled);
      this.audit(actorId, 'staff.save', { id: staffId });
    })();
    return staffId;
  }
  members(): Member[] {
    const rows = this.db
      .prepare(
        `SELECT id,student_no studentNo,name,phone,department,enabled, (SELECT COALESCE(SUM(li.quantity-(SELECT COALESCE(SUM(r.quantity),0) FROM returns r WHERE r.item_id=li.id)),0) FROM loan_items li JOIN loans l ON l.id=li.loan_id WHERE l.member_id=m.id) outstanding FROM members m ORDER BY student_no`,
      )
      .all() as Omit<Member, 'cards'>[];
    const cards = this.db.prepare('SELECT uid,member_id FROM cards WHERE active=1').all() as {
      uid: string;
      member_id: string;
    }[];
    return rows.map((m) => ({
      ...m,
      cards: cards.filter((c) => c.member_id === m.id).map((c) => c.uid),
    }));
  }
  saveMember(
    actorId: string,
    input: {
      id?: string;
      studentNo: string;
      name: string;
      phone?: string;
      department?: string;
      enabled?: boolean;
    },
  ) {
    this.actor(actorId);
    const memberId = input.id || id();
    const studentNo = text(input.studentNo, '學號', 40).toUpperCase(),
      name = text(input.name, '姓名', 80);
    if ((input.phone?.length ?? 0) > 40 || (input.department?.length ?? 0) > 80)
      throw new Error('電話或系級過長');
    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO members(id,student_no,name,phone,department,enabled,created_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET student_no=excluded.student_no,name=excluded.name,phone=excluded.phone,department=excluded.department,enabled=excluded.enabled`,
        )
        .run(
          memberId,
          studentNo,
          name,
          input.phone?.trim() ?? '',
          input.department?.trim() ?? '',
          input.enabled === false ? 0 : 1,
          now(),
        );
      this.audit(actorId, 'member.save', { id: memberId });
    })();
    return memberId;
  }
  bindCard(actorId: string, memberId: string, raw: string) {
    this.actor(actorId);
    const uid = normalizeUid(raw);
    this.db.transaction(() => {
      if (!this.db.prepare('SELECT id FROM members WHERE id=? AND enabled=1').get(memberId))
        throw new Error('學生不存在或已停用');
      const existing = this.db
        .prepare('SELECT member_id,active FROM cards WHERE uid=?')
        .get(uid) as { member_id: string; active: number } | undefined;
      if (existing?.active && existing.member_id !== memberId)
        throw new Error('此學生證已綁定其他學生，請先停用原綁定並確認身分');
      this.db
        .prepare(
          'INSERT INTO cards(uid,member_id,active,bound_at,bound_by) VALUES(?,?,1,?,?) ON CONFLICT(uid) DO UPDATE SET member_id=excluded.member_id,active=1,bound_at=excluded.bound_at,bound_by=excluded.bound_by,revoked_at=NULL',
        )
        .run(uid, memberId, now(), actorId);
      this.audit(actorId, 'card.bind', { memberId, uid });
    })();
    return uid;
  }
  revokeCard(actorId: string, uid: string) {
    this.actor(actorId);
    this.db.transaction(() => {
      if (
        !this.db
          .prepare('UPDATE cards SET active=0,revoked_at=? WHERE uid=? AND active=1')
          .run(now(), normalizeUid(uid)).changes
      )
        throw new Error('找不到啟用的卡片');
      this.audit(actorId, 'card.revoke', { uid });
    })();
  }
  resolveCard(raw: string) {
    const uid = normalizeUid(raw);
    const card = this.db
      .prepare('SELECT member_id FROM cards WHERE uid=? AND active=1')
      .get(uid) as { member_id: string } | undefined;
    return card ? (this.members().find((m) => m.id === card.member_id && m.enabled) ?? null) : null;
  }
  tools(): Tool[] {
    return this.db
      .prepare(
        `SELECT id,name,category,total,valuable,quick,enabled,note,total-(SELECT COALESCE(SUM(li.quantity-(SELECT COALESCE(SUM(r.quantity),0) FROM returns r WHERE r.item_id=li.id)),0) FROM loan_items li WHERE li.tool_id=t.id) available FROM tools t ORDER BY category,name`,
      )
      .all() as unknown as Tool[];
  }
  saveTool(
    actorId: string,
    input: {
      id?: string;
      name: string;
      category: string;
      total: number;
      valuable?: boolean;
      quick?: boolean;
      enabled?: boolean;
      note?: string;
    },
  ) {
    this.actor(actorId, true);
    const toolId = input.id || id();
    if (!Number.isSafeInteger(input.total) || input.total < 0 || input.total > 99999)
      throw new Error('庫存須為 0–99999 的整數');
    this.db.transaction(() => {
      const existing = this.tools().find((t) => t.id === toolId);
      if (existing && input.total < existing.total - existing.available)
        throw new Error('總數不能少於目前借出數量');
      this.db
        .prepare(
          `INSERT INTO tools VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,category=excluded.category,total=excluded.total,valuable=excluded.valuable,quick=excluded.quick,enabled=excluded.enabled,note=excluded.note`,
        )
        .run(
          toolId,
          text(input.name, '工具名稱', 100),
          text(input.category, '分類', 50),
          input.total,
          +!!input.valuable,
          +!!input.quick,
          input.enabled === false ? 0 : 1,
          input.note?.slice(0, 500) ?? '',
        );
      this.audit(actorId, 'tool.save', { id: toolId });
    })();
    return toolId;
  }
  loans(): Loan[] {
    const loans = this.db
      .prepare(
        'SELECT id,member_id memberId,student_no studentNo,member_name memberName,phone,borrowed_at borrowedAt,due_at dueAt,staff_name staffName,note,legacy FROM loans ORDER BY borrowed_at DESC,rowid DESC',
      )
      .all() as Omit<Loan, 'items' | 'outstanding'>[];
    const items = this.db
      .prepare(
        'SELECT li.id,loan_id loanId,tool_id toolId,tool_name toolName,quantity,(SELECT COALESCE(SUM(r.quantity),0) FROM returns r WHERE r.item_id=li.id) returned FROM loan_items li',
      )
      .all() as unknown as Omit<LoanItem, 'returns'>[];
    const returnEvents = this.db
      .prepare(
        'SELECT id,item_id itemId,quantity,returned_at returnedAt,staff_name staffName FROM returns ORDER BY returned_at,rowid',
      )
      .all() as unknown as (ReturnEvent & { itemId: string })[];
    const returnedByItem = new Map<string, ReturnEvent[]>();
    for (const { itemId, ...event } of returnEvents) {
      const list = returnedByItem.get(itemId) ?? [];
      list.push(event);
      returnedByItem.set(itemId, list);
    }
    const grouped = new Map<string, LoanItem[]>();
    for (const item of items) {
      const list = grouped.get(item.loanId) || [];
      list.push({ ...item, returns: returnedByItem.get(item.id) ?? [] });
      grouped.set(item.loanId, list);
    }
    return loans.map((l) => {
      const list = grouped.get(l.id) || [];
      return {
        ...l,
        items: list,
        outstanding: list.reduce((s, i) => s + i.quantity - i.returned, 0),
      };
    });
  }
  checkout(
    actorId: string,
    input: {
      memberId: string;
      items: { toolId: string; quantity: number }[];
      manualItems?: { name: string; quantity: number }[];
      dueAt?: string;
      note?: string;
      requestId: string;
    },
  ) {
    const actor = this.actor(actorId);
    text(input.requestId, '請求編號', 100);
    const manualItems = (input.manualItems ?? []).map((item) => ({
      name: text(item.name, '手動項目名稱', 100),
      quantity: qty(item.quantity),
    }));
    const lineCount = input.items.length + manualItems.length;
    if (!lineCount || lineCount > 100) throw new Error('請選擇 1–100 項工具');
    if (
      input.dueAt &&
      (!Number.isFinite(Date.parse(input.dueAt)) || Date.parse(input.dueAt) <= Date.now())
    )
      throw new Error('預計歸還時間須晚於現在');
    return this.db.transaction(() => {
      const duplicate = this.db
        .prepare('SELECT id FROM loans WHERE request_id=?')
        .get(input.requestId) as { id: string } | undefined;
      if (duplicate) return duplicate.id;
      const member = this.members().find((m) => m.id === input.memberId && m.enabled);
      if (!member) throw new Error('學生不存在或已停用');
      const merged = new Map<string, number>();
      for (const item of input.items)
        merged.set(item.toolId, (merged.get(item.toolId) || 0) + qty(item.quantity));
      const tools = this.tools();
      if (
        manualItems.some((item) =>
          tools.some((tool) => tool.name.toLocaleLowerCase() === item.name.toLocaleLowerCase()),
        )
      )
        throw new Error('手動項目已在工具清單中，請從工具清單借用');
      for (const [toolId, count] of merged) {
        const tool = tools.find((t) => t.id === toolId && t.enabled);
        if (!tool) throw new Error('工具不存在或已停用');
        if (tool.available < count)
          throw new Error(`${tool.name} 可借數量不足（剩餘 ${tool.available}）`);
      }
      const loanId = id();
      this.db
        .prepare('INSERT INTO loans VALUES(?,?,?,?,?,?,?,?,?,?,0,?)')
        .run(
          loanId,
          member.id,
          member.name,
          member.studentNo,
          member.phone,
          now(),
          input.dueAt || null,
          actor.id,
          actor.name,
          input.note?.slice(0, 1000) || '',
          input.requestId,
        );
      for (const [toolId, count] of merged)
        this.db
          .prepare('INSERT INTO loan_items VALUES(?,?,?,?,?)')
          .run(id(), loanId, toolId, tools.find((t) => t.id === toolId)!.name, count);
      for (const item of manualItems)
        this.db
          .prepare('INSERT INTO loan_items VALUES(?,?,?,?,?)')
          .run(id(), loanId, null, item.name, item.quantity);
      this.audit(actorId, 'loan.checkout', { loanId });
      return loanId;
    })();
  }
  returnItems(
    actorId: string,
    input: { items: { itemId: string; quantity: number }[]; note?: string; requestId: string },
  ) {
    const actor = this.actor(actorId);
    text(input.requestId, '請求編號', 100);
    if (!input.items.length || input.items.length > 100) throw new Error('請選擇 1–100 項歸還工具');
    this.db.transaction(() => {
      if (this.db.prepare('SELECT id FROM returns WHERE request_id=? LIMIT 1').get(input.requestId))
        return;
      const merged = new Map<string, number>();
      for (const item of input.items)
        merged.set(item.itemId, (merged.get(item.itemId) || 0) + qty(item.quantity));
      const items = this.loans().flatMap((l) => l.items);
      for (const [itemId, count] of merged) {
        const item = items.find((i) => i.id === itemId);
        if (!item || count > item.quantity - item.returned)
          throw new Error('歸還數量超過未還數量，請重新整理');
      }
      for (const [itemId, count] of merged)
        this.db
          .prepare('INSERT INTO returns VALUES(?,?,?,?,?,?,?,?)')
          .run(
            id(),
            itemId,
            count,
            now(),
            actor.id,
            actor.name,
            input.note?.slice(0, 1000) || '',
            input.requestId,
          );
      this.audit(actorId, 'loan.return', { items: [...merged] });
    })();
  }
  saveSettings(actorId: string, input: Record<string, unknown>) {
    this.actor(actorId, true);
    input = validateRequest('settings.save', input);
    const allowed = new Set([
      'title',
      'subtitle',
      'announcement',
      'showSuccessJokes',
      'successJokes',
      'tiles',
      'readerPort',
      'readerBaud',
      'textScale',
    ]);
    this.db.transaction(() => {
      for (const [key, value] of Object.entries(input)) {
        if (!allowed.has(key)) throw new Error('不允許的設定項目');
        if (key === 'successJokes') {
          // The shared contract validates item count, type and length.
        } else if (key === 'tiles') {
          if (!Array.isArray(value) || value.length > 100) throw new Error('最多 100 個圖塊');
          const ids = new Set<string>();
          for (const tile of value as Tile[]) {
            text(tile.id, '圖塊編號', 100);
            if (ids.has(tile.id)) throw new Error('圖塊編號重複');
            ids.add(tile.id);
            text(tile.title, '圖塊標題', 50);
            if (!['internal', 'url', 'file', 'notice'].includes(tile.kind))
              throw new Error('無效的圖塊類型');
            if (
              tile.kind === 'internal' &&
              ![
                'home',
                'checkout',
                'returns',
                'members',
                'tools',
                'history',
                'dashboard',
                'settings',
              ].includes(tile.target)
            )
              throw new Error('無效的功能連結');
            if (tile.kind === 'url') {
              let url: URL;
              try {
                url = new URL(tile.target);
              } catch {
                throw new Error('網址格式不正確');
              }
              if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
                throw new Error('只接受 HTTP／HTTPS 網址');
            }
            if (
              typeof tile.subtitle !== 'string' ||
              tile.subtitle.length > 500 ||
              typeof tile.target !== 'string' ||
              tile.target.length > 2000 ||
              typeof tile.enabled !== 'boolean' ||
              !['mint', 'blue', 'violet', 'amber'].includes(tile.color) ||
              !Number.isInteger(tile.order)
            )
              throw new Error('圖塊設定格式不正確');
          }
        } else {
          if (typeof value !== 'string' || value.length > 2000) throw new Error('設定值格式錯誤');
          if (
            key === 'readerBaud' &&
            !['9600', '19200', '38400', '57600', '115200'].includes(value)
          )
            throw new Error('無效的傳輸速率');
          if (key === 'textScale' && !['100', '110', '125', '150'].includes(value))
            throw new Error('無效的字體大小');
        }
        this.db
          .prepare(
            'INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
          )
          .run(key, typeof value === 'string' ? value : JSON.stringify(value));
      }
      this.audit(actorId, 'settings.save', { keys: Object.keys(input) });
    })();
  }
  legacyJokes(actorId: string): string[] {
    this.actor(actorId, true);
    if (
      !this.db
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='legacy_raw'")
        .get()
    )
      return [];
    const rows = this.db
      .prepare("SELECT raw_json FROM legacy_raw WHERE source_table='笑話' ORDER BY rowid")
      .all() as { raw_json: string }[];
    const jokes = rows
      .map((row) => JSON.parse(row.raw_json)?.內容)
      .filter((content): content is string => typeof content === 'string' && !!content.trim());
    return validateRequest('settings.save', { successJokes: jokes }).successJokes;
  }
  auditRows() {
    return this.db
      .prepare('SELECT at,actor,action,detail FROM audit ORDER BY rowid DESC LIMIT 500')
      .all();
  }
  returnRows() {
    return this.db
      .prepare(
        'SELECT r.id,r.item_id itemId,r.quantity,r.returned_at returnedAt,r.staff_name staffName,r.note,li.tool_name toolName,l.student_no studentNo,l.member_name memberName FROM returns r JOIN loan_items li ON li.id=r.item_id JOIN loans l ON l.id=li.loan_id ORDER BY r.returned_at DESC',
      )
      .all();
  }
  async backup(destination: string) {
    await this.db.backup(destination);
  }
  seedDemo() {
    const admin = this.setup('示範管理員', 'demo12345');
    const names = [
      ['B11308001', '林小禾', '工業設計三年級'],
      ['B11308002', '陳予安', '工業設計三年級'],
      ['M11408001', '王以澄', '設計研究所'],
    ];
    const members = names.map(([studentNo, name, department]) =>
      this.saveMember(admin.id, { studentNo, name, department, phone: '0900000000' }),
    );
    this.bindCard(admin.id, members[0], '04A1B2C3');
    const tools = [
      ['電動起子', '電動工具', 6, true],
      ['電鑽', '電動工具', 5, true],
      ['線鋸機', '電動工具', 3, true],
      ['砂輪機', '電動工具', 3, true],
      ['F 夾（小）', '手工具', 24, false],
      ['老虎鉗', '手工具', 12, false],
      ['十字起子', '手工具', 16, false],
      ['熱風槍組', '電動工具', 4, false],
      ['電子秤', '量測工具', 3, false],
      ['護目鏡', '防護用品', 20, false],
      ['手套', '防護用品', 30, false],
      ['鋼尺 30cm', '量測工具', 15, false],
    ] as const;
    const ids = tools.map(([name, category, total, valuable]) =>
      this.saveTool(admin.id, { name, category, total, valuable, quick: true }),
    );
    this.checkout(admin.id, {
      memberId: members[0],
      items: [
        { toolId: ids[0], quantity: 1 },
        { toolId: ids[4], quantity: 2 },
      ],
      requestId: id(),
    });
    this.checkout(admin.id, {
      memberId: members[1],
      items: [{ toolId: ids[8], quantity: 1 }],
      requestId: id(),
    });
  }
}
