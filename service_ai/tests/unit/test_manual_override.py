import os
import threading
import time
from unittest.mock import MagicMock, patch

import pytest

from app.decision_engine import DecisionEngine
from app.mqtt_subscriber import MQTTSubscriber
import app.decision_engine as decision_engine_mod


def _make_engine():
    with patch.dict(os.environ, {
        "DELAY_ON_LIGHT_SECONDS": "5",
        "DELAY_ON_AC_MINUTES": "1",
        "DELAY_OFF_MINUTES": "1",  # 60s
        "COMPRESSOR_PROTECTION_SECONDS": "180",
    }):
        return DecisionEngine()


def _setup_zone(engine, room_id="ROM-1464452b", zone_id="ZON-1", zone_name="Zone 1", relay_channel=1, status="OFF"):
    engine._camera_room_cache["CAM-1"] = room_id
    engine._initialized_cameras.add("CAM-1")
    engine.zone_states = {
        zone_id: {
            "zone_id": zone_id,
            "zone_name": zone_name,
            "room_id": room_id,
            "relay_channel": relay_channel,
            "current_status": status,
            "occupied_since": None,
            "empty_since": None,
            "last_count": 0,
            "pending_on": False,
            "pending_off": False,
        }
    }
    engine.ac_states = {}


def _mock_db(monkeypatch, fetchall_rows=None, fetchone_row=None):
    mock_conn = MagicMock()
    mock_cur = MagicMock()
    mock_conn.cursor.return_value.__enter__.return_value = mock_cur
    if fetchall_rows is not None:
        mock_cur.fetchall.return_value = fetchall_rows
    if fetchone_row is not None:
        mock_cur.fetchone.return_value = fetchone_row
    monkeypatch.setattr(decision_engine_mod, "get_db_connection", lambda: mock_conn)
    monkeypatch.setattr("app.zona_loader.release_connection", lambda conn, close=False: None)
    return mock_conn, mock_cur


@patch("app.decision_engine.time.time")
def test_override_active_blocks_detection_on_and_off(mock_time, monkeypatch):
    engine = _make_engine()
    _setup_zone(engine, status="ON")
    _, mock_cur = _mock_db(monkeypatch, fetchone_row=(1,))
    mock_mqtt = MagicMock()
    monkeypatch.setattr(decision_engine_mod, "mqtt_commander", mock_mqtt)

    # Activate manual override for (ROM-1464452b, channel 1)
    engine.set_manual_override("ROM-1464452b", 1)

    # F-OV01: Empty room past DELAY_OFF_MINUTES (60s) -> must NOT publish OFF
    mock_time.return_value = 100.0
    engine.process_inference("CAM-1", {"Zone 1": 0})
    mock_time.return_value = 200.0
    engine.process_inference("CAM-1", {"Zone 1": 0})
    assert mock_mqtt.send_light_command.call_count == 0
    # Empty timer MUST keep ticking from t=100
    assert engine.zone_states["ZON-1"]["empty_since"] == 100.0

    # F-OV02: Relay is turned OFF manually while room is occupied past DELAY_ON (5s) -> must NOT publish ON
    engine.sync_light_relay_status("ROM-1464452b", 1, "OFF")
    mock_time.return_value = 210.0
    engine.process_inference("CAM-1", {"Zone 1": 2})
    mock_time.return_value = 225.0
    engine.process_inference("CAM-1", {"Zone 1": 2})
    assert mock_mqtt.send_light_command.call_count == 0
    assert engine.zone_states["ZON-1"]["current_status"] == "OFF"
    assert engine.zone_states["ZON-1"]["empty_since"] is None


@patch("app.decision_engine.time.time")
def test_release_override_occupied_turns_on_immediately(mock_time, monkeypatch):
    engine = _make_engine()
    _setup_zone(engine, status="OFF")
    _mock_db(monkeypatch, fetchall_rows=[("ZON-1", "Zone 1", 1, "off")])
    mock_mqtt = MagicMock()
    monkeypatch.setattr(decision_engine_mod, "mqtt_commander", mock_mqtt)

    engine.set_manual_override("ROM-1464452b", 1)
    mock_time.return_value = 100.0
    engine.process_inference("CAM-1", {"Zone 1": 1})
    assert mock_mqtt.send_light_command.call_count == 0

    # Release at exact same timestamp (no delay_on wait!)
    engine.release_manual_override("ROM-1464452b")
    mock_mqtt.send_light_command.assert_called_once_with(
        room_id="ROM-1464452b",
        relay_channel=1,
        command="ON",
        zone_id="ZON-1",
        zone_name="Zone 1",
        source="ai_decision",
    )
    assert engine.zone_states["ZON-1"]["current_status"] == "ON"
    assert engine.is_manual_override_active("ROM-1464452b", 1) is False


@patch("app.decision_engine.time.time")
def test_release_override_empty_past_timeout_turns_off_immediately(mock_time, monkeypatch):
    engine = _make_engine()
    _setup_zone(engine, status="ON")
    _mock_db(monkeypatch, fetchall_rows=[("ZON-1", "Zone 1", 1, "on")])
    mock_mqtt = MagicMock()
    monkeypatch.setattr(decision_engine_mod, "mqtt_commander", mock_mqtt)

    engine.set_manual_override("ROM-1464452b", 1)
    mock_time.return_value = 100.0
    engine.process_inference("CAM-1", {"Zone 1": 0})
    mock_time.return_value = 165.0  # 65s >= 60s
    engine.process_inference("CAM-1", {"Zone 1": 0})
    assert mock_mqtt.send_light_command.call_count == 0

    engine.release_manual_override("ROM-1464452b")
    mock_mqtt.send_light_command.assert_called_once_with(
        room_id="ROM-1464452b",
        relay_channel=1,
        command="OFF",
        zone_id="ZON-1",
        zone_name="Zone 1",
        source="ai_decision",
    )
    assert engine.zone_states["ZON-1"]["current_status"] == "OFF"


@patch("app.decision_engine.time.time")
def test_release_override_empty_before_timeout_waits_remaining_time(mock_time, monkeypatch):
    engine = _make_engine()
    _setup_zone(engine, status="ON")
    _mock_db(
        monkeypatch,
        fetchall_rows=[("ZON-1", "Zone 1", 1, "on")],
        fetchone_row=(1,),
    )
    mock_mqtt = MagicMock()
    monkeypatch.setattr(decision_engine_mod, "mqtt_commander", mock_mqtt)

    engine.set_manual_override("ROM-1464452b", 1)
    # Empty starts at t=100
    mock_time.return_value = 100.0
    engine.process_inference("CAM-1", {"Zone 1": 0})

    # Release at t=140 -> 40s elapsed < 60s timeout -> wait remaining 20s
    mock_time.return_value = 140.0
    engine.release_manual_override("ROM-1464452b")
    assert mock_mqtt.send_light_command.call_count == 0
    assert engine.zone_states["ZON-1"]["empty_since"] == 100.0

    # At t=159 (59s elapsed) -> still waiting
    mock_time.return_value = 159.0
    engine.process_inference("CAM-1", {"Zone 1": 0})
    assert mock_mqtt.send_light_command.call_count == 0

    # At t=160 (60s elapsed since t=100) -> turns OFF now
    mock_time.return_value = 160.0
    engine.process_inference("CAM-1", {"Zone 1": 0})
    mock_mqtt.send_light_command.assert_called_once_with(
        room_id="ROM-1464452b",
        relay_channel=1,
        command="OFF",
        zone_id="ZON-1",
        zone_name="Zone 1",
        source="ai_decision",
    )


@patch("app.decision_engine.time.time")
def test_release_override_status_already_matches_no_duplicate_publish(mock_time, monkeypatch):
    engine = _make_engine()
    mock_mqtt = MagicMock()
    monkeypatch.setattr(decision_engine_mod, "mqtt_commander", mock_mqtt)

    # Case 1: Occupied and actual DB relay status is already ON -> no publish
    _setup_zone(engine, status="OFF")  # stale cache intentionally differs
    _mock_db(monkeypatch, fetchall_rows=[("ZON-1", "Zone 1", 1, "on")])
    engine.set_manual_override("ROM-1464452b", 1)
    mock_time.return_value = 100.0
    engine.process_inference("CAM-1", {"Zone 1": 2})
    engine.release_manual_override("ROM-1464452b")
    assert mock_mqtt.send_light_command.call_count == 0
    assert engine.zone_states["ZON-1"]["current_status"] == "ON"

    # Case 2: Empty past timeout and actual DB relay status is already OFF -> no publish
    _setup_zone(engine, status="ON")  # stale cache intentionally differs
    _mock_db(monkeypatch, fetchall_rows=[("ZON-1", "Zone 1", 1, "off")])
    engine.set_manual_override("ROM-1464452b", 1)
    mock_time.return_value = 200.0
    engine.process_inference("CAM-1", {"Zone 1": 0})
    mock_time.return_value = 270.0
    engine.release_manual_override("ROM-1464452b")
    assert mock_mqtt.send_light_command.call_count == 0
    assert engine.zone_states["ZON-1"]["current_status"] == "OFF"


@patch("app.decision_engine.time.time")
def test_release_override_uses_actual_db_status_over_stale_cache(mock_time, monkeypatch):
    engine = _make_engine()
    # Stale cache thinks ON, actual DB status is OFF
    _setup_zone(engine, status="ON")
    _mock_db(monkeypatch, fetchall_rows=[("ZON-1", "Zone 1", 1, "off")])
    mock_mqtt = MagicMock()
    monkeypatch.setattr(decision_engine_mod, "mqtt_commander", mock_mqtt)

    engine.set_manual_override("ROM-1464452b", 1)
    mock_time.return_value = 100.0
    engine.process_inference("CAM-1", {"Zone 1": 1})
    engine.release_manual_override("ROM-1464452b")

    mock_mqtt.send_light_command.assert_called_once_with(
        room_id="ROM-1464452b",
        relay_channel=1,
        command="ON",
        zone_id="ZON-1",
        zone_name="Zone 1",
        source="ai_decision",
    )


def test_mqtt_subscriber_filters_override_source_and_routes_release(monkeypatch):
    subscriber = MQTTSubscriber()
    subscribed = []
    monkeypatch.setattr(subscriber.client, "subscribe", lambda topic: subscribed.append(topic))
    subscriber._on_connect(subscriber.client, None, None, 0, None)
    assert "devices/+/light/+" in subscribed
    assert "devices/+/override/release" in subscribed

    set_calls = []
    release_calls = []
    released_evt = threading.Event()

    fake_engine = MagicMock()
    fake_engine.set_manual_override.side_effect = lambda r, ch: set_calls.append((r, ch))

    def fake_release(r, ch=None):
        release_calls.append((r, ch))
        released_evt.set()

    fake_engine.release_manual_override.side_effect = fake_release
    monkeypatch.setattr(decision_engine_mod, "decision_engine", fake_engine)

    # Non-admin sources MUST be ignored
    for ignored_src in ["ai_decision", "boot_recovery", "schedule", "schedule_automation"]:
        subscriber._route_message(
            "devices/ROM-1464452b/light/1",
            {"command": "ON", "relay_channel": 1, "source": ignored_src},
        )
    assert set_calls == []

    # admin_override activates override per (room_id, channel)
    subscriber._route_message(
        "devices/ROM-1464452b/light/2",
        {"command": "OFF", "relay_channel": 2, "source": "admin_override"},
    )
    assert set_calls == [("ROM-1464452b", 2)]

    # Release message invokes release_manual_override in background worker
    subscriber._route_message(
        "devices/ROM-1464452b/override/release",
        {"room_id": "ROM-1464452b", "relay_channel": None, "scope": "light", "source": "override_release"},
    )
    assert released_evt.wait(timeout=2.0)
    assert release_calls == [("ROM-1464452b", None)]
