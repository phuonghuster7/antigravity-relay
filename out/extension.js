"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.activate = activate;
exports.deactivate = deactivate;
const vscode = __importStar(require("vscode"));
const http = __importStar(require("http"));
const url = __importStar(require("url"));
const crypto = __importStar(require("crypto"));
const os = __importStar(require("os"));
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const httpClient_1 = require("./httpClient");
const accountTreeProvider_1 = require("./accountTreeProvider");
const accountManager_1 = require("./accountManager");
const dbManager_1 = require("./dbManager");
const constants_1 = require("./constants");
const dashboardProvider_1 = require("./dashboardProvider");
const modelGroupManager_1 = require("./modelGroupManager");
const switcherProxy_1 = require("./switcherProxy");
const tokenStatsManager_1 = require("./tokenStatsManager");
const i18n_1 = require("./i18n");
/**
 * Compute visual width of a string in a monospace font.
 * CJK characters and Emoji count as 2 units; ASCII characters count as 1 unit.
 */
function getVisualWidth(str) {
    let width = 0;
    for (const char of str) {
        const code = char.charCodeAt(0);
        // CJK range: 0x4E00 - 0x9FFF, Fullwidth range: 0xFF00 - 0xFFEF
        if ((code >= 0x4E00 && code <= 0x9FFF) || (code >= 0xFF00 && code <= 0xFFEF)) {
            width += 2;
        }
        else if (char.length > 1) { // Handle surrogate pairs (e.g., Emoji)
            width += 2;
        }
        else {
            width += 1;
        }
    }
    return width;
}
function activate(context) {
    // Ensure Antigravity Relay data directory exists
    (0, constants_1.migrateDataDir)();
    const outputChannel = typeof vscode.window.createOutputChannel === 'function'
        ? vscode.window.createOutputChannel('Antigravity Relay')
        : null;
    if (outputChannel && context && Array.isArray(context.subscriptions)) {
        context.subscriptions.push(outputChannel);
    }
    const logRelay = (msg) => {
        const line = `[${new Date().toISOString()}] ${msg}`;
        console.log(msg);
        try {
            if (outputChannel) {
                outputChannel.appendLine(line);
            }
        }
        catch (_) { }
    };
    if (typeof dashboardProvider_1.DashboardProvider.setLogger === 'function') {
        dashboardProvider_1.DashboardProvider.setLogger(logRelay);
    }
    const getConfiguredDbPath = () => {
        const config = vscode.workspace.getConfiguration('antigravityRelay');
        const targetClient = config.get('targetClient', 'all');
        return (0, constants_1.getVSCDBPath)(config.get('databasePathOverride', ''), targetClient);
    };
    const getActiveDbPathsList = () => {
        const config = vscode.workspace.getConfiguration('antigravityRelay');
        const targetClient = config.get('targetClient', 'all');
        return (0, constants_1.getActiveDbPaths)(targetClient, config.get('databasePathOverride', ''));
    };
    const accountTreeProvider = new accountTreeProvider_1.AccountTreeProvider();
    // vscode.window.registerTreeDataProvider('antigravityRelayAccounts', accountTreeProvider);
    // --- Welcome Message for First Install ---
    if (!context.globalState.get('hasShownWelcome')) {
        vscode.window.showInformationMessage((0, i18n_1.t)('welcomeMessage'), (0, i18n_1.t)('openPanel')).then(selection => {
            if (selection === (0, i18n_1.t)('openPanel')) {
                vscode.commands.executeCommand('antigravityRelay.openDashboard');
            }
        });
        context.globalState.update('hasShownWelcome', true);
    }
    // --- Status Bar Section ---
    const statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 10000);
    statusBarItem.command = 'antigravityRelay.openDashboard';
    context.subscriptions.push(statusBarItem);
    // Show status bar immediately (initial loading state)
    statusBarItem.text = `$(sync~spin) ${(0, i18n_1.t)('loading')}`;
    statusBarItem.tooltip = (0, i18n_1.t)('loadingTooltip');
    statusBarItem.show();
    /**
     * IDE account sync detection
     * Called on periodic refresh to check whether the currently signed-in account
     * in Antigravity IDE matches the extension's current_account_id.
     *
     * - If identical -> no-op
     * - If different and email exists in extension -> switch current_account_id + update Token
     * - If different and email is new -> auto-import new account and set as current
     *
     * @returns true if an account switch/import occurred (caller can refresh UI)
     */
    async function syncWithIdeAccount() {
        try {
            const activePaths = getActiveDbPathsList();
            // 0. Probe and self-heal current active account credential (adoptSessionTokens equivalent)
            try {
                const liveCred = await switcherProxy_1.SwitcherProxy.getLiveIdeCredential(activePaths);
                if (liveCred) {
                    const adoption = accountManager_1.AccountManager.adoptLiveCredential(liveCred);
                    if (adoption.changed) {
                        console.log(`[Relay] Credential self-healed: ${liveCred.email}`);
                    }
                }
            }
            catch (adoptErr) {
                console.warn('[Relay] Credential self-heal check skipped:', adoptErr);
            }
            // 1. Read live auth status to detect active account across clients
            const authStatus = await dbManager_1.DBManager.readAuthStatus(activePaths);
            const index = accountManager_1.AccountManager.loadIndex();
            if (authStatus.state === 'logged_out') {
                console.log('[Relay] antigravityAuthStatus shows IDE logged out; pausing hot sync until next stable login.');
                return false;
            }
            if (authStatus.state === 'authenticated' && authStatus.email) {
                const liveIdeEmail = authStatus.email;
                let verifiedLiveEmail = null;
                if (authStatus.apiKey) {
                    try {
                        const liveUserInfo = await getUserInfo(authStatus.apiKey);
                        if (liveUserInfo && liveUserInfo.email === liveIdeEmail) {
                            verifiedLiveEmail = liveIdeEmail;
                        }
                        else {
                            console.warn(`[Relay] antigravityAuthStatus email mismatch, ignoring hot switch: status=${liveIdeEmail}, api=${liveUserInfo?.email || 'unknown'}`);
                        }
                    }
                    catch (e) {
                        console.warn(`[Relay] antigravityAuthStatus apiKey check failed, ignoring hot switch: ${liveIdeEmail}`);
                    }
                }
                if (!verifiedLiveEmail) {
                    // Live auth status may hold stale values during logout/transition;
                    // defer to full token sync below or next stable state
                }
                else {
                    if (index.current_account_id) {
                        try {
                            const currentAccount = accountManager_1.AccountManager.loadAccount(index.current_account_id);
                            if (currentAccount.email === verifiedLiveEmail) {
                                if (currentAccount.token && authStatus.apiKey && currentAccount.token.access_token !== authStatus.apiKey) {
                                    accountManager_1.AccountManager.clearQuotaCache(currentAccount.token.access_token);
                                    currentAccount.token.access_token = authStatus.apiKey;
                                    currentAccount.token.email = verifiedLiveEmail;
                                    currentAccount.last_used = Date.now();
                                    accountManager_1.AccountManager.saveAccount(currentAccount);
                                    return true;
                                }
                                currentAccount.last_used = Date.now();
                                accountManager_1.AccountManager.saveAccount(currentAccount);
                                return false;
                            }
                        }
                        catch (e) {
                            // Continue matching by email if current account failed to load
                        }
                    }
                    const liveExisting = index.accounts.find(a => a.email === verifiedLiveEmail);
                    if (liveExisting) {
                        const account = accountManager_1.AccountManager.loadAccount(liveExisting.id);
                        if (account.token && authStatus.apiKey && account.token.access_token !== authStatus.apiKey) {
                            accountManager_1.AccountManager.clearQuotaCache(account.token.access_token);
                            account.token.access_token = authStatus.apiKey;
                        }
                        account.last_used = Date.now();
                        accountManager_1.AccountManager.saveAccount(account);
                        const freshIndex = accountManager_1.AccountManager.loadIndex();
                        freshIndex.current_account_id = liveExisting.id;
                        accountManager_1.AccountManager.saveIndex(freshIndex);
                        console.log(`[Relay] Switched to existing account from antigravityAuthStatus: ${verifiedLiveEmail}`);
                        vscode.window.showInformationMessage((0, i18n_1.t)('ideSyncSwitched', verifiedLiveEmail));
                        accountTreeProvider.refresh();
                        dashboardProvider_1.DashboardProvider.refresh();
                        return true;
                    }
                }
            }
            // 2. Read full token for post-restart sync, refresh, and auto-import
            const tokenInfo = await dbManager_1.DBManager.readFullTokenInfo(activePaths);
            if (!tokenInfo) {
                // No login info in IDE (not started or signed out)
                return false;
            }
            // 3. Ensure token is fresh (refresh if expiring within 5 minutes)
            let accessToken = tokenInfo.access_token;
            let refreshToken = tokenInfo.refresh_token;
            let expiry = tokenInfo.expiry;
            if (Date.now() / 1000 > expiry - 300) {
                try {
                    const refreshed = await accountManager_1.AccountManager.refreshToken(refreshToken);
                    accessToken = refreshed.accessToken;
                    expiry = Math.floor(Date.now() / 1000) + refreshed.expiresIn;
                }
                catch (refreshErr) {
                    console.warn('[Relay] IDE token refresh failed; skipping sync check.');
                    return false;
                }
            }
            // 4. Fast path: compare refresh_token with current account to avoid redundant API calls
            if (index.current_account_id) {
                try {
                    const currentAccount = accountManager_1.AccountManager.loadAccount(index.current_account_id);
                    if (currentAccount.token && currentAccount.token.refresh_token === refreshToken) {
                        // Same refresh_token -> same account; mark active
                        currentAccount.last_used = Date.now();
                        accountManager_1.AccountManager.saveAccount(currentAccount);
                        // Account unchanged; return false to avoid redundant UI redraw
                        return false;
                    }
                }
                catch (e) {
                    // Continue with full check if current account failed to load
                }
            }
            // 5. Different refresh_token -> fetch user info to match email
            let userInfo;
            try {
                userInfo = await getUserInfo(accessToken);
            }
            catch (infoErr) {
                console.warn('[Relay] Sync check: failed to fetch user info; skipping.');
                return false;
            }
            if (!userInfo || !userInfo.email) {
                return false;
            }
            const ideEmail = userInfo.email;
            // 6. Check if current account already matches this email
            if (index.current_account_id) {
                try {
                    const currentAccount = accountManager_1.AccountManager.loadAccount(index.current_account_id);
                    if (currentAccount.email === ideEmail) {
                        // Email matches; update token (IDE may have refreshed it)
                        currentAccount.token = {
                            access_token: accessToken,
                            refresh_token: refreshToken,
                            expiry_timestamp: expiry,
                            email: ideEmail
                        };
                        currentAccount.last_used = Date.now();
                        accountManager_1.AccountManager.saveAccount(currentAccount);
                        return true;
                    }
                }
                catch (e) {
                    // continue
                }
            }
            // 7. IDE email differs from current extension account -> switch
            console.log(`[Relay] Detected IDE account change: IDE=${ideEmail}`);
            const existing = index.accounts.find(a => a.email === ideEmail);
            if (existing) {
                // 7a. Account exists -> switch to it and update token
                const account = accountManager_1.AccountManager.loadAccount(existing.id);
                // Clear quota cache for old token
                if (account.token) {
                    accountManager_1.AccountManager.clearQuotaCache(account.token.access_token);
                }
                account.token = {
                    access_token: accessToken,
                    refresh_token: refreshToken,
                    expiry_timestamp: expiry,
                    email: ideEmail
                };
                accountManager_1.AccountManager.saveAccount(account);
                // Update current_account_id on fresh index to avoid overwriting
                const freshIndex = accountManager_1.AccountManager.loadIndex();
                freshIndex.current_account_id = existing.id;
                accountManager_1.AccountManager.saveIndex(freshIndex);
                console.log(`[Relay] Synced to existing account: ${ideEmail}`);
                vscode.window.showInformationMessage((0, i18n_1.t)('ideSyncSwitched', ideEmail));
                // Refresh UI
                accountTreeProvider.refresh();
                dashboardProvider_1.DashboardProvider.refresh();
                return true;
            }
            else {
                // 7b. New account -> auto-import and set as current
                const accountId = crypto.randomUUID
                    ? crypto.randomUUID()
                    : Math.random().toString(36).substring(2) + Date.now().toString(36);
                const newAccount = {
                    id: accountId,
                    email: ideEmail,
                    name: userInfo.name || '',
                    created_at: Date.now(),
                    last_used: Date.now(),
                    disabled: false,
                    token: {
                        access_token: accessToken,
                        refresh_token: refreshToken,
                        expiry_timestamp: expiry,
                        email: ideEmail
                    }
                };
                accountManager_1.AccountManager.saveAccount(newAccount);
                // Reload latest index after saveAccount updated it; set current_account_id only
                const freshIndex = accountManager_1.AccountManager.loadIndex();
                freshIndex.current_account_id = accountId;
                accountManager_1.AccountManager.saveIndex(freshIndex);
                console.log(`[Relay] Auto-imported and switched to new account: ${ideEmail}`);
                vscode.window.showInformationMessage((0, i18n_1.t)('ideSyncImported', ideEmail), (0, i18n_1.t)('openPanel')).then(selection => {
                    if (selection === (0, i18n_1.t)('openPanel')) {
                        vscode.commands.executeCommand('antigravityRelay.openDashboard');
                    }
                });
                // Refresh UI
                accountTreeProvider.refresh();
                dashboardProvider_1.DashboardProvider.refresh();
                return true;
            }
        }
        catch (e) {
            console.error('[Relay] IDE account sync check error:', e);
            return false;
        }
    }
    const ensureValidAccountToken = async (account, progress = null) => {
        if (!account || !account.token) {
            throw new Error("The account has no Token");
        }
        const token = account.token;
        if (Date.now() / 1000 > (token.expiry_timestamp || 0) - 300) {
            if (progress && typeof progress.report === 'function') {
                progress.report({ message: (0, i18n_1.t)('refreshingToken') });
            }
            const refreshed = await accountManager_1.AccountManager.refreshToken(token.refresh_token);
            token.access_token = refreshed.accessToken;
            token.expiry_timestamp = Math.floor(Date.now() / 1000) + refreshed.expiresIn;
            if (refreshed.idToken) {
                token.id_token = refreshed.idToken;
            }
            account.token = token;
            accountManager_1.AccountManager.saveAccount(account);
        }
        return token;
    };
    const resolveGroupQuotas = (quota, groupsConfig) => {
        const resolvedGroups = [];
        if (!quota || quota.is_forbidden) {
            return resolvedGroups;
        }
        const enabledGroups = ((groupsConfig && groupsConfig.groups) || [])
            .filter((g) => g.enabled !== false)
            .sort((a, b) => (a.order || 0) - (b.order || 0));
        const findMatchingModelsForGroup = (g) => {
            if (!quota.models || quota.models.length === 0)
                return [];
            const gid = (g.id || '').toLowerCase();
            const oname = (g.officialName || '').toLowerCase();
            const isClaude = gid.includes('claude') || gid.includes('3p') || oname.includes('claude') || oname.includes('gpt');
            const isGeminiBase = (gid === 'gemini_models' || gid === 'gemini' || oname === 'gemini models' || oname === 'gemini');
            const spToken = gid.replace(/gemini_?/g, '').replace(/_models?/g, '').replace(/[^a-z0-9]+/g, '');
            return quota.models.filter((m) => {
                const mname = (m.name || '').toLowerCase();
                if (isClaude)
                    return mname.includes('claude') || mname.includes('gpt');
                if (spToken && !isGeminiBase)
                    return mname.includes(spToken);
                if (isGeminiBase)
                    return mname.includes('gemini');
                return false;
            });
        };
        for (const g of enabledGroups) {
            let matched = false;
            let has5h = false;
            let pct5h;
            let reset5hRaw;
            let reset5hText;
            let hasWeekly = false;
            let pctWeekly;
            let resetWeeklyRaw;
            let resetWeeklyText;
            // 1. Prefer official quota_groups
            if (quota.quota_groups && quota.quota_groups.length > 0) {
                const qg = quota.quota_groups.find((item) => {
                    const dname = (item.displayName || '').toLowerCase();
                    const oname = (g.officialName || '').toLowerCase();
                    const gid = (g.id || '').toLowerCase();
                    if (dname === oname)
                        return true;
                    if (gid.includes('claude') || gid.includes('3p'))
                        return dname.includes('claude') || dname.includes('gpt') || dname.includes('3p');
                    if (gid === 'gemini_models' || gid === 'gemini')
                        return dname === 'gemini models' || dname === 'gemini';
                    // Dynamically extract specialized model codenames (e.g., argon, carbon)
                    const spToken = gid.replace(/gemini_?/g, '').replace(/_models?/g, '').replace(/[^a-z0-9]+/g, '');
                    if (spToken && dname.includes(spToken))
                        return true;
                    return false;
                });
                if (qg && qg.buckets) {
                    matched = true;
                    const b5h = qg.buckets.find((b) => accountManager_1.AccountManager.isValid5hBucket(b));
                    if (b5h) {
                        has5h = true;
                        pct5h = b5h.percentage;
                        reset5hRaw = b5h.resetTimeRaw;
                        reset5hText = b5h.resetTime;
                    }
                    const bW = qg.buckets.find((b) => accountManager_1.AccountManager.isWeeklyBucket(b));
                    if (bW) {
                        hasWeekly = true;
                        pctWeekly = bW.percentage;
                        resetWeeklyRaw = bW.resetTimeRaw;
                        resetWeeklyText = bW.resetTime;
                        if (!accountManager_1.AccountManager.hasValidResetTime(resetWeeklyRaw, resetWeeklyText)) {
                            const fallbackModel = findMatchingModelsForGroup(g).find((m) => accountManager_1.AccountManager.hasValidResetTime(m.weekly_reset_time_raw || (!m.has_5h ? m.reset_time_raw : ''), m.weekly_reset_time || (!m.has_5h ? m.reset_time : '')));
                            if (fallbackModel) {
                                resetWeeklyRaw = fallbackModel.weekly_reset_time_raw || (!fallbackModel.has_5h ? fallbackModel.reset_time_raw : '');
                                resetWeeklyText = fallbackModel.weekly_reset_time || (!fallbackModel.has_5h ? fallbackModel.reset_time : '');
                            }
                        }
                    }
                }
            }
            // 2. Fallback: derive from models list
            if (!matched && quota.models && quota.models.length > 0) {
                const matchingModels = findMatchingModelsForGroup(g);
                if (matchingModels.length > 0) {
                    matched = true;
                    const m5h = matchingModels.filter((m) => m.has_5h);
                    if (m5h.length > 0) {
                        has5h = true;
                        const lowest = m5h.reduce((min, cur) => cur.percentage < min.percentage ? cur : min, m5h[0]);
                        pct5h = lowest.percentage;
                        reset5hRaw = lowest.reset_time_raw;
                        reset5hText = lowest.reset_time;
                    }
                    const lowestW = matchingModels.reduce((min, cur) => {
                        const curW = cur.weekly_percentage !== undefined ? cur.weekly_percentage : cur.percentage;
                        const minW = min.weekly_percentage !== undefined ? min.weekly_percentage : min.percentage;
                        return curW < minW ? cur : min;
                    }, matchingModels[0]);
                    hasWeekly = true;
                    pctWeekly = lowestW.weekly_percentage !== undefined ? lowestW.weekly_percentage : lowestW.percentage;
                    resetWeeklyRaw = lowestW.weekly_reset_time_raw || (!lowestW.has_5h ? lowestW.reset_time_raw : '');
                    resetWeeklyText = lowestW.weekly_reset_time || (!lowestW.has_5h ? lowestW.reset_time : '');
                }
            }
            if (matched) {
                const effectivePct = (has5h && pct5h !== undefined)
                    ? Math.min(pct5h, pctWeekly !== undefined ? pctWeekly : 100)
                    : (pctWeekly !== undefined ? pctWeekly : 0);
                resolvedGroups.push({
                    group: g,
                    has5h,
                    pct5h,
                    reset5hRaw,
                    reset5hText,
                    hasWeekly,
                    pctWeekly,
                    resetWeeklyRaw,
                    resetWeeklyText,
                    effectivePct
                });
            }
        }
        return resolvedGroups;
    };
    // --- Patch 2: Quota-exhausted seamless auto-rotation (supports 0% trigger + non-interruptive task deferral) ---
    const AUTO_ROTATE_COOLDOWN_MS = 4 * 60 * 1000;
    const CANDIDATE_LOW_COOLDOWN_MS = 5 * 60 * 1000;
    const CANDIDATE_ERR_COOLDOWN_MS = 15 * 60 * 1000;
    const NO_CANDIDATE_NOTIFY_COOLDOWN_MS = 5 * 60 * 1000;
    const MAX_AUTO_ROTATES_WINDOW_MS = 60 * 60 * 1000;
    const CAP_NOTIFY_COOLDOWN_MS = 5 * 60 * 1000;
    const MAX_LIVE_PROBES_PER_ROTATE = 3;
    let autoRotateInProgress = false;
    let flushPendingInFlight = false;
    let lastAutoRotateAt = 0;
    let lastAutoRotateInfo = { at: 0, fromEmail: null, toEmail: null };
    let lastNoCandidateNotifyAt = 0;
    let lastHourlyCapNotifyAt = 0;
    let lastAccountQuotaCheckAt = 0;
    let autoRotateTimestamps = [];
    const candidateCooldownMap = new Map();
    let pendingAutoRotate = null;
    let trajectoryChangeDisposable = null;
    let pendingWaitTimer = null;
    let autoRotatePollTimer = null;
    let autoRotatePollGen = 0;
    const setPendingAutoRotate = (next) => {
        const hadPending = Boolean(pendingAutoRotate);
        pendingAutoRotate = next;
        if (next || hadPending) {
            dashboardProvider_1.DashboardProvider.refresh();
        }
    };
    const pruneAutoRotateTimestamps = (now = Date.now()) => {
        autoRotateTimestamps = autoRotateTimestamps.filter(ts => now - ts < MAX_AUTO_ROTATES_WINDOW_MS);
        return autoRotateTimestamps;
    };
    const checkHourlyRotationCap = (cfg) => {
        const now = Date.now();
        const recent = pruneAutoRotateTimestamps(now);
        if (cfg.maxPerHour > 0 && recent.length >= cfg.maxPerHour) {
            console.warn(`[Relay][AutoRotate] Hourly rotation cap reached (${recent.length}/${cfg.maxPerHour}); skipping auto-rotation.`);
            if (now - lastHourlyCapNotifyAt >= CAP_NOTIFY_COOLDOWN_MS) {
                lastHourlyCapNotifyAt = now;
                vscode.window.showWarningMessage((0, i18n_1.t)('autoRotateCapReached', recent.length, cfg.maxPerHour));
            }
            return true;
        }
        return false;
    };
    const getAutoRotateConfig = () => {
        const cfg = vscode.workspace.getConfiguration('antigravityRelay');
        const rawThreshold = Number(cfg.get('autoRotateThreshold', 5));
        const rawPoll = Number(cfg.get('autoRotatePollSeconds', 45));
        const rawMaxPerHour = Number(cfg.get('maxAutoRotatesPerHour', 6));
        return {
            enabled: Boolean(cfg.get('autoRotateQuota', true)),
            threshold: Number.isFinite(rawThreshold) ? Math.max(0, Math.min(50, rawThreshold)) : 5,
            groupPref: cfg.get('autoRotateGroup', 'auto'),
            pollSeconds: Number.isFinite(rawPoll) ? Math.max(15, Math.min(300, rawPoll)) : 45,
            maxPerHour: Number.isFinite(rawMaxPerHour) ? Math.max(0, Math.min(30, Math.floor(rawMaxPerHour))) : 6,
            restartBackend: cfg.get('hotRestartLanguageServer', true)
        };
    };
    const evaluateCachedRelaySummary = (summary, groupPref, triggerEval) => {
        if (!summary) {
            return null;
        }
        if (summary.is_forbidden) {
            return {
                pct: 0,
                blockingResetAtMs: Number(summary.blocking_reset_at) || 0,
                isForbidden: true
            };
        }
        let bucketKey = 'all';
        if (groupPref === 'claude') {
            bucketKey = 'claude';
        }
        else if (groupPref === 'gemini') {
            bucketKey = 'gemini';
        }
        else if (groupPref === 'auto' && triggerEval && triggerEval.groupId) {
            const gid = String(triggerEval.groupId).toLowerCase();
            if (gid.includes('claude') || gid.includes('3p')) {
                bucketKey = 'claude';
            }
            else if (gid.includes('gemini')) {
                bucketKey = 'gemini';
            }
        }
        const groups = summary.groups || {};
        const groupSummary = groups[bucketKey] || groups.all;
        const pct = groupSummary && typeof groupSummary.min_effective_pct === 'number'
            ? groupSummary.min_effective_pct
            : (groupSummary && typeof groupSummary.effectivePct === 'number'
                ? groupSummary.effectivePct
                : (typeof summary.min_effective_pct === 'number' ? summary.min_effective_pct : null));
        const blockingResetAtMs = (groupSummary && typeof groupSummary.blockingResetAtMs === 'number' && groupSummary.blockingResetAtMs > 0)
            ? groupSummary.blockingResetAtMs
            : (Number(summary.blocking_reset_at) || 0);
        return {
            pct,
            blockingResetAtMs,
            isForbidden: false
        };
    };
    const matchesGroupPref = (rg, groupPref) => {
        const gid = ((rg && rg.group && rg.group.id) || '').toLowerCase();
        const oname = ((rg && rg.group && rg.group.officialName) || '').toLowerCase();
        if (groupPref === 'claude') {
            return gid.includes('claude') || gid.includes('3p') || oname.includes('claude') || oname.includes('gpt');
        }
        if (groupPref === 'gemini') {
            return gid.includes('gemini') || oname.includes('gemini');
        }
        return true;
    };
    const evaluateQuotaForAutoRotate = (quota, groupsConfig, groupPref) => {
        if (!quota) {
            return null;
        }
        if (quota.is_forbidden) {
            return { pct: 0, groupId: null, label: 'Forbidden (0%)' };
        }
        if (quota.is_error) {
            const msg = String(quota.error_message || '');
            if (/429|rate\s*limit|exhaust|quota/i.test(msg)) {
                return { pct: 0, groupId: null, label: 'Rate Limit (0%)' };
            }
            return null;
        }
        const resolved = resolveGroupQuotas(quota, groupsConfig);
        if (resolved.length === 0) {
            return null;
        }
        const filtered = resolved.filter(rg => matchesGroupPref(rg, groupPref));
        const pool = filtered.length > 0 ? filtered : resolved;
        const lowest = pool.reduce((min, cur) => cur.effectivePct < min.effectivePct ? cur : min, pool[0]);
        const gName = lowest.group.name || lowest.group.officialName || lowest.group.id || 'Quota';
        return {
            pct: lowest.effectivePct,
            groupId: lowest.group.id || null,
            label: `${gName} ${Math.round(lowest.effectivePct)}%`
        };
    };
    const stopWaitingForTask = () => {
        if (pendingWaitTimer) {
            clearInterval(pendingWaitTimer);
            pendingWaitTimer = null;
        }
        if (trajectoryChangeDisposable && typeof trajectoryChangeDisposable.dispose === 'function') {
            try {
                trajectoryChangeDisposable.dispose();
            }
            catch { }
            trajectoryChangeDisposable = null;
        }
    };
    const appendWaitingStatusIndicator = () => {
        if (pendingAutoRotate && statusBarItem.text && !statusBarItem.text.includes('⏳')) {
            statusBarItem.text = `${statusBarItem.text} ⏳`;
        }
    };
    const flushPendingAutoRotate = async () => {
        if (flushPendingInFlight || !pendingAutoRotate || autoRotateInProgress) {
            if (!pendingAutoRotate) {
                stopWaitingForTask();
            }
            return;
        }
        flushPendingInFlight = true;
        try {
            const cfg = getAutoRotateConfig();
            if (!cfg.enabled) {
                setPendingAutoRotate(null);
                stopWaitingForTask();
                return;
            }
            const taskState = await switcherProxy_1.SwitcherProxy.hasRunningCascadeTask(vscode);
            if (taskState.busy) {
                return;
            }
            const idx = accountManager_1.AccountManager.loadIndex();
            if (!idx.current_account_id || idx.current_account_id !== pendingAutoRotate.fromAccountId) {
                setPendingAutoRotate(null);
                stopWaitingForTask();
                return;
            }
            if (Date.now() - lastAutoRotateAt < AUTO_ROTATE_COOLDOWN_MS) {
                return;
            }
            const snapshot = pendingAutoRotate;
            setPendingAutoRotate(null);
            stopWaitingForTask();
            console.log(`[Relay][AutoRotate] Running task finished; flushing deferred switch from ${snapshot.fromAccountId}`);
            await performAutoRotate(snapshot.fromAccountId, {
                pct: snapshot.triggeredPct,
                groupId: snapshot.groupId,
                label: snapshot.reasonLabel
            });
        }
        finally {
            flushPendingInFlight = false;
        }
    };
    const ensureWaitingForTaskWatcher = () => {
        if (!trajectoryChangeDisposable) {
            switcherProxy_1.SwitcherProxy.onTrajectoryStateChange(vscode, () => {
                flushPendingAutoRotate().catch(err => console.warn('[Relay][AutoRotate] flush on trajectory change error:', err));
            }).then(disp => {
                if (pendingAutoRotate) {
                    trajectoryChangeDisposable = disp;
                }
                else if (disp && typeof disp.dispose === 'function') {
                    disp.dispose();
                }
            }).catch(() => { });
        }
        if (!pendingWaitTimer) {
            pendingWaitTimer = setInterval(() => {
                flushPendingAutoRotate().catch(err => console.warn('[Relay][AutoRotate] flush poll error:', err));
            }, 3000);
        }
    };
    const performAutoRotate = async (fromAccountId, triggerEval) => {
        if (autoRotateInProgress) {
            return false;
        }
        autoRotateInProgress = true;
        try {
            const cfg = getAutoRotateConfig();
            if (!cfg.enabled) {
                return false;
            }
            if (checkHourlyRotationCap(cfg)) {
                return false;
            }
            const index = accountManager_1.AccountManager.loadIndex();
            let fromAccount;
            try {
                fromAccount = accountManager_1.AccountManager.loadAccount(fromAccountId);
            }
            catch {
                fromAccount = { id: fromAccountId, email: fromAccountId };
            }
            const groupsConfig = modelGroupManager_1.ModelGroupManager.loadGroups();
            const now = Date.now();
            const tier1 = [];
            const tier2 = [];
            for (const meta of (index.accounts || [])) {
                if (!meta || !meta.id || meta.id === fromAccountId) {
                    continue;
                }
                let candAcc;
                try {
                    candAcc = accountManager_1.AccountManager.loadAccount(meta.id);
                }
                catch {
                    continue;
                }
                if (!candAcc || candAcc.disabled || !candAcc.token) {
                    continue;
                }
                const summary = typeof accountManager_1.AccountManager.getAccountRelaySummary === 'function'
                    ? accountManager_1.AccountManager.getAccountRelaySummary(candAcc)
                    : null;
                const cachedEval = evaluateCachedRelaySummary(summary, cfg.groupPref, triggerEval);
                const blockingResetAtMs = cachedEval ? cachedEval.blockingResetAtMs : 0;
                const fetchedAt = (candAcc.cached_quota && typeof candAcc.cached_quota.fetched_at === 'number')
                    ? candAcc.cached_quota.fetched_at
                    : 0;
                const lastUsed = typeof candAcc.last_used === 'number' ? candAcc.last_used : 0;
                if (summary && cachedEval && (cachedEval.isForbidden || (typeof cachedEval.pct === 'number' && cachedEval.pct <= cfg.threshold)) && blockingResetAtMs > now) {
                    candidateCooldownMap.set(candAcc.id, Math.min(blockingResetAtMs + 5000, now + 30 * 60 * 1000));
                    continue;
                }
                let dueForResetRefresh = false;
                if (blockingResetAtMs > 0 && blockingResetAtMs <= now) {
                    candidateCooldownMap.delete(candAcc.id);
                    dueForResetRefresh = true;
                }
                const cdUntil = candidateCooldownMap.get(candAcc.id) || 0;
                if (cdUntil > now) {
                    continue;
                }
                if (!dueForResetRefresh && summary && cachedEval && !cachedEval.isForbidden && typeof cachedEval.pct === 'number' && cachedEval.pct > cfg.threshold) {
                    tier1.push({
                        account: candAcc,
                        cachedPct: cachedEval.pct,
                        blockingResetAtMs,
                        fetchedAt,
                        lastUsed
                    });
                }
                else {
                    tier2.push({
                        account: candAcc,
                        cachedPct: cachedEval && typeof cachedEval.pct === 'number' ? cachedEval.pct : -1,
                        blockingResetAtMs,
                        fetchedAt,
                        lastUsed
                    });
                }
            }
            tier1.sort((a, b) => {
                const bucketA = a.cachedPct > 50 ? 1 : 0;
                const bucketB = b.cachedPct > 50 ? 1 : 0;
                if (bucketA !== bucketB) {
                    return bucketB - bucketA;
                }
                const unusedA = a.lastUsed === 0 ? 1 : 0;
                const unusedB = b.lastUsed === 0 ? 1 : 0;
                if (unusedA !== unusedB) {
                    return unusedB - unusedA;
                }
                const expA = a.blockingResetAtMs > now ? a.blockingResetAtMs : Number.MAX_SAFE_INTEGER;
                const expB = b.blockingResetAtMs > now ? b.blockingResetAtMs : Number.MAX_SAFE_INTEGER;
                if (expA !== expB) {
                    return expA - expB;
                }
                if (Math.abs(b.cachedPct - a.cachedPct) > 0.01) {
                    return b.cachedPct - a.cachedPct;
                }
                return b.fetchedAt - a.fetchedAt;
            });
            tier2.sort((a, b) => {
                const unusedA = a.lastUsed === 0 ? 1 : 0;
                const unusedB = b.lastUsed === 0 ? 1 : 0;
                if (unusedA !== unusedB) {
                    return unusedB - unusedA;
                }
                const resetA = a.blockingResetAtMs > 0 ? a.blockingResetAtMs : Number.MAX_SAFE_INTEGER;
                const resetB = b.blockingResetAtMs > 0 ? b.blockingResetAtMs : Number.MAX_SAFE_INTEGER;
                if (resetA !== resetB) {
                    return resetA - resetB;
                }
                return a.lastUsed - b.lastUsed;
            });
            const orderedCandidates = [...tier1, ...tier2];
            let best = null;
            let probeCount = 0;
            for (const cand of orderedCandidates) {
                if (probeCount >= MAX_LIVE_PROBES_PER_ROTATE) {
                    break;
                }
                probeCount++;
                const candAcc = cand.account;
                let candToken;
                try {
                    candToken = await ensureValidAccountToken(candAcc);
                }
                catch (tokErr) {
                    console.warn(`[Relay][AutoRotate] Candidate ${candAcc.email} token refresh failed:`, tokErr);
                    candidateCooldownMap.set(candAcc.id, Date.now() + CANDIDATE_ERR_COOLDOWN_MS);
                    continue;
                }
                let candQuota;
                try {
                    candQuota = await accountManager_1.AccountManager.fetchQuotaCached(candToken.access_token);
                }
                catch (qErr) {
                    if (qErr && qErr.response && qErr.response.status === 401) {
                        try {
                            const oldTok = candToken.access_token;
                            const refreshed = await accountManager_1.AccountManager.refreshToken(candToken.refresh_token);
                            candToken.access_token = refreshed.accessToken;
                            candToken.expiry_timestamp = Math.floor(Date.now() / 1000) + refreshed.expiresIn;
                            if (refreshed.idToken) {
                                candToken.id_token = refreshed.idToken;
                            }
                            candAcc.token = candToken;
                            accountManager_1.AccountManager.saveAccount(candAcc);
                            accountManager_1.AccountManager.clearQuotaCache(oldTok);
                            candQuota = await accountManager_1.AccountManager.fetchQuotaCached(candToken.access_token);
                        }
                        catch {
                            candidateCooldownMap.set(candAcc.id, Date.now() + CANDIDATE_ERR_COOLDOWN_MS);
                            continue;
                        }
                    }
                    else {
                        candidateCooldownMap.set(candAcc.id, Date.now() + CANDIDATE_ERR_COOLDOWN_MS);
                        continue;
                    }
                }
                if (candQuota && !candQuota.is_error) {
                    candQuota = accountManager_1.AccountManager.normalizeQuotaData(candQuota);
                }
                if (!candQuota || candQuota.is_forbidden || candQuota.is_error) {
                    if (candQuota && candQuota.is_forbidden) {
                        accountManager_1.AccountManager.saveAccountQuota(candAcc.id, candQuota);
                    }
                    candidateCooldownMap.set(candAcc.id, Date.now() + CANDIDATE_ERR_COOLDOWN_MS);
                    continue;
                }
                accountManager_1.AccountManager.saveAccountQuota(candAcc.id, candQuota);
                let candPct = null;
                if (cfg.groupPref === 'auto' && triggerEval && triggerEval.groupId) {
                    const resolved = resolveGroupQuotas(candQuota, groupsConfig);
                    const sameGroup = resolved.find(rg => rg.group && rg.group.id === triggerEval.groupId);
                    if (sameGroup) {
                        candPct = sameGroup.effectivePct;
                    }
                }
                if (candPct === null) {
                    const candEval = evaluateQuotaForAutoRotate(candQuota, groupsConfig, cfg.groupPref);
                    if (candEval) {
                        candPct = candEval.pct;
                    }
                }
                if (candPct === null || candPct <= cfg.threshold) {
                    const updatedSummary = typeof accountManager_1.AccountManager.getAccountRelaySummary === 'function'
                        ? accountManager_1.AccountManager.getAccountRelaySummary(candAcc)
                        : null;
                    const updatedEval = evaluateCachedRelaySummary(updatedSummary, cfg.groupPref, triggerEval);
                    const resetAt = updatedEval ? updatedEval.blockingResetAtMs : 0;
                    const cdTarget = resetAt > Date.now()
                        ? Math.min(resetAt + 5000, Date.now() + 30 * 60 * 1000)
                        : Date.now() + CANDIDATE_LOW_COOLDOWN_MS;
                    candidateCooldownMap.set(candAcc.id, cdTarget);
                    continue;
                }
                best = {
                    account: candAcc,
                    token: candToken,
                    pct: candPct,
                    lastUsed: candAcc.last_used || 0
                };
                break;
            }
            if (!best) {
                console.warn(`[Relay][AutoRotate] No backup account with quota > ${cfg.threshold}% found.`);
                if (Date.now() - lastNoCandidateNotifyAt >= NO_CANDIDATE_NOTIFY_COOLDOWN_MS) {
                    lastNoCandidateNotifyAt = Date.now();
                    vscode.window.showWarningMessage((0, i18n_1.t)('autoRotateNoCandidate', triggerEval.label, cfg.threshold));
                }
                return false;
            }
            // Final pre-switch check: avoid interrupting a task started while querying candidates
            const taskStateBeforeSwitch = await switcherProxy_1.SwitcherProxy.hasRunningCascadeTask(vscode);
            if (taskStateBeforeSwitch.busy) {
                setPendingAutoRotate({
                    fromAccountId,
                    reasonLabel: triggerEval.label,
                    triggeredPct: triggerEval.pct,
                    groupId: triggerEval.groupId,
                    waitingNotified: true
                });
                appendWaitingStatusIndicator();
                vscode.window.showInformationMessage((0, i18n_1.t)('autoRotateWaitingTask', triggerEval.label));
                ensureWaitingForTaskWatcher();
                return false;
            }
            candidateCooldownMap.set(fromAccountId, Date.now() + CANDIDATE_LOW_COOLDOWN_MS);
            candidateCooldownMap.delete(best.account.id);
            best.account.last_used = Date.now();
            accountManager_1.AccountManager.saveAccount(best.account);
            const latestIndex = accountManager_1.AccountManager.loadIndex();
            latestIndex.current_account_id = best.account.id;
            accountManager_1.AccountManager.saveIndex(latestIndex);
            const targetDbPaths = getActiveDbPathsList();
            const hotRes = await switcherProxy_1.SwitcherProxy.executeHotSwitch({
                vscodeApi: vscode,
                accessToken: best.token.access_token,
                refreshToken: best.token.refresh_token,
                expiry: best.token.expiry_timestamp,
                email: best.account.email,
                name: best.account.name,
                dbPaths: targetDbPaths,
                idToken: best.token.id_token,
                systemCredential: best.account.system_credential,
                restartBackend: cfg.restartBackend
            });
            const rotatedAt = Date.now();
            lastAutoRotateAt = rotatedAt;
            autoRotateTimestamps.push(rotatedAt);
            pruneAutoRotateTimestamps(rotatedAt);
            lastAutoRotateInfo = {
                at: rotatedAt,
                fromEmail: fromAccount.email || fromAccountId,
                toEmail: best.account.email || best.account.id
            };
            const postIndex = accountManager_1.AccountManager.loadIndex();
            if (Array.isArray(postIndex.accounts)) {
                const fromIdx = postIndex.accounts.findIndex(a => a && a.id === fromAccountId);
                if (fromIdx >= 0) {
                    const [exhaustedEntry] = postIndex.accounts.splice(fromIdx, 1);
                    postIndex.accounts.push(exhaustedEntry);
                    accountManager_1.AccountManager.saveIndex(postIndex);
                }
            }
            pendingAutoRotate = null;
            stopWaitingForTask();
            console.log(`[Relay][AutoRotate] Switched ${fromAccount.email} -> ${best.account.email} (${Math.round(best.pct)}% left | prev: ${triggerEval.label}, ipcUpdated=${hotRes.ipcUpdated}, backendRestarted=${hotRes.backendRestarted}, rateLimited=${hotRes.backendRestartSkippedByRateLimit})`);
            accountTreeProvider.refresh();
            dashboardProvider_1.DashboardProvider.refresh();
            await updateStatusBar({ skipAutoRotate: true });
            const msg = (0, i18n_1.t)('autoRotateSwitched', fromAccount.email, best.account.email, Math.round(best.pct), triggerEval.label);
            if (hotRes.ipcUpdated && hotRes.backendRestartSkippedByRateLimit) {
                vscode.window.showWarningMessage(`${msg} (${(0, i18n_1.t)('switchSuccessHotRateLimited', best.account.email)})`);
            }
            else if (hotRes.ipcUpdated) {
                vscode.window.showInformationMessage(msg);
            }
            else {
                vscode.window.showWarningMessage(`${msg} (${(0, i18n_1.t)('switchSuccessHotFallback', best.account.email)})`);
            }
            return true;
        }
        catch (err) {
            console.error('[Relay][AutoRotate] Switch error:', err);
            return false;
        }
        finally {
            autoRotateInProgress = false;
        }
    };
    const maybeTriggerAutoRotate = async (account, quota, groupsConfig) => {
        const cfg = getAutoRotateConfig();
        if (!cfg.enabled) {
            if (pendingAutoRotate) {
                setPendingAutoRotate(null);
                stopWaitingForTask();
            }
            return;
        }
        const evalRes = evaluateQuotaForAutoRotate(quota, groupsConfig, cfg.groupPref);
        if (!evalRes) {
            return;
        }
        if (evalRes.pct > cfg.threshold) {
            if (pendingAutoRotate && pendingAutoRotate.fromAccountId === account.id) {
                setPendingAutoRotate(null);
                stopWaitingForTask();
            }
            return;
        }
        if (autoRotateInProgress) {
            return;
        }
        if (Date.now() - lastAutoRotateAt < AUTO_ROTATE_COOLDOWN_MS) {
            console.log(`[Relay][AutoRotate] Cooldown active (${Math.ceil((AUTO_ROTATE_COOLDOWN_MS - (Date.now() - lastAutoRotateAt)) / 1000)}s left), skipping immediate switch.`);
            return;
        }
        if (checkHourlyRotationCap(cfg)) {
            return;
        }
        const taskState = await switcherProxy_1.SwitcherProxy.hasRunningCascadeTask(vscode);
        if (taskState.busy) {
            const alreadyNotified = Boolean(pendingAutoRotate && pendingAutoRotate.fromAccountId === account.id && pendingAutoRotate.waitingNotified);
            setPendingAutoRotate({
                fromAccountId: account.id,
                reasonLabel: evalRes.label,
                triggeredPct: evalRes.pct,
                groupId: evalRes.groupId,
                waitingNotified: true
            });
            appendWaitingStatusIndicator();
            if (!alreadyNotified) {
                vscode.window.showInformationMessage((0, i18n_1.t)('autoRotateWaitingTask', evalRes.label));
            }
            ensureWaitingForTaskWatcher();
            return;
        }
        setPendingAutoRotate(null);
        stopWaitingForTask();
        await performAutoRotate(account.id, evalRes);
    };
    async function updateStatusBar(options = {}) {
        const index = accountManager_1.AccountManager.loadIndex();
        if (!index.current_account_id) {
            statusBarItem.text = `$(account) ${(0, i18n_1.t)('noAccount')}`;
            statusBarItem.tooltip = (0, i18n_1.t)('loginTooltip');
            statusBarItem.show();
            return;
        }
        try {
            const account = accountManager_1.AccountManager.loadAccount(index.current_account_id);
            if (!account.token) {
                statusBarItem.text = `$(account) ${account.email.split('@')[0]}`;
                statusBarItem.tooltip = (0, i18n_1.t)('accountDetailsTooltip');
                statusBarItem.show();
                return;
            }
            let quota;
            try {
                // Fetch quota (cached version to avoid duplicate requests with Dashboard)
                quota = await accountManager_1.AccountManager.fetchQuotaCached(account.token.access_token);
            }
            catch (err) {
                // If 401 (Unauthorized), attempt to refresh token
                if (err.response && err.response.status === 401) {
                    try {
                        console.log('Token expired (401), attempting to refresh...');
                        const oldAccessToken = account.token.access_token;
                        const refreshed = await accountManager_1.AccountManager.refreshToken(account.token.refresh_token);
                        // Update in-memory and persisted token
                        account.token.access_token = refreshed.accessToken;
                        account.token.expiry_timestamp = Math.floor(Date.now() / 1000) + refreshed.expiresIn;
                        accountManager_1.AccountManager.saveAccount(account);
                        // Retry fetching quota with new token
                        accountManager_1.AccountManager.clearQuotaCache(oldAccessToken);
                        quota = await accountManager_1.AccountManager.fetchQuotaCached(refreshed.accessToken);
                        console.log('Token refreshed and quota fetched successfully.');
                        dashboardProvider_1.DashboardProvider.refresh(); // Notify dashboard to show updated data
                    }
                    catch (refreshErr) {
                        // Refresh failed; rethrow original 401 error for outer catch
                        console.error('Failed to refresh token:', refreshErr);
                        throw err;
                    }
                }
                else {
                    // Non-401 error; rethrow
                    throw err;
                }
            }
            lastAccountQuotaCheckAt = Date.now();
            if (quota && !quota.is_error) {
                quota = accountManager_1.AccountManager.normalizeQuotaData(quota);
            }
            // Auto-discover official model groups for current account
            if (quota && !quota.is_error) {
                const discovered = modelGroupManager_1.ModelGroupManager.extractGroupsFromQuota(quota);
                if (discovered.length > 0) {
                    modelGroupManager_1.ModelGroupManager.syncDiscoveredGroups(discovered);
                }
            }
            // Persist healthy quota snapshot to account file
            if (quota && !quota.is_error && index.current_account_id) {
                accountManager_1.AccountManager.saveAccountQuota(index.current_account_id, quota);
            }
            // Load group configuration
            const groupsConfig = modelGroupManager_1.ModelGroupManager.loadGroups();
            if (quota.is_error) {
                // Quota API returned an error (e.g., 429); display error indicator without breaking panel
                const errText = quota.error_message || 'Error';
                statusBarItem.text = `$(warning) ${account.email.split('@')[0]} ⚠`;
                const errorTooltip = new vscode.MarkdownString();
                errorTooltip.isTrusted = true;
                errorTooltip.supportHtml = true;
                errorTooltip.appendMarkdown(`⚡ **Antigravity Relay**\n\n`);
                errorTooltip.appendMarkdown(`⚠️ ${(0, i18n_1.t)('quotaFetchError')}: ${errText}\n\n`);
                errorTooltip.appendMarkdown(`*${(0, i18n_1.t)('quotaRetryHint')}*\n`);
                statusBarItem.tooltip = errorTooltip;
                statusBarItem.command = 'antigravityRelay.openDashboard';
                statusBarItem.show();
                if (!options.skipAutoRotate) {
                    await maybeTriggerAutoRotate(account, quota, groupsConfig);
                    appendWaitingStatusIndicator();
                }
                return;
            }
            const resolvedGroups = resolveGroupQuotas(quota, groupsConfig);
            if (resolvedGroups.length === 0 || quota.is_forbidden) {
                // No groups or forbidden; show simple account status
                statusBarItem.text = `$(account) ${account.name || account.email.split('@')[0]}`;
            }
            else {
                // Format: slash between windows, pipe between groups, status dot per group
                const groupTexts = [];
                for (const rg of resolvedGroups) {
                    const groupDisplayName = rg.group.name || rg.group.officialName;
                    const effectivePct = rg.effectivePct;
                    const icon = effectivePct > 50 ? "🟢" : (effectivePct > 20 ? "🟡" : "🔴");
                    if (rg.has5h && rg.pct5h !== undefined && rg.hasWeekly && rg.pctWeekly !== undefined) {
                        groupTexts.push(`${icon} ${groupDisplayName}: ${rg.pct5h}%/${rg.pctWeekly}%`);
                    }
                    else if (rg.hasWeekly && rg.pctWeekly !== undefined) {
                        groupTexts.push(`${icon} ${groupDisplayName}: ${rg.pctWeekly}%`);
                    }
                    else if (rg.has5h && rg.pct5h !== undefined) {
                        groupTexts.push(`${icon} ${groupDisplayName}: ${rg.pct5h}%`);
                    }
                }
                if (groupTexts.length > 0) {
                    statusBarItem.text = groupTexts.join(" | ");
                }
                else {
                    statusBarItem.text = `$(account) ${account.name || account.email.split('@')[0]}`;
                }
            }
            // Generate detailed tooltip for hover
            let tooltip = new vscode.MarkdownString();
            tooltip.isTrusted = true;
            tooltip.supportHtml = true;
            const currentAccountLabel = account.name ? `${account.name} (${account.email})` : account.email;
            const tierBadge = quota.tier ? ` \`[${quota.tier}]\`` : '';
            tooltip.appendMarkdown(`⚡ **Antigravity Relay**${tierBadge}\n\n`);
            tooltip.appendMarkdown(`👤 **${currentAccountLabel}**\n\n`);
            if (!quota.is_forbidden) {
                if (resolvedGroups.length === 0) {
                    tooltip.appendMarkdown(`*${(0, i18n_1.t)('noAccount')}*\n\n`);
                }
                else {
                    tooltip.appendMarkdown(`---\n\n`);
                    const makeAsciiBar = (pct) => {
                        const safePct = Math.max(0, Math.min(100, Math.round(pct || 0)));
                        const filled = Math.round(safePct / 10);
                        const empty = 10 - filled;
                        return '■'.repeat(filled) + '□'.repeat(empty);
                    };
                    const formatCountdown = (rawTime, fallback) => {
                        if (!rawTime)
                            return fallback || '-';
                        const d = new Date(rawTime);
                        if (isNaN(d.getTime()))
                            return fallback || '-';
                        const diff = d.getTime() - Date.now();
                        if (diff <= 0)
                            return (0, i18n_1.t)('reset');
                        const h = Math.floor(diff / 3600000);
                        const m = Math.floor((diff % 3600000) / 60000);
                        const tStr = d.toLocaleTimeString('en-US', {
                            hour: '2-digit',
                            minute: '2-digit',
                            hour12: false
                        });
                        if (h >= 24) {
                            const days = Math.floor(h / 24);
                            return `${days}d${h % 24}h (${tStr})`;
                        }
                        return `${h}h${String(m).padStart(2, '0')}m (${tStr})`;
                    };
                    for (const rg of resolvedGroups) {
                        const displayName = rg.group.name || rg.group.officialName;
                        tooltip.appendMarkdown(`**${displayName}**\n\n`);
                        // 5H window (render only when 5H bucket exists)
                        if (rg.has5h && rg.pct5h !== undefined) {
                            const bar = makeAsciiBar(rg.pct5h);
                            const pStr = `${Math.round(rg.pct5h)}%`;
                            const cd = formatCountdown(rg.reset5hRaw, rg.reset5hText);
                            tooltip.appendMarkdown(`🕒 \`${bar}\` **${pStr}** → *${cd}*\n\n`);
                        }
                        // Weekly window
                        if (rg.hasWeekly && rg.pctWeekly !== undefined) {
                            const bar = makeAsciiBar(rg.pctWeekly);
                            const pStr = `${Math.round(rg.pctWeekly)}%`;
                            const cd = formatCountdown(rg.resetWeeklyRaw, rg.resetWeeklyText);
                            tooltip.appendMarkdown(`📅 \`${bar}\` **${pStr}** → *${cd}*\n\n`);
                        }
                    }
                }
                tooltip.appendMarkdown(`---\n\n`);
                tooltip.appendMarkdown(`*💡 ${(0, i18n_1.t)('openSettingsPanel')}*\n`);
            }
            else {
                tooltip.appendMarkdown(`⚠️ ${(0, i18n_1.t)('quotaNoPermission')}\n\n`);
                tooltip.appendMarkdown(`*💡 ${(0, i18n_1.t)('openSettingsPanel')}*\n`);
            }
            statusBarItem.tooltip = tooltip;
            statusBarItem.command = 'antigravityRelay.openDashboard';
            statusBarItem.show();
            // Connection succeeded; reset error state
            lastConnectionError = false;
            connectionErrorCount = 0;
            if (!options.skipAutoRotate) {
                await maybeTriggerAutoRotate(account, quota, groupsConfig);
                appendWaitingStatusIndicator();
            }
        }
        catch (e) {
            connectionErrorCount++;
            // Show error state on status bar; clicking opens dashboard instead of only reconnecting
            statusBarItem.text = `$(error) ${(0, i18n_1.t)('reconnect')}`;
            // Detailed error info in tooltip for troubleshooting
            const errorTooltip = new vscode.MarkdownString();
            errorTooltip.appendMarkdown(`**Antigravity Relay**\n\n`);
            errorTooltip.appendMarkdown(`❌ *Connection Failed*\n\n`);
            errorTooltip.appendMarkdown(`Error: ${e.message || 'Unknown error'}\n\n`);
            if (e.response && e.response.status) {
                errorTooltip.appendMarkdown(` (Status: ${e.response.status})`);
            }
            errorTooltip.appendMarkdown(`\n\n*Click to open dashboard, switch account, or retry*`);
            statusBarItem.tooltip = errorTooltip;
            // Open dashboard on click in error state
            statusBarItem.command = 'antigravityRelay.openDashboard';
            statusBarItem.show();
            // Throttle notifications using configured refresh interval
            const now = Date.now();
            const notifyConfig = vscode.workspace.getConfiguration('antigravityRelay');
            const notifyIntervalMs = (notifyConfig.get('autoRefreshInterval', 5)) * 60 * 1000;
            const shouldNotify = !lastConnectionError || (now - lastNotificationTime > notifyIntervalMs);
            if (shouldNotify) {
                lastConnectionError = true;
                lastNotificationTime = now;
                const errorMessage = e.message || 'Unknown error';
                vscode.window.showWarningMessage((0, i18n_1.t)('connectionFailed', errorMessage), (0, i18n_1.t)('openPanel'), (0, i18n_1.t)('reconnect'), (0, i18n_1.t)('close')).then(selection => {
                    if (selection === (0, i18n_1.t)('reconnect')) {
                        updateStatusBar();
                    }
                    else if (selection === (0, i18n_1.t)('openPanel')) {
                        vscode.commands.executeCommand('antigravityRelay.openDashboard');
                    }
                });
            }
        }
    }
    // Connection state tracking
    let lastConnectionError = false;
    let lastNotificationTime = 0;
    let connectionErrorCount = 0;
    // Initial update: reconcile index silently, then sync with IDE account and refresh status bar
    accountManager_1.AccountManager.reconcileIndexAtStartup();
    syncWithIdeAccount().finally(() => {
        updateStatusBar();
    });
    // Refresh status bar when list is refreshed
    const originalRefresh = accountTreeProvider.refresh.bind(accountTreeProvider);
    accountTreeProvider.refresh = () => {
        originalRefresh();
        updateStatusBar();
    };
    // Register refresh status bar command (used by group management, etc.)
    let refreshStatusBarCommand = vscode.commands.registerCommand('antigravityRelay.refreshStatusBar', () => {
        return updateStatusBar();
    });
    context.subscriptions.push(refreshStatusBarCommand);
    // Register reconnect command
    let reconnectCommand = vscode.commands.registerCommand('antigravityRelay.reconnect', async () => {
        vscode.window.showInformationMessage((0, i18n_1.t)('reconnecting'));
        try {
            await updateStatusBar();
            if (!lastConnectionError) {
                vscode.window.showInformationMessage((0, i18n_1.t)('reconnectSuccess'));
            }
        }
        catch (e) {
            // Errors are handled inside updateStatusBar
        }
    });
    context.subscriptions.push(reconnectCommand);
    // --- Periodic Auto-Refresh ---
    let autoRefreshTimer;
    function setupAutoRefresh() {
        // Clear existing timer
        if (autoRefreshTimer) {
            clearInterval(autoRefreshTimer);
            autoRefreshTimer = undefined;
        }
        // Load settings
        const config = vscode.workspace.getConfiguration('antigravityRelay');
        const intervalMinutes = config.get('autoRefreshInterval', 5);
        if (intervalMinutes > 0) {
            const intervalMs = intervalMinutes * 60 * 1000;
            autoRefreshTimer = setInterval(async () => {
                // Sync with IDE account first, then refresh status bar
                const changed = await syncWithIdeAccount();
                if (changed) {
                    dashboardProvider_1.DashboardProvider.refresh();
                }
                updateStatusBar();
            }, intervalMs);
            console.log(`Antigravity Relay: Auto-refresh enabled (interval: ${intervalMinutes} min)`);
        }
        else {
            console.log('Antigravity Relay: Auto-refresh disabled');
        }
    }
    function setupAutoRotatePoll() {
        autoRotatePollGen++;
        if (autoRotatePollTimer) {
            clearTimeout(autoRotatePollTimer);
            autoRotatePollTimer = null;
        }
        const cfg = getAutoRotateConfig();
        if (!cfg.enabled || cfg.pollSeconds <= 0) {
            console.log('[Relay][AutoRotate] Auto-rotate poll disabled.');
            return;
        }
        const pollMs = cfg.pollSeconds * 1000;
        const myGen = autoRotatePollGen;
        const scheduleNext = () => {
            if (myGen !== autoRotatePollGen) {
                return;
            }
            const jitterFactor = 0.8 + Math.random() * 0.4;
            const delayMs = Math.max(5000, Math.round(pollMs * jitterFactor));
            autoRotatePollTimer = setTimeout(runPoll, delayMs);
        };
        const runPoll = async () => {
            if (myGen !== autoRotatePollGen) {
                return;
            }
            try {
                if (autoRotateInProgress) {
                    return;
                }
                if (pendingAutoRotate) {
                    await flushPendingAutoRotate();
                    return;
                }
                const idx = accountManager_1.AccountManager.loadIndex();
                if (!idx.current_account_id) {
                    return;
                }
                const acc = accountManager_1.AccountManager.loadAccount(idx.current_account_id);
                if (!acc || !acc.token) {
                    return;
                }
                if (Date.now() - lastAccountQuotaCheckAt >= Math.max(15000, pollMs - 5000)) {
                    accountManager_1.AccountManager.clearQuotaCache(acc.token.access_token);
                }
                await updateStatusBar();
            }
            catch (pollErr) {
                console.warn('[Relay][AutoRotate] Poll error:', pollErr);
            }
            finally {
                scheduleNext();
            }
        };
        scheduleNext();
        console.log(`[Relay][AutoRotate] Enabled (threshold=${cfg.threshold}%, group=${cfg.groupPref}, poll=${cfg.pollSeconds}s ±20% jitter, maxPerHour=${cfg.maxPerHour})`);
    }
    // Initialize periodic refresh and lightweight auto-rotate polling
    setupAutoRefresh();
    setupAutoRotatePoll();
    // --- Real-time DB File Watcher (monitors both IDE and 2.6+ shared databases) ---
    let dbWatchTimeout;
    let dbWatchRetryTimeout;
    let dbWatchers = [];
    const scheduleIdeAccountSync = (reason) => {
        if (dbWatchTimeout) {
            clearTimeout(dbWatchTimeout);
        }
        dbWatchTimeout = setTimeout(async () => {
            console.log(`[Relay] Database change detected (${reason}), running sync check...`);
            const changed = await syncWithIdeAccount();
            if (changed) {
                dashboardProvider_1.DashboardProvider.refresh();
                updateStatusBar();
            }
        }, 2000);
    };
    const startDbWatcher = () => {
        const activePaths = getActiveDbPathsList();
        if (dbWatchRetryTimeout) {
            clearTimeout(dbWatchRetryTimeout);
            dbWatchRetryTimeout = undefined;
        }
        for (const w of dbWatchers) {
            try {
                w.close();
            }
            catch { }
        }
        dbWatchers = [];
        const existingPaths = activePaths.filter((p) => fs.existsSync(p));
        if (existingPaths.length === 0) {
            console.warn(`[Relay] Target client databases do not exist yet; retrying watcher later: ${activePaths.join(' ; ')}`);
            dbWatchRetryTimeout = setTimeout(startDbWatcher, 5000);
            return;
        }
        for (const p of existingPaths) {
            try {
                const watcher = fs.watch(p, (eventType) => {
                    if (eventType === 'rename') {
                        console.log(`[Relay] DB watcher received rename event (${p}); re-attaching watcher...`);
                        scheduleIdeAccountSync('rename');
                        dbWatchRetryTimeout = setTimeout(startDbWatcher, 1000);
                        return;
                    }
                    if (eventType === 'change') {
                        scheduleIdeAccountSync(`change:${path.basename(path.dirname(path.dirname(path.dirname(p))))}`);
                    }
                });
                watcher.on('error', (err) => {
                    console.warn(`[Relay] DB watcher error (${p}), retrying:`, err);
                    dbWatchRetryTimeout = setTimeout(startDbWatcher, 3000);
                });
                dbWatchers.push(watcher);
                console.log(`[Relay] Started real-time DB watcher: ${p}`);
            }
            catch (err) {
                console.warn(`[Relay] Failed to start DB watcher (${p}):`, err);
            }
        }
    };
    try {
        startDbWatcher();
    }
    catch (err) {
        console.warn('[Relay] Failed to initialize DB watcher; falling back to polling:', err);
    }
    // Listen for configuration changes
    context.subscriptions.push(vscode.workspace.onDidChangeConfiguration(e => {
        if (e.affectsConfiguration('antigravityRelay.autoRefreshInterval')) {
            setupAutoRefresh();
            vscode.window.showInformationMessage((0, i18n_1.t)('autoRefreshUpdated'));
        }
        if (e.affectsConfiguration('antigravityRelay.targetClient') || e.affectsConfiguration('antigravityRelay.databasePathOverride')) {
            startDbWatcher();
        }
        if (e.affectsConfiguration('antigravityRelay.autoRotateQuota')
            || e.affectsConfiguration('antigravityRelay.autoRotateThreshold')
            || e.affectsConfiguration('antigravityRelay.autoRotateGroup')
            || e.affectsConfiguration('antigravityRelay.autoRotatePollSeconds')
            || e.affectsConfiguration('antigravityRelay.maxAutoRotatesPerHour')) {
            setupAutoRotatePoll();
            updateStatusBar();
            dashboardProvider_1.DashboardProvider.refresh();
        }
    }));
    // Clear timers and watchers on deactivate
    context.subscriptions.push({
        dispose: () => {
            autoRotatePollGen++;
            if (autoRefreshTimer) {
                clearInterval(autoRefreshTimer);
            }
            if (autoRotatePollTimer) {
                clearTimeout(autoRotatePollTimer);
                autoRotatePollTimer = null;
            }
            pendingAutoRotate = null;
            stopWaitingForTask();
            if (dbWatchTimeout) {
                clearTimeout(dbWatchTimeout);
            }
            if (dbWatchRetryTimeout) {
                clearTimeout(dbWatchRetryTimeout);
            }
            for (const w of dbWatchers) {
                try {
                    w.close();
                }
                catch { }
            }
            dbWatchers = [];
        }
    });
    let refreshCommand = vscode.commands.registerCommand('antigravityRelay.refreshAccounts', () => {
        accountTreeProvider.refresh();
    });
    let addAccountCommand = vscode.commands.registerCommand('antigravityRelay.addAccount', async () => {
        try {
            const tokenInfo = await performOAuth();
            if (tokenInfo) {
                const userInfo = await getUserInfo(tokenInfo.access_token);
                const index = accountManager_1.AccountManager.loadIndex();
                const existing = index.accounts.find(a => a.email === userInfo.email);
                let accountId;
                let account;
                let isNewAccount = false;
                let activatedAsCurrent = false;
                if (existing) {
                    accountId = existing.id;
                    account = accountManager_1.AccountManager.loadAccount(accountId);
                }
                else {
                    isNewAccount = true;
                    activatedAsCurrent = !index.current_account_id;
                    accountId = crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).substring(2) + Date.now().toString(36);
                    account = {
                        id: accountId,
                        email: userInfo.email,
                        name: userInfo.name || '',
                        created_at: Date.now(),
                        last_used: activatedAsCurrent ? Date.now() : 0,
                        disabled: false
                    };
                    index.accounts.push({
                        id: accountId,
                        email: userInfo.email,
                        name: userInfo.name || '',
                        created_at: account.created_at,
                        last_used: account.last_used
                    });
                    if (!index.current_account_id) {
                        index.current_account_id = accountId;
                    }
                    accountManager_1.AccountManager.saveIndex(index);
                }
                account.token = {
                    access_token: tokenInfo.access_token,
                    refresh_token: tokenInfo.refresh_token,
                    expiry_timestamp: Math.floor(Date.now() / 1000) + tokenInfo.expires_in,
                    email: userInfo.email,
                    id_token: tokenInfo.id_token
                };
                account.name = userInfo.name || account.name;
                if (!isNewAccount || activatedAsCurrent) {
                    account.last_used = Date.now();
                }
                accountManager_1.AccountManager.saveAccount(account);
                try {
                    const q = await accountManager_1.AccountManager.fetchQuotaCached(account.token.access_token);
                    if (q) {
                        const normQ = q.is_error ? q : accountManager_1.AccountManager.normalizeQuotaData(q);
                        accountManager_1.AccountManager.saveAccountQuota(accountId, normQ);
                    }
                }
                catch (qErr) {
                    console.warn('[Relay] Best-effort quota fetch on addAccount skipped:', qErr);
                }
                accountTreeProvider.refresh();
                dashboardProvider_1.DashboardProvider.refresh(); // Refresh dashboard panel
                vscode.window.showInformationMessage((0, i18n_1.t)('refreshSuccess', userInfo.email));
            }
        }
        catch (e) {
            vscode.window.showErrorMessage((0, i18n_1.t)('addAccountFailed', e.message));
        }
    });
    let switchAccountCommand = vscode.commands.registerCommand('antigravityRelay.switchAccount', async (item) => {
        try {
            const accountId = typeof item === 'string' ? item : (item && item.accountId);
            logRelay(`[Switch] Command invoked (accountId=${accountId || 'MISSING'})`);
            if (!accountId) {
                vscode.window.showWarningMessage((0, i18n_1.t)('switchNoAccountSelected'));
                return;
            }
            const targetLabel = (item && typeof item === 'object' && item.email) ? item.email : accountId;
            const config = vscode.workspace.getConfiguration('antigravityRelay');
            const switchMode = config.get('switchMode', 'hot');
            logRelay(`[Switch] Mode=${switchMode}, target=${targetLabel}`);
            if (switchMode === 'hot') {
                await vscode.window.withProgress({
                    location: vscode.ProgressLocation.Notification,
                    title: (0, i18n_1.t)('switchingAccount'),
                    cancellable: false
                }, async (progress) => {
                    try {
                        progress.report({ message: (0, i18n_1.t)('loadingAccountInfo') });
                        const account = accountManager_1.AccountManager.loadAccount(accountId);
                        const token = await ensureValidAccountToken(account, progress);
                        logRelay(`[Switch] Token ready for ${account.email}`);
                        account.last_used = Date.now();
                        accountManager_1.AccountManager.saveAccount(account);
                        const index = accountManager_1.AccountManager.loadIndex();
                        index.current_account_id = accountId;
                        accountManager_1.AccountManager.saveIndex(index);
                        setPendingAutoRotate(null);
                        stopWaitingForTask();
                        const targetDbPaths = getActiveDbPathsList();
                        const restartBackend = config.get('hotRestartLanguageServer', true);
                        const hotRes = await switcherProxy_1.SwitcherProxy.executeHotSwitch({
                            vscodeApi: vscode,
                            accessToken: token.access_token,
                            refreshToken: token.refresh_token,
                            expiry: token.expiry_timestamp,
                            email: account.email,
                            name: account.name,
                            dbPaths: targetDbPaths,
                            idToken: token.id_token,
                            systemCredential: account.system_credential,
                            restartBackend
                        });
                        logRelay(`[Switch] executeHotSwitch result: ${JSON.stringify(hotRes)}`);
                        accountTreeProvider.refresh();
                        dashboardProvider_1.DashboardProvider.refresh();
                        await updateStatusBar({ skipAutoRotate: true });
                        if (hotRes.ipcUpdated && hotRes.backendRestartSkippedByRateLimit) {
                            vscode.window.showWarningMessage((0, i18n_1.t)('switchSuccessHotRateLimited', account.email));
                        }
                        else if (hotRes.ipcUpdated) {
                            vscode.window.showInformationMessage((0, i18n_1.t)('switchSuccessHot', account.email));
                        }
                        else {
                            vscode.window.showWarningMessage((0, i18n_1.t)('switchSuccessHotFallback', account.email));
                        }
                    }
                    catch (e) {
                        logRelay(`[Switch] Hot switch error: ${e && e.stack ? e.stack : e}`);
                        vscode.window.showErrorMessage((0, i18n_1.t)('switchFailed', e.message));
                    }
                });
                return;
            }
            const message = switchMode === 'safe'
                ? (0, i18n_1.t)('switchConfirmSafe', targetLabel)
                : (0, i18n_1.t)('switchConfirmAdvanced', targetLabel);
            const confirm = await vscode.window.showWarningMessage(message, { modal: true }, (0, i18n_1.t)('confirm'));
            if (confirm !== (0, i18n_1.t)('confirm')) {
                return;
            }
            if (switchMode === 'safe') {
                // Safe mode: update target databases and account index without killing/restarting IDE
                try {
                    const targetDbPaths = getActiveDbPathsList();
                    const account = accountManager_1.AccountManager.loadAccount(accountId);
                    if (account.token) {
                        await dbManager_1.DBManager.injectToken(account.token.access_token, account.token.refresh_token, account.token.expiry_timestamp, account.email, targetDbPaths, account.token.id_token);
                        switcherProxy_1.SwitcherProxy.syncSystemKeyring(account.token.access_token, account.token.refresh_token, account.token.expiry_timestamp, account.email, account.token.id_token, account.system_credential);
                    }
                }
                catch (injectErr) {
                    console.warn('[Relay] Safe mode injection warning:', injectErr);
                }
                const index = accountManager_1.AccountManager.loadIndex();
                index.current_account_id = accountId;
                accountManager_1.AccountManager.saveIndex(index);
                // Update last active timestamp
                try {
                    const account = accountManager_1.AccountManager.loadAccount(accountId);
                    account.last_used = Date.now();
                    accountManager_1.AccountManager.saveAccount(account);
                }
                catch (e) { }
                accountTreeProvider.refresh();
                dashboardProvider_1.DashboardProvider.refresh();
                vscode.window.showInformationMessage((0, i18n_1.t)('switchConfirmSafe', targetLabel).split('\n\n')[0] + ' (Safe Mode)');
                return;
            }
        // Advanced mode: pre-check environment
        const dbPathOverride = config.get('databasePathOverride', '');
        const exePathConfig = config.get('antigravityExecutablePath', {});
        const targetClient = config.get('targetClient', 'all');
        const envCheck = switcherProxy_1.SwitcherProxy.checkEnvironment(dbPathOverride || undefined, Object.keys(exePathConfig).length > 0 ? exePathConfig : undefined, targetClient);
        if (!envCheck.success) {
            // Fatal error; show details
            const detailMessage = envCheck.suggestions.join('\n');
            const action = await vscode.window.showErrorMessage((0, i18n_1.t)('envCheckFailed', detailMessage), { modal: true }, (0, i18n_1.t)('tryAnyway'), (0, i18n_1.t)('cancel'));
            if (action !== (0, i18n_1.t)('tryAnyway')) {
                return;
            }
        }
        else if (envCheck.suggestions.length > 0) {
            // Non-fatal warnings
            const warnMessage = envCheck.suggestions.join('\n');
            const action = await vscode.window.showWarningMessage((0, i18n_1.t)('envCheckWarning', warnMessage), { modal: true }, (0, i18n_1.t)('continue'), (0, i18n_1.t)('cancel'));
            if (action !== (0, i18n_1.t)('continue')) {
                return;
            }
        }
        await vscode.window.withProgress({
            location: vscode.ProgressLocation.Notification,
            title: (0, i18n_1.t)('switchingAccount'),
            cancellable: false
        }, async (progress) => {
            try {
                progress.report({ message: (0, i18n_1.t)('loadingAccountInfo') });
                const account = accountManager_1.AccountManager.loadAccount(accountId);
                const token = await ensureValidAccountToken(account, progress);
                progress.report({ message: "Preparing external switch proxy..." });
                // Update last active timestamp
                account.last_used = Date.now();
                accountManager_1.AccountManager.saveAccount(account);
                // Update active account index
                const index = accountManager_1.AccountManager.loadIndex();
                index.current_account_id = accountId;
                accountManager_1.AccountManager.saveIndex(index);
                // Read wait timeout from settings
                const processWaitSeconds = config.get('processWaitSeconds', 10);
                // Launch external switch proxy (Kill -> Inject -> Restart across target DBs)
                await switcherProxy_1.SwitcherProxy.executeExternalSwitch(token.access_token, token.refresh_token, token.expiry_timestamp, account.email, dbPathOverride || undefined, Object.keys(exePathConfig).length > 0 ? exePathConfig : undefined, processWaitSeconds, targetClient, token.id_token, account.system_credential);
                progress.report({ message: (0, i18n_1.t)('requestingRestart') });
                // Wait briefly to ensure proxy script starts
                await new Promise(resolve => setTimeout(resolve, 800));
                // Ask IDE to quit gracefully
                try {
                    await vscode.commands.executeCommand('workbench.action.quit');
                }
                catch (e) {
                    console.log('Quit command failed, relying on hard kill.');
                }
                accountTreeProvider.refresh();
                dashboardProvider_1.DashboardProvider.refresh();
            }
            catch (e) {
                vscode.window.showErrorMessage(`Switch failed: ${e.message}`);
            }
        });
        }
        catch (outerErr) {
            vscode.window.showErrorMessage((0, i18n_1.t)('switchFailed', outerErr && outerErr.message ? outerErr.message : String(outerErr)));
        }
    });
    let openDashboardCommand = vscode.commands.registerCommand('antigravityRelay.openDashboard', async () => {
        // Phase 0: Open panel immediately using cached data (0 latency)
        dashboardProvider_1.DashboardProvider.createOrShow(context.extensionUri);
        // Phase 1: Check IDE account consistency in background
        const accountChanged = await syncWithIdeAccount();
        // Phase 2: Refresh panel if account changed
        if (accountChanged) {
            dashboardProvider_1.DashboardProvider.refresh();
        }
        // Always refresh status bar (quota data may have updated)
        updateStatusBar();
    });
    let refreshAccountCommand = vscode.commands.registerCommand('antigravityRelay.refreshAccount', async (accountId) => {
        try {
            await syncWithIdeAccount(); // Detect IDE account changes before refreshing
            const account = accountManager_1.AccountManager.loadAccount(accountId);
            if (account.token) {
                const oldAccessToken = account.token.access_token;
                const refreshed = await accountManager_1.AccountManager.refreshToken(account.token.refresh_token);
                account.token.access_token = refreshed.accessToken;
                account.token.expiry_timestamp = Math.floor(Date.now() / 1000) + refreshed.expiresIn;
                account.last_used = Date.now();
                accountManager_1.AccountManager.saveAccount(account);
                // Clear cache only for this account's old token
                accountManager_1.AccountManager.clearQuotaCache(oldAccessToken);
                // Fetch latest quota and persist for Dashboard
                const refreshedQuota = await accountManager_1.AccountManager.fetchQuotaCached(account.token.access_token);
                accountManager_1.AccountManager.saveAccountQuota(accountId, refreshedQuota);
                if (refreshedQuota && !refreshedQuota.is_error) {
                    const discovered = modelGroupManager_1.ModelGroupManager.extractGroupsFromQuota(refreshedQuota);
                    if (discovered.length > 0) {
                        modelGroupManager_1.ModelGroupManager.syncDiscoveredGroups(discovered);
                    }
                }
                accountTreeProvider.refresh();
                dashboardProvider_1.DashboardProvider.refresh(); // Refresh dashboard panel
                updateStatusBar(); // Sync status bar quota display
                vscode.window.showInformationMessage((0, i18n_1.t)('refreshSuccess', account.email));
            }
        }
        catch (e) {
            vscode.window.showErrorMessage((0, i18n_1.t)('refreshFailed', e.message));
        }
    });
    let deleteAccountCommand = vscode.commands.registerCommand('antigravityRelay.deleteAccount', async (item) => {
        const accountId = item.accountId;
        const email = item.email || 'Unnamed account';
        if (!accountId) {
            return;
        }
        const confirm = await vscode.window.showWarningMessage((0, i18n_1.t)('deleteConfirm', email), { modal: true }, (0, i18n_1.t)('confirm'));
        if (confirm !== (0, i18n_1.t)('confirm')) {
            return;
        }
        try {
            accountManager_1.AccountManager.deleteAccount(accountId);
            // Update status bar if current account was deleted
            updateStatusBar();
            accountTreeProvider.refresh();
            dashboardProvider_1.DashboardProvider.refresh();
            vscode.window.showInformationMessage((0, i18n_1.t)('accountDeleted', email));
        }
        catch (e) {
            vscode.window.showErrorMessage((0, i18n_1.t)('deleteFailed', e.message));
        }
    });
    let refreshAllAccountsCommand = vscode.commands.registerCommand('antigravityRelay.refreshAllAccounts', async () => {
        await vscode.window.withProgress({
            location: vscode.ProgressLocation.Notification,
            title: (0, i18n_1.t)('loading'),
            cancellable: false
        }, async (progress) => {
            progress.report({ message: 'Checking latest IDE login state...' });
            await syncWithIdeAccount(); // Detect IDE account changes before bulk refresh
            accountManager_1.AccountManager.clearQuotaCache(); // Manual refresh-all -> clear cache
            const index = accountManager_1.AccountManager.loadIndex();
            const total = index.accounts.length;
            for (let i = 0; i < total; i++) {
                if (i > 0) {
                    const jitterMs = 250 + Math.floor(Math.random() * 301);
                    await new Promise(resolve => setTimeout(resolve, jitterMs));
                }
                const accSum = index.accounts[i];
                progress.report({ message: (0, i18n_1.t)('refreshingProgress', i + 1, total, accSum.email) });
                try {
                    const account = accountManager_1.AccountManager.loadAccount(accSum.id);
                    if (account.token) {
                        const refreshed = await accountManager_1.AccountManager.refreshToken(account.token.refresh_token);
                        account.token.access_token = refreshed.accessToken;
                        account.token.expiry_timestamp = Math.floor(Date.now() / 1000) + refreshed.expiresIn;
                        account.last_used = Date.now();
                        accountManager_1.AccountManager.saveAccount(account);
                        // Fetch latest quota and persist for Dashboard
                        const refreshedQuota = await accountManager_1.AccountManager.fetchQuotaCached(account.token.access_token);
                        accountManager_1.AccountManager.saveAccountQuota(accSum.id, refreshedQuota);
                        if (refreshedQuota && !refreshedQuota.is_error) {
                            const discovered = modelGroupManager_1.ModelGroupManager.extractGroupsFromQuota(refreshedQuota);
                            if (discovered.length > 0) {
                                modelGroupManager_1.ModelGroupManager.syncDiscoveredGroups(discovered);
                            }
                        }
                    }
                    // Incremental UI updates: dashboard, sidebar, status bar
                    dashboardProvider_1.DashboardProvider.postUpdate();
                    accountTreeProvider.refresh();
                    updateStatusBar();
                }
                catch (e) {
                    console.error(`Failed to refresh ${accSum.email}`, e);
                }
            }
            // Final full refresh after loop
            dashboardProvider_1.DashboardProvider.refresh();
            vscode.window.showInformationMessage((0, i18n_1.t)('allAccountsRefreshed'));
        });
    });
    // --- Token Login Command ---
    let loginWithTokenCommand = vscode.commands.registerCommand('antigravityRelay.loginWithToken', async (refreshTokenArg) => {
        try {
            // Accept token from Dashboard or prompt via input box
            let refreshTokenInput = refreshTokenArg;
            if (!refreshTokenInput) {
                refreshTokenInput = await vscode.window.showInputBox({
                    prompt: (0, i18n_1.t)('tokenLoginTitle'),
                    placeHolder: (0, i18n_1.t)('tokenLoginPlaceholder'),
                    password: true,
                    ignoreFocusOut: true
                });
            }
            if (!refreshTokenInput || !refreshTokenInput.trim()) {
                return;
            }
            const refreshTokenValue = refreshTokenInput.trim();
            await vscode.window.withProgress({
                location: vscode.ProgressLocation.Notification,
                title: (0, i18n_1.t)('tokenLoginValidating'),
                cancellable: false
            }, async () => {
                // 1. Exchange refresh_token for access_token
                const refreshed = await accountManager_1.AccountManager.refreshToken(refreshTokenValue);
                const accessToken = refreshed.accessToken;
                const expiresIn = refreshed.expiresIn;
                // 2. Fetch user info
                const userInfo = await getUserInfo(accessToken);
                if (!userInfo || !userInfo.email) {
                    throw new Error('Failed to retrieve user info from token');
                }
                // 3. Deduplicate -> create or update account
                const index = accountManager_1.AccountManager.loadIndex();
                const existing = index.accounts.find(a => a.email === userInfo.email);
                let accountId;
                let account;
                let isNewAccount = false;
                let activatedAsCurrent = false;
                if (existing) {
                    accountId = existing.id;
                    account = accountManager_1.AccountManager.loadAccount(accountId);
                }
                else {
                    isNewAccount = true;
                    activatedAsCurrent = !index.current_account_id;
                    accountId = crypto.randomUUID
                        ? crypto.randomUUID()
                        : Math.random().toString(36).substring(2) + Date.now().toString(36);
                    account = {
                        id: accountId,
                        email: userInfo.email,
                        name: userInfo.name || '',
                        created_at: Date.now(),
                        last_used: activatedAsCurrent ? Date.now() : 0,
                        disabled: false
                    };
                    index.accounts.push({
                        id: accountId,
                        email: userInfo.email,
                        name: userInfo.name || '',
                        created_at: account.created_at,
                        last_used: account.last_used
                    });
                    if (!index.current_account_id) {
                        index.current_account_id = accountId;
                    }
                    accountManager_1.AccountManager.saveIndex(index);
                }
                account.token = {
                    access_token: accessToken,
                    refresh_token: refreshTokenValue,
                    expiry_timestamp: Math.floor(Date.now() / 1000) + expiresIn,
                    email: userInfo.email,
                    id_token: refreshed.idToken
                };
                account.name = userInfo.name || account.name;
                if (!isNewAccount || activatedAsCurrent) {
                    account.last_used = Date.now();
                }
                accountManager_1.AccountManager.saveAccount(account);
                try {
                    const q = await accountManager_1.AccountManager.fetchQuotaCached(account.token.access_token);
                    if (q) {
                        const normQ = q.is_error ? q : accountManager_1.AccountManager.normalizeQuotaData(q);
                        accountManager_1.AccountManager.saveAccountQuota(accountId, normQ);
                    }
                }
                catch (qErr) {
                    console.warn('[Relay] Best-effort quota fetch on loginWithToken skipped:', qErr);
                }
                accountTreeProvider.refresh();
                dashboardProvider_1.DashboardProvider.refresh();
                vscode.window.showInformationMessage((0, i18n_1.t)('tokenLoginSuccess', userInfo.email));
            });
        }
        catch (e) {
            vscode.window.showErrorMessage((0, i18n_1.t)('tokenLoginFailed', e.message));
        }
    });
    context.subscriptions.push(loginWithTokenCommand);
    // --- Export Token Command ---
    let exportTokenCommand = vscode.commands.registerCommand('antigravityRelay.exportToken', async (accountId) => {
        try {
            // Use active account if accountId is omitted
            if (!accountId) {
                const index = accountManager_1.AccountManager.loadIndex();
                accountId = index.current_account_id || undefined;
            }
            if (!accountId) {
                vscode.window.showWarningMessage((0, i18n_1.t)('exportTokenNoToken'));
                return;
            }
            const account = accountManager_1.AccountManager.loadAccount(accountId);
            if (!account.token || !account.token.refresh_token) {
                vscode.window.showWarningMessage((0, i18n_1.t)('exportTokenNoToken'));
                return;
            }
            // Show security confirmation before copying
            const confirm = await vscode.window.showWarningMessage((0, i18n_1.t)('exportTokenWarning'), { modal: true }, (0, i18n_1.t)('copyToClipboard'));
            if (confirm === (0, i18n_1.t)('copyToClipboard')) {
                await vscode.env.clipboard.writeText(account.token.refresh_token);
                vscode.window.showInformationMessage((0, i18n_1.t)('exportTokenCopied'));
            }
        }
        catch (e) {
            vscode.window.showErrorMessage(e.message);
        }
    });
    context.subscriptions.push(exportTokenCommand);
    // --- Batch Export Tokens Command ---
    let batchExportCommand = vscode.commands.registerCommand('antigravityRelay.batchExportTokens', async () => {
        try {
            const index = accountManager_1.AccountManager.loadIndex();
            const exportData = {
                version: 1,
                accounts: []
            };
            for (const accSum of index.accounts) {
                try {
                    const account = accountManager_1.AccountManager.loadAccount(accSum.id);
                    if (account.token && account.token.refresh_token) {
                        exportData.accounts.push({
                            email: account.email,
                            refresh_token: account.token.refresh_token
                        });
                    }
                }
                catch (e) {
                    console.warn(`Skipping account ${accSum.email}:`, e);
                }
            }
            if (exportData.accounts.length === 0) {
                vscode.window.showWarningMessage((0, i18n_1.t)('batchExportNoAccounts'));
                return;
            }
            // Security confirmation
            const confirm = await vscode.window.showWarningMessage((0, i18n_1.t)('exportTokenWarning'), { modal: true }, (0, i18n_1.t)('copyToClipboard'));
            if (confirm === (0, i18n_1.t)('copyToClipboard')) {
                await vscode.env.clipboard.writeText(JSON.stringify(exportData, null, 2));
                vscode.window.showInformationMessage((0, i18n_1.t)('batchExportSuccess', exportData.accounts.length));
            }
        }
        catch (e) {
            vscode.window.showErrorMessage(e.message);
        }
    });
    context.subscriptions.push(batchExportCommand);
    // --- Batch Import Tokens Command ---
    let batchImportCommand = vscode.commands.registerCommand('antigravityRelay.batchImportTokens', async (jsonText) => {
        try {
            // Accept JSON from Dashboard or prompt via input box
            let input = jsonText;
            if (!input) {
                input = await vscode.window.showInputBox({
                    prompt: (0, i18n_1.t)('batchImportTitle'),
                    placeHolder: (0, i18n_1.t)('batchImportPlaceholder'),
                    ignoreFocusOut: true
                });
            }
            if (!input || !input.trim()) {
                return;
            }
            let parsed;
            try {
                parsed = JSON.parse(input.trim());
            }
            catch (e) {
                vscode.window.showErrorMessage((0, i18n_1.t)('batchImportInvalidFormat'));
                return;
            }
            if (!parsed.version || !Array.isArray(parsed.accounts) || parsed.accounts.length === 0) {
                vscode.window.showErrorMessage((0, i18n_1.t)('batchImportInvalidFormat'));
                return;
            }
            await vscode.window.withProgress({
                location: vscode.ProgressLocation.Notification,
                title: (0, i18n_1.t)('batchImportValidating'),
                cancellable: false
            }, async (progress) => {
                let newCount = 0;
                let updatedCount = 0;
                let failedCount = 0;
                const total = parsed.accounts.length;
                for (let i = 0; i < total; i++) {
                    const item = parsed.accounts[i];
                    if (!item.refresh_token) {
                        failedCount++;
                        continue;
                    }
                    progress.report({ message: (0, i18n_1.t)('batchImportProgress', i + 1, total) });
                    try {
                        // 1. Exchange refresh_token for access_token
                        const refreshed = await accountManager_1.AccountManager.refreshToken(item.refresh_token);
                        const accessToken = refreshed.accessToken;
                        const expiresIn = refreshed.expiresIn;
                        // 2. Fetch user info
                        const userInfo = await getUserInfo(accessToken);
                        if (!userInfo || !userInfo.email) {
                            failedCount++;
                            continue;
                        }
                        // 3. Deduplicate -> create or update account
                        const index = accountManager_1.AccountManager.loadIndex();
                        const existing = index.accounts.find(a => a.email === userInfo.email);
                        let accountId;
                        let account;
                        let isNewAccount = false;
                        let activatedAsCurrent = false;
                        if (existing) {
                            accountId = existing.id;
                            account = accountManager_1.AccountManager.loadAccount(accountId);
                            updatedCount++;
                        }
                        else {
                            isNewAccount = true;
                            activatedAsCurrent = !index.current_account_id;
                            accountId = crypto.randomUUID
                                ? crypto.randomUUID()
                                : Math.random().toString(36).substring(2) + Date.now().toString(36);
                            account = {
                                id: accountId,
                                email: userInfo.email,
                                name: userInfo.name || '',
                                created_at: Date.now(),
                                last_used: activatedAsCurrent ? Date.now() : 0,
                                disabled: false
                            };
                            index.accounts.push({
                                id: accountId,
                                email: userInfo.email,
                                name: userInfo.name || '',
                                created_at: account.created_at,
                                last_used: account.last_used
                            });
                            if (!index.current_account_id) {
                                index.current_account_id = accountId;
                            }
                            accountManager_1.AccountManager.saveIndex(index);
                            newCount++;
                        }
                        account.token = {
                            access_token: accessToken,
                            refresh_token: item.refresh_token,
                            expiry_timestamp: Math.floor(Date.now() / 1000) + expiresIn,
                            email: userInfo.email,
                            id_token: refreshed.idToken || item.id_token
                        };
                        account.name = userInfo.name || account.name;
                        if (!isNewAccount || activatedAsCurrent) {
                            account.last_used = Date.now();
                        }
                        accountManager_1.AccountManager.saveAccount(account);
                    }
                    catch (e) {
                        console.error(`Failed to import token for ${item.email || 'unknown'}:`, e);
                        failedCount++;
                    }
                }
                accountTreeProvider.refresh();
                dashboardProvider_1.DashboardProvider.refresh();
                const successCount = newCount + updatedCount;
                vscode.window.showInformationMessage((0, i18n_1.t)('batchImportSuccess', successCount, newCount, updatedCount));
            });
        }
        catch (e) {
            vscode.window.showErrorMessage((0, i18n_1.t)('batchImportFailed', e.message));
        }
    });
    context.subscriptions.push(batchImportCommand);
    // Open external switch proxy log directory (temp dir containing agy_relay_switch_*.log)
    let openSwitchLogsCommand = vscode.commands.registerCommand('antigravityRelay.openSwitchLogs', async () => {
        const tempDir = os.tmpdir();
        const uri = vscode.Uri.file(tempDir);
        await vscode.env.openExternal(uri);
        vscode.window.showInformationMessage((0, i18n_1.t)('openLogsTip'));
    });
    // Environment diagnostics command
    let diagnoseEnvironmentCommand = vscode.commands.registerCommand('antigravityRelay.diagnoseEnvironment', async () => {
        const { execSync } = require('child_process');
        const fs = require('fs');
        const path = require('path');
        const platform = os.platform();
        const config = vscode.workspace.getConfiguration('antigravityRelay');
        const results = [];
        results.push((0, i18n_1.t)('envDiagnoseTitle'));
        // 1. Node.js detection
        results.push((0, i18n_1.t)('nodeSection'));
        let nodePath = '';
        let nodeStatus = (0, i18n_1.t)('statusNotFound');
        try {
            if (platform === 'win32') {
                try {
                    const result = execSync('where node', { encoding: 'utf-8', windowsHide: true });
                    const lines = result.trim().split('\n');
                    if (lines.length > 0 && fs.existsSync(lines[0].trim())) {
                        nodePath = lines[0].trim();
                        nodeStatus = (0, i18n_1.t)('statusFound');
                    }
                }
                catch (e) {
                    // ignore
                }
            }
            else {
                nodePath = execSync('which node', { encoding: 'utf-8' }).trim();
                if (nodePath && fs.existsSync(nodePath)) {
                    nodeStatus = (0, i18n_1.t)('statusFound');
                }
            }
        }
        catch (e) {
            nodeStatus = (0, i18n_1.t)('statusDetectFailed');
        }
        results.push((0, i18n_1.t)('statusLabelText', nodeStatus));
        if (nodePath) {
            results.push((0, i18n_1.t)('pathLabelText', nodePath));
        }
        results.push('');
        // 2. Database path detection
        results.push((0, i18n_1.t)('dbSection'));
        const { getAntigravityDbCandidates } = require('./constants');
        const dbPathOverride = config.get('databasePathOverride', '');
        const targetClient = config.get('targetClient', 'all');
        const candidates = getAntigravityDbCandidates(targetClient, dbPathOverride);
        for (const c of candidates) {
            results.push(`[${c.name}]`);
            results.push((0, i18n_1.t)('pathLabelText', c.path));
            results.push((0, i18n_1.t)('statusLabelText', c.exists ? (0, i18n_1.t)('statusFoundLong') : (0, i18n_1.t)('statusNotFoundLong')));
        }
        if (dbPathOverride) {
            results.push((0, i18n_1.t)('configOverrideLabel', dbPathOverride));
        }
        results.push('');
        // 3. Antigravity executable detection
        results.push((0, i18n_1.t)('exeSection'));
        const exePathConfig = config.get('antigravityExecutablePath', {});
        let exePath = '';
        let exeStatus = (0, i18n_1.t)('statusNotFound');
        if (platform === 'win32') {
            const override = exePathConfig.win32 && exePathConfig.win32.trim();
            if (override) {
                exePath = override;
            }
            else {
                const defaultDir = path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Antigravity');
                const newExe = path.join(defaultDir, 'Antigravity IDE.exe');
                const oldExe = path.join(defaultDir, 'Antigravity.exe');
                if (fs.existsSync(newExe)) {
                    exePath = newExe;
                }
                else {
                    exePath = oldExe;
                }
            }
            if (fs.existsSync(exePath)) {
                exeStatus = (0, i18n_1.t)('statusFound');
            }
        }
        else if (platform === 'darwin') {
            const override = exePathConfig.darwin && exePathConfig.darwin.trim();
            if (override) {
                exePath = override;
            }
            else {
                const newApp = '/Applications/Antigravity IDE.app';
                const oldApp = '/Applications/Antigravity.app';
                exePath = fs.existsSync(newApp) ? newApp : oldApp;
            }
            if (fs.existsSync(exePath)) {
                exeStatus = (0, i18n_1.t)('statusFound');
            }
        }
        else {
            // Linux
            const possiblePaths = exePathConfig.linux && exePathConfig.linux.trim()
                ? [exePathConfig.linux.trim()]
                : [
                    '/usr/bin/antigravity-ide',
                    '/opt/antigravity-ide/antigravity-ide',
                    path.join(process.env.HOME || '', '.local/bin/antigravity-ide'),
                    '/usr/bin/antigravity',
                    '/opt/antigravity/antigravity',
                    path.join(process.env.HOME || '', '.local/bin/antigravity')
                ];
            for (const p of possiblePaths) {
                if (fs.existsSync(p)) {
                    exePath = p;
                    exeStatus = (0, i18n_1.t)('statusFound');
                    break;
                }
            }
        }
        results.push((0, i18n_1.t)('statusLabelText', exeStatus));
        if (exePath) {
            results.push((0, i18n_1.t)('pathLabelText', exePath));
        }
        if (Object.keys(exePathConfig).length > 0) {
            results.push((0, i18n_1.t)('configOverrideLabel', JSON.stringify(exePathConfig)));
        }
        results.push('');
        // 4. Platform info
        results.push((0, i18n_1.t)('platformSection'));
        results.push((0, i18n_1.t)('osLabelText', platform));
        results.push((0, i18n_1.t)('archLabelText', os.arch()));
        results.push('');
        // 5. Configuration info
        results.push((0, i18n_1.t)('configSection'));
        const switchMode = config.get('switchMode', 'hot');
        const autoRefreshInterval = config.get('autoRefreshInterval', 5);
        results.push((0, i18n_1.t)('switchModeLabelText', switchMode));
        results.push((0, i18n_1.t)('refreshIntervalLabelText', autoRefreshInterval));
        results.push('');
        // 6. Extension data directory check
        results.push('## 📂 Plugin Data Directory');
        const { DATA_DIR, ACCOUNTS_DIR, ACCOUNTS_INDEX_FILE } = require('./constants');
        results.push(`- DATA_DIR: ${DATA_DIR}`);
        results.push(`  Status: ${fs.existsSync(DATA_DIR) ? '✅ Exists' : '❌ Not Found'}`);
        results.push(`- ACCOUNTS_DIR: ${ACCOUNTS_DIR}`);
        results.push(`  Status: ${fs.existsSync(ACCOUNTS_DIR) ? '✅ Exists' : '❌ Not Found'}`);
        results.push(`- Index File: ${ACCOUNTS_INDEX_FILE}`);
        results.push(`  Status: ${fs.existsSync(ACCOUNTS_INDEX_FILE) ? '✅ Exists' : '❌ Not Found'}`);
        try {
            const idx = accountManager_1.AccountManager.loadIndex();
            results.push(`  Accounts Count: ${idx.accounts.length}`);
            results.push(`  Current Account: ${idx.current_account_id || '(none)'}`);
        }
        catch (e) {
            results.push(`  Index Load Error: ${e.message}`);
        }
        results.push('');
        // 7. IDE database key inspection
        results.push('## 🔑 IDE Database Keys');
        try {
            const activeDbCandidate = candidates.find((c) => c.exists);
            if (activeDbCandidate) {
                const { DBManager } = require('./dbManager');
                const initSqlJs = require('sql.js');
                const SQL = await initSqlJs();
                const buffer = fs.readFileSync(activeDbCandidate.path);
                const diagDb = new SQL.Database(buffer);
                try {
                    const keyStmt = diagDb.prepare("SELECT key FROM ItemTable WHERE key LIKE '%ntigravity%' OR key LIKE '%jetski%' OR key LIKE '%oauth%' OR key LIKE '%auth%' ORDER BY key");
                    const keys = [];
                    while (keyStmt.step()) {
                        const row = keyStmt.getAsObject();
                        keys.push(String(row.key));
                    }
                    keyStmt.free();
                    if (keys.length > 0) {
                        results.push(`Found ${keys.length} relevant keys in [${activeDbCandidate.name}]:`);
                        keys.forEach(k => results.push(`  - ${k}`));
                    }
                    else {
                        results.push(`⚠️ No relevant keys found in [${activeDbCandidate.name}] database`);
                        results.push('  (This may indicate the IDE has not been logged in yet, or the DB schema has changed)');
                    }
                    // Read Auth Status
                    const authStatus = await DBManager.readAuthStatus(activeDbCandidate.path);
                    results.push(`\nAuth Status: state=${authStatus.state}, email=${authStatus.email || '(none)'}`);
                    // Read Full Token
                    const tokenInfo = await DBManager.readFullTokenInfo(activeDbCandidate.path);
                    results.push(`Token Info: ${tokenInfo ? '✅ Found (access_token: ' + tokenInfo.access_token.substring(0, 10) + '...)' : '❌ Not Found'}`);
                }
                finally {
                    diagDb.close();
                }
            }
            else {
                results.push('⚠️ Database file not found, cannot check keys');
                const expected = candidates[0]?.path || '';
                results.push(`  Expected path: ${expected}`);
            }
        }
        catch (e) {
            results.push(`❌ DB Key detection error: ${e.message}`);
        }
        results.push('');
        // Display report
        const report = results.join('\n');
        const doc = await vscode.workspace.openTextDocument({
            content: report,
            language: 'markdown'
        });
        await vscode.window.showTextDocument(doc);
        // Copy button
        const action = await vscode.window.showInformationMessage((0, i18n_1.t)('envReportGenerated'), (0, i18n_1.t)('copyReport'));
        if (action === (0, i18n_1.t)('copyReport')) {
            await vscode.env.clipboard.writeText(report);
            vscode.window.showInformationMessage((0, i18n_1.t)('reportCopied'));
        }
    });
    let refreshTokenStatsCommand = vscode.commands.registerCommand('antigravityRelay.refreshTokenStats', async () => {
        try {
            await tokenStatsManager_1.TokenStatsManager.scan();
            dashboardProvider_1.DashboardProvider.refreshTokenStats();
            vscode.window.showInformationMessage((0, i18n_1.t)('tokenStatsRefreshBtn') + ' ✓');
        }
        catch (e) {
            vscode.window.showErrorMessage(`Token stats refresh failed: ${e.message || e}`);
        }
    });
    let getAutoRotateStatusCommand = vscode.commands.registerCommand('antigravityRelay.getAutoRotateStatus', () => {
        const cfg = getAutoRotateConfig();
        const recent = pruneAutoRotateTimestamps();
        const hourlyRotationsCount = recent.length;
        const hourlyCap = cfg.maxPerHour;
        const hourlyCapReached = hourlyCap > 0 && hourlyRotationsCount >= hourlyCap;
        return {
            ...cfg,
            pending: Boolean(pendingAutoRotate),
            reasonLabel: pendingAutoRotate ? pendingAutoRotate.reasonLabel : null,
            fromAccountId: pendingAutoRotate ? pendingAutoRotate.fromAccountId : null,
            inProgress: autoRotateInProgress,
            lastRotatedAt: lastAutoRotateInfo.at,
            lastFromEmail: lastAutoRotateInfo.fromEmail,
            lastToEmail: lastAutoRotateInfo.toEmail,
            hourlyRotationsCount,
            hourlyCap,
            hourlyCapReached
        };
    });
    let importAccountsFromFolderCommand = vscode.commands.registerCommand('antigravityRelay.importAccountsFromFolder', async () => {
        const selectedUris = await vscode.window.showOpenDialog({
            canSelectFiles: false,
            canSelectFolders: true,
            canSelectMany: false,
            defaultUri: vscode.Uri.file(os.homedir()),
            openLabel: 'Select Account Pool Folder'
        });
        if (!selectedUris || selectedUris.length === 0) {
            return { imported: 0, skipped: 0, cancelled: true };
        }
        const selectedDir = selectedUris[0].fsPath;
        const candidateFiles = [];
        const excludedNames = new Set(['accounts.json', 'model_groups.json', 'token_stats_cache.json']);
        const collectJsonFiles = (dirPath, excludeMetaNames) => {
            if (!fs.existsSync(dirPath)) {
                return;
            }
            let entries = [];
            try {
                entries = fs.readdirSync(dirPath, { withFileTypes: true });
            }
            catch {
                return;
            }
            for (const entry of entries) {
                if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.json')) {
                    continue;
                }
                if (excludeMetaNames && excludedNames.has(entry.name.toLowerCase())) {
                    continue;
                }
                candidateFiles.push(path.join(dirPath, entry.name));
            }
        };
        collectJsonFiles(path.join(selectedDir, 'accounts'), false);
        collectJsonFiles(selectedDir, true);
        const index = accountManager_1.AccountManager.loadIndex();
        const existingEmails = new Set((index.accounts || [])
            .map(a => String(a.email || '').trim().toLowerCase())
            .filter(Boolean));
        const existingIds = new Set((index.accounts || [])
            .map(a => String(a.id || '').trim())
            .filter(Boolean));
        let validFiles = 0;
        let imported = 0;
        let skipped = 0;
        let firstImportedId = null;
        for (const filePath of candidateFiles) {
            let parsed;
            try {
                parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
            }
            catch {
                continue;
            }
            if (!parsed || typeof parsed !== 'object' || typeof parsed.email !== 'string') {
                continue;
            }
            const emailTrimmed = parsed.email.trim();
            const tok = parsed.token;
            if (!emailTrimmed || !tok || typeof tok !== 'object'
                || typeof tok.access_token !== 'string' || !tok.access_token.trim()
                || typeof tok.refresh_token !== 'string' || !tok.refresh_token.trim()) {
                continue;
            }
            validFiles++;
            const emailLower = emailTrimmed.toLowerCase();
            if (existingEmails.has(emailLower)) {
                skipped++;
                continue;
            }
            let accountId = (typeof parsed.id === 'string' && /^[a-zA-Z0-9._-]+$/.test(parsed.id.trim()) && !existingIds.has(parsed.id.trim()))
                ? parsed.id.trim()
                : (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).substring(2) + Date.now().toString(36));
            while (existingIds.has(accountId)) {
                accountId = crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).substring(2) + Date.now().toString(36);
            }
            const now = Date.now();
            const willActivate = !index.current_account_id && !firstImportedId;
            const sanitizedAccount = {
                id: accountId,
                email: emailTrimmed,
                name: typeof parsed.name === 'string' ? parsed.name : '',
                created_at: typeof parsed.created_at === 'number' && Number.isFinite(parsed.created_at) ? parsed.created_at : now,
                last_used: willActivate ? now : 0,
                disabled: Boolean(parsed.disabled),
                token: {
                    access_token: tok.access_token.trim(),
                    refresh_token: tok.refresh_token.trim(),
                    expiry_timestamp: typeof tok.expiry_timestamp === 'number' && Number.isFinite(tok.expiry_timestamp)
                        ? tok.expiry_timestamp
                        : Math.floor(now / 1000) + 3599,
                    email: emailTrimmed
                }
            };
            if (typeof tok.id_token === 'string' && tok.id_token.trim()) {
                sanitizedAccount.token.id_token = tok.id_token.trim();
            }
            accountManager_1.AccountManager.saveAccount(sanitizedAccount);
            existingEmails.add(emailLower);
            existingIds.add(accountId);
            if (!firstImportedId) {
                firstImportedId = accountId;
            }
            imported++;
        }
        const srcModelGroups = path.join(selectedDir, 'model_groups.json');
        const dstModelGroups = path.join(constants_1.DATA_DIR, 'model_groups.json');
        try {
            if (fs.existsSync(srcModelGroups) && !fs.existsSync(dstModelGroups)) {
                if (!fs.existsSync(constants_1.DATA_DIR)) {
                    fs.mkdirSync(constants_1.DATA_DIR, { recursive: true });
                }
                fs.copyFileSync(srcModelGroups, dstModelGroups);
            }
        }
        catch (mgErr) {
            console.warn('[Relay] Failed to copy model_groups.json during folder import:', mgErr);
        }
        if (imported > 0) {
            const freshIndex = accountManager_1.AccountManager.loadIndex();
            if (!freshIndex.current_account_id && firstImportedId) {
                freshIndex.current_account_id = firstImportedId;
            }
            accountManager_1.AccountManager.saveIndex(freshIndex);
            accountTreeProvider.refresh();
            dashboardProvider_1.DashboardProvider.refresh();
            await updateStatusBar();
            vscode.window.showInformationMessage((0, i18n_1.t)('importAccountsSuccess', imported, skipped));
        }
        else if (validFiles === 0) {
            vscode.window.showInformationMessage((0, i18n_1.t)('importAccountsInvalid'));
        }
        else {
            vscode.window.showInformationMessage((0, i18n_1.t)('importAccountsNone'));
        }
        return { imported, skipped, cancelled: false };
    });
    if (typeof vscode.window.registerWebviewPanelSerializer === 'function') {
        context.subscriptions.push(vscode.window.registerWebviewPanelSerializer(dashboardProvider_1.DashboardProvider.viewType, {
            async deserializeWebviewPanel(webviewPanel) {
                dashboardProvider_1.DashboardProvider.revive(webviewPanel, context.extensionUri);
            }
        }));
    }
    context.subscriptions.push(refreshCommand, addAccountCommand, switchAccountCommand, deleteAccountCommand, openDashboardCommand, refreshAccountCommand, refreshAllAccountsCommand, openSwitchLogsCommand, diagnoseEnvironmentCommand, refreshTokenStatsCommand, getAutoRotateStatusCommand, importAccountsFromFolderCommand);
    // --- Startup sync with IDE live login state ---
    setTimeout(async () => {
        try {
            console.log('[Relay] Checking IDE database for live login state...');
            // Wait for antigravityAuthStatus to stabilize during startup
            const activeDbPaths = getActiveDbPathsList();
            let startupSynced = false;
            for (let i = 0; i < 10; i++) {
                try {
                    const authStatus = await dbManager_1.DBManager.readAuthStatus(activeDbPaths);
                    if (authStatus.state === 'authenticated' && authStatus.email) {
                        console.log(`[Relay] Startup sync detected stable login state: ${authStatus.email}`);
                        const changed = await syncWithIdeAccount();
                        if (changed) {
                            updateStatusBar();
                        }
                        startupSynced = true;
                        break;
                    }
                    if (authStatus.state === 'logged_out') {
                        console.log('[Relay] Startup sync detected logged_out/transition state; waiting for next retry...');
                    }
                    else {
                        console.log('[Relay] Startup sync has not seen a stable login state yet; continuing to wait...');
                    }
                }
                catch (readErr) {
                    console.warn(`[Relay] Startup IDE login state read attempt ${i + 1} failed:`, readErr);
                }
                if (i < 9) {
                    await new Promise(r => setTimeout(r, 4000));
                }
            }
            if (!startupSynced) {
                console.log('[Relay] Startup sync found no stable login state; skipping initial auto-sync.');
            }
        }
        catch (e) {
            console.error('[Relay] Startup auto-sync failed:', e);
        }
    }, 8000); // Delay 8s to allow IDE initialization to complete
}
async function performOAuth() {
    return new Promise((resolve, reject) => {
        const server = http.createServer(async (req, res) => {
            const parsedUrl = url.parse(req.url || '', true);
            const pathname = parsedUrl.pathname;
            const queryObject = parsedUrl.query;
            // Ignore favicon requests
            if (pathname === '/favicon.ico') {
                res.writeHead(404);
                res.end();
                return;
            }
            // Handle OAuth callback path only
            if (pathname === '/oauth-callback') {
                if (queryObject.code) {
                    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
                    res.end(`<h1>${(0, i18n_1.t)('oauthSuccessTitle')}</h1><p>${(0, i18n_1.t)('oauthSuccessMessage')}</p><script>setTimeout(function() { window.close(); }, 2000);</script>`);
                    try {
                        const response = await (0, httpClient_1.httpPost)(constants_1.TOKEN_URL, {
                            client_id: constants_1.CLIENT_ID,
                            client_secret: constants_1.CLIENT_SECRET,
                            code: queryObject.code,
                            redirect_uri: `http://127.0.0.1:${server.address().port}/oauth-callback`,
                            grant_type: "authorization_code",
                        });
                        resolve(response.data);
                    }
                    catch (e) {
                        reject(e);
                    }
                    finally {
                        server.close();
                    }
                }
                else if (queryObject.error) {
                    res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
                    res.end(`<h1>${(0, i18n_1.t)('oauthFailedTitle')}</h1><p>${queryObject.error}</p>`);
                    server.close();
                    reject(new Error((0, i18n_1.t)('oauthFailedServiceError', queryObject.error)));
                }
            }
        });
        // Handle HTTP server bind failures (port in use, firewall, etc.)
        server.on('error', (err) => {
            console.error('[Relay] OAuth HTTP server error:', err);
            reject(new Error(`OAuth server failed to start: ${err.message}`));
        });
        server.listen(0, '127.0.0.1', async () => {
            const port = server.address().port;
            const redirectUri = `http://127.0.0.1:${port}/oauth-callback`;
            const params = new URLSearchParams({
                client_id: constants_1.CLIENT_ID,
                redirect_uri: redirectUri,
                response_type: 'code',
                scope: constants_1.OAUTH_SCOPES.join(' '),
                access_type: 'offline',
                prompt: 'consent',
                include_granted_scopes: 'true'
            });
            const authUrl = `${constants_1.AUTH_URL}?${params.toString()}`;
            const result = await vscode.window.showInformationMessage((0, i18n_1.t)('oauthProcessMessage'), { modal: true }, (0, i18n_1.t)('oauthOpenBrowser'), (0, i18n_1.t)('oauthCopyLink'));
            if (result === (0, i18n_1.t)('oauthCopyLink')) {
                await vscode.env.clipboard.writeText(authUrl);
                vscode.window.showInformationMessage((0, i18n_1.t)('oauthClipboardSuccess'));
            }
            else if (result === (0, i18n_1.t)('oauthOpenBrowser')) {
                vscode.env.openExternal(vscode.Uri.parse(authUrl));
            }
            else {
                // User cancelled; close server
                server.close();
                reject(new Error((0, i18n_1.t)('oauthUserCancelled')));
                return;
            }
        });
        setTimeout(() => {
            if (server.listening) {
                server.close();
                reject(new Error((0, i18n_1.t)('oauthTimeout')));
            }
        }, 300000);
    });
}
async function getUserInfo(accessToken) {
    const response = await (0, httpClient_1.httpGet)(constants_1.USERINFO_URL, {
        headers: { Authorization: `Bearer ${accessToken}` }
    });
    return response.data;
}
function deactivate() { }