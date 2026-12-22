import React, { useState } from 'react';
import {
  KeyRound,
  Database,
  Lock,
  Unlock,
  Plus,
  Cloud,
  Download,
  Settings,
  Radio,
  Shield,
  PanelLeftClose,
  PanelLeftOpen
} from 'lucide-react';
import { useVaultStore } from '../../store/vaultStore';

interface SidebarProps {
  currentTab: string;
  onNavigate: (tab: string) => void;
  isUnlocked: boolean;
  onOpenCloudAuth?: () => void;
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
  onOpenCloudAuth,
  className = ''
}) => {
  const { cloudUser } = useVaultStore();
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

  // Exactly 5 streamlined core routes
  const navItems: NavItem[] = [
    {
      id: 'vault',
      label: 'Vault',
      icon: Database,
      requiresUnlock: true,
      description: 'Searchable items, categories & favorites'
    },
    {
      id: 'generator',
      label: 'Password Generator',
      icon: KeyRound,
      requiresUnlock: false,
      description: 'CSPRNG password, passphrase & PIN studio'
    },
    {
      id: 'health',
      label: 'Password Health',
      icon: Radio,
      requiresUnlock: true,
      description: 'Weak, reused & 180+ day old password audit'
    },
    {
      id: 'backup',
      label: 'Backup & Import',
      icon: Download,
      requiresUnlock: true,
      description: 'Encrypted .vfvault export & atomic import'
    },
    {
      id: 'settings',
      label: 'Settings',
      icon: Settings,
      requiresUnlock: false,
      description: 'Auto-lock timer, master password & preferences'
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
            WORKSPACE
          </span>
        )}
        <button
          onClick={toggleCollapsed}
          className={`p-1.5 rounded-lg bg-cyber-card hover:bg-cyber-elevated text-cyber-muted hover:text-cyber-accentLight border border-cyber-borderInput transition-colors ${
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
        {!isUnlocked && (
          <div className="pb-2 mb-2 border-b border-cyber-border/50 space-y-1">
            <button
              type="button"
              onClick={() => onNavigate('unlock')}
              className={`w-full flex items-center ${
                isCollapsed ? 'justify-center px-2' : 'gap-2.5 px-3'
              } py-2 rounded-lg text-xs font-mono transition-colors ${
                currentTab === 'unlock'
                  ? 'bg-cyber-primary/20 text-cyber-cyan font-bold border border-cyber-primary/40'
                  : 'text-cyber-text hover:bg-cyber-card/70'
              }`}
              title="Unlock Encrypted Vault"
            >
              <Unlock className="w-4 h-4 shrink-0 text-cyber-cyan" />
              {!isCollapsed && <span className="truncate">Unlock Vault</span>}
            </button>
            <button
              type="button"
              onClick={() => onNavigate('create')}
              className={`w-full flex items-center ${
                isCollapsed ? 'justify-center px-2' : 'gap-2.5 px-3'
              } py-2 rounded-lg text-xs font-mono transition-colors ${
                currentTab === 'create'
                  ? 'bg-cyber-primary/20 text-cyber-cyan font-bold border border-cyber-primary/40'
                  : 'text-cyber-muted hover:text-cyber-text hover:bg-cyber-card/70'
              }`}
              title="Create New Vault"
            >
              <Plus className="w-4 h-4 shrink-0 text-cyber-primary" />
              {!isCollapsed && <span className="truncate">Create Vault</span>}
            </button>
          </div>
        )}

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
                  <span className="text-xs font-bold text-cyber-text font-mono">{item.label}</span>
                  {item.description && (
                    <p className="text-[10px] text-cyber-muted mt-1 font-sans">{item.description}</p>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="p-2 border-t border-cyber-border/60">
        <button
          type="button"
          onClick={() => onOpenCloudAuth?.()}
          className={`w-full flex items-center ${
            isCollapsed ? 'justify-center px-2' : 'gap-2.5 px-3'
          } py-2 rounded-lg text-xs font-mono bg-cyber-card/80 hover:bg-cyber-card border border-cyber-borderInput hover:border-cyber-accent text-cyber-accentLight transition-colors`}
          title={cloudUser ? `Cloud Sync: ${cloudUser.email || cloudUser.id}` : 'Google / Cloud Account'}
        >
          <Cloud className="w-4 h-4 shrink-0" />
          {!isCollapsed && (
            <span className="truncate">
              {cloudUser ? cloudUser.email || 'Cloud Connected' : 'Google / Cloud Sync'}
            </span>
          )}
        </button>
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
