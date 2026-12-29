"use client";
import React from 'react';
import { Card, CardContent } from '../../../components/ui/Card';
import { Zap, Snowflake, Lightbulb, Leaf, TrendingUp, Sparkles, ShieldCheck } from 'lucide-react';
import type { AutomationSchedule } from '../types';
import { useAutomationStats } from '../hooks';

export function AutomationStats({ schedules }: { schedules: AutomationSchedule[] }) {
  const { data: response } = useAutomationStats();
  const stats = response?.data;

  const totalSchedules = stats?.total_schedules ?? schedules.length;
  const activeSchedules = stats?.active_schedules ?? Math.max(0, schedules.length - 1);
  const efficiencyGoal = stats?.efficiency_score ?? 92;
  const estSavings = totalSchedules * 1.5; 

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-6 h-full">
      {/* Active Logic Card */}
      <Card className="bg-white border-none shadow-sm h-full min-h-[160px] xl:min-h-[180px] rounded-[32px] overflow-hidden group relative">
        <div className="absolute top-0 right-0 p-6 opacity-20 group-hover:opacity-40 transition-opacity">
          <Zap size={80} className="text-primary-dark" />
        </div>
        <CardContent className="p-5 sm:p-6 xl:p-8 flex flex-col justify-between h-full relative z-10">
          <div>
            <div className="flex items-center gap-2 mb-2 mt-5">
              <div className="w-2 h-2 rounded-full bg-primary-dark animate-pulse"></div>
              <p className="text-[10px] font-bold text-secondary uppercase tracking-[0.2em]">Active Logic</p>
            </div>
            <h3 className="text-4xl sm:text-5xl xl:text-6xl font-heading font-black text-black tracking-tighter">{activeSchedules}</h3>
          </div>
          <div className="flex items-center gap-2">
            <span className="px-3 py-1 bg-primary/10 text-primary-dark text-[10px] font-bold rounded-full border border-primary/20 flex items-center gap-1.5">
              <TrendingUp size={12} />
              SYSTEM SYNC
            </span>
          </div>
        </CardContent>
      </Card>

      {/* Scheduled Tasks Card */}
      <Card className="bg-white border-none shadow-sm h-full min-h-[160px] xl:min-h-[180px] rounded-[32px] group overflow-hidden relative">
        <div className="absolute top-0 right-0 p-6 opacity-20 group-hover:opacity-40 transition-opacity">
          <Sparkles size={80} className="text-secondary" />
        </div>
        <CardContent className="p-5 sm:p-6 xl:p-8 flex flex-col justify-between h-full relative z-10 mt-5">
          <div>
            <p className="text-[10px] font-bold text-secondary uppercase tracking-[0.2em] mb-2">Scheduled Tasks</p>
            <h3 className="text-4xl sm:text-5xl xl:text-6xl font-heading font-black text-black tracking-tighter">{totalSchedules}</h3>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex -space-x-2">
              <div className="w-8 h-8 rounded-full bg-blue-50 border-2 border-white text-blue-500 flex items-center justify-center shadow-sm">
                <Snowflake size={14} />
              </div>
              <div className="w-8 h-8 rounded-full bg-orange-50 border-2 border-white text-orange-500 flex items-center justify-center shadow-sm">
                <Lightbulb size={14} />
              </div>
              <div className="w-8 h-8 rounded-full bg-green-50 border-2 border-white text-green-500 flex items-center justify-center shadow-sm">
                <Leaf size={14} />
              </div>
            </div>
            <span className="text-[10px] font-bold text-secondary-light ml-2 uppercase tracking-wider">Multi-device</span>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
