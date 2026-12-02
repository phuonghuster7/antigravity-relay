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
exports.TokenStatsManager = void 0;
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const readline = __importStar(require("readline"));
// eslint-disable-next-line @typescript-eslint/no-var-requires
const initSqlJs = require('sql.js');
const constants_1 = require("./constants");
// sql.js WASM singleton
let sqlJsPromise = null;
function getSqlJs() {
    if (!sqlJsPromise) {
        sqlJsPromise = initSqlJs();
    }
    return sqlJsPromise;
}
class TokenStatsManager {
    /**
     * Load persisted local cache
     */
    static async loadCache() {
        if (this._cache) {
            return this._cache;
        }
        try {
            if (fs.existsSync(constants_1.TOKEN_CACHE_FILE)) {
                const content = await fs.promises.readFile(constants_1.TOKEN_CACHE_FILE, 'utf-8');
                const parsed = JSON.parse(content);
                if (parsed && parsed.version === 4) {
                    this._cache = parsed;
                    return this._cache;
                }
            }
        }
        catch (err) {
            console.warn('[TokenStatsManager] Failed to read cache, rebuilding:', err);
        }
        this._cache = {
            version: 4,
            lastSummariesDbMtime: 0,
            summaries: {},
            conversations: {}
        };
        return this._cache;
    }
    /**
     * Persist cache to disk
     */
    static async saveCache() {
        if (!this._cache) {
            return;
        }
        try {
            const dir = path.dirname(constants_1.TOKEN_CACHE_FILE);
            if (!fs.existsSync(dir)) {
                await fs.promises.mkdir(dir, { recursive: true });
            }
            const tmpFile = `${constants_1.TOKEN_CACHE_FILE}.tmp.${Date.now()}`;
            await fs.promises.writeFile(tmpFile, JSON.stringify(this._cache, null, 2), 'utf-8');
            await fs.promises.rename(tmpFile, constants_1.TOKEN_CACHE_FILE);
        }
        catch (err) {
            console.error('[TokenStatsManager] Failed to write cache:', err);
        }
    }
    /**
     * Sync conversation_summaries.db for session titles and workspaces
     */
    static async syncSummariesDb(dataDir, cache) {
        const dbPath = path.join(dataDir, 'conversation_summaries.db');
        if (!fs.existsSync(dbPath)) {
            return;
        }
        try {
            const stat = await fs.promises.stat(dbPath);
            if (stat.mtimeMs <= cache.lastSummariesDbMtime && Object.keys(cache.summaries).length > 0) {
                return; // Unchanged, reuse cache
            }
            const SQL = await getSqlJs();
            const buffer = await fs.promises.readFile(dbPath);
            const db = new SQL.Database(buffer);
            const results = db.exec('SELECT conversation_id, title, workspace_uris, last_modified_time FROM conversation_summaries');
            if (results && results.length > 0 && results[0].values) {
                const values = results[0].values;
                for (const row of values) {
                    const id = String(row[0]);
                    const title = String(row[1] || id.slice(0, 8));
                    const wsUri = row[2] ? String(row[2]) : '';
                    const lastModified = Number(row[3]) || 0;
                    cache.summaries[id] = {
                        title,
                        workspaceUri: wsUri,
                        lastModifiedTime: lastModified
                    };
                }
            }
            db.close();
            cache.lastSummariesDbMtime = stat.mtimeMs;
        }
        catch (err) {
            console.warn('[TokenStatsManager] Failed to read conversation_summaries.db (locked or corrupted):', err);
        }
    }
    /**
     * Convert ISO 8601 UTC string to local YYYY-MM-DD
     */
    static toLocalDateString(isoDateStr) {
        try {
            const d = new Date(isoDateStr);
            if (isNaN(d.getTime())) {
                return new Date().toISOString().slice(0, 10);
            }
            const year = d.getFullYear();
            const month = String(d.getMonth() + 1).padStart(2, '0');
            const day = String(d.getDate()).padStart(2, '0');
            return `${year}-${month}-${day}`;
        }
        catch {
            return new Date().toISOString().slice(0, 10);
        }
    }
    /**
     * Incrementally parse a single transcript.jsonl file
     */
    static async scanTranscriptIncremental(filePath, convId, cache) {
        let stat;
        try {
            stat = await fs.promises.stat(filePath);
        }
        catch {
            return;
        }
        let conv = cache.conversations[convId];
        if (!conv) {
            conv = {
                conversationId: convId,
                title: cache.summaries[convId]?.title || convId.slice(0, 8),
                workspaceUri: cache.summaries[convId]?.workspaceUri || '',
                currentModel: 'Gemini 3.8 Flash (Medium)',
                lastMtimeMs: 0,
                lastByteOffset: 0,
                stepCount: 0,
                inputTokens: 0,
                cacheReadTokens: 0,
                outputTokens: 0,
                dailyUsage: {}
            };
            cache.conversations[convId] = conv;
        }
        else {
            if (!conv.currentModel) {
                conv.currentModel = 'Gemini 3.8 Flash (Medium)';
            }
            // Sync latest title and workspace
            if (cache.summaries[convId]?.title) {
                conv.title = cache.summaries[convId].title;
            }
            if (cache.summaries[convId]?.workspaceUri) {
                conv.workspaceUri = cache.summaries[convId].workspaceUri;
            }
        }
        // Reset offset if file was truncated or recreated
        if (stat.size < conv.lastByteOffset) {
            conv.lastByteOffset = 0;
            conv.stepCount = 0;
            conv.inputTokens = 0;
            conv.cacheReadTokens = 0;
            conv.outputTokens = 0;
            conv.dailyUsage = {};
        }
        // Skip if unchanged
        if (stat.mtimeMs === conv.lastMtimeMs && stat.size === conv.lastByteOffset) {
            return;
        }
        // Read incrementally from lastByteOffset
        const startOffset = conv.lastByteOffset;
        let bytesReadCount = 0;
        await new Promise((resolve) => {
            const stream = fs.createReadStream(filePath, {
                start: startOffset,
                encoding: 'utf-8',
                flags: 'r'
            });
            const rl = readline.createInterface({
                input: stream,
                crlfDelay: Infinity
            });
            rl.on('line', (line) => {
                // Track model selection changes
                if (line.includes('Model Selection')) {
                    const m = line.match(/The user changed setting `Model Selection` from .*? to (.*?)(?:\.\s*No need|<\/USER_SETTINGS_CHANGE>|\.\n|\.$)/);
                    if (m && m[1]) {
                        conv.currentModel = m[1].trim();
                    }
                }
                // Accumulate actual byte length (including newline)
                const lineBytes = Buffer.byteLength(line, 'utf-8') + 1;
                bytesReadCount += lineBytes;
                if (!line.includes('input_tokens')) {
                    return;
                }
                try {
                    const data = JSON.parse(line);
                    if (data && typeof data.input_tokens === 'number') {
                        const inTok = Number(data.input_tokens) || 0;
                        const cacheTok = Number(data.cache_read_tokens) || 0;
                        const outTok = Number(data.output_tokens) || 0;
                        const dateStr = TokenStatsManager.toLocalDateString(data.created_at);
                        const dt = new Date(data.created_at);
                        const hour = !isNaN(dt.getTime()) ? dt.getHours() : 0;
                        conv.stepCount += 1;
                        conv.inputTokens += inTok;
                        conv.cacheReadTokens += cacheTok;
                        conv.outputTokens += outTok;
                        if (!conv.dailyUsage[dateStr]) {
                            conv.dailyUsage[dateStr] = {
                                date: dateStr,
                                inputTokens: 0,
                                cacheReadTokens: 0,
                                outputTokens: 0,
                                totalTokens: 0,
                                stepCount: 0,
                                hourlyUsage: {},
                                models: {}
                            };
                        }
                        const dItem = conv.dailyUsage[dateStr];
                        dItem.inputTokens += inTok;
                        dItem.cacheReadTokens += cacheTok;
                        dItem.outputTokens += outTok;
                        dItem.totalTokens += inTok + outTok;
                        dItem.stepCount += 1;
                        // Accumulate daily per-model breakdown
                        const curModel = conv.currentModel || 'Gemini 3.8 Flash (Medium)';
                        if (!dItem.models) {
                            dItem.models = {};
                        }
                        if (!dItem.models[curModel]) {
                            dItem.models[curModel] = {
                                inputTokens: 0,
                                outputTokens: 0,
                                cacheReadTokens: 0,
                                totalTokens: 0,
                                billedTokens: 0,
                                stepCount: 0
                            };
                        }
                        const mUsage = dItem.models[curModel];
                        mUsage.inputTokens += inTok;
                        mUsage.outputTokens += outTok;
                        mUsage.cacheReadTokens += cacheTok;
                        mUsage.billedTokens = (mUsage.billedTokens || 0) + inTok + outTok;
                        mUsage.totalTokens = (mUsage.totalTokens || 0) + inTok + outTok + cacheTok;
                        mUsage.stepCount += 1;
                        if (!dItem.hourlyUsage) {
                            dItem.hourlyUsage = {};
                        }
                        if (!dItem.hourlyUsage[hour]) {
                            const nextH = (hour + 1) % 24;
                            dItem.hourlyUsage[hour] = {
                                hour,
                                label: String(hour).padStart(2, '0') + ':00',
                                subLabel: String(hour).padStart(2, '0') + ':00 - ' + String(nextH).padStart(2, '0') + ':00',
                                inputTokens: 0,
                                cacheReadTokens: 0,
                                outputTokens: 0,
                                totalTokens: 0,
                                stepCount: 0
                            };
                        }
                        const hItem = dItem.hourlyUsage[hour];
                        hItem.inputTokens += inTok;
                        hItem.cacheReadTokens += cacheTok;
                        hItem.outputTokens += outTok;
                        hItem.totalTokens += inTok + outTok;
                        hItem.stepCount += 1;
                    }
                }
                catch {
                    // Ignore partial or malformed lines
                }
            });
            rl.on('close', () => {
                resolve();
            });
            stream.on('error', (err) => {
                console.warn(`[TokenStatsManager] Error reading log stream [${convId}]:`, err);
                resolve();
            });
        });
        conv.lastByteOffset = Math.min(startOffset + bytesReadCount, stat.size);
        conv.lastMtimeMs = stat.mtimeMs;
    }
    /**
     * Run full/incremental scan and persist latest stats
     */
    static async scan(overrideDataDir) {
        if (this._isScanning) {
            return this.loadCache();
        }
        this._isScanning = true;
        try {
            const dataDir = (0, constants_1.getAntigravityDataDir)(overrideDataDir);
            const brainDir = path.join(dataDir, 'brain');
            const cache = await this.loadCache();
            // 1. Sync session titles and workspaces
            await this.syncSummariesDb(dataDir, cache);
            // 2. Check brain directory
            if (!fs.existsSync(brainDir)) {
                return cache;
            }
            const entries = await fs.promises.readdir(brainDir, { withFileTypes: true });
            const convDirs = entries.filter(e => e.isDirectory()).map(e => e.name);
            // 3. Scan each session incrementally
            for (const convId of convDirs) {
                const transcriptPath = path.join(brainDir, convId, '.system_generated', 'logs', 'transcript.jsonl');
                await this.scanTranscriptIncremental(transcriptPath, convId, cache);
            }
            // 4. Persist cache
            await this.saveCache();
            return cache;
        }
        finally {
            this._isScanning = false;
        }
    }
    /**
     * Resolve workspace URI to project display name
     */
    static resolveProjectName(workspaceUri) {
        if (!workspaceUri) {
            return 'Global / Scratch';
        }
        try {
            let firstUri = workspaceUri;
            if (workspaceUri.trim().startsWith('[')) {
                const parsedUris = JSON.parse(workspaceUri);
                if (Array.isArray(parsedUris) && parsedUris.length > 0) {
                    firstUri = parsedUris[0];
                }
            }
            const cleanPath = decodeURIComponent(firstUri.replace(/^file:\/\/\/?/, '')).replace(/[\\/]+$/, '');
            return path.basename(cleanPath) || firstUri;
        }
        catch {
            return workspaceUri;
        }
    }
    /**
     * Calculate cache hit rate (%)
     */
    static calcHitRate(cacheRead, input) {
        const sum = cacheRead + input;
        return sum > 0 ? Math.round((cacheRead / sum) * 1000) / 10 : 0;
    }
    /**
     * Build local date set for the given time range
     */
    static buildTargetDates(timeRange, now, todayStr, yesterdayStr) {
        const targetDates = new Set();
        if (timeRange === 'today') {
            targetDates.add(todayStr);
        }
        else if (timeRange === 'yesterday') {
            targetDates.add(yesterdayStr);
        }
        else {
            const daysLimit = timeRange === '7d' ? 7 : 30;
            for (let i = 0; i < daysLimit; i++) {
                const d = new Date(now);
                d.setDate(now.getDate() - i);
                targetDates.add(this.toLocalDateString(d.toISOString()));
            }
        }
        return targetDates;
    }
    /**
     * Aggregate model, project, and session breakdowns over target date sets.
     * @param modelDates Target dates for model breakdown
     * @param breakdownDates Target dates for project/session breakdown, or null for All Time
     */
    static aggregatePeriodBreakdowns(conversations, modelDates, breakdownDates) {
        const projectMap = {};
        const convAggList = [];
        const modelAggMap = {};
        let totalEffectiveGross = 0;
        let totalModelGross = 0;
        const isAllTimeBreakdown = breakdownDates === null;
        for (const [convId, conv] of Object.entries(conversations)) {
            const projName = this.resolveProjectName(conv.workspaceUri);
            let convIn = isAllTimeBreakdown ? (conv.inputTokens || 0) : 0;
            let convOut = isAllTimeBreakdown ? (conv.outputTokens || 0) : 0;
            let convCache = isAllTimeBreakdown ? (conv.cacheReadTokens || 0) : 0;
            let convSteps = isAllTimeBreakdown ? (conv.stepCount || 0) : 0;
            let lastActiveDate = '';
            let latestHour;
            let activeDays = 0;
            for (const [dateStr, dayUsage] of Object.entries(conv.dailyUsage)) {
                const inBreakdownScope = isAllTimeBreakdown || breakdownDates.has(dateStr);
                if (inBreakdownScope) {
                    const dIn = dayUsage.inputTokens || 0;
                    const dOut = dayUsage.outputTokens || 0;
                    const dCache = dayUsage.cacheReadTokens || 0;
                    const dSteps = dayUsage.stepCount || 0;
                    if (dIn + dOut + dCache > 0 || dSteps > 0) {
                        activeDays += 1;
                        if (!isAllTimeBreakdown) {
                            convIn += dIn;
                            convOut += dOut;
                            convCache += dCache;
                            convSteps += dSteps;
                        }
                        if (!lastActiveDate || dateStr > lastActiveDate) {
                            lastActiveDate = dateStr;
                            if (dayUsage.hourlyUsage) {
                                const hours = Object.keys(dayUsage.hourlyUsage).map(Number).filter(h => !isNaN(h));
                                latestHour = hours.length > 0 ? Math.max(...hours) : undefined;
                            }
                            else {
                                latestHour = undefined;
                            }
                        }
                    }
                }
                if (modelDates.has(dateStr) && dayUsage.models) {
                    for (const [mName, mData] of Object.entries(dayUsage.models)) {
                        if (!modelAggMap[mName]) {
                            modelAggMap[mName] = {
                                inputTokens: 0,
                                outputTokens: 0,
                                cacheReadTokens: 0,
                                totalTokens: 0,
                                billedTokens: 0,
                                stepCount: 0
                            };
                        }
                        const agg = modelAggMap[mName];
                        agg.inputTokens += mData.inputTokens;
                        agg.outputTokens += mData.outputTokens;
                        agg.cacheReadTokens += mData.cacheReadTokens;
                        const bTok = mData.billedTokens || (mData.inputTokens + mData.outputTokens);
                        const gTok = mData.totalTokens || (bTok + mData.cacheReadTokens);
                        agg.billedTokens += bTok;
                        agg.totalTokens += gTok;
                        agg.stepCount += mData.stepCount;
                        totalModelGross += gTok;
                    }
                }
            }
            const convBilled = convIn + convOut;
            const convGross = convBilled + convCache;
            if (convGross === 0 && convSteps === 0) {
                continue;
            }
            totalEffectiveGross += convGross;
            if (!projectMap[projName]) {
                projectMap[projName] = {
                    projectName: projName,
                    workspaceUri: conv.workspaceUri || '',
                    inputTokens: 0,
                    outputTokens: 0,
                    cacheReadTokens: 0,
                    billedTokens: 0,
                    totalTokens: 0,
                    stepCount: 0,
                    seenConvs: new Set()
                };
            }
            const pItem = projectMap[projName];
            pItem.inputTokens += convIn;
            pItem.outputTokens += convOut;
            pItem.cacheReadTokens += convCache;
            pItem.billedTokens += convBilled;
            pItem.totalTokens += convGross;
            pItem.stepCount += convSteps;
            pItem.seenConvs.add(convId);
            convAggList.push({
                conversationId: convId,
                title: conv.title || convId.slice(0, 8),
                workspaceName: projName,
                totalTokens: convGross,
                billedTokens: convBilled,
                inputTokens: convIn,
                outputTokens: convOut,
                cacheReadTokens: convCache,
                stepCount: convSteps,
                lastModified: conv.lastMtimeMs,
                lastActiveDate,
                latestHour,
                activeDays
            });
        }
        const calcPct = (val, total) => total > 0 ? Math.round((val / total) * 1000) / 10 : 0;
        const projectRanking = Object.values(projectMap).map(p => ({
            projectName: p.projectName,
            workspaceUri: p.workspaceUri,
            inputTokens: p.inputTokens,
            outputTokens: p.outputTokens,
            cacheReadTokens: p.cacheReadTokens,
            billedTokens: p.billedTokens,
            totalTokens: p.totalTokens,
            percentage: calcPct(p.totalTokens, totalEffectiveGross),
            stepCount: p.stepCount,
            conversationCount: p.seenConvs.size
        })).sort((a, b) => b.totalTokens - a.totalTokens);
        const topConversations = convAggList.map(c => ({
            ...c,
            percentage: calcPct(c.totalTokens, totalEffectiveGross)
        })).sort((a, b) => b.totalTokens - a.totalTokens);
        const modelRanking = Object.entries(modelAggMap).map(([mName, mData]) => {
            const cacheHitRate = this.calcHitRate(mData.cacheReadTokens, mData.inputTokens);
            const billedTokens = mData.billedTokens || (mData.inputTokens + mData.outputTokens);
            const grossTokens = mData.totalTokens || (billedTokens + mData.cacheReadTokens);
            return {
                modelId: mName,
                modelName: mName,
                inputTokens: mData.inputTokens,
                outputTokens: mData.outputTokens,
                cacheReadTokens: mData.cacheReadTokens,
                totalTokens: grossTokens,
                billedTokens,
                stepCount: mData.stepCount,
                cacheHitRate,
                percentage: calcPct(grossTokens, totalModelGross)
            };
        }).sort((a, b) => b.totalTokens - a.totalTokens);
        return { modelRanking, projectRanking, topConversations };
    }
    /**
     * Generate full statistics report
     * @param overrideDataDir Custom data directory override
     * @param rangeInput Time range ('today' | 'yesterday' | '7d' | '30d'), numeric values accepted
     * @param selectedDate Optional single-day drill-down date (YYYY-MM-DD)
     * @param breakdownScope Project and session breakdown scope ('period' | 'all')
     */
    static async getReport(overrideDataDir, rangeInput = 'today', selectedDate, breakdownScope = 'period') {
        let timeRange = 'today';
        if (typeof rangeInput === 'number') {
            timeRange = rangeInput <= 1 ? 'today' : (rangeInput <= 7 ? '7d' : '30d');
        }
        else if (rangeInput) {
            timeRange = rangeInput;
        }
        const normalizedScope = breakdownScope === 'all' ? 'all' : 'period';
        const validSelectedDate = normalizedScope === 'period' &&
            typeof selectedDate === 'string' &&
            /^\d{4}-\d{2}-\d{2}$/.test(selectedDate.trim())
            ? selectedDate.trim()
            : null;
        const cache = await this.scan(overrideDataDir);
        const now = new Date();
        const todayStr = this.toLocalDateString(now.toISOString());
        const yDate = new Date(now);
        yDate.setDate(now.getDate() - 1);
        const yesterdayStr = this.toLocalDateString(yDate.toISOString());
        const d7Date = new Date(now);
        d7Date.setDate(now.getDate() - 6);
        const last7dStartStr = this.toLocalDateString(d7Date.toISOString());
        const d30Date = new Date(now);
        d30Date.setDate(now.getDate() - 29);
        const last30dStartStr = this.toLocalDateString(d30Date.toISOString());
        const dayOfWeek = now.getDay() === 0 ? 6 : now.getDay() - 1; // 0=Mon, 6=Sun
        const monday = new Date(now);
        monday.setDate(now.getDate() - dayOfWeek);
        const thisWeekStartStr = this.toLocalDateString(monday.toISOString());
        const thisMonthStartStr = `${todayStr.slice(0, 7)}-01`;
        const summary = {
            today: { date: todayStr, inputTokens: 0, cacheReadTokens: 0, outputTokens: 0, totalTokens: 0, stepCount: 0, cacheHitRate: 0 },
            yesterday: { date: yesterdayStr, inputTokens: 0, cacheReadTokens: 0, outputTokens: 0, totalTokens: 0, stepCount: 0, cacheHitRate: 0 },
            thisWeek: { date: 'this_week', inputTokens: 0, cacheReadTokens: 0, outputTokens: 0, totalTokens: 0, stepCount: 0, cacheHitRate: 0 },
            thisMonth: { date: 'this_month', inputTokens: 0, cacheReadTokens: 0, outputTokens: 0, totalTokens: 0, stepCount: 0, cacheHitRate: 0 },
            last7d: { date: 'last_7d', inputTokens: 0, cacheReadTokens: 0, outputTokens: 0, totalTokens: 0, stepCount: 0, cacheHitRate: 0 },
            last30d: { date: 'last_30d', inputTokens: 0, cacheReadTokens: 0, outputTokens: 0, totalTokens: 0, stepCount: 0, cacheHitRate: 0 },
            allTime: { date: 'all_time', inputTokens: 0, cacheReadTokens: 0, outputTokens: 0, totalTokens: 0, stepCount: 0, cacheHitRate: 0 },
            cacheHitRate: 0
        };
        const dailyMap = {};
        const dailyConvMap = {};
        // Aggregate all-time and daily summaries, plus daily sessions over the last 30 days (for Top 3 chart preview)
        for (const [convId, conv] of Object.entries(cache.conversations)) {
            summary.allTime.inputTokens += conv.inputTokens;
            summary.allTime.cacheReadTokens += conv.cacheReadTokens;
            summary.allTime.outputTokens += conv.outputTokens;
            summary.allTime.totalTokens += conv.inputTokens + conv.outputTokens;
            summary.allTime.stepCount += conv.stepCount;
            const projName = this.resolveProjectName(conv.workspaceUri);
            const convTitle = conv.title || convId.slice(0, 8);
            for (const [dateStr, dayUsage] of Object.entries(conv.dailyUsage)) {
                if (!dailyMap[dateStr]) {
                    dailyMap[dateStr] = {
                        date: dateStr,
                        inputTokens: 0,
                        cacheReadTokens: 0,
                        outputTokens: 0,
                        totalTokens: 0,
                        stepCount: 0
                    };
                }
                const targetDay = dailyMap[dateStr];
                targetDay.inputTokens += dayUsage.inputTokens;
                targetDay.cacheReadTokens += dayUsage.cacheReadTokens;
                targetDay.outputTokens += dayUsage.outputTokens;
                targetDay.totalTokens += dayUsage.totalTokens;
                targetDay.stepCount += dayUsage.stepCount;
                if (dateStr >= last30dStartStr && dateStr <= todayStr) {
                    const billed = (dayUsage.inputTokens || 0) + (dayUsage.outputTokens || 0);
                    const cacheRead = dayUsage.cacheReadTokens || 0;
                    const gross = billed + cacheRead;
                    if (gross > 0) {
                        if (!dailyConvMap[dateStr]) {
                            dailyConvMap[dateStr] = [];
                        }
                        dailyConvMap[dateStr].push({
                            conversationId: convId,
                            title: convTitle,
                            workspaceName: projName,
                            totalTokens: gross,
                            billedTokens: billed,
                            cacheReadTokens: cacheRead
                        });
                    }
                }
                if (dateStr === todayStr) {
                    summary.today.inputTokens += dayUsage.inputTokens;
                    summary.today.cacheReadTokens += dayUsage.cacheReadTokens;
                    summary.today.outputTokens += dayUsage.outputTokens;
                    summary.today.totalTokens += dayUsage.totalTokens;
                    summary.today.stepCount += dayUsage.stepCount;
                }
                if (dateStr === yesterdayStr) {
                    summary.yesterday.inputTokens += dayUsage.inputTokens;
                    summary.yesterday.cacheReadTokens += dayUsage.cacheReadTokens;
                    summary.yesterday.outputTokens += dayUsage.outputTokens;
                    summary.yesterday.totalTokens += dayUsage.totalTokens;
                    summary.yesterday.stepCount += dayUsage.stepCount;
                }
                if (dateStr >= thisWeekStartStr && dateStr <= todayStr) {
                    summary.thisWeek.inputTokens += dayUsage.inputTokens;
                    summary.thisWeek.cacheReadTokens += dayUsage.cacheReadTokens;
                    summary.thisWeek.outputTokens += dayUsage.outputTokens;
                    summary.thisWeek.totalTokens += dayUsage.totalTokens;
                    summary.thisWeek.stepCount += dayUsage.stepCount;
                }
                if (dateStr >= thisMonthStartStr && dateStr <= todayStr) {
                    summary.thisMonth.inputTokens += dayUsage.inputTokens;
                    summary.thisMonth.cacheReadTokens += dayUsage.cacheReadTokens;
                    summary.thisMonth.outputTokens += dayUsage.outputTokens;
                    summary.thisMonth.totalTokens += dayUsage.totalTokens;
                    summary.thisMonth.stepCount += dayUsage.stepCount;
                }
                if (dateStr >= last7dStartStr && dateStr <= todayStr) {
                    summary.last7d.inputTokens += dayUsage.inputTokens;
                    summary.last7d.cacheReadTokens += dayUsage.cacheReadTokens;
                    summary.last7d.outputTokens += dayUsage.outputTokens;
                    summary.last7d.totalTokens += dayUsage.totalTokens;
                    summary.last7d.stepCount += dayUsage.stepCount;
                }
                if (dateStr >= last30dStartStr && dateStr <= todayStr) {
                    summary.last30d.inputTokens += dayUsage.inputTokens;
                    summary.last30d.cacheReadTokens += dayUsage.cacheReadTokens;
                    summary.last30d.outputTokens += dayUsage.outputTokens;
                    summary.last30d.totalTokens += dayUsage.totalTokens;
                    summary.last30d.stepCount += dayUsage.stepCount;
                }
            }
        }
        summary.today.cacheHitRate = this.calcHitRate(summary.today.cacheReadTokens, summary.today.inputTokens);
        summary.yesterday.cacheHitRate = this.calcHitRate(summary.yesterday.cacheReadTokens, summary.yesterday.inputTokens);
        summary.thisWeek.cacheHitRate = this.calcHitRate(summary.thisWeek.cacheReadTokens, summary.thisWeek.inputTokens);
        summary.thisMonth.cacheHitRate = this.calcHitRate(summary.thisMonth.cacheReadTokens, summary.thisMonth.inputTokens);
        summary.last7d.cacheHitRate = this.calcHitRate(summary.last7d.cacheReadTokens, summary.last7d.inputTokens);
        summary.last30d.cacheHitRate = this.calcHitRate(summary.last30d.cacheReadTokens, summary.last30d.inputTokens);
        summary.allTime.cacheHitRate = this.calcHitRate(summary.allTime.cacheReadTokens, summary.allTime.inputTokens);
        summary.cacheHitRate = summary.allTime.cacheHitRate;
        // Build trend chart data (24-hour distribution for today/yesterday; daily distribution for 7d/30d)
        let trendType = 'daily';
        const trends = [];
        if (timeRange === 'today' || timeRange === 'yesterday') {
            trendType = 'hourly';
            const targetDate = timeRange === 'today' ? todayStr : yesterdayStr;
            const hourlyBuckets = [];
            for (let h = 0; h < 24; h++) {
                const nextH = (h + 1) % 24;
                hourlyBuckets.push({
                    hour: h,
                    label: String(h).padStart(2, '0') + ':00',
                    subLabel: `${targetDate} ${String(h).padStart(2, '0')}:00 - ${String(nextH).padStart(2, '0')}:00`,
                    inputTokens: 0,
                    cacheReadTokens: 0,
                    outputTokens: 0,
                    totalTokens: 0,
                    stepCount: 0
                });
            }
            for (const conv of Object.values(cache.conversations)) {
                const dayItem = conv.dailyUsage[targetDate];
                if (dayItem && dayItem.hourlyUsage) {
                    for (let h = 0; h < 24; h++) {
                        const hData = dayItem.hourlyUsage[h];
                        if (hData) {
                            hourlyBuckets[h].inputTokens += hData.inputTokens;
                            hourlyBuckets[h].cacheReadTokens += hData.cacheReadTokens;
                            hourlyBuckets[h].outputTokens += hData.outputTokens;
                            hourlyBuckets[h].totalTokens += hData.totalTokens;
                            hourlyBuckets[h].stepCount += hData.stepCount;
                        }
                    }
                }
            }
            for (const h of hourlyBuckets) {
                trends.push({
                    key: String(h.hour),
                    label: h.label,
                    subLabel: h.subLabel,
                    inputTokens: h.inputTokens,
                    cacheReadTokens: h.cacheReadTokens,
                    outputTokens: h.outputTokens,
                    totalTokens: h.totalTokens,
                    stepCount: h.stepCount
                });
            }
        }
        else {
            trendType = 'daily';
            const daysLimit = timeRange === '7d' ? 7 : 30;
            for (let i = daysLimit - 1; i >= 0; i--) {
                const targetDate = new Date(now);
                targetDate.setDate(now.getDate() - i);
                const dStr = this.toLocalDateString(targetDate.toISOString());
                const dateParts = dStr.split('-');
                const shortDate = dateParts.length === 3 ? `${dateParts[1]}/${dateParts[2]}` : dStr;
                const item = dailyMap[dStr];
                const daySessions = (dailyConvMap[dStr] || []).sort((a, b) => b.totalTokens - a.totalTokens);
                const dayGross = item ? (item.inputTokens + item.outputTokens + item.cacheReadTokens) : 0;
                const topSessions = daySessions.slice(0, 3).map(s => ({
                    ...s,
                    percentage: dayGross > 0 ? Math.round((s.totalTokens / dayGross) * 1000) / 10 : 0
                }));
                trends.push({
                    key: dStr,
                    label: shortDate,
                    subLabel: dStr,
                    inputTokens: item ? item.inputTokens : 0,
                    cacheReadTokens: item ? item.cacheReadTokens : 0,
                    outputTokens: item ? item.outputTokens : 0,
                    totalTokens: item ? item.totalTokens : 0,
                    stepCount: item ? item.stepCount : 0,
                    sessionCount: daySessions.length,
                    topSessions
                });
            }
        }
        // Keep 30-day dailyTrends for backward compatibility
        const dailyTrends = [];
        for (let i = 29; i >= 0; i--) {
            const targetDate = new Date(now);
            targetDate.setDate(now.getDate() - i);
            const dStr = this.toLocalDateString(targetDate.toISOString());
            if (dailyMap[dStr]) {
                dailyTrends.push(dailyMap[dStr]);
            }
            else {
                dailyTrends.push({
                    date: dStr,
                    inputTokens: 0,
                    cacheReadTokens: 0,
                    outputTokens: 0,
                    totalTokens: 0,
                    stepCount: 0
                });
            }
        }
        const targetDates = this.buildTargetDates(timeRange, now, todayStr, yesterdayStr);
        const modelDates = validSelectedDate ? new Set([validSelectedDate]) : targetDates;
        const breakdownDates = normalizedScope === 'all' ? null : modelDates;
        const { modelRanking, projectRanking, topConversations } = this.aggregatePeriodBreakdowns(cache.conversations, modelDates, breakdownDates);
        return {
            summary,
            timeRange,
            selectedDate: validSelectedDate,
            breakdownScope: normalizedScope,
            trendType,
            trends,
            dailyTrends,
            modelRanking,
            projectRanking,
            topConversations,
            totalActiveConversations: topConversations.length,
            lastScanTime: Date.now(),
            totalConversations: Object.keys(cache.conversations).length
        };
    }
}
exports.TokenStatsManager = TokenStatsManager;
TokenStatsManager._cache = null;
TokenStatsManager._isScanning = false;