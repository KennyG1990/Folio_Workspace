import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateLaunchOwnershipSavings,
  compareReleaseVersions,
  createSandboxShowcaseWorkspace,
  generateSelfHostedDockerComposeYaml,
  isAllowedReleaseArchivePath,
  LAUNCH_LICENSE_EDITIONS,
} from './selfHostedReleaseEngine';

describe('selfHostedReleaseEngine', () => {
  it('calculates impulse-buy $19 Personal and $39 Pro launch payback in days', () => {
    const everyday = calculateLaunchOwnershipSavings({
      selectedToolIds: ['notion', 'sunsama'],
      seats: 1,
    });
    assert.equal(everyday.recommendedEdition, 'personal_launch');
    assert.equal(everyday.oneTimeLaunchPriceUsd, 19);
    assert.equal(everyday.incumbentMonthlyUsd, 32); // Notion $12 + Sunsama $20
    assert.ok(everyday.paybackDays !== null && everyday.paybackDays <= 18);
    assert.equal(everyday.yearOneNetSavingsUsd, 32 * 12 - 19);

    const pro = calculateLaunchOwnershipSavings({
      selectedToolIds: ['notion', 'sunsama', 'calendly', 'honeybook'],
      seats: 1,
    });
    assert.equal(pro.recommendedEdition, 'pro_studio_launch');
    assert.equal(pro.oneTimeLaunchPriceUsd, 39);
    assert.ok(pro.paybackDays !== null && pro.paybackDays <= 15);
    assert.ok(pro.threeYearNetSavingsUsd > 2500);
    assert.equal(LAUNCH_LICENSE_EDITIONS.personal_launch.launchPriceUsd, 19);
    assert.equal(LAUNCH_LICENSE_EDITIONS.pro_studio_launch.launchPriceUsd, 39);
  });

  it('compares semantic and calendar release versions deterministically', () => {
    assert.equal(compareReleaseVersions('1.4.0', '1.4.1'), 1);
    assert.equal(compareReleaseVersions('v1.4.0', '1.5.0'), 1);
    assert.equal(compareReleaseVersions('1.4.0', '1.4.0'), 0);
    assert.equal(compareReleaseVersions('1.5.0', '1.4.9'), -1);
    assert.equal(compareReleaseVersions('2026.11.26', '2026.11.27'), 1);
    assert.equal(compareReleaseVersions('invalid', '1.4.0'), 0);
  });

  it('rejects path traversal, .env, SQLite DBs, and node_modules in update archives (negative check)', () => {
    assert.equal(isAllowedReleaseArchivePath('server.ts'), true);
    assert.equal(isAllowedReleaseArchivePath('prisma/schema.prisma'), true);
    assert.equal(isAllowedReleaseArchivePath('src/App.tsx'), true);
    assert.equal(isAllowedReleaseArchivePath('public/manifest.json'), true);

    assert.equal(isAllowedReleaseArchivePath('../.env'), false);
    assert.equal(isAllowedReleaseArchivePath('src/../../etc/passwd'), false);
    assert.equal(isAllowedReleaseArchivePath('/etc/shadow'), false);
    assert.equal(isAllowedReleaseArchivePath('.env'), false);
    assert.equal(isAllowedReleaseArchivePath('.git/config'), false);
    assert.equal(isAllowedReleaseArchivePath('prisma/folio.db'), false);
    assert.equal(isAllowedReleaseArchivePath('src/folio.db-wal'), false);
    assert.equal(isAllowedReleaseArchivePath('node_modules/pkg/index.js'), false);
    assert.equal(isAllowedReleaseArchivePath('deploy/update.sh'), false);
  });

  it('generates clean Sandbox showcase pages with zero personal owner notes and valid docker-compose', () => {
    const ws = createSandboxShowcaseWorkspace('test_sb');
    const serialized = JSON.stringify(ws);
    assert.ok(ws.pages.page_welcome);
    assert.ok(ws.pages.page_sandbox_db?.database);
    assert.equal(serialized.includes('KennySmith'), false);
    assert.equal(serialized.includes('KotOR'), false);
    assert.equal(serialized.includes('AiLive'), false);

    const compose = generateSelfHostedDockerComposeYaml({
      licenseKey: 'FOLIO-SOV-TEST.123456',
      updateFeedUrl: 'https://folio.example.com/',
    });
    assert.ok(compose.includes('FOLIO-SOV-TEST.123456'));
    assert.ok(compose.includes('https://folio.example.com'));
    assert.ok(compose.includes('./folio-data:/data'));
  });
});
