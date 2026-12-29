"use client";
import React, { useState, useEffect } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '../../../components/ui/Card';
import { Power, AlertTriangle, ChevronRight, CheckCircle2, XCircle, X } from 'lucide-react';
import { useMonitoring } from '../../../hooks/useMonitoring';
import { useRooms } from '../../rooms/hooks';
import { useDevices as useIotDevices } from '../../iot-device/hooks';

interface ExecutionResultItem {
  roomId: string | number;
  roomName: string;
  success: boolean;
  message?: string;
  hasAc?: boolean;
  statusText: string;
}

export function MasterControls() {
  const { fetchDevices, updateDevice } = useMonitoring();
  const { data: roomsRes } = useRooms();
  const { data: iotRes } = useIotDevices();
  const iotList = (iotRes as any)?.data || iotRes || [];

  const getRoomId = (d: any) => {
    const iot = Array.isArray(iotList)
      ? iotList.find((i: any) => String(i.device_id) === String(d.device_id))
      : null;
    return String(d.room_id || d.Room?.room_id || iot?.room_id || '');
  };

  const [devices, setDevices] = useState<any[]>([]);
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [isExecuting, setIsExecuting] = useState(false);
  const [executionResults, setExecutionResults] = useState<ExecutionResultItem[] | null>(null);

  useEffect(() => {
    fetchDevices().then((res) => {
      if (res.success && res.data) {
        setDevices(res.data);
      }
    });
  }, [fetchDevices]);

  // Hanya ruangan non-simulasi
  const allRooms = (roomsRes as any)?.data || roomsRes || [];
  const nonSimRooms = Array.isArray(allRooms) ? allRooms.filter((r: any) => !r.is_simulated) : [];
  const nonSimRoomIds = new Set(nonSimRooms.map((r: any) => String(r.room_id)));

  // Perangkat milik ruangan non-simulasi
  const affectedDevices = devices.filter((d: any) => nonSimRoomIds.has(getRoomId(d)));

  const handleKillAllExecute = async () => {
    setIsExecuting(true);
    const fresh = await fetchDevices();
    if (!fresh.success || !fresh.data) {
      setIsExecuting(false);
      setShowConfirmModal(false);
      alert('Failed to load devices. No command was sent.');
      return;
    }
    setDevices(fresh.data);

    const results: ExecutionResultItem[] = [];

    for (const room of nonSimRooms) {
      const roomDevs = fresh.data.filter(
        (d: any) => getRoomId(d) === String(room.room_id)
      );

      if (roomDevs.length === 0) {
        results.push({
          roomId: room.room_id,
          roomName: room.room_name,
          success: false,
          statusText: 'Skipped',
          message: 'No registered devices, nothing sent',
        });
        continue;
      }

      let failureReason = '';
      for (const dev of roomDevs) {
        const res = await updateDevice(dev.device_id, { device_status: 'nonaktif' });
        if (!res.success) failureReason = res.message || 'Failed to respond';
      }

      results.push({
        roomId: room.room_id,
        roomName: room.room_name,
        success: !failureReason,
        statusText: failureReason ? 'Failed' : 'Command sent',
        message: failureReason || 'Not confirmed by device',
      });
    }

    setIsExecuting(false);
    setShowConfirmModal(false);
    setExecutionResults(results);

    const after = await fetchDevices();
    if (after.success && after.data) setDevices(after.data);
  };

  return (
    <>
      <Card className="bg-[#E2E8F0]/30 border-transparent shadow-sm">
        <CardHeader className="pb-3">
          <CardTitle className="text-base text-black font-heading font-bold">Master Controls</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {/* Turn On All - Dinonaktifkan karena belum tersambung ke endpoint backend */}
          <button
            type="button"
            disabled
            className="w-full flex items-center justify-between p-3 bg-white/70 rounded-lg border border-neutral-border opacity-50 cursor-not-allowed shadow-none"
            title="Not connected to backend"
          >
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-md bg-slate-100 text-slate-400 flex items-center justify-center">
                <Power size={18} />
              </div>
              <div className="text-left">
                <span className="text-sm font-bold text-slate-500 block">Turn On All The Device</span>
                <span className="text-[10px] font-bold text-amber-700 uppercase tracking-wider">NOT CONNECTED</span>
              </div>
            </div>
            <ChevronRight size={18} className="text-slate-300" />
          </button>

          {/* Kill All Power - Hanya Ruangan Non-Simulasi */}
          <button
            type="button"
            onClick={() => setShowConfirmModal(true)}
            className="w-full flex items-center justify-between p-3 bg-white rounded-lg border border-neutral-border hover:border-red-400/50 hover:bg-red-50/20 transition-all shadow-sm group"
          >
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-md bg-red-100 text-red-600 flex items-center justify-center group-hover:bg-red-600 group-hover:text-white transition-colors">
                <Power size={18} />
              </div>
              <div className="text-left">
                <span className="text-sm font-bold text-black group-hover:text-red-700 transition-colors block">
                  Kill All Power
                </span>
                <span className="text-[11px] text-secondary">
                  {nonSimRooms.length} non-simulated {nonSimRooms.length === 1 ? 'room' : 'rooms'}
                </span>
              </div>
            </div>
            <ChevronRight size={18} className="text-secondary group-hover:text-red-600 transition-colors" />
          </button>
        </CardContent>
      </Card>

      {/* Modal Konfirmasi Kill All Power */}
      {showConfirmModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
          <div className="bg-white rounded-2xl max-w-md w-full max-h-[90vh] overflow-y-auto p-5 sm:p-6 shadow-xl border border-neutral-border animate-in fade-in zoom-in duration-150">
            <div className="flex items-start gap-4 mb-4">
              <div className="w-12 h-12 rounded-full bg-red-100 text-red-600 flex items-center justify-center shrink-0">
                <AlertTriangle size={24} />
              </div>
              <div>
                <h3 className="text-lg font-bold text-black font-heading">Confirm Kill All Power</h3>
                <p className="text-xs text-red-600 font-semibold mt-1">
                  Warning: This action will turn off all lighting and AC devices in all non-simulated rooms.
                </p>
                <p className="text-xs text-slate-600 font-medium mt-1">
                  Relay and AC status are not confirmed by the device.
                </p>
              </div>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 mb-6 text-xs text-slate-700 space-y-1">
              <div className="flex justify-between font-medium">
                <span>Affected rooms:</span>
                <span className="font-bold text-black">{nonSimRooms.length} non-simulated {nonSimRooms.length === 1 ? 'room' : 'rooms'}</span>
              </div>
              <div className="flex justify-between font-medium">
                <span>Affected devices:</span>
                <span className="font-bold text-black">{affectedDevices.length} IoT {affectedDevices.length === 1 ? 'device' : 'devices'}</span>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-3">
              <button
                type="button"
                disabled={isExecuting}
                onClick={() => setShowConfirmModal(false)}
                className="px-4 py-2 min-h-[44px] xl:min-h-0 text-xs font-bold text-secondary-dark hover:bg-slate-100 rounded-xl transition-colors disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isExecuting}
                onClick={handleKillAllExecute}
                className="px-5 py-2 min-h-[44px] xl:min-h-0 text-xs font-bold text-white bg-red-600 hover:bg-red-700 rounded-xl transition-colors shadow-sm disabled:opacity-50 flex items-center gap-2"
              >
                {isExecuting ? 'Processing...' : 'Yes, Kill All Power'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Hasil Eksekusi per Ruangan */}
      {executionResults && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
          <div className="bg-white rounded-2xl max-w-lg w-full max-h-[90vh] flex flex-col p-5 sm:p-6 shadow-xl border border-neutral-border animate-in fade-in zoom-in duration-150">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-neutral-border mb-4 shrink-0">
              <h3 className="text-base font-bold text-black font-heading">Kill All Power Execution Results</h3>
              <button
                type="button"
                onClick={() => setExecutionResults(null)}
                className="text-slate-400 hover:text-black transition-colors min-w-[44px] min-h-[44px] xl:min-w-0 xl:min-h-0 flex items-center justify-center -mr-2 xl:mr-0 shrink-0"
              >
                <X size={18} />
              </button>
            </div>

            <div className="flex-1 min-h-0 max-h-72 overflow-y-auto space-y-2 pr-1 mb-6">
              {executionResults.map((res: ExecutionResultItem) => (
                <div
                  key={res.roomId}
                  className={`p-3 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs ${
                    res.success ? 'bg-green-50/70 border-green-200' : 'bg-red-50/70 border-red-200'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {res.success ? (
                      <CheckCircle2 size={16} className="text-green-600 shrink-0" />
                    ) : (
                      <XCircle size={16} className="text-red-600 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <p className="font-bold text-black break-words">{res.roomName}</p>
                      <p className="text-[11px] text-secondary mt-0.5 break-words">{res.message}</p>
                    </div>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase self-start sm:self-center shrink-0 ${
                      res.success ? 'bg-blue-100 text-blue-800' : 'bg-red-100 text-red-800'
                    }`}
                  >
                    {res.statusText}
                  </span>
                </div>
              ))}
            </div>

            <div className="flex justify-end shrink-0">
              <button
                type="button"
                onClick={() => setExecutionResults(null)}
                className="px-5 py-2 min-h-[44px] xl:min-h-0 text-xs font-bold text-white bg-primary-dark hover:bg-primary rounded-xl transition-colors shadow-sm"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
