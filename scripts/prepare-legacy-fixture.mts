import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import Database from '../src/main/sqlite';
import { Store } from '../src/main/store';
import { csv, importLegacy } from '../src/main/transfer';

// Only schema is read from the supplied database. Every fixture row below is synthetic.
const [sourceArgument, outputArgument, appArgument] = process.argv.slice(2);
if (!sourceArgument || !outputArgument)
  throw new Error(
    'Usage: node --import tsx scripts/prepare-legacy-fixture.mts <Tools.db> <NEW output directory> [legacy app directory]',
  );
const sourcePath = resolve(sourceArgument),
  output = resolve(outputArgument);
assert.ok(!existsSync(output), '輸出目錄已存在，拒絕覆蓋');
assert.ok(existsSync(dirname(output)), '請先建立輸出目錄的父資料夾');
const digest = () => createHash('sha256').update(readFileSync(sourcePath)).digest('hex');
const before = digest();
const source = new Database(sourcePath, { readonly: true });
const legacy = new Database(':memory:');
const neo = new Store(':memory:');
const imported = new Store(':memory:');
const students = [
  { studentNo: 'B11509901', name: '測試學生甲', phone: '0000000001', uid: '00010203' },
  { studentNo: 'B11509902', name: '測試學生乙', phone: '0000000002', uid: '04A1B2C3' },
  { studentNo: 'B11509903', name: '測試學生丙', phone: '0000000003', uid: '' },
];
const tools = ['F 夾（小）', '砂紙', '鋼尺', '電鑽', '游標卡尺'];
const staff = [
  // The legacy reviewer control accepts numbers. These disposable fixture codes
  // also satisfy Neo's eight-character minimum; never use them in production.
  { name: '對照助教甲', password: '31415926', uid: '01020304' },
  { name: '對照助教乙', password: '27182818', uid: '11223344' },
];
const jokeMarkers = ['對照訊息 A', '對照訊息 B', '對照訊息 C'];
const decimalUid = (uid: string) => (uid ? BigInt(`0x${uid}`).toString() : '');
let hardwareSettingsCopied = 0;
try {
  for (const name of ['成員', '助教', '借還記錄', '貴重工具', '速填工具', '其他', '笑話']) {
    const row = source
      .prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name=?")
      .get(name);
    assert.ok(row && typeof row.sql === 'string', `來源缺少資料表 ${name}`);
    const ddl = row.sql as string;
    assert.ok(
      /^CREATE\s+TABLE\s/i.test(ddl) &&
        !/\b(?:ATTACH|DETACH|TRIGGER|VIRTUAL|load_extension|writable_schema)\b/i.test(ddl),
      '非預期的資料表定義',
    );
    legacy.exec(ddl);
  }
  const view = source
    .prepare("SELECT sql FROM sqlite_master WHERE type='view' AND name='test'")
    .get();
  if (typeof view?.sql === 'string') {
    assert.ok(
      /^CREATE\s+VIEW\s/i.test(view.sql) && !/\b(?:ATTACH|DETACH|load_extension)\b/i.test(view.sql),
    );
    legacy.exec(view.sql);
  }
  for (const student of students)
    legacy
      .prepare('INSERT INTO 成員 (學號,姓名,電話,卡號) VALUES(?,?,?,?)')
      .run(student.studentNo, student.name, student.phone, decimalUid(student.uid));
  for (const assistant of staff)
    legacy
      .prepare('INSERT INTO 助教 (姓名,密碼,學生證) VALUES(?,?,?)')
      .run(assistant.name, assistant.password, decimalUid(assistant.uid));
  for (const name of tools.slice(0, 3))
    legacy.prepare('INSERT INTO 速填工具 (工具名稱) VALUES(?)').run(name);
  for (const name of tools.slice(3))
    legacy.prepare('INSERT INTO 貴重工具 (工具名稱) VALUES(?)').run(name);
  for (const key of ['VID', 'PID']) {
    const row = source.prepare('SELECT value FROM 其他 WHERE key=?').get(key);
    if (row) {
      legacy.prepare('INSERT INTO 其他 (key,value) VALUES(?,?)').run(key, String(row.value));
      hardwareSettingsCopied++;
    }
  }
  for (const marker of jokeMarkers) legacy.prepare('INSERT INTO 笑話 (內容) VALUES(?)').run(marker);
  const cases = [
    {
      student: 0,
      item: 'F 夾（小）*2',
      borrowed: '2026/10/27 09:00:00',
      returned: '',
      quantity: 2,
      tool: 0,
    },
    {
      student: 1,
      item: '電鑽*1',
      borrowed: '2026/10/27 08:30:00',
      returned: '2026/10/27 10:00:00',
      quantity: 1,
      tool: 3,
    },
    {
      student: 2,
      item: '課程工具袋*1',
      borrowed: '2026/10/28 09:00:00',
      returned: '',
      quantity: 1,
      tool: -1,
    },
  ];
  for (const entry of cases) {
    const student = students[entry.student];
    legacy
      .prepare(
        'INSERT INTO 借還記錄 (學號卡號,姓名,借用工具,借審核助教,還審核助教,借出時間,歸還時間,電話) VALUES(?,?,?,?,?,?,?,?)',
      )
      .run(
        student.uid ? decimalUid(student.uid) : student.studentNo,
        student.name,
        entry.item,
        staff[0].name,
        entry.returned ? staff[1].name : '',
        entry.borrowed,
        entry.returned,
        student.phone,
      );
  }
  const admin = neo.setup(staff[0].name, staff[0].password);
  const assistant = neo.saveStaff(admin.id, {
    name: staff[1].name,
    password: staff[1].password,
    role: 'assistant',
    enabled: true,
  });
  const memberIds = students.map((student) => {
    const id = neo.saveMember(admin.id, {
      studentNo: student.studentNo,
      name: student.name,
      phone: student.phone,
      enabled: true,
    });
    if (student.uid) neo.bindCard(admin.id, id, student.uid);
    return id;
  });
  const toolIds = tools.map((name, index) =>
    neo.saveTool(admin.id, {
      name,
      category: '對照工具',
      total: 10,
      quick: index < 3,
      valuable: index >= 3,
      enabled: true,
    }),
  );
  const iso = (date: string) =>
    new Date(date.replaceAll('/', '-').replace(' ', 'T') + '+08:00').toISOString();
  for (const [index, entry] of cases.entries()) {
    const id = neo.checkout(admin.id, {
      memberId: memberIds[entry.student],
      items: entry.tool >= 0 ? [{ toolId: toolIds[entry.tool], quantity: entry.quantity }] : [],
      manualItems: entry.tool < 0 ? [{ name: '課程工具袋', quantity: 1 }] : [],
      requestId: `comparison-loan-${index}`,
    });
    neo.db.prepare('UPDATE loans SET borrowed_at=? WHERE id=?').run(iso(entry.borrowed), id);
    if (entry.returned) {
      const item = neo.loans().find((loan) => loan.id === id)!.items[0];
      const requestId = `comparison-return-${index}`;
      neo.returnItems(assistant, {
        items: [{ itemId: item.id, quantity: entry.quantity }],
        requestId,
      });
      neo.db
        .prepare('UPDATE returns SET returned_at=? WHERE request_id=?')
        .run(iso(entry.returned), requestId);
    }
  }
  assert.equal(neo.members().length, 3);
  assert.equal(neo.loans().length, 3);
  assert.equal(
    neo.loans().reduce((sum, loan) => sum + loan.outstanding, 0),
    3,
  );
  mkdirSync(join(output, 'legacy', 'db'), { recursive: true });
  mkdirSync(join(output, 'neo'));
  const legacyPath = join(output, 'legacy', 'db', 'Tools.db');
  await legacy.backup(legacyPath);
  await neo.backup(join(output, 'neo', 'tools-neo.db'));
  const importer = imported.setup('移轉查核管理員', 'fixture-migration-check');
  const migration = importLegacy(imported, importer.id, legacyPath);
  assert.equal(migration.membersAdded, 3);
  assert.equal(migration.loansAdded, 3);
  assert.equal(
    imported.loans().reduce((sum, loan) => sum + loan.outstanding, 0),
    3,
  );
  if (appArgument) {
    for (const relative of [
      'ToolManagement.exe',
      'ToolManagement.ini',
      'ToolManagement.aliases',
      'data/sqlite3.dll',
      'data/sqlite3_64.dll',
      'data/extension-functions.dll',
      'data/extension-functions_64.dll',
    ]) {
      const from = join(resolve(appArgument), relative),
        to = join(output, 'legacy', relative);
      assert.ok(existsSync(from), `缺少舊程式元件：${relative}`);
      mkdirSync(dirname(to), { recursive: true });
      copyFileSync(from, to);
    }
  }
  writeFileSync(
    join(output, 'students.csv'),
    csv([
      ['學號', '姓名', '電話'],
      ...students.map((student) => [student.studentNo, student.name, student.phone]),
    ]),
  );
  writeFileSync(
    join(output, 'READ-ME.txt'),
    '\ufeff' +
      [
        '舊版／新版比較資料：所有學生、電話、卡號、帳號及借還紀錄均為虛構。',
        '只使用來源資料庫的結構與通用 VID/PID；未複製來源成員、助教密碼或借還內容。',
        '',
        '舊版：legacy/ToolManagement.exe；資料庫 legacy/db/Tools.db。需要相容的 LabVIEW 2019 Runtime。',
        '新版：將 NEO_DATA_DIR 指向 neo 資料夾，以一般模式啟動；不要設定 NEO_DEMO。',
        ...staff.map(
          (assistant) =>
            `測試帳號 ${assistant.name}；密碼 ${assistant.password}；助教測試卡十進位 ${decimalUid(assistant.uid)}`,
        ),
        '新版中甲為管理員、乙為助教；舊版的實際審核規則仍需操作核對。',
        '上述數字代碼僅供隔離測試；不能用於正式帳號。',
        '笑話表包含三筆對照訊息 A／B／C，可觀察成功頁是否切換；未預設隨機或輪播規則。',
        '',
        ...students.map(
          (student) =>
            `${student.studentNo} ${student.name}：UID=${student.uid || '尚未綁卡'}；舊版卡號=${decimalUid(student.uid) || '空白'}`,
        ),
        '',
        '初始三筆借用：甲 F 夾（小）2 件未還；乙 電鑽1件已還；丙 課程工具袋1件未還。',
        '新版五種工具總庫存各10，F夾可借8，其餘可借10；課程工具袋不列入庫存。',
        '',
        '待人工對照：首頁、快捷項目、搜尋、借出確認、助教卡／密碼、全部歸還、部分歸還、學生維護、備份、笑話顯示。',
        '此準備工作不代表已完成舊版畫面對照、實卡或安裝驗收。',
      ].join('\r\n'),
  );
  assert.equal(digest(), before, '來源位元組不可變更');
  const summary = {
    output,
    sourceBytesUnchanged: true,
    sourcePersonalDataRowsCopied: 0,
    sourceHardwareSettingsCopied: hardwareSettingsCopied,
    students: 3,
    loans: 3,
    outstandingQuantity: 3,
    toolTypes: 5,
    numericReviewerCodes: true,
    distinctMessageMarkers: jokeMarkers.length,
    oldProgramCopied: !!appArgument,
  };
  writeFileSync(join(output, 'fixture-summary.json'), JSON.stringify(summary, null, 2) + '\n');
  console.log(JSON.stringify(summary, null, 2));
} finally {
  source.close();
  legacy.close();
  neo.close();
  imported.close();
}
