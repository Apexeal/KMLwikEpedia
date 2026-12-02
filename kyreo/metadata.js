// Privacy-preserving ROM title/system metadata lookup and offline procedural box-art generation.
// ROM binary data is never transmitted externally; only cleaned display titles are queried.
(function (global) {
    "use strict";

    const LIBRETRO_SYSTEM_DIRS = {
        gb: "Nintendo - Game Boy",
        gbc: "Nintendo - Game Boy Color",
        gba: "Nintendo - Game Boy Advance"
    };

    const SYSTEM_LABELS = {
        gb: "Game Boy",
        gbc: "Game Boy Color",
        gba: "Game Boy Advance"
    };

    function escapeXml(str) {
        return String(str || "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&apos;");
    }

    function generateFallbackArtwork(title, system, gameCode) {
        const sysLabel = SYSTEM_LABELS[system] || "Game Boy";
        const palette = system === "gba"
            ? { top: "#1e1b4b", accent: "#9333ea", glow: "#c084fc" }
            : system === "gbc"
                ? { top: "#2e1065", accent: "#a855f7", glow: "#e879f9" }
                : { top: "#181826", accent: "#7c3aed", glow: "#a78bfa" };

        const safeTitle = String(title || "Untitled").trim();
        const words = safeTitle.split(/\s+/);
        const lines = [];
        let current = "";
        for (const w of words) {
            if ((current + " " + w).trim().length > 18 && current) {
                lines.push(current);
                current = w;
                if (lines.length >= 3) break;
            } else {
                current = (current + " " + w).trim();
            }
        }
        if (current && lines.length < 3) lines.push(current);

        const titleYStart = lines.length === 1 ? 156 : lines.length === 2 ? 142 : 128;
        const tspanSvg = lines.map((line, idx) =>
            `<text x="200" y="${titleYStart + idx * 28}" text-anchor="middle" fill="#f5f5fa" font-family="Outfit,sans-serif" font-size="22" font-weight="700">${escapeXml(line)}</text>`
        ).join("");

        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" viewBox="0 0 400 300">
            <defs>
                <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stop-color="${palette.top}"/>
                    <stop offset="100%" stop-color="#07080d"/>
                </linearGradient>
                <linearGradient id="bar" x1="0" y1="0" x2="1" y2="0">
                    <stop offset="0%" stop-color="${palette.accent}"/>
                    <stop offset="100%" stop-color="${palette.glow}"/>
                </linearGradient>
            </defs>
            <rect width="400" height="300" fill="url(#bg)"/>
            <rect x="14" y="14" width="372" height="272" fill="none" stroke="${palette.accent}" stroke-opacity="0.45" stroke-width="1.5"/>
            <path d="M14 58 L386 58" stroke="#ffffff" stroke-opacity="0.1"/>
            <rect x="14" y="14" width="372" height="6" fill="url(#bar)"/>
            <text x="28" y="42" fill="${palette.glow}" font-family="monospace" font-size="13" font-weight="700" letter-spacing="1.5">${escapeXml(sysLabel.toUpperCase())}</text>
            <text x="372" y="42" text-anchor="end" fill="#9ca3af" font-family="monospace" font-size="12">${escapeXml(gameCode || "ROM")}</text>
            ${tspanSvg}
            <text x="200" y="266" text-anchor="middle" fill="#6e7588" font-family="monospace" font-size="11" letter-spacing="2">KYREO LOCAL ARCHIVE</text>
        </svg>`;

        return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
    }

    function buildNoIntroCandidates(title) {
        const raw = String(title || "").trim();
        if (!raw) return [];
        const normalized = raw
            .replace(/:/g, " -")
            .replace(/\s+/g, " ")
            .replace(/^Pokemon\b/i, "Pokemon")
            .trim();

        const candidates = new Set();
        const regionSuffixes = ["(USA)", "(USA, Europe)", "(World)", "(Europe)", "(Japan)"];
        const bases = [normalized];
        if (!normalized.includes(" - ") && normalized.split(" ").length >= 2) {
            const firstSpace = normalized.indexOf(" ");
            bases.push(normalized.slice(0, firstSpace) + " - " + normalized.slice(firstSpace + 1));
        }

        bases.forEach((b) => {
            regionSuffixes.forEach((reg) => {
                candidates.add(`${b} ${reg}`);
            });
            candidates.add(b);
        });
        return Array.from(candidates);
    }

    async function fetchWithTimeout(url, options, timeoutMs) {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), timeoutMs);
        try {
            return await fetch(url, Object.assign({}, options || {}, { signal: ctrl.signal }));
        } finally {
            clearTimeout(timer);
        }
    }

    async function fetchImageAsDataUrl(url) {
        const res = await fetchWithTimeout(url, { mode: "cors" }, 3500);
        if (!res.ok) return "";
        const blob = await res.blob();
        if (!blob || !blob.type.startsWith("image/")) return "";

        return await new Promise((resolve) => {
            const img = new Image();
            const objUrl = URL.createObjectURL(blob);
            img.onload = () => {
                URL.revokeObjectURL(objUrl);
                try {
                    const maxW = 420;
                    const scale = img.width > maxW ? maxW / img.width : 1;
                    const canvas = document.createElement("canvas");
                    canvas.width = Math.max(1, Math.round(img.width * scale));
                    canvas.height = Math.max(1, Math.round(img.height * scale));
                    const ctx = canvas.getContext("2d");
                    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                    resolve(canvas.toDataURL("image/webp", 0.86));
                } catch {
                    resolve("");
                }
            };
            img.onerror = () => {
                URL.revokeObjectURL(objUrl);
                resolve("");
            };
            img.src = objUrl;
        });
    }

    async function lookupLibretroCoverArt(title, system) {
        const dir = LIBRETRO_SYSTEM_DIRS[system] || LIBRETRO_SYSTEM_DIRS.gba;
        const candidates = buildNoIntroCandidates(title);
        for (const name of candidates.slice(0, 6)) {
            const safeFile = name.replace(/[&*/:`<>?\\|]/g, "_");
            const url = `https://thumbnails.libretro.com/${encodeURIComponent(dir)}/Named_Boxarts/${encodeURIComponent(safeFile)}.png`;
            try {
                const dataUrl = await fetchImageAsDataUrl(url);
                if (dataUrl) return dataUrl;
            } catch {
                // Try next region candidate
            }
        }
        return "";
    }

    async function lookupWikipediaSummary(title, system) {
        const sysName = SYSTEM_LABELS[system] || "Game Boy";
        const searchQuery = `${title} ${sysName} video game`;
        const searchUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(searchQuery)}&srlimit=3&format=json&origin=*`;
        try {
            const res = await fetchWithTimeout(searchUrl, { mode: "cors" }, 3500);
            if (!res.ok) return null;
            const data = await res.json();
            const hits = data && data.query && Array.isArray(data.query.search) ? data.query.search : [];
            if (hits.length === 0) return null;

            const top = hits[0];
            const summaryUrl = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(top.title)}`;
            const sumRes = await fetchWithTimeout(summaryUrl, { mode: "cors" }, 3500);
            if (!sumRes.ok) return null;
            const sum = await sumRes.json();
            const extract = typeof sum.extract === "string" ? sum.extract.trim() : "";
            if (!extract) return null;

            const yearMatch = extract.match(/\b(1989|199\d|200\d|201\d)\b/);
            return {
                matchedTitle: sum.title || title,
                description: extract.length > 360 ? extract.slice(0, 357).trim() + "..." : extract,
                releaseYear: yearMatch ? yearMatch[1] : ""
            };
        } catch {
            return null;
        }
    }

    async function identifyGameMetadata(options) {
        const title = String(options.title || "").trim();
        const system = options.system || "gba";
        const gameCode = options.gameCode || "";
        const allowOnline = options.allowOnline !== false;
        const fetchArt = options.fetchCoverArt !== false;
        const fetchSummary = options.fetchSummary !== false;

        let artworkDataUrl = "";
        let description = "";
        let releaseYear = "";
        let sourceStatus = "Local header identification";

        if (allowOnline && typeof navigator !== "undefined" && navigator.onLine !== false) {
            const tasks = [];
            if (fetchArt) {
                tasks.push(lookupLibretroCoverArt(title, system).then((url) => { artworkDataUrl = url; }));
            }
            if (fetchSummary) {
                tasks.push(lookupWikipediaSummary(title, system).then((info) => {
                    if (info) {
                        description = info.description || "";
                        releaseYear = info.releaseYear || "";
                    }
                }));
            }
            await Promise.allSettled(tasks);
            if (artworkDataUrl || description) {
                sourceStatus = "Title matched online + saved locally";
            }
        }

        if (!artworkDataUrl) {
            artworkDataUrl = generateFallbackArtwork(title, system, gameCode);
        }
        if (!description) {
            const sysLabel = SYSTEM_LABELS[system] || "Game Boy";
            description = `${title} for ${sysLabel}. Imported and stored locally in Kyreo.`;
        }

        return {
            title,
            description,
            releaseYear,
            artworkDataUrl,
            isCustomArtwork: !artworkDataUrl.startsWith("data:image/svg+xml"),
            sourceStatus
        };
    }

    global.KyreoMetadata = {
        SYSTEM_LABELS,
        generateFallbackArtwork,
        identifyGameMetadata
    };
})(window);
