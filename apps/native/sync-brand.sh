#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
web=../web/assets
android=android/src/main/res
harmony=harmony/AppScope/resources
apple=apple/Brand.xcassets
mkdir -p "$apple" "$android/drawable-nodpi" "$android/drawable-night-nodpi" "$harmony/dark/media"
echo '{"info":{"author":"xcode","version":1}}' > "$apple/Contents.json"
for asset in mark rings; do
  target="$apple/$asset.imageset"
  mkdir -p "$target"
  cp "$web/$asset.svg" "$target/$asset.svg"
  sed 's/#10202d/#ffffff/g' "$web/$asset.svg" >"$target/dark.svg"
  cat >"$target/Contents.json" <<JSON
{"images":[{"filename":"$asset.svg","idiom":"universal"},{"filename":"dark.svg","idiom":"universal","appearances":[{"appearance":"luminosity","value":"dark"}]}],"info":{"author":"xcode","version":1},"properties":{"preserves-vector-representation":true}}
JSON
  rsvg-convert -w 544 "$target/$asset.svg" >"$android/drawable-nodpi/$asset.png"
  cp "$android/drawable-nodpi/$asset.png" "$harmony/base/media/$asset.png"
  if [ "$asset" = mark ]; then
    rsvg-convert -w 544 "$target/dark.svg" >"$android/drawable-night-nodpi/$asset.png"
    cp "$android/drawable-night-nodpi/$asset.png" "$harmony/dark/media/$asset.png"
  fi
done
# Native B uses 75% of the source canvas. Adaptive foreground spans 108/72 of the mask.
tmp=$(mktemp -d)
trap 'rm "$tmp/icon.svg" "$tmp/adaptive.svg"; rmdir "$tmp"' EXIT
sed 's/translate(13 37) scale(0.7)/translate(120 139) scale(0.5501432665)/' "$web/icon.svg" >"$tmp/icon.svg"
sed 's/ rx="231"//' "$tmp/icon.svg" | rsvg-convert | magick - -alpha off PNG24:apple/Assets.xcassets/AppIcon.appiconset/Portal.png
cp "$tmp/icon.svg" "$harmony/base/media/ring.svg"
for pair in mdpi:48 hdpi:72 xhdpi:96 xxhdpi:144 xxxhdpi:192; do
  folder="$android/mipmap-${pair%:*}"
  mkdir -p "$folder"
  rsvg-convert -w "${pair#*:}" "$tmp/icon.svg" >"$folder/portal.png"
done
sed 's/translate(13 37) scale(0.7)/translate(251 263) scale(0.3667621777)/' "$web/icon.svg" >"$tmp/adaptive.svg"
rsvg-convert -w 512 "$tmp/adaptive.svg" >"$android/drawable-nodpi/portal_foreground.png"
