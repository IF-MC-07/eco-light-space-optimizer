import paho.mqtt.client as mqtt
import os
import json
import logging
import datetime
import threading
import time
import uuid
from dotenv import load_dotenv

load_dotenv()

logger = logging.getLogger(__name__)
MAX_INTEGRATION_GAP_HOURS = 1.0


class MQTTSubscriber:
    def __init__(self):
        self.started = False
        self._recovery_state_lock = threading.Lock()
        self._recovery_active_rooms = set()
        self._recovery_pending_rooms = set()
        self.online_recovery_delay = float(os.getenv("ESP32_ONLINE_RECOVERY_DELAY", "2.0"))
        self.broker = os.getenv("MQTT_BROKER", "localhost")
        self.port = int(os.getenv("MQTT_PORT", 1883))
        self.username = os.getenv("MQTT_USER")
        self.password = os.getenv("MQTT_PASSWORD")

        self.topic_trigger = os.getenv("MQTT_TOPIC_TRIGGER", "camera/trigger")
        self.topic_request = os.getenv("MQTT_TOPIC_REQUEST", "ai/inference/request")
        self.topic_zone_reload = "ai/zone/reload"
        self.topic_esp32_online = "devices/+/status/online"
        self.topic_energy = "devices/+/energy"

        self.client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2)
        self.client.on_connect = self._on_connect
        self.client.on_message = self._on_message
        self.client.on_disconnect = self._on_disconnect

        if self.username and self.password:
            self.client.username_pw_set(self.username, self.password)
        lwt_topic = os.getenv("MQTT_LWT_TOPIC", "ai/service/status")
        lwt_payload = json.dumps({"service": "ai", "status": "offline"})
        self.client.will_set(
            topic=lwt_topic,
            payload=lwt_payload,
            qos=1,
            retain=True,
        )
        logger.info(f"📋 LWT configured on '{lwt_topic}'")

    def _on_connect(self, client, userdata, flags, reason_code, properties):
        if reason_code == 0:
            logger.info(f"✅ Connected to MQTT Broker: {self.broker}:{self.port}")
            client.subscribe(self.topic_trigger)
            client.subscribe(self.topic_request)
            client.subscribe(self.topic_zone_reload)
            client.subscribe("devices/+/status/response")
            client.subscribe(self.topic_esp32_online)
            client.subscribe("devices/+/light/+")
            client.subscribe("devices/+/override/release")
            client.subscribe(self.topic_energy)
            logger.info("📡 Subscribed to control/status/energy topics")

            lwt_topic = os.getenv("MQTT_LWT_TOPIC", "ai/service/status")
            client.publish(
                lwt_topic,
                json.dumps({"service": "ai", "status": "online"}),
                qos=1,
                retain=True,
            )
        else:
            logger.error(f"❌ Failed to connect, reason: {reason_code}")

    def _on_message(self, client, userdata, message):
        topic = message.topic
        try:
            payload = json.loads(message.payload.decode("utf-8"))
        except json.JSONDecodeError:
            payload = message.payload.decode("utf-8")

        logger.info(f"📨 Message received | Topic: {topic} | Payload: {payload}")
        self._route_message(topic, payload)

    def _on_disconnect(self, client, userdata, flags, reason_code, properties):
        logger.warning(f"⚠️ Disconnected from MQTT, reason: {reason_code}")

    def _route_message(self, topic: str, payload):
        """Route incoming MQTT messages to the correct handler."""
        if topic == self.topic_trigger:
            self._handle_camera_trigger(payload)
        elif topic == self.topic_request:
            self._handle_inference_request(payload)
        elif topic == self.topic_zone_reload:
            self._handle_zone_reload()
        elif topic.startswith("devices/") and topic.endswith("/status/response"):
            self._handle_status_response(payload)
        elif topic.startswith("devices/") and topic.endswith("/status/online"):
            self._handle_esp32_online(topic, payload)
        elif self._is_light_command_topic(topic):
            self._handle_light_command(topic, payload)
        elif self._is_override_release_topic(topic):
            self._handle_override_release(topic, payload)
        elif topic.startswith("devices/") and topic.endswith("/energy"):
            # [FIX] this branch previously did not exist -> dead code
            self._handle_energy(topic, payload)
        else:
            logger.debug(f"Unhandled topic: {topic}")

    def _handle_energy(self, topic: str, payload: dict):
        """
        Handle PZEM-004T energy data from ESP32.
        Topic  : devices/{room_id}/energy
        Payload: {
            "room_id":   "ROM-1464452b",   <- required
            "voltage":   220.0,            <- required
            "current":   0.45,             <- required
            "power":     98.0,             <- required
            "energy":    0.05,             <- OPTIONAL (firmware may not send yet)
            "frequency": 50.0,             <- OPTIONAL (firmware may not send yet)
            "pf":        0.95              <- OPTIONAL (firmware may not send yet)
        }

        Inserts into:
          1. power_sensors — one row per reading (real-time raw data, unchanged)
          2. energy_logs   — daily UPSERT that ACCUMULATES true kWh via
                             trapezoidal integration of power over elapsed time
        """
        try:
            from app.zona_loader import get_db_connection, release_connection
        except ImportError:
            from zona_loader import get_db_connection, release_connection

        conn = None
        try:
            # --- Extract and validate room_id ---
            room_id = payload.get("room_id")
            if not room_id:
                parts = topic.split("/")
                if len(parts) >= 3:
                    room_id = parts[1]
            if not room_id:
                logger.error("❌ [ENERGY] Cannot determine room_id — message dropped")
                return

            # --- Extract fields; optional fields default to None (stored as NULL) ---
            voltage = float(payload.get("voltage", 0.0))
            current = float(payload.get("current", 0.0))
            power = float(payload.get("power", 0.0))

            energy_raw = payload.get("energy")
            frequency_raw = payload.get("frequency")
            pf_raw = payload.get("pf")

            energy = float(energy_raw) if energy_raw is not None else None
            frequency = float(frequency_raw) if frequency_raw is not None else None
            pf = float(pf_raw) if pf_raw is not None else None

            conn = get_db_connection()
            with conn.cursor() as cur:
                cur.execute("""
                    SELECT power_watts, read_at
                    FROM power_sensors
                    WHERE room_id = %s
                    ORDER BY read_at DESC
                    LIMIT 1
                """, (room_id,))
                prev_row = cur.fetchone()

                sensor_id = "PWR" + uuid.uuid4().hex[:15].upper()
                cur.execute("""
                    INSERT INTO power_sensors
                        (sensor_id, room_id, voltage_v, current_a, power_watts, read_at)
                    VALUES (%s, %s, %s, %s, %s, NOW())
                """, (sensor_id, room_id, voltage, current, power))

                energy_increment_kwh = 0.0
                if prev_row:
                    prev_power, prev_time = prev_row
                    now_ts = datetime.datetime.now(datetime.timezone.utc)
                    prev_time_aware = (
                        prev_time if prev_time.tzinfo else
                        prev_time.replace(tzinfo=datetime.timezone.utc)
                    )
                    delta_hours = (now_ts - prev_time_aware).total_seconds() / 3600.0

                    if 0 < delta_hours <= MAX_INTEGRATION_GAP_HOURS:
                        avg_power = (power + float(prev_power)) / 2.0
                        energy_increment_kwh = (avg_power * delta_hours) / 1000.0

                today = datetime.date.today()
                log_id = "ENG" + uuid.uuid4().hex[:15].upper()

                cur.execute("""
                    INSERT INTO energy_logs
                        (log_id, room_id, date,
                         voltage, current, power,
                         energy, frequency, power_factor,
                         total_watts, saved_watts)
                    VALUES (%s, %s, %s,
                            %s, %s, %s,
                            %s, %s, %s,
                            %s, %s)
                    ON CONFLICT (room_id, date)
                    DO UPDATE SET
                        voltage      = EXCLUDED.voltage,
                        current      = EXCLUDED.current,
                        power        = EXCLUDED.power,
                        energy       = COALESCE(EXCLUDED.energy, energy_logs.energy),
                        frequency    = COALESCE(EXCLUDED.frequency, energy_logs.frequency),
                        power_factor = COALESCE(EXCLUDED.power_factor, energy_logs.power_factor),
                        total_watts  = energy_logs.total_watts + EXCLUDED.total_watts
                """, (
                    log_id, room_id, today,
                    voltage, current, power,
                    energy, frequency, pf,
                    energy_increment_kwh,
                    0
                ))

            conn.commit()

            logger.info(
                f"💾 [ENERGY] Room {room_id} | V={voltage}V I={current}A P={power}W | "
                f"+{energy_increment_kwh:.6f} kWh this interval"
            )

        except Exception as e:
            logger.error(f"❌ [ENERGY] Failed to save energy data: {e}", exc_info=True)
            if conn:
                try:
                    conn.rollback()
                except Exception:
                    pass
        finally:
            if conn:
                try:
                    from app.zona_loader import release_connection
                except ImportError:
                    from zona_loader import release_connection
                release_connection(conn)

    def _handle_camera_trigger(self, payload):
        from app.snapshot import take_snapshot
        logger.info("📷 Camera trigger received, taking snapshot...")
        take_snapshot()

    def _handle_inference_request(self, payload):
        try:
            from app.inference_realtime import run
        except ImportError:
            from inference_realtime import run
        logger.info("🤖 Inference request received")
        run()

    def _handle_zone_reload(self):
        try:
            from app.inference_realtime import force_zone_reload
            force_zone_reload()
        except ImportError:
            pass

    def _handle_status_response(self, payload):
        try:
            from app.mqtt_commands import mqtt_commander
        except ImportError:
            from mqtt_commands import mqtt_commander
        logger.info("📡 ESP32 status response received, processing...")
        mqtt_commander.handle_status_response(payload)

    def _is_light_command_topic(self, topic: str) -> bool:
        parts = topic.split("/")
        return len(parts) == 4 and parts[0] == "devices" and parts[2] == "light" and bool(parts[1]) and bool(parts[3])

    def _is_override_release_topic(self, topic: str) -> bool:
        parts = topic.split("/")
        return len(parts) == 4 and parts[0] == "devices" and parts[2] == "override" and parts[3] == "release" and bool(parts[1])

    def _handle_light_command(self, topic: str, payload):
        if not isinstance(payload, dict) or payload.get("source") != "admin_override":
            return
        parts = topic.split("/")
        room_id = parts[1]
        try:
            relay_channel = int(parts[3])
        except ValueError:
            raw_ch = payload.get("relay_channel")
            if raw_ch is None:
                logger.warning(f"⚠️ [OVERRIDE] Cannot parse relay channel from topic={topic} payload={payload}")
                return
            relay_channel = int(raw_ch)

        try:
            from app.decision_engine import decision_engine
            decision_engine.set_manual_override(room_id, relay_channel)
        except Exception as e:
            logger.error(f"❌ [OVERRIDE] Failed to activate override for {topic}: {e}", exc_info=True)

    def _handle_override_release(self, topic: str, payload):
        parts = topic.split("/")
        room_id = parts[1]
        relay_channel = None
        if isinstance(payload, dict) and payload.get("relay_channel") is not None:
            try:
                relay_channel = int(payload.get("relay_channel"))
            except (TypeError, ValueError):
                logger.warning(f"⚠️ [OVERRIDE] Invalid relay_channel in release payload: {payload}")
                return

        def _worker():
            try:
                from app.decision_engine import decision_engine
                decision_engine.release_manual_override(room_id, relay_channel)
            except Exception as e:
                logger.error(
                    f"❌ [OVERRIDE RELEASE] Worker failed for Room {room_id} "
                    f"(channel={relay_channel}): {e}",
                    exc_info=True,
                )

        threading.Thread(
            target=_worker,
            daemon=True,
            name=f"override-release-{room_id}",
        ).start()

    def _handle_esp32_online(self, topic: str, payload):
        parts = topic.split('/')
        if len(parts) < 2 or not parts[1]:
            return

        room_id = parts[1]
        with self._recovery_state_lock:
            if room_id in self._recovery_active_rooms:
                self._recovery_pending_rooms.add(room_id)
                logger.info(
                    f"⏳ [BOOT RECOVERY] Room {room_id} recovery is already running; "
                    f"queued follow-up run (topic: {topic})"
                )
                return
            self._recovery_active_rooms.add(room_id)

        worker = threading.Thread(
            target=self._run_room_recovery_worker,
            args=(room_id, topic),
            daemon=True,
            name=f"boot-recovery-{room_id}",
        )
        try:
            worker.start()
        except Exception as e:
            with self._recovery_state_lock:
                self._recovery_active_rooms.discard(room_id)
                self._recovery_pending_rooms.discard(room_id)
            logger.error(
                f"❌ [BOOT RECOVERY] Failed to start worker for Room {room_id}: {e}",
                exc_info=True,
            )

    def _run_room_recovery_worker(self, room_id: str, topic: str):
        while True:
            start_ts = time.monotonic()
            try:
                delay = self.online_recovery_delay
                if delay > 0:
                    logger.info(
                        f"⏳ [BOOT RECOVERY] Waiting {delay:.2f}s before restoring "
                        f"Room {room_id} (topic: {topic})"
                    )
                    time.sleep(delay)

                logger.info(
                    f"📡 [BOOT RECOVERY] Starting state restoration for "
                    f"Room {room_id} (topic: {topic})"
                )
                from app.boot_recovery import BootRecoveryManager
                from app.mqtt_commands import mqtt_commander
                recovery = BootRecoveryManager(mqtt_commander)
                recovery.restore_for_room(room_id)
                elapsed = time.monotonic() - start_ts
                logger.info(
                    f"✅ [BOOT RECOVERY] Completed state restoration for "
                    f"Room {room_id} in {elapsed:.2f}s"
                )
            except Exception as e:
                elapsed = time.monotonic() - start_ts
                logger.error(
                    f"❌ [BOOT RECOVERY] Error restoring state for "
                    f"Room {room_id} after {elapsed:.2f}s: {e}",
                    exc_info=True,
                )

            with self._recovery_state_lock:
                if room_id in self._recovery_pending_rooms:
                    self._recovery_pending_rooms.discard(room_id)
                    logger.info(
                        f"🔁 [BOOT RECOVERY] Running queued follow-up restoration "
                        f"for Room {room_id}"
                    )
                    continue
                self._recovery_active_rooms.discard(room_id)
                break

    def publish(self, topic: str, payload: dict):
        if isinstance(payload, (dict, list)):
            serialized_payload = json.dumps(payload)
        else:
            serialized_payload = payload

        result = self.client.publish(topic, serialized_payload, qos=1)
        rc = getattr(result, "rc", None)
        if rc != mqtt.MQTT_ERR_SUCCESS:
            logger.error(f"❌ Failed to publish to {topic} (rc={rc})")
            return False

        logger.info(f"📤 Published to {topic}: {payload}")
        return True

    def start(self):
        if getattr(self, "started", False):
            return True

        try:
            self.client.connect(self.broker, self.port, keepalive=60)
            self.client.loop_start()
            self.started = True
            logger.info("🚀 MQTT Subscriber started")
            return True
        except Exception as e:
            logger.error(f"❌ MQTT connection error: {e}")
            raise

    def stop(self):
        if not getattr(self, "started", False):
            return

        self.client.loop_stop()
        self.client.disconnect()
        self.started = False
        logger.info("🛑 MQTT Subscriber stopped")


# Singleton instance
mqtt_client = MQTTSubscriber()
if __name__ == "__main__":
    import time
    import logging

    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s | %(levelname)s | %(message)s"
    )

    mqtt_client.start()

    print("===================================")
    print(" MQTT Subscriber Running...")
    print(" Waiting for ESP32 messages...")
    print("===================================")

    try:
        while True:
            time.sleep(1)
    except KeyboardInterrupt:
        mqtt_client.stop()
        print("Subscriber stopped.")