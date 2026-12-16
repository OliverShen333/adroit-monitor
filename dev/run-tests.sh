#!/bin/sh
# Run the plugin's unit tests (everything except the worker test, which needs Orca's mountWorker) with plain Node,
# for machines without the Orca desktop install (`orca plugin test .` is the real runner). Usage: dev/run-tests.sh
set -e
SRC=$(cd "$(dirname "$0")/.." && pwd)/src
R=$(mktemp -d); trap 'rm -rf "$R"' EXIT; T="$R/src"; mkdir -p "$T"; cp -r "$SRC/../askpass" "$R/askpass"
cp "$SRC"/*.ts "$T"/; cp -r "$SRC/panel" "$T/panel"
printf "import assert from 'node:assert/strict'\nimport { test } from 'node:test'\nexport { assert, test }\n" > "$T/shim.mjs"
rm -f "$T/worker.test.ts"
cd "$T"
sed -i "s#from 'orca/testing'#from './shim.mjs'#; s#from '\./\([a-zA-Z]*\)'#from './\1.ts'#; s#from '\./panel/render.js'#from './panel/render.js'#" *.ts
node --experimental-transform-types --no-warnings --test *.test.ts
