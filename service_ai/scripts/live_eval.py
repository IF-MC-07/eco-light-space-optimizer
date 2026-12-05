#!/usr/bin/env python3
"""Tool evaluasi model live (produksi) pada folder frame.

Menggunakan model dan parameter yang SAMA dengan produksi dari app/inference_realtime.py:
- MODEL_PATH
- CONF_THRESHOLD (dapat diubah via env CONF_THRESHOLD atau CLI --conf)
- INFERENCE_IMGSZ (dapat diubah via env INFERENCE_IMGSZ atau CLI --imgsz)
- Fallback nonaktif

Menghasilkan evaluasi per frame (eval_per_frame.csv) dan ringkasan metrik.
Mendukung deteksi peringatan frame beranotasi dari manifest.csv.
Mendukung mode --manual-sample 100 (manual_100.csv) dan perhitungan MAE.
"""

# Tanpa --conf/--imgsz, conf/iou/imgsz mengikuti konfigurasi service_ai; CLI dapat mengubah conf/imgsz.

from __future__ import annotations

import argparse
import csv
import hashlib
import os
import random
import sys
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple

# Pastikan path service_ai berada di sys.path
service_ai_dir = Path(__file__).resolve().parent.parent
if str(service_ai_dir) not in sys.path:
    sys.path.insert(0, str(service_ai_dir))

# Pastikan FALLBACK_MODEL_PATH dinonaktifkan sebelum inference_realtime dimuat/dijalankan
os.environ["FALLBACK_MODEL_PATH"] = ""


# ==============================================================================
# Fungsi Murni (dapat diuji unit tanpa memuat model)
# ==============================================================================

def calculate_sha256(filepath: Path) -> str:
    """Menghitung hash SHA256 dari berkas."""
    if not filepath.is_file():
        return "FILE_NOT_FOUND"
    h = hashlib.sha256()
    with open(filepath, "rb") as f:
        while chunk := f.read(65536):
            h.update(chunk)
    return h.hexdigest()


def check_manifest_frame_type(frames_dir: Path) -> Tuple[Optional[str], Optional[Path]]:
    """Memeriksa apakah ada manifest.csv di folder frame dan mengidentifikasi kolom 'jenis'.
    Mengembalikan (jenis, path_manifest):
    - ('beranotasi', path): jika terdapat baris beranotasi
    - ('mentah', path): jika semua baris mentah
    - ('tidak_tercatat', path): jika manifest ada tapi tanpa kolom jenis
    - (None, None): jika manifest tidak ditemukan
    """
    candidates = [
        frames_dir / "manifest.csv",
        frames_dir.parent / "manifest.csv" if frames_dir.parent else None,
    ]
    manifest_path = None
    for c in candidates:
        if c and c.is_file():
            manifest_path = c
            break

    if not manifest_path:
        return None, None

    try:
        with open(manifest_path, "r", encoding="utf-8") as f:
            reader = csv.DictReader(f)
            fieldnames = reader.fieldnames or []
            if "jenis" not in fieldnames:
                return "tidak_tercatat", manifest_path

            has_annotated = False
            has_raw = False
            for row in reader:
                j = (row.get("jenis") or "").strip().lower()
                if j == "beranotasi":
                    has_annotated = True
                elif j == "mentah":
                    has_raw = True

            if has_annotated:
                return "beranotasi", manifest_path
            elif has_raw:
                return "mentah", manifest_path
            return "tidak_tercatat", manifest_path
    except Exception:
        return "tidak_tercatat", manifest_path


def resolve_effective_config(
    cli_conf: Optional[float] = None,
    cli_imgsz: Optional[Any] = None,
) -> Tuple[float, Optional[int]]:
    """Menyelesaikan nilai conf dan imgsz efektif dengan prioritas:
    1. Argumen CLI bila diberikan
    2. Environment variable (CONF_THRESHOLD, INFERENCE_IMGSZ)
    3. Default sistem (conf: 0.30, imgsz: None/default)
    """
    # 1. Resolusi conf
    if cli_conf is not None:
        conf = float(cli_conf)
    else:
        env_conf = os.getenv("CONF_THRESHOLD")
        if env_conf is not None and env_conf.strip() != "":
            try:
                conf = float(env_conf.strip())
            except ValueError:
                conf = 0.30
        else:
            conf = 0.30

    # 2. Resolusi imgsz
    if cli_imgsz is not None:
        s = str(cli_imgsz).strip().lower()
        if s in ("", "none", "0", "default", "null"):
            imgsz = None
        else:
            try:
                parsed = int(s)
                imgsz = parsed if parsed > 0 else None
            except ValueError:
                imgsz = None
    else:
        env_imgsz = os.getenv("INFERENCE_IMGSZ")
        if env_imgsz is not None:
            s = env_imgsz.strip().lower()
            if s in ("", "none", "0", "default", "null"):
                imgsz = None
            else:
                try:
                    parsed = int(s)
                    imgsz = parsed if parsed > 0 else None
                except ValueError:
                    imgsz = None
        else:
            imgsz = None

    return conf, imgsz


def compute_live_eval_summary(
    counts: Sequence[int],
    expected: Optional[int] = None,
) -> Dict[str, Any]:
    """Menghitung metrik ringkasan dari daftar hitungan frame:
    - total_frames
    - active_frames (count > 0)
    - pct_active (% frame count > 0)
    - mean_count (rata-rata count)
    - exact_matches & exact_pct (bila expected diatur)
    - mae (bila expected diatur)
    """
    total = len(counts)
    if total == 0:
        res: Dict[str, Any] = {
            "total_frames": 0,
            "active_frames": 0,
            "pct_active": 0.0,
            "mean_count": 0.0,
        }
        if expected is not None:
            res["expected"] = expected
            res["exact_matches"] = 0
            res["exact_pct"] = 0.0
            res["mae"] = 0.0
        return res

    active = sum(1 for c in counts if c > 0)
    pct_active = (active / total) * 100.0
    mean_count = sum(counts) / float(total)

    res = {
        "total_frames": total,
        "active_frames": active,
        "pct_active": round(pct_active, 2),
        "mean_count": round(mean_count, 4),
    }

    if expected is not None:
        exact = sum(1 for c in counts if c == expected)
        exact_pct = (exact / total) * 100.0
        mae = sum(abs(c - expected) for c in counts) / float(total)
        res["expected"] = expected
        res["exact_matches"] = exact
        res["exact_pct"] = round(exact_pct, 2)
        res["mae"] = round(mae, 4)

    return res


def select_manual_sample(
    records: Sequence[Dict[str, Any]],
    sample_size: int = 100,
    seed: int = 42,
) -> List[Dict[str, Any]]:
    """Memilih N frame acak secara deterministik dengan seed tetap untuk verifikasi manual."""
    if not records:
        return []
    k = min(len(records), sample_size)
    rng = random.Random(seed)
    sampled = rng.sample(list(records), k)
    return [
        {
            "file": r["file"],
            "model_count": r.get("count_total", r.get("model_count", 0)),
            "manual_count": "",
        }
        for r in sampled
    ]


def score_manual_data(rows: Sequence[Dict[str, Any]]) -> Dict[str, Any]:
    """Menghitung metrik perbandingan dari file sampel manual yang telah diisi."""
    evaluated = []
    for r in rows:
        m_str = str(r.get("manual_count", "")).strip()
        if m_str == "":
            continue
        try:
            manual_val = int(m_str)
            model_val = int(r.get("model_count", 0))
            evaluated.append((model_val, manual_val))
        except ValueError:
            continue

    total = len(evaluated)
    if total == 0:
        return {
            "total_evaluated": 0,
            "exact_matches": 0,
            "exact_pct": 0.0,
            "mae": 0.0,
        }

    exact = sum(1 for model_val, manual_val in evaluated if model_val == manual_val)
    exact_pct = (exact / total) * 100.0
    mae = sum(abs(model_val - manual_val) for model_val, manual_val in evaluated) / float(total)

    return {
        "total_evaluated": total,
        "exact_matches": exact,
        "exact_pct": round(exact_pct, 2),
        "mae": round(mae, 4),
    }


def generate_powershell_verification_command(csv_path: str) -> str:
    """Menghasilkan perintah PowerShell satu baris untuk menghitung MAE dan % persis."""
    cmd = (
        f"$rows = Import-Csv '{csv_path}' | Where-Object {{ $_.manual_count -ne '' }}; "
        "$tot = $rows.Count; "
        "$exact = ($rows | Where-Object { [int]$_.model_count -eq [int]$_.manual_count }).Count; "
        "$mae = ($rows | ForEach-Object { [Math]::Abs([int]$_.model_count - [int]$_.manual_count) } | Measure-Object -Average).Average; "
        "Write-Host \"Hasil Manual: Total=$tot | Persis=$([Math]::Round($exact*100/$tot, 2))% | MAE=$([Math]::Round($mae, 4))\""
    )
    return cmd


# ==============================================================================
# Helper Resolusi & Eksekusi Inferensi Produksi
# ==============================================================================

def resolve_model_file(model_path_str: str, base_dir: Path) -> Path:
    p = Path(model_path_str)
    if not p.is_absolute():
        p = (base_dir / p).resolve()
    return p


def create_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Jalankan evaluasi model live (produksi) pada folder frame."
    )
    parser.add_argument(
        "--frames",
        type=str,
        default=None,
        help="Folder berisi gambar frame (JPG/PNG)",
    )
    parser.add_argument(
        "--out",
        type=str,
        default=None,
        help="Direktori keluaran evaluasi (default: eval_live_out atau folder frame)",
    )
    parser.add_argument(
        "--expected",
        type=int,
        default=None,
        help="Jumlah orang yang diharapkan N (menghitung MAE dan rasio persis N)",
    )
    parser.add_argument(
        "--conf",
        type=float,
        default=None,
        help="Override CONF_THRESHOLD (contoh: 0.25 atau 0.5)",
    )
    parser.add_argument(
        "--imgsz",
        type=str,
        default=None,
        help="Override INFERENCE_IMGSZ (contoh: 960 atau 'none' / '' untuk default)",
    )
    parser.add_argument(
        "--manual-sample",
        type=int,
        default=None,
        help="Tulis file manual_N.csv dari N frame acak (contoh: --manual-sample 100)",
    )
    parser.add_argument(
        "--seed",
        type=int,
        default=42,
        help="Seed acak untuk pemilihan sampel manual (default: 42)",
    )
    parser.add_argument(
        "--score-manual",
        type=str,
        default=None,
        help="Hitung skor MAE dan akurasi persis dari file manual_*.csv yang telah diisi",
    )
    parser.add_argument(
        "--limit",
        type=int,
        default=None,
        help="Batasi evaluasi pada N frame pertama",
    )
    return parser


def run_evaluation(
    frames_dir: Path,
    out_dir: Path,
    expected: Optional[int] = None,
    cli_conf: Optional[float] = None,
    cli_imgsz: Optional[Any] = None,
    manual_sample_size: Optional[int] = None,
    seed: int = 42,
    limit: Optional[int] = None,
) -> int:
    # 1. Periksa jenis frame dari manifest.csv
    frame_type, manifest_path = check_manifest_frame_type(frames_dir)
    if frame_type == "beranotasi":
        print("\n" + "=" * 70)
        print("⚠️ PERINGATAN EVALUASI: FRAME BERANOTASI TERDETEKSI!")
        print("=" * 70)
        print(f"Berkas manifest : {manifest_path}")
        print("Kolom 'jenis' pada manifest menunjukkan bahwa frame ini adalah BERANOTASI.")
        print("Frame yang sudah digambari kotak deteksi/teks visual akan mengganggu")
        print("akurasi model YOLO dan menghasilkan evaluasi yang bias/tidak valid.")
        print("Disarankan menggunakan frame MENTAH (diambil dengan mode --source pada live_capture.py).")
        print("=" * 70 + "\n")

    # 2. Impor modul inferensi produksi secara lokal
    from app import inference_realtime

    # 3. Selesaikan konfigurasi efektif
    conf, imgsz = resolve_effective_config(cli_conf, cli_imgsz)
    model_path_str = os.getenv("MODEL_PATH", inference_realtime.MODEL_PATH)
    fallback_status = "nonaktif"

    # Siapkan kwargs inferensi
    predict_kwargs = {
        "conf": conf,
        "iou": float(os.getenv("IOU_THRESHOLD", 0.45)),
        "classes": [0],
        "verbose": False,
        "save": False,
        "save_txt": False,
    }
    if imgsz is not None:
        predict_kwargs["imgsz"] = imgsz

    # Selesaikan path model dan hitung SHA256
    model_file = resolve_model_file(model_path_str, service_ai_dir)
    sha256_hash = calculate_sha256(model_file)

    # Pastikan MODEL_PATH menggunakan absolute path agar get_model() selalu menemukannya
    os.environ["MODEL_PATH"] = str(model_file)

    # Muat model produksi
    print("=" * 70)
    print("LIVE EVALUATION RUNNER (REUSE PRODUKSI)")
    print("=" * 70)
    print(f"Model File     : {model_file}")
    print(f"SHA256 Bobot   : {sha256_hash}")
    print(f"Conf Threshold : {conf}")
    print(f"Inference Imgsz: {imgsz if imgsz is not None else 'default (640)'}")
    print(f"Status Fallback: {fallback_status}")
    print(f"Jenis Frame    : {frame_type if frame_type else 'tidak tercatat'}")
    print(f"Frames Folder  : {frames_dir}")
    print(f"Output Folder  : {out_dir}")
    if expected is not None:
        print(f"Expected Count : {expected}")
    print("=" * 70)

    primary_model, _ = inference_realtime.get_model()
    if primary_model is None:
        print(f"❌ Gagal memuat model utama dari: {model_file}")
        return 1

    # Kumpulkan daftar file gambar
    valid_exts = {".jpg", ".jpeg", ".png", ".bmp", ".webp"}
    image_files = sorted([f for f in frames_dir.iterdir() if f.suffix.lower() in valid_exts])
    if limit and limit > 0:
        image_files = image_files[:limit]

    total_images = len(image_files)
    if total_images == 0:
        print(f"⚠️ Tidak ada berkas gambar ditemukan di: {frames_dir}")
        return 0

    out_dir.mkdir(parents=True, exist_ok=True)
    per_frame_csv = out_dir / "eval_per_frame.csv"

    import cv2

    records: List[Dict[str, Any]] = []
    counts: List[int] = []

    print(f"Memproses {total_images} frame...")
    t0 = time.perf_counter()

    for idx, img_path in enumerate(image_files, 1):
        frame = cv2.imread(str(img_path))
        if frame is None:
            continue

        results = primary_model.predict(frame, **predict_kwargs)
        boxes = results[0].boxes if results else None
        count_total = len(boxes) if boxes is not None else 0

        counts.append(count_total)
        records.append({
            "file": img_path.name,
            "count_total": count_total,
        })

        if idx % 50 == 0 or idx == total_images:
            print(f"  [{idx}/{total_images}] Selesai diproses...")

    total_time = time.perf_counter() - t0

    # Tulis CSV per frame
    with open(per_frame_csv, "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=["file", "count_total"])
        writer.writeheader()
        writer.writerows(records)

    # Hitung metrik ringkasan
    summary = compute_live_eval_summary(counts, expected=expected)

    # Cetak ringkasan
    print("\n" + "=" * 70)
    print("RINGKASAN HASIL EVALUASI LIVE")
    print("=" * 70)
    print(f"SHA256 Bobot        : {sha256_hash}")
    print(f"Confidence (conf)   : {conf}")
    print(f"Image Size (imgsz)  : {imgsz if imgsz is not None else 'default (640)'}")
    print(f"Status Fallback     : {fallback_status}")
    print(f"Jenis Frame         : {frame_type if frame_type else 'tidak tercatat'}")
    print(f"Jumlah Frame        : {summary['total_frames']}")
    print(f"Frame Count > 0     : {summary['active_frames']} ({summary['pct_active']}%)")
    print(f"Rata-rata Count     : {summary['mean_count']:.4f}")
    if expected is not None:
        print(f"Persis Expected ({expected}): {summary['exact_matches']} ({summary['exact_pct']}%)")
        print(f"MAE vs Expected     : {summary['mae']:.4f}")
    print(f"Waktu Eksekusi      : {total_time:.2f} detik ({total_images / max(total_time, 0.001):.1f} FPS)")
    print(f"Keluaran CSV        : {per_frame_csv}")
    print("=" * 70)

    # Tulis summary.txt
    summary_txt = out_dir / "summary.txt"
    with open(summary_txt, "w", encoding="utf-8") as f:
        f.write("=== HEADER KONFIGURASI ===\n")
        f.write(f"SHA256 Bobot: {sha256_hash}\n")
        f.write(f"conf: {conf}\n")
        f.write(f"imgsz: {imgsz if imgsz is not None else 'default'}\n")
        f.write(f"Status Fallback: {fallback_status}\n")
        f.write(f"Jenis Frame: {frame_type if frame_type else 'tidak tercatat'}\n\n")
        f.write("=== METRIK RINGKASAN ===\n")
        f.write(f"Jumlah Frame: {summary['total_frames']}\n")
        f.write(f"Frame Count > 0: {summary['active_frames']} ({summary['pct_active']}%)\n")
        f.write(f"Rata-rata Count: {summary['mean_count']:.4f}\n")
        if expected is not None:
            f.write(f"Persis Expected ({expected}): {summary['exact_matches']} ({summary['exact_pct']}%)\n")
            f.write(f"MAE vs Expected: {summary['mae']:.4f}\n")

    # Mode Manual Sampling
    if manual_sample_size is not None and manual_sample_size > 0:
        sampled = select_manual_sample(records, sample_size=manual_sample_size, seed=seed)
        manual_csv_path = out_dir / f"manual_{len(sampled)}.csv"
        with open(manual_csv_path, "w", newline="", encoding="utf-8") as f:
            writer = csv.DictWriter(f, fieldnames=["file", "model_count", "manual_count"])
            writer.writeheader()
            writer.writerows(sampled)

        print(f"\n[MANUAL SAMPLE] Berkas sampel manual ditulis: {manual_csv_path}")
        print(f"Total sampel: {len(sampled)} frame (seed={seed})")
        print("\nUntuk menghitung MAE dan % persis setelah mengisi kolom manual_count:")
        print("1. Melalui Python script:")
        print(f"   python scripts/live_eval.py --score-manual \"{manual_csv_path}\"")
        print("2. Melalui PowerShell langsung:")
        ps_cmd = generate_powershell_verification_command(str(manual_csv_path))
        print(f"   {ps_cmd}\n")

    return 0


def main(args_list: Optional[list[str]] = None) -> int:
    parser = create_parser()
    args = parser.parse_args(args_list)

    if args.score_manual:
        manual_path = Path(args.score_manual)
        if not manual_path.is_file():
            print(f"❌ Berkas tidak ditemukan: {manual_path}")
            return 1
        with open(manual_path, "r", encoding="utf-8") as f:
            reader = csv.DictReader(f)
            rows = list(reader)
        res = score_manual_data(rows)
        print("=" * 60)
        print(f"HASIL VERIFIKASI SAMPEL MANUAL: {manual_path.name}")
        print("=" * 60)
        print(f"Baris Terisi (Evaluasi) : {res['total_evaluated']} baris")
        print(f"Persis (Exact Match)    : {res['exact_matches']} ({res['exact_pct']}%)")
        print(f"Mean Absolute Error(MAE): {res['mae']:.4f}")
        print("=" * 60)
        return 0

    if not args.frames:
        parser.error("--frames wajib ditentukan (kecuali menggunakan --score-manual)")

    frames_dir = Path(args.frames)
    if not frames_dir.is_dir():
        print(f"❌ Direktori frames tidak ditemukan: {frames_dir}")
        return 1

    out_dir = Path(args.out) if args.out else (frames_dir / "eval_out")
    return run_evaluation(
        frames_dir=frames_dir,
        out_dir=out_dir,
        expected=args.expected,
        cli_conf=args.conf,
        cli_imgsz=args.imgsz,
        manual_sample_size=args.manual_sample,
        seed=args.seed,
        limit=args.limit,
    )


if __name__ == "__main__":
    sys.exit(main())
