import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

// Generates a crisp macOS squircle AppIcon.icns directly using pure CoreGraphics + ImageIO
let args = CommandLine.arguments
let outPath = args.count > 1 ? args[1] : "dist/AppIcon.icns"

func renderIconCGImage(size px: Int) -> CGImage {
    let s = CGFloat(px)
    let colorSpace = CGColorSpaceCreateDeviceRGB()
    let bitmapInfo = CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue)
    guard let ctx = CGContext(
        data: nil,
        width: px,
        height: px,
        bitsPerComponent: 8,
        bytesPerRow: 0,
        space: colorSpace,
        bitmapInfo: bitmapInfo.rawValue
    ) else {
        fatalError("Failed to create CGContext")
    }

    ctx.setAllowsAntialiasing(true)
    ctx.setShouldAntialias(true)
    ctx.interpolationQuality = .high

    let inset = s * 0.085
    let rect = CGRect(x: inset, y: inset, width: s - inset * 2, height: s - inset * 2)
    let cornerRadius = rect.width * 0.225
    let bgPath = CGPath(roundedRect: rect, cornerWidth: cornerRadius, cornerHeight: cornerRadius, transform: nil)

    // Subtle drop shadow behind carbon squircle
    ctx.saveGState()
    ctx.setShadow(
        offset: CGSize(width: 0, height: -s * 0.018),
        blur: s * 0.04,
        color: CGColor(red: 0, green: 0, blue: 0, alpha: 0.34)
    )
    ctx.addPath(bgPath)
    ctx.setFillColor(CGColor(red: 0.11, green: 0.12, blue: 0.14, alpha: 1.0))
    ctx.fillPath()
    ctx.restoreGState()

    // Clip to squircle for gradient + layers
    ctx.saveGState()
    ctx.addPath(bgPath)
    ctx.clip()

    let bgColors = [
        CGColor(red: 0.21, green: 0.23, blue: 0.27, alpha: 1.0),
        CGColor(red: 0.12, green: 0.13, blue: 0.16, alpha: 1.0),
        CGColor(red: 0.075, green: 0.085, blue: 0.105, alpha: 1.0)
    ] as CFArray
    if let grad = CGGradient(colorsSpace: colorSpace, colors: bgColors, locations: [0.0, 0.55, 1.0]) {
        ctx.drawLinearGradient(
            grad,
            start: CGPoint(x: rect.midX, y: rect.maxY),
            end: CGPoint(x: rect.midX, y: rect.minY),
            options: []
        )
    }

    // Subtle diagonal carbon sheen
    let sheen = CGMutablePath()
    sheen.move(to: CGPoint(x: rect.minX, y: rect.maxY))
    sheen.addLine(to: CGPoint(x: rect.maxX, y: rect.maxY))
    sheen.addLine(to: CGPoint(x: rect.maxX, y: rect.midY + rect.height * 0.08))
    sheen.addLine(to: CGPoint(x: rect.minX, y: rect.midY - rect.height * 0.22))
    sheen.closeSubpath()
    ctx.addPath(sheen)
    ctx.setFillColor(CGColor(red: 1.0, green: 1.0, blue: 1.0, alpha: 0.04))
    ctx.fillPath()

    // Inner subtle rim
    ctx.addPath(bgPath)
    ctx.setStrokeColor(CGColor(red: 1, green: 1, blue: 1, alpha: 0.15))
    ctx.setLineWidth(max(1.0, s * 0.012))
    ctx.strokePath()

    // Clean paper sheet centered inside carbon tile
    let pageW = rect.width * 0.62
    let pageH = rect.height * 0.72
    let pageRect = CGRect(
        x: rect.midX - pageW / 2,
        y: rect.midY - pageH / 2,
        width: pageW,
        height: pageH
    )
    let pageRadius = rect.width * 0.07
    let pagePath = CGPath(roundedRect: pageRect, cornerWidth: pageRadius, cornerHeight: pageRadius, transform: nil)

    ctx.saveGState()
    ctx.setShadow(
        offset: CGSize(width: 0, height: -s * 0.016),
        blur: s * 0.036,
        color: CGColor(red: 0, green: 0, blue: 0, alpha: 0.45)
    )
    ctx.addPath(pagePath)
    ctx.setFillColor(CGColor(red: 0.97, green: 0.975, blue: 0.985, alpha: 1.0))
    ctx.fillPath()
    ctx.restoreGState()

    ctx.saveGState()
    ctx.addPath(pagePath)
    ctx.clip()
    let paperColors = [
        CGColor(red: 0.995, green: 0.995, blue: 0.99, alpha: 1.0),
        CGColor(red: 0.925, green: 0.938, blue: 0.955, alpha: 1.0)
    ] as CFArray
    if let pGrad = CGGradient(colorsSpace: colorSpace, colors: paperColors, locations: [0.0, 1.0]) {
        ctx.drawLinearGradient(
            pGrad,
            start: CGPoint(x: pageRect.midX, y: pageRect.maxY),
            end: CGPoint(x: pageRect.midX, y: pageRect.minY),
            options: []
        )
    }
    ctx.restoreGState()

    // Top JuiceMD citrus accent bar on sheet
    let accentH = max(1.5, pageH * 0.062)
    let accentRect = CGRect(
        x: pageRect.minX + pageW * 0.14,
        y: pageRect.maxY - pageH * 0.16,
        width: pageW * 0.34,
        height: accentH
    )
    ctx.addPath(CGPath(roundedRect: accentRect, cornerWidth: accentH / 2, cornerHeight: accentH / 2, transform: nil))
    ctx.setFillColor(CGColor(red: 1.0, green: 0.49, blue: 0.17, alpha: 1.0))
    ctx.fillPath()

    // Crisp geometric "M" + down arrow (Markdown emblem)
    let strokeW = max(1.5, s * 0.044)
    ctx.setLineCap(.round)
    ctx.setLineJoin(.round)
    ctx.setLineWidth(strokeW)
    ctx.setStrokeColor(CGColor(red: 0.13, green: 0.15, blue: 0.18, alpha: 1.0))

    let mLeft = pageRect.minX + pageW * 0.17
    let mRight = pageRect.minX + pageW * 0.58
    let mBottom = pageRect.minY + pageH * 0.30
    let mTop = pageRect.minY + pageH * 0.64
    let mMidX = (mLeft + mRight) / 2
    let mMidY = pageRect.minY + pageH * 0.44

    let mPath = CGMutablePath()
    mPath.move(to: CGPoint(x: mLeft, y: mBottom))
    mPath.addLine(to: CGPoint(x: mLeft, y: mTop))
    mPath.addLine(to: CGPoint(x: mMidX, y: mMidY))
    mPath.addLine(to: CGPoint(x: mRight, y: mTop))
    mPath.addLine(to: CGPoint(x: mRight, y: mBottom))
    ctx.addPath(mPath)
    ctx.strokePath()

    let aX = pageRect.minX + pageW * 0.77
    let headSize = pageW * 0.095
    ctx.setStrokeColor(CGColor(red: 1.0, green: 0.49, blue: 0.17, alpha: 1.0))
    let aPath = CGMutablePath()
    aPath.move(to: CGPoint(x: aX, y: mTop))
    aPath.addLine(to: CGPoint(x: aX, y: mBottom))
    aPath.move(to: CGPoint(x: aX - headSize, y: mBottom + headSize))
    aPath.addLine(to: CGPoint(x: aX, y: mBottom))
    aPath.addLine(to: CGPoint(x: aX + headSize, y: mBottom + headSize))
    ctx.addPath(aPath)
    ctx.strokePath()

    // Subtle text line accents at bottom of page
    let lineH = max(1.0, pageH * 0.034)
    let line1 = CGRect(x: pageRect.minX + pageW * 0.15, y: pageRect.minY + pageH * 0.15, width: pageW * 0.50, height: lineH)
    let line2 = CGRect(x: pageRect.minX + pageW * 0.15, y: pageRect.minY + pageH * 0.085, width: pageW * 0.34, height: lineH)
    ctx.setFillColor(CGColor(red: 0.70, green: 0.74, blue: 0.79, alpha: 1.0))
    ctx.addPath(CGPath(roundedRect: line1, cornerWidth: lineH / 2, cornerHeight: lineH / 2, transform: nil))
    ctx.addPath(CGPath(roundedRect: line2, cornerWidth: lineH / 2, cornerHeight: lineH / 2, transform: nil))
    ctx.fillPath()

    ctx.restoreGState()

    guard let image = ctx.makeImage() else {
        fatalError("Failed to create CGImage")
    }
    return image
}

func pngData(from image: CGImage) -> Data {
    let mutable = NSMutableData()
    guard let dest = CGImageDestinationCreateWithData(mutable as CFMutableData, UTType.png.identifier as CFString, 1, nil) else {
        fatalError("Failed to create PNG data destination")
    }
    CGImageDestinationAddImage(dest, image, nil)
    guard CGImageDestinationFinalize(dest) else {
        fatalError("Failed to encode PNG")
    }
    return mutable as Data
}

// Standard Apple ICNS PNG chunk types (16px to 1024px @1x/@2x)
let icnsChunks: [(String, Int)] = [
    ("icp4", 16),   // 16x16 @1x
    ("ic11", 32),   // 16x16 @2x
    ("icp5", 32),   // 32x32 @1x
    ("ic12", 64),   // 32x32 @2x
    ("ic07", 128),  // 128x128 @1x
    ("ic13", 256),  // 128x128 @2x
    ("ic08", 256),  // 256x256 @1x
    ("ic14", 512),  // 256x256 @2x
    ("ic09", 512),  // 512x512 @1x
    ("ic10", 1024), // 512x512 @2x
]

var cache: [Int: Data] = [:]
var body = Data()

func appendBigEndianUInt32(_ data: inout Data, _ value: UInt32) {
    var be = value.bigEndian
    withUnsafeBytes(of: &be) { data.append(contentsOf: $0) }
}

let outURL = URL(fileURLWithPath: outPath)
try FileManager.default.createDirectory(at: outURL.deletingLastPathComponent(), withIntermediateDirectories: true)

for (fourCC, px) in icnsChunks {
    let png = cache[px] ?? {
        let d = pngData(from: renderIconCGImage(size: px))
        cache[px] = d
        return d
    }()
    body.append(contentsOf: fourCC.utf8)
    appendBigEndianUInt32(&body, UInt32(8 + png.count))
    body.append(png)
}

var icns = Data()
icns.append(contentsOf: "icns".utf8)
appendBigEndianUInt32(&icns, UInt32(8 + body.count))
icns.append(body)

try icns.write(to: outURL, options: .atomic)
print("Generated \(outPath) (\(icns.count) bytes)")
