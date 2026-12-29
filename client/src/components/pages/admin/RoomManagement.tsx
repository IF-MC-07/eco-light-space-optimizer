"use client";
import React, { useMemo, useState } from "react";
import { Breadcrumbs } from "../../../components/ui/Breadcrumbs";
import { RoomStatCard } from "../../../features/rooms/components/RoomStatCard";
import { ProvisionedDevicesTable } from "../../../features/rooms/components/ProvisionedDevicesTable";
import { AddDeviceModal } from "../../../features/rooms/components/AddDeviceModal";
import { EditDeviceModal } from "../../../features/rooms/components/EditDeviceModal";
import { EditScheduleModal } from "../../../features/automation/components/EditScheduleModal";
import { AlertDialog } from "../../../components/ui/AlertDialog";
import {
  UserCheck,
  Sun,
  Thermometer,
  ShieldCheck,
  UserCircle2,
  Lightbulb,
  Snowflake,
  CheckCircle,
  Video,
  LayoutGrid,
  Settings,
  Trash2,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { EditRoomModal } from "../../../features/rooms/components/EditRoomModal";
import { useRoom, useRemoveRoom } from "../../../features/rooms/hooks";
import {
  useDevices,
  useRemoveDevice,
} from "../../../features/iot-device/hooks";
import { useCameraList, useDeleteCamera } from "../../../features/camera/hooks";

interface RoomManagementProps {
  roomId: string;
}

function isAcDevice(device: any) {
  const t = String(device?.device_type || "").toUpperCase();
  return t === "AC" || t === "AIR_CONDITIONER" || t === "CLIMATE" || t.includes("AC");
}

function isLightDevice(device: any) {
  const t = String(device?.device_type || "").toUpperCase();
  return t === "LIGHT" || t === "RELAY" || t === "LAMP" || t.includes("LIGHT");
}

function isCameraDevice(device: any) {
  return String(device?.device_type || "").toUpperCase() === "CAMERA";
}

function isDeviceActive(device: any) {
  const s = String(device?.status || "").toUpperCase();
  return s === "ACTIVE" || s === "AKTIF" || s === "ONLINE" || s === "ON";
}

export default function RoomManagement({ roomId }: RoomManagementProps) {
  const router = useRouter();
  const { data: roomResponse, isLoading: isRoomLoading } = useRoom(roomId);
  const { data: devicesResponse, isLoading: isDevicesLoading } =
    useDevices(roomId);
  const { data: camerasResponse, isLoading: isCamerasLoading } = useCameraList({
    room_id: roomId,
  });
  const { mutate: removeRoom } = useRemoveRoom();
  const { mutate: removeDevice } = useRemoveDevice();
  const { mutate: removeCamera } = useDeleteCamera();

  const [isAddDeviceOpen, setIsAddDeviceOpen] = useState(false);
  const [isEditRoomOpen, setIsEditRoomOpen] = useState(false);
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const [selectedDevice, setSelectedDevice] = useState<any>(null);
  const [deviceToRemove, setDeviceToRemove] = useState<any>(null);
  const [deviceToEditSchedule, setDeviceToEditSchedule] = useState<any>(null);

  const room = roomResponse?.data;
  const iotDevices = devicesResponse?.data || [];
  const cameras = ((camerasResponse as any)?.data || camerasResponse || []).map(
    (cam: any) => ({
      device_id: cam.camera_id,
      device_name: cam.name || cam.camera_id,
      device_type: "CAMERA",
      status: cam.status === "aktif" ? "ACTIVE" : cam.status,
      room_id: cam.room_id,
    }),
  );
  const devices = [...iotDevices, ...cameras];

  const cameraDevice = devices.find(isCameraDevice);
  const acDevices = useMemo(() => devices.filter(isAcDevice), [devices]);
  const lightDevices = useMemo(
    () => devices.filter((d) => isLightDevice(d) && !isCameraDevice(d) && !isAcDevice(d)),
    [devices],
  );

  const acDevice = acDevices[0];
  const hasAc = acDevices.length > 0;

  const lightingStat = useMemo(() => {
    if (lightDevices.length === 0) return "No lights";
    const onCount = lightDevices.filter(isDeviceActive).length;
    return `${onCount}/${lightDevices.length} mapped`;
  }, [lightDevices]);

  const climateStat = useMemo(() => {
    if (!hasAc) return "No AC mapped";
    const active = acDevices.filter(isDeviceActive).length;
    const temp =
      acDevice?.temperature_setting ??
      acDevice?.temperature ??
      acDevice?.temp ??
      null;
    if (temp != null) return `${active}/${acDevices.length} · ${temp}°C`;
    return `${active}/${acDevices.length} ready`;
  }, [hasAc, acDevices, acDevice]);

  const healthStat = useMemo(() => {
    const real = devices.filter((d) => !isCameraDevice(d) || isDeviceActive(d));
    if (devices.length === 0) return "No devices";
    const ok = devices.filter(isDeviceActive).length;
    return `${ok}/${devices.length} healthy`;
  }, [devices]);

  if (isRoomLoading || isDevicesLoading || isCamerasLoading)
    return <div className="p-20 text-center">Loading room management...</div>;
  if (!room)
    return (
      <div className="p-20 text-center text-tertiary font-bold">
        Room not found
      </div>
    );

  const breadcrumbItems = [
    { label: "Campus", href: "/", onClick: () => router.push("/") },
    {
      label: "Room Availability",
      href: "/room-availability",
      onClick: () => router.push("/room-availability"),
    },
    { label: `${room.room_name} Management`, active: true },
  ];

  const handleDeleteRoom = () => {
    removeRoom(roomId, {
      onSuccess: () => router.push("/room-availability"),
    });
  };

  const handleDeleteDevice = () => {
    if (deviceToRemove) {
      if (deviceToRemove.device_type?.toUpperCase() === "CAMERA") {
        removeCamera(deviceToRemove.device_id, {
          onSuccess: () => setDeviceToRemove(null),
        });
      } else {
        removeDevice(deviceToRemove.device_id, {
          onSuccess: () => setDeviceToRemove(null),
        });
      }
    }
  };

  return (
    <div className="w-full h-full flex flex-col space-y-6 xl:space-y-8 max-w-7xl mx-auto p-0 sm:p-2 xl:p-8 bg-neutral">
      {/* Header Section */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-2 min-w-0">
          <Breadcrumbs items={breadcrumbItems} />
          <h1 className="font-heading text-2xl sm:text-3xl font-bold text-secondary-dark tracking-tight break-words">
            {room.room_name} Management
          </h1>
          <p className="text-sm text-secondary-light font-medium">
            Room ID: <span className="font-mono text-secondary-dark">{room.room_id || roomId}</span>
          </p>
        </div>
        <div className="flex flex-wrap gap-3">
          <button
            onClick={() => setIsEditRoomOpen(true)}
            className="bg-white border-2 border-secondary-dark/10 text-secondary-dark font-bold h-11 px-4 sm:px-6 rounded-xl shadow-sm hover:border-secondary-dark hover:bg-secondary-dark hover:text-white transition-all flex items-center gap-2 group"
          >
            <Settings
              size={18}
              className="text-secondary-dark group-hover:text-white transition-colors"
            />
            Edit Room
          </button>
          <button
            onClick={() => setIsDeleteDialogOpen(true)}
            className="bg-white border-2 border-[#DC2626]/10 text-[#DC2626] font-bold h-11 px-4 sm:px-6 rounded-xl shadow-sm hover:border-[#DC2626] hover:bg-[#DC2626] hover:text-white transition-all flex items-center gap-2 group"
          >
            <Trash2
              size={18}
              className="text-[#DC2626] group-hover:text-white transition-colors"
            />
            Delete Room
          </button>
        </div>
      </div>

      {/* Stats Cards Section */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 sm:gap-6">
        <RoomStatCard
          title="Occupancy"
          value={room.status === "ACTIVE" ? "Active" : "Inactive"}
          isLive={true}
          icon={<UserCheck className="w-4 h-4" />}
          iconBgClass="bg-[#D1FAE5]"
          iconColorClass="text-[#059669]"
          watermarkIcon={<UserCircle2 className="w-24 h-24 stroke-1" />}
        />
        <RoomStatCard
          title="Lighting"
          value={lightingStat}
          icon={<Sun className="w-4 h-4" />}
          iconBgClass="bg-[#DBEAFE]"
          iconColorClass="text-[#2563EB]"
          watermarkIcon={<Lightbulb className="w-24 h-24 stroke-1" />}
        />
        <RoomStatCard
          title="Climate Control"
          value={climateStat}
          icon={<Thermometer className="w-4 h-4" />}
          iconBgClass="bg-[#EDE9FE]"
          iconColorClass="text-[#7C3AED]"
          watermarkIcon={<Snowflake className="w-24 h-24 stroke-1" />}
        />
        <RoomStatCard
          title="Device Health"
          value={healthStat}
          icon={<ShieldCheck className="w-4 h-4" />}
          iconBgClass="bg-[#F1F5F9]"
          iconColorClass="text-[#0F172A]"
          watermarkIcon={<CheckCircle className="w-24 h-24 stroke-1" />}
        />
      </div>

      {/* AC missing banner — ini penyebab "No AC Mapped" di Lighting & AC */}
      {!hasAc && (
        <div className="w-full bg-[#F5F3FF] rounded-2xl p-6 border border-[#DDD6FE] flex flex-col md:flex-row items-center justify-between gap-6 shadow-sm">
          <div className="flex items-center gap-6">
            <div className="w-16 h-16 bg-[#EDE9FE] rounded-xl flex items-center justify-center text-[#7C3AED] shadow-sm">
              <Snowflake className="w-8 h-8" />
            </div>
            <div>
              <h3 className="text-xl font-bold text-secondary-dark leading-tight">
                No AC Mapped
              </h3>
              <p className="text-secondary-light text-sm">
                Tambah device tipe <strong>AC</strong> ke room ini supaya halaman
                Lighting &amp; AC bisa kontrol AC (MQTT{" "}
                <span className="font-mono text-xs">devices/{room.room_id || roomId}/ac</span>).
              </p>
            </div>
          </div>
          <button
            onClick={() => setIsAddDeviceOpen(true)}
            className="w-full md:w-auto px-6 py-3 bg-[#7C3AED] text-white rounded-xl font-bold hover:bg-[#6D28D9] transition-all flex items-center justify-center gap-2 shadow-sm"
          >
            <Snowflake className="w-4 h-4" />
            Add AC Device
          </button>
        </div>
      )}

      {/* Vision System Section */}
      {!cameraDevice ? (
        <div className="w-full bg-[#F8FAFC] rounded-2xl p-4 sm:p-6 border border-neutral-border flex flex-col md:flex-row items-start md:items-center justify-between gap-4 sm:gap-6 shadow-sm">
          <div className="flex items-center gap-4 sm:gap-6 min-w-0">
            <div className="w-14 h-14 sm:w-16 sm:h-16 bg-slate-200 rounded-xl flex items-center justify-center text-slate-500 shadow-sm shrink-0">
              <Video className="w-7 h-7 sm:w-8 sm:h-8" />
            </div>
            <div className="min-w-0">
              <h3 className="text-lg sm:text-xl font-bold text-secondary-dark leading-tight">
                No Camera Available
              </h3>
              <p className="text-secondary-light text-sm">
                Camera is not configured for this room.
              </p>
            </div>
          </div>
        </div>
      ) : (
        (() => {
          const isCamActive = isDeviceActive(cameraDevice);

          return (
            <div className="w-full bg-gradient-to-r from-[#F8FAFC] to-[#F1F5F9] rounded-2xl p-4 sm:p-6 border border-neutral-border flex flex-col md:flex-row items-start md:items-center justify-between gap-4 sm:gap-6 shadow-sm">
              <div className="flex items-center gap-4 sm:gap-6 min-w-0">
                <div
                  className={`w-14 h-14 sm:w-16 sm:h-16 rounded-xl flex items-center justify-center text-white shadow-md shrink-0 ${
                    isCamActive ? "bg-primary-dark" : "bg-slate-500"
                  }`}
                >
                  <Video className="w-7 h-7 sm:w-8 sm:h-8" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-xl font-bold text-secondary-dark leading-tight">
                      {isCamActive
                        ? "Vision System Active"
                        : "Vision System Offline"}
                    </h3>
                    <span
                      className={`px-2 py-0.5 text-[10px] font-bold rounded-md border uppercase tracking-wider ${
                        isCamActive
                          ? "bg-[#dcfce7] text-[#166534] border-[#bbf7d0]"
                          : "bg-[#fee2e2] text-[#991b1b] border-[#fecaca]"
                      }`}
                    >
                      {isCamActive ? "Active" : "Offline"}
                    </span>
                  </div>
                  <p className="text-secondary-light text-sm mt-0.5">
                    {isCamActive
                      ? "Occupancy monitoring and space zone optimization are running in real-time."
                      : "Surveillance camera is disconnected or disabled."}
                  </p>
                </div>
              </div>
              <button
                onClick={() =>
                  router.push(
                    `/zone-configuration/${cameraDevice.device_id}`,
                  )
                }
                className="w-full md:w-auto min-h-[44px] px-6 py-3 bg-white border-2 border-primary-dark text-primary-dark rounded-xl font-bold hover:bg-primary-dark hover:text-white transition-all flex items-center justify-center gap-2 shadow-sm shrink-0"
              >
                <LayoutGrid className="w-4 h-4" />
                Configure Space Zones
              </button>
            </div>
          );
        })()
      )}

      {/* Devices Table Section */}
      <div className="w-full bg-white rounded-2xl shadow-sm p-4 sm:p-6 xl:p-8 border border-neutral-border">
        <ProvisionedDevicesTable
          devices={devices}
          roomId={roomId}
          onAddDevice={() => setIsAddDeviceOpen(true)}
          onEditDevice={(device: any) => setSelectedDevice(device)}
          onRemoveDevice={(device: any) => setDeviceToRemove(device)}
          onEditSchedule={(device: any) => setDeviceToEditSchedule(device)}
        />
      </div>

      {/* Modals */}
      <AddDeviceModal
        isOpen={isAddDeviceOpen}
        onClose={() => setIsAddDeviceOpen(false)}
        roomId={roomId}
      />

      <EditDeviceModal
        isOpen={!!selectedDevice}
        onClose={() => setSelectedDevice(null)}
        device={selectedDevice}
      />

      <EditRoomModal
        isOpen={isEditRoomOpen}
        onClose={() => setIsEditRoomOpen(false)}
        room={room as any}
      />

      <EditScheduleModal
        isOpen={!!deviceToEditSchedule}
        onClose={() => setDeviceToEditSchedule(null)}
        schedule={null}
      />

      <AlertDialog
        isOpen={!!deviceToRemove}
        onClose={() => setDeviceToRemove(null)}
        onConfirm={handleDeleteDevice}
        title="Delete Device?"
        description={
          <span>
            Are you sure you want to remove{" "}
            <strong>{deviceToRemove?.device_name}</strong> from Room{" "}
            {room.room_name}? This action cannot be undone.
          </span>
        }
        confirmText="Delete Device"
        cancelText="Cancel"
      />

      <AlertDialog
        isOpen={isDeleteDialogOpen}
        onClose={() => setIsDeleteDialogOpen(false)}
        onConfirm={handleDeleteRoom}
        title="Delete Entire Room?"
        description={
          <span>
            Are you sure you want to delete <strong>{room.room_name}</strong>?
            This will remove all associated devices and schedules.
          </span>
        }
        confirmText="Delete Everything"
        cancelText="Keep Room"
      />
    </div>
  );
}