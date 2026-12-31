# VirtualRoomLauncher 玩家 ZIP 發行指南

**Windows 遠端私有下載**　使用[遠端發行](WindowsRemoteRelease.md)。一般「發行 ZIP」沿用目前設定，請勿將本機開發包提供給外部玩家。

**1.2.0 起**　預設為[私有下載](PrivateDelivery.md)，ZIP 只包含啟動器及公開連線設定。下列舊版離線和公開來源模式僅限未配置 gameDelivery 時使用。

**1.1.0 起**　所有安裝包都需要可連線的帳戶服務。「離線」只指遊戲檔案隨包提供。預設回環網址限開發者在本機測試，交付給其他玩家前須設定已部署的 HTTPS `accountServer`。詳見[平台設定](Platform.md)。

[English](ReleaseZIP.en.md) · [遊戲上架與還原](ReleaseAdmin.zh-Hant.md) · [發行 CLI](Publishing.md)

**已上架遊戲，想直接交給其他玩家**　Windows 雙擊 [Start/Windows/BuildRelease.cmd](../Start/Windows/BuildRelease.cmd)。等到命令視窗顯示成功，再從 `dist/releases/` 取出同名的 `.zip` 與 `.zip.sha256`。工具不會上傳，重複操作會建立不同檔名。

## 1　選擇交付方式

| 使用情境 | 離線安裝包 | 連線安裝包 |
| --- | --- | --- |
| 需要準備 | 本機完整發行目錄 | 玩家可直接讀取的公開 HTTPS 發行目錄 |
| 玩家收到 | 啟動器、原簽署目錄、相容遊戲與啟動器更新所用的清單及資料塊 | 啟動器、發行公鑰與下載站網址 |
| 安裝與更新 | 從解壓後的 `feed/` 安裝。後續版本要重新提供完整 ZIP | 透過網站安裝。之後部署遊戲更新，玩家按「檢查更新」即可取得 |
| 下架效果 | 已交付的副本保留打包當時的內容 | 新的簽署目錄部署並成功重新整理後生效 |

從目前的 Windows 開發環境雙擊工具，會依 `launcher.json` 使用本機 `feed` 和 `development` 頻道。若希望日後增加遊戲時不用再次傳送啟動器，建議在首次交付前準備 HTTPS 站，選連線安裝包。

## 2　先確認遊戲已上架

1. 雙擊 [Start/Windows/LauncherAdmin.cmd](../Start/Windows/LauncherAdmin.cmd)。檢查遊戲狀態、平台、頻道與版本。
2. 如遊戲已下架，確認需要重新供應後，在「已下架」選取該遊戲並按「重新上架」。已封存的遊戲需先還原。新遊戲則依[發行中心指南](ReleaseAdmin.zh-Hant.md)上架。這些寫入操作需要發行私鑰。
3. 每份正式 ZIP 至少需要一款上架且符合本機平台及設定頻道的遊戲。只有啟動器更新、只有已下架遊戲或平台不符時，工具會停止。打包本身無需私鑰，亦不會改變上下架狀態。

## 3　透過後台產生 ZIP

點右上角「發行 ZIP」。確認目標平台、架構、版本、Build、頻道，再按「產生 ZIP」。打包期間請勿移動發行目錄。完成後會顯示完整路徑、容量及 SHA-256。

### 離線安裝包

![確認可安裝的上架遊戲後產生離線 ZIP](figures/ZIP-offline.png)

工具依照已簽署的目錄收錄所有相容的上架版本和啟動器更新，驗證清單與區塊，重複區塊只存一份。下架及封存遊戲的獨用資料塊、舊殘留檔、發行後台與簽署私鑰均不收錄。**原簽署目錄仍包含下架項目及其他平台的描述和版本資訊**。若有不公開的中繼資料，請事先使用獨立的公開發行來源。

### 連線安裝包

![指定公開 HTTPS 目錄](figures/ZIP-online.png)

1. 將 `chunks/` 與 `manifests/` 部署到網站，驗證可讀後最後部署 `catalog.json`。所有檔案均須能直接下載，包含沒有副檔名的區塊。
2. 輸入包含 `catalog.json` 的**上層網址**，例如 `https://cdn.example.org/virtualroom/`。請換成真實站點。不可填檔名、帳密、查詢參數、本機或內網網址。
3. 工具先連線驗證目錄簽章與相容遊戲。為控制打包時的流量，此步驟只下載目錄。交付前請從另一台電腦實測下載、安裝與更新。
4. 視窗輸入的網址只作用於本次 ZIP。若要變更雙擊工具的預設來源，修改專案 `launcher.json` 的 `source`，同時確認 `channel`。使用 HTTPS 設定後，後台預設只提供連線打包。管理本機發行資料時使用 `node tools/admin.cjs --out "./feed"`，先確認本機目錄為最新版本。

## 4　交給玩家

- 將 ZIP 及校驗檔提供給相符平台與架構的玩家。請保留原有檔名。Windows 可用 `Get-FileHash -Algorithm SHA256 -LiteralPath ".\實際檔名.zip"` 對照校驗值。雜湊可檢查傳輸完整性，仍須透過可信來源交付。
- **完整解壓縮**到一般資料夾，開啟其中的 `VirtualRoomLauncher` 目錄。Windows 執行 `VirtualRoomLauncher.exe`，macOS 開啟 `VirtualRoomLauncher.app`，Linux 執行 `./VirtualRoomLauncher`。請勿在 ZIP 內直接執行或只取出 EXE。離線包須保留旁邊的 `feed/`。
- 透過系統瀏覽器登入，先領取遊戲或由後台開通，在個人庫按 **Install** 直接安裝相容最新版。可以從 **Settings → Language** 切換正體中文。遊戲仍需其原生執行庫、硬體與必要的登入或遊戲服務。
- 玩家無需 Node.js 或 UE 編輯器。啟動器使用個人資料目錄管理遊戲庫。收到新版離線包時關閉舊啟動器、完整解壓到另一個空資料夾再啟動，保留同一頻道與公鑰，避免沿用舊的發行檔案。

![從隔離 ZIP 啟動後安裝測試遊戲並完成更新](figures/ZIP-installed.png)

## 5　發行機與自動化

發行機使用 Node.js 22.12 以上。工具優先使用 `node_modules/electron/dist` 下與專案匹配的 Electron。Windows 和 Linux 可沿用本機 `dist/<平台>-<架構>` 執行環境，會重新加入目前的玩家端程式。全新原始碼環境需先執行 `npm ci` 和 `node node_modules/electron/install.js`。在每個目標系統與架構分別建置，確認遊戲封裝相符。macOS 本機打包採臨時簽署，公開發行前需完成正式簽章與公證。工具不會替 Windows 程式增加發行者數位簽章。

```sh
npm run release
node tools/release.cjs --source "./feed"
node tools/release.cjs --source "https://cdn.example.org/virtualroom/"
```

以上命令擇一。若僅需驗證啟動器能開啟，且已有有效簽署的空目錄，可用 `node tools/release.cjs --allow-empty`。當沒有可安裝遊戲時檔名會帶 `Preview`，請勿當作含遊戲的正式版發送。

**檢查失敗時**　若目錄在打包期間被替換，或清單、下載區塊損壞，先核對來源與最新目錄，恢復正確檔案後再重新產生。請勿以手動壓縮 `dist/win32-x64` 代替，開發版的原始相對路徑依賴外部發行目錄。既有 macOS 與 Linux 預覽 ZIP 也不等於此工具產出的完整安裝包。
