# VirtualRoomLauncher 1.2.0 · 私有下載 / Private game delivery

Windows 遠端玩家包請使用 [Windows 遠端發行](WindowsRemoteRelease.md)，將啟動器公開更新目錄和遊戲私有下載分開。

**1.3.0**　另需配置遊戲專服位址及登入模式，詳見 [單點登入 / SSO](SingleSignOn.md)。下列操作說明適用於 P1 交付流程。

## 開發測試

同層 VirtualRoomServices 需要 `delivery.json`。首次請看服務專案 `Delivery.md`，準備 Python 3.11+ 與 Node.js 22.12+，用 [發行中心](DeliveryAdmin.md) 核准發行版本。一般帳戶服務和啟動器均為 P1 才能建立私人下載工作階段。

1. 雙擊服務專案的 `Start/Windows/Start-Services.cmd`，再開啟 `dist/win32-x64/VirtualRoomLauncher.exe`。
2. 登入、加入免費遊戲或讓管理員授權。即使簽署目錄有更新版本，玩家只會安裝當前環境、產品、平台、架構和頻道的核准版本。
3. 安裝、更新和修復會檢查可重用區塊。暫停或連線中斷後可以重試。完整性檢查失敗不會切換至新版本。切換帳戶後舊下載不會自動進入遊戲。
4. 發行中心可設定停售或硬下架。請見[環境及生命週期操作](DeliveryAdmin.md)。若授權不可用，先核對產品映射、帳戶資格、核准 Build、簽署公鑰和網域設定。已安裝的程式檔可以從裝置管理移除。

## 設定來源

- `source` 是發行工具的本機遊戲來源。P1 玩家端不會回退至這個位置。
- `accountServer` 是平台帳戶來源。遊戲授權、個人庫和下載工作階段皆由此取得。
- `gameDelivery.environment` 必須與服務及政策相同。開發設定指向 127.0.0.1:8765。切換連接埠時同時更新本機 `objectOrigin`。私有桶模式填入 R2 的 HTTPS 來源，不含桶名或路徑。
- `launcherSource` 為獨立的公開 HTTPS 更新目錄，只能包含 launcher 的簽署發行資料。本機 development 設為 null 時跳過自我更新。其他環境建立玩家 ZIP 時需指定該來源。

以下為格式示例。發行前換成真實 HTTPS 網域，在各環境分開設定。

```json
{
  "source": "feed",
  "channel": "stable",
  "version": "1.2.0",
  "build": 3,
  "accountServer": "https://accounts.example.org",
  "launcherSource": "https://updates.example.org/launcher/",
  "gameDelivery": {
    "environment": "production",
    "objectOrigin": "https://<account-id>.r2.cloudflarestorage.com"
  }
}
```

## 獨立發行與打包

在乾淨的建置目錄產生啟動器更新。將下例的金鑰路徑換成發行機上的配對私鑰。不同平台分別發行。下一次發行請增加版本及 Build。只把專用更新目錄的已簽署發行資料部署到 launcherSource，先部署不可變物件，最後部署 catalog.json。不可複製私有遊戲 feed 或簽署金鑰。

```powershell
node tools/bundle.cjs --payload
node tools/publish.cjs publish --source dist/payload --out dist/launcher-feed --key <private-key-path> --id launcher --title VirtualRoomLauncher --platform windows --channel stable --build 3 --version 1.2.0 --entry app/main.cjs
```

雙擊 `Start/Windows/BuildRelease.cmd` 或使用發行中心。私有下載 ZIP 只附啟動器、發行公鑰和公開連線設定，不附遊戲。發行前應在各平台測試 HTTPS、程式簽章、更新及玩家端解壓。含本機網址的 ZIP 只能在同時運行服務的開發電腦測試。舊版本的離線 ZIP 不會自動升級為受控下載，請改用完整新版本。遊戲內仍需登入，P2 再整合跨程式登入。

## English

Start the paired P1 service using delivery.json and a verified policy. Sign in, claim a free title or receive access, then install the exact approved version. The launcher requests missing objects in batches of up to 32, validates each object and switches only after successful verification. A stopped sale retains existing rights. Withdrawal prevents new grants for that release. Previously issued URLs can remain valid for five minutes.

The private ZIP excludes game files. Replace development loopback URLs before external distribution. Pin the account origin and the object origin separately. Publish only signed launcher updates to launcherSource. The service project contains the R2 upload and budget guide in Delivery.md. See [operator controls](DeliveryAdmin.md).
