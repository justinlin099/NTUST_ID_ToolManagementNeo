import { createHash, randomUUID } from 'node:crypto';
import { basename, dirname, join, resolve } from 'node:path';
import {
  lstatSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { Store } from './store';
import { validateBackup } from './backup';
import { csv } from './transfer';

function jokeContent(raw: string) {
  try {
    const row = JSON.parse(raw);
    return row && typeof row === 'object' ? String(row['內容'] ?? '') : '';
  } catch {
    return '';
  }
}

// Export from the SQLite snapshot so every CSV describes the same point in time.
export async function createArchive(store: Store, actorId: string, destination: string) {
  store.actor(actorId, true);
  const root = realpathSync.native(resolve(destination));
  if (!lstatSync(root).isDirectory()) throw new Error('請選擇封存資料夾');
  const staging = mkdtempSync(join(root, '.neo-archive-'));
  let snapshot: Store | null = null;
  try {
    const database = join(staging, 'ToolManagementNeo.db');
    await store.backup(database);
    validateBackup(database);
    snapshot = new Store(database);
    const members = snapshot.members();
    const loans = snapshot.loans();
    const tools = snapshot.tools();
    const jokes = snapshot.db
      .prepare("SELECT name FROM sqlite_master WHERE name='legacy_raw'")
      .get()
      ? snapshot.db
          .prepare(
            "SELECT import_id,source_row,raw_json FROM legacy_raw WHERE source_table='笑話' ORDER BY import_id,source_row",
          )
          .all()
      : [];
    const outputs: Record<string, unknown[][]> = {
      '成員.csv': [
        ['學號', '姓名', '電話', '系級', '啟用', '已綁定 UID'],
        ...members.map((member) => [
          member.studentNo,
          member.name,
          member.phone,
          member.department,
          member.enabled,
          member.cards.join(';'),
        ]),
      ],
      '借還記錄.csv': [
        [
          '借用編號',
          '學號',
          '姓名',
          '電話',
          '借用工具',
          '借用數量',
          '已還數量',
          '未還數量',
          '借出時間',
          '借出助教',
          '備註',
        ],
        ...loans.flatMap((loan) =>
          loan.items.map((item) => [
            loan.id,
            loan.studentNo,
            loan.memberName,
            loan.phone,
            item.toolName,
            item.quantity,
            item.returned,
            item.quantity - item.returned,
            loan.borrowedAt,
            loan.staffName,
            loan.note,
          ]),
        ),
      ],
      '歸還紀錄.csv': [
        ['學號', '姓名', '借用工具', '歸還數量', '歸還時間', '歸還助教'],
        ...loans.flatMap((loan) =>
          loan.items.flatMap((item) =>
            item.returns.map((event) => [
              loan.studentNo,
              loan.memberName,
              item.toolName,
              event.quantity,
              event.returnedAt,
              event.staffName,
            ]),
          ),
        ),
      ],
      '工具.csv': [
        ['工具名稱', '分類', '總數', '可借數量', '貴重工具', '速填工具', '啟用', '備註'],
        ...tools.map((tool) => [
          tool.name,
          tool.category,
          tool.total,
          tool.available,
          tool.valuable,
          tool.quick,
          tool.enabled,
          tool.note,
        ]),
      ],
      '笑話.csv': [
        ['來源匯入', '來源列', '內容', '原始資料 JSON'],
        ...jokes.map((row) => [
          row.import_id,
          row.source_row,
          jokeContent(String(row.raw_json)),
          row.raw_json,
        ]),
      ],
    };
    for (const [name, rows] of Object.entries(outputs))
      writeFileSync(join(staging, name), csv(rows), { encoding: 'utf8', flag: 'wx' });
    snapshot.close();
    snapshot = null;
    validateBackup(database);
    const files = ['ToolManagementNeo.db', ...Object.keys(outputs)].map((name) => ({
      name,
      sha256: createHash('sha256')
        .update(readFileSync(join(staging, name)))
        .digest('hex'),
    }));
    const createdAt = new Date().toISOString();
    writeFileSync(
      join(staging, 'manifest.json'),
      JSON.stringify(
        { format: 'ToolManagementNeo archive', version: 1, createdAt, files },
        null,
        2,
      ) + '\n',
      { encoding: 'utf8', flag: 'wx' },
    );
    const target = join(
      root,
      `Neo-backup-${createdAt.replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`,
    );
    renameSync(staging, target);
    store.audit(actorId, 'backup.archive', { files: files.length });
    return target;
  } finally {
    snapshot?.close();
    // Only remove the temporary directory created by this invocation.
    if (dirname(staging) === root && basename(staging).startsWith('.neo-archive-'))
      rmSync(staging, { recursive: true, force: true });
  }
}
