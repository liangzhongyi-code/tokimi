# 第三方聲明

本專案使用 **ccusage 20.1.2** 作為統計引擎，套件與原生執行檔由 npm 的 ccusage 及其平台依賴提供。

- 專案：[ccusage/ccusage](https://github.com/ccusage/ccusage)
- 授權：MIT。
- 原始著作權聲明：`Copyright (c) 2025 ryoppippi`。
- 完整原始授權文字：[LICENSE.ccusage](LICENSE.ccusage)。

本專案透過 JSON 輸出整合 ccusage，沒有重寫其 Token 重建與去重引擎。原始碼 ZIP 不內含第三方執行檔；`npm ci` 會依鎖定檔下載適用平台的套件。若另行製作含依賴的發行包，請一併保留依賴套件的授權與聲明。

## Windows EXE 內附執行環境

Windows EXE 內附 Node.js 26.14.0（LTS），來源為 Node.js 官方 Windows x64 發行，建置前會核對固定的官方 SHA-256。完整 Node.js 與其第三方授權文字保留於 [licenses/LICENSE.node](licenses/LICENSE.node)，包括該執行環境的原始聲明。

EXE 也內附 ccusage 與平台原生套件，保留 ccusage 的原始 MIT 授權。執行後，系統匣的「查看授權」會開啟解壓縮目錄中的完整聲明。Node.js 與 ccusage 的名稱不代表本專案獲其官方背書；Tokimi 是獨立的本機工具。

## Microsoft WebView2 SDK

Windows 獨立視窗使用 `Microsoft.Web.WebView2 1.0.4314.35` 的 Core／WinForms managed DLL 與 x64 loader。SDK 由 [Microsoft 官方 NuGet 套件](https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.4314.35)取得，套件下載內容以 `desktop/webview2.json` 固定 SHA-512，建置時重新校驗。

原始授權及聲明分別保留於 [licenses/LICENSE.webview2](licenses/LICENSE.webview2) 與 [licenses/NOTICE.webview2](licenses/NOTICE.webview2)。完整 Evergreen Runtime 不隨 EXE 分發，使用裝置已安裝的版本。
