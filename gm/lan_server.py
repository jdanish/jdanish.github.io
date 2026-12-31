#!/usr/bin/env python3
"""Local network server for Savage Worlds GM.

The server serves the existing static app and exposes authenticated APIs for
shared campaign data. Campaign documents are written to ./data so the same
folder can later be published as a static site.
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import hmac
import json
import math
import mimetypes
import os
import posixpath
import random
import re
import secrets
import socket
import sys
import tempfile
import threading
import time
import unicodedata
import urllib.parse
import webbrowser
from typing import List, Optional
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

APP_ROOT = Path(__file__).resolve().parent
DATA_ROOT = (APP_ROOT / "data").resolve()
HOME_STATE = Path.home() / ".savage-worlds-gm-lan"
CONFIG_FILE = HOME_STATE / "session.json"
CHAT_HISTORY_FILE = HOME_STATE / "chat-history.json"
PBKDF_ROUNDS = 310_000
MAX_BODY = 32 * 1024 * 1024
MAX_IMAGE_BYTES = 20 * 1024 * 1024
ALLOWED_IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".avif"}
SESSION_TTL = 12 * 60 * 60
LOCK_TTL = 90
PRESENCE_TTL = 20
MAP_PING_TTL = 1.8
STATE_LOCK = threading.RLock()
SESSIONS = {}
EDIT_LOCKS = {}
DISPLAY_STATE = {"updatedAt": 0}
MAP_PINGS = []
MAP_PING_LAST = {}
# Seed revision with millisecond epoch so open browser tabs see a change after a server restart.
REVISION = int(time.time() * 1000)
VERBOSE_LOGGING = False


def atomic_write_text(target: Path, text: str, mode: Optional[int] = None) -> None:
    """Write UTF-8 text atomically using a unique temp file in the target folder."""
    target.parent.mkdir(parents=True, exist_ok=True)
    fd, temp_name = tempfile.mkstemp(prefix=f".{target.name}.", suffix=".tmp", dir=str(target.parent))
    temp_path = Path(temp_name)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            handle.write(text)
        if mode is not None:
            os.chmod(temp_path, mode)
        temp_path.replace(target)
    except Exception:
        temp_path.unlink(missing_ok=True)
        raise


def atomic_write_bytes(target: Path, data: bytes, mode: Optional[int] = None) -> None:
    """Write raw bytes atomically using a unique temp file in the target folder."""
    target.parent.mkdir(parents=True, exist_ok=True)
    fd, temp_name = tempfile.mkstemp(prefix=f".{target.name}.", suffix=".tmp", dir=str(target.parent))
    temp_path = Path(temp_name)
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(data)
        if mode is not None:
            os.chmod(temp_path, mode)
        temp_path.replace(target)
    except Exception:
        temp_path.unlink(missing_ok=True)
        raise


def clean_path(value: str) -> str:
    path = urllib.parse.unquote(str(value or "")).replace("\\", "/").lstrip("/")
    parts = [p for p in path.split("/") if p and p != "."]
    if any(p == ".." or "\x00" in p for p in parts):
        raise ValueError("Invalid file path")
    return "/".join(parts)


def data_path(value: str) -> Path:
    normalized = clean_path(value)
    target = (DATA_ROOT / normalized).resolve()
    if target != DATA_ROOT and DATA_ROOT not in target.parents:
        raise ValueError("Invalid file path")
    return target


def system_state_path(name: str, legacy_name: str) -> Path:
    """Return the new private state path, falling back when reading legacy data."""
    current = data_path(f"system/{name}")
    legacy = data_path(legacy_name)
    return current if current.exists() or not legacy.exists() else legacy


def password_record(password: str, salt: Optional[bytes] = None) -> dict:
    salt = salt or secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, PBKDF_ROUNDS)
    return {"salt": base64.b64encode(salt).decode(), "hash": base64.b64encode(digest).decode()}


def password_matches(password: str, record: dict) -> bool:
    try:
        salt = base64.b64decode(record["salt"])
        actual = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, PBKDF_ROUNDS)
        expected = base64.b64decode(record["hash"])
        return hmac.compare_digest(actual, expected)
    except Exception:
        return False


def load_config() -> dict:
    HOME_STATE.mkdir(parents=True, exist_ok=True)
    if CONFIG_FILE.exists():
        try:
            value = json.loads(CONFIG_FILE.read_text(encoding="utf-8"))
            if isinstance(value, dict) and isinstance(value.get("players"), dict):
                value.setdefault("visibilityDefaults", {"characters": True, "notes": True, "NPCs and Monsters": True})
                value.setdefault("documentVisibilityDefaults", {})
                value.setdefault("visibilityOverrides", {})
                value.setdefault("notePrivacy", {})
                value.setdefault("gm", {})
                if not value.get("gm"):
                    code = value.get("bootstrapCode")
                    if not code:
                        code = secrets.token_urlsafe(18)
                        value["bootstrapCode"] = code
                        value["bootstrapHash"] = hashlib.sha256(code.encode()).hexdigest()
                        save_config(value)
                    if "--reset" not in sys.argv:
                        print("\n" + "=" * 62)
                        print("  FIRST-RUN SETUP CODE (enter this in your browser):")
                        print(f"  {code}")
                        print("=" * 62 + "\n")
                return value
        except (OSError, ValueError):
            pass
    bootstrap = secrets.token_urlsafe(18)
    value = {
        "bootstrapHash": hashlib.sha256(bootstrap.encode()).hexdigest(),
        "bootstrapCode": bootstrap,
        "players": {},
        "gm": {},
        "visibilityDefaults": {"characters": True, "notes": True, "NPCs and Monsters": True},
        "documentVisibilityDefaults": {},
        "visibilityOverrides": {},
        "notePrivacy": {},
    }
    save_config(value)
    if "--reset" not in sys.argv:
        print("\n" + "=" * 62)
        print("  FIRST-RUN SETUP CODE (enter this in your browser):")
        print(f"  {bootstrap}")
        print("=" * 62 + "\n")
    return value


def save_config(config: dict) -> None:
    atomic_write_text(CONFIG_FILE, json.dumps(config, indent=2) + "\n", mode=0o600)


CONFIG = load_config()


def public_players() -> List[dict]:
    with STATE_LOCK:
        return [{"name": name} for name in sorted(CONFIG["players"], key=str.casefold)]


def read_chat_history() -> list[dict]:
    try:
        value = json.loads(CHAT_HISTORY_FILE.read_text(encoding="utf-8")) if CHAT_HISTORY_FILE.is_file() else []
    except (OSError, ValueError):
        return []
    return [item for item in value if isinstance(item, dict)] if isinstance(value, list) else []


def write_chat_history(history: list[dict]) -> None:
    atomic_write_text(CHAT_HISTORY_FILE, json.dumps(history, ensure_ascii=False, indent=2) + "\n")


def chat_message_visible(message: dict, user: dict) -> bool:
    recipient_type = message.get("recipientType")
    if recipient_type == "all":
        return True
    if message.get("from") == user["name"]:
        return True
    if user["role"] == "gm":
        return recipient_type == "gm"
    if recipient_type == "gm":
        return False
    recipient = str(message.get("recipient", ""))
    return recipient.casefold() == str(user["name"]).casefold()


def is_clues_path(path: str) -> bool:
    low = str(path or "").lower()
    return low == "clues-and-npcs.json" or low.startswith("clues/") or low.startswith("system/clues/")


def filter_clues_for_player(user: dict, store: dict) -> dict:
    if not isinstance(store, dict):
        return {"version": 1, "name": "", "updatedAt": 0, "entries": [], "links": []}
    raw_entries = store.get("entries", [])
    entries = []
    if isinstance(raw_entries, list):
        for entry in raw_entries:
            if not isinstance(entry, dict) or entry.get("playerSafe") is not True:
                continue
            note_path = ""
            raw_note = str(entry.get("notePath") or "").strip()
            if raw_note:
                try:
                    cleaned = clean_path(raw_note)
                    if visible_to(user, cleaned):
                        note_path = cleaned
                except ValueError:
                    note_path = ""
            entries.append({
                "id": str(entry.get("id") or ""),
                "kind": str(entry.get("kind") or "clue"),
                "name": str(entry.get("name") or "").strip(),
                "status": str(entry.get("status") or "Unknown").strip(),
                "summary": str(entry.get("summary") or "").strip(),
                "notePath": note_path,
                "playerSafe": True,
            })
    safe_ids = {e["id"] for e in entries if e["id"]}
    safe_ids.add("__the_party__")
    raw_links = store.get("links", [])
    links = []
    if isinstance(raw_links, list):
        for link in raw_links:
            if not isinstance(link, dict) or link.get("playerSafe") is not True:
                continue
            from_id = str(link.get("fromId") or "")
            to_id = str(link.get("toId") or "")
            if from_id in safe_ids and to_id in safe_ids:
                links.append({
                    "id": str(link.get("id") or ""),
                    "fromId": from_id,
                    "toId": to_id,
                    "label": str(link.get("label") or "linked to").strip(),
                    "summary": str(link.get("summary") or "").strip(),
                    "playerSafe": True,
                })
    return {
        "version": 1,
        "name": str(store.get("name") or "").strip(),
        "updatedAt": int(store.get("updatedAt") or 0),
        "entries": entries,
        "links": links,
    }


def note_privacy_entry(path: str) -> Optional[dict]:
    with STATE_LOCK:
        privacy = CONFIG.setdefault("notePrivacy", {})
        entry = privacy.get(path)
        return dict(entry) if isinstance(entry, dict) else None


def is_private_note_hidden_from(user: dict, path: str) -> bool:
    entry = note_privacy_entry(path)
    if not entry or entry.get("visibility") != "private":
        return False
    owner = str(entry.get("owner", "")).casefold()
    return str(user.get("name", "")).casefold() != owner


def is_note_owned_by(user: dict, path: str) -> bool:
    entry = note_privacy_entry(path)
    if not entry:
        return False
    owner = str(entry.get("owner", "")).casefold()
    return str(user.get("name", "")).casefold() == owner


def visible_to(user: dict, path: str) -> bool:
    if is_private_note_hidden_from(user, path):
        return False
    if user["role"] == "gm":
        return True
    if is_clues_path(path):
        return False
    category = path.split("/", 1)[0].lower()
    if category not in {"characters", "notes", "NPCs and Monsters", "monsters"}:
        return True
    entry = note_privacy_entry(path)
    if entry and entry.get("visibility") == "shared":
        return True
    with STATE_LOCK:
        defaults = CONFIG["visibilityDefaults"]
        overrides = CONFIG["visibilityOverrides"].get(user["name"], {})
        document_default = CONFIG["documentVisibilityDefaults"].get(path, defaults.get(category, True))
    return bool(overrides.get(path, document_default))


def build_visibility_summary(user: dict) -> dict:
    with STATE_LOCK:
        player_names = sorted(CONFIG["players"], key=str.casefold)
        raw_privacy = {k: dict(v) for k, v in CONFIG.setdefault("notePrivacy", {}).items() if isinstance(v, dict)}
    all_docs = [
        name for name in list_data_files()
        if name.lower().startswith(("characters/", "notes/", "NPCs and Monsters/", "monsters/"))
        and name.lower().endswith(".md")
        and visible_to(user, name)
    ]
    total_players = len(player_names)
    summary = {}
    for doc_path in all_docs:
        entry = raw_privacy.get(doc_path)
        if entry and entry.get("visibility") == "private":
            summary[doc_path] = {
                "state": "private",
                "owner": str(entry.get("owner", "")),
                "sharedCount": 0,
                "totalPlayers": total_players,
            }
            continue
        if user["role"] == "gm":
            visible_players = [
                pname for pname in player_names
                if visible_to({"name": pname, "role": "player"}, doc_path)
            ]
            count = len(visible_players)
            if total_players == 0:
                doc_default = CONFIG["documentVisibilityDefaults"].get(
                    doc_path, CONFIG["visibilityDefaults"].get(doc_path.split("/", 1)[0].lower(), True)
                )
                state = "shared" if (doc_default or (entry and entry.get("visibility") == "shared")) else "hidden"
            elif count == 0:
                state = "hidden"
            elif count == total_players:
                state = "shared"
            else:
                state = "partial"
            summary[doc_path] = {
                "state": state,
                "owner": str(entry.get("owner", "")) if entry else "",
                "sharedCount": count,
                "totalPlayers": total_players,
            }
        else:
            other_players = [pname for pname in player_names if pname.casefold() != str(user.get("name", "")).casefold()]
            visible_others = [
                pname for pname in other_players
                if visible_to({"name": pname, "role": "player"}, doc_path)
            ]
            summary[doc_path] = {
                "state": "shared" if (visible_others or not other_players) else "gm-only",
                "owner": str(entry.get("owner", "")) if entry else "",
                "sharedCount": len(visible_others),
                "totalPlayers": len(other_players),
            }
    return summary


def valid_session(token: str) -> Optional[dict]:
    with STATE_LOCK:
        session = SESSIONS.get(token)
        if not session or session["expires"] < time.time():
            SESSIONS.pop(token, None)
            return None
        session["expires"] = time.time() + SESSION_TTL
        return session


def list_data_files() -> list[str]:
    return sorted(p.relative_to(DATA_ROOT).as_posix() for p in DATA_ROOT.rglob("*") if p.is_file() and p.name not in {".DS_Store", "server-data.json"})


def write_manifest() -> None:
    paths = set(list_data_files())
    paths.add("manifest.json")
    manifest = {"version": 1, "files": sorted(paths)}
    atomic_write_text(DATA_ROOT / "manifest.json", json.dumps(manifest, indent=2) + "\n")


def strip_yaml_statuses(text: str) -> str:
    """Return text with the YAML front-matter `statuses:` line/block removed for comparison."""
    normalized = str(text or "").replace("\r\n", "\n")
    match = re.match(r"^---\s*\n([\s\S]*?)\n---(\s*\n?)", normalized)
    if not match:
        return normalized.strip()
    lines = match.group(1).split("\n")
    cleaned = []
    i = 0
    while i < len(lines):
        if re.match(r"^statuses\s*:", lines[i], re.IGNORECASE):
            rest = re.sub(r"^statuses\s*:\s*", "", lines[i], flags=re.IGNORECASE).strip()
            if not rest:
                while i + 1 < len(lines) and re.match(r"^\s+(?:-|$)", lines[i + 1]):
                    i += 1
            i += 1
            continue
        cleaned.append(lines[i])
        i += 1
    body = normalized[match.end():].strip()
    return "\n".join(line.strip() for line in cleaned if line.strip()) + "\n---\n" + body


def is_status_only_change(old_text: Optional[str], new_text: str) -> bool:
    if old_text is None:
        return False
    return strip_yaml_statuses(old_text) == strip_yaml_statuses(new_text)


class Handler(SimpleHTTPRequestHandler):
    server_version = "SavageWorldsGM/1.0"

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(APP_ROOT), **kwargs)

    _QUIET_ERROR_PATHS = frozenset({
        ("/api/me", 401),        # Expected check before a browser signs in.
        ("/api/map-pings", 401), # Background poll from a tab whose session isn't active yet.
        ("/favicon.ico", 404),
    })

    def log_message(self, fmt, *args):
        # Keep the terminal clean by default: log only errors (unless --verbose
        # is passed) and strip query strings so tokens/passwords are never printed.
        message = fmt % args
        match = re.search(r'"(GET|POST|PUT|DELETE|HEAD|OPTIONS) ([^ ]+) HTTP/[^"]+" (\d{3})', message)
        if match:
            method, raw_target, status_str = match.groups()
            status = int(status_str)
            safe_path = urllib.parse.urlparse(raw_target).path
            if not VERBOSE_LOGGING:
                if status < 400 or (safe_path, status) in self._QUIET_ERROR_PATHS:
                    return
            print(f"{self.client_address[0]} - \"{method} {safe_path}\" {status}")
            return
        safe_message = re.sub(r"(GET|POST|PUT|DELETE|HEAD|OPTIONS) ([^ ?]+)[^ ]*", r"\1 \2", message)
        print(f"{self.client_address[0]} - {safe_message}")

    def send_json(self, status: int, value: dict | list):
        body = json.dumps(value, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def body_json(self) -> dict:
        size = int(self.headers.get("Content-Length", "0"))
        if size > MAX_BODY:
            raise ValueError("Request is too large")
        raw = self.rfile.read(size) if size else b"{}"
        value = json.loads(raw.decode("utf-8"))
        if not isinstance(value, dict):
            raise ValueError("Expected a JSON object")
        return value

    def user(self) -> dict | None:
        header = self.headers.get("Authorization", "")
        if header.startswith("Bearer "):
            return valid_session(header[7:])
        # Allow query-string tokens only on /api/asset so <img> tags can load protected images.
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/api/asset":
            token = urllib.parse.parse_qs(parsed.query).get("token", [""])[0]
            return valid_session(token)
        return None

    def collect_presence(self, touch_token: str = "") -> list[dict]:
        now = time.time()
        with STATE_LOCK:
            if touch_token:
                session = SESSIONS.get(touch_token)
                if session:
                    session["presenceAt"] = now
            online = {}
            for active in SESSIONS.values():
                if active.get("presenceAt", 0) >= now - PRESENCE_TTL:
                    online[(active["role"], active["name"])] = {"name": active["name"], "role": active["role"], "lastSeen": int(active["presenceAt"] * 1000)}
        return sorted(online.values(), key=lambda item: (item["role"] != "gm", item["name"].casefold()))

    def require_user(self) -> Optional[dict]:
        user = self.user()
        if not user:
            self.send_json(401, {"error": "Please log in again."})
        return user

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        query = urllib.parse.parse_qs(parsed.query)
        if path == "/api/status":
            with STATE_LOCK:
                configured = bool(CONFIG.get("gm"))
                rev = REVISION
            self.send_json(200, {"configured": configured, "revision": rev})
            return
        if path == "/api/display-state":
            with STATE_LOCK:
                snapshot = dict(DISPLAY_STATE)
            self.send_json(200, snapshot)
            return
        if path.startswith("/api/"):
            user = self.require_user()
            if not user: return
            if path == "/api/me":
                with STATE_LOCK:
                    rev = REVISION
                self.send_json(200, {"name": user["name"], "role": user["role"], "players": public_players(), "revision": rev})
                return
            if path == "/api/presence":
                header = self.headers.get("Authorization", "")
                bearer = header[7:] if header.startswith("Bearer ") else ""
                users = self.collect_presence(bearer)
                self.send_json(200, {"users": users, "ttl": PRESENCE_TTL})
                return
            if path == "/api/chat":
                with STATE_LOCK:
                    messages = read_chat_history()
                visible = [message for message in messages if chat_message_visible(message, user)]
                self.send_json(200, {"messages": visible, "players": public_players()})
                return
            if path == "/api/note-privacy":
                with STATE_LOCK:
                    raw_privacy = CONFIG.setdefault("notePrivacy", {})
                    user_key = str(user.get("name", "")).casefold()
                    filtered = {
                        doc_path: {"owner": str(info.get("owner", "")), "visibility": "private" if info.get("visibility") == "private" else "shared"}
                        for doc_path, info in raw_privacy.items()
                        if isinstance(info, dict) and (
                            str(info.get("owner", "")).casefold() == user_key
                            or info.get("visibility") == "shared"
                        )
                    }
                self.send_json(200, {"privacy": filtered, "visibility": build_visibility_summary(user)})
                return
            if path == "/api/admin":
                if user["role"] != "gm": self.send_json(403, {"error": "GM access required."}); return
                documents = [{"path": name, "category": name.split("/", 1)[0]} for name in list_data_files() if name.startswith(("characters/", "notes/", "NPCs and Monsters/", "monsters/")) and name.lower().endswith(".md") and visible_to(user, name)]
                self.send_json(200, {"players": public_players(), "documents": documents, "dataFolder": str(DATA_ROOT), "defaults": CONFIG["visibilityDefaults"], "documentDefaults": CONFIG["documentVisibilityDefaults"], "overrides": CONFIG["visibilityOverrides"]})
                return
            if path == "/api/files":
                files = [name for name in list_data_files() if visible_to(user, name) and (user["role"] == "gm" or name != "manifest.json")]
                self.send_json(200, {"files": files, "revision": REVISION})
                return
            if path == "/api/file":
                try: name = clean_path(query.get("path", [""])[0]); target = data_path(name)
                except ValueError as error: self.send_json(400, {"error": str(error)}); return
                if not visible_to(user, name): self.send_json(403, {"error": "This document is private." if is_private_note_hidden_from(user, name) else "This document is hidden by the GM."}); return
                if name == "server-data.json" or (name == "manifest.json" and user["role"] != "gm"):
                    self.send_json(403, {"error": "This internal data file is not available in a player session."}); return
                if not target.is_file(): self.send_json(404, {"error": "File not found."}); return
                if target.stat().st_size > MAX_BODY: self.send_json(413, {"error": "File is too large for this endpoint."}); return
                try: text = target.read_text(encoding="utf-8")
                except UnicodeDecodeError:
                    self.send_json(415, {"error": "Binary file is not supported by /api/file; use /api/asset."}); return
                if name == "manifest.json":
                    try:
                        manifest = json.loads(text)
                        if isinstance(manifest, dict) and isinstance(manifest.get("files"), list):
                            manifest["files"] = [p for p in manifest["files"] if visible_to(user, clean_path(p))]
                            text = json.dumps(manifest, indent=2) + "\n"
                    except (ValueError, TypeError):
                        pass
                if name == "workspace.json":
                    try:
                        workspace = json.loads(text)
                        workspace["openPaths"] = [p for p in workspace.get("openPaths", []) if visible_to(user, clean_path(p))]
                        if workspace.get("activePath") and not visible_to(user, clean_path(workspace["activePath"])): workspace["activePath"] = ""
                        text = json.dumps(workspace)
                    except (ValueError, TypeError): text = "{}"
                self.send_json(200, {"path": name, "text": text, "revision": REVISION})
                return
            if path == "/api/asset":
                try: name = clean_path(query.get("path", [""])[0]); target = data_path(name)
                except ValueError as error: self.send_json(400, {"error": str(error)}); return
                if not visible_to(user, name): self.send_json(403, {"error": "This asset is hidden by the GM."}); return
                if not target.is_file(): self.send_json(404, {"error": "Asset not found."}); return
                payload = target.read_bytes()
                self.send_response(200); self.send_header("Content-Type", mimetypes.guess_type(target.name)[0] or "application/octet-stream")
                self.send_header("Content-Length", str(len(payload))); self.send_header("Cache-Control", "no-store"); self.end_headers(); self.wfile.write(payload)
                return
            if path == "/api/locks":
                with STATE_LOCK:
                    self.cleanup_locks()
                    locks = {name: dict(info) for name, info in EDIT_LOCKS.items()}
                self.send_json(200, {"locks": locks}); return
            if path == "/api/map":
                target = system_state_path("maps/lan-active.json", "maps/lan-active.json")
                with STATE_LOCK:
                    rev = REVISION
                    if target.is_file():
                        try: scene = json.loads(target.read_text(encoding="utf-8"))
                        except ValueError: scene = {}
                    else: scene = {}
                self.send_json(200, {"scene": scene, "revision": rev}); return
            if path == "/api/map-pings":
                now = time.time()
                with STATE_LOCK:
                    MAP_PINGS[:] = [ping for ping in MAP_PINGS if ping["expiresAt"] > now * 1000]
                    pings = [{key: value for key, value in ping.items() if key != "ownerToken"} for ping in MAP_PINGS]
                self.send_json(200, {"pings": pings}); return
            if path == "/api/tools":
                target = system_state_path("tools/lan-active.json", "tools/lan-active.json")
                try: shared = json.loads(target.read_text(encoding="utf-8")) if target.is_file() else {}
                except (OSError, ValueError): shared = {}
                self.send_json(200, {"state": shared, "revision": REVISION}); return
            if path == "/api/clues":
                meta_target = data_path("system/clues/lan-active.json")
                active_file = ""
                store = {"version": 1, "name": "", "updatedAt": 0, "entries": [], "links": []}
                try:
                    meta = json.loads(meta_target.read_text(encoding="utf-8")) if meta_target.is_file() else {}
                    if isinstance(meta, dict):
                        active_file = str(meta.get("activeFile") or "").strip()
                except (OSError, ValueError):
                    active_file = ""
                if active_file:
                    try:
                        cleaned = clean_path(active_file)
                        low = cleaned.lower()
                        if low == "clues-and-npcs.json" or (low.startswith("clues/") and low.endswith(".json")):
                            file_target = data_path(cleaned)
                            if file_target.is_file():
                                loaded = json.loads(file_target.read_text(encoding="utf-8"))
                                if isinstance(loaded, dict):
                                    store = loaded
                            active_file = cleaned
                        else:
                            active_file = ""
                    except (OSError, ValueError):
                        active_file = ""
                payload_store = store if user["role"] == "gm" else filter_clues_for_player(user, store)
                with STATE_LOCK:
                    rev = REVISION
                self.send_json(200, {"activeFile": active_file, "store": payload_store, "revision": rev}); return
            if path == "/api/dice-history":
                target = system_state_path("tools/lan-dice-history.json", "tools/lan-dice-history.json")
                try:
                    stored = json.loads(target.read_text(encoding="utf-8")) if target.is_file() else {}
                    history = stored.get("history", []) if isinstance(stored, dict) else []
                except (OSError, ValueError): history = []
                self.send_json(200, {"history": history if isinstance(history, list) else []}); return
            if path == "/api/changes":
                try: since = int(query.get("since", ["0"])[0])
                except ValueError: since = 0
                include = {item.strip() for item in query.get("include", [""])[0].split(",") if item.strip()}
                with STATE_LOCK:
                    rev = REVISION
                    payload = {"revision": rev, "changed": rev != since}
                    if "locks" in include:
                        self.cleanup_locks()
                        payload["locks"] = {name: dict(info) for name, info in EDIT_LOCKS.items()}
                if "presence" in include:
                    header = self.headers.get("Authorization", "")
                    bearer = header[7:] if header.startswith("Bearer ") else ""
                    payload["users"] = self.collect_presence(bearer)
                    payload["ttl"] = PRESENCE_TTL
                self.send_json(200, payload); return
            self.send_json(404, {"error": "Unknown API route."}); return

        # Decode and normalize static paths before checking /data/ so encoded URLs cannot bypass API permissions.
        decoded_path = urllib.parse.unquote(path).replace("\\", "/")
        if "\x00" in decoded_path:
            self.send_error(400)
            return
        normalized_path = posixpath.normpath(decoded_path)
        if not normalized_path.startswith("/"):
            normalized_path = "/" + normalized_path
        # The data tree is only available through permission-checked APIs.
        if normalized_path == "/data/config.js":
            target = APP_ROOT / "data" / "config.js"
            if not target.is_file(): self.send_error(404); return
            payload = target.read_bytes() + b"\nwindow.GM_LAN_MODE = true;\n"
            self.send_response(200); self.send_header("Content-Type", "text/javascript; charset=utf-8"); self.send_header("Content-Length", str(len(payload))); self.send_header("Cache-Control", "no-store"); self.end_headers(); self.wfile.write(payload)
            return
        if normalized_path == "/data" or normalized_path.startswith("/data/"):
            self.send_error(404)
            return
        super().do_GET()

    def end_headers(self):
        path = urllib.parse.urlparse(self.path).path.lower()
        if path.endswith((".html", ".js", ".css", "/")):
            if not any(h.lower().startswith(b"cache-control:") for h in getattr(self, "_headers_buffer", [])):
                self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def cleanup_locks(self):
        now = time.time()
        with STATE_LOCK:
            for name, lock in list(EDIT_LOCKS.items()):
                if lock["expires"] < now:
                    EDIT_LOCKS.pop(name, None)

    def do_POST(self):
        global REVISION
        path = urllib.parse.urlparse(self.path).path
        try: body = self.body_json()
        except (ValueError, json.JSONDecodeError) as error: self.send_json(400, {"error": str(error)}); return
        if path == "/api/setup":
            if CONFIG.get("gm"):
                self.send_json(409, {"error": "Setup is already complete."}); return
            code = str(body.get("code", "")); password = str(body.get("password", ""))
            if not hmac.compare_digest(hashlib.sha256(code.encode()).hexdigest(), CONFIG.get("bootstrapHash", "")):
                self.send_json(403, {"error": "Setup code is incorrect."}); return
            if len(password) < 8:
                self.send_json(400, {"error": "Choose a password with at least 8 characters."}); return
            CONFIG["gm"] = {"name": "GM", "password": password_record(password)}
            CONFIG.pop("bootstrapHash", None); CONFIG.pop("bootstrapCode", None); save_config(CONFIG)
            print("[LAN] GM password configured.")
            self.send_json(200, {"ok": True}); return
        if path == "/api/login":
            name = str(body.get("name", "")).strip(); password = str(body.get("password", ""))
            with STATE_LOCK:
                gm = CONFIG.get("gm", {})
                if name.casefold() == "gm" and gm and password_matches(password, gm.get("password", {})):
                    account = {"name": "GM", "role": "gm"}
                else:
                    player = next((v for k, v in CONFIG["players"].items() if k.casefold() == name.casefold()), None)
                    if not player or not password_matches(password, player.get("password", {})):
                        self.send_json(401, {"error": "Name or password is incorrect."}); return
                    account = {"name": player["name"], "role": "player"}
                token = secrets.token_urlsafe(32)
                SESSIONS[token] = {**account, "expires": time.time() + SESSION_TTL, "presenceAt": time.time()}
            print(f"[LAN] {account['name']} ({account['role']}) signed in.")
            self.send_json(200, {"token": token, "name": account["name"], "role": account["role"]}); return
        user = self.require_user()
        if not user: return
        if path == "/api/logout":
            token = self.headers.get("Authorization", "")[7:]
            with STATE_LOCK:
                SESSIONS.pop(token, None)
            self.send_json(200, {"ok": True}); return
        if path == "/api/map-pings":
            try:
                x = float(body.get("x")); y = float(body.get("y"))
            except (TypeError, ValueError):
                self.send_json(400, {"error": "Choose a valid map location."}); return
            if not math.isfinite(x) or not math.isfinite(y) or not (0 <= x <= 1800 and 0 <= y <= 1200):
                self.send_json(400, {"error": "Choose a valid map location."}); return
            token = self.headers.get("Authorization", "")[7:]
            now = time.time()
            with STATE_LOCK:
                last_ping = MAP_PING_LAST.get(token, 0)
                if now - last_ping < 0.08:
                    self.send_json(429, {"error": "Wait a moment before pinging again."}); return
                MAP_PING_LAST[token] = now
                MAP_PINGS[:] = [ping for ping in MAP_PINGS if ping["expiresAt"] > now * 1000]
                requested_id = str(body.get("id", ""))[:64]
                ping = next((item for item in MAP_PINGS if item["id"] == requested_id), None) if requested_id else None
                if ping and ping.get("ownerToken") != token:
                    self.send_json(403, {"error": "That map ping belongs to another user."}); return
                if ping is None:
                    ping = {"id": secrets.token_urlsafe(8), "ownerToken": token}
                    MAP_PINGS.append(ping)
                ping.update({"x": x, "y": y, "name": user["name"], "role": user["role"], "createdAt": int(now * 1000), "expiresAt": int((now + MAP_PING_TTL) * 1000)})
                MAP_PINGS[:] = MAP_PINGS[-40:]
                response_ping = {key: value for key, value in ping.items() if key != "ownerToken"}
            self.send_json(200, {"ping": response_ping}); return
        if path == "/api/dice-history":
            markup = str(body.get("markup", "")).strip()[:12000]
            if not markup: self.send_json(400, {"error": "Enter a roll result."}); return
            target = data_path("system/tools/lan-dice-history.json")
            try:
                target.parent.mkdir(parents=True, exist_ok=True)
                with STATE_LOCK:
                    try:
                        stored = json.loads(target.read_text(encoding="utf-8")) if target.is_file() else {}
                        history = stored.get("history", []) if isinstance(stored, dict) else []
                    except (OSError, ValueError): history = []
                    if not isinstance(history, list): history = []
                    history.insert(0, {"id": secrets.token_urlsafe(9), "timestamp": int(time.time() * 1000), "name": user["name"], "markup": markup})
                    atomic_write_text(target, json.dumps({"version": 1, "history": history}, ensure_ascii=False, indent=2) + "\n")
                    data_path("tools/lan-dice-history.json").unlink(missing_ok=True)
                    write_manifest()
                    REVISION += 1
            except (OSError, TypeError, ValueError) as error:
                self.send_json(500, {"error": f"Could not save dice history: {error}"}); return
            self.send_json(200, {"history": history}); return
        # Atomic server-side draw from the shared extra deck so concurrent GM/player draws
        # do not overwrite each other; stamps deckUpdatedAt so the GM poll merges newer draws.
        if path == "/api/deck-draw":
            reason = str(body.get("reason", "")).strip()[:120]
            target = data_path("system/tools/lan-active.json")
            suits = [
                {"name": "Clubs", "symbol": "♣", "rank": 0, "red": False},
                {"name": "Diamonds", "symbol": "♦", "rank": 1, "red": True},
                {"name": "Hearts", "symbol": "♥", "rank": 2, "red": True},
                {"name": "Spades", "symbol": "♠", "rank": 3, "red": False},
            ]
            ranks = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"]

            def make_deck():
                deck = [{"value": val, "suit": suit, "rank": idx} for suit in suits for idx, val in enumerate(ranks)]
                deck.extend([{"joker": True, "color": "red"}, {"joker": True, "color": "black"}])
                random.shuffle(deck)
                return deck

            try:
                target.parent.mkdir(parents=True, exist_ok=True)
                with STATE_LOCK:
                    src = system_state_path("tools/lan-active.json", "tools/lan-active.json")
                    try:
                        state = json.loads(src.read_text(encoding="utf-8")) if src.is_file() else {}
                    except (OSError, ValueError):
                        state = {}
                    if not isinstance(state, dict):
                        state = {}
                    extra_deck = state.get("extraDeck") if isinstance(state.get("extraDeck"), list) else []
                    extra_discard = state.get("extraDiscard") if isinstance(state.get("extraDiscard"), list) else []
                    card_draws = state.get("cardDraws") if isinstance(state.get("cardDraws"), list) else []
                    if not extra_deck:
                        extra_deck = list(extra_discard)
                        extra_discard = []
                        random.shuffle(extra_deck)
                    if not extra_deck:
                        extra_deck = make_deck()
                    card = extra_deck.pop(0)
                    extra_discard.append(card)
                    if isinstance(card, dict) and card.get("joker"):
                        random.shuffle(extra_deck)
                    now_ms = int(time.time() * 1000)
                    draw = {
                        "id": secrets.token_urlsafe(9),
                        "card": card,
                        "reason": reason,
                        "drawnBy": user["name"],
                        "timestamp": now_ms,
                    }
                    card_draws = [draw, *card_draws][:12]
                    state["extraDeck"] = extra_deck
                    state["extraDiscard"] = extra_discard
                    state["cardDraws"] = card_draws
                    state["deckUpdatedAt"] = now_ms
                    atomic_write_text(target, json.dumps(state, ensure_ascii=False, indent=2) + "\n")
                    data_path("tools/lan-active.json").unlink(missing_ok=True)
                    write_manifest()
                    REVISION += 1
                    rev = REVISION
            except (OSError, TypeError, ValueError) as error:
                self.send_json(500, {"error": f"Could not draw a card: {error}"}); return
            self.send_json(200, {"ok": True, "state": state, "draw": draw, "revision": rev}); return
        # Allows LAN players to reposition chase tokens along slots 0-8 without mutating
        # the full tools state (dealing cards and editing participants remain GM-only).
        if path == "/api/chase-move":
            participant_id = str(body.get("id", "")).strip()
            try:
                position = int(body.get("position"))
            except (TypeError, ValueError):
                self.send_json(400, {"error": "Enter a valid chase card position (0–8)."}); return
            if not participant_id or not (0 <= position <= 8):
                self.send_json(400, {"error": "Invalid chase participant or position."}); return
            target = data_path("system/tools/lan-active.json")
            try:
                target.parent.mkdir(parents=True, exist_ok=True)
                with STATE_LOCK:
                    src = system_state_path("tools/lan-active.json", "tools/lan-active.json")
                    try:
                        state = json.loads(src.read_text(encoding="utf-8")) if src.is_file() else {}
                    except (OSError, ValueError):
                        state = {}
                    chase = state.get("chase") if isinstance(state, dict) and isinstance(state.get("chase"), dict) else None
                    participants = chase.get("participants") if chase and isinstance(chase.get("participants"), list) else []
                    participant = next((p for p in participants if isinstance(p, dict) and str(p.get("id", "")) == participant_id), None)
                    if participant is None:
                        self.send_json(404, {"error": "Chase participant not found."}); return
                    participant["position"] = position
                    now_ms = int(time.time() * 1000)
                    state["chaseUpdatedAt"] = now_ms
                    atomic_write_text(target, json.dumps(state, ensure_ascii=False, indent=2) + "\n")
                    data_path("tools/lan-active.json").unlink(missing_ok=True)
                    write_manifest()
                    REVISION += 1
                    rev = REVISION
            except (OSError, TypeError, ValueError) as error:
                self.send_json(500, {"error": f"Could not move chase token: {error}"}); return
            self.send_json(200, {"ok": True, "state": state, "revision": rev}); return
        if path == "/api/chat":
            text = str(body.get("text", "")).strip()
            if not text:
                self.send_json(400, {"error": "Enter a message first."}); return
            if len(text) > 2000:
                self.send_json(400, {"error": "Messages can be up to 2,000 characters."}); return
            recipient_type = str(body.get("recipientType", "all"))
            recipient = ""
            if recipient_type == "all":
                recipient_label = "Everyone"
            elif recipient_type == "gm":
                recipient_label = "GM"
            else:
                requested = str(body.get("recipient", "")).strip()
                target_player = next((name for name in CONFIG["players"] if name.casefold() == requested.casefold()), None)
                if requested.casefold() == "gm":
                    recipient_type = "gm"
                    recipient_label = "GM"
                elif target_player:
                    recipient_type = "person"
                    recipient = target_player
                    recipient_label = target_player
                else:
                    self.send_json(400, {"error": "Choose a valid chat recipient."}); return
            message = {"id": secrets.token_urlsafe(10), "timestamp": int(time.time() * 1000), "from": user["name"], "fromRole": user["role"], "recipientType": recipient_type, "recipient": recipient, "recipientLabel": recipient_label, "text": text}
            try:
                with STATE_LOCK:
                    history = read_chat_history()
                    history.append(message)
                    write_chat_history(history)
            except OSError as error:
                self.send_json(500, {"error": f"Could not save chat message: {error}"}); return
            self.send_json(200, {"message": message}); return
        # Accepts an optional subfolder path (clamped inside images/) so imports land in the
        # currently selected gallery folder while deduplicating identical image content.
        if path == "/api/asset":
            content_type = str(body.get("contentType", "")).strip().lower()
            raw_name = str(body.get("name", "image")).replace("\\", "/").split("/")[-1]
            normalized_name = unicodedata.normalize("NFKD", raw_name).encode("ascii", "ignore").decode("ascii")
            safe_name = re.sub(r"[^a-zA-Z0-9._-]+", "-", normalized_name).strip("-") or "image"
            dot = safe_name.rfind(".")
            base = safe_name[:dot] if dot > 0 else safe_name
            ext = safe_name[dot:].lower() if dot > 0 else ""
            if not ext and content_type.startswith("image/"):
                guessed = mimetypes.guess_extension(content_type.split(";", 1)[0].strip()) or ""
                if guessed == ".jpe":
                    guessed = ".jpg"
                if guessed in ALLOWED_IMAGE_EXTS:
                    ext = guessed
            if not (content_type.startswith("image/") or ext in ALLOWED_IMAGE_EXTS):
                self.send_json(400, {"error": "Choose an image file to import."}); return
            if ext and ext not in ALLOWED_IMAGE_EXTS:
                self.send_json(400, {"error": "Unsupported image file type."}); return
            raw_data = body.get("data")
            if not isinstance(raw_data, str) or not raw_data:
                self.send_json(400, {"error": "Image data is missing."}); return
            try:
                payload = base64.b64decode(raw_data, validate=True)
            except (ValueError, TypeError):
                self.send_json(400, {"error": "Invalid image data encoding."}); return
            if not payload:
                self.send_json(400, {"error": "Image file is empty."}); return
            if len(payload) > MAX_IMAGE_BYTES:
                self.send_json(413, {"error": "Image is too large (max 20 MB)."} ); return
            raw_folder = str(body.get("folder", "") or "").strip()
            try:
                folder_rel = clean_path(raw_folder) if raw_folder else "images"
            except ValueError as error:
                self.send_json(400, {"error": str(error)}); return
            if folder_rel != "images" and not folder_rel.startswith("images/"):
                self.send_json(400, {"error": "Images must be saved inside images/."}); return
            try:
                images_dir = data_path(folder_rel)
                with STATE_LOCK:
                    images_dir.mkdir(parents=True, exist_ok=True)
                    for existing in sorted(images_dir.iterdir()):
                        if not existing.is_file():
                            continue
                        try:
                            if existing.stat().st_size == len(payload) and existing.read_bytes() == payload:
                                self.send_json(200, {"path": f"{folder_rel}/{existing.name}", "revision": REVISION}); return
                        except OSError:
                            continue
                    chosen = ""
                    for index in range(1, 1000):
                        candidate_name = f"{base}{ext}" if index == 1 else f"{base}-{index}{ext}"
                        candidate_path = data_path(f"{folder_rel}/{candidate_name}")
                        if not candidate_path.exists():
                            atomic_write_bytes(candidate_path, payload)
                            chosen = candidate_name
                            break
                    if not chosen:
                        self.send_json(409, {"error": "Could not find an available image filename."}); return
                    write_manifest()
                    REVISION += 1
                    rev = REVISION
            except (OSError, ValueError) as error:
                self.send_json(500, {"error": f"Could not save image: {error}"}); return
            self.send_json(200, {"path": f"{folder_rel}/{chosen}", "revision": rev}); return
        if user["role"] != "gm": self.send_json(403, {"error": "GM access required."}); return
        if path == "/api/asset/rename":
            try:
                old_name = clean_path(body.get("oldPath", ""))
                new_raw = str(body.get("newName", "")).replace("\\", "/").strip()
            except ValueError as error:
                self.send_json(400, {"error": str(error)}); return
            if not old_name or not new_raw:
                self.send_json(400, {"error": "Both oldPath and newName are required."}); return
            old_path = data_path(old_name)
            if not old_path.is_file():
                self.send_json(404, {"error": f"Image not found: {old_name}"}); return
            old_ext = old_path.suffix.lower()
            if "/" in new_raw:
                try:
                    new_name = clean_path(new_raw)
                except ValueError as error:
                    self.send_json(400, {"error": str(error)}); return
            else:
                norm_name = unicodedata.normalize("NFKD", new_raw).encode("ascii", "ignore").decode("ascii")
                safe_name = re.sub(r"[^a-zA-Z0-9._-]+", "-", norm_name).strip("-")
                if not safe_name:
                    self.send_json(400, {"error": "Enter a valid image filename."}); return
                if "." not in safe_name and old_ext:
                    safe_name = f"{safe_name}{old_ext}"
                parent = str(pathlib.PurePosixPath(old_name).parent)
                new_name = safe_name if parent == "." else f"{parent}/{safe_name}"
            if pathlib.PurePosixPath(new_name).suffix.lower() not in ALLOWED_IMAGE_EXTS:
                self.send_json(400, {"error": "Unsupported image file type."}); return
            if new_name == old_name:
                self.send_json(200, {"path": old_name, "updatedFiles": 0, "revision": REVISION}); return
            new_path = data_path(new_name)
            if new_path.exists():
                self.send_json(409, {"error": f"A file already exists at {new_name}."}); return
            updated_files = 0
            try:
                with STATE_LOCK:
                    new_path.parent.mkdir(parents=True, exist_ok=True)
                    old_path.rename(new_path)
                    encoded_old = "/".join(urllib.parse.quote(p) for p in old_name.split("/"))
                    encoded_new = "/".join(urllib.parse.quote(p) for p in new_name.split("/"))
                    replacements = [(old_name, new_name)]
                    if encoded_old != old_name:
                        replacements.append((encoded_old, encoded_new))
                    for candidate in DATA_DIR.rglob("*"):
                        if not candidate.is_file():
                            continue
                        rel = candidate.relative_to(DATA_DIR).as_posix()
                        if rel in ("manifest.json", "server-data.json") or candidate.suffix.lower() not in (".md", ".json"):
                            continue
                        try:
                            text = candidate.read_text(encoding="utf-8")
                        except (OSError, UnicodeDecodeError):
                            continue
                        updated = text
                        for src, dst in replacements:
                            pat = re.compile(r'(^|[\s("\'`:=\[\|\\])' + re.escape(src) + r'(?=$|[\s)"\'`\]\|,;?#}])', re.IGNORECASE)
                            updated = pat.sub(lambda m, d=dst: m.group(1) + d, updated)
                        if updated != text:
                            atomic_write_text(candidate, updated)
                            updated_files += 1
                    write_manifest()
                    REVISION += 1
                    rev = REVISION
            except OSError as error:
                self.send_json(500, {"error": f"Could not rename image: {error}"}); return
            self.send_json(200, {"path": new_name, "updatedFiles": updated_files, "revision": rev}); return
        if path == "/api/directory":
            try: name = clean_path(body.get("path", "")); target = data_path(name)
            except ValueError as error: self.send_json(400, {"error": str(error)}); return
            if not name: self.send_json(400, {"error": "Enter a valid folder path."}); return
            target.mkdir(parents=True, exist_ok=True)
            write_manifest()
            self.send_json(200, {"ok": True, "path": name}); return
        # Moves a subfolder within its own top-level root (e.g. images/ or maps/) so folders
        # can never be dragged across unrelated roots or above their base folder.
        if path == "/api/directory/move":
            try:
                old_rel = clean_path(body.get("oldPath", ""))
                target_parent = clean_path(body.get("targetParent", ""))
            except ValueError as error:
                self.send_json(400, {"error": str(error)}); return
            if not old_rel or "/" not in old_rel:
                self.send_json(400, {"error": "The top-level folder cannot be moved."}); return
            root_seg, folder_name = old_rel.split("/", 1)[0], old_rel.rsplit("/", 1)[-1]
            if target_parent != root_seg and not target_parent.startswith(f"{root_seg}/"):
                self.send_json(400, {"error": f"Folders must stay inside {root_seg}/."}); return
            if target_parent == old_rel or target_parent.startswith(f"{old_rel}/"):
                self.send_json(400, {"error": "A folder cannot be moved inside itself."}); return
            new_rel = f"{target_parent}/{folder_name}"
            if new_rel == old_rel:
                self.send_json(200, {"ok": True, "path": old_rel, "updatedFiles": 0, "revision": REVISION}); return
            old_dir = data_path(old_rel)
            new_dir = data_path(new_rel)
            if not old_dir.is_dir():
                self.send_json(404, {"error": f"Folder not found: {old_rel}"}); return
            if new_dir.exists():
                self.send_json(409, {"error": f"A folder already exists at {new_rel}."}); return
            updated_files = 0
            try:
                with STATE_LOCK:
                    new_dir.parent.mkdir(parents=True, exist_ok=True)
                    old_dir.rename(new_dir)
                    if root_seg == "images":
                        encoded_old = "/".join(urllib.parse.quote(p) for p in old_rel.split("/")) + "/"
                        encoded_new = "/".join(urllib.parse.quote(p) for p in new_rel.split("/")) + "/"
                        plain_old = old_rel + "/"
                        plain_new = new_rel + "/"
                        variants = [(plain_old, plain_new)]
                        if encoded_old != plain_old:
                            variants.append((encoded_old, encoded_new))
                        for candidate in DATA_ROOT.rglob("*"):
                            if not candidate.is_file() or candidate.suffix.lower() not in (".md", ".json"):
                                continue
                            try:
                                rel_cand = candidate.relative_to(DATA_ROOT).as_posix()
                            except ValueError:
                                continue
                            if rel_cand == "manifest.json" or rel_cand.startswith("system/"):
                                continue
                            try:
                                text = candidate.read_text(encoding="utf-8")
                            except (OSError, UnicodeDecodeError):
                                continue
                            updated = text
                            for src_pref, dst_pref in variants:
                                if src_pref in updated:
                                    updated = updated.replace(src_pref, dst_pref)
                            if updated != text:
                                atomic_write_text(candidate, updated)
                                updated_files += 1
                    write_manifest()
                    REVISION += 1
                    rev = REVISION
            except OSError as error:
                self.send_json(500, {"error": f"Could not move folder: {error}"}); return
            self.send_json(200, {"ok": True, "path": new_rel, "updatedFiles": updated_files, "revision": rev}); return
        if path == "/api/admin/player":
            name = str(body.get("name", "")).strip(); password = str(body.get("password", ""))
            if not name or name.casefold() == "gm" or len(name) > 50: self.send_json(400, {"error": "Enter a player name (not GM)."}); return
            if len(password) < 6: self.send_json(400, {"error": "Player passwords need at least 6 characters."}); return
            with STATE_LOCK:
                duplicate = next((existing for existing in CONFIG["players"] if existing.casefold() == name.casefold() and existing != name), None)
                if duplicate: self.send_json(409, {"error": "A player with that name already exists, ignoring capitalization."}); return
                CONFIG["players"][name] = {"name": name, "password": password_record(password)}
                CONFIG["visibilityOverrides"].setdefault(name, {})
                save_config(CONFIG)
                REVISION += 1
            self.send_json(200, {"players": public_players()}); return
        if path == "/api/admin/rename-player":
            old_name = str(body.get("name", "")).strip()
            new_name = str(body.get("newName", "")).strip()
            with STATE_LOCK:
                current_key = next((key for key in CONFIG["players"] if key.casefold() == old_name.casefold()), None)
                if not current_key: self.send_json(404, {"error": "Player not found."}); return
                if not new_name or new_name.casefold() == "gm" or len(new_name) > 50:
                    self.send_json(400, {"error": "Enter a player name (not GM) with at most 50 characters."}); return
                duplicate = next((key for key in CONFIG["players"] if key.casefold() == new_name.casefold() and key != current_key), None)
                if duplicate: self.send_json(409, {"error": "A player with that name already exists, ignoring capitalization."}); return
                if new_name != current_key:
                    account = CONFIG["players"].pop(current_key)
                    account["name"] = new_name
                    CONFIG["players"][new_name] = account
                    if current_key in CONFIG["visibilityOverrides"]:
                        CONFIG["visibilityOverrides"][new_name] = CONFIG["visibilityOverrides"].pop(current_key)
                    for entry in CONFIG.setdefault("notePrivacy", {}).values():
                        if isinstance(entry, dict) and str(entry.get("owner", "")).casefold() == current_key.casefold():
                            entry["owner"] = new_name
                    for session in SESSIONS.values():
                        if session["role"] == "player" and session["name"] == current_key:
                            session["name"] = new_name
                    for lock in EDIT_LOCKS.values():
                        if lock["name"] == current_key:
                            lock["name"] = new_name
                    save_config(CONFIG)
                    REVISION += 1
            self.send_json(200, {"name": new_name, "players": public_players()}); return
        if path == "/api/admin/remove-player":
            requested = str(body.get("name", "")).strip()
            with STATE_LOCK:
                current_key = next((key for key in CONFIG["players"] if key.casefold() == requested.casefold()), None)
                if current_key:
                    CONFIG["players"].pop(current_key, None)
                    CONFIG["visibilityOverrides"].pop(current_key, None)
                    save_config(CONFIG)
                    for token, session in list(SESSIONS.items()):
                        if session["name"].casefold() == current_key.casefold():
                            SESSIONS.pop(token, None)
                    REVISION += 1
            self.send_json(200, {"players": public_players()}); return
        if path == "/api/admin/visibility":
            defaults = body.get("defaults", {}); document_defaults = body.get("documentDefaults", {}); overrides = body.get("overrides", {})
            keys = ("characters", "notes", "NPCs and Monsters")
            CONFIG["visibilityDefaults"] = {key: bool(defaults.get(key, True)) for key in keys}
            allowed_documents = {name for name in list_data_files() if name.startswith(("characters/", "notes/", "NPCs and Monsters/", "monsters/")) and name.lower().endswith(".md") and visible_to(user, name)}
            CONFIG["documentVisibilityDefaults"] = {name: bool(value) for name, value in document_defaults.items() if name in allowed_documents} if isinstance(document_defaults, dict) else {}
            CONFIG["visibilityOverrides"] = {}
            if isinstance(overrides, dict):
                for name in CONFIG["players"]:
                    item = overrides.get(name, {})
                    if isinstance(item, dict):
                        CONFIG["visibilityOverrides"][name] = {path: bool(item[path]) for path in allowed_documents if path in item}
            save_config(CONFIG)
            with STATE_LOCK: REVISION += 1
            self.send_json(200, {"ok": True}); return
        self.send_json(404, {"error": "Unknown API route."})

    def do_PUT(self):
        global REVISION
        path = urllib.parse.urlparse(self.path).path
        user = self.require_user()
        if not user: return
        try: body = self.body_json()
        except (ValueError, json.JSONDecodeError) as error: self.send_json(400, {"error": str(error)}); return
        # GM-only state push for the read-only Player Display popout and remote LAN displays.
        if path == "/api/display-state":
            if user.get("role") != "gm":
                self.send_json(403, {"error": "Only the GM can update the display window."}); return
            allowed = ("theme", "mapState", "diceRolls", "doc", "initiative", "deck", "dramaticTask", "bgImage")
            with STATE_LOCK:
                for key in allowed:
                    if key in body:
                        DISPLAY_STATE[key] = body[key]
                DISPLAY_STATE["updatedAt"] = int(time.time() * 1000)
                updated_at = DISPLAY_STATE["updatedAt"]
            self.send_json(200, {"ok": True, "updatedAt": updated_at}); return
        if path == "/api/note-privacy":
            try: name = clean_path(body.get("path", ""))
            except ValueError as error: self.send_json(400, {"error": str(error)}); return
            visibility = str(body.get("visibility", "")).strip().lower()
            if visibility not in {"private", "shared"}:
                self.send_json(400, {"error": "Visibility must be private or shared."}); return
            if not name.lower().startswith("notes/") or not name.lower().endswith(".md"):
                self.send_json(400, {"error": "Privacy settings apply to note documents only."}); return
            if not data_path(name).is_file():
                self.send_json(404, {"error": "Note not found."}); return
            with STATE_LOCK:
                privacy = CONFIG.setdefault("notePrivacy", {})
                existing = privacy.get(name)
                if not isinstance(existing, dict) or str(existing.get("owner", "")).casefold() != str(user.get("name", "")).casefold():
                    self.send_json(403, {"error": "Only the note's owner can change its visibility."}); return
                existing["visibility"] = visibility
                privacy[name] = existing
                save_config(CONFIG)
                REVISION += 1
                rev = REVISION
            self.send_json(200, {"ok": True, "path": name, "owner": existing["owner"], "visibility": visibility, "revision": rev}); return
        if path == "/api/lock":
            try: name = clean_path(body.get("path", ""))
            except ValueError as error: self.send_json(400, {"error": str(error)}); return
            if not name.lower().startswith(("characters/", "notes/")) or not name.lower().endswith(".md"):
                self.send_json(400, {"error": "Only character and note documents can be locked."}); return
            if not visible_to(user, name): self.send_json(403, {"error": "This document is hidden by the GM."}); return
            if not data_path(name).is_file(): self.send_json(404, {"error": "Character file not found."}); return
            with STATE_LOCK:
                self.cleanup_locks()
                lock = EDIT_LOCKS.get(name)
                if lock and lock["name"] != user["name"]:
                    self.send_json(409, {"error": f"{lock['name']} is editing this character."}); return
                EDIT_LOCKS[name] = {"name": user["name"], "expires": time.time() + LOCK_TTL}
            self.send_json(200, {"ok": True, "expiresIn": LOCK_TTL}); return
        if path == "/api/file":
            try: name = clean_path(body.get("path", "")); target = data_path(name)
            except ValueError as error: self.send_json(400, {"error": str(error)}); return
            if not visible_to(user, name): self.send_json(403, {"error": "This document is hidden by the GM."}); return
            text = str(body.get("text", ""))
            if len(text.encode("utf-8")) > MAX_BODY: self.send_json(413, {"error": "Document is too large."}); return
            target.parent.mkdir(parents=True, exist_ok=True)
            with STATE_LOCK:
                try: current_text = target.read_text(encoding="utf-8") if target.is_file() else None
                except OSError as error:
                    self.send_json(500, {"error": f"Could not verify document before saving: {error}"}); return
                status_only_edit = (
                    name.lower().startswith(("characters/", "NPCs and Monsters/", "monsters/"))
                    and name.lower().endswith(".md")
                    and is_status_only_change(current_text, text)
                )
                is_new_player_note = (
                    user["role"] != "gm"
                    and current_text is None
                    and name.lower().startswith("notes/")
                    and name.lower().endswith(".md")
                )
                if user["role"] != "gm":
                    if name != "external-links.json" and not status_only_edit and not is_new_player_note:
                        lock = EDIT_LOCKS.get(name)
                        if not name.lower().startswith(("characters/", "notes/")) or not lock or lock["name"] != user["name"] or lock["expires"] < time.time():
                            self.send_json(423, {"error": "Lock this character or note before saving."}); return
                elif not status_only_edit:
                    lock = EDIT_LOCKS.get(name)
                    if lock and lock["name"] != user["name"] and lock["expires"] >= time.time():
                        self.send_json(423, {"error": f"{lock['name']} is editing this character."}); return
                if "expectedText" in body and current_text != str(body.get("expectedText", "")):
                    self.send_json(409, {"error": "This document changed in the shared data folder after you opened it. Your edits were not saved. Copy your text, close this editor, then reopen the latest version to merge your changes.", "code": "DOCUMENT_CONFLICT"}); return
                atomic_write_text(target, text)
                if is_new_player_note:
                    requested_vis = str(body.get("visibility", "private")).strip().lower()
                    visibility = requested_vis if requested_vis in {"private", "shared"} else "private"
                    CONFIG.setdefault("notePrivacy", {})[name] = {"owner": user["name"], "visibility": visibility}
                    save_config(CONFIG)
                write_manifest()
                REVISION += 1
            self.send_json(200, {"ok": True, "revision": REVISION}); return
        if path == "/api/map":
            scene = body.get("scene")
            if not isinstance(scene, dict): self.send_json(400, {"error": "Invalid map scene."}); return
            target = data_path("system/maps/lan-active.json")
            with STATE_LOCK:
                previous = {}
                previous_target = system_state_path("maps/lan-active.json", "maps/lan-active.json")
                if previous_target.is_file():
                    try: previous = json.loads(previous_target.read_text(encoding="utf-8"))
                    except ValueError: previous = {}
                if user["role"] != "gm":
                    old_markers = previous.get("markers", []); new_markers = scene.get("markers", [])
                    def marker_without_position(marker):
                        return {key: value for key, value in marker.items() if key not in {"x", "y"}}
                    def player_marker_update(old, new):
                        if old.get("kind") == "token":
                            return marker_without_position(old) == marker_without_position(new)
                        return old == new
                    old_fixed = [marker for marker in old_markers if isinstance(marker, dict) and marker.get("kind") != "template"] if isinstance(old_markers, list) else []
                    new_fixed = [marker for marker in new_markers if isinstance(marker, dict) and marker.get("kind") != "template"] if isinstance(new_markers, list) else []
                    new_templates = [marker for marker in new_markers if isinstance(marker, dict) and marker.get("kind") == "template"] if isinstance(new_markers, list) else []
                    def valid_template(marker):
                        if not isinstance(marker.get("id"), str) or len(marker["id"]) > 100: return False
                        if marker.get("templateType") not in {"blast", "cone"}: return False
                        inches = marker.get("inches")
                        if not isinstance(inches, (int, float)) or inches not in {2, 4, 6, 9}: return False
                        try: x, y, angle = float(marker.get("x", -1)), float(marker.get("y", -1)), float(marker.get("angle", 0))
                        except (TypeError, ValueError): return False
                        return math.isfinite(x) and -400 <= x <= 2200 and math.isfinite(y) and -400 <= y <= 1600 and math.isfinite(angle)
                    templates_valid = len(new_templates) <= 200 and all(valid_template(marker) for marker in new_templates)
                    template_ids = [marker.get("id") for marker in new_templates]
                    def valid_trail(trail):
                        if trail is None:
                            return True
                        if not isinstance(trail, dict):
                            return False
                        start = trail.get("start")
                        end = trail.get("end")
                        if not isinstance(start, dict) or not isinstance(end, dict):
                            return False
                        try:
                            sx, sy = float(start.get("x")), float(start.get("y"))
                            ex, ey = float(end.get("x")), float(end.get("y"))
                        except (TypeError, ValueError):
                            return False
                        return all(math.isfinite(v) and -400 <= v <= 2200 for v in (sx, sy, ex, ey))
                    optional_keys = {"lastTrail", "movementTrailEnabled"}
                    mutable_keys = {"markers", "strokes", "zoom", "lastTrail"}
                    keys_match = (set(scene) - optional_keys) == (set(previous) - optional_keys)
                    trail_setting_ok = (
                        "movementTrailEnabled" not in scene
                        or scene.get("movementTrailEnabled") == previous.get("movementTrailEnabled", True)
                    )
                    allowed = (keys_match
                        and trail_setting_ok
                        and valid_trail(scene.get("lastTrail"))
                        and all(scene.get(key) == previous.get(key) for key in scene if key not in mutable_keys and key not in optional_keys)
                        and isinstance(scene.get("strokes"), list)
                        and isinstance(old_markers, list) and isinstance(new_markers, list)
                        and all(isinstance(marker, dict) for marker in old_markers + new_markers)
                        and len(old_fixed) == len(new_fixed)
                        and all(player_marker_update(old, new) for old, new in zip(old_fixed, new_fixed))
                        and templates_valid and len(template_ids) == len(set(template_ids)))
                    if not allowed:
                        self.send_json(403, {"error": "Players can draw, move existing tokens, and manage blast templates. Fog and other map changes are GM-only."}); return
                    merged_markers = []
                    for old_marker, new_marker in zip(old_fixed, new_fixed):
                        merged = dict(old_marker)
                        if old_marker.get("kind") == "token" and (old_marker.get("x") != new_marker.get("x") or old_marker.get("y") != new_marker.get("y")):
                            merged["x"] = new_marker.get("x")
                            merged["y"] = new_marker.get("y")
                        merged_markers.append(merged)
                    merged_markers.extend(new_templates)
                    scene = {**previous, "markers": merged_markers, "strokes": scene["strokes"]}
                    if previous.get("movementTrailEnabled", True) is not False and isinstance(body.get("scene", {}).get("lastTrail"), dict):
                        scene["lastTrail"] = body["scene"]["lastTrail"]
                atomic_write_text(target, json.dumps(scene, ensure_ascii=False, indent=2) + "\n")
                data_path("maps/lan-active.json").unlink(missing_ok=True)
                write_manifest()
                REVISION += 1
                rev = REVISION
            self.send_json(200, {"ok": True, "revision": rev}); return
        if path == "/api/tools":
            target = data_path("system/tools/lan-active.json")
            if user["role"] != "gm":
                self.send_json(403, {"error": "Only the GM can update shared table tools."}); return
            state = body.get("state")
            if not isinstance(state, dict): self.send_json(400, {"error": "Invalid tools state."}); return
            try:
                serialized = json.dumps(state, ensure_ascii=False, indent=2) + "\n"
                with STATE_LOCK:
                    atomic_write_text(target, serialized)
                    data_path("tools/lan-active.json").unlink(missing_ok=True)
                    write_manifest()
                    REVISION += 1
                    rev = REVISION
            except (OSError, TypeError, ValueError) as error:
                self.send_json(500, {"error": f"Could not save shared table tools: {error}"}); return
            self.send_json(200, {"ok": True, "revision": rev}); return
        if path == "/api/clues":
            if user["role"] != "gm":
                self.send_json(403, {"error": "Only the GM can update the active clues set."}); return
            raw_active = str(body.get("activeFile") or "").strip()
            active_file = ""
            if raw_active:
                try:
                    cleaned = clean_path(raw_active)
                except ValueError as error:
                    self.send_json(400, {"error": str(error)}); return
                low = cleaned.lower()
                if not (low == "clues-and-npcs.json" or (low.startswith("clues/") and low.endswith(".json"))):
                    self.send_json(400, {"error": "Invalid clues set path."}); return
                active_file = cleaned
            target = data_path("system/clues/lan-active.json")
            try:
                with STATE_LOCK:
                    atomic_write_text(target, json.dumps({"activeFile": active_file}, ensure_ascii=False, indent=2) + "\n")
                    write_manifest()
                    REVISION += 1
                    rev = REVISION
            except (OSError, TypeError, ValueError) as error:
                self.send_json(500, {"error": f"Could not save active clues set: {error}"}); return
            self.send_json(200, {"ok": True, "activeFile": active_file, "revision": rev}); return
        self.send_json(404, {"error": "Unknown API route."})

    def do_DELETE(self):
        global REVISION
        path = urllib.parse.urlparse(self.path).path
        user = self.require_user()
        if not user: return
        if path == "/api/dice-history":
            if user["role"] != "gm":
                self.send_json(403, {"error": "Only the GM can clear dice history."}); return
            target = data_path("system/tools/lan-dice-history.json")
            try:
                target.parent.mkdir(parents=True, exist_ok=True)
                with STATE_LOCK:
                    atomic_write_text(target, '{"version": 1, "history": []}\n')
                    write_manifest()
                    REVISION += 1
            except OSError as error:
                self.send_json(500, {"error": f"Could not clear dice history: {error}"}); return
            self.send_json(200, {"history": []}); return
        if path == "/api/map-pings":
            ping_id = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query).get("id", [""])[0]
            token = self.headers.get("Authorization", "")[7:]
            with STATE_LOCK:
                ping = next((item for item in MAP_PINGS if item["id"] == ping_id), None)
                if ping and ping.get("ownerToken") == token:
                    MAP_PINGS.remove(ping)
            self.send_json(200, {"ok": True}); return
        if path == "/api/chat":
            if user["role"] != "gm":
                self.send_json(403, {"error": "Only the GM can clear chat history."}); return
            try:
                with STATE_LOCK:
                    write_chat_history([])
            except OSError as error:
                self.send_json(500, {"error": f"Could not clear chat history: {error}"}); return
            self.send_json(200, {"messages": []}); return
        if path == "/api/lock":
            query = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            try: name = clean_path(query.get("path", [""])[0])
            except ValueError as error: self.send_json(400, {"error": str(error)}); return
            with STATE_LOCK:
                lock = EDIT_LOCKS.get(name)
                if lock and (user["role"] == "gm" or lock["name"] == user["name"]):
                    EDIT_LOCKS.pop(name, None)
            self.send_json(200, {"ok": True}); return
        if path == "/api/file":
            query = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            try: name = clean_path(query.get("path", [""])[0]); target = data_path(name)
            except ValueError as error: self.send_json(400, {"error": str(error)}); return
            if is_private_note_hidden_from(user, name):
                self.send_json(403, {"error": "This document is private."}); return
            if user["role"] != "gm" and not is_note_owned_by(user, name):
                self.send_json(403, {"error": "GM access required."}); return
            if not target.is_file(): self.send_json(404, {"error": "File not found."}); return
            target.unlink()
            with STATE_LOCK:
                if name in CONFIG.setdefault("notePrivacy", {}):
                    CONFIG["notePrivacy"].pop(name, None)
                    save_config(CONFIG)
                write_manifest()
                REVISION += 1
            self.send_json(200, {"ok": True, "revision": REVISION}); return
        self.send_json(404, {"error": "Unknown API route."})


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def handle_error(self, request, client_address):
        exc = sys.exc_info()[1]
        if not VERBOSE_LOGGING and isinstance(exc, (BrokenPipeError, ConnectionResetError, ConnectionAbortedError)):
            return
        super().handle_error(request, client_address)


def local_ip() -> str:
    try:
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); sock.connect(("192.0.2.1", 80)); value = sock.getsockname()[0]; sock.close(); return value
    except OSError:
        return "127.0.0.1"


def main():
    global DATA_ROOT
    parser = argparse.ArgumentParser(description="Run Savage Worlds GM on your local network")
    parser.add_argument("--host", default="0.0.0.0")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--data-dir", help="Use an existing campaign data folder instead of ./data")
    parser.add_argument("--reset", action="store_true", help="Clear GM and player logins and print a new one-time setup code")
    parser.add_argument("--verbose", action="store_true", help="Log all HTTP requests to the terminal")
    args = parser.parse_args()
    global VERBOSE_LOGGING
    VERBOSE_LOGGING = bool(args.verbose)
    if args.reset:
        bootstrap = secrets.token_urlsafe(18)
        CONFIG["gm"] = {}
        CONFIG["players"] = {}
        CONFIG["visibilityOverrides"] = {}
        CONFIG["bootstrapCode"] = bootstrap
        CONFIG["bootstrapHash"] = hashlib.sha256(bootstrap.encode()).hexdigest()
        save_config(CONFIG)
        print("\n" + "=" * 62)
        print("  LAN LOGINS RESET - NEW SETUP CODE (enter in your browser):")
        print(f"  {bootstrap}")
        print("=" * 62 + "\n")
    if args.data_dir:
        selected_data_root = Path(args.data_dir).expanduser().resolve()
        if not selected_data_root.is_dir():
            parser.error("--data-dir must point to an existing data folder")
        DATA_ROOT = selected_data_root
    local_url = f"http://127.0.0.1:{args.port}/"
    lan_address = f"http://{local_ip()}:{args.port}/"
    try:
        server = Server((args.host, args.port), Handler)
    except OSError as error:
        if getattr(error, "errno", None) in (48, 98, 10048) or getattr(error, "winerror", None) == 10048:
            print(f"\nPort {args.port} is already in use - the GM server may already be running.")
            print(f"Try opening {local_url} in your browser, or close the other server window first.")
            try:
                webbrowser.open(local_url)
            except Exception:
                pass
            return
        print(f"\nCould not start the LAN server on port {args.port}: {error}")
        sys.exit(1)
    print("Savage Worlds GM LAN server is running!")
    print(f"  Open on this computer:          {local_url}")
    print(f"  Share with players on Wi-Fi:    {lan_address}")
    print(f"  Campaign data folder:           {DATA_ROOT}")
    print("Keep this window open during the session. Close it or press Ctrl+C to stop.")
    try:
        webbrowser.open(local_url)
    except Exception:
        pass
    try: server.serve_forever()
    except KeyboardInterrupt: print("\nServer stopped.")
    finally: server.server_close()


if __name__ == "__main__":
    main()
