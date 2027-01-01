# VirtualRoomLauncher

**P1 管理工具 / Operator desktop**　[VirtualRoomAdmin](../VirtualRoomAdmin/README.md) 整合現有發行中心與玩家維運工具，玩家端不需安裝。操作員請先核對[發行鏡像與政策目錄](../VirtualRoomAdmin/Docs/Operations.md)。

**模組與入口 / Components**　[玩家端、發行工具與共用契約](publishing/README.md) · [發行中心操作](docs/DeliveryAdmin.md)。玩家使用 `Start-Launcher`，管理人員使用 VirtualRoomAdmin 的 `Start-Admin`。

**Windows 共用 Docker 私測服**　使用已配對的 Services 與 Windows 版 Electron 時，執行 `Start\Windows\Start-Launcher.cmd --shared`。首次配對請依[共用開發服指南](../VirtualRoomServices/Docs/Shared-Docker.md)安裝服務。玩家端只取本機 Git HEAD 的程式碼。更新 Git 後會另建對應版本的程式目錄並沿用玩家 Profile。一般雙擊啟動器仍使用原有開發設定。

**Windows 遠端發行 / Windows remote release**　使用「發行中心 → 遠端發行」或 [P0 操作指南](docs/WindowsRemoteRelease.md) 核對私有下載、逐款 SSO、遊戲入口與發行者簽章。保留根目錄 `launcher.json` 的開發設定。The offline check never publishes or signs a release.

## 本機開發 / Local development

**切換到 Windows**　Launcher 開發分支為 `dev`，詳見[各倉庫配對和驗收命令](../VirtualRoomServices/Docs/Windows-Development.md)。首次檢出可先執行 `node --test test/platform-integration.cjs`。桌面登入並同步遊戲庫還需要服務端配好 development 政策和已簽署目錄，Git 不會攜帶私有發行內容。

**Mac 連接 Windows Docker 測試服**　已配置 [SSH 測試連線](../VirtualRoomServices/Docs/Mac-Docker-QA.md) 的工作區，雙擊 [Start-Launcher.command](Start/macOS/Start-Launcher.command) 直接連到測試服。使用隔離登入視窗和專屬遊戲庫。Windows x64 發行版不會出現在 Mac 的可安裝清單。保留資料與登入資訊各自獨立。若要使用下表本機開發服務，請在 Launcher 根目錄執行 `./Start/macOS/Start-Launcher.command --local`。封裝版本不讀取此設定。

日常測試與遊戲共用 VirtualRoomServices 的 `http://127.0.0.1:8765`。專案首次啟動前，請依[開發及封裝](#開發及封裝)安裝鎖定的 Electron。服務與啟動器各有自己的 `Start` 目錄。

| 平台 | 先在 VirtualRoomServices 啟動 | 在 VirtualRoomLauncher 開啟 | 在 VirtualRoomServices 停止 |
| --- | --- | --- | --- |
| Windows | `Start/Windows/Start-Services.cmd` | [Start-Launcher.cmd](Start/Windows/Start-Launcher.cmd) | `Start/Windows/Stop-Services.cmd` |
| macOS | `Start/macOS/Start-Services.command` | [Start-Launcher.command](Start/macOS/Start-Launcher.command) | `Start/macOS/Stop-Services.command` |
| Linux | `Start/Linux/Start-Services.sh` | [Start-Launcher.sh](Start/Linux/Start-Launcher.sh) | `Start/Linux/Stop-Services.sh` |

1. 先開服務並保留終端機，再用表內的啟動器捷徑或從啟動器根目錄執行 `npm start`。捷徑沿用 `launcher.json`、現有登入設定和遊戲庫，不強制更改服務位址。
2. 透過系統瀏覽器登入或建立本機帳戶。在「免費遊戲」領取符合平台和頻道的遊戲，或由帳戶後台授權。安裝仍需要已核准的簽署版本。
3. 結束時退出遊戲與啟動器，再停止服務。重新啟動會保留帳戶、遊戲授權與存檔。若要清除本機所有遊戲的測試資料，請依 VirtualRoomServices 的 `Clear-TestData` 說明操作。

For source builds, start VirtualRoomServices first, then use the corresponding launcher shortcut above or run `npm start`. The default service uses port 8765 and preserves your accounts and progress when stopped. These shortcuts leave packaged builds and remote release settings unchanged.

跨專案測試請執行 `node --test test/platform-integration.cjs`。若系統 Python 版本較舊，可將環境變數 `VRL_PYTHON` 設成可用的 Python 3.11 以上版本完整路徑。測試根據目前作業系統和架構建立小型臨時發行檔，用獨立子程序驗證單次碼，不啟動 UE。

### 管理與發行

從相鄰的 VirtualRoomAdmin 啟動管理桌面。macOS 雙擊 [Start-Admin.command](../VirtualRoomAdmin/Start/macOS/Start-Admin.command)，Windows 雙擊 [Start-Admin.cmd](../VirtualRoomAdmin/Start/Windows/Start-Admin.cmd)，Linux 執行 [Start-Admin.sh](../VirtualRoomAdmin/Start/Linux/Start-Admin.sh)。開啟後先核對管理目標和發行目錄。

從 Git 取得的工作區沒有私人發行目錄，遊戲清單會是空的。查看狀態不需要私鑰。正式發行前請依 [發行手冊](docs/Publishing.md) 準備配對的目錄和簽署環境，請勿用臨時試玩副本發布遊戲。

## 1.3.0 · 單點登入 / Game single sign-on

新版可從啟動器登入後直接選角。請先閱讀 [P2 接入與測試](docs/SingleSignOn.md)，配對新遊戲、專用伺服器、帳戶服務和發行政策。舊版開發客戶端沿用遊戲內登入。

Pair a fresh game build, dedicated server, account service and SSO release policy. See [the integration guide](docs/SingleSignOn.md).

## 1.2.0 · 私有下載 / Private delivery

預設使用帳戶授權及核准版本。先讀 [P1 安裝與發行](docs/PrivateDelivery.md) 及 [發行中心](docs/DeliveryAdmin.md)。同層 VirtualRoomServices 的 Delivery.md 說明本機設定及選用 R2。下方 1.1.0 的舊 ZIP 和直接讀取遊戲來源流程僅適用未配置 gameDelivery 的舊模式。

Start the paired P1 service first. The private launcher ZIP contains no game files. See [Private delivery](docs/PrivateDelivery.md) before packaging.

## 1.1.0 · 平台帳戶 / Platform accounts

1. 先啟動同層 VirtualRoomServices 的 `Start/Windows/Start-Services.cmd`，保持服務視窗開啟。預設帳戶服務為 `http://127.0.0.1:8765`，發行檔案仍由 `feed/` 提供。新建工作區請讀下方設定。
2. 開啟新版啟動器，在系統瀏覽器註冊或登入。若目前沒有遊戲，可先免費領取 MyVirtualRoom（Windows x64 開發版），或由本機後台授予資格。
3. 在 VirtualRoomAdmin 啟動 `Start/Windows/Start-Admin.cmd`，連接本機庫後選帳戶 → **遊戲庫授權**，可預覽、限時授予、撤銷或恢復。版本上架由同一桌面的發行中心負責。

Start VirtualRoomServices first. Sign in or register in the system browser, then claim a free game or ask an operator to grant access. The launcher verifies your library with the service and available builds with the publisher key. See [Platform setup and limits / 設定與限制](docs/Platform.md). The 1.0 PDF guides and older downloads predate platform sign-in.

![平台登入 / Platform sign-in](docs/figures/Platform-login.png)

MyVirtualRoom 的獨立版桌面啟動器。支援搜尋多款遊戲、依平台與渠道取得版本、安裝、暫停、續傳、修復、更新、啟動及確認後卸載。啟動器與遊戲可分別設定自動更新。預設英文，在 **Settings → Language** 可切換正體中文。

VirtualRoomLauncher is a desktop launcher for Windows, macOS and Linux. Players can install, update, repair and launch games. Publishers manage a signed catalog and build offline or online ZIPs from a separate local dashboard.

## 從 Git 開始 / Getting started

**開發者**　使用 Node.js 22.12 以上，在專案根目錄執行 `npm test` 即可測試。啟動桌面介面請見[開發及封裝](#開發及封裝)。Git 不含遊戲、簽署私鑰或預先建置的程式。要列出遊戲，請還原與 `publisher.pem` 相符的已簽署 `feed/`，或將 `launcher.json` 的 `source` 設為對應的 HTTPS 目錄。

**Developers**　Run `npm test` with Node.js 22.12 or later. To run the desktop app, run `npm ci`, `node node_modules/electron/install.js` and `npm start`. This repository excludes games, signing keys and prebuilt apps. Restore the signed `feed/` for the included public key or set `source` in `launcher.json` to its HTTPS directory.

**玩家 / Players**　請向發行者取得適用平台的玩家 ZIP，完整解壓後啟動。Get a [player ZIP](docs/ReleaseZIP.en.md) for your platform from the publisher and extract it in full. GitHub’s **Download ZIP** contains source code only.

## 文件 / Documentation

**一鍵產生玩家 ZIP**　Windows 雙擊 [BuildRelease.cmd](Start/Windows/BuildRelease.cmd)，或在「發行中心 → 發行 ZIP」選擇離線或連線安裝包。其他平台可執行 `npm run release`。輸出位於 `dist/releases/`。玩家須完整解壓縮。詳見[交付圖解](docs/ReleaseZIP.zh-Hant.md)與 [English release guide](docs/ReleaseZIP.en.md)。

**進階發行功能**　需要新增遊戲、簽署新版本、下架、遷移存檔、還原及重新上架時，在 VirtualRoomLauncher 根目錄以 Node.js 22.12 以上執行 `npm run admin` 或 `node tools/admin.cjs`。網頁發行中心只在本機運行，完成後按 Ctrl+C 關閉。詳見[繁中操作圖解](docs/ReleaseAdmin.zh-Hant.md)或 [English publishing guide](docs/ReleaseAdmin.en.md)。

**封存已下架遊戲**　在「已下架」選取遊戲，按「遷移存檔」，指定與 `feed` 分開的上層目錄，輸入完整遊戲 ID 確認。妥善保管專屬子資料夾及最新簽署目錄。還原時從「已封存」選擇直接含 `archive.json` 的資料夾，還原後再決定是否重新上架。玩家個人存檔不會搬移。

| 文件 / Document | 正體中文 | English |
| --- | --- | --- |
| 玩家使用手冊 / User guide | [PDF](output/pdf/VirtualRoomLauncher-Guide-zh-Hant.pdf) · [Markdown](docs/Guide.zh-Hant.md) | [PDF](output/pdf/VirtualRoomLauncher-Guide-en.pdf) · [Markdown](docs/Guide.en.md) |
| 系統設計 / System design | [PDF](output/pdf/VirtualRoomLauncher-Design-zh-Hant.pdf) · [Markdown](docs/Design.zh-Hant.md) | [PDF](output/pdf/VirtualRoomLauncher-Design-en.pdf) · [Markdown](docs/Design.en.md) |

文件對應 1.0.0 開發版。操作圖使用模擬狀態示範按鈕與更新流程。

For version 1.0.0, the Windows development feed supports listed games. Archived titles require restoration and explicit relisting. The macOS and Linux launcher previews include a catalog snapshot only. The guides show the 1.0.0 interface with example states.

![遊戲庫首頁](docs/Home.png)

## 使用本機預建版本

- **Windows x64**　執行 `dist/win32-x64/VirtualRoomLauncher.exe`。遊戲供應以簽署目錄的上架狀態為準，保留根目錄的 `feed/` 和 `dist/` 相對位置。無需先安裝 Node.js 或 UE 編輯器。保留約 2 GB 安裝與更新暫存空間，仍需滿足 UE 遊戲硬體與執行庫要求。
- **macOS**　依處理器選用 `dist/VirtualRoomLauncher-darwin-arm64.zip` 或 `dist/VirtualRoomLauncher-darwin-x64.zip`。解壓保留 Framework 連結。此為未經 Developer ID 簽署與公證的預覽包，正式部署前需在 Mac 簽署、公證及實機驗收。
- **Linux x64**　解壓 `dist/VirtualRoomLauncher-linux-x64.zip`，保留 Unix 權限，在有桌面與 Electron 執行庫的環境以一般使用者執行 `./VirtualRoomLauncher`。依作業系統正常配置 Chromium 沙箱。

這次只提供 Windows 原生遊戲。Mac 與 Linux 啟動器預覽包內附已簽章的遊戲目錄快照，會正確列為平台尚未提供。後續要交付可下載的原生版本，請依 [發行手冊](docs/Publishing.md) 發佈對應平台，設定 HTTPS 來源後重新封裝。專案沒有連接公共下載站或商店。獨立遊戲沿用遊戲內登入，不改寫 Steam 或 Epic 的安裝目錄。

## 玩家操作

1. 先登入並取得商品授權。按 **Install** 直接安裝目前頻道最新的相容版本。已持有舊版時可重用通過驗證的資料塊。
2. 若希望試手動更新，先在設定關閉 **Automatically update games**。按遊玩時再次查詢最新版本，有已知待更新版本就會先完成更新。帳戶服務離線時可管理本機安裝，恢復連線並驗權後方可下載與啟動。
3. 傳輸期間可以暫停及繼續。中斷或取消後，重新開始同版本操作會重驗暫存區並重用完成的塊。遊戲執行中鎖定管理操作。
4. 開啟主按鈕旁的 **⋯**，可修復或選擇卸載。卸載會要求再次確認。只移除受管理的遊戲檔案，保留玩家資料。設定頁顯示各平台實際遊戲庫位置。遊戲會獲得獨立的 `userdata` 目錄，帳戶資料由遊戲本身管理。
5. 開啟時、每 30 分鐘或按檢查更新時會重新讀取目錄。啟動器自動更新預設開啟，關閉後可在設定中手動套用。有人正在遊玩時會延後自動更新啟動器。

![手動更新](docs/Update.png)

## 開發及封裝

使用 Node.js 22.12 以上及 npm，已在 Node.js 24 的 Windows 環境驗證。先執行以下指令。

```sh
npm ci
node node_modules/electron/install.js
npm test
npm start
```

- `npm run bundle` 產生當前平台的桌面程式。先保留舊版並移開同名輸出，工具不覆寫既有版本。macOS 原生建置提供 ad hoc 簽署，公開發行仍需正式簽署。
- `npm run payload` 只產生可自動更新的 `dist/payload/`。由發行 CLI 產生新版簽章目錄。詳見 [遊戲及啟動器發行手冊](docs/Publishing.md)。
- 跨平台預覽打包可先執行 `node tools/bundle.cjs --shell`，再以 Python 3.11+ 執行 `python tools/portable.py <官方 Electron ZIP 路徑> ...`。工具按已安裝套件的官方雜湊表核對版本和平台，保留 macOS 連結與 Linux 可執行權限。
- `feed/`、`node_modules/`、`dist/` 不進 Git。新環境請接上同公鑰的 HTTPS 站點或還原發行目錄。開發版的發行私鑰與公開檔案分開，請另作受保護備份。正式環境使用獨立金鑰。
- 當前發行配置為 `launcher.json` 與 `publisher.pem`。本地 `feed/` 包含簽章遊戲清單、版本清單及可重用的 4 MiB 內容塊。固定大小分塊重用適合部分更新，封裝大幅改動時下載量可能接近全量。

## 實作與驗收

| 模組 | 責任 |
| --- | --- |
| `bootstrap.cjs`、`runtime.cjs` | 單實例、信任公鑰、簽章與應用完整性、試啟動和回復。 |
| `app/main.cjs`、`app/preload.cjs` | 隔離的 Electron 視窗、資源協定與有限的 IPC 介面。 |
| `app/library.cjs` | 遊戲清單、已安裝版本、更新排程、程序監控和玩家偏好。 |
| `app/feed.cjs`、`app/installer.cjs` | HTTPS 或本機來源、分塊下載與校驗、磁碟預檢、版本目錄與卸載。 |
| `ui/`、`tools/`、`test/` | 雙語介面、靜態發行與打包工具、Node 自動化測試。 |

啟動器以更新包替換 `app/` 和 `ui/`，包括應用主程序、遊戲管理、下載引擎和介面。首次啟動新版時，介面成功讀取狀態並完成繪製才提交新版本。新版崩潰或未就緒會在下次啟動回復原版本，停止自動重試同一失敗版本。底層 Electron、信任載入器、來源及公鑰需整包更新。

2026-12-15 在 Windows 通過 21 項 Node 測試，包含三平台資料選擇、錯誤校驗、中斷續傳、磁碟不足、卸載保留資料、更新及回復。以 Electron 實測兩版遊戲切換，UE 無畫面驗證載入小屋。另用獨立測試源實測啟動器 `1.0.0 → 1.0.1` 及重新啟動。實際交付版本為 1.0.0。Mac 與 Linux 已驗證封裝結構，尚待原生實機驗收。

2026-12-18 補充跨遊戲共用區塊、指定目錄封存、跨路徑還原、損毀存檔及中斷測試。瀏覽器驗收使用隔離的測試目錄與模擬系統選擇器。執行 `node --test test/*.test.cjs` 可重新驗證。
