import React, { useEffect, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import {
  AlertTriangle,
  Bot,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  User,
  X,
  Zap,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { apiRequest } from '../../lib/api';

export type ChatPersonaRole =
  | 'inventory_auditor'
  | 'procurement_advisor'
  | 'profit_analyst'
  | 'clinic_admin';

type ChatModelId = 'gemini-4-hydrogen' | 'gemini-3.1-flash-lite';

interface ChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  timestamp: string;
  model?: ChatModelId;
  rolePersona?: ChatPersonaRole;
}

interface OmniFlowChatDrawerProps {
  open: boolean;
  onClose: () => void;
  defaultRole?: ChatPersonaRole;
}

const PERSONA_OPTIONS: Array<{
  id: ChatPersonaRole;
  label: string;
  shortDesc: string;
  starters: string[];
}> = [
  {
    id: 'inventory_auditor',
    label: 'Inventory & Shrinkage Auditor',
    shortDesc: 'Audit shrinkage, damage write-offs, expiry waste, and cycle-count controls.',
    starters: [
      'Summarize our current shrinkage and damage losses and recommend 3 prevention controls.',
      'What audit reasons should managers document before writing off expired or damaged stock?',
      'Which low-stock items need immediate cycle-count verification?',
    ],
  },
  {
    id: 'procurement_advisor',
    label: 'Procurement & Supplier Advisor',
    shortDesc: 'Optimize vendor lead times, reorder priorities, and working-capital POs.',
    starters: [
      'Which low-stock products should we prioritize for purchase orders right now?',
      'How should we balance supplier lead times and payment terms to protect cash flow?',
    ],
  },
  {
    id: 'profit_analyst',
    label: 'Retail Profit & GST Analyst',
    shortDesc: 'Break down revenue, gross profit, operating expenses, and net profit.',
    starters: [
      'Analyze our current revenue vs gross profit vs net profit snapshot.',
      'How does inventory shrinkage directly impact gross margin and net profit?',
    ],
  },
  {
    id: 'clinic_admin',
    label: 'Clinic Operations Admin',
    shortDesc: 'Queue optimization, scheduling, and pharmacy admin (non-diagnostic).',
    starters: [
      'Suggest operational steps to reduce walk-in wait times during peak clinic hours.',
      'Draft a front-desk checklist for patient consent and record-sharing verification.',
    ],
  },
];

const MODEL_OPTIONS: Array<{ id: ChatModelId; label: string; hint: string }> = [
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', hint: 'General ops & audit analysis' },
  { id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash Lite', hint: 'Fast quick lookup' },
];

export const OmniFlowChatDrawer: React.FC<OmniFlowChatDrawerProps> = ({
  open,
  onClose,
  defaultRole,
}) => {
  const { activeTenantId, activeMembership } = useAuth();
  const { locale } = useTheme();

  const [rolePersona, setRolePersona] = useState<ChatPersonaRole>(
    defaultRole ?? (activeMembership?.industry === 'clinic' ? 'clinic_admin' : 'inventory_auditor')
  );
  const [model, setModel] = useState<ChatModelId>('gemini-4-hydrogen');
  const [input, setInput] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [threadsByTenant, setThreadsByTenant] = useState<Record<string, ChatMessage[]>>({});

  const threadEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (defaultRole) {
      setRolePersona(defaultRole);
    }
  }, [defaultRole]);

  const tenantKey = activeTenantId ?? 'default';
  const messages = threadsByTenant[tenantKey] ?? [];

  useEffect(() => {
    if (open) {
      threadEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages.length, open]);

  const activePersonaConfig =
    PERSONA_OPTIONS.find((p) => p.id === rolePersona) ?? PERSONA_OPTIONS[0];

  const chatMutation = useMutation({
    mutationFn: (payload: {
      message: string;
      history: Array<{ role: 'user' | 'model'; text: string }>;
      rolePersona: ChatPersonaRole;
      model: ChatModelId;
      locale: 'en' | 'ta';
    }) =>
      apiRequest<{
        reply: string;
        model: ChatModelId;
        rolePersona: ChatPersonaRole;
        timestamp: string;
      }>('/api/ai/chat', {
        method: 'POST',
        tenantId: activeTenantId,
        body: payload,
      }),
    onSuccess: (res) => {
      setErrorMsg(null);
      const aiMsg: ChatMessage = {
        id: `model-${Date.now()}`,
        role: 'model',
        text: res.reply,
        timestamp: res.timestamp,
        model: res.model,
        rolePersona: res.rolePersona,
      };
      setThreadsByTenant((prev) => ({
        ...prev,
        [tenantKey]: [...(prev[tenantKey] ?? []), aiMsg],
      }));
    },
    onError: (err: unknown) => {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to reach Gemini assistant.');
    },
  });

  const sendMessage = (textToSend: string) => {
    const trimmed = textToSend.trim();
    if (!trimmed || chatMutation.isPending || !activeTenantId) return;

    setErrorMsg(null);
    const historyForApi = messages.slice(-24).map((m) => ({
      role: m.role,
      text: m.text,
    }));

    const userMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      text: trimmed,
      timestamp: new Date().toISOString(),
    };

    setThreadsByTenant((prev) => ({
      ...prev,
      [tenantKey]: [...(prev[tenantKey] ?? []), userMsg],
    }));
    setInput('');

    chatMutation.mutate({
      message: trimmed,
      history: historyForApi,
      rolePersona,
      model,
      locale,
    });
  };

  const handleClearThread = () => {
    setThreadsByTenant((prev) => ({
      ...prev,
      [tenantKey]: [],
    }));
    setErrorMsg(null);
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-slate-950/45 backdrop-blur-[1px]"
        onClick={onClose}
      />

      {/* Drawer Panel */}
      <aside className="relative z-10 w-full max-w-[460px] h-full bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 flex flex-col">
        {/* Top Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Sparkles className="h-4 w-4 text-teal-700 dark:text-teal-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white truncate">
                OmniFlow AI Assistant
              </h2>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {activeMembership?.organizationName} · Multi-turn Gemini chat
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleClearThread}
              disabled={messages.length === 0 || chatMutation.isPending}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
              title="Start a new conversation"
            >
              <RotateCcw className="h-3 w-3" />
              <span>Reset</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              aria-label="Close AI assistant"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Role Persona & Model Controls */}
        <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-2.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Assistant Role
              </label>
              <select
                value={rolePersona}
                onChange={(e) => setRolePersona(e.target.value as ChatPersonaRole)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
              >
                {PERSONA_OPTIONS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Gemini Model
              </label>
              <select
                value={model}
                onChange={(e) => setModel(e.target.value as ChatModelId)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
              >
                {MODEL_OPTIONS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
            {model === 'gemini-3.1-flash-lite' ? (
              <Zap className="h-3 w-3 text-amber-600 dark:text-amber-400 shrink-0" />
            ) : (
              <ShieldCheck className="h-3 w-3 text-teal-600 dark:text-teal-400 shrink-0" />
            )}
            <span className="truncate">{activePersonaConfig.shortDesc}</span>
          </div>
        </div>

        {/* Scrollable Conversation Thread */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {messages.length === 0 ? (
            <div className="space-y-4 py-4">
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4 space-y-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
                  <Bot className="h-4 w-4 text-teal-700 dark:text-teal-400" />
                  <span>{activePersonaConfig.label}</span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  Grounded in live PostgreSQL metrics for{' '}
                  <span className="font-medium text-slate-900 dark:text-white">
                    {activeMembership?.organizationName}
                  </span>{' '}
                  — including low-stock alerts, shrinkage and damage adjustments, suppliers, and financial totals.
                </p>
              </div>

              <div className="space-y-2">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Suggested questions
                </div>
                {activePersonaConfig.starters.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => sendMessage(prompt)}
                    disabled={chatMutation.isPending}
                    className="w-full text-left rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-teal-600 dark:hover:border-teal-500 px-3.5 py-2.5 text-xs text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg) => {
              const isUser = msg.role === 'user';
              const timeStr = new Date(msg.timestamp).toLocaleTimeString('en-IN', {
                hour: '2-digit',
                minute: '2-digit',
              });
              return (
                <div
                  key={msg.id}
                  className={`flex gap-2.5 ${isUser ? 'justify-end' : 'justify-start'}`}
                >
                  {!isUser && (
                    <div className="h-7 w-7 rounded-lg border border-slate-200 dark:border-slate-700 bg-teal-50 dark:bg-teal-950/60 flex items-center justify-center shrink-0 mt-0.5">
                      <Bot className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400" />
                    </div>
                  )}

                  <div
                    className={`max-w-[85%] rounded-xl px-3.5 py-2.5 text-xs leading-relaxed ${
                      isUser
                        ? 'bg-teal-700 text-white'
                        : 'border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-100'
                    }`}
                  >
                    <div className="whitespace-pre-wrap break-words">{msg.text}</div>
                    <div
                      className={`mt-1.5 text-[10px] font-mono ${
                        isUser
                          ? 'text-teal-100/80 text-right'
                          : 'text-slate-400 dark:text-slate-500'
                      }`}
                    >
                      {timeStr}
                      {!isUser && msg.model ? ` · ${msg.model}` : ''}
                    </div>
                  </div>

                  {isUser && (
                    <div className="h-7 w-7 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0 mt-0.5">
                      <User className="h-3.5 w-3.5 text-slate-600 dark:text-slate-300" />
                    </div>
                  )}
                </div>
              );
            })
          )}

          {chatMutation.isPending && (
            <div className="flex items-start gap-2.5">
              <div className="h-7 w-7 rounded-lg border border-slate-200 dark:border-slate-700 bg-teal-50 dark:bg-teal-950/60 flex items-center justify-center shrink-0">
                <Bot className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400" />
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-xs text-slate-500 dark:text-slate-400">
                Analyzing live tenant data with {model}...
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="rounded-lg border border-rose-200 dark:border-rose-900/70 bg-rose-50 dark:bg-rose-950/50 px-3 py-2 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div ref={threadEndRef} />
        </div>

        {/* Safety Footer & Composer */}
        <div className="border-t border-slate-200 dark:border-slate-800 p-4 space-y-2.5 bg-white dark:bg-slate-900">
          {(rolePersona === 'clinic_admin' || activeMembership?.industry !== 'grocery') && (
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              Clinical safety guardrail: Administrative guidance only — never diagnoses or prescribes.
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendMessage(input);
            }}
            className="flex items-end gap-2"
          >
            <textarea
              rows={2}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  sendMessage(input);
                }
              }}
              placeholder="Ask about shrinkage, restocking, margins, or operations..."
              className="flex-1 resize-none rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
            <button
              type="submit"
              disabled={!input.trim() || chatMutation.isPending}
              className="h-[54px] px-3.5 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-45 text-white inline-flex items-center justify-center transition-colors shrink-0 cursor-pointer"
              aria-label="Send message"
            >
              <Send className="h-4 w-4" />
            </button>
          </form>
        </div>
      </aside>
    </div>
  );
};
