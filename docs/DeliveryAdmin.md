# 私有下載發行管理 / Private delivery administration

**狀態判讀**　核准、停售或下架顯示的是本機政策。遠端是否已套用需向服務核對。若本機服務共用這份檔案，重載時可能立即生效。請用 [`--delivery-root`](../publishing/README.md) 指定獨立候選目錄。

**遠端交付**　請在隔離的政策與鏡像完成核准，再到「遠端發行」選擇 staging / beta 或 production / stable。離線預檢、匯出設定和產生候選 ZIP 都不會改寫政策。[Windows 遠端發行](WindowsRemoteRelease.md)

**核准規則**　開發環境可使用遊戲內登入，已啟用單點登入的遊戲沿用原有限制。預備環境只核准 `beta`，正式環境只核准 `stable`，兩者皆須使用單點登入。發行中心、管理桌面與 CLI 共用核准檢查。請參閱 [P2 發行設定 / SSO integration](SingleSignOn.md)。

預檢會檢查整份政策，包含其他平台、架構和停售版本。舊政策仍可查看和硬下架。遇到不符規則的目標，請核對遊戲與架構。如果只有登入方式不符，確認執行檔支援單點登入後重新核准。如果頻道不符，請將錯誤目標硬下架，並另行核准正確頻道。停售的既有玩家仍可遊玩，因此只停售無法解除預檢錯誤。

VirtualRoomLauncher 1.2 · P1 · VirtualRoomServices

## 從已簽署的版本開始

1. 日常核准可用 [VirtualRoomAdmin](../../VirtualRoomAdmin/README.md) 的 `Start-Admin`。以下步驟使用網頁發行中心，請在 VirtualRoomLauncher 根目錄執行 `npm run admin`，接著在左側選取遊戲。初次發行請先使用「新增遊戲」與配對的簽署私鑰產生版本。
2. 在「私有下載」選擇開發、預備或正式環境，再選平台、頻道、Build 及處理器架構。舊版簽署目錄不含 CPU 欄位，請確認實際封裝和架構一致。服務端的產品對應及目標設定也必須包含此組合。
3. 按「核准版本」，核對遊戲 ID、清單摘要與寫入位置，輸入遊戲 ID 確認。工具會檢查簽章、清單、檔案路徑、區塊長度與摘要，成功才替換本機政策。核准既有簽署版本不需私鑰。帳戶服務讀取政策後，新安裝將使用核准版本，即使同一頻道另有更大的 Build。
4. 下方按鈕列列出所選環境中這款遊戲的各個核准目標。點擊即可切回對應版本。每個目標獨立調整。測試時在啟動器按「檢查更新」，以既有與新帳戶分別確認。

| 操作 | 新的免費領取 | 已持有玩家 | 檔案 |
| --- | --- | --- | --- |
| 核准版本、恢復供應 | 依服務端產品設定 | 可下載、更新、修復及遊玩 | 保留 |
| 停售 | 停止 | 保留原權利 | 保留 |
| 硬下架 | 停止 | 停止該目標的新下載授權及從啟動器遊玩 | 保留 |

硬下架不會刪除玩家資料、收回已下載檔案或強制中斷現有遊戲。已核發的限時連結到期前仍可能有效。若要從簽署目錄移除及封存遊戲，先將各環境、架構及頻道硬下架，確認遠端都已部署，再使用「下架遊戲」及「遷移存檔」。回退時將已驗證的舊內容發佈為更高的 Build，再核准新版。

## 本機、部署與 ZIP

預設寫入同層 `VirtualRoomServices/Delivery/<environment>/policy.json`。模擬發行時可使用下列命令指定另一個政策目錄。瀏覽器無法任意改寫輸出路徑。

```powershell
node tools/admin.cjs --out ./feed --delivery-root ./output/delivery
```

請保護工作站與政策目錄寫入權限。保持發行中心的本機網址私密。遊戲目錄有發布者簽章，核准狀態則由政策檔的寫入權限控制。工具只寫到本機，不會上傳。遠端使用私有物件儲存時，先同步相符區塊與清單，再將政策放到服務設定指定的位置。請勿公開遊戲來源目錄、政策、帳戶服務資料或簽署私鑰。含有 `LocalAccounts/` 的舊封裝僅供本機 development 測試。任何雲端部署前先重建乾淨客戶端。

開啟 `gameDelivery` 後，「發行 ZIP」僅輸出啟動器，遊戲本體由玩家登入後按需下載。帳戶服務及物件來源若設定為回環位址，該 ZIP 僅適用於開發機。正式版請先配置 HTTPS 帳戶服務、獨立的啟動器更新來源及私有物件來源。

## CLI example

Run from the launcher project. Substitute an actual signed build and matching product ID. This example writes an isolated policy outside the feed. Repeat the command with `stopped` or `withdrawn` for that approved build to change availability. Use `active` to restore it.

```powershell
node tools/delivery.cjs --source ./feed --public-key ./publisher.pem --policy ./output/delivery/development/policy.json --environment development --product myvirtualroom --os windows --arch x64 --channel development --build 20261215 --status active
```

The desktop admin uses the same checks. Select a game, environment, signed release and CPU, then confirm by typing the game ID. Stopping sales keeps access for existing holders. Withdrawal denies new authorizations for that target. Already issued URLs can remain usable until expiry. Publish a higher build to roll back content. Approvals require a verified catalog and write access to the policy directory. Use the same public key on the server. Upload private content before deploying the policy. Keep the game feed and operator files private. In private mode the ZIP includes only the launcher. A loopback endpoint is for local testing.
