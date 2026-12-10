"use client";
import React from 'react';
import { LightingACStats } from '../../../features/monitoring/components/LightingACStats';
import { DeviceStatusTable } from '../../../features/monitoring/components/DeviceStatusTable';
import { MasterControls } from '../../../features/monitoring/components/MasterControls';
import { TargetClimate, FEATURE_AC_MASTER_ENABLED } from '../../../features/monitoring/components/TargetClimate';
import { RoleGuard } from '../../../components/auth/RoleGuard';
import { useMe } from '../../../features/auth/hooks';

export default function LightingAndAC() {
  const { data: userData } = useMe();
  const isAdmin = (userData?.user?.role || '').toLowerCase() === 'admin';
  const showRightColumn = isAdmin || FEATURE_AC_MASTER_ENABLED;

  return (
    <div className="flex flex-col space-y-6 w-full max-w-6xl mx-auto mt-5">
      {/* Top Stat Cards */}
      <LightingACStats />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left Column - Device Status by Room */}
        <div className={showRightColumn ? 'lg:col-span-2 space-y-6' : 'col-span-full space-y-6'}>
          <DeviceStatusTable />
        </div>

        {/* Right Column */}
        {showRightColumn && (
          <div className="lg:col-span-1 space-y-6">
            <RoleGuard allowedRoles={['admin']}>
              <MasterControls />
            </RoleGuard>
            <TargetClimate />
          </div>
        )}
      </div>
    </div>
  );
}
