// Local binary validation, ROM header parsing, CRC32/SHA-1 hashing, and optional ZIP ROM extraction.
(function (global) {
    "use strict";

    const VALID_EXTENSIONS = ["gb", "gbc", "gba"];
    const MAX_ROM_BYTES = 64 * 1024 * 1024;
    const MIN_ROM_BYTES = 512;

    const CRC_TABLE = (() => {
        const table = new Uint32Array(256);
        for (let i = 0; i < 256; i++) {
            let c = i;
            for (let k = 0; k < 8; k++) {
                c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
            }
            table[i] = c >>> 0;
        }
        return table;
    })();

    function computeCrc32(bytes) {
        let crc = 0xffffffff;
        for (let i = 0; i < bytes.length; i++) {
            crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
        }
        return ((crc ^ 0xffffffff) >>> 0).toString(16).padStart(8, "0").toUpperCase();
    }

    async function computeSha1(arrayBuffer) {
        if (global.crypto && global.crypto.subtle) {
            const digest = await global.crypto.subtle.digest("SHA-1", arrayBuffer);
            return Array.from(new Uint8Array(digest))
                .map((b) => b.toString(16).padStart(2, "0"))
                .join("")
                .toUpperCase();
        }
        return "";
    }

    function readAscii(bytes, start, end) {
        let out = "";
        for (let i = start; i < end && i < bytes.length; i++) {
            const ch = bytes[i];
            if (ch === 0) break;
            if (ch >= 32 && ch <= 126) {
                out += String.fromCharCode(ch);
            }
        }
        return out.trim();
    }

    function cleanDisplayTitle(fileName, headerTitle) {
        const base = fileName.replace(/\.[^.]+$/, "");
        let cleaned = base
            .replace(/\[[^\]]*\]/g, " ")
            .replace(/\([^)]*\)/g, " ")
            .replace(/_/g, " ")
            .replace(/\s+/g, " ")
            .trim();
        if (!cleaned && headerTitle) cleaned = headerTitle;
        if (!cleaned) cleaned = "Untitled ROM";
        return cleaned;
    }

    function validateGbaHeader(bytes) {
        if (bytes.length < 0xc0) return { valid: false, reason: "File is too small for a Game Boy Advance ROM." };
        const fixed = bytes[0xb2];
        let chk = 0;
        for (let i = 0xa0; i <= 0xbc; i++) {
            chk = (chk - bytes[i]) & 0xff;
        }
        chk = (chk - 0x19) & 0xff;
        const headerChecksumValid = chk === bytes[0xbd] && fixed === 0x96;
        const headerTitle = readAscii(bytes, 0xa0, 0xac);
        const gameCode = readAscii(bytes, 0xac, 0xb0);
        return {
            valid: fixed === 0x96 || bytes.length >= 16384,
            headerChecksumValid,
            headerTitle,
            gameCode
        };
    }

    function validateGbHeader(bytes, ext) {
        if (bytes.length < 0x150) return { valid: false, reason: "File is too small for a Game Boy ROM." };
        const hasNintendoLogo =
            bytes[0x104] === 0xce &&
            bytes[0x105] === 0xed &&
            bytes[0x106] === 0x66 &&
            bytes[0x107] === 0x66;
        let chk = 0;
        for (let i = 0x134; i <= 0x14c; i++) {
            chk = (chk - bytes[i] - 1) & 0xff;
        }
        const headerChecksumValid = chk === bytes[0x14d];
        const cgbFlag = bytes[0x143];
        const isCgb = cgbFlag === 0x80 || cgbFlag === 0xc0 || ext === "gbc";
        const titleEnd = cgbFlag === 0x80 || cgbFlag === 0xc0 ? 0x143 : 0x144;
        const headerTitle = readAscii(bytes, 0x134, titleEnd);
        return {
            valid: hasNintendoLogo || headerChecksumValid || bytes.length >= 16384,
            headerChecksumValid,
            headerTitle,
            gameCode: isCgb ? "CGB" : "DMG",
            detectedSystem: isCgb ? "gbc" : "gb"
        };
    }

    async function extractRomFromZip(arrayBuffer) {
        const view = new DataView(arrayBuffer);
        const bytes = new Uint8Array(arrayBuffer);
        // Locate End of Central Directory (PK\x05\x06)
        let eocdOffset = -1;
        for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
            if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 0x05 && bytes[i + 3] === 0x06) {
                eocdOffset = i;
                break;
            }
        }
        if (eocdOffset < 0) {
            throw new Error("ZIP archive directory could not be read.");
        }
        const totalEntries = view.getUint16(eocdOffset + 10, true);
        let cdOffset = view.getUint32(eocdOffset + 16, true);
        for (let idx = 0; idx < totalEntries; idx++) {
            if (cdOffset + 46 > bytes.length) break;
            if (view.getUint32(cdOffset, true) !== 0x02014b50) break;
            const compression = view.getUint16(cdOffset + 10, true);
            const compSize = view.getUint32(cdOffset + 20, true);
            const nameLen = view.getUint16(cdOffset + 28, true);
            const extraLen = view.getUint16(cdOffset + 30, true);
            const commentLen = view.getUint16(cdOffset + 32, true);
            const localOffset = view.getUint32(cdOffset + 42, true);
            const entryName = new TextDecoder().decode(bytes.subarray(cdOffset + 46, cdOffset + 46 + nameLen));
            cdOffset += 46 + nameLen + extraLen + commentLen;

            const ext = entryName.split(".").pop().toLowerCase();
            if (!VALID_EXTENSIONS.includes(ext)) continue;

            if (view.getUint32(localOffset, true) !== 0x04034b50) {
                throw new Error("Corrupted local file header in ZIP.");
            }
            const lfNameLen = view.getUint16(localOffset + 26, true);
            const lfExtraLen = view.getUint16(localOffset + 28, true);
            const dataStart = localOffset + 30 + lfNameLen + lfExtraLen;
            const compressedSlice = bytes.subarray(dataStart, dataStart + compSize);

            if (compression === 0) {
                return {
                    fileName: entryName.split("/").pop(),
                    buffer: compressedSlice.slice().buffer
                };
            }
            if (compression === 8 && typeof DecompressionStream !== "undefined") {
                const ds = new DecompressionStream("deflate-raw");
                const stream = new Blob([compressedSlice]).stream().pipeThrough(ds);
                const outBuf = await new Response(stream).arrayBuffer();
                return {
                    fileName: entryName.split("/").pop(),
                    buffer: outBuf
                };
            }
            throw new Error(`Unsupported ZIP compression method (${compression}) for ${entryName}.`);
        }
        throw new Error("No .gb, .gbc, or .gba ROM found inside the ZIP archive.");
    }

    async function parseRomFile(file) {
        if (!file) throw new Error("No file selected.");
        const originalName = file.name || "rom.gba";
        const origExt = originalName.split(".").pop().toLowerCase();

        if (file.size < MIN_ROM_BYTES) {
            throw new Error("File is too small to be a valid ROM.");
        }
        if (file.size > MAX_ROM_BYTES) {
            throw new Error("ROM file exceeds the 64 MB per-file browser safety limit.");
        }

        let effectiveName = originalName;
        let buffer = await file.arrayBuffer();

        if (origExt === "zip") {
            const extracted = await extractRomFromZip(buffer);
            effectiveName = extracted.fileName;
            buffer = extracted.buffer;
        } else if (!VALID_EXTENSIONS.includes(origExt)) {
            throw new Error(`Unsupported file extension ".${origExt}". Kyreo supports .gb, .gbc, .gba (or zipped single ROMs).`);
        }

        const ext = effectiveName.split(".").pop().toLowerCase();
        const bytes = new Uint8Array(buffer);
        let system = ext;
        let core = ext === "gba" ? "gba" : "gb";
        let headerInfo;

        if (ext === "gba") {
            headerInfo = validateGbaHeader(bytes);
            if (!headerInfo.valid) {
                throw new Error(headerInfo.reason || "Invalid Game Boy Advance ROM header.");
            }
            system = "gba";
            core = "gba";
        } else {
            headerInfo = validateGbHeader(bytes, ext);
            if (!headerInfo.valid) {
                throw new Error(headerInfo.reason || "Invalid Game Boy ROM header.");
            }
            system = headerInfo.detectedSystem || (ext === "gbc" ? "gbc" : "gb");
            core = "gb";
        }

        const [crc32, sha1] = await Promise.all([
            Promise.resolve(computeCrc32(bytes)),
            computeSha1(buffer)
        ]);

        return {
            fileName: effectiveName,
            romSize: buffer.byteLength,
            buffer,
            system,
            core,
            headerTitle: headerInfo.headerTitle || "",
            gameCode: headerInfo.gameCode || "",
            headerChecksumValid: !!headerInfo.headerChecksumValid,
            cleanTitle: cleanDisplayTitle(effectiveName, headerInfo.headerTitle),
            crc32,
            sha1
        };
    }

    global.KyreoRomParser = {
        VALID_EXTENSIONS,
        parseRomFile,
        cleanDisplayTitle,
        computeCrc32
    };
})(window);
