import os
import sys
from unittest.mock import MagicMock, patch
import pytest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), '../../')))

from app.decision_engine import DecisionEngine


class TestDecisionEngineDelayOff:
    @pytest.fixture
    def engine(self):
        with patch.dict(os.environ, {
            "DELAY_ON_LIGHT_SECONDS": "5",
            "DELAY_ON_AC_MINUTES": "1",
            "DELAY_OFF_MINUTES": "1",  # 60 detik delay
            "COMPRESSOR_PROTECTION_SECONDS": "180",
        }):
            return DecisionEngine()

    @pytest.fixture
    def mock_db_connection(self, monkeypatch):
        import app.decision_engine as decision_engine_module

        mock_conn = MagicMock()
        mock_cur = MagicMock()
        mock_conn.cursor.return_value.__enter__.return_value = mock_cur
        mock_cur.fetchone.return_value = (1,)  # relay_channel = 1
        monkeypatch.setattr(decision_engine_module, 'get_db_connection', lambda: mock_conn)
        return mock_cur

    @pytest.fixture
    def mock_mqtt(self, monkeypatch):
        import app.decision_engine as decision_engine_module

        mock_mqtt = MagicMock()
        monkeypatch.setattr(decision_engine_module, 'mqtt_commander', mock_mqtt)
        return mock_mqtt

    @patch('app.decision_engine.time.time')
    def test_case_a_count_zero_continuous_for_delay_plus_one_second(
        self, mock_time, engine, mock_db_connection, mock_mqtt
    ):
        """Kasus (a): count=0 terus-menerus selama delay+1 detik dengan lampu ON
        -> send_light_command("OFF") dipanggil sekali."""
        engine._camera_room_cache["cam_1"] = 1
        engine.zone_states = {
            10: {
                "zone_id": 10,
                "zone_name": "ZoneA",
                "room_id": 1,
                "current_status": "ON",
                "occupied_since": None,
                "empty_since": None,
                "pending_on": False,
                "pending_off": False,
            }
        }
        engine.ac_states = {}
        engine._initialized_cameras.add("cam_1")

        delay_seconds = engine.delay_off_seconds  # 60.0 detik

        # 1. t = 100.0: Awal terdeteksi kosong (count=0)
        mock_time.return_value = 100.0
        engine.process_inference("cam_1", {"ZoneA": 0})
        assert engine.zone_states[10]["pending_off"] is True
        assert engine.zone_states[10]["empty_since"] == 100.0
        assert mock_mqtt.send_light_command.call_count == 0

        # 2. t = 130.0: Masih di tengah delay (elapsed = 30s < 60s)
        mock_time.return_value = 130.0
        engine.process_inference("cam_1", {"ZoneA": 0})
        assert mock_mqtt.send_light_command.call_count == 0
        assert engine.zone_states[10]["current_status"] == "ON"

        # 3. t = 161.0: Delay + 1 detik (100.0 + 60.0 + 1.0 = 161.0)
        mock_time.return_value = 100.0 + delay_seconds + 1.0
        engine.process_inference("cam_1", {"ZoneA": 0})

        # Verifikasi send_light_command("OFF") dipanggil tepat sekali
        mock_mqtt.send_light_command.assert_called_once_with(
            room_id=1,
            relay_channel=1,
            command="OFF",
            zone_id=10,
            zone_name="ZoneA",
            source="ai_decision",
        )
        assert engine.zone_states[10]["current_status"] == "OFF"
        assert engine.zone_states[10]["pending_off"] is False
        assert engine.zone_states[10]["empty_since"] is None

        # 4. t = 170.0: Panggilan selanjutnya saat sudah OFF tidak memanggil send_light_command lagi
        mock_time.return_value = 170.0
        engine.process_inference("cam_1", {"ZoneA": 0})
        assert mock_mqtt.send_light_command.call_count == 1

    @patch('app.decision_engine.time.time')
    def test_case_b_count_positive_in_the_middle_of_delay_aborts_turn_off(
        self, mock_time, engine, mock_db_connection, mock_mqtt
    ):
        """Kasus (b): count>0 di tengah delay -> send_light_command("OFF") tidak dipanggil."""
        engine._camera_room_cache["cam_1"] = 1
        engine.zone_states = {
            10: {
                "zone_id": 10,
                "zone_name": "ZoneA",
                "room_id": 1,
                "current_status": "ON",
                "occupied_since": None,
                "empty_since": None,
                "pending_on": False,
                "pending_off": False,
            }
        }
        engine.ac_states = {}
        engine._initialized_cameras.add("cam_1")

        delay_seconds = engine.delay_off_seconds  # 60.0 detik

        # 1. t = 100.0: Terdeteksi kosong (count=0)
        mock_time.return_value = 100.0
        engine.process_inference("cam_1", {"ZoneA": 0})
        assert engine.zone_states[10]["pending_off"] is True
        assert engine.zone_states[10]["empty_since"] == 100.0

        # 2. t = 130.0: Di tengah delay, terdeteksi orang (count=1 > 0)
        mock_time.return_value = 130.0
        engine.process_inference("cam_1", {"ZoneA": 1})

        # Histeresis mati harus di-reset: pending_off False, empty_since None
        assert engine.zone_states[10]["pending_off"] is False
        assert engine.zone_states[10]["empty_since"] is None
        assert mock_mqtt.send_light_command.call_count == 0

        # 3. t = 161.0: Waktu yang tadinya delay+1 detik dari t=100
        # Ruangan kosong lagi di t=161.0, timer baru mulai dari 161.0
        mock_time.return_value = 100.0 + delay_seconds + 1.0
        engine.process_inference("cam_1", {"ZoneA": 0})

        # send_light_command("OFF") TIDAK BOLEH dipanggil karena baru kosong di t=161.0
        assert mock_mqtt.send_light_command.call_count == 0
        assert engine.zone_states[10]["current_status"] == "ON"
        assert engine.zone_states[10]["pending_off"] is True
        assert engine.zone_states[10]["empty_since"] == 161.0
