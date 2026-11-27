import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Link2,
  Loader2,
  Lock,
  Plus,
  Printer,
  Send,
  ShieldCheck,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import type {
  NotionPage,
  ProposalEstimateBlockConfig,
  ProposalSignatureReceipt,
} from '../types/notion';
import {
  buildClientPortalDraftFromProject,
  computeClientPortalProgress,
  computeProposalTotals,
  formatProposalMoney,
  isSafePortalMediaUrl,
  type ClientPortalGuestFeedbackItem,
  type ClientPortalMilestoneItem,
  type ClientPortalMilestoneStatus,
  type SanitizedClientPortalSnapshot,
} from '../lib/clientsAndFlowchartEngine';
import { getOrCreateInMemoryOwnerKey } from './PublicFormAndBookingViews';

// ============================================================================
// 1. Standalone Guest View: Interactive Proposal, Estimate & Sign-Off
// ============================================================================

interface PublicProposalApiPayload {
  token: string;
  senderName: string;
  config: Omit<ProposalEstimateBlockConfig, 'publishedToken' | 'status' | 'signatureReceipt'>;
  status: 'sent' | 'signed';
  signatureReceipt: ProposalSignatureReceipt | null;
  updatedAt: string;
}

interface PublicProposalGuestViewProps {
  token: string;
  onExitToWorkspace: () => void;
}

export function PublicProposalGuestView({
  token,
  onExitToWorkspace,
}: PublicProposalGuestViewProps) {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [proposal, setProposal] = useState<PublicProposalApiPayload | null>(null);

  const [selectedAddOns, setSelectedAddOns] = useState<Set<string>>(new Set());
  const [signerName, setSignerName] = useState('');
  const [signerEmail, setSignerEmail] = useState('');
  const [clientNote, setClientNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [signError, setSignError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    fetch(`/api/public-proposals/${encodeURIComponent(token)}`)
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (!res.ok || !data?.proposal) {
          setLoadError(data?.error || 'This proposal link could not be found.');
          setLoading(false);
          return;
        }
        const loaded = data.proposal as PublicProposalApiPayload;
        setProposal(loaded);
        const initialOptionalIds = loaded.signatureReceipt
          ? loaded.signatureReceipt.selectedAddOnIds
          : loaded.config.lineItems
              .filter((item) => item.optional && item.selectedByDefault)
              .map((item) => item.id);
        setSelectedAddOns(new Set(initialOptionalIds));
        setLoading(false);
      })
      .catch(() => {
        if (!cancelled) {
          setLoadError('Unable to load proposal right now. Check your connection and retry.');
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [token]);

  const isSigned = Boolean(proposal?.status === 'signed' || proposal?.signatureReceipt);

  const totals = useMemo(() => {
    if (!proposal) return null;
    const activeIds = proposal.signatureReceipt
      ? proposal.signatureReceipt.selectedAddOnIds
      : Array.from(selectedAddOns);
    return computeProposalTotals({
      lineItems: proposal.config.lineItems,
      selectedOptionalIds: activeIds,
      discountPercent: proposal.config.discountPercent,
      taxPercent: proposal.config.taxPercent,
    });
  }, [proposal, selectedAddOns]);

  const handleToggleOptionalItem = (itemId: string) => {
    if (isSigned) return;
    setSelectedAddOns((prev) => {
      const next = new Set(prev);
      if (next.has(itemId)) {
        next.delete(itemId);
      } else {
        next.add(itemId);
      }
      return next;
    });
  };

  const handleSignSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!proposal || isSigned) return;
    setSubmitting(true);
    setSignError(null);

    try {
      const resp = await fetch(
        `/api/public-proposals/${encodeURIComponent(token)}/sign`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            signerName,
            signerEmail,
            clientNote,
            selectedAddOnIds: Array.from(selectedAddOns),
          }),
        }
      );
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data?.receipt) {
        setSignError(data?.error || 'Could not sign proposal. Please verify your details.');
        return;
      }
      const receipt = data.receipt as ProposalSignatureReceipt;
      setProposal((prev) =>
        prev
          ? {
              ...prev,
              status: 'signed',
              signatureReceipt: receipt,
            }
          : prev
      );
      setSelectedAddOns(new Set(receipt.selectedAddOnIds));
    } catch {
      setSignError('Network error while submitting signature. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      data-testid="public-proposal-guest-view"
      className="min-h-screen bg-[#F7F6F3] text-[#2F2E2B] dark:bg-[#141413] dark:text-[#ECEBE8] print:bg-white print:text-black"
    >
      {/* Top Bar Contract: 3 clean single-row zones, hidden on print */}
      <header className="border-b border-black/[0.07] bg-white/95 px-6 py-3.5 dark:border-white/[0.08] dark:bg-[#1C1C1B]/95 print:hidden">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-8">
          <button
            type="button"
            data-testid="public-proposal-back-btn"
            onClick={onExitToWorkspace}
            className="inline-flex items-center gap-1.5 text-sm font-semibold tracking-tight text-[#2F2E2B] whitespace-nowrap shrink-0 transition-colors hover:text-[#2383E2] dark:text-[#F1F1EF]"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Back to Folio</span>
          </button>

          <div className="hidden sm:flex items-center gap-2 text-xs text-[#6B6963] dark:text-[#9B9A97]">
            <span>Client Proposal &amp; Estimate</span>
            {proposal && (
              <>
                <span aria-hidden="true">·</span>
                <span>Prepared by {proposal.senderName}</span>
              </>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="public-proposal-print-btn"
              onClick={() => window.print()}
              className="inline-flex h-8.5 items-center gap-1.5 rounded-lg border border-black/[0.1] bg-white px-3.5 text-xs font-medium text-[#2F2E2B] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.03] dark:border-white/[0.12] dark:bg-[#262624] dark:text-[#ECEBE8]"
            >
              <Printer className="h-3.5 w-3.5" />
              <span>Save PDF</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-5 py-8 sm:px-8 sm:py-12 print:max-w-none print:p-0">
        {loading ? (
          <div className="rounded-xl border border-black/[0.07] bg-white p-10 dark:border-white/[0.08] dark:bg-[#1D1D1C]">
            <div className="flex items-center gap-2.5 text-sm text-[#6B6963] dark:text-[#9B9A97]">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Loading proposal details…</span>
            </div>
          </div>
        ) : loadError || !proposal || !totals ? (
          <div className="rounded-xl border border-black/[0.07] bg-white p-8 dark:border-white/[0.08] dark:bg-[#1D1D1C]">
            <h1 className="text-lg font-semibold text-[#2F2E2B] dark:text-[#F1F1EF]">
              Proposal unavailable
            </h1>
            <p className="mt-2 text-sm text-[#6B6963] dark:text-[#A3A19B]">
              {loadError || 'This proposal link is invalid or has expired.'}
            </p>
            <button
              type="button"
              onClick={onExitToWorkspace}
              className="mt-5 inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F2E2B] px-4 text-xs font-medium text-white whitespace-nowrap shrink-0 hover:bg-[#1E1D1B] dark:bg-[#ECEBE8] dark:text-[#191918]"
            >
              Return to workspace
            </button>
          </div>
        ) : (
          <article className="rounded-xl border border-black/[0.08] bg-white p-6 sm:p-10 dark:border-white/[0.09] dark:bg-[#1D1D1C] print:border-0 print:p-4">
            {/* Document Header + Unboxed Metadata */}
            <div className="border-b border-black/[0.07] pb-6 dark:border-white/[0.08]">
              <div className="flex flex-wrap items-center gap-2 text-xs text-[#6B6963] dark:text-[#A3A19B]">
                <span>Prepared for {proposal.config.clientName}</span>
                {proposal.config.clientOrganization && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{proposal.config.clientOrganization}</span>
                  </>
                )}
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  Valid through {proposal.config.validUntilDate}
                </span>
                <span aria-hidden="true">·</span>
                <span
                  className={
                    isSigned
                      ? 'font-semibold text-[#16A34A] dark:text-emerald-400'
                      : 'font-medium text-[#2383E2] dark:text-[#68B5F8]'
                  }
                >
                  {isSigned ? 'Signed & Locked' : 'Awaiting Client Sign-Off'}
                </span>
              </div>

              <h1 className="mt-3 max-w-2xl text-2xl font-bold tracking-tight text-[#1E1D1B] sm:text-3xl dark:text-[#F5F4F0]">
                {proposal.config.title}
              </h1>

              <p className="mt-3 max-w-2xl text-[15px] leading-relaxed text-[#52504A] dark:text-[#C5C3BD]">
                {proposal.config.scopeSummary}
              </p>
            </div>

            {/* Itemized Pricing & Interactive Optional Add-Ons */}
            <section className="mt-8">
              <div className="flex items-center justify-between gap-4">
                <h2 className="text-sm font-semibold text-[#2F2E2B] dark:text-[#ECEBE8]">
                  Scope &amp; Investment Breakdown
                </h2>
                <span className="font-mono text-xs tabular-nums text-[#787774] dark:text-[#9B9A97]">
                  Currency: {proposal.config.currency}
                </span>
              </div>

              <div className="mt-3 overflow-x-auto rounded-lg border border-black/[0.08] dark:border-white/[0.09]">
                <table className="w-full border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-black/[0.07] bg-[#FAF9F7] text-xs font-medium text-[#6B6963] dark:border-white/[0.08] dark:bg-[#232321] dark:text-[#A3A19B]">
                      <th className="py-2.5 pl-4 pr-3">Deliverable / Option</th>
                      <th className="w-20 px-3 py-2.5 text-right">Qty</th>
                      <th className="w-32 px-3 py-2.5 text-right">Unit Rate</th>
                      <th className="w-32 py-2.5 pl-3 pr-4 text-right">Line Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/[0.06] dark:divide-white/[0.07]">
                    {proposal.config.lineItems.map((item) => {
                      const isIncluded = !item.optional || selectedAddOns.has(item.id);
                      const rowAmount = item.quantity * item.unitPrice;
                      return (
                        <tr
                          key={item.id}
                          data-testid={`guest-proposal-item-${item.id}`}
                          className={`transition-colors ${
                            isIncluded
                              ? 'bg-transparent'
                              : 'bg-black/[0.015] opacity-65 dark:bg-white/[0.015]'
                          }`}
                        >
                          <td className="py-3 pl-4 pr-3">
                            {item.optional ? (
                              <label className="flex cursor-pointer items-start gap-2.5">
                                <input
                                  type="checkbox"
                                  data-testid={`guest-proposal-addon-checkbox-${item.id}`}
                                  disabled={isSigned}
                                  checked={isIncluded}
                                  onChange={() => handleToggleOptionalItem(item.id)}
                                  className="mt-0.5 h-4 w-4 rounded accent-[#2383E2]"
                                />
                                <div>
                                  <div className="font-medium text-[#2F2E2B] dark:text-[#ECEBE8]">
                                    {item.description}
                                  </div>
                                  <div className="mt-0.5 text-xs text-[#6B6963] dark:text-[#9B9A97]">
                                    Optional add-on · {isIncluded ? 'Included in total' : 'Check to include'}
                                  </div>
                                </div>
                              </label>
                            ) : (
                              <div>
                                <div className="font-medium text-[#2F2E2B] dark:text-[#ECEBE8]">
                                  {item.description}
                                </div>
                                <div className="mt-0.5 text-xs text-[#787774] dark:text-[#9B9A97]">
                                  Core scope
                                </div>
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-3 text-right font-mono text-xs tabular-nums text-[#52504A] dark:text-[#C5C3BD]">
                            {item.quantity}
                          </td>
                          <td className="px-3 py-3 text-right font-mono text-xs tabular-nums text-[#52504A] dark:text-[#C5C3BD]">
                            {formatProposalMoney(item.unitPrice, proposal.config.currency)}
                          </td>
                          <td className="py-3 pl-3 pr-4 text-right font-mono text-sm font-medium tabular-nums text-[#1E1D1B] dark:text-[#F5F4F0]">
                            {isIncluded
                              ? formatProposalMoney(rowAmount, proposal.config.currency)
                              : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Totals Summary */}
              <div className="mt-5 flex justify-end">
                <div className="w-full max-w-xs space-y-2 text-sm">
                  <div className="flex items-center justify-between text-[#6B6963] dark:text-[#A3A19B]">
                    <span>Core scope</span>
                    <span className="font-mono tabular-nums">
                      {formatProposalMoney(totals.coreSubtotal, proposal.config.currency)}
                    </span>
                  </div>
                  {proposal.config.lineItems.some((i) => i.optional) && (
                    <div className="flex items-center justify-between text-[#6B6963] dark:text-[#A3A19B]">
                      <span>Selected add-ons</span>
                      <span className="font-mono tabular-nums">
                        {formatProposalMoney(
                          totals.selectedAddOnsSubtotal,
                          proposal.config.currency
                        )}
                      </span>
                    </div>
                  )}
                  {proposal.config.discountPercent > 0 && (
                    <div className="flex items-center justify-between text-[#16A34A] dark:text-emerald-400">
                      <span>Discount ({proposal.config.discountPercent}%)</span>
                      <span className="font-mono tabular-nums">
                        -{formatProposalMoney(totals.discountAmount, proposal.config.currency)}
                      </span>
                    </div>
                  )}
                  {proposal.config.taxPercent > 0 && (
                    <div className="flex items-center justify-between text-[#6B6963] dark:text-[#A3A19B]">
                      <span>Tax ({proposal.config.taxPercent}%)</span>
                      <span className="font-mono tabular-nums">
                        {formatProposalMoney(totals.taxAmount, proposal.config.currency)}
                      </span>
                    </div>
                  )}
                  <div className="flex items-center justify-between border-t border-black/[0.1] pt-2.5 text-base font-bold text-[#1E1D1B] dark:border-white/[0.12] dark:text-[#F5F4F0]">
                    <span>Total Investment</span>
                    <span
                      data-testid="guest-proposal-grand-total"
                      className="font-mono tabular-nums"
                    >
                      {formatProposalMoney(totals.grandTotal, proposal.config.currency)}
                    </span>
                  </div>
                </div>
              </div>
            </section>

            {/* Sign-Off Form OR Immutable Signed Receipt */}
            <section className="mt-10 border-t border-black/[0.08] pt-8 dark:border-white/[0.09]">
              {isSigned && proposal.signatureReceipt ? (
                <div
                  data-testid="guest-proposal-signed-receipt"
                  className="rounded-xl border border-[#16A34A]/25 bg-[#16A34A]/[0.05] p-5 dark:border-emerald-500/30 dark:bg-emerald-950/20"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2 text-sm font-semibold text-[#15803D] dark:text-emerald-300">
                      <Lock className="h-4 w-4 shrink-0" />
                      <span>Proposal Accepted &amp; Locked</span>
                    </div>
                    <span className="font-mono text-xs tabular-nums text-[#52504A] dark:text-[#B4B3AE]">
                      Signed {new Date(proposal.signatureReceipt.signedAtIso).toLocaleString()}
                    </span>
                  </div>
                  <div className="mt-3 grid grid-cols-1 gap-3 text-xs text-[#37352F] sm:grid-cols-3 dark:text-[#E6E5E1]">
                    <div>
                      <div className="text-[#787774] dark:text-[#9B9A97]">Signed by</div>
                      <div className="mt-0.5 font-semibold">
                        {proposal.signatureReceipt.signerName}
                      </div>
                    </div>
                    <div>
                      <div className="text-[#787774] dark:text-[#9B9A97]">Receipt email</div>
                      <div className="mt-0.5 font-mono">
                        {proposal.signatureReceipt.signerEmail}
                      </div>
                    </div>
                    <div>
                      <div className="text-[#787774] dark:text-[#9B9A97]">Agreed total</div>
                      <div className="mt-0.5 font-mono font-semibold tabular-nums">
                        {formatProposalMoney(
                          proposal.signatureReceipt.acceptedTotal,
                          proposal.config.currency
                        )}
                      </div>
                    </div>
                  </div>
                  {proposal.signatureReceipt.clientNote && (
                    <p className="mt-3 border-t border-black/[0.06] pt-2.5 text-xs text-[#52504A] dark:border-white/[0.08] dark:text-[#C5C3BD]">
                      Client note: {proposal.signatureReceipt.clientNote}
                    </p>
                  )}
                </div>
              ) : (
                <form
                  onSubmit={handleSignSubmit}
                  data-testid="guest-proposal-sign-form"
                  className="space-y-4 print:hidden"
                >
                  <div>
                    <h2 className="text-base font-semibold text-[#1E1D1B] dark:text-[#F5F4F0]">
                      Accept &amp; Sign Proposal
                    </h2>
                    <p className="mt-1 text-xs text-[#6B6963] dark:text-[#A3A19B]">
                      Signing locks the selected scope and agreed total ({formatProposalMoney(
                        totals.grandTotal,
                        proposal.config.currency
                      )}) with a timestamped receipt for both sides.
                    </p>
                  </div>

                  {signError && (
                    <p
                      role="alert"
                      className="rounded-lg border border-[#DC2626]/25 bg-[#DC2626]/[0.06] px-3.5 py-2 text-xs font-medium text-[#DC2626] dark:text-red-400"
                    >
                      {signError}
                    </p>
                  )}

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <label className="block">
                      <span className="text-xs font-medium text-[#52504A] dark:text-[#C5C3BD]">
                        Your full name *
                      </span>
                      <input
                        type="text"
                        required
                        data-testid="guest-proposal-signer-name"
                        value={signerName}
                        onChange={(e) => setSignerName(e.target.value)}
                        placeholder="Alex Rivera"
                        className="mt-1 h-10 w-full rounded-lg border border-black/[0.12] bg-white px-3 text-sm text-[#1E1D1B] outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#161615] dark:text-[#F1F1EF]"
                      />
                    </label>

                    <label className="block">
                      <span className="text-xs font-medium text-[#52504A] dark:text-[#C5C3BD]">
                        Work email *
                      </span>
                      <input
                        type="email"
                        required
                        data-testid="guest-proposal-signer-email"
                        value={signerEmail}
                        onChange={(e) => setSignerEmail(e.target.value)}
                        placeholder="alex@company.com"
                        className="mt-1 h-10 w-full rounded-lg border border-black/[0.12] bg-white px-3 text-sm text-[#1E1D1B] outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#161615] dark:text-[#F1F1EF]"
                      />
                    </label>
                  </div>

                  <label className="block">
                    <span className="text-xs font-medium text-[#52504A] dark:text-[#C5C3BD]">
                      Kickoff note or PO reference (optional)
                    </span>
                    <input
                      type="text"
                      data-testid="guest-proposal-client-note"
                      value={clientNote}
                      onChange={(e) => setClientNote(e.target.value)}
                      placeholder="e.g., Ready to start Monday; PO #4021"
                      className="mt-1 h-10 w-full rounded-lg border border-black/[0.12] bg-white px-3 text-sm text-[#1E1D1B] outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#161615] dark:text-[#F1F1EF]"
                    />
                  </label>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <span className="text-xs text-[#6B6963] dark:text-[#9B9A97]">
                      Agreed total:{' '}
                      <strong className="font-mono font-semibold tabular-nums text-[#1E1D1B] dark:text-[#F5F4F0]">
                        {formatProposalMoney(totals.grandTotal, proposal.config.currency)}
                      </strong>
                    </span>

                    <button
                      type="submit"
                      data-testid="guest-proposal-submit-btn"
                      disabled={submitting}
                      className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#2383E2] px-5 text-sm font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#1B6EC2] disabled:opacity-60"
                    >
                      {submitting ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Check className="h-4 w-4" />
                      )}
                      <span>Accept &amp; Sign Proposal</span>
                    </button>
                  </div>
                </form>
              )}
            </section>
          </article>
        )}
      </main>
    </div>
  );
}

// ============================================================================
// 2. Standalone Guest View: 1-Click Clean Project Client Portal
// ============================================================================

interface PublicPortalApiPayload {
  token: string;
  hostName: string;
  snapshot: Omit<SanitizedClientPortalSnapshot, 'projectId'>;
  feedbackItems: ClientPortalGuestFeedbackItem[];
  updatedAt: string;
}

interface PublicClientPortalGuestViewProps {
  token: string;
  onExitToWorkspace: () => void;
}

export function PublicClientPortalGuestView({
  token,
  onExitToWorkspace,
}: PublicClientPortalGuestViewProps) {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [portal, setPortal] = useState<PublicPortalApiPayload | null>(null);

  const [approvingMilestoneId, setApprovingMilestoneId] = useState<string | null>(null);
  const [approveName, setApproveName] = useState('');
  const [approveEmail, setApproveEmail] = useState('');
  const [approveNote, setApproveNote] = useState('');
  const [approveBusy, setApproveBusy] = useState(false);

  const [questionName, setQuestionName] = useState('');
  const [questionEmail, setQuestionEmail] = useState('');
  const [questionBody, setQuestionBody] = useState('');
  const [questionBusy, setQuestionBusy] = useState(false);
  const [portalNotice, setPortalNotice] = useState<string | null>(null);
  const [portalError, setPortalError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    fetch(`/api/client-portals/${encodeURIComponent(token)}`)
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (!res.ok || !data?.portal) {
          setLoadError(data?.error || 'This client portal link could not be found.');
          setLoading(false);
          return;
        }
        setPortal(data.portal as PublicPortalApiPayload);
        setLoading(false);
      })
      .catch(() => {
        if (!cancelled) {
          setLoadError('Unable to connect to client portal right now.');
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  const progress = useMemo(
    () => computeClientPortalProgress(portal?.snapshot.milestones || []),
    [portal?.snapshot.milestones]
  );

  const handleApproveMilestoneSubmit = async (e: React.FormEvent, milestoneId: string) => {
    e.preventDefault();
    setApproveBusy(true);
    setPortalError(null);
    setPortalNotice(null);

    try {
      const resp = await fetch(
        `/api/client-portals/${encodeURIComponent(token)}/respond`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            kind: 'approve_milestone',
            milestoneId,
            authorName: approveName,
            authorEmail: approveEmail,
            message: approveNote,
          }),
        }
      );
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data?.snapshot) {
        setPortalError(data?.error || 'Could not record milestone approval.');
        return;
      }
      setPortal((prev) =>
        prev
          ? {
              ...prev,
              snapshot: data.snapshot,
              feedbackItems: data.item ? [...prev.feedbackItems, data.item] : prev.feedbackItems,
            }
          : prev
      );
      setApprovingMilestoneId(null);
      setApproveNote('');
      setPortalNotice('Milestone approved and sent to project workspace.');
    } catch {
      setPortalError('Network error while recording approval.');
    } finally {
      setApproveBusy(false);
    }
  };

  const handleAskQuestionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setQuestionBusy(true);
    setPortalError(null);
    setPortalNotice(null);

    try {
      const resp = await fetch(
        `/api/client-portals/${encodeURIComponent(token)}/respond`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            kind: 'ask_question',
            authorName: questionName,
            authorEmail: questionEmail,
            message: questionBody,
          }),
        }
      );
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data?.item) {
        setPortalError(data?.error || 'Could not send question.');
        return;
      }
      setPortal((prev) =>
        prev
          ? {
              ...prev,
              feedbackItems: [...prev.feedbackItems, data.item as ClientPortalGuestFeedbackItem],
            }
          : prev
      );
      setQuestionBody('');
      setPortalNotice('Your note was delivered straight to the project team.');
    } catch {
      setPortalError('Network error while sending message.');
    } finally {
      setQuestionBusy(false);
    }
  };

  return (
    <div
      data-testid="public-client-portal-guest-view"
      className="min-h-screen bg-[#F7F6F3] text-[#2F2E2B] dark:bg-[#141413] dark:text-[#ECEBE8]"
    >
      {/* Top Bar Contract: 3 clean single-row zones */}
      <header className="border-b border-black/[0.07] bg-white/95 px-6 py-3.5 dark:border-white/[0.08] dark:bg-[#1C1C1B]/95">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-8">
          <button
            type="button"
            data-testid="public-portal-back-btn"
            onClick={onExitToWorkspace}
            className="inline-flex items-center gap-1.5 text-sm font-semibold tracking-tight text-[#2F2E2B] whitespace-nowrap shrink-0 transition-colors hover:text-[#2383E2] dark:text-[#F1F1EF]"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Back to Folio</span>
          </button>

          <div className="hidden sm:flex items-center gap-2 text-xs text-[#6B6963] dark:text-[#9B9A97]">
            <span>Client Project Portal</span>
            {portal && (
              <>
                <span aria-hidden="true">·</span>
                <span>Hosted by {portal.hostName}</span>
              </>
            )}
          </div>

          <a
            href="#portal-question-form"
            className="inline-flex h-8.5 items-center rounded-lg bg-[#2F2E2B] px-3.5 text-xs font-medium text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#1E1D1B] dark:bg-[#ECEBE8] dark:text-[#191918]"
          >
            Send Note
          </a>
        </div>
      </header>

      <main className="mx-auto max-w-4xl space-y-8 px-5 py-8 sm:px-8 sm:py-12">
        {loading ? (
          <div className="rounded-xl border border-black/[0.07] bg-white p-10 dark:border-white/[0.08] dark:bg-[#1D1D1C]">
            <div className="flex items-center gap-2.5 text-sm text-[#6B6963] dark:text-[#9B9A97]">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Loading client portal…</span>
            </div>
          </div>
        ) : loadError || !portal ? (
          <div className="rounded-xl border border-black/[0.07] bg-white p-8 dark:border-white/[0.08] dark:bg-[#1D1D1C]">
            <h1 className="text-lg font-semibold">Client portal unavailable</h1>
            <p className="mt-2 text-sm text-[#6B6963] dark:text-[#A3A19B]">
              {loadError || 'This client portal link is not active.'}
            </p>
          </div>
        ) : (
          <>
            {/* Overview Header + Progress Strip */}
            <section className="rounded-xl border border-black/[0.08] bg-white p-6 sm:p-8 dark:border-white/[0.09] dark:bg-[#1D1D1C]">
              <div className="flex flex-wrap items-center gap-2 text-xs text-[#6B6963] dark:text-[#A3A19B]">
                <span>{portal.snapshot.clientName}</span>
                <span aria-hidden="true">·</span>
                <span className="font-semibold text-[#16A34A] dark:text-emerald-400">
                  {portal.snapshot.statusHeadline}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {progress.completedCount} of {progress.totalCount} milestones complete (
                  {progress.percentComplete}%)
                </span>
              </div>

              <h1 className="mt-2.5 max-w-2xl text-2xl font-bold tracking-tight text-[#1E1D1B] sm:text-3xl dark:text-[#F5F4F0]">
                {portal.snapshot.clientTitle}
              </h1>

              <p className="mt-2.5 max-w-2xl text-[15px] leading-relaxed text-[#52504A] dark:text-[#C5C3BD]">
                {portal.snapshot.welcomeNote}
              </p>

              {/* Progress bar */}
              <div className="mt-6">
                <div className="h-2 w-full overflow-hidden rounded-full bg-black/[0.06] dark:bg-white/[0.08]">
                  <div
                    className="h-full rounded-full bg-[#16A34A] transition-opacity"
                    style={{ width: `${progress.percentComplete}%` }}
                  />
                </div>
              </div>
            </section>

            {portalNotice && (
              <div
                role="status"
                className="rounded-lg border border-[#16A34A]/25 bg-[#16A34A]/[0.06] px-4 py-2.5 text-xs font-medium text-[#15803D] dark:text-emerald-300"
              >
                {portalNotice}
              </div>
            )}

            {portalError && (
              <div
                role="alert"
                className="rounded-lg border border-[#DC2626]/25 bg-[#DC2626]/[0.06] px-4 py-2.5 text-xs font-medium text-[#DC2626] dark:text-red-400"
              >
                {portalError}
              </div>
            )}

            {/* Curated Milestones & Client Approvals */}
            <section className="rounded-xl border border-black/[0.08] bg-white p-6 sm:p-8 dark:border-white/[0.09] dark:bg-[#1D1D1C]">
              <div className="flex items-center justify-between gap-4 border-b border-black/[0.07] pb-4 dark:border-white/[0.08]">
                <h2 className="text-base font-semibold text-[#1E1D1B] dark:text-[#F5F4F0]">
                  Project Milestones &amp; Sign-Offs
                </h2>
                {progress.awaitingApprovalCount > 0 && (
                  <span className="font-mono text-xs font-medium tabular-nums text-[#D97706] dark:text-amber-400">
                    {progress.awaitingApprovalCount} awaiting your review
                  </span>
                )}
              </div>

              <div className="divide-y divide-black/[0.06] dark:divide-white/[0.07]">
                {portal.snapshot.milestones.map((m) => {
                  const isDone = m.status === 'completed' || Boolean(m.approvedAtIso);
                  const canApprove =
                    !isDone && (m.requiresApproval || m.status === 'awaiting_approval');
                  const statusText = m.approvedAtIso
                    ? `Approved by ${m.approvedBy || 'Client'}`
                    : m.status === 'completed'
                      ? 'Completed'
                      : m.status === 'awaiting_approval'
                        ? 'Ready for approval'
                        : m.status === 'in_progress'
                          ? 'In progress'
                          : 'Upcoming';

                  return (
                    <div
                      key={m.id}
                      data-testid={`portal-milestone-row-${m.id}`}
                      className="py-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            {isDone ? (
                              <CheckCircle2 className="h-4 w-4 shrink-0 text-[#16A34A] dark:text-emerald-400" />
                            ) : (
                              <span className="inline-block h-3.5 w-3.5 shrink-0 rounded-full border-2 border-[#787774] dark:border-[#9B9A97]" />
                            )}
                            <span
                              className={`text-sm font-medium ${
                                isDone
                                  ? 'text-[#52504A] dark:text-[#B4B3AE]'
                                  : 'text-[#1E1D1B] dark:text-[#F5F4F0]'
                              }`}
                            >
                              {m.title}
                            </span>
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-2 pl-6 text-xs text-[#6B6963] dark:text-[#9B9A97]">
                            <span>{statusText}</span>
                            {m.dueLabel && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono tabular-nums">Target {m.dueLabel}</span>
                              </>
                            )}
                          </div>
                        </div>

                        {canApprove && approvingMilestoneId !== m.id && (
                          <button
                            type="button"
                            data-testid={`portal-approve-milestone-btn-${m.id}`}
                            onClick={() => setApprovingMilestoneId(m.id)}
                            className="inline-flex h-8.5 items-center gap-1.5 rounded-lg bg-[#2383E2] px-3.5 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#1B6EC2]"
                          >
                            <Check className="h-3.5 w-3.5" />
                            <span>Approve Milestone</span>
                          </button>
                        )}
                      </div>

                      {approvingMilestoneId === m.id && (
                        <form
                          onSubmit={(e) => handleApproveMilestoneSubmit(e, m.id)}
                          data-testid={`portal-approve-form-${m.id}`}
                          className="mt-3 rounded-lg border border-black/[0.08] bg-[#FAF9F7] p-4 dark:border-white/[0.1] dark:bg-[#232321]"
                        >
                          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                            <input
                              type="text"
                              required
                              data-testid="portal-approve-name-input"
                              value={approveName}
                              onChange={(e) => setApproveName(e.target.value)}
                              placeholder="Your name *"
                              className="h-9 rounded-lg border border-black/[0.12] bg-white px-3 text-xs text-[#1E1D1B] outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#161615] dark:text-[#F1F1EF]"
                            />
                            <input
                              type="email"
                              required
                              data-testid="portal-approve-email-input"
                              value={approveEmail}
                              onChange={(e) => setApproveEmail(e.target.value)}
                              placeholder="Your email *"
                              className="h-9 rounded-lg border border-black/[0.12] bg-white px-3 text-xs text-[#1E1D1B] outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#161615] dark:text-[#F1F1EF]"
                            />
                          </div>
                          <input
                            type="text"
                            value={approveNote}
                            onChange={(e) => setApproveNote(e.target.value)}
                            placeholder="Optional approval comment..."
                            className="mt-2.5 h-9 w-full rounded-lg border border-black/[0.12] bg-white px-3 text-xs text-[#1E1D1B] outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#161615] dark:text-[#F1F1EF]"
                          />
                          <div className="mt-3 flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setApprovingMilestoneId(null)}
                              className="h-8 rounded-lg px-3 text-xs font-medium text-[#6B6963] whitespace-nowrap shrink-0 hover:bg-black/[0.05] dark:text-[#A3A19B]"
                            >
                              Cancel
                            </button>
                            <button
                              type="submit"
                              data-testid="portal-confirm-approve-btn"
                              disabled={approveBusy}
                              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#16A34A] px-3.5 text-xs font-semibold text-white whitespace-nowrap shrink-0 hover:bg-[#15803D] disabled:opacity-60"
                            >
                              {approveBusy ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Check className="h-3.5 w-3.5" />
                              )}
                              <span>Confirm Approval</span>
                            </button>
                          </div>
                        </form>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Shared Walkthrough Clips (Only rendered when present & verified safe) */}
            {portal.snapshot.walkthroughs.length > 0 && (
              <section className="rounded-xl border border-black/[0.08] bg-white p-6 sm:p-8 dark:border-white/[0.09] dark:bg-[#1D1D1C]">
                <div className="flex items-center gap-2 border-b border-black/[0.07] pb-4 dark:border-white/[0.08]">
                  <Video className="h-4 w-4 text-[#2383E2]" />
                  <h2 className="text-base font-semibold text-[#1E1D1B] dark:text-[#F5F4F0]">
                    Recorded Walkthroughs
                  </h2>
                </div>
                <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                  {portal.snapshot.walkthroughs
                    .filter((clip) => isSafePortalMediaUrl(clip.mediaUrl))
                    .map((clip) => (
                      <div
                        key={clip.id}
                        className="rounded-lg border border-black/[0.08] p-4 dark:border-white/[0.09]"
                      >
                        <div className="text-sm font-medium text-[#1E1D1B] dark:text-[#F5F4F0]">
                          {clip.title}
                        </div>
                        {clip.caption && (
                          <p className="mt-1 text-xs text-[#6B6963] dark:text-[#9B9A97]">
                            {clip.caption}
                          </p>
                        )}
                        <div className="mt-3">
                          {clip.mediaKind === 'video' ? (
                            <video
                              controls
                              preload="metadata"
                              src={clip.mediaUrl}
                              className="w-full rounded-md bg-black"
                            />
                          ) : (
                            <audio controls preload="metadata" src={clip.mediaUrl} className="w-full" />
                          )}
                        </div>
                      </div>
                    ))}
                </div>
              </section>
            )}

            {/* Client Question / Feedback Form */}
            <section
              id="portal-question-form"
              className="rounded-xl border border-black/[0.08] bg-white p-6 sm:p-8 dark:border-white/[0.09] dark:bg-[#1D1D1C]"
            >
              <h2 className="text-base font-semibold text-[#1E1D1B] dark:text-[#F5F4F0]">
                Ask a Question or Share Feedback
              </h2>
              <p className="mt-1 text-xs text-[#6B6963] dark:text-[#A3A19B]">
                Notes submitted here go directly into the project workspace without email threads.
              </p>

              <form onSubmit={handleAskQuestionSubmit} className="mt-4 space-y-3.5">
                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                  <input
                    type="text"
                    required
                    value={questionName}
                    onChange={(e) => setQuestionName(e.target.value)}
                    placeholder="Your name *"
                    className="h-10 rounded-lg border border-black/[0.12] bg-white px-3 text-sm text-[#1E1D1B] outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#161615] dark:text-[#F1F1EF]"
                  />
                  <input
                    type="email"
                    required
                    value={questionEmail}
                    onChange={(e) => setQuestionEmail(e.target.value)}
                    placeholder="Your email *"
                    className="h-10 rounded-lg border border-black/[0.12] bg-white px-3 text-sm text-[#1E1D1B] outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#161615] dark:text-[#F1F1EF]"
                  />
                </div>
                <textarea
                  rows={3}
                  required
                  value={questionBody}
                  onChange={(e) => setQuestionBody(e.target.value)}
                  placeholder="Share feedback, questions, or next-step notes..."
                  className="w-full rounded-lg border border-black/[0.12] bg-white p-3 text-sm text-[#1E1D1B] outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#161615] dark:text-[#F1F1EF]"
                />
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={questionBusy}
                    className="inline-flex h-9.5 items-center gap-1.5 rounded-lg bg-[#2F2E2B] px-4 text-xs font-semibold text-white whitespace-nowrap shrink-0 hover:bg-[#1E1D1B] disabled:opacity-60 dark:bg-[#ECEBE8] dark:text-[#191918]"
                  >
                    {questionBusy ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Send className="h-3.5 w-3.5" />
                    )}
                    <span>Send to Project Team</span>
                  </button>
                </div>
              </form>
            </section>
          </>
        )}
      </main>
    </div>
  );
}

// ============================================================================
// 3. Owner Modal: Publish 1-Click Clean Client Portal for a Project
// ============================================================================

interface ClientPortalPublishModalProps {
  isOpen: boolean;
  initialProjectPage?: NotionPage | null;
  projects: NotionPage[];
  hostName: string;
  authToken?: string | null;
  onClose: () => void;
  onPublished?: (token: string) => void;
}

export function ClientPortalPublishModal({
  isOpen,
  initialProjectPage = null,
  projects,
  hostName,
  authToken = null,
  onClose,
  onPublished,
}: ClientPortalPublishModalProps) {
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');
  const [clientTitle, setClientTitle] = useState('');
  const [clientName, setClientName] = useState('Client Team');
  const [statusHeadline, setStatusHeadline] = useState('On Track');
  const [welcomeNote, setWelcomeNote] = useState('');
  const [milestones, setMilestones] = useState<ClientPortalMilestoneItem[]>([]);
  const [publishedToken, setPublishedToken] = useState<string | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadDraftFromPage = useCallback((proj: NotionPage) => {
    const draft = buildClientPortalDraftFromProject(proj);
    setSelectedProjectId(proj.id);
    setClientTitle(draft.clientTitle);
    setClientName(draft.clientName);
    setStatusHeadline(draft.statusHeadline);
    setWelcomeNote(draft.welcomeNote);
    setMilestones(draft.milestones);
    setPublishedToken(null);
    setErrorMsg(null);
  }, []);

  const lastInitializedKeyRef = React.useRef<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      lastInitializedKeyRef.current = null;
      return;
    }
    const target = initialProjectPage || projects[0] || null;
    const initKey = `${initialProjectPage?.id || 'first'}:${target?.id || 'none'}`;
    if (target && lastInitializedKeyRef.current !== initKey) {
      lastInitializedKeyRef.current = initKey;
      loadDraftFromPage(target);
    }
  }, [initialProjectPage, isOpen, loadDraftFromPage, projects]);

  if (!isOpen) return null;

  const activeProject =
    projects.find((p) => p.id === selectedProjectId) || initialProjectPage || null;

  const shareUrl = publishedToken
    ? `${window.location.origin}/?clientPortal=${encodeURIComponent(publishedToken)}`
    : '';

  const handlePublish = async () => {
    if (!activeProject) {
      setErrorMsg('Create or select a project first.');
      return;
    }
    setPublishing(true);
    setErrorMsg(null);

    try {
      const baseDraft = buildClientPortalDraftFromProject(activeProject);
      const resp = await fetch('/api/client-portals/publish', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-folio-owner-key': getOrCreateInMemoryOwnerKey(),
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          existingToken: publishedToken || undefined,
          hostName,
          snapshot: {
            projectId: activeProject.id,
            clientTitle,
            clientName,
            statusHeadline,
            welcomeNote,
            milestones,
            walkthroughs: baseDraft.walkthroughs,
          },
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data?.portal?.token) {
        setErrorMsg(data?.error || 'Could not publish client portal.');
        return;
      }
      const nextToken = String(data.portal.token);
      setPublishedToken(nextToken);
      onPublished?.(nextToken);
    } catch {
      setErrorMsg('Network error while publishing client portal.');
    } finally {
      setPublishing(false);
    }
  };

  const handleCopy = async () => {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard restriction
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Publish Client Portal"
      data-testid="client-portal-publish-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
    >
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-black/[0.08] bg-white p-6 shadow-xl dark:border-white/[0.1] dark:bg-[#1E1E1D]">
        <div className="flex items-start justify-between gap-4 border-b border-black/[0.07] pb-4 dark:border-white/[0.08]">
          <div>
            <h2 className="text-lg font-semibold text-[#1E1D1B] dark:text-[#F5F4F0]">
              Publish Clean Client Portal
            </h2>
            <p className="mt-1 text-xs text-[#6B6963] dark:text-[#A3A19B]">
              Shares only the curated milestones and walkthrough clips below — private workspace
              notes, tasks, and internal discussions never leave Folio.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#6B6963] hover:bg-black/[0.05] dark:text-[#A3A19B] dark:hover:bg-white/[0.07]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-5 space-y-4">
          {projects.length > 1 && (
            <label className="block">
              <span className="text-xs font-medium text-[#52504A] dark:text-[#C5C3BD]">
                Source project
              </span>
              <select
                value={selectedProjectId}
                onChange={(e) => {
                  const chosen = projects.find((p) => p.id === e.target.value);
                  if (chosen) loadDraftFromPage(chosen);
                }}
                className="mt-1 h-9.5 w-full rounded-lg border border-black/[0.12] bg-white px-3 text-sm text-[#1E1D1B] outline-none dark:border-white/[0.14] dark:bg-[#161615] dark:text-[#F1F1EF]"
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title || 'Untitled Project'}
                  </option>
                ))}
              </select>
            </label>
          )}

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
            <label className="block sm:col-span-2">
              <span className="text-xs font-medium text-[#52504A] dark:text-[#C5C3BD]">
                Portal headline
              </span>
              <input
                type="text"
                data-testid="portal-modal-title-input"
                value={clientTitle}
                onChange={(e) => setClientTitle(e.target.value)}
                className="mt-1 h-9.5 w-full rounded-lg border border-black/[0.12] bg-white px-3 text-sm text-[#1E1D1B] outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#161615] dark:text-[#F1F1EF]"
              />
            </label>

            <label className="block">
              <span className="text-xs font-medium text-[#52504A] dark:text-[#C5C3BD]">
                Client name
              </span>
              <input
                type="text"
                value={clientName}
                onChange={(e) => setClientName(e.target.value)}
                className="mt-1 h-9.5 w-full rounded-lg border border-black/[0.12] bg-white px-3 text-sm text-[#1E1D1B] outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#161615] dark:text-[#F1F1EF]"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
            <label className="block">
              <span className="text-xs font-medium text-[#52504A] dark:text-[#C5C3BD]">
                Status label
              </span>
              <select
                value={statusHeadline}
                onChange={(e) => setStatusHeadline(e.target.value)}
                className="mt-1 h-9.5 w-full rounded-lg border border-black/[0.12] bg-white px-3 text-sm text-[#1E1D1B] outline-none dark:border-white/[0.14] dark:bg-[#161615] dark:text-[#F1F1EF]"
              >
                <option value="On Track">On Track</option>
                <option value="Ready for Review">Ready for Review</option>
                <option value="In Delivery">In Delivery</option>
                <option value="Completed">Completed</option>
              </select>
            </label>

            <label className="block sm:col-span-2">
              <span className="text-xs font-medium text-[#52504A] dark:text-[#C5C3BD]">
                Welcome summary for client
              </span>
              <input
                type="text"
                value={welcomeNote}
                onChange={(e) => setWelcomeNote(e.target.value)}
                className="mt-1 h-9.5 w-full rounded-lg border border-black/[0.12] bg-white px-3 text-sm text-[#1E1D1B] outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#161615] dark:text-[#F1F1EF]"
              />
            </label>
          </div>

          {/* Curated Milestones Editor */}
          <div>
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#2F2E2B] dark:text-[#ECEBE8]">
                Client-Visible Milestones ({milestones.length})
              </span>
              <button
                type="button"
                onClick={() =>
                  setMilestones((prev) => [
                    ...prev,
                    {
                      id: `ms_${Date.now().toString(36)}`,
                      title: 'New deliverable milestone',
                      status: 'awaiting_approval',
                      requiresApproval: true,
                      approvedAtIso: null,
                      approvedBy: null,
                    },
                  ])
                }
                className="inline-flex h-7.5 items-center gap-1 rounded-lg border border-black/[0.1] px-2.5 text-xs font-medium text-[#2F2E2B] whitespace-nowrap shrink-0 hover:bg-black/[0.04] dark:border-white/[0.12] dark:text-[#ECEBE8]"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add Milestone</span>
              </button>
            </div>

            <div className="mt-2 space-y-2">
              {milestones.map((m, idx) => (
                <div
                  key={m.id}
                  className="flex flex-wrap items-center gap-2 rounded-lg border border-black/[0.08] bg-[#FAF9F7] p-2.5 dark:border-white/[0.09] dark:bg-[#232321]"
                >
                  <input
                    type="text"
                    value={m.title}
                    onChange={(e) =>
                      setMilestones((prev) =>
                        prev.map((item, i) =>
                          i === idx ? { ...item, title: e.target.value } : item
                        )
                      )
                    }
                    className="h-8 min-w-[180px] flex-1 rounded border border-black/[0.1] bg-white px-2.5 text-xs text-[#1E1D1B] outline-none dark:border-white/[0.12] dark:bg-[#161615] dark:text-[#F1F1EF]"
                  />

                  <select
                    value={m.status}
                    onChange={(e) =>
                      setMilestones((prev) =>
                        prev.map((item, i) =>
                          i === idx
                            ? {
                                ...item,
                                status: e.target.value as ClientPortalMilestoneStatus,
                              }
                            : item
                        )
                      )
                    }
                    className="h-8 rounded border border-black/[0.1] bg-white px-2 text-xs text-[#1E1D1B] outline-none dark:border-white/[0.12] dark:bg-[#161615] dark:text-[#F1F1EF]"
                  >
                    <option value="completed">Completed</option>
                    <option value="awaiting_approval">Awaiting Approval</option>
                    <option value="in_progress">In Progress</option>
                    <option value="upcoming">Upcoming</option>
                  </select>

                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-[#52504A] whitespace-nowrap shrink-0 dark:text-[#C5C3BD]">
                    <input
                      type="checkbox"
                      checked={m.requiresApproval}
                      onChange={(e) =>
                        setMilestones((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, requiresApproval: e.target.checked } : item
                          )
                        )
                      }
                      className="h-3.5 w-3.5 accent-[#2383E2]"
                    />
                    <span>Sign-off button</span>
                  </label>

                  {milestones.length > 1 && (
                    <button
                      type="button"
                      aria-label="Remove milestone"
                      onClick={() =>
                        setMilestones((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded text-[#787774] hover:bg-black/[0.06] hover:text-[#DC2626]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          {errorMsg && (
            <p
              role="alert"
              className="rounded-lg border border-[#DC2626]/25 bg-[#DC2626]/[0.06] px-3 py-2 text-xs font-medium text-[#DC2626] dark:text-red-400"
            >
              {errorMsg}
            </p>
          )}

          {publishedToken && shareUrl && (
            <div
              data-testid="client-portal-published-banner"
              className="rounded-xl border border-[#16A34A]/25 bg-[#16A34A]/[0.06] p-3.5 dark:border-emerald-500/30 dark:bg-emerald-950/20"
            >
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#15803D] dark:text-emerald-300">
                <ShieldCheck className="h-4 w-4 shrink-0" />
                <span>Client portal live — private workspace notes excluded</span>
              </div>
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={shareUrl}
                  className="h-8.5 min-w-[200px] flex-1 rounded-lg border border-black/[0.1] bg-white px-2.5 font-mono text-xs text-[#2F2E2B] dark:border-white/[0.12] dark:bg-[#161615] dark:text-[#ECEBE8]"
                />
                <button
                  type="button"
                  onClick={handleCopy}
                  className="inline-flex h-8.5 items-center gap-1.5 rounded-lg border border-black/[0.1] bg-white px-3 text-xs font-medium text-[#2F2E2B] whitespace-nowrap shrink-0 hover:bg-black/[0.03] dark:border-white/[0.14] dark:bg-[#262624] dark:text-[#ECEBE8]"
                >
                  {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  <span>{copied ? 'Copied' : 'Copy Link'}</span>
                </button>
                <button
                  type="button"
                  data-testid="client-portal-open-guest-preview-btn"
                  onClick={() => {
                    onClose();
                    window.dispatchEvent(
                      new CustomEvent('folio:open-public-preview', {
                        detail: { clientPortal: publishedToken },
                      })
                    );
                  }}
                  className="inline-flex h-8.5 items-center gap-1.5 rounded-lg bg-[#2383E2] px-3.5 text-xs font-semibold text-white whitespace-nowrap shrink-0 hover:bg-[#1B6EC2]"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>Preview Portal</span>
                </button>
              </div>
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 border-t border-black/[0.07] pt-4 dark:border-white/[0.08]">
            <button
              type="button"
              onClick={onClose}
              className="h-9 rounded-lg px-3.5 text-xs font-medium text-[#6B6963] whitespace-nowrap shrink-0 hover:bg-black/[0.04] dark:text-[#A3A19B]"
            >
              Close
            </button>
            <button
              type="button"
              data-testid="client-portal-publish-submit-btn"
              disabled={publishing}
              onClick={handlePublish}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F2E2B] px-4 text-xs font-semibold text-white whitespace-nowrap shrink-0 hover:bg-[#1E1D1B] disabled:opacity-60 dark:bg-[#ECEBE8] dark:text-[#191918]"
            >
              {publishing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Link2 className="h-3.5 w-3.5" />
              )}
              <span>{publishedToken ? 'Update Portal Snapshot' : 'Publish Client Portal'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
