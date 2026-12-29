import { useEffect, useId, useState } from 'react';
import { AlertCircle, Check, ExternalLink, Loader2, Trash2 } from 'lucide-react';
import { apiFetch } from '@/api';
import { isDemo } from '@/demo/mode';
import FormField from '@/components/FormField';
import { errorText } from './chat';

export interface AssistantConfig { provider: string; model: string }
interface Model { id: string; name: string }

export const PROVIDERS = [
  { id: 'anthropic', name: 'Anthropic (Claude)', keys: 'https://platform.claude.com/settings/keys' },
  { id: 'openai', name: 'OpenAI (GPT)', keys: 'https://platform.openai.com/api-keys' },
  { id: 'gemini', name: 'Google (Gemini)', keys: 'https://aistudio.google.com/apikey' },
  { id: 'openrouter', name: 'OpenRouter', keys: 'https://openrouter.ai/keys' },
];
const SELECT = 'w-full min-h-[44px] px-3 rounded-xl border border-line bg-surface text-ink outline-none focus:ring-2 focus:ring-accent';

/** The demo's assistant has no AI behind it: nobody should type a real key there. */
const NO_KEY = isDemo() ? 'demo' : '';

/** Provider, key, then model. The key is checked twice before it is saved: for the list, then with the model. */
export default function AssistantSetup({ config, fr, onSaved }: { config: AssistantConfig | null; fr: boolean; onSaved: (c: AssistantConfig | null) => void }) {
  const ids = useId();
  const [provider, setProvider] = useState(config?.provider ?? 'anthropic');
  const [key, setKey] = useState(NO_KEY);
  const [models, setModels] = useState<Model[] | null>(null);
  const [model, setModel] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [removing, setRemoving] = useState(false);
  const chosen = PROVIDERS.find((p) => p.id === provider)!;
  const saved = config?.provider === provider; // the saved key can be used again

  const send = async (path: string, method: string, body?: unknown) => {
    setBusy(true);
    setError('');
    try {
      const res = await apiFetch(path, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
      const data = await res.json().catch(() => ({}));
      if (res.ok) return data;
      setError(errorText(data.error, data.detail, fr));
    } catch { setError(errorText('failed', undefined, fr)); } finally { setBusy(false); }
    return null;
  };

  const loadModels = async () => {
    const data = await send('/assistant/models', 'POST', { provider, key: key || undefined });
    if (!data) return;
    const list: Model[] = data.models;
    setModels(list);
    const current = saved && list.some((m) => m.id === config!.model) ? config!.model : '';
    setModel(current || (provider === 'anthropic' ? list[0].id : ''));
  };
  const save = async () => {
    const data = await send('/assistant/config', 'PUT', { provider, model, key: key || undefined });
    if (data) onSaved(data.config);
  };
  const remove = async () => {
    const data = await send('/assistant/config', 'DELETE');
    if (data) onSaved(null);
  };

  // Another key or provider: the list no longer describes it.
  useEffect(() => { setModels(null); setModel(''); setError(''); }, [provider, key]);

  return (
    <div className="space-y-4">
      <form className="card p-4 space-y-4" onSubmit={(e) => { e.preventDefault(); if (models) save(); else loadModels(); }}>
        <div>
          <label htmlFor={`${ids}p`} className="block text-sm font-medium mb-1">{fr ? 'Fournisseur' : 'Provider'}</label>
          <select id={`${ids}p`} className={SELECT} value={provider} disabled={busy} onChange={(e) => { setProvider(e.target.value); setKey(NO_KEY); }}>
            {PROVIDERS.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
        <div>
          <FormField label={isDemo() ? (fr ? 'Clé API (inutile dans la démo)' : 'API key (not needed in the demo)') : (fr ? 'Clé API' : 'API key')} type="password" autoComplete="off" spellCheck={false} value={key} onValue={setKey} disabled={busy || isDemo()}
            placeholder={saved ? (fr ? 'Clé enregistrée' : 'Key saved') : ''} />
          <a href={chosen.keys} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 min-h-[44px] text-sm font-semibold text-accent">
            {fr ? 'Créer une clé' : 'Create a key'}<ExternalLink size={16} aria-hidden />
          </a>
        </div>
        {models && (
          <div>
            <label htmlFor={`${ids}m`} className="block text-sm font-medium mb-1">{fr ? 'Modèle' : 'Model'}</label>
            <select id={`${ids}m`} className={SELECT} value={model} disabled={busy} onChange={(e) => setModel(e.target.value)}>
              <option value="" disabled>{models.length ? (fr ? 'Choisir un modèle' : 'Choose a model') : (fr ? 'Aucun modèle pour cette clé' : 'No model for this key')}</option>
              {models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </div>
        )}
        <div aria-live="polite">
          {error && <p className="bg-danger-tint text-danger rounded-xl p-3 flex gap-2 text-sm"><AlertCircle size={18} className="flex-none" aria-hidden />{error}</p>}
        </div>
        <button type="submit" className="btn-primary w-full" disabled={busy || (models ? !model : !key.trim() && !saved)}>
          {busy ? <Loader2 size={18} className="animate-spin" aria-hidden /> : models && <Check size={18} aria-hidden />}
          {models ? (config ? (fr ? 'Enregistrer' : 'Save') : (fr ? 'Activer l’assistant' : 'Turn on the assistant')) : (fr ? 'Continuer' : 'Continue')}
        </button>
        <p className="text-[13px] text-muted">
          {fr
            ? `Vos questions et les données utiles pour y répondre, messages des voyageurs compris, sont envoyées à ${chosen.name}. Votre compte y est facturé.`
            : `Your questions and the data needed to answer them, guest messages included, are sent to ${chosen.name}. Your account there is billed.`}
        </p>
      </form>
      {config && (removing ? (
        <div className="card p-4 space-y-3">
          <p className="text-[15px]">{fr ? 'Supprimer la clé et arrêter l’assistant ?' : 'Remove the key and turn the assistant off?'}</p>
          <div className="flex gap-2">
            <button type="button" className="btn bg-danger-tint text-danger flex-1" onClick={remove} disabled={busy}><Trash2 size={18} aria-hidden />{fr ? 'Supprimer' : 'Remove'}</button>
            <button type="button" className="btn-secondary flex-1" onClick={() => setRemoving(false)} disabled={busy}>{fr ? 'Annuler' : 'Cancel'}</button>
          </div>
        </div>
      ) : (
        <button type="button" className="btn text-danger" onClick={() => setRemoving(true)}><Trash2 size={18} aria-hidden />{fr ? 'Supprimer la clé' : 'Remove the key'}</button>
      ))}
    </div>
  );
}
