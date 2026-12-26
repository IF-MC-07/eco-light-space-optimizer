"""
mqtt_probe.py - alat uji jalur MQTT TANPA AI dan TANPA dashboard.
Memisahkan masalah "IoT/broker" dari masalah "AI/dashboard".

Install (venv service_ai sudah punya paho-mqtt):  pip install paho-mqtt

Contoh:
  # 1) Dengarkan semua pesan perangkat (energi, status, online)
  python mqtt_probe.py --host 127.0.0.1 --listen

  # 2) Nyalakan / matikan lampu channel 1 langsung ke ESP32
  python mqtt_probe.py --host 127.0.0.1 --room ROM-1464452b --light ON --channel 1
  python mqtt_probe.py --host 127.0.0.1 --room ROM-1464452b --light OFF --channel 1

  # 3) Nyalakan / matikan AC (set-point 24 C)
  python mqtt_probe.py --host 127.0.0.1 --room ROM-1464452b --ac ON --temp 24
  python mqtt_probe.py --host 127.0.0.1 --room ROM-1464452b --ac OFF

  # Jika broker memakai password:  tambahkan --user NAMA --password SANDI
"""
import argparse
import json
import sys
import time
from datetime import datetime, timezone

import paho.mqtt.client as mqtt


def now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def build_client(args) -> mqtt.Client:
    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2)
    if args.user:
        client.username_pw_set(args.user, args.password)
    return client


def listen(args):
    def on_connect(client, userdata, flags, reason_code, properties):
        if reason_code != 0:
            print(f"GAGAL konek ke broker: {reason_code}")
            sys.exit(1)
        print(f"Terhubung ke {args.host}:{args.port}. Mendengarkan devices/# ... (Ctrl+C untuk berhenti)\n")
        client.subscribe("devices/#")

    def on_message(client, userdata, msg):
        stamp = datetime.now().strftime("%H:%M:%S.%f")[:-3]  # milidetik, untuk mengukur latensi
        print(f"[{stamp}] {msg.topic}\n           {msg.payload.decode('utf-8', 'replace')}")

    client = build_client(args)
    client.on_connect = on_connect
    client.on_message = on_message
    client.connect(args.host, args.port, keepalive=30)
    try:
        client.loop_forever()
    except KeyboardInterrupt:
        print("\nBerhenti.")


def publish_once(args, topic: str, payload: dict):
    client = build_client(args)
    client.connect(args.host, args.port, keepalive=30)
    client.loop_start()
    info = client.publish(topic, json.dumps(payload), qos=1)
    info.wait_for_publish(timeout=5)
    time.sleep(0.3)
    client.loop_stop()
    client.disconnect()
    ok = "terkirim" if info.is_published() else "GAGAL terkirim"
    stamp = datetime.now().strftime("%H:%M:%S.%f")[:-3]
    print(f"[{stamp}] {ok} -> {topic}\n   {json.dumps(payload)}")


def main():
    p = argparse.ArgumentParser(description="Alat uji MQTT Eco-Light")
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--port", type=int, default=1883)
    p.add_argument("--user")
    p.add_argument("--password")
    p.add_argument("--room", help="room_id, contoh ROM-1464452b")
    p.add_argument("--listen", action="store_true", help="dengarkan semua pesan devices/#")
    p.add_argument("--light", choices=["ON", "OFF"])
    p.add_argument("--channel", type=int, default=1)
    p.add_argument("--ac", choices=["ON", "OFF"])
    p.add_argument("--temp", type=float, default=24.0)
    args = p.parse_args()

    if args.listen:
        listen(args)
        return

    if not args.room:
        p.error("--room wajib diisi untuk mengirim perintah")

    if args.light:
        publish_once(args, f"devices/{args.room}/light/{args.channel}", {
            "command": args.light,
            "relay_channel": args.channel,
            "source": "mqtt_probe",
            "timestamp": now_iso(),
        })
    elif args.ac:
        publish_once(args, f"devices/{args.room}/ac", {
            "command": args.ac,
            "room_id": args.room,
            "temperature": args.temp,
            "source": "mqtt_probe",
            "timestamp": now_iso(),
        })
    else:
        p.error("pilih salah satu: --listen, --light, atau --ac")


if __name__ == "__main__":
    main()