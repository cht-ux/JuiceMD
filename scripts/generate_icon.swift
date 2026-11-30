import CoreGraphics
import CoreText
import Foundation
import ImageIO
import UniformTypeIdentifiers

// Generates JuiceMD Option A ("Fresh Citrus Doc") AppIcon.icns or PNG preview via CoreGraphics + CoreText
let args = CommandLine.arguments
var outPath = "dist/AppIcon.icns"
var previewSize: Int? = nil

if args.count > 1 {
    outPath = args[1]
}
if args.count > 2, let sz = Int(args[2]) {
    previewSize = sz
}

func renderIconCGImage(size px: Int) -> CGImage {
    let s = CGFloat(px)
    let u = s / 128.0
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

    // SVG top-down (0..128) -> CoreGraphics bottom-up (0..s)
    @inline(__always) func pt(_ x: CGFloat, _ y: CGFloat) -> CGPoint {
        CGPoint(x: x * u, y: (128.0 - y) * u)
    }
    @inline(__always) func svgRect(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat) -> CGRect {
        CGRect(x: x * u, y: (128.0 - (y + h)) * u, width: w * u, height: h * u)
    }

    // 1. Carbon squircle background + drop shadow
    let bgRect = svgRect(8, 8, 112, 112)
    let bgRadius = 26.0 * u
    let bgPath = CGPath(roundedRect: bgRect, cornerWidth: bgRadius, cornerHeight: bgRadius, transform: nil)

    ctx.saveGState()
    ctx.setShadow(
        offset: CGSize(width: 0, height: -2.2 * u),
        blur: 4.5 * u,
        color: CGColor(red: 0, green: 0, blue: 0, alpha: 0.36)
    )
    ctx.addPath(bgPath)
    ctx.setFillColor(CGColor(red: 0.08, green: 0.09, blue: 0.11, alpha: 1.0))
    ctx.fillPath()
    ctx.restoreGState()

    ctx.saveGState()
    ctx.addPath(bgPath)
    ctx.clip()

    let bgColors = [
        CGColor(red: 0.180, green: 0.204, blue: 0.251, alpha: 1.0), // #2e3440
        CGColor(red: 0.110, green: 0.125, blue: 0.155, alpha: 1.0),
        CGColor(red: 0.067, green: 0.078, blue: 0.098, alpha: 1.0)  // #111419
    ] as CFArray
    if let grad = CGGradient(colorsSpace: colorSpace, colors: bgColors, locations: [0.0, 0.55, 1.0]) {
        ctx.drawLinearGradient(grad, start: pt(64, 8), end: pt(64, 120), options: [])
    }

    // Subtle inner rim
    ctx.addPath(bgPath)
    ctx.setStrokeColor(CGColor(red: 1, green: 1, blue: 1, alpha: 0.15))
    ctx.setLineWidth(max(1.0, 1.2 * u))
    ctx.strokePath()

    // 2. Fresh Citrus Slice peeking from top-left behind document
    let wheelCenter = pt(38, 39)
    let rindR = 22.0 * u
    let pithR = 19.0 * u
    let outerR = 16.6 * u
    let innerR = 4.2 * u

    ctx.saveGState()
    ctx.setShadow(
        offset: CGSize(width: 0, height: -3.0 * u),
        blur: 4.5 * u,
        color: CGColor(red: 0, green: 0, blue: 0, alpha: 0.40)
    )
    let rindRect = CGRect(x: wheelCenter.x - rindR, y: wheelCenter.y - rindR, width: rindR * 2, height: rindR * 2)
    ctx.setFillColor(CGColor(red: 1.0, green: 0.471, blue: 0.094, alpha: 1.0)) // #ff7818
    ctx.fillEllipse(in: rindRect)
    ctx.restoreGState()

    let pithRect = CGRect(x: wheelCenter.x - pithR, y: wheelCenter.y - pithR, width: pithR * 2, height: pithR * 2)
    ctx.setFillColor(CGColor(red: 1.0, green: 0.957, blue: 0.875, alpha: 1.0)) // #fff4df
    ctx.fillEllipse(in: pithRect)

    // 6 translucent-gradient orange wedges
    let wedgeAnglesDeg: [(CGFloat, CGFloat)] = [
        (36, 84), (96, 144), (156, 204), (216, 264), (276, 324), (336, 384)
    ]
    ctx.saveGState()
    let pulpClip = CGMutablePath()
    for (degA, degB) in wedgeAnglesDeg {
        let a1 = degA * .pi / 180.0
        let a2 = degB * .pi / 180.0
        let wPath = CGMutablePath()
        wPath.move(to: CGPoint(x: wheelCenter.x + cos(a1) * outerR, y: wheelCenter.y + sin(a1) * outerR))
        wPath.addArc(center: wheelCenter, radius: outerR, startAngle: a1, endAngle: a2, clockwise: false)
        wPath.addLine(to: CGPoint(x: wheelCenter.x + cos(a2) * innerR, y: wheelCenter.y + sin(a2) * innerR))
        wPath.addArc(center: wheelCenter, radius: innerR, startAngle: a2, endAngle: a1, clockwise: true)
        wPath.closeSubpath()
        pulpClip.addPath(wPath)
    }
    ctx.addPath(pulpClip)
    ctx.clip()
    let orangeColors = [
        CGColor(red: 1.0, green: 0.722, blue: 0.180, alpha: 1.0), // #ffb82e
        CGColor(red: 1.0, green: 0.384, blue: 0.078, alpha: 1.0)  // #ff6214
    ] as CFArray
    if let oGrad = CGGradient(colorsSpace: colorSpace, colors: orangeColors, locations: [0.0, 1.0]) {
        ctx.drawLinearGradient(oGrad, start: pt(18, 18), end: pt(56, 56), options: [])
    }
    ctx.restoreGState()

    // Crisp pith center dot
    let dotR = 2.2 * u
    ctx.setFillColor(CGColor(red: 1.0, green: 0.957, blue: 0.875, alpha: 1.0))
    ctx.fillEllipse(in: CGRect(x: wheelCenter.x - dotR, y: wheelCenter.y - dotR, width: dotR * 2, height: dotR * 2))

    // 3. Elevated Paper Document Sheet
    let pageRect = svgRect(33, 25, 71, 83)
    let pageRadius = 10.0 * u
    let pagePath = CGPath(roundedRect: pageRect, cornerWidth: pageRadius, cornerHeight: pageRadius, transform: nil)

    ctx.saveGState()
    ctx.setShadow(
        offset: CGSize(width: 0, height: -4.0 * u),
        blur: 6.5 * u,
        color: CGColor(red: 0, green: 0, blue: 0, alpha: 0.42)
    )
    ctx.addPath(pagePath)
    ctx.setFillColor(CGColor(red: 1.0, green: 1.0, blue: 1.0, alpha: 1.0))
    ctx.fillPath()
    ctx.restoreGState()

    ctx.saveGState()
    ctx.addPath(pagePath)
    ctx.clip()

    let paperColors = [
        CGColor(red: 1.0, green: 1.0, blue: 1.0, alpha: 1.0),
        CGColor(red: 0.925, green: 0.941, blue: 0.961, alpha: 1.0) // #ecf0f5
    ] as CFArray
    if let pGrad = CGGradient(colorsSpace: colorSpace, colors: paperColors, locations: [0.0, 1.0]) {
        ctx.drawLinearGradient(pGrad, start: pt(68, 25), end: pt(68, 108), options: [])
    }

    // Bookmark Ribbon top-right (84..96, y 25..45 with V-notch 90, 40)
    let ribbonPath = CGMutablePath()
    ribbonPath.move(to: pt(84, 25))
    ribbonPath.addLine(to: pt(96, 25))
    ribbonPath.addLine(to: pt(96, 45))
    ribbonPath.addLine(to: pt(90, 40))
    ribbonPath.addLine(to: pt(84, 45))
    ribbonPath.closeSubpath()
    ctx.saveGState()
    ctx.addPath(ribbonPath)
    ctx.clip()
    let ribColors = [
        CGColor(red: 1.0, green: 0.478, blue: 0.141, alpha: 1.0),
        CGColor(red: 0.918, green: 0.310, blue: 0.055, alpha: 1.0)
    ] as CFArray
    if let rGrad = CGGradient(colorsSpace: colorSpace, colors: ribColors, locations: [0.0, 1.0]) {
        ctx.drawLinearGradient(rGrad, start: pt(90, 25), end: pt(90, 45), options: [])
    }
    ctx.restoreGState()

    // Prominent Orange JUICE Brand Pill
    let pillRect = svgRect(42, 35, 36, 14)
    let pillR = 4.2 * u
    let pillPath = CGPath(roundedRect: pillRect, cornerWidth: pillR, cornerHeight: pillR, transform: nil)
    ctx.saveGState()
    ctx.addPath(pillPath)
    ctx.clip()
    let pillColors = [
        CGColor(red: 1.0, green: 0.529, blue: 0.141, alpha: 1.0),
        CGColor(red: 0.961, green: 0.365, blue: 0.075, alpha: 1.0)
    ] as CFArray
    if let jGrad = CGGradient(colorsSpace: colorSpace, colors: pillColors, locations: [0.0, 1.0]) {
        ctx.drawLinearGradient(jGrad, start: pt(60, 35), end: pt(60, 49), options: [])
    }
    ctx.restoreGState()

    // Centered bold "JUICE" typography using CoreText
    if px >= 24 {
        let font = CTFontCreateWithName("HelveticaNeue-Bold" as CFString, 8.6 * u, nil)
        let attrs: [NSAttributedString.Key: Any] = [
            NSAttributedString.Key(rawValue: kCTFontAttributeName as String): font,
            NSAttributedString.Key(rawValue: kCTForegroundColorAttributeName as String): CGColor(red: 1, green: 1, blue: 1, alpha: 1),
            NSAttributedString.Key(rawValue: kCTKernAttributeName as String): 0.45 * u
        ]
        let attrStr = CFAttributedStringCreate(nil, "JUICE" as CFString, attrs as CFDictionary)!
        let line = CTLineCreateWithAttributedString(attrStr)
        var ascent: CGFloat = 0
        var descent: CGFloat = 0
        var leading: CGFloat = 0
        let textW = CGFloat(CTLineGetTypographicBounds(line, &ascent, &descent, &leading))
        let tx = pillRect.midX - textW / 2.0
        let ty = pillRect.midY - (ascent - descent) / 2.0
        ctx.textMatrix = .identity
        ctx.textPosition = CGPoint(x: tx, y: ty)
        CTLineDraw(line, ctx)
    }

    // Reading lines + Highlighter Accent (Typora ==highlight== motif)
    func fillBar(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat, _ color: CGColor) {
        let r = svgRect(x, y, w, h)
        let rad = min(h * 0.5, 2.3) * u
        ctx.addPath(CGPath(roundedRect: r, cornerWidth: rad, cornerHeight: rad, transform: nil))
        ctx.setFillColor(color)
        ctx.fillPath()
    }

    fillBar(42, 56.5, 50, 4.6, CGColor(red: 0.259, green: 0.294, blue: 0.341, alpha: 1.0)) // Heading line
    fillBar(42, 66.5, 42, 5.2, CGColor(red: 1.0, green: 0.847, blue: 0.690, alpha: 1.0))   // Highlight backdrop
    fillBar(42, 67.0, 29, 4.2, CGColor(red: 0.400, green: 0.447, blue: 0.510, alpha: 1.0)) // Highlighted phrase
    fillBar(42, 77.0, 48, 4.4, CGColor(red: 0.635, green: 0.675, blue: 0.725, alpha: 1.0)) // Body line 1
    fillBar(42, 87.0, 31, 4.4, CGColor(red: 0.718, green: 0.753, blue: 0.800, alpha: 1.0)) // Body line 2

    // Bottom-right crisp "MD" emblem
    if px >= 24 {
        let mdFont = CTFontCreateWithName("HelveticaNeue-Bold" as CFString, 8.2 * u, nil)
        let mdAttrs: [NSAttributedString.Key: Any] = [
            NSAttributedString.Key(rawValue: kCTFontAttributeName as String): mdFont,
            NSAttributedString.Key(rawValue: kCTForegroundColorAttributeName as String): CGColor(red: 0.961, green: 0.396, blue: 0.086, alpha: 1),
            NSAttributedString.Key(rawValue: kCTKernAttributeName as String): 0.25 * u
        ]
        let mdStr = CFAttributedStringCreate(nil, "MD" as CFString, mdAttrs as CFDictionary)!
        let mdLine = CTLineCreateWithAttributedString(mdStr)
        var ascent: CGFloat = 0
        var descent: CGFloat = 0
        var leading: CGFloat = 0
        let textW = CGFloat(CTLineGetTypographicBounds(mdLine, &ascent, &descent, &leading))
        let anchor = pt(94.5, 100.5)
        ctx.textMatrix = .identity
        ctx.textPosition = CGPoint(x: anchor.x - textW, y: anchor.y)
        CTLineDraw(mdLine, ctx)
    }

    ctx.restoreGState() // End document clip

    // Subtle paper edge highlight
    ctx.addPath(pagePath)
    ctx.setStrokeColor(CGColor(red: 1, green: 1, blue: 1, alpha: 0.55))
    ctx.setLineWidth(max(0.75, 0.8 * u))
    ctx.strokePath()

    ctx.restoreGState() // End squircle clip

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

let outURL = URL(fileURLWithPath: outPath)
try FileManager.default.createDirectory(at: outURL.deletingLastPathComponent(), withIntermediateDirectories: true)

if let sz = previewSize {
    let data = pngData(from: renderIconCGImage(size: sz))
    try data.write(to: outURL, options: .atomic)
    print("Generated preview PNG \(outPath) (\(sz)x\(sz), \(data.count) bytes)")
    exit(0)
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
