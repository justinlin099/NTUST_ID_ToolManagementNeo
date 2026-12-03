"""Generate database documentation from exported SQLite metadata; no production data is read."""
from pathlib import Path
import json, html, re

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'documentation' / 'database'
DATA = json.loads((OUT / 'schema.json').read_text(encoding='utf-8'))
TABLES = {t['name']: t for t in DATA['tables']}
DATE = '2026-11-29'
NAMES = {
 'members':'學生', 'cards':'學生卡綁定', 'staff':'助教與管理員', 'staff_cards':'助教卡綁定',
 'tools':'工具庫存', 'loans':'借用單', 'loan_items':'借用明細', 'returns':'歸還明細',
 'settings':'系統設定', 'audit':'操作紀錄', 'legacy_imports':'舊庫移轉批次',
 'legacy_raw':'舊庫原文', 'schema_version':'結構版本', 'app_migrations':'一次性更新標記',
}
DESCRIPTIONS = {
 'members': ['學生 UUID。','完整學號；程式轉大寫，資料庫以 NOCASE 判斷唯一。','目前姓名；修改不回寫舊借用單。','目前電話；未填為空字串。','目前系級；未填為空字串。','1 啟用、0 停用；停用者仍可歸還既有借用。','建立時間；修改學生時保留原值。'],
 'cards': ['學生卡 UID；程式保留前導零，統一大寫十六進位。','目前綁定學生。','1 啟用、0 停用；此欄沒有資料庫 CHECK。','最近一次綁定時間。','綁卡助教 ID；邏輯對應 staff.id，沒有外鍵。','停卡時間；重新綁定時清為 NULL。'],
 'staff': ['帳號 UUID。','登入名稱，資料庫 UNIQUE 使用預設大小寫比較。','salt:hash；scrypt 雜湊，salt 為 16 bytes，輸出 64 bytes，均以十六進位儲存。','admin 或 assistant，由 CHECK 限制。','1 啟用、0 停用；此欄沒有資料庫 CHECK。'],
 'staff_cards': ['助教卡 UID；與 cards 是獨立命名空間。','持卡助教／管理員。','1 啟用、0 停用，由 CHECK 限制。','最近一次綁定時間；未儲存綁定者欄位。'],
 'tools': ['工具種類 UUID；不是每一件實物的資產編號。','工具名稱，資料庫 UNIQUE。','分類文字；沒有獨立分類資料表。','該工具種類的總件數，不是目前可借數量。','貴重工具快捷標記。','速填工具快捷標記。','是否允許新借用。','工具備註。'],
 'loans': ['借用單 UUID。','借用學生的穩定 ID。','借用當時姓名快照。','借用當時學號快照。','借用當時電話快照。','借出時間。','預計歸還時間；未設定為 NULL。','借出審核者；舊庫移轉可為 NULL。','借出審核者姓名快照；舊庫保留文字。','借用備註或移轉原文說明。','1 為舊資料移轉，0 為新版建立。','借用操作識別碼；UNIQUE 防止同一次提交重複建單。'],
 'loan_items': ['借用明細 UUID。','所屬借用單。','對應庫存工具；手動項目與舊借還移轉為 NULL。','借用當時工具名稱快照。','借出數量；CHECK > 0，服務另限 1-99999。'],
 'returns': ['每筆歸還事件 UUID。','本次歸還對應的借用明細。','本次歸還件數；CHECK > 0。','本次歸還時間。','歸還審核者；舊庫移轉可為 NULL。','歸還審核者姓名快照。','歸還備註。','歸還操作批次碼；與 item_id 組成 UNIQUE。'],
 'settings': ['設定名稱，例如 tiles 或 readerBaud。','所有值以 TEXT 保存；部分值是 JSON 字串。'],
 'audit': ['事件 UUID。','事件發生時間。','操作帳號 ID，或 kiosk；沒有外鍵。','動作名稱，例如 loan.checkout、card.bind。','JSON 字串，內容依動作而定；沒有資料庫 JSON CHECK。'],
 'legacy_imports': ['來源舊庫檔案的 SHA-256；阻擋相同位元組檔案再次匯入。','該批移轉時間。','JSON 移轉報告，包含筆數與警告。'],
 'legacy_raw': ['保存列的 UUID。','來源檔案 SHA-256，邏輯對應 legacy_imports.fingerprint；沒有外鍵。','來源資料表名稱。','SELECT 結果的枚舉序號，從 1 開始；不是來源 rowid 保證。','來源列的 JSON 原文；助教資料表不保存於此。'],
 'schema_version': ['目前唯一受支援的結構版本為 1；程式要求僅一列且值為 1。'],
 'app_migrations': ['一次性更新名稱，例如 legacy-home-links-v1。','該更新已處理的時間。'],
}
assert set(DESCRIPTIONS) == set(TABLES)
for name, t in TABLES.items():
 assert len(DESCRIPTIONS[name]) == len(t['columns']), name

def esc(s): return html.escape(str(s))
def uniques(t):
 return [[c['name'] for c in ix['columns']] for ix in t['indexes'] if ix.get('unique') and ix.get('origin') != 'pk']

def constraint(t, c):
 parts = []
 if c['pk']: parts.append('PK')
 if c['notnull']: parts.append('NOT NULL')
 elif c['pk'] and c['type'] == 'INTEGER': parts.append('rowid 主鍵')
 else: parts.append('可 NULL' + ('*' if c['pk'] else ''))
 for fk in t['foreignKeys']:
  if fk['from'] == c['name']: parts.append('FK → ' + fk['table'] + '.' + fk['to'])
 if [c['name']] in uniques(t): parts.append('UNIQUE')
 checks = {
  ('members','enabled'):'IN (0,1)', ('staff','role'):"IN ('admin','assistant')",
  ('staff_cards','active'):'IN (0,1)', ('tools','total'):'>= 0',
  ('loan_items','quantity'):'> 0', ('returns','quantity'):'> 0',
 }
 if (t['name'],c['name']) in checks: parts.append('CHECK '+checks[(t['name'],c['name'])])
 if c['dflt_value'] is not None: parts.append('DEFAULT ' + c['dflt_value'])
 return '；'.join(parts)

def dictionary(name):
 t=TABLES[name]
 rows = [[c['name'],c['type'],constraint(t,c),DESCRIPTIONS[name][i]] for i,c in enumerate(t['columns'])]
 result = {'kind':'dictionary','title':f'{name} - {NAMES[name]}','headers':['欄位','型別','資料庫規則','用途'],'rows':rows}
 return result

def grid(headers, rows): return {'kind':'table','headers':headers,'rows':rows}
def p(text): return {'kind':'p','text':text}
def bullets(values): return {'kind':'bullets','values':values}
def code(text): return {'kind':'code','text':text.strip()}
def section(title, *blocks, landscape=False): return {'title':title,'blocks':list(blocks),'landscape':landscape}

# Orthogonal vector ER diagram, with field lists taken directly from PRAGMA table_info.
W,H=2150,1510
positions={
 'members':(50,150,410), 'loans':(575,150,410), 'loan_items':(1100,150,410), 'returns':(1625,150,410),
 'cards':(50,670,410), 'staff':(575,670,410), 'tools':(1100,670,410), 'staff_cards':(1625,670,410),
 'settings':(40,1130,320), 'audit':(390,1130,320), 'legacy_imports':(740,1130,320),
 'legacy_raw':(1090,1130,320), 'schema_version':(1440,1130,320), 'app_migrations':(1790,1130,320),
}
def bounds(name):
 x,y,w=positions[name];return x,y,w,66+25*len(TABLES[name]['columns'])+12
def mid(name, side):
 x,y,w,h=bounds(name)
 return {'l':(x,y+h/2),'r':(x+w,y+h/2),'t':(x+w/2,y),'b':(x+w/2,y+h)}[side]
edges=[]
def edge(parent, child, side1, side2, via=None, nullable=False, logical=False, label=''):
 a=mid(parent,side1);b=mid(child,side2);points=[a]+(via or [])+[b]
 edges.append((parent,child,side1,side2,points,nullable,logical,label))
edge('members','loans','r','l',[(515,276.5),(515,339)],label='member_id')
edge('loans','loan_items','r','l',[(1040,339),(1040,251.5)],label='loan_id')
edge('loan_items','returns','r','l',[(1568,251.5),(1568,289)],label='item_id')
edge('members','cards','b','t',label='member_id')
edge('staff','loans','t','b',nullable=True,label='staff_id')
edge('tools','loan_items','t','b',nullable=True,label='tool_id')
edge('staff','returns','t','b',[(780,565),(1830,565)],nullable=True,label='staff_id')
edge('staff','staff_cards','b','b',[(780,1010),(1830,1010)],label='staff_id')
edge('staff','cards','l','r',[(520,771.5),(520,784)],nullable=True,logical=True,label='bound_by')
edge('staff','audit','l','t',[(535,771.5),(535,1085),(550,1085)],nullable=True,logical=True,label='actor')
edge('legacy_imports','legacy_raw','b','b',[(900,1390),(1250,1390)],nullable=True,logical=True,label='import_id')
assert {(e[0],e[1],e[7]) for e in edges if not e[6]} == {
 (fk['table'],name,fk['from']) for name,t in TABLES.items() for fk in t['foreignKeys']
}, 'The diagram routes must match the physical foreign keys.'
svg=[f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}">',
 '<style>text{font-family:"Microsoft JhengHei","Segoe UI",sans-serif;fill:#1e293b}.edge{fill:none;stroke:#475569;stroke-width:2.4;stroke-linejoin:round}.logical{stroke:#a16207;stroke-dasharray:8 6}.label{font-size:17px;paint-order:stroke;stroke:white;stroke-width:7;stroke-linejoin:round}.field{font-family:Consolas,"Microsoft JhengHei",monospace;font-size:18px}.cardinality{font-size:18px;font-weight:700;paint-order:stroke;stroke:white;stroke-width:7}</style>',
 '<rect width="100%" height="100%" fill="white"/>',
 '<text x="50" y="54" font-size="33" font-weight="700">Tool Management Neo - ER 圖</text>',
 f'<text x="50" y="91" font-size="21">0.1.0 · Schema 1 · {DATE} · 13 張基礎表 + 1 張移轉時建立的表 · 73 欄位</text>',
 '<text x="50" y="126" font-size="18">實線：宣告的外鍵　虛線：程式邏輯對應（沒有外鍵）　1／0..1：每個子列的父列數　0..N：每個父列的子列數</text>']
for parent,child,s1,s2,pts,nullable,logical,label in edges:
 path='M '+' L '.join(f'{x},{y}' for x,y in pts)
 svg.append(f'<path d="{path}" class="edge {"logical" if logical else ""}"/>')
 for point,side,txt in [(pts[0],s1,'0..1' if nullable else '1'),(pts[-1],s2,'0..N')]:
  x,y=point;dx={'l':-39,'r':18,'t':12,'b':12}[side];dy={'l':-10,'r':-10,'t':-15,'b':27}[side]
  svg.append(f'<text x="{x+dx}" y="{y+dy}" class="cardinality">{txt}</text>')
 # Keep long route labels in unused corridors, away from the table contents.
 label_at={'member_id':(520,535),'loan_id':(1000,310),'item_id':(1530,310),'bound_by':(463,815),'actor':(479,1067),'import_id':(1000,1380)}
 if parent=='members' and child=='loans':pos=(468,303)
 elif parent=='staff' and child=='returns':pos=(1430,553)
 elif parent=='staff' and child=='staff_cards':pos=(1220,998)
 elif parent=='staff' and child=='loans':pos=(795,590)
 elif parent=='tools':pos=(1320,520)
 elif parent=='members':pos=(270,555)
 else:pos=label_at.get(label,((pts[0][0]+pts[-1][0])/2,(pts[0][1]+pts[-1][1])/2))
 svg.append(f'<text x="{pos[0]}" y="{pos[1]}" class="label">{label}</text>')
for name,t in TABLES.items():
 x,y,w,h=bounds(name);optional=t['optional'];color='#6d477d' if optional else '#243b53' if name in ['members','cards','staff','staff_cards','tools','loans','loan_items','returns'] else '#536579'
 svg.append(f'<g id="table-{name}"><rect x="{x}" y="{y}" width="{w}" height="{h}" rx="8" fill="white" stroke="{color}" stroke-width="2" {"stroke-dasharray=\"7 5\"" if optional else ""}/><path d="M{x+8},{y} H{x+w-8} Q{x+w},{y} {x+w},{y+8} V{y+59} H{x} V{y+8} Q{x},{y} {x+8},{y}" fill="{color}"/>')
 svg.append(f'<text x="{x+15}" y="{y+25}" style="fill:white" font-size="22" font-weight="700">{name}</text><text x="{x+15}" y="{y+49}" style="fill:#e2e8f0" font-size="17">{NAMES[name]}{"（移轉時建立）" if optional else ""}</text>')
 fks={fk['from'] for fk in t['foreignKeys']}
 for i,c in enumerate(t['columns']):
  yy=y+82+i*25
  if i%2==0:svg.append(f'<rect x="{x+2}" y="{yy-18}" width="{w-4}" height="25" fill="#f3f6f9"/>')
  keys=[]
  if c['pk']:keys.append('PK')
  if c['name'] in fks:keys.append('FK')
  if [c['name']] in uniques(t):keys.append('UQ')
  svg.append(f'<text x="{x+14}" y="{yy}" class="field">{c["name"]}</text><text x="{x+w-150}" y="{yy}" font-size="16" fill="#64748b">{c["type"]}</text><text x="{x+w-60}" y="{yy}" font-size="15" font-weight="700">{",".join(keys)}</text>')
 svg.append('</g>')
svg += ['<text x="50" y="1090" font-size="22" font-weight="700">設定、操作紀錄與移轉／版本控制</text>',
 '<text x="50" y="1443" font-size="18">PK 主鍵 · FK 宣告外鍵 · UQ 單欄 UNIQUE；returns 另有 UNIQUE(item_id, request_id)。空值、預設值與 CHECK 請見欄位字典。</text>',
 '<text x="50" y="1475" font-size="18">audit.actor 可為 kiosk；cards.bound_by、audit.actor、legacy_raw.import_id 均沒有宣告外鍵。圖塊與笑話是 settings.value 內的 JSON。</text>','</svg>']
SVG='\n'.join(svg)
(OUT/'ER-Diagram.svg').write_text(SVG,encoding='utf-8')

mermaid=['erDiagram','    direction LR','    %% Physical foreign keys only. All child tables have their own primary keys.', '    %% legacy_raw exists only after a legacy import. Logical links are documented separately.', '    %% Additional composite uniqueness: returns(item_id, request_id).']
for name,t in TABLES.items():
 mermaid.append(f'    {name} {{')
 for c in t['columns']:
  keys=[]
  if c['pk']:keys.append('PK')
  if any(fk['from']==c['name'] for fk in t['foreignKeys']):keys.append('FK')
  if [c['name']] in uniques(t):keys.append('UK')
  mermaid.append(f'        {c["type"]} {c["name"]}' + (' '+','.join(keys) if keys else ''))
 mermaid.append('    }')
for name,t in TABLES.items():
 for fk in t['foreignKeys']:
  c=next(c for c in t['columns'] if c['name']==fk['from'])
  mermaid.append(f'    {fk["table"]} {"||" if c["notnull"] else "|o"}..o{{ {name} : "FK {fk["from"]}"')
(OUT/'ER-Diagram.mmd').write_text('\n'.join(mermaid)+'\n',encoding='utf-8')

QUERY='''-- Read-only query examples for the current Neo schema.
-- Each quantity is aggregated before joining, avoiding duplicate-count multiplication.

-- 1. Outstanding quantities by student and borrowed item (historical name snapshots).
WITH returned AS (
  SELECT item_id, SUM(quantity) AS returned_qty FROM returns GROUP BY item_id
)
SELECT l.id AS loan_id, l.student_no, l.member_name, li.id AS item_id,
       li.tool_name, li.quantity AS borrowed_qty,
       COALESCE(r.returned_qty,0) AS returned_qty,
       li.quantity-COALESCE(r.returned_qty,0) AS outstanding_qty
FROM loans l JOIN loan_items li ON li.loan_id=l.id
LEFT JOIN returned r ON r.item_id=li.id
WHERE li.quantity-COALESCE(r.returned_qty,0)>0;

-- 2. Available stock. Manual/legacy items with NULL tool_id are not stock-controlled.
WITH returned AS (
  SELECT item_id, SUM(quantity) AS qty FROM returns GROUP BY item_id
), outstanding AS (
  SELECT li.tool_id, SUM(li.quantity-COALESCE(r.qty,0)) AS qty
  FROM loan_items li LEFT JOIN returned r ON r.item_id=li.id
  WHERE li.tool_id IS NOT NULL GROUP BY li.tool_id
)
SELECT t.id,t.name,t.total,COALESCE(o.qty,0) AS borrowed_qty,
       t.total-COALESCE(o.qty,0) AS available_qty
FROM tools t LEFT JOIN outstanding o ON o.tool_id=t.id;

-- 3. Active student-card mappings; actual UID validation is implemented by normalizeUid.
SELECT c.uid,m.id AS member_id,m.student_no,m.name,c.bound_at
FROM cards c JOIN members m ON m.id=c.member_id
WHERE c.active=1 AND m.enabled=1;

-- 4. Integrity checks: each query should return no rows for valid data.
PRAGMA foreign_key_check;
SELECT li.id FROM loan_items li
WHERE (SELECT COALESCE(SUM(r.quantity),0) FROM returns r WHERE r.item_id=li.id)>li.quantity;
'''
(OUT/'query-examples.sql').write_text(QUERY,encoding='utf-8')

relation_rows=[]
for name,t in TABLES.items():
 for fk in t['foreignKeys']:
  c=next(c for c in t['columns'] if c['name']==fk['from'])
  relation_rows.append([name+'.'+fk['from'],fk['table']+'.'+fk['to'],'1' if c['notnull'] else '0..1','0..N'])
index_rows=[]
for name,t in TABLES.items():
 for ix in t['indexes']:
  cols=', '.join(c['name'] for c in ix['columns'])
  index_rows.append([name,cols,'PK 自動索引' if ix['origin']=='pk' else 'UNIQUE 自動索引' if ix['unique'] else '一般索引'])

sections=[
section('資料庫設計總覽',
 p(f'Tool Management Neo 0.1.0｜Schema 1｜整理日期 {DATE}'),
 p('本文件描述目前已實作的資料庫，來源是 Store 初始化、空白舊庫移轉與 SQLite PRAGMA 檢查，不讀取正式學生資料。這是現況設計，不是尚未落地的規劃。'),
 grid(['項目','目前實作'],[['資料庫','SQLite；由 Electron 主程序透過 node:sqlite 存取。'],['資料檔','目前 Windows 使用者的 app.getPath(userData)/tools-neo.db；NEO_DATA_DIR 可指定測試位置。'],['連線設定','WAL、foreign_keys=ON、busy_timeout=5000ms。'],['結構規模','13 張基礎表，移轉後最多 14 張；共 73 個欄位、8 條宣告外鍵。'],['交易','寫入使用 BEGIN IMMEDIATE；巢狀寫入以 SAVEPOINT 管理。'],['識別策略','學生／助教／工具／借還列使用 UUID；卡片使用 UID；移轉批次使用檔案 SHA-256。']]),
 grid(['分類','資料表'],[['人員與卡片','members、cards、staff、staff_cards'],['工具與借還','tools、loans、loan_items、returns'],['設定與紀錄','settings、audit'],['版本與移轉','schema_version、app_migrations、legacy_imports、legacy_raw（條件建立）']]),
 bullets(['學生與助教是不同資料實體，沒有預設的 members↔staff 關聯。','資料庫保存借還事實與姓名快照；可借庫存、未還數量由查詢計算。','助教登入狀態、刷卡事件與短期核准憑證存於主程序記憶體，沒有 session、UID 事件或 approval 資料表。']),
),
section('ER 圖與關聯範圍',{'kind':'diagram'},p('上半部是人員、卡片與借還關聯；下半部是設定、事件、版本與舊庫保留資料。數字是父子列的參照基數，不代表欄位的值域。'),landscape=True),
section('學生與學生卡',dictionary('members'),dictionary('cards'),
 bullets(['members.student_no 是 UNIQUE COLLATE NOCASE；應用程式另外轉為大寫。','同一張卡在 cards 中只有一列，可停用後重新綁定。重新綁定會更新該列的目前持有人與時間，不另建歷史版本。','同一位學生可綁多張卡；換卡與停卡不改變 loans.member_id，因此原借還紀錄仍屬於同一學生。']),
),
section('助教、助教卡與工具',dictionary('staff'),dictionary('staff_cards'),dictionary('tools'),
 p('cards 與 staff_cards 各自以 UID 為主鍵。同一張實體學生證可分別取得學生與助教用途；不會因學生綁卡就自動取得管理權限。'),
),
section('借用單與歷史快照',dictionary('loans'),
 bullets(['loans 是一次借用的表頭；一張單可包含多個 loan_items。資料庫外鍵容許空明細借用單，但借用服務只接受 1-100 項。','member_name、student_no、phone、staff_name 是借用當時的快照；不能用目前的人員資料取代所有歷史顯示。','staff_id 可為 NULL，以保留無新版帳號對應的舊審核者文字。一般新借用會寫入有效的 staff.id。','request_id 是呼叫端提供的操作識別碼。相同借用碼已存在時，服務回傳原借用單 ID。','legacy=1 標記舊版移轉；不是指該單已歸還。是否還清須由明細及歸還合計判斷。']),
),
section('借用明細與分次歸還',dictionary('loan_items'),dictionary('returns'),
 bullets(['一筆借用明細可有 0 到多筆 returns，支援分次與部分歸還。','returns 的唯一規則是 (item_id, request_id)，不是 request_id 單欄唯一；同一次歸還可處理多個不同項目。','沒有獨立的歸還單表頭。需要批次歸還概念時，以 request_id 群組歸還事件。','SUM(returns.quantity) 不得大於 loan_items.quantity 由交易中的服務邏輯檢查，沒有對應觸發器或跨列 CHECK。']),
),
section('系統設定與 JSON 結構',dictionary('settings'),
 grid(['key','儲存格式／用途'],[['title / subtitle / announcement','TEXT；工廠名稱、副標與公告。'],['readerPort / readerBaud','TEXT；序列埠與鮑率，預設鮑率 "9600"。'],['textScale','TEXT；"100"、"110"、"125"、"150"。'],['showSuccessJokes','TEXT；"false" 或 "true"，預設關閉。'],['successJokes','JSON 字串陣列；至多 100 則，每則最多 2000 字。'],['tiles','JSON 物件陣列；至多 100 個圖塊。']]),
 code('{"id":"tile-01","title":"工廠表單","subtitle":"","kind":"url",\n "target":"https://example.com/form","icon":"link","color":"blue",\n "enabled":true,"order":0}'),
 bullets(['圖塊 kind：internal、url、file、notice；color：mint、blue、violet、amber。','JSON 格式與欄位白名單由 src/shared/contracts.ts 及 Store.saveSettings 驗證；SQL 沒有 JSON CHECK，也沒有獨立 tiles／jokes 資料表。','這些值是程式設定，不是資料庫連線帳密。助教密碼雜湊位於 staff.password_hash。']),
),
section('操作紀錄與版本控制',dictionary('audit'),dictionary('schema_version'),dictionary('app_migrations'),dictionary('legacy_imports'),
 p('audit.actor 對應 staff.id 或字串 kiosk，因此沒有宣告外鍵。auditRows() 查詢最近 500 筆；資料表本身沒有自動刪除至 500 筆的機制。app_migrations 記錄特定一次性更新，並不等於完整的結構版本升級框架。'),
),
section('舊版資料庫移轉與原文保留',dictionary('legacy_raw'),
 grid(['來源','新版處理'],[['成員','可辨識學號與姓名寫入 members；缺欄位原文仍保留。'],['借還記錄','建立 loans、loan_items；有歸還時間時另建 returns。歷史 tool_id 與 staff_id 可為 NULL。'],['貴重工具／速填工具','寫入 tools，無可靠庫存時停用、分類為待盤點。'],['舊卡號','保存在 legacy_raw；不直接啟用 cards，需實卡核對後綁定。'],['助教','不保存原文與舊密碼；管理員重新建立新版帳號。'],['笑話與其他表','保存至 legacy_raw；笑話可再載入 settings.successJokes。']]),
 bullets(['legacy_raw 僅在 importLegacy 的交易中建立；import_id 存檔案 SHA-256，邏輯對應 legacy_imports.fingerprint，沒有宣告 FK。','不同檔案內容會有不同 SHA-256，即使是同一套舊庫的另一日期快照，也不會被當成相同批次；不可據此推定會跨快照去重。','無法對應的歷史借用人會建立停用的 LEGACY-* 學生；無法解析的借出時間以 1970-01-01 排序並保留原文。','來源檔唯讀開啟；匯入程式不修改舊庫。']),
),
section('外鍵、唯一值與索引',grid(['子表欄位','參照父表','每子列父列數','每父列子列數'],relation_rows),
 grid(['名稱','索引欄位','目的'],[['idx_loan_member','loans(member_id)','依學生查借用單。'],['idx_items_loan','loan_items(loan_id)','由借用單取得明細。'],['idx_returns_item','returns(item_id)','由明細累計歸還數量。']]),
 bullets(['UNIQUE：members.student_no、staff.name、tools.name、loans.request_id，以及 returns(item_id, request_id)。主鍵另有 SQLite 建立的索引；INTEGER PRIMARY KEY 使用 rowid。','所有宣告外鍵的 ON UPDATE / ON DELETE 都是 NO ACTION，沒有設定連鎖刪除。一般流程使用停用與保留歷史。','一般 rowid 表的 TEXT PRIMARY KEY 在這份 DDL 沒有明寫 NOT NULL；SQLite 仍容許 NULL。程式會要求有效 ID。欄位字典中的「可 NULL*」特別標示此差異。','沒有 FK：cards.bound_by、audit.actor、legacy_raw.import_id。UID 格式、JSON 正確性、各旗標值域並非全部由 SQL CHECK 強制。']),
),
section('寫入流程與一致性規則',
 grid(['操作','實際寫入流程'],[['借出','最後確認助教 → BEGIN IMMEDIATE → 查 request_id → 驗證學生與庫存 → 寫 loans → 寫 loan_items → 寫 audit → COMMIT。'],['歸還','最後確認助教 → BEGIN IMMEDIATE → 查歸還批次 → 合併項目數量 → 檢查未還數 → 寫多筆 returns 與 audit → COMMIT。'],['新增與綁卡','核對資料 → 助教確認 → 建 members／更新 cards → 記 audit。學生建檔與同次綁卡使用巢狀交易／SAVEPOINT。']]),
 bullets(['未還數量 = loan_items.quantity − 該 item_id 的歸還數量合計。','可借庫存 = tools.total − 該 tool_id 的未還件數合計。手動與歷史項目 tool_id=NULL，不扣對應工具庫存。','工具總數不得改成小於目前借出件數；停用工具不可新借。停止學生新借不阻止既有歸還。','學生入口限制只能歸還目前學生自己的明細；管理入口使用目前登入助教作為審核者。','借還資料中的 staff_id／staff_name 與 kiosk audit 的 reviewerId 提供事後追查；短期卡片證明與清單雜湊不另建持久化資料表。']),
 p('設計取捨：借還明細與多次歸還採關聯式結構；姓名等歷史欄位刻意快照保存；設定採 JSON。cards／staff_cards 保存目前綁定，並非完整歷次綁定版本表。資料表未使用 STRICT，TEXT／INTEGER 是 SQLite 的型別親和性，嚴格輸入型別另由 IPC 驗證。'),
),
section('查詢、備份與文件維護',
 p('完整可執行查詢位於 query-examples.sql。歸還數量應先依 item_id 彙總再 JOIN，避免多表展開時重複加總。'),
 code('WITH returned AS (\n  SELECT item_id, SUM(quantity) AS qty\n  FROM returns GROUP BY item_id\n)\nSELECT li.id, li.tool_name,\n       li.quantity - COALESCE(r.qty, 0) AS outstanding\nFROM loan_items li\nLEFT JOIN returned r ON r.item_id = li.id;'),
 bullets(['備份透過 node:sqlite 的 backup API 取得一致性資料庫；還原前檢查 integrity_check、foreign_key_check、必要資料表、設定內容與超額歸還。','WAL 模式下，程式運作時直接只複製 .db 可能漏掉尚在 WAL 的資料；使用程式提供的完整備份。','schema.sql 僅含結構與 schema_version=1，不包含帳號、設定初始化或任何學生資料；正式初始化仍由 Store 完成。','更新程式的資料表後，重跑下列命令，再重新產生與檢查圖檔。此文件不會自動修改正式資料庫。']),
 code('node --import tsx scripts/export-database-schema.mts\npython scripts/generate-database-docs.py\nnode scripts/render-database-docs.mjs'),
 p('程式依據：src/main/store.ts、transfer.ts、sqlite.ts、kiosk.ts、backup.ts、src/shared/contracts.ts。schema.json 保存各來源檔案 SHA-256 與 SQLite 實測中繼資料。'),
 p('目前可改善但尚未實作的項目：補強 ID／旗標的資料庫約束、明確的結構升級機制、完整卡片綁定歷史。這些是後續方向，不應視為現有功能。'),
),
]

def table_html(headers,rows,cls=''):
 return '<table class="'+cls+'"><thead><tr>'+''.join('<th>'+esc(h)+'</th>' for h in headers)+'</tr></thead><tbody>'+''.join('<tr>'+''.join('<td>'+esc(c)+'</td>' for c in row)+'</tr>' for row in rows)+'</tbody></table>'
def block_html(b):
 if b['kind']=='p':return '<p>'+esc(b['text'])+'</p>'
 if b['kind']=='bullets':return '<ul>'+''.join('<li>'+esc(t)+'</li>' for t in b['values'])+'</ul>'
 if b['kind']=='code':return '<pre>'+esc(b['text'])+'</pre>'
 if b['kind']=='diagram':return '<div class="er">'+SVG+'</div>'
 return ('<h2>'+esc(b['title'])+'</h2>' if b['kind']=='dictionary' else '')+table_html(b['headers'],b['rows'],'dictionary' if b['kind']=='dictionary' else '')

CSS='''@page{size:A4;margin:15mm 14mm 16mm}@page er{size:A3 landscape;margin:10mm}*{box-sizing:border-box}body{margin:0;color:#202d3b;background:#edf1f5;font:15px/1.65 "Microsoft JhengHei","Segoe UI",sans-serif}main{max-width:1100px;margin:28px auto}.page{background:white;padding:36px 42px;margin-bottom:28px;border:1px solid #d8e0e8;border-radius:8px}h1{font-size:26px;line-height:1.35;margin:0 0 15px;color:#19334e}h2{font-size:17px;margin:14px 0 6px;color:#19334e;break-after:avoid}p{margin:8px 0}ul{padding-left:22px;margin:8px 0}li{margin:5px 0}table{border-collapse:collapse;width:100%;margin:8px 0 12px;font-size:13px;line-height:1.5;table-layout:fixed}th,td{border:1px solid #d8e0e8;padding:7px 8px;vertical-align:top;overflow-wrap:anywhere}th{background:#e9eff5;color:#19334e;text-align:left}tr{break-inside:avoid}th:first-child{width:26%}.dictionary th:nth-child(1){width:19%}.dictionary th:nth-child(2){width:10%}.dictionary th:nth-child(3){width:31%}.dictionary th:nth-child(4){width:40%}thead{display:table-header-group}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f3f6f9;border-left:3px solid #8ca5bc;padding:12px 14px;font:12px/1.6 Consolas,"Microsoft JhengHei",monospace;break-inside:avoid}.er svg{display:block;width:100%;height:auto}.er-page{width:1450px;margin-left:calc((1100px - 1450px)/2)}.meta{font-size:12px;color:#617083;margin:0 0 14px}.screen-note{max-width:1100px;margin:20px auto;padding:12px 18px;background:#dfe9f3}.footer{font-size:11px;color:#617083;margin-top:16px;border-top:1px solid #e0e6ed;padding-top:5px}@media(max-width:1200px){main{margin:12px}.page{padding:24px}.er-page{width:auto;margin-left:0}}@media print{body{background:white;font-size:10pt;line-height:1.55}main{margin:0;max-width:none}.screen-note{display:none}.page{border:0;border-radius:0;padding:0;margin:0;break-before:page}.page:first-child{break-before:auto}.er-page{page:er;width:auto;margin-left:0}.er-page .er svg{width:100%;height:235mm;object-fit:contain}h1{font-size:19pt;margin-bottom:10pt}h2{font-size:11pt;margin:9pt 0 4pt}table{font-size:8.7pt;line-height:1.45;margin:5pt 0 8pt}th,td{padding:4pt 5pt}pre{font-size:8.7pt;padding:8pt 10pt;line-height:1.45}p{margin:6pt 0}li{margin:4pt 0}.meta,.footer{font-size:8pt}.footer{margin-top:9pt}ul{margin:6pt 0}}'''
pages=[]
for i,s in enumerate(sections,1):
 pages.append(f'<section class="page {"er-page" if s["landscape"] else ""}" id="s{i}"><h1>{i:02d}　{esc(s["title"])}</h1><div class="meta">Tool Management Neo 0.1.0 · Schema 1 · {DATE}</div>'+''.join(block_html(b) for b in s['blocks'])+f'<div class="footer">資料庫設計說明 · 章節 {i:02d} / {len(sections):02d}</div></section>')
html_doc='<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Tool Management Neo 資料庫設計說明</title><style>'+CSS+'</style><div class="screen-note">依現況產生的資料庫文件。ER 圖可另開同資料夾 ER-Diagram.svg 放大；本網頁所有圖片已內嵌，可離線閱讀。</div><main>'+''.join(pages)+'</main></html>'
(OUT/'Database-Design.html').write_text(html_doc,encoding='utf-8')

md=['# Tool Management Neo 資料庫設計說明',f'\n版本 0.1.0 / Schema 1 / {DATE}\n','[完整 ER 圖](database/ER-Diagram.svg) · [Mermaid 原始碼](database/ER-Diagram.mmd) · [建表 SQL](database/schema.sql) · [查詢範例](database/query-examples.sql) · [離線網頁](database/Database-Design.html)\n']
for i,s in enumerate(sections,1):
 md.append(f'\n## {i}. {s["title"]}\n')
 for b in s['blocks']:
  if b['kind']=='p':md.append(b['text']+'\n')
  elif b['kind']=='bullets':md.append('\n'.join('- '+v for v in b['values'])+'\n')
  elif b['kind']=='code':md.append('```'+('sql' if 'SELECT' in b['text'] else 'text')+'\n'+b['text']+'\n```\n')
  elif b['kind']=='diagram':md.append('![實際資料表 ER 圖](database/ER-Diagram.svg)\n\nMermaid 版只標示宣告外鍵，採非識別關係；邏輯關聯請看 SVG 與下方說明。\n')
  else:
   if b['kind']=='dictionary':md.append('### '+b['title']+'\n')
   md.append('| '+' | '.join(b['headers'])+' |\n| '+' | '.join('---' for _ in b['headers'])+' |\n'+'\n'.join('| '+' | '.join(str(c).replace('|','\\|').replace('\n','<br>') for c in row)+' |' for row in b['rows'])+'\n')
md.append('\nMermaid 語法參考：[官方 ER 圖文件](https://mermaid.js.org/syntax/entityRelationshipDiagram.html)。\n')
(ROOT/'documentation'/'DATABASE-DESIGN.md').write_text('\n'.join(md),encoding='utf-8')
qa = ROOT / '.local' / 'database-docs'
qa.mkdir(parents=True,exist_ok=True)
(qa/'document-content.json').write_text(json.dumps(sections,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps({'tables':len(TABLES),'fields':sum(len(t['columns']) for t in TABLES.values()),'sections':len(sections),'foreignKeys':len(relation_rows),'vectorDiagram':True}))
