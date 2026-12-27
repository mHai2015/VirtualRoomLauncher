# VirtualRoomLauncher 開發交接

這是多遊戲桌面啟動器與發行平台。跨專案規範見 [VirtualRoom 遊戲開發與發布管理方案](../VirtualRoomServices/Docs/GameDevelopment.md)。新增遊戲前核對產品 ID、目標、遊戲入口、存檔隔離及 SSO。以本倉庫 `docs/Publishing.md`、`docs/DeliveryAdmin.md` 及 `docs/SingleSignOn.md` 為實作指引。

同層有 MyVirtualRoom 時，專案開始、每次上下文壓縮後及長回合收尾時，請遵循 ../MyVirtualRoom/AGENTS.md，先讀取其 GLOBAL_STATE.md、Docs/Tracking/HISTORY.md 及兩個工作區的實況，依進度寫回。主代理負責彙整。若遊戲位於 `../Unreal Projects/MyVirtualRoom`，依實際位置套用相同流程，從遊戲端以 `../../VirtualRoomLauncher` 找到本倉庫。

修改啟動器後在此目錄執行 `node --test test/*.test.cjs`，核對發行資料與版本。回到 MyVirtualRoom 根目錄用 `node ../VirtualRoomLauncher/tools/inventory.cjs > Docs/Tracking/VirtualRoomLauncher.json` 更新來源索引，再寫主專案交接檢查點。請用 UTF-8 儲存。若獨立取得本專案，保留驗收結果與變更說明在此專案的 docs/。

發布私鑰必須與啟動器、公開目錄及測試包分開。不要在 app/、ui/ 或更新包中放入憑證。發行前檢查操作系統、渠道及遞增的 build。裝置簽章需要在各自的發行環境完成。
