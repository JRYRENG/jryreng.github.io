#!/bin/bash
# usage: tools/render.sh <Composition> <out.mp4> [frames e.g. 0-59]
FR=""; [ -n "$3" ] && FR="--frames=$3"
npx remotion render src/index.ts "$1" "$2" $FR --muted --codec=h264 --crf=16 --concurrency=4 --log=error \
  --browser-executable=/opt/pw-browsers/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell 2>&1 | grep -v "memory\|CGroup\|docker\|meminfo\|lower amount" | tail -3
