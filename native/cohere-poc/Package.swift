// swift-tools-version: 6.3
import PackageDescription

let package = Package(
    name: "CoherePoc",
    platforms: [
        .macOS(.v14),
    ],
    products: [
        .library(name: "CohereTranscribe2", targets: ["CohereTranscribe2"]),
        .executable(name: "local-meeting-cohere-poc", targets: ["CoherePoc"]),
    ],
    dependencies: [
        .package(url: "https://github.com/ml-explore/mlx-swift.git", exact: "0.33.1"),
        .package(url: "https://github.com/huggingface/swift-transformers.git", exact: "1.4.0"),
    ],
    targets: [
        .target(
            name: "CohereTranscribe2",
            dependencies: [
                .product(name: "MLX", package: "mlx-swift"),
                .product(name: "MLXFast", package: "mlx-swift"),
                .product(name: "MLXFFT", package: "mlx-swift"),
                .product(name: "MLXNN", package: "mlx-swift"),
                .product(name: "MLXRandom", package: "mlx-swift"),
                .product(name: "Hub", package: "swift-transformers"),
                .product(name: "Tokenizers", package: "swift-transformers"),
            ],
            path: "Sources/CohereTranscribe2"
        ),
        .executableTarget(
            name: "CoherePoc",
            dependencies: [
                "CohereTranscribe2",
                .product(name: "MLX", package: "mlx-swift"),
            ],
            path: "Sources/CoherePoc"
        ),
    ]
)
