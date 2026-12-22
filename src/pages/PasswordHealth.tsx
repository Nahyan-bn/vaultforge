import React from 'react';
import { useVaultStore } from '../store/vaultStore';
import { HealthRadarVisual } from '../components/visuals/HealthRadarVisual';
import { SecurityScoreOrb } from '../components/visuals/SecurityScoreOrb';
import {
  BREACH_DISCLOSURE_TEXT,
  getRecordPasswordVersionTs,
  type BreachStatus
} from '../services/breachCheckService';
import type { LoginCredential } from '../types/vault';
import {
  Radio,
  CheckCircle2,
  ShieldAlert,
  ArrowRight,
  Info,
  Globe,
  RefreshCw,
  AlertTriangle,
  HelpCircle,
  XCircle
} from 'lucide-react';

interface PasswordHealthProps {
  onNavigate: (tab: string) => void;
}

export const PasswordHealth: React.FC<PasswordHealthProps> = ({ onNavigate }) => {
  const {
    analytics,
    records,
    preferences,
    breachResults,
    isCheckingBreaches,
    breachCheckNotice,
    breachSummary,
    setBreachCheckOptIn,
    checkPasswordBreaches,
    cancelBreachCheck
  } = useVaultStore();

  const activeLogins = records.filter(
    (r): r is LoginCredential => r.type === 'login' && !r.isDeleted && Boolean(r.password)
  );
  const optIn = Boolean(preferences.breachCheckOptIn);

  const resolveLoginBreachState = (
    login: LoginCredential
  ): { status: BreachStatus; breachCount?: number } => {
    const entry = breachResults[login.id];
    if (!entry) return { status: 'not_checked' };
    if (entry.passwordVersionTs !== getRecordPasswordVersionTs(login)) {
      return { status: 'not_checked' };
    }
    return { status: entry.status, breachCount: entry.breachCount };
  };

  let breachedLoginsCount = 0;
  let unavailableLoginsCount = 0;
  for (const login of activeLogins) {
    const st = resolveLoginBreachState(login).status;
    if (st === 'breached') breachedLoginsCount += 1;
    else if (st === 'unavailable') unavailableLoginsCount += 1;
  }

  return (
    <div className="space-y-8 font-mono">
      <div>
        <h1 className="text-2xl font-display font-bold text-cyber-text flex items-center gap-2">
          <Radio className="w-6 h-6 text-cyber-accent" />
          <span>Password Health</span>
        </h1>
        <p className="text-xs text-cyber-muted mt-0.5">
          Local offline audit detecting weak, reused, and 180+ day unchanged passwords, plus optional manual k-anonymity breach checks
        </p>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5 text-xs">
        <div className="p-4 rounded-2xl bg-cyber-card border border-cyber-border">
          <span className="text-[10px] text-cyber-muted uppercase block">Strong Passwords</span>
          <span className="text-2xl font-display font-bold text-cyber-success">{analytics.strongPasswords}</span>
        </div>
        <div className="p-4 rounded-2xl bg-cyber-card border border-cyber-border">
          <span className="text-[10px] text-cyber-muted uppercase block">Weak / Short</span>
          <span className="text-2xl font-display font-bold text-cyber-danger">{analytics.weakPasswords}</span>
        </div>
        <div className="p-4 rounded-2xl bg-cyber-card border border-cyber-border">
          <span className="text-[10px] text-cyber-muted uppercase block">Reused</span>
          <span className="text-2xl font-display font-bold text-cyber-warning">{analytics.reusedPasswords}</span>
        </div>
        <div className="p-4 rounded-2xl bg-cyber-card border border-cyber-border">
          <span className="text-[10px] text-cyber-muted uppercase block">180+ Days Old</span>
          <span className="text-2xl font-display font-bold text-cyber-cyan">{analytics.oldPasswords}</span>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 p-6 rounded-2xl bg-cyber-card border border-cyber-border flex flex-col items-center justify-between space-y-6">
          <h2 className="text-xs uppercase tracking-wider text-cyber-muted font-bold self-start">
            Overall Security Score
          </h2>

          <div className="flex flex-col items-center justify-center gap-4">
            <SecurityScoreOrb score={analytics.securityScore} size="lg" />
            <HealthRadarVisual analytics={analytics} />
          </div>

          <div className="w-full p-3.5 rounded-xl bg-cyber-bg border border-cyber-border text-xs text-cyber-muted space-y-1.5">
            <div className="flex justify-between">
              <span>Evaluated Logins:</span>
              <span className="text-cyber-text font-bold">{analytics.loginCount}</span>
            </div>
            <div className="flex justify-between">
              <span>Local Health Audit:</span>
              <span className="text-cyber-success font-bold">100% Offline</span>
            </div>
            <div className="flex justify-between">
              <span>Breach Check Opt-In:</span>
              <span className={optIn ? 'text-cyber-cyan font-bold' : 'text-cyber-muted'}>
                {optIn ? 'Manual Opt-In Enabled' : 'Disabled (Default)'}
              </span>
            </div>
          </div>
        </div>

        <div className="lg:col-span-7 p-6 rounded-2xl bg-cyber-card border border-cyber-border space-y-4">
          <div className="flex items-center justify-between border-b border-cyber-border pb-3">
            <h2 className="text-sm font-display font-bold text-cyber-text flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-cyber-accent" />
              <span>Local Findings ({analytics.issues.length})</span>
            </h2>
            <span className="text-xs text-cyber-muted">
              {analytics.weakPasswords} Weak • {analytics.reusedPasswords} Reused • {analytics.oldPasswords} Old
            </span>
          </div>

          {analytics.loginCount === 0 ? (
            <div className="py-20 text-center space-y-3">
              <CheckCircle2 className="w-12 h-12 text-cyber-cyan mx-auto opacity-80" />
              <p className="text-base font-display font-bold text-cyber-text">No Login Credentials Yet</p>
              <p className="text-xs text-cyber-muted max-w-sm mx-auto leading-relaxed">
                Add login credentials in your vault to compute live password strength, reuse, and age diagnostics.
              </p>
            </div>
          ) : analytics.issues.length === 0 ? (
            <div className="py-20 text-center space-y-3">
              <CheckCircle2 className="w-12 h-12 text-cyber-success mx-auto" />
              <p className="text-base font-display font-bold text-cyber-text">All Passwords Are Healthy</p>
              <p className="text-xs text-cyber-muted max-w-sm mx-auto leading-relaxed">
                No weak, reused, or 180+ day unchanged passwords detected.
              </p>
            </div>
          ) : (
            <div className="space-y-3 max-h-[500px] overflow-y-auto pr-1">
              {analytics.issues.map((issue) => (
                <div
                  key={issue.id}
                  className="p-4 rounded-xl bg-cyber-bg border border-cyber-border hover:border-cyber-cyan/40 transition-colors space-y-2 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`text-[9px] px-2 py-0.5 rounded font-bold shrink-0 ${
                          issue.severity === 'HIGH'
                            ? 'bg-cyber-danger/15 text-cyber-danger border border-cyber-danger/30'
                            : issue.severity === 'MEDIUM'
                            ? 'bg-cyber-warning/15 text-cyber-warning border border-cyber-warning/30'
                            : 'bg-cyber-primary/15 text-cyber-primary border border-cyber-primary/30'
                        }`}
                      >
                        {issue.severity}
                      </span>
                      <span className="font-bold text-cyber-text text-sm truncate">{issue.title}</span>
                    </div>

                    <button
                      type="button"
                      onClick={() => onNavigate('vault')}
                      className="px-2.5 py-1 rounded-lg bg-cyber-primary/20 hover:bg-cyber-primary text-cyber-accentLight hover:text-cyber-bg border border-cyber-primary/35 text-[11px] font-bold transition-colors flex items-center gap-1 shrink-0"
                    >
                      <span>Fix in Vault</span>
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  </div>

                  <p className="text-cyber-muted text-xs leading-relaxed font-sans">
                    {issue.description}
                  </p>

                  <div className="p-2.5 rounded-lg bg-cyber-card/60 border border-cyber-border/60 text-[11px] text-cyber-cyan/90 flex items-center gap-1.5">
                    <Info className="w-3.5 h-3.5 shrink-0" />
                    <span>{issue.recommendation}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Opt-In Privacy-Preserving Breach Check (HIBP k-Anonymity) */}
      <div className="p-6 rounded-2xl bg-cyber-card border border-cyber-border space-y-4 text-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-cyber-border pb-4">
          <div className="space-y-1">
            <h2 className="text-sm font-display font-bold text-cyber-text flex items-center gap-2">
              <Globe className="w-4 h-4 text-cyber-accent" />
              <span>Opt-In Password Breach Check (k-Anonymity)</span>
            </h2>
            <p className="text-[11px] text-cyber-warning font-sans">
              {BREACH_DISCLOSURE_TEXT}
            </p>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <label className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-cyber-bg border border-cyber-borderInput cursor-pointer select-none">
              <input
                type="checkbox"
                checked={optIn}
                onChange={(e) => void setBreachCheckOptIn(e.target.checked)}
                className="rounded border-cyber-borderInput text-cyber-accent bg-cyber-card"
              />
              <span className="text-cyber-text font-bold">Enable breach checks</span>
            </label>

            {isCheckingBreaches ? (
              <button
                type="button"
                onClick={cancelBreachCheck}
                className="px-4 py-2 rounded-xl bg-cyber-danger/20 hover:bg-cyber-danger/30 border border-cyber-danger/40 text-cyber-danger font-bold flex items-center gap-1.5"
              >
                <XCircle className="w-3.5 h-3.5" />
                <span>Cancel</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={!optIn || activeLogins.length === 0}
                onClick={() => void checkPasswordBreaches()}
                className="px-4 py-2 rounded-xl bg-cyber-primary hover:bg-cyber-primaryHover active:bg-cyber-accentDeep disabled:opacity-45 disabled:cursor-not-allowed text-cyber-bg font-bold flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Check now</span>
              </button>
            )}
          </div>
        </div>

        {breachCheckNotice && (
          <div className="p-3 rounded-xl bg-cyber-bg border border-cyber-border text-cyber-cyan">
            {breachCheckNotice}
          </div>
        )}

        {breachSummary && !breachSummary.skippedOffline && !breachSummary.aborted && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="p-3 rounded-xl bg-cyber-bg border border-cyber-border">
              <span className="text-[10px] text-cyber-muted uppercase block">Checked Items</span>
              <span className="text-cyber-text font-bold text-sm">{breachSummary.checkedCount}</span>
            </div>
            <div className="p-3 rounded-xl bg-cyber-bg border border-cyber-border">
              <span className="text-[10px] text-cyber-muted uppercase block">Breached</span>
              <span className="text-cyber-danger font-bold text-sm">{breachedLoginsCount}</span>
            </div>
            <div className="p-3 rounded-xl bg-cyber-bg border border-cyber-border">
              <span className="text-[10px] text-cyber-muted uppercase block">Unavailable (Unknown)</span>
              <span className="text-cyber-warning font-bold text-sm">{unavailableLoginsCount}</span>
            </div>
            <div className="p-3 rounded-xl bg-cyber-bg border border-cyber-border">
              <span className="text-[10px] text-cyber-muted uppercase block">Unique Prefixes</span>
              <span className="text-cyber-cyan font-bold text-sm">{breachSummary.uniquePrefixesQueried}</span>
            </div>
          </div>
        )}

        {activeLogins.length === 0 ? (
          <p className="text-cyber-muted font-sans">
            Add login credentials in your vault to run a manual opt-in breach check.
          </p>
        ) : (
          <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
            {activeLogins.map((login) => {
              const res = resolveLoginBreachState(login);
              return (
                <div
                  key={login.id}
                  className="p-3 rounded-xl bg-cyber-bg border border-cyber-border flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-cyber-text font-bold truncate">{login.title}</p>
                    <p className="text-[10px] text-cyber-muted truncate">
                      {login.username || 'No username'}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {res.status === 'not_checked' && (
                      <span className="px-2.5 py-1 rounded-lg bg-cyber-card border border-cyber-border text-cyber-muted">
                        Not Checked
                      </span>
                    )}
                    {res.status === 'checking' && (
                      <span className="px-2.5 py-1 rounded-lg bg-cyber-primary/15 border border-cyber-primary/40 text-cyber-cyan flex items-center gap-1">
                        <RefreshCw className="w-3 h-3 animate-spin" />
                        <span>Checking</span>
                      </span>
                    )}
                    {res.status === 'clean' && (
                      <span className="px-2.5 py-1 rounded-lg bg-cyber-success/15 border border-cyber-success/40 text-cyber-success flex items-center gap-1">
                        <CheckCircle2 className="w-3 h-3" />
                        <span>Clean (0 matches)</span>
                      </span>
                    )}
                    {res.status === 'breached' && (
                      <span className="px-2.5 py-1 rounded-lg bg-cyber-danger/15 border border-cyber-danger/40 text-cyber-danger font-bold flex items-center gap-1">
                        <AlertTriangle className="w-3 h-3" />
                        <span>Breached ({res.breachCount?.toLocaleString()}x)</span>
                      </span>
                    )}
                    {res.status === 'unavailable' && (
                      <span
                        className="px-2.5 py-1 rounded-lg bg-cyber-warning/15 border border-cyber-warning/40 text-cyber-warning flex items-center gap-1"
                        title="Network or rate-limit error prevented checking; status is unknown (not clean)."
                      >
                        <HelpCircle className="w-3 h-3" />
                        <span>Unavailable (Unknown)</span>
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
