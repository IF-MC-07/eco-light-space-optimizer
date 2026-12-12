import { jest } from '@jest/globals';

// Use fake timers to test setTimeout
jest.useFakeTimers();

// 1. Mock DB
const mockLightControl = {
  findAll: jest.fn(),
};

const mockZone = {
  findByPk: jest.fn(),
};

const mockDb = {
  default: {
    LightControl: mockLightControl,
    Zone: mockZone,
    Room: {},
    IotDevice: {}
  }
};

// 2. Mock MQTT
const mockMqttService = {
  default: {
    publish: jest.fn(),
  }
};

// 3. Register mocks
jest.unstable_mockModule('../../../app/models/index.js', () => mockDb);
jest.unstable_mockModule('../../../app/services/mqttService.js', () => mockMqttService);
jest.unstable_mockModule('../../../app/utils/simulationGuard.js', () => ({
  isSimulatedRoom: jest.fn().mockResolvedValue(false),
}));

// 4. Import dynamic
const automationServiceModule = await import('../../../app/services/automationService.js');
const automationService = automationServiceModule.default;

describe('Automation Service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    automationService.timers.clear();
    automationService.lastActionTime.clear();
    mockLightControl.findAll.mockReset().mockResolvedValue([]);
    mockZone.findByPk.mockReset().mockImplementation(async (zoneId, options = {}) => ({
      zone_id: zoneId,
      room_id: 'ROM-001',
      ...(options.attributes ? {} : { Room: { room_id: 'ROM-001' } }),
    }));
  });

  describe('handleDetection()', () => {
    it('mengabaikan log jika tidak ada zone_id', async () => {
      await automationService.handleDetection({ zone_id: null, occupancy_count: 5 });
      expect(mockLightControl.findAll).not.toHaveBeenCalled();
    });

    it('menghidupkan lampu dan membatalkan timer jika occupancy > 0', async () => {
      const mockControl = {
        light_status: 'off',
        device_id: 'DEV-01',
        relay_channel: 1,
        update: jest.fn().mockResolvedValue(true)
      };
      mockLightControl.findAll.mockResolvedValue([mockControl]);

      // Simulasi ada timer yang berjalan
      automationService.timers.set(10, setTimeout(() => {}, 1000));

      await automationService.handleDetection({ zone_id: 10, occupancy_count: 2 });

      // Timer harus dihapus
      expect(automationService.timers.has(10)).toBeFalsy();
      
      // DB harus diupdate ke on
      expect(mockControl.update).toHaveBeenCalledWith(expect.objectContaining({ light_status: 'on' }));
      
      // MQTT harus dipublish
      expect(mockMqttService.default.publish).toHaveBeenCalledWith(
        automationService.config.controlTopic,
        {
          device_id: 'DEV-01',
          relay_channel: 1,
          action: 'ON',
          source: 'automation',
          zone_id: 10,
        }
      );
      expect(mockMqttService.default.publish).toHaveBeenCalledWith(
        'devices/ROM-001/light/1',
        {
          command: 'ON',
          zone_id: 10,
          relay_channel: 1,
          source: 'ai_automation',
        }
      );
    });

    it('membuat timer untuk mematikan lampu jika occupancy == 0', async () => {
      const mockControl = {
        light_status: 'on',
        device_id: 'DEV-01',
        relay_channel: 1,
        update: jest.fn().mockResolvedValue(true)
      };
      mockLightControl.findAll.mockResolvedValue([mockControl]);

      await automationService.handleDetection({ zone_id: 11, occupancy_count: 0 });

      // Timer harus diset
      expect(automationService.timers.has(11)).toBeTruthy();

      // Lampu belum dimatikan saat timer baru diset
      expect(mockLightControl.findAll).not.toHaveBeenCalled();

      await jest.advanceTimersByTimeAsync(automationService.config.occupancyTimeoutMs);

      expect(mockControl.update).toHaveBeenCalledWith(expect.objectContaining({ light_status: 'off' }));
      expect(mockMqttService.default.publish).toHaveBeenCalledWith(
        automationService.config.controlTopic,
        {
          device_id: 'DEV-01',
          relay_channel: 1,
          action: 'OFF',
          source: 'automation',
          zone_id: 11,
        }
      );
      expect(automationService.timers.has(11)).toBeFalsy();
    });
  });

  describe('Debounce Logic', () => {
    it('mencegah eksekusi berulang dalam waktu singkat (debounce)', async () => {
      const mockControl = {
        light_status: 'off',
        device_id: 1,
        relay_channel: 1,
        update: jest.fn().mockResolvedValue(true)
      };
      mockLightControl.findAll.mockResolvedValue([mockControl]);

      // Eksekusi pertama
      await automationService.triggerLightAction(20, 'ON');
      expect(mockControl.update).toHaveBeenCalledTimes(1);
      expect(mockMqttService.default.publish).toHaveBeenCalledTimes(2);

      // Eksekusi kedua secara instan (akan kena debounce)
      await automationService.triggerLightAction(20, 'ON');
      expect(mockControl.update).toHaveBeenCalledTimes(1);
      expect(mockMqttService.default.publish).toHaveBeenCalledTimes(2);

      await jest.advanceTimersByTimeAsync(automationService.debounceTime + 1);
      
      // Update mock control status supaya bisa trigger lagi
      mockControl.light_status = 'off';

      await automationService.triggerLightAction(20, 'ON');
      expect(mockControl.update).toHaveBeenCalledTimes(2);
      expect(mockMqttService.default.publish).toHaveBeenCalledTimes(4);
    });
  });
});
