import React, { useState } from 'react';
import {
  LayoutDashboard,
  KeyRound,
  Database,
  Lock,
  Download,
  Settings,
  Star,
  Shield,
  PanelLeftClose,
  PanelLeftOpen
} from 'lucide-react';

interface SidebarProps {
  currentTab: string;
  onNavigate: (tab: string) => void;
  isUnlocked: boolean;
  className?: string;
}

interface NavItem {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  requiresUnlock: boolean;
  description?: string;
}

export const Sidebar: React.FC<SidebarProps> = ({
  currentTab,
  onNavigate,
  isUnlocked,
  className = ''
}) => {
  const [isCollapsed, setIsCollapsed] = useState<boolean>(() => {
    return localStorage.getItem('vaultforge_sidebar_collapsed') === 'true';
  });

  const toggleCollapsed = () => {
    setIsCollapsed((prev) => {
      const next = !prev;
      localStorage.setItem('vaultforge_sidebar_collapsed', String(next));
      return next;
    });
  };

  const navItems: NavItem[] = [
    {
      id: 'dashboard',
      label: 'Overview',
      icon: LayoutDashboard,
      requiresUnlock: true,
      description: 'Vault summary & quick actions'
    },
    {
      id: 'vault',
      label: 'Password Vault',
      icon: Database,
      requiresUnlock: true,
      description: 'All logins, secure notes, cards & API keys'
    },
    {
      id: 'favorites',
      label: 'Favorites',
      icon: Star,
      requiresUnlock: true,
      description: 'Starred credentials'
    },
    {
      id: 'generator',
      label: 'Password Generator',
      icon: KeyRound,
      requiresUnlock: false,
      description: 'CSPRNG password, passphrase & PIN generator'
    },
    {
      id: 'backup',
      label: 'Backup & Import',
      icon: Download,
      requiresUnlock: true,
      description: 'Encrypted .vfvault export & restore'
    },
    {
      id: 'settings',
      label: 'Settings',
      icon: Settings,
      requiresUnlock: false,
      description: 'Timeouts, master password & preferences'
    }
  ];

  return (
    <aside
      className={`bg-cyber-bgSecondary/95 border-r border-cyber-border flex flex-col shrink-0 select-none transition-all duration-300 relative ${
        isCollapsed ? 'w-20' : 'w-64'
      } ${className}`}
    >
      <div className="flex items-center justify-between px-3.5 py-3 border-b border-cyber-border/60">
        {!isCollapsed && (
          <span className="text-[10px] font-mono font-bold tracking-widest text-cyber-cyan uppercase">
            NAVIGATION
          </span>
        )}
        <button
          onClick={toggleCollapsed}
          className={`p-1.5 rounded-lg bg-cyber-card hover:bg-cyber-elevated text-cyber-muted hover:text-cyber-cyan border border-cyber-border transition-colors ${
            isCollapsed ? 'mx-auto' : ''
          }`}
          title={isCollapsed ? 'Expand Sidebar' : 'Collapse Sidebar'}
        >
          {isCollapsed ? (
            <PanelLeftOpen className="w-4 h-4" />
          ) : (
            <PanelLeftClose className="w-4 h-4" />
          )}
        </button>
      </div>

      <div className="flex-1 overflow-y-auto py-3 px-2 space-y-1">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = currentTab === item.id;
          const isLockedOut = item.requiresUnlock && !isUnlocked;

          return (
            <div key={item.id} className="relative group">
              <button
                onClick={() => {
                  if (isLockedOut) {
                    onNavigate('unlock');
                  } else {
                    onNavigate(item.id);
                  }
                }}
                className={`w-full flex items-center ${
                  isCollapsed ? 'justify-center px-2' : 'justify-between px-3'
                } py-2.5 rounded-lg text-xs font-mono transition-all duration-150 ${
                  isActive
                    ? 'bg-cyber-primary/20 text-cyber-cyan font-bold border border-cyber-primary/40 shadow-cyber-sm'
                    : isLockedOut
                    ? 'text-cyber-muted/50 hover:bg-cyber-card/30 hover:text-cyber-muted cursor-pointer'
                    : 'text-cyber-muted hover:text-cyber-text hover:bg-cyber-card/70'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Icon
                    className={`w-4 h-4 shrink-0 transition-colors ${
                      isActive
                        ? 'text-cyber-cyan'
                        : isLockedOut
                        ? 'text-cyber-muted/40'
                        : 'text-cyber-muted group-hover:text-cyber-text'
                    }`}
                  />
                  {!isCollapsed && <span className="truncate">{item.label}</span>}
                </div>

                {!isCollapsed && isLockedOut && (
                  <Lock className="w-3 h-3 text-cyber-muted/40 shrink-0" />
                )}
              </button>

              {isCollapsed && (
                <div className="fixed left-20 z-50 ml-2 hidden group-hover:flex flex-col p-2.5 rounded-xl bg-cyber-bgSecondary border border-cyber-cyan/40 shadow-2xl backdrop-blur-md pointer-events-none min-w-[180px] max-w-[240px]">
                  <span className="text-xs font-bold text-white font-mono">{item.label}</span>
                  {item.description && (
                    <p className="text-[10px] text-cyber-muted mt-1 font-sans">{item.description}</p>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="p-3 border-t border-cyber-border bg-cyber-bg/60 text-[10px] font-mono text-cyber-muted space-y-1">
        {isCollapsed ? (
          <div className="flex justify-center" title="Zero-Knowledge Local Vault">
            <Shield className="w-4 h-4 text-cyber-cyan" />
          </div>
        ) : (
          <div className="flex items-center justify-between">
            <span className="text-cyber-cyan font-bold">ZERO-KNOWLEDGE</span>
            <span className="px-1 rounded bg-cyber-card border border-cyber-border text-[9px]">WASM</span>
          </div>
        )}
      </div>
    </aside>
  );
};
