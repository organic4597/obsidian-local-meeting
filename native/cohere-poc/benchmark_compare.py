#!/usr/bin/env python3
"""Compare Python mlx-audio Cohere Transcribe 2 against native Swift PoC."""
import argparse
import json
import os
import resource
import statistics
import struct
import subprocess
import sys
import time
import wave
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "worker"))


def levenshtein(a: str, b: str) -> int:
    if a == b:
        return 0
    if not a:
        return len(b)
    if not b:
        return len(a)
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        curr = [i]
        for j, cb in enumerate(b, 1):
            cost = 0 if ca == cb else 1
            curr.append(min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost))
        prev = curr
    return prev[-1]


def wav_duration(path: Path) -> float:
    with wave.open(str(path), "rb") as wf:
        return wf.getnframes() / float(wf.getframerate())


def run_python(model_dir: str, cases: list[tuple[str, str]], mode: str, runs: int, word_timestamps: bool) -> dict:
    import mlx.core as mx
    from asr_backend import CohereTranscribe2Backend

    t_load0 = time.perf_counter()
    backend = CohereTranscribe2Backend(model_dir, transcript_mode=mode)
    load_ms = (time.perf_counter() - t_load0) * 1000.0

    results = {}
    for wav_path, lang in cases:
        name = Path(wav_path).stem
        run_rows = []
        last_res = None
        for run_idx in range(1, runs + 1):
            mx.reset_peak_memory()
            t0 = time.perf_counter()
            res = backend.transcribe(
                wav_path,
                language=lang,
                word_timestamps=word_timestamps,
                transcript_mode=mode,
            )
            infer_ms = (time.perf_counter() - t0) * 1000.0
            last_res = res
            run_rows.append(
                {
                    "run": run_idx,
                    "inferMs": infer_ms,
                    "mlxPeakBytes": int(mx.get_peak_memory()),
                    "mlxActiveBytes": int(mx.get_active_memory()),
                    "mlxCacheBytes": int(mx.get_cache_memory()),
                    "peakRssBytes": int(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss),
                }
            )
        results[name] = {
            "engine": f"cohere_asr_v2_mlx_python_{mx.__version__}",
            "durationSec": wav_duration(Path(wav_path)),
            "language": lang,
            "transcriptMode": mode,
            "wordTimestamps": word_timestamps,
            "loadMs": load_ms,
            "text": last_res.text if last_res else "",
            "words": [
                {"word": w.text, "start": w.start_time, "end": w.end_time}
                for w in (last_res.words if last_res else [])
            ],
            "runs": run_rows,
        }
    return results


def run_swift(binary: str, model_dir: str, cases: list[tuple[str, str]], mode: str, runs: int, word_timestamps: bool) -> dict:
    results = {}
    for wav_path, lang in cases:
        name = Path(wav_path).stem
        cmd = [
            binary,
            "--model",
            model_dir,
            "--wav",
            wav_path,
            "--language",
            lang,
            "--mode",
            mode,
            "--runs",
            str(runs),
            "--json",
        ]
        if word_timestamps:
            cmd.append("--word-timestamps")
        proc = subprocess.run(cmd, check=True, capture_output=True, text=True)
        line = proc.stdout.strip().splitlines()[-1]
        results[name] = json.loads(line)
    return results


def compare(py_res: dict, sw_res: dict) -> dict:
    summary = {}
    for name in sorted(set(py_res) & set(sw_res)):
        p = py_res[name]
        s = sw_res[name]
        pt = p["text"].strip()
        st = s["text"].strip()
        dist = levenshtein(pt, st)
        cer_vs_py = dist / max(1, len(pt))
        pw = p.get("words", [])
        sw = s.get("words", [])
        matched = min(len(pw), len(sw))
        start_deltas = []
        end_deltas = []
        word_text_matches = 0
        for i in range(matched):
            if pw[i]["word"] == sw[i]["word"]:
                word_text_matches += 1
                start_deltas.append(abs(pw[i]["start"] - sw[i]["start"]) * 1000.0)
                end_deltas.append(abs(pw[i]["end"] - sw[i]["end"]) * 1000.0)
        all_deltas = start_deltas + end_deltas
        py_warm = [r["inferMs"] for r in p["runs"][1:]] or [r["inferMs"] for r in p["runs"]]
        sw_warm = [r["inferMs"] for r in s["runs"][1:]] or [r["inferMs"] for r in s["runs"]]
        summary[name] = {
            "durationSec": round(p["durationSec"], 3),
            "exactTextMatch": pt == st,
            "editDistance": dist,
            "cerVsPython": round(cer_vs_py, 5),
            "pythonWords": len(pw),
            "swiftWords": len(sw),
            "alignedWordMatches": word_text_matches,
            "wordDeltaMeanMs": round(statistics.mean(all_deltas), 2) if all_deltas else None,
            "wordDeltaMaxMs": round(max(all_deltas), 2) if all_deltas else None,
            "pythonLoadMs": round(p["loadMs"], 1),
            "swiftLoadMs": round(s["loadMs"], 1),
            "pythonWarmMedianMs": round(statistics.median(py_warm), 1),
            "swiftWarmMedianMs": round(statistics.median(sw_warm), 1),
            "pythonMlxPeakMB": round(max(r["mlxPeakBytes"] for r in p["runs"]) / (1024 * 1024), 1),
            "swiftMlxPeakMB": round(max(r["mlxPeakBytes"] for r in s["runs"]) / (1024 * 1024), 1),
            "pythonRssPeakMB": round(max(r["peakRssBytes"] for r in p["runs"]) / (1024 * 1024), 1),
            "swiftRssPeakMB": round(max(r["peakRssBytes"] for r in s["runs"]) / (1024 * 1024), 1),
            "pythonText": pt,
            "swiftText": st,
        }
    return summary


def test_host_mode(binary: str, model_dir: str, wav_path: str, language: str = "ko") -> dict:
    with wave.open(wav_path, "rb") as wf:
        assert wf.getframerate() == 16000 and wf.getnchannels() == 1 and wf.getsampwidth() == 2
        raw_i16 = wf.readframes(wf.getnframes())
    n = len(raw_i16) // 2
    samples = [v / 32768.0 for v in struct.unpack(f"<{n}h", raw_i16)]

    def frame(val):
        body = json.dumps(val).encode()
        return struct.pack(">I", len(body)) + body

    def read_frame(stream):
        hdr = stream.read(4)
        if len(hdr) != 4:
            return None
        sz = struct.unpack(">I", hdr)[0]
        return json.loads(stream.read(sz))

    rfd, wfd = os.pipe()
    proc = subprocess.Popen(
        [binary, "--host", "--model", model_dir, "--pcm-fd", str(rfd)],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        pass_fds=(rfd,),
    )
    os.close(rfd)
    try:
        proc.stdin.write(
            frame(
                {
                    "type": "start",
                    "protocol": 1,
                    "meetingId": "d1-poc-meeting",
                    "generation": 0,
                    "sampleRate": 16000,
                    "language": language,
                    "wordTimestamps": True,
                }
            )
        )
        proc.stdin.flush()
        ready = read_frame(proc.stdout)
        chunk = 16000  # 1s
        seq = 1
        offset = 0
        while offset < n:
            part = samples[offset : offset + chunk]
            end = offset + len(part)
            proc.stdin.write(
                frame({"type": "append", "sequence": seq, "startFrame": offset, "endFrame": end, "samples": len(part)})
            )
            proc.stdin.flush()
            os.write(wfd, struct.pack(f"<{len(part)}f", *part))
            partial = read_frame(proc.stdout)
            assert partial["type"] == "partial" and partial["endFrame"] == end
            seq += 1
            offset = end
        proc.stdin.write(frame({"type": "flush"}))
        proc.stdin.flush()
        final = read_frame(proc.stdout)
        flushed = read_frame(proc.stdout)
        proc.stdin.write(frame({"type": "close"}))
        proc.stdin.flush()
        closed = read_frame(proc.stdout)
        rc = proc.wait(timeout=30)
        return {
            "returncode": rc,
            "ready": ready,
            "finalText": final.get("text"),
            "finalWords": len(final.get("words", [])),
            "cursorFrame": flushed.get("cursorFrame"),
            "closed": closed.get("type") == "closed",
        }
    finally:
        os.close(wfd)
        if proc.poll() is None:
            proc.kill()
            proc.wait()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", required=True)
    ap.add_argument("--case", action="append", default=[], help="path:lang")
    ap.add_argument("--mode", default="clean", choices=["clean", "verbatim"])
    ap.add_argument("--runs", type=int, default=3)
    ap.add_argument("--no-word-timestamps", action="store_true")
    ap.add_argument("--python-only", action="store_true")
    ap.add_argument("--python-json")
    ap.add_argument("--swift-bin")
    ap.add_argument("--swift-json")
    ap.add_argument("--test-host-wav")
    args = ap.parse_args()

    cases = [tuple(c.rsplit(":", 1)) for c in args.case]
    wt = not args.no_word_timestamps

    if args.test_host_wav:
        if not args.swift_bin:
            raise SystemExit("--swift-bin required for --test-host-wav")
        print(json.dumps(test_host_mode(args.swift_bin, args.model, args.test_host_wav), ensure_ascii=False, indent=2))
        return

    if args.python_only:
        py_res = run_python(args.model, cases, args.mode, args.runs, wt)
        if args.python_json:
            Path(args.python_json).write_text(json.dumps(py_res, ensure_ascii=False, indent=2))
        print(json.dumps(py_res, ensure_ascii=False, indent=2))
        return

    py_res = json.loads(Path(args.python_json).read_text()) if args.python_json and Path(args.python_json).exists() else run_python(args.model, cases, args.mode, args.runs, wt)
    sw_res = run_swift(args.swift_bin, args.model, cases, args.mode, args.runs, wt)
    if args.swift_json:
        Path(args.swift_json).write_text(json.dumps(sw_res, ensure_ascii=False, indent=2))
    print(json.dumps(compare(py_res, sw_res), ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
