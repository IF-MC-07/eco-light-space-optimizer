import { jest } from '@jest/globals';
import express from 'express';
import jwt from 'jsonwebtoken';
import db from '../../../app/models/index.js';
import jwtConfig from '../../../app/config/jwt.js';
import mqttService from '../../../app/services/mqttService.js';
import monitoringRoute from '../../../app/routes/monitoring.route.js';
import { clearGuardCache } from '../../../app/utils/simulationGuard.js';

function createTestApp() {
  const app = express();
  app.use(express.json());
  app.use('/monitoring', monitoringRoute);
  return app;
}

async function sendPost(app, path, { token, body } = {}) {
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  try {
    const { port } = server.address();
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`http://127.0.0.1:${port}${path}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body ?? {}),
    });
    const json = await res.json();
    return { status: res.status, json };
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

describe('POST /monitoring/devices/:id/release-override', () => {
  let publishSpy;

  beforeEach(() => {
    clearGuardCache();
    jest.clearAllMocks();
    publishSpy = jest.spyOn(mqttService, 'publish').mockReturnValue(true);

    jest.spyOn(db.sequelize, 'query').mockResolvedValue([{ is_simulated: false }]);
    jest.spyOn(db.IotDevice, 'findByPk').mockResolvedValue({
      device_id: 'DEV-01',
      room_id: 'ROM-1464452b',
    });
    jest.spyOn(db.User, 'findByPk').mockImplementation(async (userId) => {
      if (userId === 'USR-ADMIN') return { user_id: 'USR-ADMIN', role: 'admin' };
      if (userId === 'USR-MHS') return { user_id: 'USR-MHS', role: 'mahasiswa' };
      return null;
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    clearGuardCache();
  });

  it('returns 401 when no token is provided and does not publish MQTT', async () => {
    const app = createTestApp();
    const { status, json } = await sendPost(app, '/monitoring/devices/DEV-01/release-override', {
      body: { scope: 'light' },
    });

    expect(status).toBe(401);
    expect(json.success).toBe(false);
    expect(publishSpy).not.toHaveBeenCalled();
  });

  it('returns 403 for non-admin user and does not publish MQTT', async () => {
    const app = createTestApp();
    const token = jwt.sign({ user_id: 'USR-MHS' }, jwtConfig.JWT_SECRET);
    const { status, json } = await sendPost(app, '/monitoring/devices/DEV-01/release-override', {
      token,
      body: { scope: 'light' },
    });

    expect(status).toBe(403);
    expect(json.success).toBe(false);
    expect(publishSpy).not.toHaveBeenCalled();
  });

  it('returns 200 and publishes override release payload for admin when broker is connected', async () => {
    const app = createTestApp();
    const token = jwt.sign({ user_id: 'USR-ADMIN' }, jwtConfig.JWT_SECRET);
    const { status, json } = await sendPost(app, '/monitoring/devices/DEV-01/release-override', {
      token,
      body: { scope: 'light' },
    });

    expect(status).toBe(200);
    expect(json.success).toBe(true);
    expect(publishSpy).toHaveBeenCalledTimes(1);
    expect(publishSpy).toHaveBeenCalledWith(
      'devices/ROM-1464452b/override/release',
      expect.objectContaining({
        room_id: 'ROM-1464452b',
        relay_channel: null,
        scope: 'light',
        source: 'override_release',
        timestamp: expect.any(String),
      })
    );
  });

  it('returns 503 for admin when MQTT broker is disconnected', async () => {
    publishSpy.mockReturnValue(false);
    const app = createTestApp();
    const token = jwt.sign({ user_id: 'USR-ADMIN' }, jwtConfig.JWT_SECRET);
    const { status, json } = await sendPost(app, '/monitoring/devices/DEV-01/release-override', {
      token,
      body: { scope: 'light' },
    });

    expect(status).toBe(503);
    expect(json.success).toBe(false);
    expect(publishSpy).toHaveBeenCalledTimes(1);
  });
});
