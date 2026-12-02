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
exports.AccountManager = void 0;
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const httpClient_1 = require("./httpClient");
const constants_1 = require("./constants");
class AccountManager {
    static loadIndex() {
        let index = { accounts: [], current_account_id: null };
        if (fs.existsSync(constants_1.ACCOUNTS_INDEX_FILE)) {
            try {
                index = JSON.parse(fs.readFileSync(constants_1.ACCOUNTS_INDEX_FILE, 'utf8'));
            }
            catch (e) {
                console.error('[Relay] Failed to load account index, will rebuild from disk', e);
            }
        }
        // Self-healing: compare disk account files vs index entries.
        // If index is missing 2+ accounts present on disk, rebuild index from disk.
        try {
            if (fs.existsSync(constants_1.ACCOUNTS_DIR)) {
                const diskFiles = fs.readdirSync(constants_1.ACCOUNTS_DIR).filter((f) => f.endsWith('.json'));
                if (diskFiles.length > index.accounts.length + 1) {
                    console.warn(`[Relay] Index self-heal triggered: index=${index.accounts.length}, disk=${diskFiles.length}, rebuilding...`);
                    const rebuilt = this.rebuildIndexFromDisk(index);
                    // Persist rebuilt index to disk
                    this.saveIndex(rebuilt);
                    return rebuilt;
                }
            }
        }
        catch (healErr) {
            console.error('[Relay] Index self-heal failed, using original index', healErr);
        }
        return index;
    }
    /**
     * Rebuild index by scanning account files in accounts/.
     * Preserves original current_account_id and ui_state.
     */
    static rebuildIndexFromDisk(existingIndex) {
        const accountFiles = fs.readdirSync(constants_1.ACCOUNTS_DIR).filter((f) => f.endsWith('.json'));
        const newAccounts = [];
        for (const file of accountFiles) {
            try {
                const account = JSON.parse(fs.readFileSync(path.join(constants_1.ACCOUNTS_DIR, file), 'utf8'));
                newAccounts.push({
                    id: account.id,
                    email: account.email,
                    name: account.name || '',
                    created_at: account.created_at || 0,
                    last_used: account.last_used || 0
                });
            }
            catch (e) {
                console.warn(`[Relay] Self-heal: skipping invalid file ${file}`);
            }
        }
        // Validate current_account_id is still present
        let currentId = existingIndex.current_account_id;
        if (currentId && !newAccounts.find(a => a.id === currentId)) {
            currentId = newAccounts.length > 0 ? newAccounts[0].id : null;
        }
        console.log(`[Relay] Index self-heal complete: recovered ${newAccounts.length} accounts`);
        return {
            accounts: newAccounts,
            current_account_id: currentId,
            ui_state: existingIndex.ui_state
        };
    }
    static saveIndex(index) {
        const dir = path.dirname(constants_1.ACCOUNTS_INDEX_FILE);
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }
        // Safety check: back up old index if new count drops below 50%
        if (fs.existsSync(constants_1.ACCOUNTS_INDEX_FILE)) {
            try {
                const oldIndex = JSON.parse(fs.readFileSync(constants_1.ACCOUNTS_INDEX_FILE, 'utf8'));
                if (oldIndex.accounts.length > 2 && index.accounts.length < oldIndex.accounts.length * 0.5) {
                    const backupPath = constants_1.ACCOUNTS_INDEX_FILE + '.safety-backup';
                    fs.copyFileSync(constants_1.ACCOUNTS_INDEX_FILE, backupPath);
                    console.warn(`[Relay] Index safety backup: ${oldIndex.accounts.length} -> ${index.accounts.length}, backed up to ${backupPath}`);
                }
            }
            catch (e) {
                // Ignore read errors on previous index
            }
        }
        fs.writeFileSync(constants_1.ACCOUNTS_INDEX_FILE, JSON.stringify(index, null, 2), 'utf8');
    }
    static loadAccount(accountId) {
        const file = path.join(constants_1.ACCOUNTS_DIR, `${accountId}.json`);
        if (!fs.existsSync(file)) {
            throw new Error(`Account file not found: ${accountId}`);
        }
        return JSON.parse(fs.readFileSync(file, 'utf8'));
    }
    static saveAccount(account) {
        if (!fs.existsSync(constants_1.ACCOUNTS_DIR)) {
            fs.mkdirSync(constants_1.ACCOUNTS_DIR, { recursive: true });
        }
        const file = path.join(constants_1.ACCOUNTS_DIR, `${account.id}.json`);
        fs.writeFileSync(file, JSON.stringify(account, null, 2), 'utf8');
        // Sync summary entry in index file
        this.updateIndexSummary(account);
    }
    /**
     * Adopt and self-heal active IDE/system credentials (session token sync).
     * Automatically syncs updated Refresh Token / Access Token / loop-prevention markers to local storage.
     */
    static adoptLiveCredential(liveCred) {
        if (!liveCred.email || (!liveCred.accessToken && !liveCred.refreshToken)) {
            return { changed: false };
        }
        const targetEmail = liveCred.email.trim().toLowerCase();
        const index = this.loadIndex();
        const match = index.accounts.find(a => a.email.trim().toLowerCase() === targetEmail);
        if (!match) {
            return { changed: false };
        }
        let changed = false;
        let account;
        try {
            account = this.loadAccount(match.id);
        }
        catch (e) {
            return { changed: false };
        }
        if (!account.token) {
            account.token = {
                access_token: liveCred.accessToken,
                refresh_token: liveCred.refreshToken,
                expiry_timestamp: liveCred.expiry || Math.floor(Date.now() / 1000) + 3599,
                email: liveCred.email
            };
            changed = true;
        }
        else {
            // 1. Compare and adopt Refresh Token (resolves legacy tokens missing aicode scope)
            if (liveCred.refreshToken && liveCred.refreshToken.trim() && liveCred.refreshToken !== account.token.refresh_token) {
                console.log(`[Relay] Detected newer Refresh Token in IDE session (${targetEmail}), adopting automatically.`);
                account.token.refresh_token = liveCred.refreshToken.trim();
                this.clearQuotaCache(account.token.access_token);
                changed = true;
            }
            // 2. Compare Access Token
            if (liveCred.accessToken && liveCred.accessToken.trim() && liveCred.accessToken !== account.token.access_token) {
                this.clearQuotaCache(account.token.access_token);
                account.token.access_token = liveCred.accessToken.trim();
                changed = true;
            }
            // 3. Expiry timestamp
            if (liveCred.expiry && liveCred.expiry > 0 && Math.abs((account.token.expiry_timestamp || 0) - liveCred.expiry) > 60) {
                account.token.expiry_timestamp = liveCred.expiry;
                changed = true;
            }
            account.token.email = liveCred.email;
        }
        // 4. Native system credentials (writer_id and aicode_scope_sign_out_attempted_at)
        if (liveCred.writerId || liveCred.aicodeScopeSignOutAttemptedAt) {
            if (!account.system_credential) {
                account.system_credential = {};
            }
            if (liveCred.writerId && account.system_credential.writer_id !== liveCred.writerId) {
                account.system_credential.writer_id = liveCred.writerId;
                changed = true;
            }
            if (liveCred.aicodeScopeSignOutAttemptedAt && account.system_credential.aicode_scope_sign_out_attempted_at !== liveCred.aicodeScopeSignOutAttemptedAt) {
                account.system_credential.aicode_scope_sign_out_attempted_at = liveCred.aicodeScopeSignOutAttemptedAt;
                changed = true;
            }
        }
        if (changed) {
            account.last_used = Date.now();
            this.saveAccount(account);
            console.log(`[Relay] Adopted and synced latest IDE auth credentials: ${account.email}`);
            return { changed: true, updatedAccount: account };
        }
        return { changed: false, updatedAccount: account };
    }
    static updateIndexSummary(account) {
        try {
            const index = this.loadIndex();
            const existingIndex = index.accounts.findIndex(a => a.id === account.id);
            const summary = {
                id: account.id,
                email: account.email,
                name: account.name,
                created_at: account.created_at,
                last_used: account.last_used
            };
            if (existingIndex >= 0) {
                index.accounts[existingIndex] = summary;
            }
            else {
                index.accounts.push(summary);
            }
            this.saveIndex(index);
        }
        catch (e) {
            console.error('Failed to update index summary', e);
        }
    }
    /**
     * Silent startup reconciliation ensuring index and disk files stay 100% in sync.
     */
    static reconcileIndexAtStartup() {
        try {
            const index = this.loadIndex();
            let indexChanged = false;
            const actualFiles = new Set();
            if (fs.existsSync(constants_1.ACCOUNTS_DIR)) {
                fs.readdirSync(constants_1.ACCOUNTS_DIR)
                    .filter((f) => f.endsWith('.json'))
                    .map((f) => f.replace('.json', ''))
                    .forEach((id) => actualFiles.add(id));
            }
            // 1. Prune missing index entries
            const validAccounts = [];
            for (const account of index.accounts) {
                if (actualFiles.has(account.id)) {
                    validAccounts.push(account);
                }
                else {
                    console.log(`[Relay] Startup reconcile: removed missing index entry ${account.email}`);
                    indexChanged = true;
                }
            }
            // 2. Recover orphaned account files
            const indexedIds = new Set(validAccounts.map(a => a.id));
            for (const fileId of actualFiles) {
                if (!indexedIds.has(fileId)) {
                    try {
                        const ghostFilePath = path.join(constants_1.ACCOUNTS_DIR, `${fileId}.json`);
                        const accountObj = JSON.parse(fs.readFileSync(ghostFilePath, 'utf8'));
                        validAccounts.push({
                            id: accountObj.id,
                            email: accountObj.email,
                            name: accountObj.name || '',
                            created_at: accountObj.created_at || 0,
                            last_used: accountObj.last_used || 0
                        });
                        console.log(`[Relay] Startup reconcile: recovered orphaned account ${accountObj.email}`);
                        indexChanged = true;
                    }
                    catch (e) {
                        console.warn(`[Relay] Startup reconcile: failed to recover invalid account file ${fileId}.json`);
                    }
                }
            }
            index.accounts = validAccounts;
            if (index.current_account_id && !actualFiles.has(index.current_account_id)) {
                index.current_account_id = validAccounts.length > 0 ? validAccounts[0].id : null;
                indexChanged = true;
            }
            if (indexChanged) {
                this.saveIndex(index);
            }
        }
        catch (e) {
            console.error('[Relay] Startup reconcile failed', e);
        }
    }
    static async refreshToken(refreshToken) {
        const response = await (0, httpClient_1.httpPost)(constants_1.TOKEN_URL, {
            client_id: constants_1.CLIENT_ID,
            client_secret: constants_1.CLIENT_SECRET,
            refresh_token: refreshToken,
            grant_type: "refresh_token",
        }, { timeout: 10000 });
        if (response.status === 200) {
            return {
                accessToken: response.data.access_token,
                expiresIn: response.data.expires_in,
                idToken: response.data.id_token
            };
        }
        else {
            throw new Error(`Token refresh failed: ${response.data}`);
        }
    }
    /**
     * Check whether quota bucket is a 5-hour sliding window
     */
    static is5hBucket(bucket) {
        if (!bucket)
            return false;
        const win = (bucket.window || '').toLowerCase();
        const bid = (bucket.bucketId || '').toLowerCase();
        return win.includes('5h') || bid.includes('5h') || win.includes('hour') || bid.includes('hour');
    }
    /**
     * Check whether quota bucket is a 7-day weekly window
     */
    static isWeeklyBucket(bucket) {
        if (!bucket)
            return false;
        const win = (bucket.window || '').toLowerCase();
        const bid = (bucket.bucketId || '').toLowerCase();
        return win.includes('week') || bid.includes('week');
    }
    /**
     * Check whether time fields contain a valid reset time (filters empty placeholder buckets)
     */
    static hasValidResetTime(rawTime, formattedTime) {
        const raw = (rawTime || '').trim();
        if (raw) {
            return !isNaN(new Date(raw).getTime());
        }
        return Boolean((formattedTime || '').trim());
    }
    /**
     * Check whether a 5h bucket is valid (exists with a valid reset period)
     */
    static isValid5hBucket(bucket) {
        return this.is5hBucket(bucket) && this.hasValidResetTime(bucket?.resetTimeRaw, bucket?.resetTime);
    }
    /**
     * Match each model to its corresponding official quota group
     */
    static matchModelsToQuotaGroups(models, quotaGroups) {
        const groupModelsMap = new Map();
        if (!quotaGroups || quotaGroups.length === 0) {
            return groupModelsMap;
        }
        let claudeGroup = null;
        let geminiBaseGroup = null;
        const specialGroups = [];
        const ignoredTokens = new Set(['gemini', 'models', 'model', 'group', 'the', 'and', 'for', '4', '5', 'limit', 'weekly', '5h', 'wtu', 'bucket']);
        for (const group of quotaGroups) {
            groupModelsMap.set(group, []);
            const gname = (group.displayName || '').toLowerCase();
            const isClaude = gname.includes('claude') || gname.includes('gpt') || gname.includes('3p');
            const isGeminiBase = gname === 'gemini models' || gname === 'gemini';
            if (isClaude) {
                if (!claudeGroup)
                    claudeGroup = group;
            }
            else if (isGeminiBase) {
                if (!geminiBaseGroup)
                    geminiBaseGroup = group;
            }
            else {
                // Special standalone groups: extract distinctive tokens (e.g., argon, carbon)
                const tokens = [];
                for (const p of gname.split(/[^a-z0-9]+/)) {
                    if (p && !ignoredTokens.has(p) && !tokens.includes(p)) {
                        tokens.push(p);
                    }
                }
                for (const b of group.buckets || []) {
                    for (const bp of (b.bucketId || '').toLowerCase().split(/[^a-z0-9]+/)) {
                        if (bp && !ignoredTokens.has(bp) && !tokens.includes(bp)) {
                            tokens.push(bp);
                        }
                    }
                }
                if (tokens.length > 0) {
                    specialGroups.push({ group, tokens });
                }
                else if (gname.includes('gemini') && !geminiBaseGroup) {
                    geminiBaseGroup = group;
                }
            }
        }
        for (const model of models) {
            const nameLower = (model.name || '').toLowerCase();
            const idLower = (model.model_id || '').toLowerCase();
            const combinedLower = `${nameLower} ${idLower}`;
            const isClaudeOrGpt = combinedLower.includes('claude') || combinedLower.includes('gpt');
            let matchedGroup = null;
            // 1. Match special standalone groups first (e.g., argon, carbon)
            for (const sp of specialGroups) {
                if (sp.tokens.some(t => combinedLower.includes(t))) {
                    matchedGroup = sp.group;
                    break;
                }
            }
            // 2. Match standard groups
            if (!matchedGroup) {
                if (isClaudeOrGpt) {
                    matchedGroup = claudeGroup;
                }
                else if (nameLower.startsWith('gemini') || idLower.startsWith('gemini')) {
                    matchedGroup = geminiBaseGroup;
                }
            }
            if (matchedGroup) {
                const list = groupModelsMap.get(matchedGroup);
                if (list)
                    list.push(model);
            }
        }
        return groupModelsMap;
    }
    /**
     * Normalize quota data:
     * 1. Filter out 5h placeholder buckets missing valid resetTime;
     * 2. Fix cached snapshots falsely marked has_5h=true and restore weekly reset times;
     * 3. Backfill missing weekly bucket resetTime from matching models in the same group.
     */
    static normalizeQuotaData(quotaData) {
        const q = quotaData;
        if (!q || q.is_error || q.is_forbidden) {
            return quotaData;
        }
        const models = Array.isArray(q.models)
            ? q.models.map((m) => ({ ...m }))
            : [];
        const rawGroups = Array.isArray(q.quota_groups)
            ? q.quota_groups.map((qg) => ({
                ...qg,
                buckets: Array.isArray(qg.buckets) ? qg.buckets.map((b) => ({ ...b })) : []
            }))
            : undefined;
        if (!rawGroups || rawGroups.length === 0) {
            return {
                ...q,
                models
            };
        }
        const groupModelsMap = this.matchModelsToQuotaGroups(models, rawGroups);
        for (const group of rawGroups) {
            const hadInvalid5h = group.buckets.some(b => this.is5hBucket(b) && !this.hasValidResetTime(b.resetTimeRaw, b.resetTime));
            // Strip 5h placeholder buckets without a valid reset period
            group.buckets = group.buckets.filter(b => !this.is5hBucket(b) || this.hasValidResetTime(b.resetTimeRaw, b.resetTime));
            const valid5hBucket = group.buckets.find(b => this.isValid5hBucket(b));
            const weeklyBucket = group.buckets.find(b => this.isWeeklyBucket(b));
            const groupModels = groupModelsMap.get(group) || [];
            if (!valid5hBucket) {
                for (const model of groupModels) {
                    if (model.has_5h || hadInvalid5h) {
                        model.has_5h = false;
                        // Restore weekly_reset_time from preserved 7-day reset_time if cleared in stale cache
                        if (!this.hasValidResetTime(model.weekly_reset_time_raw, model.weekly_reset_time) &&
                            this.hasValidResetTime(model.reset_time_raw, model.reset_time)) {
                            model.weekly_reset_time = model.reset_time;
                            model.weekly_reset_time_raw = model.reset_time_raw;
                        }
                    }
                }
            }
            if (weeklyBucket && !this.hasValidResetTime(weeklyBucket.resetTimeRaw, weeklyBucket.resetTime)) {
                const fallbackModel = groupModels.find(m => this.hasValidResetTime(m.weekly_reset_time_raw, m.weekly_reset_time) ||
                    (!m.has_5h && this.hasValidResetTime(m.reset_time_raw, m.reset_time)));
                if (fallbackModel) {
                    const resolvedTime = fallbackModel.weekly_reset_time || (!fallbackModel.has_5h ? fallbackModel.reset_time : '') || '';
                    const resolvedRaw = fallbackModel.weekly_reset_time_raw || (!fallbackModel.has_5h ? fallbackModel.reset_time_raw : '') || '';
                    weeklyBucket.resetTime = resolvedTime;
                    weeklyBucket.resetTimeRaw = resolvedRaw;
                    for (const model of groupModels) {
                        if (!this.hasValidResetTime(model.weekly_reset_time_raw, model.weekly_reset_time)) {
                            model.weekly_reset_time = resolvedTime;
                            model.weekly_reset_time_raw = resolvedRaw;
                        }
                    }
                }
            }
        }
        return {
            ...quotaData,
            models,
            quota_groups: rawGroups
        };
    }
    static async fetchQuota(accessToken, projectId = null) {
        // First fetch project and tier with fallback support
        let finalProjectId = projectId;
        let tier = null;
        for (const ep of constants_1.LOAD_CODE_ASSIST_ENDPOINTS) {
            try {
                const loadRes = await (0, httpClient_1.httpPost)(ep, { metadata: { ideType: "ANTIGRAVITY" } }, {
                    headers: {
                        "Authorization": `Bearer ${accessToken}`,
                        "User-Agent": constants_1.ANTIGRAVITY_USER_AGENT,
                        "Accept": "application/json",
                        "Content-Type": "application/json"
                    },
                    timeout: 10000
                });
                if (loadRes.status === 200) {
                    finalProjectId = loadRes.data.cloudaicompanionProject || finalProjectId;
                    tier = (loadRes.data.paidTier && loadRes.data.paidTier.id) || (loadRes.data.currentTier && loadRes.data.currentTier.id);
                    break; // Success, exit loop
                }
            }
            catch (e) {
                const status = e.response?.status;
                if (status === 401) {
                    throw e;
                }
                if (status === 429 || (status && status >= 500)) {
                    console.warn(`[Relay] LoadCodeAssist failed at ${ep} with ${status}, trying next endpoint...`);
                    continue;
                }
                console.warn(`[Relay] Failed to fetch project info at ${ep}`, e.message);
                break; // Stop for other errors like 403
            }
        }
        finalProjectId = finalProjectId || "bamboo-precept-lgxtn";
        let finalResponse = null;
        let lastError = null;
        for (const ep of constants_1.QUOTA_API_ENDPOINTS) {
            try {
                const response = await (0, httpClient_1.httpPost)(ep, { project: finalProjectId }, {
                    headers: {
                        "Authorization": `Bearer ${accessToken}`,
                        "User-Agent": constants_1.ANTIGRAVITY_USER_AGENT,
                        "Accept": "application/json",
                        "Content-Type": "application/json"
                    },
                    timeout: 10000
                });
                if (response.status === 403) {
                    return { is_forbidden: true, models: [], tier };
                }
                finalResponse = response;
                break; // Success, exit loop
            }
            catch (quotaErr) {
                const status = quotaErr.response?.status;
                const statusText = quotaErr.response?.statusText || '';
                const errMsg = quotaErr.message || 'Unknown error';
                if (status === 403) {
                    return { is_forbidden: true, models: [], tier };
                }
                if (status === 401) {
                    throw quotaErr;
                }
                lastError = {
                    is_error: true,
                    error_status: status || 0,
                    error_message: status ? `HTTP ${status} ${statusText}` : errMsg,
                    models: [],
                    tier
                };
                // Fallback logic: check for 429 or 5xx
                if (status === 429 || (status && status >= 500)) {
                    console.warn(`[Relay] Quota API 429/5xx at ${ep}, falling back to next endpoint...`);
                    continue;
                }
                // For other errors (e.g., mismatch, 403), don't fallback, just return error
                console.warn(`[Relay] Quota API error at ${ep}: HTTP ${status || 'N/A'} - ${errMsg}`);
                return lastError;
            }
        }
        if (!finalResponse) {
            return lastError || { is_error: true, error_message: 'All endpoints exhausted', models: [], tier };
        }
        const modelsData = finalResponse.data.models || {};
        const agentModelSorts = Array.isArray(finalResponse.data.agentModelSorts) ? finalResponse.data.agentModelSorts : [];
        const activeModelIds = new Set();
        for (const sort of agentModelSorts) {
            if (sort && Array.isArray(sort.groups)) {
                for (const grp of sort.groups) {
                    if (grp && Array.isArray(grp.modelIds)) {
                        for (const id of grp.modelIds) {
                            if (typeof id === 'string' && id.trim()) {
                                activeModelIds.add(id.trim());
                            }
                        }
                    }
                }
            }
        }
        const rawGroupedModels = finalResponse.data.groupedModels;
        const groupedModels = (rawGroupedModels && typeof rawGroupedModels === 'object' && !Array.isArray(rawGroupedModels))
            ? rawGroupedModels
            : {};
        const groupedEntries = Object.entries(groupedModels).sort((a, b) => b[0].length - a[0].length);
        const defaultThinkingSuffixRe = /^(low|medium|high|xhigh|minimal|none|thinking|thinking-(low|medium|high|xhigh)|tiered-(low|medium|high|xhigh)|sonar)$/;
        const matchesGroupedVariant = (modelName, baseId, gMeta) => {
            if (modelName === baseId) {
                return true;
            }
            if (!modelName.startsWith(baseId + '-')) {
                return false;
            }
            const suffix = modelName.slice(baseId.length + 1).toLowerCase();
            if (defaultThinkingSuffixRe.test(suffix)) {
                return true;
            }
            const levels = gMeta && Array.isArray(gMeta.supportedThinkingLevels) ? gMeta.supportedThinkingLevels : [];
            for (const lvl of levels) {
                const rawLvl = typeof lvl === 'string'
                    ? lvl
                    : (lvl && (lvl.suffix || lvl.id || lvl.name || lvl.level || '')) || '';
                const normLvl = String(rawLvl).toLowerCase().replace(/^thinking_level_/, '').replace(/_/g, '-').trim();
                if (normLvl && (suffix === normLvl || suffix === `thinking-${normLvl}`)) {
                    return true;
                }
            }
            return false;
        };
        const formatLocalReset = (rawResetTime) => {
            if (!rawResetTime) {
                return '';
            }
            try {
                const resetDate = new Date(rawResetTime);
                return resetDate.toLocaleString('en-US', {
                    month: '2-digit',
                    day: '2-digit',
                    hour: '2-digit',
                    minute: '2-digit',
                    hour12: false
                });
            }
            catch (e) {
                return rawResetTime; // Fallback to raw string on parse/format failure
            }
        };
        const collapsedMap = new Map();
        const models = [];
        for (const [name, info] of Object.entries(modelsData)) {
            const modelInfo = info || {};
            // Filter out disabled or unavailable placeholder models (e.g., gemini-4-carbon-disabled, tagTitle: Unavailable)
            if (modelInfo.disabled || name.toLowerCase().endsWith('-disabled') || modelInfo.tagTitle === 'Unavailable') {
                continue;
            }
            const quotaInfo = modelInfo.quotaInfo || {};
            // Valid active models must have a valid resetTime
            if (!quotaInfo.resetTime) {
                continue;
            }
            // When agentModelSorts provides active model IDs, filter out stale/inactive aliases
            if (activeModelIds.size > 0 && !activeModelIds.has(name)) {
                continue;
            }
            const percentage = Math.round((quotaInfo.remainingFraction || 0) * 100);
            const resetTimeRaw = quotaInfo.resetTime || "";
            const localResetTime = formatLocalReset(resetTimeRaw);
            let matchedBase = null;
            for (const [baseId, gMeta] of groupedEntries) {
                if (matchesGroupedVariant(name, baseId, gMeta)) {
                    matchedBase = [baseId, gMeta];
                    break;
                }
            }
            if (matchedBase) {
                const [baseId, gMeta] = matchedBase;
                const displayName = (gMeta && gMeta.displayName) || baseId;
                const existing = collapsedMap.get(baseId);
                if (!existing) {
                    const entry = {
                        name: displayName,
                        model_id: baseId,
                        percentage,
                        reset_time: localResetTime,
                        reset_time_raw: resetTimeRaw
                    };
                    collapsedMap.set(baseId, entry);
                    models.push(entry);
                }
                else if (percentage < existing.percentage) {
                    existing.percentage = percentage;
                    existing.reset_time = localResetTime;
                    existing.reset_time_raw = resetTimeRaw;
                }
            }
            else {
                models.push({
                    name: modelInfo.displayName || name,
                    model_id: name,
                    percentage,
                    reset_time: localResetTime,
                    reset_time_raw: resetTimeRaw
                });
            }
        }
        models.sort((a, b) => a.name.localeCompare(b.name));
        // Best-effort: fetch grouped quota summary (5h + weekly)
        let quotaGroups = null;
        try {
            quotaGroups = await AccountManager.fetchQuotaSummary(accessToken, finalProjectId);
        }
        catch (e) {
            if (e.response?.status === 401) {
                throw e;
            }
            console.warn('[Relay] Failed to fetch quota summary, continuing with basic models', e.message || e);
        }
        // Fusion rule: bind 5h sliding and weekly quota buckets to each matching model
        if (quotaGroups && quotaGroups.length > 0) {
            const groupModelsMap = AccountManager.matchModelsToQuotaGroups(models, quotaGroups);
            for (const [matchedGroup, groupModels] of groupModelsMap.entries()) {
                // 1. Find valid 5h sliding bucket
                const bucket5h = matchedGroup.buckets.find(b => AccountManager.isValid5hBucket(b));
                // 2. Find weekly quota bucket
                const bucketWeekly = matchedGroup.buckets.find(b => AccountManager.isWeeklyBucket(b));
                for (const model of groupModels) {
                    const baseResetTime = model.reset_time;
                    const baseResetTimeRaw = model.reset_time_raw;
                    if (bucket5h) {
                        model.has_5h = true;
                        model.percentage = bucket5h.percentage;
                        model.reset_time = bucket5h.resetTime;
                        model.reset_time_raw = bucket5h.resetTimeRaw;
                    }
                    else {
                        model.has_5h = false;
                    }
                    if (bucketWeekly) {
                        model.has_weekly = true;
                        model.weekly_percentage = bucketWeekly.percentage;
                        model.weekly_reset_time = bucketWeekly.resetTime || baseResetTime;
                        model.weekly_reset_time_raw = bucketWeekly.resetTimeRaw || baseResetTimeRaw;
                    }
                    else {
                        // Fallback to base quota values when no weekly bucket is present
                        model.has_weekly = true;
                        model.weekly_percentage = model.percentage;
                        model.weekly_reset_time = baseResetTime;
                        model.weekly_reset_time_raw = baseResetTimeRaw;
                    }
                }
            }
        }
        else {
            // Without quotaGroups, use base model quota as weekly fallback
            for (const model of models) {
                model.has_5h = false;
                model.has_weekly = true;
                model.weekly_percentage = model.percentage;
                model.weekly_reset_time = model.reset_time;
                model.weekly_reset_time_raw = model.reset_time_raw;
            }
        }
        return AccountManager.normalizeQuotaData({ is_forbidden: false, models, tier, quota_groups: quotaGroups || undefined });
    }
    /**
     * Fetch grouped quota summary (5h sliding window + weekly buckets) with Sandbox -> Daily -> Prod fallback
     */
    static async fetchQuotaSummary(accessToken, projectId = null) {
        const payload = projectId ? { project: projectId } : {};
        for (const ep of constants_1.QUOTA_SUMMARY_ENDPOINTS) {
            try {
                const res = await (0, httpClient_1.httpPost)(ep, payload, {
                    headers: {
                        "Authorization": `Bearer ${accessToken}`,
                        "User-Agent": constants_1.ANTIGRAVITY_USER_AGENT,
                        "Accept": "application/json",
                        "Content-Type": "application/json"
                    },
                    timeout: 10000
                });
                if (res.status === 200 && res.data && Array.isArray(res.data.groups)) {
                    const groups = res.data.groups.map((g) => ({
                        displayName: g.displayName || '',
                        description: g.description || undefined,
                        buckets: (g.buckets || []).map((b) => {
                            const remainingFraction = typeof b.remainingFraction === 'number' ? b.remainingFraction : 0;
                            let localResetTime = '';
                            if (b.resetTime) {
                                try {
                                    const resetDate = new Date(b.resetTime);
                                    localResetTime = resetDate.toLocaleString('en-US', {
                                        month: '2-digit',
                                        day: '2-digit',
                                        hour: '2-digit',
                                        minute: '2-digit',
                                        hour12: false
                                    });
                                }
                                catch {
                                    localResetTime = b.resetTime;
                                }
                            }
                            return {
                                bucketId: b.bucketId || '',
                                window: b.window || '',
                                remainingFraction,
                                percentage: Math.round(remainingFraction * 100),
                                resetTime: localResetTime,
                                resetTimeRaw: b.resetTime || '',
                                displayName: b.displayName || undefined,
                                description: b.description || undefined
                            };
                        }).filter((b) => !AccountManager.is5hBucket(b) || AccountManager.hasValidResetTime(b.resetTimeRaw, b.resetTime))
                    }));
                    return groups;
                }
            }
            catch (e) {
                const status = e.response?.status;
                if (status === 401) {
                    throw e;
                }
                if (status === 429 || (status && status >= 500)) {
                    console.warn(`[Relay] QuotaSummary failed at ${ep} with ${status}, falling back...`);
                    continue;
                }
                console.warn(`[Relay] QuotaSummary request error at ${ep}: HTTP ${status || 'N/A'} - ${e.message}`);
                break;
            }
        }
        return null;
    }
    /**
     * Fetch quota with in-memory TTL cache to avoid duplicate requests across StatusBar/Dashboard/TreeView.
     */
    static async fetchQuotaCached(accessToken, projectId = null) {
        const cacheKey = accessToken.substring(0, 32);
        const cached = this._quotaCache.get(cacheKey);
        if (cached && (Date.now() - cached.timestamp) < this._CACHE_TTL) {
            return cached.data;
        }
        const data = await this.fetchQuota(accessToken, projectId);
        if (!data.is_error) {
            this._quotaCache.set(cacheKey, { data, timestamp: Date.now() });
        }
        return data;
    }
    /**
     * Read quota strictly from in-memory cache without issuing network requests.
     * Used by Dashboard on initial open for instant rendering; returns null if absent.
     */
    static getQuotaFromCache(accessToken) {
        const cacheKey = accessToken.substring(0, 32);
        const cached = this._quotaCache.get(cacheKey);
        return cached ? cached.data : null;
    }
    /**
     * Get account quota from in-memory cache or persisted disk snapshot.
     */
    static getQuota(account) {
        if (account.token?.access_token) {
            const memQuota = this.getQuotaFromCache(account.token.access_token);
            if (memQuota) {
                return memQuota;
            }
        }
        if (account.cached_quota?.data) {
            const normalized = this.normalizeQuotaData(account.cached_quota.data);
            // Backfill in-memory cache for fast subsequent reuse
            if (account.token?.access_token) {
                const cacheKey = account.token.access_token.substring(0, 32);
                this._quotaCache.set(cacheKey, {
                    data: normalized,
                    timestamp: account.cached_quota.fetched_at || Date.now()
                });
            }
            return normalized;
        }
        return null;
    }
    /**
     * Parse reset timestamp (ISO string or epoch ms) into positive ms, or null if invalid.
     */
    static parseResetTimeMs(rawTime) {
        if (typeof rawTime === 'number') {
            return Number.isFinite(rawTime) && rawTime > 0 ? rawTime : null;
        }
        if (typeof rawTime === 'string') {
            const s = rawTime.trim();
            if (!s) {
                return null;
            }
            if (/^\d+$/.test(s)) {
                const n = Number(s);
                return Number.isFinite(n) && n > 0 ? n : null;
            }
            const ms = Date.parse(s);
            return Number.isFinite(ms) && ms > 0 ? ms : null;
        }
        return null;
    }
    /**
     * Build a normalized relay quota summary across claude, gemini, and all buckets.
     */
    static buildRelaySummary(quotaData) {
        if (!quotaData || quotaData.is_error) {
            return null;
        }
        if (quotaData.is_forbidden) {
            return {
                is_forbidden: true,
                min_effective_pct: 0,
                blocking_reset_at: 0,
                earliest_reset_at: 0,
                groups: {}
            };
        }
        const q = this.normalizeQuotaData(quotaData);
        const now = Date.now();
        const futureResets = [];
        const recordReset = (ms) => {
            if (ms && ms > now) {
                futureResets.push(ms);
            }
        };
        const summarizeItems = (items) => {
            if (!items || items.length === 0) {
                return null;
            }
            let minEff = Infinity;
            let blockingResetAtMs = 0;
            let min5h = null;
            let reset5hAtMs = null;
            let minWeekly = null;
            let resetWeeklyAtMs = null;
            for (const item of items) {
                if (item.has5h && typeof item.pct5h === 'number') {
                    if (min5h === null || item.pct5h < min5h) {
                        min5h = item.pct5h;
                        reset5hAtMs = item.reset5hAtMs || null;
                    }
                    else if (item.pct5h === min5h && item.reset5hAtMs && (!reset5hAtMs || item.reset5hAtMs < reset5hAtMs)) {
                        reset5hAtMs = item.reset5hAtMs;
                    }
                }
                if (typeof item.pctWeekly === 'number') {
                    if (minWeekly === null || item.pctWeekly < minWeekly) {
                        minWeekly = item.pctWeekly;
                        resetWeeklyAtMs = item.resetWeeklyAtMs || null;
                    }
                    else if (item.pctWeekly === minWeekly && item.resetWeeklyAtMs && (!resetWeeklyAtMs || item.resetWeeklyAtMs < resetWeeklyAtMs)) {
                        resetWeeklyAtMs = item.resetWeeklyAtMs;
                    }
                }
                if (item.effectivePct < minEff) {
                    minEff = item.effectivePct;
                    blockingResetAtMs = item.blockingResetAtMs || 0;
                }
                else if (item.effectivePct === minEff && item.blockingResetAtMs > 0 && (blockingResetAtMs === 0 || item.blockingResetAtMs < blockingResetAtMs)) {
                    blockingResetAtMs = item.blockingResetAtMs;
                }
            }
            return {
                min_effective_pct: minEff === Infinity ? 0 : minEff,
                pct5h: min5h,
                reset5hAtMs,
                pctWeekly: minWeekly,
                resetWeeklyAtMs,
                blockingResetAtMs
            };
        };
        const claudeItems = [];
        const geminiBaseGroupItems = [];
        const geminiAllGroupItems = [];
        const allItems = [];
        const rawGroups = Array.isArray(q.quota_groups) ? q.quota_groups : [];
        for (const qg of rawGroups) {
            const dname = (qg.displayName || '').toLowerCase();
            const buckets = Array.isArray(qg.buckets) ? qg.buckets : [];
            const b5h = buckets.find(b => this.isValid5hBucket(b));
            const bW = buckets.find(b => this.isWeeklyBucket(b));
            const has5h = Boolean(b5h);
            const pct5h = b5h && typeof b5h.percentage === 'number' ? b5h.percentage : null;
            const reset5hAtMs = b5h ? this.parseResetTimeMs(b5h.resetTimeRaw || b5h.resetTime) : null;
            const pctWeekly = bW && typeof bW.percentage === 'number' ? bW.percentage : null;
            const resetWeeklyAtMs = bW ? this.parseResetTimeMs(bW.resetTimeRaw || bW.resetTime) : null;
            recordReset(reset5hAtMs);
            recordReset(resetWeeklyAtMs);
            const effectivePct = has5h ? Math.min(pct5h ?? 100, pctWeekly ?? 100) : (pctWeekly ?? 0);
            const blockingResetAtMs = (has5h && (pct5h ?? 100) <= (pctWeekly ?? 100))
                ? (reset5hAtMs || resetWeeklyAtMs || 0)
                : (resetWeeklyAtMs || reset5hAtMs || 0);
            const item = { has5h, pct5h, reset5hAtMs, pctWeekly, resetWeeklyAtMs, effectivePct, blockingResetAtMs };
            allItems.push(item);
            if (dname.includes('claude') || dname.includes('gpt') || dname.includes('3p')) {
                claudeItems.push(item);
            }
            else if (dname === 'gemini models' || dname === 'gemini') {
                geminiBaseGroupItems.push(item);
                geminiAllGroupItems.push(item);
            }
            else if (dname.includes('gemini')) {
                geminiAllGroupItems.push(item);
            }
        }
        const claudeModels = [];
        const geminiModels = [];
        const rawModels = Array.isArray(q.models) ? q.models : [];
        for (const m of rawModels) {
            const mHas5h = Boolean(m.has_5h);
            const mPct5h = mHas5h && typeof m.percentage === 'number' ? m.percentage : null;
            const mReset5hMs = mHas5h ? this.parseResetTimeMs(m.reset_time_raw || m.reset_time) : null;
            const mHasWeekly = m.has_weekly !== false;
            const mPctWeekly = mHasWeekly && typeof m.weekly_percentage === 'number'
                ? m.weekly_percentage
                : (!mHas5h && typeof m.percentage === 'number' ? m.percentage : null);
            const mResetWeeklyMs = this.parseResetTimeMs(m.weekly_reset_time_raw || m.weekly_reset_time || (!mHas5h ? (m.reset_time_raw || m.reset_time) : ''));
            recordReset(mReset5hMs);
            recordReset(mResetWeeklyMs);
            const effectivePct = mHas5h ? Math.min(mPct5h ?? 100, mPctWeekly ?? 100) : (mPctWeekly ?? 0);
            const blockingResetAtMs = (mHas5h && (mPct5h ?? 100) <= (mPctWeekly ?? 100))
                ? (mReset5hMs || mResetWeeklyMs || 0)
                : (mResetWeeklyMs || mReset5hMs || 0);
            const item = {
                has5h: mHas5h,
                pct5h: mPct5h,
                reset5hAtMs: mReset5hMs,
                pctWeekly: mPctWeekly,
                resetWeeklyAtMs: mResetWeeklyMs,
                effectivePct,
                blockingResetAtMs
            };
            allItems.push(item);
            const mname = `${m.name || ''} ${m.model_id || ''}`.toLowerCase();
            if (mname.includes('claude') || mname.includes('gpt')) {
                claudeModels.push(item);
            }
            else if (mname.includes('gemini')) {
                geminiModels.push(item);
            }
        }
        const geminiGroupSource = geminiBaseGroupItems.length > 0 ? geminiBaseGroupItems : geminiAllGroupItems;
        const geminiItems = geminiBaseGroupItems.length > 0
            ? geminiBaseGroupItems
            : [...geminiGroupSource, ...geminiModels];
        const claudeAllItems = [...claudeItems, ...claudeModels];
        const allSummary = summarizeItems(allItems) || {
            min_effective_pct: 0,
            pct5h: null,
            reset5hAtMs: null,
            pctWeekly: null,
            resetWeeklyAtMs: null,
            blockingResetAtMs: 0
        };
        const groups = { all: allSummary };
        const claudeSummary = summarizeItems(claudeAllItems);
        if (claudeSummary) {
            groups.claude = claudeSummary;
        }
        const geminiSummary = summarizeItems(geminiItems);
        if (geminiSummary) {
            groups.gemini = geminiSummary;
        }
        return {
            is_forbidden: false,
            min_effective_pct: allSummary.min_effective_pct,
            blocking_reset_at: allSummary.blockingResetAtMs,
            earliest_reset_at: futureResets.length > 0 ? Math.min(...futureResets) : 0,
            groups
        };
    }
    /**
     * Persist latest quota snapshot to the account file on disk.
     */
    static saveAccountQuota(accountId, quotaData) {
        if (!quotaData || quotaData.is_error) {
            return;
        }
        try {
            const account = this.loadAccount(accountId);
            account.cached_quota = {
                data: quotaData,
                fetched_at: Date.now(),
                relay_summary: this.buildRelaySummary(quotaData)
            };
            this.saveAccount(account);
        }
        catch (e) {
            console.error(`[Relay] Failed to save cached quota for ${accountId}:`, e);
        }
    }
    /**
     * Return cached relay summary, computing it on the fly for older cached account files.
     */
    static getAccountRelaySummary(account) {
        if (!account || !account.cached_quota) {
            return null;
        }
        if (account.cached_quota.relay_summary) {
            return account.cached_quota.relay_summary;
        }
        if (account.cached_quota.data) {
            return this.buildRelaySummary(account.cached_quota.data);
        }
        return null;
    }
    /** Clear quota cache for a specific accessToken, or clear all if omitted */
    static clearQuotaCache(accessToken) {
        if (accessToken) {
            const cacheKey = accessToken.substring(0, 32);
            this._quotaCache.delete(cacheKey);
        }
        else {
            this._quotaCache.clear();
        }
    }
    static deleteAccount(accountId) {
        const index = this.loadIndex();
        // Remove from index
        const originalLength = index.accounts.length;
        index.accounts = index.accounts.filter(acc => acc.id !== accountId);
        if (index.accounts.length === originalLength) {
            console.warn(`Account ${accountId} not found in index.`);
        }
        // Handle current account deletion
        if (index.current_account_id === accountId) {
            index.current_account_id = index.accounts.length > 0 ? index.accounts[0].id : null;
        }
        this.saveIndex(index);
        // Delete file
        const file = path.join(constants_1.ACCOUNTS_DIR, `${accountId}.json`);
        if (fs.existsSync(file)) {
            try {
                fs.unlinkSync(file);
            }
            catch (e) {
                console.error(`Failed to delete account file: ${file}`, e);
            }
        }
    }
}
exports.AccountManager = AccountManager;
// --- Quota cache layer ---
AccountManager._quotaCache = new Map();
AccountManager._CACHE_TTL = 15 * 1000; // 15s TTL