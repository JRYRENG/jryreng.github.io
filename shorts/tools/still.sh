#!/bin/bash
# usage: tools/still.sh <Composition> <frame> <out.png>
exec npx remotion still src/index.ts "$1" "$3" --frame="$2" --log=error \
  --browser-executable=/opt/pw-browsers/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell 2>&1 | grep -v "Rendered\|memory\|CGroup\|docker\|meminfo\|lower amount"; true
