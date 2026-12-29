import os, time, socket, urllib.parse, psycopg2
from dotenv import load_dotenv; load_dotenv()
u = urllib.parse.urlparse(os.environ["SUPABASE_DATABASE_URL"])
host, port = u.hostname, u.port or 5432
t = time.perf_counter(); infos = socket.getaddrinfo(host, port, proto=socket.IPPROTO_TCP)
print("DNS", round(time.perf_counter()-t, 2), "s; keluarga alamat:", sorted({i[0].name for i in infos}))
for fam, _, _, _, addr in infos:
    t = time.perf_counter()
    try:
        s = socket.socket(fam); s.settimeout(20); s.connect(addr); s.close()
        print(fam.name, "TCP ok", round(time.perf_counter()-t, 2), "s")
    except Exception as e:
        print(fam.name, "TCP gagal", round(time.perf_counter()-t, 2), "s", type(e).__name__)
for i in range(3):
    t = time.perf_counter()
    c = psycopg2.connect(os.environ["SUPABASE_DATABASE_URL"], sslmode="require", connect_timeout=30)
    print("connect", i+1, round(time.perf_counter()-t, 2), "s"); c.close()
