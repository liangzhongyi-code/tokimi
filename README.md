# Tokimi

[GitHub 儲存庫](https://github.com/liangzhongyi-code/tokimi)

使用本機 Codex 紀錄的深色用量儀表板。可依期間與模型查看 Token、快取占比、每日趨勢與明細，並匯出 CSV。

資料讀取與介面在同一個專案中。專案使用固定版本的 **ccusage 20.1.2** 作為統計引擎，不需要全域安裝 ccusage。

## 資料從哪裡來

資料流程：**Codex 寫入本機 JSONL → ccusage 讀取、整理與分類 → 此介面呈現每日統計**。

預設讀取目前使用者目錄中的 `.codex/sessions/` 與 `.codex/archived_sessions/`，支援 `.jsonl` 和 `.jsonl.zst`。可用 `CODEX_HOME` 指定其他根目錄，或以逗號指定多個目錄。標準子目錄都不存在時，ccusage 也支援直接讀取該根目錄中的紀錄。

介面的「資料從哪裡來？」區塊會顯示實際讀取位置、引擎版本與限制。完整說明見[資料來源與計算方式](docs/資料來源與計算方式.md)。

## 直接使用 Windows EXE

Windows 10／11 x64 使用者可下載 [Release](https://github.com/liangzhongyi-code/tokimi/releases/latest) 中的 `Tokimi-v1.4.0-win-x64.exe`，雙擊後即可開啟獨立的深色儀表板視窗。不需要安裝 Node.js、npm 或 ccusage，首次執行也不會連網安裝依賴。EXE 啟動時會連線 GitHub 檢查新版。

EXE 內附固定版本 Node.js 與 ccusage，首次執行會驗證檔案並解壓縮到 `%LOCALAPPDATA%/Tokimi/versions/`。程式會在右下角系統匣顯示圖示。最小化或按右上角關閉按鈕會隱藏視窗，並保留背景服務；雙擊系統匣圖示、選「開啟 Tokimi」或再次執行 EXE，都會還原同一個視窗。只有選「結束 Tokimi」才會關閉視窗、Node 與統計子程序。圖示可能位於 Windows 的隱藏圖示選單中。

預設嘗試使用本機連接埠 18521 至 18530，跳過已占用的連接埠，不會結束其他程式。重複開啟 EXE 會還原既有 Tokimi 視窗，不會另外開啟瀏覽器。EXE 與原始碼的啟動方式分開，來源服務仍預設使用 18521。

v1.4.0 起，介面提供「檢查更新」與「下載並重新啟動」。啟動時會自動檢查新版，只有按下更新按鈕後才下載與套用。下載完成後會核對 SHA-256，由獨立更新器替換目前 EXE 並重新啟動；若新版無法完成啟動，會嘗試回復原版。完整流程與限制見[自動更新](docs/自動更新.md)。

v1.3.0 尚無更新功能，必須先手動下載 v1.4.0 一次。手動升級前，先從系統匣結束舊版 Tokimi，再開啟新版 EXE；之後可使用介面更新。

獨立視窗使用 Microsoft WebView2 Runtime；Windows 11 內建，Windows 10 可能需要另外安裝。若無法建立 WebView2，程式會提供瀏覽器模式；非同步初始化失敗時，也可從系統匣選「用瀏覽器開啟」。本專案不會在背景自行安裝 Runtime。

可用 `Tokimi-v1.4.0-win-x64.exe --background` 直接以系統匣背景模式啟動，等需要時再還原視窗。

需要本機 Codex 紀錄，下載 EXE 不會帶入其他人的紀錄。Windows 執行環境使用系統內建 .NET Framework。此版本尚未做 Authenticode 簽章；附帶的 SHA-256 用於檔案校驗，不能代替簽章。

## 原始碼安裝與啟動

需要 Node.js 22 或更新版本，以及保存在本機的 Codex 使用紀錄。首次安裝依賴需要連線至 npm。

### Windows

1. 下載原始碼 ZIP，解壓縮到固定位置。
2. 雙擊 `install.cmd`。安裝器會依 `package-lock.json` 安裝專案依賴，並建立桌面「Tokimi」捷徑。
3. 雙擊桌面捷徑或 `start.cmd`。
4. 停止背景服務時，雙擊 `stop.cmd`。

移動專案後，請重新執行安裝器以更新捷徑位置。安裝器不會設定開機自動啟動。

### 使用終端機

在專案目錄安裝依賴：

```sh
npm ci
```

啟動服務：

```sh
npm start
```

在瀏覽器開啟 [http://127.0.0.1:18521](http://127.0.0.1:18521)。使用終端機啟動時，按 `Ctrl+C` 停止。

Windows 啟動工具已驗證；macOS／Linux 可使用終端機方式，尚未實機驗證。原生統計執行檔由 ccusage 依作業系統與架構提供。不要在 `npm ci` 加上 `--omit=optional`，因為原生執行檔是 optional dependency。

## 使用方式

- 切換今天、近 7 天、近 30 天或全部紀錄。
- 依模型篩選；點開日期可查看該日模型明細。
- 「含快取」呈現總處理量；「輸入＋輸出」排除快取讀取與建立。
- 「重新讀取」會重新執行本機統計。一般讀取結果快取一分鐘；同時請求共用一次掃描。
- 「每分鐘更新」預設關閉。開啟後，只在頁面可見時定期重新讀取。
- CSV 匯出目前期間與模型篩選後的數字，使用 UTF-8 BOM。匯出的檔案可能包含個人使用量，分享前請自行確認。

推理已包含在模型輸出內，不會再加一次。快取占比是快取讀取占所有輸入的比例，不是訂閱額度節省率。

## 設定

`CODEX_HOME`：覆寫 Codex 紀錄根目錄；未設定時使用目前使用者的 `.codex`。多個目錄以逗號分隔。

`CCUSAGE_GUI_PORT`：覆寫本機連接埠，範圍為 `1024` 至 `65535`。預設為 `18521`。Windows 啟動與停止工具會使用相同環境變數。

`TOKIMI_UPDATE_CHECK=0`：停止 Windows EXE 的啟動自動版本檢查；介面的「檢查更新」仍可手動連線。原始碼模式預設只提供手動版本檢查與 Release 下載連結，不會替換 EXE。

統計時區固定為 `Asia/Taipei`。近 7 天包含今天及前 6 個日曆日。

引擎明確使用專案的 `ccusage.gui.json` 空設定，不自動套用使用者的 ccusage 日期篩選或 `jq` 設定，以免「全部紀錄」被其他設定靜默截斷。

## 隱私與限制

- 服務僅監聽 `127.0.0.1`，不提供區域網路或公開網站存取。
- 統計引擎固定以 `--offline --no-cost --json` 執行；依 ccusage 的離線模式，不抓取線上價格或傳送其使用遙測。
- 版本檢查與更新下載會連線固定的公開 GitHub 儲存庫。GitHub 可看到一般連線資訊，例如來源 IP 與 Tokimi 版本；請求不包含本機用量、對話、紀錄路徑或電腦名稱，也不需要 GitHub token。用量統計仍在本機離線處理。
- 本專案不讀取 `auth.json` 或帳號密鑰，不向瀏覽器提供對話內容；JSONL 本身仍可能包含對話，請勿將它們放進 GitHub。
- 真實路徑與電腦名稱只在目前本機服務的回應中產生，不寫入分享套件。
- 本機紀錄可能不完整，也可能含匯入或同步歷史；不能當成帳號所有裝置的總用量或本機消耗的訂閱額度比例。
- `isFallback` 表示名稱或計價對應含估算；Luna 不必然是手動選用的模型，也不能由此確認後端模型。
- 原始紀錄格式與 ccusage 的內部解析介面可能變動。升級依賴時，需重新驗證原生引擎解析與 JSON 格式。

## 驗證與打包

針對統計、讀取、快取、錯誤回退、CSV 格式及更新流程執行測試：

```sh
npm test
```

只驗證更新下載、版本判斷、校驗與本機 API 保護：

```sh
node --test updater.test.mjs desktop-bridge.test.mjs
```

Windows 更新器的 EXE 替換與回復驗證見[發布說明](docs/發布說明.md)。

建立可分享的原始碼 ZIP：

```sh
npm run package:source
```

建立 Windows EXE（限 Windows x64 建置環境）：

```sh
npm run package:win
```

建置腳本會取得 `desktop/runtime.json` 固定的官方 Node.js 執行檔並核對 SHA-256，使用 Windows 內建 C# 編譯器產生 EXE。建置需要網路；執行 EXE 不需再下載依賴。也可使用 `scripts/build-windows.ps1 -NodeExe <相同雜湊的執行檔路徑>` 重用已下載的執行環境。發布操作見[發布說明](docs/發布說明.md)。

產物位於 `dist/`。打包腳本只收錄明確列出的來源檔，排除依賴、執行日誌、CSV、原始 JSONL 與用量快照。原始碼 ZIP 不內含 Node.js 或原生依賴；使用原始碼的接收者仍需安裝 Node.js，並執行 `npm ci` 或 `install.cmd`。Windows EXE 則已內附 Node.js、ccusage 與 WebView2 SDK，但不內附完整 WebView2 Runtime。

可將 ZIP 解壓縮後的來源檔放進自己的 GitHub 儲存庫，或把 ZIP 作為 Release 附件。這是本機工具，GitHub Pages 無法直接讀取訪客電腦上的 Codex 紀錄。

## 授權與致謝

本專案採 MIT 授權，見 [LICENSE](LICENSE)。統計引擎為 [ccusage](https://github.com/ccusage/ccusage)，採 MIT 授權；原始聲明保留於 [LICENSE.ccusage](LICENSE.ccusage)，另見[第三方聲明](THIRD_PARTY_NOTICES.md)。
