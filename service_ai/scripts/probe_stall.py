# service_ai/scripts/probe_stall.py  (jalankan: py -3.13 scripts/probe_stall.py)
import sys, time, threading, datetime
sys.path.insert(0, ".")
from app.zona_loader import get_db_connection, release_connection

END = time.time() + 600
def ts(): return datetime.datetime.now().strftime("%H:%M:%S")

def probe_sleep():
    while time.time() < END:
        t = time.perf_counter(); time.sleep(1); d = time.perf_counter() - t
        if d > 2: print(f"{ts()} SLEEP terlambat {d:.1f}s -> mesin/proses beku", flush=True)

def probe_db():
    while time.time() < END:
        t = time.perf_counter()
        conn = get_db_connection()
        try:
            cur = conn.cursor(); cur.execute("SELECT 1"); cur.fetchone(); cur.close()
            conn.rollback()
        finally:
            release_connection(conn)
        d = time.perf_counter() - t
        if d > 1: print(f"{ts()} DB lambat {d:.1f}s", flush=True)
        time.sleep(1)

threading.Thread(target=probe_sleep, daemon=True).start()
probe_db()
print("selesai")