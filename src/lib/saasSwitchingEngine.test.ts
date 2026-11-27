import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPortableWorkspaceExportBundle,
  calculateSwitchingRoi,
  canPerformWorkspaceAction,
  COMPETITOR_SAMPLE_EXPORTS,
  mergeTodayPlannerStates,
  parseAndDryRunCompetitorImport,
  sha256HexSync,
} from './saasSwitchingEngine';
import type { NotionPage } from '../types/notion';

describe('saasSwitchingEngine', () => {
  it('calculates solo consultant and boutique agency ROI accurately', () => {
    const solo = calculateSwitchingRoi({
      selectedToolIds: ['notion', 'sunsama', 'calendly', 'honeybook', 'otter'],
      seats: 1,
      billingCadence: 'monthly',
      billableRateUsd: 150,
    });
    // Notion 12 + Sunsama 20 + Calendly 12 + HoneyBook (20+19=39) + Otter 17 = $100/mo
    assert.equal(solo.recommendedTier, 'solo_cloud');
    assert.equal(solo.incumbentMonthlyUsd, 100);
    assert.equal(solo.folioMonthlyUsd, 29);
    assert.equal(solo.netAnnualToolSavingsUsd, (100 - 29) * 12);
    assert.ok(solo.weeklyHoursReclaimed > 2);
    assert.ok(solo.sovereignBreakevenMonths !== null && solo.sovereignBreakevenMonths <= 3);

    const agency = calculateSwitchingRoi({
      selectedToolIds: ['notion', 'sunsama', 'honeybook', 'linear'],
      seats: 4,
      billingCadence: 'annual',
      billableRateUsd: 175,
    });
    assert.equal(agency.recommendedTier, 'agency_cloud');
    assert.equal(agency.folioMonthlyUsd, 65);
    assert.ok(agency.netAnnualToolSavingsUsd > 1800);
  });

  it('enforces RBAC action permissions strictly across owner, admin, member, and guest', () => {
    assert.equal(canPerformWorkspaceAction('owner', 'delete_workspace'), true);
    assert.equal(canPerformWorkspaceAction('admin', 'manage_billing'), true);
    assert.equal(canPerformWorkspaceAction('admin', 'delete_workspace'), false);
    assert.equal(canPerformWorkspaceAction('member', 'edit_pages'), true);
    assert.equal(canPerformWorkspaceAction('member', 'manage_members'), false);
    assert.equal(canPerformWorkspaceAction('guest', 'comment'), true);
    assert.equal(canPerformWorkspaceAction('guest', 'edit_pages'), false);
  });

  it('parses Linear CSV, Trello JSON, and Todoist CSV exports with dry-run metrics', () => {
    const linearReport = parseAndDryRunCompetitorImport(
      COMPETITOR_SAMPLE_EXPORTS.linear.fileName,
      COMPETITOR_SAMPLE_EXPORTS.linear.content
    );
    assert.equal(linearReport.platform, 'linear');
    assert.equal(linearReport.totalTasks, 4);
    assert.equal(linearReport.completedTasks, 1);
    assert.equal(linearReport.highPriorityTasks, 2);
    assert.equal(linearReport.pagesToImport.length, 2);
    assert.equal(linearReport.todayBacklogCandidates.length, 3);

    const trelloReport = parseAndDryRunCompetitorImport(
      COMPETITOR_SAMPLE_EXPORTS.trello.fileName,
      COMPETITOR_SAMPLE_EXPORTS.trello.content
    );
    assert.equal(trelloReport.platform, 'trello');
    assert.equal(trelloReport.totalTasks, 3);
    assert.equal(trelloReport.completedTasks, 1);
    assert.equal(trelloReport.inProgressTasks, 1);
    assert.equal(trelloReport.pagesToImport[0]?.database?.defaultView, 'board');

    const todoistReport = parseAndDryRunCompetitorImport(
      COMPETITOR_SAMPLE_EXPORTS.todoist.fileName,
      COMPETITOR_SAMPLE_EXPORTS.todoist.content
    );
    assert.equal(todoistReport.platform, 'todoist');
    assert.equal(todoistReport.totalTasks, 3);
    assert.equal(todoistReport.highPriorityTasks, 1);
  });

  it('rejects empty or malformed competitor export payloads cleanly (negative check)', () => {
    assert.throws(() => parseAndDryRunCompetitorImport('empty.csv', '   '), /empty/i);
    assert.throws(() => parseAndDryRunCompetitorImport('bad.json', '{broken'), /Invalid JSON/i);
    assert.throws(
      () => parseAndDryRunCompetitorImport('unknown.csv', 'Foo,Bar\n1,2'),
      /Could not locate a Title/i
    );
  });

  it('builds a zero-lock-in portable export bundle with Markdown frontmatter, CSV tables, and schedule', () => {
    const samplePages: Record<string, NotionPage> = {
      p1: {
        id: 'p1',
        title: 'Client Strategy Spec',
        icon: '📋',
        cover: null,
        parentId: null,
        pageType: 'database',
        isFavorite: true,
        isTrashed: false,
        style: { font: 'sans', smallText: false, fullWidth: false },
        tags: ['retainer', 'q1'],
        mcpExposed: false,
        order: 'a0',
        createdAt: 1764100000000,
        updatedAt: 1764100000000,
        hlc: '1764100000000:0001:dev1',
        blocks: {
          b1: {
            id: 'b1',
            type: 'paragraph',
            content: 'Deliver clean audit milestones.',
            order: 'a0',
            hlc: '1764100000000:0001:dev1',
          },
        },
        database: {
          id: 'db1',
          title: 'Client Strategy Spec',
          icon: '📋',
          defaultView: 'table',
          groupByPropertyId: 'prop_status',
          hlc: '1764100000000:0001:dev1',
          properties: [
            { id: 'prop_title', name: 'Name', type: 'title' },
            { id: 'prop_status', name: 'Status', type: 'select', options: ['Done'] },
          ],
          rows: {
            r1: {
              id: 'r1',
              order: 'a0',
              hlc: '1764100000000:0001:dev1',
              properties: { prop_title: 'Kickoff Deck', prop_status: 'Done' },
            },
          },
        },
      },
    };

    const bundle = buildPortableWorkspaceExportBundle({
      workspaceId: 'default',
      workspaceName: 'Northstar Studio',
      pages: samplePages,
      todayPlannerState: {
        dailyCapacityMinutes: 360,
        blocksByDate: {
          '2026-11-26': [
            {
              id: 'tb_1',
              dateKey: '2026-11-26',
              taskId: null,
              pageId: 'p1',
              projectId: 'p1',
              projectTitle: 'Client Strategy Spec',
              projectIcon: '📋',
              title: 'Review kickoff deck',
              startMinutes: 540,
              durationMinutes: 60,
              completed: false,
              priority: 'high',
              rolledOverCount: 0,
            },
          ],
        },
      },
      exportedBy: 'Ken Smith',
      nowIso: '2026-11-26T18:00:00.000Z',
    });

    assert.equal(
      sha256HexSync('abc'),
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    );
    assert.equal(bundle.format, 'folio-portable-export-v1');
    assert.equal(bundle.summary.pageCount, 1);
    assert.equal(bundle.summary.databaseCount, 1);
    assert.equal(bundle.summary.scheduledDayCount, 1);
    assert.equal(bundle.integrityManifest.algorithm, 'SHA-256');
    assert.equal(bundle.integrityManifest.fileCount, 3);
    assert.equal(bundle.integrityManifest.bundleSha256.length, 64);
    assert.equal(bundle.markdownFiles[0]?.checksumHex.length, 64);
    assert.equal(bundle.csvDatabases[0]?.checksumHex.length, 64);
    assert.ok(bundle.markdownFiles[0]?.content.includes('title: "Client Strategy Spec"'));
    assert.ok(bundle.csvDatabases[0]?.csvContent.includes('Kickoff Deck'));
  });

  it('merges desktop and mobile TodayPlanner schedules deterministically without dropping blocks', () => {
    const localState = {
      dailyCapacityMinutes: 360,
      blocksByDate: {
        '2026-11-26': [
          {
            id: 'tb_desktop',
            dateKey: '2026-11-26',
            taskId: null,
            pageId: 'p1',
            projectId: 'p1',
            projectTitle: 'Retainer',
            projectIcon: '📁',
            title: 'Desktop focus block',
            startMinutes: 540,
            durationMinutes: 60,
            completed: false,
            priority: 'high' as const,
            rolledOverCount: 0,
          },
        ],
      },
    };

    const remotePayload = {
      schemaVersion: 1 as const,
      updatedAtMs: 2000,
      deviceId: 'mobile_dev',
      planner: {
        dailyCapacityMinutes: 420,
        blocksByDate: {
          '2026-11-26': [
            {
              id: 'tb_desktop',
              dateKey: '2026-11-26',
              taskId: null,
              pageId: 'p1',
              projectId: 'p1',
              projectTitle: 'Retainer',
              projectIcon: '📁',
              title: 'Desktop focus block',
              startMinutes: 540,
              durationMinutes: 60,
              completed: true,
              priority: 'high' as const,
              rolledOverCount: 0,
            },
            {
              id: 'tb_mobile',
              dateKey: '2026-11-26',
              taskId: null,
              pageId: 'p1',
              projectId: 'p1',
              projectTitle: 'Retainer',
              projectIcon: '📁',
              title: 'Mobile client follow-up',
              startMinutes: 630,
              durationMinutes: 30,
              completed: false,
              priority: 'medium' as const,
              rolledOverCount: 0,
            },
          ],
        },
      },
    };

    const res = mergeTodayPlannerStates(localState, 1000, remotePayload);
    assert.equal(res.changed, true);
    assert.equal(res.merged.dailyCapacityMinutes, 420);
    assert.equal(res.merged.blocksByDate['2026-11-26']?.length, 2);
    assert.equal(res.merged.blocksByDate['2026-11-26']?.[0]?.completed, true);
  });

  it('blocks SSRF private/loopback webhook URLs and verifies HMAC sovereign license keys', async () => {
    const {
      validateOutboundWebhookUrl,
      issueSovereignLicenseKey,
      verifySovereignLicenseKey,
    } = await import('../server/saasPlatformService');

    assert.equal(validateOutboundWebhookUrl('https://hooks.zapier.com/hooks/catch/123/abc').ok, true);
    assert.equal(validateOutboundWebhookUrl('http://hooks.zapier.com/insecure').ok, false);
    assert.equal(validateOutboundWebhookUrl('https://localhost:3000/api/internal').ok, false);
    assert.equal(validateOutboundWebhookUrl('https://127.0.0.1/secret').ok, false);
    assert.equal(validateOutboundWebhookUrl('https://169.254.169.254/latest/meta-data').ok, false);
    assert.equal(validateOutboundWebhookUrl('https://192.168.1.10/webhook').ok, false);

    const signedKey = issueSovereignLicenseKey('default', 'ken@northstar.studio');
    const validCheck = verifySovereignLicenseKey(signedKey);
    assert.equal(validCheck.ok, true);
    if (validCheck.ok) {
      assert.equal(validCheck.workspaceId, 'default');
      assert.equal(validCheck.ownerEmail, 'ken@northstar.studio');
    }

    const tamperedCheck = verifySovereignLicenseKey(`${signedKey.slice(0, -3)}ZZZ`);
    assert.equal(tamperedCheck.ok, false);
  });
});
