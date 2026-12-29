import logging
import threading
import time

from app.mqtt_subscriber import MQTTSubscriber
import app.boot_recovery as boot_recovery_mod
import app.mqtt_commands as mqtt_commands_mod


def _wait_until(predicate, timeout=3.0, interval=0.01):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if predicate():
            return True
        time.sleep(interval)
    return False


def test_five_online_events_trigger_five_recoveries(monkeypatch):
    subscriber = MQTTSubscriber()
    subscriber.online_recovery_delay = 0.01

    calls = []
    done_events = []

    class FakeRecovery:
        def __init__(self, commander):
            self.commander = commander

        def restore_for_room(self, room_id):
            calls.append((room_id, time.monotonic()))
            if done_events:
                done_events[-1].set()

    monkeypatch.setattr(boot_recovery_mod, "BootRecoveryManager", FakeRecovery)
    monkeypatch.setattr(mqtt_commands_mod, "mqtt_commander", object())

    topic = "devices/ROM-1464452b/status/online"
    for i in range(5):
        evt = threading.Event()
        done_events.append(evt)
        t0 = time.monotonic()
        subscriber._handle_esp32_online(
            topic,
            {
                "room_id": "ROM-1464452b",
                "status": "online",
                "timestamp": f"2026-12-28T13:30:0{i}Z",
            },
        )
        # Callback must return immediately without blocking on sleep/restore
        assert (time.monotonic() - t0) < 0.2
        assert evt.wait(timeout=2.0), f"Recovery #{i + 1} did not complete"
        assert _wait_until(
            lambda: "ROM-1464452b" not in subscriber._recovery_active_rooms,
            timeout=2.0,
        )
        time.sleep(0.02)

    assert len(calls) == 5
    assert all(room_id == "ROM-1464452b" for room_id, _ in calls)
    assert subscriber._recovery_active_rooms == set()
    assert subscriber._recovery_pending_rooms == set()


def test_online_delay_applied_before_restore(monkeypatch):
    subscriber = MQTTSubscriber()
    assert subscriber.online_recovery_delay == 2.0  # default 2s

    events = []
    done = threading.Event()

    def fake_sleep(seconds):
        events.append(("sleep", seconds))

    class FakeRecovery:
        def __init__(self, commander):
            self.commander = commander

        def restore_for_room(self, room_id):
            events.append(("restore", room_id))
            done.set()

    monkeypatch.setattr("app.mqtt_subscriber.time.sleep", fake_sleep)
    monkeypatch.setattr(boot_recovery_mod, "BootRecoveryManager", FakeRecovery)
    monkeypatch.setattr(mqtt_commands_mod, "mqtt_commander", object())

    subscriber._handle_esp32_online(
        "devices/ROM-1464452b/status/online",
        {"room_id": "ROM-1464452b", "status": "online"},
    )
    assert done.wait(timeout=2.0)
    assert events == [("sleep", 2.0), ("restore", "ROM-1464452b")]


def test_online_recovery_delay_env_override(monkeypatch):
    monkeypatch.setenv("ESP32_ONLINE_RECOVERY_DELAY", "3.5")
    subscriber = MQTTSubscriber()
    assert subscriber.online_recovery_delay == 3.5


def test_online_payload_1970_timestamp_is_still_processed(monkeypatch):
    subscriber = MQTTSubscriber()
    subscriber.online_recovery_delay = 0.0

    calls = []
    done = threading.Event()

    class FakeRecovery:
        def __init__(self, commander):
            self.commander = commander

        def restore_for_room(self, room_id):
            calls.append(room_id)
            done.set()

    monkeypatch.setattr(boot_recovery_mod, "BootRecoveryManager", FakeRecovery)
    monkeypatch.setattr(mqtt_commands_mod, "mqtt_commander", object())

    subscriber._handle_esp32_online(
        "devices/ROM-1464452b/status/online",
        {
            "room_id": "ROM-1464452b",
            "status": "online",
            "timestamp": "1970-01-01T00:00:00Z",
        },
    )
    assert done.wait(timeout=2.0)
    assert calls == ["ROM-1464452b"]


def test_concurrent_online_events_do_not_overlap_and_coalesce_followup(monkeypatch):
    subscriber = MQTTSubscriber()
    subscriber.online_recovery_delay = 0.0

    state_lock = threading.Lock()
    active_count = 0
    max_concurrent = 0
    total_calls = 0

    first_started = threading.Event()
    release_first = threading.Event()
    second_done = threading.Event()
    third_done = threading.Event()

    class FakeRecovery:
        def __init__(self, commander):
            self.commander = commander

        def restore_for_room(self, room_id):
            nonlocal active_count, max_concurrent, total_calls
            with state_lock:
                active_count += 1
                max_concurrent = max(max_concurrent, active_count)
                total_calls += 1
                call_num = total_calls

            try:
                if call_num == 1:
                    first_started.set()
                    assert release_first.wait(timeout=2.0)
                elif call_num == 2:
                    second_done.set()
                elif call_num == 3:
                    third_done.set()
            finally:
                with state_lock:
                    active_count -= 1

    monkeypatch.setattr(boot_recovery_mod, "BootRecoveryManager", FakeRecovery)
    monkeypatch.setattr(mqtt_commands_mod, "mqtt_commander", object())

    topic = "devices/ROM-1464452b/status/online"
    payload = {"room_id": "ROM-1464452b", "status": "online"}

    # Event 1 starts and blocks inside restore_for_room
    subscriber._handle_esp32_online(topic, payload)
    assert first_started.wait(timeout=2.0)

    # Events 2 and 3 arrive while Event 1 is still running: must coalesce to 1 follow-up
    subscriber._handle_esp32_online(topic, payload)
    subscriber._handle_esp32_online(topic, payload)
    assert "ROM-1464452b" in subscriber._recovery_pending_rooms

    release_first.set()
    assert second_done.wait(timeout=2.0)
    assert _wait_until(
        lambda: "ROM-1464452b" not in subscriber._recovery_active_rooms,
        timeout=2.0,
    )

    assert max_concurrent == 1
    assert total_calls == 2
    assert subscriber._recovery_pending_rooms == set()

    # No permanent guard: a later event triggers a 3rd recovery
    subscriber._handle_esp32_online(topic, payload)
    assert third_done.wait(timeout=2.0)
    assert _wait_until(
        lambda: "ROM-1464452b" not in subscriber._recovery_active_rooms,
        timeout=2.0,
    )
    assert total_calls == 3


def test_exception_in_recovery_logs_traceback_and_does_not_stop_next_event(monkeypatch, caplog):
    subscriber = MQTTSubscriber()
    subscriber.online_recovery_delay = 0.0

    calls = []
    first_done = threading.Event()
    second_done = threading.Event()

    class FakeRecovery:
        def __init__(self, commander):
            self.commander = commander

        def restore_for_room(self, room_id):
            calls.append(room_id)
            if len(calls) == 1:
                first_done.set()
                raise RuntimeError("Simulated DB timeout")
            second_done.set()

    monkeypatch.setattr(boot_recovery_mod, "BootRecoveryManager", FakeRecovery)
    monkeypatch.setattr(mqtt_commands_mod, "mqtt_commander", object())

    topic = "devices/ROM-1464452b/status/online"
    payload = {"room_id": "ROM-1464452b", "status": "online"}

    with caplog.at_level(logging.ERROR, logger="app.mqtt_subscriber"):
        subscriber._handle_esp32_online(topic, payload)
        assert first_done.wait(timeout=2.0)
        assert _wait_until(
            lambda: "ROM-1464452b" not in subscriber._recovery_active_rooms,
            timeout=2.0,
        )

        subscriber._handle_esp32_online(topic, payload)
        assert second_done.wait(timeout=2.0)
        assert _wait_until(
            lambda: "ROM-1464452b" not in subscriber._recovery_active_rooms,
            timeout=2.0,
        )

    assert calls == ["ROM-1464452b", "ROM-1464452b"]
    error_records = [r for r in caplog.records if r.levelno == logging.ERROR]
    assert len(error_records) == 1
    assert "Simulated DB timeout" in error_records[0].getMessage()
    assert error_records[0].exc_info is not None
