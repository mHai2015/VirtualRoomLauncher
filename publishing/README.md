# 發行工具與玩家端的邊界 / Publishing boundaries

**P1**　[VirtualRoomAdmin](../../VirtualRoomAdmin/README.md) 透過本機 Node 工作程序共用此模組。在桌面直接核准、停售及下架，或從同一工作階段開啟完整發行中心。桌面預設另用家目錄的 `.virtualroom/admin/candidates` 準備政策，原工具的預設目錄保持不變。

玩家使用各平台的 `Start-Launcher`，營運人員使用相鄰 [VirtualRoomAdmin](../../VirtualRoomAdmin/README.md) 的 `Start-Admin`。進階發行功能可在 VirtualRoomLauncher 根目錄執行 `npm run admin` 開啟網頁發行中心，或使用 [CLI](../docs/Publishing.md)。Windows 仍可雙擊 [BuildRelease.cmd](../Start/Windows/BuildRelease.cmd) 產生玩家包。玩家程序不需要相鄰的服務原始碼、發行工具或私鑰。

| 路徑 | 職責 |
| --- | --- |
| `bootstrap.cjs`、`runtime.cjs` | 固定啟動殼，載入公鑰、驗簽、自更新與回退 |
| `app/`、`ui/` | 登入、遊戲庫、安裝、更新、啟動與玩家介面 |
| [app/contracts](../app/contracts/) | 發行 v1 快照、核准欄位、原生 SSO 入口、端點及 manifest 驗證。只能依賴本目錄和 Node 標準庫 |
| [session.cjs](session.cjs)、[worker.cjs](worker.cjs) | 發行工作階段、操作確認、背景作業與進度。可由其他受信任桌面程式呼叫 |
| [publish.cjs](publish.cjs)、[game-archive.cjs](game-archive.cjs) | 版本簽署、上下架、封存與復原 |
| [local-policy.cjs](local-policy.cjs)、[delivery.cjs](delivery.cjs) | 本機政策目錄、目標核對與版本核准 |
| `release*.cjs`、[remote-release.cjs](remote-release.cjs)、[player-files.cjs](player-files.cjs) | 發行前檢查、候選設定、玩家 ZIP 與玩家檔案白名單 |
| `tools/`、`tools/admin/` | 保留既有命令、桌面檔案選擇器、本機 HTTP 入口及發行介面。舊命令的業務邏輯轉交 `publishing/` |

## 給管理程式的接入範例

在 Launcher 根目錄執行下列 Node 程式，傳入專用的本機政策目錄。僅查詢狀態時無須私鑰。

```js
const { createPublishingSession } = require('./publishing/session.cjs')
const session = createPublishingSession({
  root: process.cwd(),
  deliveryRoot: process.env.VR_CANDIDATE_DIR
})
session.handle('state').then(state => {
  for (const p of state.delivery) console.log(p.environment, p.revision, p.deployment)
})
```

由受信任的本機程序綁定 `root`、`deliveryRoot`，按需提供 `out`、`key` 或 `picker`。不可讓網頁請求指定政策根目錄。`tools/admin/service.cjs` 為舊版補上既有的 `../VirtualRoomServices/Delivery` 預設值。新接入方必須自行指定，避免意外指向服務正在使用的政策。

用 `node tools/admin.cjs --delivery-root "<候選目錄>" --out "<發行鏡像>"` 單獨準備候選。介面中的 `scope: local` 和 `deployment: unknown` 指本機文件及未知的服務狀態，兩個欄位不寫入政策。若服務正在監看同一檔案，本機改動可能隨重載生效。請按 [Windows 遠端流程](../docs/WindowsRemoteRelease.md) 完成伺服器端驗收。

## 維護與相容性 / Compatibility

發行規則以 VirtualRoomServices 的 `Accounts/contracts/release-v1.json` 為來源，本倉庫固定一份 [同版快照](../app/contracts/release-v1.json)。因既有啟動殼只容許 `app/` 和 `ui/` 自更新，共用規則隨玩家端交付。新增玩家檔案須同步更新白名單。不要把管理功能、發行設定或憑證放入玩家目錄。

- Run `node --test test/*.test.cjs` in this repository. Test the extracted player package without a sibling checkout. The player ZIP, portable shell and self-update payload share one runtime file list.
- With trusted sibling checkouts, run `python -B ../VirtualRoomServices/Contracts/verify_release.py --launcher .` and `node --test test/platform-integration.cjs`. The contract check compares the pinned snapshots and exercises both implementations. It never copies or downloads files.
- Keep the existing CLI paths. VirtualRoomAdmin creates a session with an explicit candidate directory and uses the existing SSH management protocol for account operations. A local approval does not establish the remote server's active version.
