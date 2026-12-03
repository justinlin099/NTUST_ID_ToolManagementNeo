# 專案文件

| 文件                                    | 內容                                                    |
| --------------------------------------- | ------------------------------------------------------- |
| [操作手冊](QUICKSTART.md)               | 安裝後設定、學生借還、助教確認、綁卡、備份與還原。      |
| [技術架構](ARCHITECTURE.md)             | Electron、React、SQLite 與讀卡服務的分工。              |
| [資料庫設計](DATABASE-DESIGN.md)        | 資料表、欄位字典、關聯、索引與借還交易。                |
| [ER 圖與資料庫附件](database/README.md) | PDF、SVG、PNG、Mermaid、建表 SQL、查詢範例及結構 JSON。 |
| [讀卡模擬器](READER-SIMULATOR.md)       | 使用虛構資料驗證刷卡、綁定及助教確認。                  |
| [驗收表](ACCEPTANCE.md)                 | 自動測試、VM 驗證與現場待測項目。                       |
| [舊版功能對照](LEGACY-PARITY.md)        | 已確認的原版行為、新版對應與差異。                      |
| [驗證紀錄](VALIDATION.md)               | 開發環境、測試範圍與操作證據摘要。                      |

## ER 圖

![資料庫 ER 圖](database/ER-Diagram.svg)

資料庫文件描述目前的 0.1.0 實作：13 張基礎表，舊庫移轉時另建立 `legacy_raw`，完整模型共 73 個欄位、8 條宣告外鍵。虛線標示沒有宣告外鍵的邏輯對應。

## 重新產生資料庫文件

在專案根目錄執行：

```sh
npm run docs:database
npm run docs:database:pdf
```

第一步需要 Node.js 24 與 Python 3.12 以上，只建立虛構測試資料庫；第二步需要 Microsoft Edge，會在背景離線輸出 PDF。產物預設寫入 `documentation/database/`。PNG 可使用 Poppler 從單頁 ER PDF 轉出。
