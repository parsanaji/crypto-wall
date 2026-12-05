#!/bin/bash
# Crypto Wall launcher. Double-click it in Finder: it serves this folder on localhost:4173 and
# opens the page. Closing this Terminal window stops the server.
cd "$(dirname "$0")" || exit 1

PORT=4173
URL="http://localhost:$PORT"

if curl --silent --max-time 2 "$URL/" | grep -q '<title>Crypto Wall</title>'; then
  echo "Crypto Wall is already being served at $URL"
  open "$URL"
  exit 0
fi

if lsof -nP -iTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "Port $PORT is in use by another program. Quit it, then double-click start.command again."
  read -r -p "Press Return to close this window. " _
  exit 1
fi

echo "Serving Crypto Wall at $URL"
echo "Close this window to stop the server."
(sleep 1 && open "$URL") &
exec python3 -m http.server "$PORT" --bind 127.0.0.1
