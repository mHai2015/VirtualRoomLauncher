# 發行遊戲與啟動器更新

原有 `tools/*.cjs` 保留 CLI 參數。供其他管理工具使用的 API 已集中於 [publishing](../publishing/README.md)。

**交付給玩家**　預設私有下載模式透過[遠端發行](WindowsRemoteRelease.md)核對 Windows 遊戲入口及服務映射，建立隔離的測試或正式 ZIP。一般 [Start/Windows/BuildRelease.cmd](../Start/Windows/BuildRelease.cmd) 和 `npm run release` 沿用根目錄設定，預設只供本機測試。舊版 `--source` 僅在未配置 `gameDelivery` 時適用。詳見[繁中交付指南](ReleaseZIP.zh-Hant.md)或 [English guide](ReleaseZIP.en.md)。

日常管理使用 [VirtualRoomAdmin](../../VirtualRoomAdmin/README.md) 的 `Start-Admin`。要開啟網頁發行中心，請在 VirtualRoomLauncher 根目錄執行 `npm run admin`，參考[發行中心圖解](ReleaseAdmin.zh-Hant.md)或 [English guide](ReleaseAdmin.en.md)。現有 MyVirtualRoom 環境請沿用既有公私鑰與完整 `feed`，略過建立金鑰的步驟。下方為 CLI 操作。

在 VirtualRoomLauncher 專案根目錄執行，使用 Node.js 22.12 以上。CLI 只產生本機靜態檔案，不會自動上傳。範例假設開發用遊戲封裝與啟動器專案在相鄰目錄，使用全新的發行目錄及金鑰。若已有發行金鑰，沿用現有私鑰並略過第一步。

## 1. 首次設定發行者

版本庫已附 MyVirtualRoom 的 `publisher.pem`。沿用此發行身分時請跳過本節。若要建立獨立的發行身分，先在專案外產生新金鑰，再於獨立的發行工作副本中以新公鑰取代根目錄的 `publisher.pem`，並使用全新的發行目錄。不要將私鑰複製到專案或提交到 Git。

```sh
node tools/publish.cjs keygen --private ../release-keys/signing.pem --public ../release-keys/publisher.pem
```

`publisher.pem` 是隨啟動器封裝的 Ed25519 公鑰。只讓發行環境持有私鑰，將它保存在原始碼、遊戲封裝與更新目錄以外。工具拒絕覆寫現有檔案。客戶端只接受對應私鑰的簽署，若換了公鑰，需要重新分發信任新公鑰的啟動器。

確認根目錄的 `launcher.json`。以下使用本機來源及開發頻道。`version` 和 `build` 描述隨程式提供的啟動器。

```json
{
  "source": "feed",
  "channel": "development",
  "version": "1.0.0",
  "build": 1
}
```

正式環境可將 `source` 改為 HTTPS 靜態目錄，例 `https://cdn.example.org/virtualroom/`，並將兩端頻道都設為 `stable`。本機來源可用絕對目錄或相對於啟動器的路徑。

## 2. 加入遊戲

選擇已完成封裝的客戶端根目錄。UE 範例使用 `Scripts/Build-Multiplayer.ps1` 產生的 `Game/Windows`，其中包含 `Engine`、`MyVirtualRoom` 及開發版的 `LocalAccounts`。外層的 UE 建置清單供建置追溯，工具會另外產生下載用的分塊清單。

```sh
node tools/publish.cjs publish --key ../release-keys/signing.pem --out feed --id myvirtualroom --title MyVirtualRoom --description "Investigate a mysterious cottage with friends." --platform windows --channel development --source "../MyVirtualRoom/Saved/M0Builds/development/main-no-board-20261207/Game/Windows" --entry MyVirtualRoom/Binaries/Win64/MyVirtualRoom.exe --version 1.0.0 --build 1 --base
```

上述版本號用於示範，發行時請改成實際版本。更換 `--id` 可在同一目錄加入其他遊戲。發行同一遊戲的其他平台或更新時，省略 `--title`、`--description` 即沿用原資料。指定新標題或說明會更新該遊戲所有平台共用的資訊。

| 參數 | 約定 |
| --- | --- |
| `--source` | 已發行檔案的根目錄。與 `--out` 必須彼此分離。 |
| `--entry` | 相對根目錄的啟動檔路徑。不要附加引數或使用系統殼層命令。 |
| `--platform` | `windows`、`macos`、`linux`。不同 CPU 架構可分設頻道，保持客戶端與發行端一致。 |
| `--id`、`--channel` | 以小寫英文字母或數字開頭，後續可使用小寫英文字母、數字、底線及短橫，最長 64 字元。頻道預設 `stable`。遊戲不可使用保留的 `launcher` ID。 |
| `--build` | 正整數。必須高於同一遊戲、平台及頻道的所有既有版本。 |
| `--version` | 顯示用版本，例 `1.2.0-beta.1`。比較新舊時使用 build。 |
| `--base` | 為目前平台及頻道指定初次安裝的基礎版。重新指定會取消舊的標記，既有版本仍保留。若未指定基礎版，初次安裝使用最新版本。 |

平台封裝範例（請替換實際目錄及執行檔）：

| 平台 | `--source` | `--entry` |
| --- | --- | --- |
| Windows | `./releases/Windows` | `MyVirtualRoom/Binaries/Win64/MyVirtualRoom.exe` |
| macOS | `./releases/Mac` | `MyVirtualRoom.app/Contents/MacOS/MyVirtualRoom` |
| Linux | `./releases/Linux` | `MyVirtualRoom/Binaries/Linux/MyVirtualRoom` |

在目標平台準備並驗證原生版本。工具保留來源檔的 Unix 可執行標誌，也會標記入口檔可執行。這一版僅支援一般目錄及檔案，會拒絕符號連結與 junction。含連結的 macOS Framework 需要在原生打包階段準備受支援的封裝佈局，再完成簽署、公證與安裝驗證。不能在簽署後直接修改應用程式內容。

## 3. 發行遊戲更新

使用相同的遊戲、平台與頻道，指定新的完整封裝和較高的 build。下方的 `./releases/Windows` 代表已完成測試的新版目錄。

```sh
node tools/publish.cjs publish --key ../release-keys/signing.pem --out feed --id myvirtualroom --platform windows --channel development --source ./releases/Windows --entry MyVirtualRoom/Binaries/Win64/MyVirtualRoom.exe --version 1.1.0 --build 2
```

此時 build 1 仍是基礎版，build 2 是最新版。先關閉遊戲自動更新確認可看到待更新狀態，再手動更新。另一次安裝時開啟自動更新，驗證進入遊戲前完成升級。若要直接安裝新版，發行時對該版加上 `--base`。

## 4. 發行啟動器更新

將新版的 `app`、`ui` 產生成更新包，先在測試頻道驗證。以下更新 Windows 開發頻道的應用程式，為 macOS 和 Linux 分別使用對應的 `--platform` 再發行。

```sh
npm run payload
node tools/publish.cjs publish --key ../release-keys/signing.pem --out feed --id launcher --title "Virtual Room Launcher" --platform windows --channel development --source dist/payload --entry app/main.cjs --version 1.0.1 --build 2
```

應用層更新的 build 要高於客戶端隨附及已套用的啟動器版本。底層 Electron、啟動程序、信任公鑰與來源設定的變動，需要重新封裝並分發整個桌面程式。不要將 `node_modules`、私鑰或整個原始碼目錄納入應用更新包。

## 5. 驗收與部署

1. 使用乾淨的發行目錄。工具會略過 PDB、部分暫存檔、`Saved`、`UserEngine.ini`、金鑰檔及本機資料庫等。這些篩選無法檢查已封裝在 PAK 內的內容，發行前應核對封裝及授權。
2. 工具以固定 4 MiB 塊讀取每個檔案，最後一塊可較短。相同區塊共用 `chunks/<SHA-256>`。每個 `manifests/<SHA-256>.json` 記錄相對路徑、大小、可執行標記、整檔及各區塊雜湊。這是固定分塊重用，檔案位移可能造成多塊重新下載。
3. `catalog.json` 以 Ed25519 簽署 UTF-8 的 `JSON.stringify(payload)`，透過發行紀錄中的清單雜湊驗證實際內容。它在所有新物件寫完後才會切換。單一目錄一次僅能有一個發行工作。若工作異常中斷，確認原發行程序已結束後再處理遺留的 `.publish.lock`。
4. 使用 HTTPS 時，先部署 `chunks/` 和 `manifests/`，確認可讀後最後切換 `catalog.json`。保留舊版仍引用的物件。兩個雜湊目錄可長期快取，目錄清單每次重新驗證。伺服器須支援直連下載無副檔名檔案，不能要求重新導向。僅部署發行資料。
5. 執行 `node --test test/publish.test.cjs`。在各目標平台驗收安裝、暫停與繼續、版本升級、啟動、重啟與卸載。遇到發行錯誤，原目錄仍保留上一次簽署的清單。切勿直接手改已簽署的 JSON。

## 6. 下架與重新上架

CLI 直接執行，請先核實目錄與 ID。以下以另一款已發行的 `sky-harbor` 示範，兩個指令按需要擇一執行。

下架所有平台與頻道

```sh
node tools/publish.cjs unlist --key ../release-keys/signing.pem --out feed --id sky-harbor
```

確認所有原始清單和區塊都還在後重新上架

```sh
node tools/publish.cjs relist --key ../release-keys/signing.pem --out feed --id sky-harbor
```

`unlist` 將該遊戲由 `payload.games` 移到已簽署的 `payload.unlisted` 並保留版本。既有客戶端只列出前者及本機已安裝項目。下架後保留的 ID 不能直接再發行。先執行 `relist`，通過清單和區塊校驗後恢復原版本，再使用同 ID 與更高的 Build 更新。共用檔案、既有副本和快取並不會被清除。下架後遊戲資料在目錄裡依然可讀。若需撤銷授權或限制下載，必須另外在服務端處理。

## 7. 將已下架遊戲移出發行目錄

後台圖解見[遷移存檔與還原](ReleaseAdmin.zh-Hant.md)。以下 CLI 會直接執行。先確認已下架、舊下載已結束，並保留完整發行目錄及私鑰的獨立備份。範例遊戲為 `sky-harbor`。Windows 可將存檔上層目錄改成 `E:\GameArchives`。

```sh
node tools/publish.cjs archive --key ../release-keys/signing.pem --out feed --id sky-harbor --directory "../GameArchives"
```

- `--directory` 指定上層目錄，可跨磁碟。存檔與發行目錄不能相同或互相包含。每次使用唯一子資料夾保存該 ID 所有平台、頻道與歷史版本。請記下終端機輸出的完整子資料夾路徑。
- 專屬資料夾中包含已簽署的 `archive.json`、全部版本清單和去重後的下載區塊。目標檔案經 SHA-256 回讀驗證後，發行器才會將封存記錄寫入 `payload.unlisted[].archive`，重新簽署並切換目錄。另行備份最新的 `catalog.json`。
- 工具在發行鎖內檢查所有未封存項目，包括啟動器，僅移除不再共用的檔案。`bytes` 為清單與區塊總位元組數，`reclaimed` 為已移除的位元組數。若因占用等原因未能清理，會另列警告。工具不會代為刪除遠端檔案。
- 只有原目錄中標記為已封存的遊戲能還原。下例請把路徑換成實際存檔資料夾，該層應直接包含 `archive.json`。備份可換磁碟，需保留完整內容。

```sh
node tools/publish.cjs restore --key ../release-keys/signing.pem --out feed --id sky-harbor --directory "../GameArchives/sky-harbor-2e984fc7-5197-45df-963b-6e0833d7c6bb"
```

還原成功後仍保留下架狀態和外部存檔。核對版本後再依第 6 節操作 `relist`。若驗證或寫入中斷，請檢查狀態並重試。勿使用 `.partial` 目錄，勿刪除共用區塊或將存檔及私鑰一併上傳。
