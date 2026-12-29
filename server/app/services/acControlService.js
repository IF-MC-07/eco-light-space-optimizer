import db from '../models/index.js';
import mqttService from './mqttService.js';
import { isSimulatedRoom } from '../utils/simulationGuard.js';
import {
  checkCompressorProtection,
  recordAcTurnedOff,
  isAcOnStatus,
  isAcOffStatus,
} from '../utils/acCompressorProtection.js';
import { checkRoomControllerOnline } from '../utils/acControllerOnline.js';

const { AcControl } = db;

export const getAll = async () => {
  return await AcControl.findAll();
};

export const getById = async (id) => {
  return await AcControl.findByPk(id);
};

export const create = async (data) => {
  return await AcControl.create(data);
};

export const update = async (id, data) => {
  const control = await AcControl.findByPk(id);
  if (!control) return null;

  // DSLB Guard: check if room is simulated before modifying DB or publishing
  if (control.room_id && await isSimulatedRoom(control.room_id)) {
    console.info(`[DSLB Guard] Skipping AC control update/publish for simulated room ${control.room_id}`);
    return control;
  }
  
  const shouldPublishMqtt =
    data.ac_status !== undefined || data.temperature_setting !== undefined;

  if (shouldPublishMqtt) {
    const onlineCheck = await checkRoomControllerOnline(control.room_id);
    if (!onlineCheck.online) {
      const err = new Error(onlineCheck.message);
      err.statusCode = 503;
      throw err;
    }
  }
  const targetStatus =
    data.ac_status !== undefined ? data.ac_status : control.ac_status;
  const willPublishOn = shouldPublishMqtt && isAcOnStatus(targetStatus);
  const willPublishOff = shouldPublishMqtt && isAcOffStatus(targetStatus);

  if (willPublishOn) {
    const check = checkCompressorProtection(control.ac_control_id);
    if (!check.allowed) {
      const err = new Error(check.message);
      err.statusCode = 409;
      throw err;
    }
  }

  const updated = await control.update(data);

  if (willPublishOff) {
    recordAcTurnedOff(control.ac_control_id);
  }

  // Publish MQTT if status or temperature changed
  if (shouldPublishMqtt) {
    const topic = `devices/${updated.room_id}/ac`;
    const payload = {
      command: updated.ac_status.toUpperCase(),
      room_id: updated.room_id,
      temperature: parseFloat(updated.temperature_setting || 24.0),
      source: "admin_override",
      timestamp: new Date().toISOString()
    };
    mqttService.publish(topic, payload);
  }
  
  return updated;
};

export const remove = async (id) => {
  const control = await AcControl.findByPk(id);
  if (!control) return null;
  await control.destroy();
  return true;
};
