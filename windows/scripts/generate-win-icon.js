'use strict';

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

// Generates JuiceMD Option A ("Fresh Citrus Doc") Windows multi-size .ico or optional PNG preview
const outPath = process.argv[2] || path.join(__dirname, '..', 'build', 'icon.ico');
const previewSize = process.argv[3] ? Number(process.argv[3]) : null;

function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
}
function clamp01(v) {
    return v < 0 ? 0 : (v > 1 ? 1 : v);
}
function mix(a, b, t) {
    return a + (b - a) * t;
}
function blendOver(dst, r, g, b, a) {
    const srcA = clamp01(a);
    if (srcA <= 0) return;
    const invA = 1 - srcA;
    dst[0] = r * srcA + dst[0] * invA;
    dst[1] = g * srcA + dst[1] * invA;
    dst[2] = b * srcA + dst[2] * invA;
    dst[3] = srcA + dst[3] * invA;
}

function aaAlpha(dist, aa) {
    return clamp01(0.5 - dist / aa);
}

// Signed distance primitives (in 0..128 coordinate space)
function sdRoundBox(px, py, cx, cy, hw, hh, r) {
    const dx = Math.abs(px - cx) - (hw - r);
    const dy = Math.abs(py - cy) - (hh - r);
    return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
}

function sdSegment(px, py, ax, ay, bx, by) {
    const pax = px - ax;
    const pay = py - ay;
    const bax = bx - ax;
    const baya = by - ay;
    const denom = bax * bax + baya * baya;
    const h = denom > 0 ? clamp01((pax * bax + pay * baya) / denom) : 0;
    return Math.hypot(pax - bax * h, pay - baya * h);
}

// Distance to circular arc centered at (cx, cy) with radius R from angle a1..a2 (radians, a1 <= a2, span <= 2*PI)
function sdArc(px, py, cx, cy, R, a1, a2) {
    const dx = px - cx;
    const dy = py - cy;
    let ang = Math.atan2(dy, dx);
    // Normalize relative to a1 into [0, 2*PI)
    let rel = (ang - a1) % (Math.PI * 2);
    if (rel < 0) rel += Math.PI * 2;
    const span = a2 - a1;
    if (rel <= span) {
        return Math.abs(Math.hypot(dx, dy) - R);
    }
    const p1x = cx + Math.cos(a1) * R;
    const p1y = cy + Math.sin(a1) * R;
    const p2x = cx + Math.cos(a2) * R;
    const p2y = cy + Math.sin(a2) * R;
    return Math.min(Math.hypot(px - p1x, py - p1y), Math.hypot(px - p2x, py - p2y));
}

// Signed distance to rounded annular citrus wedge centered at (cx, cy)
function sdWedge(px, py, cx, cy, centerAngleRad, halfAngleRad, rIn, rOut, roundR) {
    const vx = px - cx;
    const vy = py - cy;
    const ca = Math.cos(-centerAngleRad);
    const sa = Math.sin(-centerAngleRad);
    const lx = vx * ca - vy * sa;
    const ay = Math.abs(vx * sa + vy * ca);

    // Offset slightly inward by roundR so outer corner radius stays crisp
    const effHalf = Math.max(0.05, halfAngleRad - roundR / ((rIn + rOut) * 0.5));
    const effIn = rIn + roundR;
    const effOut = rOut - roundR;
    const c = Math.cos(effHalf);
    const s = Math.sin(effHalf);
    const r = Math.hypot(lx, ay);

    let d;
    if (lx > 0 && ay * c <= lx * s) {
        d = Math.max(effIn - r, r - effOut);
    } else {
        const proj = clamp(lx * c + ay * s, effIn, effOut);
        d = Math.hypot(lx - c * proj, ay - s * proj);
    }
    return d - roundR;
}

// Signed distance to vertical ribbon [84..96, y=25..45] with bottom V-notch at (90, 40)
function sdBookmarkRibbon(px, py) {
    // Base box [84..96] x [25..45] minus inverted triangle at bottom (84,45)-(90,40)-(96,45)
    const dBox = sdRoundBox(px, py, 90, 35, 6, 10, 0);
    // Distance outside bottom notch triangle: notch edge line y <= 40 + (5/6)*|px - 90|
    const notchLineY = 40 + (5 / 6) * Math.abs(px - 90);
    // Signed distance perpendicular to diagonal slope (5, +-6)
    const slopeNorm = Math.hypot(5, 6);
    const dNotchCut = ((py - notchLineY) * 6) / slopeNorm;
    return Math.max(dBox, dNotchCut);
}

// Geometric isotropic SDF stroke typography in box origin (x, y) scaled uniformly by height h
function sdGlyphChar(px, py, ch, x, y, w, h) {
    const nx = (px - x) / h;
    const ny = (py - y) / h;
    const rw = w / h;
    let d = 1e6;
    switch (ch) {
        case 'J':
            d = Math.min(
                sdSegment(nx, ny, rw * 0.78, 0.12, rw * 0.78, 0.64),
                sdArc(nx, ny, rw * 0.45, 0.64, rw * 0.33, 0, Math.PI)
            );
            break;
        case 'U':
            d = Math.min(
                sdSegment(nx, ny, rw * 0.18, 0.12, rw * 0.18, 0.62),
                sdSegment(nx, ny, rw * 0.82, 0.12, rw * 0.82, 0.62),
                sdArc(nx, ny, rw * 0.50, 0.62, rw * 0.32, 0, Math.PI)
            );
            break;
        case 'I':
            d = sdSegment(nx, ny, rw * 0.50, 0.12, rw * 0.50, 0.88);
            break;
        case 'C':
            d = sdArc(nx, ny, rw * 0.56, 0.50, 0.38, 0.70, Math.PI * 2 - 0.70);
            break;
        case 'E':
            d = Math.min(
                sdSegment(nx, ny, rw * 0.20, 0.12, rw * 0.20, 0.88),
                sdSegment(nx, ny, rw * 0.20, 0.12, rw * 0.84, 0.12),
                sdSegment(nx, ny, rw * 0.20, 0.50, rw * 0.74, 0.50),
                sdSegment(nx, ny, rw * 0.20, 0.88, rw * 0.84, 0.88)
            );
            break;
        case 'M':
            d = Math.min(
                sdSegment(nx, ny, rw * 0.14, 0.88, rw * 0.14, 0.12),
                sdSegment(nx, ny, rw * 0.14, 0.12, rw * 0.50, 0.62),
                sdSegment(nx, ny, rw * 0.50, 0.62, rw * 0.86, 0.12),
                sdSegment(nx, ny, rw * 0.86, 0.12, rw * 0.86, 0.88)
            );
            break;
        case 'D':
            d = Math.min(
                sdSegment(nx, ny, rw * 0.18, 0.12, rw * 0.18, 0.88),
                sdSegment(nx, ny, rw * 0.18, 0.12, rw * 0.44, 0.12),
                sdSegment(nx, ny, rw * 0.18, 0.88, rw * 0.44, 0.88),
                sdArc(nx, ny, rw * 0.44, 0.50, 0.38, -Math.PI * 0.5, Math.PI * 0.5)
            );
            break;
    }
    return d * h;
}

function sdTextString(px, py, specs, strokeHalf) {
    let minD = 1e6;
    for (const [ch, gx, gy, gw, gh] of specs) {
        if (px < gx - 2 || px > gx + gw + 2 || py < gy - 2 || py > gy + gh + 2) continue;
        const d = sdGlyphChar(px, py, ch, gx, gy, gw, gh) - strokeHalf;
        if (d < minD) minD = d;
    }
    return minD;
}

const JUICE_SPECS = [
    ['J', 46.8, 38.0, 5.2, 7.8],
    ['U', 53.0, 38.0, 5.4, 7.8],
    ['I', 59.4, 38.0, 2.0, 7.8],
    ['C', 62.2, 38.0, 5.4, 7.8],
    ['E', 68.3, 38.0, 5.0, 7.8]
];

const MD_SPECS = [
    ['M', 80.2, 93.0, 7.0, 7.6],
    ['D', 88.2, 93.0, 6.4, 7.6]
];

const WEDGE_ANGLES = [
    -Math.PI / 3,
    0,
    Math.PI / 3,
    (2 * Math.PI) / 3,
    Math.PI,
    (-2 * Math.PI) / 3
];

function renderIconRGBA(size) {
    const s = size;
    const u = s / 128;
    const aa = Math.max(0.7, 1.0 / Math.max(1, s / 64)); // in SVG 0..128 coords: aaUnit = aa / u
    const aaU = aa / u;
    const buf = Buffer.alloc(s * s * 4);
    const pixel = new Float64Array(4);

    for (let y = 0; y < s; y++) {
        const py = (y + 0.5) / u;
        const bgT = clamp01((py - 8) / 112);
        const pageT = clamp01((py - 25) / 83);
        const pillT = clamp01((py - 35) / 14);
        const ribT = clamp01((py - 25) / 20);

        for (let x = 0; x < s; x++) {
            const px = (x + 0.5) / u;
            pixel[0] = 0;
            pixel[1] = 0;
            pixel[2] = 0;
            pixel[3] = 0;

            // 1. Subtle outer shadow + carbon squircle background
            const shadowDist = sdRoundBox(px, py - 2.2, 64, 64, 56, 56, 26);
            if (shadowDist < 4.5) {
                const sa = clamp01(1 - (shadowDist + 1.2) / 5.7) * 0.34;
                if (sa > 0) blendOver(pixel, 0, 0, 0, sa);
            }

            const bgDist = sdRoundBox(px, py, 64, 64, 56, 56, 26);
            const bgCov = aaAlpha(bgDist, aaU);
            if (bgCov > 0) {
                let br, bg, bb;
                if (bgT < 0.55) {
                    const k = bgT / 0.55;
                    br = mix(0.180, 0.110, k) * 255;
                    bg = mix(0.204, 0.125, k) * 255;
                    bb = mix(0.251, 0.155, k) * 255;
                } else {
                    const k = (bgT - 0.55) / 0.45;
                    br = mix(0.110, 0.067, k) * 255;
                    bg = mix(0.125, 0.078, k) * 255;
                    bb = mix(0.155, 0.098, k) * 255;
                }
                blendOver(pixel, br, bg, bb, bgCov);

                // Subtle rim highlight inside squircle
                const rimW = 1.2;
                if (bgDist > -rimW && bgDist <= 0.5) {
                    const rimCov = clamp01(1 - Math.abs(bgDist + rimW * 0.35) / (rimW * 0.7)) * bgCov * 0.16;
                    blendOver(pixel, 255, 255, 255, rimCov);
                }

                // 2. Citrus Wheel peeking top-left behind document
                if (px < 66 && py < 67) {
                    const cShDist = Math.hypot(px - 38, py - 42) - 22;
                    if (cShDist < 4.5) {
                        const csa = clamp01(1 - (cShDist + 1) / 5.5) * 0.38 * bgCov;
                        if (csa > 0) blendOver(pixel, 0, 0, 0, csa);
                    }

                    const dWheel = Math.hypot(px - 38, py - 39);
                    const rindCov = aaAlpha(dWheel - 22, aaU) * bgCov;
                    if (rindCov > 0) {
                        blendOver(pixel, 255, 120, 24, rindCov); // #ff7818
                    }
                    const pithCov = aaAlpha(dWheel - 19, aaU) * bgCov;
                    if (pithCov > 0) {
                        blendOver(pixel, 255, 244, 223, pithCov); // #fff4df
                    }

                    if (dWheel > 2.4 && dWheel < 18.5) {
                        let minWedge = 1e6;
                        for (const ang of WEDGE_ANGLES) {
                            const dw = sdWedge(px, py, 38, 39, ang, (24 * Math.PI) / 180, 4.2, 16.6, 1.1);
                            if (dw < minWedge) minWedge = dw;
                        }
                        const wCov = aaAlpha(minWedge, aaU) * bgCov;
                        if (wCov > 0) {
                            const ot = clamp01(((px - 18) + (py - 18)) / 76);
                            blendOver(
                                pixel,
                                255,
                                mix(0.722, 0.384, ot) * 255,
                                mix(0.180, 0.078, ot) * 255,
                                wCov
                            );
                        }
                    }

                    const dotCov = aaAlpha(dWheel - 2.2, aaU) * bgCov;
                    if (dotCov > 0) {
                        blendOver(pixel, 255, 244, 223, dotCov);
                    }
                }

                // 3. Elevated Paper Document Sheet [x 33..104, y 25..108]
                const pShDist = sdRoundBox(px, py - 4, 68.5, 66.5, 35.5, 41.5, 10);
                if (pShDist < 6.5) {
                    const psa = clamp01(1 - (pShDist + 1.5) / 8.0) * 0.40 * bgCov;
                    if (psa > 0) blendOver(pixel, 0, 0, 0, psa);
                }

                const pageDist = sdRoundBox(px, py, 68.5, 66.5, 35.5, 41.5, 10);
                const pageCov = aaAlpha(pageDist, aaU) * bgCov;
                if (pageCov > 0) {
                    blendOver(
                        pixel,
                        mix(1.0, 0.925, pageT) * 255,
                        mix(1.0, 0.941, pageT) * 255,
                        mix(1.0, 0.961, pageT) * 255,
                        pageCov
                    );

                    // Bookmark Ribbon
                    const ribDist = sdBookmarkRibbon(px, py);
                    const ribCov = aaAlpha(ribDist, aaU) * pageCov;
                    if (ribCov > 0) {
                        blendOver(
                            pixel,
                            mix(1.0, 0.918, ribT) * 255,
                            mix(0.478, 0.310, ribT) * 255,
                            mix(0.141, 0.055, ribT) * 255,
                            ribCov
                        );
                    }

                    // Prominent Orange JUICE Brand Pill [x 42..78, y 35..49]
                    const pillDist = sdRoundBox(px, py, 60, 42, 18, 7, 4.2);
                    const pillCov = aaAlpha(pillDist, aaU) * pageCov;
                    if (pillCov > 0) {
                        blendOver(
                            pixel,
                            mix(1.0, 0.961, pillT) * 255,
                            mix(0.529, 0.365, pillT) * 255,
                            mix(0.141, 0.075, pillT) * 255,
                            pillCov
                        );
                        if (s >= 24) {
                            const jTextDist = sdTextString(px, py, JUICE_SPECS, 0.72);
                            const jtCov = aaAlpha(jTextDist, aaU) * pillCov;
                            if (jtCov > 0) blendOver(pixel, 255, 255, 255, jtCov);
                        }
                    }

                    // Typography Reading Bars + Highlight Mark
                    const dL1 = sdRoundBox(px, py, 67, 58.8, 25, 2.3, 2.2);
                    const cL1 = aaAlpha(dL1, aaU) * pageCov;
                    if (cL1 > 0) blendOver(pixel, 66, 75, 87, cL1);

                    const dHL = sdRoundBox(px, py, 63, 69.1, 21, 2.6, 2.3);
                    const cHL = aaAlpha(dHL, aaU) * pageCov;
                    if (cHL > 0) blendOver(pixel, 255, 216, 176, cHL);

                    const dL2 = sdRoundBox(px, py, 56.5, 69.1, 14.5, 2.1, 2.0);
                    const cL2 = aaAlpha(dL2, aaU) * pageCov;
                    if (cL2 > 0) blendOver(pixel, 102, 114, 130, cL2);

                    const dL3 = sdRoundBox(px, py, 66, 79.2, 24, 2.2, 2.1);
                    const cL3 = aaAlpha(dL3, aaU) * pageCov;
                    if (cL3 > 0) blendOver(pixel, 162, 172, 185, cL3);

                    const dL4 = sdRoundBox(px, py, 57.5, 89.2, 15.5, 2.2, 2.1);
                    const cL4 = aaAlpha(dL4, aaU) * pageCov;
                    if (cL4 > 0) blendOver(pixel, 183, 192, 204, cL4);

                    // Bottom-right MD emblem
                    if (s >= 24) {
                        const mdDist = sdTextString(px, py, MD_SPECS, 0.74);
                        const mdCov = aaAlpha(mdDist, aaU) * pageCov;
                        if (mdCov > 0) blendOver(pixel, 245, 101, 22, mdCov);
                    }
                }
            }

            const idx = (y * s + x) * 4;
            buf[idx] = Math.round(clamp01(pixel[0] / 255) * 255);
            buf[idx + 1] = Math.round(clamp01(pixel[1] / 255) * 255);
            buf[idx + 2] = Math.round(clamp01(pixel[2] / 255) * 255);
            buf[idx + 3] = Math.round(clamp01(pixel[3]) * 255);
        }
    }
    return buf;
}

// ==================== PNG Encoder ====================
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
        c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    CRC_TABLE[n] = c >>> 0;
}
function crc32(buf) {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
        c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
    const typeBuf = Buffer.from(type, 'ascii');
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(data.length, 0);
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}
function encodePNG(rgba, size) {
    const stride = size * 4;
    const raw = Buffer.alloc((stride + 1) * size);
    for (let y = 0; y < size; y++) {
        const rowOff = y * (stride + 1);
        raw[rowOff] = 0;
        rgba.copy(raw, rowOff + 1, y * stride, (y + 1) * stride);
    }
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(size, 0);
    ihdr.writeUInt32BE(size, 4);
    ihdr[8] = 8;
    ihdr[9] = 6;
    const idat = zlib.deflateSync(raw, { level: 9 });
    return Buffer.concat([
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
        pngChunk('IHDR', ihdr),
        pngChunk('IDAT', idat),
        pngChunk('IEND', Buffer.alloc(0))
    ]);
}

// ==================== Standard 32-bit DIB BMP (for <=128px ICO frames) ====================
function encodeIcoDIB(rgba, size) {
    const header = Buffer.alloc(40);
    header.writeUInt32LE(40, 0);
    header.writeInt32LE(size, 4);
    header.writeInt32LE(size * 2, 8);
    header.writeUInt16LE(1, 12);
    header.writeUInt16LE(32, 14);
    header.writeUInt32LE(0, 16);
    header.writeUInt32LE(size * size * 4, 20);

    const xorData = Buffer.alloc(size * size * 4);
    const andRowBytes = Math.ceil(size / 32) * 4;
    const andMask = Buffer.alloc(andRowBytes * size, 0);

    for (let y = 0; y < size; y++) {
        const srcY = size - 1 - y;
        for (let x = 0; x < size; x++) {
            const srcIdx = (srcY * size + x) * 4;
            const dstIdx = (y * size + x) * 4;
            const a = rgba[srcIdx + 3];
            xorData[dstIdx] = rgba[srcIdx + 2];
            xorData[dstIdx + 1] = rgba[srcIdx + 1];
            xorData[dstIdx + 2] = rgba[srcIdx];
            xorData[dstIdx + 3] = a;
            if (a === 0) {
                andMask[y * andRowBytes + (x >> 3)] |= 0x80 >> (x & 7);
            }
        }
    }
    return Buffer.concat([header, xorData, andMask]);
}

fs.mkdirSync(path.dirname(outPath), { recursive: true });

if (previewSize && Number.isFinite(previewSize)) {
    const png = encodePNG(renderIconRGBA(previewSize), previewSize);
    fs.writeFileSync(outPath, png);
    console.log(`Generated preview PNG ${outPath} (${previewSize}x${previewSize}, ${png.length} bytes)`);
    process.exit(0);
}

const sizes = [16, 24, 32, 48, 64, 128, 256];
const images = sizes.map((sz) => {
    const rgba = renderIconRGBA(sz);
    const data = sz >= 256 ? encodePNG(rgba, sz) : encodeIcoDIB(rgba, sz);
    return { size: sz, data };
});

const icoHeader = Buffer.alloc(6);
icoHeader.writeUInt16LE(0, 0);
icoHeader.writeUInt16LE(1, 2);
icoHeader.writeUInt16LE(images.length, 4);

const dirEntries = [];
let offset = 6 + images.length * 16;
for (const img of images) {
    const entry = Buffer.alloc(16);
    entry[0] = img.size >= 256 ? 0 : img.size;
    entry[1] = img.size >= 256 ? 0 : img.size;
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(img.data.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += img.data.length;
    dirEntries.push(entry);
}

const outBuffer = Buffer.concat([icoHeader, ...dirEntries, ...images.map(i => i.data)]);
fs.writeFileSync(outPath, outBuffer);
console.log(`Generated ${outPath} (${outBuffer.length} bytes, ${sizes.join('/')}px)`);
