# Tool Management Neo

設計系工廠的開源工具借還管理系統。採用 Electron、React、TypeScript 與 SQLite，借還、學生證綁定、查詢與備份均在本機執行。

[![CI](https://github.com/justinlin099/NTUST_ID_ToolManagementNeo/actions/workflows/ci.yml/badge.svg)](https://github.com/justinlin099/NTUST_ID_ToolManagementNeo/actions/workflows/ci.yml)

目前為 **0.1.0 驗證版本**。核心流程與舊資料移轉已有自動測試，隔離 Windows 已驗證借還、備份還原及更新重裝保留資料。重整後介面已通過多尺寸、文字放大與 VM 的 Windows 125%／150% 顯示縮放驗證；工廠讀卡機、實際螢幕與部分舊版規則仍待確認，詳見 [功能對照](documentation/LEGACY-PARITY.md)。

![學生首頁](documentation/images/student-home.png)

## 使用方式

Windows 使用者可使用建置產生的安裝版或免安裝執行檔，不需安裝 Node.js 或 LabVIEW。

1. 開啟程式，建立第一個管理員帳號。
2. 在「學生與卡片」新增或匯入成員名單。
3. 在「工具管理」建立工具與實際庫存。
4. 在「系統設定 → 讀卡機」選擇 Arduino 序列埠，現有韌體預設為 9600 baud。
5. 由助教核對學生身分，將學生證 UID 綁定到學號。
6. 管理員登出後即回到學生入口。日常由學生先刷卡／輸入完整學號、準備借還項目，最後由助教刷卡或輸入帳密確認，才正式登記；不需先登入管理工作台。

完整流程、備份與資料移轉請看 [操作手冊](documentation/QUICKSTART.md)。

資料表、ER 圖、欄位字典、借還交易與索引說明請看 [資料庫設計文件](documentation/DATABASE-DESIGN.md)，並附有 [建表 SQL](documentation/database/schema.sql) 及 [可編輯的 Mermaid ER 圖](documentation/database/ER-Diagram.mmd)。

所有操作、架構、資料庫與驗收資料集中在 [documentation](documentation/README.md)。

## 功能

- 可調整的首頁：新增、編輯、排序與隱藏功能捷徑、網址、本機文件及公告圖塊。
- 工具借用、整筆與部分歸還、數量與庫存檢查、未還清單。
- 學生免登入準備借還，最後由助教確認；管理入口另行登入。
- 學生可查看自己的未還與全部紀錄；全體工具搜尋先由助教刷學生證登入。
- 手動借用未列入庫存的項目，保留借還紀錄。
- 學生資料、CSV 匯入匯出、UID 綁定、停卡與換卡。
- 助教與管理員權限、密碼雜湊、操作紀錄。
- 歷史查詢、借用與歸還 CSV、分類使用概況。
- SQLite 完整備份、還原前備份、資料庫／CSV 一鍵封存、舊版 Tools.db 移轉與原文匯出。
- 響應式排版、可調文字大小，以 1650×1050 為主要驗收尺寸。
- 成功頁笑話預設關閉，管理員可開啟、編輯內容或載入已移轉的舊版笑話。

## 開發與建置

需求：Windows x64、Node.js 24 以上與 npm。請先確認 `node --version`；`.npmrc` 會拒絕不相容版本。

```sh
npm ci
npm run dev
```

```sh
npm run typecheck
npm test
npm run build
npm run test:e2e
npm run package
npm run package:source
npm run verify:package
npm run smoke:package
npm run smoke:short-path
```

`npm run package` 在 `release/` 產生 NSIS 安裝版、免安裝版及 `win-unpacked/`。首次安裝依賴與打包工具需網路；建置後的程式可離線使用。`verify:package` 核對封裝內的程式與目前建置一致，並檢查授權文件、原生模組及意外混入的資料庫檔案。對免安裝版執行隱藏啟動檢查：

`npm run package:source` 另產生 `ToolManagementNeo-0.1.0-source.zip`，包含程式、韌體、測試、操作文件、授權與鎖定依賴清單。打包時逐檔核對內容雜湊，排除本機資料、依賴目錄及舊版執行檔。

```sh
node scripts/smoke-package.mjs "release/ToolManagementNeo-0.1.0-portable.exe"
```

格式化：`npm run format`；檢查格式：`npm run format:check`。第三方聲明由 `scripts/notices.mjs` 依已鎖定的執行依賴產生。

目前為未簽署的驗證版本，尚需完成部分舊版規則對照、工廠實卡及實際螢幕驗收；範圍見 [驗收狀態](documentation/LEGACY-PARITY.md)。

## 隔離測試與示範

一般啟動不建立示範學生，也不提供預設正式管理員密碼。示範／自動測試必須另設資料目錄：

```powershell
New-Item -ItemType Directory -Force .local/demo | Out-Null
$env:NEO_DATA_DIR = (Resolve-Path .local/demo).Path
$env:NEO_DEMO = '1'
npm run dev
```

示範帳號為「示範管理員」，示範密碼 `demo12345`。示範模式會自動登入該隔離資料庫；正式使用時請移除 `NEO_DEMO` 與 `NEO_DATA_DIR` 環境變數。

Playwright 測試另設 `NEO_TEST=1`，使用隱藏視窗及臨時資料，不需真實讀卡機。這些刷卡模擬不代表實卡或拔插測試已完成。

另有[外部模擬讀卡機](documentation/READER-SIMULATOR.md)，可放進離線 VM，透過真實本機串流測試 UID、助教確認與斷線重連；不需要安裝虛擬 COM 驅動。[逐項驗收表](documentation/ACCEPTANCE.md)列出自動測試、VM 實測與現場待測的範圍。

## 專案結構

```text
src/main/       本機服務、SQLite、序列埠、匯入匯出與備份
src/renderer/   React 操作介面與響應式樣式
src/shared/     型別與 IPC 資料驗證
tests/          業務測試與 Electron 操作測試
firmware/       可選的 Arduino NFC 開源韌體
scripts/        建置、聲明產生、移轉驗證與打包檢查
documentation/ 架構、操作、ER 圖及驗收文件
tools/          NFC 讀卡模擬器
```

Arduino 原韌體可直接沿用。另提供的新版韌體已可編譯，配線及協定見 [韌體文件](firmware/README.md)。

## 授權與資料

本專案沿用 [GNU GPLv3](LICENSE)，第三方元件遵循各自授權，見 [第三方聲明](THIRD_PARTY_NOTICES.md)。舊版 LabVIEW 程式不屬於本專案發布內容。

正式資料庫、學生個資、帳號資料及本機測試產物均在 `.gitignore` 中排除。備份含有個資與密碼雜湊，應由工廠自行保管。
