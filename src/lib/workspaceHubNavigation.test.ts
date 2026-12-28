import test from 'node:test';
import assert from 'node:assert/strict';
import type { AppViewId } from '../types/notion';
import {
  formatTopBarViewTitle,
  getPrimaryNavActiveKey,
  resolveClientsTabVisibility,
  resolveHubGroupForView,
  shouldBypassPublicLandingGate,
  UNIFIED_HUB_GROUPS,
} from './workspaceHubNavigation';

const ALL_APP_VIEWS: readonly AppViewId[] = [
  'home',
  'page',
  'library',
  'meetings',
  'projects',
  'clients',
  'agent-board',
  'github-hub',
  'enterprise-hub',
  'external-databases',
  'guide',
  'discord-bots',
  'knowledge-graph',
  'llm-wiki',
  'notebooklm',
  'api-registry',
  'daily-notes',
  'typed-objects',
  'active-project-readiness',
  'context-compactor',
  'guardrails',
  'jarvis-agent',
];

test('every AppViewId maps cleanly into a unified hub group or standalone primary workspace', () => {
  const hubViews = new Set<AppViewId>();
  for (const group of Object.values(UNIFIED_HUB_GROUPS)) {
    assert.ok(group.tabs.some((tab) => tab.viewId === group.defaultView));
    for (const tab of group.tabs) {
      assert.equal(hubViews.has(tab.viewId), false, `Duplicate hub tab for ${tab.viewId}`);
      hubViews.add(tab.viewId);
      assert.equal(resolveHubGroupForView(tab.viewId), group.id);
      assert.equal(getPrimaryNavActiveKey(tab.viewId), group.id);
    }
  }

  assert.equal(hubViews.size, 15);

  for (const view of ALL_APP_VIEWS) {
    const title = formatTopBarViewTitle(view, 'Jarvis');
    assert.ok(title.label.length > 0, `Missing TopBar title for ${view}`);
  }

  assert.equal(getPrimaryNavActiveKey('home'), 'home');
  assert.equal(getPrimaryNavActiveKey('projects'), 'projects');
  assert.equal(getPrimaryNavActiveKey('meetings'), 'meetings');
  assert.equal(getPrimaryNavActiveKey('jarvis-agent'), 'jarvis-agent');
  assert.equal(getPrimaryNavActiveKey('clients'), 'clients');
  assert.equal(getPrimaryNavActiveKey('page'), null);
  assert.equal(getPrimaryNavActiveKey('guide'), null);
});

test('formatTopBarViewTitle exposes clean parent context for sub-tabs and concise root titles', () => {
  assert.deepEqual(formatTopBarViewTitle('guardrails'), {
    parentLabel: null,
    label: 'Mission Control',
  });
  assert.deepEqual(formatTopBarViewTitle('agent-board'), {
    parentLabel: 'Mission Control',
    label: 'Board & Handoffs',
  });
  assert.deepEqual(formatTopBarViewTitle('llm-wiki'), {
    parentLabel: 'Knowledge',
    label: 'LLM Wiki',
  });
  assert.deepEqual(formatTopBarViewTitle('api-registry'), {
    parentLabel: 'Integrations',
    label: 'API & MCP Registry',
  });
  assert.deepEqual(formatTopBarViewTitle('jarvis-agent', 'Atlas'), {
    parentLabel: null,
    label: 'Atlas',
  });
});

test('shouldBypassPublicLandingGate boots local self-hosted zero-account workspaces directly while failing closed on real accounts and public demo mode', () => {
  // Self-hosted fresh local instance (accountCount = 0, publicDemoMode = false) -> boot directly into workspace
  assert.equal(
    shouldBypassPublicLandingGate({
      authLoaded: true,
      hasAuthUser: false,
      accountCount: 0,
      publicDemoMode: false,
      offlineBypass: false,
      sandboxActive: false,
      showAuthScreen: false,
      landingRequested: false,
    }),
    true
  );

  // NEGATIVE SECURITY CHECK: when real accounts exist, NEVER bypass auth/landing!
  assert.equal(
    shouldBypassPublicLandingGate({
      authLoaded: true,
      hasAuthUser: false,
      accountCount: 1,
      publicDemoMode: false,
      offlineBypass: false,
      sandboxActive: false,
      showAuthScreen: false,
      landingRequested: false,
    }),
    false
  );

  // NEGATIVE CHECK: public demo mode keeps landing storefront unless sandbox is explicitly launched
  assert.equal(
    shouldBypassPublicLandingGate({
      authLoaded: true,
      hasAuthUser: false,
      accountCount: 0,
      publicDemoMode: true,
      offlineBypass: false,
      sandboxActive: false,
      showAuthScreen: false,
      landingRequested: false,
    }),
    false
  );

  // Explicit ?landing=1 request still lets the user inspect the landing page
  assert.equal(
    shouldBypassPublicLandingGate({
      authLoaded: true,
      hasAuthUser: false,
      accountCount: 0,
      publicDemoMode: false,
      offlineBypass: false,
      sandboxActive: false,
      showAuthScreen: false,
      landingRequested: true,
    }),
    false
  );

  // Authenticated user always enters workspace
  assert.equal(
    shouldBypassPublicLandingGate({
      authLoaded: true,
      hasAuthUser: true,
      accountCount: 3,
      publicDemoMode: true,
      offlineBypass: false,
      sandboxActive: false,
      showAuthScreen: false,
      landingRequested: true,
    }),
    true
  );

  // Explicit sandbox mode always enters workspace
  assert.equal(
    shouldBypassPublicLandingGate({
      authLoaded: true,
      hasAuthUser: false,
      accountCount: 2,
      publicDemoMode: true,
      offlineBypass: false,
      sandboxActive: true,
      showAuthScreen: false,
      landingRequested: false,
    }),
    true
  );
});

test('resolveClientsTabVisibility hides Clients by default for Engineering/R&D and respects explicit user toggles', () => {
  assert.equal(resolveClientsTabVisibility('software', null), false);
  assert.equal(resolveClientsTabVisibility('creator', null), false);
  assert.equal(resolveClientsTabVisibility('personal', null), false);
  assert.equal(resolveClientsTabVisibility('business', null), true);
  assert.equal(resolveClientsTabVisibility('software', true), true);
  assert.equal(resolveClientsTabVisibility('business', false), false);
});
