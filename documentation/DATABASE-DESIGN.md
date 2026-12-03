# Tool Management Neo 資料庫設計說明

版本 0.1.0 / Schema 1 / 2026-11-29

[完整 ER 圖](database/ER-Diagram.svg) · [Mermaid 原始碼](database/ER-Diagram.mmd) · [建表 SQL](database/schema.sql) · [查詢範例](database/query-examples.sql) · [離線網頁](database/Database-Design.html)


## 1. 資料庫設計總覽

Tool Management Neo 0.1.0｜Schema 1｜整理日期 2026-11-29

本文件描述目前已實作的資料庫，來源是 Store 初始化、空白舊庫移轉與 SQLite PRAGMA 檢查，不讀取正式學生資料。這是現況設計，不是尚未落地的規劃。

| 項目 | 目前實作 |
| --- | --- |
| 資料庫 | SQLite；由 Electron 主程序透過 node:sqlite 存取。 |
| 資料檔 | 目前 Windows 使用者的 app.getPath(userData)/tools-neo.db；NEO_DATA_DIR 可指定測試位置。 |
| 連線設定 | WAL、foreign_keys=ON、busy_timeout=5000ms。 |
| 結構規模 | 13 張基礎表，移轉後最多 14 張；共 73 個欄位、8 條宣告外鍵。 |
| 交易 | 寫入使用 BEGIN IMMEDIATE；巢狀寫入以 SAVEPOINT 管理。 |
| 識別策略 | 學生／助教／工具／借還列使用 UUID；卡片使用 UID；移轉批次使用檔案 SHA-256。 |

| 分類 | 資料表 |
| --- | --- |
| 人員與卡片 | members、cards、staff、staff_cards |
| 工具與借還 | tools、loans、loan_items、returns |
| 設定與紀錄 | settings、audit |
| 版本與移轉 | schema_version、app_migrations、legacy_imports、legacy_raw（條件建立） |

- 學生與助教是不同資料實體，沒有預設的 members↔staff 關聯。
- 資料庫保存借還事實與姓名快照；可借庫存、未還數量由查詢計算。
- 助教登入狀態、刷卡事件與短期核准憑證存於主程序記憶體，沒有 session、UID 事件或 approval 資料表。


## 2. ER 圖與關聯範圍

![實際資料表 ER 圖](database/ER-Diagram.svg)

Mermaid 版只標示宣告外鍵，採非識別關係；邏輯關聯請看 SVG 與下方說明。

上半部是人員、卡片與借還關聯；下半部是設定、事件、版本與舊庫保留資料。數字是父子列的參照基數，不代表欄位的值域。


## 3. 學生與學生卡

### members - 學生

| 欄位 | 型別 | 資料庫規則 | 用途 |
| --- | --- | --- | --- |
| id | TEXT | PK；可 NULL* | 學生 UUID。 |
| student_no | TEXT | NOT NULL；UNIQUE | 完整學號；程式轉大寫，資料庫以 NOCASE 判斷唯一。 |
| name | TEXT | NOT NULL | 目前姓名；修改不回寫舊借用單。 |
| phone | TEXT | NOT NULL；DEFAULT '' | 目前電話；未填為空字串。 |
| department | TEXT | NOT NULL；DEFAULT '' | 目前系級；未填為空字串。 |
| enabled | INTEGER | NOT NULL；CHECK IN (0,1)；DEFAULT 1 | 1 啟用、0 停用；停用者仍可歸還既有借用。 |
| created_at | TEXT | NOT NULL | 建立時間；修改學生時保留原值。 |

### cards - 學生卡綁定

| 欄位 | 型別 | 資料庫規則 | 用途 |
| --- | --- | --- | --- |
| uid | TEXT | PK；可 NULL* | 學生卡 UID；程式保留前導零，統一大寫十六進位。 |
| member_id | TEXT | NOT NULL；FK → members.id | 目前綁定學生。 |
| active | INTEGER | NOT NULL；DEFAULT 1 | 1 啟用、0 停用；此欄沒有資料庫 CHECK。 |
| bound_at | TEXT | NOT NULL | 最近一次綁定時間。 |
| bound_by | TEXT | NOT NULL | 綁卡助教 ID；邏輯對應 staff.id，沒有外鍵。 |
| revoked_at | TEXT | 可 NULL | 停卡時間；重新綁定時清為 NULL。 |

- members.student_no 是 UNIQUE COLLATE NOCASE；應用程式另外轉為大寫。
- 同一張卡在 cards 中只有一列，可停用後重新綁定。重新綁定會更新該列的目前持有人與時間，不另建歷史版本。
- 同一位學生可綁多張卡；換卡與停卡不改變 loans.member_id，因此原借還紀錄仍屬於同一學生。


## 4. 助教、助教卡與工具

### staff - 助教與管理員

| 欄位 | 型別 | 資料庫規則 | 用途 |
| --- | --- | --- | --- |
| id | TEXT | PK；可 NULL* | 帳號 UUID。 |
| name | TEXT | NOT NULL；UNIQUE | 登入名稱，資料庫 UNIQUE 使用預設大小寫比較。 |
| password_hash | TEXT | NOT NULL | salt:hash；scrypt 雜湊，salt 為 16 bytes，輸出 64 bytes，均以十六進位儲存。 |
| role | TEXT | NOT NULL；CHECK IN ('admin','assistant') | admin 或 assistant，由 CHECK 限制。 |
| enabled | INTEGER | NOT NULL；DEFAULT 1 | 1 啟用、0 停用；此欄沒有資料庫 CHECK。 |

### staff_cards - 助教卡綁定

| 欄位 | 型別 | 資料庫規則 | 用途 |
| --- | --- | --- | --- |
| uid | TEXT | PK；可 NULL* | 助教卡 UID；與 cards 是獨立命名空間。 |
| staff_id | TEXT | NOT NULL；FK → staff.id | 持卡助教／管理員。 |
| active | INTEGER | NOT NULL；CHECK IN (0,1)；DEFAULT 1 | 1 啟用、0 停用，由 CHECK 限制。 |
| bound_at | TEXT | NOT NULL | 最近一次綁定時間；未儲存綁定者欄位。 |

### tools - 工具庫存

| 欄位 | 型別 | 資料庫規則 | 用途 |
| --- | --- | --- | --- |
| id | TEXT | PK；可 NULL* | 工具種類 UUID；不是每一件實物的資產編號。 |
| name | TEXT | NOT NULL；UNIQUE | 工具名稱，資料庫 UNIQUE。 |
| category | TEXT | NOT NULL；DEFAULT '一般工具' | 分類文字；沒有獨立分類資料表。 |
| total | INTEGER | NOT NULL；CHECK >= 0 | 該工具種類的總件數，不是目前可借數量。 |
| valuable | INTEGER | NOT NULL；DEFAULT 0 | 貴重工具快捷標記。 |
| quick | INTEGER | NOT NULL；DEFAULT 0 | 速填工具快捷標記。 |
| enabled | INTEGER | NOT NULL；DEFAULT 1 | 是否允許新借用。 |
| note | TEXT | NOT NULL；DEFAULT '' | 工具備註。 |

cards 與 staff_cards 各自以 UID 為主鍵。同一張實體學生證可分別取得學生與助教用途；不會因學生綁卡就自動取得管理權限。


## 5. 借用單與歷史快照

### loans - 借用單

| 欄位 | 型別 | 資料庫規則 | 用途 |
| --- | --- | --- | --- |
| id | TEXT | PK；可 NULL* | 借用單 UUID。 |
| member_id | TEXT | NOT NULL；FK → members.id | 借用學生的穩定 ID。 |
| member_name | TEXT | NOT NULL | 借用當時姓名快照。 |
| student_no | TEXT | NOT NULL | 借用當時學號快照。 |
| phone | TEXT | NOT NULL | 借用當時電話快照。 |
| borrowed_at | TEXT | NOT NULL | 借出時間。 |
| due_at | TEXT | 可 NULL | 預計歸還時間；未設定為 NULL。 |
| staff_id | TEXT | 可 NULL；FK → staff.id | 借出審核者；舊庫移轉可為 NULL。 |
| staff_name | TEXT | NOT NULL | 借出審核者姓名快照；舊庫保留文字。 |
| note | TEXT | NOT NULL；DEFAULT '' | 借用備註或移轉原文說明。 |
| legacy | INTEGER | NOT NULL；DEFAULT 0 | 1 為舊資料移轉，0 為新版建立。 |
| request_id | TEXT | NOT NULL；UNIQUE | 借用操作識別碼；UNIQUE 防止同一次提交重複建單。 |

- loans 是一次借用的表頭；一張單可包含多個 loan_items。資料庫外鍵容許空明細借用單，但借用服務只接受 1-100 項。
- member_name、student_no、phone、staff_name 是借用當時的快照；不能用目前的人員資料取代所有歷史顯示。
- staff_id 可為 NULL，以保留無新版帳號對應的舊審核者文字。一般新借用會寫入有效的 staff.id。
- request_id 是呼叫端提供的操作識別碼。相同借用碼已存在時，服務回傳原借用單 ID。
- legacy=1 標記舊版移轉；不是指該單已歸還。是否還清須由明細及歸還合計判斷。


## 6. 借用明細與分次歸還

### loan_items - 借用明細

| 欄位 | 型別 | 資料庫規則 | 用途 |
| --- | --- | --- | --- |
| id | TEXT | PK；可 NULL* | 借用明細 UUID。 |
| loan_id | TEXT | NOT NULL；FK → loans.id | 所屬借用單。 |
| tool_id | TEXT | 可 NULL；FK → tools.id | 對應庫存工具；手動項目與舊借還移轉為 NULL。 |
| tool_name | TEXT | NOT NULL | 借用當時工具名稱快照。 |
| quantity | INTEGER | NOT NULL；CHECK > 0 | 借出數量；CHECK > 0，服務另限 1-99999。 |

### returns - 歸還明細

| 欄位 | 型別 | 資料庫規則 | 用途 |
| --- | --- | --- | --- |
| id | TEXT | PK；可 NULL* | 每筆歸還事件 UUID。 |
| item_id | TEXT | NOT NULL；FK → loan_items.id | 本次歸還對應的借用明細。 |
| quantity | INTEGER | NOT NULL；CHECK > 0 | 本次歸還件數；CHECK > 0。 |
| returned_at | TEXT | NOT NULL | 本次歸還時間。 |
| staff_id | TEXT | 可 NULL；FK → staff.id | 歸還審核者；舊庫移轉可為 NULL。 |
| staff_name | TEXT | NOT NULL | 歸還審核者姓名快照。 |
| note | TEXT | NOT NULL；DEFAULT '' | 歸還備註。 |
| request_id | TEXT | NOT NULL | 歸還操作批次碼；與 item_id 組成 UNIQUE。 |

- 一筆借用明細可有 0 到多筆 returns，支援分次與部分歸還。
- returns 的唯一規則是 (item_id, request_id)，不是 request_id 單欄唯一；同一次歸還可處理多個不同項目。
- 沒有獨立的歸還單表頭。需要批次歸還概念時，以 request_id 群組歸還事件。
- SUM(returns.quantity) 不得大於 loan_items.quantity 由交易中的服務邏輯檢查，沒有對應觸發器或跨列 CHECK。


## 7. 系統設定與 JSON 結構

### settings - 系統設定

| 欄位 | 型別 | 資料庫規則 | 用途 |
| --- | --- | --- | --- |
| key | TEXT | PK；可 NULL* | 設定名稱，例如 tiles 或 readerBaud。 |
| value | TEXT | NOT NULL | 所有值以 TEXT 保存；部分值是 JSON 字串。 |

| key | 儲存格式／用途 |
| --- | --- |
| title / subtitle / announcement | TEXT；工廠名稱、副標與公告。 |
| readerPort / readerBaud | TEXT；序列埠與鮑率，預設鮑率 "9600"。 |
| textScale | TEXT；"100"、"110"、"125"、"150"。 |
| showSuccessJokes | TEXT；"false" 或 "true"，預設關閉。 |
| successJokes | JSON 字串陣列；至多 100 則，每則最多 2000 字。 |
| tiles | JSON 物件陣列；至多 100 個圖塊。 |

```text
{"id":"tile-01","title":"工廠表單","subtitle":"","kind":"url",
 "target":"https://example.com/form","icon":"link","color":"blue",
 "enabled":true,"order":0}
```

- 圖塊 kind：internal、url、file、notice；color：mint、blue、violet、amber。
- JSON 格式與欄位白名單由 src/shared/contracts.ts 及 Store.saveSettings 驗證；SQL 沒有 JSON CHECK，也沒有獨立 tiles／jokes 資料表。
- 這些值是程式設定，不是資料庫連線帳密。助教密碼雜湊位於 staff.password_hash。


## 8. 操作紀錄與版本控制

### audit - 操作紀錄

| 欄位 | 型別 | 資料庫規則 | 用途 |
| --- | --- | --- | --- |
| id | TEXT | PK；可 NULL* | 事件 UUID。 |
| at | TEXT | NOT NULL | 事件發生時間。 |
| actor | TEXT | NOT NULL | 操作帳號 ID，或 kiosk；沒有外鍵。 |
| action | TEXT | NOT NULL | 動作名稱，例如 loan.checkout、card.bind。 |
| detail | TEXT | NOT NULL | JSON 字串，內容依動作而定；沒有資料庫 JSON CHECK。 |

### schema_version - 結構版本

| 欄位 | 型別 | 資料庫規則 | 用途 |
| --- | --- | --- | --- |
| version | INTEGER | PK；rowid 主鍵 | 目前唯一受支援的結構版本為 1；程式要求僅一列且值為 1。 |

### app_migrations - 一次性更新標記

| 欄位 | 型別 | 資料庫規則 | 用途 |
| --- | --- | --- | --- |
| name | TEXT | PK；可 NULL* | 一次性更新名稱，例如 legacy-home-links-v1。 |
| at | TEXT | NOT NULL | 該更新已處理的時間。 |

### legacy_imports - 舊庫移轉批次

| 欄位 | 型別 | 資料庫規則 | 用途 |
| --- | --- | --- | --- |
| fingerprint | TEXT | PK；可 NULL* | 來源舊庫檔案的 SHA-256；阻擋相同位元組檔案再次匯入。 |
| at | TEXT | NOT NULL | 該批移轉時間。 |
| report | TEXT | NOT NULL | JSON 移轉報告，包含筆數與警告。 |

audit.actor 對應 staff.id 或字串 kiosk，因此沒有宣告外鍵。auditRows() 查詢最近 500 筆；資料表本身沒有自動刪除至 500 筆的機制。app_migrations 記錄特定一次性更新，並不等於完整的結構版本升級框架。


## 9. 舊版資料庫移轉與原文保留

### legacy_raw - 舊庫原文

| 欄位 | 型別 | 資料庫規則 | 用途 |
| --- | --- | --- | --- |
| id | TEXT | PK；可 NULL* | 保存列的 UUID。 |
| import_id | TEXT | NOT NULL | 來源檔案 SHA-256，邏輯對應 legacy_imports.fingerprint；沒有外鍵。 |
| source_table | TEXT | NOT NULL | 來源資料表名稱。 |
| source_row | INTEGER | NOT NULL | SELECT 結果的枚舉序號，從 1 開始；不是來源 rowid 保證。 |
| raw_json | TEXT | NOT NULL | 來源列的 JSON 原文；助教資料表不保存於此。 |

| 來源 | 新版處理 |
| --- | --- |
| 成員 | 可辨識學號與姓名寫入 members；缺欄位原文仍保留。 |
| 借還記錄 | 建立 loans、loan_items；有歸還時間時另建 returns。歷史 tool_id 與 staff_id 可為 NULL。 |
| 貴重工具／速填工具 | 寫入 tools，無可靠庫存時停用、分類為待盤點。 |
| 舊卡號 | 保存在 legacy_raw；不直接啟用 cards，需實卡核對後綁定。 |
| 助教 | 不保存原文與舊密碼；管理員重新建立新版帳號。 |
| 笑話與其他表 | 保存至 legacy_raw；笑話可再載入 settings.successJokes。 |

- legacy_raw 僅在 importLegacy 的交易中建立；import_id 存檔案 SHA-256，邏輯對應 legacy_imports.fingerprint，沒有宣告 FK。
- 不同檔案內容會有不同 SHA-256，即使是同一套舊庫的另一日期快照，也不會被當成相同批次；不可據此推定會跨快照去重。
- 無法對應的歷史借用人會建立停用的 LEGACY-* 學生；無法解析的借出時間以 1970-01-01 排序並保留原文。
- 來源檔唯讀開啟；匯入程式不修改舊庫。


## 10. 外鍵、唯一值與索引

| 子表欄位 | 參照父表 | 每子列父列數 | 每父列子列數 |
| --- | --- | --- | --- |
| cards.member_id | members.id | 1 | 0..N |
| loan_items.tool_id | tools.id | 0..1 | 0..N |
| loan_items.loan_id | loans.id | 1 | 0..N |
| loans.staff_id | staff.id | 0..1 | 0..N |
| loans.member_id | members.id | 1 | 0..N |
| returns.staff_id | staff.id | 0..1 | 0..N |
| returns.item_id | loan_items.id | 1 | 0..N |
| staff_cards.staff_id | staff.id | 1 | 0..N |

| 名稱 | 索引欄位 | 目的 |
| --- | --- | --- |
| idx_loan_member | loans(member_id) | 依學生查借用單。 |
| idx_items_loan | loan_items(loan_id) | 由借用單取得明細。 |
| idx_returns_item | returns(item_id) | 由明細累計歸還數量。 |

- UNIQUE：members.student_no、staff.name、tools.name、loans.request_id，以及 returns(item_id, request_id)。主鍵另有 SQLite 建立的索引；INTEGER PRIMARY KEY 使用 rowid。
- 所有宣告外鍵的 ON UPDATE / ON DELETE 都是 NO ACTION，沒有設定連鎖刪除。一般流程使用停用與保留歷史。
- 一般 rowid 表的 TEXT PRIMARY KEY 在這份 DDL 沒有明寫 NOT NULL；SQLite 仍容許 NULL。程式會要求有效 ID。欄位字典中的「可 NULL*」特別標示此差異。
- 沒有 FK：cards.bound_by、audit.actor、legacy_raw.import_id。UID 格式、JSON 正確性、各旗標值域並非全部由 SQL CHECK 強制。


## 11. 寫入流程與一致性規則

| 操作 | 實際寫入流程 |
| --- | --- |
| 借出 | 最後確認助教 → BEGIN IMMEDIATE → 查 request_id → 驗證學生與庫存 → 寫 loans → 寫 loan_items → 寫 audit → COMMIT。 |
| 歸還 | 最後確認助教 → BEGIN IMMEDIATE → 查歸還批次 → 合併項目數量 → 檢查未還數 → 寫多筆 returns 與 audit → COMMIT。 |
| 新增與綁卡 | 核對資料 → 助教確認 → 建 members／更新 cards → 記 audit。學生建檔與同次綁卡使用巢狀交易／SAVEPOINT。 |

- 未還數量 = loan_items.quantity − 該 item_id 的歸還數量合計。
- 可借庫存 = tools.total − 該 tool_id 的未還件數合計。手動與歷史項目 tool_id=NULL，不扣對應工具庫存。
- 工具總數不得改成小於目前借出件數；停用工具不可新借。停止學生新借不阻止既有歸還。
- 學生入口限制只能歸還目前學生自己的明細；管理入口使用目前登入助教作為審核者。
- 借還資料中的 staff_id／staff_name 與 kiosk audit 的 reviewerId 提供事後追查；短期卡片證明與清單雜湊不另建持久化資料表。

設計取捨：借還明細與多次歸還採關聯式結構；姓名等歷史欄位刻意快照保存；設定採 JSON。cards／staff_cards 保存目前綁定，並非完整歷次綁定版本表。資料表未使用 STRICT，TEXT／INTEGER 是 SQLite 的型別親和性，嚴格輸入型別另由 IPC 驗證。


## 12. 查詢、備份與文件維護

完整可執行查詢位於 query-examples.sql。歸還數量應先依 item_id 彙總再 JOIN，避免多表展開時重複加總。

```sql
WITH returned AS (
  SELECT item_id, SUM(quantity) AS qty
  FROM returns GROUP BY item_id
)
SELECT li.id, li.tool_name,
       li.quantity - COALESCE(r.qty, 0) AS outstanding
FROM loan_items li
LEFT JOIN returned r ON r.item_id = li.id;
```

- 備份透過 node:sqlite 的 backup API 取得一致性資料庫；還原前檢查 integrity_check、foreign_key_check、必要資料表、設定內容與超額歸還。
- WAL 模式下，程式運作時直接只複製 .db 可能漏掉尚在 WAL 的資料；使用程式提供的完整備份。
- schema.sql 僅含結構與 schema_version=1，不包含帳號、設定初始化或任何學生資料；正式初始化仍由 Store 完成。
- 更新程式的資料表後，重跑下列命令，再重新產生與檢查圖檔。此文件不會自動修改正式資料庫。

```text
node --import tsx scripts/export-database-schema.mts
python scripts/generate-database-docs.py
node scripts/render-database-docs.mjs
```

程式依據：src/main/store.ts、transfer.ts、sqlite.ts、kiosk.ts、backup.ts、src/shared/contracts.ts。schema.json 保存各來源檔案 SHA-256 與 SQLite 實測中繼資料。

目前可改善但尚未實作的項目：補強 ID／旗標的資料庫約束、明確的結構升級機制、完整卡片綁定歷史。這些是後續方向，不應視為現有功能。


Mermaid 語法參考：[官方 ER 圖文件](https://mermaid.js.org/syntax/entityRelationshipDiagram.html)。
