import Foundation

public struct JuiceLaunchRequest: Equatable {
    public enum Kind: Equatable {
        case path(path: String, line: Int?)
        case stdin(tempPath: String, title: String?)
    }

    public let kind: Kind
    public let newWindow: Bool

    public init(kind: Kind, newWindow: Bool = false) {
        self.kind = kind
        self.newWindow = newWindow
    }

    public static func parseURL(_ url: URL) -> JuiceLaunchRequest? {
        guard let scheme = url.scheme?.lowercased(), scheme == "juicemd" else {
            return nil
        }
        guard let comps = URLComponents(url: url, resolvingAgainstBaseURL: false) else {
            return nil
        }
        let host = (comps.host ?? "").lowercased()
        let pathComponent = comps.path.trimmingCharacters(in: CharacterSet(charactersIn: "/")).lowercased()
        guard host == "open" || (host.isEmpty && pathComponent == "open") else {
            return nil
        }
        let items = comps.queryItems ?? []
        func val(_ name: String) -> String? {
            items.first(where: { $0.name == name })?.value
        }

        let newWindow = val("newWindow") == "1" || val("newWindow")?.lowercased() == "true"

        if let stdinPath = val("stdin"), !stdinPath.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            let cleanTitle = val("title")?.trimmingCharacters(in: .whitespacesAndNewlines)
            return JuiceLaunchRequest(
                kind: .stdin(tempPath: stdinPath, title: (cleanTitle?.isEmpty == false) ? cleanTitle : nil),
                newWindow: newWindow
            )
        }

        if let rawPath = val("path"), !rawPath.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            let expanded = (rawPath as NSString).expandingTildeInPath
            let lineVal = val("line").flatMap { Int($0) }.flatMap { $0 > 0 ? $0 : nil }
            return JuiceLaunchRequest(kind: .path(path: expanded, line: lineVal), newWindow: newWindow)
        }

        return nil
    }

    public static func parsePathAndLine(
        _ raw: String,
        fileExists: (String) -> Bool = { FileManager.default.fileExists(atPath: $0) }
    ) -> (path: String, line: Int?) {
        let expanded = (raw as NSString).expandingTildeInPath
        if fileExists(expanded) {
            return (expanded, nil)
        }
        guard let colonIdx = expanded.lastIndex(of: ":") else {
            return (expanded, nil)
        }
        let base = String(expanded[..<colonIdx])
        let linePart = String(expanded[expanded.index(after: colonIdx)...])
        // Guard against stripping a Windows drive letter like "C:" or empty base
        guard base.count > 1, let lineNum = Int(linePart), lineNum > 0, linePart.allSatisfy(\.isNumber) else {
            return (expanded, nil)
        }
        return (base, lineNum)
    }
}
