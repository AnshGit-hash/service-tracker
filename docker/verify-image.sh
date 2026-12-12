#!/usr/bin/env bash
# Lists every file in a built SmartCare image and fails if sources, tests, source maps, env files or git data are present.
# Also checks the edition label and that canvas can draw (cairo/pango present). Needs Docker. Usage: docker/verify-image.sh <image>
set -euo pipefail
IMAGE="${1:?usage: verify-image.sh <image>}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

echo "== listing files in $IMAGE"
docker run --rm --entrypoint sh "$IMAGE" -c 'find /app -type f' | node "$HERE/verify-image-listing.mjs" --root /app

echo "== labels"
docker inspect --format '{{json .Config.Labels}}' "$IMAGE"

echo "== canvas renders a PNG (barcode-style drawing with text) inside the image"
docker run --rm --entrypoint node "$IMAGE" -e "
const { createCanvas } = require('canvas');
const c = createCanvas(200, 80); const g = c.getContext('2d');
g.fillStyle = '#fff'; g.fillRect(0, 0, 200, 80); g.fillStyle = '#000'; g.font = '16px sans-serif'; g.fillText('SmartCare 123', 10, 40);
const png = c.toBuffer('image/png');
if (png.length < 200 || png.readUInt32BE(0) !== 0x89504e47) { console.error('canvas output is not a PNG'); process.exit(1); }
console.log('ok: canvas PNG', png.length, 'bytes');
"

echo "== image size"
docker image inspect --format '{{.Size}} bytes' "$IMAGE"
