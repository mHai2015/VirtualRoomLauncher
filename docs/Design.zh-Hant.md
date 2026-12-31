# VirtualRoomLauncher 系統設計

**1.0.0** · 應用建置 1 · 原始碼基準 `e500f94` · 2026-12-18

## 架構與交付範圍

VirtualRoomLauncher 是支援 MyVirtualRoom 等多款遊戲的獨立桌面啟動器。發行者準備遊戲與啟動器更新，玩家從遊戲庫取得適合本機的版本。遊戲自行處理登入、選角與存檔。

**發行工具** → **簽章目錄** → **啟動器** → **遊戲程序**

### 元件如何分工

| 元件 | 責任與交接點 |
| --- | --- |
| [app/contracts](../app/contracts/) | 固定發行契約 v1 與端點、清單驗證，玩家端與發行端共用。 |
| [publishing](../publishing/README.md) 及 `tools/publish.cjs` 入口 | 讀取完成封裝的客戶端，建立內容塊、清單及簽章目錄。輸出本機檔案，上傳由發行流程負責。 |
| `bootstrap.cjs`、`runtime.cjs` | 取得單一實例鎖，載入配置與公鑰，驗證更新，選擇可啟動的應用版本。 |
| `app/main.cjs`、`app/preload.cjs` | 建立隔離視窗、限制 IPC 呼叫來源，將遊戲庫狀態提供給介面。 |
| `app/library.cjs` | 選版、安排工作、管理安裝紀錄與遊戲程序。保留啟動器更新的優先順序。 |
| `app/feed.cjs`、`app/installer.cjs` | 從本機或 HTTPS 讀取物件，驗證內容、組裝檔案並清理受管理的版本。 |
| `ui/` | 呈現搜尋、安裝、更新進度及管理選單。支援英文和正體中文。 |

### 目前交付

- **Windows x64** 以本機 `development` 渠道兩版 MyVirtualRoom 為例，實際供應依上架狀態而定。玩家端無需另裝開發工具。
- **macOS arm64、macOS x64、Linux x64** 有啟動器預覽 ZIP，含簽章目錄快照。原生遊戲、各平台實機驗收與正式發行簽章仍待完成。
- 公共 HTTPS 發行站、啟動器單一登入、Steam 與 Epic 安裝管理尚未接入。商店安裝目錄由各商店維護。

> **維護原則**　遊戲、啟動器應用層與隨附的 Electron 外殼有各自的發行方式。只更新遊戲時，無需重新打包啟動器。

---

## 視窗、狀態與工作排程

啟動器以 Electron 45.7.0 執行。主程序擁有檔案與程序操作權。畫面以 `room://launcher/index.html` 載入，使用 sandbox 與 context isolation，關閉 Node 整合。主程序核對視窗、主框架與 URL，阻擋任意導覽及新視窗。

**介面** → **preload 橋接** → **主程序** → **Library**

| 介面呼叫 | 主程序行為 |
| --- | --- |
| `state()` | 經 `room:state` 回傳遊戲、啟動器、平台、渠道、位置、偏好、工作與錯誤。介面約每 550 毫秒讀一次。 |
| `ready()` | 畫面第一次成功取得並呈現狀態後，經 `room:ready` 確認應用已可操作，再觸發目錄檢查。 |
| `action(name, id, value)` | 經 `room:action` 處理指定操作。例 `install`、`play`、`repair`、`updateLauncher`。更新偏好以布林值傳入。 |

### 工作選擇

1. 啟動、每隔 30 分鐘或手動檢查時執行 `check()`。已有檢查或工作時略過。連線失敗則保留已驗證的舊目錄，並顯示離線。
2. 若允許自動更新啟動器、沒有遊戲在執行、存在更高且未失敗的 build，先更新啟動器。否則依遊戲設定將閒置遊戲逐一更新。
3. 全域只有一個傳輸工作。暫停仍保有工作，取消則釋放。遊戲執行中會阻止該遊戲的管理操作。啟動器更新則要求所有遊戲關閉。

### 狀態持久化

資料根目錄為 `app.getPath("userData")/library/<channel>/`。實際位置可在啟動器設定確認。不同渠道分開存放。

| 位置 | 用途 |
| --- | --- |
| `preferences.json` | `autoGame`、`autoLauncher` 預設為 true。介面語言另存於 localStorage 的 `vr-language`。 |
| `catalog.json` | 最近通過驗證的目錄。啟動時重新驗簽。 |
| `<id>/active.json` | 保存版本資料夾名稱、Base64 清單與簽章目錄，供重啟時重建已安裝清單。 |
| `<id>/running.json` | 保存 PID。重新開啟啟動器時檢查程序是否仍存在。 |

---

## 發行目錄與版本選擇

發行者將資料拆成三層。`launcher.json` 指定來源、渠道、隨附版本及 build。啟動時依主機平台選版，所有安裝請求都以已驗證目錄為準。

**catalog.json** → **manifest** → **4 MiB 區塊** → **完整檔案**

| 物件 | 契約與驗證 |
| --- | --- |
| `catalog.json` | 外層含 `payload` 與 `signature`。用隨附的 `publisher.pem` 對 `JSON.stringify(payload)` 的 UTF-8 位元組驗證 Ed25519 簽章。`payload.schema` 為 1。 |
| `games[].releases[]` | 每筆記錄平台、渠道、build、版本、是否為基礎版、總大小、清單路徑與 SHA-256。遊戲 ID 及同遊戲內的「平台、渠道、build」組合不得重複。 |
| `manifests/<sha256>.json` | 驗證原始位元組雜湊，再比對 ID、平台、渠道、版本、build 與檔案大小總和。`entry` 必須屬於清單內的檔案。 |
| `chunks/<sha256>` | 檔案依序記錄區塊雜湊、相對路徑、大小、整檔雜湊與執行旗標。每塊 4 MiB，最後一塊可較短。相同內容共用來源物件。 |

### 實例 · Windows 開發版本

| 角色 | 遊戲版本 | build | 檔案 | 總位元組 |
| --- | --- | --- | --- | --- |
| 基礎版 | `0.1.0-dev` | 20261207 | 72 | 761,308,564 |
| 最新版 | `0.2.0-dev` | 20261215 | 72 | 829,065,218 |

先以 `id + platform + channel` 篩選，再依數值 build 由高到低排序。`version` 用於顯示。首次安裝優先選 `base`，未標記時選最新版。後續升級只選較高的 build。平台欄位不含 CPU，若原生遊戲依架構分發，需另外規劃渠道。

> **來源限制**　支援本機目錄或不重新導向的 HTTPS 目錄。目錄上限 4 MiB，清單上限 64 MiB。HTTPS 目錄請求逾時 10 秒且不重試，清單及區塊每次 60 秒，最多共三次嘗試。

---

## 安裝、修復與啟動

每款遊戲的安裝位置位於渠道下的 `<id>/`。組裝新版期間保留舊版，成功切換安裝紀錄後才開始清理。

**選取版本** → **暫存與驗證** → **切換紀錄** → **清理舊版**

### 每次安裝的寫入順序

1. **建立暫存。** 驗證路徑、大小及雜湊欄位，排除重複檔名與檔案、目錄衝突。以清單內容衍生 `staging/<24hex>/`，檢查可用空間。
2. **逐塊組裝。** 先驗證暫存中相同位置的區塊，再檢查前一版相同路徑、相同偏移處的內容。兩者都無法使用才從來源讀取，驗證長度與雜湊後寫入。
3. **驗證整檔。** 重新讀取檔案比對 SHA-256。暫停或中斷後，再次操作同一份清單即可驗證並重用完整區塊。進度統計包含本機重用。
4. **提交。** 將完成的目錄移至 `releases/<24hex>-<12hex>/`。先寫暫存檔並以重新命名替換 `active.json`，再更新記憶體狀態與清理舊版。切換前的失敗保留原安裝指標。

### 實際可重用多少

比較兩份 Windows 清單，假設基礎版完整且沒有暫存。新版 256 塊中有 33 塊能在原檔相同位置重用，共 58,336,047 位元組。仍需從來源讀取 770,729,171 位元組，另計目錄與清單。檔案位置改變會降低重用率。磁碟仍須容納完整新版。

### 操作差異

- **開始遊戲** 會先刷新目錄。有已知新版時先更新再啟動。來源離線且缺少更新區塊時，啟動可能受阻。
- **執行入口** 會檢查實際路徑及入口檔 SHA-256，再以 `shell: false` 啟動。只有 `myvirtualroom` 傳入 `-UserDir=…/myvirtualroom/userdata`。其他檔案在安裝或修復時核對。
- **修復與解除安裝** 分別重建最新適用版本和清理受安裝紀錄管理的檔案。保留玩家資料。遊戲沒有供玩家操作的舊版本回退功能。

---

## 啟動器自我更新與回復

啟動器使用保留 ID `launcher`，不出現在遊戲清單中。發行工具從 `app/` 與 `ui/` 建立應用更新包。外殼負責在每次開啟前選擇可用版本。

**pending.json** → **trial.json** → **ready()** → **active.json**

### 一次啟動決定是否採用新版

| 階段 | 成功時 | 失敗時 |
| --- | --- | --- |
| 下載與重啟 | 驗證檔案，寫入 `launcher/pending.json` 並重新啟動。 | 原版本維持可用。確認來源及磁碟後重試。 |
| 選擇版本 | 核對已啟用版本。待驗版本改為 `trial.json`，build 須高於目前版本。 | 現行安裝無法驗證時使用隨附版本。待驗資料不合格則標為失敗。 |
| 載入程式 | 核對每個檔案，要求 `app/main.cjs` 和 `ui/index.html`，拒絕額外、遺失或被修改的檔案及連結。 | 拒絕載入未通過檢查的程式。 |
| 確認就緒 | 試用版 30 秒內完成狀態讀取、渲染及 `ready()`。將 trial 改名為 active，解除計時。 | 啟動例外或計時到期會重啟。若程序崩潰，下次開啟時處理殘留 trial。 |

殘留的 `trial.json` 會轉為 `failed.json`。上一個有效版本仍可啟動。自動排程暫停重試該失敗 build，使用者仍可手動重試。就緒回報只驗證啟動流程，後續功能故障需要另行發行修正版。

### 哪些變更需要整包重發

| 發行內容 | 適用方式 |
| --- | --- |
| 介面、主程序、遊戲庫、下載及安裝邏輯 | `npm run payload` 產生 `dist/payload/`，使用較高的啟動器 build 發行。 |
| Electron、`bootstrap.cjs`、`runtime.cjs`、公鑰、內建來源或渠道 | 重新打包並交付完整桌面程式。更換信任公鑰時須讓客戶端取得相符的外殼。 |

> **版本辨識**　已交付的是 1.0.0。過往的 1.0.0 到 1.0.1 重啟測試使用獨立測試來源，本機遊戲目錄未提供該更新。

---

## 建置與發行演練

從啟動器原始碼根目錄執行。使用 Node.js 22.12 以上與 npm。`npm start` 需要有效的 `launcher.json`、公開金鑰以及可讀取的來源。

```sh
npm ci
node node_modules/electron/install.js
npm test
npm start
```

### 選擇輸出

| 指令 | 用途 |
| --- | --- |
| `npm run bundle` | 產生目前作業系統及架構的桌面程式。先保留並移開同名輸出。Windows 開發包依賴原相對位置的 `feed/`。 |
| `npm run payload` | 只輸出應用層 `dist/payload/`。用於啟動器自我更新。 |
| `node tools/bundle.cjs --shell` | 為跨平台預覽建立 `dist/shell/`。再用 Python 3.11 以上執行 `tools/portable.py` 並傳入對應的官方 Electron ZIP。 |

### 在隔離目錄準備遊戲版本

以下為 **PowerShell 範例**。在 `releases/Windows` 準備測試用封裝，使用與驗證端公鑰配對的測試私鑰。輸出使用獨立的 `preview-feed`。CLI 未指定渠道時預設為 `stable`，此例明確使用 `development`。

```powershell
node tools/publish.cjs publish `
  --key ../release-keys/signing.pem --out preview-feed `
  --id myvirtualroom --title MyVirtualRoom `
  --platform windows --channel development `
  --source ./releases/Windows `
  --entry MyVirtualRoom/Binaries/Win64/MyVirtualRoom.exe `
  --version 0.1.0-dev --build 20261207 --base
```

換成新版封裝後，將版本改為 `0.2.0-dev`、build 改為 `20261215` 並移除 `--base`。要試用這個來源，讓獨立測試副本的 `source` 指向 `preview-feed`，確認渠道與公鑰一致。

> **發行者責任**　私鑰保存在程式、更新來源與遊戲封裝之外。僅首次建立全新的發行環境才需產生金鑰。既有發行環境沿用原簽署金鑰。

---

## 部署與驗收

### 演練啟動器更新

在上一頁的測試環境中，先準備比目前版本更新的 `app/` 與 `ui/`，再執行以下 PowerShell 指令。測試機需使用較低的應用 build。

```powershell
npm run payload
node tools/publish.cjs publish `
  --key ../release-keys/signing.pem --out preview-feed `
  --id launcher --title "Virtual Room Launcher" `
  --platform windows --channel development `
  --source dist/payload --entry app/main.cjs `
  --version 1.0.1 --build 2
```

### 上線順序

1. 確認來源、輸出目錄互相分離。清單只接受一般檔案與目錄。含符號連結的 macOS Framework 需事先處理並在原生環境驗收。
2. 每個輸出目錄同時只執行一個發行工作。`.publish.lock` 用於互斥。相同平台、渠道、遊戲不得重複 build，更新必須使用更高值。
3. CLI 只建立本機物件。部署至 HTTPS 時先上傳 `chunks/` 和 `manifests/`，抽查檔案可直接取得，最後切換已簽署的 `catalog.json`。保留舊清單仍引用的物件。

### 驗收清單

| 驗證 | 預期結果 |
| --- | --- |
| `node --test test/*.test.cjs` | `installer`、`library`、`publish` 三組測試通過。涵蓋內容驗證、續傳、安裝切換、發行與回復。 |
| 關閉自動更新遊戲後首次安裝 | 停在基礎版，顯示兩個更新選項。僅更新不啟動遊戲。 |
| 中斷傳輸、破壞測試區塊、空間不足 | 重新驗證暫存。提交前失敗不更換現有安裝指標。 |
| 啟動器試用版未回報就緒 | 下一次開啟回到可用版本，同一失敗 build 不會持續自動重試。 |
| 開啟遊戲、退出後解除安裝 | 執行中鎖定該遊戲。確認解除安裝後，玩家資料仍在。 |

原始碼與範例以 1.0.0 為準。正式交付 macOS、Linux 或商店版之前，仍需驗證原生遊戲、系統簽章、發行站及各平台安裝流程。

---

## 下架遊戲的封存與還原

發行中心與玩家端分開執行。`node tools/admin.cjs` 啟動本機後台，預設唯讀。寫入前核對發行私鑰、目錄版本與遊戲 ID。`publishing/publish.cjs` 讓後台與 CLI 共用簽署、發行鎖及版本檢查，`publishing/game-archive.cjs` 負責搬移與驗證。

**已上架** → **已下架** → **已封存** → **還原後仍下架**

### 用一份簽署目錄管理狀態

| 狀態 | 目錄與實體資料 |
| --- | --- |
| 已上架 | 遊戲列在 `payload.games`，相容的客戶端可安裝、更新和修復。 |
| 已下架 | `unlist` 將記錄移至 `payload.unlisted`，檔案留在原處。已安裝副本可繼續遊玩。 |
| 已封存 | `archive` 保留原記錄並加上 `archive.folder` 與 `createdAt`，不公開本機絕對路徑。重新上架前必須先還原。 |

### 遷移與回收順序

1. 取得 `.publish.lock` 並重讀簽署目錄。逐一驗證目標及所有未封存遊戲與啟動器的版本清單，統計仍共用的檔案。無法判定歸屬時中止。
2. 在指定的獨立目錄建立唯一子資料夾，收錄該 ID 所有平台、頻道及版本的清單和區塊。依 SHA-256 去重、逐檔回讀驗證，寫入簽署的 `archive.json`。跨磁碟也採相同流程。
3. 切換已簽署的 `catalog.json` 後才移除來源獨用檔案。清理失敗會回報數量。途中斷電或中止可能留下 `.partial` 或額外副本，以目錄記錄為準。

### 還原與部署

`restore` 需選擇直接含 `archive.json` 的資料夾。驗證簽章與目錄記錄一致後，將缺少的物件複製回發行目錄，驗證現有物件，保留外部存檔。另行執行 `relist` 才恢復供應。操作圖解見 `docs/ReleaseAdmin.zh-Hant.md`。

> **備份範圍**　保留最新簽署目錄、完整存檔及分開保管的私鑰。遷移僅作用於本機發行資料，請另外安排網站同步，避免刪除舊客戶端仍在下載的內容。玩家個人資料不會搬移。
