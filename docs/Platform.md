# 平台帳戶與遊戲庫 / Platform accounts and library

**1.2.0**　私有下載設定請見 [P1 操作與設定 / Private delivery](PrivateDelivery.md)。以下為 P0 歷史設定，P1 需要配對的服務與核准政策。

VirtualRoomLauncher 1.1.0 · VirtualRoomServices SQLite v3 · P0

## 本機測試

1. 若有舊資料庫，先停止服務並備份。啟動配套的 VirtualRoomServices 和新版 AccountAdmin。資料庫首次升級會將已開通遊戲轉成授權，保留角色。同一使用者只要一個平台帳戶。
2. 開啟 `dist/win32-x64/VirtualRoomLauncher.exe` 或在安裝依賴後使用[對應平台的開發捷徑](../Start/)或執行 `npm start`。登入頁右上角切換語言。透過系統瀏覽器註冊、登入或重設密碼，完成後回到原視窗。等待時間上限三分鐘。關閉瀏覽器後可在啟動器取消。
3. 新帳戶的個人庫預設為空。可在 Windows x64 的 development 頻道領取 MyVirtualRoom，或由營運人員在本機 AccountAdmin 的「遊戲庫授權」指定遊戲與期限。按「檢查更新」重新整理。選擇商品時會同時核對服務端權限及啟動器簽章版本。
4. 右上角可切換帳戶或登出。先結束遊戲。共用電腦建議取消「保持登入」。當無安全儲存後端時，重開須重新登入。設定中的「此裝置」可卸載所有帳戶共享的程式檔，保留各自的資料。MyVirtualRoom 的新 `-UserDir` 由服務、頻道、帳戶與遊戲分隔，舊版共用資料不會自動歸屬給第一位登入者。
5. 忘記密碼時由管理員先確認身分，在服務主機執行 `python -B Accounts/recovery_code.py --db Data/accounts.sqlite3 --username NAME`，將一次性復原碼私下交給玩家，15 分鐘內使用。舊工作階段會在密碼重設時撤銷。

![測試帳戶遊戲庫 / Test library](figures/Platform-library.png)

## 服務與版本 / Endpoints and builds

```json
{
  "accountServer": "http://127.0.0.1:8765",
  "source": "feed",
  "channel": "development",
  "version": "1.1.0",
  "build": 2
}
```

- 修改原始碼根目錄的 `launcher.json` 後重新打包。測試現有 Windows 目錄時，設定檔在 `resources/app/launcher.json`，保留原有相對檔案來源。本機開發使用 `http://127.0.0.1:8765`，停止服務後仍保留帳戶資料。服務網址只填來源，不附加 `/v1`。開發模式外應使用已部署的 HTTPS 來源及配對的 `--launcher-origin`。公開連線 ZIP 拒絕帶本機 HTTP 設定。
- 遊戲 ID 的大小寫不可推算。以 Services 的 `products.example.json` 為例，`MyVirtualRoom` 對應 `myvirtualroom`。要發行另一款遊戲時同時維護服務端遊戲、產品映射、目標平台和簽章發行資料。後台授權不會生成遊戲檔案。資料夾或檔案缺漏時，介面仍可登入，但不能安裝缺少的版本。
- 尚未接入私有儲存或 UE 單次啟動碼。離線包包含可讀的遊戲資料和已簽目錄，禁止用來分發機密內容。現有遊戲仍需獨立登入。請以完整新版啟動器發行，僅更新舊版 payload 不會補齊 `accountServer`。對外前須重建遊戲客戶端並移除舊 `LocalAccounts/`。

## English quick start

Start the matching VirtualRoomServices instance and keep it running. Launch the new desktop build, then sign in or register through your default browser. A new account has an empty library. Claim a free title or have a local operator grant access. **Check for updates** refreshes the library. To switch accounts, close running games first. On shared devices leave **Stay signed in** off. Device management removes shared installations, preserving user data.

In `launcher.json`, set `accountServer` to the canonical HTTPS origin with no path. Loopback HTTP is for development. Configure the matching server origin and use matching product IDs, OS, architecture and channel. The game feed remains separate. For recovery, an operator verifies your identity and privately provides a single-use code valid for 15 minutes. Resetting the password revokes existing sessions.

A local game snapshot still requires an online account check. This build does not protect public file URLs or provide game SSO. Do not distribute confidential packages. Deploy a full new desktop build before using account features.

## 驗收 / Verification

- `node --test test/*.test.cjs` runs launcher tests.
- With both source repositories side by side, `node --test test/platform-integration.cjs` starts a temporary Python service on loopback. Set `VRL_PYTHON` to a Python 3.11+ executable if needed. It exercises registration, browser form exchange, three independent libraries, revocation, re-granting and sign-out. No production database is used.
