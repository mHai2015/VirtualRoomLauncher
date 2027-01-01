# 遊戲單點登入 / Game single sign-on

VirtualRoomLauncher 1.3.0 · P2 · VirtualRoomServices

**Windows 遠端登入**　請先按 [Windows 遠端發行](WindowsRemoteRelease.md) 準備逐款受信任的遊戲入口。每個產品檢查服務遊戲 ID、原生檔名和 SSO 模式，並隔離帳戶的使用者目錄。只有 `dedicated` 模式會傳入指定世界位址。維護期間收到 HTTP 503 `maintenance` 時會提示稍後重試。下列根目錄設定供開發使用。

## 開發環境

1. 使用接入 P2 的 VirtualRoomServices 帳戶服務、專用伺服器和 UE 遊戲客戶端。既有的舊遊戲封裝不會自動支援單點登入。請重新封裝客戶端並排除 LocalAccounts、金鑰、帳戶庫及伺服器設定。
2. 設定 `launcher.json` 的 `worldAddress`。開發預設為 `127.0.0.1:7777`，上線時更換為實際的遊戲主機及連接埠，例如 `world.example.org:7777`。只接受主機名稱或 IPv4 加上 1 至 65535 的埠，不接受 URL、路徑或額外啟動參數。請分開設定帳戶服務的 `accountServer` 和 `gameDelivery`。詳見 [私有下載](PrivateDelivery.md)。
3. 在 VirtualRoomLauncher 根目錄執行 `npm run admin`，於網頁發行中心以新 Build 發佈乾淨的客戶端。Windows 版 MyVirtualRoom 的啟動檔需選 `MyVirtualRoom/Binaries/Win64/MyVirtualRoom.exe` 或 `MyVirtualRoom/Binaries/Win64/MyVirtualRoom-Win64-Shipping.exe`。根目錄的引導程式可能不保留標準輸入管道。
4. 進入「私有下載」，核對環境、版本、平台與架構，選擇「單點登入」，按「核准版本」並輸入 ID 確認。同步部署相符的遊戲物件及含 `launchMode` 與 `launchRevision` 的政策。正式環境只允許單點登入。
5. 啟動帳戶服務和配對的遊戲專服。登入新版啟動器、領取或取得權限、安裝新版本後按「開始遊戲」。進入遊戲時應直接開啟該帳戶的角色列表，尚未建立角色可從此進行創角。退出遊戲後才能切換帳戶。

**切換前請先準備該遊戲所有平台與頻道的新版客戶端。** 帳戶服務首次讀取單點登入政策後，會在資料庫中為整個遊戲保留此要求。其他仍用「遊戲內登入」的舊版將無法遊玩，即使硬下架也不會恢復舊登入。請逐一核准相容版本，或將舊目標硬下架。只有未遷移的其他遊戲可繼續用舊開發模式。

CLI 與圖形介面使用相同核准邏輯。在同一環境的政策內，後續 Build 和新平台會沿用該遊戲的單點登入設定。以下指令在啟動器根目錄執行，請將範例 Build 改成實際的簽署版本。

```powershell
node tools/delivery.cjs --source ./feed --public-key ./publisher.pem --policy ../VirtualRoomServices/Delivery/development/policy.json --environment development --product myvirtualroom --os windows --arch x64 --channel development --build 20261225 --status active --launch-mode sso
```

## 身分與操作限制

- 只有啟動器主程序可使用平台令牌。開始遊戲前再確認玩家資格、核准版本、清單摘要及啟動檔。遊戲透過私有標準輸入管道取得 60 秒內一次有效的啟動碼，換取遊戲工作階段，再使用既有的選角及世界票證流程。平台令牌不會交給遊戲。
- 啟動器使用明確允許的環境變數清單。僅在開發模式的本機回環帳戶服務，會將已驗證的帳戶 API 位址傳給 MyVirtualRoom 以便測試其他連接埠。正式版請在 UE 端設定配對的 HTTPS 位址。
- 停售保留已持有者的權限。硬下架後恢復供應或切到新 Build 會更換授權版本識別，舊啟動碼和舊工作階段不能復活。請以發行工具操作，避免手動修改政策。
- 若出現登入或世界連線失敗，先核對版本、服務來源、遊戲 ID 與專服位址，重新啟動遊戲取得新啟動碼。勿在日誌、命令列、環境變數或一般檔案保存啟動碼。

## English integration notes

Pair the P2 service with a fresh UE client and its dedicated server. Set the trusted `worldAddress` to a DNS host or IPv4 address with a port. The account API and world host serve different purposes. Publish the inner UE binary as the signed game entry, select **單點登入** in the release center, then approve the target. Production requires SSO. Replace loopback endpoints before packaging. Preserve the approval revision when deploying a policy.

Prepare all supported platforms and channels before switching. Once the service reads an SSO approval it records a permanent requirement for the entire game in that database. Old login builds will stop working. Approve compatible builds or withdraw the legacy targets. Subsequent approvals in that policy inherit SSO across builds and targets, even after withdrawal.

The launcher checks authorization and the signed release before requesting a one-use grant. Remote MyVirtualRoom routes use `-VRSWorld=host:port` with a per-account user directory and `-VRSLaunchPipe`. The UE client must exchange the grant, obtain a world ticket and prepare AES-GCM before ClientTravel. Local development without `ssoGames` and other dedicated games retain the positional server address.

The game reads one newline-terminated UTF-8 JSON document from private stdin with `code`, `productId`, `build` and `serviceGameId`. Exchange the first three values within 60 seconds at `POST /v1/games/{serviceGameId}/launch/exchange` on the configured account service. Never pass the platform bearer or the grant in process arguments, environment, logs or files. Use the resulting game session to load characters and obtain a world ticket.

Run `node --test test/*.test.cjs` and `node --test test/platform-integration.cjs` with the paired service available in the sibling directory. The P2 integration case uses a temporary account and a real child pipe with a stand-in game process. It exercises exchange, replay rejection and the character API. Test your actual UE build with the corresponding server before external distribution.


## Windows 共用開發服

以 VirtualRoomAdmin 核准的 Windows x64 清單建立每款遊戲的 `ssoGames`。啟動時再核對產品、服務遊戲 ID 與原生入口。只有 `development` 且帳戶來源為 HTTP 回環服務時，已設定的 `dedicated` 入口才能使用明確的本機世界位址。缺少位址時會在申請啟動碼前中止。遠端及正式環境仍拒絕回環位址。參閱 [共用 Docker 私測服](../../VirtualRoomServices/Docs/Shared-Docker.md)。
