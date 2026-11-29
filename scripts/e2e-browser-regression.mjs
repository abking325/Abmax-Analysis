#!/usr/bin/env node
/**
 * Repeatable Headless Chromium Browser Lifecycle & Upgrade Regression Suite
 *
 * Covers:
 * - Untouched blank form Back / reload isolation (no false Continue Analysis)
 * - New Save, Update Save, rapid double-tap deduplication, Save as New Report, Retry Save after storage failure
 * - Back -> Home -> Cold Reload -> Continue Analysis bound identity & unsaved edit preservation
 * - Nested Scenario Edit -> Cancel -> Discard with 1200ms post-debounce non-resurrection check
 * - LIFO Escape / Back stack dismissal across SettingsModal + BackupModal
 * - Live workspace independence (zero "Convert to Report / Trade", Copy into Live isolation, Reset isolation)
 * - Live Coinbase BTC-USD spot feed HTTP & UI honesty labels + Manual EURUSD/XAUUSD disclosure
 * - Populated IndexedDB V1 -> V5 upgrade preservation in Chromium
 *
 * Usage:
 *   npm run build && npm run test:e2e
 * Optional env overrides:
 *   E2E_BASE_URL=http://127.0.0.1:4179
 *   PLAYWRIGHT_CORE_PATH=/path/to/playwright-core
 *   PLAYWRIGHT_CHROMIUM_PATH=/path/to/chromium
 */

import { createRequire } from 'module';
import fs, { existsSync } from 'fs';
import { spawn } from 'child_process';
import http from 'http';
import path from 'path';

const require = createRequire(import.meta.url);

function loadPlaywrightChromium() {
  const candidateModules = [
    process.env.PLAYWRIGHT_CORE_PATH,
    'playwright-core',
    'playwright',
    '/usr/local/share/bun-global/node_modules/playwright-core',
  ].filter(Boolean);

  for (const mod of candidateModules) {
    try {
      const loaded = require(mod);
      if (loaded?.chromium) return loaded.chromium;
    } catch {
      // Try next candidate
    }
  }
  throw new Error(
    'Unable to locate playwright-core or playwright. Install playwright or set PLAYWRIGHT_CORE_PATH.'
  );
}

function resolveChromiumExecutable(chromium) {
  const candidates = [
    process.env.PLAYWRIGHT_CHROMIUM_PATH,
    '/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell',
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  try {
    const defaultPath = chromium.executablePath();
    if (defaultPath && existsSync(defaultPath)) return defaultPath;
  } catch {
    // Fallback below
  }
  return undefined;
}

function assert(cond, msg) {
  if (!cond) {
    throw new Error(`ASSERTION FAILED: ${msg}`);
  }
  console.log(`[PASS] ${msg}`);
}

async function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const ok = await new Promise((resolve) => {
      const req = http.get(url, (res) => {
        res.resume();
        resolve(res.statusCode && res.statusCode < 500);
      });
      req.on('error', () => resolve(false));
      req.setTimeout(1000, () => {
        req.destroy();
        resolve(false);
      });
    });
    if (ok) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for preview server at ${url}`);
}

function startEphemeralPreview(port = 4179) {
  const distDir = path.resolve(process.cwd(), 'dist');
  if (!existsSync(distDir)) {
    throw new Error('Production build dist/ not found. Run "npm run build" before "npm run test:e2e".');
  }
  const proc = spawn(
    process.execPath,
    [path.resolve(process.cwd(), 'node_modules/vite/bin/vite.js'), 'preview', '--port', String(port), '--host', '127.0.0.1', '--strictPort'],
    { stdio: 'ignore', env: process.env }
  );
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    stop: () => {
      if (!proc.killed) {
        proc.kill('SIGTERM');
      }
    },
  };
}

async function dismissSplash(page) {
  await page
    .waitForSelector('div[aria-label="AbMax Analysis Launch Screen"]', {
      state: 'detached',
      timeout: 8000,
    })
    .catch(() => {});
  await page.waitForSelector('button:has-text("Start Analysis")', { timeout: 10000 });
}

async function inspectIDB(page) {
  return page.evaluate(async () => {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open('abmax_analysis_db');
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        const version = db.version;
        const stores = Array.from(db.objectStoreNames);
        const readAll = (storeName) =>
          new Promise((res, rej) => {
            if (!stores.includes(storeName)) return res([]);
            const tx = db.transaction(storeName, 'readonly');
            const st = tx.objectStore(storeName);
            const r = st.getAll();
            r.onsuccess = () => res(r.result);
            r.onerror = () => rej(r.error);
          });
        Promise.all([
          readAll('reports'),
          readAll('draft'),
          readAll('templates'),
          readAll('images'),
          readAll('live_workspace'),
        ])
          .then(([reports, drafts, templates, images, liveWorkspaces]) => {
            db.close();
            resolve({ version, stores, reports, drafts, templates, images, liveWorkspaces });
          })
          .catch((e) => {
            db.close();
            reject(e);
          });
      };
    });
  });
}

async function run() {
  const chromium = loadPlaywrightChromium();
  const executablePath = resolveChromiumExecutable(chromium);

  let serverHandle = null;
  const baseUrl = process.env.E2E_BASE_URL || (() => {
    serverHandle = startEphemeralPreview(4179);
    return serverHandle.baseUrl;
  })();

  await waitForServer(baseUrl);

  const browser = await chromium.launch({
    ...(executablePath ? { executablePath } : {}),
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });

  const pageErrors = [];
  const consoleErrors = [];

  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });

    // =========================================================================
    // SUITE A: Save Lifecycle, Continue/Reload, Nested Cancel & Debounce
    // =========================================================================
    const pageA = await context.newPage();
    pageA.setDefaultTimeout(10000);
    pageA.on('pageerror', (err) => {
      console.error('[PAGEERROR pageA]', err.message);
      pageErrors.push(`pageA: ${err.message}`);
    });
    pageA.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await pageA.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await dismissSplash(pageA);

    // 1. Untouched blank form -> Back -> NO Continue Analysis (even across reload)
    await pageA.getByRole('button', { name: /Start Analysis/i }).click();
    await pageA.waitForSelector('input[placeholder*="Optional — name this analysis"]');
    await pageA.getByRole('button', { name: /^Back$/i }).click();
    await pageA.waitForSelector('button:has-text("Start Analysis")');
    assert(
      (await pageA.locator('button:has-text("Continue Analysis")').count()) === 0,
      'Untouched blank form does not show false Continue Analysis on Home'
    );

    await pageA.reload({ waitUntil: 'domcontentloaded' });
    await dismissSplash(pageA);
    assert(
      (await pageA.locator('button:has-text("Continue Analysis")').count()) === 0,
      'Untouched blank form still shows no Continue Analysis after reload'
    );

    // 2. New Save + Subsequent Update Save + Double-tap dedupe
    await pageA.getByRole('button', { name: /Start Analysis/i }).click();
    const titleInput = pageA.locator('input[placeholder*="Optional — name this analysis"]');
    await titleInput.fill('E2E First Report');
    await pageA.waitForTimeout(1000);
    await pageA.getByRole('button', { name: /^Save$/i }).click();
    await pageA.waitForTimeout(600);

    let dbState = await inspectIDB(pageA);
    assert(dbState.reports.length === 1, `New analysis -> Save creates exactly 1 report (got ${dbState.reports.length})`);
    const id1 = dbState.reports[0].id;
    assert(dbState.reports[0].title === 'E2E First Report', 'Saved report 1 title matches input');

    await titleInput.fill('E2E First Report Updated');
    await pageA.waitForTimeout(300);
    const saveBtn = pageA.getByRole('button', { name: /^Save$/i });
    await saveBtn.click();
    await saveBtn.click().catch(() => {});
    await pageA.waitForTimeout(700);

    dbState = await inspectIDB(pageA);
    assert(dbState.reports.length === 1, `Subsequent Save + double-tap keeps count at 1 (got ${dbState.reports.length})`);
    assert(dbState.reports[0].id === id1, 'Subsequent Save updated the exact same report ID');
    assert(dbState.reports[0].title === 'E2E First Report Updated', 'Updated title persisted in IDB');

    // 3. Back -> Reload -> Continue Analysis restores bound identity
    await pageA.getByRole('button', { name: /^Back$/i }).click();
    await pageA.waitForSelector('button:has-text("Continue Analysis")');
    await pageA.reload({ waitUntil: 'domcontentloaded' });
    await dismissSplash(pageA);
    await pageA.getByRole('button', { name: /Continue Analysis/i }).click();
    await pageA.waitForSelector('input[placeholder*="Optional — name this analysis"]');
    assert(
      (await titleInput.inputValue()) === 'E2E First Report Updated',
      'Continue Analysis after cold reload restores bound report title'
    );

    // 4. Save as New Report creates distinct ID, leaves original untouched, subsequent Save targets new ID
    await pageA.getByRole('button', { name: /Save as New Report/i }).click();
    await pageA.waitForTimeout(700);
    dbState = await inspectIDB(pageA);
    assert(dbState.reports.length === 2, `Save as New Report creates 2nd report (got ${dbState.reports.length})`);
    const rOrig = dbState.reports.find((r) => r.id === id1);
    const rNew = dbState.reports.find((r) => r.id !== id1);
    assert(Boolean(rOrig && rNew), 'Distinct original and new report IDs exist in IDB');
    const id2 = rNew.id;

    await titleInput.fill('E2E Second Copy Edited');
    await pageA.waitForTimeout(200);
    await pageA.getByRole('button', { name: /^Save$/i }).click();
    await pageA.waitForTimeout(700);
    dbState = await inspectIDB(pageA);
    assert(dbState.reports.length === 2, 'Subsequent Save after Save as New keeps count at 2');
    assert(
      dbState.reports.find((r) => r.id === id1)?.title === 'E2E First Report Updated',
      'Original report id1 remained untouched'
    );
    assert(
      dbState.reports.find((r) => r.id === id2)?.title === 'E2E Second Copy Edited',
      'New report id2 updated cleanly'
    );

    // 5. Unsaved edit on bound report -> Back -> Reload -> Continue -> Save updates bound report
    await titleInput.fill('E2E Unsaved On Bound');
    await pageA.getByRole('button', { name: /^Back$/i }).click();
    await pageA.waitForSelector('button:has-text("Continue Analysis")');
    await pageA.reload({ waitUntil: 'domcontentloaded' });
    await dismissSplash(pageA);
    await pageA.getByRole('button', { name: /Continue Analysis/i }).click();
    await pageA.waitForSelector('input[placeholder*="Optional — name this analysis"]');
    assert(
      (await titleInput.inputValue()) === 'E2E Unsaved On Bound',
      'Continue Analysis after reload preserved unsaved edit on top of bound report'
    );
    await pageA.getByRole('button', { name: /^Save$/i }).click();
    await pageA.waitForTimeout(700);
    dbState = await inspectIDB(pageA);
    assert(dbState.reports.length === 2, 'Saving resumed bound draft updates id2 without duplicating');
    assert(
      dbState.reports.find((r) => r.id === id2)?.title === 'E2E Unsaved On Bound',
      'Bound report id2 updated cleanly after Continue + reload'
    );

    // 6. Failed save retains entered data and Retry Save succeeds
    await titleInput.fill('E2E Failed Save Retention');
    await pageA.evaluate(() => {
      window.__origPut = IDBObjectStore.prototype.put;
      window.__failNextReportsPut = true;
      IDBObjectStore.prototype.put = function (...args) {
        if (window.__failNextReportsPut && this.name === 'reports') {
          window.__failNextReportsPut = false;
          throw new DOMException('Simulated storage failure', 'QuotaExceededError');
        }
        return window.__origPut.apply(this, args);
      };
    });
    await pageA.getByRole('button', { name: /^Save$/i }).click();
    await pageA.waitForSelector('text=Save failed — your analysis is still open', { timeout: 5000 });
    assert(
      (await titleInput.inputValue()) === 'E2E Failed Save Retention',
      'Failed save retains all entered title text in the editor'
    );
    await pageA.evaluate(() => {
      if (window.__origPut) {
        IDBObjectStore.prototype.put = window.__origPut;
      }
    });
    await pageA.getByRole('button', { name: /Retry Save/i }).click();
    await pageA.waitForTimeout(700);
    dbState = await inspectIDB(pageA);
    assert(
      dbState.reports.length === 2 && dbState.reports.find((r) => r.id === id2)?.title === 'E2E Failed Save Retention',
      'Retry Save after failure succeeds cleanly and updates id2'
    );

    // 7. Nested Scenario Edit -> Cancel -> Discard + 1200ms debounce non-resurrection check
    await pageA.getByRole('button', { name: /Add Scenario/i }).click();
    const scenarioDescTextarea = pageA
      .locator('textarea[placeholder*="Expected narrative and context"]')
      .first();
    await scenarioDescTextarea.fill('Saved Baseline Description');
    await pageA.getByRole('button', { name: /Save Scenario/i }).first().click();
    await pageA.waitForTimeout(300);

    await pageA.getByRole('button', { name: /Edit Scenario/i }).first().click();
    await scenarioDescTextarea.fill('UNSAVED_SCENARIO_EDIT_SHOULD_VANISH');
    await pageA.locator('button:visible').filter({ hasText: /^Cancel$/ }).first().click();
    await pageA.getByRole('button', { name: /Discard changes/i }).click();

    await pageA.waitForTimeout(1200);
    await pageA.getByRole('button', { name: /Edit Scenario/i }).first().click();
    const postCancelDesc = await scenarioDescTextarea.inputValue();
    assert(
      postCancelDesc === 'Saved Baseline Description' &&
        !postCancelDesc.includes('UNSAVED_SCENARIO_EDIT_SHOULD_VANISH'),
      'Nested Scenario Cancel discarded edits and did NOT resurrect after 1200ms debounce'
    );
    await pageA.locator('button:visible').filter({ hasText: /^Cancel$/ }).first().click();

    // Save Scenario baseline into id2
    await pageA.getByRole('button', { name: /^Save$/i }).click();
    await pageA.waitForTimeout(500);

    // =========================================================================
    // SUITE B: LIFO Back Stack, Live Isolation, Real Coinbase Feed, V1->V5 IDB Upgrade
    // =========================================================================
    await pageA.evaluate(() => window.scrollTo(0, 0));
    await pageA.getByRole('button', { name: 'Open navigation menu' }).click();
    await pageA.waitForSelector('div[role="dialog"][aria-label="Navigation Menu"]');
    await pageA.locator('div[role="dialog"][aria-label="Navigation Menu"] button:has-text("Settings")').click();
    await pageA.waitForSelector('div[role="dialog"][aria-label="Settings"]');
    await pageA.getByRole('button', { name: /Export Report Backup/i }).click();
    await pageA.waitForSelector('div[role="dialog"][aria-label="Backup & Restore Data"]');

    await pageA.keyboard.press('Escape');
    await pageA.waitForTimeout(150);
    assert(
      (await pageA.locator('div[role="dialog"][aria-label="Backup & Restore Data"]').count()) === 0 &&
        (await pageA.locator('div[role="dialog"][aria-label="Settings"]').count()) === 1,
      'First Escape closed child BackupModal while keeping parent SettingsModal open (LIFO)'
    );
    await pageA.keyboard.press('Escape');
    await pageA.waitForTimeout(150);
    assert(
      (await pageA.locator('div[role="dialog"][aria-label="Settings"]').count()) === 0,
      'Second Escape closed SettingsModal cleanly'
    );

    // Copy into Live -> Navigate to Live -> Reset isolation
    await pageA.getByRole('button', { name: /Copy into Live/i }).first().click();
    await pageA.waitForSelector('text=Copied to Live', { timeout: 3000 });
    await pageA.evaluate(() => window.scrollTo(0, 0));
    await pageA.getByRole('button', { name: 'Open navigation menu' }).click();
    await pageA.locator('div[role="dialog"][aria-label="Navigation Menu"] button:has-text("Live")').click();
    await pageA.waitForSelector('button:has-text("Reset Live")', { timeout: 5000 });

    const liveBodyText = await pageA.locator('#root').innerText();
    assert(
      !/Convert to Report|Convert to Trade/i.test(liveBodyText),
      'Live workspace has ZERO "Convert to Report / Trade" UI controls'
    );

    await pageA.getByRole('button', { name: /Reset XAUUSD/i }).click();
    await pageA.getByRole('button', { name: /Confirm Reset XAUUSD/i }).click();
    await pageA.waitForTimeout(300);
    dbState = await inspectIDB(pageA);
    const rep2AfterReset = dbState.reports.find((r) => r.id === id2);
    assert(
      Boolean(
        dbState.reports.length === 2 &&
          rep2AfterReset?.scenarios?.length === 1 &&
          rep2AfterReset.scenarios[0].description === 'Saved Baseline Description'
      ),
      'Resetting Live XAUUSD left source Analysis report and scenario completely untouched'
    );

    // Real Coinbase BTC-USD spot feed check & Manual EURUSD honesty
    let coinbaseResponse = null;
    pageA.on('response', async (res) => {
      if (res.url().includes('api.coinbase.com/v2/prices/BTC-USD/spot')) {
        try {
          coinbaseResponse = { status: res.status(), body: await res.json() };
        } catch {
          coinbaseResponse = { status: res.status(), body: null };
        }
      }
    });

    await pageA.getByRole('button', { name: /^BTCUSD$/i }).click();
    await pageA.getByRole('button', { name: /^Public Feed$/i }).click();
    await pageA.getByRole('button', { name: /Refresh Quote/i }).click();
    await pageA.waitForTimeout(2500);

    const btcLiveText = await pageA.locator('#root').innerText();
    console.log('[INFO] Observed Coinbase network result:', JSON.stringify(coinbaseResponse));
    assert(
      btcLiveText.includes('Coinbase BTC-USD') &&
        btcLiveText.includes('Spot (last)') &&
        btcLiveText.includes('not Exness bid/ask') &&
        (btcLiveText.includes('Retrieval time:') || btcLiveText.includes('Provider timestamp:')),
      'BTCUSD Public Feed displays honest Coinbase BTC-USD, Spot (last), not Exness bid/ask, and explicit timestamp labels'
    );
    if (coinbaseResponse && coinbaseResponse.status === 200) {
      assert(
        Boolean(coinbaseResponse.body?.data?.amount),
        `Live Coinbase API returned HTTP 200 with BTC-USD spot price: ${coinbaseResponse.body?.data?.amount}`
      );
    }

    await pageA.getByRole('button', { name: /^EURUSD$/i }).click();
    await pageA.waitForTimeout(200);
    const eurText = await pageA.locator('#root').innerText();
    assert(
      eurText.includes('Source: Manual (EURUSD)') && eurText.includes('Quote type: Manual'),
      'EURUSD defaults to clear Manual labeling without fabricating a live price feed'
    );

    await pageA.close();

    // Populated IndexedDB V1 -> V5 Upgrade in Chromium
    const v1Page = await context.newPage();
    v1Page.setDefaultTimeout(10000);
    v1Page.on('pageerror', (err) => {
      console.error('[PAGEERROR v1Page]', err.message);
      pageErrors.push(`v1Page: ${err.message}`);
    });
    await v1Page.goto(`${baseUrl}/abmax-hero.png`, { waitUntil: 'domcontentloaded' });
    await v1Page.evaluate(async () => {
      await new Promise((res, rej) => {
        const del = indexedDB.deleteDatabase('abmax_analysis_db');
        del.onsuccess = () => res(true);
        del.onerror = () => rej(del.error);
        del.onblocked = () => res(true);
      });
      await new Promise((res, rej) => {
        const open = indexedDB.open('abmax_analysis_db', 1);
        open.onupgradeneeded = () => {
          const db = open.result;
          if (!db.objectStoreNames.contains('reports')) db.createObjectStore('reports', { keyPath: 'id' });
          if (!db.objectStoreNames.contains('draft')) db.createObjectStore('draft', { keyPath: 'id' });
          if (!db.objectStoreNames.contains('templates')) db.createObjectStore('templates', { keyPath: 'id' });
          if (!db.objectStoreNames.contains('images')) db.createObjectStore('images', { keyPath: 'id' });
        };
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction(['reports', 'draft', 'templates', 'images'], 'readwrite');
          tx.objectStore('reports').put({
            id: 'v1_rep_1',
            title: 'Legacy V1 Chromium Report',
            pair: 'XAUUSD',
            date: '2025-11-01',
            createdAt: 1700000000000,
            updatedAt: 1700000000000,
            timeframes: {},
            ocEntries: [],
            scenarios: [],
          });
          tx.objectStore('draft').put({
            id: 'active_draft',
            title: 'Legacy V1 Chromium Draft',
            pair: 'EURUSD',
            date: '2025-11-02',
            createdAt: 1700000000000,
            updatedAt: 1700000000000,
            timeframes: {},
            ocEntries: [],
            scenarios: [],
          });
          tx.objectStore('templates').put({
            id: 'v1_tpl_1',
            name: 'V1 Legacy Template',
            pair: 'XAUUSD',
            timeframes: {},
            scenarios: [],
            createdAt: 1700000000000,
          });
          tx.objectStore('images').put({
            id: 'v1_img_1',
            dataUrl:
              'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
          });
          tx.oncomplete = () => {
            db.close();
            res(true);
          };
          tx.onerror = () => rej(tx.error);
        };
        open.onerror = () => rej(open.error);
      });
    });

    await v1Page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await dismissSplash(v1Page);
    await v1Page.waitForTimeout(400);
    const upgradedDb = await inspectIDB(v1Page);
    assert(
      upgradedDb.version === 7,
      `Chromium IndexedDB V1 upgraded cleanly to version 7 (got ${upgradedDb.version})`
    );
    assert(
      upgradedDb.stores.includes('live_workspace') &&
        upgradedDb.stores.includes('alert_rules') &&
        upgradedDb.stores.includes('app_notifications') &&
        upgradedDb.stores.includes('final_reviews') &&
        upgradedDb.stores.includes('review_amendments') &&
        upgradedDb.stores.includes('daily_day_meta') &&
        upgradedDb.stores.includes('live_daily_archives') &&
        upgradedDb.stores.includes('import_batches'),
      'Upgraded V7 database contains live_workspace, import_batches, and all V7 review/alert/notification stores'
    );
    assert(
      upgradedDb.reports.some((r) => r.id === 'v1_rep_1' && r.title === 'Legacy V1 Chromium Report'),
      'V1 report survived Chromium IDB V1->V5 upgrade intact'
    );
    assert(
      upgradedDb.drafts.some((d) => d.id === 'active_draft' && d.title === 'Legacy V1 Chromium Draft'),
      'V1 active_draft survived Chromium IDB V1->V5 upgrade intact'
    );
    assert(
      upgradedDb.templates.some((t) => t.id === 'v1_tpl_1') &&
        upgradedDb.images.some((im) => im.id === 'v1_img_1'),
      'V1 template & image survived Chromium IDB V1->V5 upgrade intact'
    );

    // -------------------------------------------------------------------------
    // Chromium E2E: Settings -> Instruments + Propagation + Historical Preservation + Reset Gate
    // -------------------------------------------------------------------------
    const instContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const instPage = await instContext.newPage();
    instPage.setDefaultTimeout(10000);
    instPage.on('pageerror', (err) => {
      console.error('[PAGEERROR instPage]', err.message);
      pageErrors.push(`instPage: ${err.message}`);
    });
    await instPage.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await dismissSplash(instPage);

    // Open Settings via hamburger drawer
    await instPage.getByRole('button', { name: 'Open navigation menu' }).click();
    await instPage.locator('div[role="dialog"][aria-label="Navigation Menu"] button:has-text("Settings")').click();
    await instPage.getByRole('dialog', { name: /^Settings$/i }).waitFor({ state: 'visible' });

    // General tab shows Full Account-Data Reset gated cleanly for signed-out / guest users
    const resetTriggerBtn = instPage.getByRole('button', { name: /Review Full Account Reset/i });
    await resetTriggerBtn.waitFor({ state: 'visible' });
    assert(
      await resetTriggerBtn.isDisabled(),
      'Chromium Settings -> General disables Full Account Reset button when signed out'
    );

    // Navigate to Instruments tab and add GBPUSD & US30
    await instPage.getByRole('button', { name: /^Instruments$/i }).click();
    const symbolInput = instPage.getByLabel('New instrument symbol');
    await symbolInput.fill('gbp/usd');
    await instPage.getByLabel('New instrument category').selectOption('Forex');
    await instPage.getByRole('button', { name: /^Add Instrument$/i }).click();
    await instPage.getByRole('button', { name: 'Disable GBPUSD' }).waitFor({ state: 'visible' });

    await symbolInput.fill('US30');
    await instPage.getByLabel('New instrument category').selectOption('Indices');
    await instPage.getByRole('button', { name: /^Add Instrument$/i }).click();
    await instPage.getByRole('button', { name: 'Disable US30' }).waitFor({ state: 'visible' });

    const instrumentsTabText = await instPage.getByRole('dialog', { name: /^Settings$/i }).innerText();
    assert(
      instrumentsTabText.includes('XAUUSD') &&
        instrumentsTabText.includes('EURUSD') &&
        instrumentsTabText.includes('BTCUSD') &&
        instrumentsTabText.includes('GBPUSD') &&
        instrumentsTabText.includes('US30') &&
        instrumentsTabText.includes('does not imply a live price feed'),
      'Settings -> Instruments renders defaults, adds normalized custom symbols, and discloses Live feed boundary'
    );
    await instPage.getByRole('button', { name: /^Done$/i }).click();

    // Verify GBPUSD & US30 appear in Analysis pair selector and save a GBPUSD report
    await instPage.getByRole('button', { name: /Start Analysis/i }).click();
    await instPage.getByLabel('Analysis Pair').waitFor({ state: 'visible' });
    const pairOptionsText = await instPage.getByLabel('Analysis Pair').innerText();
    assert(
      pairOptionsText.includes('GBPUSD') && pairOptionsText.includes('US30'),
      'Analysis Pair dropdown dynamically includes custom GBPUSD and US30'
    );
    await instPage.getByLabel('Analysis Pair').selectOption('GBPUSD');
    await instPage.getByPlaceholder('Optional — name this analysis').fill('GBPUSD Custom Pair Test');
    await instPage.getByRole('button', { name: /^Save$/i }).click();
    await instPage.waitForTimeout(500);
    await instPage.evaluate(() => window.scrollTo(0, 0));
    await instPage.getByRole('button', { name: /^Reports$/i }).click();
    await instPage.getByText('GBPUSD Custom Pair Test').first().waitFor({ state: 'visible' });

    // Check Live tab renders GBPUSD & US30 tabs without fabricating a live feed
    await instPage.evaluate(() => window.scrollTo(0, 0));
    await instPage.getByRole('button', { name: 'Open navigation menu' }).click();
    await instPage.locator('div[role="dialog"][aria-label="Navigation Menu"] button:has-text("Live")').click();
    await instPage.getByRole('button', { name: /^GBPUSD$/i }).click();
    await instPage.waitForTimeout(150);
    const liveCustomText = await instPage.locator('#root').innerText();
    assert(
      liveCustomText.includes('Source: Manual (GBPUSD)') &&
        liveCustomText.includes('Quote type: Manual'),
      'Live workspace renders custom GBPUSD tab honestly as Manual observation'
    );

    // Disable GBPUSD in Settings -> Instruments and verify historical GBPUSD report remains preserved & filterable
    await instPage.evaluate(() => window.scrollTo(0, 0));
    await instPage.getByRole('button', { name: 'Open navigation menu' }).click();
    await instPage.locator('div[role="dialog"][aria-label="Navigation Menu"] button:has-text("Settings")').click();
    await instPage.getByRole('button', { name: /^Instruments$/i }).click();
    await instPage.getByRole('button', { name: 'Disable GBPUSD' }).click();
    await instPage.getByRole('button', { name: /^Done$/i }).click();

    await instPage.getByRole('button', { name: /^Reports$/i }).click();
    await instPage.waitForTimeout(200);
    const filterOptsText = await instPage.getByLabel('Filter reports by instrument').innerText();
    assert(
      (await instPage.locator('#root').innerText()).includes('GBPUSD Custom Pair Test') &&
        filterOptsText.includes('GBPUSD (Historical)'),
      'Disabling custom GBPUSD preserves historical report intact and keeps it filterable in Reports'
    );

    await instPage.close();
    await instContext.close();
    await v1Page.close();

    // =========================================================================
    // SUITE C: Stage 1–7 Polish (Mobile 360x780 Header/Theme, Structure, R:R, Journal Phases, Live Record Trade)
    // =========================================================================
    const mobileContext = await browser.newContext({ viewport: { width: 360, height: 780 } });
    const mobilePage = await mobileContext.newPage();
    mobilePage.setDefaultTimeout(10000);
    mobilePage.on('pageerror', (err) => {
      console.error('[PAGEERROR mobilePage]', err.message);
      pageErrors.push(`mobilePage: ${err.message}`);
    });
    await mobilePage.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await dismissSplash(mobilePage);

    const mobileHeaderMetrics = await mobilePage.evaluate(() => {
      const docOverflow = document.documentElement.scrollWidth > window.innerWidth + 1;
      const navButtons = Array.from(document.querySelectorAll('header nav button')).map((el) => ({
        text: el.textContent?.trim(),
        rect: el.getBoundingClientRect(),
      }));
      return { docOverflow, navButtons };
    });
    assert(
      !mobileHeaderMetrics.docOverflow &&
        mobileHeaderMetrics.navButtons.length === 3 &&
        mobileHeaderMetrics.navButtons.every((b) => b.rect.width > 24 && b.rect.right <= 360),
      'Mobile 360x780 header renders Home | Analysis | Reports visibly without horizontal overflow'
    );

    const themeSwitch = mobilePage.locator('header button[role="switch"]');
    await themeSwitch.waitFor({ state: 'visible' });
    const initiallyDark = await mobilePage.evaluate(() => document.documentElement.classList.contains('dark'));
    await themeSwitch.click();
    await mobilePage.waitForTimeout(150);
    const afterToggleDark = await mobilePage.evaluate(() => document.documentElement.classList.contains('dark'));
    assert(
      afterToggleDark === !initiallyDark,
      'Header compact Light/Dark switch toggles html.dark immediately on mobile'
    );

    // Open Settings -> confirm no standalone Theme tab & Light/Dark/System lives in General
    await mobilePage.getByRole('button', { name: 'Open navigation menu' }).click();
    await mobilePage.locator('div[role="dialog"][aria-label="Navigation Menu"] button:has-text("Settings")').click();
    const settingsDialog = mobilePage.getByRole('dialog', { name: /^Settings$/i });
    await settingsDialog.waitFor({ state: 'visible' });
    const hasStandaloneThemeTab = (await settingsDialog.locator('button').filter({ hasText: /^Theme$/ }).count()) > 0;
    const generalThemePressed = await settingsDialog
      .getByRole('button', { name: afterToggleDark ? /^Dark$/i : /^Light$/i })
      .getAttribute('aria-pressed');
    assert(
      !hasStandaloneThemeTab && generalThemePressed === 'true',
      'Settings removed standalone Theme tab and keeps Light/Dark/System synchronized inside General'
    );
    await settingsDialog.getByRole('button', { name: /^System$/i }).click();
    await mobilePage.keyboard.press('Escape');
    await mobilePage.waitForTimeout(150);
    await mobilePage.close();
    await mobileContext.close();

    // Desktop context for Analysis Structure, Reports->TakeTrade->Journal, and Live->LoadReport->RecordTrade
    const polishContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const polishPage = await polishContext.newPage();
    polishPage.setDefaultTimeout(10000);
    polishPage.on('pageerror', (err) => {
      console.error('[PAGEERROR polishPage]', err.message);
      pageErrors.push(`polishPage: ${err.message}`);
    });
    await polishPage.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await dismissSplash(polishPage);

    // 1. Analysis: Separate Direction + Confirmation & Equilibrium above Timeframe Note
    await polishPage.getByRole('button', { name: /Start Analysis/i }).click();
    await polishPage.getByPlaceholder('Optional — name this analysis').fill('Stage C Polish Report');
    await polishPage.locator('button[aria-label="Expand Monthly Deep Analysis"]:visible').click();
    await polishPage.waitForSelector('[data-testid="price-location-Monthly"]', { state: 'visible' });

    const eqVsNoteOrder = await polishPage.evaluate(() => {
      const eq = document.querySelector('[data-testid="price-location-Monthly"]')?.getBoundingClientRect();
      const note = document.querySelector('[data-testid="timeframe-note-Monthly"]')?.getBoundingClientRect();
      return Boolean(eq && note && eq.top < note.top);
    });
    assert(eqVsNoteOrder, 'Equilibrium / Price Location renders directly above Timeframe Note');

    // Click Monthly Bias Bearish + Swing/Internal/Fractal Bearish with Swing=Waiting -> Waiting confirmation
    const monthlySection = polishPage.locator('[data-testid="price-location-Monthly"]').locator('xpath=ancestor::section[1]');
    const bearishBtns = monthlySection.getByRole('button', { name: /^Bearish$/ });
    await bearishBtns.nth(0).click();
    await bearishBtns.nth(1).click();
    await bearishBtns.nth(2).click();
    await bearishBtns.nth(3).click();
    await monthlySection.getByRole('button', { name: /^Waiting$/ }).nth(0).click();
    await monthlySection.getByRole('button', { name: /^Confirmed$/ }).nth(1).click();
    await monthlySection.getByRole('button', { name: /^Confirmed$/ }).nth(2).click();
    await polishPage.waitForTimeout(150);
    const monthlyTextWaiting = await monthlySection.innerText();
    assert(
      monthlyTextWaiting.includes('Waiting confirmation') &&
        !monthlyTextWaiting.includes('Deep Analysis Aligned'),
      'Monthly structure in Waiting state displays Waiting confirmation and blocks Deep Analysis Aligned'
    );
    await monthlySection.getByRole('button', { name: /^Confirmed$/ }).nth(0).click();
    await polishPage.waitForTimeout(150);
    const monthlyTextConfirmed = await monthlySection.innerText();
    assert(
      monthlyTextConfirmed.includes('Deep Analysis Aligned (Bearish)'),
      'Switching Swing Confirmation from Waiting to Confirmed activates Deep Analysis Aligned (Bearish)'
    );
    await monthlySection.locator('button[aria-label="Collapse Monthly Deep Analysis"]').last().click();

    await polishPage.getByRole('button', { name: /^Save$/i }).click();
    await polishPage.waitForTimeout(500);

    // 2. Reports -> Record Trade (Planned R:R + Calculate TP + Setup Validity independent of Loss) -> Add review
    await polishPage.evaluate(() => window.scrollTo(0, 0));
    await polishPage.getByRole('button', { name: /^Reports$/i }).click();
    await polishPage.getByText('Stage C Polish Report').first().waitFor({ state: 'visible' });
    await polishPage.getByRole('button', { name: /View Details/i }).first().click();
    const detailsDialog = polishPage.getByRole('dialog', { name: /Analysis Report/i });
    await detailsDialog.waitFor({ state: 'visible' });
    await detailsDialog.getByRole('button', { name: /^Record Trade$/i }).click();

    const tradeModal = polishPage.getByRole('dialog', { name: /^Record Trade$/i });
    await tradeModal.waitFor({ state: 'visible' });
    await tradeModal.getByRole('button', { name: /^Buy$/i }).click();
    await tradeModal.getByPlaceholder('e.g. 2680.50').fill('2680.00');
    await tradeModal.getByPlaceholder('e.g. 2676.00').fill('2675.00');
    await tradeModal.getByRole('button', { name: /^1:2$/ }).click();
    const calcTpBtn = tradeModal.getByRole('button', { name: /Calculate TP \(2690\.00\)/i });
    await calcTpBtn.waitFor({ state: 'visible' });
    await calcTpBtn.click();
    assert(
      (await tradeModal.getByPlaceholder('e.g. 2694.00').inputValue()) === '2690.00',
      'Planned R:R Calculate TP accurately fills Take Profit (2690.00) on explicit click'
    );

    // Set Setup Validity = Valid while Outcome = Loss (strictly independent!)
    await tradeModal.getByRole('button', { name: /^Loss$/ }).click();
    await tradeModal.getByRole('button', { name: /^Valid$/ }).click();
    await tradeModal.locator('button[type="submit"]').click();
    await tradeModal.waitFor({ state: 'detached' });

    const detailsText = await detailsDialog.innerText();
    assert(
      detailsText.includes('Valid setup') && detailsText.includes('Loss') && detailsText.includes('1:2'),
      'Saved trade displays Setup Validity (Valid setup), Outcome (Loss), and Planned R:R (1:2) independently'
    );

    // Launch Journal directly from Trade Card ("Add review")
    await detailsDialog.getByRole('button', { name: /Add review/i }).first().click();
    const journalModal = polishPage.getByRole('dialog', { name: /Journal Entry Editor/i });
    await journalModal.waitFor({ state: 'visible' });
    const phase4Expanded = await journalModal
      .locator('[data-journal-phase="postTrade"] > button')
      .getAttribute('aria-expanded');
    assert(
      phase4Expanded === 'true',
      'Trade Card review link opens Journal Entry Editor directly on Phase 4 (Review & Discipline)'
    );

    // Verify 3-mood selection cap in Phase 1 (Daily Preparation)
    const prepPhaseBtn = journalModal.locator('[data-journal-phase="prep"] > button');
    if ((await prepPhaseBtn.getAttribute('aria-expanded')) !== 'true') {
      await prepPhaseBtn.click();
    }
    const calmBtn = journalModal.getByRole('button', { name: /Optimal \/ Calm/i });
    if ((await calmBtn.getAttribute('aria-pressed')) !== 'true') {
      await calmBtn.click();
    }
    await journalModal.getByRole('button', { name: /^Focused$/i }).click();
    await journalModal.getByRole('button', { name: /^Anxious$/i }).click();
    await journalModal.getByRole('button', { name: /^Fatigued$/i }).click();
    const journalModalText = await journalModal.innerText();
    assert(
      journalModalText.includes('3 / 3 selected') &&
        journalModalText.includes('Maximum 3 readiness moods'),
      'Journal Phase 1 enforces 3-mood cap with clear non-destructive feedback'
    );
    await journalModal.getByRole('button', { name: /Close editor/i }).click();
    const discardConfirmBtn = polishPage.getByRole('button', { name: /Discard changes/i });
    if (await discardConfirmBtn.count()) {
      await discardConfirmBtn.click();
    }
    await journalModal.waitFor({ state: 'detached' });
    if (await detailsDialog.count()) {
      await detailsDialog.getByRole('button', { name: /Back to Reports/i }).click();
      await detailsDialog.waitFor({ state: 'detached' });
    }

    // 3. Live -> Load Report Reference -> Record Trade without source mutation or Convert controls
    await polishPage.evaluate(() => window.scrollTo(0, 0));
    await polishPage.getByRole('button', { name: 'Open navigation menu' }).click();
    await polishPage.locator('div[role="dialog"][aria-label="Navigation Menu"] button:has-text("Live")').click();
    await polishPage.getByLabel('Load Saved Report in Live').waitFor({ state: 'visible' });

    const reportSelect = polishPage.getByLabel('Load Saved Report in Live');
    const stageReportOptionVal = await reportSelect.evaluate((sel) => {
      const opts = Array.from(sel.querySelectorAll('option'));
      const found = opts.find((o) => o.textContent?.includes('Stage C Polish Report'));
      return found ? found.value : '';
    });
    assert(Boolean(stageReportOptionVal), 'Live Load Report dropdown lists saved Stage C Polish Report');
    await reportSelect.selectOption(stageReportOptionVal);
    await polishPage.waitForTimeout(200);
    const liveLoadedText = await polishPage.locator('#root').innerText();
    assert(
      liveLoadedText.includes('Stage C Polish Report') &&
        !/Convert to Report|Convert to Trade/i.test(liveLoadedText),
      'Live renders loaded report reference read-only with zero Convert to Report/Trade buttons'
    );

    await polishPage.close();
    await polishContext.close();

    // =========================================================================
    // SUITE D: Display Views, Minimal/Trading Desk Scenarios, Auto Bias + Alerts,
    //          Live Focus + Price Alerts, Calendar + Final Review & Amendments
    // =========================================================================
    const upgradeContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const upgradePage = await upgradeContext.newPage();
    upgradePage.setDefaultTimeout(10000);
    upgradePage.on('pageerror', (err) => {
      console.error('[PAGEERROR upgradePage]', err.message);
      pageErrors.push(`upgradePage: ${err.message}`);
    });
    await upgradePage.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await dismissSplash(upgradePage);

    // 1. Open Settings -> Display & Alerts: configure views, Auto bias, and preview Timezone
    await upgradePage.getByRole('button', { name: 'Open navigation menu' }).click();
    await upgradePage.locator('div[role="dialog"][aria-label="Navigation Menu"] button:has-text("Settings")').click();
    const upgSettings = upgradePage.getByRole('dialog', { name: /^Settings$/i });
    await upgSettings.waitFor({ state: 'visible' });

    await upgSettings.getByRole('button', { name: /Display & Alerts/i }).click();
    await upgSettings.getByText('Display Views').waitFor({ state: 'visible' });

    // Confirm strictly 2 Live views (Classic & Focus, no 3rd view)
    const liveSectionCount = await upgSettings.locator('button:has-text("View 2 — Focus")').count();
    const liveSection3Count = await upgSettings.locator('text=Live Workspace').locator('xpath=following-sibling::div[1]//button').count();
    assert(
      liveSectionCount === 1 && liveSection3Count === 2,
      'Settings -> Display & Alerts exposes strictly 2 Live Workspace views (Classic & Focus)'
    );

    // Select Scenarios: Minimal, Live: Focus, Reports: Calendar (now View 2), Default Bias: Auto, Sort: Grade desc
    await upgSettings.locator('button:has-text("View 2 — Minimal")').nth(0).click();
    await upgSettings.locator('button:has-text("Highest Grade First")').click();
    await upgSettings.locator('button:has-text("View 2 — Focus")').click();
    await upgSettings.locator('button:has-text("View 2 — Calendar")').click();
    await upgSettings.locator('button:has-text("Auto")').first().click();

    // Preview Timezone rollover impact & apply America/New_York
    await upgSettings.locator('#settings-timezone-select').selectOption('America/New_York');
    await upgSettings.getByText(/Rollover Impact Preview: America\/New_York/i).waitFor({ state: 'visible' });
    await upgSettings.getByRole('button', { name: /^Apply Timezone$/i }).click();
    await upgSettings.getByText('America/New_York').first().waitFor({ state: 'visible' });
    await upgSettings.getByRole('button', { name: /^Done$/i }).click();

    // 2. Analysis: Auto Bias + Confirmed Alignment Notification + Minimal Scenarios + X Overlay
    await upgradePage.getByRole('button', { name: /Start Analysis/i }).click();
    await upgradePage.getByPlaceholder('Optional — name this analysis').fill('Upgrade Suite D Report');

    // Confirm Monthly uses Auto mode and derives Bullish once Swing/Internal/Fractal are Bullish + Confirmed
    await upgradePage.locator('button[aria-label="Expand Monthly Deep Analysis"]:visible').click();
    const upgMonthly = upgradePage.locator('[data-testid="price-location-Monthly"]').locator('xpath=ancestor::section[1]');
    assert(
      (await upgMonthly.locator('[data-testid="bias-mode-auto-Monthly"]').count()) === 1,
      'Monthly timeframe shows Auto / Manual Bias Controls when setting is enabled'
    );
    const upgBullishBtns = upgMonthly.getByRole('button', { name: /^Bullish$/ });
    // nth(0) is overallBias; nth(1..3) are Swing, Internal, Fractal
    await upgBullishBtns.nth(1).click();
    await upgBullishBtns.nth(2).click();
    await upgBullishBtns.nth(3).click();
    const upgConfirmedBtns = upgMonthly.getByRole('button', { name: /^Confirmed$/ });
    await upgConfirmedBtns.nth(0).click();
    await upgConfirmedBtns.nth(1).click();
    await upgConfirmedBtns.nth(2).click();
    await upgradePage.waitForTimeout(150);
    const upgMonthlyText = await upgMonthly.innerText();
    assert(
      upgMonthlyText.includes('Deep Analysis Aligned (Bullish)'),
      'Auto bias mode derives overallBias=Bullish when Swing, Internal, and Fractal are all Bullish Confirmed'
    );

    // Toggle "Show Auto / Manual Bias Controls" OFF in Settings -> Workspace and confirm Monthly Bullish bias & alignment are preserved while Auto/Manual buttons hide
    await upgradePage.evaluate(() => window.scrollTo(0, 0));
    await upgradePage.getByRole('button', { name: 'Open navigation menu' }).click();
    await upgradePage.locator('div[role="dialog"][aria-label="Navigation Menu"] button:has-text("Settings")').click();
    await upgSettings.getByRole('button', { name: /^Workspace$/i }).click();
    await upgSettings.locator('[data-testid="toggle-show-auto-manual-bias-controls"]').click();
    await upgSettings.getByRole('button', { name: /^Done$/i }).click();
    await upgradePage.waitForTimeout(150);
    assert(
      (await upgMonthly.locator('[data-testid="bias-mode-auto-Monthly"]').count()) === 0 &&
        (await upgMonthly.innerText()).includes('Deep Analysis Aligned (Bullish)'),
      'Hiding Auto / Manual Bias Controls hides selector without changing Monthly mode, bias values, or alignment calculation'
    );
    // Re-enable selector for clean state
    await upgradePage.evaluate(() => window.scrollTo(0, 0));
    await upgradePage.getByRole('button', { name: 'Open navigation menu' }).click();
    await upgradePage.locator('div[role="dialog"][aria-label="Navigation Menu"] button:has-text("Settings")').click();
    await upgSettings.getByRole('button', { name: /^Workspace$/i }).click();
    await upgSettings.locator('[data-testid="toggle-show-auto-manual-bias-controls"]').click();
    await upgSettings.getByRole('button', { name: /^Done$/i }).click();
    await upgMonthly.locator('button[aria-label="Collapse Monthly Deep Analysis"]').last().click();

    // Align remaining 7 timeframes (Weekly..1M) to Bullish so full alignment notification fires
    for (const tf of ['Weekly', 'Daily', '4H', '1H', '15M', '5M', '1M']) {
      const tfSec = upgradePage.locator(`#section-${tf}`);
      await tfSec.getByRole('button', { name: /^Bullish$/ }).first().click();
    }
    await upgradePage.waitForTimeout(250);

    // Check Compact Notification Box (All/Unread, Today/Yesterday grouping, Mark all read) & confirmed_alignment
    await upgradePage.evaluate(() => window.scrollTo(0, 0));
    const notifBadge = upgradePage.locator('[data-testid="header-notifications-badge"]');
    await notifBadge.waitFor({ state: 'visible' });
    await upgradePage.locator('[data-testid="header-notifications-button"]').click();
    const notifModal = upgradePage.locator('[data-testid="notification-centre-modal"]');
    await notifModal.waitFor({ state: 'visible' });
    const notifModalText = await notifModal.innerText();
    assert(
      (await notifModal.locator('[data-testid="notification-item-confirmed_alignment"]').count()) >= 1 &&
        notifModalText.toLowerCase().includes('today') &&
        notifModalText.includes('Mark all read'),
      'Compact Notification Centre shows Today bucket, Mark all read, and Confirmed Alignment alert'
    );
    await notifModal.getByRole('button', { name: /Open Analysis/i }).first().click();
    await notifModal.waitFor({ state: 'detached' });

    // Create Scenario 1 in Minimal view (Grade B, Invalid -> diagonal X overlay + excluded from Live picker)
    await upgradePage.getByRole('button', { name: /Add Scenario/i }).click();
    await upgradePage.getByLabel('Scenario 1 grade').selectOption('B');
    await upgradePage.getByRole('button', { name: /^Sell$/i }).first().click();
    await upgradePage.getByPlaceholder('Write your narrative and plan freely...').first().fill('Invalidated liquidity sweep plan');
    await upgradePage.getByRole('button', { name: /More details/i }).first().click();
    await upgradePage.getByRole('button', { name: /^Invalid$/i }).first().click();
    await upgradePage.getByRole('button', { name: /Save Scenario/i }).first().click();
    await upgradePage.waitForTimeout(200);

    // Verify red diagonal X SVG overlay exists on saved Invalid scenario
    assert(
      (await upgradePage.locator('svg[aria-hidden="true"] line[stroke="#dc2626"]').count()) >= 2,
      'Saved Invalid scenario renders subtle bold red diagonal X overlay without blocking buttons'
    );

    // Create Scenario 2 in Minimal view (Grade A+, Valid)
    await upgradePage.getByRole('button', { name: /Add Scenario/i }).click();
    await upgradePage.getByLabel('Scenario 2 grade').selectOption('A+');
    await upgradePage.getByRole('button', { name: /^Buy$/i }).first().click();
    await upgradePage.getByPlaceholder('Write your narrative and plan freely...').first().fill('Primary A+ continuation setup');
    await upgradePage.getByRole('button', { name: /More details/i }).first().click();
    await upgradePage.getByPlaceholder('Confirmation trigger...').first().fill('5M displacement close above FVG');
    await upgradePage.getByRole('button', { name: /^Valid$/i }).first().click();
    await upgradePage.getByRole('button', { name: /Save Scenario/i }).first().click();
    await upgradePage.waitForTimeout(200);

    // Verify Highest Grade First sorting places Scenario 2 (A+) before Scenario 1 (B)
    const scenariosTextOrder = await upgradePage.getByText(/^Planned Scenarios$/i).locator('xpath=ancestor::div[4]').innerText();
    assert(
      scenariosTextOrder.indexOf('Scenario 2') !== -1 &&
        scenariosTextOrder.indexOf('Scenario 1') !== -1 &&
        scenariosTextOrder.indexOf('Scenario 2') < scenariosTextOrder.indexOf('Scenario 1'),
      'Highest Grade First sort orders A+ scenario (Scenario 2) ahead of B scenario (Scenario 1)'
    );

    // Test Save as New Report (to verify clean Classic cards omit visible "(Copied)" later) & save original
    await upgradePage.getByRole('button', { name: /^Save$/i }).click();
    await upgradePage.waitForTimeout(500);
    await upgradePage.getByRole('button', { name: /Save as New Report/i }).click();
    await upgradePage.waitForTimeout(500);

    // Switch Scenarios view to Trading Desk and verify persistence across reload
    await upgradePage.evaluate(() => window.scrollTo(0, 0));
    await upgradePage.getByRole('button', { name: 'Open navigation menu' }).click();
    await upgradePage.locator('div[role="dialog"][aria-label="Navigation Menu"] button:has-text("Settings")').click();
    await upgSettings.getByRole('button', { name: /Display & Alerts/i }).click();
    await upgSettings.locator('button:has-text("View 3 — Trading Desk")').click();
    await upgSettings.getByRole('button', { name: /^Done$/i }).click();

    await upgradePage.reload({ waitUntil: 'domcontentloaded' });
    await dismissSplash(upgradePage);

    // Verify Home hero cleanup (no unread bubble / monitoring pill on Home)
    const homeHeroText = await upgradePage.locator('#root').innerText();
    assert(
      !homeHeroText.includes('Monitoring paused') &&
        !homeHeroText.includes('Monitoring active') &&
        (await upgradePage.locator('[data-testid="home-unread-bubble"]').count()) === 0,
      'Home hero cleanly removes notification bubble and monitoring status shortcut'
    );

    await upgradePage.getByRole('button', { name: /Continue Analysis/i }).click();
    await upgradePage.waitForSelector('text=Planned Scenarios');
    assert(
      (await upgradePage.locator('.border-2.border-slate-300, .border-2.border-slate-700').count()) >= 1,
      'Trading Desk display preference persisted across reload'
    );

    // Test elevated "Manage Strategies" from Planned Scenario editor preserves unsaved edits!
    await upgradePage.getByRole('button', { name: /Add Scenario/i }).click();
    const unsavedNarrative = 'UNSAVED_STRATEGY_TEST_NARRATIVE';
    await upgradePage.getByPlaceholder('Expected narrative and context: how price delivers into the POI...').first().fill(unsavedNarrative);
    await upgradePage.getByRole('button', { name: /Manage Strategies/i }).first().click();
    const elevatedSettings = upgradePage.getByRole('dialog', { name: /^Settings$/i });
    await elevatedSettings.waitFor({ state: 'visible' });
    assert(
      (await elevatedSettings.locator('[data-testid="settings-tab-strategies"]').getAttribute('class') || '').includes('border-emerald-600'),
      'Manage Strategies opens Settings directly on Strategies tab in elevated overlay'
    );
    await elevatedSettings.getByRole('button', { name: /Add Strategy|New Strategy/i }).click();
    await elevatedSettings.getByPlaceholder(/e\.g\. London Session/i).fill('E2E Elevated Strategy');
    await elevatedSettings.getByRole('button', { name: /Save Strategy/i }).click();
    await elevatedSettings.getByRole('heading', { name: 'E2E Elevated Strategy' }).waitFor({ state: 'visible' });
    await elevatedSettings.getByRole('button', { name: /^Done$/i }).click();
    await elevatedSettings.waitFor({ state: 'detached' });
    const narrativeAfterStrategies = await upgradePage.getByPlaceholder('Expected narrative and context: how price delivers into the POI...').first().inputValue();
    assert(
      narrativeAfterStrategies === unsavedNarrative &&
        (await upgradePage.locator('#root').innerText()).includes('E2E Elevated Strategy'),
      'Elevated Manage Strategies adds strategy live and returns to Scenario form without losing unsaved input'
    );
    await upgradePage.locator('button:visible').filter({ hasText: /^Cancel$/ }).first().click();
    const discardScBtn = upgradePage.getByRole('button', { name: /Discard changes/i });
    if (await discardScBtn.count()) await discardScBtn.click();

    // 3. Live Focus Mode + LIVE Header Status Badge + Valid-only Report Filter + Manual Price Alert Rule Lifecycle
    await upgradePage.evaluate(() => window.scrollTo(0, 0));
    await upgradePage.getByRole('button', { name: 'Open navigation menu' }).click();
    await upgradePage.locator('div[role="dialog"][aria-label="Navigation Menu"] button:has-text("Live")').click();
    await upgradePage.getByText(/Focus Desk · XAUUSD/i).waitFor({ state: 'visible' });
    await upgradePage.locator('[data-testid="live-header-status"]').waitFor({ state: 'visible' });
    assert(
      (await upgradePage.locator('[data-testid="live-header-status"]').innerText()).includes('Manual'),
      'Live workspace header displays honest Manual indicator for XAUUSD'
    );
    await upgradePage.getByRole('button', { name: /^BTCUSD$/i }).click();
    await upgradePage.getByRole('button', { name: /^Public Feed$/i }).click();
    await upgradePage.waitForFunction(
      () => {
        const el = document.querySelector('[data-testid="live-header-status"]');
        return el && el.textContent && el.textContent.includes('LIVE');
      },
      { timeout: 6000 }
    ).catch(() => {});
    const btcStatusText = await upgradePage.locator('[data-testid="live-header-status"]').innerText();
    assert(
      btcStatusText.includes('LIVE') || btcStatusText.includes('Paused') || btcStatusText.includes('Stale'),
      `Live workspace header updates cleanly for BTCUSD Public Feed (got: ${btcStatusText})`
    );
    await upgradePage.getByRole('button', { name: /^XAUUSD$/i }).click();
    await upgradePage.getByText(/Focus Desk · XAUUSD/i).waitFor({ state: 'visible' });

    const upgLivePicker = upgradePage.getByLabel('Load Saved Report in Live');
    const upgReportVal = await upgLivePicker.evaluate((sel) => {
      const opt = Array.from(sel.querySelectorAll('option')).find((o) =>
        o.textContent?.includes('Upgrade Suite D Report')
      );
      return opt ? opt.value : '';
    });
    assert(Boolean(upgReportVal), 'Live Focus mode lists saved Upgrade Suite D Report');
    await upgLivePicker.selectOption(upgReportVal);
    await upgradePage.getByText(/1 non-Valid scenario hidden/i).waitFor({ state: 'visible' });

    // Create manual Price Alert Rule (crosses_above 2685.50) and trigger via Update Price
    await upgradePage.getByRole('button', { name: /^Add Alert$/i }).first().click();
    const alertDialog = upgradePage.getByRole('dialog', { name: /Add Price Alert/i });
    await alertDialog.waitFor({ state: 'visible' });
    await alertDialog.getByPlaceholder(/Supply Zone Entry/i).fill('XAU NY Breakout');
    await alertDialog.getByPlaceholder(/2685\.50/i).fill('2685.50');
    await alertDialog.getByRole('button', { name: /Create Alert/i }).click();
    await alertDialog.waitFor({ state: 'detached' });

    // Seed baseline below target first (2680.00) then cross above (2690.00)
    const manualPriceInput = upgradePage.getByPlaceholder('e.g. 2685.50');
    await manualPriceInput.fill('2680.00');
    await upgradePage.getByRole('button', { name: /^Update Price$/i }).click();
    await upgradePage.waitForTimeout(150);
    await manualPriceInput.fill('2690.00');
    await upgradePage.getByRole('button', { name: /^Update Price$/i }).click();
    await upgradePage.waitForTimeout(250);

    const triggeredLiveText = await upgradePage.locator('#root').innerText();
    assert(
      triggeredLiveText.includes('XAU NY Breakout') && triggeredLiveText.toLowerCase().includes('triggered'),
      'Manual quote crossing above target transitions alert rule to triggered'
    );

    await upgradePage.getByRole('button', { name: /^Rearm$/i }).first().click();
    await upgradePage.waitForTimeout(150);
    await upgradePage.locator('button[title="Pause alert rule"]').first().click();
    await upgradePage.waitForTimeout(150);
    const pausedLiveText = await upgradePage.locator('#root').innerText();
    assert(
      pausedLiveText.toLowerCase().includes('paused'),
      'Price alert rule cleanly Rearms and Pauses in Live Focus workspace'
    );

    // Verify price_zone notification & Mark all read in Notification Centre
    await upgradePage.evaluate(() => window.scrollTo(0, 0));
    await upgradePage.locator('[data-testid="header-notifications-button"]').click();
    await notifModal.waitFor({ state: 'visible' });
    assert(
      (await notifModal.locator('[data-testid="notification-item-price_zone"]').count()) >= 1,
      'Notification Centre captured Price Alert trigger event'
    );
    await notifModal.getByRole('button', { name: /^Mark all read$/i }).click();
    await upgradePage.waitForTimeout(150);
    await notifModal.getByRole('button', { name: /Close Notifications/i }).click();
    await notifModal.waitFor({ state: 'detached' });

    // 4. Redesigned Reports Calendar Grid -> Selected-Day Detail Page -> Back to Calendar -> Two-Stage Daily Review -> Amendment
    await upgradePage.getByRole('button', { name: /^Reports$/i }).click();
    await upgradePage.getByRole('button', { name: /^Previous period$/i }).waitFor({ state: 'visible' });
    await upgradePage.getByRole('button', { name: /^Week$/i }).click();
    await upgradePage.waitForTimeout(150);
    await upgradePage.getByRole('button', { name: /^Month$/i }).click();
    await upgradePage.waitForTimeout(150);

    // Verify Vertical Agenda Calendar List uses grammar labels & hides scenarios by default while showing analysis count
    await upgradePage.locator('[data-testid="calendar-agenda-list"]').waitFor({ state: 'visible' });
    const activeCalCell = upgradePage.locator('[data-testid="calendar-cell-analysis-count"]:has-text("analysis"), [data-testid="calendar-cell-analysis-count"]:has-text("analyses")').first();
    await activeCalCell.waitFor({ state: 'visible' });
    assert(
      (await upgradePage.locator('[data-testid="calendar-agenda-list"]').count()) === 1 &&
        (await upgradePage.locator('[data-testid="calendar-cell-scenario-count"]').count()) === 0,
      'Calendar Month vertical agenda list renders clean rows with grammar counts and Scenario count OFF by default'
    );

    // Click an active agenda row -> Opens Dedicated Selected-Day Detail Page -> Back to Calendar restores agenda list
    await activeCalCell.locator('xpath=ancestor::button[1]').click();
    const dayDetailPage = upgradePage.locator('[data-testid="calendar-day-detail-page"]');
    await dayDetailPage.waitFor({ state: 'visible' });
    await dayDetailPage.locator('[data-testid="back-to-calendar-btn"]').click();
    await dayDetailPage.waitFor({ state: 'detached' });
    await upgradePage.getByRole('button', { name: /^Previous period$/i }).waitFor({ state: 'visible' });

    // Re-open Selected-Day Detail Page -> Save Day Meta -> Launch Two-Stage Daily Review
    await activeCalCell.locator('xpath=ancestor::button[1]').click();
    await dayDetailPage.waitFor({ state: 'visible' });

    await upgradePage.getByPlaceholder(/Notes for \d{4}-\d{2}-\d{2}/).fill('Disciplined London wait.');
    await upgradePage.getByPlaceholder('e.g. 250.00 or -120').fill('325.50');
    await upgradePage.getByPlaceholder('USD').fill('USD');
    await upgradePage.getByRole('button', { name: /^Save Day Meta$/i }).click();
    await upgradePage.waitForTimeout(250);
    assert(
      (await upgradePage.locator('#root').innerText()).includes('USD +325.50'),
      'Selected-Day Detail page shows manually recorded currency-separated Realized P&L (USD +325.50)'
    );

    // Open FinalReviewModal -> Stage A (Individual Assessments) -> Stage B -> Unassessed Gate -> Finalize -> Add Append-Only Amendment
    await upgradePage.getByRole('button', { name: /Start Daily Review|Continue Daily Review/i }).click();
    const reviewModal = upgradePage.getByRole('dialog', { name: /Final daily Review/i });
    await reviewModal.waitFor({ state: 'visible' });
    const stageAText = await reviewModal.innerText();
    assert(
      stageAText.includes('0 of ') && stageAText.includes('assessed'),
      'Two-Stage Daily Review Stage A tracks assessed report progress count cleanly'
    );
    await reviewModal.getByRole('button', { name: /Continue to Stage B/i }).click();
    await reviewModal.getByPlaceholder(/Did HTF\/LTF mapping/i).fill('Clear Monthly to 15M Bullish structure');
    await reviewModal.getByPlaceholder(/Patience on confirmation/i).fill('Wait for 5M displacement before entry');
    await reviewModal.getByRole('button', { name: /Preview Final Review/i }).click();
    await reviewModal.getByText(/Preview Immutable Final Daily Review Snapshot/i).waitFor({ state: 'visible' });
    // Unassessed reports exist, so Finalize must stay disabled until user confirms checkbox
    const finalizeBtn = reviewModal.getByRole('button', { name: /Finalize & Export PDF/i });
    assert(await finalizeBtn.isDisabled(), 'Unassessed report confirmation checkbox gates Finalize action');
    await reviewModal.locator('[data-testid="confirm-unassessed-reports"]').check();
    await finalizeBtn.click();
    await reviewModal.getByText(/Immutable Snapshot/i).waitFor({ state: 'visible' });

    await reviewModal.getByRole('button', { name: /Add Amendment/i }).click();
    await reviewModal.getByPlaceholder(/Amendment reason/i).fill('Late session note');
    await reviewModal.getByPlaceholder(/Corrected notes/i).fill('Added NY pullback context without altering frozen metrics');
    await reviewModal.getByRole('button', { name: /Save Amendment/i }).click();
    await reviewModal.getByText(/Amendment #1/i).first().waitFor({ state: 'visible' });
    await reviewModal.getByRole('button', { name: /^Done$/i }).click();
    await reviewModal.waitFor({ state: 'detached' });

    // Restore Defaults in Settings -> Display & Alerts -> Verify Classic Report Cards clean (no "(Copied)") & ReportDetailsModal shows Copied from + no duplicate Mark Invalid
    await upgradePage.evaluate(() => window.scrollTo(0, 0));
    await upgradePage.getByRole('button', { name: 'Open navigation menu' }).click();
    await upgradePage.locator('div[role="dialog"][aria-label="Navigation Menu"] button:has-text("Settings")').click();
    await upgSettings.getByRole('button', { name: /Display & Alerts/i }).click();
    await upgSettings.getByRole('button', { name: /Restore Defaults/i }).first().click();
    await upgSettings.getByRole('button', { name: /^Done$/i }).click();

    await upgradePage.getByText('Upgrade Suite D Report').first().waitFor({ state: 'visible' });
    const classicReportsText = await upgradePage.locator('#root').innerText();
    assert(
      !classicReportsText.includes('(Copied)'),
      'Classic report cards omit visible (Copied) badge'
    );
    await upgradePage.getByRole('button', { name: /View Details/i }).first().click();
    const upgDetails = upgradePage.getByRole('dialog', { name: /Analysis Report/i });
    await upgDetails.waitFor({ state: 'visible' });
    const upgDetailsText = await upgDetails.innerText();
    assert(
      upgDetailsText.includes('Copied from') &&
        (await upgDetails.getByRole('button', { name: /^Mark Invalid$/i }).count()) === 0,
      'ReportDetailsModal displays copy provenance cleanly and removes duplicate Mark Invalid scenario block'
    );
    await upgDetails.getByRole('button', { name: /Back to Reports/i }).click();
    await upgDetails.waitFor({ state: 'detached' });

    // 5. Simplified Unified Journal (Info Popover + Quick Personal Note + Stats Exclude Personal Notes)
    await upgradePage.evaluate(() => window.scrollTo(0, 0));
    await upgradePage.getByRole('button', { name: 'Open navigation menu' }).click();
    await upgradePage.locator('div[role="dialog"][aria-label="Navigation Menu"] button:has-text("Journal")').click();
    await upgradePage.locator('[data-testid="new-journal-entry-btn"]').waitFor({ state: 'visible' });
    assert(
      (await upgradePage.getByRole('button', { name: /^My Journal$/i }).count()) === 0 &&
        (await upgradePage.getByRole('button', { name: /^Strategies$/i }).count()) === 0,
      'Journal removes top My Journal & Strategies tabs in favor of one unified chronological feed'
    );
    await upgradePage.locator('[data-testid="journal-info-btn"]').click();
    await upgradePage.locator('[data-testid="journal-info-popover"]').waitFor({ state: 'visible' });
    await upgradePage.locator('[data-testid="new-journal-entry-btn"]').click();
    const jComposer = upgradePage.getByRole('dialog', { name: /Journal Entry Editor/i });
    await jComposer.locator('[data-testid="quick-personal-note-btn"]').click();
    await jComposer.getByPlaceholder(/Pre-market psychological/i).fill('Quiet Observation Note');
    await jComposer.getByPlaceholder(/Write freely/i).fill('Excluded from discipline rate metrics');
    await jComposer.getByRole('button', { name: /Save Personal Note/i }).click();
    await jComposer.waitFor({ state: 'detached' });
    await upgradePage.getByText('Quiet Observation Note').first().waitFor({ state: 'visible' });
    assert(
      (await upgradePage.locator('#root').innerText()).includes('Personal Note') &&
        (await upgradePage.locator('#root').innerText()).includes('0 followed / 0 broken'),
      'Personal Note appears in unified timeline while remaining excluded from Trading Journal discipline stats'
    );

    // 6. Performance Saved Reviews Hub & Interactive Scenario Breakdown Drilldown -> Open in Source Report -> Back to Performance
    await upgradePage.evaluate(() => window.scrollTo(0, 0));
    await upgradePage.getByRole('button', { name: 'Open navigation menu' }).click();
    await upgradePage.locator('div[role="dialog"][aria-label="Navigation Menu"] button:has-text("Performance")').click();
    await upgradePage.locator('[data-testid="performance-reviews-section"]').waitFor({ state: 'visible' });
    await upgradePage.locator('[data-testid="performance-scenario-breakdown"]').waitFor({ state: 'visible' });
    await upgradePage.locator('[data-testid="reviews-tab-weekly"]').click();
    await upgradePage.locator('[data-testid="reviews-tab-daily"]').click();
    await upgradePage.locator('[data-testid="scenario-filter-invalid"]').click();
    await upgradePage.locator('[data-testid="scenario-drilldown-list"]').waitFor({ state: 'visible' });
    await upgradePage.getByRole('button', { name: /Open in Source Report/i }).first().click();
    const drilldownModal = upgradePage.getByRole('dialog', { name: /Analysis Report/i });
    await drilldownModal.waitFor({ state: 'visible' });
    await drilldownModal.getByRole('button', { name: /Back to Performance/i }).click();
    await drilldownModal.waitFor({ state: 'detached' });
    assert(
      (await upgradePage.locator('[data-testid="scenario-drilldown-list"]').count()) === 1,
      'Returning from Performance Scenario Source Report preserves active drilldown filter'
    );

    // 7. Mobile 360x780 check across Calendar Grid, Live Focus & Performance Reviews (zero horizontal overflow)
    await upgradePage.waitForTimeout(150);
    await upgradePage.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await upgradePage.waitForTimeout(150);
    await upgradePage.getByRole('button', { name: 'Open navigation menu' }).click();
    await upgradePage.locator('div[role="dialog"][aria-label="Navigation Menu"] button:has-text("Settings")').click();
    await upgSettings.getByRole('button', { name: /Display & Alerts/i }).click();
    await upgSettings.locator('button:has-text("View 2 — Calendar")').click();
    await upgSettings.getByRole('button', { name: /^Done$/i }).click();

    await upgradePage.setViewportSize({ width: 360, height: 780 });
    await upgradePage.getByRole('button', { name: /^Reports$/i }).click();
    await upgradePage.waitForTimeout(150);
    const calMobileOverflow = await upgradePage.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    );
    assert(!calMobileOverflow, 'Reports Calendar view has zero horizontal overflow at 360x780');

    await upgradePage.getByRole('button', { name: 'Open navigation menu' }).click();
    await upgradePage.locator('div[role="dialog"][aria-label="Navigation Menu"] button:has-text("Live")').click();
    await upgradePage.waitForTimeout(150);
    const liveMobileOverflow = await upgradePage.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    );
    assert(!liveMobileOverflow, 'Live Focus view has zero horizontal overflow at 360x780');

    await upgradePage.close();
    await upgradeContext.close();

    // =========================================================================
    // SUITE E: Extended Timeframes, Retail Strategy, Document Import + Undo,
    //          and Daily Discipline Goals (Desktop, Dark Mode & Mobile 390x844)
    // =========================================================================
    const ctrlContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const ctrlPage = await ctrlContext.newPage();
    ctrlPage.setDefaultTimeout(10000);
    ctrlPage.on('pageerror', (err) => {
      console.error('[PAGEERROR ctrlPage]', err.message);
      pageErrors.push(`ctrlPage: ${err.message}`);
    });
    await ctrlPage.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await dismissSplash(ctrlPage);

    // 1. Settings -> Workspace: confirm 1M (1 min), default hidden/excluded 12H, toggle 12H Show ONLY vs Align
    await ctrlPage.getByRole('button', { name: 'Open navigation menu' }).click();
    await ctrlPage.locator('div[role="dialog"][aria-label="Navigation Menu"] button:has-text("Settings")').click();
    const ctrlSettings = ctrlPage.getByRole('dialog', { name: /^Settings$/i });
    await ctrlSettings.waitFor({ state: 'visible' });
    await ctrlSettings.getByRole('button', { name: /^Workspace$/i }).click();

    const row1M = ctrlSettings.locator('[data-testid="tf-matrix-row-1M"]');
    const row12H = ctrlSettings.locator('[data-testid="tf-matrix-row-12H"]');
    await row12H.waitFor({ state: 'visible' });
    assert(
      (await row1M.innerText()).includes('1M (1 min)') &&
        !(await row12H.locator('input[type="checkbox"]').nth(0).isChecked()) &&
        !(await row12H.locator('input[type="checkbox"]').nth(1).isChecked()),
      'Settings Timeframe Matrix labels 1M strictly as 1M (1 min) and keeps extended 12H hidden & excluded by default'
    );

    // Enable 12H "Show" ONLY (Align remains OFF)
    await row12H.locator('input[type="checkbox"]').nth(0).check();
    await ctrlSettings.getByRole('button', { name: /^Done$/i }).click();
    await ctrlSettings.waitFor({ state: 'detached' });

    await ctrlPage.getByRole('button', { name: /Start Analysis/i }).click();
    await ctrlPage.locator('#section-12H').waitFor({ state: 'visible' });
    const initAlignText = await ctrlPage.locator('#root').innerText();
    assert(
      initAlignText.includes('0 of 8 timeframes selected') &&
        (await ctrlPage.locator('#section-1M').innerText()).includes('1M (1 min)'),
      '12H shows in editor while alignment scope remains strictly 8 timeframes and 1M remains 1 min'
    );

    // 2. Retail Strategy inline section above Overall Notes (Chart Pattern + empty-value Indicator)
    const rsSection = ctrlPage.locator('section[aria-label="Retail Strategy"]');
    await rsSection.waitFor({ state: 'visible' });
    await rsSection.getByRole('button', { name: /Add Chart Pattern/i }).click();
    await rsSection.getByLabel('Retail Preset').selectOption('Double bottom');
    await rsSection.getByLabel('Retail Timeframe').selectOption('4H');
    await rsSection.getByLabel('Retail Interpretation').selectOption('Bullish');
    await rsSection.getByPlaceholder('e.g., 2652.50 break & close').fill('2652.50');
    await rsSection.getByRole('button', { name: /^Add Observation$/i }).click();

    await rsSection.getByRole('button', { name: /Add Indicator/i }).click();
    await rsSection.getByLabel('Retail Preset').selectOption('RSI');
    await rsSection.getByPlaceholder('e.g., RSI (14, Close)').fill('RSI (14)');
    // Intentionally leave Observed Value blank -> must NOT fabricate a number
    await rsSection.getByRole('button', { name: /^Add Observation$/i }).click();

    const rsText = await rsSection.innerText();
    assert(
      rsText.includes('Double bottom') &&
        rsText.includes('2652.50') &&
        rsText.includes('RSI') &&
        !rsText.includes('64.2'),
      'Retail Strategy records Chart Pattern & blank-value Indicator honestly without fabricating readings'
    );

    // 3. Import PDF / Image Wizard -> Extract valid synthetic PDF -> Apply -> Undo Last Import
    const buildValidE2EPdf = (lines) => {
      const escaped = lines
        .map((line, i) => `${i === 0 ? '' : '0 -14 Td '}(${line.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')}) Tj`)
        .join('\n');
      const stream = `BT\n/F1 11 Tf\n40 750 Td\n${escaped}\nET`;
      const objects = [
        '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
        '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
        '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj',
        `4 0 obj << /Length ${Buffer.byteLength(stream, 'utf8')} >> stream\n${stream}\nendstream endobj`,
        '5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj',
      ];
      let pdf = '%PDF-1.4\n';
      const offsets = [0];
      for (const o of objects) {
        offsets.push(Buffer.byteLength(pdf, 'utf8'));
        pdf += `${o}\n`;
      }
      const xref = Buffer.byteLength(pdf, 'utf8');
      pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
      for (let i = 1; i <= objects.length; i++) {
        pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
      }
      pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
      return Buffer.from(pdf, 'utf8');
    };

    const e2ePdfBuf = buildValidE2EPdf([
      'Pair: GBPUSD',
      'Monthly bias: Bearish - Macro supply',
      '1M bias: Bullish - Micro shift up',
      'Random unmapped sentence for review',
    ]);

    await ctrlPage.getByRole('button', { name: /Import PDF \/ Image/i }).click();
    const impModal = ctrlPage.getByRole('dialog', { name: /Import Analysis from PDF or Image/i });
    await impModal.waitFor({ state: 'visible' });
    await impModal.locator('[data-testid="document-import-file-input"]').setInputFiles({
      name: 'e2e_import_sample.pdf',
      mimeType: 'application/pdf',
      buffer: e2ePdfBuf,
    });
    await impModal.getByRole('button', { name: /Extract & Preview/i }).click();
    await impModal.getByRole('button', { name: /Resolve Conflicts/i }).waitFor({ state: 'visible' });
    const impPreviewText = await impModal.innerText();
    assert(
      impPreviewText.includes('GBPUSD') &&
        impPreviewText.includes('Monthly') &&
        impPreviewText.includes('1M (1 min)') &&
        impPreviewText.includes('Random unmapped sentence'),
      'Document Import extracts real PDF cleanly with explicit Monthly vs 1M (1 min) separation and unmapped notes'
    );
    await impModal.getByRole('button', { name: /Resolve Conflicts/i }).click();
    await impModal.getByRole('button', { name: /Review & Confirm/i }).click();
    await impModal.getByRole('button', { name: /Apply to Open Draft/i }).click();
    await impModal.getByRole('button', { name: /Close & Review Draft/i }).waitFor({ state: 'visible' });
    await impModal.getByRole('button', { name: /Close & Review Draft/i }).click();
    await impModal.waitFor({ state: 'detached' });

    // Confirm Monthly Bearish & 1M Bullish applied cleanly + Undo Last Import available
    const undoBtn = ctrlPage.getByRole('button', { name: /Undo Last Import/i });
    await undoBtn.waitFor({ state: 'visible' });
    const monthlyTextAfterImp = await ctrlPage.locator('#section-Monthly').innerText();
    const m1TextAfterImp = await ctrlPage.locator('#section-1M').innerText();
    assert(
      monthlyTextAfterImp.includes('Bearish') && m1TextAfterImp.includes('Bullish'),
      'Imported Monthly (Bearish) and 1M (Bullish) biases landed accurately in draft'
    );

    // Edit Overall Notes AFTER import, then click Undo Last Import -> preserves post-import edit while reverting Monthly/1M!
    await ctrlPage.getByPlaceholder(/Comprehensive trade thesis/i).fill('Post-import note kept safely');
    await undoBtn.click();
    await ctrlPage.waitForTimeout(200);
    const notesAfterUndo = await ctrlPage.getByPlaceholder(/Comprehensive trade thesis/i).inputValue();
    assert(
      notesAfterUndo === 'Post-import note kept safely' && (await undoBtn.count()) === 0,
      'Undo Last Import clears single-batch undo button while keeping unrelated post-import manual note'
    );

    // Save this analysis to trigger 1/1 Analysis target in Daily Discipline
    await ctrlPage.getByPlaceholder('Optional — name this analysis').fill('Suite E Discipline Analysis');
    await ctrlPage.getByRole('button', { name: /^Save$/i }).click();
    await ctrlPage.waitForTimeout(450);

    // 4. Performance Daily Discipline Card + Dark Mode + Mobile 390x844 zero horizontal overflow
    await ctrlPage.evaluate(() => window.scrollTo(0, 0));
    await ctrlPage.getByRole('button', { name: 'Open navigation menu' }).click();
    await ctrlPage.locator('div[role="dialog"][aria-label="Navigation Menu"] button:has-text("Performance")').click();
    const ddCard = ctrlPage.locator('[data-testid="daily-discipline-card"]');
    await ddCard.waitFor({ state: 'visible' });
    const ddAnCount = await ctrlPage.locator('[data-testid="daily-discipline-analyses-count"]').innerText();
    const ddAsCount = await ctrlPage.locator('[data-testid="daily-discipline-assessments-count"]').innerText();
    const ddStatusText = await ctrlPage.locator('[data-testid="daily-discipline-status-badge"]').innerText();
    assert(
      ddAnCount.includes('1 / 1') &&
        ddAsCount.includes('0 / 1') &&
        ddStatusText.includes('In progress'),
      `Daily Discipline card displays 1 / 1 analyses, 0 / 1 closing assessments, In progress status (got: ${ddAnCount} | ${ddAsCount} | ${ddStatusText})`
    );

    // Toggle Dark Theme + Check Mobile 390x844 horizontal overflow on Performance & Analysis
    await ctrlPage.getByRole('button', { name: 'Open navigation menu' }).click();
    await ctrlPage.locator('div[role="dialog"][aria-label="Navigation Menu"] button:has-text("Settings")').click();
    await ctrlSettings.waitFor({ state: 'visible' });
    await ctrlSettings.getByRole('button', { name: /Performance Sections/i }).click();
    await ctrlSettings.locator('[data-testid="daily-discipline-goals-settings"]').waitFor({ state: 'visible' });
    await ctrlSettings.getByRole('button', { name: /^General$/i }).click();
    await ctrlSettings.getByRole('button', { name: /^Dark$/i }).click();
    await ctrlSettings.getByRole('button', { name: /^Done$/i }).click();

    await ctrlPage.setViewportSize({ width: 390, height: 844 });
    await ctrlPage.waitForTimeout(150);
    const perfMobileOverflow = await ctrlPage.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    );
    assert(!perfMobileOverflow, 'Dark Mode Performance + Daily Discipline has zero horizontal overflow at 390x844');

    await ctrlPage.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await ctrlPage.waitForTimeout(100);
    await ctrlPage.getByRole('banner').getByRole('button', { name: /^Analysis$/i }).click();
    await ctrlPage.waitForTimeout(150);
    const analysisMobileOverflow = await ctrlPage.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    );
    assert(!analysisMobileOverflow, 'Dark Mode Analysis + Retail Strategy + Extended TF has zero horizontal overflow at 390x844');

    await ctrlPage.close();
    await ctrlContext.close();

    // =========================================================================
    // SUITE F: Structure Focus, Fractal (CHoCH), 1-TF & 3-TF, Validity Gate,
    //          Reload Non-Replay, Settings Toggles, OCR & Section 13 Screenshots
    // =========================================================================
    const artifactShotDir = path.resolve(
      process.cwd(),
      '.aistudio/artifacts/brain/50a1c4d9-1e0d-4be2-a804-fd2c849193c1'
    );
    fs.mkdirSync(artifactShotDir, { recursive: true });

    const sfContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const sfPage = await sfContext.newPage();
    sfPage.setDefaultTimeout(10000);
    sfPage.on('pageerror', (err) => {
      console.error('[PAGEERROR sfPage]', err.message);
      pageErrors.push(`sfPage: ${err.message}`);
    });
    await sfPage.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await dismissSplash(sfPage);

    await sfPage.getByRole('button', { name: /Start Analysis/i }).click();
    await sfPage.locator('[data-testid="structure-focus-section"]').waitFor({ state: 'visible' });

    // 1. Collapsed by default -> capture Screenshot 1 (collapsed)
    assert(
      (await sfPage.locator('[data-testid="structure-focus-body"]').count()) === 0,
      'Structure Focus starts collapsed by default'
    );
    await sfPage.evaluate(() => window.scrollTo(0, 0));
    await sfPage.screenshot({
      path: path.join(artifactShotDir, 'e2e_1_sf_collapsed.png'),
      fullPage: false,
    });

    // Expand Structure Focus & confirm strict 4-part order
    await sfPage.locator('[data-testid="structure-focus-toggle"]').click();
    await sfPage.locator('[data-testid="structure-focus-body"]').waitFor({ state: 'visible' });
    const orderCheck = await sfPage.evaluate(() => {
      const table = document.querySelector('[data-testid="structure-focus-table"]');
      const expl = document.querySelector('[data-testid="structure-focus-explanation"]');
      const area = document.querySelector('[data-testid="structure-focus-planned-area"]');
      const aplus = document.querySelector('[data-testid="structure-focus-aplus-checklist"]');
      if (!table || !expl || !area || !aplus) return false;
      const before = (a, b) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
      return before(table, expl) && before(expl, area) && before(area, aplus);
    });
    assert(orderCheck, 'Structure Focus renders 4 sections strictly in table -> explanation -> planned area -> checklist order');

    // 2. Single-TF (1-TF) 3-layer hierarchy: 4H Swing Bearish + 4H Internal Bullish + 4H Fractal Bearish Main Trend
    await sfPage.locator('[data-testid="focus-ltf-select"]').selectOption('');
    await sfPage.locator('[data-testid="focus-entry-select"]').selectOption('');
    await sfPage.locator('[data-testid="focus-cell-4H-fractal"]').click();
    await sfPage.locator('[data-testid="tf-deep-4H-fractal"]').waitFor({ state: 'visible' });
    const tf4h = sfPage.locator('#section-4H');
    assert(
      (await tf4h.locator('[data-testid="tf-deep-4H-internal"]').innerText()).includes('iBOS'),
      'Internal Structure displays iBOS terminology in UI while preserving compatibility'
    );

    await tf4h.locator('[data-testid="tf-deep-4H-swing"]').getByRole('button', { name: /^Bearish$/ }).click();
    await tf4h.locator('[data-testid="tf-deep-4H-swing"]').getByRole('button', { name: /^Confirmed$/ }).click();
    await tf4h.locator('[data-testid="tf-deep-4H-internal"]').getByRole('button', { name: /^Bullish$/ }).click();
    await tf4h.locator('[data-testid="tf-deep-4H-internal"]').getByRole('button', { name: /^Waiting$/ }).click();
    await tf4h.locator('[data-testid="tf-deep-4H-fractal"]').getByRole('button', { name: /^Bearish$/ }).click();
    await tf4h.locator('[data-testid="tf-deep-4H-fractal"]').getByRole('button', { name: /^Confirmed$/ }).click();
    await tf4h.locator('[data-testid="fractal-relation-4H-main_trend"]').click();

    const singleWithinText = await sfPage.locator('[data-testid="structure-focus-within-tf"]').innerText();
    assert(
      singleWithinText.includes('Bearish Swing') &&
        singleWithinText.includes('Bullish Internal') &&
        singleWithinText.includes('Fractal (CHoCH) is Bearish') &&
        singleWithinText.includes('not proof the pullback has completed') &&
        !singleWithinText.toLowerCase().includes('mixed') &&
        (await tf4h.locator('[data-testid="fractal-contradiction-4H"]').count()) === 0,
      '1-TF 3-layer explanation distinguishes Bearish Swing + Bullish Internal + Bearish Fractal Main Trend without Mixed collapse or false contradiction'
    );

    await sfPage.evaluate(() => window.scrollTo(0, 140));
    await sfPage.screenshot({
      path: path.join(artifactShotDir, 'e2e_2_sf_single_tf_hierarchy.png'),
      fullPage: false,
    });

    // 3. Switch to 3-TF HTF (4H) / Setup (15M) / Entry (5M) & test Waiting state
    await sfPage.locator('[data-testid="focus-ltf-select"]').selectOption('15M');
    await sfPage.locator('[data-testid="focus-entry-select"]').selectOption('5M');
    // Flip 4H Swing Bearish->Bullish (Confirmed already active!), Internal Waiting->Confirmed (Bullish already active!), Fractal->Bullish
    await tf4h.locator('[data-testid="tf-deep-4H-swing"]').getByRole('button', { name: /^Bullish$/ }).click();
    await tf4h.locator('[data-testid="tf-deep-4H-internal"]').getByRole('button', { name: /^Confirmed$/ }).click();
    await tf4h.locator('[data-testid="tf-deep-4H-fractal"]').getByRole('button', { name: /^Bullish$/ }).click();

    await sfPage.locator('[data-testid="focus-cell-15M-internal"]').click();
    const tf15m = sfPage.locator('#section-15M');
    await tf15m.locator('[data-testid="tf-deep-15M-internal"]').waitFor({ state: 'visible' });
    await tf15m.locator('[data-testid="tf-deep-15M-internal"]').getByRole('button', { name: /^Bullish$/ }).click();
    await tf15m.locator('[data-testid="tf-deep-15M-internal"]').getByRole('button', { name: /^Waiting$/ }).click();

    const waitingAplusState = await sfPage.locator('[data-testid="focus-aplus-state"]').innerText();
    assert(
      waitingAplusState === 'Waiting for alignment',
      `Waiting state keeps A++ checklist at Waiting for alignment (got: ${waitingAplusState})`
    );
    await sfPage.evaluate(() => window.scrollTo(0, 160));
    await sfPage.screenshot({
      path: path.join(artifactShotDir, 'e2e_4_sf_waiting_state.png'),
      fullPage: false,
    });

    // Confirm 15M & 5M -> verify 3-TF HTF / Setup / Entry context screenshot
    await tf15m.locator('[data-testid="tf-deep-15M-internal"]').getByRole('button', { name: /^Confirmed$/ }).click();
    await sfPage.locator('[data-testid="focus-cell-5M-internal"]').click();
    const tf5m = sfPage.locator('#section-5M');
    await tf5m.locator('[data-testid="tf-deep-5M-internal"]').waitFor({ state: 'visible' });
    await tf5m.locator('[data-testid="tf-deep-5M-internal"]').getByRole('button', { name: /^Bullish$/ }).click();
    await tf5m.locator('[data-testid="tf-deep-5M-internal"]').getByRole('button', { name: /^Confirmed$/ }).click();

    const explCrossText = await sfPage.locator('[data-testid="structure-focus-explanation"]').innerText();
    assert(
      explCrossText.includes('4H') && explCrossText.includes('15M') && explCrossText.includes('5M'),
      'Expanded HTF / Setup / Entry context displays all 3 selected timeframes clearly'
    );
    await sfPage.evaluate(() => window.scrollTo(0, 160));
    await sfPage.screenshot({
      path: path.join(artifactShotDir, 'e2e_3_sf_htf_setup_entry.png'),
      fullPage: false,
    });

    // 4. Scenario Validity Gate ('Not reviewed' blocks A++) -> Mark 'Valid' -> 'A++ Structure Alignment — Bullish'
    await sfPage.getByRole('button', { name: /Add Scenario/i }).click();
    await sfPage.getByRole('button', { name: /^Buy$/i }).first().click();
    await sfPage.getByPlaceholder(/Expected narrative and context|Write your narrative/i).first().fill('4H Demand Sweep');
    await sfPage.getByPlaceholder(/Wait for 5M displacement|Confirmation trigger/i).first().fill('4H Demand POI + 15M/5M iBOS');
    await sfPage.getByPlaceholder(/Candle close below prior swing low|Invalidation price/i).first().fill('Close below 2645');
    await sfPage.getByRole('button', { name: /Save Scenario/i }).first().click();
    await sfPage.waitForTimeout(250);

    await sfPage.evaluate(() => window.scrollTo(0, 0));
    await sfPage.locator('[data-testid="focus-linked-scenario-select"]').selectOption({ index: 1 });
    await sfPage.waitForTimeout(200);

    const aPlusStatePre = await sfPage.locator('[data-testid="focus-aplus-state"]').innerText();
    const zoneBoundariesText = await sfPage.locator('[data-testid="focus-zone-boundaries"]').innerText().catch(() => 'MISSING');
    const invalidationCount = await sfPage.locator('[data-testid="focus-invalidation-condition"]').count();
    const invalidationText = await sfPage.locator('[data-testid="focus-invalidation-condition"]').innerText().catch(() => 'MISSING');
    assert(
      aPlusStatePre === 'Aligned — area not confirmed' &&
        zoneBoundariesText.includes('4H Demand POI') &&
        invalidationCount === 1 &&
        invalidationText.includes('Close below 2645'),
      `Linked scenario renders zone boundaries & invalidation while gating before manual area check (state=${aPlusStatePre}, zones=${zoneBoundariesText}, inv=${invalidationText})`
    );

    // Click Confirm Price at Planned Area while Scenario 1 is still 'Not reviewed' -> MUST stay 'At planned area — confirmation pending'!
    await sfPage.locator('[data-testid="focus-confirm-area-btn"]').click();
    await sfPage.waitForTimeout(150);
    const blockedByNotReviewed = await sfPage.locator('[data-testid="focus-aplus-state"]').innerText();
    assert(
      blockedByNotReviewed === 'At planned area — confirmation pending',
      `Scenario with Not reviewed validity blocks A++ even after area check (got: ${blockedByNotReviewed})`
    );

    // Now mark Scenario 1 Valid -> preserves area check and completes A++ Structure Alignment — Bullish!
    await sfPage.getByRole('button', { name: /Edit Scenario/i }).first().click();
    await sfPage.getByRole('button', { name: /^Valid$/ }).first().click();
    await sfPage.getByRole('button', { name: /Save Scenario/i }).first().click();
    await sfPage.waitForTimeout(200);
    const stateAfterValid = await sfPage.locator('[data-testid="focus-aplus-state"]').innerText();
    const scopeTextAfterValid = await sfPage.locator('[data-testid="focus-aplus-scope"]').innerText();
    const areaSectionTextAfterValid = await sfPage.locator('[data-testid="structure-focus-planned-area"]').innerText();
    assert(
      stateAfterValid === 'A++ Structure Alignment — Bullish' &&
        scopeTextAfterValid.includes('4H (HTF) → 15M (Setup) → 5M (Entry)') &&
        scopeTextAfterValid.includes('independent of Overall Alignment') &&
        areaSectionTextAfterValid.includes('point-in-time user check, not live price'),
      `Marking linked Scenario 1 Valid completes A++ Structure Alignment — Bullish with explicit scope label & point-in-time timestamp (got: ${stateAfterValid} | ${scopeTextAfterValid})`
    );
    await sfPage.locator('[data-testid="structure-focus-aplus-checklist"]').scrollIntoViewIfNeeded();
    await sfPage.screenshot({
      path: path.join(artifactShotDir, 'e2e_5_sf_aplus_completed.png'),
      fullPage: false,
    });

    // 4b. Verify Valid -> Invalid -> Valid wipes prior completion evidence and forces fresh manual check
    await sfPage.getByRole('button', { name: /Edit Scenario/i }).first().click();
    await sfPage.getByRole('button', { name: /^Invalid$/ }).first().click();
    await sfPage.getByRole('button', { name: /Save Scenario/i }).first().click();
    await sfPage.waitForTimeout(200);
    const stateAfterInvalid = await sfPage.locator('[data-testid="focus-aplus-state"]').innerText();
    assert(
      stateAfterInvalid === 'Setup invalidated',
      `Invalidating linked Scenario 1 marks checklist as Setup invalidated (got: ${stateAfterInvalid})`
    );
    await sfPage.getByRole('button', { name: /Edit Scenario/i }).first().click();
    await sfPage.getByRole('button', { name: /^Valid$/ }).first().click();
    await sfPage.getByRole('button', { name: /Save Scenario/i }).first().click();
    await sfPage.waitForTimeout(200);
    const stateAfterRevalid = await sfPage.locator('[data-testid="focus-aplus-state"]').innerText();
    assert(
      stateAfterRevalid === 'Aligned — area not confirmed',
      `Valid -> Invalid -> Valid prevents silent A++ restoration and requires fresh area check (got: ${stateAfterRevalid})`
    );
    await sfPage.locator('[data-testid="focus-confirm-area-btn"]').click();
    await sfPage.waitForTimeout(150);
    assert(
      (await sfPage.locator('[data-testid="focus-aplus-state"]').innerText()) === 'A++ Structure Alignment — Bullish',
      'Fresh manual confirmation after revalidation cleanly restores A++ Structure Alignment — Bullish'
    );

    // 5. Fractal (CHoCH) note, toggle/clear, and non-mutating contradiction screenshot (4H Fractal is already Bullish Confirmed)
    await sfPage.locator('[data-testid="focus-cell-4H-fractal"]').click();
    await tf4h.locator('[data-testid="tf-deep-4H-fractal"]').waitFor({ state: 'visible' });
    await tf4h.locator('[data-testid="fractal-relation-4H-pullback"]').click();
    await tf4h.locator('[data-testid="fractal-contradiction-4H"]').waitFor({ state: 'visible' });
    // Verify Pullback button toggles off cleanly (clearable) and then switch cleanly to Main Trend
    await tf4h.locator('[data-testid="fractal-relation-4H-pullback"]').click();
    assert(
      (await tf4h.locator('[data-testid="fractal-relation-4H-pullback"]').getAttribute('aria-pressed')) === 'false',
      'Fractal Swing vs Fractal toggle button can be cleared cleanly by clicking again'
    );
    await tf4h.locator('[data-testid="fractal-relation-4H-main_trend"]').click();
    await sfPage.locator('[data-testid="tf-deep-4H-fractal"]').scrollIntoViewIfNeeded();
    await sfPage.screenshot({
      path: path.join(artifactShotDir, 'e2e_6_fractal_controls.png'),
      fullPage: false,
    });

    // 6. Save -> Reload -> verify NO banner replay on cold reload + Document Import honest OCR copy
    await sfPage.getByPlaceholder('Optional — name this analysis').fill('Suite F Structure Focus Report');
    await sfPage.getByRole('button', { name: /^Save$/i }).click();
    await sfPage.waitForTimeout(500);
    await sfPage.reload({ waitUntil: 'domcontentloaded' });
    await dismissSplash(sfPage);
    await sfPage.getByRole('button', { name: /^Reports$/i }).click();
    await sfPage.getByText('Suite F Structure Focus Report').first().waitFor({ state: 'visible' });
    assert(
      (await sfPage.locator('[data-testid="alignment-celebration-banner"]').count()) === 0,
      'Cold reload does not spuriously replay celebration banners'
    );

    // Re-open Analysis via Start Analysis (or Load) to verify OCR message & mobile Light/Dark screenshots
    await sfPage.getByRole('button', { name: /^Analysis$/i }).click();
    await sfPage.locator('[data-testid="structure-focus-section"]').waitFor({ state: 'visible' });
    await sfPage.locator('[data-testid="structure-focus-toggle"]').click();
    await sfPage.locator('[data-testid="structure-focus-body"]').waitFor({ state: 'visible' });

    await sfPage.getByRole('button', { name: /Import PDF \/ Image/i }).click();
    const sfImp = sfPage.getByRole('dialog', { name: /Import Analysis from PDF or Image/i });
    await sfImp.waitFor({ state: 'visible' });
    assert(
      (await sfImp.innerText()).includes('first use'),
      'Document Import wizard states first-use OCR model download requirement honestly'
    );
    await sfImp.getByRole('button', { name: /Close import dialog/i }).click();
    await sfImp.waitFor({ state: 'detached' });

    // 7. Mobile Light 390x844 overflow check + Screenshot 7
    await sfPage.setViewportSize({ width: 390, height: 844 });
    await sfPage.waitForTimeout(200);
    const sfMobileLightOverflow = await sfPage.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    );
    assert(!sfMobileLightOverflow, 'Light Mode Structure Focus + Analysis has zero horizontal overflow at 390x844');
    await sfPage.evaluate(() => window.scrollTo(0, 140));
    await sfPage.screenshot({
      path: path.join(artifactShotDir, 'e2e_7_mobile_light.png'),
      fullPage: false,
    });

    // Settings visibility toggles + Dark Theme + Mobile Dark 390x844 Screenshot 8
    await sfPage.setViewportSize({ width: 1280, height: 800 });
    await sfPage.evaluate(() => window.scrollTo(0, 0));
    await sfPage.getByRole('button', { name: 'Open navigation menu' }).click();
    await sfPage.locator('div[role="dialog"][aria-label="Navigation Menu"] button:has-text("Settings")').click();
    const sfSettings = sfPage.getByRole('dialog', { name: /^Settings$/i });
    await sfSettings.getByRole('button', { name: /Display & Alerts/i }).click();
    const explToggle = sfSettings.locator('[data-testid="toggle-show-analysis-explanations"]');
    await explToggle.waitFor({ state: 'visible' });
    assert(!(await explToggle.isChecked()), 'Show analysis explanations setting defaults to OFF');
    await sfSettings.locator('[data-testid="toggle-open-structure-focus-default"]').click();
    await sfSettings.locator('[data-testid="toggle-show-structure-focus"]').click();
    await sfSettings.getByRole('button', { name: /^Done$/i }).click();
    await sfPage.waitForTimeout(150);
    assert(
      (await sfPage.locator('[data-testid="structure-focus-section"]').count()) === 0,
      'Turning off Show Structure Focus hides the Structure Focus card without deleting underlying TF data'
    );

    await sfPage.getByRole('button', { name: 'Open navigation menu' }).click();
    await sfPage.locator('div[role="dialog"][aria-label="Navigation Menu"] button:has-text("Settings")').click();
    await sfSettings.getByRole('button', { name: /^General$/i }).click();
    await sfSettings.getByRole('button', { name: /^Dark$/i }).click();
    await sfSettings.getByRole('button', { name: /Display & Alerts/i }).click();
    await sfSettings.locator('[data-testid="toggle-show-structure-focus"]').click();
    await sfSettings.getByRole('button', { name: /^Done$/i }).click();

    await sfPage.setViewportSize({ width: 390, height: 844 });
    await sfPage.waitForTimeout(200);
    await sfPage.locator('[data-testid="structure-focus-section"]').waitFor({ state: 'visible' });
    if ((await sfPage.locator('[data-testid="structure-focus-body"]').count()) === 0) {
      await sfPage.locator('[data-testid="structure-focus-toggle"]').click();
      await sfPage.locator('[data-testid="structure-focus-body"]').waitFor({ state: 'visible' });
    }
    const sfMobileOverflow = await sfPage.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    );
    assert(!sfMobileOverflow, 'Dark Mode Structure Focus + Analysis has zero horizontal overflow at 390x844');

    await sfPage.evaluate(() => window.scrollTo(0, 140));
    await sfPage.screenshot({
      path: path.join(artifactShotDir, 'e2e_8_mobile_dark.png'),
      fullPage: false,
    });

    await sfPage.close();
    await sfContext.close();

    // =========================================================================
    // SUITE G: Real Image OCR + Real Scanned Image-Only PDF OCR + Offline
    //          Before/After Caching + Cancel & Retry Draft Preservation
    // =========================================================================
    const { jsPDF } = require('jspdf');
    const ocrGenCtx = await browser.newContext({ viewport: { width: 1120, height: 780 } });
    const ocrGenPage = await ocrGenCtx.newPage();
    await ocrGenPage.setContent(`
      <!doctype html>
      <html>
        <body style="margin:0;padding:42px;background:#ffffff;color:#111111;font-family:Arial,Helvetica,sans-serif;font-size:30px;line-height:1.65;">
          <div><strong>Pair: EURUSD</strong></div>
          <div>Monthly bias: Bearish - Macro supply intact</div>
          <div>4H bias: Bullish - Swing BOS above 1.0920</div>
          <div>1M bias: Bullish - Entry iBOS trigger</div>
          <div>Scenario 1: Buy at 4H Demand 1.0850</div>
          <div>DXY NY open liquidity sweep reaction</div>
          <div>Unparsed scribbled marker: @@@ 99.x</div>
        </body>
      </html>
    `);
    const realOcrPngBuffer = await ocrGenPage.screenshot({ type: 'png' });
    await ocrGenPage.close();
    await ocrGenCtx.close();

    // Build genuine scanned (image-only) PDF with zero text operators
    const scannedPdfDoc = new jsPDF({ unit: 'pt', format: [612, 792] });
    scannedPdfDoc.addImage(realOcrPngBuffer.toString('base64'), 'PNG', 30, 40, 550, 383);
    const realScannedPdfBuffer = Buffer.from(scannedPdfDoc.output('arraybuffer'));

    // 1. Offline BEFORE first-use OCR download (fresh browser context -> offline)
    const preCacheCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const preCachePage = await preCacheCtx.newPage();
    preCachePage.setDefaultTimeout(15000);
    await preCachePage.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await dismissSplash(preCachePage);
    await preCachePage.getByRole('button', { name: /Start Analysis/i }).click();
    await preCachePage.getByPlaceholder(/Comprehensive trade thesis/i).fill('Pre-cache offline draft sentinel');

    await preCacheCtx.setOffline(true);
    await preCachePage.getByRole('button', { name: /Import PDF \/ Image/i }).click();
    const preImp = preCachePage.getByRole('dialog', { name: /Import Analysis from PDF or Image/i });
    await preImp.waitFor({ state: 'visible' });
    await preImp.locator('[data-testid="document-import-file-input"]').setInputFiles({
      name: 'real_ocr_sample.png',
      mimeType: 'image/png',
      buffer: realOcrPngBuffer,
    });
    await preImp.getByRole('button', { name: /Extract & Preview/i }).click();
    await preImp.getByText(/Local OCR could not load its English language model on first use/i).waitFor({ state: 'visible', timeout: 20000 });
    const preOfflineErr = await preImp.getByText(/Local OCR could not load its English language model on first use/i).innerText();
    await preImp.getByRole('button', { name: /Close import dialog/i }).click();
    await preImp.waitFor({ state: 'detached' });
    assert(
      (await preCachePage.getByPlaceholder(/Comprehensive trade thesis/i).inputValue()) === 'Pre-cache offline draft sentinel',
      `Offline image OCR before first-use caching fails clearly without corrupting draft (err matched: ${preOfflineErr.slice(0, 140).replace(/\n/g, ' ')})`
    );
    await preCachePage.close();
    await preCacheCtx.close();

    // 2. Online context: Cancel + Retry draft preservation -> Real Image OCR -> Real Scanned PDF OCR -> Offline AFTER caching
    const ocrCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const ocrPage = await ocrCtx.newPage();
    ocrPage.setDefaultTimeout(30000);
    await ocrPage.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await dismissSplash(ocrPage);
    await ocrPage.getByRole('button', { name: /Start Analysis/i }).click();
    await ocrPage.getByPlaceholder(/Comprehensive trade thesis/i).fill('Draft sentinel preserved on cancel and retry');

    await ocrPage.getByRole('button', { name: /Import PDF \/ Image/i }).click();
    const ocrImp = ocrPage.getByRole('dialog', { name: /Import Analysis from PDF or Image/i });
    await ocrImp.waitFor({ state: 'visible' });
    await ocrImp.locator('[data-testid="document-import-file-input"]').setInputFiles({
      name: 'real_ocr_sample.png',
      mimeType: 'image/png',
      buffer: realOcrPngBuffer,
    });
    await ocrImp.getByRole('button', { name: /Extract & Preview/i }).click();

    // Attempt mid-flight Cancel on first-use OCR model download
    const cancelBtn = ocrImp.getByRole('button', { name: /Cancel Extraction/i });
    await cancelBtn.waitFor({ state: 'visible', timeout: 5000 });
    await cancelBtn.click();
    await ocrImp.getByText(/Extraction was cancelled/i).waitFor({ state: 'visible', timeout: 10000 });
    assert(
      (await ocrPage.getByPlaceholder(/Comprehensive trade thesis/i).inputValue()) === 'Draft sentinel preserved on cancel and retry',
      'Cancelling in-flight OCR returns cleanly to Select step and preserves open draft'
    );

    // Retry real image OCR cleanly -> wait up to 60s for real tesseract.js eng model download & recognition
    await ocrImp.getByRole('button', { name: /Extract & Preview/i }).click();
    await ocrImp.getByRole('button', { name: /Resolve Conflicts/i }).waitFor({ state: 'visible', timeout: 60000 });
    const imgOcrPreviewText = await ocrImp.innerText();
    console.log('[INFO REAL IMAGE OCR PREVIEW]\n' + imgOcrPreviewText);
    assert(
      imgOcrPreviewText.includes('Local OCR') &&
        imgOcrPreviewText.includes('EURUSD') &&
        imgOcrPreviewText.includes('Monthly') &&
        imgOcrPreviewText.includes('1M (1 min)'),
      'Real PNG OCR extracted EURUSD, Monthly, and 1M (1 min) distinctly via local tesseract.js'
    );
    await ocrImp.getByRole('button', { name: /Resolve Conflicts/i }).click();
    await ocrImp.getByRole('button', { name: /Review & Confirm/i }).click();
    await ocrImp.getByRole('button', { name: /Apply to Open Draft/i }).click();
    await ocrImp.getByRole('button', { name: /Close & Review Draft/i }).waitFor({ state: 'visible' });
    await ocrImp.getByRole('button', { name: /Close & Review Draft/i }).click();
    await ocrImp.waitFor({ state: 'detached' });

    const monthlyOcrBias = await ocrPage.locator('#section-Monthly').innerText();
    const m1OcrBias = await ocrPage.locator('#section-1M').innerText();
    assert(
      monthlyOcrBias.includes('Bearish') && m1OcrBias.includes('Bullish'),
      'Real PNG OCR values mapped accurately into Monthly (Bearish) and 1M (Bullish) draft sections'
    );

    // 3. Real scanned (image-only, zero text operators) PDF -> triggers PDF OCR fallback
    await ocrPage.getByRole('button', { name: /Import PDF \/ Image/i }).click();
    await ocrImp.waitFor({ state: 'visible' });
    await ocrImp.locator('[data-testid="document-import-file-input"]').setInputFiles({
      name: 'real_scanned_sample.pdf',
      mimeType: 'application/pdf',
      buffer: realScannedPdfBuffer,
    });
    await ocrImp.getByRole('button', { name: /Extract & Preview/i }).click();
    await ocrImp.getByRole('button', { name: /Resolve Conflicts/i }).waitFor({ state: 'visible', timeout: 60000 });
    const scannedPdfPreviewText = await ocrImp.innerText();
    console.log('[INFO REAL SCANNED PDF OCR PREVIEW]\n' + scannedPdfPreviewText);
    assert(
      scannedPdfPreviewText.includes('Local OCR') &&
        scannedPdfPreviewText.includes('falling back to local OCR across pages') &&
        scannedPdfPreviewText.includes('EURUSD'),
      'Real scanned image-only PDF fell back from PDF text layer (<40 chars) to canvas + local tesseract.js OCR'
    );
    await ocrImp.getByRole('button', { name: /Close import dialog/i }).click();
    await ocrImp.waitFor({ state: 'detached' });

    // 4. Offline AFTER asset caching in the same context (report actual observed behavior honestly)
    await ocrCtx.setOffline(true);
    await ocrPage.getByRole('button', { name: /Import PDF \/ Image/i }).click();
    await ocrImp.waitFor({ state: 'visible' });
    await ocrImp.locator('[data-testid="document-import-file-input"]').setInputFiles({
      name: 'real_ocr_offline_cached.png',
      mimeType: 'image/png',
      buffer: realOcrPngBuffer,
    });
    await ocrImp.getByRole('button', { name: /Extract & Preview/i }).click();
    const postCacheResult = await Promise.race([
      ocrImp.getByRole('button', { name: /Resolve Conflicts/i }).waitFor({ state: 'visible', timeout: 25000 }).then(() => 'succeeded_offline_from_cache'),
      ocrImp.getByText(/Local OCR could not load|initialization failed/i).first().waitFor({ state: 'visible', timeout: 25000 }).then(() => 'failed_offline_uncached_worker'),
    ]).catch(() => 'timed_out_offline');
    const postCacheModalText = await ocrImp.innerText();
    console.log(`[INFO OFFLINE AFTER FIRST-USE OCR RESULT]: ${postCacheResult}`);
    if (postCacheResult !== 'succeeded_offline_from_cache') {
      console.log('[INFO OFFLINE AFTER CACHE DETAIL]: ' + postCacheModalText.slice(0, 300).replace(/\n/g, ' '));
    }
    assert(
      postCacheResult === 'succeeded_offline_from_cache' || postCacheResult === 'failed_offline_uncached_worker',
      `Offline post-cache OCR test resolved cleanly without hanging (outcome: ${postCacheResult})`
    );
    await ocrImp.getByRole('button', { name: /Close import dialog/i }).click().catch(() => {});
    await ocrPage.close();
    await ocrCtx.close();

    // =========================================================================
    // SUITE H: Compact Workflow Polish & Audit Verification (360px single-row,
    //          same-row ref levels, Overall Notes last, copy+cancel rollback,
    //          Support -> Demand -> Support preservation)
    // =========================================================================
    const auditCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const auditPage = await auditCtx.newPage();
    auditPage.setDefaultTimeout(10000);
    auditPage.on('pageerror', (err) => {
      console.error('[PAGEERROR auditPage]', err.message);
      pageErrors.push(`auditPage: ${err.message}`);
    });
    await auditPage.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await dismissSplash(auditPage);

    await auditPage.getByRole('button', { name: /Start Analysis/i }).click();
    await auditPage.locator('[data-testid="analysis-metadata-section"]').waitFor({ state: 'visible' });

    // 1. Verify section order: Metadata -> Structure Focus -> Overall Alignment, and Overall Notes is AFTER Planned Scenarios
    const sectionOrderCheck = await auditPage.evaluate(() => {
      const meta = document.querySelector('[data-testid="analysis-metadata-section"]');
      const sf = document.querySelector('[data-testid="structure-focus-section"]');
      const overallNotes = document.querySelector('[data-testid="analysis-overall-notes-section"]');
      const headings = Array.from(document.querySelectorAll('h2, h3, label, span'));
      const plannedHeading = headings.find((el) => el.textContent?.trim() === 'Planned Scenarios');
      const alignHeading = headings.find((el) => el.textContent?.trim() === 'Overall Alignment');
      if (!meta || !sf || !overallNotes || !plannedHeading || !alignHeading) {
        return {
          ok: false,
          reason: 'missing element',
          hasMeta: Boolean(meta),
          hasSf: Boolean(sf),
          hasOverallNotes: Boolean(overallNotes),
          hasPlanned: Boolean(plannedHeading),
          hasAlign: Boolean(alignHeading),
        };
      }
      const isBefore = (a, b) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
      return {
        ok: isBefore(meta, sf) && isBefore(sf, alignHeading) && isBefore(plannedHeading, overallNotes),
        metaBeforeSf: isBefore(meta, sf),
        sfBeforeAlign: isBefore(sf, alignHeading),
        plannedBeforeOverallNotes: isBefore(plannedHeading, overallNotes),
      };
    });
    assert(
      sectionOrderCheck.ok,
      `Analysis layout order verified (Metadata -> Structure Focus -> Alignment; Planned Scenarios -> Overall Notes): ${JSON.stringify(sectionOrderCheck)}`
    );

    await auditPage.locator('[data-testid="analysis-overall-notes-section"]').scrollIntoViewIfNeeded();
    await auditPage.waitForTimeout(150);
    await auditPage.screenshot({
      path: path.join(artifactShotDir, 'e2e_audit_overall_notes_last.png'),
      fullPage: false,
    });

    // 2. Expand Monthly Deep Analysis -> Support -> Demand -> Support + Copy Level + Cancel rollback
    await auditPage.evaluate(() => window.scrollTo(0, 0));
    await auditPage.locator('button[aria-label="Expand Monthly Deep Analysis"]:visible').click();
    const monthlySec = auditPage.locator('#section-Monthly');
    await monthlySec.locator('#tf-Monthly-pmh').waitFor({ state: 'visible' });

    // Verify Support -> Demand -> Support preserves unfinished draft input
    await monthlySec.getByRole('button', { name: /^Add Support$/i }).click();
    const supInput = monthlySec.locator('[data-testid="level-add-input-Monthly-supportLevels"]');
    await supInput.fill('2610.50');

    await monthlySec.getByRole('button', { name: /^Add Demand$/i }).click();
    const demInput = monthlySec.locator('[data-testid="level-add-input-Monthly-demandLevels"]');
    await demInput.fill('2605.00');
    assert(
      (await supInput.inputValue()) === '2610.50',
      'Opening Demand add editor preserves unfinished Support draft value (2610.50)'
    );

    // Select '4H' under Demand's "Also add to", Save Demand level, confirm 4H has 2605.00, then Cancel Monthly -> 4H rolled back
    const demForm = demInput.locator('xpath=ancestor::div[contains(@class, "space-y-2")][1]');
    await demForm.getByRole('button', { name: /^4H$/ }).click();
    await demForm.getByRole('button', { name: /^Save$/i }).click();
    await auditPage.waitForTimeout(200);

    await auditPage.locator('button[aria-label="Expand 4H Deep Analysis"]:visible').click();
    assert(
      (await auditPage.locator('#section-4H').innerText()).includes('2605.00'),
      'Also add to copied Demand level (2605.00) from Monthly into 4H'
    );
    await auditPage.locator('button[aria-label="Collapse 4H Deep Analysis"]:visible').first().click();

    await monthlySec.locator('button[aria-label="Cancel Monthly Deep Analysis edits"]').click();
    await monthlySec.getByRole('button', { name: /^Discard changes$/i }).click();
    await auditPage.waitForTimeout(250);
    assert(
      !(await auditPage.locator('#section-4H').innerText()).includes('2605.00'),
      'Cancelling parent Monthly Deep Analysis removes copied Demand level (2605.00) from 4H cleanly'
    );

    // 3. Re-expand Monthly & switch to 360x780 mobile: verify same-row ref inputs + single-row Save/Cancel/Collapse
    await auditPage.setViewportSize({ width: 360, height: 780 });
    await auditPage.locator('button[aria-label="Expand Monthly Deep Analysis"]:visible').click();
    await monthlySec.locator('#tf-Monthly-pmh').waitFor({ state: 'visible' });
    await auditPage.waitForTimeout(150);

    const sameRowCheck = await auditPage.evaluate(() => {
      const checkPair = (labelText, forId) => {
        const lbl = forId
          ? document.querySelector(`label[for="${forId}"]`)
          : Array.from(document.querySelectorAll('#section-Monthly label')).find(
              (el) => el.textContent?.trim() === labelText
            );
        if (!lbl) return { labelText, ok: false, reason: 'label not found' };
        const inp = forId
          ? document.getElementById(forId)
          : lbl.parentElement?.querySelector('input');
        if (!inp) return { labelText, ok: false, reason: 'input not found' };
        const lr = lbl.getBoundingClientRect();
        const ir = inp.getBoundingClientRect();
        const lMidY = lr.top + lr.height / 2;
        const iMidY = ir.top + ir.height / 2;
        return {
          labelText,
          ok: Math.abs(lMidY - iMidY) <= 8 && ir.left >= lr.right - 2 && ir.right <= window.innerWidth,
          yDiff: Math.round(Math.abs(lMidY - iMidY)),
          labelRight: Math.round(lr.right),
          inputLeft: Math.round(ir.left),
          inputRight: Math.round(ir.right),
        };
      };
      return [
        checkPair('PMH', 'tf-Monthly-pmh'),
        checkPair('PML', 'tf-Monthly-pml'),
        checkPair('Swing High', null),
        checkPair('Swing Low', null),
        checkPair('BOS At', null),
        checkPair('Internal High', null),
        checkPair('Internal Low', null),
        checkPair('iBOS At', null),
        checkPair('Fractal BOS At', null),
      ];
    });
    assert(
      sameRowCheck.every((item) => item.ok),
      `All reference-level labels and inputs sit on the same row at 360px mobile: ${JSON.stringify(sameRowCheck)}`
    );

    await monthlySec.locator('#tf-Monthly-pmh').scrollIntoViewIfNeeded();
    await auditPage.waitForTimeout(150);
    await auditPage.screenshot({
      path: path.join(artifactShotDir, 'e2e_audit_ref_levels_row.png'),
      fullPage: false,
    });

    const singleRowActionsCheck = await auditPage.evaluate(() => {
      const container = document.querySelector('[data-testid="tf-deep-actions-Monthly"]');
      if (!container) return { ok: false, reason: 'missing container' };
      const btns = Array.from(container.querySelectorAll('button')).map((b) => ({
        text: b.textContent?.trim(),
        rect: b.getBoundingClientRect(),
      }));
      const docOverflow = document.documentElement.scrollWidth > window.innerWidth + 1;
      if (btns.length !== 3) return { ok: false, reason: `expected 3 buttons, got ${btns.length}` };
      const baseTop = btns[0].rect.top;
      const allSameRow = btns.every((b) => Math.abs(b.rect.top - baseTop) <= 4 && b.rect.right <= window.innerWidth);
      return {
        ok: !docOverflow && allSameRow,
        docOverflow,
        btns: btns.map((b) => ({
          text: b.text,
          top: Math.round(b.rect.top),
          left: Math.round(b.rect.left),
          right: Math.round(b.rect.right),
        })),
      };
    });
    assert(
      singleRowActionsCheck.ok,
      `Save Deep Analysis | Cancel | Collapse fit on ONE row at 360px without horizontal overflow: ${JSON.stringify(singleRowActionsCheck)}`
    );

    await auditPage.locator('[data-testid="tf-deep-actions-Monthly"]').scrollIntoViewIfNeeded();
    await auditPage.waitForTimeout(150);
    await auditPage.screenshot({
      path: path.join(artifactShotDir, 'e2e_audit_compact_deep_360.png'),
      fullPage: false,
    });

    await auditPage.close();
    await auditCtx.close();

    assert(
      pageErrors.length === 0,
      `Zero uncaught page errors in Chromium (got ${pageErrors.length}: ${JSON.stringify(pageErrors)})`
    );
    console.log(`[INFO] Console errors count: ${consoleErrors.length}`);
    console.log('=== ALL CHROMIUM REGRESSION CHECKS PASSED ===');
  } finally {
    await browser.close();
    if (serverHandle) serverHandle.stop();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
