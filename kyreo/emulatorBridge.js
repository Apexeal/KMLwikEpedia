// Preserves and manages the EmulatorJS v4.2.3 runtime, offline core cache, settings injection, and SRAM/state sync.
(function (global) {
    "use strict";

    const JSDELIVR_NPM_BASE = "https://cdn.jsdelivr.net/npm/@emulatorjs";

    const ASSET_MIME_TYPES = {
        "loader.js": "application/javascript; charset=utf-8",
        "emulator.min.js": "application/javascript; charset=utf-8",
        "emulator.min.css": "text/css; charset=utf-8",
        "localization/en-US.json": "application/json; charset=utf-8",
        "compression/extract7z.js": "application/javascript; charset=utf-8",
        "compression/extractzip.js": "application/javascript; charset=utf-8",
        "cores/reports/mgba.json": "application/json; charset=utf-8",
        "cores/mgba-legacy-wasm.data": "application/octet-stream"
    };

    const CORE_BINARY_MAP = {
        gb: ["gambatte"],
        gba: ["mgba"]
    };

    const DEFAULT_GAMEPAD_SECOND_VALUES = {
        0: "BUTTON_2",
        2: "SELECT",
        3: "START",
        4: "DPAD_UP",
        5: "DPAD_DOWN",
        6: "DPAD_LEFT",
        7: "DPAD_RIGHT",
        8: "BUTTON_4",
        10: "LEFT_TOP_SHOULDER",
        11: "RIGHT_TOP_SHOULDER"
    };

    let wikiCacheReadyPromise = null;
    let activeSession = null;

    function b64ToUint8Array(b64) {
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) {
            bytes[i] = bin.charCodeAt(i);
        }
        return bytes;
    }

    async function gunzipBytes(gzBytes) {
        const ds = new DecompressionStream("gzip");
        const stream = new Blob([gzBytes]).stream().pipeThrough(ds);
        return new Uint8Array(await new Response(stream).arrayBuffer());
    }

    function ensureWikiCacheReady() {
        if (wikiCacheReadyPromise) return wikiCacheReadyPromise;
        wikiCacheReadyPromise = (async () => {
            const gzSource = global.KYREO_EMBEDDED_GZ_ASSETS || {};
            const rawSource = global.KYREO_EMBEDDED_RAW_ASSETS || {};
            const map = {};

            await Promise.all(Object.entries(gzSource).map(async ([key, b64]) => {
                const raw = await gunzipBytes(b64ToUint8Array(b64));
                map[key] = { bytes: raw, mime: ASSET_MIME_TYPES[key] || "application/octet-stream" };
            }));

            Object.entries(rawSource).forEach(([key, b64]) => {
                map[key] = { bytes: b64ToUint8Array(b64), mime: ASSET_MIME_TYPES[key] || "application/octet-stream" };
            });

            if (map["cores/mgba-legacy-wasm.data"]) {
                map["cores/mgba-wasm.data"] = map["cores/mgba-legacy-wasm.data"];
            }

            const verBytes = new TextEncoder().encode(JSON.stringify({
                current_version: 999999,
                version: "4.2.3"
            }));
            map["version.json"] = { bytes: verBytes, mime: "application/json; charset=utf-8" };

            global.__WIKI_CACHE_MAP = map;
            const blobs = {
                "loader.js": URL.createObjectURL(new Blob([map["loader.js"].bytes], { type: "application/javascript" })),
                "emulator.min.js": URL.createObjectURL(new Blob([map["emulator.min.js"].bytes], { type: "application/javascript" })),
                "emulator.min.css": URL.createObjectURL(new Blob([map["emulator.min.css"].bytes], { type: "text/css" })),
                "localization/en-US.json": URL.createObjectURL(new Blob([map["localization/en-US.json"].bytes], { type: "application/json" }))
            };
            if (map["compression/extract7z.js"]) {
                blobs["compression/extract7z.js"] = URL.createObjectURL(new Blob([map["compression/extract7z.js"].bytes], { type: "application/javascript" }));
            }
            if (map["compression/extractzip.js"]) {
                blobs["compression/extractzip.js"] = URL.createObjectURL(new Blob([map["compression/extractzip.js"].bytes], { type: "application/javascript" }));
            }
            if (map["cores/reports/mgba.json"]) {
                blobs["cores/reports/mgba.json"] = URL.createObjectURL(new Blob([map["cores/reports/mgba.json"].bytes], { type: "application/json" }));
            }
            if (map["cores/mgba-legacy-wasm.data"]) {
                blobs["cores/mgba-legacy-wasm.data"] = URL.createObjectURL(new Blob([map["cores/mgba-legacy-wasm.data"].bytes], { type: "application/octet-stream" }));
            }
            global.__WIKI_CACHE_BLOBS = blobs;
        })();
        return wikiCacheReadyPromise;
    }

    function getVirtualPrefix() {
        return new URL("wiki-cache/", global.location.href).href;
    }

    function resolveVirtualCacheEntry(rawUrl) {
        const map = global.__WIKI_CACHE_MAP;
        if (!map || !rawUrl) return null;
        if (rawUrl.includes("cdn.emulatorjs.org/stable/data/version.json")) {
            return map["version.json"];
        }
        const prefix = getVirtualPrefix();
        let abs = rawUrl;
        try {
            abs = new URL(rawUrl, global.location.href).href;
        } catch {
            return null;
        }
        if (!abs.startsWith(prefix)) return null;
        const relPath = abs.slice(prefix.length).split("?")[0].split("#")[0];
        if (map[relPath]) return map[relPath];
        if (relPath.startsWith("localization/") && (global.location.hostname.endsWith("github.io") || global.location.protocol === "file:")) {
            return map["localization/en-US.json"] || null;
        }
        return null;
    }

    function installWikiCacheInterceptors() {
        if (global.__wikiCacheInterceptorsInstalled) return;
        global.__wikiCacheInterceptorsInstalled = true;

        if (typeof global.fetch === "function") {
            const nativeFetch = global.fetch.bind(global);
            const wrappedFetch = function (resource, init) {
                const url = typeof resource === "string" ? resource : (resource && resource.url) || "";
                const entry = resolveVirtualCacheEntry(url);
                if (entry) {
                    return Promise.resolve(new Response(entry.bytes, {
                        status: 200,
                        headers: {
                            "Content-Type": entry.mime,
                            "Content-Length": String(entry.bytes.byteLength)
                        }
                    }));
                }
                return nativeFetch(resource, init);
            };
            try {
                const desc = Object.getOwnPropertyDescriptor(global, "fetch");
                if (!desc || desc.configurable || desc.writable) {
                    Object.defineProperty(global, "fetch", {
                        value: wrappedFetch,
                        writable: true,
                        configurable: true
                    });
                }
            } catch {
                // Keep native fetch when locked by host environment
            }
        }

        const nativeOpen = XMLHttpRequest.prototype.open;
        const nativeSend = XMLHttpRequest.prototype.send;
        XMLHttpRequest.prototype.open = function (method, url) {
            const entry = resolveVirtualCacheEntry(typeof url === "string" ? url : String(url || ""));
            this.__vcEntry = entry;
            if (!entry) {
                return nativeOpen.apply(this, arguments);
            }
        };
        XMLHttpRequest.prototype.send = function () {
            const entry = this.__vcEntry;
            if (!entry) {
                return nativeSend.apply(this, arguments);
            }
            const xhr = this;
            const respType = xhr.responseType || "";
            const schedule = typeof queueMicrotask === "function" ? queueMicrotask : (fn) => setTimeout(fn, 0);
            schedule(() => {
                let payload;
                if (respType === "arraybuffer") {
                    payload = entry.bytes.buffer.slice(entry.bytes.byteOffset, entry.bytes.byteOffset + entry.bytes.byteLength);
                } else if (respType === "blob") {
                    payload = new Blob([entry.bytes], { type: entry.mime });
                } else if (respType === "json") {
                    payload = JSON.parse(new TextDecoder().decode(entry.bytes));
                } else {
                    payload = new TextDecoder().decode(entry.bytes);
                }
                const textVal = typeof payload === "string" ? payload : "";
                Object.defineProperties(xhr, {
                    readyState: { value: 4, configurable: true },
                    status: { value: 200, configurable: true },
                    statusText: { value: "OK", configurable: true },
                    response: { value: payload, configurable: true },
                    responseText: { value: textVal, configurable: true },
                    getResponseHeader: {
                        value: (name) => {
                            const key = String(name).toLowerCase();
                            if (key === "content-length") return String(entry.bytes.byteLength);
                            if (key === "content-type") return entry.mime;
                            return null;
                        },
                        configurable: true
                    }
                });
                try {
                    xhr.dispatchEvent(new ProgressEvent("progress", {
                        lengthComputable: true,
                        loaded: entry.bytes.byteLength,
                        total: entry.bytes.byteLength
                    }));
                } catch {}
                xhr.dispatchEvent(new Event("readystatechange"));
                xhr.dispatchEvent(new Event("load"));
                xhr.dispatchEvent(new Event("loadend"));
            });
        };
    }

    function applyCdnCorePaths(coreSystem, npmOrigin) {
        const blobs = global.__WIKI_CACHE_BLOBS || {};
        const paths = {
            "emulator.min.js": blobs["emulator.min.js"],
            "emulator.min.css": blobs["emulator.min.css"],
            "en-US": blobs["localization/en-US.json"]
        };
        if (blobs["compression/extract7z.js"]) {
            paths["extract7z.js"] = blobs["compression/extract7z.js"];
        }
        if (blobs["compression/extractzip.js"]) {
            paths["extractzip.js"] = blobs["compression/extractzip.js"];
        }
        if (coreSystem === "gba") {
            if (blobs["cores/reports/mgba.json"]) {
                paths["mgba.json"] = blobs["cores/reports/mgba.json"];
            }
            if (blobs["cores/mgba-legacy-wasm.data"]) {
                paths["mgba-wasm.data"] = blobs["cores/mgba-legacy-wasm.data"];
                paths["mgba-legacy-wasm.data"] = blobs["cores/mgba-legacy-wasm.data"];
            }
        } else if (npmOrigin) {
            const binaries = CORE_BINARY_MAP[coreSystem] || [coreSystem];
            binaries.forEach((bin) => {
                const pkgBase = `${npmOrigin}/core-${bin}@4.2.3`;
                paths[`${bin}.json`] = `${pkgBase}/reports/${bin}.json`;
                paths[`${bin}-wasm.data`] = `${pkgBase}/${bin}-wasm.data`;
                paths[`${bin}-legacy-wasm.data`] = `${pkgBase}/${bin}-legacy-wasm.data`;
                paths[`${bin}-thread-wasm.data`] = `${pkgBase}/${bin}-thread-wasm.data`;
                paths[`${bin}-thread-legacy-wasm.data`] = `${pkgBase}/${bin}-thread-legacy-wasm.data`;
            });
        }
        global.EJS_paths = paths;
    }

    function numericGameId(strId) {
        let h = 2166136261;
        for (let i = 0; i < strId.length; i++) {
            h ^= strId.charCodeAt(i);
            h = Math.imul(h, 16777619);
        }
        return (h >>> 0) % 900000000 + 1000;
    }

    function buildDefaultControlsMap(keyboardMap) {
        const p0 = {};
        Object.keys(DEFAULT_GAMEPAD_SECOND_VALUES).forEach((btnId) => {
            p0[btnId] = {
                value: (keyboardMap && keyboardMap[btnId]) || "",
                value2: DEFAULT_GAMEPAD_SECOND_VALUES[btnId]
            };
        });
        return { 0: p0, 1: {}, 2: {}, 3: {} };
    }

    async function syncLiveSramToDb() {
        if (!activeSession) return false;
        const emu = global.EJS_emulator;
        if (!emu || !emu.gameManager || typeof emu.gameManager.getSaveFile !== "function") return false;
        try {
            if (typeof emu.gameManager.saveSaveFiles === "function") {
                emu.gameManager.saveSaveFiles();
            }
            const raw = emu.gameManager.getSaveFile();
            if (raw && raw.byteLength > 0) {
                const buf = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
                await global.KyreoDB.putSaveData(activeSession.game.id, buf);
                return true;
            }
        } catch {
            // Core may still be initializing
        }
        return false;
    }

    async function restoreSramFromDb(gameId) {
        const emu = global.EJS_emulator;
        if (!emu || !emu.gameManager || typeof emu.gameManager.getSaveFilePath !== "function") return;
        try {
            const saved = await global.KyreoDB.getSaveData(gameId);
            if (!saved || !saved.bytes || saved.bytes.byteLength === 0) return;
            const savePath = emu.gameManager.getSaveFilePath();
            if (!savePath || !emu.gameManager.FS) return;
            const dir = savePath.split("/").slice(0, -1).join("/");
            if (dir) {
                try { emu.gameManager.FS.mkdirTree(dir); } catch {}
            }
            emu.gameManager.FS.writeFile(savePath, new Uint8Array(saved.bytes));
            if (typeof emu.gameManager.loadSaveFiles === "function") {
                emu.gameManager.loadSaveFiles();
            }
        } catch {
            // Ignore when FS is not ready yet
        }
    }

    async function saveQuickStateToDb(slot) {
        if (!activeSession) return null;
        const emu = global.EJS_emulator;
        if (!emu || !emu.gameManager || typeof emu.gameManager.getState !== "function") return null;
        const stateBytes = emu.gameManager.getState();
        if (!stateBytes || stateBytes.byteLength === 0) return null;
        const buf = stateBytes.buffer.slice(stateBytes.byteOffset, stateBytes.byteOffset + stateBytes.byteLength);
        let shot = "";
        try {
            if (emu.canvas && typeof emu.canvas.toDataURL === "function") {
                shot = emu.canvas.toDataURL("image/png");
            }
        } catch {}
        await global.KyreoDB.putStateData(activeSession.game.id, String(slot), buf, shot);
        return true;
    }

    async function loadQuickStateFromDb(slot) {
        if (!activeSession) return false;
        const emu = global.EJS_emulator;
        if (!emu || !emu.gameManager || typeof emu.gameManager.loadState !== "function") return false;
        const states = await global.KyreoDB.getGameStates(activeSession.game.id);
        const match = states.find((s) => String(s.slot) === String(slot));
        if (!match || !match.bytes) return false;
        emu.gameManager.loadState(new Uint8Array(match.bytes));
        return true;
    }

    async function exportLiveSramFile() {
        await syncLiveSramToDb();
        if (!activeSession) return null;
        const saved = await global.KyreoDB.getSaveData(activeSession.game.id);
        return saved ? saved.bytes : null;
    }

    function showCoreLoadFailure(displayEl, message) {
        if (!displayEl) return;
        displayEl.innerHTML = "";
        const card = document.createElement("div");
        card.style.cssText = "max-width:520px;margin:48px auto;padding:24px;background:#11131b;border:1px solid rgba(168,85,247,0.4);color:#f5f5fa;text-align:center;";
        const h = document.createElement("h3");
        h.textContent = "Unable to start emulator core";
        h.style.margin = "0 0 10px 0";
        const p = document.createElement("p");
        p.textContent = message;
        p.style.cssText = "margin:0 0 16px 0;color:#a1a7b8;";
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "kyreo-btn kyreo-btn-primary";
        btn.textContent = "Return to Kyreo";
        btn.onclick = () => exitGameplay(false);
        card.appendChild(h);
        card.appendChild(p);
        card.appendChild(btn);
        displayEl.appendChild(card);
    }

    async function launchGame(game, settings, callbacks) {
        const displayEl = document.getElementById("display") || document.getElementById("kyreoPlayDisplay");
        if (!displayEl) return;

        const romBuffer = await global.KyreoDB.getRomBytes(game.id);
        if (!romBuffer) {
            showCoreLoadFailure(displayEl, "ROM binary could not be loaded from IndexedDB.");
            return;
        }

        displayEl.innerHTML = "";
        const gameMount = document.createElement("div");
        gameMount.id = "game";
        displayEl.appendChild(gameMount);

        const overrides = game.overrides || {};
        const core = game.core === "gba" ? "gba" : "gb";
        const shader = overrides.shader && overrides.shader !== "inherit" ? overrides.shader : settings.display.shader;
        const vsync = overrides.vsync && overrides.vsync !== "inherit" ? overrides.vsync : settings.display.vsync;
        const ffRatio = overrides.ffRatio && overrides.ffRatio !== "inherit" ? overrides.ffRatio : settings.emulation.ffRatio;
        const virtualGamepad = overrides.virtualGamepad && overrides.virtualGamepad !== "inherit"
            ? overrides.virtualGamepad
            : settings.controls.virtualGamepad;
        const volume = typeof overrides.volume === "number" ? overrides.volume : settings.audio.volume;
        const legacyGba = typeof overrides.forceLegacyGba === "boolean" ? overrides.forceLegacyGba : settings.emulation.forceLegacyGba;
        const threadsGb = typeof overrides.threadsGb === "boolean" ? overrides.threadsGb : settings.emulation.threadsGb;

        const romBlob = new Blob([romBuffer], { type: "application/octet-stream" });
        const romObjectUrl = URL.createObjectURL(romBlob);

        activeSession = {
            game,
            romObjectUrl,
            startedAt: Date.now(),
            syncTimer: null,
            callbacks: callbacks || {}
        };

        global.EJS_player = "#game";
        global.EJS_gameName = game.title;
        global.EJS_gameID = numericGameId(game.id);
        global.EJS_gameUrl = romObjectUrl;
        global.EJS_core = core;
        global.EJS_biosUrl = "";
        global.EJS_pathtodata = getVirtualPrefix();
        global.EJS_startOnLoaded = true;
        global.EJS_DEBUG_XX = !!settings.emulation.debugMode;
        global.EJS_threads = core === "gba" ? false : !!threadsGb;
        global.EJS_forceLegacyCores = core === "gba" ? legacyGba !== false : false;
        global.EJS_color = "#9333ea";
        global.EJS_backgroundColor = settings.display.backgroundColor || "#06070b";
        global.EJS_volume = Math.max(0, Math.min(1, Number(volume)));
        global.EJS_CacheLimit = Number(settings.emulation.cacheLimitMb || 1024) * 1024 * 1024;
        global.EJS_defaultControls = buildDefaultControlsMap(settings.controls.keyboard);
        global.EJS_defaultOptions = {
            shader: shader || "disabled",
            vsync: vsync || "enabled",
            "save-state-slot": String(settings.saves.saveStateSlot || "1"),
            "save-state-location": settings.saves.saveStateLocation || "browser",
            "ff-ratio": String(ffRatio || "3.0"),
            "virtual-gamepad": virtualGamepad === "disabled" ? "disabled" : (virtualGamepad === "enabled" ? "enabled" : "enabled"),
            "virtual-gamepad-left-handed-mode": settings.controls.leftHandedMode ? "enabled" : "disabled"
        };

        if (settings.general.browserMode && settings.general.browserMode !== "auto") {
            global.EJS_browserMode = settings.general.browserMode;
        } else {
            delete global.EJS_browserMode;
        }

        global.EJS_askBeforeExit = false;
        global.EJS_onExit = () => {
            exitGameplay(true);
        };

        global.EJS_onGameStart = async () => {
            await restoreSramFromDb(game.id);
            const intervalMs = Math.max(5, Number(settings.saves.autoSyncIntervalSec || 30)) * 1000;
            if (activeSession && !activeSession.syncTimer) {
                activeSession.syncTimer = setInterval(() => {
                    syncLiveSramToDb();
                }, intervalMs);
            }
            if (activeSession && activeSession.callbacks.onStarted) {
                activeSession.callbacks.onStarted();
            }
        };

        global.EJS_onSaveSave = async () => {
            await syncLiveSramToDb();
        };

        global.EJS_onSaveState = async (info) => {
            if (!activeSession || !info || !info.state) return;
            try {
                const raw = info.state;
                const buf = raw.buffer ? raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) : raw;
                let shot = "";
                if (info.screenshot instanceof Uint8Array) {
                    shot = URL.createObjectURL(new Blob([info.screenshot], { type: "image/png" }));
                }
                await global.KyreoDB.putStateData(
                    activeSession.game.id,
                    String(settings.saves.saveStateSlot || "1"),
                    buf,
                    shot
                );
            } catch {}
        };

        try {
            await ensureWikiCacheReady();
        } catch (err) {
            showCoreLoadFailure(displayEl, "Failed to unpack embedded EmulatorJS runtime cache.");
            return;
        }

        installWikiCacheInterceptors();
        const isStaticHost = global.location.hostname.endsWith("github.io") || global.location.protocol === "file:";
        global.EJS_pathtodata = getVirtualPrefix();
        applyCdnCorePaths(core, isStaticHost ? JSDELIVR_NPM_BASE : null);

        const script = document.createElement("script");
        script.onerror = () => {
            showCoreLoadFailure(
                displayEl,
                "Could not load external core assets. GBA runs completely offline; Game Boy / Game Boy Color requires network access on the first launch to cache the Gambatte core."
            );
        };
        script.src = global.__WIKI_CACHE_BLOBS["loader.js"];
        document.body.appendChild(script);
    }

    async function exitGameplay(preserveDetailsRoute) {
        if (activeSession) {
            if (activeSession.syncTimer) {
                clearInterval(activeSession.syncTimer);
            }
            await syncLiveSramToDb();
            try {
                const elapsed = Math.max(0, Date.now() - activeSession.startedAt);
                const latest = await global.KyreoDB.getGame(activeSession.game.id);
                if (latest) {
                    latest.playtimeMs = (latest.playtimeMs || 0) + elapsed;
                    latest.lastPlayed = Date.now();
                    latest.playCount = (latest.playCount || 0) + 1;
                    await global.KyreoDB.saveGameRecord(latest);
                }
            } catch {}
            try {
                if (activeSession.romObjectUrl) URL.revokeObjectURL(activeSession.romObjectUrl);
            } catch {}
            const returnHash = preserveDetailsRoute ? `#details:${activeSession.game.id}` : "#library";
            activeSession = null;
            global.location.hash = returnHash;
            global.location.reload();
            return;
        }
        global.location.hash = "#library";
        global.location.reload();
    }

    function setLiveVolume(val) {
        const emu = global.EJS_emulator;
        if (emu && typeof emu.setVolume === "function") {
            try { emu.setVolume(Math.max(0, Math.min(1, Number(val)))); } catch {}
        }
    }

    global.KyreoEmulatorBridge = {
        launchGame,
        exitGameplay,
        syncLiveSramToDb,
        saveQuickStateToDb,
        loadQuickStateFromDb,
        exportLiveSramFile,
        setLiveVolume
    };
})(window);
