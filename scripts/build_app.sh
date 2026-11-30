#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT_DIR"

APP_NAME="JuiceMD"
BUNDLE_ID="com.juicemd.app"
VERSION="${VERSION:-1.0.0}"
ARCH_MODE="${ARCH:-arm64}"
BUILD_DMG="${DMG:-0}"
DIST_DIR="$ROOT_DIR/dist"
APP_DIR="$DIST_DIR/${APP_NAME}.app"
CONTENTS_DIR="$APP_DIR/Contents"
MACOS_DIR="$CONTENTS_DIR/MacOS"
RESOURCES_DIR="$CONTENTS_DIR/Resources"

echo "==> Building ${APP_NAME} (${ARCH_MODE} release, v${VERSION})..."
CACHE_BASE="/tmp/juicemd-build-cache"
mkdir -p "$CACHE_BASE/modcache" "$CACHE_BASE/tmp" "$CACHE_BASE/spm"
export CLANG_MODULE_CACHE_PATH="$CACHE_BASE/modcache"
export SWIFT_MODULECACHE_PATH="$CACHE_BASE/modcache"
export TMPDIR="$CACHE_BASE/tmp"

COMMON_SPM_FLAGS=(
    --disable-sandbox
    --cache-path "$CACHE_BASE/spm/cache"
    --config-path "$CACHE_BASE/spm/config"
    --security-path "$CACHE_BASE/spm/security"
    --manifest-cache local
    -Xswiftc -module-cache-path -Xswiftc "$CACHE_BASE/modcache"
)

if [[ "$ARCH_MODE" == "universal" ]]; then
    swift build -c release --arch arm64 --arch x86_64 "${COMMON_SPM_FLAGS[@]}"
    BIN_DIR="$(swift build -c release --arch arm64 --arch x86_64 "${COMMON_SPM_FLAGS[@]}" --show-bin-path)"
else
    swift build -c release --arch "$ARCH_MODE" "${COMMON_SPM_FLAGS[@]}"
    BIN_DIR="$(swift build -c release --arch "$ARCH_MODE" "${COMMON_SPM_FLAGS[@]}" --show-bin-path)"
fi

BIN_PATH="${BIN_DIR}/${APP_NAME}"
if [[ ! -f "$BIN_PATH" ]]; then
    echo "Error: compiled binary not found at $BIN_PATH" >&2
    exit 1
fi

echo "==> Generating macOS app icon (.icns)..."
mkdir -p "$DIST_DIR"
rm -rf "$DIST_DIR/AppIcon.iconset"
swift -module-cache-path "$CACHE_BASE/modcache" "$ROOT_DIR/scripts/generate_icon.swift" "$DIST_DIR/AppIcon.icns"

echo "==> Assembling ${APP_NAME}.app bundle..."
rm -rf "$APP_DIR"
mkdir -p "$MACOS_DIR" "$RESOURCES_DIR"

cp "$BIN_PATH" "$MACOS_DIR/${APP_NAME}"
chmod +x "$MACOS_DIR/${APP_NAME}"
cp "$DIST_DIR/AppIcon.icns" "$RESOURCES_DIR/AppIcon.icns"
rm -f "$DIST_DIR/AppIcon.icns"

# Copy SwiftPM resource bundle AND direct web resources so lookup always succeeds
BUNDLE_SRC="$(dirname "$BIN_PATH")/${APP_NAME}_${APP_NAME}.bundle"
if [[ -d "$BUNDLE_SRC" ]]; then
    cp -R "$BUNDLE_SRC" "$RESOURCES_DIR/"
fi
cp -R "$ROOT_DIR/Sources/JuiceMD/Resources" "$RESOURCES_DIR/WebResources"
if [[ -d "$ROOT_DIR/Samples" ]]; then
    cp -R "$ROOT_DIR/Samples" "$RESOURCES_DIR/Samples"
fi

cat > "$CONTENTS_DIR/Info.plist" << 'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>CFBundleDevelopmentRegion</key>
    <string>zh_CN</string>
    <key>CFBundleDisplayName</key>
    <string>JuiceMD</string>
    <key>CFBundleExecutable</key>
    <string>JuiceMD</string>
    <key>CFBundleIconFile</key>
    <string>AppIcon</string>
    <key>CFBundleIdentifier</key>
    <string>com.juicemd.app</string>
    <key>CFBundleInfoDictionaryVersion</key>
    <string>6.0</string>
    <key>CFBundleName</key>
    <string>JuiceMD</string>
    <key>CFBundlePackageType</key>
    <string>APPL</string>
    <key>CFBundleShortVersionString</key>
    <string>__VERSION__</string>
    <key>CFBundleVersion</key>
    <string>1</string>
    <key>LSApplicationCategoryType</key>
    <string>public.app-category.productivity</string>
    <key>LSArchitecturePriority</key>
    <array>
        <string>arm64</string>
        <string>x86_64</string>
    </array>
    <key>LSMinimumSystemVersion</key>
    <string>14.0</string>
    <key>NSHighResolutionCapable</key>
    <true/>
    <key>NSPrincipalClass</key>
    <string>NSApplication</string>
    <key>NSSupportsAutomaticGraphicsSwitching</key>
    <true/>
    <key>CFBundleDocumentTypes</key>
    <array>
        <dict>
            <key>CFBundleTypeExtensions</key>
            <array>
                <string>md</string>
                <string>markdown</string>
                <string>mdown</string>
                <string>mkd</string>
                <string>mkdn</string>
                <string>mdwn</string>
                <string>mdx</string>
            </array>
            <key>CFBundleTypeName</key>
            <string>Markdown Document</string>
            <key>CFBundleTypeRole</key>
            <string>Editor</string>
            <key>LSHandlerRank</key>
            <string>Alternate</string>
            <key>LSItemContentTypes</key>
            <array>
                <string>net.daringfireball.markdown</string>
                <string>public.plain-text</string>
            </array>
        </dict>
        <dict>
            <key>CFBundleTypeExtensions</key>
            <array>
                <string>txt</string>
            </array>
            <key>CFBundleTypeName</key>
            <string>Plain Text Document</string>
            <key>CFBundleTypeRole</key>
            <string>Editor</string>
            <key>LSHandlerRank</key>
            <string>Alternate</string>
            <key>LSItemContentTypes</key>
            <array>
                <string>public.plain-text</string>
            </array>
        </dict>
    </array>
</dict>
</plist>
EOF

sed -i '' "s/__VERSION__/${VERSION}/g" "$CONTENTS_DIR/Info.plist"

echo "==> Ad-hoc code signing ${APP_NAME}.app..."
codesign --force --deep --sign - "$APP_DIR"

echo "==> Done! Bundle ready at: $APP_DIR"
file "$MACOS_DIR/${APP_NAME}"

if [[ "$BUILD_DMG" == "1" ]]; then
    DMG_NAME="${APP_NAME}-${VERSION}-macOS-${ARCH_MODE}.dmg"
    DMG_PATH="$DIST_DIR/$DMG_NAME"
    STAGE_DIR="$DIST_DIR/dmg-stage"
    echo "==> Packaging macOS DMG: $DMG_PATH..."
    rm -rf "$STAGE_DIR" "$DMG_PATH"
    mkdir -p "$STAGE_DIR"
    cleanup_dmg_stage() { rm -rf "$STAGE_DIR"; }
    trap cleanup_dmg_stage EXIT
    cp -R "$APP_DIR" "$STAGE_DIR/"
    ln -s /Applications "$STAGE_DIR/Applications"
    hdiutil create -volname "$APP_NAME" -srcfolder "$STAGE_DIR" -ov -format UDZO "$DMG_PATH"
    rm -rf "$STAGE_DIR"
    trap - EXIT
    echo "==> DMG ready at: $DMG_PATH"
fi
