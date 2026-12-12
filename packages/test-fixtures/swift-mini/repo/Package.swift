// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "SwiftMini",
    dependencies: [
        .package(url: "https://github.com/apple/swift-algorithms", from: "1.0.0"),
    ],
    targets: [
        .target(name: "Core", dependencies: [.product(name: "Algorithms", package: "swift-algorithms")]),
        .target(name: "Networking", dependencies: ["Core"], path: "Sources/Net"),
        .executableTarget(name: "App", dependencies: ["Core", .target(name: "Networking")]),
        .testTarget(name: "CoreTests", dependencies: ["Core"]),
    ]
)
