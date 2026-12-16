import React, { useEffect, useState, useRef } from 'react';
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
  const {
    isUnlocked,
    cloudUser,
    initCloudAuth,
    syncStatus,
    uiRequestedTab,
    uiCloudAuthOpen,
    requestUiTab,
    requestCloudAuthModal
  } = useVaultStore();

  const [currentTab, setCurrentTab] = useState<string>('landing');
  const [intendedTabAfterUnlock, setIntendedTabAfterUnlock] = useState<string>('vault');
  const [cloudAuthOpen, setCloudAuthOpen] = useState(false);
  const [conflictModalOpen, setConflictModalOpen] = useState(false);
  const hadOAuthRedirectRef = useRef<boolean>(false);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const search = window.location.search || '';
      const hash = window.location.hash || '';
      if (
        search.includes('code=') ||
        hash.includes('access_token=') ||
        hash.includes('refresh_token=') ||
        hash.includes('error_description=')
      ) {
        hadOAuthRedirectRef.current = true;
      }
    }

    let cleanup: (() => void) | undefined;
    void initCloudAuth().then((fn) => {
      cleanup = fn;
    });
    return () => {
      cleanup?.();
    };
  }, [initCloudAuth]);

  // If user returned from Google OAuth callback onto '/', route forward out of LandingPage cleanly
  useEffect(() => {
    if (cloudUser && currentTab === 'landing' && hadOAuthRedirectRef.current) {
      hadOAuthRedirectRef.current = false;
      setCurrentTab(isUnlocked ? intendedTabAfterUnlock : 'unlock');
    }
  }, [cloudUser, currentTab, isUnlocked, intendedTabAfterUnlock]);

  useEffect(() => {
    if (uiRequestedTab) {
      handleNavigate(uiRequestedTab);
      requestUiTab(null);
    }
  }, [uiRequestedTab, requestUiTab]);

  useEffect(() => {
    if (uiCloudAuthOpen) {
      setCloudAuthOpen(true);
      requestCloudAuthModal(false);
    }
  }, [uiCloudAuthOpen, requestCloudAuthModal]);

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
      setIntendedTabAfterUnlock(normalized);
      setCurrentTab('unlock');
    } else {
      if (normalized === 'vault' || normalized === 'health' || normalized === 'backup') {
        setIntendedTabAfterUnlock(normalized);
      }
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
          onUnlockSuccess={() => {
            const target = intendedTabAfterUnlock || 'vault';
            setIntendedTabAfterUnlock('vault');
            setCurrentTab(target);
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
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
        onProceedToVault={() => handleNavigate(isUnlocked ? intendedTabAfterUnlock : 'unlock')}
      />
      <ConflictResolutionModal
        isOpen={conflictModalOpen}
        onClose={() => setConflictModalOpen(false)}
      />
    </AppShell>
  );
};

export default App;
