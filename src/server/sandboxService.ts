import type { PrismaClient } from '@prisma/client';
import type { SandboxExecutionResult, SandboxStateSummary } from '../types/notion';
import {
  createSandboxStore,
  executeSandboxRequest,
  getSandboxStateSummary,
  type SandboxRequestInput,
  type SandboxStore,
} from '../lib/agentAuditAndSandbox';
import { appendAgentAuditEntry } from './agentAuditService';

let activeSandboxStore: SandboxStore = createSandboxStore();

export function getWorkspaceSandboxSummary(): SandboxStateSummary {
  return getSandboxStateSummary(activeSandboxStore);
}

export function resetWorkspaceSandbox(): SandboxStateSummary {
  activeSandboxStore = createSandboxStore();
  return getSandboxStateSummary(activeSandboxStore);
}

export async function runWorkspaceSandboxRequest(
  prisma: PrismaClient,
  input: SandboxRequestInput
): Promise<SandboxExecutionResult> {
  const result = executeSandboxRequest(activeSandboxStore, input);
  const protocol = result.path.startsWith('/api/mcp')
    ? 'MCP'
    : result.path.includes('/ext-db/')
      ? 'EXTERNAL_DB'
      : 'REST';

  const auditEntry = await appendAgentAuditEntry(prisma, {
    environment: 'sandbox',
    protocol,
    actor: input.actor || 'Workspace Sandbox Tester',
    clientId: activeSandboxStore.sessionId,
    method: result.method,
    path: result.path,
    toolName: result.toolName,
    targetResource: result.targetResource,
    statusCode: result.statusCode,
    durationMs: result.durationMs,
    requestPayload: result.requestPayload,
    responsePayload: result.responsePayload,
  });

  return {
    ...result,
    auditEntryId: auditEntry.id,
  };
}
