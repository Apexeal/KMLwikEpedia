// Decodes the embedded Apexeal Studios PNG hex asset and produces a Kyreo purple variant locally.
(function (global) {
    "use strict";

    let cachedOriginalUrl = null;
    let cachedPurpleUrl = null;
    let purplePromise = null;

    function hexToUint8Array(hex) {
        const len = Math.floor(hex.length / 2);
        const bytes = new Uint8Array(len);
        for (let i = 0; i < len; i++) {
            bytes[i] = parseInt(hex.substr(i * 2, 2), 16);
        }
        return bytes;
    }

    function getOriginalLogoUrl() {
        if (cachedOriginalUrl) return cachedOriginalUrl;
        const hex = global.KYREO_APEXEAL_LOGO_HEX;
        if (!hex) return "";
        const bytes = hexToUint8Array(hex);
        const blob = new Blob([bytes], { type: "image/png" });
        cachedOriginalUrl = URL.createObjectURL(blob);
        return cachedOriginalUrl;
    }

    function rgbToHsl(r, g, b) {
        r /= 255;
        g /= 255;
        b /= 255;
        const max = Math.max(r, g, b);
        const min = Math.min(r, g, b);
        let h = 0;
        let s = 0;
        const l = (max + min) / 2;
        if (max !== min) {
            const d = max - min;
            s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
            switch (max) {
                case r:
                    h = (g - b) / d + (g < b ? 6 : 0);
                    break;
                case g:
                    h = (b - r) / d + 2;
                    break;
                case b:
                    h = (r - g) / d + 4;
                    break;
            }
            h /= 6;
        }
        return [h, s, l];
    }

    function hslToRgb(h, s, l) {
        if (s === 0) {
            const v = Math.round(l * 255);
            return [v, v, v];
        }
        const hue2rgb = (p, q, t) => {
            if (t < 0) t += 1;
            if (t > 1) t -= 1;
            if (t < 1 / 6) return p + (q - p) * 6 * t;
            if (t < 1 / 2) return q;
            if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
            return p;
        };
        const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
        const p = 2 * l - q;
        return [
            Math.round(hue2rgb(p, q, h + 1 / 3) * 255),
            Math.round(hue2rgb(p, q, h) * 255),
            Math.round(hue2rgb(p, q, h - 1 / 3) * 255)
        ];
    }

    function buildPurpleLogoUrl() {
        if (cachedPurpleUrl) return Promise.resolve(cachedPurpleUrl);
        if (purplePromise) return purplePromise;

        purplePromise = new Promise((resolve) => {
            const origUrl = getOriginalLogoUrl();
            if (!origUrl) {
                resolve("");
                return;
            }
            const img = new Image();
            img.onload = () => {
                try {
                    const size = 256;
                    const canvas = document.createElement("canvas");
                    canvas.width = size;
                    canvas.height = size;
                    const ctx = canvas.getContext("2d", { willReadFrequently: true });
                    if (!ctx) {
                        resolve(origUrl);
                        return;
                    }
                    ctx.clearRect(0, 0, size, size);
                    ctx.drawImage(img, 0, 0, size, size);
                    const imageData = ctx.getImageData(0, 0, size, size);
                    const data = imageData.data;

                    for (let i = 0; i < data.length; i += 4) {
                        const a = data[i + 3];
                        if (a < 8) continue;
                        const r = data[i];
                        const g = data[i + 1];
                        const b = data[i + 2];
                        const [, sat, lum] = rgbToHsl(r, g, b);

                        // Shift teal/cyan and mid-tone accents into Kyreo purple while retaining highlights.
                        const targetHue = 272 / 360;
                        let targetSat = Math.max(0.76, sat);
                        let targetLum = lum;

                        if (lum > 0.88 && sat < 0.25) {
                            targetSat = 0.62;
                            targetLum = 0.86;
                        } else if (lum < 0.16) {
                            targetSat = 0.82;
                            targetLum = 0.26 + lum * 0.65;
                        } else {
                            targetSat = 0.86;
                            targetLum = Math.min(0.78, Math.max(0.36, lum * 1.05));
                        }

                        const [nr, ng, nb] = hslToRgb(targetHue, targetSat, targetLum);
                        data[i] = nr;
                        data[i + 1] = ng;
                        data[i + 2] = nb;
                    }

                    ctx.putImageData(imageData, 0, 0);
                    canvas.toBlob((blob) => {
                        if (blob) {
                            cachedPurpleUrl = URL.createObjectURL(blob);
                            resolve(cachedPurpleUrl);
                        } else {
                            resolve(origUrl);
                        }
                    }, "image/png");
                } catch {
                    resolve(origUrl);
                }
            };
            img.onerror = () => resolve(origUrl);
            img.src = origUrl;
        });

        return purplePromise;
    }

    async function applyBrandingLogos() {
        const url = await buildPurpleLogoUrl();
        if (!url) return "";
        const nodes = document.querySelectorAll("[data-apexeal-logo]");
        nodes.forEach((node) => {
            if (node.tagName === "IMG") {
                node.src = url;
            }
        });
        return url;
    }

    global.KyreoLogo = {
        getOriginalLogoUrl,
        getPurpleLogoUrl: buildPurpleLogoUrl,
        applyBrandingLogos
    };
})(window);
