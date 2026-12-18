"""Build macOS and Linux preview archives from verified upstream Electron zips.

Use after 'node tools/bundle.cjs --shell'. This works on Windows, preserving
Unix executability and macOS framework links without unpacking them on NTFS.
"""
import hashlib
import json
import plistlib
import shutil
import sys
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
SHELL = ROOT / "dist/shell"
ELECTRON = ROOT / "node_modules/electron"


def build(source):
    checksums = json.loads((ELECTRON / "checksums.json").read_text())
    version = json.loads((ELECTRON / "package.json").read_text())["version"]
    target = source.stem.removeprefix(f"electron-v{version}-")
    if target not in ("darwin-arm64", "darwin-x64", "linux-x64", "linux-arm64"):
        raise ValueError("Unsupported archive")
    with source.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != checksums[source.name]:
            raise ValueError("Electron checksum mismatch")
    mac = target.startswith("darwin")
    app = "VirtualRoomLauncher.app/Contents/" if mac else ""
    resource = app + "Resources/app/" if mac else "resources/app/"
    output = ROOT / "dist" / f"VirtualRoomLauncher-{target}.zip"
    with ZipFile(source) as original, ZipFile(output, "x", ZIP_DEFLATED, compresslevel=3) as bundle:
        for item in original.infolist():
            if item.filename.endswith("/default_app.asar"):
                continue
            with original.open(item) as stream:
                item.filename = item.filename.replace("Electron.app/", "VirtualRoomLauncher.app/", 1)
                if item.filename == "electron":
                    item.filename = "VirtualRoomLauncher"
                if mac and item.filename == app + "Info.plist":
                    info = plistlib.loads(stream.read())
                    info.update(CFBundleDisplayName="VirtualRoom Launcher", CFBundleName="VirtualRoomLauncher",
                                CFBundleIdentifier="com.virtualroom.launcher",
                                CFBundleShortVersionString=json.loads((SHELL / "launcher.json").read_text())["version"])
                    bundle.writestr(item, plistlib.dumps(info))
                else:
                    with bundle.open(item, "w") as out:
                        shutil.copyfileobj(stream, out, 1024 * 1024)
        for file in sorted(SHELL.rglob("*")):
            if file.is_file():
                bundle.write(file, resource + file.relative_to(SHELL).as_posix())
    with ZipFile(output) as check:
        entry = app + "MacOS/Electron" if mac else "VirtualRoomLauncher"
        if not (check.getinfo(entry).external_attr >> 16) & 0o111 or check.testzip() is not None:
            raise ValueError("Invalid portable build")
        for name in ["bootstrap.cjs", "runtime.cjs", "app/main.cjs", "ui/index.html", "publisher.pem"]:
            if check.read(resource + name) != (SHELL / name).read_bytes():
                raise ValueError("App verification failed")
    print(output, flush=True)


if __name__ == "__main__":
    for filename in sys.argv[1:]:
        build(Path(filename))
