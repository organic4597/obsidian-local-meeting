#!/bin/sh
set -eu
ROOT=$(cd "$(dirname "$0")/.." && pwd)
PKG="$ROOT/native/cohere-poc"
DERIVED="$ROOT/dist-experimental/cohere-poc-derived"
OUT="$ROOT/dist-experimental/native/cohere-poc"
mkdir -p "$OUT"
export DEVELOPER_DIR="${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}"
(
  cd "$PKG"
  xcodebuild build \
    -scheme local-meeting-cohere-poc \
    -configuration Release \
    -destination 'platform=macOS,arch=arm64' \
    -derivedDataPath "$DERIVED" \
    -xcconfig "$PKG/Config/MLX.xcconfig" \
    "$@"
)
PRODUCTS="$DERIVED/Build/Products/Release"
cp "$PRODUCTS/local-meeting-cohere-poc" "$OUT/"
rm -rf "$OUT/mlx-swift_Cmlx.bundle"
if [ -d "$PRODUCTS/mlx-swift_Cmlx.bundle" ]; then
  cp -R "$PRODUCTS/mlx-swift_Cmlx.bundle" "$OUT/"
fi
codesign --force --deep --sign - "$OUT/local-meeting-cohere-poc"
ls -lh "$OUT"
