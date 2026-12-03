# Arduino NFC 韌體

現有 `sketch_sep29a` 韌體可以直接使用新版桌面程式，不需要先燒錄。
本資料夾提供另外重寫的開源版本 `NfcReader/NfcReader.ino`；不會覆蓋或自動燒錄使用者的原韌體。

## 配線與建置

預期 Arduino Nano／Uno，MFRC522 經 SPI 連接：SS=D10、RST=D9、蜂鳴器=D4；其餘 SPI 線依板子標示。RC522 電源使用 3.3V。
Arduino IDE 安裝 MFRC522 函式庫後開啟 `.ino`，選擇實際板子及正確 bootloader，再編譯。請保持原配線，確認現場板子後才燒錄。

```powershell
arduino-cli compile --fqbn arduino:avr:nano:cpu=atmega328old firmware/NfcReader
```

## 序列協定

9600 baud、8N1，每行 LF 結尾（桌面程式也接受 CRLF）。

- 開機：`STATUS:Ready`，新版另送 `STATUS:Firmware:Neo/1`。
- 刷卡：完整十六進位 UID（8、14 或 20 字元，保留每個位元組的前導零）。不傳學號或個資。
- `PING`：回報 Ready 與版本。
- `BEEP:OK`：兩聲提示，表示桌面程式已完成寫入。
- `BEEP:ERROR`：三聲低音，表示桌面程式操作失敗。

蜂鳴器採非阻塞計時，等待聲音期間仍可接收序列命令。讀到卡的單聲與業務完成的雙聲分開；借用與綁定仍須由桌面程式中的助教確認。

UID 是辨識索引，不能當作助教登入密碼或高強度身分驗證。
