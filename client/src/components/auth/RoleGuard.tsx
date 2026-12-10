"use client";
import React from 'react';
import { useMe } from '@/features/auth/hooks';

interface RoleGuardProps {
  children: React.ReactNode;
  allowedRoles?: string[];
  fallback?: React.ReactNode;
}

export function RoleGuard({ children, allowedRoles, fallback = null }: RoleGuardProps) {
  const { data: userData, isLoading } = useMe();

  if (!allowedRoles || allowedRoles.length === 0) {
    return <>{children}</>;
  }

  if (isLoading) {
    return <>{fallback}</>;
  }

  const normalizedRole = (userData?.user?.role || '').toLowerCase();
  const allowed = allowedRoles.map((r) => r.toLowerCase());

  if (!normalizedRole || !allowed.includes(normalizedRole)) {
    return <>{fallback}</>;
  }

  return <>{children}</>;
}