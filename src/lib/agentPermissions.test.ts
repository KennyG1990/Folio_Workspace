import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  ALL_AGENT_CAPABILITIES,
  AGENT_PERMISSION_PRESETS,
  IN_APP_COPILOT_CLIENT_ID,
  assertNoPrivilegeEscalation,
  checkToolCapabilityAccess,
  countEffectiveAuditWrites,
  detectPermissionPreset,
  getRequiredCapabilitiesForTool,
  getRequiredCapabilityForTool,
  hasCapability,
  isMutatingMcpToolCall,
  normalizePersistedScopes,
  resolveEffectiveCapabilities,
  resolveEffectiveProjectPolicy,
} from './agentPermissions';
import { ALL_APP_VIEW_IDS, JARVIS_ALLOWED_VIEWS, isValidAppViewId } from './jarvisHarness';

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

test('every declared MCP tool in server.ts has an explicit non-null capability policy', () => {
  const serverSource = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
  const mcpStart = serverSource.indexOf('const MCP_TOOLS = [');
  assert.ok(mcpStart > 0, 'Expected const MCP_TOOLS = [ in server.ts');
  const mcpEnd = serverSource.indexOf("app.get('/api/mcp/manifest'", mcpStart);
  assert.ok(mcpEnd > mcpStart, 'Expected /api/mcp/manifest after MCP_TOOLS');
  const mcpBlock = serverSource.slice(mcpStart, mcpEnd);
  const declaredTools = Array.from(mcpBlock.matchAll(/^\s{6}name:\s*'([a-z0-9_]+)'/gm)).map(
    (m) => m[1]
  );

  assert.ok(declaredTools.length >= 74, `Expected >=74 MCP tools, found ${declaredTools.length}`);
  const unmapped = declaredTools.filter((name) => getRequiredCapabilitiesForTool(name) === null);
  assert.deepEqual(unmapped, [], `Unmapped MCP tools found: ${unmapped.join(', ')}`);
});

test('checkToolCapabilityAccess fails closed on unknown tools and blocks read-only tokens on all mutating board/workflow tools', () => {
  const unknown = checkToolCapabilityAccess([...ALL_AGENT_CAPABILITIES], 'nonexistent_future_tool');
  assert.equal(unknown.allowed, false);
  assert.equal(unknown.unmappedTool, true);

  const readOnlyScopes = ['pages:read', 'mcp:execute'];
  for (const mutatingTool of [
    'create_channel',
    'unclaim_handoff_thread',
    'archive_handoff_thread',
    'link_github_to_thread',
    'dispatch_folio_workflow',
    'attach_file',
    'complete_spec_handoff',
    'notebooklm_import_to_board',
  ]) {
    const res = checkToolCapabilityAccess(readOnlyScopes, mutatingTool);
    assert.equal(res.allowed, false, `Expected read-only token to be blocked from ${mutatingTool}`);
  }

  // Cross-domain tools require BOTH pages:write and board:write under canonical scopes
  assert.equal(
    checkToolCapabilityAccess(['pages:write', 'board:read', 'mcp:execute'], 'complete_spec_handoff')
      .allowed,
    false
  );
  assert.equal(
    checkToolCapabilityAccess(['board:write', 'mcp:execute'], 'complete_spec_handoff').allowed,
    false
  );
  assert.equal(
    checkToolCapabilityAccess(['pages:write', 'board:write', 'mcp:execute'], 'complete_spec_handoff')
      .allowed,
    true
  );

  // Target-aware attachment capabilities
  assert.equal(
    getRequiredCapabilityForTool('attach_file', { targetType: 'page' }),
    'pages:write'
  );
  assert.equal(
    getRequiredCapabilityForTool('attach_file', { targetType: 'thread' }),
    'board:write'
  );
  assert.equal(
    checkToolCapabilityAccess(['board:read', 'mcp:execute'], 'read_attachment').allowed,
    true
  );
  assert.equal(
    checkToolCapabilityAccess(['keys:read', 'mcp:execute'], 'read_attachment').allowed,
    false
  );
});

test('countEffectiveAuditWrites ignores read-only MCP JSON-RPC POSTs, 202 queued approvals, and 4xx/5xx failures', () => {
  const count = countEffectiveAuditWrites([
    { method: 'POST', path: '/api/mcp', statusCode: 200, summary: 'MCP tools/list' },
    { method: 'POST', path: '/api/mcp', statusCode: 200, summary: 'MCP resources/list (12)' },
    {
      method: 'POST',
      path: '/api/mcp',
      statusCode: 200,
      summary: 'MCP search_pages ("roadmap", includeArchived=false) -> 4',
    },
    { method: 'POST', path: '/api/mcp', statusCode: 200, summary: 'MCP list_handoff_threads -> 8' },
    {
      method: 'POST',
      path: '/api/mcp',
      statusCode: 200,
      summary: 'MCP run_board_clerk (dry_run): 0 trims',
    },
    { method: 'POST', path: '/api/mcp', statusCode: 200, summary: 'MCP wiki_query (read)' },
    {
      method: 'POST',
      path: '/api/mcp',
      statusCode: 403,
      summary: 'MCP create_channel missing board:write',
    },
    {
      method: 'POST',
      path: '/api/mcp',
      statusCode: 202,
      summary: 'MCP guardrail paused/blocked archive_handoff_thread',
    },
    // Actual completed mutations below (4 total):
    {
      method: 'POST',
      path: '/api/mcp',
      statusCode: 200,
      summary: 'MCP create_handoff_thread (th_123)',
    },
    {
      method: 'POST',
      path: '/api/mcp',
      statusCode: 200,
      summary: 'MCP run_board_clerk (execute): 2 trims',
    },
    {
      method: 'POST',
      path: '/api/mcp',
      statusCode: 200,
      summary: 'MCP wiki_query (saveToWiki=true)',
    },
    {
      method: 'POST',
      path: '/api/v1/pages',
      statusCode: 201,
      summary: 'REST v1 create page',
    },
  ]);

  assert.equal(count, 4);
  assert.equal(isMutatingMcpToolCall('search_pages'), false);
  assert.equal(isMutatingMcpToolCall('create_channel'), true);
});

test('isValidAppViewId validates guardrails, page, and all top-level views while rejecting invalid query params', () => {
  assert.equal(JARVIS_ALLOWED_VIEWS.includes('guardrails'), true);
  assert.equal(ALL_APP_VIEW_IDS.length, 22);
  assert.equal(isValidAppViewId('guardrails'), true);
  assert.equal(isValidAppViewId('page'), true);
  assert.equal(isValidAppViewId('agent-board'), true);
  assert.equal(isValidAppViewId('nonexistent-view'), false);
  assert.equal(isValidAppViewId(''), false);
  assert.equal(isValidAppViewId(null), false);
});

