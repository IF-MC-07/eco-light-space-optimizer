import responseFormatter from '../utils/response.js';
import db from '../models/index.js';
import mqttService from '../services/mqttService.js';
import { isSimulatedRoom } from '../utils/simulationGuard.js';
import { parseAcTemperature } from '../utils/acTemperature.js';
import {
  checkCompressorProtection,
  recordAcTurnedOff,
  isAcOnStatus,
  isAcOffStatus,
} from '../utils/acCompressorProtection.js';
import { checkRoomControllerOnline } from '../utils/acControllerOnline.js';

export const getEnergi = async (req, res, next) => {
  try {
    const { room_id, date } = req.query;
    let whereClause = {};

    if (room_id) whereClause.room_id = room_id;
    if (date) {
      const parsedDate = new Date(date);
      whereClause.date = parsedDate;
    }

    const data = await db.EnergyLog.findAll({
      where: whereClause,
      order: [['log_id', 'DESC']],
      include: [{ model: db.Room }]
    });

    return responseFormatter.success(res, data, 'Success');
  } catch (error) {
    next(error);
  }
};

export const getSensor = async (req, res, next) => {
  try {
    const { room_id } = req.query;

    let whereClause = {};
    if (room_id) {
      whereClause.room_id = room_id;
    }

    const data = await db.PowerSensor.findAll({
      limit: 10,
      order: [['read_at', 'DESC']],
      where: Object.keys(whereClause).length > 0 ? whereClause : undefined,
      include: [{ model: db.Room }]
    });

    return responseFormatter.success(res, data, 'Success');
  } catch (error) {
    next(error);
  }
};

export const getStats = async (req, res, next) => {
  try {
    const lights_active = await db.LightControl.count({
      where: {
        light_status: ['on', 'active', 'ON', 'ACTIVE']
      }
    });

    const lights_total = await db.LightControl.count();

    const ac_units_running = await db.AcControl.count({
      where: {
        ac_status: ['on', 'active', 'ON', 'ACTIVE']
      }
    });

    const result = await db.AcControl.findOne({
      attributes: [
        [db.Sequelize.fn('AVG', db.Sequelize.col('temperature_setting')), 'avg_val']
      ],
      raw: true
    });
    const avg_temperature = result?.avg_val
      ? parseFloat(Number(result.avg_val).toFixed(1))
      : 24.0;

    return responseFormatter.success(res, {
      lights_active,
      lights_total,
      ac_units_running,
      avg_temperature,
      energy_mode: "ECO"
    }, 'Success');
  } catch (error) {
    next(error);
  }
};

export const getDevices = async (req, res, next) => {
  try {
    const devices = await db.IotDevice.findAll({
      include: [
        { model: db.Room },
        { model: db.LightControl },
        { model: db.AcControl }
      ]
    });

    const formatted = devices.map(dev => {
      const isLightActive = dev.LightControls && dev.LightControls.some(l => ['on', 'active', 'ON', 'ACTIVE'].includes(l.light_status));
      const isAcActive = dev.AcControls && dev.AcControls.some(a => ['on', 'active', 'ON', 'ACTIVE'].includes(a.ac_status));
      const temp = dev.AcControls && dev.AcControls[0] ? dev.AcControls[0].temperature_setting : 24;
      const lStatus = dev.LightControls && dev.LightControls[0] ? dev.LightControls[0].light_status : 'off';

      return {
        device_id: dev.device_id,
        room_name: dev.Room ? dev.Room.room_name : 'Unknown Room',
        lighting: isLightActive ? 'Active' : 'Inactive',
        ac_status: isAcActive ? 'Active' : 'Inactive',
        temperature: temp,
        light_status: lStatus,
        device_status: dev.status || 'aktif',
        light_controls: dev.LightControls ? dev.LightControls.map(l => ({
          control_id: l.control_id,
          relay_channel: l.relay_channel,
          light_status: l.light_status
        })).sort((a, b) => (a.relay_channel || 0) - (b.relay_channel || 0)) : [],
        ac_controls: dev.AcControls ? dev.AcControls.map(a => ({
          ac_control_id: a.ac_control_id,
          ac_status: a.ac_status,
          temperature_setting: a.temperature_setting
        })) : []
      };
    });

    return responseFormatter.success(res, formatted, 'Success');
  } catch (error) {
    next(error);
  }
};

export const updateDevice = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { device_status, light_status, ac_status, temperature } = req.body || {};

    let parsedTemp;
    if (temperature !== undefined) {
      const tempCheck = parseAcTemperature(temperature);
      if (!tempCheck.valid) {
        return responseFormatter.error(res, tempCheck.message, 400);
      }
      parsedTemp = tempCheck.value;
    }

    const device = await db.IotDevice.findByPk(id);

    if (!device) {
      return responseFormatter.error(res, 'Device not found', 404);
    }

    // DSLB Guard: Lookup room_id and guard before device save, controls update, or MQTT publish
    let guardRoomId = device.room_id;
    if (!guardRoomId) {
      const lc = await db.LightControl.findOne({
        where: { device_id: id },
        include: [{ model: db.Zone }]
      });
      guardRoomId = lc?.Zone?.room_id;
    }
    if (guardRoomId && await isSimulatedRoom(guardRoomId)) {
      console.info(`[DSLB Guard] Skipping updateDevice for simulated room ${guardRoomId} (device ${id})`);
      return responseFormatter.success(res, null, 'Device updated successfully');
    }

    // Offline controller check for AC commands BEFORE any DB write or MQTT publish
    if (device_status !== undefined || ac_status !== undefined || parsedTemp !== undefined) {
      const acControlsOnlineCheck = await db.AcControl.findAll({ where: { device_id: id } });
      for (const control of acControlsOnlineCheck) {
        const onlineCheck = await checkRoomControllerOnline(control.room_id);
        if (!onlineCheck.online) {
          return responseFormatter.error(res, onlineCheck.message, 503);
        }
      }
    }

    // Compressor protection check BEFORE any DB write or MQTT publish
    if (device_status !== undefined) {
      const isTurnOnCheck = ['aktif', 'active', 'ACTIVE', 'AKTIF', 'on', 'ON'].includes(device_status.toLowerCase());
      if (isTurnOnCheck) {
        const acControlsCheck = await db.AcControl.findAll({ where: { device_id: id } });
        for (const control of acControlsCheck) {
          const check = checkCompressorProtection(control.ac_control_id);
          if (!check.allowed) {
            return responseFormatter.error(res, check.message, 409);
          }
        }
      }
    }
    if (ac_status !== undefined || parsedTemp !== undefined) {
      const acControlsCheck = await db.AcControl.findAll({ where: { device_id: id } });
      for (const control of acControlsCheck) {
        const targetStatus = ac_status !== undefined ? ac_status : control.ac_status;
        if (isAcOnStatus(targetStatus)) {
          const check = checkCompressorProtection(control.ac_control_id);
          if (!check.allowed) {
            return responseFormatter.error(res, check.message, 409);
          }
        }
      }
    }

    if (device_status !== undefined) {
      device.status = device_status;
      await device.save();

      // Master switch logic: turn on/off all lights and AC controls for this device
      const isTurnOn = ['aktif', 'active', 'ACTIVE', 'AKTIF', 'on', 'ON'].includes(device_status.toLowerCase());
      const targetLightStatus = isTurnOn ? 'on' : 'off';
      const targetAcStatus = isTurnOn ? 'on' : 'off';

      // 1. Update and publish all LightControls
      const lightControls = await db.LightControl.findAll({
        where: { device_id: id },
        include: [{ model: db.Zone }]
      });
      for (const control of lightControls) {
        await control.update({ light_status: targetLightStatus, updated_at: new Date() });

        // Publish general MQTT
        const generalTopic = process.env.MQTT_TOPIC_CONTROL || 'kelas/control';
        const generalPayload = {
          device_id: control.device_id,
          relay_channel: control.relay_channel,
          action: targetLightStatus.toUpperCase()
        };
        mqttService.publish(generalTopic, generalPayload);

        // Publish specific ESP32 MQTT
        const roomId = device.room_id || (control.Zone ? control.Zone.room_id : null);
        if (roomId) {
          const espTopic = `devices/${roomId}/light/${control.relay_channel}`;
          const espPayload = {
            command: targetLightStatus.toUpperCase(),
            zone_id: control.zone_id,
            zone_name: control.Zone ? control.Zone.zone_name : `Zone ${control.zone_id}`,
            relay_channel: control.relay_channel,
            source: "admin_override",
            timestamp: new Date().toISOString()
          };
          mqttService.publish(espTopic, espPayload);
        }
      }

      // 2. Update and publish all AcControls
      const acControls = await db.AcControl.findAll({
        where: { device_id: id }
      });
      for (const control of acControls) {
        await control.update({ ac_status: targetAcStatus, updated_at: new Date() });
        if (isAcOffStatus(targetAcStatus)) {
          recordAcTurnedOff(control.ac_control_id);
        }

        // Publish AC MQTT
        const topic = `devices/${control.room_id}/ac`;
        const payload = {
          command: targetAcStatus.toUpperCase(),
          room_id: control.room_id,
          temperature: parseFloat(control.temperature_setting || 24.0),
          source: "admin_override",
          timestamp: new Date().toISOString()
        };
        mqttService.publish(topic, payload);
      }
    }

    if (light_status !== undefined) {
      const lightControls = await db.LightControl.findAll({
        where: { device_id: id },
        include: [{ model: db.Zone }]
      });
      for (const control of lightControls) {
        await control.update({ light_status, updated_at: new Date() });

        // Publish general MQTT
        const generalTopic = process.env.MQTT_TOPIC_CONTROL || 'kelas/control';
        const generalPayload = {
          device_id: control.device_id,
          relay_channel: control.relay_channel,
          action: light_status.toUpperCase()
        };
        mqttService.publish(generalTopic, generalPayload);

        // Publish specific ESP32 MQTT
        const roomId = device.room_id || (control.Zone ? control.Zone.room_id : null);
        if (roomId) {
          const espTopic = `devices/${roomId}/light/${control.relay_channel}`;
          const espPayload = {
            command: light_status.toUpperCase(),
            zone_id: control.zone_id,
            zone_name: control.Zone ? control.Zone.zone_name : `Zone ${control.zone_id}`,
            relay_channel: control.relay_channel,
            source: "admin_override",
            timestamp: new Date().toISOString()
          };
          mqttService.publish(espTopic, espPayload);
        }
      }
    }

    const acUpdates = {};
    if (ac_status !== undefined) acUpdates.ac_status = ac_status;
    if (parsedTemp !== undefined) acUpdates.temperature_setting = parsedTemp;

    if (Object.keys(acUpdates).length > 0) {
      const acControls = await db.AcControl.findAll({
        where: { device_id: id }
      });
      for (const control of acControls) {
        await control.update({ ...acUpdates, updated_at: new Date() });
        if (isAcOffStatus(control.ac_status)) {
          recordAcTurnedOff(control.ac_control_id);
        }

        // Publish AC MQTT
        if (acUpdates.ac_status !== undefined || acUpdates.temperature_setting !== undefined) {
          const topic = `devices/${control.room_id}/ac`;
          const payload = {
            command: control.ac_status.toUpperCase(),
            room_id: control.room_id,
            temperature: parseFloat(control.temperature_setting || 24.0),
            source: "admin_override",
            timestamp: new Date().toISOString()
          };
          mqttService.publish(topic, payload);
        }
      }
    }

    return responseFormatter.success(res, null, 'Device updated successfully');
  } catch (error) {
    next(error);
  }
};

export const releaseDeviceOverride = async (req, res, next) => {
  try {
    const { id } = req.params;
    const rawChannel = req.body?.relay_channel;
    let relayChannel = null;

    if (rawChannel !== undefined && rawChannel !== null) {
      const parsed = Number(rawChannel);
      if (!Number.isInteger(parsed) || parsed < 0) {
        return responseFormatter.error(res, 'Invalid relay_channel', 400);
      }
      relayChannel = parsed;
    }

    const device = await db.IotDevice.findByPk(id);
    if (!device) {
      return responseFormatter.error(res, 'Device not found', 404);
    }

    let roomId = device.room_id;
    if (!roomId) {
      const lc = await db.LightControl.findOne({
        where: { device_id: id },
        include: [{ model: db.Zone }]
      });
      roomId = lc?.Zone?.room_id;
    }

    if (!roomId) {
      return responseFormatter.error(res, 'Device room not found', 400);
    }

    if (await isSimulatedRoom(roomId)) {
      console.info(`[DSLB Guard] Skipping releaseDeviceOverride for simulated room ${roomId} (device ${id})`);
      return responseFormatter.success(res, { room_id: roomId, relay_channel: relayChannel, scope: 'light' }, 'Override released');
    }

    const topic = `devices/${roomId}/override/release`;
    const payload = {
      room_id: roomId,
      relay_channel: relayChannel,
      scope: 'light',
      source: 'override_release',
      timestamp: new Date().toISOString()
    };

    const published = mqttService.publish(topic, payload);
    if (!published) {
      return responseFormatter.error(res, 'MQTT broker not connected', 503);
    }

    return responseFormatter.success(
      res,
      { room_id: roomId, relay_channel: relayChannel, scope: 'light' },
      'Override lampu dilepas, kembali ke mode otomatis'
    );
  } catch (error) {
    next(error);
  }
};

/**
 * Helper to get IDs of AcControls belonging to non-simulated rooms
 */
const getNonSimulatedAcControlIds = async () => {
  const acControls = await db.AcControl.findAll({
    attributes: ['ac_control_id', 'room_id'],
    raw: true,
  });
  const nonSimIds = [];
  for (const ac of acControls) {
    if (ac.room_id && !(await isSimulatedRoom(ac.room_id))) {
      nonSimIds.push(ac.ac_control_id);
    }
  }
  return nonSimIds;
};

/**
 * Helper to get IDs of LightControls belonging to non-simulated rooms
 */
const getNonSimulatedLightControlIds = async () => {
  const lightControls = await db.LightControl.findAll({
    include: [{ model: db.Zone, attributes: ['room_id'] }],
  });
  const nonSimIds = [];
  for (const lc of lightControls) {
    const roomId = lc.Zone?.room_id;
    if (roomId && !(await isSimulatedRoom(roomId))) {
      nonSimIds.push(lc.control_id);
    }
  }
  return nonSimIds;
};

export const postMasterControl = async (req, res, next) => {
  try {
    const { action } = req.body;

    if (action === 'kill_all') {
      const [nonSimLcIds, nonSimAcIds] = await Promise.all([
        getNonSimulatedLightControlIds(),
        getNonSimulatedAcControlIds(),
      ]);

      await db.LightControl.update(
        { light_status: 'off' },
        { where: { control_id: { [db.Sequelize.Op.in]: nonSimLcIds } } }
      );
      await db.AcControl.update(
        { ac_status: 'off' },
        { where: { ac_control_id: { [db.Sequelize.Op.in]: nonSimAcIds } } }
      );
      for (const acId of nonSimAcIds) {
        recordAcTurnedOff(acId);
      }

      return responseFormatter.success(
        res,
        { note: 'Perintah hanya memperbarui database; tidak dikirim ke perangkat fisik.' },
        'All devices powered off'
      );
    } else if (action === 'eco_pulse') {
      const nonSimAcIds = await getNonSimulatedAcControlIds();
      for (const acId of nonSimAcIds) {
        const check = checkCompressorProtection(acId);
        if (!check.allowed) {
          return responseFormatter.error(res, check.message, 409);
        }
      }
      await db.AcControl.update(
        { temperature_setting: 25.0, ac_status: 'on' },
        { where: { ac_control_id: { [db.Sequelize.Op.in]: nonSimAcIds } } }
      );

      return responseFormatter.success(
        res,
        { note: 'Perintah hanya memperbarui database; tidak dikirim ke perangkat fisik.' },
        'Eco Mode Pulse activated (AC set to 25°C)'
      );
    }

    return responseFormatter.error(res, 'Invalid master control action', 400);
  } catch (error) {
    next(error);
  }
};

export const getClimate = async (req, res, next) => {
  try {
    const nonSimAcIds = await getNonSimulatedAcControlIds();
    const whereClause = nonSimAcIds.length > 0
      ? { ac_control_id: { [db.Sequelize.Op.in]: nonSimAcIds } }
      : {};

    const result = await db.AcControl.findOne({
      attributes: [
        [db.Sequelize.fn('AVG', db.Sequelize.col('temperature_setting')), 'avg_val']
      ],
      where: whereClause,
      raw: true
    });
    const avg_temperature = result?.avg_val
      ? parseFloat(Number(result.avg_val).toFixed(1))
      : 24.0;

    return responseFormatter.success(res, {
      target_temperature: avg_temperature,
      humidity: 45,
      air_purity: 'OPTIMAL'
    }, 'Success');
  } catch (error) {
    next(error);
  }
};

export const updateClimate = async (req, res, next) => {
  try {
    const { target_temperature } = req.body || {};
    if (target_temperature !== undefined) {
      const tempCheck = parseAcTemperature(target_temperature);
      if (!tempCheck.valid) {
        return responseFormatter.error(res, tempCheck.message, 400);
      }
      const nonSimAcIds = await getNonSimulatedAcControlIds();
      await db.AcControl.update(
        { temperature_setting: tempCheck.value },
        { where: { ac_control_id: { [db.Sequelize.Op.in]: nonSimAcIds } } }
      );
    }
    return responseFormatter.success(
      res,
      { note: 'Perintah hanya memperbarui database; tidak dikirim ke perangkat fisik.' },
      'Climate settings applied successfully'
    );
  } catch (error) {
    next(error);
  }
};
