// Renders and manages the Wikepedia "How the Game Boy works" cloak landing page and subtle trigger words.
(function (global) {
    "use strict";

    const MEMORY_REGIONS = [
        {
            id: "bios",
            label: "0x00000000 BIOS / Boot ROM",
            gbaRange: "0x00000000 - 0x00003FFF (16 KB)",
            gbRange: "0x0000 - 0x00FF (256 B DMG) / 0x0900 (CGB)",
            summary: "Contains the hardware startup sequence, Nintendo logo checksum validation, and foundational SWI software interrupts such as decompression and math routines."
        },
        {
            id: "wram",
            label: "Work RAM (WRAM / IWRAM)",
            gbaRange: "0x02000000 (256 KB EWRAM) & 0x03000000 (32 KB IWRAM)",
            gbRange: "0xC000 - 0xDFFF (8 KB DMG / 32 KB banked CGB)",
            summary: "Fast on-chip Internal Work RAM (32-bit bus, zero wait states on GBA) holds timing-critical code, stacks, and active game entities."
        },
        {
            id: "io",
            label: "0x04000000 Hardware I/O",
            gbaRange: "0x04000000 - 0x040003FE",
            gbRange: "0xFF00 - 0xFF7F (Memory-Mapped Registers)",
            summary: "Memory-mapped registers controlling LCD mode flags, background scroll offsets, DMA transfers, sound channels, timers, and joypad button state."
        },
        {
            id: "vram",
            label: "Video RAM & OAM",
            gbaRange: "0x05000000 Palette / 0x06000000 VRAM (96 KB) / 0x07000000 OAM",
            gbRange: "0x8000 - 0x9FFF VRAM / 0xFE00 - 0xFE9F OAM",
            summary: "Stores 4bpp/8bpp tilesets, tile maps, color palettes, and Object Attribute Memory (OAM) entries describing movable hardware sprites."
        },
        {
            id: "rom",
            label: "Cartridge ROM & SRAM",
            gbaRange: "0x08000000 - 0x0DFFFFFF (Wait States 0-2) / 0x0E000000 SRAM",
            gbRange: "0x0000 - 0x7FFF Banked ROM (MBC) / 0xA000 - 0xBFFF SRAM",
            summary: "Direct cartridge bus mapping program instructions, compressed level assets, and non-volatile battery-backed or flash save storage."
        }
    ];

    const PPU_MODES = [
        {
            id: "gb_dmg",
            label: "Game Boy Tile & Window PPU",
            resolution: "160 x 144 pixels (4 shades / 32,768 CGB colors)",
            details: "Fetches 8x8 pixel tiles for a scrolling Background layer, an optional non-scrolling Window overlay, and up to 40 hardware sprites (max 10 per scanline) synchronized via LY scanline interrupts."
        },
        {
            id: "mode0",
            label: "GBA Modes 0-2 (Tiled)",
            resolution: "240 x 160 pixels · Up to 4 BG layers + 128 sprites",
            details: "Mode 0 provides four standard scrolling tiled layers; Mode 1 mixes two regular layers with one affine scaling/rotation layer; Mode 2 provides two full affine layers."
        },
        {
            id: "mode35",
            label: "GBA Modes 3-5 (Bitmap)",
            resolution: "240x160 15-bit / 8-bit indexed / 160x128 double-buffered",
            details: "Direct frame-buffer modes allowing CPU or DMA loops to plot individual 15-bit RGB pixels, full-motion video cutscenes, or 3D software-rendered polygons."
        }
    ];

    const KYREO_ROUTES = new Set(["home", "library", "import", "collections", "favorites", "recent", "settings", "about"]);
    const EXIT_RETURN_KEY = "kyreo_exit_return_route";

    function isKyreoHash() {
        const h = (global.location.hash || "").replace(/^#/, "");
        return KYREO_ROUTES.has(h) || h.startsWith("details:") || h.startsWith("collection:");
    }

    function clearKyreoHashFromUrl() {
        if (!isKyreoHash()) return;
        if (global.history && typeof global.history.replaceState === "function") {
            global.history.replaceState(null, "", global.location.pathname + global.location.search);
        } else {
            global.location.hash = "";
        }
    }

    function enterKyreo(targetRoute) {
        document.body.classList.remove("mode-cloak");
        document.body.classList.add("mode-kyreo");
        document.title = "KYREO — Apexeal Studios | Play • Explore • Relive";
        clearKyreoHashFromUrl();
        if (global.KyreoApp && typeof global.KyreoApp.onEnterFromCloak === "function") {
            global.KyreoApp.onEnterFromCloak(targetRoute || "home");
        }
    }

    function returnToCloak() {
        document.body.classList.remove("mode-kyreo");
        document.body.classList.add("mode-cloak");
        document.title = "How the Game Boy works — Wikepedia";
        clearKyreoHashFromUrl();
        if (typeof global.scrollTo === "function") {
            global.scrollTo(0, 0);
        }
    }

    function bindCloakWords() {
        const container = document.getElementById("wikiArticleContent");
        if (!container || container.dataset.cloakBound === "1") return;
        container.dataset.cloakBound = "1";

        const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, null);
        const textNodes = [];
        let node;
        while ((node = walker.nextNode())) {
            if (/\b(emulators?|Emulators?)\b/.test(node.nodeValue)) {
                textNodes.push(node);
            }
        }

        textNodes.forEach((tn) => {
            const frag = document.createDocumentFragment();
            const parts = tn.nodeValue.split(/(\b(?:emulators?|Emulators?)\b)/g);
            parts.forEach((part) => {
                if (/^(emulators?|Emulators?)$/.test(part)) {
                    const span = document.createElement("span");
                    span.className = "wiki-cloak-word";
                    span.setAttribute("role", "button");
                    span.setAttribute("tabindex", "0");
                    span.textContent = part;
                    span.addEventListener("click", (e) => {
                        e.preventDefault();
                        enterKyreo("home");
                    });
                    span.addEventListener("keydown", (e) => {
                        if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            enterKyreo("home");
                        }
                    });
                    frag.appendChild(span);
                } else if (part) {
                    frag.appendChild(document.createTextNode(part));
                }
            });
            tn.parentNode.replaceChild(frag, tn);
        });
    }

    function initExplorers() {
        const memTabs = document.getElementById("wikiMemTabs");
        const memDetail = document.getElementById("wikiMemDetail");
        if (memTabs && memDetail) {
            const renderMem = (id) => {
                const region = MEMORY_REGIONS.find((r) => r.id === id) || MEMORY_REGIONS[0];
                Array.from(memTabs.children).forEach((b) => b.classList.toggle("is-active", b.dataset.id === region.id));
                memDetail.innerHTML = "";
                const p1 = document.createElement("p");
                p1.innerHTML = `<strong>Game Boy / Color:</strong> <span class="wiki-mono"></span>`;
                p1.querySelector(".wiki-mono").textContent = region.gbRange;
                const p2 = document.createElement("p");
                p2.innerHTML = `<strong>Game Boy Advance:</strong> <span class="wiki-mono"></span>`;
                p2.querySelector(".wiki-mono").textContent = region.gbaRange;
                const p3 = document.createElement("p");
                p3.style.marginBottom = "0";
                p3.textContent = region.summary;
                memDetail.appendChild(p1);
                memDetail.appendChild(p2);
                memDetail.appendChild(p3);
            };
            MEMORY_REGIONS.forEach((r) => {
                const btn = document.createElement("button");
                btn.type = "button";
                btn.className = "wiki-explorer-btn";
                btn.dataset.id = r.id;
                btn.textContent = r.label;
                btn.onclick = () => renderMem(r.id);
                memTabs.appendChild(btn);
            });
            renderMem(MEMORY_REGIONS[0].id);
        }

        const ppuTabs = document.getElementById("wikiPpuTabs");
        const ppuDetail = document.getElementById("wikiPpuDetail");
        if (ppuTabs && ppuDetail) {
            const renderPpu = (id) => {
                const mode = PPU_MODES.find((m) => m.id === id) || PPU_MODES[0];
                Array.from(ppuTabs.children).forEach((b) => b.classList.toggle("is-active", b.dataset.id === mode.id));
                ppuDetail.innerHTML = "";
                const p1 = document.createElement("p");
                p1.innerHTML = `<strong>Output Resolution:</strong> <span class="wiki-mono"></span>`;
                p1.querySelector(".wiki-mono").textContent = mode.resolution;
                const p2 = document.createElement("p");
                p2.style.marginBottom = "0";
                p2.textContent = mode.details;
                ppuDetail.appendChild(p1);
                ppuDetail.appendChild(p2);
            };
            PPU_MODES.forEach((m) => {
                const btn = document.createElement("button");
                btn.type = "button";
                btn.className = "wiki-explorer-btn";
                btn.dataset.id = m.id;
                btn.textContent = m.label;
                btn.onclick = () => renderPpu(m.id);
                ppuTabs.appendChild(btn);
            });
            renderPpu(PPU_MODES[0].id);
        }

        const searchForm = document.getElementById("wikiSearchForm");
        const searchInput = document.getElementById("wikiSearchInput");
        if (searchForm && searchInput) {
            searchForm.addEventListener("submit", (e) => {
                e.preventDefault();
                const q = searchInput.value.trim().toLowerCase();
                if (!q) return;
                const headings = document.querySelectorAll("#wikiArticleContent h2, #wikiArticleContent h3");
                for (const h of headings) {
                    if (h.textContent.toLowerCase().includes(q)) {
                        h.scrollIntoView({ behavior: "smooth", block: "start" });
                        return;
                    }
                }
            });
        }
    }

    function consumeExitReturnRoute() {
        try {
            const route = global.sessionStorage ? global.sessionStorage.getItem(EXIT_RETURN_KEY) : "";
            if (route) {
                global.sessionStorage.removeItem(EXIT_RETURN_KEY);
                return route;
            }
        } catch {
            // Ignore restricted sessionStorage
        }
        return "";
    }

    function initCloak() {
        bindCloakWords();
        initExplorers();
        const resumeRoute = consumeExitReturnRoute();
        if (resumeRoute) {
            enterKyreo(resumeRoute);
        } else {
            returnToCloak();
        }
    }

    global.KyreoCloak = {
        EXIT_RETURN_KEY,
        initCloak,
        isKyreoHash,
        enterKyreo,
        returnToCloak
    };

    document.addEventListener("DOMContentLoaded", initCloak);
})(window);
