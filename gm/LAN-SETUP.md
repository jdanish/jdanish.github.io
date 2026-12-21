# LAN sessions

The static version still works as before. For a shared session, the GM runs the
LAN server from this folder and players open the address it prints on the same
network. No Python packages are required.

## Start the server

- **Mac:** double-click `Start LAN Session.command`. If macOS blocks it, right-click the file and choose **Open**.
- **Windows:** double-click `Start LAN Session.bat`.
- Keep the terminal window open while the game is running. The first run prints
  a one-time setup code. Enter that code in the browser and set a GM password.
- Share the LAN address shown by the server with players. Add each player and
  set their password from the **LAN session** button in the app.

If the computer firewall asks whether Python can accept local connections,
allow it on the private/home network. The server listens on port 8765 by
default; use `python3 lan_server.py --port 9000` (Mac) or `py -3 lan_server.py
--port 9000` (Windows) to choose another port.

## Shared data and permissions

The server reads and writes the existing `data/` folder beside this file. It
updates `data/manifest.json` after document or map changes. Those files are
therefore ready to include when you upload the folder for the static version.
Login records and session access settings are stored in the operating system
user's `~/.savage-worlds-gm-lan/` folder, outside the site and campaign data.
The LAN session panel shows the exact folder being used. If your uploadable
campaign data lives in a different folder, start the server with
`python3 lan_server.py --data-dir "/full/path/to/data"` (Mac) or
`py -3 lan_server.py --data-dir "C:\\path\\to\\data"` (Windows).

The GM can set default visibility for characters, notes, and monsters, then
switch individual players to an override. Rulebook files remain available to
all logged-in users. Players can edit visible character files; a character is
locked while someone edits it. The map is shared through `data/maps/lan-active.json`.
Players can move existing tokens, while the server rejects changes to fog and
the rest of the map. To start from a saved scene, the GM opens the Map workspace
and uses **Load selected** to load one from `data/maps/`; it then becomes the
shared LAN map.

LAN mode uses short polling for live changes. This is intended for a small
group on a trusted private network. The local HTTP connection is not encrypted,
so do not forward the server port to the public internet.

## Publishing the static site

Stop the server, then upload the updated `data/` folder as you normally do.
The static app does not require the LAN server and keeps its existing browser
storage behavior.
