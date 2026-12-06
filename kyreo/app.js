// Main Kyreo application controller, navigation, views, import queue, settings, and onboarding wizard.
(function (global) {
    "use strict";

    const SYSTEM_NAMES = {
        gb: "Game Boy",
        gbc: "Game Boy Color",
        gba: "Game Boy Advance"
    };

    const BUTTON_LABELS = [
        { id: "4", label: "D-Pad Up" },
        { id: "5", label: "D-Pad Down" },
        { id: "6", label: "D-Pad Left" },
        { id: "7", label: "D-Pad Right" },
        { id: "8", label: "A Button" },
        { id: "0", label: "B Button" },
        { id: "10", label: "L Shoulder" },
        { id: "11", label: "R Shoulder" },
        { id: "3", label: "Start" },
        { id: "2", label: "Select" }
    ];

    const SETTINGS_SECTIONS = [
        { id: "general", label: "General" },
        { id: "controls", label: "Controls & Keybindings" },
        { id: "display", label: "Display" },
        { id: "audio", label: "Audio" },
        { id: "emulation", label: "Emulation" },
        { id: "saves", label: "Save Management" },
        { id: "storage", label: "Storage & Data" },
        { id: "metadata", label: "Metadata & Artwork" },
        { id: "diagnostics", label: "Performance & Diagnostics" },
        { id: "privacy", label: "Privacy" }
    ];

    const state = {
        view: "home",
        activeGameId: "",
        activeCollectionId: "",
        settingsSection: "general",
        games: [],
        collections: [],
        artworks: {},
        settings: null,
        storage: null,
        searchQuery: "",
        systemFilter: "all",
        sortBy: "title-asc",
        importQueue: [],
        importBusy: false,
        notice: null,
        listeningKeyId: null,
        onboardingStep: 0,
        onboardingOpen: false
    };

    function el(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined && text !== null) node.textContent = String(text);
        return node;
    }

    function svgIcon(pathD, size) {
        const s = size || 16;
        const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        svg.setAttribute("width", String(s));
        svg.setAttribute("height", String(s));
        svg.setAttribute("viewBox", "0 0 24 24");
        svg.setAttribute("fill", "none");
        svg.setAttribute("stroke", "currentColor");
        svg.setAttribute("stroke-width", "1.9");
        svg.setAttribute("stroke-linecap", "round");
        svg.setAttribute("stroke-linejoin", "round");
        const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
        p.setAttribute("d", pathD);
        svg.appendChild(p);
        return svg;
    }

    function formatBytes(bytes) {
        const n = Number(bytes) || 0;
        if (n < 1024) return `${n} B`;
        if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
        if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
        return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
    }

    function formatPlaytime(ms) {
        const totalSec = Math.floor((ms || 0) / 1000);
        if (totalSec < 60) return totalSec > 0 ? `${totalSec}s` : "Not played";
        const mins = Math.floor(totalSec / 60);
        const hrs = Math.floor(mins / 60);
        const remMins = mins % 60;
        return hrs > 0 ? `${hrs}h ${remMins}m` : `${mins}m`;
    }

    function formatLastPlayed(ts) {
        if (!ts) return "Never played";
        try {
            return new Date(ts).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
        } catch {
            return "Recently";
        }
    }

    function makeId(prefix) {
        if (global.crypto && typeof global.crypto.randomUUID === "function") {
            return `${prefix}_${global.crypto.randomUUID()}`;
        }
        return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    }

    function setNotice(type, text) {
        state.notice = text ? { type, text } : null;
        renderView();
    }

    async function refreshData() {
        const [games, collections, artworks, settings, storage] = await Promise.all([
            global.KyreoDB.getAllGames(),
            global.KyreoDB.getAllCollections(),
            global.KyreoDB.getAllArtworksMap(),
            global.KyreoDB.getSettings(),
            global.KyreoDB.getStorageBreakdown()
        ]);
        state.games = games;
        state.collections = collections.sort((a, b) => a.name.localeCompare(b.name));
        state.artworks = artworks;
        state.settings = settings;
        state.storage = storage;
        updateTopStorageBar();
    }

    function updateTopStorageBar() {
        const st = state.storage;
        const widget = document.getElementById("kyreoStorageWidget");
        const label = document.getElementById("kyreoStorageText");
        const fill = document.getElementById("kyreoStorageFill");
        if (!st || !label || !fill || !widget) return;

        const usedMb = Math.round(st.kyreoUsedBytes / (1024 * 1024));
        const quotaGb = (st.displayQuotaBytes / (1024 * 1024 * 1024)).toFixed(st.displayQuotaBytes >= 2 * 1024 * 1024 * 1024 ? 1 : 0);
        label.textContent = `Storage: ${usedMb} MB / ${quotaGb} GB`;

        const pct = Math.min(100, Math.max(0, (st.kyreoUsedBytes / st.displayQuotaBytes) * 100));
        fill.style.width = `${pct.toFixed(1)}%`;
        widget.classList.toggle("is-warning", !!st.isNearLimit);
    }

    function applyRouteToken(route) {
        const clean = String(route || "").replace(/^#/, "");
        if (clean.startsWith("details:")) {
            state.view = "details";
            state.activeGameId = clean.slice("details:".length);
        } else if (clean.startsWith("collection:")) {
            state.view = "collection";
            state.activeCollectionId = clean.slice("collection:".length);
        } else if (["home", "library", "import", "collections", "favorites", "recent", "settings", "about"].includes(clean)) {
            state.view = clean;
        } else {
            state.view = "home";
        }
    }

    function navigate(view, extra) {
        state.view = view;
        state.notice = null;
        if (view === "details" && extra) {
            state.activeGameId = extra;
        } else if (view === "collection" && extra) {
            state.activeCollectionId = extra;
        }
        document.getElementById("kyreoSidebar")?.classList.remove("is-open");
        syncNavHighlight();
        renderView();
    }

    function syncNavHighlight() {
        const navMap = {
            collection: "collections",
            details: "library"
        };
        const activeTarget = navMap[state.view] || state.view;
        document.querySelectorAll(".kyreo-nav-item").forEach((btn) => {
            btn.classList.toggle("is-active", btn.dataset.view === activeTarget);
        });
    }

    function getCoverUrl(game) {
        if (state.artworks[game.id]) return state.artworks[game.id];
        return global.KyreoMetadata.generateFallbackArtwork(game.title, game.system, game.gameCode);
    }

    function createGameCard(game) {
        const card = el("article", "kyreo-game-card");

        const artWrap = el("div", "kyreo-card-art-wrap");
        const img = el("img", "kyreo-card-art");
        img.src = getCoverUrl(game);
        img.alt = `${game.title} cover`;
        img.loading = "lazy";
        artWrap.appendChild(img);

        const favBtn = el("button", `kyreo-fav-btn ${game.favorite ? "is-fav" : ""}`);
        favBtn.type = "button";
        favBtn.title = game.favorite ? "Remove from Favorites" : "Add to Favorites";
        favBtn.setAttribute("aria-label", favBtn.title);
        favBtn.appendChild(svgIcon("M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z", 15));
        favBtn.onclick = async (e) => {
            e.stopPropagation();
            game.favorite = !game.favorite;
            await global.KyreoDB.saveGameRecord(game);
            await refreshData();
            renderView();
        };
        artWrap.appendChild(favBtn);

        const body = el("div", "kyreo-card-body");
        const title = el("h4", "kyreo-card-title", game.title);
        const sysName = SYSTEM_NAMES[game.system] || "Game Boy";
        const meta = el("div", "kyreo-card-meta", `${sysName} · ${formatLastPlayed(game.lastPlayed)}`);

        const actions = el("div", "kyreo-card-actions");
        const playBtn = el("button", "kyreo-btn kyreo-btn-primary kyreo-btn-sm", "Play");
        playBtn.type = "button";
        playBtn.onclick = () => startGameplay(game);

        const detailsBtn = el("button", "kyreo-btn kyreo-btn-sm", "Details");
        detailsBtn.type = "button";
        detailsBtn.onclick = () => navigate("details", game.id);

        actions.appendChild(playBtn);
        actions.appendChild(detailsBtn);

        body.appendChild(title);
        body.appendChild(meta);
        body.appendChild(actions);

        card.appendChild(artWrap);
        card.appendChild(body);
        return card;
    }

    function setHeader(titleText, actionNodes) {
        const titleEl = document.getElementById("kyreoPanelTitle");
        const actionsEl = document.getElementById("kyreoPanelActions");
        if (titleEl) titleEl.textContent = titleText;
        if (actionsEl) {
            actionsEl.innerHTML = "";
            (actionNodes || []).forEach((n) => actionsEl.appendChild(n));
        }
    }

    function renderNoticeBanner(container) {
        const bannerItems = [];
        if (state.storage && state.storage.isNearLimit) {
            bannerItems.push({
                type: "warning",
                text: "Browser storage usage is above 80%. Export a backup or remove unused ROMs in Settings -> Storage & Data."
            });
        }
        if (state.notice) {
            bannerItems.push(state.notice);
        }
        bannerItems.forEach((n) => {
            const box = el("div", `kyreo-notice is-${n.type || "info"}`);
            box.appendChild(el("span", "", n.text));
            const dismiss = el("button", "kyreo-btn kyreo-btn-sm", "Dismiss");
            dismiss.type = "button";
            dismiss.onclick = () => {
                if (n === state.notice) {
                    state.notice = null;
                    renderView();
                } else {
                    box.remove();
                }
            };
            box.appendChild(dismiss);
            container.appendChild(box);
        });
    }

    function buildHandheldIllustrationSvg() {
        const ns = "http://www.w3.org/2000/svg";
        const svg = document.createElementNS(ns, "svg");
        svg.setAttribute("viewBox", "0 0 720 214");
        svg.setAttribute("class", "kyreo-handheld-svg");
        svg.setAttribute("aria-hidden", "true");
        svg.innerHTML = `
            <defs>
                <linearGradient id="kShell" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stop-color="#2a243d"/>
                    <stop offset="48%" stop-color="#141521"/>
                    <stop offset="100%" stop-color="#090a10"/>
                </linearGradient>
                <linearGradient id="kRim" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stop-color="#c084fc"/>
                    <stop offset="50%" stop-color="#8b5cf6"/>
                    <stop offset="100%" stop-color="#6d28d9"/>
                </linearGradient>
                <linearGradient id="kTraceL" x1="0" y1="0" x2="1" y2="0">
                    <stop offset="0%" stop-color="#8b5cf6" stop-opacity="0"/>
                    <stop offset="100%" stop-color="#a855f7" stop-opacity="0.72"/>
                </linearGradient>
                <linearGradient id="kTraceR" x1="0" y1="0" x2="1" y2="0">
                    <stop offset="0%" stop-color="#a855f7" stop-opacity="0.72"/>
                    <stop offset="100%" stop-color="#8b5cf6" stop-opacity="0"/>
                </linearGradient>
                <linearGradient id="kScreen" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stop-color="#07080d"/>
                    <stop offset="100%" stop-color="#110e1f"/>
                </linearGradient>
            </defs>
            <circle cx="360" cy="107" r="78" fill="none" stroke="#8b5cf6" stroke-opacity="0.22" stroke-width="1"/>
            <circle cx="360" cy="107" r="106" fill="none" stroke="#8b5cf6" stroke-opacity="0.16" stroke-width="1"/>
            <circle cx="360" cy="107" r="136" fill="none" stroke="#8b5cf6" stroke-opacity="0.09" stroke-width="1"/>
            <path d="M24 98 H138 L158 84 H206" fill="none" stroke="url(#kTraceL)" stroke-width="2.4"/>
            <path d="M62 110 H148 L166 122 H206" fill="none" stroke="url(#kTraceL)" stroke-width="1.6"/>
            <path d="M696 98 H582 L562 84 H514" fill="none" stroke="url(#kTraceR)" stroke-width="2.4"/>
            <path d="M658 110 H572 L554 122 H514" fill="none" stroke="url(#kTraceR)" stroke-width="1.6"/>
            <path d="M222 36 C188 38 164 68 164 110 C164 156 188 182 224 182 H496 C532 182 556 156 556 110 C556 68 532 38 498 36 C452 24 268 24 222 36 Z"
                  fill="url(#kShell)" stroke="url(#kRim)" stroke-width="2.2"/>
            <path d="M180 62 C192 46 212 38 232 36" fill="none" stroke="#c4b5fd" stroke-opacity="0.55" stroke-width="1.5" stroke-linecap="round"/>
            <path d="M540 62 C528 46 508 38 488 36" fill="none" stroke="#c4b5fd" stroke-opacity="0.55" stroke-width="1.5" stroke-linecap="round"/>
            <rect x="270" y="42" width="180" height="128" rx="12" fill="#05060a" stroke="#7c3aed" stroke-opacity="0.55" stroke-width="1.4"/>
            <rect x="284" y="52" width="152" height="104" rx="4" fill="url(#kScreen)" stroke="#4c1d95" stroke-width="1"/>
            <path d="M206 72 H220 V86 H234 V100 H220 V114 H206 V100 H192 V86 H206 Z" fill="#1e2235" stroke="#94a3b8" stroke-opacity="0.7" stroke-width="1.3"/>
            <circle cx="512" cy="84" r="10.5" fill="#1e2235" stroke="#a855f7" stroke-width="1.3"/>
            <text x="512" y="88" text-anchor="middle" fill="#ede9fe" font-family="sans-serif" font-size="10.5" font-weight="700">A</text>
            <circle cx="484" cy="102" r="10.5" fill="#1e2235" stroke="#a855f7" stroke-width="1.3"/>
            <text x="484" y="106" text-anchor="middle" fill="#ede9fe" font-family="sans-serif" font-size="10.5" font-weight="700">B</text>
            <circle cx="242" cy="130" r="5" fill="#1e2235" stroke="#94a3b8" stroke-opacity="0.65" stroke-width="1.1"/>
            <circle cx="242" cy="146" r="5" fill="#1e2235" stroke="#94a3b8" stroke-opacity="0.65" stroke-width="1.1"/>
            <circle cx="464" cy="59" r="3" fill="#cbd5e1"/>
            <line x1="484" y1="142" x2="510" y2="134" stroke="#64748b" stroke-width="2.2" stroke-linecap="round"/>
            <line x1="486" y1="149" x2="512" y2="141" stroke="#64748b" stroke-width="2.2" stroke-linecap="round"/>
            <line x1="488" y1="156" x2="514" y2="148" stroke="#64748b" stroke-width="2.2" stroke-linecap="round"/>
        `;
        return svg;
    }

    function buildSystemIconSvg(sysId) {
        const ns = "http://www.w3.org/2000/svg";
        const svg = document.createElementNS(ns, "svg");
        svg.setAttribute("width", sysId === "gba" ? "26" : "18");
        svg.setAttribute("height", "20");
        svg.setAttribute("viewBox", sysId === "gba" ? "0 0 28 20" : "0 0 18 22");
        svg.setAttribute("fill", "none");
        svg.setAttribute("aria-hidden", "true");
        if (sysId === "gb") {
            svg.innerHTML = `<rect x="2" y="1.5" width="14" height="19" rx="2" fill="#1e2233" stroke="#cbd5e1" stroke-width="1.3"/><rect x="4.5" y="4" width="9" height="7" rx="1" fill="#8bac0f"/><path d="M5.5 15h3M7 13.5v3" stroke="#cbd5e1" stroke-width="1.3" stroke-linecap="round"/><circle cx="12.5" cy="14.5" r="1" fill="#c084fc"/><circle cx="10.8" cy="16" r="1" fill="#c084fc"/>`;
        } else if (sysId === "gbc") {
            svg.innerHTML = `<rect x="2" y="1.5" width="14" height="19" rx="2.5" fill="#312e81" stroke="#c4b5fd" stroke-width="1.3"/><rect x="4.5" y="4" width="9" height="7" rx="1" fill="#a7f3d0"/><path d="M5.5 15h3M7 13.5v3" stroke="#e2e8f0" stroke-width="1.3" stroke-linecap="round"/><circle cx="12.5" cy="14.5" r="1" fill="#facc15"/><circle cx="10.8" cy="16" r="1" fill="#f43f5e"/>`;
        } else {
            svg.innerHTML = `<rect x="1.5" y="3" width="25" height="14" rx="5.5" fill="#1e1b4b" stroke="#cbd5e1" stroke-width="1.3"/><rect x="8.5" y="5.5" width="11" height="9" rx="1" fill="#38bdf8" fill-opacity="0.28" stroke="#94a3b8" stroke-width="1"/><path d="M4.5 10h2.5M5.75 8.75v2.5" stroke="#e2e8f0" stroke-width="1.3" stroke-linecap="round"/><circle cx="22.8" cy="9.2" r="1" fill="#e2e8f0"/><circle cx="21" cy="11.2" r="1" fill="#e2e8f0"/>`;
        }
        return svg;
    }

    function renderHomeView(root) {
        if (state.games.length === 0) {
            setHeader("Welcome to Kyreo", []);
            const hero = el("div", "kyreo-empty-hero");

            const stage = el("div", "kyreo-handheld-stage");
            stage.appendChild(buildHandheldIllustrationSvg());
            const brandOverlay = el("div", "kyreo-handheld-screen-brand");
            const logoImg = el("img", "kyreo-handheld-logo-img");
            logoImg.setAttribute("data-apexeal-logo", "true");
            logoImg.alt = "Apexeal Studios";
            brandOverlay.appendChild(logoImg);
            brandOverlay.appendChild(el("div", "kyreo-handheld-wordmark", "KYREO"));
            stage.appendChild(brandOverlay);

            hero.appendChild(stage);
            hero.appendChild(el("h2", "kyreo-empty-heading", "No Games in Your Library"));
            const copy = el("p", "kyreo-empty-copy");
            copy.innerHTML = "It looks like you haven&rsquo;t imported any games yet.<br>Get started by adding your ROM files to begin playing!";
            hero.appendChild(copy);

            const cta = el("button", "kyreo-primary-cta");
            cta.type = "button";
            cta.appendChild(svgIcon("M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4 M17 8l-5-5-5 5 M12 3v12", 19));
            cta.appendChild(el("span", "", "Import ROMs"));
            cta.appendChild(svgIcon("M9 18l6-6-6-6", 16));
            cta.onclick = () => navigate("import");
            hero.appendChild(cta);

            hero.appendChild(el("div", "kyreo-rule-divider"));
            hero.appendChild(el("div", "kyreo-systems-label", "Supported Systems:"));

            const systemsRow = el("div", "kyreo-systems-row");
            [
                { id: "gb", name: "Game Boy" },
                { id: "gbc", name: "Game Boy Color" },
                { id: "gba", name: "Game Boy Advance" }
            ].forEach((sys) => {
                const chip = el("div", "kyreo-system-chip");
                chip.appendChild(buildSystemIconSvg(sys.id));
                chip.appendChild(el("span", "", sys.name));
                systemsRow.appendChild(chip);
            });
            hero.appendChild(systemsRow);

            root.appendChild(hero);
            global.KyreoLogo?.applyBrandingLogos();
            return;
        }

        const importBtn = el("button", "kyreo-btn kyreo-btn-primary kyreo-btn-sm", "Import ROMs");
        importBtn.type = "button";
        importBtn.onclick = () => navigate("import");
        setHeader("Workspace Overview", [importBtn]);

        const strip = el("div", "kyreo-overview-strip");
        const totalPlaytime = state.games.reduce((acc, g) => acc + (g.playtimeMs || 0), 0);
        const favCount = state.games.filter((g) => g.favorite).length;
        const usedLabel = state.storage ? formatBytes(state.storage.kyreoUsedBytes) : "0 B";
        [
            { label: "Library Titles", value: String(state.games.length) },
            { label: "Favorites", value: String(favCount) },
            { label: "Total Playtime", value: formatPlaytime(totalPlaytime) },
            { label: "Local Data", value: usedLabel }
        ].forEach((item) => {
            const tile = el("div", "kyreo-stat-tile");
            tile.appendChild(el("span", "kyreo-stat-label", item.label));
            tile.appendChild(el("span", "kyreo-stat-value", item.value));
            strip.appendChild(tile);
        });
        root.appendChild(strip);

        const recent = state.games.filter((g) => g.lastPlayed > 0).sort((a, b) => b.lastPlayed - a.lastPlayed).slice(0, 4);
        if (recent.length > 0) {
            const sec = el("section", "kyreo-section-block");
            const head = el("div", "kyreo-section-head");
            head.appendChild(el("h3", "kyreo-section-title", "Recently Played"));
            const link = el("button", "kyreo-section-link", "View All");
            link.type = "button";
            link.onclick = () => navigate("recent");
            head.appendChild(link);
            sec.appendChild(head);
            const grid = el("div", "kyreo-game-grid");
            recent.forEach((g) => grid.appendChild(createGameCard(g)));
            sec.appendChild(grid);
            root.appendChild(sec);
        }

        const favs = state.games.filter((g) => g.favorite).slice(0, 4);
        if (favs.length > 0) {
            const sec = el("section", "kyreo-section-block");
            const head = el("div", "kyreo-section-head");
            head.appendChild(el("h3", "kyreo-section-title", "Favorites"));
            const link = el("button", "kyreo-section-link", "View All");
            link.type = "button";
            link.onclick = () => navigate("favorites");
            head.appendChild(link);
            sec.appendChild(head);
            const grid = el("div", "kyreo-game-grid");
            favs.forEach((g) => grid.appendChild(createGameCard(g)));
            sec.appendChild(grid);
            root.appendChild(sec);
        }

        const latest = [...state.games].sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0)).slice(0, 4);
        const impSec = el("section", "kyreo-section-block");
        const impHead = el("div", "kyreo-section-head");
        impHead.appendChild(el("h3", "kyreo-section-title", "Recently Imported"));
        const allLink = el("button", "kyreo-section-link", "Open Library");
        allLink.type = "button";
        allLink.onclick = () => navigate("library");
        impHead.appendChild(allLink);
        impSec.appendChild(impHead);
        const impGrid = el("div", "kyreo-game-grid");
        latest.forEach((g) => impGrid.appendChild(createGameCard(g)));
        impSec.appendChild(impGrid);
        root.appendChild(impSec);
    }

    function getFilteredSortedGames(baseList) {
        const q = state.searchQuery.trim().toLowerCase();
        const filtered = (baseList || state.games).filter((g) => {
            if (state.systemFilter !== "all" && g.system !== state.systemFilter) return false;
            if (q && !g.title.toLowerCase().includes(q) && !(g.gameCode || "").toLowerCase().includes(q)) return false;
            return true;
        });

        filtered.sort((a, b) => {
            switch (state.sortBy) {
                case "title-desc":
                    return b.title.localeCompare(a.title);
                case "recent-played":
                    return (b.lastPlayed || 0) - (a.lastPlayed || 0);
                case "recent-added":
                    return (b.addedAt || 0) - (a.addedAt || 0);
                case "playtime":
                    return (b.playtimeMs || 0) - (a.playtimeMs || 0);
                case "title-asc":
                default:
                    return a.title.localeCompare(b.title);
            }
        });
        return filtered;
    }

    function renderLibraryView(root, options) {
        const opts = options || {};
        const importBtn = el("button", "kyreo-btn kyreo-btn-primary kyreo-btn-sm", "Import ROMs");
        importBtn.type = "button";
        importBtn.onclick = () => navigate("import");
        setHeader(opts.title || "Game Library", [importBtn]);

        const toolbar = el("div", "kyreo-toolbar");

        const searchWrap = el("div", "kyreo-search-box");
        const iconSpan = el("span", "kyreo-search-icon");
        iconSpan.appendChild(svgIcon("M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z M21 21l-4.35-4.35", 15));
        const searchInput = el("input", "kyreo-input");
        searchInput.type = "search";
        searchInput.placeholder = "Search titles or game code...";
        searchInput.value = state.searchQuery;
        searchInput.oninput = (e) => {
            state.searchQuery = e.target.value;
            renderLibraryGridOnly();
        };
        searchWrap.appendChild(iconSpan);
        searchWrap.appendChild(searchInput);

        const filterTabs = el("div", "kyreo-filter-tabs");
        [
            { id: "all", label: "All Systems" },
            { id: "gb", label: "Game Boy" },
            { id: "gbc", label: "Game Boy Color" },
            { id: "gba", label: "Game Boy Advance" }
        ].forEach((tab) => {
            const btn = el("button", `kyreo-filter-tab ${state.systemFilter === tab.id ? "is-active" : ""}`, tab.label);
            btn.type = "button";
            btn.onclick = () => {
                state.systemFilter = tab.id;
                renderView();
            };
            filterTabs.appendChild(btn);
        });

        const sortSelect = el("select", "kyreo-select");
        sortSelect.style.width = "190px";
        [
            { id: "title-asc", label: "Sort: Title (A-Z)" },
            { id: "title-desc", label: "Sort: Title (Z-A)" },
            { id: "recent-played", label: "Sort: Recently Played" },
            { id: "recent-added", label: "Sort: Recently Imported" },
            { id: "playtime", label: "Sort: Most Played" }
        ].forEach((s) => {
            const opt = el("option", "", s.label);
            opt.value = s.id;
            if (state.sortBy === s.id) opt.selected = true;
            sortSelect.appendChild(opt);
        });
        sortSelect.onchange = (e) => {
            state.sortBy = e.target.value;
            renderLibraryGridOnly();
        };

        toolbar.appendChild(searchWrap);
        toolbar.appendChild(filterTabs);
        toolbar.appendChild(sortSelect);
        root.appendChild(toolbar);

        const gridHost = el("div", "");
        gridHost.id = "kyreoLibraryGridHost";
        root.appendChild(gridHost);

        function renderLibraryGridOnly() {
            gridHost.innerHTML = "";
            const list = getFilteredSortedGames(opts.baseList);
            if (list.length === 0) {
                const empty = el("div", "kyreo-panel-box");
                empty.appendChild(el("h3", "", opts.emptyTitle || "No matching games"));
                empty.appendChild(el("p", "", opts.emptyMessage || "Import .gb, .gbc, or .gba ROM files to populate your library, or adjust your search filters."));
                const cta = el("button", "kyreo-btn kyreo-btn-primary kyreo-btn-sm", "Go to Import Manager");
                cta.type = "button";
                cta.style.alignSelf = "flex-start";
                cta.onclick = () => navigate("import");
                empty.appendChild(cta);
                gridHost.appendChild(empty);
                return;
            }
            const grid = el("div", "kyreo-game-grid");
            list.forEach((g) => grid.appendChild(createGameCard(g)));
            gridHost.appendChild(grid);
        }

        renderLibraryGridOnly();
    }

    async function handleRomFilesSelected(fileList) {
        if (!fileList || fileList.length === 0) return;
        state.importBusy = true;
        renderView();

        const existingHashes = new Set(state.games.map((g) => g.sha1 || g.crc32).filter(Boolean));
        const allowOnline = state.settings.privacy.allowOnlineMetadata !== false && state.settings.metadata.autoIdentify !== false;

        for (const file of Array.from(fileList)) {
            const tempId = makeId("imp");
            try {
                const parsed = await global.KyreoRomParser.parseRomFile(file);
                const isDuplicate = existingHashes.has(parsed.sha1) || existingHashes.has(parsed.crc32);
                const meta = await global.KyreoMetadata.identifyGameMetadata({
                    title: parsed.cleanTitle,
                    system: parsed.system,
                    gameCode: parsed.gameCode,
                    allowOnline,
                    fetchCoverArt: state.settings.metadata.fetchOnlineCoverArt !== false,
                    fetchSummary: state.settings.metadata.fetchOnlineSummary !== false
                });

                state.importQueue.push({
                    tempId,
                    error: "",
                    duplicate: isDuplicate,
                    fileName: parsed.fileName,
                    romSize: parsed.romSize,
                    buffer: parsed.buffer,
                    system: parsed.system,
                    core: parsed.core,
                    headerTitle: parsed.headerTitle,
                    gameCode: parsed.gameCode,
                    crc32: parsed.crc32,
                    sha1: parsed.sha1,
                    title: meta.title,
                    description: meta.description,
                    releaseYear: meta.releaseYear,
                    artworkDataUrl: meta.artworkDataUrl,
                    sourceStatus: meta.sourceStatus
                });
            } catch (err) {
                state.importQueue.push({
                    tempId,
                    fileName: file.name,
                    error: err && err.message ? err.message : "Failed to inspect file."
                });
            }
        }

        state.importBusy = false;
        renderView();
    }

    async function commitImportQueue() {
        const validItems = state.importQueue.filter((item) => !item.error && item.buffer);
        if (validItems.length === 0) return;

        state.importBusy = true;
        renderView();

        let importedCount = 0;
        for (const item of validItems) {
            const gameId = makeId("game");
            const gameRecord = {
                id: gameId,
                title: item.title.trim() || "Untitled ROM",
                system: item.system,
                core: item.system === "gba" ? "gba" : "gb",
                fileName: item.fileName,
                romSize: item.romSize,
                sha1: item.sha1,
                crc32: item.crc32,
                headerTitle: item.headerTitle,
                gameCode: item.gameCode,
                description: item.description.trim(),
                releaseYear: item.releaseYear.trim(),
                favorite: false,
                playCount: 0,
                playtimeMs: 0,
                lastPlayed: 0,
                addedAt: Date.now(),
                collectionIds: [],
                overrides: {}
            };

            await global.KyreoDB.saveRomBytes(gameId, item.buffer);
            if (item.artworkDataUrl) {
                await global.KyreoDB.saveArtwork(gameId, item.artworkDataUrl);
            }
            await global.KyreoDB.saveGameRecord(gameRecord);
            importedCount++;
        }

        state.importQueue = state.importQueue.filter((item) => item.error);
        state.importBusy = false;
        await refreshData();
        setNotice("success", `Imported ${importedCount} ROM${importedCount === 1 ? "" : "s"} into your local Kyreo library.`);
        if (state.importQueue.length === 0) {
            navigate("library");
        }
    }

    function readImageFileAsResizedDataUrl(file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => {
                const img = new Image();
                img.onload = () => {
                    const maxW = 480;
                    const scale = img.width > maxW ? maxW / img.width : 1;
                    const canvas = document.createElement("canvas");
                    canvas.width = Math.max(1, Math.round(img.width * scale));
                    canvas.height = Math.max(1, Math.round(img.height * scale));
                    const ctx = canvas.getContext("2d");
                    if (!ctx) {
                        reject(new Error("Canvas context unavailable."));
                        return;
                    }
                    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                    resolve(canvas.toDataURL("image/webp", 0.88));
                };
                img.onerror = () => reject(new Error("Invalid image file."));
                img.src = typeof reader.result === "string" ? reader.result : "";
            };
            reader.onerror = () => reject(new Error("Could not read image."));
            reader.readAsDataURL(file);
        });
    }

    function renderImportView(root) {
        const clearBtn = el("button", "kyreo-btn kyreo-btn-sm", "Clear Queue");
        clearBtn.type = "button";
        clearBtn.disabled = state.importQueue.length === 0 || state.importBusy;
        clearBtn.onclick = () => {
            state.importQueue = [];
            renderView();
        };

        const validCount = state.importQueue.filter((i) => !i.error).length;
        const commitBtn = el("button", "kyreo-btn kyreo-btn-primary kyreo-btn-sm", `Add ${validCount} to Library`);
        commitBtn.type = "button";
        commitBtn.disabled = validCount === 0 || state.importBusy;
        commitBtn.onclick = commitImportQueue;

        setHeader("Import Manager", [clearBtn, commitBtn]);

        const fileInput = el("input", "sr-only");
        fileInput.type = "file";
        fileInput.multiple = true;
        fileInput.accept = ".gb,.gbc,.gba,.zip";
        fileInput.onchange = () => {
            if (fileInput.files && fileInput.files.length > 0) {
                handleRomFilesSelected(fileInput.files);
                fileInput.value = "";
            }
        };

        const dropzone = el("div", "kyreo-dropzone");
        dropzone.appendChild(svgIcon("M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4 M17 8l-5-5-5 5 M12 3v12", 28));
        dropzone.appendChild(el("strong", "", state.importBusy ? "Inspecting ROM headers and looking up metadata..." : "Drop .gb, .gbc, .gba, or .zip ROM files here"));
        dropzone.appendChild(el("span", "kyreo-card-meta", "Multi-file import enabled. ROM binaries are parsed locally and stored only in IndexedDB."));
        const chooseBtn = el("button", "kyreo-btn kyreo-btn-primary", "Select ROM Files");
        chooseBtn.type = "button";
        chooseBtn.disabled = state.importBusy;
        chooseBtn.onclick = (e) => {
            e.stopPropagation();
            fileInput.click();
        };
        dropzone.appendChild(chooseBtn);
        dropzone.appendChild(fileInput);
        dropzone.onclick = () => { if (!state.importBusy) fileInput.click(); };
        dropzone.ondragover = (e) => {
            e.preventDefault();
            dropzone.classList.add("is-dragover");
        };
        dropzone.ondragleave = () => dropzone.classList.remove("is-dragover");
        dropzone.ondrop = (e) => {
            e.preventDefault();
            dropzone.classList.remove("is-dragover");
            if (e.dataTransfer && e.dataTransfer.files) {
                handleRomFilesSelected(e.dataTransfer.files);
            }
        };
        root.appendChild(dropzone);

        if (state.importQueue.length > 0) {
            const list = el("div", "kyreo-import-list");
            state.importQueue.forEach((item) => {
                if (item.error) {
                    const errRow = el("div", "kyreo-import-row is-error");
                    const left = el("div", "kyreo-import-cover");
                    left.style.display = "flex";
                    left.style.alignItems = "center";
                    left.style.justifyContent = "center";
                    left.textContent = "ERR";
                    const mid = el("div", "");
                    mid.appendChild(el("strong", "", item.fileName));
                    mid.appendChild(el("div", "kyreo-card-meta", item.error));
                    const rm = el("button", "kyreo-btn kyreo-btn-danger kyreo-btn-sm", "Remove");
                    rm.type = "button";
                    rm.onclick = () => {
                        state.importQueue = state.importQueue.filter((q) => q.tempId !== item.tempId);
                        renderView();
                    };
                    errRow.appendChild(left);
                    errRow.appendChild(mid);
                    errRow.appendChild(rm);
                    list.appendChild(errRow);
                    return;
                }

                const row = el("div", "kyreo-import-row");
                const img = el("img", "kyreo-import-cover");
                img.src = item.artworkDataUrl;
                img.alt = item.title;

                const fields = el("div", "kyreo-import-fields");

                const titleWrap = el("div", "");
                titleWrap.appendChild(el("label", "kyreo-field-label", "Title"));
                const titleInput = el("input", "kyreo-input");
                titleInput.value = item.title;
                titleInput.oninput = (e) => { item.title = e.target.value; };
                titleWrap.appendChild(titleInput);

                const sysWrap = el("div", "");
                sysWrap.appendChild(el("label", "kyreo-field-label", "System"));
                const sysSelect = el("select", "kyreo-select");
                ["gb", "gbc", "gba"].forEach((s) => {
                    const opt = el("option", "", SYSTEM_NAMES[s]);
                    opt.value = s;
                    if (item.system === s) opt.selected = true;
                    sysSelect.appendChild(opt);
                });
                sysSelect.onchange = (e) => {
                    item.system = e.target.value;
                    item.core = item.system === "gba" ? "gba" : "gb";
                };
                sysWrap.appendChild(sysSelect);

                const descWrap = el("div", "kyreo-field-full");
                descWrap.appendChild(el("label", "kyreo-field-label", `Description (${item.fileName} · ${formatBytes(item.romSize)} · CRC ${item.crc32}${item.duplicate ? " · Duplicate hash detected" : ""})`));
                const descInput = el("textarea", "kyreo-textarea");
                descInput.value = item.description;
                descInput.oninput = (e) => { item.description = e.target.value; };
                descWrap.appendChild(descInput);

                fields.appendChild(titleWrap);
                fields.appendChild(sysWrap);
                fields.appendChild(descWrap);

                const colBtns = el("div", "");
                colBtns.style.display = "flex";
                colBtns.style.flexDirection = "column";
                colBtns.style.gap = "8px";

                const retryBtn = el("button", "kyreo-btn kyreo-btn-sm", "Retry Lookup");
                retryBtn.type = "button";
                retryBtn.onclick = async () => {
                    retryBtn.disabled = true;
                    const meta = await global.KyreoMetadata.identifyGameMetadata({
                        title: item.title,
                        system: item.system,
                        gameCode: item.gameCode,
                        allowOnline: state.settings.privacy.allowOnlineMetadata !== false,
                        fetchCoverArt: true,
                        fetchSummary: true
                    });
                    item.description = meta.description;
                    item.releaseYear = meta.releaseYear;
                    item.artworkDataUrl = meta.artworkDataUrl;
                    renderView();
                };

                const artInput = el("input", "sr-only");
                artInput.type = "file";
                artInput.accept = "image/*";
                artInput.onchange = async () => {
                    if (artInput.files && artInput.files[0]) {
                        try {
                            item.artworkDataUrl = await readImageFileAsResizedDataUrl(artInput.files[0]);
                            renderView();
                        } catch (err) {
                            setNotice("error", err && err.message ? err.message : "Could not load cover image.");
                        }
                    }
                };
                const artBtn = el("button", "kyreo-btn kyreo-btn-sm", "Custom Cover");
                artBtn.type = "button";
                artBtn.onclick = () => artInput.click();

                const rmBtn = el("button", "kyreo-btn kyreo-btn-danger kyreo-btn-sm", "Remove");
                rmBtn.type = "button";
                rmBtn.onclick = () => {
                    state.importQueue = state.importQueue.filter((q) => q.tempId !== item.tempId);
                    renderView();
                };

                colBtns.appendChild(retryBtn);
                colBtns.appendChild(artBtn);
                colBtns.appendChild(artInput);
                colBtns.appendChild(rmBtn);

                row.appendChild(img);
                row.appendChild(fields);
                row.appendChild(colBtns);
                list.appendChild(row);
            });
            root.appendChild(list);
        }
    }

    function openCollectionModal(existingCol) {
        const backdrop = document.getElementById("kyreoModalBackdrop");
        const titleEl = document.getElementById("kyreoModalTitle");
        const bodyEl = document.getElementById("kyreoModalBody");
        const footEl = document.getElementById("kyreoModalFooter");
        if (!backdrop || !titleEl || !bodyEl || !footEl) return;

        titleEl.textContent = existingCol ? "Edit Collection" : "New Collection";
        bodyEl.innerHTML = "";
        footEl.innerHTML = "";

        let nameVal = existingCol ? existingCol.name : "";
        let descVal = existingCol ? existingCol.description || "" : "";
        let artVal = existingCol ? (state.artworks["col_" + existingCol.id] || "") : "";

        const nWrap = el("div", "");
        nWrap.appendChild(el("label", "kyreo-field-label", "Collection Name"));
        const nInput = el("input", "kyreo-input");
        nInput.value = nameVal;
        nInput.placeholder = "e.g., RPG Classics, Speedrun Favorites";
        nInput.oninput = (e) => { nameVal = e.target.value; };
        nWrap.appendChild(nInput);

        const dWrap = el("div", "");
        dWrap.appendChild(el("label", "kyreo-field-label", "Description"));
        const dInput = el("textarea", "kyreo-textarea");
        dInput.value = descVal;
        dInput.oninput = (e) => { descVal = e.target.value; };
        dWrap.appendChild(dInput);

        const aWrap = el("div", "");
        aWrap.appendChild(el("label", "kyreo-field-label", "Custom Artwork (Optional)"));
        const fileIn = el("input", "kyreo-input");
        fileIn.type = "file";
        fileIn.accept = "image/*";
        fileIn.onchange = async () => {
            if (fileIn.files && fileIn.files[0]) {
                try {
                    artVal = await readImageFileAsResizedDataUrl(fileIn.files[0]);
                } catch (err) {
                    setNotice("error", err && err.message ? err.message : "Could not load collection image.");
                }
            }
        };
        aWrap.appendChild(fileIn);

        bodyEl.appendChild(nWrap);
        bodyEl.appendChild(dWrap);
        bodyEl.appendChild(aWrap);

        const cancelBtn = el("button", "kyreo-btn", "Cancel");
        cancelBtn.type = "button";
        cancelBtn.onclick = () => backdrop.classList.add("is-hidden");

        const saveBtn = el("button", "kyreo-btn kyreo-btn-primary", existingCol ? "Save Changes" : "Create Collection");
        saveBtn.type = "button";
        saveBtn.onclick = async () => {
            if (!nameVal.trim()) return;
            const id = existingCol ? existingCol.id : makeId("col");
            await global.KyreoDB.saveCollection({
                id,
                name: nameVal.trim(),
                description: descVal.trim(),
                createdAt: existingCol ? existingCol.createdAt : Date.now()
            });
            if (artVal) {
                await global.KyreoDB.saveArtwork("col_" + id, artVal);
            }
            backdrop.classList.add("is-hidden");
            await refreshData();
            renderView();
        };

        footEl.appendChild(cancelBtn);
        footEl.appendChild(saveBtn);
        backdrop.classList.remove("is-hidden");
    }

    function renderCollectionsView(root) {
        const newBtn = el("button", "kyreo-btn kyreo-btn-primary kyreo-btn-sm", "New Collection");
        newBtn.type = "button";
        newBtn.onclick = () => openCollectionModal(null);
        setHeader("Collections", [newBtn]);

        const autoSec = el("section", "kyreo-section-block");
        const autoHead = el("div", "kyreo-section-head");
        autoHead.appendChild(el("h3", "kyreo-section-title", "Auto-Generated Collections"));
        autoSec.appendChild(autoHead);

        const autoGrid = el("div", "kyreo-collections-grid");
        const autoDefs = [
            { id: "auto_gb", name: "Game Boy", list: state.games.filter((g) => g.system === "gb") },
            { id: "auto_gbc", name: "Game Boy Color", list: state.games.filter((g) => g.system === "gbc") },
            { id: "auto_gba", name: "Game Boy Advance", list: state.games.filter((g) => g.system === "gba") },
            { id: "auto_unplayed", name: "Never Played", list: state.games.filter((g) => !g.lastPlayed) }
        ];
        autoDefs.forEach((def) => {
            const card = el("div", "kyreo-collection-card");
            const art = el("div", "kyreo-collection-art");
            if (def.list[0]) {
                const img = el("img", "");
                img.src = getCoverUrl(def.list[0]);
                img.alt = def.name;
                art.appendChild(img);
            } else {
                art.appendChild(svgIcon("M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z", 34));
            }
            const body = el("div", "kyreo-collection-body");
            body.appendChild(el("strong", "", def.name));
            body.appendChild(el("span", "kyreo-card-meta", `${def.list.length} title${def.list.length === 1 ? "" : "s"}`));
            card.appendChild(art);
            card.appendChild(body);
            card.onclick = () => navigate("collection", def.id);
            autoGrid.appendChild(card);
        });
        autoSec.appendChild(autoGrid);
        root.appendChild(autoSec);

        const customSec = el("section", "kyreo-section-block");
        const customHead = el("div", "kyreo-section-head");
        customHead.appendChild(el("h3", "kyreo-section-title", "Custom Collections"));
        customSec.appendChild(customHead);

        if (state.collections.length === 0) {
            const box = el("div", "kyreo-panel-box");
            box.appendChild(el("p", "kyreo-card-meta", "Create custom collections with personalized names and artwork to organize your library."));
            customSec.appendChild(box);
        } else {
            const cGrid = el("div", "kyreo-collections-grid");
            state.collections.forEach((col) => {
                const count = state.games.filter((g) => Array.isArray(g.collectionIds) && g.collectionIds.includes(col.id)).length;
                const card = el("div", "kyreo-collection-card");
                const art = el("div", "kyreo-collection-art");
                const artSrc = state.artworks["col_" + col.id];
                if (artSrc) {
                    const img = el("img", "");
                    img.src = artSrc;
                    img.alt = col.name;
                    art.appendChild(img);
                } else {
                    art.appendChild(svgIcon("M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z", 34));
                }
                const body = el("div", "kyreo-collection-body");
                body.appendChild(el("strong", "", col.name));
                body.appendChild(el("span", "kyreo-card-meta", `${count} title${count === 1 ? "" : "s"}`));
                card.appendChild(art);
                card.appendChild(body);
                card.onclick = () => navigate("collection", col.id);
                cGrid.appendChild(card);
            });
            customSec.appendChild(cGrid);
        }
        root.appendChild(customSec);
    }

    function renderSingleCollectionView(root) {
        const cid = state.activeCollectionId;
        if (cid === "auto_gb") {
            return renderLibraryView(root, { title: "Collection: Game Boy", baseList: state.games.filter((g) => g.system === "gb") });
        }
        if (cid === "auto_gbc") {
            return renderLibraryView(root, { title: "Collection: Game Boy Color", baseList: state.games.filter((g) => g.system === "gbc") });
        }
        if (cid === "auto_gba") {
            return renderLibraryView(root, { title: "Collection: Game Boy Advance", baseList: state.games.filter((g) => g.system === "gba") });
        }
        if (cid === "auto_unplayed") {
            return renderLibraryView(root, { title: "Collection: Never Played", baseList: state.games.filter((g) => !g.lastPlayed) });
        }

        const col = state.collections.find((c) => c.id === cid);
        if (!col) {
            navigate("collections");
            return;
        }

        const backBtn = el("button", "kyreo-btn kyreo-btn-sm", "All Collections");
        backBtn.type = "button";
        backBtn.onclick = () => navigate("collections");
        const editBtn = el("button", "kyreo-btn kyreo-btn-sm", "Edit");
        editBtn.type = "button";
        editBtn.onclick = () => openCollectionModal(col);
        const delBtn = el("button", "kyreo-btn kyreo-btn-danger kyreo-btn-sm", "Delete");
        delBtn.type = "button";
        delBtn.onclick = async () => {
            await global.KyreoDB.deleteCollection(col.id);
            await refreshData();
            navigate("collections");
        };

        const gamesInCol = state.games.filter((g) => Array.isArray(g.collectionIds) && g.collectionIds.includes(col.id));
        renderLibraryView(root, {
            title: `Collection: ${col.name}`,
            baseList: gamesInCol,
            emptyTitle: "Collection is empty",
            emptyMessage: "Open any game's Details page to assign it to this collection."
        });
        const actionsEl = document.getElementById("kyreoPanelActions");
        if (actionsEl) {
            actionsEl.prepend(delBtn);
            actionsEl.prepend(editBtn);
            actionsEl.prepend(backBtn);
        }
    }

    async function renderDetailsView(root) {
        const game = state.games.find((g) => g.id === state.activeGameId);
        if (!game) {
            navigate("library");
            return;
        }

        const backBtn = el("button", "kyreo-btn kyreo-btn-sm", "Back to Library");
        backBtn.type = "button";
        backBtn.onclick = () => navigate("library");

        const playTopBtn = el("button", "kyreo-btn kyreo-btn-primary kyreo-btn-sm", "Play Game");
        playTopBtn.type = "button";
        playTopBtn.onclick = () => startGameplay(game);

        setHeader(`Details · ${game.title}`, [backBtn, playTopBtn]);

        const [sramRecord, states] = await Promise.all([
            global.KyreoDB.getSaveData(game.id),
            global.KyreoDB.getGameStates(game.id)
        ]);

        const grid = el("div", "kyreo-details-grid");

        const aside = el("aside", "kyreo-details-aside");
        const cover = el("img", "kyreo-details-cover");
        cover.src = getCoverUrl(game);
        cover.alt = game.title;
        aside.appendChild(cover);

        const playHero = el("button", "kyreo-btn kyreo-btn-primary", "Launch in EmulatorJS");
        playHero.type = "button";
        playHero.onclick = () => startGameplay(game);
        aside.appendChild(playHero);

        const artIn = el("input", "sr-only");
        artIn.type = "file";
        artIn.accept = "image/*";
        artIn.onchange = async () => {
            if (artIn.files && artIn.files[0]) {
                try {
                    const url = await readImageFileAsResizedDataUrl(artIn.files[0]);
                    await global.KyreoDB.saveArtwork(game.id, url);
                    await refreshData();
                    renderView();
                } catch (err) {
                    setNotice("error", err && err.message ? err.message : "Could not load artwork image.");
                }
            }
        };
        const uploadArtBtn = el("button", "kyreo-btn kyreo-btn-sm", "Upload Custom Artwork");
        uploadArtBtn.type = "button";
        uploadArtBtn.onclick = () => artIn.click();
        aside.appendChild(uploadArtBtn);
        aside.appendChild(artIn);

        const retryBtn = el("button", "kyreo-btn kyreo-btn-sm", "Retry Metadata Lookup");
        retryBtn.type = "button";
        retryBtn.onclick = async () => {
            retryBtn.disabled = true;
            const meta = await global.KyreoMetadata.identifyGameMetadata({
                title: game.title,
                system: game.system,
                gameCode: game.gameCode,
                allowOnline: state.settings.privacy.allowOnlineMetadata !== false,
                fetchCoverArt: true,
                fetchSummary: true
            });
            game.description = meta.description;
            game.releaseYear = meta.releaseYear || game.releaseYear;
            await global.KyreoDB.saveArtwork(game.id, meta.artworkDataUrl);
            await global.KyreoDB.saveGameRecord(game);
            await refreshData();
            setNotice("success", "Metadata and cover artwork refreshed locally.");
        };
        aside.appendChild(retryBtn);

        const metaLines = [
            `System: ${SYSTEM_NAMES[game.system] || "Game Boy"}`,
            `Core: ${game.core === "gba" ? "mGBA (gba)" : "Gambatte (gb)"}`,
            `Game Code: ${game.gameCode || "N/A"}`,
            `CRC32: ${game.crc32 || "N/A"}`,
            `ROM Size: ${formatBytes(game.romSize)}`,
            `Playtime: ${formatPlaytime(game.playtimeMs)}`,
            `Last Played: ${formatLastPlayed(game.lastPlayed)}`
        ];
        metaLines.forEach((line) => aside.appendChild(el("div", "kyreo-card-meta", line)));

        const favToggleBtn = el("button", "kyreo-btn kyreo-btn-sm", game.favorite ? "Remove Favorite" : "Add to Favorites");
        favToggleBtn.type = "button";
        favToggleBtn.onclick = async () => {
            game.favorite = !game.favorite;
            await global.KyreoDB.saveGameRecord(game);
            await refreshData();
            renderView();
        };
        aside.appendChild(favToggleBtn);

        const delGameBtn = el("button", "kyreo-btn kyreo-btn-danger kyreo-btn-sm", "Delete Game & Local Data");
        delGameBtn.type = "button";
        delGameBtn.onclick = () => {
            if (!state.settings.general.confirmOnDelete) {
                global.KyreoDB.deleteGameCompletely(game.id).then(async () => {
                    await refreshData();
                    navigate("library");
                });
                return;
            }
            openConfirmModal(
                `Remove "${game.title}"?`,
                "This permanently removes the ROM, cover artwork, SRAM save data, and save states for this game from local storage.",
                async () => {
                    await global.KyreoDB.deleteGameCompletely(game.id);
                    await refreshData();
                    navigate("library");
                }
            );
        };
        aside.appendChild(delGameBtn);

        const main = el("div", "kyreo-details-main");

        // Metadata edit panel
        const editBox = el("section", "kyreo-panel-box");
        editBox.appendChild(el("h3", "", "Metadata & Collections"));
        const formGrid = el("div", "kyreo-form-grid");

        const tDiv = el("div", "");
        tDiv.appendChild(el("label", "kyreo-field-label", "Title"));
        const tIn = el("input", "kyreo-input");
        tIn.value = game.title;
        tDiv.appendChild(tIn);

        const sDiv = el("div", "");
        sDiv.appendChild(el("label", "kyreo-field-label", "System"));
        const sSel = el("select", "kyreo-select");
        ["gb", "gbc", "gba"].forEach((s) => {
            const opt = el("option", "", SYSTEM_NAMES[s]);
            opt.value = s;
            if (game.system === s) opt.selected = true;
            sSel.appendChild(opt);
        });
        sDiv.appendChild(sSel);

        const yDiv = el("div", "");
        yDiv.appendChild(el("label", "kyreo-field-label", "Release Year"));
        const yIn = el("input", "kyreo-input");
        yIn.value = game.releaseYear || "";
        yDiv.appendChild(yIn);

        const colDiv = el("div", "");
        colDiv.appendChild(el("label", "kyreo-field-label", "Custom Collections"));
        if (state.collections.length === 0) {
            colDiv.appendChild(el("div", "kyreo-card-meta", "No custom collections created yet."));
        } else {
            const cList = el("div", "");
            cList.style.display = "flex";
            cList.style.flexWrap = "wrap";
            cList.style.gap = "8px";
            state.collections.forEach((c) => {
                const lbl = el("label", "");
                lbl.style.display = "inline-flex";
                lbl.style.alignItems = "center";
                lbl.style.gap = "6px";
                const cb = document.createElement("input");
                cb.type = "checkbox";
                cb.checked = Array.isArray(game.collectionIds) && game.collectionIds.includes(c.id);
                cb.dataset.colId = c.id;
                lbl.appendChild(cb);
                lbl.appendChild(el("span", "", c.name));
                cList.appendChild(lbl);
            });
            colDiv.appendChild(cList);
        }

        const descDiv = el("div", "kyreo-field-full");
        descDiv.appendChild(el("label", "kyreo-field-label", "Description"));
        const descIn = el("textarea", "kyreo-textarea");
        descIn.value = game.description || "";
        descDiv.appendChild(descIn);

        formGrid.appendChild(tDiv);
        formGrid.appendChild(sDiv);
        formGrid.appendChild(yDiv);
        formGrid.appendChild(colDiv);
        formGrid.appendChild(descDiv);
        editBox.appendChild(formGrid);

        const saveMetaBtn = el("button", "kyreo-btn kyreo-btn-primary kyreo-btn-sm", "Save Metadata");
        saveMetaBtn.type = "button";
        saveMetaBtn.style.alignSelf = "flex-start";
        saveMetaBtn.onclick = async () => {
            game.title = tIn.value.trim() || game.title;
            game.system = sSel.value;
            game.core = game.system === "gba" ? "gba" : "gb";
            game.releaseYear = yIn.value.trim();
            game.description = descIn.value.trim();
            const checkedCols = Array.from(colDiv.querySelectorAll("input[type=checkbox]:checked")).map((c) => c.dataset.colId);
            game.collectionIds = checkedCols;
            await global.KyreoDB.saveGameRecord(game);
            await refreshData();
            setNotice("success", "Game metadata updated.");
        };
        editBox.appendChild(saveMetaBtn);
        main.appendChild(editBox);

        // Saves & Save States panel
        const saveBox = el("section", "kyreo-panel-box");
        saveBox.appendChild(el("h3", "", "Save Data (.sav) & Save States"));
        const savInfo = el("div", "kyreo-card-meta", sramRecord && sramRecord.bytes
            ? `Stored SRAM save: ${formatBytes(sramRecord.bytes.byteLength)} · Updated ${formatLastPlayed(sramRecord.updatedAt)}`
            : "No battery SRAM save stored in KyreoDB yet.");
        saveBox.appendChild(savInfo);

        const savActions = el("div", "kyreo-panel-actions");
        const expSav = el("button", "kyreo-btn kyreo-btn-sm", "Export .sav");
        expSav.type = "button";
        expSav.disabled = !sramRecord || !sramRecord.bytes;
        expSav.onclick = () => downloadArrayBuffer(sramRecord.bytes, `${game.title.replace(/[^\w.-]+/g, "_")}.sav`);

        const impSavIn = el("input", "sr-only");
        impSavIn.type = "file";
        impSavIn.accept = ".sav,.srm";
        impSavIn.onchange = async () => {
            if (impSavIn.files && impSavIn.files[0]) {
                try {
                    const buf = await impSavIn.files[0].arrayBuffer();
                    await global.KyreoDB.putSaveData(game.id, buf);
                    await refreshData();
                    setNotice("success", "Imported .sav battery file into KyreoDB.");
                } catch (err) {
                    setNotice("error", err && err.message ? err.message : "Failed to import .sav file.");
                }
            }
        };
        const impSavBtn = el("button", "kyreo-btn kyreo-btn-sm", "Import .sav");
        impSavBtn.type = "button";
        impSavBtn.onclick = () => impSavIn.click();

        const delSavBtn = el("button", "kyreo-btn kyreo-btn-danger kyreo-btn-sm", "Delete .sav");
        delSavBtn.type = "button";
        delSavBtn.disabled = !sramRecord;
        delSavBtn.onclick = async () => {
            await global.KyreoDB.deleteSaveData(game.id);
            await refreshData();
            renderView();
        };

        const impStIn = el("input", "sr-only");
        impStIn.type = "file";
        impStIn.accept = ".state";
        impStIn.onchange = async () => {
            if (impStIn.files && impStIn.files[0]) {
                try {
                    const buf = await impStIn.files[0].arrayBuffer();
                    const slot = String((state.settings.saves && state.settings.saves.saveStateSlot) || "1");
                    await global.KyreoDB.putStateData(game.id, slot, buf, "");
                    await refreshData();
                    setNotice("success", `Imported save state into Slot ${slot}.`);
                } catch (err) {
                    setNotice("error", err && err.message ? err.message : "Failed to import .state file.");
                }
            }
        };
        const impStBtn = el("button", "kyreo-btn kyreo-btn-sm", "Import .state");
        impStBtn.type = "button";
        impStBtn.onclick = () => impStIn.click();

        savActions.appendChild(expSav);
        savActions.appendChild(impSavBtn);
        savActions.appendChild(impSavIn);
        savActions.appendChild(delSavBtn);
        savActions.appendChild(impStBtn);
        savActions.appendChild(impStIn);
        saveBox.appendChild(savActions);

        if (states.length > 0) {
            states.forEach((st) => {
                const row = el("div", "kyreo-setting-row");
                row.appendChild(el("span", "", `Save State Slot ${st.slot} · ${formatBytes(st.bytes?.byteLength || 0)} · ${formatLastPlayed(st.updatedAt)}`));
                const rowBtns = el("div", "kyreo-panel-actions");
                const loadPlayBtn = el("button", "kyreo-btn kyreo-btn-primary kyreo-btn-sm", "Load");
                loadPlayBtn.type = "button";
                loadPlayBtn.disabled = !st.bytes;
                loadPlayBtn.onclick = () => startGameplay(game, { initialStateBytes: st.bytes });
                const dlBtn = el("button", "kyreo-btn kyreo-btn-sm", "Export");
                dlBtn.type = "button";
                dlBtn.onclick = () => downloadArrayBuffer(st.bytes, `${game.title.replace(/[^\w.-]+/g, "_")}_slot${st.slot}.state`);
                const rmSt = el("button", "kyreo-btn kyreo-btn-danger kyreo-btn-sm", "Delete");
                rmSt.type = "button";
                rmSt.onclick = async () => {
                    await global.KyreoDB.deleteStateData(st.id);
                    await refreshData();
                    renderView();
                };
                rowBtns.appendChild(loadPlayBtn);
                rowBtns.appendChild(dlBtn);
                rowBtns.appendChild(rmSt);
                row.appendChild(rowBtns);
                saveBox.appendChild(row);
            });
        }
        main.appendChild(saveBox);

        // Per-Game EmulatorJS Overrides
        const ovBox = el("section", "kyreo-panel-box");
        ovBox.appendChild(el("h3", "", "Per-Game EmulatorJS Overrides"));
        const ov = game.overrides || {};
        const ovGrid = el("div", "kyreo-form-grid");

        const shDiv = el("div", "");
        shDiv.appendChild(el("label", "kyreo-field-label", "Shader Override"));
        const shSel = el("select", "kyreo-select");
        [
            ["inherit", "Inherit Global Setting"],
            ["disabled", "Disabled (Crisp Pixels)"],
            ["2xScaleHQ.glsl", "2xScaleHQ"],
            ["4xScaleHQ.glsl", "4xScaleHQ"],
            ["sabr-v3.0.glsl", "SABR v3.0"],
            ["crt-easymode.glsl", "CRT EasyMode"]
        ].forEach(([val, lbl]) => {
            const opt = el("option", "", lbl);
            opt.value = val;
            if ((ov.shader || "inherit") === val) opt.selected = true;
            shSel.appendChild(opt);
        });
        shDiv.appendChild(shSel);

        const vsDiv = el("div", "");
        vsDiv.appendChild(el("label", "kyreo-field-label", "V-Sync Override"));
        const vsSel = el("select", "kyreo-select");
        [
            ["inherit", "Inherit Global Setting"],
            ["enabled", "Enabled"],
            ["disabled", "Disabled"]
        ].forEach(([val, lbl]) => {
            const opt = el("option", "", lbl);
            opt.value = val;
            if ((ov.vsync || "inherit") === val) opt.selected = true;
            vsSel.appendChild(opt);
        });
        vsDiv.appendChild(vsSel);

        const ffDiv = el("div", "");
        ffDiv.appendChild(el("label", "kyreo-field-label", "Fast-Forward Multiplier"));
        const ffSel = el("select", "kyreo-select");
        [
            ["inherit", "Inherit Global Setting"],
            ["2.0", "2.0x"],
            ["3.0", "3.0x"],
            ["4.0", "4.0x"],
            ["8.0", "8.0x"]
        ].forEach(([val, lbl]) => {
            const opt = el("option", "", lbl);
            opt.value = val;
            if ((ov.ffRatio || "inherit") === val) opt.selected = true;
            ffSel.appendChild(opt);
        });
        ffDiv.appendChild(ffSel);

        const vgDiv = el("div", "");
        vgDiv.appendChild(el("label", "kyreo-field-label", "On-Screen Virtual Gamepad"));
        const vgSel = el("select", "kyreo-select");
        [
            ["inherit", "Inherit Global Setting"],
            ["enabled", "Enabled"],
            ["disabled", "Disabled"]
        ].forEach(([val, lbl]) => {
            const opt = el("option", "", lbl);
            opt.value = val;
            if ((ov.virtualGamepad || "inherit") === val) opt.selected = true;
            vgSel.appendChild(opt);
        });
        vgDiv.appendChild(vgSel);

        ovGrid.appendChild(shDiv);
        ovGrid.appendChild(vsDiv);
        ovGrid.appendChild(ffDiv);
        ovGrid.appendChild(vgDiv);
        ovBox.appendChild(ovGrid);

        const saveOvBtn = el("button", "kyreo-btn kyreo-btn-sm", "Save Overrides");
        saveOvBtn.type = "button";
        saveOvBtn.style.alignSelf = "flex-start";
        saveOvBtn.onclick = async () => {
            game.overrides = {
                shader: shSel.value,
                vsync: vsSel.value,
                ffRatio: ffSel.value,
                virtualGamepad: vgSel.value
            };
            await global.KyreoDB.saveGameRecord(game);
            setNotice("success", "Per-game EmulatorJS overrides saved.");
        };
        ovBox.appendChild(saveOvBtn);
        main.appendChild(ovBox);

        grid.appendChild(aside);
        grid.appendChild(main);
        root.appendChild(grid);
    }

    function downloadArrayBuffer(buf, fileName) {
        const blob = new Blob([buf], { type: "application/octet-stream" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = fileName;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    function createToggleControl(checked, onChange) {
        const label = el("label", "kyreo-toggle");
        const input = document.createElement("input");
        input.type = "checkbox";
        input.checked = !!checked;
        input.onchange = () => onChange(input.checked);
        label.appendChild(input);
        label.appendChild(el("span", "kyreo-toggle-track"));
        return label;
    }

    function addSettingRow(box, title, desc, controlNode) {
        const row = el("div", "kyreo-setting-row");
        const info = el("div", "kyreo-setting-info");
        info.appendChild(el("span", "kyreo-setting-title", title));
        if (desc) info.appendChild(el("span", "kyreo-setting-desc", desc));
        row.appendChild(info);
        row.appendChild(controlNode);
        box.appendChild(row);
    }

    function normalizeKeyNameForEjs(e) {
        const k = e.key;
        if (k === "ArrowUp") return "up arrow";
        if (k === "ArrowDown") return "down arrow";
        if (k === "ArrowLeft") return "left arrow";
        if (k === "ArrowRight") return "right arrow";
        if (k === " ") return "space";
        if (k === "Enter") return "enter";
        if (k === "Shift") return "shift";
        if (k === "Control") return "ctrl";
        return k.toLowerCase();
    }

    function renderSettingsView(root) {
        setHeader("Settings", []);

        const shell = el("div", "kyreo-settings-shell");
        const tabs = el("div", "kyreo-settings-tabs");
        SETTINGS_SECTIONS.forEach((sec) => {
            const btn = el("button", `kyreo-settings-tab ${state.settingsSection === sec.id ? "is-active" : ""}`, sec.label);
            btn.type = "button";
            btn.onclick = () => {
                state.settingsSection = sec.id;
                state.listeningKeyId = null;
                renderView();
            };
            tabs.appendChild(btn);
        });

        const panel = el("div", "kyreo-panel-box");
        const s = state.settings;

        async function persist(msg) {
            state.settings = await global.KyreoDB.saveSettings(s);
            state.sortBy = s.general.defaultSort || state.sortBy;
            if (msg) setNotice("success", msg);
        }

        if (state.settingsSection === "general") {
            panel.appendChild(el("h3", "", "General Workspace Settings"));
            addSettingRow(panel, "Confirm Before Deleting Games", "Ask for confirmation before removing ROMs and local saves.", createToggleControl(s.general.confirmOnDelete, (val) => {
                s.general.confirmOnDelete = val;
                persist();
            }));

            const sortSel = el("select", "kyreo-select");
            sortSel.style.width = "210px";
            [["title-asc", "Title (A-Z)"], ["title-desc", "Title (Z-A)"], ["recent-played", "Recently Played"], ["recent-added", "Recently Imported"], ["playtime", "Playtime"]].forEach(([v, l]) => {
                const o = el("option", "", l);
                o.value = v;
                if (s.general.defaultSort === v) o.selected = true;
                sortSel.appendChild(o);
            });
            sortSel.onchange = () => {
                s.general.defaultSort = sortSel.value;
                persist();
            };
            addSettingRow(panel, "Default Library Sort Order", "Applied when browsing Game Library.", sortSel);

            const bmSel = el("select", "kyreo-select");
            bmSel.style.width = "210px";
            [["auto", "Automatic Detection"], ["desktop", "Desktop Controls"], ["mobile", "Mobile / Touch Mode"]].forEach(([v, l]) => {
                const o = el("option", "", l);
                o.value = v;
                if (s.general.browserMode === v) o.selected = true;
                bmSel.appendChild(o);
            });
            bmSel.onchange = () => {
                s.general.browserMode = bmSel.value;
                persist();
            };
            addSettingRow(panel, "EmulatorJS Interface Mode", "Passes EJS_browserMode to the player UI.", bmSel);

            const obBtn = el("button", "kyreo-btn kyreo-btn-sm", "Open Onboarding Guide");
            obBtn.type = "button";
            obBtn.onclick = () => openOnboarding(true);
            addSettingRow(panel, "First-Time Onboarding Wizard", "Review supported systems, controls, and storage notices.", obBtn);
        } else if (state.settingsSection === "controls") {
            panel.appendChild(el("h3", "", "Controls & Keybindings (GB / GBC / GBA)"));
            const kbGrid = el("div", "kyreo-keybind-grid");
            BUTTON_LABELS.forEach((btnDef) => {
                const item = el("div", "kyreo-keybind-item");
                item.appendChild(el("span", "", btnDef.label));
                const currentKey = (s.controls.keyboard && s.controls.keyboard[btnDef.id]) || "Unassigned";
                const isListening = state.listeningKeyId === btnDef.id;
                const kBtn = el("button", `kyreo-keybind-btn ${isListening ? "is-listening" : ""}`, isListening ? "Press any key..." : currentKey);
                kBtn.type = "button";
                kBtn.onclick = () => {
                    state.listeningKeyId = isListening ? null : btnDef.id;
                    renderView();
                };
                item.appendChild(kBtn);
                kbGrid.appendChild(item);
            });
            panel.appendChild(kbGrid);

            addSettingRow(panel, "Virtual Touch Gamepad", "Show or hide EmulatorJS on-screen touch controls.", (() => {
                const sel = el("select", "kyreo-select");
                sel.style.width = "190px";
                [["auto", "Auto"], ["enabled", "Always Enabled"], ["disabled", "Disabled"]].forEach(([v, l]) => {
                    const o = el("option", "", l);
                    o.value = v;
                    if (s.controls.virtualGamepad === v) o.selected = true;
                    sel.appendChild(o);
                });
                sel.onchange = () => { s.controls.virtualGamepad = sel.value; persist(); };
                return sel;
            })());

            addSettingRow(panel, "Left-Handed Virtual Gamepad", "Mirrors touch gamepad controls for left-handed play.", createToggleControl(s.controls.leftHandedMode, (val) => {
                s.controls.leftHandedMode = val;
                persist();
            }));

            const resetKeys = el("button", "kyreo-btn kyreo-btn-sm", "Reset Default Keybindings");
            resetKeys.type = "button";
            resetKeys.style.alignSelf = "flex-start";
            resetKeys.onclick = () => {
                s.controls.keyboard = Object.assign({}, global.KyreoDB.DEFAULT_SETTINGS.controls.keyboard);
                state.listeningKeyId = null;
                persist("Keybindings reset to defaults.");
            };
            panel.appendChild(resetKeys);
        } else if (state.settingsSection === "display") {
            panel.appendChild(el("h3", "", "Display Settings (EmulatorJS)"));
            const shaderSel = el("select", "kyreo-select");
            shaderSel.style.width = "220px";
            [
                ["disabled", "Disabled (Native Sharp)"],
                ["2xScaleHQ.glsl", "2xScaleHQ"],
                ["4xScaleHQ.glsl", "4xScaleHQ"],
                ["sabr-v3.0.glsl", "SABR v3.0"],
                ["crt-easymode.glsl", "CRT EasyMode"],
                ["crt-lottes.glsl", "CRT Lottes"]
            ].forEach(([v, l]) => {
                const o = el("option", "", l);
                o.value = v;
                if (s.display.shader === v) o.selected = true;
                shaderSel.appendChild(o);
            });
            shaderSel.onchange = () => { s.display.shader = shaderSel.value; persist(); };
            addSettingRow(panel, "Video Shader", "Applies EmulatorJS GLSL shader filter during gameplay.", shaderSel);

            const vsSel = el("select", "kyreo-select");
            vsSel.style.width = "160px";
            [["enabled", "Enabled"], ["disabled", "Disabled"]].forEach(([v, l]) => {
                const o = el("option", "", l);
                o.value = v;
                if (s.display.vsync === v) o.selected = true;
                vsSel.appendChild(o);
            });
            vsSel.onchange = () => { s.display.vsync = vsSel.value; persist(); };
            addSettingRow(panel, "Vertical Sync (V-Sync)", "Synchronizes EmulatorJS frames with monitor refresh.", vsSel);
        } else if (state.settingsSection === "audio") {
            panel.appendChild(el("h3", "", "Audio Settings"));
            const volWrap = el("div", "");
            volWrap.style.display = "flex";
            volWrap.style.alignItems = "center";
            volWrap.style.gap = "10px";
            const volRange = el("input", "");
            volRange.type = "range";
            volRange.min = "0";
            volRange.max = "100";
            volRange.value = String(Math.round((s.audio.volume ?? 0.7) * 100));
            const volTxt = el("span", "kyreo-stat-value", `${volRange.value}%`);
            volTxt.style.fontSize = "13px";
            volRange.oninput = () => {
                volTxt.textContent = `${volRange.value}%`;
                s.audio.volume = Number(volRange.value) / 100;
            };
            volRange.onchange = () => persist();
            volWrap.appendChild(volRange);
            volWrap.appendChild(volTxt);
            addSettingRow(panel, "Default Emulator Volume", "Initial audio output level passed via EJS_volume.", volWrap);
        } else if (state.settingsSection === "emulation") {
            panel.appendChild(el("h3", "", "Emulation Core Options"));
            addSettingRow(panel, "Force Legacy mGBA Core (Offline GBA)", "Uses the embedded non-threaded mGBA core that requires zero external CDN requests.", createToggleControl(s.emulation.forceLegacyGba, (val) => {
                s.emulation.forceLegacyGba = val;
                persist();
            }));
            addSettingRow(panel, "Threaded Gambatte Core (GB / GBC)", "Enables SharedArrayBuffer threads for GB/GBC when browser headers allow it.", createToggleControl(s.emulation.threadsGb, (val) => {
                s.emulation.threadsGb = val;
                persist();
            }));

            const ffSel = el("select", "kyreo-select");
            ffSel.style.width = "160px";
            [["2.0", "2.0x"], ["3.0", "3.0x"], ["4.0", "4.0x"], ["8.0", "8.0x"]].forEach(([v, l]) => {
                const o = el("option", "", l);
                o.value = v;
                if (s.emulation.ffRatio === v) o.selected = true;
                ffSel.appendChild(o);
            });
            ffSel.onchange = () => { s.emulation.ffRatio = ffSel.value; persist(); };
            addSettingRow(panel, "Fast-Forward Multiplier", "EmulatorJS fast-forward ratio when toggled in gameplay.", ffSel);

            addSettingRow(panel, "Core Debug Logging", "Enables EJS_DEBUG_XX runtime diagnostics in the player.", createToggleControl(s.emulation.debugMode, (val) => {
                s.emulation.debugMode = val;
                persist();
            }));
        } else if (state.settingsSection === "saves") {
            panel.appendChild(el("h3", "", "Save Management"));
            const slotSel = el("select", "kyreo-select");
            slotSel.style.width = "160px";
            for (let i = 1; i <= 9; i++) {
                const o = el("option", "", `Slot ${i}`);
                o.value = String(i);
                if (String(s.saves.saveStateSlot) === String(i)) o.selected = true;
                slotSel.appendChild(o);
            }
            slotSel.onchange = () => { s.saves.saveStateSlot = slotSel.value; persist(); };
            addSettingRow(panel, "Default Save State Slot", "Slot selected on launch inside EmulatorJS.", slotSel);

            const locSel = el("select", "kyreo-select");
            locSel.style.width = "180px";
            [["browser", "Browser IndexedDB"], ["download", "Prompt File Download"]].forEach(([v, l]) => {
                const o = el("option", "", l);
                o.value = v;
                if (s.saves.saveStateLocation === v) o.selected = true;
                locSel.appendChild(o);
            });
            locSel.onchange = () => { s.saves.saveStateLocation = locSel.value; persist(); };
            addSettingRow(panel, "Save State Location", "Where EmulatorJS stores save states by default.", locSel);

            const syncSel = el("select", "kyreo-select");
            syncSel.style.width = "180px";
            [[10, "Every 10 seconds"], [30, "Every 30 seconds"], [60, "Every 60 seconds"]].forEach(([v, l]) => {
                const o = el("option", "", l);
                o.value = String(v);
                if (Number(s.saves.autoSyncIntervalSec) === v) o.selected = true;
                syncSel.appendChild(o);
            });
            syncSel.onchange = () => { s.saves.autoSyncIntervalSec = Number(syncSel.value); persist(); };
            addSettingRow(panel, "Kyreo SRAM Auto-Sync", "Automatically syncs in-game .sav data to KyreoDB during gameplay.", syncSel);
        } else if (state.settingsSection === "storage") {
            panel.appendChild(el("h3", "", "Local Storage, Backup & Reset"));
            const st = state.storage || { romBytes: 0, artworkBytes: 0, saveBytes: 0, stateBytes: 0, kyreoUsedBytes: 0 };
            addSettingRow(panel, "Storage Breakdown", `ROMs: ${formatBytes(st.romBytes)} · Artwork: ${formatBytes(st.artworkBytes)} · Saves: ${formatBytes(st.saveBytes)} · States: ${formatBytes(st.stateBytes)}`, el("span", "kyreo-stat-value", formatBytes(st.kyreoUsedBytes)));

            const expBtn = el("button", "kyreo-btn kyreo-btn-primary kyreo-btn-sm", "Export Full Backup (.json)");
            expBtn.type = "button";
            expBtn.onclick = async () => {
                expBtn.disabled = true;
                const payload = await global.KyreoDB.exportFullBackup();
                const blob = new Blob([JSON.stringify(payload)], { type: "application/json" });
                const url = URL.createObjectURL(blob);
                const a = document.createElement("a");
                a.href = url;
                a.download = `kyreo-backup-${new Date().toISOString().slice(0, 10)}.kyreo-backup.json`;
                a.click();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
                expBtn.disabled = false;
                setNotice("success", "Full Kyreo library, saves, artwork, and settings exported.");
            };
            addSettingRow(panel, "Export Complete Backup", "Includes all ROMs, metadata, custom artwork, collections, SRAM saves, save states, and settings.", expBtn);

            const impIn = el("input", "sr-only");
            impIn.type = "file";
            impIn.accept = ".json";
            impIn.onchange = async () => {
                if (!impIn.files || !impIn.files[0]) return;
                try {
                    const text = await impIn.files[0].text();
                    const parsed = JSON.parse(text);
                    const res = await global.KyreoDB.importFullBackup(parsed, false);
                    await refreshData();
                    setNotice("success", `Restored ${res.gamesCount} game(s) and ${res.collectionsCount} collection(s).`);
                } catch (err) {
                    setNotice("error", err && err.message ? err.message : "Backup import failed.");
                }
            };
            const impBtn = el("button", "kyreo-btn kyreo-btn-sm", "Restore Backup (.json)");
            impBtn.type = "button";
            impBtn.onclick = () => impIn.click();
            const impWrap = el("div", "");
            impWrap.appendChild(impBtn);
            impWrap.appendChild(impIn);
            addSettingRow(panel, "Restore Backup File", "Validates and merges a Kyreo v1 backup JSON into local IndexedDB.", impWrap);

            const clearBtn = el("button", "kyreo-btn kyreo-btn-danger kyreo-btn-sm", "Clear All Local Data");
            clearBtn.type = "button";
            clearBtn.onclick = () => {
                openConfirmModal(
                    "Erase all Kyreo & EmulatorJS local data?",
                    "This will permanently delete every imported ROM, save file, save state, custom collection, artwork, and setting stored in this browser.",
                    async () => {
                        await global.KyreoDB.clearAllLocalData();
                        state.importQueue = [];
                        await refreshData();
                        setNotice("success", "All local Kyreo data has been cleared.");
                        navigate("home");
                    }
                );
            };
            addSettingRow(panel, "Reset Local Workstation", "Wipes KyreoDB and EmulatorJS browser IndexedDB databases.", clearBtn);
        } else if (state.settingsSection === "metadata") {
            panel.appendChild(el("h3", "", "Metadata & Cover Art Identification"));
            addSettingRow(panel, "Auto-Identify on Import", "Clean filename/header titles and fetch info automatically during import.", createToggleControl(s.metadata.autoIdentify, (val) => {
                s.metadata.autoIdentify = val;
                persist();
            }));
            addSettingRow(panel, "Fetch Online Cover Art", "Queries Libretro Thumbnails by cleaned title & system.", createToggleControl(s.metadata.fetchOnlineCoverArt, (val) => {
                s.metadata.fetchOnlineCoverArt = val;
                persist();
            }));
            addSettingRow(panel, "Fetch Game Summaries", "Queries Wikipedia REST summaries by cleaned title & system.", createToggleControl(s.metadata.fetchOnlineSummary, (val) => {
                s.metadata.fetchOnlineSummary = val;
                persist();
            }));
        } else if (state.settingsSection === "diagnostics") {
            panel.appendChild(el("h3", "", "Performance & Diagnostics"));
            addSettingRow(panel, "Embedded Offline GBA Core", "mGBA legacy WASM data bundled directly in Kyreo.", el("span", "", global.KYREO_EMBEDDED_RAW_ASSETS && global.KYREO_EMBEDDED_RAW_ASSETS["cores/mgba-legacy-wasm.data"] ? "Ready (Offline)" : "Unavailable"));
            addSettingRow(panel, "IndexedDB Persistence", "Browser local database support for ROMs and saves.", el("span", "", typeof indexedDB !== "undefined" ? "Available" : "Unsupported"));
            addSettingRow(panel, "SharedArrayBuffer Threads", "Required only if threaded GB/GBC mode is enabled.", el("span", "", global.crossOriginIsolated ? "Cross-Origin Isolated" : "Single-Thread Mode"));
            addSettingRow(panel, "Native Gzip / ZIP Streams", "DecompressionStream support for runtime assets & ZIP ROMs.", el("span", "", typeof DecompressionStream !== "undefined" ? "Supported" : "Unavailable"));
        } else if (state.settingsSection === "privacy") {
            panel.appendChild(el("h3", "", "Privacy & Local Processing"));
            addSettingRow(panel, "Allow Online Title Lookup", "When disabled, Kyreo operates 100% offline using only local ROM headers and procedural cover cards.", createToggleControl(s.privacy.allowOnlineMetadata, (val) => {
                s.privacy.allowOnlineMetadata = val;
                persist();
            }));
            const note = el("p", "kyreo-card-meta", "ROM binary contents, CRC/SHA hashes, SRAM battery files, and save states are never uploaded anywhere. When online metadata lookup is enabled, only the cleaned game title text and system name are queried against public thumbnail/encyclopedia APIs.");
            panel.appendChild(note);
        }

        shell.appendChild(tabs);
        shell.appendChild(panel);
        root.appendChild(shell);
    }

    function renderAboutView(root) {
        setHeader("About Kyreo", []);
        const box = el("section", "kyreo-panel-box");
        const headerRow = el("div", "kyreo-footer-left");
        const img = el("img", "apexeal-top-logo");
        img.setAttribute("data-apexeal-logo", "true");
        img.alt = "Apexeal Studios";
        headerRow.appendChild(img);
        const hText = el("div", "");
        hText.appendChild(el("h3", "", "KYREO · Play • Explore • Relive"));
        hText.appendChild(el("div", "kyreo-card-meta", "Developed by Apexeal Studios · Beyond Beginnings"));
        headerRow.appendChild(hText);
        box.appendChild(headerRow);

        box.appendChild(el("p", "", "Kyreo is a technical browser-based Game Boy, Game Boy Color, and Game Boy Advance workstation powered by the embedded EmulatorJS runtime, mGBA, and Gambatte cores."));
        box.appendChild(el("p", "kyreo-card-meta", "Supported formats: .gb, .gbc, .gba, and single-ROM .zip archives. All imported games and battery saves remain stored locally in your browser's IndexedDB."));

        const legal = el("div", "kyreo-panel-box");
        legal.appendChild(el("h3", "", "Open-Source Licenses & Attribution"));
        legal.appendChild(el("p", "kyreo-card-meta", "Built on EmulatorJS (GPLv3), mGBA core (MPL-2.0), and Gambatte core (GPLv2). Modified by Apexeal Studios."));
        const links = el("div", "kyreo-panel-actions");
        [
            ["EmulatorJS Upstream", "https://github.com/EmulatorJS/EmulatorJS"],
            ["Apexeal KMLwikEpedia Repo", "https://github.com/Apexeal/KMLwikEpedia"],
            ["Apexeal Emulator Repo", "https://github.com/Apexeal/emulator-website"]
        ].forEach(([label, href]) => {
            const a = el("a", "kyreo-btn kyreo-btn-sm", label);
            a.href = href;
            a.target = "_blank";
            a.rel = "noopener noreferrer";
            links.appendChild(a);
        });
        legal.appendChild(links);

        root.appendChild(box);
        root.appendChild(legal);
        global.KyreoLogo?.applyBrandingLogos();
    }

    function openConfirmModal(titleText, messageText, onConfirm) {
        const backdrop = document.getElementById("kyreoModalBackdrop");
        const titleEl = document.getElementById("kyreoModalTitle");
        const bodyEl = document.getElementById("kyreoModalBody");
        const footEl = document.getElementById("kyreoModalFooter");
        if (!backdrop || !titleEl || !bodyEl || !footEl) return;

        titleEl.textContent = titleText;
        bodyEl.innerHTML = "";
        footEl.innerHTML = "";
        bodyEl.appendChild(el("p", "", messageText));

        const cancelBtn = el("button", "kyreo-btn", "Cancel");
        cancelBtn.type = "button";
        cancelBtn.onclick = () => backdrop.classList.add("is-hidden");

        const confirmBtn = el("button", "kyreo-btn kyreo-btn-danger", "Confirm Delete");
        confirmBtn.type = "button";
        confirmBtn.onclick = async () => {
            backdrop.classList.add("is-hidden");
            await onConfirm();
        };

        footEl.appendChild(cancelBtn);
        footEl.appendChild(confirmBtn);
        backdrop.classList.remove("is-hidden");
    }

    function openOnboarding(force) {
        if (!force && state.onboardingOpen === false) return;
        state.onboardingOpen = true;
        state.onboardingStep = 0;
        renderOnboardingStep();
    }

    function renderOnboardingStep() {
        const backdrop = document.getElementById("kyreoModalBackdrop");
        const titleEl = document.getElementById("kyreoModalTitle");
        const bodyEl = document.getElementById("kyreoModalBody");
        const footEl = document.getElementById("kyreoModalFooter");
        if (!backdrop || !titleEl || !bodyEl || !footEl) return;

        bodyEl.innerHTML = "";
        footEl.innerHTML = "";

        const steps = [
            {
                title: "Welcome to Kyreo",
                build: () => {
                    const row = el("div", "kyreo-footer-left");
                    const img = el("img", "apexeal-top-logo");
                    img.setAttribute("data-apexeal-logo", "true");
                    row.appendChild(img);
                    row.appendChild(el("div", "", "Apexeal Studios · Beyond Beginnings"));
                    bodyEl.appendChild(row);
                    bodyEl.appendChild(el("p", "", "Kyreo is your local browser workstation for Game Boy, Game Boy Color, and Game Boy Advance ROMs powered by EmulatorJS."));
                    bodyEl.appendChild(el("p", "kyreo-card-meta", "Start by importing your own .gb, .gbc, or .gba ROM files. Your library begins completely clean."));
                }
            },
            {
                title: "Controls & Local Storage",
                build: () => {
                    bodyEl.appendChild(el("p", "", "Default keyboard mapping: D-Pad = Arrow Keys · A = X · B = Z · L = Q · R = E · Start = Enter · Select = V. Gamepads and touch controls work automatically."));
                    bodyEl.appendChild(el("p", "kyreo-card-meta", "ROMs, artwork, and saves are stored inside this browser's IndexedDB. Export full JSON backups anytime under Settings -> Storage & Data."));
                }
            },
            {
                title: "Metadata & Privacy Preference",
                build: () => {
                    bodyEl.appendChild(el("p", "", "During ROM import, Kyreo can optionally look up box art and short summaries using only the cleaned game title and system name."));
                    addSettingRow(bodyEl, "Enable Online Title & Artwork Lookup", "ROM binary data is never uploaded anywhere.", createToggleControl(state.settings.privacy.allowOnlineMetadata, async (val) => {
                        state.settings.privacy.allowOnlineMetadata = val;
                        state.settings = await global.KyreoDB.saveSettings(state.settings);
                    }));
                }
            }
        ];

        const cur = steps[state.onboardingStep];
        titleEl.textContent = `${cur.title} (${state.onboardingStep + 1}/${steps.length})`;
        cur.build();

        const skipBtn = el("button", "kyreo-btn", "Skip");
        skipBtn.type = "button";
        skipBtn.onclick = finishOnboarding;

        footEl.appendChild(skipBtn);

        if (state.onboardingStep < steps.length - 1) {
            const nextBtn = el("button", "kyreo-btn kyreo-btn-primary", "Next");
            nextBtn.type = "button";
            nextBtn.onclick = () => {
                state.onboardingStep++;
                renderOnboardingStep();
            };
            footEl.appendChild(nextBtn);
        } else {
            const doneBtn = el("button", "kyreo-btn kyreo-btn-primary", "Enter Kyreo");
            doneBtn.type = "button";
            doneBtn.onclick = finishOnboarding;
            footEl.appendChild(doneBtn);
        }

        backdrop.classList.remove("is-hidden");
        global.KyreoLogo?.applyBrandingLogos();
    }

    async function finishOnboarding() {
        state.onboardingOpen = false;
        document.getElementById("kyreoModalBackdrop")?.classList.add("is-hidden");
        await global.KyreoDB.setMetaFlag("onboardingCompleted", true);
    }

    async function startGameplay(game, options) {
        const shell = document.getElementById("kyreoShell");
        const overlay = document.getElementById("kyreoGameplayOverlay");
        if (!shell || !overlay) return;

        shell.classList.add("is-hidden");
        overlay.classList.add("is-active");
        await global.KyreoEmulatorBridge.launchGame(game, state.settings, {
            initialStateBytes: options && options.initialStateBytes ? options.initialStateBytes : null
        });
    }

    function renderView() {
        const root = document.getElementById("kyreoViewBody");
        if (!root) return;
        root.innerHTML = "";
        renderNoticeBanner(root);

        switch (state.view) {
            case "library":
                renderLibraryView(root, { title: "Game Library" });
                break;
            case "import":
                renderImportView(root);
                break;
            case "collections":
                renderCollectionsView(root);
                break;
            case "collection":
                renderSingleCollectionView(root);
                break;
            case "favorites":
                renderLibraryView(root, {
                    title: "Favorites",
                    baseList: state.games.filter((g) => g.favorite),
                    emptyTitle: "No favorite games yet",
                    emptyMessage: "Click the star icon on any game card to pin it to Favorites."
                });
                break;
            case "recent":
                renderLibraryView(root, {
                    title: "Recently Played",
                    baseList: state.games.filter((g) => g.lastPlayed > 0).sort((a, b) => b.lastPlayed - a.lastPlayed),
                    emptyTitle: "No play history yet",
                    emptyMessage: "Launch a game from your library and your recently played sessions will appear here."
                });
                break;
            case "details":
                renderDetailsView(root);
                break;
            case "settings":
                renderSettingsView(root);
                break;
            case "about":
                renderAboutView(root);
                break;
            case "home":
            default:
                renderHomeView(root);
                break;
        }
    }

    async function onEnterFromCloak(targetRoute) {
        try {
            await refreshData();
        } catch {
            state.settings = state.settings || global.KyreoDB.mergeSettings(null);
        }
        applyRouteToken(targetRoute || state.view || "home");
        state.sortBy = state.settings.general.defaultSort || "title-asc";
        syncNavHighlight();
        renderView();
        await global.KyreoLogo?.applyBrandingLogos();
    }

    async function init() {
        try {
            await refreshData();
        } catch {
            state.settings = global.KyreoDB.mergeSettings(null);
        }
        state.sortBy = state.settings.general.defaultSort || "title-asc";
        syncNavHighlight();
        renderView();
        await global.KyreoLogo?.applyBrandingLogos();

        document.querySelectorAll(".kyreo-nav-item").forEach((btn) => {
            btn.addEventListener("click", () => {
                if (btn.dataset.view) navigate(btn.dataset.view);
            });
        });

        document.getElementById("kyreoReturnCloakBtn")?.addEventListener("click", () => {
            global.KyreoCloak?.returnToCloak();
        });
        document.getElementById("kyreoMobileNavBtn")?.addEventListener("click", () => {
            document.getElementById("kyreoSidebar")?.classList.toggle("is-open");
        });

        document.getElementById("kyreoModalClose")?.addEventListener("click", () => {
            document.getElementById("kyreoModalBackdrop")?.classList.add("is-hidden");
        });

        global.addEventListener("keydown", async (e) => {
            if (!state.listeningKeyId) return;
            e.preventDefault();
            e.stopPropagation();
            const keyName = normalizeKeyNameForEjs(e);
            state.settings.controls.keyboard[state.listeningKeyId] = keyName;
            state.listeningKeyId = null;
            state.settings = await global.KyreoDB.saveSettings(state.settings);
            renderView();
        });

        global.addEventListener("dragover", (e) => {
            if (document.body.classList.contains("mode-cloak")) return;
            if (document.getElementById("kyreoGameplayOverlay")?.classList.contains("is-active")) return;
            e.preventDefault();
        });
        global.addEventListener("drop", (e) => {
            if (document.body.classList.contains("mode-cloak")) return;
            if (document.getElementById("kyreoGameplayOverlay")?.classList.contains("is-active")) return;
            if (state.view === "import") return;
            if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                e.preventDefault();
                navigate("import");
                handleRomFilesSelected(e.dataTransfer.files);
            }
        });
    }

    global.KyreoApp = { init, navigate, onEnterFromCloak };
    document.addEventListener("DOMContentLoaded", init);
})(window);
