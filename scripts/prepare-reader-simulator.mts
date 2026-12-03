import { mkdirSync, existsSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Store } from '../src/main/store';

const target = resolve(process.argv[2] ?? '.local/reader-simulator-data');
if (existsSync(join(target, 'tools-neo.db'))) throw new Error('測試資料庫已存在，不覆寫。');
mkdirSync(target, { recursive: true });
const store = new Store(join(target, 'tools-neo.db'));
try {
  const admin = store.setup('模擬管理員', 'simulator-only-2026');
  const staffA = store.saveStaff(admin.id, {
    name: '模擬助教甲',
    password: 'simulator-only-2026',
    role: 'assistant',
    enabled: true,
  });
  const staffB = store.saveStaff(admin.id, {
    name: '模擬助教乙',
    password: 'simulator-only-2026',
    role: 'assistant',
    enabled: true,
  });
  store.bindStaffCard(admin.id, staffA, 'A0B0C0D0');
  store.bindStaffCard(admin.id, staffB, 'A0B0C0D1');
  store.bindStaffCard(admin.id, admin.id, 'A0B0C0FF');
  const member = store.saveMember(admin.id, { studentNo: 'B11510001', name: '模擬學生甲' });
  store.saveMember(admin.id, { studentNo: 'M11510002', name: '模擬學生乙' });
  store.bindCard(admin.id, member, '0001ABCD');
  store.bindCard(admin.id, member, 'DEAD0001');
  store.revokeCard(admin.id, 'DEAD0001');
  store.saveTool(admin.id, {
    name: '電鑽',
    category: '電動工具',
    total: 10,
    quick: true,
    valuable: true,
  });
  store.saveTool(admin.id, { name: '砂紙', category: '手工具', total: 20, quick: true });
  const fixture = {
    syntheticDataOnly: true,
    admin: '模擬管理員',
    password: 'simulator-only-2026',
    student: 'B11510001',
    studentUid: '0001ABCD',
    unboundStudent: 'M11510002',
    unboundUid: '00000001',
    staffA: 'A0B0C0D0',
    staffB: 'A0B0C0D1',
    adminUid: 'A0B0C0FF',
    revokedUid: 'DEAD0001',
  };
  writeFileSync(join(target, 'fixture.json'), JSON.stringify(fixture, null, 2));
  console.log(
    JSON.stringify({
      target,
      syntheticDataOnly: true,
      members: store.members().length,
      tools: store.tools().length,
      loans: store.loans().length,
    }),
  );
} finally {
  store.close();
}
