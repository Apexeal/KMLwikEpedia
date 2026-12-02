// IndexedDB persistence, quota metrics, save management, and full backup export/import for Kyreo.
(function (global) {
    "use strict";

    const DB_NAME = "KyreoDB";
    const DB_VERSION = 1;
    const STORES = ["games", "roms", "artworks", "collections", "saves", "states", "settings"];

    const DEFAULT_SETTINGS = {
        general: {
            confirmOnDelete: true,
            defaultSort: "title-asc",
            browserMode: "auto"
        },
        controls: {
            virtualGamepad: "auto",
            leftHandedMode: false,
            keyboard: {
                0: "z",       // B
                2: "v",       // SELECT
                3: "enter",   // START
                4: "up arrow",
                5: "down arrow",
                6: "left arrow",
                7: "right arrow",
                8: "x",       // A
                10: "q",      // L
                11: "e"       // R
            }
        },
        display: {
            shader: "disabled",
            vsync: "enabled",
            backgroundColor: "#06070b"
        },
        audio: {
            volume: 0.7
        },
        emulation: {
            forceLegacyGba: true,
            threadsGb: false,
            cacheLimitMb: 1024,
            ffRatio: "3.0",
            debugMode: false
        },
        saves: {
            saveStateSlot: "1",
            saveStateLocation: "browser",
            autoSyncIntervalSec: 30
        },
        metadata: {
            autoIdentify: true,
            fetchOnlineCoverArt: true,
            fetchOnlineSummary: true
        },
        privacy: {
            allowOnlineMetadata: true
        }
    };

    let dbPromise = null;

    function cloneDefaults() {
        return JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
    }

    function mergeSettings(saved) {
        const base = cloneDefaults();
        if (!saved || typeof saved !== "object") return base;
        for (const section of Object.keys(base)) {
            if (saved[section] && typeof saved[section] === "object") {
                if (section === "controls" && saved.controls.keyboard) {
                    base.controls = Object.assign({}, base.controls, saved.controls, {
                        keyboard: Object.assign({}, base.controls.keyboard, saved.controls.keyboard)
                    });
                } else {
                    base[section] = Object.assign({}, base[section], saved[section]);
                }
            }
        }
        return base;
    }

    function openDb() {
        if (dbPromise) return dbPromise;
        dbPromise = new Promise((resolve, reject) => {
            const req = indexedDB.open(DB_NAME, DB_VERSION);
            req.onupgradeneeded = () => {
                const db = req.result;
                STORES.forEach((name) => {
                    if (!db.objectStoreNames.contains(name)) {
                        db.createObjectStore(name, { keyPath: "id" });
                    }
                });
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error || new Error("Failed to open KyreoDB"));
        });
        return dbPromise;
    }

    async function txGet(storeName, key) {
        const db = await openDb();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(storeName, "readonly");
            const req = tx.objectStore(storeName).get(key);
            req.onsuccess = () => resolve(req.result || null);
            req.onerror = () => reject(req.error);
        });
    }

    async function txGetAll(storeName) {
        const db = await openDb();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(storeName, "readonly");
            const req = tx.objectStore(storeName).getAll();
            req.onsuccess = () => resolve(req.result || []);
            req.onerror = () => reject(req.error);
        });
    }

    async function txPut(storeName, value) {
        const db = await openDb();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(storeName, "readwrite");
            tx.objectStore(storeName).put(value);
            tx.oncomplete = () => resolve(value);
            tx.onerror = () => reject(tx.error);
        });
    }

    async function txDelete(storeName, key) {
        const db = await openDb();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(storeName, "readwrite");
            tx.objectStore(storeName).delete(key);
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
        });
    }

    async function getSettings() {
        const rec = await txGet("settings", "global");
        return mergeSettings(rec ? rec.value : null);
    }

    async function saveSettings(nextSettings) {
        const merged = mergeSettings(nextSettings);
        await txPut("settings", { id: "global", value: merged });
        return merged;
    }

    async function getMetaFlag(id) {
        const rec = await txGet("settings", id);
        return rec ? rec.value : null;
    }

    async function setMetaFlag(id, value) {
        await txPut("settings", { id, value });
    }

    async function getAllGames() {
        return txGetAll("games");
    }

    async function getGame(id) {
        return txGet("games", id);
    }

    async function saveGameRecord(game) {
        return txPut("games", game);
    }

    async function saveRomBytes(id, arrayBuffer) {
        return txPut("roms", { id, bytes: arrayBuffer });
    }

    async function getRomBytes(id) {
        const rec = await txGet("roms", id);
        return rec ? rec.bytes : null;
    }

    async function saveArtwork(id, dataUrl) {
        if (!dataUrl) return txDelete("artworks", id);
        return txPut("artworks", { id, dataUrl });
    }

    async function getArtwork(id) {
        const rec = await txGet("artworks", id);
        return rec ? rec.dataUrl : "";
    }

    async function getAllArtworksMap() {
        const list = await txGetAll("artworks");
        const map = {};
        list.forEach((item) => {
            if (item && item.id && item.dataUrl) {
                map[item.id] = item.dataUrl;
            }
        });
        return map;
    }

    async function getAllCollections() {
        return txGetAll("collections");
    }

    async function saveCollection(collection) {
        return txPut("collections", collection);
    }

    async function deleteCollection(id) {
        await txDelete("collections", id);
        await txDelete("artworks", "col_" + id);
        const games = await getAllGames();
        for (const game of games) {
            if (Array.isArray(game.collectionIds) && game.collectionIds.includes(id)) {
                game.collectionIds = game.collectionIds.filter((cid) => cid !== id);
                await saveGameRecord(game);
            }
        }
    }

    async function getSaveData(gameId) {
        return txGet("saves", gameId);
    }

    async function putSaveData(gameId, arrayBuffer) {
        return txPut("saves", { id: gameId, bytes: arrayBuffer, updatedAt: Date.now() });
    }

    async function deleteSaveData(gameId) {
        return txDelete("saves", gameId);
    }

    async function getGameStates(gameId) {
        const all = await txGetAll("states");
        return all.filter((s) => s.gameId === gameId).sort((a, b) => Number(a.slot) - Number(b.slot));
    }

    async function putStateData(gameId, slot, arrayBuffer, screenshotDataUrl) {
        const id = `${gameId}_slot_${slot}`;
        return txPut("states", {
            id,
            gameId,
            slot: String(slot),
            bytes: arrayBuffer,
            screenshotDataUrl: screenshotDataUrl || "",
            updatedAt: Date.now()
        });
    }

    async function deleteStateData(id) {
        return txDelete("states", id);
    }

    async function deleteGameCompletely(gameId) {
        await txDelete("games", gameId);
        await txDelete("roms", gameId);
        await txDelete("artworks", gameId);
        await txDelete("saves", gameId);
        const states = await getGameStates(gameId);
        for (const st of states) {
            await txDelete("states", st.id);
        }
    }

    async function getStorageBreakdown() {
        const [roms, artworks, saves, states] = await Promise.all([
            txGetAll("roms"),
            txGetAll("artworks"),
            txGetAll("saves"),
            txGetAll("states")
        ]);

        let romBytes = 0;
        roms.forEach((r) => { if (r && r.bytes) romBytes += r.bytes.byteLength || 0; });

        let artworkBytes = 0;
        artworks.forEach((a) => { if (a && a.dataUrl) artworkBytes += a.dataUrl.length; });

        let saveBytes = 0;
        saves.forEach((s) => { if (s && s.bytes) saveBytes += s.bytes.byteLength || 0; });

        let stateBytes = 0;
        states.forEach((s) => { if (s && s.bytes) stateBytes += s.bytes.byteLength || 0; });

        const kyreoUsedBytes = romBytes + artworkBytes + saveBytes + stateBytes;
        let browserQuotaBytes = 1024 * 1024 * 1024; // 1 GB reference fallback
        let browserUsedBytes = kyreoUsedBytes;

        if (navigator.storage && typeof navigator.storage.estimate === "function") {
            try {
                const est = await navigator.storage.estimate();
                if (typeof est.quota === "number" && est.quota > 0) {
                    browserQuotaBytes = est.quota;
                }
                if (typeof est.usage === "number" && est.usage >= 0) {
                    browserUsedBytes = Math.max(kyreoUsedBytes, est.usage);
                }
            } catch {
                // Keep computed Kyreo totals
            }
        }

        const displayQuotaBytes = Math.min(browserQuotaBytes, 4 * 1024 * 1024 * 1024);
        const ratio = browserQuotaBytes > 0 ? browserUsedBytes / browserQuotaBytes : 0;

        return {
            romBytes,
            artworkBytes,
            saveBytes,
            stateBytes,
            kyreoUsedBytes,
            browserUsedBytes,
            browserQuotaBytes,
            displayQuotaBytes: Math.max(displayQuotaBytes, 1024 * 1024 * 1024),
            isNearLimit: ratio >= 0.8 || kyreoUsedBytes >= 850 * 1024 * 1024
        };
    }

    function arrayBufferToBase64(buf) {
        const bytes = new Uint8Array(buf);
        const chunkSize = 0x8000;
        const parts = [];
        for (let i = 0; i < bytes.length; i += chunkSize) {
            parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize)));
        }
        return btoa(parts.join(""));
    }

    function base64ToArrayBuffer(b64) {
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) {
            bytes[i] = bin.charCodeAt(i);
        }
        return bytes.buffer;
    }

    async function exportFullBackup() {
        const [games, roms, artworks, collections, saves, states, settings] = await Promise.all([
            txGetAll("games"),
            txGetAll("roms"),
            txGetAll("artworks"),
            txGetAll("collections"),
            txGetAll("saves"),
            txGetAll("states"),
            getSettings()
        ]);

        return {
            format: "kyreo-backup",
            version: 1,
            exportedAt: new Date().toISOString(),
            settings,
            collections,
            games,
            artworks,
            roms: roms.map((r) => ({ id: r.id, base64: arrayBufferToBase64(r.bytes) })),
            saves: saves.map((s) => ({ id: s.id, updatedAt: s.updatedAt, base64: arrayBufferToBase64(s.bytes) })),
            states: states.map((s) => ({
                id: s.id,
                gameId: s.gameId,
                slot: s.slot,
                updatedAt: s.updatedAt,
                screenshotDataUrl: s.screenshotDataUrl || "",
                base64: arrayBufferToBase64(s.bytes)
            }))
        };
    }

    async function importFullBackup(backupObj, replaceExisting) {
        if (!backupObj || backupObj.format !== "kyreo-backup" || backupObj.version !== 1) {
            throw new Error("Invalid backup format. Expected a Kyreo v1 backup file.");
        }
        if (!Array.isArray(backupObj.games) || !Array.isArray(backupObj.roms)) {
            throw new Error("Backup file is missing game or ROM records.");
        }

        if (replaceExisting) {
            await clearKyreoStoresOnly();
        }

        if (backupObj.settings) {
            await saveSettings(backupObj.settings);
        }

        for (const col of backupObj.collections || []) {
            if (col && col.id && col.name) {
                await txPut("collections", col);
            }
        }
        for (const art of backupObj.artworks || []) {
            if (art && art.id && art.dataUrl) {
                await txPut("artworks", art);
            }
        }
        for (const game of backupObj.games) {
            if (game && game.id && game.title) {
                await txPut("games", game);
            }
        }
        for (const rom of backupObj.roms) {
            if (rom && rom.id && typeof rom.base64 === "string") {
                await txPut("roms", { id: rom.id, bytes: base64ToArrayBuffer(rom.base64) });
            }
        }
        for (const sav of backupObj.saves || []) {
            if (sav && sav.id && typeof sav.base64 === "string") {
                await txPut("saves", {
                    id: sav.id,
                    updatedAt: sav.updatedAt || Date.now(),
                    bytes: base64ToArrayBuffer(sav.base64)
                });
            }
        }
        for (const st of backupObj.states || []) {
            if (st && st.id && st.gameId && typeof st.base64 === "string") {
                await txPut("states", {
                    id: st.id,
                    gameId: st.gameId,
                    slot: String(st.slot || "1"),
                    updatedAt: st.updatedAt || Date.now(),
                    screenshotDataUrl: st.screenshotDataUrl || "",
                    bytes: base64ToArrayBuffer(st.base64)
                });
            }
        }

        return {
            gamesCount: backupObj.games.length,
            collectionsCount: (backupObj.collections || []).length
        };
    }

    async function clearKyreoStoresOnly() {
        const db = await openDb();
        for (const storeName of STORES) {
            await new Promise((resolve, reject) => {
                const tx = db.transaction(storeName, "readwrite");
                tx.objectStore(storeName).clear();
                tx.oncomplete = () => resolve();
                tx.onerror = () => reject(tx.error);
            });
        }
    }

    async function clearAllLocalData() {
        await clearKyreoStoresOnly();
        const ejsDbs = ["EmulatorJS-roms", "EmulatorJS-bios", "EmulatorJS-core", "EmulatorJS-states"];
        await Promise.all(ejsDbs.map((name) => new Promise((resolve) => {
            try {
                const req = indexedDB.deleteDatabase(name);
                req.onsuccess = () => resolve();
                req.onerror = () => resolve();
                req.onblocked = () => resolve();
            } catch {
                resolve();
            }
        })));
        try {
            Object.keys(localStorage).forEach((k) => {
                if (k.startsWith("kyreo_") || k.includes("-gba-") || k.includes("-gb-")) {
                    localStorage.removeItem(k);
                }
            });
        } catch {
            // Ignore localStorage restrictions
        }
    }

    global.KyreoDB = {
        DEFAULT_SETTINGS,
        mergeSettings,
        getSettings,
        saveSettings,
        getMetaFlag,
        setMetaFlag,
        getAllGames,
        getGame,
        saveGameRecord,
        saveRomBytes,
        getRomBytes,
        saveArtwork,
        getArtwork,
        getAllArtworksMap,
        getAllCollections,
        saveCollection,
        deleteCollection,
        getSaveData,
        putSaveData,
        deleteSaveData,
        getGameStates,
        putStateData,
        deleteStateData,
        deleteGameCompletely,
        getStorageBreakdown,
        exportFullBackup,
        importFullBackup,
        clearAllLocalData
    };
})(window);
