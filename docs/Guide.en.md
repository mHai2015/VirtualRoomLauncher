# VirtualRoomLauncher user guide

**1.0.0** · Windows development build and desktop previews · 2026-12-18

## Install and play for the first time

Use the Windows x64 development package that includes `feed/`. The steps assume a listed game. See page 4 for delisted titles. Allow about 2 GB of free space for installation and update staging.

![The library shown with example data in the 1.0.0 interface.](figures/Library-en.png)

1. **Start the launcher.** Keep `dist/` and `feed/` side by side. Run `dist/win32-x64/VirtualRoomLauncher.exe`. Players do not need Node.js or Unreal Editor.
2. **Choose a language.** English is the default. To switch to Traditional Chinese, open **Settings → Language → 正體中文** and close the dialog. This affects only the launcher.
3. **Find the game.** In **All games**, search for `MyVirtualRoom`. Select **My Virtual Room** and click **Install**. To control when the game updates, read the next page first.
4. **Play.** Wait for installation and automatic updates to finish. Confirm that **Installed version** reads `0.2.0-dev` and click **Play**. Sign in and select a character inside the game.

> **Only have the source code?** A source checkout excludes `dist/` and `feed/`. Obtain the complete development package. Developers can follow the build and publishing steps in the system design.

---

## Choose when to update

The development package installs the base game, `0.1.0-dev`, then offers `0.2.0-dev`. The version in the lower left, `1.0.0`, belongs to the launcher itself.

![With automatic game updates off, the main button updates the game and starts it.](figures/Update-en.png)

| Goal | Action and result |
| --- | --- |
| Install the latest game | Leave **Settings → Automatically update games** on. After installing the base, the launcher applies the update. Click **Play** when ready. |
| Keep the base for now | Turn off **Automatically update games** before installation. The version field will show the installed and available versions. |
| Update only | Click **Update**. The launcher stays open without starting the game. |
| Update and start | Click **Update & play**. The launcher starts the game after a successful update. If the update fails, it stays open. |

> **Play still checks for updates.** Even with automatic updates off, clicking **Play** refreshes the catalog. A known newer build must finish installing before the game can start.

### Pause or cancel a transfer

![The transfer bar shows Resume and Cancel transfer. Progress is illustrative.](figures/Paused-en.png)

Click **Pause**, then **Resume** to continue. The **×** on the transfer bar cancels the task. Starting the same release again checks and reuses completed blocks. Progress includes local data reuse. A paused task still occupies the single transfer slot.

---

## Settings, repair and removal

Open **Settings** at the top right or select the launcher version at the bottom left. Both automatic update switches default to on and operate independently. **Game library location** shows the folder used on this computer. It is read-only.

![Settings with the start of the example library path omitted.](figures/Settings-en.png)

### Update the launcher

The launcher checks at startup, every 30 minutes and when you click **Check for updates**. A manual check can trigger enabled automatic updates. An active game delays automatic launcher updates.

To update manually, save your progress and close all games. In **Settings**, click **Check for updates**, then **Update & restart** if available. If the status is **Up to date**, no action is needed. The supplied local catalog contains no additional launcher release.

### Manage an installed game

![Select an installed game to access this menu beside the main button.](figures/Manage-en.png)

Close the game and wait for other transfers to finish. Select the game and click **⋯** beside its main button.

- **Verify & repair** rebuilds game files. If the source offers a newer release, repair can also upgrade the game.
- **Uninstall** asks for confirmation. Select **Cancel** to keep the game. Confirming removes managed game files and keeps `myvirtualroom/userdata/`. Removal cannot be paused once it starts.

> **Before moving or clearing a library**, back up player data under **Game library location**. Removing the game does not delete your game account.

---

## Platforms and troubleshooting

### Choose a package

| Platform | Start in the distribution's `dist/` folder |
| --- | --- |
| Windows x64 | Run `win32-x64/VirtualRoomLauncher.exe`. Keep the original folder layout. Install compatible listed games. |
| macOS · Apple Silicon | Extract `VirtualRoomLauncher-darwin-arm64.zip`, preserving framework links. Open `VirtualRoomLauncher.app`. |
| macOS · Intel | Use `VirtualRoomLauncher-darwin-x64.zip`. Follow the same steps as for Apple Silicon. |
| Linux x64 | Extract `VirtualRoomLauncher-linux-x64.zip` with executable permissions intact. Run `./VirtualRoomLauncher` as a regular desktop user. |

The macOS and Linux previews include a catalog snapshot. No native game is supplied for either platform. The macOS preview lacks production signing and notarization. If the OS blocks launch, request a verified build from the publisher.

### What to check first

| Symptom | Next step |
| --- | --- |
| No matching games | Return to **All games**. Clear the search or click **Show all games**. Ctrl+F or Cmd+F selects the search field. |
| Delisted or archived | Installed copies remain playable. Updates, repair and new installs stop. If you uninstall, wait for relisting to reinstall. Archiving leaves player saves in place. |
| Offline | Check that `feed/catalog.json` and the source files are accessible. For a remote feed, check connectivity. Click **Check for updates**. The cached catalog cannot supply missing update files. |
| Buttons disabled | Look for a check, active or paused transfer, or running game. Finish or cancel the task, or exit the game normally. |
| Not enough space | Free space on the library drive and retry. The old version stays in place while the new one is assembled. |
| Damaged files or launch failure | Check the source and use **Verify & repair**. If a signature or hash error persists, keep the message and contact the publisher. |
| Previous launcher restored | The new build failed to start. Check **Settings** for the current version and report the failed version and operating system. |

Include the platform, launcher and game versions, last action and error message in a support request. Hide account names, personal paths and sign-in details.
