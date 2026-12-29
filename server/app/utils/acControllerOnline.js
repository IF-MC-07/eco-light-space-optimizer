import db from '../models/index.js';

export async function checkRoomControllerOnline(roomId) {
  if (!roomId) return { online: true };

  const controller = await db.IotDevice.findOne({
    where: { room_id: roomId, type: 'ESP32' },
  });

  if (controller && String(controller.status || '').trim().toLowerCase() === 'offline') {
    return {
      online: false,
      deviceId: controller.device_id,
      message: `Perintah AC gagal: kontroler ruangan (${controller.device_id}) sedang offline.`,
    };
  }

  return { online: true };
}
