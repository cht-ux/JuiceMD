// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "JuiceMD",
    platforms: [
        .macOS(.v14)
    ],
    products: [
        .library(name: "JuiceMDCore", targets: ["JuiceMDCore"]),
        .executable(name: "JuiceMD", targets: ["JuiceMD"])
    ],
    targets: [
        .target(
            name: "JuiceMDCore",
            path: "Sources/JuiceMDCore",
            linkerSettings: [
                .linkedFramework("AppKit"),
                .linkedFramework("PDFKit")
            ]
        ),
        .executableTarget(
            name: "JuiceMD",
            dependencies: ["JuiceMDCore"],
            path: "Sources/JuiceMD",
            resources: [
                .copy("Resources")
            ],
            linkerSettings: [
                .linkedFramework("AppKit"),
                .linkedFramework("WebKit"),
                .linkedFramework("UniformTypeIdentifiers")
            ]
        ),
        .testTarget(
            name: "JuiceMDTests",
            dependencies: ["JuiceMDCore"],
            path: "Tests/JuiceMDTests",
            linkerSettings: [
                .linkedFramework("JavaScriptCore")
            ]
        )
    ]
)
