"""Package a Flutter device build without shipping local signing material."""

import os
import plistlib
import shutil
import subprocess
import tempfile
from pathlib import Path


def check_bundle(bundle, identifier, version, build):
    info = plistlib.loads((bundle / "Info.plist").read_bytes())
    for key, expected in {
        "CFBundleIdentifier": identifier,
        "CFBundleShortVersionString": version,
        "CFBundleVersion": build,
        "DTPlatformName": "iphoneos",
    }.items():
        if info.get(key) != expected:
            raise ValueError(f"{bundle}: expected {key}={expected}, got {info.get(key)}")
    if not (bundle / info["CFBundleExecutable"]).is_file():
        raise ValueError(f"Missing executable in {bundle}")


def strip_signatures(app):
    # --no-codesign can still leave signed prebuilt frameworks or cached profiles.
    for profile in app.rglob("embedded.mobileprovision"):
        profile.unlink()
    for directory in list(app.rglob("_CodeSignature")):
        shutil.rmtree(directory)
    for binary in app.rglob("*"):
        if binary.is_symlink() or not binary.is_file():
            continue
        if "Mach-O" not in subprocess.check_output(["file", "-b", binary], text=True):
            continue
        inspect = ["otool", "-arch", "all", "-l", binary]
        if "LC_CODE_SIGNATURE" in subprocess.check_output(inspect, text=True):
            subprocess.run(["codesign", "--remove-signature", binary], check=True)
            if "LC_CODE_SIGNATURE" in subprocess.check_output(inspect, text=True):
                raise ValueError(f"Signature remains in {binary}")


def main():
    version = os.environ["MOBILE_RELEASE_VERSION"]
    build = os.environ["MOBILE_BUILD_NUMBER"]
    ios_version = version.split("-")[0]
    output = Path(f"mori-mobile-{version}-ios-unsigned.ipa").resolve()
    with tempfile.TemporaryDirectory() as stage:
        app = Path(stage) / "Payload/Runner.app"
        shutil.copytree("apps/mobile/build/ios/iphoneos/Runner.app", app, symlinks=True)
        check_bundle(app, "com.plus.ecoding", ios_version, build)
        check_bundle(
            app / "PlugIns/MoriLiveActivity.appex",
            "com.plus.ecoding.MoriLiveActivity",
            ios_version,
            build,
        )
        strip_signatures(app)
        # Always create a fresh zip so old entries cannot survive a rebuild.
        archive = Path(stage) / output.name
        subprocess.run(["zip", "-qry", archive, "Payload"], cwd=stage, check=True)
        subprocess.run(["unzip", "-tq", archive], check=True)
        shutil.move(archive, output)


if __name__ == "__main__":
    main()
