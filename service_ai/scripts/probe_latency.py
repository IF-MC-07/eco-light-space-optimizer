import os, time, psycopg2
from dotenv import load_dotenv; load_dotenv()
url = os.environ["SUPABASE_DATABASE_URL"]
ts = []
for i in range(5):
    t = time.perf_counter(); c = psycopg2.connect(url, sslmode="require", connect_timeout=30)
    ts.append(time.perf_counter() - t); c.close()
print("buka koneksi baru (detik):", [round(x, 2) for x in ts])
c = psycopg2.connect(url, sslmode="require"); cur = c.cursor(); rt = []
for i in range(10):
    t = time.perf_counter(); cur.execute("SELECT 1"); cur.fetchone(); rt.append(time.perf_counter() - t); time.sleep(0.2)
print("SELECT 1 pada koneksi terbuka (ms):", [round(x * 1000) for x in rt])
