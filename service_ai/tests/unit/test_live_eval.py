import importlib.util
import os
from pathlib import Path
import pytest

# Load live_eval dynamically without loading heavy models or running scripts
service_ai_dir = Path(__file__).resolve().parent.parent.parent
live_eval_path = service_ai_dir / "scripts" / "live_eval.py"
spec = importlib.util.spec_from_file_location("live_eval", str(live_eval_path))
live_eval = importlib.util.module_from_spec(spec)
spec.loader.exec_module(live_eval)


# ==============================================================================
# 1. Metrik Ringkasan (compute_live_eval_summary)
# ==============================================================================

def test_compute_live_eval_summary_without_expected():
    """Menguji perhitungan metrik tanpa opsi expected."""
    counts = [0, 1, 2, 0, 3, 0]  # total=6, active=3, sum=6 -> mean=1.0
    summary = live_eval.compute_live_eval_summary(counts)

    assert summary["total_frames"] == 6
    assert summary["active_frames"] == 3
    assert summary["pct_active"] == 50.0
    assert summary["mean_count"] == 1.0
    assert "expected" not in summary
    assert "mae" not in summary


def test_compute_live_eval_summary_with_expected():
    """Menguji perhitungan metrik dengan opsi expected (persis & MAE)."""
    counts = [0, 0, 1, 0, 2]  # total=5, sum=3
    # expected = 0: persis=3 (60%), diffs=[0, 0, 1, 0, 2] -> sum=3 -> mae=0.6
    summary = live_eval.compute_live_eval_summary(counts, expected=0)

    assert summary["total_frames"] == 5
    assert summary["active_frames"] == 2
    assert summary["pct_active"] == 40.0
    assert summary["mean_count"] == 0.6
    assert summary["expected"] == 0
    assert summary["exact_matches"] == 3
    assert summary["exact_pct"] == 60.0
    assert summary["mae"] == 0.6


def test_compute_live_eval_summary_empty():
    """Menguji penanganan list kosong tanpa ZeroDivisionError."""
    summary_no_exp = live_eval.compute_live_eval_summary([])
    assert summary_no_exp["total_frames"] == 0
    assert summary_no_exp["pct_active"] == 0.0
    assert summary_no_exp["mean_count"] == 0.0

    summary_with_exp = live_eval.compute_live_eval_summary([], expected=5)
    assert summary_with_exp["total_frames"] == 0
    assert summary_with_exp["exact_matches"] == 0
    assert summary_with_exp["exact_pct"] == 0.0
    assert summary_with_exp["mae"] == 0.0


# ==============================================================================
# 2. Pemilihan Sampel Manual (select_manual_sample)
# ==============================================================================

def test_select_manual_sample_deterministic():
    """Sampel acak harus deterministik dengan seed yang sama dan berbeda pada seed lain."""
    records = [{"file": f"frame_{i:04d}.jpg", "count_total": i % 3} for i in range(250)]

    sample1 = live_eval.select_manual_sample(records, sample_size=100, seed=42)
    sample2 = live_eval.select_manual_sample(records, sample_size=100, seed=42)
    sample3 = live_eval.select_manual_sample(records, sample_size=100, seed=99)

    assert len(sample1) == 100
    assert len(sample2) == 100
    assert len(sample3) == 100

    # Deterministik dengan seed yang sama
    assert [r["file"] for r in sample1] == [r["file"] for r in sample2]
    # Berbeda dengan seed lain
    assert [r["file"] for r in sample1] != [r["file"] for r in sample3]

    # Format kolom: file, model_count, manual_count kosong
    for r in sample1:
        assert "file" in r
        assert "model_count" in r
        assert r["manual_count"] == ""


def test_select_manual_sample_smaller_than_requested():
    """Bila total frame lebih sedikit dari ukuran sampel, ambil semua frame yang ada."""
    records = [{"file": f"f_{i}.jpg", "count_total": i} for i in range(35)]
    sample = live_eval.select_manual_sample(records, sample_size=100, seed=42)

    assert len(sample) == 35
    assert set(r["file"] for r in sample) == set(f"f_{i}.jpg" for i in range(35))


def test_select_manual_sample_empty():
    """Menguji penanganan record kosong."""
    assert live_eval.select_manual_sample([]) == []


# ==============================================================================
# 3. Verifikasi & Skoring Sampel Manual (score_manual_data)
# ==============================================================================

def test_score_manual_data():
    """Menguji perhitungan MAE dan rasio persis dari baris manual yang diisi."""
    rows = [
        {"file": "1.jpg", "model_count": "2", "manual_count": "2"},  # persis, diff=0
        {"file": "2.jpg", "model_count": "1", "manual_count": "2"},  # diff=1
        {"file": "3.jpg", "model_count": "0", "manual_count": "0"},  # persis, diff=0
        {"file": "4.jpg", "model_count": "3", "manual_count": "1"},  # diff=2
        {"file": "5.jpg", "model_count": "2", "manual_count": ""},   # belum diisi -> abaikan
        {"file": "6.jpg", "model_count": "1", "manual_count": "x"},  # invalid -> abaikan
    ]
    # Evaluated = 4 baris, exact = 2 (50.0%), diffs = [0, 1, 0, 2] -> sum=3 -> mae=0.75
    res = live_eval.score_manual_data(rows)

    assert res["total_evaluated"] == 4
    assert res["exact_matches"] == 2
    assert res["exact_pct"] == 50.0
    assert res["mae"] == 0.75


def test_score_manual_data_empty():
    """Menguji penanganan bila belum ada baris yang diisi manual."""
    rows = [{"file": "1.jpg", "model_count": "2", "manual_count": ""}]
    res = live_eval.score_manual_data(rows)

    assert res["total_evaluated"] == 0
    assert res["exact_matches"] == 0
    assert res["exact_pct"] == 0.0
    assert res["mae"] == 0.0


# ==============================================================================
# 4. Deteksi Kolom Jenis di Manifest (check_manifest_frame_type)
# ==============================================================================

def test_check_manifest_frame_type_beranotasi(tmp_path):
    """Mendeteksi jenis beranotasi pada manifest.csv."""
    manifest = tmp_path / "manifest.csv"
    manifest.write_text("file,waktu_utc,label,jenis\nframe1.jpg,2026-11-27T00:00:00Z,kosong,beranotasi\n", encoding="utf-8")

    frame_type, path = live_eval.check_manifest_frame_type(tmp_path)
    assert frame_type == "beranotasi"
    assert path == manifest


def test_check_manifest_frame_type_mentah(tmp_path):
    """Mendeteksi jenis mentah pada manifest.csv."""
    manifest = tmp_path / "manifest.csv"
    manifest.write_text("file,waktu_utc,label,jenis\nframe1.jpg,2026-11-27T00:00:00Z,kosong,mentah\n", encoding="utf-8")

    frame_type, path = live_eval.check_manifest_frame_type(tmp_path)
    assert frame_type == "mentah"
    assert path == manifest


def test_check_manifest_frame_type_tidak_tercatat(tmp_path):
    """Manifest lama tanpa kolom 'jenis' terdeteksi sebagai 'tidak_tercatat'."""
    manifest = tmp_path / "manifest.csv"
    manifest.write_text("file,waktu_utc,label\nframe1.jpg,2026-11-27T00:00:00Z,kosong\n", encoding="utf-8")

    frame_type, path = live_eval.check_manifest_frame_type(tmp_path)
    assert frame_type == "tidak_tercatat"
    assert path == manifest


def test_check_manifest_frame_type_not_found(tmp_path):
    """Jika tidak ada manifest.csv, mengembalikan None, None."""
    frame_type, path = live_eval.check_manifest_frame_type(tmp_path)
    assert frame_type is None
    assert path is None


# ==============================================================================
# 5. Resolusi Konfigurasi Efektif (resolve_effective_config)
# ==============================================================================

def test_resolve_effective_config_from_env(monkeypatch):
    """Resolusi nilai dari environment variables."""
    monkeypatch.setenv("CONF_THRESHOLD", "0.25")
    monkeypatch.setenv("INFERENCE_IMGSZ", "960")

    conf, imgsz = live_eval.resolve_effective_config()
    assert conf == 0.25
    assert imgsz == 960


def test_resolve_effective_config_empty_imgsz(monkeypatch):
    """INFERENCE_IMGSZ kosong atau '0' menghasilkan imgsz=None (default 640)."""
    monkeypatch.setenv("CONF_THRESHOLD", "0.5")
    monkeypatch.setenv("INFERENCE_IMGSZ", "")

    conf, imgsz = live_eval.resolve_effective_config()
    assert conf == 0.5
    assert imgsz is None


def test_resolve_effective_config_cli_overrides(monkeypatch):
    """Argumen CLI meng-override environment variables."""
    monkeypatch.setenv("CONF_THRESHOLD", "0.25")
    monkeypatch.setenv("INFERENCE_IMGSZ", "960")

    conf, imgsz = live_eval.resolve_effective_config(cli_conf=0.5, cli_imgsz="none")
    assert conf == 0.5
    assert imgsz is None


# ==============================================================================
# 6. Utilitas SHA256 & Perintah PowerShell
# ==============================================================================

def test_calculate_sha256(tmp_path):
    """Menghitung hash SHA256 dari berkas sementara."""
    test_file = tmp_path / "sample.bin"
    test_file.write_bytes(b"hello ecolight test")
    import hashlib
    expected_hash = hashlib.sha256(b"hello ecolight test").hexdigest()

    assert live_eval.calculate_sha256(test_file) == expected_hash
    assert live_eval.calculate_sha256(tmp_path / "non_existent.bin") == "FILE_NOT_FOUND"


def test_generate_powershell_verification_command():
    """Memastikan perintah PowerShell yang dihasilkan memuat kata kunci penting."""
    cmd = live_eval.generate_powershell_verification_command("D:\\test\\manual_100.csv")
    assert "Import-Csv" in cmd
    assert "manual_count" in cmd
    assert "model_count" in cmd
    assert "Measure-Object" in cmd
    assert "D:\\test\\manual_100.csv" in cmd
