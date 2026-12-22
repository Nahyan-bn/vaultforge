import React, { useState } from 'react';
import { useVaultStore } from '../store/vaultStore';
import { cryptoBridge } from '../crypto/bridge';
import { copySecretWithAutoClear } from '../utils/clipboardManager';
import type {
  DecryptedRecord,
  RecordType,
  LoginCredential,
  PaymentCard,
  SecureNote,
  ApiKeyRecord,
  CustomField,
  VaultCategory
} from '../types/vault';
import {
  Search,
  Plus,
  LayoutList,
  LayoutGrid,
  Star,
  Trash2,
  Copy,
  Check,
  Eye,
  EyeOff,
  ExternalLink,
  Edit,
  KeyRound,
  FileText,
  CreditCard,
  Terminal,
  ShieldCheck,
  RefreshCw,
  Clock,
  ArrowRight,
  FolderPlus,
  Tag,
  Upload,
  RotateCcw,
  X,
  ShieldAlert
} from 'lucide-react';

interface VaultProps {
  onNavigate: (tab: string) => void;
}

const CATEGORY_COLORS = ['#D4AF37', '#F2D272', '#B8922B', '#A1A9B8', '#22C55E', '#FB923C', '#FF637E'];

function makeCustomFieldId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `cf_${crypto.randomUUID().slice(0, 8)}`;
  }
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return `cf_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

export const Vault: React.FC<VaultProps> = ({ onNavigate }) => {
  const {
    activeVault,
    records,
    categories,
    analytics,
    preferences,
    addRecord,
    updateRecord,
    deleteRecord,
    restoreRecord,
    addCategory,
    updateCategory,
    deleteCategory
  } = useVaultStore();

  const [viewMode, setViewMode] = useState<'master-detail' | 'grid'>('master-detail');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('ALL');
  const [selectedType, setSelectedType] = useState<string>('ALL');
  const [selectedRecordId, setSelectedRecordId] = useState<string | null>(null);
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [showTrash, setShowTrash] = useState(false);

  // Create / Edit Item Form State
  const [isEditing, setIsEditing] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [formType, setFormType] = useState<RecordType>('login');
  const [formTitle, setFormTitle] = useState('');
  const [formCategoryId, setFormCategoryId] = useState<string>('');
  const [formUsername, setFormUsername] = useState('');
  const [formPassword, setFormPassword] = useState('');
  const [formWebsite, setFormWebsite] = useState('');
  const [formNotes, setFormNotes] = useState('');
  const [formCardholder, setFormCardholder] = useState('');
  const [formCardNumber, setFormCardNumber] = useState('');
  const [formCardExpiryM, setFormCardExpiryM] = useState('');
  const [formCardExpiryY, setFormCardExpiryY] = useState('');
  const [formCvv, setFormCvv] = useState('');
  const [formContent, setFormContent] = useState('');
  const [formApiKey, setFormApiKey] = useState('');
  const [formApiService, setFormApiService] = useState('');
  const [formCustomFields, setFormCustomFields] = useState<CustomField[]>([]);
  const [formError, setFormError] = useState<string | null>(null);

  // Category Manager Modal State
  const [showCategoryManager, setShowCategoryManager] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const [newCatColor, setNewCatColor] = useState(CATEGORY_COLORS[0]);
  const [editingCategory, setEditingCategory] = useState<VaultCategory | null>(null);

  // Reveal & Clipboard State
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>({});
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [clipboardTimer, setClipboardTimer] = useState<number | null>(null);

  const categoryMap = new Map(categories.map((c) => [c.id, c]));

  const resolveCategoryLabel = (r: DecryptedRecord): string => {
    if (r.categoryId && categoryMap.has(r.categoryId)) {
      return categoryMap.get(r.categoryId)!.name;
    }
    if (!r.categoryId && r.category) {
      return r.category;
    }
    return 'Uncategorized';
  };

  const activeRecords = records.filter((r) => !r.isDeleted);

  const filteredRecords = records.filter((r) => {
    if (showTrash ? !r.isDeleted : r.isDeleted) return false;
    const isFav = Boolean(r.isFavorite ?? r.favorite);
    if (onlyFavorites && !isFav) return false;
    if (selectedType !== 'ALL' && r.type !== selectedType) return false;

    if (selectedCategoryId === 'UNCATEGORIZED') {
      const hasValidCat = Boolean(r.categoryId && categoryMap.has(r.categoryId));
      if (hasValidCat || (!r.categoryId && r.category)) return false;
    } else if (selectedCategoryId !== 'ALL') {
      if (r.categoryId !== selectedCategoryId) return false;
    }

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const titleMatch = r.title.toLowerCase().includes(q);
      const catMatch = resolveCategoryLabel(r).toLowerCase().includes(q);
      const userMatch = r.type === 'login' && ((r as LoginCredential).username || '').toLowerCase().includes(q);
      const customMatch = (r.customFields || []).some((cf) => cf.label.toLowerCase().includes(q));
      return titleMatch || catMatch || userMatch || customMatch;
    }
    return true;
  });

  const selectedRecord =
    filteredRecords.find((r) => r.id === selectedRecordId) || filteredRecords[0] || null;

  const handleCopy = async (text: string, label: string, isSecret = true) => {
    if (isSecret) {
      await copySecretWithAutoClear(text, preferences.clipboardClearSeconds, setClipboardTimer);
    } else if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    }
    setCopiedField(label);
    setTimeout(() => setCopiedField(null), 2000);
  };

  const resetForm = () => {
    setFormTitle('');
    setFormCategoryId('');
    setFormUsername('');
    setFormPassword('');
    setFormWebsite('');
    setFormNotes('');
    setFormCardholder('');
    setFormCardNumber('');
    setFormCardExpiryM('');
    setFormCardExpiryY('');
    setFormCvv('');
    setFormContent('');
    setFormApiKey('');
    setFormApiService('');
    setFormCustomFields([]);
    setFormError(null);
    setIsEditing(false);
    setIsCreating(false);
  };

  const handleAddCustomField = () => {
    setFormCustomFields((prev) => [
      ...prev,
      { id: makeCustomFieldId(), label: '', value: '', isSensitive: false }
    ]);
  };

  const handleUpdateCustomField = (id: string, patch: Partial<CustomField>) => {
    setFormCustomFields((prev) => prev.map((f) => (f.id === id ? { ...f, ...patch } : f)));
  };

  const handleRemoveCustomField = (id: string) => {
    setFormCustomFields((prev) => prev.filter((f) => f.id !== id));
  };

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formTitle.trim()) return;
    setFormError(null);

    const cleanedCustomFields = formCustomFields
      .filter((f) => f.label.trim() || f.value.trim())
      .map((f) => ({ ...f, label: f.label.trim() || 'Field' }));

    const selectedCat = formCategoryId ? categoryMap.get(formCategoryId) : undefined;

    try {
      if (isEditing && selectedRecord) {
        const updated: DecryptedRecord = {
          ...selectedRecord,
          title: formTitle.trim(),
          categoryId: formCategoryId || undefined,
          category: selectedCat ? selectedCat.name : '',
          notes: formNotes,
          customFields: cleanedCustomFields,
          ...(formType === 'login' && {
            username: formUsername,
            password: formPassword,
            website: formWebsite
          }),
          ...(formType === 'card' && {
            cardholderName: formCardholder,
            cardNumber: formCardNumber,
            expiryMonth: formCardExpiryM,
            expiryYear: formCardExpiryY,
            cvv: formCvv
          }),
          ...(formType === 'note' && {
            content: formContent
          }),
          ...(formType === 'api_key' && {
            service: formApiService,
            apiKey: formApiKey
          })
        } as DecryptedRecord;
        await updateRecord(updated);
      } else {
        await addRecord({
          type: formType,
          title: formTitle.trim(),
          categoryId: formCategoryId || undefined,
          category: selectedCat ? selectedCat.name : '',
          notes: formNotes,
          tags: [],
          isFavorite: false,
          isDeleted: false,
          customFields: cleanedCustomFields,
          ...(formType === 'login' && {
            username: formUsername,
            password: formPassword,
            website: formWebsite
          }),
          ...(formType === 'card' && {
            cardholderName: formCardholder,
            cardNumber: formCardNumber,
            expiryMonth: formCardExpiryM,
            expiryYear: formCardExpiryY,
            cvv: formCvv
          }),
          ...(formType === 'note' && {
            content: formContent
          }),
          ...(formType === 'api_key' && {
            service: formApiService,
            apiKey: formApiKey
          })
        } as any);
      }

      resetForm();
    } catch (err: any) {
      setFormError(err?.message || 'Failed to save item');
    }
  };

  const handleEditClick = (record: DecryptedRecord) => {
    setFormType(record.type);
    setFormTitle(record.title);
    setFormCategoryId(record.categoryId && categoryMap.has(record.categoryId) ? record.categoryId : '');
    setFormNotes(record.notes || '');
    setFormCustomFields(record.customFields ? [...record.customFields] : []);
    setFormError(null);

    if (record.type === 'login') {
      const l = record as LoginCredential;
      setFormUsername(l.username || '');
      setFormPassword(l.password || '');
      setFormWebsite(l.website || '');
    } else if (record.type === 'card') {
      const c = record as PaymentCard;
      setFormCardholder(c.cardholderName || '');
      setFormCardNumber(c.cardNumber || '');
      setFormCardExpiryM(c.expiryMonth || '');
      setFormCardExpiryY(c.expiryYear || '');
      setFormCvv(c.cvv || '');
    } else if (record.type === 'note') {
      const n = record as SecureNote;
      setFormContent(n.content || '');
    } else if (record.type === 'api_key') {
      const a = record as ApiKeyRecord;
      setFormApiService(a.service || '');
      setFormApiKey(a.apiKey || '');
    }

    setIsEditing(true);
    setIsCreating(false);
  };

  const handleCreateOrUpdateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCatName.trim()) return;
    if (editingCategory) {
      await updateCategory(editingCategory.id, { name: newCatName.trim(), color: newCatColor });
      setEditingCategory(null);
    } else {
      await addCategory(newCatName.trim(), newCatColor);
    }
    setNewCatName('');
    setNewCatColor(CATEGORY_COLORS[0]);
  };

  const getTypeIcon = (type: RecordType) => {
    switch (type) {
      case 'login':
        return KeyRound;
      case 'card':
        return CreditCard;
      case 'note':
        return FileText;
      case 'api_key':
        return Terminal;
    }
  };

  const memMb = activeVault?.kdfParams?.memlimit
    ? Math.round(activeVault.kdfParams.memlimit / (1024 * 1024))
    : 64;
  const ops = activeVault?.kdfParams?.opslimit ?? 3;

  return (
    <div className="space-y-6">
      {/* Live Vault Overview Strip */}
      <div className="p-5 rounded-2xl bg-cyber-card border border-cyber-border shadow-cyber-sm flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span
              className="w-3 h-3 rounded-full"
              style={{ backgroundColor: activeVault?.color || '#D4AF37' }}
            />
            <h1 className="text-xl sm:text-2xl font-display font-bold text-cyber-text">
              {activeVault?.name || 'Vault'}
            </h1>
            <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-cyber-primary/20 text-cyber-accentLight border border-cyber-primary/30">
              {activeRecords.length} items
            </span>
          </div>
          <p className="text-[11px] text-cyber-muted font-mono">
            Argon2id ({memMb}MB, {ops} passes) • XChaCha20-Poly1305 • Worker-Isolated DEK
          </p>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 font-mono text-xs">
          <div className="px-3 py-2 rounded-xl bg-cyber-bg border border-cyber-border">
            <span className="text-[10px] text-cyber-muted block">Health Score</span>
            <span className="text-sm font-bold text-cyber-accentLight">{analytics.securityScore}/100</span>
          </div>
          <div className="px-3 py-2 rounded-xl bg-cyber-bg border border-cyber-border">
            <span className="text-[10px] text-cyber-muted block">Logins</span>
            <span className="text-sm font-bold text-cyber-text">{analytics.loginCount}</span>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('health')}
            className="px-3 py-2 rounded-xl bg-cyber-bg border border-cyber-borderInput hover:border-cyber-warning/70 text-left transition-colors"
          >
            <span className="text-[10px] text-cyber-muted block">Issues</span>
            <span className={`text-sm font-bold ${analytics.issues.length > 0 ? 'text-cyber-warning' : 'text-cyber-success'}`}>
              {analytics.issues.length} flagged
            </span>
          </button>
          <div className="px-3 py-2 rounded-xl bg-cyber-bg border border-cyber-border">
            <span className="text-[10px] text-cyber-muted block">Categories</span>
            <span className="text-sm font-bold text-cyber-text">{categories.length}</span>
          </div>
        </div>
      </div>

      {/* Action Toolbar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-center gap-2 flex-wrap">
          {clipboardTimer !== null && (
            <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-cyber-warning/15 border border-cyber-warning/40 text-cyber-warning text-xs font-mono">
              <Clock className="w-3.5 h-3.5" />
              <span>Clearing clipboard in {clipboardTimer}s</span>
            </div>
          )}

          <div className="flex items-center rounded-lg bg-cyber-card border border-cyber-borderInput p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('master-detail')}
              className={`p-1.5 rounded ${viewMode === 'master-detail' ? 'bg-cyber-primary text-cyber-bg' : 'text-cyber-muted hover:text-cyber-text'}`}
              title="Master-Detail View"
            >
              <LayoutList className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              className={`p-1.5 rounded ${viewMode === 'grid' ? 'bg-cyber-primary text-cyber-bg' : 'text-cyber-muted hover:text-cyber-text'}`}
              title="Grid View"
            >
              <LayoutGrid className="w-4 h-4" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => setOnlyFavorites(!onlyFavorites)}
            className={`px-3 py-1.5 rounded-lg border text-xs font-mono flex items-center gap-1.5 transition-colors ${
              onlyFavorites
                ? 'bg-cyber-warning/20 border-cyber-warning text-cyber-warning font-bold'
                : 'bg-cyber-card border-cyber-borderInput text-cyber-muted hover:text-cyber-text'
            }`}
          >
            <Star className={`w-3.5 h-3.5 ${onlyFavorites ? 'fill-cyber-warning text-cyber-warning' : ''}`} />
            <span>Favorites</span>
          </button>

          <button
            type="button"
            onClick={() => setShowTrash(!showTrash)}
            className={`px-3 py-1.5 rounded-lg border text-xs font-mono flex items-center gap-1.5 transition-colors ${
              showTrash
                ? 'bg-cyber-danger/20 border-cyber-danger text-cyber-danger'
                : 'bg-cyber-card border-cyber-borderInput text-cyber-muted hover:text-cyber-text'
            }`}
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Trash</span>
          </button>

          <button
            type="button"
            onClick={() => setShowCategoryManager(true)}
            className="px-3 py-1.5 rounded-lg border bg-cyber-card border-cyber-borderInput text-cyber-muted hover:text-cyber-accentLight text-xs font-mono flex items-center gap-1.5 transition-colors"
          >
            <Tag className="w-3.5 h-3.5" />
            <span>Categories</span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => {
            resetForm();
            setIsCreating(true);
          }}
          className="px-4 py-2 rounded-xl bg-cyber-primary hover:bg-cyber-primaryHover active:bg-cyber-accentDeep text-cyber-bg text-xs font-mono font-bold transition-all flex items-center gap-1.5 shadow-cyber-sm self-start md:self-auto"
        >
          <Plus className="w-4 h-4" />
          <span>Add Item</span>
        </button>
      </div>

      {/* Search & Filter Bar */}
      <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 font-mono text-xs">
        <div className="sm:col-span-6 relative">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-cyber-muted" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by title, username, category, custom field..."
            className="w-full pl-9 pr-4 py-2.5 rounded-xl bg-cyber-card border border-cyber-borderInput focus:border-cyber-accent focus:outline-none text-cyber-text placeholder:text-cyber-faint text-xs"
          />
        </div>

        <div className="sm:col-span-3">
          <select
            value={selectedType}
            onChange={(e) => setSelectedType(e.target.value)}
            className="w-full px-3 py-2.5 rounded-xl bg-cyber-card border border-cyber-borderInput focus:border-cyber-accent focus:outline-none text-cyber-text text-xs"
          >
            <option value="ALL">All Types</option>
            <option value="login">Logins</option>
            <option value="card">Payment Cards</option>
            <option value="note">Secure Notes</option>
            <option value="api_key">API Keys</option>
          </select>
        </div>

        <div className="sm:col-span-3">
          <select
            value={selectedCategoryId}
            onChange={(e) => setSelectedCategoryId(e.target.value)}
            className="w-full px-3 py-2.5 rounded-xl bg-cyber-card border border-cyber-borderInput focus:border-cyber-accent focus:outline-none text-cyber-text text-xs"
          >
            <option value="ALL">All Categories</option>
            <option value="UNCATEGORIZED">Uncategorized</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Create / Edit Modal Panel */}
      {isCreating || isEditing ? (
        <div className="p-6 rounded-2xl bg-cyber-card border border-cyber-cyan/30 shadow-cyber">
          <div className="flex items-center justify-between pb-4 border-b border-cyber-border mb-6">
            <h2 className="text-xl font-display font-bold text-cyber-text flex items-center gap-2">
              <Plus className="w-5 h-5 text-cyber-accent" />
              <span>{isEditing ? 'Edit Item' : 'Create Encrypted Item'}</span>
            </h2>
            <button
              type="button"
              onClick={resetForm}
              className="text-xs font-mono text-cyber-muted hover:text-cyber-text"
            >
              Cancel
            </button>
          </div>

          {formError && (
            <div className="mb-4 p-3 rounded-xl bg-cyber-danger/10 border border-cyber-danger/40 text-cyber-danger text-xs font-mono flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          <form onSubmit={handleSaveForm} className="space-y-4">
            {!isEditing && (
              <div>
                <label className="block text-xs font-mono text-cyber-muted uppercase tracking-wider mb-2">
                  Item Type
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-xs">
                  {[
                    { id: 'login', label: 'Login', icon: KeyRound },
                    { id: 'card', label: 'Payment Card', icon: CreditCard },
                    { id: 'note', label: 'Secure Note', icon: FileText },
                    { id: 'api_key', label: 'API Key', icon: Terminal }
                  ].map((t) => {
                    const Icon = t.icon;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setFormType(t.id as RecordType)}
                        className={`p-3 rounded-xl border flex items-center gap-2 transition-colors ${
                          formType === t.id
                            ? 'bg-cyber-primary/20 border-cyber-primary text-cyber-accentLight font-bold'
                            : 'bg-cyber-bg border-cyber-borderInput text-cyber-muted hover:text-cyber-text'
                        }`}
                      >
                        <Icon className="w-4 h-4 shrink-0" />
                        <span>{t.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-mono text-cyber-muted uppercase tracking-wider mb-2">
                  Title
                </label>
                <input
                  type="text"
                  value={formTitle}
                  onChange={(e) => setFormTitle(e.target.value)}
                  placeholder="Item title"
                  required
                  className="w-full px-4 py-2.5 rounded-xl bg-cyber-bg border border-cyber-borderInput focus:border-cyber-accent focus:outline-none text-cyber-text text-xs font-mono"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="text-xs font-mono text-cyber-muted uppercase tracking-wider">
                    Category
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowCategoryManager(true)}
                    className="text-[11px] font-mono text-cyber-accentLight hover:underline"
                  >
                    Manage Categories
                  </button>
                </div>
                <select
                  value={formCategoryId}
                  onChange={(e) => setFormCategoryId(e.target.value)}
                  className="w-full px-4 py-2.5 rounded-xl bg-cyber-bg border border-cyber-borderInput focus:border-cyber-accent focus:outline-none text-cyber-text text-xs font-mono"
                >
                  <option value="">Uncategorized</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {formType === 'login' && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-mono text-cyber-muted uppercase tracking-wider mb-2">
                      Username / Email
                    </label>
                    <input
                      type="text"
                      value={formUsername}
                      onChange={(e) => setFormUsername(e.target.value)}
                      placeholder="Username or email"
                      className="w-full px-4 py-2.5 rounded-xl bg-cyber-bg border border-cyber-borderInput focus:border-cyber-accent focus:outline-none text-cyber-text placeholder:text-cyber-faint text-xs font-mono"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <label className="text-xs font-mono text-cyber-muted uppercase tracking-wider">
                        Password
                      </label>
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await cryptoBridge.generatePassword(24);
                          setFormPassword(res.password);
                        }}
                        className="text-[11px] font-mono text-cyber-accentLight hover:underline flex items-center gap-1"
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>Generate</span>
                      </button>
                    </div>
                    <input
                      type="text"
                      value={formPassword}
                      onChange={(e) => setFormPassword(e.target.value)}
                      placeholder="Credential password"
                      className="w-full px-4 py-2.5 rounded-xl bg-cyber-bg border border-cyber-borderInput focus:border-cyber-accent focus:outline-none text-cyber-text placeholder:text-cyber-faint text-xs font-mono"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-mono text-cyber-muted uppercase tracking-wider mb-2">
                    Website URL
                  </label>
                  <input
                    type="url"
                    value={formWebsite}
                    onChange={(e) => setFormWebsite(e.target.value)}
                    placeholder="https://..."
                    className="w-full px-4 py-2.5 rounded-xl bg-cyber-bg border border-cyber-borderInput focus:border-cyber-accent focus:outline-none text-cyber-text placeholder:text-cyber-faint text-xs font-mono"
                  />
                </div>
              </div>
            )}

            {formType === 'card' && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-mono text-cyber-muted uppercase tracking-wider mb-2">
                      Cardholder Name
                    </label>
                    <input
                      type="text"
                      value={formCardholder}
                      onChange={(e) => setFormCardholder(e.target.value)}
                      className="w-full px-4 py-2.5 rounded-xl bg-cyber-bg border border-cyber-borderInput text-cyber-text text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-mono text-cyber-muted uppercase tracking-wider mb-2">
                      Card Number
                    </label>
                    <input
                      type="text"
                      value={formCardNumber}
                      onChange={(e) => setFormCardNumber(e.target.value)}
                      className="w-full px-4 py-2.5 rounded-xl bg-cyber-bg border border-cyber-borderInput text-cyber-text text-xs font-mono"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-4">
                  <input
                    type="text"
                    value={formCardExpiryM}
                    onChange={(e) => setFormCardExpiryM(e.target.value)}
                    placeholder="MM"
                    className="px-4 py-2.5 rounded-xl bg-cyber-bg border border-cyber-borderInput text-cyber-text placeholder:text-cyber-faint text-xs font-mono"
                  />
                  <input
                    type="text"
                    value={formCardExpiryY}
                    onChange={(e) => setFormCardExpiryY(e.target.value)}
                    placeholder="YYYY"
                    className="px-4 py-2.5 rounded-xl bg-cyber-bg border border-cyber-borderInput text-cyber-text placeholder:text-cyber-faint text-xs font-mono"
                  />
                  <input
                    type="password"
                    value={formCvv}
                    onChange={(e) => setFormCvv(e.target.value)}
                    placeholder="CVV"
                    maxLength={4}
                    className="px-4 py-2.5 rounded-xl bg-cyber-bg border border-cyber-borderInput text-cyber-text placeholder:text-cyber-faint text-xs font-mono"
                  />
                </div>
              </div>
            )}

            {formType === 'note' && (
              <div>
                <label className="block text-xs font-mono text-cyber-muted uppercase tracking-wider mb-2">
                  Encrypted Note Content
                </label>
                <textarea
                  value={formContent}
                  onChange={(e) => setFormContent(e.target.value)}
                  rows={5}
                  className="w-full px-4 py-2.5 rounded-xl bg-cyber-bg border border-cyber-borderInput text-cyber-text text-xs font-mono"
                />
              </div>
            )}

            {formType === 'api_key' && (
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-mono text-cyber-muted uppercase tracking-wider mb-2">
                    Service / Provider
                  </label>
                  <input
                    type="text"
                    value={formApiService}
                    onChange={(e) => setFormApiService(e.target.value)}
                    className="w-full px-4 py-2.5 rounded-xl bg-cyber-bg border border-cyber-borderInput text-cyber-text text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-mono text-cyber-muted uppercase tracking-wider mb-2">
                    API Secret Token
                  </label>
                  <input
                    type="text"
                    value={formApiKey}
                    onChange={(e) => setFormApiKey(e.target.value)}
                    className="w-full px-4 py-2.5 rounded-xl bg-cyber-bg border border-cyber-borderInput text-cyber-text text-xs font-mono"
                  />
                </div>
              </div>
            )}

            {/* Custom Fields Section */}
            <div className="space-y-2.5 pt-2 border-t border-cyber-border/50">
              <div className="flex items-center justify-between">
                <span className="text-xs font-mono text-cyber-muted uppercase tracking-wider">
                  Custom Key-Value Fields
                </span>
                <button
                  type="button"
                  onClick={handleAddCustomField}
                  className="text-xs font-mono text-cyber-accentLight hover:underline flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Field</span>
                </button>
              </div>

              {formCustomFields.map((cf) => (
                <div key={cf.id} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center font-mono text-xs">
                  <input
                    type="text"
                    value={cf.label}
                    onChange={(e) => handleUpdateCustomField(cf.id, { label: e.target.value })}
                    placeholder="Field label"
                    className="sm:col-span-4 px-3 py-2 rounded-lg bg-cyber-bg border border-cyber-borderInput text-cyber-text placeholder:text-cyber-faint"
                  />
                  <input
                    type={cf.isSensitive ? 'password' : 'text'}
                    value={cf.value}
                    onChange={(e) => handleUpdateCustomField(cf.id, { value: e.target.value })}
                    placeholder="Value"
                    className="sm:col-span-5 px-3 py-2 rounded-lg bg-cyber-bg border border-cyber-borderInput text-cyber-text placeholder:text-cyber-faint"
                  />
                  <label className="sm:col-span-2 flex items-center gap-1.5 text-[11px] text-cyber-muted cursor-pointer">
                    <input
                      type="checkbox"
                      checked={cf.isSensitive}
                      onChange={(e) => handleUpdateCustomField(cf.id, { isSensitive: e.target.checked })}
                      className="w-3.5 h-3.5 rounded bg-cyber-bg border-cyber-borderInput"
                    />
                    <span>Secret</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => handleRemoveCustomField(cf.id)}
                    className="sm:col-span-1 p-1.5 rounded-lg text-cyber-muted hover:text-cyber-danger flex justify-center"
                    title="Remove field"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>

            <div>
              <label className="block text-xs font-mono text-cyber-muted uppercase tracking-wider mb-2">
                Notes
              </label>
              <textarea
                value={formNotes}
                onChange={(e) => setFormNotes(e.target.value)}
                rows={2}
                className="w-full px-4 py-2.5 rounded-xl bg-cyber-bg border border-cyber-borderInput text-cyber-text text-xs font-mono"
              />
            </div>

            <div className="pt-4 flex justify-end gap-3">
              <button
                type="button"
                onClick={resetForm}
                className="px-4 py-2 rounded-xl border border-cyber-borderInput text-cyber-muted hover:text-cyber-text font-mono text-xs"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-6 py-2.5 rounded-xl bg-cyber-primary hover:bg-cyber-primaryHover active:bg-cyber-accentDeep text-cyber-bg font-mono text-xs font-bold transition-all shadow-cyber-sm"
              >
                {isEditing ? 'Save Changes' : 'Seal & Encrypt Item'}
              </button>
            </div>
          </form>
        </div>
      ) : activeRecords.length === 0 && !showTrash ? (
        /* Genuine Empty State */
        <div className="p-12 rounded-2xl bg-cyber-card border border-cyber-border text-center space-y-4 font-mono">
          <ShieldCheck className="w-12 h-12 text-cyber-accent mx-auto opacity-85" />
          <div className="space-y-1">
            <h2 className="text-lg font-display font-bold text-cyber-text">Your Vault Is Empty</h2>
            <p className="text-xs text-cyber-muted max-w-md mx-auto">
              Add your first encrypted credential, secure note, payment card, or API key, or import an existing `.vfvault` backup.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => {
                resetForm();
                setIsCreating(true);
              }}
              className="px-5 py-2.5 rounded-xl bg-cyber-primary hover:bg-cyber-primaryHover active:bg-cyber-accentDeep text-cyber-bg text-xs font-bold flex items-center gap-2"
            >
              <Plus className="w-4 h-4" />
              <span>Add your first item</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('backup')}
              className="px-5 py-2.5 rounded-xl bg-cyber-bg hover:bg-cyber-elevated border border-cyber-borderInput text-cyber-accentLight text-xs font-bold flex items-center gap-2"
            >
              <Upload className="w-4 h-4" />
              <span>Import backup</span>
            </button>
          </div>
        </div>
      ) : viewMode === 'master-detail' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 min-h-[460px]">
          {/* Left Item List */}
          <div className="lg:col-span-5 p-3 rounded-2xl bg-cyber-card border border-cyber-border flex flex-col">
            <div className="flex-1 overflow-y-auto space-y-1.5 pr-1 max-h-[600px]">
              {filteredRecords.length === 0 ? (
                <div className="text-center py-16 text-cyber-muted font-mono text-xs">
                  No items match your current filter.
                </div>
              ) : (
                filteredRecords.map((r) => {
                  const Icon = getTypeIcon(r.type);
                  const isSelected = selectedRecord?.id === r.id;
                  const isFav = Boolean(r.isFavorite ?? r.favorite);

                  return (
                    <div
                      key={r.id}
                      onClick={() => setSelectedRecordId(r.id)}
                      className={`p-3 rounded-xl border cursor-pointer transition-all flex items-center justify-between gap-3 ${
                        isSelected
                          ? 'bg-cyber-elevated border-cyber-cyan/50 shadow-cyber-sm'
                          : 'bg-cyber-bg/60 border-cyber-border/60 hover:bg-cyber-elevated/40'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className={`p-2 rounded-lg ${isSelected ? 'bg-cyber-cyan/20 text-cyber-cyan' : 'bg-cyber-card text-cyber-muted'}`}>
                          <Icon className="w-4 h-4 shrink-0" />
                        </div>
                        <div className="min-w-0">
                          <div className="font-display font-bold text-sm text-cyber-text truncate">
                            {r.title}
                          </div>
                          <div className="font-mono text-[11px] text-cyber-muted truncate">
                            {r.type === 'login' ? (r as LoginCredential).username || resolveCategoryLabel(r) : resolveCategoryLabel(r)}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {isFav && <Star className="w-3.5 h-3.5 text-cyber-warning fill-cyber-warning" />}
                        <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-cyber-card border border-cyber-border text-cyber-muted uppercase">
                          {r.type}
                        </span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Right Detail Panel */}
          <div className="lg:col-span-7 p-6 rounded-2xl bg-cyber-card border border-cyber-border flex flex-col justify-between">
            {selectedRecord ? (
              <div className="space-y-6">
                <div className="flex items-start justify-between pb-4 border-b border-cyber-border">
                  <div className="flex items-center gap-3">
                    <div className="p-3 rounded-xl bg-cyber-primary/20 text-cyber-cyan border border-cyber-primary/30">
                      {React.createElement(getTypeIcon(selectedRecord.type), { className: 'w-6 h-6' })}
                    </div>
                    <div>
                      <h2 className="text-xl font-display font-bold text-cyber-text">
                        {selectedRecord.title}
                      </h2>
                      <div className="flex items-center gap-2 mt-0.5 text-xs font-mono text-cyber-muted">
                        <span>{resolveCategoryLabel(selectedRecord)}</span>
                        <span>•</span>
                        <span>Updated {new Date(selectedRecord.updatedAt).toLocaleDateString()}</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {showTrash && (
                      <button
                        type="button"
                        onClick={() => void restoreRecord(selectedRecord.id)}
                        className="p-2 rounded-lg border border-cyber-border hover:bg-cyber-elevated text-cyber-success"
                        title="Restore from Trash"
                      >
                        <RotateCcw className="w-4 h-4" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        const nextFav = !(selectedRecord.isFavorite ?? selectedRecord.favorite);
                        void updateRecord({ ...selectedRecord, isFavorite: nextFav, favorite: nextFav });
                      }}
                      className="p-2 rounded-lg border border-cyber-border hover:bg-cyber-elevated text-cyber-muted hover:text-cyber-warning transition-colors"
                      title="Toggle Favorite"
                    >
                      <Star
                        className={`w-4 h-4 ${
                          selectedRecord.isFavorite ?? selectedRecord.favorite
                            ? 'text-cyber-warning fill-cyber-warning'
                            : ''
                        }`}
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleEditClick(selectedRecord)}
                      className="p-2 rounded-lg border border-cyber-borderInput hover:bg-cyber-elevated text-cyber-muted hover:text-cyber-text transition-colors"
                      title="Edit Item"
                    >
                      <Edit className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void deleteRecord(selectedRecord.id, showTrash)}
                      className="p-2 rounded-lg border border-cyber-borderInput hover:bg-cyber-danger/20 text-cyber-muted hover:text-cyber-danger transition-colors"
                      title={showTrash ? 'Permanently Delete' : 'Move to Trash'}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div className="space-y-4 font-mono text-xs">
                  {selectedRecord.type === 'login' && (() => {
                    const l = selectedRecord as LoginCredential;
                    return (
                      <>
                        <div className="p-3.5 rounded-xl bg-cyber-bg border border-cyber-border flex items-center justify-between">
                          <div>
                            <span className="text-[10px] text-cyber-muted uppercase block">Username / Account</span>
                            <span className="text-cyber-text font-bold select-all">{l.username || '—'}</span>
                          </div>
                          {l.username && (
                            <button
                              type="button"
                              onClick={() => void handleCopy(l.username, 'username', false)}
                              className="p-1.5 rounded bg-cyber-card border border-cyber-borderInput text-cyber-muted hover:text-cyber-accentLight transition-colors"
                              title="Copy Username"
                            >
                              {copiedField === 'username' ? <Check className="w-3.5 h-3.5 text-cyber-success" /> : <Copy className="w-3.5 h-3.5" />}
                            </button>
                          )}
                        </div>

                        <div className="p-3.5 rounded-xl bg-cyber-bg border border-cyber-border flex items-center justify-between">
                          <div>
                            <span className="text-[10px] text-cyber-muted uppercase block">Password</span>
                            <span className="text-cyber-accentLight font-bold select-all tracking-wider">
                              {revealedIds[l.id] ? l.password : '••••••••••••••••'}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setRevealedIds({ ...revealedIds, [l.id]: !revealedIds[l.id] })}
                              className="p-1.5 rounded bg-cyber-card border border-cyber-borderInput text-cyber-muted hover:text-cyber-text transition-colors"
                            >
                              {revealedIds[l.id] ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleCopy(l.password, 'password', true)}
                              className="p-1.5 rounded bg-cyber-card border border-cyber-borderInput text-cyber-muted hover:text-cyber-accentLight transition-colors"
                              title="Copy Password (auto-clears)"
                            >
                              {copiedField === 'password' ? <Check className="w-3.5 h-3.5 text-cyber-success" /> : <Copy className="w-3.5 h-3.5" />}
                            </button>
                          </div>
                        </div>

                        {l.website && (
                          <div className="p-3.5 rounded-xl bg-cyber-bg border border-cyber-border flex items-center justify-between">
                            <div>
                              <span className="text-[10px] text-cyber-muted uppercase block">Website</span>
                              <span className="text-cyber-text truncate max-w-sm block">{l.website}</span>
                            </div>
                            <a
                              href={l.website}
                              target="_blank"
                              rel="noreferrer"
                              className="p-1.5 rounded bg-cyber-card border border-cyber-borderInput text-cyber-muted hover:text-cyber-accentLight transition-colors"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                          </div>
                        )}
                      </>
                    );
                  })()}

                  {selectedRecord.type === 'note' && (() => {
                    const n = selectedRecord as SecureNote;
                    return (
                      <div className="p-4 rounded-xl bg-cyber-bg border border-cyber-border">
                        <span className="text-[10px] text-cyber-muted uppercase block mb-2">Decrypted Note</span>
                        <pre className="whitespace-pre-wrap font-mono text-cyber-text text-xs leading-relaxed select-all">
                          {n.content}
                        </pre>
                      </div>
                    );
                  })()}

                  {selectedRecord.type === 'card' && (() => {
                    const c = selectedRecord as PaymentCard;
                    return (
                      <div className="p-4 rounded-xl bg-cyber-bg border border-cyber-border space-y-3">
                        <div className="flex justify-between">
                          <span className="text-cyber-muted">Cardholder:</span>
                          <span className="text-cyber-text font-bold">{c.cardholderName}</span>
                        </div>
                        <div className="flex justify-between items-center">
                          <span className="text-cyber-muted">Card Number:</span>
                          <div className="flex items-center gap-2">
                            <span className="text-cyber-accentLight font-bold tracking-widest">
                              {revealedIds[c.id] ? c.cardNumber : '•••• •••• •••• ' + c.cardNumber.slice(-4)}
                            </span>
                            <button
                              type="button"
                              onClick={() => void handleCopy(c.cardNumber, 'cardnum', true)}
                              className="p-1 rounded bg-cyber-card border border-cyber-borderInput text-cyber-muted hover:text-cyber-accentLight"
                            >
                              {copiedField === 'cardnum' ? <Check className="w-3 h-3 text-cyber-success" /> : <Copy className="w-3 h-3" />}
                            </button>
                          </div>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-cyber-muted">Expires:</span>
                          <span className="text-cyber-text">{c.expiryMonth}/{c.expiryYear}</span>
                        </div>
                        <div className="flex justify-between items-center">
                          <span className="text-cyber-muted">CVV:</span>
                          <div className="flex items-center gap-2">
                            <span className="text-cyber-warning font-bold">
                              {revealedIds[c.id] ? c.cvv : '•••'}
                            </span>
                            <button
                              type="button"
                              onClick={() => setRevealedIds({ ...revealedIds, [c.id]: !revealedIds[c.id] })}
                              className="p-1 rounded bg-cyber-card border border-cyber-borderInput text-cyber-muted hover:text-cyber-text"
                            >
                              {revealedIds[c.id] ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })()}

                  {selectedRecord.type === 'api_key' && (() => {
                    const a = selectedRecord as ApiKeyRecord;
                    return (
                      <div className="p-4 rounded-xl bg-cyber-bg border border-cyber-border space-y-3">
                        <div className="flex justify-between">
                          <span className="text-cyber-muted">Service:</span>
                          <span className="text-cyber-text font-bold">{a.service}</span>
                        </div>
                        <div className="flex items-center justify-between">
                          <div className="min-w-0 pr-2">
                            <span className="text-[10px] text-cyber-muted uppercase block">API Key</span>
                            <span className="text-cyber-accentLight font-bold select-all truncate block">
                              {revealedIds[a.id] ? a.apiKey : '••••••••••••••••••••••••••••'}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => setRevealedIds({ ...revealedIds, [a.id]: !revealedIds[a.id] })}
                              className="p-1.5 rounded bg-cyber-card border border-cyber-borderInput text-cyber-muted hover:text-cyber-text"
                            >
                              {revealedIds[a.id] ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleCopy(a.apiKey, 'apikey', true)}
                              className="p-1.5 rounded bg-cyber-card border border-cyber-borderInput text-cyber-muted hover:text-cyber-accentLight"
                            >
                              {copiedField === 'apikey' ? <Check className="w-3.5 h-3.5 text-cyber-success" /> : <Copy className="w-3.5 h-3.5" />}
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })()}

                  {selectedRecord.customFields && selectedRecord.customFields.length > 0 && (
                    <div className="space-y-2">
                      <span className="text-[10px] text-cyber-muted uppercase block">Custom Fields</span>
                      {selectedRecord.customFields.map((cf) => {
                        const fieldKey = `${selectedRecord.id}_${cf.id}`;
                        const shown = !cf.isSensitive || revealedIds[fieldKey];
                        return (
                          <div
                            key={cf.id}
                            className="p-3 rounded-xl bg-cyber-bg border border-cyber-border flex items-center justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <span className="text-[10px] text-cyber-muted block">{cf.label}</span>
                              <span className="text-cyber-text font-bold break-all">
                                {shown ? cf.value : '••••••••••••'}
                              </span>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              {cf.isSensitive && (
                                <button
                                  type="button"
                                  onClick={() => setRevealedIds({ ...revealedIds, [fieldKey]: !revealedIds[fieldKey] })}
                                  className="p-1.5 rounded bg-cyber-card border border-cyber-borderInput text-cyber-muted hover:text-cyber-text"
                                >
                                  {shown ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => void handleCopy(cf.value, fieldKey, cf.isSensitive)}
                                className="p-1.5 rounded bg-cyber-card border border-cyber-borderInput text-cyber-muted hover:text-cyber-accentLight"
                              >
                                {copiedField === fieldKey ? <Check className="w-3 h-3 text-cyber-success" /> : <Copy className="w-3 h-3" />}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {selectedRecord.notes && (
                    <div className="p-3.5 rounded-xl bg-cyber-bg/60 border border-cyber-border">
                      <span className="text-[10px] text-cyber-muted uppercase block mb-1">Notes</span>
                      <p className="text-cyber-text/85 text-xs font-sans leading-relaxed">
                        {selectedRecord.notes}
                      </p>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="h-full flex flex-col items-center justify-center text-cyber-muted text-xs font-mono py-24">
                Select an item on the left to view details.
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredRecords.map((r) => {
            const Icon = getTypeIcon(r.type);
            return (
              <div
                key={r.id}
                className="p-4 rounded-xl bg-cyber-card border border-cyber-border hover:border-cyber-accent/40 transition-all flex flex-col justify-between space-y-4"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="p-2 rounded-lg bg-cyber-primary/10 text-cyber-accentLight border border-cyber-primary/20">
                      <Icon className="w-4 h-4" />
                    </div>
                    <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-cyber-bg border border-cyber-border text-cyber-muted">
                      {r.type}
                    </span>
                  </div>
                  <h3 className="font-display font-bold text-base text-cyber-text truncate">{r.title}</h3>
                  <p className="font-mono text-xs text-cyber-muted truncate">
                    {r.type === 'login' ? (r as LoginCredential).username || resolveCategoryLabel(r) : resolveCategoryLabel(r)}
                  </p>
                </div>

                <div className="pt-3 border-t border-cyber-border/40 flex items-center justify-between font-mono text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedRecordId(r.id);
                      setViewMode('master-detail');
                    }}
                    className="text-cyber-accentLight hover:underline flex items-center gap-1"
                  >
                    <span>Inspect</span>
                    <ArrowRight className="w-3 h-3" />
                  </button>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleEditClick(r)}
                      className="text-cyber-muted hover:text-cyber-text"
                    >
                      <Edit className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void deleteRecord(r.id, showTrash)}
                      className="text-cyber-muted hover:text-cyber-danger"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Encrypted Categories Manager Modal */}
      {showCategoryManager && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="fixed inset-0 bg-black/75 backdrop-blur-sm"
            onClick={() => setShowCategoryManager(false)}
          />
          <div className="relative z-50 w-full max-w-md rounded-2xl bg-cyber-bgSecondary border border-cyber-accent/40 p-6 space-y-5 font-mono text-xs shadow-2xl">
            <div className="flex items-center justify-between border-b border-cyber-border pb-3">
              <div className="flex items-center gap-2 text-cyber-text font-bold text-sm">
                <FolderPlus className="w-4 h-4 text-cyber-accent" />
                <span>Encrypted Vault Categories</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowCategoryManager(false);
                  setEditingCategory(null);
                  setNewCatName('');
                }}
                className="text-cyber-muted hover:text-cyber-text"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateOrUpdateCategory} className="space-y-3">
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newCatName}
                  onChange={(e) => setNewCatName(e.target.value)}
                  placeholder="Category name..."
                  required
                  className="flex-1 px-3 py-2 rounded-xl bg-cyber-bg border border-cyber-borderInput text-cyber-text placeholder:text-cyber-faint"
                />
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-cyber-primary hover:bg-cyber-primaryHover active:bg-cyber-accentDeep text-cyber-bg font-bold"
                >
                  {editingCategory ? 'Save' : 'Add'}
                </button>
              </div>
              <div className="flex items-center gap-2">
                {CATEGORY_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setNewCatColor(c)}
                    className={`w-6 h-6 rounded-full ${newCatColor === c ? 'ring-2 ring-cyber-text scale-110' : ''}`}
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>
            </form>

            <div className="space-y-2 max-h-64 overflow-y-auto">
              {categories.length === 0 ? (
                <p className="text-cyber-muted text-center py-6">No custom categories yet.</p>
              ) : (
                categories.map((cat) => (
                  <div
                    key={cat.id}
                    className="p-2.5 rounded-xl bg-cyber-bg border border-cyber-border flex items-center justify-between"
                  >
                    <div className="flex items-center gap-2.5">
                      <span className="w-3 h-3 rounded-full" style={{ backgroundColor: cat.color }} />
                      <span className="text-cyber-text font-bold">{cat.name}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingCategory(cat);
                          setNewCatName(cat.name);
                          setNewCatColor(cat.color);
                        }}
                        className="text-cyber-muted hover:text-cyber-text"
                      >
                        <Edit className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void deleteCategory(cat.id)}
                        className="text-cyber-muted hover:text-cyber-danger"
                        title="Delete category (items remain intact)"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
