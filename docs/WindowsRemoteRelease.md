# Windows 遠端發行與 SSO / Remote release and sign-in

核准前核對[共用契約與候選目錄](../publishing/README.md)，本機核准後由服務維運人員執行切版和線上驗收。

適用於自有 Launcher 的 Windows x64 私有下載。這裡的 production 代表自有發行渠道，與 Steam 或 Epic 的商品授權分開。先在 staging 完成遊戲端、服務端和玩家機驗收。

## 先準備環境

| 設定 | 預備 | 正式 |
|---|---|---|
| 政策環境和頻道 | `staging` / `beta` | `production` / `stable` |
| 遊戲入口 | 原生 Win64 開發或 Shipping 執行檔 | `Game/Binaries/Win64/Game-Win64-Shipping.exe` |
| 玩家資料和服務 | 獨立測試帳戶庫、服務、物件和世界 | 獨立正式帳戶庫、服務、物件和世界 |

1. 在隔離工作目錄中建置與專服配對的客戶端。把遊戲 SDK 的帳戶服務設成目標 HTTPS 網域，核對遊戲 ID、允許的主機及實際登入交換。Launcher 不會向遠端遊戲傳入開發環境變數。確認遊戲世界連線加密和身分驗證。HTTPS 帳戶服務只涵蓋帳戶連線。
2. 先完成 Windows 發行者簽署及時間戳，再產生配對摘要、分塊和簽署目錄。用於簽署目錄的 Ed25519 私鑰另行保管，玩家包只需要 `publisher.pem` 公鑰。依 [發行中心](DeliveryAdmin.md) 在該環境的**隔離**來源逐款核准 SSO。不要把正式使用中的政策當草稿。目錄、政策和區塊需同一次發行配套。
3. 在 VirtualRoomServices 對照 `products.json` 的服務遊戲 ID、產品 ID 和 Windows x64 目標頻道，核對 `games`、SSO、下載環境和物件來源。每款遊戲需有完整映射。啟用 SSO 後要替其他目標一併準備新版。維護、排空、備份和退出維護依服務端手冊執行。
4. 按[啟動器更新說明](Publishing.md)用 `npm run payload` 產生 `app/` 和 `ui/`。只將產品 `launcher` 發布至獨立的公開更新來源。必須含對應 Windows 頻道的已簽署版本。先同步 `chunks/` 和 `manifests/`，再同步 `catalog.json`。遊戲物件保留在受控來源，政策和私鑰不放到公開目錄。

## 圖形操作

在啟動器原始碼根目錄啟動本機發行中心。預設 `Start/Windows/LauncherAdmin.cmd` 使用已設定的本機來源。若有獨立鏡像和政策，請明確指定兩者。

```powershell
node tools/admin.cjs --out D:/VRStage/PrivateFeed --delivery-root D:/VRStage/Delivery
```

選擇「遠端發行」及對應環境，填入三個 HTTPS 來源與各款遊戲的原生入口、服務遊戲 ID 和連線模式。發行中心及 CLI 會先核對所有平台與架構的未下架目標是否符合環境指定的頻道和 SSO 要求，再列出已核准與停售的 Windows x64 目標。遇到混用頻道或舊登入方式，請先[修復候選政策](DeliveryAdmin.md)。切換環境會清空端點，避免誤帶測試網址。

- **離線預檢** 驗證公鑰、政策目錄簽章、版本、清單、物件和 SSO 入口。圖形介面需手動核對服務映射。CLI 可加 `--products` 自動核對。
- **匯出設定** 在 `dist/releases/<環境>-<隨機碼>/launcher.json` 建立公開設定供比對。不會覆蓋根目錄或已安裝設定。
- **產生 ZIP** 在 Windows x64 發行機重新檢查來源，連線驗證公開更新目錄，並在寫出前再次檢查政策指紋。輸出 ZIP、校驗檔和 Launcher EXE 摘要。工具不會自動上傳、簽署或切換玩家版本。發行機需有與 `package.json` 相符的 Electron，見 [ZIP 指南](ReleaseZIP.zh-Hant.md)。

## CLI 與欄位

先複製[公開設定範例](remote-release.example.json)，替換示例網域、Build 及遊戲清單。請勿放入密碼、金鑰、Token 或帶查詢參數的下載網址。Launcher 版本和 Build 來自專案的 `launcher.json`。

```powershell
$releaseArgs = @('--profile', 'D:/VRStage/profile.json',
                 '--feed', 'D:/VRStage/PrivateFeed',
                 '--policy', 'D:/VRStage/Delivery/staging/policy.json',
                 '--products', 'D:/VRStage/products.json')
node tools/remote-release.cjs @releaseArgs --mode check
# 通過後選擇需要的輸出
node tools/remote-release.cjs @releaseArgs --mode export
node tools/remote-release.cjs @releaseArgs --mode zip
```

| 欄位 | 核對方式 |
|---|---|
| `accountServer` | canonical HTTPS origin，無 `/v1`、路徑、帳密或參數。 |
| `objectOrigin` | 只允許此 HTTPS origin 發出的私有物件連結。與服務簽發網址的主機及埠一致。低流量可沿用同一 HTTPS 主機。 |
| `launcherSource` | 公開、以斜線結尾的 HTTPS 目錄，僅供 Launcher 更新。禁止本機和私有 IP。離線驗證只檢查字面格式。 |
| `games[]` | 必須逐一對應有效政策。明列 `productId`、`serviceGameId`、已核准 `build`、`entry` 和 `mode`。 |
| `dedicated` | 另填 `worldAddress`，僅接受公開主機或 IPv4 及數字埠。MyVirtualRoom 使用此模式。 |
| `local` | 由遊戲自行決定連線，不傳世界位址。仍需帳戶及 SSO。 |

遠端 MyVirtualRoom 搭配 `-VRSWorld=host:port` 與 `-VRSLaunchPipe`，避免 UE 在啟動時直接旅行到專服。遊戲必須先交換 SSO 啟動碼、取得世界票證並準備 AES-GCM，再執行 ClientTravel。發布前請驗證配對客戶端具備此能力。未配置 `ssoGames` 的本機開發流程和其他專服遊戲仍保留首個位址引數。

玩家執行時會檢查服務遊戲 ID 和原生入口。成功授權後，遊戲讀取私有標準輸入中的一次性啟動碼。服務端的核准版本決定後續更新。新遊戲、入口、服務映射、世界位址、公鑰或更新來源異動時，先準備新版完整 ZIP。普通應用層更新只涵蓋 app 和 ui。

## Windows 簽章與上線檢查

將受信任的發行端報告、遊戲原生 EXE 和候選 ZIP 放在隔離驗收目錄。依 [Microsoft SignTool](https://learn.microsoft.com/en-us/windows/win32/seccrypto/signtool) 完成發行簽署，並用 [Get-AuthenticodeSignature](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.security/get-authenticodesignature) 核對檔案。操作範例如下。

```powershell
$report = node tools/remote-release.cjs @releaseArgs --mode zip | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw 'Remote ZIP failed' }
if ((Get-FileHash -LiteralPath $report.file -Algorithm SHA256).Hash -ne $report.sha256) { throw 'ZIP changed' }
$destination = Join-Path $env:TEMP ([guid]::NewGuid().ToString())
Expand-Archive -LiteralPath $report.file -DestinationPath $destination
./tools/Test-WindowsRelease.ps1 -Executable (Join-Path $destination 'VirtualRoomLauncher/VirtualRoomLauncher.exe') -ExpectedSha256 $report.launcherSha256 -SignerSha256 $launcherCertSha256
$game = $report.builds | Where-Object productId -eq 'myvirtualroom'
./tools/Test-WindowsRelease.ps1 -Executable (Join-Path D:/VRStage/Windows $game.entry) -ExpectedSha256 $game.entrySha256 -SignerSha256 $gameCertSha256
```

`$launcherCertSha256` 和 `$gameCertSha256` 是由受信渠道獨立提供的公開簽章憑證 DER SHA-256。每個遊戲分開核對。工具要求有效的嵌入簽章、時間戳和預期發行者。一般 Electron 執行檔可能未簽署或屬於上游發行者。請確認實際打包用的 runtime，驗證失敗時停止交付並重建。EXE 簽章未涵蓋其旁的 JS 或設定，需另經可信來源交付整包摘要。

預檢只檢查清單路徑、完整性和單檔最多 8 MiB 的外置常用文字設定。它會拒絕已知的帳戶檔、憑證、副本、存檔及常見本地 URL，無法檢查所有編碼、執行檔或 Pak 內部的設定。必須另在乾淨 Windows 機器完成瀏覽器登入、領取、下載、SSO 交換、入服、重登、跨帳戶隔離、修復與升版。測試 503 `maintenance` 暫停及恢復，驗證舊版退出後存檔仍在。先保留上一版資產和快照，回退使用更高 Build。

## English operator summary

Keep development, staging/beta and production/stable separate. Run the commands above with an isolated private mirror, matching policy, profile and service product map. The default check is offline. Export creates a new public configuration. ZIP mode verifies the separate public launcher-only feed, checks the private policy again and writes a Windows x64 candidate. No signing or upload occurs. Verify the archive and each executable against trusted digests and independently pinned signing certificates. Test on clean Windows with a paired game server before public release. Rebuild the whole launcher for new routes or trust settings.
