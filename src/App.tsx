import React, { useState } from 'react';
import { AppShell } from './components/layout/AppShell';
import { LandingPage } from './pages/LandingPage';
import { VaultCreation } from './pages/VaultCreation';
import { UnlockVault } from './pages/UnlockVault';
import { Vault } from './pages/Vault';
import { PasswordGenerator } from './pages/PasswordGenerator';
import { PasswordHealth } from './pages/PasswordHealth';
import { BackupRestore } from './pages/BackupRestore';
import { Settings } from './pages/Settings';
import { useVaultStore } from './store/vaultStore';

export const App: React.FC = () => {
  const { isUnlocked } = useVaultStore();
  const [currentTab, setCurrentTab] = useState<string>('landing');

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
    <AppShell currentTab={currentTab} onNavigate={handleNavigate}>
      {currentTab === 'landing' && <LandingPage onNavigate={handleNavigate} />}
      {currentTab === 'create' && <VaultCreation onNavigate={handleNavigate} />}
      {currentTab === 'unlock' && <UnlockVault onNavigate={handleNavigate} />}
      {currentTab === 'vault' && <Vault onNavigate={handleNavigate} />}
      {currentTab === 'generator' && <PasswordGenerator onNavigate={handleNavigate} />}
      {currentTab === 'health' && <PasswordHealth onNavigate={handleNavigate} />}
      {currentTab === 'backup' && <BackupRestore />}
      {currentTab === 'settings' && <Settings onNavigate={handleNavigate} />}
    </AppShell>
  );
};

export default App;
