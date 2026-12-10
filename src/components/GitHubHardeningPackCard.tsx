import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Clipboard,
  Download,
  GitBranch,
  KeyRound,
  ShieldCheck,
} from 'lucide-react';
import { generateGitHubHardeningPack } from '../lib/githubHardeningGuide';

interface GitHubHardeningPackCardProps {
  pilotRepo: string;
  projectId: string;
  protectedPaths: string[];
  onOpenPermissions?: () => void;
}

type ArtifactTabId = 'codeowners' | 'ruleset' | 'workflow' | 'cli_secrets';

export const GitHubHardeningPackCard: React.FC<GitHubHardeningPackCardProps> = ({
  pilotRepo,
  projectId,
  protectedPaths,
  onOpenPermissions,
}) => {
  const defaultOwner = useMemo(() => {
    const seg = String(pilotRepo || '').split('/')[0]?.trim();
    return seg ? `@${seg}` : '@your-github-handle';
  }, [pilotRepo]);

  const defaultOrigin = useMemo(() => {
    if (typeof window !== 'undefined' && window.location?.origin) {
      return window.location.origin;
    }
    return 'https://your-folio-host.example.com';
  }, []);

  const [codeOwnerInput, setCodeOwnerInput] = useState(defaultOwner);
  const [branchInput, setBranchInput] = useState('main');
  const [folioUrlInput, setFolioUrlInput] = useState(defaultOrigin);
  const [activeArtifact, setActiveArtifact] = useState<ArtifactTabId>('codeowners');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Sync default handle if pilotRepo owner changes and user hasn't customized away
  const effectiveHandle = codeOwnerInput.trim() || defaultOwner;

  const pack = useMemo(
    () =>
      generateGitHubHardeningPack({
        pilotRepo,
        projectId,
        protectedPaths,
        codeOwnerHandle: effectiveHandle,
        defaultBranch: branchInput,
        folioBaseUrl: folioUrlInput,
      }),
    [pilotRepo, projectId, protectedPaths, effectiveHandle, branchInput, folioUrlInput]
  );

  const artifactMeta: Record<
    ArtifactTabId,
    { label: string; destination: string; filename: string; content: string; mime: string }
  > = {
    codeowners: {
      label: 'CODEOWNERS',
      destination: 'Commit to .github/CODEOWNERS',
      filename: 'CODEOWNERS',
      content: pack.codeownersContent,
      mime: 'text/plain;charset=utf-8',
    },
    ruleset: {
      label: 'Ruleset JSON',
      destination: `GitHub -> ${pack.repoFullName} -> Settings -> Rules -> Rulesets -> Import`,
      filename: 'main-autonomy-guardrails.json',
      content: pack.rulesetJson,
      mime: 'application/json;charset=utf-8',
    },
    workflow: {
      label: 'Actions CI Gate',
      destination: 'Commit to .github/workflows/folio-acceptance-gate.yml',
      filename: 'folio-acceptance-gate.yml',
      content: pack.workflowYaml,
      mime: 'text/yaml;charset=utf-8',
    },
    cli_secrets: {
      label: 'gh CLI & Secrets',
      destination: 'Optional CLI apply + required GitHub Actions Secrets',
      filename: 'apply-github-ruleset.sh',
      content: [
        pack.ghCliCommand,
        '',
        '# Required GitHub Actions Secrets (Settings -> Secrets and variables -> Actions):',
        `#   FOLIO_URL      = ${pack.folioBaseUrl}`,
        '#   FOLIO_CI_TOKEN = <Bearer token from Folio Permissions -> key "ci-gate" with board:write only>',
      ].join('\n'),
      mime: 'text/plain;charset=utf-8',
    },
  };

  const currentArtifact = artifactMeta[activeArtifact];

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      // Fallback: ignore if clipboard API unavailable
    }
  };

  const handleDownload = (filename: string, content: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div
      id="github-hardening-pack"
      className="rounded-xl border border-black/[0.08] bg-white p-5 dark:border-white/[0.09] dark:bg-[#222221]"
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <GitBranch className="h-4 w-4 shrink-0 text-[#1F1E1C] dark:text-[#F5F4F0]" />
            <h2 className="text-[14px] font-semibold text-[#1F1E1C] dark:text-[#F5F4F0]">
              GitHub Hardening & Setup Pack ({pack.repoFullName})
            </h2>
          </div>
          <p className="mt-0.5 text-[12px] text-[#787774] dark:text-[#9B9A96]">
            Lock down your remote GitHub repo so agents cannot bypass Folio by pushing directly to{' '}
            <code className="font-mono text-[11.5px]">{pack.defaultBranch}</code> or editing protected acceptance tests.
          </p>
        </div>
        {onOpenPermissions && (
          <button
            type="button"
            onClick={onOpenPermissions}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-black/[0.1] bg-white px-2.5 text-[12px] font-medium text-[#2F2E2B] hover:bg-[#F7F6F3] dark:border-white/[0.12] dark:bg-[#2A2A28] dark:text-[#EBEAE6] dark:hover:bg-[#323230]"
          >
            <KeyRound className="h-3.5 w-3.5" />
            <span>Create ci-gate Key in Permissions</span>
          </button>
        )}
      </div>

      {/* Two Honest Pre-Flight Warnings */}
      <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
        <div className="flex items-start gap-2.5 rounded-lg border border-amber-300/70 bg-amber-50/75 px-3.5 py-2.5 text-[12px] text-amber-950 dark:border-amber-900/55 dark:bg-amber-950/30 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
          <div>
            <div className="font-semibold">Private repos require GitHub Pro or Team</div>
            <div className="mt-0.5 text-[11.5px] opacity-90">
              GitHub Free ignores Branch Rulesets and CODEOWNERS on private repositories. Public repos enforce them for free.
            </div>
          </div>
        </div>
        <div className="flex items-start gap-2.5 rounded-lg border border-amber-300/70 bg-amber-50/75 px-3.5 py-2.5 text-[12px] text-amber-950 dark:border-amber-900/55 dark:bg-amber-950/30 dark:text-amber-200">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
          <div>
            <div className="font-semibold">Never share your personal PAT with agents</div>
            <div className="mt-0.5 text-[11.5px] opacity-90">
              If Codex or Claude pushes with your personal token, GitHub treats it as you and silently bypasses CODEOWNERS and self-approval checks. Use a separate GitHub App or bot account with Write-only access.
            </div>
          </div>
        </div>
      </div>

      {/* Live Generator Inputs */}
      <div className="mt-4 grid grid-cols-1 gap-2.5 rounded-lg border border-black/[0.06] bg-[#FAF9F7] p-3 sm:grid-cols-3 dark:border-white/[0.07] dark:bg-[#1B1B1A]">
        <div>
          <label
            htmlFor="gh-pack-owner-input"
            className="block text-[10.5px] font-medium uppercase tracking-wider text-[#787774]"
          >
            Code Owner (@handle)
          </label>
          <input
            id="gh-pack-owner-input"
            type="text"
            value={codeOwnerInput}
            onChange={(e) => setCodeOwnerInput(e.target.value)}
            placeholder="@KennyG1990"
            className="mt-1 h-8 w-full rounded-md border border-black/[0.1] bg-white px-2.5 font-mono text-[12px] dark:border-white/[0.12] dark:bg-[#242423]"
          />
        </div>
        <div>
          <label
            htmlFor="gh-pack-branch-input"
            className="block text-[10.5px] font-medium uppercase tracking-wider text-[#787774]"
          >
            Protected Branch
          </label>
          <input
            id="gh-pack-branch-input"
            type="text"
            value={branchInput}
            onChange={(e) => setBranchInput(e.target.value)}
            placeholder="main"
            className="mt-1 h-8 w-full rounded-md border border-black/[0.1] bg-white px-2.5 font-mono text-[12px] dark:border-white/[0.12] dark:bg-[#242423]"
          />
        </div>
        <div>
          <label
            htmlFor="gh-pack-url-input"
            className="block text-[10.5px] font-medium uppercase tracking-wider text-[#787774]"
          >
            Reachable Folio URL (for CI Secret)
          </label>
          <input
            id="gh-pack-url-input"
            type="url"
            value={folioUrlInput}
            onChange={(e) => setFolioUrlInput(e.target.value)}
            placeholder="https://folio.yourdomain.com"
            className="mt-1 h-8 w-full rounded-md border border-black/[0.1] bg-white px-2.5 font-mono text-[12px] dark:border-white/[0.12] dark:bg-[#242423]"
          />
          {pack.isLocalhostFolioUrl && (
            <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-400">
              GitHub-hosted runners cannot reach localhost. Use your public HTTPS URL (e.g. Tailscale Funnel / Cloud Run) or a self-hosted runner on your mini-PC.
            </p>
          )}
        </div>
      </div>

      {/* Main 2-Column Body: 5-Step Walkthrough + Copy/Download Artifacts */}
      <div className="mt-4 grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left: 5-Step Guide */}
        <ol className="space-y-2.5 lg:col-span-5" aria-label="GitHub setup steps">
          {pack.steps.map((step) => (
            <li
              key={step.number}
              className="rounded-lg border border-black/[0.06] bg-[#FAF9F7] px-3 py-2.5 text-[12px] dark:border-white/[0.07] dark:bg-[#1B1B1A]"
            >
              <div className="flex items-baseline gap-2">
                <span className="font-mono text-[11px] font-semibold text-[#787774]">
                  0{step.number}
                </span>
                <span className="font-semibold text-[#1F1E1C] dark:text-[#F5F4F0]">
                  {step.title}
                </span>
              </div>
              <p className="mt-1 text-[11.5px] text-[#5C5B57] dark:text-[#B4B3AE]">
                {step.summary}
              </p>
              <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-[11px] text-[#787774] dark:text-[#9B9A96]">
                {step.details.map((d, idx) => (
                  <li key={idx}>{d}</li>
                ))}
              </ul>
            </li>
          ))}
        </ol>

        {/* Right: Tabbed Generated Files */}
        <div className="flex flex-col rounded-lg border border-black/[0.07] bg-[#FAF9F7] p-3.5 lg:col-span-7 dark:border-white/[0.08] dark:bg-[#1B1B1A]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.07] pb-2.5 dark:border-white/[0.08]">
            <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="GitHub setup artifacts">
              {(Object.keys(artifactMeta) as ArtifactTabId[]).map((tabId) => {
                const active = activeArtifact === tabId;
                return (
                  <button
                    key={tabId}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setActiveArtifact(tabId)}
                    className={`whitespace-nowrap rounded-md px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                      active
                        ? 'bg-[#1F1E1C] text-white dark:bg-[#F2F1ED] dark:text-[#191918]'
                        : 'text-[#6B6A66] hover:bg-black/[0.05] hover:text-[#1F1E1C] dark:text-[#A3A29D] dark:hover:bg-white/[0.07] dark:hover:text-[#F5F4F0]'
                    }`}
                  >
                    {artifactMeta[tabId].label}
                  </button>
                );
              })}
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleCopy(activeArtifact, currentArtifact.content)}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-black/[0.1] bg-white px-2 text-[11.5px] font-medium text-[#2F2E2B] hover:bg-[#F3F2EE] dark:border-white/[0.12] dark:bg-[#242423] dark:text-[#EBEAE6] dark:hover:bg-[#2D2D2B]"
              >
                {copiedId === activeArtifact ? (
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                ) : (
                  <Clipboard className="h-3.5 w-3.5" />
                )}
                <span>{copiedId === activeArtifact ? 'Copied' : 'Copy'}</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  handleDownload(
                    currentArtifact.filename,
                    currentArtifact.content,
                    currentArtifact.mime
                  )
                }
                className="inline-flex h-7 items-center gap-1 rounded-md bg-[#1F1E1C] px-2.5 text-[11.5px] font-medium text-white hover:bg-[#353431] dark:bg-[#F2F1ED] dark:text-[#191918] dark:hover:bg-white"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Download</span>
              </button>
            </div>
          </div>

          <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-[#787774] dark:text-[#9B9A96]">
            <span className="font-mono">{currentArtifact.destination}</span>
            <span className="shrink-0 font-mono">
              {protectedPaths.length} protected paths synced
            </span>
          </div>

          <pre className="mt-2 max-h-[380px] flex-1 overflow-auto whitespace-pre rounded-lg border border-black/[0.07] bg-white p-3 font-mono text-[11.5px] leading-relaxed text-[#2F2E2B] dark:border-white/[0.08] dark:bg-[#141413] dark:text-[#DCDAD4]">
            {currentArtifact.content}
          </pre>
        </div>
      </div>
    </div>
  );
};
