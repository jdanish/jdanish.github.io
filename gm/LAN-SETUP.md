# LAN sessions

Run a shared session from this folder so players on the same Wi-Fi/network can
view rulebooks, move tokens on the map, edit visible characters/notes, and chat.
No Python packages are required.

## Quick start (Windows)

1. **Unzip the folder** somewhere easy to find (like your Desktop or Documents).
   Do not run it directly from inside the `.zip` preview window.
2. **Double-click `Start LAN Session.bat`.**
   - If Python 3 isn't installed yet, the window will offer to install it for
     you or open the official Python download page. If you use the installer,
     check **Add python.exe to PATH** if shown, then double-click
     `Start LAN Session.bat` again.
   - If Windows Firewall pops up asking whether Python can accept connections,
     click **Allow** on your private/home network.
3. **Set up your GM password.**
   - Your browser will open automatically to the local address on port `8765`.
   - Copy the **FIRST-RUN SETUP CODE** printed in the black server window,
     enter it in the browser, and choose a GM password.
4. **Invite players.**
   - Share the **Share with players on Wi-Fi** address printed in the black
     window with anyone on the same network.
   - In the app, click **LAN session** (bottom-right corner) to add each
     player login, set their password, and choose what documents they can see.
5. **Keep the black window open** while you play. Close it or press `Ctrl+C`
   when you're done.

Forgot your GM password? Close the server window and double-click
**`Reset LAN Passwords.bat`**. Your campaign `data/` folder (characters, notes,
maps) is not touched.

## Quick start (Mac)

1. Double-click `Start LAN Session.command`. If macOS blocks it, right-click
   the file and choose **Open**.
   If Python 3 isn't installed, download the **macOS installer** from
   the official Python website (`python.org/downloads/macos/`).
2. Follow steps 3–5 above.

## Shared data and permissions

The server reads and writes the `data/` folder beside `lan_server.py` and keeps
`data/manifest.json` up to date after document or map changes, so the folder
stays ready if you later publish a static copy.

Login records and session access settings are stored outside the app folder in
your OS user's `~/.savage-worlds-gm-lan/` folder (so zipping this folder will
not share your passwords). The **LAN session** panel shows the exact data
folder being used.

- The GM can set default visibility for characters, notes, and monsters, and
  override visibility per player. Rulebook files remain available to all
  logged-in users.
- Players can edit visible character and note files (locked while someone else
  edits them). Both GMs and players can toggle YAML `statuses:` on visible
  characters and monsters without acquiring an edit lock.
- The shared map lives at `data/system/maps/lan-active.json`. Players can draw,
  erase sketches, move existing tokens, use blast templates, and use the
  Pointer tool; the GM controls fog and other map changes. To start from a
  saved scene, load one from `data/maps/` via **Load selected** in the Map
  workspace.
- Table tools are shared through `data/system/tools/lan-active.json`: the GM
  controls all tools except Dice, which each player can use themselves.

LAN mode is intended for a small group on a trusted private network. The local
HTTP connection is not encrypted, so do not forward the server port to the
public internet.

## Advanced options & troubleshooting

If the default port (`8765`) is already in use, double-clicking the start file
again will print a message and open the existing server in your browser. To
run with custom settings, open Terminal (Mac) or Command Prompt (Windows) in
the folder containing `lan_server.py`:

| Flag | What it does |
| --- | --- |
| `--host ADDRESS` | Network interface to bind to (default `0.0.0.0`, allowing LAN connections). |
| `--port NUMBER` | Listening port (default `8765`). |
| `--data-dir PATH` | Use an existing campaign `data/` folder instead of the `data/` folder beside `lan_server.py`. |
| `--reset` | Clear the GM login, all player accounts, and visibility overrides, then print a new one-time setup code. |
| `--verbose` | Log every HTTP request to the terminal window. |

Examples:
- Mac: `python3 lan_server.py --port 9000`
- Windows: `py -3 lan_server.py --port 9000`
- Custom data folder (Mac): `python3 lan_server.py --data-dir "/full/path/to/data"`
- Custom data folder (Windows): `py -3 lan_server.py --data-dir "C:\\path\\to\\data"`

## Publishing the static site

Stop the server, then upload the updated `data/` folder as you normally do.
The static app does not require the LAN server and keeps its existing browser
storage behavior.
