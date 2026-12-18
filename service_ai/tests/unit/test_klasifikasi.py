import sys
sys.path.insert(0, "service_ai")
from app.dslb_core import classify_status, occupancy_percentage

kasus = [
    ("1. 0 orang",         0, 20,   {}),
    ("2. 7 orang",         7, 20,   {}),
    ("3. 8 orang",         8, 20,   {}),
    ("4. 14 orang",       14, 20,   {}),
    ("5. 15 orang",       15, 20,   {}),
    ("6. 25 orang",       25, 20,   {}),
    ("7. kapasitas kosong", 3, None, {}),
    ("8a. data basi",      5, 20,   {"is_stale": True}),
    ("8b. kamera mati",    5, 20,   {"camera_available": False}),
]
for nama, n, cap, kw in kasus:
    print(f"{nama:<22} persen={occupancy_percentage(n, cap)!s:<7} status={classify_status(n, cap, **kw)}")
    