from app.dslb_repository import DslbRepository


def test_cycle_connection_satu_koneksi_per_siklus():
    dipinjam, dilepas = [], []
    conn = object()

    def get_conn():
        dipinjam.append(1)
        return conn

    repo = DslbRepository(get_conn_fn=get_conn, release_conn_fn=dilepas.append)
    with repo.cycle_connection():
        assert repo._acquire() is conn
        assert repo._acquire() is conn
        repo._release(conn)
        assert dilepas == []          # tidak dilepas selama siklus
    assert len(dipinjam) == 1         # hanya satu pengambilan untuk seluruh siklus
    assert dilepas == [conn]          # dilepas sekali di akhir
    
class _FakeCursor:
    def __enter__(self): return self
    def __exit__(self, *a): return False
    def execute(self, *a, **k): pass
    def fetchall(self): return []


class _FakeConn:
    def cursor(self, **k): return _FakeCursor()
    def commit(self): pass
    def rollback(self): pass


def test_metode_repo_tidak_melepas_koneksi_bersama():
    dilepas = []
    conn = _FakeConn()
    repo = DslbRepository(get_conn_fn=lambda: conn, release_conn_fn=dilepas.append)
    with repo.cycle_connection():
        repo.fetch_rooms()
        repo.fetch_active_camera_map()
        repo.fetch_simulated_counts()
        assert dilepas == []          # tidak boleh ada pelepasan di tengah siklus
    assert dilepas == [conn]          # satu pelepasan di akhir