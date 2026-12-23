"use client";
import React from 'react';
import { 
  LayoutDashboard, 
  Lightbulb, 
  BarChart2, 
  Bot, 
  DoorOpen, 
  Plus, 
  HelpCircle, 
  LogOut,
  Activity,
  Users,
  X
} from 'lucide-react';
import { Button } from '../ui/Button';

import { usePathname } from 'next/navigation';
import Link from 'next/link';
import { useMe } from '@/features/auth/hooks';
import { RoleGuard } from '@/components/auth/RoleGuard';
import { useAuth } from '@/hooks/useAuth';

interface SidebarProps {
  isOpen?: boolean;
  onClose?: () => void;
}

export function Sidebar({ isOpen = false, onClose }: SidebarProps) {
  const pathname = usePathname();
  const { data: userData } = useMe();
  const { logout } = useAuth();
  const role = userData?.user?.role;
  
  const allNavItems = [
    { label: 'Dashboard', icon: <LayoutDashboard size={20} />, href: '/dashboard', roles: ['admin', 'mahasiswa'] },
    { label: 'Energy Monitor', icon: <Activity size={20} />, href: '/energy-monitor', roles: ['admin'] },
    { label: 'Lighting & AC', icon: <Lightbulb size={20} />, href: '/lighting-ac', roles: ['admin', 'mahasiswa'] },
    { label: 'Savings Report', icon: <BarChart2 size={20} />, href: '/savings-report', roles: ['admin'] },
    { label: 'Automation', icon: <Bot size={20} />, href: '/automation', roles: ['admin'] },
    { label: 'Room Availability', icon: <DoorOpen size={20} />, href: '/rooms', roles: ['admin', 'mahasiswa'] },
    { label: 'Users Management', icon: <Users size={20} />, href: '/users', roles: ['admin'] },
  ];

  const normalizedRole = (role || '').toLowerCase();
  const navItems = allNavItems.filter(item => 
    item.roles.includes(normalizedRole)
  );

  return (
    <>
    {isOpen && (
      <div
        className="fixed inset-0 bg-black/40 z-40 lg:hidden"
        onClick={onClose}
        aria-hidden="true"
      />
    )}
    <aside
      className={`w-64 h-dvh lg:h-screen bg-white border-r border-neutral-border flex flex-col justify-between flex-shrink-0 fixed left-0 top-0 z-50 lg:z-20 transition-transform duration-200 ease-in-out ${
        isOpen ? 'translate-x-0' : '-translate-x-full'
      } lg:translate-x-0`}
    >
      <div className="overflow-y-auto">
        {/* Logo Area */}
        <div className="h-20 flex items-center justify-between px-6 mb-4">
          <div className="flex items-center gap-2 min-w-0">
            <img src="/images/Logo Eco-Light.png" alt="Logo-Eco-Light" className="w-full h-full object-contain"/>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close menu"
            className="lg:hidden shrink-0 h-11 w-11 -mr-2 flex items-center justify-center rounded-xl text-secondary hover:text-secondary-dark hover:bg-neutral transition-colors"
          >
            <X size={20} />
          </button>
        </div>

        {/* Navigation */}
        <nav className="flex flex-col gap-1 px-3">
          {navItems.map((item) => {
            const isActive = pathname?.startsWith(item.href);
            return (
              <Link 
                key={item.label}
                href={item.href}
                onClick={() => onClose?.()}
                className={`flex items-center gap-3 px-3 py-3 min-h-[44px] lg:min-h-0 rounded-md text-sm font-semibold transition-colors ${
                  isActive 
                    ? 'bg-[#F0FDF4] text-primary shadow-[inset_4px_0_0_0_#2E7D32]' 
                    : 'text-secondary hover:bg-neutral hover:text-secondary-dark'
                }`}
              >
                <div className={isActive ? 'text-primary' : 'text-secondary-light'}>
                  {item.icon}
                </div>
                {item.label}
              </Link>
            );
          })}
        </nav>
      </div>

      {/* Bottom Area */}
      <div className="p-4 flex flex-col gap-2 border-t border-neutral-border">
        <a href="#" onClick={() => onClose?.()} className="flex items-center gap-3 px-3 py-2 min-h-[44px] lg:min-h-0 text-sm font-semibold text-secondary hover:text-secondary-dark hover:bg-neutral rounded-md">
          <HelpCircle size={20} className="text-secondary-light" />
          Help
        </a>
        <button onClick={() => { onClose?.(); logout(); }} className="w-full flex items-center gap-3 px-3 py-2 min-h-[44px] lg:min-h-0 text-sm font-semibold text-secondary hover:text-secondary-dark hover:bg-neutral rounded-md">
          <LogOut size={20} className="text-secondary-light" />
          Logout
        </button>
      </div>
    </aside>
    {process.env.NODE_ENV === 'development' && (
      <div style={{
        position: 'fixed', bottom: 16, right: 16,
        background: '#1a1a1a', color: '#00ff00',
        padding: '8px 12px', borderRadius: 8,
        fontFamily: 'monospace', fontSize: 12, zIndex: 9999
      }}>
        role: {role ?? 'undefined'} |
        id: {userData?.user?.user_id ?? 'undefined'}
      </div>
    )}
    </>
  );
}
