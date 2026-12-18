// Minimal offline support shims for vendored CohereTranscribe2.
// Adapted from Neywa-Labs/mlx-audio-swift (MIT, ea001a1087a813abd1d73d7267fb9f807bddb319).
// No network, Hub download, or HuggingFace API calls live here.

import Foundation
import MLX
import MLXFast
import MLXFFT

public struct UncheckedSendableBox<T>: @unchecked Sendable {
    public let value: T
    public init(_ value: T) { self.value = value }
}

public enum PadMode: Sendable {
    case reflect
    case constant
}

private func reverseArray(_ arr: MLXArray) -> MLXArray {
    let n = arr.shape[0]
    guard n > 1 else { return arr }
    let indices = (0..<n).reversed().map { Int32($0) }
    return arr[MLXArray(indices)]
}

public func stft(
    audio: MLXArray,
    window: MLXArray,
    nFft: Int,
    hopLength: Int,
    padMode: PadMode = .reflect
) -> MLXArray {
    let padding = nFft / 2
    let audioLen = audio.shape[0]
    let padded: MLXArray
    switch padMode {
    case .reflect:
        let prefix = reverseArray(audio[1..<min(padding + 1, audioLen)])
        let suffixStart = max(0, audioLen - padding - 1)
        let suffixEnd = max(1, audioLen - 1)
        let suffix = reverseArray(audio[suffixStart..<suffixEnd])
        padded = MLX.concatenated([prefix, audio, suffix])
    case .constant:
        let prefix = MLXArray.zeros([padding])
        let suffix = MLXArray.zeros([padding])
        padded = MLX.concatenated([prefix, audio, suffix])
    }
    let numFrames = 1 + (padded.shape[0] - nFft) / hopLength
    let framesStacked = asStrided(padded, [numFrames, nFft], strides: [hopLength, 1], offset: 0)
    return MLXFFT.rfft(framesStacked * window, axis: 1)
}

public protocol KVCache: AnyObject {
    var offset: Int { get }
    func update(keys: MLXArray, values: MLXArray) -> (MLXArray, MLXArray)
}

public final class KVCacheSimple: KVCache {
    public private(set) var offset: Int = 0
    private var keys: MLXArray?
    private var values: MLXArray?
    private let step: Int

    public init(step: Int = 256) {
        self.step = step
    }

    public func update(keys newKeys: MLXArray, values newValues: MLXArray) -> (MLXArray, MLXArray) {
        let previous = self.offset
        let add = newKeys.dim(2)
        if self.keys == nil || (previous + add) > self.keys!.dim(2) {
            let b = newKeys.dim(0)
            let kvHeads = newKeys.dim(1)
            let kDim = newKeys.dim(3)
            let vDim = newValues.dim(3)
            let nSteps = (step + add - 1) / step
            let kAlloc = MLXArray.zeros([b, kvHeads, nSteps * step, kDim], dtype: newKeys.dtype)
            let vAlloc = MLXArray.zeros([b, kvHeads, nSteps * step, vDim], dtype: newValues.dtype)
            if var curK = self.keys, var curV = self.values {
                if previous % step != 0 {
                    curK = curK[.ellipsis, ..<previous, 0...]
                    curV = curV[.ellipsis, ..<previous, 0...]
                }
                self.keys = concatenated([curK, kAlloc], axis: 2)
                self.values = concatenated([curV, vAlloc], axis: 2)
            } else {
                self.keys = kAlloc
                self.values = vAlloc
            }
        }
        self.offset += add
        self.keys![.ellipsis, previous..<self.offset, 0...] = newKeys
        self.values![.ellipsis, previous..<self.offset, 0...] = newValues
        return (
            self.keys![.ellipsis, ..<self.offset, 0...],
            self.values![.ellipsis, ..<self.offset, 0...]
        )
    }
}

public func attentionWithCacheUpdate(
    queries: MLXArray,
    keys: MLXArray,
    values: MLXArray,
    cache: KVCache?,
    scale: Float,
    mask: MLXFast.ScaledDotProductAttentionMaskMode = .none
) -> MLXArray {
    guard let cache else {
        return MLXFast.scaledDotProductAttention(
            queries: queries, keys: keys, values: values, scale: scale, mask: mask)
    }
    let (k, v) = cache.update(keys: keys, values: values)
    return MLXFast.scaledDotProductAttention(
        queries: queries, keys: k, values: v, scale: scale, mask: mask)
}

public enum STTError: Error, LocalizedError, Sendable {
    case invalidInput(String)
    case modelNotInitialized(String)

    public var errorDescription: String? {
        switch self {
        case .invalidInput(let msg), .modelNotInitialized(let msg): return msg
        }
    }
}

public struct STTOutput: @unchecked Sendable {
    public let text: String
    public let segments: [[String: Any]]?
    public let language: String?
    public let promptTokens: Int
    public let generationTokens: Int
    public let totalTokens: Int
    public let promptTps: Double
    public let generationTps: Double
    public let totalTime: Double
    public let peakMemoryUsage: Double

    public init(
        text: String,
        segments: [[String: Any]]? = nil,
        language: String? = nil,
        promptTokens: Int = 0,
        generationTokens: Int = 0,
        totalTokens: Int = 0,
        promptTps: Double = 0,
        generationTps: Double = 0,
        totalTime: Double = 0,
        peakMemoryUsage: Double = 0
    ) {
        self.text = text
        self.segments = segments
        self.language = language
        self.promptTokens = promptTokens
        self.generationTokens = generationTokens
        self.totalTokens = totalTokens
        self.promptTps = promptTps
        self.generationTps = generationTps
        self.totalTime = totalTime
        self.peakMemoryUsage = peakMemoryUsage
    }
}

public struct STTGenerateParameters: Sendable {
    public let maxTokens: Int
    public let temperature: Float
    public let topP: Float
    public let topK: Int
    public let verbose: Bool
    public let language: String?

    public init(
        maxTokens: Int = 1024,
        temperature: Float = 0.0,
        topP: Float = 1.0,
        topK: Int = 0,
        verbose: Bool = false,
        language: String? = nil
    ) {
        self.maxTokens = maxTokens
        self.temperature = temperature
        self.topP = topP
        self.topK = topK
        self.verbose = verbose
        self.language = language
    }
}

public enum STTGeneration: Sendable {
    case token(String)
    case result(STTOutput)
}

public protocol STTGenerationModel: AnyObject {
    var defaultGenerationParameters: STTGenerateParameters { get }
    var sampleRate: Int { get }
    func generate(audio: MLXArray, generationParameters: STTGenerateParameters) -> STTOutput
    func generateStream(audio: MLXArray, generationParameters: STTGenerateParameters) -> AsyncThrowingStream<STTGeneration, Error>
}

public extension STTGenerationModel {
    var sampleRate: Int { 16_000 }
}

func makeSTTStream(
    _ produce: @escaping (AsyncThrowingStream<STTGeneration, Error>.Continuation) throws -> Void
) -> AsyncThrowingStream<STTGeneration, Error> {
    let producer = UncheckedSendableBox(produce)
    return AsyncThrowingStream { continuation in
        let task = Task.detached {
            do {
                try Task.checkCancellation()
                try producer.value(continuation)
                continuation.finish()
            } catch {
                continuation.finish(throwing: error)
            }
        }
        continuation.onTermination = { @Sendable _ in task.cancel() }
    }
}
