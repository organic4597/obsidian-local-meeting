#!/bin/sh
set -eu
ROOT=$(cd "$(dirname "$0")/.." && pwd)
APP="$ROOT/dist/installer/Local Meeting Installer.app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS"
cp "$ROOT/native/InstallerInfo.plist" "$APP/Contents/Info.plist"
swiftc -O -target "$(uname -m)-apple-macosx15.0" \
  "$ROOT/native/LocalMeetingInstaller.swift" \
  -o "$APP/Contents/MacOS/LocalMeetingInstaller" \
  -framework SwiftUI -framework AppKit -framework Foundation
strip -x "$APP/Contents/MacOS/LocalMeetingInstaller" 2>/dev/null || true
codesign --force --deep --sign - "$APP"
ls -lh "$APP/Contents/MacOS/LocalMeetingInstaller"
