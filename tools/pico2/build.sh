#!/usr/bin/env bash
# Builds public/firmware/rp2350.wasm, the emulator of the Pico 2's chip: rp2350sim (Go, Apache-2.0) at a fixed commit
# with the fixes in fixes.patch, plus chip.go, plain.go, quiet.go and board.go. Needs Go 1.27, TinyGo 0.42 (tinygo in PATH or
# in $TINYGO), git and patch.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
out=$here/../../public/firmware/rp2350.wasm
commit=1587281e62e7fea244b7b2e253374d15c1f619c4
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
git init -q "$work"
git -C "$work" fetch -q --depth 1 https://github.com/akhenakh/rp2350sim "$commit"
git -C "$work" checkout -q FETCH_HEAD
cd "$work"
# Saved states of the chip need reflection, which would double the size; tests are not built.
rm internal/rp2350/snapshot*.go internal/m33/snapshot.go
patch -s -p1 < "$here/fixes.patch"
mkdir internal/quiet cmd/plytka
cp "$here/quiet.go" internal/quiet/
cp "$here/chip.go" internal/rp2350/plytka.go
cp "$here/plain.go" internal/m33/
cp "$here/board.go" cmd/plytka/main.go
GOWORK=off "${TINYGO:-tinygo}" build -target=wasip1 -buildmode=c-shared -opt=2 -no-debug -scheduler=none -panic=trap -o "$out" ./cmd/plytka
ls -l "$out"
