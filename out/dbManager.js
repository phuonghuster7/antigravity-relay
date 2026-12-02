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
exports.DBManager = void 0;
const fs = __importStar(require("fs"));
// eslint-disable-next-line @typescript-eslint/no-var-requires
const initSqlJs = require('sql.js');
const constants_1 = require("./constants");
const utils_1 = require("./utils");
// sql.js WASM singleton initialization to avoid repeated loads
let sqlJsPromise = null;
function getSqlJs() {
    if (!sqlJsPromise) {
        sqlJsPromise = initSqlJs();
    }
    return sqlJsPromise;
}
/**
 * Uses sql.js (pure WASM) instead of native sqlite3
 * to avoid Electron ABI incompatibility across versions.
 */
class DBManager {
    static resolveDbPath(dbPath) {
        return dbPath && dbPath.trim() ? dbPath.trim() : (0, constants_1.getVSCDBPath)();
    }
    static resolveDbPaths(dbPaths) {
        if (Array.isArray(dbPaths)) {
            const filtered = dbPaths.map(p => p.trim()).filter(p => !!p);
            return filtered.length > 0 ? filtered : (0, constants_1.getActiveDbPaths)();
        }
        if (dbPaths && dbPaths.trim()) {
            return [dbPaths.trim()];
        }
        return (0, constants_1.getActiveDbPaths)();
    }
    /**
     * Open a database file and return a sql.js Database instance
     */
    static async openDb(dbPath) {
        const SQL = await getSqlJs();
        const buffer = await fs.promises.readFile(dbPath);
        return new SQL.Database(buffer);
    }
    /**
     * Write a sql.js Database instance back to disk
     */
    static saveDb(db, dbPath) {
        const data = db.export();
        const buffer = Buffer.from(data);
        fs.writeFileSync(dbPath, buffer);
    }
    /**
     * Inject tokens into one or more databases (stores clean Access/Refresh tokens without volatile id_token JWT)
     */
    static async injectToken(accessToken, refreshToken, expiry, email, dbPath, _idToken) {
        const targetPaths = this.resolveDbPaths(dbPath);
        let injectedCount = 0;
        let lastError = null;
        for (const targetPath of targetPaths) {
            try {
                await this.injectTokenToSingleDb(accessToken, refreshToken, expiry, email, targetPath);
                injectedCount++;
            }
            catch (err) {
                lastError = err;
                console.error(`[DBManager] Failed to inject token into ${targetPath}:`, err);
            }
        }
        if (injectedCount === 0 && lastError) {
            throw lastError;
        }
    }
    static async injectTokenToSingleDb(accessToken, refreshToken, expiry, email, resolvedDbPath) {
        if (!fs.existsSync(resolvedDbPath)) {
            throw new Error(`Database not found at ${resolvedDbPath}`);
        }
        // Backup
        const backupPath = resolvedDbPath + '.backup';
        fs.copyFileSync(resolvedDbPath, backupPath);
        let db = null;
        try {
            db = await this.openDb(resolvedDbPath);
            const KEY_OLD = constants_1.DB_KEY_AGENT_STATE;
            const KEY_NEW = "antigravityUnifiedStateSync.oauthToken";
            const KEY_ONBOARD = constants_1.DB_KEY_ONBOARDING;
            // 1. Inject new unified oauthToken format
            try {
                const oauthInfo = this.createOAuthInfo(accessToken, refreshToken, expiry);
                const oauthTokenB64 = this.createUnifiedStateEntry("oauthTokenInfoSentinelKey", oauthInfo);
                db.run("INSERT OR REPLACE INTO ItemTable (key, value) VALUES (?, ?)", [KEY_NEW, oauthTokenB64]);
            }
            catch (e) {
                console.error('New format injection failed', e);
            }
            // 2. Inject userStatus (required by Antigravity 2.6+ auth chain)
            try {
                const userStatusPayload = this.createMinimalUserStatusPayload(email);
                const userStatusB64 = this.createUnifiedStateEntry("userStatusSentinelKey", userStatusPayload);
                db.run("INSERT OR REPLACE INTO ItemTable (key, value) VALUES (?, ?)", ["antigravityUnifiedStateSync.userStatus", userStatusB64]);
            }
            catch (e) {
                console.error('UserStatus injection failed', e);
            }
            // 3. Delete legacy agentManagerInitState to prevent stale UserID conflicts
            try {
                db.run("DELETE FROM ItemTable WHERE key = ?", [KEY_OLD]);
            }
            catch (e) {
                console.error('Delete old state failed', e);
            }
            // 4. Onboarding flag
            db.run("INSERT OR REPLACE INTO ItemTable (key, value) VALUES (?, ?)", [KEY_ONBOARD, "true"]);
            // 5. Sync google.google-antigravity extension state (prevents 2.7.0 re-login prompt on restart)
            try {
                const extStateStmt = db.prepare("SELECT value FROM ItemTable WHERE key = 'google.google-antigravity'");
                if (extStateStmt.step()) {
                    const row = extStateStmt.get();
                    if (row && row[0]) {
                        const extObj = JSON.parse(row[0]);
                        extObj['agy.onboarding.lastLoginUsername'] = email;
                        extObj['agy.onboarding.lastLoginIsGcpTos'] = 'false';
                        let storage = extObj['antigravity-storage'];
                        const isStringStorage = typeof storage === 'string';
                        if (isStringStorage) {
                            try {
                                storage = JSON.parse(storage);
                            }
                            catch (e) {
                                storage = null;
                            }
                        }
                        if (storage && typeof storage === 'object') {
                            storage['agy.onboarding.lastLoginUsername'] = email;
                            storage['agy.onboarding.lastLoginIsGcpTos'] = 'false';
                            extObj['antigravity-storage'] = isStringStorage ? JSON.stringify(storage) : storage;
                        }
                        db.run("INSERT OR REPLACE INTO ItemTable (key, value) VALUES ('google.google-antigravity', ?)", [JSON.stringify(extObj)]);
                    }
                }
                extStateStmt.free();
            }
            catch (extErr) {
                console.warn('[DBManager] Failed to update google.google-antigravity state:', extErr);
            }
            // 6. Clean avatar and transient auth status (preserve authSync keyring state to avoid breaking SecretStorage)
            try {
                db.run("DELETE FROM ItemTable WHERE key = 'antigravity.profileUrl'");
                db.run("DELETE FROM ItemTable WHERE key = 'antigravityAuthStatus'");
            }
            catch (cleanErr) {
                console.warn('[DBManager] Failed to clean stale auth state keys:', cleanErr);
            }
            // Write back to disk
            this.saveDb(db, resolvedDbPath);
        }
        finally {
            db?.close();
        }
    }
    static encodeLenDelim(fieldNum, data) {
        const tag = (fieldNum << 3) | 2;
        return Buffer.concat([(0, utils_1.encodeVarint)(tag), (0, utils_1.encodeVarint)(data.length), data]);
    }
    static encodeStringField(fieldNum, value) {
        return this.encodeLenDelim(fieldNum, Buffer.from(value, 'utf-8'));
    }
    static createOAuthInfo(accessToken, refreshToken, expiry) {
        const f1 = this.encodeStringField(1, accessToken);
        const f2 = this.encodeStringField(2, "Bearer");
        const f3 = this.encodeStringField(3, refreshToken);
        const timestampTag = (1 << 3) | 0;
        const nanosTag = (2 << 3) | 0;
        const timestampMsg = Buffer.concat([
            (0, utils_1.encodeVarint)(timestampTag),
            (0, utils_1.encodeVarint)(expiry),
            (0, utils_1.encodeVarint)(nanosTag),
            (0, utils_1.encodeVarint)(0)
        ]);
        const f4 = this.encodeLenDelim(4, timestampMsg);
        return Buffer.concat([f1, f2, f3, f4]);
    }
    static createEmailField(email) {
        return this.encodeStringField(2, email);
    }
    static createMinimalUserStatusPayload(email) {
        return Buffer.concat([
            this.encodeStringField(3, email),
            this.encodeStringField(7, email)
        ]);
    }
    static createUnifiedStateEntry(sentinelKey, payload) {
        const payloadB64 = payload.toString('base64');
        const inner2 = this.encodeStringField(1, payloadB64);
        const inner1 = this.encodeStringField(1, sentinelKey);
        const inner = Buffer.concat([inner1, this.encodeLenDelim(2, inner2)]);
        const outer = this.encodeLenDelim(1, inner);
        return outer.toString('base64');
    }
    static async readFullTokenInfo(dbPath) {
        const paths = this.resolveDbPaths(dbPath);
        for (const p of paths) {
            if (fs.existsSync(p)) {
                const res = await this.readFullTokenInfoFromSingleDb(p);
                if (res) {
                    return res;
                }
            }
        }
        return null;
    }
    static async readFullTokenInfoFromSingleDb(resolvedDbPath) {
        if (!fs.existsSync(resolvedDbPath)) {
            return null;
        }
        let db = null;
        try {
            db = await this.openDb(resolvedDbPath);
            const KEY_NEW = "antigravityUnifiedStateSync.oauthToken";
            const stmt = db.prepare("SELECT value FROM ItemTable WHERE key = ?");
            stmt.bind([KEY_NEW]);
            if (!stmt.step()) {
                stmt.free();
                return null;
            }
            const row = stmt.getAsObject();
            stmt.free();
            if (!row || !row.value) {
                return null;
            }
            // 1. Outer layer
            const outerProto = Buffer.from(row.value, 'base64');
            // Overflow-safe unsigned varint reader
            const readVarint = (buf, off) => {
                let res = 0, shift = 0;
                const startOff = off;
                while (off < buf.length) {
                    const b = buf[off++];
                    // Unsigned shift to prevent negative overflow
                    res = (res + ((b & 0x7F) << shift)) >>> 0;
                    if (!(b & 0x80))
                        break;
                    shift += 7;
                    if (off - startOff > 10) {
                        break; // Guard against malformed varint loops
                    }
                }
                return [res, off];
            };
            // 2. Locate Inner (field 2 in newer versions, field 1 in older versions)
            let innerProto = null;
            let offset = 0;
            let iterations = 0;
            while (offset < outerProto.length) {
                iterations++;
                if (iterations > 1000) {
                    console.warn('[Relay] Outer protobuf parse loop exceeded safety threshold; aborting.');
                    break;
                }
                const [tag, off1] = readVarint(outerProto, offset);
                const wire = tag & 7;
                const fieldNum = tag >> 3;
                if (fieldNum === 1 || fieldNum === 2) {
                    const [len, off2] = readVarint(outerProto, off1);
                    const subBuf = outerProto.subarray(off2, off2 + len);
                    // Check if sub-buffer contains 'oauthTokenInfoSentinelKey'
                    if (subBuf.toString('utf-8').includes('oauthTokenInfoSentinelKey')) {
                        innerProto = subBuf;
                        break;
                    }
                    // Advance normally
                    if (wire === 2) {
                        offset = off2 + len;
                    }
                    else if (wire === 0) {
                        offset = off2;
                    }
                    else {
                        offset = off1 + 8;
                    }
                }
                else {
                    if (wire === 2) {
                        const [len, off2] = readVarint(outerProto, off1);
                        offset = off2 + len;
                    }
                    else if (wire === 0) {
                        const [, off2] = readVarint(outerProto, off1);
                        offset = off2;
                    }
                    else {
                        offset = off1 + 8;
                    }
                }
            }
            if (!innerProto) {
                console.log('[Relay] Valid innerProto not found');
                return null;
            }
            // 3. Locate B64_OAuthInfo (Field 2)
            let oauthInfoB64Str = null;
            offset = 0;
            iterations = 0;
            while (offset < innerProto.length) {
                iterations++;
                if (iterations > 1000) {
                    console.warn('[Relay] Inner protobuf parse loop exceeded safety threshold; aborting.');
                    break;
                }
                const [tag, off1] = readVarint(innerProto, offset);
                const fieldNum = tag >> 3;
                const wire = tag & 7;
                if (fieldNum === 2) {
                    const [len, off2] = readVarint(innerProto, off1);
                    oauthInfoB64Str = innerProto.subarray(off2, off2 + len).toString('utf-8');
                    break;
                }
                else {
                    if (wire === 2) {
                        const [len, off2] = readVarint(innerProto, off1);
                        offset = off2 + len;
                    }
                    else {
                        offset++;
                    }
                }
            }
            if (!oauthInfoB64Str) {
                console.log('[Relay] oauthInfoB64Str not found');
                return null;
            }
            // 4. Decode plaintext OAuthInfo
            const oauthInfo = Buffer.from(oauthInfoB64Str, 'base64');
            let accessToken = null;
            let refreshToken = null;
            let expiry = 0;
            offset = 0;
            iterations = 0;
            while (offset < oauthInfo.length) {
                iterations++;
                if (iterations > 1000) {
                    console.warn('[Relay] OAuthInfo parse loop exceeded safety threshold; aborting.');
                    break;
                }
                const [tag, off1] = readVarint(oauthInfo, offset);
                const fieldNum = tag >> 3;
                const wire = tag & 7;
                if (fieldNum === 1) { // Access Token
                    const [len, off2] = readVarint(oauthInfo, off1);
                    accessToken = oauthInfo.subarray(off2, off2 + len).toString('utf-8');
                    offset = off2 + len;
                }
                else if (fieldNum === 3) { // Refresh Token
                    const [len, off2] = readVarint(oauthInfo, off1);
                    refreshToken = oauthInfo.subarray(off2, off2 + len).toString('utf-8');
                    offset = off2 + len;
                }
                else if (fieldNum === 4) { // Expiry (Timestamp)
                    const [len, off2] = readVarint(oauthInfo, off1);
                    const tsMsg = oauthInfo.subarray(off2, off2 + len);
                    let tsOff = 0;
                    let tsIterations = 0;
                    while (tsOff < tsMsg.length) {
                        tsIterations++;
                        if (tsIterations > 100)
                            break;
                        const [tsTag, tsOff1] = readVarint(tsMsg, tsOff);
                        if ((tsTag >> 3) === 1) {
                            const [sec, tsOff2] = readVarint(tsMsg, tsOff1);
                            expiry = sec;
                            tsOff = tsOff2;
                        }
                        else {
                            tsOff++;
                        }
                    }
                    offset = off2 + len;
                }
                else {
                    if (wire === 2) {
                        const [len, off2] = readVarint(oauthInfo, off1);
                        offset = off2 + len;
                    }
                    else if (wire === 0) {
                        const [, off2] = readVarint(oauthInfo, off1);
                        offset = off2;
                    }
                    else {
                        offset++;
                    }
                }
            }
            if (accessToken && refreshToken) {
                return { access_token: accessToken, refresh_token: refreshToken, expiry: expiry };
            }
            return null;
        }
        catch (e) {
            console.error('Failed to read access token from DB', e);
            return null;
        }
        finally {
            db?.close();
        }
    }
    static async readAuthStatus(dbPath) {
        const paths = this.resolveDbPaths(dbPath);
        // Sort by mtime descending to check most recently updated database first
        const sortedPaths = paths.filter(p => fs.existsSync(p)).sort((a, b) => {
            try {
                return fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs;
            }
            catch {
                return 0;
            }
        });
        if (sortedPaths.length === 0) {
            return { state: 'missing' };
        }
        let sawLoggedOut = false;
        for (const p of sortedPaths) {
            const res = await this.readSingleDbAuthStatus(p);
            if (res.state === 'authenticated') {
                return res;
            }
            if (res.state === 'logged_out') {
                sawLoggedOut = true;
            }
        }
        return sawLoggedOut ? { state: 'logged_out' } : { state: 'missing' };
    }
    static async readSingleDbAuthStatus(resolvedDbPath) {
        if (!fs.existsSync(resolvedDbPath)) {
            return { state: 'missing' };
        }
        let db = null;
        try {
            db = await this.openDb(resolvedDbPath);
            const stmt = db.prepare("SELECT value FROM ItemTable WHERE key = ?");
            stmt.bind(["antigravityAuthStatus"]);
            if (!stmt.step()) {
                stmt.free();
                return { state: 'missing' };
            }
            const row = stmt.getAsObject();
            stmt.free();
            if (!row || !row.value) {
                return { state: 'missing' };
            }
            const rawValue = String(row.value).trim();
            if (!rawValue || rawValue === 'null') {
                return { state: 'logged_out' };
            }
            const parsed = JSON.parse(rawValue);
            if (!parsed || !parsed.email) {
                return { state: 'logged_out' };
            }
            return {
                state: 'authenticated',
                email: parsed.email,
                name: parsed.name,
                apiKey: parsed.apiKey
            };
        }
        catch (e) {
            console.error('Failed to read auth status from DB ' + resolvedDbPath, e);
            return { state: 'missing' };
        }
        finally {
            db?.close();
        }
    }
    static createOAuthField(accessToken, refreshToken, expiry) {
        // message OAuthTokenInfo {
        //     optional string access_token = 1;
        //     optional string token_type = 2;
        //     optional string refresh_token = 3;
        //     optional Timestamp expiry = 4;
        // }
        // Field 1: access_token (string, tag=1, wire=2)
        const tag1 = (1 << 3) | 2;
        const field1 = Buffer.concat([
            (0, utils_1.encodeVarint)(tag1),
            (0, utils_1.encodeVarint)(Buffer.byteLength(accessToken)),
            Buffer.from(accessToken)
        ]);
        // Field 2: token_type ("Bearer", tag=2, wire=2)
        const tokenType = "Bearer";
        const tag2 = (2 << 3) | 2;
        const field2 = Buffer.concat([
            (0, utils_1.encodeVarint)(tag2),
            (0, utils_1.encodeVarint)(Buffer.byteLength(tokenType)),
            Buffer.from(tokenType)
        ]);
        // Field 3: refresh_token (string, tag=3, wire=2)
        const tag3 = (3 << 3) | 2;
        const field3 = Buffer.concat([
            (0, utils_1.encodeVarint)(tag3),
            (0, utils_1.encodeVarint)(Buffer.byteLength(refreshToken)),
            Buffer.from(refreshToken)
        ]);
        // Field 4: expiry (Timestamp, tag=4, wire=2)
        // Timestamp: Field 1: seconds (int64, tag=1, wire=0)
        const timestampTag = (1 << 3) | 0;
        const timestampMsg = Buffer.concat([
            (0, utils_1.encodeVarint)(timestampTag),
            (0, utils_1.encodeVarint)(expiry)
        ]);
        const tag4 = (4 << 3) | 2;
        const field4 = Buffer.concat([
            (0, utils_1.encodeVarint)(tag4),
            (0, utils_1.encodeVarint)(timestampMsg.length),
            timestampMsg
        ]);
        const oauthInfo = Buffer.concat([field1, field2, field3, field4]);
        // Field 6 (tag=6, wire=2)
        const tag6 = (6 << 3) | 2;
        return Buffer.concat([
            (0, utils_1.encodeVarint)(tag6),
            (0, utils_1.encodeVarint)(oauthInfo.length),
            oauthInfo
        ]);
    }
}
exports.DBManager = DBManager;