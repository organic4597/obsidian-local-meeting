#!/bin/sh
set -eu
mkdir -p dist/native
swiftc -target "$(uname -m)-apple-macosx15.0" native/TranscribeHost.swift -o dist/native/local-meeting-transcribe-host
codesign --force --sign - dist/native/local-meeting-transcribe-host
