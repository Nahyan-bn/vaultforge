import React, { useState } from 'react';
import { AppShell } from './components/layout/AppShell';
import { LandingPage } from './pages/LandingPage';
import { VaultCreation } from './pages/VaultCreation';
import { UnlockVault } from './pages/UnlockVault';
import { Dashboard } from './pages/Dashboard';
import { CredentialVault } from './pages/CredentialVault';
import { PasswordGenerator } from './pages/PasswordGenerator';
import { BackupRestore } from './pages/BackupRestore';
import { Settings } from './pages/Settings';

export const App: React.FC = () => {
  const [currentTab, setCurrentTab] = useState<string>('landing');

  const handleNavigate = (tab: string) => {
    setCurrentTab(tab);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <AppShell currentTab={currentTab} onNavigate={handleNavigate}>
      {currentTab === 'landing' && <LandingPage onNavigate={handleNavigate} />}
      {currentTab === 'create' && <VaultCreation onNavigate={handleNavigate} />}
      {currentTab === 'unlock' && <UnlockVault onNavigate={handleNavigate} />}
      {currentTab === 'dashboard' && <Dashboard onNavigate={handleNavigate} />}
      {currentTab === 'vault' && <CredentialVault onNavigate={handleNavigate} />}
      {currentTab === 'favorites' && <CredentialVault onNavigate={handleNavigate} filterFavorites={true} />}
      {currentTab === 'generator' && <PasswordGenerator onNavigate={handleNavigate} />}
      {currentTab === 'backup' && <BackupRestore />}
      {currentTab === 'settings' && <Settings onNavigate={handleNavigate} />}
    </AppShell>
  );
};

export default App;
