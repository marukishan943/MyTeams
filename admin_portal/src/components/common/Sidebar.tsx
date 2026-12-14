import React, { useState, useEffect } from 'react';
import {
  LayoutDashboard,
  Target,
  Users,
  FileText,
  Receipt,
  BarChart3,
  Settings,
  LogOut,
  Building2,
  ChevronRight,
  ShoppingCart,
  ShieldCheck,
  ListChecks,
  MessageSquare,
  MapPin,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import type { ModuleVisibilityConfig } from '../../types/crm';

interface SidebarProps {
  currentTab: string;
  setCurrentTab: (tab: string) => void;
  isOpen: boolean;
  onCloseMobile: () => void;
  /** no longer shown (counts were removed from the sidebar) */
  counts?: {
    leads: number;
    customers: number;
    sales: number;
    expenses: number;
  };
  moduleVisibility: ModuleVisibilityConfig;
  onOpenModuleVisibility?: () => void;
  /** Settings → Roles → Purchase is ticked for the signed-in user's role */
  canSeePurchase?: boolean;
  /** flag `task_manager`: shows the Tasks & Follow-ups module under Dashboard (default hidden) */
  showTasks?: boolean;
  /** flag `templates_module` + the user's role has Templates ticked (Admin always): shows the Templates module */
  showTemplates?: boolean;
  /** flag `geo_tracking` + Admin or the user's role has Location Tracking ticked: shows Field Tracking */
  showTracking?: boolean;
  /** overdue + due-today tasks of the signed-in user, shown as a small red count */
  taskBadge?: number;
}

export const Sidebar: React.FC<SidebarProps> = ({
  currentTab,
  setCurrentTab,
  isOpen,
  onCloseMobile,
  moduleVisibility,
  onOpenModuleVisibility: _onOpenModuleVisibility,
  canSeePurchase = false,
  showTasks = false,
  showTemplates = false,
  showTracking = false,
  taskBadge = 0,
}) => {
  const { user, logout } = useAuth();

  const [companyName, setCompanyName] = useState<string>(() => {
    try {
      const saved = localStorage.getItem('myteams_company_config');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.company_name || parsed.brand_name) {
          return parsed.company_name || parsed.brand_name;
        }
      }
    } catch (_) {}
    return user?.company || '';
  });

  useEffect(() => {
    const updateCompany = () => {
      try {
        const saved = localStorage.getItem('myteams_company_config');
        if (saved) {
          const parsed = JSON.parse(saved);
          if (parsed.company_name || parsed.brand_name) {
            setCompanyName(parsed.company_name || parsed.brand_name);
            return;
          }
        }
      } catch (_) {}
      if (user?.company) {
        setCompanyName(user.company);
      }
    };

    window.addEventListener('company_config_updated', updateCompany);
    window.addEventListener('storage', updateCompany);
    return () => {
      window.removeEventListener('company_config_updated', updateCompany);
      window.removeEventListener('storage', updateCompany);
    };
  }, [user?.company]);

  // days until the company's subscription ends (null = no expiry date)
  const daysLeft = (() => {
    if (!user?.valid_until) return null;
    const [y, m, d] = user.valid_until.slice(0, 10).split('-').map(Number);
    const end = new Date(y, m - 1, d);
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    return Math.round((end.getTime() - today.getTime()) / 86400000);
  })();

  const navItems = [
    {
      id: 'dashboard',
      label: 'Dashboard',
      icon: LayoutDashboard,
      badge: null,
    },
    {
      id: 'tasks',
      label: 'Tasks & Follow-up',
      icon: ListChecks,
      badge: null,
    },
    {
      id: 'leads',
      label: 'Leads',
      icon: Target,
      badge: null,
    },
    {
      id: 'customers',
      label: 'Customers',
      icon: Users,
      badge: null,
    },
    {
      id: 'sales',
      label: 'Sales & Invoices',
      icon: FileText,
      badge: null,
    },
    {
      id: 'purchase',
      label: 'Purchase',
      icon: ShoppingCart,
      badge: null,
    },
    {
      id: 'expenses',
      label: 'Expenses',
      icon: Receipt,
      badge: null,
    },
    {
      id: 'tracking',
      label: 'Field Tracking',
      icon: MapPin,
      badge: null,
    },
    {
      id: 'reports',
      label: 'Reports & DSR',
      icon: BarChart3,
      badge: null,
    },
    {
      id: 'templates',
      label: 'Templates',
      icon: MessageSquare,
      badge: null,
    },
    {
      id: 'settings',
      label: 'Settings',
      icon: Settings,
      badge: null,
    },
    {
      id: 'platform',
      label: 'Companies',
      icon: ShieldCheck,
      badge: null,
    },
  ];

  const visibleNavItems = navItems.filter((item) => {
    if (item.id === 'dashboard') return true;
    // Tasks & Follow-ups: only for companies that have the task_manager flag on
    if (item.id === 'tasks') return showTasks;
    // Templates module: only when the company flag is on and the user's role allows it
    if (item.id === 'templates') return showTemplates;
    // Field Tracking: only when the company flag geo_tracking is on and the user may see it
    if (item.id === 'tracking') return showTracking;
    // platform owner only: every company, user limits, validity
    if (item.id === 'platform') return !!user?.is_platform_admin;
    // Purchase (vendors, bills, stock out): as set for the user's role in Settings → Roles
    if (item.id === 'purchase') return canSeePurchase;
    return moduleVisibility[item.id as keyof ModuleVisibilityConfig] ?? true;
  });

  return (
    <>
      {/* Mobile backdrop */}
      {isOpen && (
        <div
          className="fixed inset-0 bg-black/50 z-40 lg:hidden"
          onClick={onCloseMobile}
        />
      )}

      <aside
        className={`fixed top-0 bottom-0 left-0 z-40 w-[168px] bg-[#1e2837] text-gray-300 flex flex-col transition-transform duration-200 ease-in-out lg:translate-x-0 ${
          isOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Brand Header */}
        <div className="h-16 flex items-center px-3 bg-[#18202c] border-b border-gray-800/80">
          <div className="flex items-center space-x-2">
            <div className="w-8 h-8 rounded-lg bg-[#3949ab] flex items-center justify-center text-white font-bold text-lg shadow-sm">
              MT
            </div>
            <div>
              <span className="font-bold text-white text-base tracking-wide">
                MY TEAMS
              </span>
              <span className="block text-[10px] text-gray-400 uppercase tracking-widest font-semibold">
                Admin Portal
              </span>
            </div>
          </div>
        </div>

        {/* User Profile Card (MyTeams Style) */}
        <div className="p-2 mx-2 my-2 rounded-lg bg-[#263346]/60 border border-gray-700/40">
          <div className="flex items-center space-x-2">
            <div className="w-8 h-8 rounded-full bg-[#3949ab] text-white flex items-center justify-center font-bold text-sm shrink-0 shadow-xs">
              AA
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-white truncate">
                {user?.name || 'ADMIN ADMIN'}
              </p>
              <p className="text-[10px] text-gray-400 truncate flex items-center gap-1 mt-0.5">
                <Building2 className="w-3 h-3 shrink-0" />
                <span className="truncate" title={companyName}>
                  {companyName}
                </span>
              </p>
            </div>
          </div>
        </div>

        {/* Navigation Section */}
        <div className="px-2 py-1.5 flex-1 overflow-y-auto space-y-0.5">
          <div className="px-2.5 py-1.5 text-[10px] font-semibold text-gray-400 uppercase tracking-wider">
            Main Menu
          </div>
          {visibleNavItems.map((item) => {
            const Icon = item.icon;
            const isActive = currentTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => {
                  setCurrentTab(item.id);
                  onCloseMobile();
                }}
                className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-[#3949ab] text-white shadow-sm'
                    : 'text-gray-300 hover:bg-[#263346] hover:text-white'
                }`}
              >
                <div className="flex items-center space-x-2.5 min-w-0">
                  <span className="relative shrink-0">
                    <Icon className={`w-4 h-4 ${isActive ? 'text-white' : 'text-gray-400'}`} />
                    {item.id === 'tasks' && taskBadge > 0 && (
                      <span className="absolute -top-1.5 -right-2 min-w-4 h-4 px-1 rounded-full bg-rose-500 text-white text-[9px] font-bold flex items-center justify-center" title={`${taskBadge} task${taskBadge > 1 ? 's' : ''} due`}>{taskBadge > 99 ? '99+' : taskBadge}</span>
                    )}
                  </span>
                  <span className="truncate" title={item.label}>{item.label}</span>
                </div>
              </button>
            );
          })}
        </div>

        {/* Subscription expiry warning (UpTeams "Subscription expiry in N Days") */}
        {user?.role === 'admin' && daysLeft !== null && daysLeft <= 15 && (
          <button
            type="button"
            onClick={() => {
              try {
                sessionStorage.setItem('mt-settings-tab', 'billing');
              } catch (_) {
                /* ignore */
              }
              setCurrentTab('settings');
              window.dispatchEvent(new CustomEvent('mt-open-settings-tab', { detail: 'billing' }));
              onCloseMobile();
            }}
            className={`mx-2 mb-2 p-2 rounded-lg text-left text-[11px] cursor-pointer border ${
              daysLeft <= 7 ? 'bg-rose-500/15 border-rose-400/40 text-rose-200' : 'bg-amber-500/15 border-amber-400/40 text-amber-100'
            }`}
            title="Open Billing to renew"
          >
            <span className="block">Subscription expiry in</span>
            <span className="block text-base font-bold leading-tight">
              {daysLeft <= 0 ? 'Today' : `${daysLeft} Day${daysLeft === 1 ? '' : 's'}`}
            </span>
            <span className="block underline">Renew now</span>
          </button>
        )}

        {/* Footer Logout */}
        <div className="p-2 border-t border-gray-800/80 bg-[#18202c]">
          <button
            onClick={logout}
            className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs font-medium text-gray-300 hover:bg-rose-500/10 hover:text-rose-400 transition-colors cursor-pointer"
          >
            <div className="flex items-center space-x-3">
              <LogOut className="w-4 h-4 text-gray-400" />
              <span>Sign Out</span>
            </div>
            <ChevronRight className="w-4 h-4 text-gray-500" />
          </button>
        </div>
      </aside>
    </>
  );
};
