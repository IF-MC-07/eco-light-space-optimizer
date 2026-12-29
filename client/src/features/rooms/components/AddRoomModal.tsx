"use client";
import React, { useState, useMemo } from "react";
import { X, MapPin, Users, DoorOpen, Building2, Layers } from "lucide-react";
import { Button } from "../../../components/ui/Button";
import { useCreateRoom } from "../hooks";
import { RoomStatus, type Room } from "../types";
import { useOccupancy } from "@/features/occupancy/hooks";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

interface AddRoomModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function AddRoomModal({ isOpen, onClose }: AddRoomModalProps) {
  const [roomName, setRoomName] = useState("");
  const [location, setLocation] = useState("");
  const [building, setBuilding] = useState("");
  const [floor, setFloor] = useState("");
  const [capacity, setCapacity] = useState("");
  const [status, setStatus] = useState<RoomStatus>(RoomStatus.ACTIVE);

  const queryClient = useQueryClient();
  const { data: occupancyRes } = useOccupancy();
  const { mutate: createRoom, isPending } = useCreateRoom();

  const buildingOptions = useMemo(() => {
    const list = occupancyRes?.data || [];
    const set = new Set<string>();
    for (const item of list) {
      if (item.building && item.building.trim()) {
        set.add(item.building.trim());
      }
    }
    return Array.from(set).sort();
  }, [occupancyRes]);

  const resetForm = () => {
    setRoomName("");
    setLocation("");
    setBuilding("");
    setFloor("");
    setCapacity("");
    setStatus(RoomStatus.ACTIVE);
  };

  const handleClose = () => {
    resetForm();
    onClose();
  };

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    const trimmedName = roomName.trim();
    if (!trimmedName) {
      toast.error("Room name cannot be empty");
      return;
    }

    const payload: Partial<Room> = {
      room_name: trimmedName,
      location: location.trim(),
      status,
      building: building.trim() || null,
      floor: floor.trim() || null,
    };

    const trimmedCap = capacity.trim();
    if (trimmedCap !== "") {
      const parsed = parseInt(trimmedCap, 10);
      if (isNaN(parsed) || parsed < 1) {
        toast.error("Capacity must be an integer of at least 1");
        return;
      }
      payload.capacity = parsed;
    }

    createRoom(
      payload as Omit<Room, "room_id">,
      {
        onSuccess: () => {
          queryClient.invalidateQueries({ queryKey: ["occupancy"] });
          queryClient.invalidateQueries({ queryKey: ["rooms"] });
          toast.success("Changes will take effect in the next cycle (up to 15 seconds)");
          resetForm();
          onClose();
        },
      }
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/20 backdrop-blur-sm p-4">
      <div 
        className="bg-white rounded-3xl shadow-2xl w-full max-w-[480px] max-h-[90vh] overflow-y-auto flex flex-col relative animate-in fade-in zoom-in-95 duration-200"
        role="dialog"
        aria-modal="true"
      >
        <div className="p-5 sm:p-8 pb-4">
          <div className="flex justify-between items-start gap-3 mb-6">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-11 h-11 sm:w-12 sm:h-12 bg-primary-dark rounded-2xl flex items-center justify-center text-white shadow-md shrink-0">
                <DoorOpen className="w-5 h-5 sm:w-6 sm:h-6" />
              </div>
              <div className="min-w-0">
                <h2 className="text-xl sm:text-2xl font-heading font-bold text-secondary-dark tracking-tight">Add New Room</h2>
                <p className="text-secondary-light text-sm">Provision a new smart workspace</p>
              </div>
            </div>
            <button 
              type="button"
              onClick={handleClose}
              className="w-11 h-11 xl:w-10 xl:h-10 rounded-xl bg-[#F1F5F9] flex items-center justify-center text-secondary-dark hover:bg-[#E2E8F0] transition-all shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-6">
            <div className="space-y-2">
              <label className="text-[11px] font-bold text-secondary-dark uppercase tracking-widest flex items-center gap-2">
                <DoorOpen className="w-3 h-3" />
                Room Name
              </label>
              <input 
                type="text" 
                value={roomName}
                onChange={(e) => setRoomName(e.target.value)}
                placeholder="e.g. Room 302 or Meeting Center"
                className="w-full bg-[#F1F5F9] border-none rounded-xl text-base font-semibold text-secondary-dark placeholder:text-secondary-light/50 focus:outline-none focus:ring-2 focus:ring-primary/50 px-5 py-4 transition-all"
                required
              />
            </div>

            <div className="space-y-2">
              <label className="text-[11px] font-bold text-secondary-dark uppercase tracking-widest flex items-center gap-2">
                <MapPin className="w-3 h-3" />
                Location
              </label>
              <input 
                type="text" 
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="e.g. Building A, Floor 3"
                className="w-full bg-[#F1F5F9] border-none rounded-xl text-base font-semibold text-secondary-dark placeholder:text-secondary-light/50 focus:outline-none focus:ring-2 focus:ring-primary/50 px-5 py-4 transition-all"
                required
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <label className="text-[11px] font-bold text-secondary-dark uppercase tracking-widest flex items-center gap-2">
                  <Building2 className="w-3 h-3" />
                  Building
                </label>
                <input 
                  type="text" 
                  value={building}
                  onChange={(e) => setBuilding(e.target.value)}
                  maxLength={100}
                  list="add-room-building-list"
                  placeholder="e.g. Main Building"
                  className="w-full bg-[#F1F5F9] border-none rounded-xl text-base font-semibold text-secondary-dark placeholder:text-secondary-light/50 focus:outline-none focus:ring-2 focus:ring-primary/50 px-5 py-4 transition-all"
                />
                <datalist id="add-room-building-list">
                  {buildingOptions.map((b) => (
                    <option key={b} value={b} />
                  ))}
                </datalist>
              </div>

              <div className="space-y-2">
                <label className="text-[11px] font-bold text-secondary-dark uppercase tracking-widest flex items-center gap-2">
                  <Layers className="w-3 h-3" />
                  Floor
                </label>
                <input 
                  type="text" 
                  value={floor}
                  onChange={(e) => setFloor(e.target.value)}
                  maxLength={20}
                  placeholder="mis. 3"
                  className="w-full bg-[#F1F5F9] border-none rounded-xl text-base font-semibold text-secondary-dark placeholder:text-secondary-light/50 focus:outline-none focus:ring-2 focus:ring-primary/50 px-5 py-4 transition-all"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <label className="text-[11px] font-bold text-secondary-dark uppercase tracking-widest flex items-center gap-2">
                  <Users className="w-3 h-3" />
                  Capacity
                </label>
                <input 
                  type="number" 
                  value={capacity}
                  onChange={(e) => setCapacity(e.target.value)}
                  placeholder="mis. 30"
                  className="w-full bg-[#F1F5F9] border-none rounded-xl text-base font-semibold text-secondary-dark placeholder:text-secondary-light/50 focus:outline-none focus:ring-2 focus:ring-primary/50 px-5 py-4"
                  min="1"
                />
              </div>

              <div className="space-y-2">
                <label className="text-[11px] font-bold text-secondary-dark uppercase tracking-widest flex items-center gap-2">
                  <DoorOpen className="w-3 h-3" />
                  Status
                </label>
                <select 
                  value={status}
                  onChange={(e) => setStatus(e.target.value as RoomStatus)}
                  className="w-full bg-[#F1F5F9] border-none rounded-xl text-base font-semibold text-secondary-dark focus:outline-none focus:ring-2 focus:ring-primary/50 px-5 py-4 appearance-none cursor-pointer"
                >
                  {Object.values(RoomStatus).map((s) => (
                    <option key={s} value={s}>
                      {s.charAt(0) + s.slice(1).toLowerCase()}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="pt-4 flex flex-col gap-3">
              <Button 
                type="submit"
                disabled={isPending}
                className="w-full bg-primary-dark hover:bg-primary text-white py-4 rounded-xl text-base font-semibold transition-all shadow-lg shadow-primary-dark/20 flex items-center justify-center gap-2"
              >
                {isPending ? "Creating Room..." : "Create New Room"}
              </Button>
              <button 
                type="button"
                onClick={handleClose}
                className="text-sm font-bold text-secondary hover:text-secondary-dark transition-colors py-2 min-h-[44px] xl:min-h-0"
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
