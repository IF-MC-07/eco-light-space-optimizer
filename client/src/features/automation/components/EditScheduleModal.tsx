"use client";
import React, { useState, useEffect } from "react";
import { X, Clock } from "lucide-react";
import { Button } from "../../../components/ui/Button";
import { AlertDialog } from "../../../components/ui/AlertDialog";
import { useUpdateSchedule, useCreateSchedule, useRemoveSchedule } from "../hooks";
import type { AutomationSchedule } from "../types";
import { useMe } from "../../auth/hooks";
import { useRooms } from "../../rooms/hooks";

const ALL_DAYS = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"] as const;
type DayCode = typeof ALL_DAYS[number];

const DAY_LABELS: Record<DayCode, string> = {
  MON: "Mon", TUE: "Tue", WED: "Wed", THU: "Thu", FRI: "Fri", SAT: "Sat", SUN: "Sun",
};

function parseDays(schedule_days: string | null | undefined): DayCode[] {
  if (!schedule_days) return ["MON", "TUE", "WED", "THU", "FRI"];
  return schedule_days
    .split(",")
    .map((d) => d.trim().toUpperCase() as DayCode)
    .filter((d) => ALL_DAYS.includes(d));
}

interface EditScheduleModalProps {
  isOpen: boolean;
  onClose: () => void;
  schedule: AutomationSchedule | null;
  isAddingNew?: boolean;
}

export function EditScheduleModal({ isOpen, onClose, schedule, isAddingNew = false }: EditScheduleModalProps) {
  const { mutate: updateSchedule, isPending: isUpdating } = useUpdateSchedule();
  const { mutate: createSchedule, isPending: isCreating } = useCreateSchedule();
  const { mutate: removeSchedule, isPending: isRemoving } = useRemoveSchedule();
  const { data: meResponse } = useMe();
  const me = meResponse?.user;
  const { data: roomsResponse } = useRooms();
  const rooms = roomsResponse?.data || [];

  const [name, setName] = useState("");
  const [startTime, setStartTime] = useState("08:00");
  const [endTime, setEndTime] = useState("17:00");
  const [roomId, setRoomId] = useState<string>("");
  const [selectedDays, setSelectedDays] = useState<DayCode[]>(["MON", "TUE", "WED", "THU", "FRI"]);
  const [isDeleteAlertOpen, setIsDeleteAlertOpen] = useState(false);

  useEffect(() => {
    if (schedule) {
      setName(schedule.schedule_name || "");
      setStartTime(schedule.start_time || "08:00");
      setEndTime(schedule.end_time || "17:00");
      setSelectedDays(parseDays(schedule.schedule_days));

      if (schedule.room_id) {
        setRoomId(schedule.room_id);
      } else if (rooms.length > 0) {
        setRoomId(rooms[0]?.room_id || "");
      }
    }
  }, [schedule, isOpen, rooms]);

  if (!isOpen || !schedule) return null;

  const toggleDay = (day: DayCode) => {
    setSelectedDays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day]
    );
  };

  const handleSave = () => {
    const payload: Partial<AutomationSchedule> = {
      schedule_name: name,
      start_time: startTime,
      end_time: endTime,
      room_id: roomId,
      schedule_days: selectedDays.join(","),
    };
    if (me?.user_id) {
      payload.user_id = me.user_id;
    }

    if (isAddingNew) {
      createSchedule(payload, { onSuccess: () => onClose() });
    } else {
      updateSchedule(
        { id: schedule.schedule_id, payload },
        { onSuccess: () => onClose() }
      );
    }
  };

  const isSaving = isUpdating || isCreating;

  const handleDelete = () => {
    if (!schedule?.schedule_id) return;

    removeSchedule(schedule.schedule_id, {
      onSuccess: () => {
        setIsDeleteAlertOpen(false);
        onClose();
      },
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/20 backdrop-blur-sm p-4">
      <div 
        className="bg-white rounded-3xl shadow-2xl w-full max-w-[440px] max-h-[90vh] overflow-y-auto flex flex-col relative animate-in fade-in zoom-in-95 duration-200"
        role="dialog"
        aria-modal="true"
      >
        <div className="p-5 sm:p-8">
          <div className="flex justify-between items-start gap-3 mb-4">
            <span className="text-[10px] font-bold text-primary-dark uppercase tracking-widest bg-[#D1FAE5] px-3 py-1.5 rounded-full">
              {isAddingNew ? "New Automation" : "Automation Detail"}
            </span>
            <button 
              onClick={onClose}
              className="w-11 h-11 xl:w-8 xl:h-8 rounded-lg bg-[#F1F5F9] flex items-center justify-center text-secondary-dark hover:bg-[#E2E8F0] transition-colors shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex items-center justify-between mb-6">
            <h2 className="font-heading text-2xl font-bold text-secondary-dark">
              {isAddingNew ? "Add Schedule" : "Edit Schedule"}
            </h2>
          </div>

          <div className="space-y-4">
            {/* Schedule Name */}
            <div className="space-y-2">
              <label className="text-[11px] font-bold text-secondary-dark uppercase tracking-widest">Schedule Name</label>
              <input 
                type="text" 
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="E.g. Morning Ambience"
                className="w-full bg-[#F1F5F9] border-none rounded-xl text-base font-semibold text-secondary-dark focus:outline-none focus:ring-2 focus:ring-primary/50 px-4 py-3.5"
              />
            </div>

            {/* Active Days Picker */}
            <div className="space-y-2">
              <label className="text-[11px] font-bold text-secondary-dark uppercase tracking-widest">Active Days</label>
              <div className="flex gap-1.5 flex-wrap">
                {ALL_DAYS.map((day) => {
                  const active = selectedDays.includes(day);
                  return (
                    <button
                      key={day}
                      type="button"
                      onClick={() => toggleDay(day)}
                      className={`px-3 py-1.5 min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 rounded-lg text-[11px] font-black uppercase tracking-widest transition-all border
                        ${active
                          ? "bg-primary-dark text-white border-primary-dark shadow-sm"
                          : "bg-[#F1F5F9] text-secondary-light border-transparent hover:border-primary/30 hover:text-primary-dark"
                        }`}
                    >
                      {DAY_LABELS[day]}
                    </button>
                  );
                })}
              </div>
              {selectedDays.length === 0 && (
                <p className="text-[10px] text-red-500 font-semibold">Select at least one day.</p>
              )}
            </div>

            {/* Time Range */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <label className="text-[11px] font-bold text-secondary-dark uppercase tracking-widest">Start Time</label>
                <div className="relative">
                  <input 
                    type="time" 
                    value={startTime}
                    onChange={(e) => setStartTime(e.target.value)}
                    className="w-full bg-[#F1F5F9] border-none rounded-xl text-base font-semibold text-secondary-dark focus:outline-none focus:ring-2 focus:ring-primary/50 pl-4 pr-10 py-3.5"
                  />
                  <div className="absolute right-4 top-1/2 -translate-y-1/2 pointer-events-none text-secondary-dark">
                    <Clock className="w-5 h-5" />
                  </div>
                </div>
              </div>
              <div className="space-y-2">
                <label className="text-[11px] font-bold text-secondary-dark uppercase tracking-widest">End Time</label>
                <div className="relative">
                  <input 
                    type="time" 
                    value={endTime}
                    onChange={(e) => setEndTime(e.target.value)}
                    className="w-full bg-[#F1F5F9] border-none rounded-xl text-base font-semibold text-secondary-dark focus:outline-none focus:ring-2 focus:ring-primary/50 pl-4 pr-10 py-3.5"
                  />
                  <div className="absolute right-4 top-1/2 -translate-y-1/2 pointer-events-none text-secondary-dark">
                    <Clock className="w-5 h-5" />
                  </div>
                </div>
              </div>
            </div>

            {/* Select Room */}
            <div className="space-y-2">
              <label className="text-[11px] font-bold text-secondary-dark uppercase tracking-widest">Select Room</label>
              {rooms.length > 0 ? (
                <select 
                  value={roomId}
                  onChange={(e) => setRoomId(e.target.value)}
                  className="w-full bg-[#F1F5F9] border-none rounded-xl text-base font-semibold text-secondary-dark focus:outline-none focus:ring-2 focus:ring-primary/50 px-4 py-3.5 appearance-none cursor-pointer"
                >
                  {rooms.map((room: any) => (
                    <option key={room.room_id} value={room.room_id}>
                      {room.room_name}
                    </option>
                  ))}
                </select>
              ) : (
                <div className="text-xs text-red-500 font-bold p-2 bg-red-50 rounded-lg">
                  No rooms available. Please create a room first.
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="px-5 pb-5 pt-5 sm:px-8 sm:pb-8 sm:pt-8 bg-[#F8FAFC] flex flex-col items-center border-t border-neutral-border/50">
          {!isAddingNew && (
            <button
              onClick={() => setIsDeleteAlertOpen(true)}
              disabled={isRemoving || !schedule?.schedule_id}
              className="w-full bg-[#FEE2E2] text-[#B91C1C] hover:bg-[#FECACA] py-3 rounded-xl text-sm font-semibold transition-colors shadow-sm mb-4 disabled:opacity-60"
            >
              {isRemoving ? "Deleting..." : "Delete Schedule"}
            </button>
          )}
          <Button 
            onClick={handleSave}
            disabled={isSaving || selectedDays.length === 0}
            className="w-full bg-primary-dark hover:bg-primary text-white py-4 rounded-xl text-base font-semibold transition-colors shadow-sm mb-4"
          >
            {isSaving ? "Saving..." : isAddingNew ? "Create Schedule" : "Update Schedule"}
          </Button>
          <button 
            onClick={onClose}
            className="text-sm font-bold text-secondary-dark hover:text-primary transition-colors min-h-[44px] xl:min-h-0"
          >
            Cancel
          </button>
        </div>
      </div>

      <AlertDialog
        isOpen={isDeleteAlertOpen}
        onClose={() => setIsDeleteAlertOpen(false)}
        onConfirm={handleDelete}
        title="Delete this schedule"
        description={
          <>
            This will permanently remove <span className="font-semibold text-secondary-dark">{name || "this automation schedule"}</span> from the system.
          </>
        }
        cancelText="Cancel"
        confirmText={isRemoving ? "Deleting..." : "Delete Schedule"}
      />
    </div>
  );
}


