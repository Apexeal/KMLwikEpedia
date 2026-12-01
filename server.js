import express from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = "0.0.0.0";

const CORES_DIR = path.resolve(__dirname, "data", "cores");
const LOCALIZATION_DIR = path.resolve(__dirname, "data", "localization");
const CDN_BASES = [
    "https://cdn.emulatorjs.org/4.3.0-pre/data/cores",
    "https://cdn.emulatorjs.org/stable/data/cores"
];
const MAX_CORE_CACHE_ENTRIES = 24;
const coreCache = new Map();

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

app.use("/data/localization", (req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") return next();
    const relPath = req.path.replace(/^\/+/, "");
    if (!relPath || relPath.includes("..") || relPath.includes("\\")) {
        return res.status(400).send("Bad Request");
    }
    const exactPath = path.resolve(LOCALIZATION_DIR, relPath);
    if (exactPath.startsWith(LOCALIZATION_DIR + path.sep) && fs.existsSync(exactPath)) {
        return next();
    }
    const baseMatch = relPath.match(/^([a-z]{2,3})[-_][A-Za-z0-9]+\.json$/);
    if (baseMatch) {
        const fallbackPath = path.resolve(LOCALIZATION_DIR, `${baseMatch[1]}.json`);
        if (fallbackPath.startsWith(LOCALIZATION_DIR + path.sep) && fs.existsSync(fallbackPath)) {
            return res.sendFile(fallbackPath);
        }
    }
    return next();
});

app.use("/data/cores", async (req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") return next();

    const relPath = req.path.replace(/^\/+/, "");
    if (!relPath || relPath.includes("..") || relPath.includes("\\")) {
        return res.status(400).send("Bad Request");
    }

    const localPath = path.resolve(CORES_DIR, relPath);
    if (localPath.startsWith(CORES_DIR + path.sep)) {
        try {
            if (fs.statSync(localPath).isFile()) {
                return next();
            }
        } catch {
            // File not present locally; fall back to CDN proxy below
        }
    }

    const isReport = relPath.startsWith("reports/");
    const cached = coreCache.get(relPath);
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

    for (const base of CDN_BASES) {
        const targetUrl = `${base}/${relPath}`;
        try {
            const upstream = await fetch(targetUrl);
            if (!upstream.ok) continue;

            const arrayBuffer = await upstream.arrayBuffer();
            const buffer = Buffer.from(arrayBuffer);
            const defaultType = relPath.endsWith(".json") ? "application/json; charset=utf-8" : "application/octet-stream";
            const contentType = upstream.headers.get("content-type") || defaultType;
            const lastModified = upstream.headers.get("last-modified") || "";

            if (coreCache.size >= MAX_CORE_CACHE_ENTRIES) {
                const oldestKey = coreCache.keys().next().value;
                if (oldestKey) coreCache.delete(oldestKey);
            }
            coreCache.set(relPath, {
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
            // Try next CDN base
        }
    }

    return res.status(404).send("Core file not found");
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
