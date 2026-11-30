'use strict';

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const outPath = process.argv[2] || path.join(__dirname, '..', 'build', 'icon.ico');

// ==================== Geometry & SDF Rasterizer ====================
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

function sdRoundBox(px, py, cx, cy, hw, hh, r) {
    const dx = Math.abs(px - cx) - (hw - r);
    const dy = Math.abs(py - cy) - (hh - r);
    const outX = Math.max(dx, 0);
    const outY = Math.max(dy, 0);
    return Math.hypot(outX, outY) + Math.min(Math.max(dx, dy), 0) - r;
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

function aaAlpha(dist, aa = 1.0) {
    return clamp01(0.5 - dist / aa);
}

function renderIconRGBA(size) {
    const s = size;
    const aa = Math.max(0.75, 1.0 / Math.max(1, s / 64));
    const buf = Buffer.alloc(s * s * 4);

    // Coordinates match generate_icon.swift (converted to top-down pixel coordinates)
    const inset = s * 0.085;
    const tileX = inset;
    const tileY = inset;
    const tileW = s - inset * 2;
    const tileH = s - inset * 2;
    const tileCx = tileX + tileW / 2;
    const tileCy = tileY + tileH / 2;
    const tileR = tileW * 0.225;

    const pageW = tileW * 0.62;
    const pageH = tileH * 0.72;
    const pageX = tileCx - pageW / 2;
    const pageY = tileCy - pageH / 2;
    const pageCx = tileCx;
    const pageCy = tileCy;
    const pageR = tileW * 0.07;

    // Accent citrus pill near top of page (CoreGraphics y=maxY - 0.16*pageH -> top y = pageY + 0.16*pageH - accentH)
    const accentH = Math.max(1.5, pageH * 0.062);
    const accentW = pageW * 0.34;
    const accentX = pageX + pageW * 0.14;
    const accentTopY = pageY + pageH * 0.16 - accentH;
    const accentCx = accentX + accentW / 2;
    const accentCy = accentTopY + accentH / 2;

    // "M" + Down arrow stroke geometry (inverted from CG bottom-up)
    const strokeHalf = Math.max(0.75, (s * 0.044) / 2);
    const mLeft = pageX + pageW * 0.17;
    const mRight = pageX + pageW * 0.58;
    const mTop = pageY + pageH * (1 - 0.64);
    const mBottom = pageY + pageH * (1 - 0.30);
    const mMidX = (mLeft + mRight) / 2;
    const mMidY = pageY + pageH * (1 - 0.44);

    const aX = pageX + pageW * 0.77;
    const headSize = pageW * 0.095;

    // Subtle text line accents at bottom of page
    const lineH = Math.max(1.0, pageH * 0.034);
    const line1Y = pageY + pageH * (1 - 0.15) - lineH;
    const line1W = pageW * 0.50;
    const line2Y = pageY + pageH * (1 - 0.085) - lineH;
    const line2W = pageW * 0.34;
    const lineX = pageX + pageW * 0.15;

    const pixel = new Float64Array(4);

    for (let y = 0; y < s; y++) {
        const py = y + 0.5;
        const tileT = clamp01((py - tileY) / tileH);
        const pageT = clamp01((py - pageY) / pageH);

        for (let x = 0; x < s; x++) {
            const px = x + 0.5;
            pixel[0] = 0;
            pixel[1] = 0;
            pixel[2] = 0;
            pixel[3] = 0;

            // 1. Subtle outer drop shadow behind squircle
            const shadowDist = sdRoundBox(px, py - s * 0.018, tileCx, tileCy, tileW / 2, tileH / 2, tileR);
            if (shadowDist < s * 0.04) {
                const shadowAlpha = clamp01(1 - (shadowDist + s * 0.01) / (s * 0.055)) * 0.32;
                if (shadowAlpha > 0) blendOver(pixel, 0, 0, 0, shadowAlpha);
            }

            // 2. Carbon squircle background gradient
            const tileDist = sdRoundBox(px, py, tileCx, tileCy, tileW / 2, tileH / 2, tileR);
            const tileCov = aaAlpha(tileDist, aa);
            if (tileCov > 0) {
                let br, bg, bb;
                if (tileT < 0.55) {
                    const k = tileT / 0.55;
                    br = mix(0.21, 0.12, k) * 255;
                    bg = mix(0.23, 0.13, k) * 255;
                    bb = mix(0.27, 0.16, k) * 255;
                } else {
                    const k = (tileT - 0.55) / 0.45;
                    br = mix(0.12, 0.075, k) * 255;
                    bg = mix(0.13, 0.085, k) * 255;
                    bb = mix(0.16, 0.105, k) * 255;
                }
                // Diagonal sheen
                const sheenCutY = mix(tileCy + tileH * 0.22, tileCy - tileH * 0.08, clamp01((px - tileX) / tileW));
                if (py < sheenCutY) {
                    br = mix(br, 255, 0.04);
                    bg = mix(bg, 255, 0.04);
                    bb = mix(bb, 255, 0.04);
                }
                blendOver(pixel, br, bg, bb, tileCov);

                // Inner rim highlight
                const rimWidth = Math.max(1.0, s * 0.012);
                if (tileDist > -rimWidth && tileDist <= 0.5) {
                    const rimCov = clamp01(1 - Math.abs(tileDist + rimWidth * 0.35) / (rimWidth * 0.7)) * tileCov * 0.16;
                    blendOver(pixel, 255, 255, 255, rimCov);
                }
            }

            // 3. Paper sheet drop shadow + paper fill gradient
            const pShadowDist = sdRoundBox(px, py - s * 0.014, pageCx, pageCy, pageW / 2, pageH / 2, pageR);
            if (pShadowDist < s * 0.036 && tileCov > 0) {
                const pShadowA = clamp01(1 - (pShadowDist + s * 0.008) / (s * 0.044)) * 0.40 * tileCov;
                if (pShadowA > 0) blendOver(pixel, 0, 0, 0, pShadowA);
            }

            const pageDist = sdRoundBox(px, py, pageCx, pageCy, pageW / 2, pageH / 2, pageR);
            const pageCov = aaAlpha(pageDist, aa);
            if (pageCov > 0) {
                const pr = mix(0.995, 0.925, pageT) * 255;
                const pg = mix(0.995, 0.938, pageT) * 255;
                const pb = mix(0.990, 0.955, pageT) * 255;
                blendOver(pixel, pr, pg, pb, pageCov);

                // 4. Citrus orange header accent bar
                const accDist = sdRoundBox(px, py, accentCx, accentCy, accentW / 2, accentH / 2, accentH / 2);
                const accCov = aaAlpha(accDist, aa) * pageCov;
                if (accCov > 0) {
                    blendOver(pixel, 255, 0.49 * 255, 0.17 * 255, accCov);
                }

                // 5. Geometric "M" stroke
                const dM = Math.min(
                    sdSegment(px, py, mLeft, mBottom, mLeft, mTop),
                    sdSegment(px, py, mLeft, mTop, mMidX, mMidY),
                    sdSegment(px, py, mMidX, mMidY, mRight, mTop),
                    sdSegment(px, py, mRight, mTop, mRight, mBottom)
                ) - strokeHalf;
                const mCov = aaAlpha(dM, aa) * pageCov;
                if (mCov > 0) {
                    blendOver(pixel, 0.13 * 255, 0.15 * 255, 0.18 * 255, mCov);
                }

                // 6. Citrus orange downward arrow stroke
                const dA = Math.min(
                    sdSegment(px, py, aX, mTop, aX, mBottom),
                    sdSegment(px, py, aX - headSize, mBottom - headSize, aX, mBottom),
                    sdSegment(px, py, aX + headSize, mBottom - headSize, aX, mBottom)
                ) - strokeHalf;
                const aCov = aaAlpha(dA, aa) * pageCov;
                if (aCov > 0) {
                    blendOver(pixel, 255, 0.49 * 255, 0.17 * 255, aCov);
                }

                // 7. Bottom subtle text lines
                const dL1 = sdRoundBox(px, py, lineX + line1W / 2, line1Y + lineH / 2, line1W / 2, lineH / 2, lineH / 2);
                const dL2 = sdRoundBox(px, py, lineX + line2W / 2, line2Y + lineH / 2, line2W / 2, lineH / 2, lineH / 2);
                const lCov = Math.max(aaAlpha(dL1, aa), aaAlpha(dL2, aa)) * pageCov;
                if (lCov > 0) {
                    blendOver(pixel, 0.70 * 255, 0.74 * 255, 0.79 * 255, lCov);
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
    const crcInput = Buffer.concat([typeBuf, data]);
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(crcInput), 0);
    return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePNG(rgba, size) {
    const stride = size * 4;
    const raw = Buffer.alloc((stride + 1) * size);
    for (let y = 0; y < size; y++) {
        const rowOff = y * (stride + 1);
        raw[rowOff] = 0; // Filter type 0 (None)
        rgba.copy(raw, rowOff + 1, y * stride, (y + 1) * stride);
    }
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(size, 0);
    ihdr.writeUInt32BE(size, 4);
    ihdr[8] = 8; // bit depth
    ihdr[9] = 6; // color type RGBA
    ihdr[10] = 0;
    ihdr[11] = 0;
    ihdr[12] = 0;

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
    header.writeUInt32LE(40, 0);        // biSize
    header.writeInt32LE(size, 4);       // biWidth
    header.writeInt32LE(size * 2, 8);   // biHeight (XOR + AND)
    header.writeUInt16LE(1, 12);        // biPlanes
    header.writeUInt16LE(32, 14);       // biBitCount
    header.writeUInt32LE(0, 16);        // biCompression = BI_RGB
    header.writeUInt32LE(size * size * 4, 20);

    const xorData = Buffer.alloc(size * size * 4);
    const andRowBytes = Math.ceil(size / 32) * 4;
    const andMask = Buffer.alloc(andRowBytes * size, 0);

    for (let y = 0; y < size; y++) {
        const srcY = size - 1 - y; // Bottom-up DIB
        for (let x = 0; x < size; x++) {
            const srcIdx = (srcY * size + x) * 4;
            const dstIdx = (y * size + x) * 4;
            const r = rgba[srcIdx];
            const g = rgba[srcIdx + 1];
            const b = rgba[srcIdx + 2];
            const a = rgba[srcIdx + 3];
            xorData[dstIdx] = b;
            xorData[dstIdx + 1] = g;
            xorData[dstIdx + 2] = r;
            xorData[dstIdx + 3] = a;
            if (a === 0) {
                andMask[y * andRowBytes + (x >> 3)] |= 0x80 >> (x & 7);
            }
        }
    }
    return Buffer.concat([header, xorData, andMask]);
}

// ==================== Assemble Multi-Size ICO ====================
const sizes = [16, 24, 32, 48, 64, 128, 256];
const images = sizes.map((sz) => {
    const rgba = renderIconRGBA(sz);
    const data = sz >= 256 ? encodePNG(rgba, sz) : encodeIcoDIB(rgba, sz);
    return { size: sz, data };
});

const icoHeader = Buffer.alloc(6);
icoHeader.writeUInt16LE(0, 0);              // Reserved
icoHeader.writeUInt16LE(1, 2);              // Type 1 = ICO
icoHeader.writeUInt16LE(images.length, 4);  // Image count

const dirEntries = [];
let offset = 6 + images.length * 16;

for (const img of images) {
    const entry = Buffer.alloc(16);
    entry[0] = img.size >= 256 ? 0 : img.size;
    entry[1] = img.size >= 256 ? 0 : img.size;
    entry[2] = 0; // Color count
    entry[3] = 0; // Reserved
    entry.writeUInt16LE(1, 4);  // Planes
    entry.writeUInt16LE(32, 6); // Bit count
    entry.writeUInt32LE(img.data.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += img.data.length;
    dirEntries.push(entry);
}

const outBuffer = Buffer.concat([icoHeader, ...dirEntries, ...images.map(i => i.data)]);
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, outBuffer);
console.log(`Generated ${outPath} (${outBuffer.length} bytes, ${sizes.join('/')}px)`);
