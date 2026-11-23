import React, { useEffect, useMemo, useState } from 'react';
import {
  Bot,
  Check,
  Code2,
  Copy,
  History,
  KeyRound,
  Pause,
  Play,
  Plus,
  Send,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { exportDiscordBotWorkflowYaml } from '../lib/platformClientUtils';
import type {
  DiscordBotCommandSpec,
  DiscordBotConfigRecord,
  DiscordBotMode,
  DiscordBotRunRecord,
} from '../types/notion';

interface DiscordBotsViewProps {
  displayName: string;
  onOpenSecretsVault: () => void;
}

const AVAILABLE_BOT_EVENTS = [
  'thread.blocked',
  'thread.created',
  'thread.resolved',
  'github.pr_merged',
  'github.issue_linked',
  'clerk.run_completed',
  'status.changed',
  'block.tagged',
];

export const DiscordBotsView: React.FC<DiscordBotsViewProps> = ({
  displayName,
  onOpenSecretsVault,
}) => {
  const [bots, setBots] = useState<DiscordBotConfigRecord[]>([]);
  const [selectedBotId, setSelectedBotId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'config' | 'console' | 'yaml' | 'runs'>('config');
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Create new bot modal state
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newMode, setNewMode] = useState<DiscordBotMode>('event_bridge');
  const [newChannelId, setNewChannelId] = useState('');
  const [newSecretName, setNewSecretName] = useState('DISCORD_BOT_TOKEN');

  // Test console state
  const [testCommand, setTestCommand] = useState('status');
  const [liveSend, setLiveSend] = useState(false);
  const [lastRunOutput, setLastRunOutput] = useState<DiscordBotRunRecord | null>(null);

  // Add command form state
  const [cmdName, setCmdName] = useState('');
  const [cmdDesc, setCmdDesc] = useState('');
  const [cmdTpl, setCmdTpl] = useState('');

  const loadBots = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/discord/bots');
      if (res.ok) {
        const data = await res.json();
        const list = (data.bots || []) as DiscordBotConfigRecord[];
        setBots(list);
        if (!selectedBotId && list.length > 0) {
          setSelectedBotId(list[0].id);
          setTestCommand(list[0].commands[0]?.name || 'status');
        }
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadBots();
  }, []);

  const selectedBot = useMemo(
    () => bots.find((b) => b.id === selectedBotId) || bots[0] || null,
    [bots, selectedBotId]
  );

  useEffect(() => {
    if (selectedBot && selectedBot.commands.length > 0) {
      setTestCommand(selectedBot.commands[0].name);
    }
  }, [selectedBot?.id]);

  const yamlSource = useMemo(() => {
    if (!selectedBot) return '';
    return exportDiscordBotWorkflowYaml({
      name: selectedBot.name,
      slug: selectedBot.slug,
      mode: selectedBot.mode,
      tokenSecretName: selectedBot.tokenSecretName,
      defaultChannelId: selectedBot.defaultChannelId,
      scheduleMinutes: selectedBot.scheduleMinutes,
      triggerEvents: selectedBot.triggerEvents,
      commands: selectedBot.commands,
    });
  }, [selectedBot]);

  const interactionsUrl =
    typeof window !== 'undefined' && selectedBot
      ? `${window.location.origin}/api/discord/interactions/${selectedBot.id}`
      : '';

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(key);
      setTimeout(() => setCopiedId(null), 1600);
    } catch {
      // Clipboard blocked
    }
  };

  const handleCreateBot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    const res = await fetch('/api/discord/bots', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: newName.trim(),
        description: newDesc.trim() || 'Self-hosted Folio Discord bot powered by encrypted vault secrets.',
        mode: newMode,
        defaultChannelId: newChannelId.trim(),
        tokenSecretName: newSecretName.trim() || 'DISCORD_BOT_TOKEN',
        commands: [
          {
            name: 'status',
            description: 'Show active agent handoffs and blockers',
            responseTemplate:
              '**Folio Status** · Active threads: `{board.activeCount}` · Blockers: `{board.openBlockers}` · Requested by `{author.name}`',
          },
        ],
        triggerEvents: ['thread.blocked'],
        scheduleMinutes: newMode === 'scheduled_dispatch' ? 30 : 0,
        enabled: true,
      }),
    });
    if (res.ok) {
      const data = await res.json();
      setBots(data.bots || []);
      if (data.id) setSelectedBotId(data.id);
      setCreating(false);
      setNewName('');
      setNewDesc('');
      setNewChannelId('');
      setStatusBanner('Discord bot created and active.');
    }
  };

  const handleToggleEnabled = async (bot: DiscordBotConfigRecord) => {
    const res = await fetch(`/api/discord/bots/${bot.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: !bot.enabled }),
    });
    if (res.ok) {
      const data = await res.json();
      setBots(data.bots || []);
    }
  };

  const handleDeleteBot = async (botId: string) => {
    const res = await fetch(`/api/discord/bots/${botId}`, { method: 'DELETE' });
    if (res.ok) {
      const data = await res.json();
      const next = (data.bots || []) as DiscordBotConfigRecord[];
      setBots(next);
      setSelectedBotId(next[0]?.id || null);
      setStatusBanner('Discord bot removed.');
    }
  };

  const handleUpdateBotField = async (patch: Record<string, unknown>) => {
    if (!selectedBot) return;
    const res = await fetch(`/api/discord/bots/${selectedBot.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    if (res.ok) {
      const data = await res.json();
      setBots(data.bots || []);
      setStatusBanner('Bot configuration saved.');
    }
  };

  const handleAddCommand = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBot || !cmdName.trim() || !cmdTpl.trim()) return;
    const nextCommands: DiscordBotCommandSpec[] = [
      ...selectedBot.commands,
      {
        name: cmdName.trim().replace(/^\//, '').toLowerCase(),
        description: cmdDesc.trim() || 'Custom slash command',
        responseTemplate: cmdTpl.trim(),
      },
    ];
    await handleUpdateBotField({ commands: nextCommands });
    setCmdName('');
    setCmdDesc('');
    setCmdTpl('');
  };

  const handleRemoveCommand = async (idx: number) => {
    if (!selectedBot) return;
    const nextCommands = selectedBot.commands.filter((_, i) => i !== idx);
    await handleUpdateBotField({ commands: nextCommands });
  };

  const handleRunBot = async () => {
    if (!selectedBot) return;
    setRunning(true);
    setStatusBanner(null);
    try {
      const res = await fetch(`/api/discord/bots/${selectedBot.id}/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          triggerType: liveSend ? 'live_dispatch' : 'manual_test',
          commandName: testCommand,
          authorName: displayName || 'Workspace Owner',
          liveSend,
        }),
      });
      const data = await res.json();
      if (res.ok && data.run) {
        setLastRunOutput(data.run);
        setBots(data.bots || bots);
        setStatusBanner(`Executed /${data.run.commandName} (${data.run.status}, ${data.run.durationMs}ms).`);
      } else {
        setStatusBanner(data.error || 'Bot execution failed.');
      }
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="mx-auto max-w-6xl px-6 py-8 sm:px-8">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E9E9E7] pb-5 dark:border-[#2F2F2F]">
        <div>
          <div className="flex items-center gap-2 text-xs text-[#787774]">
            <Bot className="h-3.5 w-3.5" />
            <span>Self-Hosted Discord Bot Runner</span>
            <span>·</span>
            <span>GitHub-Actions-style declarative bots + encrypted Secrets Vault</span>
          </div>
          <h1 className="mt-1.5 text-2xl font-semibold tracking-tight text-[#37352F] dark:text-[#E6E5E1]">
            Discord Bots
          </h1>
          <p className="mt-1 text-xs text-[#5C5A54] dark:text-[#A3A29E]">
            Run slash-command bots, scheduled digests, and Folio event-bridge bots directly from your workspace without
            deploying a separate container. Bot tokens stay encrypted in your Secrets Vault.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onOpenSecretsVault}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#E9E9E7] px-3 py-1.5 text-xs font-medium text-[#37352F] hover:bg-[#F7F6F3] dark:border-[#2F2F2F] dark:text-[#E6E5E1] dark:hover:bg-[#252525]"
          >
            <KeyRound className="h-3.5 w-3.5" />
            Bot Token Vault
          </button>
          <button
            type="button"
            onClick={() => setCreating((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#37352F] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#2F2D28] dark:bg-[#E6E5E1] dark:text-[#191919]"
          >
            <Plus className="h-3.5 w-3.5" />
            New Discord Bot
          </button>
        </div>
      </div>

      {statusBanner && (
        <div className="mt-4 flex items-center justify-between rounded-md border border-[#E9E9E7] bg-[#FBFBFA] px-3.5 py-2 text-xs text-[#37352F] dark:border-[#2F2F2F] dark:bg-[#202020] dark:text-[#E6E5E1]">
          <span>{statusBanner}</span>
          <button type="button" onClick={() => setStatusBanner(null)} className="text-[#787774] hover:text-[#37352F]">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* New Bot Drawer */}
      {creating && (
        <form
          onSubmit={handleCreateBot}
          className="mt-4 rounded-lg border border-[#E9E9E7] bg-[#FBFBFA] p-4 dark:border-[#2F2F2F] dark:bg-[#202020]"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold text-[#37352F] dark:text-[#E6E5E1]">Create Self-Hosted Discord Bot</h2>
            <button type="button" onClick={() => setCreating(false)} className="text-[#787774]">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <input
              type="text"
              required
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Bot Name (e.g. Deploy & Release Bot)"
              className="rounded border border-[#E9E9E7] bg-white px-2.5 py-1.5 text-xs dark:border-[#333] dark:bg-[#191919]"
            />
            <select
              value={newMode}
              onChange={(e) => setNewMode(e.target.value as DiscordBotMode)}
              className="rounded border border-[#E9E9E7] bg-white px-2.5 py-1.5 text-xs dark:border-[#333] dark:bg-[#191919]"
            >
              <option value="event_bridge">Event Bridge (Folio → Discord)</option>
              <option value="slash_command">Slash Command Webhook Bot</option>
              <option value="scheduled_dispatch">Scheduled Cron Dispatch</option>
            </select>
            <input
              type="text"
              value={newChannelId}
              onChange={(e) => setNewChannelId(e.target.value)}
              placeholder="Default Channel Snowflake ID"
              className="rounded border border-[#E9E9E7] bg-white px-2.5 py-1.5 font-mono text-xs dark:border-[#333] dark:bg-[#191919]"
            />
            <input
              type="text"
              value={newSecretName}
              onChange={(e) => setNewSecretName(e.target.value)}
              placeholder="Vault Secret Name (DISCORD_BOT_TOKEN)"
              className="rounded border border-[#E9E9E7] bg-white px-2.5 py-1.5 font-mono text-xs dark:border-[#333] dark:bg-[#191919]"
            />
          </div>
          <div className="mt-2.5 flex items-center gap-2">
            <input
              type="text"
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
              placeholder="Short description of what this bot does..."
              className="flex-1 rounded border border-[#E9E9E7] bg-white px-2.5 py-1.5 text-xs dark:border-[#333] dark:bg-[#191919]"
            />
            <button
              type="submit"
              className="rounded-md bg-[#37352F] px-3 py-1.5 text-xs font-medium text-white dark:bg-[#E6E5E1] dark:text-[#191919]"
            >
              Create Bot
            </button>
          </div>
        </form>
      )}

      {/* Main Split Workspace */}
      <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left Bot List */}
        <div className="space-y-2 lg:col-span-4">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[#787774]">
            Configured Bots ({bots.length})
          </div>
          {loading ? (
            <div className="rounded-lg border border-[#E9E9E7] p-4 text-xs text-[#787774] dark:border-[#2F2F2F]">
              Loading bots...
            </div>
          ) : (
            bots.map((bot) => {
              const active = selectedBot?.id === bot.id;
              return (
                <div
                  key={bot.id}
                  onClick={() => setSelectedBotId(bot.id)}
                  className={`cursor-pointer rounded-lg border p-3.5 transition-colors ${
                    active
                      ? 'border-[#37352F] bg-[#FBFBFA] dark:border-[#787774] dark:bg-[#222222]'
                      : 'border-[#E9E9E7] bg-white hover:bg-[#F7F6F3] dark:border-[#2F2F2F] dark:bg-[#1E1E1E] dark:hover:bg-[#252525]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`h-2 w-2 rounded-full ${
                            bot.enabled ? 'bg-[#0F7B6C]' : 'bg-[#9B9A97]'
                          }`}
                        />
                        <span className="truncate text-xs font-semibold text-[#37352F] dark:text-[#E6E5E1]">
                          {bot.name}
                        </span>
                      </div>
                      <div className="mt-1 text-[11px] text-[#787774]">
                        {bot.mode.replace('_', ' ')} · {bot.commands.length} cmds · {bot.runCount} runs
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleToggleEnabled(bot);
                      }}
                      title={bot.enabled ? 'Pause bot' : 'Resume bot'}
                      className="rounded border border-[#E9E9E7] p-1 text-[#787774] hover:text-[#37352F] dark:border-[#333] dark:hover:text-[#E6E5E1]"
                    >
                      {bot.enabled ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                    </button>
                  </div>
                  <div className="mt-2 flex items-center justify-between text-[11px] text-[#787774]">
                    <span className="font-mono">{bot.tokenSecretName}</span>
                    <span className={bot.hasTokenSecret ? 'text-[#0F7B6C]' : 'text-[#D9730D]'}>
                      {bot.hasTokenSecret ? 'Secret in vault' : 'Dry-run only'}
                    </span>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Right Detail Workspace */}
        <div className="lg:col-span-8">
          {!selectedBot ? (
            <div className="rounded-lg border border-[#E9E9E7] p-8 text-center text-xs text-[#787774] dark:border-[#2F2F2F]">
              Select or create a Discord bot to configure commands, triggers, and run logs.
            </div>
          ) : (
            <div className="rounded-lg border border-[#E9E9E7] bg-white dark:border-[#2F2F2F] dark:bg-[#1E1E1E]">
              {/* Bot Detail Header */}
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E9E9E7] p-4 dark:border-[#2F2F2F]">
                <div>
                  <h2 className="text-sm font-semibold text-[#37352F] dark:text-[#E6E5E1]">{selectedBot.name}</h2>
                  <p className="mt-0.5 text-xs text-[#787774]">{selectedBot.description}</p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('console');
                      void handleRunBot();
                    }}
                    disabled={running}
                    className="inline-flex items-center gap-1.5 rounded-md bg-[#37352F] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#2F2D28] disabled:opacity-50 dark:bg-[#E6E5E1] dark:text-[#191919]"
                  >
                    <Play className="h-3 w-3" />
                    {running ? 'Running...' : 'Run Test'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteBot(selectedBot.id)}
                    className="rounded-md border border-[#E9E9E7] p-1.5 text-[#787774] hover:text-[#E03E3E] dark:border-[#333]"
                    title="Delete bot"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {/* Tabs */}
              <div className="flex items-center gap-1 border-b border-[#E9E9E7] px-4 py-2 dark:border-[#2F2F2F]">
                {[
                  { id: 'config', label: 'Commands & Triggers', icon: Bot },
                  { id: 'console', label: 'Test & Run Console', icon: Terminal },
                  { id: 'yaml', label: 'Workflow YAML', icon: Code2 },
                  { id: 'runs', label: `Run History (${selectedBot.recentRuns?.length || 0})`, icon: History },
                ].map((t) => {
                  const Icon = t.icon;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setActiveTab(t.id as typeof activeTab)}
                      className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium ${
                        activeTab === t.id
                          ? 'bg-[#EFEFEE] text-[#37352F] dark:bg-[#2B2B2B] dark:text-[#E6E5E1]'
                          : 'text-[#787774] hover:text-[#37352F] dark:hover:text-[#E6E5E1]'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      {t.label}
                    </button>
                  );
                })}
              </div>

              {/* TAB 1: COMMANDS & CONFIG */}
              {activeTab === 'config' && (
                <div className="space-y-5 p-4">
                  {/* Interactions Endpoint + Channel Settings */}
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="text-[11px] font-medium text-[#787774]">
                        Discord Interactions Endpoint URL
                      </label>
                      <div className="mt-1 flex items-center gap-1.5">
                        <input
                          type="text"
                          readOnly
                          value={interactionsUrl}
                          className="w-full rounded border border-[#E9E9E7] bg-[#FBFBFA] px-2.5 py-1.5 font-mono text-[11px] text-[#37352F] dark:border-[#333] dark:bg-[#191919] dark:text-[#E6E5E1]"
                        />
                        <button
                          type="button"
                          onClick={() => void copyText('interactions', interactionsUrl)}
                          className="rounded border border-[#E9E9E7] p-1.5 text-[#787774] hover:text-[#37352F] dark:border-[#333]"
                        >
                          {copiedId === 'interactions' ? <Check className="h-3.5 w-3.5 text-[#0F7B6C]" /> : <Copy className="h-3.5 w-3.5" />}
                        </button>
                      </div>
                    </div>

                    <div>
                      <label className="text-[11px] font-medium text-[#787774]">
                        Target Channel ID (Snowflake) · Secret: <span className="font-mono">{selectedBot.tokenSecretName}</span>
                      </label>
                      <div className="mt-1 flex items-center gap-1.5">
                        <input
                          type="text"
                          defaultValue={selectedBot.defaultChannelId}
                          key={selectedBot.id + selectedBot.defaultChannelId}
                          onBlur={(e) => {
                            if (e.target.value !== selectedBot.defaultChannelId) {
                              void handleUpdateBotField({ defaultChannelId: e.target.value.trim() });
                            }
                          }}
                          placeholder="e.g. 1290448999112233445"
                          className="w-full rounded border border-[#E9E9E7] bg-white px-2.5 py-1.5 font-mono text-xs dark:border-[#333] dark:bg-[#191919]"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Subscribed Folio Trigger Events */}
                  <div>
                    <div className="text-[11px] font-medium text-[#787774]">
                      Folio Event Subscriptions (auto-dispatch to Discord)
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {AVAILABLE_BOT_EVENTS.map((ev) => {
                        const checked = selectedBot.triggerEvents.includes(ev);
                        return (
                          <button
                            key={ev}
                            type="button"
                            onClick={() => {
                              const next = checked
                                ? selectedBot.triggerEvents.filter((x) => x !== ev)
                                : [...selectedBot.triggerEvents, ev];
                              void handleUpdateBotField({ triggerEvents: next });
                            }}
                            className={`rounded border px-2 py-1 font-mono text-[11px] transition-colors ${
                              checked
                                ? 'border-[#37352F] bg-[#37352F] text-white dark:border-[#E6E5E1] dark:bg-[#E6E5E1] dark:text-[#191919]'
                                : 'border-[#E9E9E7] text-[#5C5A54] hover:bg-[#F7F6F3] dark:border-[#333] dark:text-[#A3A29E]'
                            }`}
                          >
                            {ev}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Declarative Slash Commands */}
                  <div>
                    <div className="text-[11px] font-medium text-[#787774]">
                      Declarative Slash Commands (supports {'{board.activeCount}'}, {'{board.openBlockers}'}, {'{thread.title}'}, {'{page.title}'}, {'{author.name}'})
                    </div>
                    <div className="mt-2 divide-y divide-[#E9E9E7] rounded-md border border-[#E9E9E7] dark:divide-[#2F2F2F] dark:border-[#2F2F2F]">
                      {selectedBot.commands.map((cmd, idx) => (
                        <div key={`${cmd.name}-${idx}`} className="flex items-start justify-between gap-3 p-3">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 text-xs">
                              <span className="font-mono font-semibold text-[#2383E2]">/{cmd.name}</span>
                              <span className="text-[#787774]">{cmd.description}</span>
                            </div>
                            <div className="mt-1 font-mono text-[11px] text-[#5C5A54] dark:text-[#A3A29E]">
                              {cmd.responseTemplate}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleRemoveCommand(idx)}
                            className="text-[#787774] hover:text-[#E03E3E]"
                            title="Remove command"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>

                    {/* Add New Command */}
                    <form onSubmit={handleAddCommand} className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-12">
                      <input
                        type="text"
                        value={cmdName}
                        onChange={(e) => setCmdName(e.target.value)}
                        placeholder="/command"
                        className="rounded border border-[#E9E9E7] px-2.5 py-1.5 font-mono text-xs sm:col-span-3 dark:border-[#333] dark:bg-[#191919]"
                      />
                      <input
                        type="text"
                        value={cmdDesc}
                        onChange={(e) => setCmdDesc(e.target.value)}
                        placeholder="Short description"
                        className="rounded border border-[#E9E9E7] px-2.5 py-1.5 text-xs sm:col-span-3 dark:border-[#333] dark:bg-[#191919]"
                      />
                      <input
                        type="text"
                        value={cmdTpl}
                        onChange={(e) => setCmdTpl(e.target.value)}
                        placeholder="Response template e.g. Active: {board.activeCount}"
                        className="rounded border border-[#E9E9E7] px-2.5 py-1.5 font-mono text-xs sm:col-span-4 dark:border-[#333] dark:bg-[#191919]"
                      />
                      <button
                        type="submit"
                        className="rounded border border-[#E9E9E7] bg-[#FBFBFA] px-2.5 py-1.5 text-xs font-medium text-[#37352F] hover:bg-[#EFEFEE] sm:col-span-2 dark:border-[#333] dark:bg-[#252525] dark:text-[#E6E5E1]"
                      >
                        Add Cmd
                      </button>
                    </form>
                  </div>
                </div>
              )}

              {/* TAB 2: TEST & RUN CONSOLE */}
              {activeTab === 'console' && (
                <div className="space-y-4 p-4">
                  <div className="flex flex-wrap items-center gap-3 rounded-md border border-[#E9E9E7] bg-[#FBFBFA] p-3 dark:border-[#2F2F2F] dark:bg-[#202020]">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-medium text-[#787774]">Command:</span>
                      <select
                        value={testCommand}
                        onChange={(e) => setTestCommand(e.target.value)}
                        className="rounded border border-[#E9E9E7] bg-white px-2.5 py-1 font-mono text-xs dark:border-[#333] dark:bg-[#191919]"
                      >
                        {selectedBot.commands.map((c) => (
                          <option key={c.name} value={c.name}>
                            /{c.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-[#5C5A54] dark:text-[#A3A29E]">
                      <input
                        type="checkbox"
                        checked={liveSend}
                        onChange={(e) => setLiveSend(e.target.checked)}
                      />
                      <span>Send live to Discord REST API (requires vault secret)</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => void handleRunBot()}
                      disabled={running}
                      className="ml-auto inline-flex items-center gap-1.5 rounded-md bg-[#37352F] px-3 py-1.5 text-xs font-medium text-white dark:bg-[#E6E5E1] dark:text-[#191919]"
                    >
                      <Send className="h-3 w-3" />
                      {running ? 'Dispatching...' : 'Dispatch Command'}
                    </button>
                  </div>

                  {lastRunOutput ? (
                    <div className="rounded-md border border-[#E9E9E7] bg-[#191919] p-4 font-mono text-xs text-[#E6E5E1] dark:border-[#333]">
                      <div className="flex items-center justify-between border-b border-[#2F2F2F] pb-2 text-[11px] text-[#A3A29E]">
                        <span>
                          Run {lastRunOutput.id.slice(0, 10)} · /{lastRunOutput.commandName} · {lastRunOutput.status.toUpperCase()}
                        </span>
                        <span>{lastRunOutput.durationMs}ms</span>
                      </div>
                      <div className="mt-2.5 space-y-1">
                        {lastRunOutput.logs.map((line, i) => (
                          <div key={i} className="whitespace-pre-wrap leading-relaxed">
                            {line}
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-md border border-dashed border-[#E9E9E7] p-6 text-center text-xs text-[#787774] dark:border-[#333]">
                      Click "Dispatch Command" to render live workspace variables and verify your Discord bot execution trace.
                    </div>
                  )}
                </div>
              )}

              {/* TAB 3: GITHUB-ACTIONS-STYLE YAML */}
              {activeTab === 'yaml' && (
                <div className="space-y-3 p-4">
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-[#787774]">
                      GitHub-Actions-compatible Discord Bot workflow definition (secrets referenced via {'${{ secrets.* }}'})
                    </span>
                    <button
                      type="button"
                      onClick={() => void copyText('yaml', yamlSource)}
                      className="inline-flex items-center gap-1 rounded border border-[#E9E9E7] px-2.5 py-1 text-xs font-medium hover:bg-[#F7F6F3] dark:border-[#333] dark:hover:bg-[#252525]"
                    >
                      {copiedId === 'yaml' ? <Check className="h-3 w-3 text-[#0F7B6C]" /> : <Copy className="h-3 w-3" />}
                      {copiedId === 'yaml' ? 'Copied' : 'Copy YAML'}
                    </button>
                  </div>
                  <pre className="overflow-x-auto rounded-md border border-[#E9E9E7] bg-[#FBFBFA] p-4 font-mono text-[11px] leading-relaxed text-[#37352F] dark:border-[#2F2F2F] dark:bg-[#191919] dark:text-[#E6E5E1]">
                    {yamlSource}
                  </pre>
                </div>
              )}

              {/* TAB 4: RUN HISTORY */}
              {activeTab === 'runs' && (
                <div className="divide-y divide-[#E9E9E7] p-4 dark:divide-[#2F2F2F]">
                  {(selectedBot.recentRuns || []).length === 0 ? (
                    <div className="py-6 text-center text-xs text-[#787774]">
                      No bot runs recorded yet. Click "Run Test" to execute a slash command.
                    </div>
                  ) : (
                    (selectedBot.recentRuns || []).map((run) => (
                      <div key={run.id} className="py-3 first:pt-0 last:pb-0">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-2">
                            <span
                              className={`font-mono text-[11px] font-semibold uppercase ${
                                run.status === 'success'
                                  ? 'text-[#0F7B6C]'
                                  : run.status === 'error'
                                    ? 'text-[#E03E3E]'
                                    : 'text-[#2383E2]'
                              }`}
                            >
                              {run.status}
                            </span>
                            <span className="font-mono font-medium text-[#37352F] dark:text-[#E6E5E1]">
                              /{run.commandName || 'dispatch'}
                            </span>
                            <span className="text-[#787774]">· {run.triggerType}</span>
                          </div>
                          <span className="font-mono text-[11px] text-[#787774]">
                            {run.durationMs}ms · {new Date(run.createdAt).toLocaleTimeString()}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-[#5C5A54] dark:text-[#A3A29E]">{run.summary}</p>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
