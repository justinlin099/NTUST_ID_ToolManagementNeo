# 資料庫設計文件

對應 Tool Management Neo 0.1.0、Schema 1，整理日期為 2026-11-29。

| 檔案                                           | 用途                                                          |
| ---------------------------------------------- | ------------------------------------------------------------- |
| [Database-Design.pdf](Database-Design.pdf)     | 12 章設計說明，包含欄位字典、關聯、索引、借還流程與移轉規則。 |
| [Database-Design.html](Database-Design.html)   | 同內容的離線網頁；圖已內嵌。                                  |
| [ER-Diagram.pdf](ER-Diagram.pdf)               | A3 橫式 ER 圖，可列印或放大閱讀。                             |
| [ER-Diagram.svg](ER-Diagram.svg)               | 向量圖，適合放入報告。                                        |
| [ER-Diagram.png](ER-Diagram.png)               | 點陣圖，適合貼入簡報或文件。                                  |
| [ER-Diagram.mmd](ER-Diagram.mmd)               | 可編輯的 Mermaid 原始碼；只標示宣告外鍵。                     |
| [schema.sql](schema.sql)                       | 從實際程式匯出的建表與索引 DDL，含條件建立的 legacy_raw。     |
| [schema.json](schema.json)                     | SQLite PRAGMA 的欄位、外鍵、索引中繼資料及來源雜湊。          |
| [query-examples.sql](query-examples.sql)       | 未還項目、可借庫存、卡片對應與資料完整性查詢。                |
| [../DATABASE-DESIGN.md](../DATABASE-DESIGN.md) | 適合在程式碼儲存庫中閱讀的完整文字版。                        |

結構匯出只建立虛構的測試資料庫，不開啟正式資料庫。schema.sql 不包含學生、密碼雜湊、預設設定或助教帳號；正式程式初始化仍由 Store 執行。

重新產生文件時，先在專案根目錄執行 `node --import tsx scripts/export-database-schema.mts`，接著執行 `python scripts/generate-database-docs.py` 與 `node scripts/render-database-docs.mjs`。前兩步產生 SQL、結構資料、SVG、Mermaid、Markdown 與 HTML；最後一步使用 Playwright 和 Microsoft Edge 離線輸出 PDF。PNG 可使用 Poppler 將 ER-Diagram.pdf 轉出。
