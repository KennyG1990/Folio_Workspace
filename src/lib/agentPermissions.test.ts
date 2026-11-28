import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_AGENT_CAPABILITIES,
  AGENT_PERMISSION_PRESETS,
  IN_APP_COPILOT_CLIENT_ID,
  assertNoPrivilegeEscalation,
  detectPermissionPreset,
  getRequiredCapabilityForTool,
  hasCapability,
  normalizePersistedScopes,
  resolveEffectiveCapabilities,
  resolveEffectiveProjectPolicy,
} from './agentPermissions';

test('legacy read-only OAuth scopes map to non-high-impact read capabilities and never grant writes', () => {
  const scopes = ['pages:read', 'mcp:execute'];
  assert.equal(hasCapability(scopes, 'pages:read'), true);
  assert.equal(hasCapability(scopes, 'board:read'), true);
  assert.equal(hasCapability(scopes, 'compactor:read'), true);
  assert.equal(hasCapability(scopes, 'clerk:read'), true);
  assert.equal(hasCapability(scopes, 'policy:read'), true);

  assert.equal(hasCapability(scopes, 'pages:write'), false);
  assert.equal(hasCapability(scopes, 'board:write'), false);
  assert.equal(hasCapability(scopes, 'clerk:run'), false);
  assert.equal(hasCapability(scopes, 'clerk:approve'), false);
  assert.equal(hasCapability(scopes, 'policy:write'), false);
  assert.equal(hasCapability(scopes, 'keys:read'), false);
  assert.equal(hasCapability(scopes, 'keys:write'), false);
});

test('legacy pages:write expands to day-to-day writes while keeping high-impact capabilities opt-in', () => {
  const scopes = ['pages:read', 'pages:write', 'mcp:execute'];
  assert.equal(hasCapability(scopes, 'pages:write'), true);
  assert.equal(hasCapability(scopes, 'board:write'), true);
  assert.equal(hasCapability(scopes, 'compactor:run'), true);
  assert.equal(hasCapability(scopes, 'compactor:restore'), true);
  assert.equal(hasCapability(scopes, 'clerk:run'), true);

  // High-impact capabilities remain strictly opt-in
  assert.equal(hasCapability(scopes, 'policy:write'), false);
  assert.equal(hasCapability(scopes, 'clerk:approve'), false);
  assert.equal(hasCapability(scopes, 'keys:write'), false);
});

test('explicit canonical capabilities do not leak legacy expansions', () => {
  const scopes = ['pages:write', 'board:read', 'mcp:execute'];
  assert.equal(hasCapability(scopes, 'pages:write'), true);
  assert.equal(hasCapability(scopes, 'board:read'), true);
  assert.equal(hasCapability(scopes, 'board:write'), false);
  assert.equal(hasCapability(scopes, 'compactor:run'), false);
});

test('normalizePersistedScopes orders canonical capabilities and attaches mcp:execute', () => {
  const normalized = normalizePersistedScopes(['keys:write', 'pages:read', 'policy:write', 'invalid:scope']);
  assert.deepEqual(normalized, ['pages:read', 'policy:write', 'keys:write', 'mcp:execute']);
});

test('detectPermissionPreset accurately detects presets and custom combinations', () => {
  const builderPreset = AGENT_PERMISSION_PRESETS.find((p) => p.id === 'builder')!;
  assert.equal(detectPermissionPreset(builderPreset.capabilities), 'builder');
  assert.equal(detectPermissionPreset([...ALL_AGENT_CAPABILITIES]), 'full_delegate');
  assert.equal(detectPermissionPreset(['pages:read', 'policy:write']), 'custom');
});

test('anti-privilege-escalation blocks in-app copilot from editing its own permissions', () => {
  const check = assertNoPrivilegeEscalation({
    callerClientId: IN_APP_COPILOT_CLIENT_ID,
    callerScopes: [...ALL_AGENT_CAPABILITIES],
    callerIsDirectHumanAdmin: false,
    targetClientId: IN_APP_COPILOT_CLIENT_ID,
    requestedScopes: ['pages:read'],
  });
  assert.equal(check.allowed, false);
  assert.equal(check.statusCode, 403);
  assert.match(check.reason || '', /cannot modify the built-in Folio In-App Model/i);
});

test('anti-privilege-escalation blocks external MCP key from self-edit or granting scopes it lacks', () => {
  const selfEdit = assertNoPrivilegeEscalation({
    callerClientId: 'folio_claude_abc',
    callerScopes: ['keys:read', 'keys:write', 'pages:read'],
    callerIsDirectHumanAdmin: false,
    targetClientId: 'folio_claude_abc',
    requestedScopes: ['pages:read'],
  });
  assert.equal(selfEdit.allowed, false);
  assert.equal(selfEdit.statusCode, 403);

  const escalate = assertNoPrivilegeEscalation({
    callerClientId: 'folio_claude_abc',
    callerScopes: ['keys:read', 'keys:write', 'pages:read', 'board:read'],
    callerIsDirectHumanAdmin: false,
    targetClientId: 'folio_codex_xyz',
    requestedScopes: ['pages:read', 'clerk:approve', 'policy:write'],
  });
  assert.equal(escalate.allowed, false);
  assert.equal(escalate.statusCode, 403);
  assert.deepEqual(escalate.disallowedCapabilities, ['clerk:approve', 'policy:write']);

  const allowedSubset = assertNoPrivilegeEscalation({
    callerClientId: 'folio_claude_abc',
    callerScopes: ['keys:read', 'keys:write', 'pages:read', 'board:read'],
    callerIsDirectHumanAdmin: false,
    targetClientId: 'folio_codex_xyz',
    requestedScopes: ['pages:read', 'board:read'],
  });
  assert.equal(allowedSubset.allowed, true);
  assert.equal(allowedSubset.statusCode, 200);
});

test('direct human admin can edit any actor including folio-in-app-copilot', () => {
  const check = assertNoPrivilegeEscalation({
    callerClientId: 'human-admin',
    callerScopes: [],
    callerIsDirectHumanAdmin: true,
    targetClientId: IN_APP_COPILOT_CLIENT_ID,
    requestedScopes: ['pages:read', 'policy:write'],
  });
  assert.equal(check.allowed, true);
});

test('getRequiredCapabilityForTool differentiates read vs write modes accurately', () => {
  assert.equal(getRequiredCapabilityForTool('run_board_clerk', { mode: 'dry_run' }), 'clerk:read');
  assert.equal(getRequiredCapabilityForTool('run_board_clerk', { mode: 'execute' }), 'clerk:run');
  assert.equal(getRequiredCapabilityForTool('approve_clerk_retirement_batch'), 'clerk:approve');
  assert.equal(getRequiredCapabilityForTool('update_workspace_policy'), 'policy:write');
  assert.equal(getRequiredCapabilityForTool('upsert_project_policy_override'), 'policy:write');
  assert.equal(getRequiredCapabilityForTool('create_mcp_client_key'), 'keys:write');
  assert.equal(getRequiredCapabilityForTool('wiki_query', { saveToWiki: false }), 'pages:read');
  assert.equal(getRequiredCapabilityForTool('wiki_query', { saveToWiki: true }), 'pages:write');
});

test('resolveEffectiveProjectPolicy layers non-null overrides cleanly over global defaults', () => {
  const globalCompaction = {
    autoEnabled: true,
    maxPageChars: 15000,
    targetDigestChars: 1000,
    staleDays: 14,
    editCooldownMinutes: 30,
  };
  const globalClerk = {
    activeCap: 20,
    maxDetailsChars: 300,
    retirementWaitHours: 6,
    editCooldownMinutes: 30,
    ownerPageStateMaxChars: 1500,
    ownerPageBodyMaxChars: 30000,
    queueMaxChars: 6000,
    requireApprovalForRetirement: true,
    protectedPatterns: ['DEPLOY LOCK', 'CONTRACT - READ FIRST'],
  };

  const inherited = resolveEffectiveProjectPolicy(globalCompaction, globalClerk, null);
  assert.equal(inherited.retirementWaitHours, 6);
  assert.equal(inherited.activeCap, 20);
  assert.deepEqual(inherited.overriddenFields, []);

  const overridden = resolveEffectiveProjectPolicy(globalCompaction, globalClerk, {
    projectId: 'proj_x4_ailive',
    projectTitle: 'x4_AiLive',
    retirementWaitHours: 12,
    activeCap: 15,
    maxDetailsChars: null,
    protectedPatterns: ['DEPLOY LOCK', 'CONTRACT - READ FIRST', 'RELEASE GATE'],
  });
  assert.equal(overridden.retirementWaitHours, 12);
  assert.equal(overridden.activeCap, 15);
  assert.equal(overridden.maxDetailsChars, 300);
  assert.equal(overridden.editCooldownMinutes, 30);
  assert.deepEqual(overridden.protectedPatterns, ['DEPLOY LOCK', 'CONTRACT - READ FIRST', 'RELEASE GATE']);
  assert.deepEqual(overridden.overriddenFields, [
    'retirementWaitHours',
    'activeCap',
    'protectedPatterns',
  ]);
});

test('resolveEffectiveCapabilities handles empty or malformed inputs safely', () => {
  assert.deepEqual(resolveEffectiveCapabilities([]), []);
  assert.deepEqual(resolveEffectiveCapabilities(null), []);
  assert.deepEqual(resolveEffectiveCapabilities(undefined), []);
});
