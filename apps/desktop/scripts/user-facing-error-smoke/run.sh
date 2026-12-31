#!/usr/bin/env bash
# Isolated synthetic Electron regression; never opens or touches normal Mori.
set -euo pipefail
desktop="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$desktop"
fixture="$(mktemp -d "/tmp/mori-friendly-native-XXXXXX")"
mkdir -p "$fixture"/{profile,home,logs,tmp}
cat > "$fixture/index.html" <<'HTML'
<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="./renderer.css"></head><body><div id="root"></div><script type="module" src="./renderer.js"></script></body></html>
HTML
bun build scripts/user-facing-error-smoke/renderer.tsx --target=browser --outdir "$fixture" --loader .svg:dataurl --loader .png:dataurl --loader .woff2:dataurl --loader .woff:dataurl
bun build src/preload/index.ts --target=node --format=cjs --external electron --outfile "$fixture/preload.cjs"
electron="$(node -p 'require("electron")')"
env -i PATH="$PATH" HOME="$fixture/home" TMPDIR="$fixture/tmp" MORI_ERROR_SMOKE_ROOT="$fixture" "$electron" scripts/user-facing-error-smoke/main.cjs --use-mock-keychain 2>&1 | tee "$fixture/smoke.log"
printf 'Synthetic fixture log: %s\n' "$fixture/smoke.log"
