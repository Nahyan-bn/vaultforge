import React, { useEffect, useState } from 'react';
import { Navbar } from './Navbar';
import { Sidebar } from './Sidebar';
import { useVaultStore } from '../../store/vaultStore';
import { Menu, X, ShieldAlert } from 'lucide-react';

interface AppShellProps {
  children: React.ReactNode;
  currentTab: string;
  onNavigate: (tab: string) => void;
  onOpenCloudAuth?: () => void;
  onOpenConflictModal?: () => void;
}

export const AppShell: React.FC<AppShellProps> = ({
  children,
  currentTab,
  onNavigate,
  onOpenCloudAuth,
  onOpenConflictModal
}) => {
  const { isUnlocked, panicLock, updateActivity, refreshVaults, preferences } = useVaultStore();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [showPanicBanner, setShowPanicBanner] = useState(false);

  useEffect(() => {
    void refreshVaults();
  }, [refreshVaults]);

  useEffect(() => {
    const handleActivity = () => {
      if (isUnlocked) {
        updateActivity();
      }
    };

    window.addEventListener('mousemove', handleActivity);
    window.addEventListener('keydown', handleActivity);
    window.addEventListener('click', handleActivity);
    window.addEventListener('touchstart', handleActivity);

    return () => {
      window.removeEventListener('mousemove', handleActivity);
      window.removeEventListener('keydown', handleActivity);
      window.removeEventListener('click', handleActivity);
      window.removeEventListener('touchstart', handleActivity);
    };
  }, [isUnlocked, updateActivity]);

  useEffect(() => {
    if (!isUnlocked) return;

    const interval = setInterval(() => {
      const state = useVaultStore.getState();
      if (!state.isUnlocked) return;
      if (state.autoLockRemainingSeconds <= 1) {
        void state.lockVault();
      } else {
        useVaultStore.setState({
          autoLockRemainingSeconds: state.autoLockRemainingSeconds - 1
        });
      }
    }, 1000);

    return () => clearInterval(interval);
  }, [isUnlocked]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'L' || e.key === 'l')) {
        e.preventDefault();
        void panicLock();
        setShowPanicBanner(true);
        setTimeout(() => setShowPanicBanner(false), 4000);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [panicLock]);

  // Keep LandingPage completely untouched by app-shell theme preferences
  if (currentTab === 'landing') {
    return (
      <div className="min-h-screen bg-cyber-bg text-cyber-text flex flex-col font-sans selection:bg-cyber-primary/30 selection:text-cyber-cyan">
        {showPanicBanner && (
          <div className="fixed top-20 right-4 z-50 flex items-center gap-3 px-4 py-3 rounded-xl bg-cyber-danger/90 border border-cyber-danger text-white shadow-2xl backdrop-blur-lg">
            <ShieldAlert className="w-5 h-5" />
            <div className="font-mono text-xs">
              <p className="font-bold">PANIC LOCK TRIGGERED</p>
              <p className="text-[11px] opacity-90">Session terminated, memory zeroed via sodium_memzero.</p>
            </div>
          </div>
        )}
        <div className="flex-1 w-full">{children}</div>
      </div>
    );
  }

  const rawAccent = preferences.accentColor;
  const accentColor =
    !rawAccent || rawAccent === '#22E3FF' || rawAccent === '#2F6BFF' ? '#c06cff' : rawAccent;

  return (
    <div
      style={{ '--vf-accent': accentColor } as React.CSSProperties}
      className="min-h-screen bg-cyber-bg text-cyber-text flex flex-col font-sans selection:bg-cyber-primary/30 selection:text-cyber-cyan"
    >
      <div className="h-0.5 w-full" style={{ backgroundColor: accentColor, opacity: 0.7 }} />
      <Navbar
        onNavigate={onNavigate}
        currentTab={currentTab}
        onOpenCloudAuth={onOpenCloudAuth}
        onOpenConflictModal={onOpenConflictModal}
      />

      {showPanicBanner && (
        <div className="fixed top-20 right-4 z-50 flex items-center gap-3 px-4 py-3 rounded-xl bg-cyber-danger/90 border border-cyber-danger text-white shadow-2xl backdrop-blur-lg">
          <ShieldAlert className="w-5 h-5" />
          <div className="font-mono text-xs">
            <p className="font-bold">PANIC LOCK TRIGGERED</p>
            <p className="text-[11px] opacity-90">Session terminated, memory zeroed via sodium_memzero.</p>
          </div>
        </div>
      )}

      <div className="lg:hidden flex items-center justify-between px-4 py-2 bg-cyber-bgSecondary border-b border-cyber-border">
        <button
          onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
          className="flex items-center gap-2 text-xs font-mono text-cyber-cyan p-1.5 rounded-lg bg-cyber-card border border-cyber-border"
        >
          {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          <span>MENU</span>
        </button>
        <span className="text-xs font-mono text-cyber-muted capitalize">
          {currentTab.replace('-', ' ')}
        </span>
      </div>

      <div className="flex-1 flex overflow-hidden">
        <Sidebar
          currentTab={currentTab}
          onNavigate={(tab) => {
            onNavigate(tab);
            setMobileMenuOpen(false);
          }}
          isUnlocked={isUnlocked}
          onOpenCloudAuth={() => {
            setMobileMenuOpen(false);
            onOpenCloudAuth?.();
          }}
          className="hidden lg:flex"
        />

        {mobileMenuOpen && (
          <div className="fixed inset-0 z-40 lg:hidden flex">
            <div
              className="fixed inset-0 bg-black/70 backdrop-blur-sm"
              onClick={() => setMobileMenuOpen(false)}
            />
            <Sidebar
              currentTab={currentTab}
              onNavigate={(tab) => {
                onNavigate(tab);
                setMobileMenuOpen(false);
              }}
              isUnlocked={isUnlocked}
              onOpenCloudAuth={() => {
                setMobileMenuOpen(false);
                onOpenCloudAuth?.();
              }}
              className="relative z-50 w-72"
            />
          </div>
        )}

        <main className="flex-1 overflow-y-auto bg-cyber-bg p-4 sm:p-6 lg:p-8">
          <div className="max-w-7xl mx-auto">{children}</div>
        </main>
      </div>
    </div>
  );
};
