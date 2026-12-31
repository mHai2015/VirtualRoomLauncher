# VirtualRoomLauncher system design

**1.0.0** · Application build 1 · Source baseline `e500f94` · 2026-12-18

## Architecture and release scope

VirtualRoomLauncher distributes standalone games including MyVirtualRoom. The publisher prepares game and launcher releases. Each client selects a compatible build from the library. The game handles sign-in, character selection and saved progress.

**Publisher** → **Signed catalog** → **Launcher** → **Game process**

### Component responsibilities

| Component | Responsibility and handoff |
| --- | --- |
| [app/contracts](../app/contracts/) | Pinned release v1 rules and shared endpoint and manifest validation. |
| [publishing](../publishing/README.md) via `tools/publish.cjs` | Reads a packaged client and writes chunks, manifests and a signed catalog locally. Deployment is a separate step. |
| `bootstrap.cjs` and `runtime.cjs` | Acquire the single-instance lock, read configuration and the public key, verify updates and select the application to run. |
| `app/main.cjs` and `app/preload.cjs` | Create an isolated window, check the sender of each IPC call and expose library state to the interface. |
| `app/library.cjs` | Selects releases, schedules work and tracks installed builds and game processes. Gives eligible launcher updates priority. |
| `app/feed.cjs` and `app/installer.cjs` | Read local or HTTPS objects, check content, assemble files and clean up managed releases. |
| `ui/` | Presents search, installation, progress and management controls in English and Traditional Chinese. |

### What ships today

- **Windows x64** uses the local `development` channel. The two example builds are available for installation only while listed. Players need no development tools.
- **macOS arm64, macOS x64 and Linux x64** have preview ZIPs with a signed catalog snapshot. Native game builds, on-device acceptance and production signing are pending.
- The public HTTPS feed, launcher single sign-on and Steam or Epic installation management are outside this release. Each store manages its own installations.

> **Maintenance rule**　The game, the launcher application and the bundled Electron shell have separate release paths. A game update can ship without rebuilding the launcher.

---

## Window, state and scheduling

The main process owns filesystem operations and process creation. Electron 45.7.0 loads `room://launcher/index.html` with sandboxing and context isolation enabled and Node integration disabled. The main process checks the window, top-level frame and URL, and blocks navigation and new windows.

**Renderer** → **Preload bridge** → **Main process** → **Library**

| Renderer call | Main process behavior |
| --- | --- |
| `state()` | `room:state` returns games, launcher, platform, channel, path, settings, job and errors. The interface polls roughly every 550 ms. |
| `ready()` | After the first successful state read and render, `room:ready` confirms the application is usable and triggers a catalog check. |
| `action(name, id, value)` | `room:action` routes requests such as `install`, `play`, `repair` or `updateLauncher`. Update preferences accept booleans. |

### How work is selected

1. Startup, a 30-minute timer and manual checks invoke `check()`. A check or job already in progress prevents another check. On failure the client keeps the verified catalog and reports offline status.
2. A higher launcher build takes priority when automatic launcher updates are on, no game is running and that build has not failed. Otherwise, eligible idle games update in sequence if allowed.
3. Transfers share one global slot. A paused job keeps it. Cancellation frees it. A running game locks management of that game. Updating the launcher requires all games to be closed.

### Where state lives

The library root is `app.getPath("userData")/library/<channel>/`. Settings shows the actual location. Each channel has its own directory.

| Location | Contents |
| --- | --- |
| `preferences.json` | `autoGame` and `autoLauncher` default to true. The UI language lives separately in localStorage as `vr-language`. |
| `catalog.json` | Last verified catalog. Its signature is checked again at startup. |
| `<id>/active.json` | Release folder name, Base64 manifest and signed catalog. Used to reconstruct the installed list after a restart. |
| `<id>/running.json` | The game PID. The launcher checks whether it still exists after restart. |

---

## Catalog and build selection

The publisher creates three layers of release data. `launcher.json` identifies the source, channel, bundled version and build. The host platform is detected at startup. Installation choices come from the verified catalog.

**catalog.json** → **Manifest** → **4 MiB chunks** → **Verified files**

| Object | Contract and verification |
| --- | --- |
| `catalog.json` | Contains `payload` and `signature`. The bundled `publisher.pem` verifies the Ed25519 signature over the UTF-8 bytes of `JSON.stringify(payload)`. The payload schema is 1. |
| `games[].releases[]` | A release has a platform, channel, build, version, base flag, size, manifest path and SHA-256. Game IDs are unique. Within a game, the platform, channel and build form a unique key. |
| `manifests/<sha256>.json` | Hash the raw bytes, then match ID, platform, channel, version, build and total file size. The manifest must include the `entry` file. |
| `chunks/<sha256>` | Each file records ordered chunk hashes, relative path, size, file hash and executable flag. Chunks are 4 MiB except for a potentially shorter final block. Identical content shares a source object. |

### Example · Windows development feed

| Role | Game version | Build | Files | Total bytes |
| --- | --- | --- | --- | --- |
| Base | `0.1.0-dev` | 20261207 | 72 | 761,308,564 |
| Latest | `0.2.0-dev` | 20261215 | 72 | 829,065,218 |

Filter by `id + platform + channel` and sort by descending numeric build. The version string is for display. First install uses the marked base or the latest release if none is marked. Upgrades require a higher build. The platform field does not select a CPU architecture. Use separate channels when distributing architecture-specific games.

> **Transport limits**　Use a local directory or a direct HTTPS directory without redirects. Catalogs are limited to 4 MiB and manifests to 64 MiB. HTTPS catalog requests time out after 10 seconds with no retry. Manifests and chunks allow three attempts of up to 60 seconds each.

---

## Install, repair and play

Each game has an `<id>/` directory under its channel. The previous release stays in place during assembly. Cleanup starts after the active installation record changes.

**Select build** → **Stage and verify** → **Switch record** → **Clean up**

### Write order for one release

1. **Prepare staging.** Validate paths, sizes and hashes. Reject duplicate file names and file-directory conflicts. Derive `staging/<24hex>/` from the manifest and check available space.
2. **Assemble blocks.** Check the same offset in staging first. Next try the same path and offset in the previous managed release. Fetch only missing blocks, checking their length and hash before writing.
3. **Verify each file.** Read it back and compare SHA-256. After a pause or interruption, restarting the same manifest checks completed blocks again. Progress includes locally reused data.
4. **Commit.** Move the assembled directory into `releases/<24hex>-<12hex>/`. Write a temporary file and rename it over `active.json`. Update memory and clean up the old release. Failures before the switch leave the previous installation selected.

### How much can this update reuse?

With an intact base and no staged data, 33 of the 256 blocks in the newer Windows manifest match the old files at the same offsets. That reuses 58,336,047 bytes. The source still supplies 770,729,171 bytes plus metadata. Moving content between offsets can reduce reuse. Disk space must still accommodate the assembled release.

### Operation differences

- **Play** refreshes the catalog and updates first if a newer build is known. Missing update blocks can prevent play while the source is offline.
- **Launch** checks the real path and SHA-256 of the entry executable, then starts it with `shell: false`. Only `myvirtualroom` receives `-UserDir=…/myvirtualroom/userdata`. Other files are verified during assembly or repair.
- **Repair** rebuilds the latest applicable release. **Uninstall** removes files tracked by the installation inventories and preserves player data. Players have no control for reverting to an older game build.

---

## Launcher updates and recovery

The reserved ID `launcher` stays out of the game list. The publisher builds an application payload from `app/` and `ui/`. On every start the bundled shell selects a usable version before loading application code.

**pending.json** → **trial.json** → **ready()** → **active.json**

### When a new build becomes active

| Stage | Expected path | Failure path |
| --- | --- | --- |
| Stage and restart | Verify files, write `launcher/pending.json` and relaunch. | Keep the existing application. Check the source and disk before retrying. |
| Select | Verify the active record. Rename pending to `trial.json`. The candidate build must exceed the current build. | If the active install is invalid, use the bundle. Mark an invalid candidate as failed. |
| Load | Check every file. Require `app/main.cjs` and `ui/index.html`. Reject extra, missing or altered files and links. | Reject unverified code before loading it. |
| Confirm | The trial has 30 seconds to read state, render and signal `ready()`. Rename trial to active and clear the timer. | A startup exception or timeout triggers relaunch. After a crash, the next start handles any abandoned trial. |

A leftover `trial.json` becomes `failed.json`. The last usable version remains available. Scheduling skips automatic retries of that failed build. A manual retry remains possible. Readiness covers startup only. Later functional defects require another release.

### Choosing a delivery method

| Change | Delivery method |
| --- | --- |
| Interface, main process, library, download or installation logic | Run `npm run payload` to create `dist/payload/`. Publish with a higher launcher build. |
| Electron, `bootstrap.cjs`, `runtime.cjs`, public key, bundled source or channel | Package and deliver the complete desktop client. A public key change requires clients to receive a shell that trusts the new key. |

> **Release identity**　The delivered launcher is 1.0.0. A previous 1.0.0 to 1.0.1 restart test used a separate test source. The bundled local game catalog does not offer that update.

---

## Build and publish a test release

Run these commands at the launcher source root with Node.js 22.12 or later and npm. To use `npm start`, supply a valid `launcher.json`, public key and accessible source.

```sh
npm ci
node node_modules/electron/install.js
npm test
npm start
```

### Choose the output

| Command | Purpose |
| --- | --- |
| `npm run bundle` | Package for the host OS and architecture. Preserve and move any existing output of the same name first. The Windows development package uses the original relative `feed/` location. |
| `npm run payload` | Create only `dist/payload/` for an application self-update. |
| `node tools/bundle.cjs --shell` | Create `dist/shell/` for cross-platform previews. Run `tools/portable.py` with Python 3.11 or later and matching official Electron ZIPs. |

### Prepare an isolated game feed

This **PowerShell example** assumes a test package in `releases/Windows` and a test signing key paired with the client's public key. It writes a separate `preview-feed`. The CLI defaults to `stable`, so the example selects `development` explicitly.

```powershell
node tools/publish.cjs publish `
  --key ../release-keys/signing.pem --out preview-feed `
  --id myvirtualroom --title MyVirtualRoom `
  --platform windows --channel development `
  --source ./releases/Windows `
  --entry MyVirtualRoom/Binaries/Win64/MyVirtualRoom.exe `
  --version 0.1.0-dev --build 20261207 --base
```

Repeat with the newer package, version `0.2.0-dev` and build `20261215`, omitting `--base`. Point `source` in a separate test client at `preview-feed`. Confirm the channel and public key match.

> **Publisher responsibility**　Keep private keys outside the launcher, feed and game package. Generate keys only for a new publisher environment. Reuse the signing key for an existing release line.

---

## Deployment and acceptance

### Exercise launcher self-update

Use the test environment from the previous page. Prepare updated `app/` and `ui/` files, then run these PowerShell commands. Start the test client on a lower application build.

```powershell
npm run payload
node tools/publish.cjs publish `
  --key ../release-keys/signing.pem --out preview-feed `
  --id launcher --title "Virtual Room Launcher" `
  --platform windows --channel development `
  --source dist/payload --entry app/main.cjs `
  --version 1.0.1 --build 2
```

### Deployment order

1. Keep source and output directories separate. The game publisher accepts regular files and directories. Prepare linked macOS frameworks separately and validate on the target system.
2. Use one writer per feed. The `.publish.lock` file prevents concurrent publishing. A game, platform and channel combination cannot reuse a build. An upgrade needs a higher build.
3. The CLI writes local files. For HTTPS, upload `chunks/` and `manifests/` first. Verify direct access, then switch the signed `catalog.json` last. Retain objects referenced by older manifests.

### Acceptance checklist

| Check | Expected result |
| --- | --- |
| `node --test test/*.test.cjs` | The installer, library and publisher suites pass. They cover verification, resumption, installation switching, publishing and recovery. |
| First install with game auto-update off | Stops at the base. Both update actions appear. **Update** alone does not launch the game. |
| Interruption, corrupt test block or low space | Staged data is checked again. Failure before commit leaves the current installation selected. |
| Trial never signals readiness | The next start selects a working version. Automatic checks skip that failed build. |
| Run, exit and uninstall | The running title is locked. Player data survives confirmed removal. |

Examples describe 1.0.0. Production macOS, Linux and store releases still require native game validation, platform signing, distribution checks and on-device installation tests.

---

## Archiving and restoring a delisted game

Run `node tools/admin.cjs` on the publishing machine. The console opens read-only. A write checks the signing identity, catalog revision and game ID. Both the console and CLI use `publishing/publish.cjs` for locking and signing and `publishing/game-archive.cjs` for transfers.

**Listed** → **Delisted** → **Archived** → **Restored, still delisted**

### Catalog states

| State | Catalog and storage |
| --- | --- |
| Listed | The title is in `payload.games`. Compatible clients can install, update and repair it. |
| Delisted | `unlist` moves the record to `payload.unlisted`. The feed retains the files. Installed copies remain playable. |
| Archived | `archive` adds `archive.folder` and `createdAt` to the record. The absolute local path stays private. Restoration is required before relisting. |

### Transfer and cleanup

1. Acquire `.publish.lock` and reread the signed catalog. Validate every release manifest of the target and other locally retained games, including the launcher. Abort if shared references cannot be determined.
2. Create a unique child in the selected directory. Include all platforms, channels and historical builds. Deduplicate by SHA-256, read back each copied object and write a signed `archive.json`. Cross-drive transfers follow the same sequence.
3. Switch the signed `catalog.json` before removing exclusive source files. Report cleanup failures. An interruption can leave a `.partial` folder or extra copies. Use the signed catalog to determine the current state.

### Restoration and deployment

Select the folder containing `archive.json` for `restore`. The publisher verifies the signature and matching catalog record, copies missing objects back, checks existing objects and retains the external archive. Use `relist` separately to resume distribution. See `docs/ReleaseAdmin.en.md` for the illustrated workflow.

> **Backups**　Keep the current signed catalog, complete archive and a separate private key backup. Transfers affect local release storage only. Schedule website synchronization separately and protect files needed by active downloads. Player saves stay in place.
