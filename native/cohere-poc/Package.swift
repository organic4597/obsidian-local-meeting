// swift-tools-version: 6.3
import PackageDescription

let package = Package(
    name: "CoherePoc",
    platforms: [
        .macOS(.v14),
    ],
    products: [
        .executable(name: "local-meeting-cohere-poc", targets: ["CoherePoc"]),
    ],
    dependencies: [
        .package(
            url: "https://github.com/Neywa-Labs/mlx-audio-swift.git",
            revision: "ea001a1087a813abd1d73d7267fb9f807bddb319"
        ),
    ],
    targets: [
        .executableTarget(
            name: "CoherePoc",
            dependencies: [
                .product(name: "MLXAudioCore", package: "mlx-audio-swift"),
                .product(name: "MLXAudioSTT", package: "mlx-audio-swift"),
            ],
            path: "Sources/CoherePoc"
        ),
    ]
)
