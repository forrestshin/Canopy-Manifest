#!/bin/zsh
# Builds "Canopy Manifest.app", a Dock launcher for the local demo hub.
# Usage: scripts/macos/build-launcher.sh [--fresh] [--install]
#   --fresh    reset the marked demo database on every launch (npm run dev:fresh)
#   --install  copy the app into ~/Applications
set -euo pipefail

here=${0:A:h}
repository=${here:h:h}
fresh=0
install=0
for argument in "$@"; do
  case $argument in
    --fresh) fresh=1 ;;
    --install) install=1 ;;
    *) print -u2 "Unknown option: $argument"; exit 2 ;;
  esac
done

node_path=$(command -v node) || { print -u2 'Node.js was not found on PATH.'; exit 1 }
work=$repository/dist/macos
app=$work/Canopy\ Manifest.app
rm -rf "$app" "$work/icon.iconset"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources" "$work/icon.iconset"

swiftc -O -framework AppKit -framework WebKit "$here/CanopyLauncher.swift" -o "$app/Contents/MacOS/CanopyManifest"

swift "$here/make-icon.swift" "$work/icon-1024.png" 1024
for size in 16 32 128 256 512; do
  sips -z $size $size "$work/icon-1024.png" --out "$work/icon.iconset/icon_${size}x${size}.png" >/dev/null
  sips -z $((size * 2)) $((size * 2)) "$work/icon-1024.png" --out "$work/icon.iconset/icon_${size}x${size}@2x.png" >/dev/null
done
iconutil -c icns "$work/icon.iconset" -o "$app/Contents/Resources/AppIcon.icns"

cat > "$app/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>Canopy Manifest</string>
  <key>CFBundleDisplayName</key><string>Canopy Manifest</string>
  <key>CFBundleIdentifier</key><string>local.canopy-manifest.launcher</string>
  <key>CFBundleExecutable</key><string>CanopyManifest</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.1.0</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
  <key>CanopyRepository</key><string>${repository//&/&amp;}</string>
  <key>CanopyNodeDirectory</key><string>${node_path:h}</string>
  <key>CanopyDatabasePath</key><string>data/canopy-demo.sqlite</string>
  <key>CanopyFreshDemo</key><string>$fresh</string>
  <key>CanopyPort</key><string>3000</string>
</dict>
</plist>
PLIST

codesign --force --sign - "$app" >/dev/null 2>&1 || true
print "Built $app"

if (( install )); then
  mkdir -p ~/Applications
  rm -rf ~/Applications/Canopy\ Manifest.app
  cp -R "$app" ~/Applications/
  print "Installed ~/Applications/Canopy Manifest.app"
fi
