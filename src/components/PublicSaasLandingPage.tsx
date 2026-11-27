import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  ArrowUpCircle,
  Calculator,
  Check,
  CheckCircle2,
  Copy,
  Download,
  HardDriveDownload,
  KeyRound,
  Loader2,
  Lock,
  Play,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import { COMPETITOR_TOOLS_CATALOG, type SaasPlanTierId } from '../lib/saasSwitchingEngine';
import {
  calculateLaunchOwnershipSavings,
  CURRENT_FOLIO_VERSION,
  LAUNCH_LICENSE_EDITIONS,
  type LaunchLicenseEditionId,
} from '../lib/selfHostedReleaseEngine';

interface PublicSaasLandingPageProps {
  darkMode: boolean;
  publicDemoMode?: boolean;
  accountCount?: number;
  onLaunchSandbox: () => void;
  onOpenAuth: (
    mode: 'login' | 'register',
    selectedPlan?: SaasPlanTierId,
    cadence?: 'monthly' | 'annual'
  ) => void;
  onOpenTrustCenter: () => void;
  onLaunchImporterInSandbox: () => void;
}

const HERO_IMAGE_SRC = '/src/assets/images/hero_agency_workspace_1795721818039.jpg';
const CASE_CONSULTANCY_SRC = '/src/assets/images/case_study_consultancy_1795721819702.jpg';
const CASE_STUDIO_SRC = '/src/assets/images/case_study_design_studio_1795721820911.jpg';

export function PublicSaasLandingPage({
  publicDemoMode = false,
  accountCount = 0,
  onLaunchSandbox,
  onOpenAuth,
  onOpenTrustCenter,
  onLaunchImporterInSandbox,
}: PublicSaasLandingPageProps) {
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [case1ImgFailed, setCase1ImgFailed] = useState(false);
  const [case2ImgFailed, setCase2ImgFailed] = useState(false);

  // Interactive Launch Ownership Savings Calculator State
  const [selectedToolIds, setSelectedToolIds] = useState<string[]>([
    'notion',
    'sunsama',
    'calendly',
  ]);
  const [seats, setSeats] = useState<number>(1);

  // Launch License Checkout & Download Modal State
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [selectedEdition, setSelectedEdition] =
    useState<LaunchLicenseEditionId>('personal_launch');
  const [buyerEmail, setBuyerEmail] = useState('');
  const [checkoutBusy, setCheckoutBusy] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [issuedLicenseKey, setIssuedLicenseKey] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);

  const savings = useMemo(
    () =>
      calculateLaunchOwnershipSavings({
        selectedToolIds,
        seats,
      }),
    [seats, selectedToolIds]
  );

  // Handle post-Stripe return (`?purchased=1&session_id=cs_...`)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const sessionId = params.get('session_id');
    const editionParam = params.get('edition');
    if (editionParam === 'personal_launch' || editionParam === 'pro_studio_launch') {
      setSelectedEdition(editionParam);
    }
    if (params.get('purchased') === '1' && sessionId) {
      setCheckoutOpen(true);
      setCheckoutBusy(true);
      fetch(`/api/public/verify-purchase?session_id=${encodeURIComponent(sessionId)}`)
        .then(async (r) => {
          const data = (await r.json().catch(() => ({}))) as {
            ok?: boolean;
            licenseKey?: string;
            buyerEmail?: string;
            editionId?: string;
            error?: string;
          };
          if (r.ok && data.ok && data.licenseKey) {
            setIssuedLicenseKey(data.licenseKey);
            if (data.buyerEmail) setBuyerEmail(data.buyerEmail);
            if (
              data.editionId === 'personal_launch' ||
              data.editionId === 'pro_studio_launch'
            ) {
              setSelectedEdition(data.editionId);
            }
          } else {
            setCheckoutError(data.error || 'Could not verify payment session.');
          }
        })
        .catch(() => {
          setCheckoutError('Network error while verifying your purchase.');
        })
        .finally(() => {
          setCheckoutBusy(false);
        });
    }
  }, []);

  useEffect(() => {
    if (!checkoutOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setCheckoutOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [checkoutOpen]);

  const toggleCompetitorTool = (id: string) => {
    setSelectedToolIds((prev) =>
      prev.includes(id)
        ? prev.length > 1
          ? prev.filter((item) => item !== id)
          : prev
        : [...prev, id]
    );
  };

  const openCheckoutForEdition = (editionId: LaunchLicenseEditionId) => {
    setSelectedEdition(editionId);
    setCheckoutError(null);
    setIssuedLicenseKey(null);
    setCheckoutOpen(true);
  };

  const handleCheckoutSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setCheckoutError(null);
    const cleanEmail = buyerEmail.trim();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setCheckoutError('Enter a valid email address so we can issue your perpetual license key.');
      return;
    }

    setCheckoutBusy(true);
    try {
      const resp = await fetch('/api/public/checkout-license', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          editionId: selectedEdition,
          email: cleanEmail,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        mode?: 'stripe_redirect' | 'local_eval_issued';
        checkoutUrl?: string;
        licenseKey?: string;
        error?: string;
      };
      if (!resp.ok || !data.ok) {
        setCheckoutError(data.error || 'Could not start license checkout.');
        return;
      }
      if (data.mode === 'stripe_redirect' && data.checkoutUrl) {
        window.location.assign(data.checkoutUrl);
        return;
      }
      if (data.licenseKey) {
        setIssuedLicenseKey(data.licenseKey);
      }
    } catch {
      setCheckoutError('Could not connect to checkout service.');
    } finally {
      setCheckoutBusy(false);
    }
  };

  const handleCopyLicenseKey = () => {
    if (!issuedLicenseKey) return;
    navigator.clipboard?.writeText(issuedLicenseKey).catch(() => {});
    setCopiedKey(true);
    setTimeout(() => setCopiedKey(false), 2000);
  };

  return (
    <div
      data-testid="public-saas-landing-page"
      className="min-h-screen w-full bg-[#FAFAFA] text-[#141413] selection:bg-[#1E40AF]/15 dark:bg-[#0E0E0D] dark:text-[#F3F2EE]"
    >
      {/* Strict 3-Zone Top Bar Contract (56px height = 6.6% of 844px mobile viewport) */}
      <header
        data-testid="landing-top-bar"
        className="sticky top-0 z-40 border-b border-neutral-200/90 bg-[#FAFAFA]/95 backdrop-blur-md dark:border-neutral-800 dark:bg-[#0E0E0D]/95"
      >
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-8 px-4 sm:px-6 lg:px-8">
          {/* Zone 1: Single text element wordmark */}
          <a
            href="#top"
            className="text-lg font-bold tracking-tight text-neutral-900 whitespace-nowrap shrink-0 dark:text-white"
          >
            Folio
          </a>

          {/* Zone 2: 5 concise single-line text navigation links */}
          <nav
            aria-label="Primary site navigation"
            className="hidden items-center gap-7 text-sm font-medium text-neutral-600 md:flex dark:text-neutral-300"
          >
            <a
              href="#capabilities"
              className="transition-colors hover:text-neutral-900 hover:underline underline-offset-4 whitespace-nowrap shrink-0 dark:hover:text-white"
            >
              Capabilities
            </a>
            <a
              href="#updates"
              className="transition-colors hover:text-neutral-900 hover:underline underline-offset-4 whitespace-nowrap shrink-0 dark:hover:text-white"
            >
              Updates
            </a>
            <a
              href="#calculator"
              className="transition-colors hover:text-neutral-900 hover:underline underline-offset-4 whitespace-nowrap shrink-0 dark:hover:text-white"
            >
              Calculator
            </a>
            <button
              type="button"
              data-testid="landing-nav-trust-btn"
              onClick={onOpenTrustCenter}
              className="transition-colors hover:text-neutral-900 hover:underline underline-offset-4 whitespace-nowrap shrink-0 dark:hover:text-white"
            >
              Trust Center
            </button>
            <a
              href="#pricing"
              className="transition-colors hover:text-neutral-900 hover:underline underline-offset-4 whitespace-nowrap shrink-0 dark:hover:text-white"
            >
              Pricing
            </a>
          </nav>

          {/* Zone 3: 1 primary action */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              data-testid="landing-top-sandbox-cta"
              onClick={onLaunchSandbox}
              className="rounded-lg bg-[#141413] px-4 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-neutral-800 dark:bg-white dark:text-[#141413] dark:hover:bg-neutral-200"
            >
              Try Live Sandbox
            </button>
          </div>
        </div>
      </header>

      <main id="top">
        {/* 1. Proposition: 2-Column Hero Split + Full-Width Proof Strip Below */}
        <section className="mx-auto max-w-7xl px-4 pt-10 pb-14 sm:px-6 lg:px-8 lg:pt-16 lg:pb-20">
          <div className="grid grid-cols-1 items-stretch gap-10 lg:grid-cols-12 lg:gap-12">
            {/* Left Copy Column */}
            <div className="flex flex-col justify-between lg:col-span-6">
              <div>
                <div className="flex flex-col items-start gap-1 text-xs text-neutral-500 sm:flex-row sm:flex-wrap sm:items-center sm:gap-2 dark:text-neutral-400">
                  <span>Launch Promotion · 72% Off</span>
                  <span aria-hidden="true" className="hidden sm:inline">
                    ·
                  </span>
                  <span>Self-Hosted on Mac, PC, NAS, or Docker</span>
                </div>

                <h1
                  className="mt-4 font-bold tracking-tight text-neutral-950 dark:text-white"
                  style={{
                    fontSize: 'clamp(2.25rem, 4vw, 3.5rem)',
                    lineHeight: 1.08,
                    textWrap: 'balance',
                  }}
                >
                  Own your private notes, daily schedule, and client portals forever—zero monthly fees.
                </h1>

                <p className="mt-5 max-w-xl text-base leading-relaxed text-neutral-600 dark:text-neutral-300">
                  Stop renting your brain for $40+ every month across Notion, Sunsama, Calendly, and HoneyBook. Pay{' '}
                  <strong className="font-semibold text-neutral-900 dark:text-white">$19 once</strong>{' '}
                  during our launch promotion, run Folio anywhere you choose, and get 1-click automatic updates when online or manual{' '}
                  <code className="font-mono text-sm">.tar.gz</code> updates offline.
                </p>

                <div className="mt-8 flex flex-wrap items-center gap-4">
                  <button
                    type="button"
                    data-testid="landing-hero-buy-cta"
                    onClick={() => openCheckoutForEdition('personal_launch')}
                    className="inline-flex h-11 items-center gap-2 rounded-lg bg-[#1E40AF] px-5 text-sm font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#1E3A8A]"
                  >
                    <span>Get Launch License — $19</span>
                    <ArrowRight className="h-4 w-4" />
                  </button>

                  <button
                    type="button"
                    data-testid="landing-hero-sandbox-cta"
                    onClick={onLaunchSandbox}
                    className="inline-flex h-11 items-center gap-1.5 rounded-lg border border-neutral-300 bg-white px-4 text-sm font-semibold text-neutral-800 whitespace-nowrap shrink-0 transition-colors hover:bg-neutral-100 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-200 dark:hover:bg-neutral-800"
                  >
                    <Play className="h-3.5 w-3.5 fill-current" />
                    <span>Try Live Sandbox</span>
                  </button>
                </div>
              </div>

              <div className="mt-8 flex flex-col items-start gap-2 border-t border-neutral-200 pt-5 text-xs text-neutral-600 dark:border-neutral-800 dark:text-neutral-400">
                <button
                  type="button"
                  onClick={onLaunchImporterInSandbox}
                  className="inline-flex items-center gap-1.5 font-medium text-neutral-800 hover:underline whitespace-nowrap shrink-0 dark:text-neutral-200"
                >
                  <Upload className="h-3.5 w-3.5 text-[#1E40AF] dark:text-[#60A5FA]" />
                  <span>Import from Notion, Linear, Trello, or Todoist</span>
                </button>
                <button
                  type="button"
                  onClick={onOpenTrustCenter}
                  className="inline-flex items-center gap-1.5 font-medium text-neutral-800 hover:underline whitespace-nowrap shrink-0 dark:text-neutral-200"
                >
                  <ShieldCheck className="h-3.5 w-3.5 text-[#0F7B6C] dark:text-[#4DAB9A]" />
                  <span>100% Private &amp; Offline-Ready — See How It Works</span>
                </button>
              </div>
            </div>

            {/* Right Visual Anchor Column */}
            <div className="lg:col-span-6">
              <div className="relative h-full min-h-[290px] overflow-hidden rounded-xl border border-neutral-200 bg-neutral-100 dark:border-neutral-800 dark:bg-neutral-900">
                {!heroImgFailed ? (
                  <img
                    src={HERO_IMAGE_SRC}
                    alt="Private studio workspace running Folio daily time-blocking, encrypted notes, and client portals"
                    referrerPolicy="no-referrer"
                    onError={() => setHeroImgFailed(true)}
                    className="h-full w-full object-cover lg:h-full"
                  />
                ) : (
                  <div className="flex h-full min-h-[320px] flex-col justify-between bg-neutral-900 p-8 text-white">
                    <div className="text-xs text-neutral-400">Folio Self-Hosted Workspace</div>
                    <div className="space-y-2">
                      <div className="text-xl font-semibold">
                        Notes + Daily Timebox + Client Portals + 1-Click Auto-Updates
                      </div>
                      <p className="text-sm text-neutral-300">
                        Encrypted SQLite workspace you own outright for a single launch payment.
                      </p>
                    </div>
                  </div>
                )}
                <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/45 to-transparent p-5 text-white">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-medium">
                      Shows &ldquo;Update Available — Click to Update&rdquo; online, or accepts offline .tar.gz bundles
                    </span>
                    <span className="font-mono tabular-nums text-neutral-200">
                      v{CURRENT_FOLIO_VERSION} · SQLite + Docker
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Full-Width 4-Column Quantitative Strip Below Hero Split */}
          <div className="mt-10 grid grid-cols-2 gap-6 border-y border-neutral-200 py-6 sm:grid-cols-4 dark:border-neutral-800">
            <div>
              <div className="font-mono text-2xl font-bold tabular-nums text-neutral-950 dark:text-white">
                $19 / $39
              </div>
              <div className="mt-1 text-xs text-neutral-600 dark:text-neutral-400">
                One-time launch price (72–74% off regular $69 / $149) · $0/mo forever
              </div>
            </div>
            <div>
              <div className="font-mono text-2xl font-bold tabular-nums text-neutral-950 dark:text-white">
                1-Click Updates
              </div>
              <div className="mt-1 text-xs text-neutral-600 dark:text-neutral-400">
                Automatic online release pull + offline .tar.gz manual uploader
              </div>
            </div>
            <div>
              <div className="font-mono text-2xl font-bold tabular-nums text-neutral-950 dark:text-white">
                100% Yours
              </div>
              <div className="mt-1 text-xs text-neutral-600 dark:text-neutral-400">
                Runs offline on your laptop or server with automatic backups &amp; Markdown export
              </div>
            </div>
            <div>
              <div className="font-mono text-2xl font-bold tabular-nums text-neutral-950 dark:text-white">
                Zero AI Caps
              </div>
              <div className="mt-1 text-xs text-neutral-600 dark:text-neutral-400">
                Plug in your own Gemini, OpenAI, Claude, or local Ollama key freely
              </div>
            </div>
          </div>
        </section>

        {/* 2. Mechanism / Core Capabilities Asymmetric Bento Grid */}
        <section
          id="capabilities"
          className="border-t border-neutral-200 bg-white py-16 dark:border-neutral-800 dark:bg-[#131312]"
        >
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="max-w-2xl">
              <div className="text-xs text-neutral-500 dark:text-neutral-400">
                Everyday Planning Meets Studio Operations
              </div>
              <h2
                className="mt-2 text-2xl font-bold tracking-tight text-neutral-950 sm:text-3xl dark:text-white"
                style={{ textWrap: 'balance' }}
              >
                Four everyday subscriptions replaced by one fast, private app you actually own.
              </h2>
            </div>

            <div className="mt-10 grid grid-cols-1 gap-5 lg:grid-cols-3">
              {/* Span 2 Marquee Capability */}
              <div className="flex flex-col justify-between rounded-xl border border-neutral-200 bg-[#FAFAFA] p-6 lg:col-span-2 dark:border-neutral-800 dark:bg-[#191918]">
                <div>
                  <div className="text-xs text-neutral-500 dark:text-neutral-400">
                    Daily Calm &amp; Focus · Replaces Notion + Sunsama ($30/mo)
                  </div>
                  <h3 className="mt-2 text-lg font-semibold text-neutral-950 dark:text-white">
                    01. Notes, Databases &amp; Conflict-Aware Daily Time-Blocking in One Place
                  </h3>
                  <p className="mt-2 max-w-2xl text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
                    Write rich pages, manage Kanban and table databases, and drag tasks straight onto Today’s schedule. Folio shifts blocks around Google Calendar events automatically, works offline with instant CRDT merges, and encrypts your private notes before they ever touch disk.
                  </p>
                </div>
                <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-neutral-200 pt-4 text-xs text-neutral-600 dark:border-neutral-800 dark:text-neutral-400">
                  <span className="font-mono tabular-nums">
                    Sub-50ms local edits · Two-way task completion sync
                  </span>
                  <button
                    type="button"
                    onClick={onLaunchSandbox}
                    className="font-semibold text-[#1E40AF] hover:underline whitespace-nowrap shrink-0 dark:text-[#60A5FA]"
                  >
                    Try Daily Planner in Sandbox →
                  </button>
                </div>
              </div>

              {/* Span 1 Capability */}
              <div className="flex flex-col justify-between rounded-xl border border-neutral-200 bg-[#FAFAFA] p-6 lg:col-span-1 dark:border-neutral-800 dark:bg-[#191918]">
                <div>
                  <div className="text-xs text-neutral-500 dark:text-neutral-400">
                    Zero Lock-In · Clean Markdown &amp; CSV
                  </div>
                  <h3 className="mt-2 text-lg font-semibold text-neutral-950 dark:text-white">
                    02. 1-Click Import &amp; Portable Exit
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
                    Bring existing Notion exports, Linear issues, Trello JSON boards, Obsidian vaults, or Todoist CSVs in seconds. Export 100% of your workspace anytime with a cryptographic SHA-256 manifest.
                  </p>
                </div>
                <div className="mt-6 border-t border-neutral-200 pt-4">
                  <button
                    type="button"
                    data-testid="landing-bento-importer-btn"
                    onClick={onLaunchImporterInSandbox}
                    className="text-xs font-semibold text-[#1E40AF] hover:underline whitespace-nowrap shrink-0 dark:text-[#60A5FA]"
                  >
                    Test Importers in Sandbox →
                  </button>
                </div>
              </div>

              {/* Span 1 Capability */}
              <div className="flex flex-col justify-between rounded-xl border border-neutral-200 bg-[#FAFAFA] p-6 lg:col-span-1 dark:border-neutral-800 dark:bg-[#191918]">
                <div>
                  <div className="text-xs text-neutral-500 dark:text-neutral-400">
                    Private Voice &amp; AI · BYO Key or Local Ollama
                  </div>
                  <h3 className="mt-2 text-lg font-semibold text-neutral-950 dark:text-white">
                    03. Per-Page AI Consent &amp; Voice Assistant
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
                    Connect your own Gemini, OpenAI, Claude, or local Ollama model with zero monthly markups or artificial turn caps. Private vault pages remain unreadable to AI unless you explicitly grant page access.
                  </p>
                </div>
                <div className="mt-6 border-t border-neutral-200 pt-4">
                  <button
                    type="button"
                    onClick={onOpenTrustCenter}
                    className="text-xs font-semibold text-[#0F7B6C] hover:underline whitespace-nowrap shrink-0 dark:text-[#4DAB9A]"
                  >
                    Inspect Security Architecture →
                  </button>
                </div>
              </div>

              {/* Span 2 Capability */}
              <div className="flex flex-col justify-between rounded-xl border border-neutral-200 bg-[#FAFAFA] p-6 lg:col-span-2 dark:border-neutral-800 dark:bg-[#191918]">
                <div>
                  <div className="text-xs text-neutral-500 dark:text-neutral-400">
                    Pro &amp; Client Studio ($39 Once) · Replaces HoneyBook + Calendly ($51/mo)
                  </div>
                  <h3 className="mt-2 text-lg font-semibold text-neutral-950 dark:text-white">
                    04. Interactive Proposals, Booking Links &amp; Zero-Seat Client Portals
                  </h3>
                  <p className="mt-2 max-w-2xl text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
                    Freelancers and small studios can send live pricing proposals with e-signature receipts, publish booking links, and share clean read-only client status portals—without paying per-client SaaS fees or exposing internal notes.
                  </p>
                </div>
                <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-neutral-200 pt-4 text-xs text-neutral-600 dark:border-neutral-800 dark:text-neutral-400">
                  <span className="font-mono tabular-nums">
                    Up to 10 team seats · Unlimited external client portals
                  </span>
                  <button
                    type="button"
                    onClick={() => openCheckoutForEdition('pro_studio_launch')}
                    className="font-semibold text-[#1E40AF] hover:underline whitespace-nowrap shrink-0 dark:text-[#60A5FA]"
                  >
                    See Pro Studio Edition ($39) →
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 3. Verifiable Update & Ownership Architecture Proof (Zero Fictional Testimonials) */}
        <section id="updates" className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8">
          <div className="max-w-2xl">
            <div className="text-xs text-neutral-500 dark:text-neutral-400">
              Automatic Online + Offline Update Delivery
            </div>
            <h2
              className="mt-2 text-2xl font-bold tracking-tight text-neutral-950 sm:text-3xl dark:text-white"
              style={{ textWrap: 'balance' }}
            >
              Self-hosted software that updates as effortlessly as a cloud app—online or air-gapped.
            </h2>
          </div>

          <div className="mt-10 grid grid-cols-1 gap-8 lg:grid-cols-2">
            {/* Architecture Proof Card 1: Online + Offline Updater */}
            <article className="overflow-hidden rounded-xl border border-neutral-200 bg-white dark:border-neutral-800 dark:bg-[#151514]">
              <div className="aspect-[4/3] max-h-64 w-full overflow-hidden bg-neutral-100 dark:bg-neutral-900">
                {!case1ImgFailed ? (
                  <img
                    src={CASE_CONSULTANCY_SRC}
                    alt="Workspace screen showing 1-click software update banner and SHA-256 verification"
                    referrerPolicy="no-referrer"
                    onError={() => setCase1ImgFailed(true)}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full items-center justify-center p-6 text-xs text-neutral-500">
                    1-Click Online Release Feed &amp; Offline .tar.gz Bundle Verification
                  </div>
                )}
              </div>
              <div className="p-6">
                <div className="flex flex-wrap items-center gap-2 font-mono text-xs tabular-nums text-neutral-500 dark:text-neutral-400">
                  <span>Online Auto-Pull</span>
                  <span aria-hidden="true">·</span>
                  <span>Offline .tar.gz Upload</span>
                  <span aria-hidden="true">·</span>
                  <span>SHA-256 Verified</span>
                </div>
                <h3 className="mt-3 text-lg font-semibold text-neutral-950 dark:text-white">
                  &ldquo;Update Available — Click to Update&rdquo; Wherever You Host
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
                  When your server or laptop has internet access, Folio checks the signed release feed and displays a one-click{' '}
                  <strong className="font-medium text-neutral-900 dark:text-white">
                    Click to Update
                  </strong>{' '}
                  button in the top bar. Running offline on a private LAN? Download the{' '}
                  <code className="font-mono text-xs">.tar.gz</code> update file on any device and upload it manually—Folio verifies its SHA-256 checksum and backs up{' '}
                  <code className="font-mono text-xs">folio.db</code> automatically before staging.
                </p>
              </div>
            </article>

            {/* Architecture Proof Card 2: Single-File SQLite + Docker Simplicity */}
            <article className="overflow-hidden rounded-xl border border-neutral-200 bg-white dark:border-neutral-800 dark:bg-[#151514]">
              <div className="aspect-[4/3] max-h-64 w-full overflow-hidden bg-neutral-100 dark:bg-neutral-900">
                {!case2ImgFailed ? (
                  <img
                    src={CASE_STUDIO_SRC}
                    alt="Minimalist desk running self-hosted Folio container with local SQLite storage"
                    referrerPolicy="no-referrer"
                    onError={() => setCase2ImgFailed(true)}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full items-center justify-center p-6 text-xs text-neutral-500">
                    Single-File SQLite + 1-Command Docker Compose Setup
                  </div>
                )}
              </div>
              <div className="p-6">
                <div className="flex flex-wrap items-center gap-2 font-mono text-xs tabular-nums text-neutral-500 dark:text-neutral-400">
                  <span>1-Command Docker</span>
                  <span aria-hidden="true">·</span>
                  <span>Single folio.db File</span>
                  <span aria-hidden="true">·</span>
                  <span>$0 Cloud Lock-In</span>
                </div>
                <h3 className="mt-3 text-lg font-semibold text-neutral-950 dark:text-white">
                  Runs on Your Laptop, Home NAS, or a $5/Month VPS in 60 Seconds
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
                  No complex Postgres clusters, Redis queues, or DevOps headaches. Every purchase includes a ready-to-run{' '}
                  <code className="font-mono text-xs">docker-compose.yml</code> and clean application bundle that stores your entire encrypted workspace inside a single{' '}
                  <code className="font-mono text-xs">folio.db</code> file you can copy to a USB drive or cloud backup anytime.
                </p>
              </div>
            </article>
          </div>
        </section>

        {/* 4. Interactive Impulse-Buy Payback & 3-Year Subscription Savings Calculator */}
        <section
          id="calculator"
          data-testid="landing-roi-calculator"
          className="border-y border-neutral-200 bg-white py-16 dark:border-neutral-800 dark:bg-[#131312]"
        >
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-end">
              <div className="max-w-2xl">
                <div className="flex items-center gap-1.5 text-xs text-neutral-500 dark:text-neutral-400">
                  <Calculator className="h-3.5 w-3.5" />
                  <span>One-Time Ownership vs. Monthly Subscription Calculator</span>
                </div>
                <h2
                  className="mt-2 text-2xl font-bold tracking-tight text-neutral-950 sm:text-3xl dark:text-white"
                  style={{ textWrap: 'balance' }}
                >
                  See how many days it takes for a $19 or $39 license to pay for itself.
                </h2>
              </div>
              <div className="text-xs text-neutral-500 dark:text-neutral-400">
                Tap the monthly apps you currently pay for
              </div>
            </div>

            <div className="mt-8 grid grid-cols-1 gap-8 lg:grid-cols-12">
              {/* Left Controls */}
              <div className="space-y-6 lg:col-span-7">
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {COMPETITOR_TOOLS_CATALOG.map((tool) => {
                    const active = selectedToolIds.includes(tool.id);
                    return (
                      <button
                        key={tool.id}
                        type="button"
                        data-testid={`roi-tool-toggle-${tool.id}`}
                        aria-pressed={active}
                        onClick={() => toggleCompetitorTool(tool.id)}
                        className={`flex flex-col justify-between rounded-xl border p-3.5 text-left transition-colors ${
                          active
                            ? 'border-[#1E40AF] bg-[#1E40AF]/[0.05] dark:border-[#60A5FA] dark:bg-[#1E40AF]/[0.14]'
                            : 'border-neutral-200 bg-[#FAFAFA] hover:bg-neutral-100/70 dark:border-neutral-800 dark:bg-[#191918] dark:hover:bg-neutral-800/50'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="text-xs font-semibold text-neutral-950 dark:text-white">
                              {tool.name}
                            </div>
                            <div className="mt-0.5 text-[11px] text-neutral-500 dark:text-neutral-400">
                              {tool.category}
                            </div>
                          </div>
                          <span className="font-mono text-xs font-semibold tabular-nums text-neutral-800 dark:text-neutral-200">
                            ${tool.pricePerSeatMonthlyUsd}/mo
                            {tool.flatBaseMonthlyUsd ? ` +$${tool.flatBaseMonthlyUsd}` : ''}
                          </span>
                        </div>
                        <div className="mt-2.5 border-t border-neutral-200/70 pt-2 text-[11px] text-neutral-600 dark:border-neutral-800 dark:text-neutral-400">
                          Replaced by: {tool.replacedByFeature}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* People / Seats Slider */}
                <div className="rounded-xl border border-neutral-200 bg-[#FAFAFA] p-4 dark:border-neutral-800 dark:bg-[#191918]">
                  <div className="flex items-center justify-between text-xs">
                    <label
                      htmlFor="roi-seats-range"
                      className="font-semibold text-neutral-900 dark:text-white"
                    >
                      People using the workspace
                    </label>
                    <span
                      data-testid="roi-seats-value"
                      className="font-mono font-semibold tabular-nums text-[#1E40AF] dark:text-[#60A5FA]"
                    >
                      {seats} {seats === 1 ? 'person (Personal / Solo)' : 'people (Studio / Household)'}
                    </span>
                  </div>
                  <input
                    id="roi-seats-range"
                    data-testid="roi-seats-slider"
                    type="range"
                    min={1}
                    max={10}
                    value={seats}
                    onChange={(e) => setSeats(Number(e.target.value))}
                    className="mt-3 w-full accent-[#1E40AF]"
                  />
                  <div className="mt-1 flex justify-between font-mono text-[10.5px] tabular-nums text-neutral-500">
                    <span>1 person</span>
                    <span>2 partners</span>
                    <span>5 studio</span>
                    <span>10 team</span>
                  </div>
                </div>
              </div>

              {/* Right Ownership Payback Ledger */}
              <div className="flex flex-col justify-between rounded-xl border border-neutral-200 bg-[#FAFAFA] p-6 lg:col-span-5 dark:border-neutral-800 dark:bg-[#191918]">
                <div className="space-y-4">
                  <div className="flex items-center justify-between border-b border-neutral-200 pb-3 text-xs dark:border-neutral-800">
                    <span className="text-neutral-500 dark:text-neutral-400">
                      Ownership vs. Subscription Ledger
                    </span>
                    <span className="font-mono font-medium tabular-nums text-neutral-900 dark:text-white">
                      {LAUNCH_LICENSE_EDITIONS[savings.recommendedEdition].name}
                    </span>
                  </div>

                  <div className="space-y-2.5 text-sm">
                    <div className="flex items-center justify-between">
                      <span className="text-neutral-600 dark:text-neutral-400">
                        Current monthly subscriptions
                      </span>
                      <span
                        data-testid="roi-incumbent-monthly"
                        className="font-mono font-semibold tabular-nums text-neutral-900 dark:text-white"
                      >
                        ${savings.incumbentMonthlyUsd.toLocaleString()}/mo
                      </span>
                    </div>

                    <div className="flex items-center justify-between">
                      <span className="text-neutral-600 dark:text-neutral-400">
                        3-year subscription rent
                      </span>
                      <span className="font-mono font-semibold tabular-nums text-neutral-900 dark:text-white">
                        ${savings.incumbentThreeYearUsd.toLocaleString()}
                      </span>
                    </div>

                    <div className="flex items-center justify-between">
                      <span className="text-neutral-600 dark:text-neutral-400">
                        Folio Launch Special (one-time)
                      </span>
                      <span
                        data-testid="roi-folio-onetime"
                        className="font-mono font-bold tabular-nums text-[#1E40AF] dark:text-[#60A5FA]"
                      >
                        ${savings.oneTimeLaunchPriceUsd} once · $0/mo
                      </span>
                    </div>

                    <div className="flex items-center justify-between border-t border-neutral-200 pt-2.5 dark:border-neutral-800">
                      <span className="font-medium text-neutral-800 dark:text-neutral-200">
                        Year-1 cash kept in your pocket
                      </span>
                      <span
                        data-testid="roi-net-savings"
                        className="font-mono font-bold tabular-nums text-[#0F7B6C] dark:text-[#4DAB9A]"
                      >
                        +${Math.max(0, savings.yearOneNetSavingsUsd).toLocaleString()}
                      </span>
                    </div>

                    <div className="flex items-center justify-between">
                      <span className="text-neutral-600 dark:text-neutral-400">
                        Weekly tab-switching saved
                      </span>
                      <span className="font-mono font-semibold tabular-nums text-neutral-900 dark:text-white">
                        {savings.weeklyHoursReclaimed} hrs/wk
                      </span>
                    </div>
                  </div>

                  <div className="border-t border-neutral-200 pt-4 dark:border-neutral-800">
                    <div className="text-xs text-neutral-500 dark:text-neutral-400">
                      3-Year Subscription Money Saved
                    </div>
                    <div
                      data-testid="roi-three-year-savings"
                      className="mt-1 font-mono text-3xl font-bold tabular-nums text-neutral-950 dark:text-white"
                    >
                      +${Math.max(0, savings.threeYearNetSavingsUsd).toLocaleString()}
                    </div>
                    {savings.paybackDays !== null && (
                      <div
                        data-testid="roi-payback-days"
                        className="mt-1.5 font-mono text-xs font-semibold tabular-nums text-[#0F7B6C] dark:text-[#4DAB9A]"
                      >
                        Pays for itself in {savings.paybackDays}{' '}
                        {savings.paybackDays === 1 ? 'day' : 'days'} — then free forever
                      </div>
                    )}
                  </div>
                </div>

                <div className="mt-6 flex flex-col gap-2.5 sm:flex-row">
                  <button
                    type="button"
                    data-testid="roi-claim-edition-btn"
                    onClick={() => openCheckoutForEdition(savings.recommendedEdition)}
                    className="inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-lg bg-[#1E40AF] px-4 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#1E3A8A]"
                  >
                    <span>
                      Get{' '}
                      {savings.recommendedEdition === 'personal_launch'
                        ? 'Personal License ($19)'
                        : 'Pro Studio License ($39)'}
                    </span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={onLaunchSandbox}
                    className="inline-flex h-10 items-center justify-center rounded-lg border border-neutral-300 bg-white px-4 text-xs font-semibold text-neutral-800 whitespace-nowrap shrink-0 transition-colors hover:bg-neutral-100 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-200 dark:hover:bg-neutral-800"
                  >
                    Try Sandbox
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 5. Launch Promotion Pricing Cards ($19 Personal / $39 Pro Studio One-Time) */}
        <section id="pricing" className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8">
          <div className="max-w-2xl">
            <div className="text-xs text-neutral-500 dark:text-neutral-400">
              Limited Launch Promotion · One-Time Perpetual Licenses
            </div>
            <h2
              className="mt-2 text-2xl font-bold tracking-tight text-neutral-950 sm:text-3xl dark:text-white"
              style={{ textWrap: 'balance' }}
            >
              Buy once for the price of lunch. Own your workspace and updates forever.
            </h2>
          </div>

          <div className="mt-10 grid grid-cols-1 gap-6 lg:grid-cols-2">
            {(['personal_launch', 'pro_studio_launch'] as const).map((editionId) => {
              const edition = LAUNCH_LICENSE_EDITIONS[editionId];
              const isPro = editionId === 'pro_studio_launch';

              return (
                <div
                  key={editionId}
                  data-testid={`pricing-card-${editionId}`}
                  className={`flex flex-col justify-between rounded-xl border p-7 ${
                    isPro
                      ? 'border-neutral-900 bg-white dark:border-neutral-200 dark:bg-[#181817]'
                      : 'border-neutral-200 bg-white dark:border-neutral-800 dark:bg-[#151514]'
                  }`}
                >
                  <div>
                    {/* Clean unboxed metadata kicker (Zero-Pill discipline) */}
                    <div className="flex flex-wrap items-center gap-2 text-xs text-neutral-500 dark:text-neutral-400">
                      <span className="font-semibold text-[#0F7B6C] dark:text-[#4DAB9A]">
                        {edition.badge}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{edition.audienceSubtitle}</span>
                    </div>

                    <h3 className="mt-2 text-xl font-bold text-neutral-950 dark:text-white">
                      {edition.name}
                    </h3>

                    <div className="mt-4 flex flex-wrap items-baseline gap-2.5">
                      <span className="font-mono text-4xl font-bold tabular-nums text-neutral-950 dark:text-white">
                        ${edition.launchPriceUsd}
                      </span>
                      <span className="font-mono text-base tabular-nums text-neutral-400 line-through">
                        ${edition.regularPriceUsd}
                      </span>
                      <span className="text-xs text-neutral-500 dark:text-neutral-400">
                        one-time payment · $0/month forever
                      </span>
                    </div>

                    <p className="mt-3 text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
                      {edition.summary}
                    </p>

                    <div className="mt-5 border-t border-neutral-200 pt-4 font-mono text-xs tabular-nums text-neutral-700 dark:border-neutral-800 dark:text-neutral-300">
                      <div>
                        Included seats: Up to {edition.seatLimit}{' '}
                        {edition.seatLimit === 2 ? 'personal / partner seats' : 'studio seats + unlimited client portals'}
                      </div>
                      <div className="mt-1">
                        Software updates: 1-click online auto-update + offline .tar.gz installer included
                      </div>
                    </div>

                    <ul className="mt-4 space-y-2.5 text-xs text-neutral-700 dark:text-neutral-300">
                      {edition.highlights.map((item) => (
                        <li key={item} className="flex items-start gap-2">
                          <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#0F7B6C] dark:text-[#4DAB9A]" />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="mt-8 pt-2">
                    <button
                      type="button"
                      data-testid={`pricing-cta-${editionId}`}
                      onClick={() => openCheckoutForEdition(editionId)}
                      className={`flex h-11 w-full items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold whitespace-nowrap shrink-0 transition-colors ${
                        isPro
                          ? 'bg-[#1E40AF] text-white hover:bg-[#1E3A8A]'
                          : 'bg-neutral-900 text-white hover:bg-neutral-800 dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200'
                      }`}
                    >
                      <span>
                        Get {isPro ? 'Pro Studio' : 'Personal'} License — ${edition.launchPriceUsd}
                      </span>
                      <ArrowRight className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Self-Hosted Instance Owner Access Strip */}
          <div className="mt-8 flex flex-col items-start justify-between gap-3 rounded-xl border border-neutral-200 bg-white px-5 py-4 text-xs sm:flex-row sm:items-center dark:border-neutral-800 dark:bg-[#151514]">
            <div className="text-neutral-600 dark:text-neutral-300">
              {publicDemoMode
                ? 'Viewing the public Folio demo storefront. Instance owner sign-in remains available for release management.'
                : accountCount === 0
                  ? 'Hosting Folio on your own server right now? Claim your First-Run Owner Account on this machine.'
                  : 'Already set up your owner account on this Folio server? Sign in to open your private vault.'}
            </div>
            <button
              type="button"
              data-testid="landing-owner-signin-btn"
              onClick={() =>
                onOpenAuth(!publicDemoMode && accountCount === 0 ? 'register' : 'login')
              }
              className="font-semibold text-[#1E40AF] hover:underline whitespace-nowrap shrink-0 dark:text-[#60A5FA]"
            >
              {!publicDemoMode && accountCount === 0
                ? 'Complete First-Run Owner Setup →'
                : 'Sign In to This Server →'}
            </button>
          </div>
        </section>
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-neutral-200 bg-white py-10 text-xs text-neutral-500 dark:border-neutral-800 dark:bg-[#0E0E0D] dark:text-neutral-400">
        <div className="mx-auto max-w-7xl space-y-5 px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col items-start justify-between gap-6 sm:flex-row sm:items-center">
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-sm font-bold text-neutral-900 dark:text-white">Folio</span>
              <span aria-hidden="true">·</span>
              <span>Notes, Tasks &amp; Your Day, Owned Forever · v{CURRENT_FOLIO_VERSION}</span>
            </div>

            <div className="flex flex-wrap items-center gap-5">
              <button
                type="button"
                onClick={onLaunchSandbox}
                className="hover:text-neutral-900 hover:underline whitespace-nowrap shrink-0 dark:hover:text-white"
              >
                Live Sandbox
              </button>
              <button
                type="button"
                onClick={onLaunchImporterInSandbox}
                className="inline-flex items-center gap-1 hover:text-neutral-900 hover:underline whitespace-nowrap shrink-0 dark:hover:text-white"
              >
                <Download className="h-3 w-3" />
                <span>Portable Export &amp; Importers</span>
              </button>
              <button
                type="button"
                onClick={onOpenTrustCenter}
                className="inline-flex items-center gap-1 hover:text-neutral-900 hover:underline whitespace-nowrap shrink-0 dark:hover:text-white"
              >
                <Lock className="h-3 w-3" />
                <span>Privacy &amp; Data Ownership</span>
              </button>
              <button
                type="button"
                onClick={() => onOpenAuth('login')}
                className="font-medium text-neutral-900 hover:underline whitespace-nowrap shrink-0 dark:text-white"
              >
                Owner Sign In
              </button>
            </div>
          </div>

          <p
            data-testid="landing-trademark-disclaimer"
            className="border-t border-neutral-200/80 pt-4 text-[11px] leading-relaxed text-neutral-400 dark:border-neutral-800/80 dark:text-neutral-500"
          >
            Folio is an independent software product and is not affiliated with, endorsed by, or sponsored by Notion Labs, Inc., Sunsama, Linear, Atlassian (Trello), Doist (Todoist), Calendly, or HoneyBook. All third-party product and company names are trademarks of their respective owners and are referenced solely to describe file compatibility and factual price comparisons.
          </p>
        </div>
      </footer>

      {/* Launch License Checkout & Instant Download Modal */}
      {checkoutOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]"
          onClick={() => setCheckoutOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Get Folio Perpetual Launch License"
            data-testid="launch-checkout-modal"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl overflow-hidden rounded-2xl border border-neutral-200 bg-white text-neutral-900 shadow-2xl dark:border-neutral-800 dark:bg-[#191918] dark:text-white"
          >
            <div className="flex items-start justify-between gap-3 border-b border-neutral-200 px-5 py-4 dark:border-neutral-800">
              <div>
                <h2 className="text-base font-bold">
                  {issuedLicenseKey
                    ? 'Your Perpetual License & Download Bundle'
                    : 'Claim Launch Special Perpetual License'}
                </h2>
                <p className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
                  One-time payment · Instant license key + Docker &amp; .tar.gz download
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCheckoutOpen(false)}
                aria-label="Close license checkout modal"
                className="rounded-lg p-1.5 text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4 p-5">
              {/* Edition Selector */}
              {!issuedLicenseKey && (
                <div
                  role="group"
                  aria-label="Select Folio launch edition"
                  className="grid grid-cols-2 gap-2"
                >
                  {(['personal_launch', 'pro_studio_launch'] as const).map((edId) => {
                    const ed = LAUNCH_LICENSE_EDITIONS[edId];
                    const active = selectedEdition === edId;
                    return (
                      <button
                        key={edId}
                        type="button"
                        data-testid={`checkout-select-${edId}`}
                        aria-pressed={active}
                        onClick={() => setSelectedEdition(edId)}
                        className={`rounded-xl border p-3 text-left transition-colors ${
                          active
                            ? 'border-[#1E40AF] bg-[#1E40AF]/[0.06] dark:border-[#60A5FA] dark:bg-[#1E40AF]/[0.18]'
                            : 'border-neutral-200 hover:bg-neutral-50 dark:border-neutral-800 dark:hover:bg-neutral-800/50'
                        }`}
                      >
                        <div className="text-xs font-semibold">
                          {edId === 'personal_launch' ? 'Personal Edition' : 'Pro Studio Edition'}
                        </div>
                        <div className="mt-1 flex items-baseline gap-1.5 font-mono tabular-nums">
                          <span className="text-lg font-bold">${ed.launchPriceUsd}</span>
                          <span className="text-xs text-neutral-400 line-through">
                            ${ed.regularPriceUsd}
                          </span>
                          <span className="text-[11px] text-neutral-500">once</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              {checkoutError && (
                <div
                  role="alert"
                  data-testid="launch-checkout-error"
                  className="flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/[0.08] px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{checkoutError}</span>
                </div>
              )}

              {!issuedLicenseKey ? (
                <form onSubmit={handleCheckoutSubmit} noValidate className="space-y-4">
                  <div>
                    <label
                      htmlFor="launch-buyer-email"
                      className="mb-1.5 block text-xs font-semibold"
                    >
                      Where should we send your license key &amp; update receipt?
                    </label>
                    <input
                      id="launch-buyer-email"
                      data-testid="launch-buyer-email-input"
                      type="email"
                      required
                      value={buyerEmail}
                      onChange={(e) => setBuyerEmail(e.target.value)}
                      placeholder="you@example.com"
                      className="h-10 w-full rounded-lg border border-neutral-300 bg-transparent px-3 text-sm outline-none focus:border-[#1E40AF] dark:border-neutral-700"
                    />
                  </div>

                  <div className="rounded-xl border border-neutral-200 bg-[#FAFAFA] p-3.5 text-xs text-neutral-600 dark:border-neutral-800 dark:bg-[#141413] dark:text-neutral-300">
                    <div className="flex items-center justify-between font-mono tabular-nums">
                      <span>{LAUNCH_LICENSE_EDITIONS[selectedEdition].name}</span>
                      <span className="font-bold text-neutral-950 dark:text-white">
                        ${LAUNCH_LICENSE_EDITIONS[selectedEdition].launchPriceUsd}.00 USD
                      </span>
                    </div>
                    <div className="mt-1.5 text-[11px] text-neutral-500 dark:text-neutral-400">
                      Includes your signed <code className="font-mono">FOLIO-SOV</code> perpetual key, 1-click automatic online updates, offline <code className="font-mono">.tar.gz</code> updates, and ready-to-run Docker Compose file.
                    </div>
                  </div>

                  <button
                    type="submit"
                    data-testid="launch-checkout-submit-btn"
                    disabled={checkoutBusy}
                    className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#1E40AF] px-4 text-sm font-semibold text-white transition-colors hover:bg-[#1E3A8A] disabled:opacity-50"
                  >
                    {checkoutBusy ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <KeyRound className="h-4 w-4" />
                    )}
                    <span>
                      {checkoutBusy
                        ? 'Preparing License…'
                        : `Continue — $${LAUNCH_LICENSE_EDITIONS[selectedEdition].launchPriceUsd} One-Time`}
                    </span>
                  </button>
                </form>
              ) : (
                <div data-testid="launch-license-fulfilled" className="space-y-4">
                  <div className="flex items-start gap-2 rounded-xl border border-[#0F7B6C]/30 bg-[#0F7B6C]/[0.08] p-3.5 text-xs text-[#0F7B6C] dark:text-[#4DAB9A]">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                    <div>
                      <div className="font-semibold">Perpetual License Ready</div>
                      <div className="mt-0.5">
                        Save your key below—paste it into <code className="font-mono">docker-compose.yml</code> or the in-app <strong>Updates &amp; License</strong> modal to enable 1-click automatic updates.
                      </div>
                    </div>
                  </div>

                  <div>
                    <div className="mb-1 flex items-center justify-between text-xs font-semibold">
                      <span>Your Signed License Key</span>
                      <button
                        type="button"
                        onClick={handleCopyLicenseKey}
                        className="inline-flex items-center gap-1 text-[#1E40AF] hover:underline dark:text-[#60A5FA]"
                      >
                        <Copy className="h-3 w-3" />
                        <span>{copiedKey ? 'Copied!' : 'Copy Key'}</span>
                      </button>
                    </div>
                    <div
                      data-testid="issued-license-key-value"
                      className="break-all rounded-lg border border-neutral-200 bg-neutral-50 p-3 font-mono text-xs select-all dark:border-neutral-800 dark:bg-neutral-900"
                    >
                      {issuedLicenseKey}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <a
                      href={`/api/releases/docker-compose.yml?license=${encodeURIComponent(issuedLicenseKey)}`}
                      download="docker-compose.yml"
                      data-testid="download-compose-link"
                      className="inline-flex h-10 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-neutral-300 bg-white px-3 text-xs font-semibold text-neutral-900 hover:bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-900 dark:text-white dark:hover:bg-neutral-800"
                    >
                      <Download className="h-3.5 w-3.5 shrink-0" />
                      <span>Download docker-compose.yml</span>
                    </a>
                    <a
                      href={`/api/releases/download?license=${encodeURIComponent(issuedLicenseKey)}`}
                      download={`folio-release-${CURRENT_FOLIO_VERSION}.tar.gz`}
                      data-testid="download-release-tar-link"
                      className="inline-flex h-10 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-[#0F7B6C] px-3 text-xs font-semibold text-white hover:bg-[#0B6256]"
                    >
                      <HardDriveDownload className="h-3.5 w-3.5 shrink-0" />
                      <span>Download Release (.tar.gz)</span>
                    </a>
                  </div>

                  <div className="flex items-center justify-between border-t border-neutral-200 pt-3 text-[11px] text-neutral-500 dark:border-neutral-800 dark:text-neutral-400">
                    <span className="inline-flex items-center gap-1">
                      <ArrowUpCircle className="h-3.5 w-3.5 text-[#0F7B6C]" />
                      <span>Works online (auto-update) &amp; offline (manual .tar.gz)</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setCheckoutOpen(false)}
                      className="font-semibold text-neutral-800 hover:underline dark:text-neutral-200"
                    >
                      Done
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
