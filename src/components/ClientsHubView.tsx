import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  Check,
  Copy,
  ExternalLink,
  FileSpreadsheet,
  FolderKanban,
  Link2,
  Loader2,
  Plus,
  RefreshCw,
  Search,
} from 'lucide-react';
import type {
  NotionPage,
  ProposalEstimateBlockConfig,
  ProposalSignatureReceipt,
} from '../types/notion';
import {
  computeClientPortalProgress,
  computeProposalTotals,
  formatProposalMoney,
  type ClientPortalGuestFeedbackItem,
  type SanitizedClientPortalSnapshot,
} from '../lib/clientsAndFlowchartEngine';
import { getOrCreateInMemoryOwnerKey } from './PublicFormAndBookingViews';

interface OverviewProposalItem {
  token: string;
  senderName: string;
  sourcePageId: string | null;
  sourceBlockId: string | null;
  config: Omit<ProposalEstimateBlockConfig, 'publishedToken' | 'status' | 'signatureReceipt'>;
  status: 'sent' | 'signed';
  viewCount: number;
  signatureReceipt: ProposalSignatureReceipt | null;
  createdAt: string;
  updatedAt: string;
}

interface OverviewPortalItem {
  token: string;
  hostName: string;
  snapshot: SanitizedClientPortalSnapshot;
  feedbackItems: ClientPortalGuestFeedbackItem[];
  viewCount: number;
  createdAt: string;
  updatedAt: string;
}

interface OverviewIntakeFormItem {
  token: string;
  databasePageId: string;
  title: string;
  fieldCount: number;
  updatedAt: string;
}

interface OverviewBookingItem {
  token: string;
  title: string;
  durationMinutes: number;
  updatedAt: string;
}

type ClientsHubFilterTab = 'all' | 'proposals' | 'portals' | 'intake_booking';

interface ClientsHubViewProps {
  pages: Record<string, NotionPage>;
  authToken?: string | null;
  onOpenPage: (pageId: string) => void;
  onCreateProposalDocument: () => void;
  onOpenPublishPortalModal: (projectPage?: NotionPage | null) => void;
  onOpenBookingSetup: () => void;
  onSyncAllClientActivity: () => Promise<number>;
}

export function ClientsHubView({
  pages,
  authToken = null,
  onOpenPage,
  onCreateProposalDocument,
  onOpenPublishPortalModal,
  onOpenBookingSetup,
  onSyncAllClientActivity,
}: ClientsHubViewProps) {
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [filterTab, setFilterTab] = useState<ClientsHubFilterTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [copiedToken, setCopiedToken] = useState<string | null>(null);

  const [proposals, setProposals] = useState<OverviewProposalItem[]>([]);
  const [portals, setPortals] = useState<OverviewPortalItem[]>([]);
  const [forms, setForms] = useState<OverviewIntakeFormItem[]>([]);
  const [bookingProfiles, setBookingProfiles] = useState<OverviewBookingItem[]>([]);

  const fetchOverview = useCallback(async () => {
    try {
      const resp = await fetch('/api/clients-hub/overview', {
        headers: {
          'x-folio-owner-key': getOrCreateInMemoryOwnerKey(),
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
      });
      if (!resp.ok) {
        setLoading(false);
        return;
      }
      const data = await resp.json().catch(() => ({}));
      if (Array.isArray(data?.proposals)) setProposals(data.proposals);
      if (Array.isArray(data?.portals)) setPortals(data.portals);
      if (Array.isArray(data?.forms)) setForms(data.forms);
      if (Array.isArray(data?.bookingProfiles)) setBookingProfiles(data.bookingProfiles);
    } catch {
      // Keep current in-workspace list when offline
    } finally {
      setLoading(false);
    }
  }, [authToken]);

  useEffect(() => {
    void fetchOverview();
  }, [fetchOverview]);

  // Also discover draft / embedded proposal pages directly inside the workspace
  const workspaceProposalPages = useMemo(() => {
    const list: Array<{
      pageId: string;
      pageTitle: string;
      blockId: string;
      config: ProposalEstimateBlockConfig;
    }> = [];
    for (const pg of Object.values(pages)) {
      if (pg.isTrashed) continue;
      for (const blk of Object.values(pg.blocks || {})) {
        if (!blk.deleted && blk.type === 'proposal_estimate' && blk.proposalConfig) {
          list.push({
            pageId: pg.id,
            pageTitle: pg.title || 'Untitled Proposal',
            blockId: blk.id,
            config: blk.proposalConfig,
          });
        }
      }
    }
    return list;
  }, [pages]);

  const projectPages = useMemo(
    () =>
      Object.values(pages)
        .filter((p) => !p.isTrashed && p.objectType === 'project')
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [pages]
  );

  const metrics = useMemo(() => {
    const signedCount = proposals.filter((p) => p.status === 'signed').length;
    const signedVolumeUsd = proposals
      .filter((p) => p.status === 'signed' && p.signatureReceipt)
      .reduce((sum, p) => sum + (p.signatureReceipt?.acceptedTotal || 0), 0);
    return {
      proposalsCount: Math.max(proposals.length, workspaceProposalPages.length),
      signedCount,
      signedVolumeUsd,
      portalsCount: portals.length,
      intakeAndBookingCount: forms.length + bookingProfiles.length,
    };
  }, [bookingProfiles.length, forms.length, portals.length, proposals, workspaceProposalPages.length]);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredProposals = useMemo(
    () =>
      proposals.filter(
        (p) =>
          !normalizedQuery ||
          p.config.title.toLowerCase().includes(normalizedQuery) ||
          p.config.clientName.toLowerCase().includes(normalizedQuery)
      ),
    [normalizedQuery, proposals]
  );

  const unpublishedDraftProposals = useMemo(() => {
    const publishedTokens = new Set(proposals.map((p) => p.token));
    return workspaceProposalPages.filter(
      (item) =>
        (!item.config.publishedToken || !publishedTokens.has(item.config.publishedToken)) &&
        (!normalizedQuery ||
          item.config.title.toLowerCase().includes(normalizedQuery) ||
          item.config.clientName.toLowerCase().includes(normalizedQuery) ||
          item.pageTitle.toLowerCase().includes(normalizedQuery))
    );
  }, [normalizedQuery, proposals, workspaceProposalPages]);

  const filteredPortals = useMemo(
    () =>
      portals.filter(
        (p) =>
          !normalizedQuery ||
          p.snapshot.clientTitle.toLowerCase().includes(normalizedQuery) ||
          p.snapshot.clientName.toLowerCase().includes(normalizedQuery)
      ),
    [normalizedQuery, portals]
  );

  const handleCopyShareUrl = async (token: string, url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedToken(token);
      window.setTimeout(() => setCopiedToken(null), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleManualSync = async () => {
    setSyncing(true);
    try {
      await onSyncAllClientActivity();
      await fetchOverview();
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div
      data-testid="clients-hub-view"
      className="mx-auto w-full max-w-6xl px-5 py-7 sm:px-8 sm:py-9"
    >
      {/* Header + Single-Line Action Cluster */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-black/[0.07] pb-6 dark:border-white/[0.08]">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#1E1D1B] dark:text-[#F5F4F0]">
            Clients
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-[#6B6963] dark:text-[#A3A19B]">
            Send interactive proposals with client sign-off, share clean milestone portals per
            project, and manage public intake &amp; booking links in one place.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="clients-hub-sync-btn"
            disabled={syncing}
            onClick={handleManualSync}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-black/[0.1] bg-white px-3 text-xs font-medium text-[#2F2E2B] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.03] dark:border-white/[0.12] dark:bg-[#242422] dark:text-[#ECEBE8]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
            <span>Sync Activity</span>
          </button>

          <button
            type="button"
            data-testid="clients-hub-publish-portal-btn"
            onClick={() => onOpenPublishPortalModal(projectPages[0] ?? null)}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-black/[0.1] bg-white px-3.5 text-xs font-medium text-[#2F2E2B] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.03] dark:border-white/[0.12] dark:bg-[#242422] dark:text-[#ECEBE8]"
          >
            <Link2 className="h-3.5 w-3.5" />
            <span>Publish Client Portal</span>
          </button>

          <button
            type="button"
            data-testid="clients-hub-new-proposal-btn"
            onClick={onCreateProposalDocument}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2383E2] px-3.5 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#1B6EC2]"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>New Proposal &amp; Estimate</span>
          </button>
        </div>
      </div>

      {/* Flat Single-Elevation KPI Summary Strip (Tabular Numerals, Zero Card Nesting) */}
      <div className="mt-6 grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-black/[0.08] bg-black/[0.07] sm:grid-cols-4 dark:border-white/[0.09] dark:bg-white/[0.08]">
        <div className="bg-white p-4 dark:bg-[#1D1D1C]">
          <div className="text-xs text-[#6B6963] dark:text-[#9B9A97]">Proposals &amp; Estimates</div>
          <div className="mt-1 font-mono text-xl font-bold tabular-nums text-[#1E1D1B] dark:text-[#F5F4F0]">
            {metrics.proposalsCount}
          </div>
          <div className="mt-0.5 text-xs text-[#787774] dark:text-[#9B9A97]">
            <span className="font-mono tabular-nums">{metrics.signedCount}</span> signed &amp; locked
          </div>
        </div>

        <div className="bg-white p-4 dark:bg-[#1D1D1C]">
          <div className="text-xs text-[#6B6963] dark:text-[#9B9A97]">Signed Value</div>
          <div className="mt-1 font-mono text-xl font-bold tabular-nums text-[#16A34A] dark:text-emerald-400">
            {formatProposalMoney(metrics.signedVolumeUsd, 'USD')}
          </div>
          <div className="mt-0.5 text-xs text-[#787774] dark:text-[#9B9A97]">
            Verified client receipts
          </div>
        </div>

        <div className="bg-white p-4 dark:bg-[#1D1D1C]">
          <div className="text-xs text-[#6B6963] dark:text-[#9B9A97]">Active Client Portals</div>
          <div className="mt-1 font-mono text-xl font-bold tabular-nums text-[#1E1D1B] dark:text-[#F5F4F0]">
            {metrics.portalsCount}
          </div>
          <div className="mt-0.5 text-xs text-[#787774] dark:text-[#9B9A97]">
            <span className="font-mono tabular-nums">{projectPages.length}</span> workspace projects
          </div>
        </div>

        <div className="bg-white p-4 dark:bg-[#1D1D1C]">
          <div className="text-xs text-[#6B6963] dark:text-[#9B9A97]">Intake &amp; Booking Links</div>
          <div className="mt-1 font-mono text-xl font-bold tabular-nums text-[#1E1D1B] dark:text-[#F5F4F0]">
            {metrics.intakeAndBookingCount}
          </div>
          <div className="mt-0.5 text-xs text-[#787774] dark:text-[#9B9A97]">
            Forms &amp; scheduling pages
          </div>
        </div>
      </div>

      {/* Filter Bar + Search */}
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Client surfaces filter"
          className="flex max-w-full items-center gap-1 overflow-x-auto rounded-lg bg-black/[0.045] p-1 dark:bg-white/[0.06]"
        >
          {(
            [
              { id: 'all', label: 'All Surfaces' },
              { id: 'proposals', label: 'Proposals & Estimates' },
              { id: 'portals', label: 'Client Portals' },
              { id: 'intake_booking', label: 'Intake & Booking' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={filterTab === tab.id}
              onClick={() => setFilterTab(tab.id)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                filterTab === tab.id
                  ? 'bg-white text-[#1E1D1B] shadow-2xs dark:bg-[#2A2A28] dark:text-[#F5F4F0]'
                  : 'text-[#6B6963] hover:text-[#1E1D1B] dark:text-[#A3A19B] dark:hover:text-[#F5F4F0]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#787774]" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter by client or project..."
            className="h-9 w-full rounded-lg border border-black/[0.09] bg-white pl-8.5 pr-3 text-xs text-[#1E1D1B] outline-none focus:border-[#2383E2] dark:border-white/[0.11] dark:bg-[#1D1D1C] dark:text-[#ECEBE8]"
          />
        </div>
      </div>

      {loading ? (
        <div className="mt-8 flex items-center gap-2 text-xs text-[#6B6963] dark:text-[#9B9A97]">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>Loading client workspace…</span>
        </div>
      ) : (
        <div className="mt-7 space-y-8">
          {/* Section 1: Proposals & Estimates */}
          {(filterTab === 'all' || filterTab === 'proposals') && (
            <section>
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-sm font-semibold text-[#1E1D1B] dark:text-[#F5F4F0]">
                  Proposals &amp; Estimates
                </h2>
                <span className="text-xs text-[#787774] dark:text-[#9B9A97]">
                  Type <code className="font-mono">/estimate</code> on any page or create one here
                </span>
              </div>

              {filteredProposals.length === 0 && unpublishedDraftProposals.length === 0 ? (
                <div className="mt-3 rounded-xl border border-black/[0.08] bg-white p-6 dark:border-white/[0.09] dark:bg-[#1D1D1C]">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <div className="text-sm font-medium text-[#1E1D1B] dark:text-[#F5F4F0]">
                        No client proposals sent yet
                      </div>
                      <p className="mt-1 text-xs text-[#6B6963] dark:text-[#A3A19B]">
                        Draft an itemized scope with optional add-ons, delivery flowchart, and
                        1-click client sign-off.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={onCreateProposalDocument}
                      className="inline-flex h-8.5 items-center gap-1.5 rounded-lg bg-[#2F2E2B] px-3.5 text-xs font-semibold text-white whitespace-nowrap shrink-0 hover:bg-[#1E1D1B] dark:bg-[#ECEBE8] dark:text-[#191918]"
                    >
                      <FileSpreadsheet className="h-3.5 w-3.5" />
                      <span>Draft First Proposal</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="mt-3 overflow-x-auto rounded-xl border border-black/[0.08] bg-white dark:border-white/[0.09] dark:bg-[#1D1D1C]">
                  <table className="w-full border-collapse text-left text-sm">
                    <thead>
                      <tr className="border-b border-black/[0.07] bg-[#FAF9F7] text-xs font-medium text-[#6B6963] dark:border-white/[0.08] dark:bg-[#232321] dark:text-[#A3A19B]">
                        <th className="py-2.5 pl-4 pr-3">Proposal</th>
                        <th className="px-3 py-2.5">Client &amp; Status</th>
                        <th className="px-3 py-2.5 text-right">Amount</th>
                        <th className="py-2.5 pl-3 pr-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-black/[0.06] dark:divide-white/[0.07]">
                      {filteredProposals.map((prop) => {
                        const totals = computeProposalTotals({
                          lineItems: prop.config.lineItems,
                          selectedOptionalIds: prop.signatureReceipt?.selectedAddOnIds ?? null,
                          discountPercent: prop.config.discountPercent,
                          taxPercent: prop.config.taxPercent,
                        });
                        const shareUrl = `${window.location.origin}/?publicProposal=${encodeURIComponent(prop.token)}`;
                        return (
                          <tr
                            key={prop.token}
                            data-testid={`clients-hub-proposal-row-${prop.token}`}
                            className="hover:bg-black/[0.015] dark:hover:bg-white/[0.02]"
                          >
                            <td className="py-3 pl-4 pr-3">
                              <div className="font-medium text-[#1E1D1B] dark:text-[#F5F4F0]">
                                {prop.config.title}
                              </div>
                              <div className="mt-0.5 flex items-center gap-1.5 text-xs text-[#787774] dark:text-[#9B9A97]">
                                <span className="font-mono tabular-nums">
                                  {prop.viewCount} views
                                </span>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono tabular-nums">
                                  Valid {prop.config.validUntilDate}
                                </span>
                              </div>
                            </td>
                            <td className="px-3 py-3 text-xs">
                              <div className="font-medium text-[#2F2E2B] dark:text-[#ECEBE8]">
                                {prop.config.clientName}
                              </div>
                              <div className="mt-0.5">
                                {prop.status === 'signed' && prop.signatureReceipt ? (
                                  <span className="font-semibold text-[#16A34A] dark:text-emerald-400">
                                    Signed by {prop.signatureReceipt.signerName}
                                  </span>
                                ) : (
                                  <span className="text-[#2383E2] dark:text-[#68B5F8]">
                                    Sent · Awaiting signature
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="px-3 py-3 text-right font-mono text-sm font-semibold tabular-nums text-[#1E1D1B] dark:text-[#F5F4F0]">
                              {formatProposalMoney(
                                prop.signatureReceipt?.acceptedTotal ?? totals.grandTotal,
                                prop.config.currency
                              )}
                            </td>
                            <td className="py-3 pl-3 pr-4">
                              <div className="flex items-center justify-end gap-1.5">
                                {prop.sourcePageId && pages[prop.sourcePageId] && (
                                  <button
                                    type="button"
                                    onClick={() => onOpenPage(prop.sourcePageId!)}
                                    className="h-7.5 rounded-md border border-black/[0.09] px-2.5 text-xs font-medium text-[#2F2E2B] whitespace-nowrap shrink-0 hover:bg-black/[0.04] dark:border-white/[0.12] dark:text-[#ECEBE8]"
                                  >
                                    Open Page
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => void handleCopyShareUrl(prop.token, shareUrl)}
                                  className="inline-flex h-7.5 items-center gap-1 rounded-md border border-black/[0.09] px-2.5 text-xs font-medium text-[#2F2E2B] whitespace-nowrap shrink-0 hover:bg-black/[0.04] dark:border-white/[0.12] dark:text-[#ECEBE8]"
                                >
                                  {copiedToken === prop.token ? (
                                    <Check className="h-3 w-3" />
                                  ) : (
                                    <Copy className="h-3 w-3" />
                                  )}
                                  <span>{copiedToken === prop.token ? 'Copied' : 'Copy Link'}</span>
                                </button>
                                <button
                                  type="button"
                                  data-testid={`clients-hub-preview-proposal-${prop.token}`}
                                  onClick={() =>
                                    window.dispatchEvent(
                                      new CustomEvent('folio:open-public-preview', {
                                        detail: { publicProposal: prop.token },
                                      })
                                    )
                                  }
                                  className="inline-flex h-7.5 items-center gap-1 rounded-md bg-[#2383E2] px-2.5 text-xs font-semibold text-white whitespace-nowrap shrink-0 hover:bg-[#1B6EC2]"
                                >
                                  <ExternalLink className="h-3 w-3" />
                                  <span>Guest View</span>
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}

                      {unpublishedDraftProposals.map((draft) => {
                        const totals = computeProposalTotals({
                          lineItems: draft.config.lineItems,
                          discountPercent: draft.config.discountPercent,
                          taxPercent: draft.config.taxPercent,
                        });
                        return (
                          <tr
                            key={`${draft.pageId}_${draft.blockId}`}
                            className="hover:bg-black/[0.015] dark:hover:bg-white/[0.02]"
                          >
                            <td className="py-3 pl-4 pr-3">
                              <div className="font-medium text-[#1E1D1B] dark:text-[#F5F4F0]">
                                {draft.config.title}
                              </div>
                              <div className="mt-0.5 text-xs text-[#787774] dark:text-[#9B9A97]">
                                On page: {draft.pageTitle}
                              </div>
                            </td>
                            <td className="px-3 py-3 text-xs text-[#6B6963] dark:text-[#A3A19B]">
                              {draft.config.clientName} · Draft
                            </td>
                            <td className="px-3 py-3 text-right font-mono text-sm font-semibold tabular-nums text-[#1E1D1B] dark:text-[#F5F4F0]">
                              {formatProposalMoney(totals.grandTotal, draft.config.currency)}
                            </td>
                            <td className="py-3 pl-3 pr-4 text-right">
                              <button
                                type="button"
                                onClick={() => onOpenPage(draft.pageId)}
                                className="inline-flex h-7.5 items-center gap-1 rounded-md border border-black/[0.1] px-3 text-xs font-medium text-[#2F2E2B] whitespace-nowrap shrink-0 hover:bg-black/[0.04] dark:border-white/[0.12] dark:text-[#ECEBE8]"
                              >
                                Edit &amp; Publish
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}

          {/* Section 2: Clean Project Client Portals */}
          {(filterTab === 'all' || filterTab === 'portals') && (
            <section>
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-sm font-semibold text-[#1E1D1B] dark:text-[#F5F4F0]">
                  Project Client Portals
                </h2>
                <span className="text-xs text-[#787774] dark:text-[#9B9A97]">
                  Curated status &amp; milestone sign-off links — internal workspace notes stay private
                </span>
              </div>

              {filteredPortals.length === 0 ? (
                <div className="mt-3 rounded-xl border border-black/[0.08] bg-white p-6 dark:border-white/[0.09] dark:bg-[#1D1D1C]">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <div className="text-sm font-medium text-[#1E1D1B] dark:text-[#F5F4F0]">
                        No client portals published yet
                      </div>
                      <p className="mt-1 text-xs text-[#6B6963] dark:text-[#A3A19B]">
                        Turn any active project into a clean read-and-approve client portal in one
                        click.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenPublishPortalModal(projectPages[0] ?? null)}
                      className="inline-flex h-8.5 items-center gap-1.5 rounded-lg bg-[#2F2E2B] px-3.5 text-xs font-semibold text-white whitespace-nowrap shrink-0 hover:bg-[#1E1D1B] dark:bg-[#ECEBE8] dark:text-[#191918]"
                    >
                      <FolderKanban className="h-3.5 w-3.5" />
                      <span>Publish Project Portal</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="mt-3 overflow-x-auto rounded-xl border border-black/[0.08] bg-white dark:border-white/[0.09] dark:bg-[#1D1D1C]">
                  <table className="w-full border-collapse text-left text-sm">
                    <thead>
                      <tr className="border-b border-black/[0.07] bg-[#FAF9F7] text-xs font-medium text-[#6B6963] dark:border-white/[0.08] dark:bg-[#232321] dark:text-[#A3A19B]">
                        <th className="py-2.5 pl-4 pr-3">Portal</th>
                        <th className="px-3 py-2.5">Progress</th>
                        <th className="px-3 py-2.5 text-right">Client Activity</th>
                        <th className="py-2.5 pl-3 pr-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-black/[0.06] dark:divide-white/[0.07]">
                      {filteredPortals.map((portal) => {
                        const prog = computeClientPortalProgress(portal.snapshot.milestones);
                        const shareUrl = `${window.location.origin}/?clientPortal=${encodeURIComponent(portal.token)}`;
                        const linkedProject = pages[portal.snapshot.projectId];
                        return (
                          <tr
                            key={portal.token}
                            data-testid={`clients-hub-portal-row-${portal.token}`}
                            className="hover:bg-black/[0.015] dark:hover:bg-white/[0.02]"
                          >
                            <td className="py-3 pl-4 pr-3">
                              <div className="font-medium text-[#1E1D1B] dark:text-[#F5F4F0]">
                                {portal.snapshot.clientTitle}
                              </div>
                              <div className="mt-0.5 flex items-center gap-1.5 text-xs text-[#787774] dark:text-[#9B9A97]">
                                <span>{portal.snapshot.clientName}</span>
                                <span aria-hidden="true">·</span>
                                <span>{portal.snapshot.statusHeadline}</span>
                              </div>
                            </td>
                            <td className="px-3 py-3 text-xs">
                              <span className="font-mono font-medium tabular-nums text-[#2F2E2B] dark:text-[#ECEBE8]">
                                {prog.completedCount}/{prog.totalCount} milestones ({prog.percentComplete}%)
                              </span>
                            </td>
                            <td className="px-3 py-3 text-right font-mono text-xs tabular-nums text-[#6B6963] dark:text-[#A3A19B]">
                              {portal.viewCount} views · {portal.feedbackItems.length} responses
                            </td>
                            <td className="py-3 pl-3 pr-4">
                              <div className="flex items-center justify-end gap-1.5">
                                {linkedProject && (
                                  <button
                                    type="button"
                                    onClick={() => onOpenPage(linkedProject.id)}
                                    className="h-7.5 rounded-md border border-black/[0.09] px-2.5 text-xs font-medium text-[#2F2E2B] whitespace-nowrap shrink-0 hover:bg-black/[0.04] dark:border-white/[0.12] dark:text-[#ECEBE8]"
                                  >
                                    Project
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => void handleCopyShareUrl(portal.token, shareUrl)}
                                  className="inline-flex h-7.5 items-center gap-1 rounded-md border border-black/[0.09] px-2.5 text-xs font-medium text-[#2F2E2B] whitespace-nowrap shrink-0 hover:bg-black/[0.04] dark:border-white/[0.12] dark:text-[#ECEBE8]"
                                >
                                  {copiedToken === portal.token ? (
                                    <Check className="h-3 w-3" />
                                  ) : (
                                    <Copy className="h-3 w-3" />
                                  )}
                                  <span>{copiedToken === portal.token ? 'Copied' : 'Copy Link'}</span>
                                </button>
                                <button
                                  type="button"
                                  data-testid={`clients-hub-preview-portal-${portal.token}`}
                                  onClick={() =>
                                    window.dispatchEvent(
                                      new CustomEvent('folio:open-public-preview', {
                                        detail: { clientPortal: portal.token },
                                      })
                                    )
                                  }
                                  className="inline-flex h-7.5 items-center gap-1 rounded-md bg-[#2383E2] px-2.5 text-xs font-semibold text-white whitespace-nowrap shrink-0 hover:bg-[#1B6EC2]"
                                >
                                  <ExternalLink className="h-3 w-3" />
                                  <span>Guest View</span>
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}

          {/* Section 3: Public Intake Forms & Scheduling Links */}
          {(filterTab === 'all' || filterTab === 'intake_booking') && (
            <section>
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-sm font-semibold text-[#1E1D1B] dark:text-[#F5F4F0]">
                  Public Intake Forms &amp; Scheduling Links
                </h2>
                <button
                  type="button"
                  onClick={onOpenBookingSetup}
                  className="inline-flex h-7.5 items-center gap-1 rounded-md border border-black/[0.09] px-2.5 text-xs font-medium text-[#2F2E2B] whitespace-nowrap shrink-0 hover:bg-black/[0.04] dark:border-white/[0.12] dark:text-[#ECEBE8]"
                >
                  <Calendar className="h-3.5 w-3.5" />
                  <span>Manage Booking Page</span>
                </button>
              </div>

              {forms.length === 0 && bookingProfiles.length === 0 ? (
                <div className="mt-3 rounded-xl border border-black/[0.08] bg-white p-5 text-xs text-[#6B6963] dark:border-white/[0.09] dark:bg-[#1D1D1C] dark:text-[#A3A19B]">
                  Share any database board as a public intake form (via <strong>Public Form</strong>{' '}
                  on a database page) or publish a focus-aware booking link in{' '}
                  <button
                    type="button"
                    onClick={onOpenBookingSetup}
                    className="font-semibold text-[#2383E2] underline underline-offset-2"
                  >
                    Meetings → Booking Link
                  </button>
                  .
                </div>
              ) : (
                <div className="mt-3 divide-y divide-black/[0.06] rounded-xl border border-black/[0.08] bg-white dark:divide-white/[0.07] dark:border-white/[0.09] dark:bg-[#1D1D1C]">
                  {forms.map((form) => {
                    const url = `${window.location.origin}/?publicForm=${encodeURIComponent(form.token)}`;
                    return (
                      <div
                        key={form.token}
                        className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm"
                      >
                        <div>
                          <div className="font-medium text-[#1E1D1B] dark:text-[#F5F4F0]">
                            {form.title}
                          </div>
                          <div className="text-xs text-[#787774] dark:text-[#9B9A97]">
                            Public Intake Form ·{' '}
                            <span className="font-mono tabular-nums">{form.fieldCount}</span> fields
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          {pages[form.databasePageId] && (
                            <button
                              type="button"
                              onClick={() => onOpenPage(form.databasePageId)}
                              className="h-7.5 rounded-md border border-black/[0.09] px-2.5 text-xs font-medium whitespace-nowrap shrink-0 hover:bg-black/[0.04] dark:border-white/[0.12]"
                            >
                              Board
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleCopyShareUrl(form.token, url)}
                            className="h-7.5 rounded-md border border-black/[0.09] px-2.5 text-xs font-medium whitespace-nowrap shrink-0 hover:bg-black/[0.04] dark:border-white/[0.12]"
                          >
                            {copiedToken === form.token ? 'Copied' : 'Copy Link'}
                          </button>
                        </div>
                      </div>
                    );
                  })}

                  {bookingProfiles.map((bp) => {
                    const url = `${window.location.origin}/?publicBooking=${encodeURIComponent(bp.token)}`;
                    return (
                      <div
                        key={bp.token}
                        className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm"
                      >
                        <div>
                          <div className="font-medium text-[#1E1D1B] dark:text-[#F5F4F0]">
                            {bp.title}
                          </div>
                          <div className="text-xs text-[#787774] dark:text-[#9B9A97]">
                            Booking Link ·{' '}
                            <span className="font-mono tabular-nums">{bp.durationMinutes} min</span>{' '}
                            slots
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleCopyShareUrl(bp.token, url)}
                            className="h-7.5 rounded-md border border-black/[0.09] px-2.5 text-xs font-medium whitespace-nowrap shrink-0 hover:bg-black/[0.04] dark:border-white/[0.12]"
                          >
                            {copiedToken === bp.token ? 'Copied' : 'Copy Link'}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              window.dispatchEvent(
                                new CustomEvent('folio:open-public-preview', {
                                  detail: { publicBooking: bp.token },
                                })
                              )
                            }
                            className="h-7.5 rounded-md bg-[#2383E2] px-2.5 text-xs font-semibold text-white whitespace-nowrap shrink-0 hover:bg-[#1B6EC2]"
                          >
                            Guest View
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}
        </div>
      )}
    </div>
  );
}
