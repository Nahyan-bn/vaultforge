import React from 'react';
import { useVaultStore } from '../store/vaultStore';
import { HealthRadarVisual } from '../components/visuals/HealthRadarVisual';
import { SecurityScoreOrb } from '../components/visuals/SecurityScoreOrb';
import {
  Radio,
  CheckCircle2,
  ShieldAlert,
  ArrowRight,
  Info
} from 'lucide-react';

interface PasswordHealthProps {
  onNavigate: (tab: string) => void;
}

export const PasswordHealth: React.FC<PasswordHealthProps> = ({ onNavigate }) => {
  const { analytics } = useVaultStore();

  return (
    <div className="space-y-8 font-mono">
      <div>
        <h1 className="text-2xl font-display font-bold text-white flex items-center gap-2">
          <Radio className="w-6 h-6 text-cyber-cyan" />
          <span>Password Health</span>
        </h1>
        <p className="text-xs text-cyber-muted mt-0.5">
          Local offline audit detecting weak, reused, and 180+ day unchanged passwords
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
              <span className="text-white font-bold">{analytics.loginCount}</span>
            </div>
            <div className="flex justify-between">
              <span>External Network Calls:</span>
              <span className="text-cyber-success font-bold">ZERO (100% Offline)</span>
            </div>
          </div>
        </div>

        <div className="lg:col-span-7 p-6 rounded-2xl bg-cyber-card border border-cyber-border space-y-4">
          <div className="flex items-center justify-between border-b border-cyber-border pb-3">
            <h2 className="text-sm font-display font-bold text-white flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-cyber-cyan" />
              <span>Findings ({analytics.issues.length})</span>
            </h2>
            <span className="text-xs text-cyber-muted">
              {analytics.weakPasswords} Weak • {analytics.reusedPasswords} Reused • {analytics.oldPasswords} Old
            </span>
          </div>

          {analytics.loginCount === 0 ? (
            <div className="py-20 text-center space-y-3">
              <CheckCircle2 className="w-12 h-12 text-cyber-cyan mx-auto opacity-80" />
              <p className="text-base font-display font-bold text-white">No Login Credentials Yet</p>
              <p className="text-xs text-cyber-muted max-w-sm mx-auto leading-relaxed">
                Add login credentials in your vault to compute live password strength, reuse, and age diagnostics.
              </p>
            </div>
          ) : analytics.issues.length === 0 ? (
            <div className="py-20 text-center space-y-3">
              <CheckCircle2 className="w-12 h-12 text-cyber-success mx-auto" />
              <p className="text-base font-display font-bold text-white">All Passwords Are Healthy</p>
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
                      <span className="font-bold text-white text-sm truncate">{issue.title}</span>
                    </div>

                    <button
                      type="button"
                      onClick={() => onNavigate('vault')}
                      className="px-2.5 py-1 rounded-lg bg-cyber-primary/20 hover:bg-cyber-primary text-cyber-cyan hover:text-white border border-cyber-primary/30 text-[11px] font-bold transition-colors flex items-center gap-1 shrink-0"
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
    </div>
  );
};
