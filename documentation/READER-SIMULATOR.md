# 模擬讀卡機

模擬器用 Arduino 相同的逐行協定，經本機 TCP 串流接到新版 `Reader`。資料經過正常的 UID 解析、去重、學生辨識、短效卡片憑證、助教確認與資料庫交易；不呼叫 `test.scan`，也不直接寫入借還紀錄。

只監聽 `127.0.0.1`，不需要網卡、COM 虛擬驅動、管理員安裝或常駐服務。只測試新版；舊版 LabVIEW 仍使用其原有輸入方式。TCP 不模擬 CH340 驅動、USB 電氣訊號、實際感應或 Windows COM 埠占用。

## 在 Windows／VM 啟動

1. 解壓模擬器到獨立資料夾，或使用原始碼的 `tools/nfc-reader-simulator`。
2. 用 PowerShell 執行 `Start-Simulator.ps1`。可用 `-RuntimePath` 指定 Node.js 24 或已安裝的 `Tool Management Neo.exe`；未指定時先找 Node，再找桌面正式捷徑。使用 Electron 內附執行環境時不需要另外安裝 Node。
3. 開啟輸出目錄 `output/connection.json` 的 `controlUrl`，會看到刷卡控制頁。網址包含當次控制憑證，只供本機使用，不應分享。
4. 關閉新版後，以下列方式在**另一份測試資料目錄**啟動新版；不要指定正式資料。

```powershell
$env:NEO_DATA_DIR = 'C:\Lab\ReaderSimulation\data'
$env:NEO_READER_SIMULATOR_PORT = '43291'
Remove-Item Env:\ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
Start-Process -FilePath '新版程式的完整路徑\Tool Management Neo.exe'
```

空資料目錄會要求首次設定管理員；可用虛構資料建立學生、工具與助教卡。已有測試副本也可使用。啟動時若未指定獨立資料目錄，程式拒絕啟動。學生頁尾標示模擬模式，設定頁連接埠顯示「模擬」。

開發環境可執行 `node --import tsx scripts/prepare-reader-simulator.mts <新測試目錄>` 建立兩位虛構學生、兩種工具、助教卡與停用卡。管理員為「模擬管理員」，密碼 `simulator-only-2026`；這些帳號只存在產生的測試副本，不會自動加入正式資料。腳本拒絕覆寫已有資料庫。

預設串流埠為 43291，控制頁為 43290。控制頁可送出任意 8、14 或 20 位十六進位 UID，保留前導零；範例卡號不會自動建立帳號或權限，須先由管理員綁定。

| 卡片用途   | 範例 UID   |
| ---------- | ---------- |
| 已綁學生卡 | `0001ABCD` |
| 助教卡     | `A0B0C0D0` |
| 未綁學生卡 | `00000001` |

## 操作與驗收

- **一般刷卡**：辨識已綁學生，選工具後才刷助教卡並確認；助教確認不建立管理工作階段。
- **分段傳送**：同一 UID 分兩次送達，完整換行後才產生事件。
- **連續重複兩次**：短時間內同卡只處理一次。
- **錯誤／過長資料**：不產生有效刷卡事件，後續正常 UID 可恢復。
- **模擬拔除／重新接上**：中斷串流，再由新版正常重試連接。它不是 USB 拔插測試。
- **未知卡**：輸入既有學號後，核對並由助教確認綁定；另可測試查無學號後新增學生。
- **蜂鳴回覆**：操作完成後，控制頁記錄 `BEEP:OK`；錯誤回覆可在底層整合測試檢查。頁面需按重新整理更新紀錄。

控制指令必須以帶當次憑證的本機 POST 送出，跨來源請求遭拒。最多保留最近 200 筆畫面紀錄；完整串流紀錄保存於 `output/events.jsonl`。只使用虛構卡號及資料。

結束時關閉新版、停止啟動器輸出的 Simulator PID，並移除目前 PowerShell 的 `NEO_READER_SIMULATOR_PORT` 與 `NEO_DATA_DIR` 再正常啟動。模擬器不新增 Windows 服務、開機排程或防火牆規則。

## 開發驗證

```powershell
node --import tsx --test tests/reader-simulator.test.ts tests/reader.test.ts
npx playwright test tests/e2e/reader-simulator.spec.ts
```

底層測試真的建立本機 socket，覆蓋分段、前導零、去重、錯誤、蜂鳴、斷線重連及停止後不再重連；Electron 測試使用隔離虛構資料庫，透過外部模擬器完成學生辨識、助教刷卡借還與未知卡綁定。實體卡片、USB 驅動、拔插、休眠與 COM 競用仍需現場驗收。
