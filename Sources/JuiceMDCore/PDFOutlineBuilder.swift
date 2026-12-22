import Foundation
#if canImport(PDFKit)
import PDFKit
#endif

public struct PDFHeadingEntry: Equatable {
    public let level: Int
    public let title: String

    public init(level: Int, title: String) {
        self.level = max(1, min(6, level))
        self.title = title.trimmingCharacters(in: .whitespacesAndNewlines)
    }
}

public enum PDFOutlineBuilder {
    public static func parseHeadings(from array: [[String: Any]]) -> [PDFHeadingEntry] {
        var result: [PDFHeadingEntry] = []
        for item in array {
            let level = (item["level"] as? Int) ?? ((item["level"] as? NSNumber)?.intValue ?? 1)
            let title = (item["text"] as? String) ?? (item["title"] as? String) ?? ""
            let entry = PDFHeadingEntry(level: level, title: title)
            if !entry.title.isEmpty {
                result.append(entry)
            }
        }
        return result
    }

    /// Computes normalized parent indices forming a valid nested bookmark hierarchy from heading levels.
    public static func computeParentIndices(for headings: [PDFHeadingEntry]) -> [Int?] {
        var parents: [Int?] = Array(repeating: nil, count: headings.count)
        var stack: [(index: Int, level: Int)] = []
        for (i, h) in headings.enumerated() {
            while let last = stack.last, last.level >= h.level {
                stack.removeLast()
            }
            parents[i] = stack.last?.index
            stack.append((i, h.level))
        }
        return parents
    }

    #if canImport(PDFKit)
    /// Re-emits the WKWebView-generated vector PDF through CGPDFContext with a real ISO 32000
    /// nested /Outlines bookmark tree (via CGPDFContextSetOutline), because PDFKit.write silently
    /// drops programmatically constructed PDFOutline trees on macOS.
    @discardableResult
    public static func injectOutline(into pdfURL: URL, headings: [PDFHeadingEntry]) -> Int {
        guard !headings.isEmpty,
              let rawData = try? Data(contentsOf: pdfURL),
              let pdfDoc = PDFDocument(data: rawData),
              let provider = CGDataProvider(data: rawData as CFData),
              let cgDoc = CGPDFDocument(provider),
              pdfDoc.pageCount > 0 else {
            return 0
        }

        let parents = computeParentIndices(for: headings)
        var lastPageIndex = 0
        var resolvedPages: [Int] = []
        var resolvedRects: [CGRect] = []
        var attached = 0

        for h in headings {
            if let match = findHeadingRect(in: pdfDoc, title: h.title, startingAtPage: lastPageIndex) {
                resolvedPages.append(match.pageIndex)
                resolvedRects.append(match.rect)
                lastPageIndex = match.pageIndex
                attached += 1
            } else {
                let pageIdx = min(lastPageIndex, max(0, pdfDoc.pageCount - 1))
                let bounds = pdfDoc.page(at: pageIdx)?.bounds(for: .mediaBox) ?? CGRect(x: 0, y: 0, width: 595, height: 842)
                resolvedPages.append(pageIdx)
                resolvedRects.append(CGRect(x: bounds.minX, y: max(bounds.minY, bounds.maxY - 24), width: 1, height: 1))
            }
        }

        // Build nested kCGPDFOutline* CFDictionary tree (1-based page number + CFDictionary rect per CoreGraphics spec)
        var childrenMap: [Int: [Int]] = [:]
        var rootChildren: [Int] = []
        for i in headings.indices {
            if let p = parents[i] {
                childrenMap[p, default: []].append(i)
            } else {
                rootChildren.append(i)
            }
        }

        func buildDict(index: Int) -> [CFString: Any] {
            let pageOneBased = resolvedPages[index] + 1
            let rect = CGRect(
                x: resolvedRects[index].minX,
                y: resolvedRects[index].minY,
                width: max(1, resolvedRects[index].width),
                height: max(1, resolvedRects[index].height)
            )
            var dict: [CFString: Any] = [
                kCGPDFOutlineTitle: headings[index].title as CFString,
                kCGPDFOutlineDestination: NSNumber(value: pageOneBased),
                kCGPDFOutlineDestinationRect: rect.dictionaryRepresentation
            ]
            if let kids = childrenMap[index], !kids.isEmpty {
                dict[kCGPDFOutlineChildren] = kids.map { buildDict(index: $0) }
            }
            return dict
        }

        let outlineRoot: [CFString: Any] = [
            kCGPDFOutlineChildren: rootChildren.map { buildDict(index: $0) }
        ]

        let tmpURL = pdfURL.deletingLastPathComponent()
            .appendingPathComponent(".\(pdfURL.lastPathComponent).outline.tmp")
        defer { try? FileManager.default.removeItem(at: tmpURL) }

        guard let firstPage = cgDoc.page(at: 1) else { return 0 }
        var defaultBox = firstPage.getBoxRect(.mediaBox)
        guard let consumer = CGDataConsumer(url: tmpURL as CFURL),
              let ctx = CGContext(consumer: consumer, mediaBox: &defaultBox, nil) else {
            return 0
        }

        for pageNumber in 1...cgDoc.numberOfPages {
            guard let cgPage = cgDoc.page(at: pageNumber) else { continue }
            var mediaBox = cgPage.getBoxRect(.mediaBox)
            let pageInfo: [CFString: Any] = [
                kCGPDFContextMediaBox: Data(bytes: &mediaBox, count: MemoryLayout<CGRect>.size)
            ]
            ctx.beginPDFPage(pageInfo as CFDictionary)
            ctx.drawPDFPage(cgPage)
            ctx.endPDFPage()
        }

        CGPDFContextSetOutline(ctx, outlineRoot as CFDictionary)
        ctx.closePDF()

        do {
            let outData = try Data(contentsOf: tmpURL)
            try outData.write(to: pdfURL, options: .atomic)
            return attached > 0 ? attached : headings.count
        } catch {
            return 0
        }
    }

    private static func findHeadingRect(
        in doc: PDFDocument,
        title: String,
        startingAtPage: Int
    ) -> (rect: CGRect, pageIndex: Int)? {
        let needle = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !needle.isEmpty else { return nil }

        let matches = doc.findString(needle, withOptions: [.caseInsensitive, .diacriticInsensitive])
        for sel in matches {
            guard let page = sel.pages.first else { continue }
            let idx = doc.index(for: page)
            if idx >= startingAtPage {
                let rect = sel.bounds(for: page)
                return (rect, idx)
            }
        }
        if let first = matches.first, let page = first.pages.first {
            let idx = doc.index(for: page)
            return (first.bounds(for: page), idx)
        }
        return nil
    }
    #endif
}
