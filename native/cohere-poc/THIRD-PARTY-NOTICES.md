# Third-Party Notices — `native/cohere-poc`

This experimental Swift package bundles or depends on the following open-source components:

## Vendored Source Files (`Sources/CohereTranscribe2/`)
- **Neywa-Labs/mlx-audio-swift** (commit `ea001a1087a813abd1d73d7267fb9f807bddb319`)
  - License: MIT (see `LICENSE-mlx-audio-swift.txt`)
  - Files: `CohereTranscribe2*.swift`, `Tokenizer.swift`, `ModelConfiguration.swift`, `Sampling.swift`, and minimal adapted shims in `Support.swift`.
  - Modifications: Removed `HuggingFace` / `MLXAudioCore` imports and `fromPretrained` so model loading is strictly local via `fromModelDirectory(_:)`.

## Swift Package Dependencies (`Package.resolved`)
- **ml-explore/mlx-swift** (`0.33.1`, wrapping MLX `0.32.5`) — MIT License
- **huggingface/swift-transformers** (`1.4.0`, `Tokenizers` / `Hub` products used for local `tokenizer.json` loading only) — Apache-2.0 License
- **apple/swift-numerics**, **apple/swift-collections**, **apple/swift-crypto**, **apple/swift-asn1**, **huggingface/swift-jinja**, **huggingface/swift-huggingface**, **ibireme/yyjson**, **mattt/EventSource** — transitive dependencies of `mlx-swift` and `swift-transformers` (MIT / Apache-2.0).

## Model Weights (Not Bundled)
- **mlx-community/cohere-transcribe-2.0-8bit** (base: `CohereLabs/cohere-transcribe-2.0`) — Apache-2.0 License
