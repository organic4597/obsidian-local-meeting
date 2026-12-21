#!/bin/sh
set -eu
mkdir -p dist-experimental/native
swiftc -target "$(uname -m)-apple-macosx15.0" native/TranscribeHost.swift -o dist-experimental/native/local-meeting-transcribe-host
codesign --force --sign - dist-experimental/native/local-meeting-transcribe-host
swiftc -target "$(uname -m)-apple-macosx15.0" native/NativeSessionProbe.swift -o dist-experimental/native/local-meeting-session-probe -lsqlite3
codesign --force --sign - dist-experimental/native/local-meeting-session-probe
