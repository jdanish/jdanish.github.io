(function () {
  window.GM = window.GM || {};

  const DB_NAME = 'savage-worlds-gm-data-v1';
  const STORE_NAME = 'handles';
  const HANDLE_KEY = 'data-directory';
  const DATA_ROOT = '';
  const DEFAULT_FILES = ['rules.md', 'workspace.json', 'index.json'];
  const DEFAULT_NOTE_PATH = 'notes/sierra-kilo-fin.md';
  const SERVER_STORAGE_KEY = 'gm_server_data_url_v1';
  const DEFAULT_SERVER_URL = new URL('../data/', import.meta.url).href;
  const state = {
    directoryHandle: null,
    connected: false,
    readOnly: false,
    serverBaseUrl: '',
    serverManifest: null,
    serverDataJson: null,
    lastError: '',
    lanMode: false,
  };
  let serverManifestPromise = null;

  function supportsAccess() {
    return typeof window.showDirectoryPicker === 'function';
  }

  function openDb() {
    if (!('indexedDB' in window)) return Promise.resolve(null);
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('Could not open data-folder storage.'));
    });
  }

  async function saveHandle(handle) {
    const db = await openDb();
    if (!db) return;
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(handle, HANDLE_KEY);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error || new Error('Could not save folder handle.'));
    });
    db.close();
  }

  async function loadHandle() {
    const db = await openDb();
    if (!db) return null;
    const handle = await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(HANDLE_KEY);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error || new Error('Could not load folder handle.'));
    });
    db.close();
    return handle;
  }

  async function verifyPermission(handle, write = false) {
    if (!handle) return false;
    const mode = write ? 'readwrite' : 'read';
    if (typeof handle.queryPermission === 'function') {
      const current = await handle.queryPermission({ mode });
      if (current === 'granted') return true;
    }
    if (typeof handle.requestPermission === 'function') {
      const requested = await handle.requestPermission({ mode });
      return requested === 'granted';
    }
    return true;
  }

  function normalizePath(path) {
    return String(path || '')
      .replace(/\\/g, '/')
      .replace(/^\/+/, '')
      .split('/')
      .filter((part) => part && part !== '.' && part !== '..')
      .join('/');
  }

  async function getDirectoryHandle(path, { create = false } = {}) {
    if (!state.directoryHandle) throw new Error('No data folder is connected.');
    const parts = normalizePath(path).split('/').filter(Boolean);
    let current = state.directoryHandle;
    for (const part of parts) {
      current = await getChildDirectoryHandle(current, part, create);
    }
    return current;
  }

  async function getChildDirectoryHandle(parent, name, createIfMissing = false) {
    try {
      return await parent.getDirectoryHandle(name);
    } catch (error) {
      if (!createIfMissing || error?.name !== 'NotFoundError') throw error;
      return parent.getDirectoryHandle(name, { create: true });
    }
  }

  async function getFileHandle(path, { create = false } = {}) {
    const normalized = normalizePath(path);
    const parts = normalized.split('/').filter(Boolean);
    const fileName = parts.pop();
    if (!fileName) throw new Error('A file path is required.');
    let dir = state.directoryHandle;
    for (const part of parts) dir = await getChildDirectoryHandle(dir, part, create);
    return dir.getFileHandle(fileName, { create });
  }

  function buildServerFileUrl(path) {
    const normalized = normalizePath(path);
    if (!state.serverBaseUrl) return null;
    // Encode each path segment explicitly. This avoids Safari treating
    // characters such as spaces, #, ?, or non-ASCII text differently.
    const encodedPath = normalized
      .split('/')
      .filter(Boolean)
      .map((segment) => encodeURIComponent(segment))
      .join('/');
    return new URL(encodedPath, state.serverBaseUrl).href;
  }

  async function loadServerDataJson() {
    if (!state.serverBaseUrl) return null;
    if (state.serverDataJson) return state.serverDataJson;
    const url = new URL('server-data.json', state.serverBaseUrl).href;
    const response = await fetch(url, { cache: 'no-store', credentials: 'same-origin' });
    if (!response.ok) {
      throw new Error(`Could not read server-data.json (${response.status}).`);
    }
    const parsed = await response.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('server-data.json has an invalid format.');
    }
    state.serverDataJson = parsed;
    return parsed;
  }

  async function readFile(path) {
    const normalized = normalizePath(path);

    if (state.lanMode) {
      try {
        const result = await window.GM.lan.api(`/api/file?path=${encodeURIComponent(normalized)}`);
        return result.text;
      } catch (err) {
        if (err?.status === 404) return null;
        throw err;
      }
    }

    if (state.readOnly) {
      const paths = await getServerFilePaths();
      if (paths.includes(normalized)) {
        const response = await fetch(buildServerFileUrl(normalized), { cache: 'no-store', credentials: 'same-origin' });
        if (response.ok) return response.text();
      }
      // Older server-data deployments may bundle files that are absent from
      // manifest.json. Consult that fallback only when the direct file is not
      // available, so normal startup does not download and parse the bundle.
      const data = await loadServerDataJson();
      return Object.prototype.hasOwnProperty.call(data, normalized) ? String(data[normalized] ?? '') : null;
    }

    if (!state.directoryHandle) return null;
    try {
      const handle = await getFileHandle(normalized);
      const file = await handle.getFile();
      return file.text();
    } catch (err) {
      if (err?.name === 'NotFoundError') return null;
      throw err;
    }
  }



  const assetObjectUrls = new Map();

  async function resolveAssetUrl(path) {
    const normalized = normalizePath(path);
    if (!normalized) return '';

    if (state.lanMode) return `/api/asset?path=${encodeURIComponent(normalized)}&token=${encodeURIComponent(window.GM.lan.token)}`;

    // Remote/server data has a real HTTP base URL.
    if (state.readOnly && state.serverBaseUrl) {
      const paths = await getServerFilePaths();
      let available = paths.includes(normalized);
      // Keep compatibility with server-data snapshots that contain files not
      // listed in the served manifest, without downloading that whole snapshot
      // for every normal asset lookup.
      if (!available) {
        const data = await loadServerDataJson();
        available = Boolean(data && Object.prototype.hasOwnProperty.call(data, normalized));
      }
      if (!available) return '';
      const result = buildServerFileUrl(normalized) || '';
      return result;
    }

    // A local connected folder has no public URL. Read the binary file and
    // expose it through a Blob URL for the renderer.
    if (state.directoryHandle) {
      const existing = assetObjectUrls.get(normalized);
      if (existing) return existing;
      try {
        const handle = await getFileHandle(normalized);
        const file = await handle.getFile();
        const url = URL.createObjectURL(file);
        assetObjectUrls.set(normalized, url);
        return url;
      } catch {
        return '';
      }
    }

    const result = new URL(normalized, DEFAULT_SERVER_URL).href;
    return result;
  }

  function isStaleHandleError(err) {
    const message = String(err?.message || err || '').toLowerCase();
    return err?.name === 'InvalidStateError' || /state cached in an interface object|state had changed since it was read from disk|invalid state/.test(message);
  }

  async function refreshStoredFolderHandle() {
    const stored = await loadHandle();
    if (!stored) return false;
    const ok = await verifyPermission(stored, true);
    if (!ok) return false;
    state.directoryHandle = stored;
    state.connected = true;
    state.lastError = '';
    return true;
  }

  async function writeFile(path, text, _retried = false, expectedText = undefined, options = {}) {
    if (state.lanMode) {
      const payload = { path: normalizePath(path), text: String(text || '') };
      if (expectedText !== undefined) payload.expectedText = String(expectedText ?? '');
      if (options?.visibility) payload.visibility = String(options.visibility);
      const result = await window.GM.lan.api('/api/file', { method: 'PUT', body: JSON.stringify(payload) });
      return result.path || normalizePath(path);
    }
    if (state.readOnly) throw new Error('The connected server data folder is read-only.');
    if (!state.directoryHandle) throw new Error('No data folder is connected.');
    const normalized = normalizePath(path);
    let isNewFile = false;
    try {
      if (!(await verifyPermission(state.directoryHandle, true))) {
        throw new Error('Write permission for the connected data folder was not granted. Reconnect the folder and try again.');
      }
      try {
        await getFileHandle(normalized);
      } catch (error) {
        if (error?.name !== 'NotFoundError') throw error;
        isNewFile = true;
      }
      const handle = await getFileHandle(normalized, { create: true });
      const writable = await handle.createWritable();
      await writable.write(String(text || ''));
      await writable.close();
      if ((isNewFile || normalized === 'config.js') && normalized !== 'manifest.json') await refreshManifest();
      return normalized;
    } catch (err) {
      if (!_retried && isStaleHandleError(err) && await refreshStoredFolderHandle()) {
        return writeFile(path, text, true, expectedText);
      }
      state.lastError = err?.message || String(err);
      throw err;
    }
  }

  // Imports an image into images/ or an explicit subfolder inside images/ (local FS or LAN server).
  async function importImageFile(file, options = {}) {
    if (state.readOnly) throw new Error('The connected server data folder is read-only.');
    if (!file || !String(file.type || '').toLowerCase().startsWith('image/')) {
      throw new Error('Choose an image file to import.');
    }
    const rawFolder = normalizePath(String(options?.folder || 'images'));
    const targetFolder = (rawFolder === 'images' || rawFolder.startsWith('images/')) ? rawFolder : 'images';
    if (state.lanMode) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const chunks = [];
      for (let offset = 0; offset < bytes.length; offset += 0x8000) {
        chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + 0x8000)));
      }
      const data = btoa(chunks.join(''));
      const result = await window.GM.lan.api('/api/asset', {
        method: 'POST',
        body: JSON.stringify({
          name: file.name || 'image',
          contentType: file.type || 'image/png',
          folder: targetFolder,
          data,
        }),
      });
      return result.path;
    }
    if (!state.directoryHandle) throw new Error('Connect a writable data folder before importing images.');
    await verifyPermission(state.directoryHandle, true);
    const imagesDir = await getDirectoryHandle(targetFolder, { create: true });
    const originalName = String(file.name || 'image').split(/[\\/]/).pop();
    const safeName = originalName
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'image';
    const dot = safeName.lastIndexOf('.');
    const base = dot > 0 ? safeName.slice(0, dot) : safeName;
    const ext = dot > 0 ? safeName.slice(dot) : '';
    const bytes = new Uint8Array(await file.arrayBuffer());

    for await (const [existingName, existingHandle] of imagesDir.entries()) {
      if (existingHandle.kind !== 'file') continue;
      const existingFile = await existingHandle.getFile();
      if (existingFile.size !== bytes.byteLength) continue;
      const existingBytes = new Uint8Array(await existingFile.arrayBuffer());
      let identical = true;
      for (let offset = 0; offset < bytes.length; offset += 1) {
        if (existingBytes[offset] !== bytes[offset]) { identical = false; break; }
      }
      if (identical) return `${targetFolder}/${existingName}`;
    }

    for (let index = 1; index <= 999; index += 1) {
      const name = index === 1 ? `${base}${ext}` : `${base}-${index}${ext}`;
      try {
        const existingHandle = await imagesDir.getFileHandle(name);
        const existingFile = await existingHandle.getFile();
        if (existingFile.size === bytes.byteLength) {
          const existingBytes = new Uint8Array(await existingFile.arrayBuffer());
          let identical = true;
          for (let offset = 0; offset < bytes.length; offset += 1) {
            if (existingBytes[offset] !== bytes[offset]) { identical = false; break; }
          }
          if (identical) return `${targetFolder}/${name}`;
        }
      } catch (error) {
        if (error?.name !== 'NotFoundError') throw error;
        const handle = await imagesDir.getFileHandle(name, { create: true });
        const writable = await handle.createWritable();
        await writable.write(file);
        await writable.close();
        await refreshManifest();
        return `${targetFolder}/${name}`;
      }
    }
    throw new Error('Could not find an available image filename.');
  }

  async function removeFile(path) {
    if (state.lanMode) return window.GM.lan.api(`/api/file?path=${encodeURIComponent(normalizePath(path))}`, { method: 'DELETE' });
    if (state.readOnly) throw new Error('The connected server data folder is read-only.');
    if (!state.directoryHandle) throw new Error('No data folder is connected.');
    await verifyPermission(state.directoryHandle, true);
    const normalized = normalizePath(path);
    const parts = normalized.split('/').filter(Boolean);
    const fileName = parts.pop();
    let dir = state.directoryHandle;
    for (const part of parts) dir = await dir.getDirectoryHandle(part);
    await dir.removeEntry(fileName);
    await refreshManifest();
  }

  async function removeDirectory(path) {
    if (state.readOnly) throw new Error('The connected server data folder is read-only.');
    if (!state.directoryHandle) throw new Error('No data folder is connected.');
    await verifyPermission(state.directoryHandle, true);
    const normalized = normalizePath(path);
    const parts = normalized.split('/').filter(Boolean);
    if (!parts.length || (parts.length === 1 && ['characters', 'npcs and monsters', 'monsters', 'notes', 'templates', 'images'].includes(parts[0].toLowerCase()))) {
      throw new Error('The root data folders cannot be deleted.');
    }
    const directoryName = parts.pop();
    let parent = state.directoryHandle;
    for (const part of parts) parent = await parent.getDirectoryHandle(part);
    await parent.removeEntry(directoryName, { recursive: true });
    await refreshManifest();
    return normalized;
  }


  async function renameFile(oldPath, newPath) {
    if (state.readOnly) throw new Error('The connected server data folder is read-only.');
    if (!state.lanMode && !state.directoryHandle) throw new Error('No data folder is connected.');
    const oldNormalized = normalizePath(oldPath);
    const newNormalized = normalizePath(newPath);
    if (!oldNormalized || !newNormalized) throw new Error('Both file paths are required.');
    if (oldNormalized === newNormalized) return newNormalized;
    if (/\.(?:png|jpe?g|webp|gif|svg|avif)$/i.test(oldNormalized)) {
      const result = await renameImageFile(oldNormalized, newNormalized);
      return result.path;
    }
    if (/\.(?:mp3|wav|ogg|m4a|flac|aac|pdf|zip)$/i.test(oldNormalized)) {
      throw new Error(`Cannot rename binary file "${oldNormalized}" using text-mode renameFile().`);
    }
    const text = await readFile(oldNormalized);
    if (text === null) throw new Error(`File not found: ${oldNormalized}`);
    if (await readFile(newNormalized) !== null) throw new Error(`A file already exists at ${newNormalized}.`);
    await writeFile(newNormalized, text);
    await removeFile(oldNormalized);
    return newNormalized;
  }

  function buildImagePathPatterns(oldNormalized, newNormalized = oldNormalized) {
    const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const encodedOld = oldNormalized.split('/').map((part) => encodeURIComponent(part)).join('/');
    const encodedNew = newNormalized.split('/').map((part) => encodeURIComponent(part)).join('/');
    const candidates = [oldNormalized];
    if (encodedOld !== oldNormalized) candidates.push(encodedOld);
    return candidates.map((candidate) => ({
      regex: new RegExp(`(^|[\\s("'\`:=\\[\\|\\\\])${escapeRegex(candidate)}(?=$|[\\s)"'\`\\]\\|,;?#}])`, 'gi'),
      replacement: candidate === encodedOld && encodedOld !== oldNormalized ? encodedNew : newNormalized,
    }));
  }

  async function findImageReferences(imagePath) {
    const normalized = normalizePath(imagePath);
    if (!normalized) return [];
    const patterns = buildImagePathPatterns(normalized);
    const matches = [];
    const targetFiles = await readTextFiles(/\.(?:md|json)$/i);
    for (const entry of targetFiles) {
      const filePath = normalizePath(entry?.path || '');
      if (!filePath || filePath === 'manifest.json' || filePath === 'server-data.json') continue;
      const text = String(entry?.text ?? '');
      let count = 0;
      for (const { regex } of patterns) {
        regex.lastIndex = 0;
        const found = text.match(regex);
        if (found) count += found.length;
      }
      if (count > 0) matches.push({ path: filePath, count });
    }
    return matches.sort((a, b) => a.path.localeCompare(b.path));
  }

  async function renameImageFile(oldPath, newNameOrPath) {
    if (state.readOnly) throw new Error('The connected server data folder is read-only.');
    if (state.lanMode) {
      const result = await window.GM.lan.api('/api/asset/rename', {
        method: 'POST',
        body: JSON.stringify({ oldPath: normalizePath(oldPath), newName: String(newNameOrPath || '').trim() }),
      });
      return { path: result.path, updatedFiles: Number(result.updatedFiles || 0), updatedReferences: Number(result.updatedFiles || 0) };
    }
    if (!state.directoryHandle) throw new Error('No data folder is connected.');
    await verifyPermission(state.directoryHandle, true);

    const oldNormalized = normalizePath(oldPath);
    if (!oldNormalized) throw new Error('Source image path is required.');

    const oldParts = oldNormalized.split('/').filter(Boolean);
    const oldFileName = oldParts.pop();
    const oldDirPath = oldParts.join('/');

    let rawTarget = String(newNameOrPath || '').trim().replace(/\\/g, '/');
    if (!rawTarget) throw new Error('Enter a new image filename.');

    const oldDot = oldFileName.lastIndexOf('.');
    const oldExt = oldDot > 0 ? oldFileName.slice(oldDot).toLowerCase() : '';

    let newNormalized;
    if (rawTarget.includes('/')) {
      newNormalized = normalizePath(rawTarget);
    } else {
      const safeName = rawTarget
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-zA-Z0-9._-]+/g, '-')
        .replace(/^-+|-+$/g, '');
      if (!safeName) throw new Error('Enter a valid image filename.');
      const hasExt = /\.[a-z0-9]{2,5}$/i.test(safeName);
      const finalName = hasExt ? safeName : `${safeName}${oldExt}`;
      newNormalized = oldDirPath ? `${oldDirPath}/${finalName}` : finalName;
    }

    if (!newNormalized || newNormalized === oldNormalized) {
      return { path: oldNormalized, updatedFiles: 0, updatedReferences: 0 };
    }

    // Locate old directory and file handle
    let oldDir = state.directoryHandle;
    for (const part of oldParts) oldDir = await oldDir.getDirectoryHandle(part);
    const oldHandle = await oldDir.getFileHandle(oldFileName);
    const srcFile = await oldHandle.getFile();

    // Locate/create new directory and ensure target doesn't already exist
    const newParts = newNormalized.split('/').filter(Boolean);
    const newFileName = newParts.pop();
    let newDir = state.directoryHandle;
    for (const part of newParts) newDir = await newDir.getDirectoryHandle(part, { create: true });

    let exists = false;
    try {
      await newDir.getFileHandle(newFileName);
      exists = true;
    } catch (error) {
      if (error?.name !== 'NotFoundError') throw error;
    }
    if (exists) throw new Error(`A file already exists at ${newNormalized}.`);

    // Copy binary data to new file, then remove old file
    const newHandle = await newDir.getFileHandle(newFileName, { create: true });
    const writable = await newHandle.createWritable();
    await writable.write(srcFile);
    await writable.close();
    await oldDir.removeEntry(oldFileName);

    // Update references across relevant .md and .json files
    const patterns = buildImagePathPatterns(oldNormalized, newNormalized);
    let updatedFiles = 0;
    let updatedReferences = 0;
    try {
      const result = await rewriteReferencesInFiles(/\.(?:md|json)$/i, patterns);
      updatedFiles = result.updatedFiles;
      updatedReferences = result.updatedReferences;
    } catch (error) {
      console.warn('Could not update all image references after rename:', error);
    }

    await refreshManifest();
    return { path: newNormalized, updatedFiles, updatedReferences };
  }

  async function replaceImageReferences(oldPath, newPath) {
    if (state.readOnly) throw new Error('The connected server data folder is read-only.');
    const oldNormalized = normalizePath(oldPath);
    const newNormalized = normalizePath(newPath);
    if (!oldNormalized || !newNormalized || oldNormalized === newNormalized) {
      return { updatedFiles: 0, updatedReferences: 0 };
    }
    if (!state.lanMode) {
      if (!state.directoryHandle) throw new Error('No data folder is connected.');
      await verifyPermission(state.directoryHandle, true);
    }
    const patterns = buildImagePathPatterns(oldNormalized, newNormalized);
    const result = await rewriteReferencesInFiles(/\.(?:md|json)$/i, patterns);
    if (result.updatedFiles > 0) await refreshManifest();
    return result;
  }

  async function rewriteReferencesInFiles(fileFilter, patterns, { transformFile = null } = {}) {
    let updatedFiles = 0;
    let updatedReferences = 0;
    const targetFiles = await readTextFiles(fileFilter);
    for (const entry of targetFiles) {
      const filePath = normalizePath(entry?.path || '');
      if (!filePath || filePath === 'manifest.json' || filePath === 'server-data.json' || filePath.endsWith('/server-data.json')) continue;
      const originalText = String(entry?.text ?? '');
      let updatedText = originalText;
      let fileRefCount = 0;
      for (const { regex, replacement } of patterns) {
        regex.lastIndex = 0;
        updatedText = updatedText.replace(regex, (match, prefix) => {
          fileRefCount += 1;
          return `${prefix}${replacement}`;
        });
      }
      if (typeof transformFile === 'function') {
        const extra = transformFile(filePath, updatedText, fileRefCount > 0);
        if (extra && typeof extra.text === 'string') {
          updatedText = extra.text;
          fileRefCount += Number(extra.count || 0);
        }
      }
      if (fileRefCount > 0 && updatedText !== originalText) {
        await writeFile(filePath, updatedText);
        updatedFiles += 1;
        updatedReferences += fileRefCount;
      }
    }
    return { updatedFiles, updatedReferences };
  }

  function replaceNotePathValue(value, oldNormalized, newNormalized) {
    const raw = String(value || '').trim();
    if (!raw) return { changed: false, value };
    const hashIdx = raw.indexOf('#');
    const pathPart = (hashIdx >= 0 ? raw.slice(0, hashIdx) : raw).trim();
    const anchor = hashIdx >= 0 ? raw.slice(hashIdx) : '';
    const normPart = normalizePath(pathPart.replace(/^data\//i, ''));
    if (normPart.toLowerCase() !== oldNormalized.toLowerCase()) return { changed: false, value };
    return { changed: true, value: `${newNormalized}${anchor}` };
  }

  function updateLocalStorageNotePaths(oldNormalized, newNormalized) {
    let count = 0;
    // Update Table Tools cache (initiative combatants + Adventure Deck players).
    try {
      const rawTools = localStorage.getItem('wildcard-table-v1');
      if (rawTools) {
        const tools = JSON.parse(rawTools);
        let changed = false;
        if (Array.isArray(tools?.combatants)) {
          tools.combatants.forEach((c) => {
            if (!c || typeof c.documentPath !== 'string') return;
            const res = replaceNotePathValue(c.documentPath, oldNormalized, newNormalized);
            if (res.changed) { c.documentPath = res.value; changed = true; count += 1; }
          });
        }
        if (Array.isArray(tools?.adventureDeck?.players)) {
          tools.adventureDeck.players.forEach((p) => {
            if (!p || typeof p.documentPath !== 'string') return;
            const res = replaceNotePathValue(p.documentPath, oldNormalized, newNormalized);
            if (res.changed) { p.documentPath = res.value; changed = true; count += 1; }
          });
        }
        if (changed) {
          tools.updatedAt = Date.now();
          localStorage.setItem('wildcard-table-v1', JSON.stringify(tools));
        }
      }
    } catch {}
    // Update Clues & NPCs browser caches so loadStore() doesn't prefer stale notePath values.
    try {
      for (let i = 0; i < localStorage.length; i += 1) {
        const key = localStorage.key(i);
        if (!key || !key.startsWith('wildcard-clues-npcs-v1')) continue;
        const rawClues = localStorage.getItem(key);
        if (!rawClues) continue;
        const clues = JSON.parse(rawClues);
        if (!Array.isArray(clues?.entries)) continue;
        let changed = false;
        clues.entries.forEach((e) => {
          if (!e || typeof e.notePath !== 'string') return;
          const res = replaceNotePathValue(e.notePath, oldNormalized, newNormalized);
          if (res.changed) { e.notePath = res.value; changed = true; count += 1; }
        });
        if (changed) {
          clues.updatedAt = Date.now();
          localStorage.setItem(key, JSON.stringify(clues));
        }
      }
    } catch {}
    return count;
  }

  async function moveDocumentFile(oldPath, newPath) {
    if (state.readOnly) throw new Error('The connected server data folder is read-only.');
    const oldNormalized = normalizePath(oldPath);
    const newNormalized = normalizePath(newPath);
    if (!/\.md$/i.test(oldNormalized) || !/\.md$/i.test(newNormalized)) {
      throw new Error('Only Markdown documents can be moved from this browser.');
    }
    const movedPath = await renameFile(oldNormalized, newNormalized);
    const escapedPath = oldNormalized.split('/').map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\\\/]');
    const linkPatterns = [
      { regex: new RegExp(`(\\[\\[\\s*note:)${escapedPath}(?=\\s*(?:\\||#|\\]\\]))`, 'gi'), replacement: newNormalized },
      { regex: new RegExp(`(\\]\\(\\s*note:)${escapedPath}(?=\\s*(?:#|\\)))`, 'gi'), replacement: newNormalized },
      { regex: new RegExp(`("(?:notePath|documentPath)"\\s*:\\s*")${escapedPath}(?=(?:#|"))`, 'gi'), replacement: newNormalized },
    ];
    let updatedReferences = 0;
    let linkUpdateError = '';
    try {
      const result = await rewriteReferencesInFiles(/\.(?:md|json)$/i, linkPatterns, {
        transformFile(filePath, text, alreadyChanged) {
          let changed = false;
          let count = 0;
          let nextText = text;
          // Saved session snapshots encode sidebar workspace state as a JSON string.
          if (/(?:^|\/)sessions\/[^/]+\.json$/i.test(filePath)) {
            try {
              const parsed = JSON.parse(nextText);
              const rawSidebar = parsed?.snapshot?.sidebar;
              if (typeof rawSidebar === 'string' && rawSidebar) {
                const sidebar = JSON.parse(rawSidebar);
                let sbChanged = false;
                if (typeof sidebar?.activePath === 'string') {
                  const res = replaceNotePathValue(sidebar.activePath, oldNormalized, newNormalized);
                  if (res.changed) { sidebar.activePath = res.value; sbChanged = true; count += 1; }
                }
                if (Array.isArray(sidebar?.openPaths)) {
                  sidebar.openPaths = sidebar.openPaths.map((p) => {
                    const res = replaceNotePathValue(p, oldNormalized, newNormalized);
                    if (res.changed) { sbChanged = true; count += 1; return res.value; }
                    return p;
                  });
                }
                if (sbChanged) {
                  parsed.snapshot.sidebar = JSON.stringify(sidebar);
                  nextText = JSON.stringify(parsed, null, 2) + '\n';
                  changed = true;
                }
              }
            } catch {}
          }
          // Bump updatedAt on modified clues sets so browser caches accept the updated remote file.
          if (/(?:^|\/)clues\/[^/]+\.json$/i.test(filePath) && (alreadyChanged || changed)) {
            try {
              const parsed = JSON.parse(nextText);
              if (parsed && typeof parsed === 'object') {
                parsed.updatedAt = Date.now();
                nextText = JSON.stringify(parsed, null, 2) + '\n';
                changed = true;
              }
            } catch {}
          }
          return changed ? { text: nextText, count } : null;
        },
      });
      updatedReferences = result.updatedReferences + updateLocalStorageNotePaths(oldNormalized, newNormalized);
    } catch (error) {
      linkUpdateError = error?.message || String(error);
    }
    return { path: movedPath, updatedReferences, linkUpdateError };
  }

  async function walkDirectory(dirHandle, prefix = '') {
    const files = [];
    for await (const [name, handle] of dirHandle.entries()) {
      const path = prefix ? `${prefix}/${name}` : name;
      if (handle.kind === 'file') files.push({ path, handle });
      else if (handle.kind === 'directory') files.push(...await walkDirectory(handle, path));
    }
    return files;
  }

  async function refreshManifest() {
    if (state.readOnly || !state.directoryHandle) return false;
    await verifyPermission(state.directoryHandle, true);
    const files = await walkDirectory(state.directoryHandle);
    const paths = new Set(files.map(({ path }) => normalizePath(path)).filter(Boolean));
    paths.add('manifest.json');
    const manifest = {
      version: 1,
      files: Array.from(paths).sort((a, b) => a.localeCompare(b)),
    };
    await writeFile('manifest.json', `${JSON.stringify(manifest, null, 2)}\n`);
    state.serverManifest = null;
    serverManifestPromise = null;
    return manifest.files.length;
  }

  async function fetchServerManifest() {
    if (!state.serverBaseUrl) return [];
    const manifestUrl = buildServerFileUrl('manifest.json');
    const response = await fetch(manifestUrl, { cache: 'no-store', credentials: 'same-origin' });
    if (!response.ok) throw new Error('Server data folder requires a manifest.json file listing its files.');
    const parsed = await response.json();
    const files = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.files) ? parsed.files : [];
    return files.map((entry) => typeof entry === 'string' ? entry : entry?.path).filter(Boolean).map(normalizePath).filter(Boolean);
  }

  async function getServerFilePaths() {
    if (Array.isArray(state.serverManifest)) return state.serverManifest;
    if (!serverManifestPromise) {
      serverManifestPromise = (async () => {
        let paths = [];
        try {
          // The served manifest describes the current folder contents. Prefer it
          // over the bundled copy in server-data.json, which may lag behind after
          // files are moved or removed.
          paths = await fetchServerManifest();
        } catch { /* Fall back to the manifest bundled in server-data.json. */ }
        if (paths.length) {
          state.serverManifest = paths;
          return paths;
        }
        const data = await loadServerDataJson();
        try {
          const manifest = JSON.parse(data['manifest.json'] || '{}');
          paths = Array.isArray(manifest) ? manifest : Array.isArray(manifest?.files) ? manifest.files : [];
        } catch { /* Load the standalone manifest below when the bundled copy is unavailable. */ }
        paths = paths.map((entry) => typeof entry === 'string' ? entry : entry?.path).filter(Boolean).map(normalizePath).filter(Boolean);
        state.serverManifest = paths;
        return paths;
      })();
    }
    try { return await serverManifestPromise; }
    catch (error) { serverManifestPromise = null; throw error; }
  }

  async function listFiles() {
    if (state.lanMode) return (await window.GM.lan.api('/api/files')).files;
    if (state.readOnly) {
      const manifestPaths = await getServerFilePaths();
      const paths = manifestPaths.length ? manifestPaths : Object.keys(await loadServerDataJson());
      return Array.from(new Set(paths)).sort((a, b) => a.localeCompare(b));
    }
    if (!state.directoryHandle) return [];
    const files = await walkDirectory(state.directoryHandle);
    return files.map(({ path }) => path).sort((a, b) => a.localeCompare(b));
  }

  async function listDirectoryEntries(path = '') {
    const normalized = normalizePath(path);
    if (state.lanMode) {
      const files = await listFiles(); const prefix = normalized ? `${normalized}/` : ''; const entries = new Map();
      for (const filePath of files) { if (!filePath.startsWith(prefix)) continue; const rest = filePath.slice(prefix.length); if (!rest) continue; const split = rest.indexOf('/'); const name = split < 0 ? rest : rest.slice(0, split); entries.set(name, { name, path: prefix + name, kind: split < 0 ? 'file' : 'directory' }); }
      return [...entries.values()].sort((a, b) => a.kind !== b.kind ? (a.kind === 'directory' ? -1 : 1) : a.name.localeCompare(b.name));
    }
    const entries = [];
    if (state.readOnly) {
      const manifestPaths = await getServerFilePaths();
      const files = manifestPaths.length ? manifestPaths : await listFiles();
      const prefix = normalized ? `${normalized}/` : '';
      const seen = new Set();
      files.forEach((filePath) => {
        if (!filePath.startsWith(prefix)) return;
        const remainder = filePath.slice(prefix.length);
        if (!remainder) return;
        const slash = remainder.indexOf('/');
        const name = slash < 0 ? remainder : remainder.slice(0, slash);
        const kind = slash < 0 ? 'file' : 'directory';
        const entryPath = prefix + name;
        if (seen.has(entryPath)) return;
        seen.add(entryPath);
        entries.push({ name, path: entryPath, kind });
      });
    } else {
      if (!state.directoryHandle) return [];
      let directory;
      try {
        directory = normalized ? await getDirectoryHandle(normalized) : state.directoryHandle;
      } catch (error) {
        if (error?.name === 'NotFoundError') return [];
        throw error;
      }
      for await (const [name, handle] of directory.entries()) {
        entries.push({ name, path: normalized ? `${normalized}/${name}` : name, kind: handle.kind });
      }
    }
    return entries.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'directory' ? -1 : 1;
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    });
  }

  async function createDirectory(path) {
    if (state.lanMode) {
      const normalized = normalizePath(path);
      if (!normalized) throw new Error('Enter a valid folder name.');
      await window.GM.lan.api('/api/directory', { method: 'POST', body: JSON.stringify({ path: normalized }) });
      return normalized;
    }
    if (state.readOnly) throw new Error('The connected server data folder is read-only.');
    if (!state.directoryHandle) throw new Error('No data folder is connected.');
    const normalized = normalizePath(path);
    const parts = normalized.split('/').filter(Boolean);
    if (!parts.length || parts.some((part) => part === '.' || part === '..' || /[<>:"|?*\u0000-\u001f]/.test(part))) {
      throw new Error('Enter a valid folder name.');
    }
    await verifyPermission(state.directoryHandle, true);
    await getDirectoryHandle(normalized, { create: true });
    return normalized;
  }

  // Recursively copies a directory tree for local File System Access moves (no native rename API).
  async function copyDirectoryRecursive(srcHandle, dstHandle) {
    for await (const [name, entry] of srcHandle.entries()) {
      if (entry.kind === 'directory') {
        const subDst = await dstHandle.getDirectoryHandle(name, { create: true });
        await copyDirectoryRecursive(entry, subDst);
      } else if (entry.kind === 'file') {
        const file = await entry.getFile();
        const dstFile = await dstHandle.getFileHandle(name, { create: true });
        const writable = await dstFile.createWritable();
        await writable.write(file);
        await writable.close();
      }
    }
  }

  // Moves a subfolder within its own top-level root (e.g. images/ or maps/) and refuses cross-root moves.
  async function moveDirectory(oldPath, targetParent) {
    if (state.readOnly) throw new Error('The connected server data folder is read-only.');
    const oldNormalized = normalizePath(oldPath);
    const parentNormalized = normalizePath(targetParent);
    if (!oldNormalized || !oldNormalized.includes('/')) {
      throw new Error('The top-level folder cannot be moved.');
    }
    const parts = oldNormalized.split('/').filter(Boolean);
    const rootSeg = parts[0];
    const folderName = parts[parts.length - 1];
    if (parentNormalized !== rootSeg && !parentNormalized.startsWith(`${rootSeg}/`)) {
      throw new Error(`Folders must stay inside ${rootSeg}/.`);
    }
    if (parentNormalized === oldNormalized || parentNormalized.startsWith(`${oldNormalized}/`)) {
      throw new Error('A folder cannot be moved inside itself.');
    }
    const newNormalized = `${parentNormalized}/${folderName}`;
    if (newNormalized === oldNormalized) return { path: oldNormalized, updatedFiles: 0 };
    if (state.lanMode) {
      const result = await window.GM.lan.api('/api/directory/move', {
        method: 'POST',
        body: JSON.stringify({ oldPath: oldNormalized, targetParent: parentNormalized }),
      });
      return { path: result.path || newNormalized, updatedFiles: Number(result.updatedFiles || 0) };
    }
    if (!state.directoryHandle) throw new Error('No data folder is connected.');
    await verifyPermission(state.directoryHandle, true);
    const srcHandle = await getDirectoryHandle(oldNormalized);
    const oldParentPath = parts.slice(0, -1).join('/');
    const oldParentHandle = await getDirectoryHandle(oldParentPath);
    const dstParentHandle = await getDirectoryHandle(parentNormalized, { create: true });
    let exists = false;
    try {
      await dstParentHandle.getDirectoryHandle(folderName);
      exists = true;
    } catch (err) {
      if (err?.name !== 'NotFoundError') throw err;
    }
    if (exists) throw new Error(`A folder already exists at ${newNormalized}.`);
    const dstHandle = await dstParentHandle.getDirectoryHandle(folderName, { create: true });
    await copyDirectoryRecursive(srcHandle, dstHandle);
    await oldParentHandle.removeEntry(folderName, { recursive: true });
    let updatedFiles = 0;
    if (rootSeg === 'images') {
      try {
        const files = (await listFiles()).filter((p) => /\.(md|json)$/i.test(p) && !/^system\//i.test(p) && p !== 'manifest.json');
        const oldPref = `${oldNormalized}/`;
        const newPref = `${newNormalized}/`;
        for (const f of files) {
          const text = await readFile(f);
          if (typeof text === 'string' && text.includes(oldPref)) {
            await writeFile(f, text.split(oldPref).join(newPref));
            updatedFiles += 1;
          }
        }
      } catch (err) {
        console.warn('Could not update all image references after moving folder:', err);
      }
    }
    await refreshManifest();
    return { path: newNormalized, updatedFiles };
  }

  async function readAllFiles() {
    const paths = await listFiles();
    const out = [];
    for (const path of paths) {
      const text = await readFile(path);
      if (text === null) continue;
      out.push({ path, text, file: null });
    }
    return out;
  }

  async function readTextFiles(extensions = /\.(?:md|json)$/i) {
    const paths = (await listFiles()).filter((path) => extensions.test(path) && path !== 'server-data.json');
    const results = await Promise.all(paths.map(async (path) => ({ path, text: await readFile(path), file: null })));
    return results.filter((entry) => entry.text !== null);
  }

  async function connectServerFolder(baseUrl = '') {
    const raw = String(baseUrl || '').trim() || DEFAULT_SERVER_URL;
    const normalized = new URL(raw, window.location.href);
    if (!normalized.pathname.endsWith('/')) normalized.pathname += '/';
    const previous = { ...state };
    try {
      state.serverBaseUrl = normalized.href;
      state.serverDataJson = null;
      state.serverManifest = null;
      serverManifestPromise = null;
      await loadServerDataJson();
      state.directoryHandle = null;
      state.readOnly = true;
      state.connected = true;
      state.lastError = '';
      localStorage.setItem(SERVER_STORAGE_KEY, normalized.href);
      return true;
    } catch (err) {
      state.serverBaseUrl = previous.serverBaseUrl || '';
      state.serverManifest = previous.serverManifest || null;
      serverManifestPromise = null;
      state.directoryHandle = previous.directoryHandle || null;
      state.readOnly = previous.readOnly || false;
      state.connected = previous.connected || false;
      state.lastError = err?.message || String(err);
      throw err;
    }
  }

  async function reconnectServerFolder() {
    const saved = localStorage.getItem(SERVER_STORAGE_KEY) || '';
    if (!saved) return false;
    return connectServerFolder(saved);
  }

  async function chooseFolder({ forceNew = false } = {}) {
    if (!supportsAccess()) throw new Error('This browser does not support connected folders.');
    state.readOnly = false;
    state.serverBaseUrl = '';
    state.serverManifest = null;
    serverManifestPromise = null;
    state.serverDataJson = null;
    localStorage.removeItem(SERVER_STORAGE_KEY);
    const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
    if (!handle) return false;
    if (!(await verifyPermission(handle, true))) throw new Error('Permission to access the folder was not granted.');
    state.directoryHandle = handle;
    state.connected = true;
    state.lastError = '';
    await saveHandle(handle);
    return true;
  }

  async function reconnect({ prompt = false } = {}) {
    let handle = state.directoryHandle;
    if (!handle) handle = await loadHandle();
    if (!handle) {
      if (prompt) return chooseFolder();
      return false;
    }
    try {
      const ok = await verifyPermission(handle, false);
      if (!ok) {
        state.connected = false;
        return false;
      }
      state.directoryHandle = handle;
      state.connected = true;
      state.lastError = '';
      return true;
    } catch (err) {
      state.lastError = err?.message || String(err);
      state.connected = false;
      return false;
    }
  }

  function disconnect() {
    assetObjectUrls.forEach((url) => {
      try { URL.revokeObjectURL(url); } catch {}
    });
    assetObjectUrls.clear();
    state.directoryHandle = null;
    state.connected = false;
    state.readOnly = false;
    state.serverBaseUrl = '';
    state.serverManifest = null;
    serverManifestPromise = null;
    state.serverDataJson = null;
    localStorage.removeItem(SERVER_STORAGE_KEY);
  }

  function getStatus() {
    return {
      supported: supportsAccess(),
      connected: state.lanMode || (!!state.connected && (!!state.directoryHandle || state.readOnly)),
      readOnly: !!state.readOnly,
      mode: state.lanMode ? 'lan' : (state.readOnly ? 'server' : 'local'),
      serverBaseUrl: state.serverBaseUrl || '',
      name: state.lanMode ? 'Shared LAN data folder' : (state.readOnly ? 'Server Data' : (state.directoryHandle?.name || '')),
      error: state.lastError,
    };
  }

  async function ensureStructure() {
    if (state.lanMode) return true;
    if (state.readOnly) throw new Error('The connected server data folder is read-only.');
    if (!state.directoryHandle) throw new Error('No data folder is connected.');
    await verifyPermission(state.directoryHandle, true);
    for (const dir of ['characters', 'NPCs and Monsters', 'notes']) {
      await getDirectoryHandle(dir, { create: true });
    }
    let workspace = {};
    try {
      const workspaceText = await readFile('workspace.json');
      workspace = JSON.parse(workspaceText || '{}') || {};
    } catch {
      workspace = {};
    }
    // Migrate the legacy single Current document into an ordinary note.
    // This keeps existing local data folders compatible without retaining a
    // permanently pinned current.md file.
    const legacyCurrent = await readFile('current.md');
    if (legacyCurrent !== null) {
      const migrated = await readFile(DEFAULT_NOTE_PATH);
      if (migrated === null) {
        const frontMatter = '---\ntype: note\nname: Sierra Kilo\n---\n\n';
        await writeFile(DEFAULT_NOTE_PATH, `${frontMatter}${String(legacyCurrent).trim()}\n`);
      }
      try { await removeFile('current.md'); } catch { /* leave a harmless legacy copy if removal fails */ }
      if (/^(?:data\/)?current(?:\.md)?$/i.test(String(workspace.activePath || ''))) workspace.activePath = DEFAULT_NOTE_PATH;
      if (Array.isArray(workspace.openPaths)) {
        workspace.openPaths = workspace.openPaths.map((path) => /^(?:data\/)?current(?:\.md)?$/i.test(String(path || '')) ? DEFAULT_NOTE_PATH : path);
      }
      try { await writeFile('workspace.json', JSON.stringify(workspace)); } catch { /* continue with in-memory migration */ }
    }
    for (const file of DEFAULT_FILES) {
      try {
        await getFileHandle(file);
      } catch {
        await writeFile(file, '');
      }
    }
  }

  async function writeTextDocument(type, name, markdown, subfolder = '', options = {}) {
    if (state.lanMode) {
      const safeType = ['character', 'monster', 'note'].includes(type) ? type : 'note';
      const isPlayer = window.GM.lan.me?.role !== 'gm';
      if (isPlayer && safeType !== 'note') throw new Error('Only the GM can create characters and monsters.');
      const folder = safeType === 'character' ? 'characters' : safeType === 'monster' ? 'NPCs and Monsters' : 'notes';
      const slug = String(name || 'untitled').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'untitled';
      const parts = String(subfolder || '').trim().replace(/\\/g, '/').split('/').filter(Boolean);
      if (parts.some((part) => part === '.' || part === '..' || /[<>:"|?*\u0000-\u001f]/.test(part))) throw new Error('Enter a valid subfolder path.');
      let path = [folder, ...parts, `${slug}.md`].join('/');
      if ((await listFiles()).includes(path)) path = [folder, ...parts, `${slug}-${Date.now().toString(36)}.md`].join('/');
      const content = `---\ntype: ${safeType}\nname: ${String(name || slug).replace(/\n/g, ' ')}\n${['character', 'monster'].includes(safeType) ? 'portrait: \n' : ''}---\n\n${String(markdown || '').trim()}\n`;
      const writeOptions = isPlayer && safeType === 'note' ? { visibility: options?.visibility === 'shared' ? 'shared' : 'private' } : {};
      await writeFile(path, content, false, undefined, writeOptions);
      if (isPlayer && safeType === 'note') {
        await window.GM.lan.refreshNotePrivacy?.();
      }
      return path;
    }
    if (state.readOnly) throw new Error('The connected server data folder is read-only.');
    await refreshStoredFolderHandle();
    const safeType = ['character', 'monster', 'note'].includes(type) ? type : 'note';
    const folder = safeType === 'character' ? 'characters' : safeType === 'monster' ? 'NPCs and Monsters' : 'notes';
    const nestedPath = String(subfolder || '').trim().replace(/\\/g, '/');
    const nestedParts = nestedPath.split('/').map((part) => part.trim()).filter(Boolean);
    if (nestedParts.some((part) => part === '.' || part === '..' || /[<>:"|?*\u0000-\u001f]/.test(part))) {
      throw new Error('Enter a valid subfolder path.');
    }
    const slug = String(name || 'untitled')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'untitled';
    await ensureStructure();
    const targetFolder = [folder, ...nestedParts].join('/');
    let path = `${targetFolder}/${slug}.md`;
    try {
      await getFileHandle(path);
      const suffix = Date.now().toString(36);
      path = `${targetFolder}/${slug}-${suffix}.md`;
    } catch {
      // path is available
    }
    const frontMatter = [
      '---',
      `type: ${safeType}`,
      `name: ${String(name || slug).replace(/\n/g, ' ')}`,
      ...(['character', 'monster'].includes(safeType) ? ['portrait:'] : []),
      '---',
      '',
    ].join('\n');
    const documentSlug = path.slice(folder.length + 1).replace(/\.md$/i, '').replace(/\//g, '-');
    const body = safeType === 'monster'
      ? ensureMonsterTrackingFields(markdown, documentSlug)
      : String(markdown || '').trim();
    await writeFile(path, `${frontMatter}${body}\n`);
    return path;
  }

  function ensureMonsterTrackingFields(markdown, documentSlug) {
    let source = String(markdown || '').trim();
    const safeSlug = String(documentSlug || 'monster').toLowerCase().replace(/[^a-z0-9-]+/g, '-') || 'monster';
    const checkboxPattern = /^\s*[-*+]\s+\[([ xX])\]\s+.*\bWild Card\b.*$/im;
    if (!checkboxPattern.test(source)) {
      const heading = source.match(/^#\s+.+$/m);
      const checkbox = '- [ ] **Wild Card** (unchecked = Extra)';
      source = heading
        ? source.replace(heading[0], `${heading[0]}\n\n${checkbox}`)
        : `${checkbox}\n\n${source}`;
    }

    const trackingFields = [];
    if (!/\*\*Count:\*\*\s*\{\{counter\??:/i.test(source)) {
      trackingFields.push(`**Count:** {{counter:${safeSlug}-count|1|99|true}}`);
    }
    if (!/\*\*Wounds?:\*\*\s*\{\{counter\??:/i.test(source)) {
      trackingFields.push(`**Wounds:** {{counter:${safeSlug}-wounds|0|4|true}}`);
    }
    if (trackingFields.length) {
      source = source.replace(checkboxPattern, (checkbox) => `${checkbox}\n\n${trackingFields.join('\n\n')}`);
    }
    return source;
  }

  function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function crc32(bytes) {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i += 1) {
      crc ^= bytes[i];
      for (let j = 0; j < 8; j += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function u16(v) { return new Uint8Array([v & 255, (v >>> 8) & 255]); }
  function u32(v) { return new Uint8Array([v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255]); }
  function concatBytes(parts) {
    const size = parts.reduce((sum, part) => sum + part.length, 0);
    const out = new Uint8Array(size);
    let offset = 0;
    parts.forEach((part) => { out.set(part, offset); offset += part.length; });
    return out;
  }

  function dosDateTime(date = new Date()) {
    return {
      time: ((date.getHours() & 31) << 11) | ((date.getMinutes() & 63) << 5) | Math.floor(date.getSeconds() / 2),
      date: (((date.getFullYear() - 1980) & 127) << 9) | (((date.getMonth() + 1) & 15) << 5) | (date.getDate() & 31),
    };
  }

  function createZip(files) {
    const encoder = new TextEncoder();
    const local = [];
    const central = [];
    let offset = 0;
    const now = dosDateTime();
    files.forEach(({ path, text }) => {
      const name = encoder.encode(path);
      const data = text instanceof Uint8Array
        ? text
        : text instanceof ArrayBuffer
          ? new Uint8Array(text)
          : encoder.encode(String(text ?? ''));
      const crc = crc32(data);
      const localHeader = concatBytes([
        u32(0x04034b50), u16(20), u16(0x800), u16(0), u16(now.time), u16(now.date), u32(crc), u32(data.length), u32(data.length), u16(name.length), u16(0), name,
      ]);
      local.push(localHeader, data);
      const centralHeader = concatBytes([
        u32(0x02014b50), u16(20), u16(20), u16(0x800), u16(0), u16(now.time), u16(now.date), u32(crc), u32(data.length), u32(data.length), u16(name.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(offset), name,
      ]);
      central.push(centralHeader);
      offset += localHeader.length + data.length;
    });
    const centralBytes = concatBytes(central);
    const localBytes = concatBytes(local);
    const end = concatBytes([
      u32(0x06054b50), u16(0), u16(0), u16(files.length), u16(files.length), u32(centralBytes.length), u32(localBytes.length), u16(0),
    ]);
    return new Blob([localBytes, centralBytes, end], { type: 'application/zip' });
  }

  async function downloadFolder() {
    let files = [];
    if (state.directoryHandle) {
      const all = await walkDirectory(state.directoryHandle);
      files = await Promise.all(all.map(async ({ path, handle }) => {
        const file = await handle.getFile();
        return { path, text: new Uint8Array(await file.arrayBuffer()) };
      }));
    } else if (state.readOnly) {
      const data = await loadServerDataJson();
      files = Object.entries(data).map(([path, text]) => ({ path, text: String(text ?? '') }));
      const manifestText = data['manifest.json'];
      let paths = [];
      try {
        const manifest = JSON.parse(manifestText || '{}');
        paths = Array.isArray(manifest) ? manifest : Array.isArray(manifest.files) ? manifest.files : [];
      } catch { /* server-data may omit a usable manifest */ }
      const included = new Set(files.map((file) => file.path));
      await Promise.all(paths.map(async (entry) => {
        const path = normalizePath(typeof entry === 'string' ? entry : entry?.path);
        if (!path || included.has(path)) return;
        try {
          const response = await fetch(buildServerFileUrl(path), { cache: 'no-store', credentials: 'same-origin' });
          if (response.ok) files.push({ path, text: new Uint8Array(await response.arrayBuffer()) });
        } catch { /* omit unavailable optional assets */ }
      }));
    } else {
      const baseUrl = DEFAULT_SERVER_URL;
      let paths = [];
      try {
        const manifestResponse = await fetch(new URL('manifest.json', baseUrl), { cache: 'no-store' });
        if (manifestResponse.ok) {
          const manifest = await manifestResponse.json();
          paths = Array.isArray(manifest) ? manifest : Array.isArray(manifest?.files) ? manifest.files : [];
        }
      } catch { /* fall back to the core files below */ }
      if (!paths.length) paths = DEFAULT_FILES;
      files = (await Promise.all(paths.map(async (entry) => {
        const path = normalizePath(typeof entry === 'string' ? entry : entry?.path);
        if (!path) return null;
        try {
          const encodedPath = path.split('/').map(encodeURIComponent).join('/');
          const response = await fetch(new URL(encodedPath, baseUrl), { cache: 'no-store' });
          return response.ok ? { path, text: new Uint8Array(await response.arrayBuffer()) } : null;
        } catch { return null; }
      }))).filter(Boolean);
    }
    const zip = createZip(files);
    triggerDownload(zip, 'savage-worlds-gm-data.zip');
    return files.length;
  }

  async function loadFolderContents() {
    if (!state.connected) return null;
    if (!state.readOnly && !state.lanMode) await ensureStructure();
    // The sidebar needs markdown documents and a few small metadata files.
    // Reading PDFs and image bytes as text here made startup scale with the
    // entire media library.
    const files = await readTextFiles(/(?:\.md$|^workspace\.json$)/i);
    const byPath = new Map(files.map((file) => [file.path, file.text]));
    let workspace = {};
    try { workspace = JSON.parse(byPath.get('workspace.json') || '{}') || {}; } catch { workspace = {}; }
    const markdownPaths = files.map((file) => file.path).filter((path) => /\.md$/i.test(path) && path !== 'rules.md');
    const activePath = (workspace.activePath && byPath.has(workspace.activePath))
      ? workspace.activePath
      : (state.lanMode ? '' : (byPath.has(DEFAULT_NOTE_PATH) ? DEFAULT_NOTE_PATH : (markdownPaths[0] || '')));
    return { files, current: '', rules: byPath.get('rules.md') || '', index: byPath.get('index.json') || '', workspace, activePath, activeMarkdown: activePath ? (byPath.get(activePath) || '') : '' };
  }

  async function init() {
    if (window.GM.lan?.me) {
      state.lanMode = true; state.connected = true; state.readOnly = false; state.lastError = '';
      return;
    }
    try {
      const connectedLocal = await reconnect();
      if (connectedLocal) {
        await ensureStructure();
        return;
      }

      const savedServer = localStorage.getItem(SERVER_STORAGE_KEY) || '';
      await connectServerFolder(savedServer || DEFAULT_SERVER_URL);
    } catch (err) {
      state.lastError = err?.message || String(err);
      state.connected = false;
    }
  }

  window.GM.data = {
    DATA_ROOT,
    init,
    chooseFolder,
    reconnect,
    connectServerFolder,
    reconnectServerFolder,
    disconnect,
    getStatus,
    ensureStructure,
    refreshStoredFolderHandle,
    refreshManifest,
    readFile,
    resolveAssetUrl,
    writeFile,
    importImageFile,
    removeFile,
    removeDirectory,
    renameFile,
    findImageReferences,
    renameImageFile,
    replaceImageReferences,
    moveDocumentFile,
    listFiles,
    listDirectoryEntries,
    createDirectory,
    moveDirectory,
    readAllFiles,
    readTextFiles,
    loadFolderContents,
    ensureMonsterTrackingFields,
    writeTextDocument,
    downloadFolder,
    supportsAccess,
  };
})();
