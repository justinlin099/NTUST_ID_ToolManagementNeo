import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import Database from './sqlite';
import { Store } from './store';

export function parseCsv(input: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [],
    field = '',
    quoted = false;
  const source = input.replace(/^\uFEFF/, '');
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (quoted) {
      if (ch === '"' && source[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"' && field === '') quoted = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && source[i + 1] === '\n') i++;
      row.push(field);
      if (row.some(Boolean)) rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  if (quoted) throw new Error('CSV 的引號未成對');
  row.push(field);
  if (row.some(Boolean)) rows.push(row);
  return rows;
}
export function csv(rows: unknown[][]): string {
  return (
    '\uFEFF' +
    rows
      .map((row) =>
        row
          .map((v) => {
            let s = String(v ?? '');
            if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
            return '"' + s.replace(/"/g, '""') + '"';
          })
          .join(','),
      )
      .join('\r\n')
  );
}
export function decodeCsv(buffer: Buffer) {
  if (buffer[0] === 0xff && buffer[1] === 0xfe) return buffer.subarray(2).toString('utf16le');
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder('big5').decode(buffer);
  }
}
export function importMembers(store: Store, actorId: string, content: string) {
  store.actor(actorId);
  const rows = parseCsv(content);
  if (!rows.length) throw new Error('CSV 沒有資料');
  if (rows.length > 50000) throw new Error('一次最多匯入 50000 筆');
  const header = rows[0].map((s) => s.trim());
  const hasHeader = header.includes('學號') || header.includes('studentNo');
  const index = (zh: string, en: string, fallback: number) =>
    hasHeader ? header.findIndex((s) => s === zh || s === en) : fallback;
  const s = index('學號', 'studentNo', 0),
    n = index('姓名', 'name', 1),
    p = index('電話', 'phone', 2),
    d = index('系級', 'department', -1);
  if (s < 0 || n < 0) throw new Error('CSV 必須有學號與姓名欄');
  let added = 0,
    updated = 0;
  const errors: string[] = [];
  const existingMembers = new Map(
    store.members().map((member) => [member.studentNo.toUpperCase(), member]),
  );
  store.db.transaction(() => {
    for (const [rowIndex, row] of rows.slice(hasHeader ? 1 : 0).entries()) {
      try {
        const studentNo = row[s]?.trim();
        if (!studentNo || !row[n]?.trim()) throw new Error('缺少學號或姓名');
        const existing = existingMembers.get(studentNo.toUpperCase());
        const phone = p < 0 ? (existing?.phone ?? '') : (row[p] ?? '');
        const department = d < 0 ? (existing?.department ?? '') : (row[d] ?? '');
        const memberId = store.saveMember(actorId, {
          id: existing?.id,
          studentNo,
          name: row[n],
          phone,
          department,
          enabled: existing ? !!existing.enabled : true,
        });
        existingMembers.set(studentNo.toUpperCase(), {
          id: memberId,
          studentNo,
          name: row[n],
          phone,
          department,
          enabled: existing?.enabled ?? 1,
          cards: existing?.cards ?? [],
          outstanding: existing?.outstanding ?? 0,
        });
        existing ? updated++ : added++;
      } catch (error) {
        errors.push(
          `第 ${rowIndex + (hasHeader ? 2 : 1)} 列：${error instanceof Error ? error.message : '資料錯誤'}`,
        );
      }
    }
  })();
  return { added, updated, errors };
}
export function parseLegacyDate(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const match = value
    .trim()
    .match(
      /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})\s+(?:(上午|下午|AM|PM)\s*)?(\d{1,2}):(\d{2})(?::(\d{2}))?$/i,
    );
  if (!match) return null;
  let hour = Number(match[5]);
  const marker = match[4]?.toUpperCase();
  if (marker) {
    if (hour < 1 || hour > 12) return null;
    if (hour === 12) hour = 0;
    if (marker === '下午' || marker === 'PM') hour += 12;
  }
  const year = +match[1],
    month = +match[2],
    day = +match[3],
    minute = +match[6],
    second = +(match[7] || 0);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59)
    return null;
  const check = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  if (check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
  return new Date(check.getTime() - 8 * 3600000).toISOString();
}
function openLegacy(path: string) {
  const source = new Database(path, { readonly: true });
  const names = (
    source.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]
  ).map((t) => t.name);
  if (!names.includes('成員') || !names.includes('借還記錄')) {
    source.close();
    throw new Error('不是支援的舊版 Tools.db（需有成員與借還記錄資料表）');
  }
  return source;
}
export function previewLegacy(path: string) {
  const source = openLegacy(path);
  try {
    return {
      members: (source.prepare('SELECT COUNT(*) count FROM 成員').get() as { count: number }).count,
      loans: (source.prepare('SELECT COUNT(*) count FROM 借還記錄').get() as { count: number })
        .count,
      fingerprint: createHash('sha256').update(readFileSync(path)).digest('hex'),
    };
  } finally {
    source.close();
  }
}
export function importLegacy(store: Store, actorId: string, path: string) {
  store.actor(actorId, true);
  const preview = previewLegacy(path);
  if (
    store.db
      .prepare('SELECT fingerprint FROM legacy_imports WHERE fingerprint=?')
      .get(preview.fingerprint)
  )
    throw new Error('這份舊資料庫已經匯入，已阻止重複移轉');
  const source = openLegacy(path);
  const report = {
    membersAdded: 0,
    loansAdded: 0,
    toolsAdded: 0,
    unverifiedCards: 0,
    unparsedQuantities: 0,
    skippedMembers: 0,
    warnings: [] as string[],
    fingerprint: preview.fingerprint,
  };
  try {
    source.exec('BEGIN');
    store.db.transaction(() => {
      store.db.exec(
        'CREATE TABLE IF NOT EXISTS legacy_raw (id TEXT PRIMARY KEY,import_id TEXT NOT NULL,source_table TEXT NOT NULL,source_row INTEGER NOT NULL,raw_json TEXT NOT NULL)',
      );
      const tables = (
        source
          .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
          .all() as { name: string }[]
      ).map((r) => r.name);
      for (const table of tables) {
        if (table === '助教') continue;
        const quoted = '"' + table.replace(/"/g, '""') + '"';
        const rows = source.prepare(`SELECT * FROM ${quoted}`).all();
        rows.forEach((row, i) =>
          store.db
            .prepare('INSERT INTO legacy_raw VALUES(?,?,?,?,?)')
            .run(randomUUID(), preview.fingerprint, table, i + 1, JSON.stringify(row)),
        );
      }
      const members = store.members();
      const byStudentNo = new Map(
        members.map((member) => [member.studentNo.toUpperCase(), member.id]),
      );
      const memberInfo = new Map(
        members.map((member) => [member.id, { studentNo: member.studentNo, name: member.name }]),
      );
      const memberKeys = new Map<string, Set<string>>();
      const registerKey = (raw: string, memberId: string) => {
        const key = raw.trim().toUpperCase();
        if (!key) return;
        const candidates = memberKeys.get(key) ?? new Set<string>();
        candidates.add(memberId);
        memberKeys.set(key, candidates);
      };
      for (const row of source.prepare('SELECT * FROM 成員').all()) {
        const studentNo = String(row['學號'] ?? '').trim(),
          name = String(row['姓名'] ?? '').trim();
        if (!studentNo || !name) {
          report.skippedMembers++;
          continue;
        }
        const existing = byStudentNo.get(studentNo.toUpperCase());
        const memberId =
          existing ||
          store.saveMember(actorId, { studentNo, name, phone: String(row['電話'] ?? '') });
        if (!existing) report.membersAdded++;
        byStudentNo.set(studentNo.toUpperCase(), memberId);
        if (!memberInfo.has(memberId)) memberInfo.set(memberId, { studentNo, name });
        registerKey(studentNo, memberId);
        if (String(row['卡號'] ?? '').trim()) {
          registerKey(String(row['卡號']), memberId);
          report.unverifiedCards++;
        }
      }
      for (const table of ['貴重工具', '速填工具'])
        if (tables.includes(table))
          for (const row of source.prepare(`SELECT * FROM "${table}"`).all()) {
            const name = String(row['工具名稱'] ?? '').trim();
            if (!name) continue;
            const existing = store.tools().find((t) => t.name === name);
            if (!existing) {
              store.saveTool(actorId, {
                name,
                category: '待盤點',
                total: 0,
                valuable: table === '貴重工具',
                quick: table === '速填工具',
                enabled: false,
                note: '從舊版移轉；請先盤點庫存再啟用',
              });
              report.toolsAdded++;
            } else {
              store.db
                .prepare(
                  table === '速填工具'
                    ? 'UPDATE tools SET quick=1 WHERE id=?'
                    : 'UPDATE tools SET valuable=1 WHERE id=?',
                )
                .run(existing.id);
            }
          }
      const fallbackAt = '1970-01-01T00:00:00.000Z';
      let unknownMembers = 0,
        unknownTimes = 0;
      const unresolvedMembers = new Map<string, string>();
      for (const [rowIndex, row] of source.prepare('SELECT * FROM 借還記錄').all().entries()) {
        const key = String(row['學號卡號'] ?? '')
          .trim()
          .toUpperCase();
        const candidates = memberKeys.get(key);
        const unresolvedKey = key || `empty:${rowIndex}`;
        let memberId =
          candidates?.size === 1 ? [...candidates][0] : unresolvedMembers.get(unresolvedKey);
        if (!memberId) {
          const studentNo = `LEGACY-${preview.fingerprint.slice(0, 12)}-${++unknownMembers}`;
          const name = String(row['姓名'] || '舊版未辨識成員');
          memberId = store.saveMember(actorId, {
            studentNo,
            name,
            phone: String(row['電話'] ?? ''),
            enabled: false,
          });
          unresolvedMembers.set(unresolvedKey, memberId);
          memberInfo.set(memberId, { studentNo, name });
          report.membersAdded++;
        }
        const member = memberInfo.get(memberId)!;
        const borrowedAt = parseLegacyDate(row['借出時間']);
        const returnedAt = parseLegacyDate(row['歸還時間']);
        if (!borrowedAt) unknownTimes++;
        const loanId = randomUUID(),
          itemId = randomUUID();
        const rawTool = String(row['借用工具'] ?? '未命名工具');
        const match = rawTool.match(/^([^*×\r\n]+?)\s*[*×]\s*(\d+)\s*$/);
        const parsedQuantity =
          match && Number(match[2]) > 0 && Number(match[2]) <= 99999 ? Number(match[2]) : null;
        const quantity = parsedQuantity ?? 1;
        if (parsedQuantity === null) report.unparsedQuantities++;
        const note = `舊版移轉；原借用工具：${rawTool}${borrowedAt ? '' : '；原借出時間：' + String(row['借出時間'] ?? '')}${!returnedAt && row['歸還時間'] ? '；原歸還時間：' + String(row['歸還時間']) : ''}`;
        store.db
          .prepare('INSERT INTO loans VALUES(?,?,?,?,?,?,?,?,?,?,1,?)')
          .run(
            loanId,
            memberId,
            String(row['姓名'] || member.name),
            member.studentNo,
            String(row['電話'] ?? ''),
            borrowedAt || fallbackAt,
            null,
            null,
            String(row['借審核助教'] ?? ''),
            note,
            `legacy:${preview.fingerprint}:${rowIndex}`,
          );
        store.db
          .prepare('INSERT INTO loan_items VALUES(?,?,?,?,?)')
          .run(
            itemId,
            loanId,
            null,
            parsedQuantity !== null ? match![1].trim() : rawTool,
            quantity,
          );
        if (returnedAt)
          store.db
            .prepare('INSERT INTO returns VALUES(?,?,?,?,?,?,?,?)')
            .run(
              randomUUID(),
              itemId,
              quantity,
              returnedAt,
              null,
              String(row['還審核助教'] ?? ''),
              '舊版移轉',
              `legacy-return:${preview.fingerprint}:${rowIndex}`,
            );
        report.loansAdded++;
      }
      if (unknownMembers)
        report.warnings.push(
          `${unknownMembers} 位歷史借用人無法以卡號／學號對應，已建立停用的歷史成員`,
        );
      if (report.skippedMembers)
        report.warnings.push(
          `${report.skippedMembers} 列成員資料缺少學號或姓名，未建立可用學生，原始資料仍完整保留`,
        );
      if (unknownTimes)
        report.warnings.push(
          `${unknownTimes} 筆借出日期無法解析，以 1970-01-01 排序並保留原文，需人工確認`,
        );
      if (report.unverifiedCards)
        report.warnings.push(
          `${report.unverifiedCards} 筆舊卡號僅保存在移轉原始資料，需以實卡驗證後綁定`,
        );
      if (report.unparsedQuantities)
        report.warnings.push(
          `${report.unparsedQuantities} 筆工具數量無法確定，保留原文並以一項歷史記錄呈現，需人工核對`,
        );
      const ambiguousKeys = [...memberKeys.values()].filter((ids) => ids.size > 1).length;
      if (ambiguousKeys)
        report.warnings.push(
          `${ambiguousKeys} 組舊學號／卡號對應有歧義，相關歷史紀錄未自動連到學生`,
        );
      report.warnings.push(
        '舊助教密碼不移轉，請由管理員重新建立帳號。舊工具無可靠庫存，已停用並標記待盤點。',
      );
      store.db
        .prepare('INSERT INTO legacy_imports VALUES(?,?,?)')
        .run(preview.fingerprint, new Date().toISOString(), JSON.stringify(report));
      store.audit(actorId, 'legacy.import', report);
    })();
    return report;
  } finally {
    source.close();
  }
}
