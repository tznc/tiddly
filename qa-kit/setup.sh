#!/bin/bash
# Usage: setup.sh [preview ids, comma separated]   e.g. setup.sh kanban   or setup.sh (previews off)
# Builds the app from origin/main and the Rust core for Node, into /tmp/qa-kit/chaos-all (src, dist).
set -euo pipefail
K=/tmp/qa-kit; REPO=/home/user/tiddly; FLAGS=${1:-}
mkdir -p $K/chaos-all/{tmp,logs,out} $K/wt $K/qa
cd $REPO; git fetch -q origin main
[ -d node_modules/vite ] || npm ci --no-audit --no-fund >$K/npm.log 2>&1
[ -d $K/chaos-all/src ] || git worktree add -q --detach $K/chaos-all/src origin/main
mkdir -p $REPO/src-tauri/target; cd $K/chaos-all/src
[ -e node_modules ] || ln -s $REPO/node_modules node_modules
[ -e src-tauri/target ] || ln -s $REPO/src-tauri/target src-tauri/target
node -e 'const fs=require("fs"),p=JSON.parse(fs.readFileSync("package.json"));for(const f of (process.argv[1]||"").split(",").filter(Boolean)){if(!(f in p.featureFlags))throw Error("no preview "+f);p.featureFlags[f]=true}fs.writeFileSync("package.json",JSON.stringify(p,null,2)+"\n")' "$FLAGS"
npm run -s build:wiki >$K/build-wiki.log 2>&1
npx vite build --outDir $K/chaos-all/dist --emptyOutDir >$K/build-vite.log 2>&1
(cd src-tauri && unset CARGO_BUILD_TARGET && cargo build --lib --features vitest >$K/build-rust.log 2>&1)
cp src-tauri/target/index.js src-tauri/target/index.cjs
cd $K/chaos-all && node smoke.mjs cmdk.openClose
