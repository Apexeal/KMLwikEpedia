// Modified version of EmulatorJS (https://github.com/EmulatorJS/EmulatorJS, GPLv3) — Modified by Apexeal Studios (2026-12-01)
import express from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = "0.0.0.0";

const DATA_DIR = path.resolve(__dirname, "data");
const DOCS_DIR = path.resolve(__dirname, "docs");
const LOCALIZATION_DIR = path.resolve(DATA_DIR, "localization");
const CDN_DATA_BASES = [
    "https://cdn.jsdelivr.net/npm/@emulatorjs/emulatorjs@4.2.3/data",
    "https://cdn.emulatorjs.org/stable/data",
    "https://cdn.emulatorjs.org/4.3.0-pre/data"
];
const CDN_DOCS_BASE = "https://cdn.jsdelivr.net/gh/EmulatorJS/EmulatorJS@latest/docs";
const MAX_DATA_CACHE_ENTRIES = 64;
const dataCache = new Map();

const getDefaultContentType = (relPath) => {
    if (relPath.endsWith(".js")) return "text/javascript; charset=utf-8";
    if (relPath.endsWith(".css")) return "text/css; charset=utf-8";
    if (relPath.endsWith(".json")) return "application/json; charset=utf-8";
    if (relPath.endsWith(".wasm")) return "application/wasm";
    if (relPath.endsWith(".png")) return "image/png";
    if (relPath.endsWith(".svg")) return "image/svg+xml";
    if (relPath.endsWith(".ico")) return "image/x-icon";
    return "application/octet-stream";
};

const getCoreNpmUrl = (relPath) => {
    const reportMatch = relPath.match(/^cores\/reports\/([a-z0-9_]+)\.json$/i);
    if (reportMatch) {
        const core = reportMatch[1];
        return `https://cdn.jsdelivr.net/npm/@emulatorjs/core-${core}@4.2.3/reports/${core}.json`;
    }
    const dataMatch = relPath.match(/^cores\/([a-z0-9_]+?)(?:-(?:thread|legacy))*?-wasm\.data$/i);
    if (dataMatch) {
        const core = dataMatch[1];
        const fileName = relPath.slice("cores/".length);
        return `https://cdn.jsdelivr.net/npm/@emulatorjs/core-${core}@4.2.3/${fileName}`;
    }
    return null;
};

const BLOCKED_PREFIXES = [
    "/node_modules",
    "/.git",
    "/.github",
    "/.vscode",
    "/minify",
    "/server.js",
    "/package.json",
    "/package-lock.json",
    "/build.js",
    "/update.js",
    "/serve.py",
    "/eslint.config.js",
    "/jsconfig.json",
    "/metadata.json"
];

const noCacheHtmlHeaders = (res) => {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Expires", "0");
};

app.use((req, res, next) => {
    const reqPath = req.path.toLowerCase();
    if (BLOCKED_PREFIXES.some((prefix) => reqPath === prefix || reqPath.startsWith(prefix + "/"))) {
        return res.status(404).send("Not Found");
    }
    res.setHeader("Cache-Control", "max-age=0, must-revalidate");
    next();
});

app.get("/api/check-rom", (req, res) => {
    const romPath = typeof req.query.path === "string" ? req.query.path.trim() : "";
    if (!romPath || /^(https?:|blob:|data:)/i.test(romPath)) {
        return res.json({ exists: true });
    }
    const cleanRel = romPath.replace(/^\/+/, "");
    if (!cleanRel || cleanRel.includes("..") || cleanRel.includes("\\")) {
        return res.json({ exists: false });
    }
    const resolved = path.resolve(__dirname, cleanRel);
    if (!resolved.startsWith(__dirname + path.sep)) {
        return res.json({ exists: false });
    }
    try {
        const stat = fs.statSync(resolved);
        return res.json({ exists: stat.isFile() });
    } catch {
        return res.json({ exists: false });
    }
});

const serveFromUpstreamList = async (req, res, cacheKey, relPath, urls, isReport = false) => {
    const cached = dataCache.get(cacheKey);
    if (cached && (!isReport || Date.now() - cached.cachedAt < 3600000)) {
        res.setHeader("Content-Type", cached.contentType);
        if (cached.lastModified) {
            res.setHeader("Last-Modified", cached.lastModified);
        }
        if (req.method === "HEAD") {
            res.setHeader("Content-Length", String(cached.buffer.length));
            return res.status(200).end();
        }
        return res.status(200).send(cached.buffer);
    }

    for (const targetUrl of urls) {
        try {
            const upstream = await fetch(targetUrl);
            if (!upstream.ok) continue;

            const arrayBuffer = await upstream.arrayBuffer();
            const buffer = Buffer.from(arrayBuffer);
            const contentType = upstream.headers.get("content-type") || getDefaultContentType(relPath);
            const lastModified = upstream.headers.get("last-modified") || "";

            if (dataCache.size >= MAX_DATA_CACHE_ENTRIES) {
                const oldestKey = dataCache.keys().next().value;
                if (oldestKey) dataCache.delete(oldestKey);
            }
            dataCache.set(cacheKey, {
                buffer,
                contentType,
                lastModified,
                cachedAt: Date.now()
            });

            res.setHeader("Content-Type", contentType);
            if (lastModified) {
                res.setHeader("Last-Modified", lastModified);
            }
            if (req.method === "HEAD") {
                res.setHeader("Content-Length", String(buffer.length));
                return res.status(200).end();
            }
            return res.status(200).send(buffer);
        } catch {
            // Try next upstream URL
        }
    }

    return null;
};

app.use("/docs", async (req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") return next();
    const relPath = req.path.replace(/^\/+/, "");
    if (!relPath || relPath.includes("..") || relPath.includes("\\")) {
        return res.status(400).send("Bad Request");
    }
    const localPath = path.resolve(DOCS_DIR, relPath);
    if (localPath.startsWith(DOCS_DIR + path.sep)) {
        try {
            if (fs.statSync(localPath).isFile()) {
                return next();
            }
        } catch {
            // Fall back to CDN
        }
    }
    const sent = await serveFromUpstreamList(req, res, `docs/${relPath}`, relPath, [`${CDN_DOCS_BASE}/${relPath}`]);
    if (sent) return sent;
    return res.status(404).send("Not Found");
});

app.use(["/data", "/wiki-cache"], async (req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") return next();

    const relPath = req.path.replace(/^\/+/, "");
    if (!relPath || relPath.includes("..") || relPath.includes("\\")) {
        return res.status(400).send("Bad Request");
    }

    const localPath = path.resolve(DATA_DIR, relPath);
    if (localPath.startsWith(DATA_DIR + path.sep)) {
        try {
            if (fs.statSync(localPath).isFile()) {
                return res.sendFile(localPath);
            }
        } catch {
            // File not present locally; check regional localization fallback or CDN
        }
    }

    if (relPath.startsWith("localization/")) {
        const locRel = relPath.slice("localization/".length);
        const baseMatch = locRel.match(/^([a-z]{2,3})[-_][A-Za-z0-9]+\.json$/);
        if (baseMatch) {
            const fallbackPath = path.resolve(LOCALIZATION_DIR, `${baseMatch[1]}.json`);
            if (fallbackPath.startsWith(LOCALIZATION_DIR + path.sep) && fs.existsSync(fallbackPath)) {
                return res.sendFile(fallbackPath);
            }
        }
    }

    const upstreamUrls = [];
    const coreNpmUrl = getCoreNpmUrl(relPath);
    if (coreNpmUrl) {
        upstreamUrls.push(coreNpmUrl);
    }
    for (const base of CDN_DATA_BASES) {
        upstreamUrls.push(`${base}/${relPath}`);
    }

    const isReport = relPath.startsWith("cores/reports/");
    const sent = await serveFromUpstreamList(req, res, `data/${relPath}`, relPath, upstreamUrls, isReport);
    if (sent) return sent;

    return res.status(404).send("Data file not found");
});

app.get(["/", "/index.html"], (_req, res) => {
    noCacheHtmlHeaders(res);
    res.sendFile(path.join(__dirname, "index.html"));
});

app.use(express.static(__dirname, {
    index: "index.html",
    setHeaders: (res, filePath) => {
        if (filePath.endsWith(".html")) {
            noCacheHtmlHeaders(res);
        }
    }
}));

app.listen(PORT, HOST, () => {
    console.log(`Server listening on http://${HOST}:${PORT}`);
});
