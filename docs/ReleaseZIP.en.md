# Shipping a VirtualRoomLauncher ZIP

For Windows private delivery, use the [remote release workflow](WindowsRemoteRelease.md). The ordinary ZIP command keeps the current endpoints. Do not distribute the local development package to external players.

**1.2.0** defaults to [private delivery](PrivateDelivery.md). The ZIP contains only the launcher and public settings. Older offline and online packaging modes below apply only when gameDelivery is absent.

**Since 1.1.0** all packages require an account service. Offline packages carry local game files and still check account permissions online. Replace the development loopback address with your deployed HTTPS `accountServer` before distribution. See [Platform setup](Platform.md).

[繁體中文](ReleaseZIP.zh-Hant.md) · [Manage games](ReleaseAdmin.en.md) · [Publishing CLI](Publishing.md)

On a prepared Windows publishing machine, double-click [Start/Windows/BuildRelease.cmd](../Start/Windows/BuildRelease.cmd). Wait for a success message. Send players the matching ZIP and `.zip.sha256` file from `dist/releases/`. Each build uses a unique name. The tool does not upload anything.

## Choose the delivery model

| | Offline installer | Online installer |
| --- | --- | --- |
| Source | Complete local feed | Public HTTPS feed |
| Contents | Desktop launcher, signed catalog and referenced manifests and chunks for compatible listed games and launcher updates | Desktop launcher, public key and HTTPS source URL |
| Install and update | Installs from the extracted `feed/` directory. Distribute a fresh ZIP for later releases. | Downloads from the site. Players can check for updates after you publish new games or builds. |
| Delisting | Previously delivered archives retain their snapshot | Changes take effect after the new catalog is deployed and refreshed |

The current development configuration uses local `feed` and the `development` channel. For ongoing releases without sending a new ZIP every time, prepare a public HTTPS site before distributing your first online package.

## Check eligibility and build

1. Run `npm run admin` in the VirtualRoomLauncher root to open the web console. Verify the platform, channel and listing state. If you intend to offer a delisted game again, restore it first if archived, then explicitly relist it. Follow the [release console guide](ReleaseAdmin.en.md) to add another game.
2. Every normal build requires at least one listed game matching the host platform and configured channel. An empty catalog or a launcher update alone does not qualify. Packaging needs no signing key and cannot change listing status.
3. Open **發行 ZIP** (Release ZIP). Check the OS, architecture, version, build and channel. Select the mode and click **產生 ZIP** (Build ZIP). Leave the source untouched until the result shows the path, size and SHA-256.

### Offline

![Check compatible titles before building an offline ZIP](figures/ZIP-offline.png)

The builder verifies manifests and checks chunk hashes during compression. All compatible builds of listed games and launcher updates are included. Identical chunks appear once. Content exclusive to delisted or archived games, orphan downloads, admin tools and signing keys are excluded. **The signed catalog retains metadata for delisted titles and other platforms.** Use a separate public feed if some metadata is confidential.

### Online

![Use the HTTPS directory containing catalog.json](figures/ZIP-online.png)

1. Deploy `chunks/` and `manifests/`, verify direct access, then switch `catalog.json`. Serve extensionless chunks directly without redirects.
2. Enter the public HTTPS **directory** containing the catalog, such as `https://cdn.example.org/virtualroom/`. Substitute your own site. Omit the filename, credentials, queries and fragments. Local or private addresses are rejected.
3. The builder checks only the remote catalog, its signature and compatible games. Test an actual install and update from another machine before distributing the ZIP.
4. A URL entered in the dialog applies to that build. To change the double-click default, set `source` and `channel` in `launcher.json`. With a remote source the console defaults to online packaging only. To manage a synchronized local mirror, run `node tools/admin.cjs --out "./feed"`.

## Player instructions

- Download the matching OS and architecture package from a trusted source. Compare its hash with the supplied checksum. In PowerShell, run `Get-FileHash -Algorithm SHA256 -LiteralPath ".\actual-name.zip"`.
- **Extract the whole archive** into a regular folder and enter `VirtualRoomLauncher`. Run `VirtualRoomLauncher.exe` on Windows, open `VirtualRoomLauncher.app` on macOS or run `./VirtualRoomLauncher` on Linux. Keep the contents together, including the offline `feed/` directory.
- Sign in using the system browser, claim a free game or receive access, then click **Install** to install the latest compatible build. Players do not need Node.js or Unreal Editor. The game may still require native libraries, hardware, sign-in or online services.
- For a new offline snapshot, close the previous launcher and extract the entire new ZIP into a fresh folder. The same channel and publisher identity allow the launcher to reuse the player's existing library outside the extracted folder.

![Test title installed and updated by the extracted Windows executable](figures/ZIP-installed.png)

## Publishing machine and automation

Use Node.js 22.12 or later. The tool prefers the matching runtime under `node_modules/electron/dist`. Windows and Linux can reuse a compatible local `dist/<platform>-<architecture>` runtime with fresh player application files. On a clean checkout, run `npm ci` followed by `node node_modules/electron/install.js`. Build on each target OS and architecture and match the native game packages. macOS builds use ad hoc signing and need production signing and notarization for public release. Windows publisher code signing is separate.

Use one of these commands.

```sh
npm run release
node tools/release.cjs --source "./feed"
node tools/release.cjs --source "https://cdn.example.org/virtualroom/"
```

For launcher testing with a valid signed catalog that has no compatible listed games, use `node tools/release.cjs --allow-empty`. The resulting empty package is marked `Preview`. Keep it separate from playable releases.

If the catalog changes during compression or an object fails validation, recover the correct source files and rebuild. Manually zipping the Windows development directory retains a dependency on the external feed. Previous macOS and Linux preview archives contain only a catalog snapshot.
