#!/bin/sh
set -eu
rm -rf dist/native
mkdir -p dist/native
swiftc -target "$(uname -m)-apple-macosx15.0" native/CalendarBridge.swift -o dist/native/calendar-bridge -framework EventKit -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist -Xlinker native/Info.plist
swiftc -target "$(uname -m)-apple-macosx15.0" native/CalendarBridge.swift -o dist/native/calendar-bridge-en -framework EventKit -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist -Xlinker native/Info-en.plist
mkdir -p 'dist/native/Local Meeting Audio.app/Contents/MacOS' 'dist/native/Local Meeting Audio.app/Contents/Resources'
cp native/AudioInfo.plist 'dist/native/Local Meeting Audio.app/Contents/Info.plist'
cp -R native/en.lproj native/ko.lproj 'dist/native/Local Meeting Audio.app/Contents/Resources/'
swiftc -target "$(uname -m)-apple-macosx14.2" native/SystemAudioBridge.swift -o 'dist/native/Local Meeting Audio.app/Contents/MacOS/LocalMeetingAudio' -framework CoreAudio -framework AppKit -framework ScreenCaptureKit -framework AVFoundation
codesign --force --deep --sign - 'dist/native/Local Meeting Audio.app'
sh "$(dirname "$0")/build_installer_app.sh"