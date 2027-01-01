# Virtual Room release management

The [publishing module](../publishing/README.md) reports the local policy. Confirm the active build on the service separately. Use `--delivery-root` with an isolated candidate directory when preparing a remote rollout. A service watching the same file may apply changes on reload.

[繁體中文](ReleaseAdmin.zh-Hant.md) · [CLI reference](Publishing.md) · [Player guide](Guide.en.md)

The release console manages games in the independent Virtual Room Launcher. Keep the existing MyVirtualRoom feed and signing identity. Give each new title a unique ID. Adding a second game to the same feed requires no launcher rebuild.

![Catalog, release history and listing controls](figures/Admin-catalog.png)

The console labels are in Traditional Chinese. The examples show a test catalog, an illustrative folder path and a fictional game named Sky Harbor.

## Open the console

For routine operations, use [VirtualRoomAdmin](../../VirtualRoomAdmin/README.md) via your platform's `Start-Admin` script. This guide covers the advanced web console.

1. Install Node.js 22.12 or later on the publishing machine. On Windows, macOS or Linux, run `npm run admin` or `node tools/admin.cjs` from the VirtualRoomLauncher root. The console uses Node's built-in modules.
2. Keep the terminal open. If the browser does not open, use the full URL printed in the terminal on the same machine. It contains a session credential. Keep it private. The server listens only on `127.0.0.1`.
3. Check the destination at the bottom of the page. The current Windows development build reads the project's `feed` and the `development` channel. Use **全部** (All) to check both `myvirtualroom` Windows builds, including delisted and archived entries. If the catalog is unexpectedly empty, check the location and restore `catalog.json`, `manifests/` and `chunks/` before publishing. Git excludes the feed.
4. The console opens read-only. Click **選擇發行私鑰** (Choose signing key) in the lower left. Select the Ed25519 private key matching `publisher.pem`. The development picker starts in the sibling project's `MyVirtualRoom/Saved/LauncherPrivate/` if available. Keep a protected backup outside the repository, public feed and game packages. Generating a new key will not unlock an existing catalog.

Linux file dialogs require a graphical desktop and Zenity. If native pickers are unavailable, pass the signing key path at startup and type the package and entry paths manually. Replace the example path with your own. Use `--no-open` to suppress browser launch.

```sh
node tools/admin.cjs --key "../release-keys/signing.pem" --no-open
```

## Add a game

Test a complete packaged client on its target platform first. Include its runtime dependencies, PAKs and assets. Exclude server builds, accounts, credentials and personal saves. The file filter skips some development files but cannot inspect PAK contents.

Click **新增遊戲** (Add game) in the upper right.

| Field | Example | Rule |
| --- | --- | --- |
| 遊戲名稱 / 遊戲簡介 | Sky Harbor | The title and description apply across platforms and channels. |
| 遊戲 ID | `sky-harbor` | Use a unique, permanent ID of up to 64 characters. Start with a lowercase letter or digit. Subsequent characters can also include `-` or `_`. Avoid Windows device names, `launcher` and the existing `myvirtualroom`. |
| 平台 / 頻道 | Windows / `development` | Match the player's OS and configured channel. Publish native builds separately for Windows, macOS and Linux. |
| 顯示版本 / Build | `1.0.0` / `1` | Version is a label. Build determines update order separately for each game, platform and channel. |
| 設為此平台與頻道的首次安裝版本 | Checked | Sets the version offered for a fresh install. Without a designated base, the latest build is installed. |
| 封裝目錄 | `D:\Releases\SkyHarbor\Windows` | The complete distribution folder. Keep it separate from the feed. |
| 啟動檔 | `SkyHarbor/Binaries/Win64/SkyHarbor.exe` | Use **瀏覽** (Browse) to select the executable inside the package. The console calculates its relative path. Omit arguments, shell commands and shortcuts. |

![Add game form](figures/Admin-form.png)

1. Select **檢查封裝** (Check package). Review the ID, platform, channel, build, entry point, file count, total size and destination. **返回修改** returns to the form. The preview writes nothing to the feed.
2. Click **確認發佈** (Confirm publication). Keep the package unchanged and the terminal open while the tool hashes, chunks and signs it. The catalog switches after the new chunks and manifest are ready. Multiple games can share identical chunks.
3. In a launcher using that feed, select **Check for updates**, search for Sky Harbor, then install, launch, quit, uninstall and reinstall it. Check that MyVirtualRoom is still available. New games should keep saves outside versioned installation folders. Only MyVirtualRoom receives the launcher's `-UserDir` argument.

## Update or add a platform

Select the game and click **發佈新版本** (Publish new version). The ID is locked. For a Windows development update, enter `1.1.0`, Build `2` and the complete new package. Review and confirm. Check the base option again if fresh installs should start on Build 2. Keeping Build 1 as the base lets new players install that build and update according to their preferences. Existing players are offered the higher build.

For another OS, use the same game and choose the target platform and its native executable. A new combination can start at Build 1. An example macOS entry is `SkyHarbor.app/Contents/MacOS/SkyHarbor`. Only regular files and directories are supported. Resolve framework symlinks during native packaging, before signing. Complete platform-specific signing, notarization and device testing separately.

## Delist or restore

Select the game and click **下架遊戲** (Delist game). Check the title, release count and destination. Enter the exact ID, such as `sky-harbor`, and select **確認下架** (Confirm delisting). This affects **every platform and channel** for that ID.

![Delisting confirmation with an exact game ID](figures/Admin-unlist.png)

| Player state | Effect after the next successful catalog refresh |
| --- | --- |
| No installation | The title disappears. New installs stop. |
| Already installed | Play and uninstall remain available. Updates and repairs stop. Reinstallation must wait for relisting. |
| Offline, cached catalog or active transfer | A cached listing or active download can remain usable until refreshed or completed. |

For an archived title, restore its files first as described below. To relist a local title, select **已下架** (Delisted), choose the game, click **重新上架** (Relist), retype its ID and click **確認重新上架**. The publisher verifies every retained manifest and referenced chunk before restoring the releases. Relist the title before publishing new builds.

Archived entries remain readable in the signed `payload.unlisted` array. Delisting preserves files, metadata and existing copies. Leave shared chunks in place. Enforce any download restrictions or license revocation through the delivery and entitlement services.

## Move a delisted game to an archive directory

This operation covers **all builds, platforms and channels** for one title. It leaves the original packaged client, installed copies and player saves untouched. Delisting alone is enough to suspend new installs. Archive the game when you also need to move its release files to other storage.

1. Confirm delisting and let existing downloads finish. Allow enough space for all manifests and chunks, including data shared with other titles. Back up the full feed and keep a separate protected key backup.
2. Under **已下架** (Delisted), select the title and click **遷移存檔** (Move to archive). Select the original signing key if prompted.
3. Use **瀏覽** (Browse) to pick the **parent directory**, or type an absolute path such as `E:\GameArchives`. Keep the archive and feed separate. Neither can contain the other. Verify the source, enter the exact game ID and click **確認遷移**. Changing the destination clears the confirmation.

![Choose an archive parent and confirm with the game ID](figures/Admin-archive.png)

4. Wait for completion and record the full path. Each move creates a unique `<game-id>-<UUID>` directory with a signed `archive.json`, `manifests/` and `chunks/`. Keep these together if moving the archive to another disk. Back up the updated `feed/catalog.json` and store the private key separately.
5. Under **已封存** (Archived), check the folder name, timestamp and builds. The signed catalog records only the archive folder name and timestamp for storage, keeping the full local path private. After verification and catalog commit, the publisher removes only exclusive files. The launcher, listed games and other locally retained delisted titles keep their shared chunks. Space reclaimed can be smaller than archive size.

![Archived title showing its retained builds, date and folder name](figures/Admin-archived.png)

### Restore without relisting

In **已封存** (Archived), select the title and click **從存檔還原** (Restore from archive). Choose the **child directory that directly contains `archive.json`**. It can be on another drive. Enter the ID and click **確認還原**. The publisher matches the signed archive to the catalog record, validates the manifests and chunks, and copies them back into the feed. It retains the external archive. The game remains **已下架** (Delisted) until you verify the builds and explicitly relist it. Restoration requires the matching catalog entry and signing key. Importing into a blank feed is unsupported.

![Select the folder containing archive.json to restore the game](figures/Admin-restore.png)

### Interrupted operations

| Symptom | Action |
| --- | --- |
| Disk full or write failed | Wait for the job to stop and refresh. Before the catalog switch, the feed keeps its original files. Correct the issue and retry. A `.partial` or unregistered folder is insufficient for restoration. |
| Cleanup warning after commit | Protect the archive first. Check open files, permissions and disk access. To repeat cleanup, restore and archive again, then record the new folder. Avoid manually deleting shared data. |
| Failed verification or wrong archive | Check the folder name and public key. Recover the matching complete folder from a trusted backup. A failed restore leaves the game archived for retry. |

## Distribute changes and close the console

Choose **發行 ZIP** (Release ZIP) at the top right. Check the platform, channel and compatible games. Select offline or online delivery and click **產生 ZIP** (Build ZIP). Read-only access is sufficient. Windows publishers can also double-click [Start/Windows/BuildRelease.cmd](../Start/Windows/BuildRelease.cmd) for the configured source. See the [illustrated ZIP guide](ReleaseZIP.en.md).

- **Shared local feed** — Refresh the launcher. Copies distributed as independent snapshots do not follow changes to the original folder.
- **HTTPS deployment** — Synchronize the complete current feed to a controlled staging directory first. Start the console with `node tools/admin.cjs --out "../release-stage/feed"`. Publish locally, upload `chunks/` and `manifests/`, verify access and switch `catalog.json` last. Revalidate the catalog cache. Delisting also requires deploying the new catalog. Retain old objects for restoration and existing transfers.
- **Keep archives private** — This operation moves local files only. Exclude archive storage from public uploads and avoid mirror jobs that delete remote objects. Preserve the latest signed catalog with its archive records when reconciling an older website copy.
- **Moving to HTTPS for the first time** — Set `source` and `channel` in `launcher.json`, then rebuild and distribute the launcher as described in the [publishing reference](Publishing.md). Previously delivered clients keep their bundled settings. This console does not upload files or submit listings to Steam or the Epic Games Store.
- **Close** — Wait for all work to finish. Click **鎖定簽署** (Lock signing), then press `Ctrl+C` in the terminal. Closing the browser tab leaves the service running.

## Troubleshooting

| Symptom | Action |
| --- | --- |
| A build is missing | Check the source, public key, platform and channel. Verify the final catalog deployment and refresh from an online client. |
| The review expired or files changed | A review is single-use and expires in ten minutes. Stop competing writes, refresh and check the package again. File content hashes are generated during publication. |
| Key mismatch or invalid signature | Recover the original signing key and a trusted feed backup. Avoid hand-editing the signed JSON. |
| The feed is locked | Wait for the other job. After an abnormal exit, verify that all publisher processes have stopped before handling a stale `.publish.lock`. |
| Restoration failed | Restore missing or damaged manifests and chunks from a trusted backup before retrying. A failed verification leaves the game delisted. |

Run `node --test test/*.test.cjs` from the launcher root. The automated tests use isolated feeds and temporary keys to exercise creation, updates, delisting, relisting, installed copies and failure handling. Test actual packages on each target OS before distribution.
