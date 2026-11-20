#!/usr/bin/env bash
# 构建安卓正式包：按仓库规则计算 versionCode、归档旧包、校验签名并输出 SHA-256。
# 用法：scripts/release_android.sh <build-number 1..99>
# 可选：DELIVERY_DIR 指定交付目录（默认桌面「Openelf打包/安卓」）。
set -euo pipefail

cd "$(dirname "$0")/.."
BUILD=${1:-${BUILD_NUMBER:-}}
if [ -z "$BUILD" ]; then
  echo "用法：scripts/release_android.sh <build-number 1..99>"
  exit 1
fi
if ! [[ "$BUILD" =~ ^[1-9][0-9]?$ ]]; then
  echo "build-number 必须是 1..99 的整数"
  exit 1
fi

VERSION=$(awk '/^version:/{print $2}' pubspec.yaml | cut -d+ -f1)
PATCH=${VERSION##*.}
VERSION_CODE=$(( (PATCH - 4) * 99 + BUILD + 1 ))
if [ "$PATCH" -lt 4 ] || [ "$VERSION_CODE" -le 0 ]; then
  echo "版本号不符合 1.0.4+ 规则：$VERSION"
  exit 1
fi

SDK=${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Library/Android/sdk}}
BUILD_TOOLS=$(ls -d "$SDK"/build-tools/* 2>/dev/null | sort -V | tail -1 || true)
APKSIGNER="$BUILD_TOOLS/apksigner"
AAPT="$BUILD_TOOLS/aapt"
OUT_DIR=${DELIVERY_DIR:-$HOME/Desktop/Openelf打包/安卓}
TARGET="$OUT_DIR/Openelf_Android_${VERSION}.apk"

mkdir -p "$OUT_DIR"
if [ -f "$TARGET" ]; then
  ARCHIVE="$OUT_DIR/${VERSION} Build $((BUILD - 1))"
  mkdir -p "$ARCHIVE"
  mv "$TARGET" "$ARCHIVE/Openelf_Android_${VERSION}.apk"
  echo "已归档旧包 → $ARCHIVE"
fi

flutter build apk --release --build-name="$VERSION" --build-number="$BUILD"
cp build/app/outputs/flutter-apk/app-release.apk "$TARGET"

if [ -x "$APKSIGNER" ]; then
  "$APKSIGNER" verify --print-certs "$TARGET" | head -4
else
  echo "警告：未找到 apksigner（$APKSIGNER），跳过签名校验"
fi
if [ -x "$AAPT" ]; then
  "$AAPT" dump badging "$TARGET" | head -2
fi

echo "交付：$TARGET"
echo "版本：$VERSION ($BUILD)  versionCode=$VERSION_CODE"
echo "SHA-256：$(shasum -a 256 "$TARGET" | awk '{print $1}')"
