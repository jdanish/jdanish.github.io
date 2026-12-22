# LAN sessions

The static version still works as before. For a shared session, the GM runs the
LAN server from this folder and players open the address it prints on the same
network. No Python packages are required.

## Install Python if needed

The included start files need Python installed on the GM computer. Download it
from the official Python site:

- **Windows:** [Download Python for Windows](https://www.python.org/downloads/windows/). On current releases, choose the **Python install manager**.
- **Mac:** [Download Python for macOS](https://www.python.org/downloads/macos/). Choose the current **macOS installer** and open the downloaded `.pkg` file.

These pages list the latest releases and installers. After installation, use
the included start file below; you do not need to install any Python packages.

## Start the server

- **Mac:** double-click `Start LAN Session.command`. If macOS blocks it, right-click the file and choose **Open**.
- **Windows:** double-click `Start LAN Session.bat`.
- Keep the terminal window open while the game is running. The first run prints
  a one-time setup code. Enter that code in the browser and set a GM password.
- Share the LAN address shown by the server with players. Add each player and
  set their password from the **LAN session** button in the app.
Use the player controls in that panel to rename a login, change its password,
or remove the player; renaming keeps its visibility settings.

If the computer firewall asks whether Python can accept local connections,
allow it on the private/home network. The server listens on port 8765 by
default. These command-line flags are available:

| Flag | What it does |
| --- | --- |
| `--host ADDRESS` | Choose the network interface to bind to. The default is `0.0.0.0`, which allows other devices on the LAN to connect. |
| `--port NUMBER` | Choose the listening port. The default is `8765`. |
| `--data-dir PATH` | Use an existing campaign `data/` folder instead of the `data/` folder beside `lan_server.py`. |
| `--reset` | Clear the GM login, all player accounts, and their visibility overrides, then print a new one-time setup code. |

For example, use `python3 lan_server.py --port 9000` on Mac or
`py -3 lan_server.py --port 9000` on Windows to choose another port.

To reset passwords after moving the folder to a new computer, stop the server,
open Terminal or Command Prompt in the folder containing `lan_server.py`, and
run `python3 lan_server.py --reset` (Mac) or `py -3 lan_server.py --reset`
(Windows). Copy the new setup code printed in the terminal into the browser to
set the GM password again. Add players again from the LAN session panel and set
their passwords and visibility. This reset does not change the campaign
`data/` folder or the per-document visibility defaults.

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
all logged-in users. Players can edit visible character and note files. A
character or note is locked while another user edits it. The map is shared
through `data/system/maps/lan-active.json`.
Players can draw and erase map sketches and move existing tokens, while the
server rejects changes to fog and the rest of the map. Table tools are shared
through `data/system/tools/lan-active.json`: the GM controls all tools other than
Dice, which each player can use themselves. Players see the GM's selected tool
and live table updates but cannot change those tools. To start from a saved scene, the GM opens the Map workspace
and uses **Load selected** to load one from `data/maps/`; it then becomes the
shared LAN map.

LAN mode uses short polling for live changes. This is intended for a small
group on a trusted private network. The local HTTP connection is not encrypted,
so do not forward the server port to the public internet.

## Publishing the static site

Stop the server, then upload the updated `data/` folder as you normally do.
The static app does not require the LAN server and keeps its existing browser
storage behavior.
