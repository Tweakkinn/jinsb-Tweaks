#!/bin/sh
# Builds the site (repo.json, packages/, icons/, icon.png) from source/ with jinsb's
# make_source.py. The tool lives in the jinsb repo; this script finds it, or fetches it.
set -e
cd "$(dirname "$0")"
TOOL=${JINSB_TOOLS:-}
if [ -z "$TOOL" ]; then
  for place in ../jinsb/tools/make_source.py "$HOME/jinsb/tools/make_source.py" tools/make_source.py; do
    [ -f "$place" ] && { TOOL="$place"; break; }
  done
fi
if [ -z "$TOOL" ]; then
  mkdir -p /tmp/jinsb-tools
  TOOL=/tmp/jinsb-tools/make_source.py
  curl -fsSL -o "$TOOL" https://raw.githubusercontent.com/34306/jinsb/main/tools/make_source.py || {
    echo "make_source.py not found: clone https://github.com/34306/jinsb next to this repo,"
    echo "or set JINSB_TOOLS to its path." >&2; exit 1; }
fi
python3 "$TOOL" source -o .
echo "built: repo.json, packages/, icons/ - commit and push; the Pages address serves them"