#!/usr/bin/env python3
"""Tool pengambilan frame live service_ai (mendukung mode snapshot API dan kamera langsung).

1. Mode --source (Kamera Langsung):
   Membuka kamera langsung via open_capture untuk menyimpan frame MENTAH.
   PERINGATAN: Hanya digunakan saat service_ai dimatikan!
   Menulis jenis='mentah' ke manifest.csv.

2. Mode --api-url (Snapshot API):
   Mengambil frame dari endpoint /kamera/{id}/snapshot.
   PERINGATAN: Mengembalikan frame beranotasi (data['annotated']), bukan mentah.
   Menulis jenis='beranotasi' ke manifest.csv.
"""

# Capture-only: conf/iou/imgsz tidak digunakan karena skrip ini tidak menjalankan inferensi.

from __future__ import annotations

import argparse
import csv
import datetime
import os
import sys
import time
from pathlib import Path
from typing import Optional

import requests
from dotenv import load_dotenv

# Muat environment variable dari service_ai/.env bila ada
service_ai_dir = Path(__file__).resolve().parent.parent
env_path = service_ai_dir / ".env"
if env_path.is_file():
    load_dotenv(env_path)


def get_default_out_dir(label: str) -> Path:
    """Mengembalikan direktori output default: D:\\uji-kamera\\frames\\<label>."""
    base_drive = Path("D:/uji-kamera/frames") if Path("D:/").exists() else (service_ai_dir / "capture_frames")
    return base_drive / label


def open_capture(cam_source, timeout_ms=5000):
    """Membuka VideoCapture dengan konfigurasi yang sama persis dengan produksi."""
    import cv2
    if isinstance(cam_source, int) and os.name == 'nt':
        cap = cv2.VideoCapture(cam_source, cv2.CAP_DSHOW)
    else:
        cap = cv2.VideoCapture(cam_source, cv2.CAP_FFMPEG)
        try:
            cap.set(cv2.CAP_PROP_OPEN_TIMEOUT_MSEC, timeout_ms)
            cap.set(cv2.CAP_PROP_READ_TIMEOUT_MSEC, timeout_ms)
            cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
            cap.set(cv2.CAP_PROP_FOURCC, cv2.VideoWriter_fourcc(*'H264'))
        except Exception:
            pass
    return cap


def create_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Ambil frame live (mentah via --source atau beranotasi via --api-url) dan catat ke manifest.csv."
    )
    parser.add_argument(
        "--source",
        default=None,
        type=str,
        help="Indeks perangkat kamera (misal 0, 1) atau URL stream RTSP untuk capture frame MENTAH. "
             "PERINGATAN: Hanya untuk saat service_ai dimatikan!",
    )
    parser.add_argument(
        "--camera-id",
        default=None,
        type=str,
        help="ID kamera target (contoh: CAM-01, 1). Wajib jika menggunakan mode --api-url.",
    )
    parser.add_argument(
        "--interval",
        default=3.0,
        type=float,
        help="Interval pengambilan frame dalam detik (default: 3.0)",
    )
    parser.add_argument(
        "--minutes",
        default=None,
        type=float,
        help="Durasi pengambilan snapshot dalam menit (opsional; jika tidak diset, berjalan terus hingga Ctrl+C)",
    )
    parser.add_argument(
        "--label",
        default="unlabeled",
        type=str,
        help="Label kondisi frame (contoh: kosong, 1_orang, sedang, padat)",
    )
    parser.add_argument(
        "--out",
        default=None,
        type=str,
        help=r"Folder tujuan output (default: D:\uji-kamera\frames\<label>)",
    )
    parser.add_argument(
        "--api-url",
        default=os.getenv("CAMERA_BASE_URL", "http://localhost:8000"),
        type=str,
        help="Base URL API snapshot service_ai (default: http://localhost:8000 atau CAMERA_BASE_URL)",
    )
    parser.add_argument(
        "--max-frames",
        default=None,
        type=int,
        help="Batas maksimal frame yang diambil (opsional)",
    )
    return parser


def setup_manifest(manifest_path: Path) -> tuple[Any, csv.writer]:
    manifest_exists = manifest_path.is_file()
    csv_file = open(manifest_path, "a", newline="", encoding="utf-8")
    writer = csv.writer(csv_file)
    if not manifest_exists:
        writer.writerow(["file", "waktu_utc", "label", "jenis"])
        csv_file.flush()
    return csv_file, writer


# ==============================================================================
# 1. Mode Kamera Langsung (--source) -> Frame MENTAH
# ==============================================================================

def capture_direct_source(
    source_str: str,
    camera_id: str,
    interval: float,
    minutes: Optional[float],
    label: str,
    out_dir: Path,
    max_frames: Optional[int] = None,
) -> int:
    import cv2

    out_dir.mkdir(parents=True, exist_ok=True)
    manifest_path = out_dir / "manifest.csv"
    csv_file, writer = setup_manifest(manifest_path)

    cam_source = int(source_str) if source_str.isdigit() else source_str

    print("=" * 70)
    print("LIVE CAPTURE: MODE KAMERA LANGSUNG (--source)")
    print("=" * 70)
    print("⚠️ PERINGATAN: Mode ini membuka koneksi kamera secara langsung.")
    print("   PASTIKAN service_ai SEDANG DIMATIKAN!")
    print("   Perangkat kamera tidak dapat diakses oleh dua proses secara bersamaan.")
    print("-" * 70)
    print(f"Sumber Kamera : {cam_source}")
    print(f"Target ID     : {camera_id}")
    print(f"Jenis Frame   : MENTAH (asli tanpa anotasi visual/bounding box)")
    print(f"Interval      : {interval} detik")
    print(f"Durasi        : {f'{minutes} menit' if minutes else 'Tidak terbatas (Ctrl+C untuk berhenti)'}")
    print(f"Label         : {label}")
    print(f"Output Folder : {out_dir}")
    print(f"Manifest CSV  : {manifest_path}")
    print("=" * 70)

    cap = open_capture(cam_source)
    if not cap.isOpened():
        print(f"❌ Gagal membuka kamera dari sumber: {cam_source}")
        print("   Periksa apakah webcam terhubung atau sedang digunakan proses lain (misal service_ai).")
        csv_file.close()
        return 0

    start_time = time.time()
    end_time = (start_time + minutes * 60.0) if (minutes and minutes > 0) else None
    frame_count = 0
    fail_count = 0

    try:
        while True:
            now = time.time()
            if end_time and now >= end_time:
                print(f"\nDurasi {minutes} menit telah tercapai.")
                break
            if max_frames and frame_count >= max_frames:
                print(f"\nBatas maksimum {max_frames} frame telah tercapai.")
                break

            loop_start = time.time()
            ret, frame = cap.read()

            if not ret or frame is None:
                fail_count += 1
                print(f"[{frame_count:04d}] Gagal membaca frame dari kamera. Mencoba lagi...")
            else:
                now_utc = datetime.datetime.now(datetime.timezone.utc)
                timestamp_str = now_utc.strftime("%Y%m%d_%H%M%S")
                filename = f"{camera_id}_{timestamp_str}_{frame_count + 1:04d}.jpg"
                save_path = out_dir / filename

                cv2.imwrite(str(save_path), frame)
                writer.writerow([filename, now_utc.isoformat(), label, "mentah"])
                csv_file.flush()
                frame_count += 1
                print(f"[{frame_count:04d}] Tersimpan MENTAH: {filename} ({frame.shape[1]}x{frame.shape[0]}) | label: {label}")

            elapsed = time.time() - loop_start
            sleep_time = max(0.0, interval - elapsed)
            time.sleep(sleep_time)

    except KeyboardInterrupt:
        print("\nPengambilan frame dihentikan oleh pengguna (Ctrl+C).")
    finally:
        cap.release()
        csv_file.close()

    total_duration = time.time() - start_time
    print("-" * 70)
    print(f"Selesai! Total frame mentah tersimpan: {frame_count}")
    print(f"Total kegagalan                      : {fail_count}")
    print(f"Durasi aktif                         : {total_duration:.1f} detik")
    print(f"Manifest tersimpan di                : {manifest_path}")
    print("-" * 70)
    return frame_count


# ==============================================================================
# 2. Mode Snapshot API (--api-url) -> Frame BERANOTASI
# ==============================================================================

def capture_api_snapshot(
    camera_id: str,
    interval: float,
    minutes: Optional[float],
    label: str,
    out_dir: Path,
    api_url: str,
    max_frames: Optional[int] = None,
) -> int:
    out_dir.mkdir(parents=True, exist_ok=True)
    manifest_path = out_dir / "manifest.csv"
    csv_file, writer = setup_manifest(manifest_path)

    secret_key = os.getenv("CAMERA_SECRET_KEY")
    headers = {}
    if secret_key:
        headers["x-ai-secret"] = secret_key

    snapshot_endpoint = f"{api_url.rstrip('/')}/kamera/{camera_id}/snapshot"

    print("=" * 70)
    print("LIVE CAPTURE: MODE API SNAPSHOT (--api-url)")
    print("=" * 70)
    print("⚠️ PERINGATAN: Endpoint snapshot mengembalikan frame BERANOTASI (data['annotated'])")
    print("   yang sudah terisi kotak deteksi dan label visual.")
    print("   JANGAN gunakan frame beranotasi untuk evaluasi model!")
    print("   Gunakan mode --source untuk mengambil frame mentah saat service_ai dimatikan.")
    print("-" * 70)
    print(f"Target Kamera : {camera_id}")
    print(f"Endpoint      : {snapshot_endpoint}")
    print(f"Jenis Frame   : BERANOTASI")
    print(f"Interval      : {interval} detik")
    print(f"Durasi        : {f'{minutes} menit' if minutes else 'Tidak terbatas (Ctrl+C untuk berhenti)'}")
    print(f"Label         : {label}")
    print(f"Output Folder : {out_dir}")
    print(f"Manifest CSV  : {manifest_path}")
    print(f"Autentikasi   : {'Header x-ai-secret aktif [REDACTED]' if secret_key else 'Tanpa secret key'}")
    print("=" * 70)

    start_time = time.time()
    end_time = (start_time + minutes * 60.0) if (minutes and minutes > 0) else None
    frame_count = 0
    fail_count = 0

    try:
        while True:
            now = time.time()
            if end_time and now >= end_time:
                print(f"\nDurasi {minutes} menit telah tercapai.")
                break
            if max_frames and frame_count >= max_frames:
                print(f"\nBatas maksimum {max_frames} frame telah tercapai.")
                break

            loop_start = time.time()
            now_utc = datetime.datetime.now(datetime.timezone.utc)
            timestamp_str = now_utc.strftime("%Y%m%d_%H%M%S")
            filename = f"{camera_id}_{timestamp_str}_{frame_count + 1:04d}.jpg"
            save_path = out_dir / filename

            try:
                resp = requests.get(snapshot_endpoint, headers=headers, timeout=10)
                if resp.status_code == 200:
                    with open(save_path, "wb") as f_img:
                        f_img.write(resp.content)
                    writer.writerow([filename, now_utc.isoformat(), label, "beranotasi"])
                    csv_file.flush()
                    frame_count += 1
                    print(
                        f"[{frame_count:04d}] Tersimpan BERANOTASI: {filename} ({len(resp.content)} bytes) | label: {label}"
                    )
                elif resp.status_code == 503:
                    fail_count += 1
                    print(f"[{frame_count:04d}] Status 503: Belum ada frame dari kamera {camera_id}. Menunggu...")
                else:
                    fail_count += 1
                    print(f"[{frame_count:04d}] Gagal: HTTP {resp.status_code} ({resp.text[:100]})")
            except requests.exceptions.RequestException as exc:
                fail_count += 1
                print(f"[{frame_count:04d}] Request Error: {exc}")

            elapsed = time.time() - loop_start
            sleep_time = max(0.0, interval - elapsed)
            time.sleep(sleep_time)

    except KeyboardInterrupt:
        print("\nPengambilan frame dihentikan oleh pengguna (Ctrl+C).")
    finally:
        csv_file.close()

    total_duration = time.time() - start_time
    print("-" * 70)
    print(f"Selesai! Total frame beranotasi tersimpan : {frame_count}")
    print(f"Total kegagalan                          : {fail_count}")
    print(f"Durasi aktif                             : {total_duration:.1f} detik")
    print(f"Manifest tersimpan di                    : {manifest_path}")
    print("-" * 70)
    return frame_count


def main(args_list: Optional[list[str]] = None) -> int:
    parser = create_parser()
    args = parser.parse_args(args_list)

    out_dir = Path(args.out) if args.out else get_default_out_dir(args.label)

    # Mode 1: --source (Kamera langsung)
    if args.source is not None:
        camera_id = args.camera_id if args.camera_id else f"CAM-{args.source}"
        capture_direct_source(
            source_str=args.source,
            camera_id=camera_id,
            interval=args.interval,
            minutes=args.minutes,
            label=args.label,
            out_dir=out_dir,
            max_frames=args.max_frames,
        )
        return 0

    # Mode 2: --api-url (Snapshot API)
    if not args.camera_id:
        parser.error("--camera-id wajib ditentukan jika tidak menggunakan mode --source")

    capture_api_snapshot(
        camera_id=args.camera_id,
        interval=args.interval,
        minutes=args.minutes,
        label=args.label,
        out_dir=out_dir,
        api_url=args.api_url,
        max_frames=args.max_frames,
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
