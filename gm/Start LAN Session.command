#!/bin/bash
cd "$(dirname "$0")"
if command -v python3 >/dev/null 2>&1; then
  python3 lan_server.py
else
  echo "Python 3 was not found. Install Python 3, then double-click this file again."
  read -r -p "Press Return to close... "
fi
