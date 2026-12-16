import React, { useEffect, useState } from 'react';
import { AppShell } from './components/layout/AppShell';
import { LandingPage } from './pages/LandingPage';
import { VaultCreation } from './pages/VaultCreation';
import { UnlockVault } from './pages/UnlockVault';
import { Vault } from './pages/Vault';
import { PasswordGenerator } from './pages/PasswordGenerator';
import { PasswordHealth } from './pages/PasswordHealth';
import { BackupRestore } from './pages/BackupRestore';
import { Settings } from './pages/Settings';
import { CloudAuthModal } from './components/auth/CloudAuthPanel';
import { ConflictResolutionModal } from './components/auth/ConflictResolutionModal';
import { useVaultStore } from './store/vaultStore';

export const App: React.FC = () => {
  const { isUnlocked, initCloudAuth, syncStatus } = useVaultStore();
  const [currentTab, setCurrentTab] = useState<string>('landing');
  const [cloudAuthOpen, setCloudAuthOpen] = useState(false);
  const [conflictModalOpen, setConflictModalOpen] = useState(false);

  useEffect(() => {
    let cleanup: (() => void) | undefined;
    void initCloudAuth().then((fn) => {
      cleanup = fn;
    });
    return () => {
      cleanup?.();
    };
  }, [initCloudAuth]);

  useEffect(() => {
    if (syncStatus === 'conflict' || syncStatus === 'deleted_remotely') {
      setConflictModalOpen(true);
    } else if (syncStatus === 'mfa_required' && currentTab !== 'landing') {
      setCloudAuthOpen(true);
    }
  }, [syncStatus, currentTab]);

  const handleNavigate = (tab: string) => {
    const normalized = tab === 'dashboard' || tab === 'favorites' ? 'vault' : tab;
    if ((normalized === 'vault' || normalized === 'health' || normalized === 'backup') && !isUnlocked) {
      setCurrentTab('unlock');
    } else {
      setCurrentTab(normalized);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <AppShell
      currentTab={currentTab}
      onNavigate={handleNavigate}
      onOpenCloudAuth={() => setCloudAuthOpen(true)}
      onOpenConflictModal={() => setConflictModalOpen(true)}
    >
      {currentTab === 'landing' && <LandingPage onNavigate={handleNavigate} />}
      {currentTab === 'create' && <VaultCreation onNavigate={handleNavigate} />}
      {currentTab === 'unlock' && (
        <UnlockVault
          onNavigate={handleNavigate}
          onOpenCloudAuth={() => setCloudAuthOpen(true)}
        />
      )}
      {currentTab === 'vault' && <Vault onNavigate={handleNavigate} />}
      {currentTab === 'generator' && <PasswordGenerator onNavigate={handleNavigate} />}
      {currentTab === 'health' && <PasswordHealth onNavigate={handleNavigate} />}
      {currentTab === 'backup' && <BackupRestore />}
      {currentTab === 'settings' && (
        <Settings
          onNavigate={handleNavigate}
          onOpenCloudAuth={() => setCloudAuthOpen(true)}
          onOpenConflictModal={() => setConflictModalOpen(true)}
        />
      )}

      <CloudAuthModal
        isOpen={cloudAuthOpen}
        onClose={() => setCloudAuthOpen(false)}
      />
      <ConflictResolutionModal
        isOpen={conflictModalOpen}
        onClose={() => setConflictModalOpen(false)}
      />
    </AppShell>
  );
};

export default App;
