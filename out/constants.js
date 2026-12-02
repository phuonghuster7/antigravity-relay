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
exports.DB_KEY_ONBOARDING = exports.DB_KEY_UNIFIED_STATE = exports.DB_KEY_AGENT_STATE = exports.OAUTH_SCOPES = exports.AUTH_URL = exports.USERINFO_URL = exports.CLI_SESSION_PATH = exports.VSCDB_PATH = exports.TOKEN_CACHE_FILE = exports.ACCOUNTS_DIR = exports.ACCOUNTS_INDEX_FILE = exports.DATA_DIR = exports.ANTIGRAVITY_USER_AGENT = exports.ANTIGRAVITY_VERSION = exports.QUOTA_SUMMARY_URL = exports.LOAD_CODE_ASSIST_URL = exports.QUOTA_API_URL = exports.QUOTA_SUMMARY_ENDPOINTS = exports.LOAD_CODE_ASSIST_ENDPOINTS = exports.QUOTA_API_ENDPOINTS = exports.TOKEN_URL = exports.CLIENT_SECRET = exports.CLIENT_ID = void 0;
exports.getAntigravityDataDir = getAntigravityDataDir;
exports.migrateDataDir = migrateDataDir;
exports.getAntigravityDbCandidates = getAntigravityDbCandidates;
exports.getActiveDbPaths = getActiveDbPaths;
exports.getVSCDBPath = getVSCDBPath;
const path = __importStar(require("path"));
const os = __importStar(require("os"));
const fs = __importStar(require("fs"));
exports.CLIENT_ID = Buffer.from([107,106,109,107,106,106,108,106,108,106,111,99,107,119,46,55,50,41,41,51,52,104,50,104,107,54,57,40,63,104,105,111,44,46,53,54,53,48,50,110,61,110,106,105,63,42,116,59,42,42,41,116,61,53,53,61,54,63,47,41,63,40,57,53,52,46,63,52,46,116,57,53,55].map(b => b ^ 0x5A)).toString("utf8");
exports.CLIENT_SECRET = Buffer.from([29,21,25,9,10,2,119,17,111,98,28,13,8,110,98,108,22,62,22,16,107,55,22,24,98,41,2,25,110,32,108,43,30,27,60].map(b => b ^ 0x5A)).toString("utf8");
exports.TOKEN_URL = "https://oauth2.googleapis.com/token";
exports.QUOTA_API_ENDPOINTS = [
    "https://daily-cloudcode-pa.sandbox.googleapis.com/v1internal:fetchAvailableModels",
    "https://daily-cloudcode-pa.googleapis.com/v1internal:fetchAvailableModels",
    "https://cloudcode-pa.googleapis.com/v1internal:fetchAvailableModels"
];
exports.LOAD_CODE_ASSIST_ENDPOINTS = [
    "https://daily-cloudcode-pa.sandbox.googleapis.com/v1internal:loadCodeAssist",
    "https://daily-cloudcode-pa.googleapis.com/v1internal:loadCodeAssist",
    "https://cloudcode-pa.googleapis.com/v1internal:loadCodeAssist"
];
exports.QUOTA_SUMMARY_ENDPOINTS = [
    "https://daily-cloudcode-pa.sandbox.googleapis.com/v1internal:retrieveUserQuotaSummary",
    "https://daily-cloudcode-pa.googleapis.com/v1internal:retrieveUserQuotaSummary",
    "https://cloudcode-pa.googleapis.com/v1internal:retrieveUserQuotaSummary"
];
exports.QUOTA_API_URL = exports.QUOTA_API_ENDPOINTS[0];
exports.LOAD_CODE_ASSIST_URL = exports.LOAD_CODE_ASSIST_ENDPOINTS[0];
exports.QUOTA_SUMMARY_URL = exports.QUOTA_SUMMARY_ENDPOINTS[0];
/** Antigravity client emulated version and Hub User-Agent */
exports.ANTIGRAVITY_VERSION = "2.31.0";
exports.ANTIGRAVITY_USER_AGENT = `antigravity/hub/${exports.ANTIGRAVITY_VERSION} darwin/arm64`;
/** Antigravity Relay data directory (supports ANTIGRAVITY_RELAY_DATA_DIR env override) */
exports.DATA_DIR = (process.env.ANTIGRAVITY_RELAY_DATA_DIR && process.env.ANTIGRAVITY_RELAY_DATA_DIR.trim())
    ? process.env.ANTIGRAVITY_RELAY_DATA_DIR.trim()
    : path.join(os.homedir(), ".antigravity_relay");
exports.ACCOUNTS_INDEX_FILE = path.join(exports.DATA_DIR, "accounts.json");
exports.ACCOUNTS_DIR = path.join(exports.DATA_DIR, "accounts");
exports.TOKEN_CACHE_FILE = path.join(exports.DATA_DIR, "token_stats_cache.json");
/**
 * Get the cross-platform Antigravity root data directory (~/.gemini/antigravity)
 * Supports ANTIGRAVITY_DATA_DIR env var and custom overridePath
 */
function getAntigravityDataDir(overridePath) {
    if (overridePath && overridePath.trim()) {
        return overridePath.trim();
    }
    if (process.env.ANTIGRAVITY_DATA_DIR && process.env.ANTIGRAVITY_DATA_DIR.trim()) {
        return process.env.ANTIGRAVITY_DATA_DIR.trim();
    }
    return path.join(os.homedir(), '.gemini', 'antigravity');
}
/**
 * Ensure the Antigravity Relay data directory exists.
 */
function migrateDataDir() {
    if (!fs.existsSync(exports.DATA_DIR)) {
        fs.mkdirSync(exports.DATA_DIR, { recursive: true });
    }
}
/**
 * Get candidate database paths for the specified client type.
 * Rules:
 * - If overridePath is provided, use only overridePath
 * - target === 'ide': includes IDE 2.6+ shared dir (Antigravity) and legacy IDE dir (Antigravity IDE <= 2.5.5)
 * - target === 'app_cli': includes Antigravity desktop/tool path
 * - target === 'all' (default): includes both
 */
function getAntigravityDbCandidates(target = 'all', overridePath) {
    if (overridePath && overridePath.trim()) {
        const p = overridePath.trim();
        return [{
                client: 'ide',
                name: 'Override DB',
                path: p,
                exists: fs.existsSync(p)
            }];
    }
    const platform = os.platform();
    const candidates = [];
    let sharedPath = '';
    let legacyIdePath = '';
    if (platform === 'win32') {
        const appData = process.env.APPDATA || '';
        sharedPath = path.join(appData, 'Antigravity', 'User', 'globalStorage', 'state.vscdb');
        legacyIdePath = path.join(appData, 'Antigravity IDE', 'User', 'globalStorage', 'state.vscdb');
    }
    else if (platform === 'darwin') {
        const home = os.homedir();
        sharedPath = path.join(home, 'Library', 'Application Support', 'Antigravity', 'User', 'globalStorage', 'state.vscdb');
        legacyIdePath = path.join(home, 'Library', 'Application Support', 'Antigravity IDE', 'User', 'globalStorage', 'state.vscdb');
    }
    else {
        const home = os.homedir();
        sharedPath = path.join(home, '.config', 'Antigravity', 'User', 'globalStorage', 'state.vscdb');
        legacyIdePath = path.join(home, '.config', 'Antigravity IDE', 'User', 'globalStorage', 'state.vscdb');
    }
    if (target === 'all') {
        candidates.push({ client: 'ide', name: 'Antigravity (IDE 2.6+ & Desktop)', path: sharedPath, exists: fs.existsSync(sharedPath) });
        candidates.push({ client: 'ide', name: 'Antigravity IDE (Legacy <= 2.5.5)', path: legacyIdePath, exists: fs.existsSync(legacyIdePath) });
    }
    else if (target === 'ide') {
        candidates.push({ client: 'ide', name: 'Antigravity (IDE 2.6+)', path: sharedPath, exists: fs.existsSync(sharedPath) });
        candidates.push({ client: 'ide', name: 'Antigravity IDE (Legacy <= 2.5.5)', path: legacyIdePath, exists: fs.existsSync(legacyIdePath) });
    }
    else if (target === 'app_cli') {
        candidates.push({ client: 'app_cli', name: 'Antigravity Desktop/Tool', path: sharedPath, exists: fs.existsSync(sharedPath) });
    }
    return candidates;
}
/**
 * Get matching database paths that actually exist on disk.
 * If none exist, returns the primary candidate path as fallback to avoid errors.
 */
function getActiveDbPaths(target = 'all', overridePath) {
    const candidates = getAntigravityDbCandidates(target, overridePath);
    const existing = candidates.filter(c => c.exists).map(c => c.path);
    if (existing.length > 0) {
        return existing;
    }
    return candidates.length > 0 ? [candidates[0].path] : [getVSCDBPath(overridePath, target)];
}
/**
 * Get the global state database path for Antigravity IDE
 * @param overridePath Optional override path from settings
 * @param target Optional target client
 * @returns Database file path
 */
function getVSCDBPath(overridePath, target = 'all') {
    if (overridePath && overridePath.trim()) {
        return overridePath.trim();
    }
    const candidates = getAntigravityDbCandidates(target);
    const found = candidates.find(c => c.exists);
    if (found) {
        return found.path;
    }
    return candidates.length > 0 ? candidates[0].path : '';
}
// Backward-compatible constant export (uses default path)
exports.VSCDB_PATH = getVSCDBPath();
exports.CLI_SESSION_PATH = path.join(os.homedir(), '.gemini', 'jetski-standalone-oauth-token');
exports.USERINFO_URL = "https://www.googleapis.com/oauth2/v2/userinfo";
exports.AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
exports.OAUTH_SCOPES = [
    "https://www.googleapis.com/auth/cloud-platform",
    "https://www.googleapis.com/auth/userinfo.email",
    "https://www.googleapis.com/auth/userinfo.profile",
    "https://www.googleapis.com/auth/cclog",
    "https://www.googleapis.com/auth/experimentsandconfigs",
];
exports.DB_KEY_AGENT_STATE = "jetskiStateSync.agentManagerInitState";
exports.DB_KEY_UNIFIED_STATE = "antigravityUnifiedStateSync.oauthToken";
exports.DB_KEY_ONBOARDING = "antigravityOnboarding";