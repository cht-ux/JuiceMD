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
    -Xlinker -dead_strip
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
python3 - "$DIST_DIR/AppIcon.icns" << 'PYEOF'
import struct, sys, zlib

path = sys.argv[1]
data = open(path, 'rb').read()
if data[:4] != b'icns':
    sys.exit(0)

def recompress_png(png: bytes) -> bytes:
    if png[:8] != b'\x89PNG\r\n\x1a\n':
        return png
    pos = 8
    chunks = []
    idat = bytearray()
    idat_insert_idx = None
    while pos + 8 <= len(png):
        length = struct.unpack('>I', png[pos:pos+4])[0]
        ctype = png[pos+4:pos+8]
        payload = png[pos+8:pos+8+length]
        crc = png[pos+8+length:pos+12+length]
        if ctype == b'IDAT':
            if idat_insert_idx is None:
                idat_insert_idx = len(chunks)
            idat.extend(payload)
        else:
            chunks.append((ctype, payload, crc))
        pos += 12 + length
    if idat_insert_idx is None or not idat:
        return png
    try:
        repacked = zlib.compress(zlib.decompress(bytes(idat)), 9)
    except zlib.error:
        return png
    if len(repacked) >= len(idat):
        return png
    new_crc = struct.pack('>I', zlib.crc32(b'IDAT' + repacked) & 0xffffffff)
    chunks.insert(idat_insert_idx, (b'IDAT', repacked, new_crc))
    out = bytearray(b'\x89PNG\r\n\x1a\n')
    for ctype, payload, crc in chunks:
        out.extend(struct.pack('>I', len(payload)))
        out.extend(ctype)
        out.extend(payload)
        out.extend(crc)
    return bytes(out)

body = bytearray()
off = 8
while off + 8 <= len(data):
    tag = data[off:off+4]
    size = struct.unpack('>I', data[off+4:off+8])[0]
    payload = recompress_png(data[off+8:off+size])
    body.extend(tag)
    body.extend(struct.pack('>I', 8 + len(payload)))
    body.extend(payload)
    off += size

out = b'icns' + struct.pack('>I', 8 + len(body)) + bytes(body)
if len(out) < len(data):
    with open(path, 'wb') as f:
        f.write(out)
    print(f"Losslessly recompressed AppIcon.icns: {len(data)} -> {len(out)} bytes (-{len(data) - len(out)} bytes)")
PYEOF

echo "==> Assembling ${APP_NAME}.app bundle..."
rm -rf "$APP_DIR"
mkdir -p "$MACOS_DIR" "$RESOURCES_DIR"

cp "$BIN_PATH" "$MACOS_DIR/${APP_NAME}"
chmod +x "$MACOS_DIR/${APP_NAME}"
strip -x -S "$MACOS_DIR/${APP_NAME}"
cp "$DIST_DIR/AppIcon.icns" "$RESOURCES_DIR/AppIcon.icns"
rm -f "$DIST_DIR/AppIcon.icns"

# Copy direct WebResources only (ResourceLocator resolves WebResources first, avoiding a duplicate 1.3 MB SwiftPM .bundle copy)
cp -R "$ROOT_DIR/Sources/JuiceMD/Resources" "$RESOURCES_DIR/WebResources"
ESBUILD_BIN="$ROOT_DIR/editor-src/node_modules/.bin/esbuild"
if [[ -x "$ESBUILD_BIN" ]]; then
    echo "==> Minifying bundled WebResources JS/CSS (whitespace + syntax)..."
    for f in "$RESOURCES_DIR/WebResources/js"/*.js; do
        [[ "$(basename "$f")" == "cm6-editor.bundle.js" ]] && continue
        "$ESBUILD_BIN" --loader=js --minify-whitespace --minify-syntax < "$f" > "${f}.tmp" && mv "${f}.tmp" "$f"
    done
    for f in "$RESOURCES_DIR/WebResources/css"/*.css; do
        "$ESBUILD_BIN" --loader=css --minify-whitespace --minify-syntax < "$f" > "${f}.tmp" && mv "${f}.tmp" "$f"
    done
fi
if [[ -d "$ROOT_DIR/Samples" ]]; then
    cp -R "$ROOT_DIR/Samples" "$RESOURCES_DIR/Samples"
fi
if [[ -f "$ROOT_DIR/scripts/juice" ]]; then
    cp "$ROOT_DIR/scripts/juice" "$RESOURCES_DIR/juice"
    chmod +x "$RESOURCES_DIR/juice"
fi

# Build & embed macOS Quick Look Preview Extension (.appex)
QL_SRC="$ROOT_DIR/Sources/JuiceMDQuickLook"
if [[ -d "$QL_SRC" ]]; then
    echo "==> Building JuiceMDQuickLook.appex (${ARCH_MODE})..."
    QL_APPEX="$CONTENTS_DIR/PlugIns/JuiceMDQuickLook.appex"
    QL_MACOS="$QL_APPEX/Contents/MacOS"
    QL_RES="$QL_APPEX/Contents/Resources"
    QL_JS_DIR="$QL_RES/js"
    mkdir -p "$QL_MACOS" "$QL_JS_DIR"
    SDK_PATH="$(xcrun --show-sdk-path)"
    QL_TMP="$CACHE_BASE/ql-build"
    rm -rf "$QL_TMP"
    mkdir -p "$QL_TMP"

    build_ql_arch() {
        local target_arch="$1"
        local out_bin="$2"
        swiftc \
            -O \
            -module-cache-path "$CACHE_BASE/modcache" \
            -sdk "$SDK_PATH" \
            -target "${target_arch}-apple-macos14.0" \
            -parse-as-library \
            -application-extension \
            -module-name JuiceMDQuickLook \
            -Xlinker -e -Xlinker _NSExtensionMain \
            -framework Foundation \
            -framework AppKit \
            -framework QuickLookUI \
            -framework JavaScriptCore \
            -framework UniformTypeIdentifiers \
            "$QL_SRC/PreviewProvider.swift" \
            -o "$out_bin"
    }

    if [[ "$ARCH_MODE" == "universal" ]]; then
        build_ql_arch arm64 "$QL_TMP/JuiceMDQuickLook-arm64"
        build_ql_arch x86_64 "$QL_TMP/JuiceMDQuickLook-x86_64"
        lipo -create "$QL_TMP/JuiceMDQuickLook-arm64" "$QL_TMP/JuiceMDQuickLook-x86_64" -output "$QL_MACOS/JuiceMDQuickLook"
    else
        build_ql_arch "$ARCH_MODE" "$QL_MACOS/JuiceMDQuickLook"
    fi
    chmod +x "$QL_MACOS/JuiceMDQuickLook"
    strip -x -S "$QL_MACOS/JuiceMDQuickLook"
    rm -rf "$QL_TMP"

    cp "$QL_SRC/Info.plist" "$QL_APPEX/Contents/Info.plist"
    sed -i '' "s/__VERSION__/${VERSION}/g" "$QL_APPEX/Contents/Info.plist"
    for js_file in syntax-highlight.js math-renderer.js mermaid-renderer.js markdown-parser.js; do
        if [[ -x "$ESBUILD_BIN" ]]; then
            "$ESBUILD_BIN" --loader=js --minify-whitespace --minify-syntax < "$ROOT_DIR/Sources/JuiceMD/Resources/js/$js_file" > "$QL_JS_DIR/$js_file"
        else
            cp "$ROOT_DIR/Sources/JuiceMD/Resources/js/$js_file" "$QL_JS_DIR/$js_file"
        fi
    done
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
    <key>CFBundleURLTypes</key>
    <array>
        <dict>
            <key>CFBundleURLName</key>
            <string>com.juicemd.app.url</string>
            <key>CFBundleURLSchemes</key>
            <array>
                <string>juicemd</string>
            </array>
        </dict>
    </array>
    <key>UTImportedTypeDeclarations</key>
    <array>
        <dict>
            <key>UTTypeConformsTo</key>
            <array>
                <string>public.plain-text</string>
            </array>
            <key>UTTypeDescription</key>
            <string>Markdown Document</string>
            <key>UTTypeIdentifier</key>
            <string>net.daringfireball.markdown</string>
            <key>UTTypeTagSpecification</key>
            <dict>
                <key>public.filename-extension</key>
                <array>
                    <string>md</string>
                    <string>markdown</string>
                    <string>mdown</string>
                    <string>mkd</string>
                    <string>mkdn</string>
                    <string>mdwn</string>
                    <string>mdx</string>
                </array>
                <key>public.mime-type</key>
                <array>
                    <string>text/markdown</string>
                    <string>text/x-markdown</string>
                </array>
            </dict>
        </dict>
    </array>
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

echo "==> Ad-hoc code signing ${APP_NAME}.app (inside-out)..."
if [[ -d "$CONTENTS_DIR/PlugIns/JuiceMDQuickLook.appex" ]]; then
    codesign --force --sign - --entitlements "$ROOT_DIR/Sources/JuiceMDQuickLook/JuiceMDQuickLook.entitlements" "$CONTENTS_DIR/PlugIns/JuiceMDQuickLook.appex"
fi
codesign --force --sign - "$APP_DIR"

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
