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
exports.SwitcherProxy = void 0;
exports.formatCredentialExpiry = formatCredentialExpiry;
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const os = __importStar(require("os"));
const child_process_1 = require("child_process");
const constants_1 = require("./constants");
const dbManager_1 = require("./dbManager");
const i18n_1 = require("./i18n");
const utils_1 = require("./utils");
/**
 * Format credential expiration timestamp into local timezone microsecond ISO format (e.g., 2026-11-14T08:12:44.9342106+08:00)
 * Compatible with Antigravity IDE 2.6/2.7 underlying agy.exe credential parser
 */
function formatCredentialExpiry(expiresAtSeconds) {
    const date = new Date(((expiresAtSeconds || Math.floor(Date.now() / 1000) + 3599) * 1000));
    const pad = (n, size = 2) => String(n).padStart(size, '0');
    const offsetMinutes = -date.getTimezoneOffset();
    const sign = offsetMinutes >= 0 ? '+' : '-';
    const abs = Math.abs(offsetMinutes);
    const millis = date.getMilliseconds();
    const micros = `${pad(millis, 3)}0000`;
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T`
        + `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${micros}`
        + `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}
class SwitcherProxy {
    /**
     * Three-tier probe on Windows to locate the real Antigravity IDE executable path
     */
    static getWindowsIdePath(overridePath) {
        if (overridePath && overridePath.trim()) {
            return overridePath.trim();
        }
        // 1. Try registry URL Scheme (antigravity-ide protocol)
        const regKeys = [
            'HKCU\\Software\\Classes\\antigravity-ide\\shell\\open\\command',
            'HKLM\\Software\\Classes\\antigravity-ide\\shell\\open\\command'
        ];
        for (const key of regKeys) {
            try {
                const output = (0, child_process_1.execSync)(`reg query "${key}" /ve`, {
                    encoding: 'utf-8',
                    stdio: ['ignore', 'pipe', 'ignore'],
                    windowsHide: true
                });
                const match = output.match(/REG_SZ\s+"([^"]+)"/i) || output.match(/REG_SZ\s+(.+)$/im);
                if (match && match[1]) {
                    const exePath = match[1].trim();
                    if (fs.existsSync(exePath)) {
                        return exePath;
                    }
                }
            }
            catch (e) {
                // ignore
            }
        }
        // 2. Try Uninstall registry search
        const uninstallKeys = [
            'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
            'HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall'
        ];
        for (const ukey of uninstallKeys) {
            try {
                const searchOutput = (0, child_process_1.execSync)(`reg query "${ukey}" /s /f "Antigravity IDE"`, {
                    encoding: 'utf-8',
                    stdio: ['ignore', 'pipe', 'ignore'],
                    windowsHide: true
                });
                const lines = searchOutput.split('\n');
                let foundSubKey = '';
                for (const line of lines) {
                    if (line.trim().startsWith('HKEY_')) {
                        foundSubKey = line.trim();
                        break;
                    }
                }
                if (foundSubKey) {
                    const iconOutput = (0, child_process_1.execSync)(`reg query "${foundSubKey}" /v "DisplayIcon"`, {
                        encoding: 'utf-8',
                        stdio: ['ignore', 'pipe', 'ignore'],
                        windowsHide: true
                    });
                    const iconMatch = iconOutput.match(/REG_SZ\s+"([^"]+)"/i) || iconOutput.match(/REG_SZ\s+(.+)$/im);
                    if (iconMatch && iconMatch[1]) {
                        const iconPath = iconMatch[1].trim().replace(/"/g, '');
                        if (fs.existsSync(iconPath)) {
                            return iconPath;
                        }
                    }
                    const locOutput = (0, child_process_1.execSync)(`reg query "${foundSubKey}" /v "InstallLocation"`, {
                        encoding: 'utf-8',
                        stdio: ['ignore', 'pipe', 'ignore'],
                        windowsHide: true
                    });
                    const locMatch = locOutput.match(/REG_SZ\s+"([^"]+)"/i) || locOutput.match(/REG_SZ\s+(.+)$/im);
                    if (locMatch && locMatch[1]) {
                        const locPath = locMatch[1].trim().replace(/"/g, '');
                        const exePath = path.join(locPath, 'Antigravity IDE.exe');
                        if (fs.existsSync(exePath)) {
                            return exePath;
                        }
                    }
                }
            }
            catch (e) {
                // ignore
            }
        }
        // 3. Fallback: disk path probing
        const localAppData = process.env.LOCALAPPDATA || '';
        const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
        const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
        const possibleDirs = [
            path.join(localAppData, 'Programs', 'Antigravity IDE'),
            path.join(localAppData, 'Programs', 'Antigravity'),
            path.join(programFiles, 'Antigravity IDE'),
            path.join(programFilesX86, 'Antigravity IDE'),
            path.join(programFiles, 'Antigravity'),
            path.join(programFilesX86, 'Antigravity')
        ];
        for (const dir of possibleDirs) {
            const newExe = path.join(dir, 'Antigravity IDE.exe');
            if (fs.existsSync(newExe)) {
                return newExe;
            }
        }
        // Final fallback
        return path.join(localAppData, 'Programs', 'Antigravity', 'Antigravity.exe');
    }
    /**
     * Three-tier probe on macOS to locate the real Antigravity IDE App Bundle path
     */
    static getDarwinIdePath(overridePath) {
        if (overridePath && overridePath.trim()) {
            return overridePath.trim();
        }
        // 1. Query Launch Services via osascript (prefer newer Antigravity IDE)
        const appsToQuery = ['Antigravity IDE', 'Antigravity'];
        for (const appName of appsToQuery) {
            try {
                const output = (0, child_process_1.execSync)(`osascript -e 'POSIX path of (path to application "${appName}")'`, {
                    encoding: 'utf-8',
                    stdio: ['ignore', 'pipe', 'ignore']
                }).trim();
                if (output && fs.existsSync(output)) {
                    return output;
                }
            }
            catch (e) {
                // ignore
            }
        }
        // 2. Fallback: disk path probing
        const home = process.env.HOME || '';
        const possibleApps = [
            '/Applications/Antigravity IDE.app',
            path.join(home, 'Applications', 'Antigravity IDE.app'),
            '/Applications/Antigravity.app',
            path.join(home, 'Applications', 'Antigravity.app')
        ];
        for (const appPath of possibleApps) {
            if (fs.existsSync(appPath)) {
                return appPath;
            }
        }
        // Final fallback
        return '/Applications/Antigravity IDE.app';
    }
    /**
     * Three-tier probe on Linux to locate the real Antigravity IDE executable path
     */
    static getLinuxIdePath(overridePath) {
        if (overridePath && overridePath.trim()) {
            return overridePath.trim();
        }
        // 1. Lookup via PATH using `which` (prefer newer antigravity-ide)
        const commands = ['antigravity-ide', 'antigravity'];
        for (const cmd of commands) {
            try {
                const output = (0, child_process_1.execSync)(`which ${cmd}`, {
                    encoding: 'utf-8',
                    stdio: ['ignore', 'pipe', 'ignore']
                }).trim();
                if (output && fs.existsSync(output)) {
                    return output;
                }
            }
            catch (e) {
                // ignore
            }
        }
        // 2. Fallback: disk path probing
        const home = process.env.HOME || '';
        const possiblePaths = [
            '/usr/bin/antigravity-ide',
            '/usr/local/bin/antigravity-ide',
            '/opt/antigravity-ide/antigravity-ide',
            '/snap/bin/antigravity-ide',
            path.join(home, '.local/bin/antigravity-ide'),
            '/usr/bin/antigravity',
            '/usr/local/bin/antigravity',
            '/opt/antigravity/antigravity',
            '/snap/bin/antigravity',
            path.join(home, '.local/bin/antigravity')
        ];
        for (const p of possiblePaths) {
            if (fs.existsSync(p)) {
                return p;
            }
        }
        // Final fallback
        return '/usr/bin/antigravity-ide';
    }
    /**
     * Pre-check runtime environment for external account switching
     * @param dbPathOverride Optional database path override
     * @param exePathOverride Optional IDE executable path override
     * @returns Check result with status flags and repair suggestions
     */
    static checkEnvironment(dbPathOverride, exePathOverride, targetClient = 'all') {
        const platform = os.platform();
        const result = {
            success: true,
            nodeJs: { ok: false },
            npm: { ok: false },
            database: { ok: false },
            ide: { ok: false },
            suggestions: []
        };
        // 1. Check Node.js
        let nodeExe = '';
        if (platform === 'win32') {
            const possibleNodePaths = [
                path.join(process.env.PROGRAMFILES || '', 'nodejs', 'node.exe'),
                path.join(process.env['PROGRAMFILES(X86)'] || '', 'nodejs', 'node.exe'),
                path.join(process.env.LOCALAPPDATA || '', 'Programs', 'nodejs', 'node.exe'),
                path.join(process.env.APPDATA || '', 'npm', 'node.exe'),
                'C:\\Program Files\\nodejs\\node.exe',
                'C:\\nodejs\\node.exe',
            ];
            for (const p of possibleNodePaths) {
                if (fs.existsSync(p)) {
                    nodeExe = p;
                    break;
                }
            }
            if (!nodeExe) {
                try {
                    const whereResult = (0, child_process_1.execSync)('where node', { encoding: 'utf-8', windowsHide: true });
                    const lines = whereResult.trim().split('\n');
                    if (lines.length > 0 && fs.existsSync(lines[0].trim())) {
                        nodeExe = lines[0].trim();
                    }
                }
                catch (e) {
                    // ignore
                }
            }
        }
        else {
            try {
                nodeExe = (0, child_process_1.execSync)('which node', { encoding: 'utf-8' }).trim();
            }
            catch (e) {
                if (fs.existsSync('/usr/bin/node')) {
                    nodeExe = '/usr/bin/node';
                }
            }
        }
        if (nodeExe && fs.existsSync(nodeExe)) {
            result.nodeJs = { ok: true, path: nodeExe };
        }
        else {
            result.nodeJs = { ok: false, error: (0, i18n_1.t)('nodeNotFound') };
            result.success = false;
            result.suggestions.push((0, i18n_1.t)('nodeInstallTip'));
        }
        // 2. Check npm (for external script runtime)
        try {
            const npmCmd = platform === 'win32' ? 'npm.cmd --version' : 'npm --version';
            const npmVersion = (0, child_process_1.execSync)(npmCmd, { encoding: 'utf-8', windowsHide: true }).trim();
            result.npm = { ok: true, version: npmVersion };
        }
        catch (e) {
            result.npm = { ok: false, error: (0, i18n_1.t)('npmNotAvailable') };
            // npm is optional; does not fail overall check
            result.suggestions.push((0, i18n_1.t)('npmInstallTip'));
        }
        // 3. Check database file (supports IDE and 2.6+ Antigravity shared dir)
        const candidates = (0, constants_1.getAntigravityDbCandidates)(targetClient, dbPathOverride);
        const existing = candidates.filter(c => c.exists);
        if (existing.length > 0) {
            result.database = {
                ok: true,
                path: existing.map(c => c.path).join(' ; '),
                details: candidates
            };
        }
        else {
            const firstPath = candidates[0]?.path || (0, constants_1.getVSCDBPath)(dbPathOverride, targetClient);
            result.database = {
                ok: false,
                path: firstPath,
                error: (0, i18n_1.t)('dbNotFound'),
                details: candidates
            };
            result.success = false;
            result.suggestions.push((0, i18n_1.t)('dbNotFoundTip', firstPath));
            result.suggestions.push((0, i18n_1.t)('dbNotExists'));
        }
        // 4. Check IDE executable
        let idePath = '';
        if (platform === 'win32') {
            idePath = SwitcherProxy.getWindowsIdePath(exePathOverride?.win32);
        }
        else if (platform === 'darwin') {
            idePath = SwitcherProxy.getDarwinIdePath(exePathOverride?.darwin);
        }
        else {
            idePath = SwitcherProxy.getLinuxIdePath(exePathOverride?.linux);
        }
        if (idePath && fs.existsSync(idePath)) {
            result.ide = { ok: true, path: idePath };
        }
        else {
            result.ide = { ok: false, path: idePath, error: (0, i18n_1.t)('ideNotFound') };
            // Missing IDE executable is non-fatal; protocol launch may still work
            result.suggestions.push((0, i18n_1.t)('ideNotExists', idePath || '(unknown)'));
            result.suggestions.push((0, i18n_1.t)('ideManualStartTip'));
        }
        return result;
    }
    /**
     * Sync OS native credential manager (Windows Credential Manager / macOS Keychain)
     * to keep Antigravity IDE 2.6+, language server, and desktop client auth consistent.
     */
    static syncSystemKeyring(accessToken, refreshToken, expiry, email, _idToken, systemCredential) {
        const platform = os.platform();
        const secretObj = {
            token: {
                access_token: accessToken,
                token_type: "Bearer",
                refresh_token: refreshToken,
                expiry: formatCredentialExpiry(expiry),
                expires_in: 3599
            },
            auth_method: "consumer",
            id_token_email: email,
            writer_id: systemCredential?.writer_id || "VSnLE6XQhoSI7lnhSw6atHCetkZuAKFscXVAkNNqKqM",
            aicode_scope_sign_out_attempted_at: systemCredential?.aicode_scope_sign_out_attempted_at || Math.floor(Date.now() / 1000)
        };
        const secretJson = JSON.stringify(secretObj);
        if (platform === 'win32') {
            const tempDir = os.tmpdir();
            const timestamp = Date.now();
            const psFile = path.join(tempDir, `cred_write_${timestamp}.ps1`);
            const dataFile = path.join(tempDir, `cred_data_${timestamp}.json`);
            const psContent = `
$Definition = @"
using System;
using System.Runtime.InteropServices;
public class CredMgr {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct CREDENTIAL {
        public uint Flags;
        public uint Type;
        public string TargetName;
        public string Comment;
        public long LastWritten;
        public uint CredentialBlobSize;
        public IntPtr CredentialBlob;
        public uint Persist;
        public uint AttributeCount;
        public IntPtr Attributes;
        public string TargetAlias;
        public string UserName;
    }
    [DllImport("advapi32.dll", EntryPoint = "CredWriteW", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern bool CredWrite(ref CREDENTIAL credential, uint flags);
    [DllImport("advapi32.dll", EntryPoint = "CredDeleteW", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern bool CredDelete(string target, uint type, int reservedFlag);
    public static bool Write(string target, string userName, string secret) {
        CredDelete(target, 1, 0);
        byte[] b = System.Text.Encoding.UTF8.GetBytes(secret);
        IntPtr blobPtr = Marshal.AllocHGlobal(b.Length);
        Marshal.Copy(b, 0, blobPtr, b.Length);
        var cred = new CREDENTIAL {
            Flags = 0,
            Type = 1,
            TargetName = target,
            Comment = null,
            LastWritten = 0,
            CredentialBlobSize = (uint)b.Length,
            CredentialBlob = blobPtr,
            Persist = 2,
            AttributeCount = 0,
            Attributes = IntPtr.Zero,
            TargetAlias = null,
            UserName = userName
        };
        bool ok = CredWrite(ref cred, 0);
        Marshal.FreeHGlobal(blobPtr);
        return ok;
    }
}
"@
Add-Type -TypeDefinition $Definition
$secret = Get-Content -Raw -Path ${JSON.stringify(dataFile)}
[CredMgr]::Write("gemini:antigravity", "antigravity", $secret)
`;
            try {
                fs.writeFileSync(dataFile, secretJson, 'utf-8');
                fs.writeFileSync(psFile, psContent, 'utf-8');
                (0, child_process_1.execSync)(`powershell -ExecutionPolicy Bypass -File "${psFile}"`, { encoding: 'utf-8', windowsHide: true });
            }
            catch (e) {
                console.error('[Relay] Failed to write Windows Credential Manager:', e);
            }
            finally {
                try {
                    fs.unlinkSync(psFile);
                }
                catch { }
                try {
                    fs.unlinkSync(dataFile);
                }
                catch { }
            }
        }
        else if (platform === 'darwin') {
            try {
                const payloadB64 = Buffer.from(secretJson).toString('base64');
                const fullKeyringValue = 'go-keyring-base64:' + payloadB64;
                (0, child_process_1.execSync)('security delete-generic-password -s gemini -a antigravity 2>/dev/null || true');
                (0, child_process_1.execSync)(`security add-generic-password -s gemini -a antigravity -w "${fullKeyringValue}" -A`);
            }
            catch (e) {
                console.error('[Relay] Failed to write macOS Keychain:', e);
            }
        }
    }
    /**
     * Read active IDE auth credential (OS native keyring + SQLite dual-source extraction)
     */
    static async getLiveIdeCredential(activeDbPaths) {
        // 1. Prefer OS native credential manager (includes aicode scope, writer_id, and full refresh_token)
        try {
            const keytar = require('keytar');
            const creds = await keytar.findCredentials('gemini:antigravity');
            if (creds && creds.length > 0) {
                for (const cred of creds) {
                    try {
                        const data = JSON.parse(cred.password);
                        const email = data.id_token_email || data.token?.email;
                        const accessToken = data.token?.access_token;
                        const refreshToken = data.token?.refresh_token;
                        if (email && (accessToken || refreshToken)) {
                            let expirySec;
                            if (data.token?.expiry) {
                                const parsedDate = Date.parse(data.token.expiry);
                                if (!isNaN(parsedDate)) {
                                    expirySec = Math.floor(parsedDate / 1000);
                                }
                            }
                            return {
                                email,
                                accessToken: accessToken || '',
                                refreshToken: refreshToken || '',
                                expiry: expirySec,
                                writerId: data.writer_id || null,
                                aicodeScopeSignOutAttemptedAt: data.aicode_scope_sign_out_attempted_at || null,
                                source: 'system_keyring'
                            };
                        }
                    }
                    catch (parseErr) {
                        // ignore JSON parse error
                    }
                }
            }
        }
        catch (keytarErr) {
            // keytar unavailable or failed; fall back to SQLite
        }
        // 2. Fallback to SQLite (state.vscdb)
        try {
            const authStatus = await dbManager_1.DBManager.readAuthStatus(activeDbPaths);
            const tokenInfo = await dbManager_1.DBManager.readFullTokenInfo(activeDbPaths);
            const email = authStatus.email || '';
            if (email && tokenInfo) {
                return {
                    email,
                    accessToken: tokenInfo.access_token || authStatus.apiKey || '',
                    refreshToken: tokenInfo.refresh_token || '',
                    expiry: tokenInfo.expiry,
                    source: 'sqlite'
                };
            }
        }
        catch (dbErr) {
            // ignore
        }
        return null;
    }
    static formatCheckResult(result) {
        const lines = [];
        lines.push((0, i18n_1.t)('envCheckResultTitle'));
        lines.push(`- Node.js: ${result.nodeJs.ok ? '✅ ' + result.nodeJs.path : '❌ ' + result.nodeJs.error}`);
        lines.push(`- npm: ${result.npm.ok ? '✅ v' + result.npm.version : '⚠️ ' + result.npm.error}`);
        if (result.database.details && result.database.details.length > 1) {
            const detailLines = result.database.details.map(d => `    · ${d.name}: ${d.exists ? '✅' : '❌'} ${d.path}`).join('\n');
            lines.push(`- ${(0, i18n_1.t)('envCheckDb')}: ${result.database.ok ? '✅ ' + (0, i18n_1.t)('envCheckExists') : '❌ ' + result.database.error}\n${detailLines}`);
        }
        else {
            lines.push(`- ${(0, i18n_1.t)('envCheckDb')}: ${result.database.ok ? '✅ ' + (0, i18n_1.t)('envCheckExists') : '❌ ' + result.database.error}`);
        }
        lines.push(`- ${(0, i18n_1.t)('envCheckIde')}: ${result.ide.ok ? '✅ ' + (0, i18n_1.t)('envCheckExists') : '⚠️ ' + result.ide.error}`);
        if (result.suggestions.length > 0) {
            lines.push((0, i18n_1.t)('suggestionsTitle'));
            lines.push(result.suggestions.join('\n'));
        }
        return lines.join('\n');
    }
    /**
     * Sync CLI / agy session credential files (~/.gemini/...)
     */
    static syncCliCredentials(accessToken, refreshToken, expiry, email) {
        const homeDir = os.homedir();
        const geminiDir = path.join(homeDir, '.gemini');
        if (!fs.existsSync(geminiDir)) {
            return;
        }
        const cliPayload = JSON.stringify({
            token: {
                access_token: accessToken,
                token_type: 'Bearer',
                refresh_token: refreshToken,
                expiry: formatCredentialExpiry(expiry),
                expires_in: 3599
            },
            auth_method: 'consumer',
            id_token_email: email
        }, null, 2);
        const tokenTargets = [
            constants_1.CLI_SESSION_PATH,
            path.join(geminiDir, 'antigravity-cli', 'antigravity-oauth-token')
        ];
        for (const tokenFile of tokenTargets) {
            try {
                if (tokenFile && fs.existsSync(path.dirname(tokenFile))) {
                    fs.writeFileSync(tokenFile, cliPayload, 'utf-8');
                }
            }
            catch (err) {
                console.warn('[Relay] Failed to sync CLI token file:', tokenFile, err);
            }
        }
        try {
            const googleAccountsFile = path.join(geminiDir, 'google_accounts.json');
            fs.writeFileSync(googleAccountsFile, JSON.stringify({ active: email, old: [] }, null, 2), 'utf-8');
        }
        catch (err) {
            console.warn('[Relay] Failed to sync google_accounts.json:', err);
        }
    }
    /**
     * Restart only backend subprocesses (agy.exe --hub / language_server*) without touching the main IDE window.
     * Rate-limited to 2 restarts per 10 minutes to avoid tripping agy AUTO_RECOVER_MAX_ATTEMPTS = 3.
     */
    static async restartBackendProcesses() {
        if (!Array.isArray(SwitcherProxy._backendRestartTimestamps)) {
            SwitcherProxy._backendRestartTimestamps = [];
        }
        const now = Date.now();
        const windowMs = 10 * 60 * 1000;
        SwitcherProxy._backendRestartTimestamps = SwitcherProxy._backendRestartTimestamps.filter(ts => now - ts < windowMs);
        if (SwitcherProxy._backendRestartTimestamps.length >= 2) {
            return { restarted: false, skippedByRateLimit: true };
        }
        const platform = os.platform();
        try {
            if (platform === 'win32') {
                const psCmd = "Get-CimInstance Win32_Process | Where-Object { ($_.Name -eq 'agy.exe' -and $_.CommandLine -like '*--hub*') -or ($_.Name -like '*language_server*') } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }";
                (0, child_process_1.execSync)(`powershell -NoProfile -Command "${psCmd}"`, { encoding: 'utf-8', windowsHide: true, timeout: 5000 });
            }
            else {
                (0, child_process_1.execSync)("pkill -f 'language_server|agy.*--hub' 2>/dev/null || true", { encoding: 'utf-8', timeout: 5000 });
            }
            SwitcherProxy._backendRestartTimestamps.push(now);
            return { restarted: true, skippedByRateLimit: false };
        }
        catch (err) {
            console.warn('[Relay] Backend subprocess restart warning:', err);
            return { restarted: false, skippedByRateLimit: false };
        }
    }
    /**
     * Patch UnifiedStateSync T5 userStatus protobuf base64 payload so display name (field 3)
     * and email (field 7) update live without wiping cascadeModelConfigData (field 33) or userTier (field 36).
     */
    static patchUserStatusPayload(existingBase64, { name, email } = {}) {
        const cleanEmail = typeof email === 'string' ? email.trim() : '';
        const cleanName = (typeof name === 'string' && name.trim()) ? name.trim() : cleanEmail;
        const field2 = Buffer.concat([
            (0, utils_1.encodeVarint)((2 << 3) | 0),
            (0, utils_1.encodeVarint)(1)
        ]);
        const patchedParts = [];
        let baseBuf = Buffer.alloc(0);
        let hasField2 = false;
        if (typeof existingBase64 === 'string' && existingBase64.trim()) {
            try {
                const raw = Buffer.from(existingBase64.trim(), 'base64');
                let stripped = (0, utils_1.removeField)(raw, 3);
                stripped = (0, utils_1.removeField)(stripped, 7);
                stripped = (0, utils_1.removeField)(stripped, 38);
                let offset = 0;
                while (offset < stripped.length) {
                    const [tag, nOff] = (0, utils_1.readVarint)(stripped, offset);
                    const wireType = tag & 7;
                    const fieldNum = tag >>> 3;
                    if (fieldNum === 0) {
                        throw new Error('Invalid field number 0 in userStatus protobuf');
                    }
                    if (fieldNum === 2) {
                        hasField2 = true;
                    }
                    const nextOffset = (0, utils_1.skipField)(stripped, nOff, wireType);
                    if (nextOffset > stripped.length) {
                        throw new Error('Truncated field in userStatus protobuf');
                    }
                    offset = nextOffset;
                }
                baseBuf = stripped;
            }
            catch {
                baseBuf = Buffer.alloc(0);
                hasField2 = false;
            }
        }
        if (baseBuf.length > 0) {
            patchedParts.push(baseBuf);
        }
        if (!hasField2) {
            patchedParts.push(field2);
        }
        if (cleanName) {
            patchedParts.push(dbManager_1.DBManager.encodeStringField(3, cleanName));
        }
        if (cleanEmail) {
            patchedParts.push(dbManager_1.DBManager.encodeStringField(7, cleanEmail));
        }
        return Buffer.concat(patchedParts).toString('base64');
    }
    /**
     * In-place hot switch: updates DB / Keyring / CLI files + refreshes in-memory OAuth token
     * and chat auth state via Electron IPC (antigravityUnifiedStateSync) without restarting the IDE.
     */
    static async executeHotSwitch({ vscodeApi, accessToken, refreshToken, expiry, email, name, dbPaths, idToken, systemCredential, restartBackend = true }) {
        try {
            await dbManager_1.DBManager.injectToken(accessToken, refreshToken, expiry, email, dbPaths, idToken);
        }
        catch (dbErr) {
            console.warn('[Relay] Hot switch DB injection warning:', dbErr);
        }
        try {
            SwitcherProxy.syncSystemKeyring(accessToken, refreshToken, expiry, email, idToken, systemCredential);
        }
        catch (keyringErr) {
            console.warn('[Relay] Hot switch keyring sync warning:', keyringErr);
        }
        try {
            SwitcherProxy.syncCliCredentials(accessToken, refreshToken, expiry, email);
        }
        catch (cliErr) {
            console.warn('[Relay] Hot switch CLI sync warning:', cliErr);
        }
        let ipcUpdated = false;
        let userStatusUpdated = false;
        const uss = vscodeApi && vscodeApi.antigravityUnifiedStateSync;
        if (uss && uss.OAuthPreferences && typeof uss.OAuthPreferences.setOAuthTokenInfo === 'function') {
            try {
                const expiryDateSeconds = Math.floor(expiry || (Math.floor(Date.now() / 1000) + 3599));
                await uss.OAuthPreferences.setOAuthTokenInfo({
                    accessToken,
                    refreshToken,
                    expiryDateSeconds,
                    tokenType: 'Bearer',
                    isGcpTos: false
                });
                ipcUpdated = true;
            }
            catch (ipcErr) {
                console.warn('[Relay] Hot switch setOAuthTokenInfo failed:', ipcErr);
            }
            if (typeof uss.pushUpdate === 'function') {
                try {
                    await uss.pushUpdate({
                        topicName: 'uss-oauth',
                        appliedUpdate: {
                            key: 'authStateWithContextSentinelKey',
                            newRow: {
                                value: JSON.stringify({
                                    state: 'signedIn',
                                    context: {
                                        project: '',
                                        showProjectError: false,
                                        errorMessage: '',
                                        ineligibleMessage: '',
                                        verificationUrl: '',
                                        isGcpTos: false,
                                        browserOpenFailed: false,
                                        appealUrl: '',
                                        appealLinkText: ''
                                    }
                                }),
                                eTag: 0
                            }
                        }
                    });
                }
                catch (authStateErr) {
                    console.warn('[Relay] Hot switch authStateWithContextSentinelKey update warning:', authStateErr);
                }
            }
            if (!restartBackend && typeof uss.pushUpdate === 'function') {
                try {
                    const existingUserStatusB64 = (uss.UserStatus && typeof uss.UserStatus.getUserStatus === 'function')
                        ? await uss.UserStatus.getUserStatus()
                        : '';
                    const patchedUserStatusB64 = SwitcherProxy.patchUserStatusPayload(existingUserStatusB64, { name, email });
                    await uss.pushUpdate({
                        topicName: 'uss-userStatus',
                        appliedUpdate: {
                            key: 'userStatusSentinelKey',
                            newRow: {
                                value: patchedUserStatusB64,
                                eTag: 0
                            }
                        }
                    });
                    userStatusUpdated = true;
                }
                catch (statusErr) {
                    console.warn('[Relay] Hot switch patch uss-userStatus warning:', statusErr);
                }
            }
            else if (uss.UserStatus && typeof uss.UserStatus.clearUserStatus === 'function') {
                try {
                    await uss.UserStatus.clearUserStatus();
                }
                catch (statusErr) {
                    console.warn('[Relay] Hot switch clearUserStatus warning:', statusErr);
                }
            }
        }
        let backendRestarted = false;
        let backendRestartSkippedByRateLimit = false;
        try {
            const commands = (vscodeApi && vscodeApi.commands && typeof vscodeApi.commands.getCommands === 'function')
                ? await vscodeApi.commands.getCommands(true)
                : [];
            if (commands.includes('antigravity.handleAuthRefresh')) {
                await vscodeApi.commands.executeCommand('antigravity.handleAuthRefresh').then(undefined, () => { });
            }
            if (restartBackend) {
                if (commands.includes('antigravity.restartLanguageServer')) {
                    await vscodeApi.commands.executeCommand('antigravity.restartLanguageServer');
                    backendRestarted = true;
                }
                else {
                    const res = await SwitcherProxy.restartBackendProcesses();
                    backendRestarted = res.restarted;
                    backendRestartSkippedByRateLimit = res.skippedByRateLimit;
                }
            }
        }
        catch (cmdErr) {
            console.warn('[Relay] Hot switch post-sync command warning:', cmdErr);
        }
        return { ipcUpdated, userStatusUpdated, backendRestarted, backendRestartSkippedByRateLimit };
    }
    /**
     * Decode CascadeTrajectorySummary protobuf wire format to determine if a session is still busy.
     * field 5 = status (2=RUNNING, 3=CANCELING, 4=BUSY)
     * field 21 = not_fully_idle (!=0)
     * field 29 = background_task_count (>0)
     * field 30 = has_running_subagents (!=0)
     */
    static isSummaryBusy(rawValue) {
        if (!rawValue) {
            return false;
        }
        if (typeof rawValue === 'object' && !Buffer.isBuffer(rawValue) && !(rawValue instanceof Uint8Array)) {
            const st = rawValue.status;
            if (st === 2 || st === 3 || st === 4 || st === 'RUNNING' || st === 'CANCELING' || st === 'BUSY') {
                return true;
            }
            if (rawValue.notFullyIdle || rawValue.not_fully_idle || rawValue.hasRunningSubagents || rawValue.has_running_subagents) {
                return true;
            }
            if (Number(rawValue.backgroundTaskCount || rawValue.background_task_count || 0) > 0) {
                return true;
            }
            return false;
        }
        let buf;
        try {
            if (Buffer.isBuffer(rawValue)) {
                buf = rawValue;
            }
            else if (rawValue instanceof Uint8Array) {
                buf = Buffer.from(rawValue.buffer, rawValue.byteOffset, rawValue.byteLength);
            }
            else if (typeof rawValue === 'string') {
                buf = Buffer.from(rawValue, 'base64');
            }
            else {
                return false;
            }
        }
        catch {
            return false;
        }
        const readVarint = (start) => {
            let val = 0n;
            let shift = 0n;
            let pos = start;
            while (pos < buf.length) {
                const b = buf[pos++];
                val |= BigInt(b & 0x7f) << shift;
                if ((b & 0x80) === 0) {
                    return { value: val, nextOffset: pos };
                }
                shift += 7n;
                if (shift > 70n) {
                    return null;
                }
            }
            return null;
        };
        let pos = 0;
        while (pos < buf.length) {
            const tag = readVarint(pos);
            if (!tag) {
                break;
            }
            pos = tag.nextOffset;
            const fieldNum = Number(tag.value >> 3n);
            const wireType = Number(tag.value & 7n);
            if (fieldNum === 0) {
                break;
            }
            if (wireType === 0) {
                const v = readVarint(pos);
                if (!v) {
                    break;
                }
                pos = v.nextOffset;
                if (fieldNum === 5 && (v.value === 2n || v.value === 3n || v.value === 4n)) {
                    return true;
                }
                if (fieldNum === 21 && v.value !== 0n) {
                    return true;
                }
                if (fieldNum === 29 && v.value > 0n) {
                    return true;
                }
                if (fieldNum === 30 && v.value !== 0n) {
                    return true;
                }
            }
            else if (wireType === 1) {
                pos += 8;
            }
            else if (wireType === 2) {
                const len = readVarint(pos);
                if (!len) {
                    break;
                }
                pos = len.nextOffset + Number(len.value);
            }
            else if (wireType === 5) {
                pos += 4;
            }
            else {
                break;
            }
        }
        return false;
    }
    /**
     * Get and cache Antigravity trajectorySummaries real-time state subscription observable.
     */
    static async getTrajectoryObservable(vscodeApi) {
        const syncApi = vscodeApi && vscodeApi.antigravityUnifiedStateSync;
        if (!syncApi || typeof syncApi.subscribe !== 'function') {
            return null;
        }
        if (SwitcherProxy._trajectorySyncRef !== syncApi) {
            SwitcherProxy._trajectorySyncRef = syncApi;
            SwitcherProxy._trajectoryObsPromise = null;
        }
        if (!SwitcherProxy._trajectoryObsPromise) {
            SwitcherProxy._trajectoryObsPromise = Promise.resolve(syncApi.subscribe('trajectorySummaries'))
                .catch(err => {
                console.warn('[Relay] Failed to subscribe trajectorySummaries:', err);
                SwitcherProxy._trajectoryObsPromise = null;
                return null;
            });
        }
        return SwitcherProxy._trajectoryObsPromise;
    }
    /**
     * Check whether the IDE currently has any running Cascade / Agent task.
     */
    static async hasRunningCascadeTask(vscodeApi) {
        try {
            const obs = await SwitcherProxy.getTrajectoryObservable(vscodeApi);
            if (!obs || typeof obs.get !== 'function') {
                return { busy: false, runningCount: 0, available: false };
            }
            const state = await Promise.resolve(obs.get());
            const data = state && state.data !== undefined ? state.data : state;
            if (!data) {
                return { busy: false, runningCount: 0, available: true };
            }
            const entries = data instanceof Map
                ? Array.from(data.values())
                : (typeof data.values === 'function' && !Array.isArray(data)
                    ? Array.from(data.values())
                    : (Array.isArray(data) ? data : Object.values(data)));
            let runningCount = 0;
            for (const entry of entries) {
                const raw = entry && entry.value !== undefined ? entry.value : entry;
                if (SwitcherProxy.isSummaryBusy(raw)) {
                    runningCount++;
                }
            }
            return { busy: runningCount > 0, runningCount, available: true };
        }
        catch (err) {
            console.warn('[Relay] hasRunningCascadeTask error:', err);
            return { busy: false, runningCount: 0, available: false };
        }
    }
    /**
     * Listen for trajectorySummaries state changes (triggers pending rotation as soon as running task finishes).
     */
    static async onTrajectoryStateChange(vscodeApi, listener) {
        if (typeof listener !== 'function') {
            return { dispose: () => { } };
        }
        const obs = await SwitcherProxy.getTrajectoryObservable(vscodeApi);
        if (!obs || typeof obs.onDidChange !== 'function') {
            return { dispose: () => { } };
        }
        const sub = obs.onDidChange(() => {
            try {
                listener();
            }
            catch (err) {
                console.warn('[Relay] trajectory listener error:', err);
            }
        });
        if (sub && typeof sub.dispose === 'function') {
            return sub;
        }
        return { dispose: () => { } };
    }
    /**
     * Create and launch an external standalone Node.js script to complete account switching.
     * Cross-platform (Windows/Linux/macOS).
     *
     * Flow:
     * 1. Generate a standalone Node.js script containing the full injection logic
     * 2. Spawn the detached process in a platform-specific way
     * 3. Wait for IDE exit -> inject credentials -> restart IDE
     *
     * @param accessToken OAuth access token
     * @param refreshToken OAuth refresh token
     * @param expiry Token expiration timestamp (seconds)
     * @param dbPathOverride Optional database path override
     * @param exePathOverride Optional Antigravity executable path override (per platform)
     * @param processWaitSeconds Wait timeout in seconds for process exit/start (default 10s; 20-30s recommended on slower machines)
     */
    static async executeExternalSwitch(accessToken, refreshToken, expiry, email, dbPathOverride, exePathOverride, processWaitSeconds = 10, targetClient = 'all', idToken, systemCredential) {
        const tempDir = os.tmpdir();
        const timestamp = Date.now();
        const mainScriptPath = path.join(tempDir, `agy_relay_switch_${timestamp}.js`);
        const logPath = path.join(tempDir, `agy_relay_switch_${timestamp}.log`);
        // Resolve node_modules path under the extension root
        const extensionRoot = path.join(__dirname, '..');
        const nodeModulesPath = path.join(extensionRoot, 'node_modules');
        const platform = os.platform();
        // Locate system Node.js executable
        // In Electron, process.execPath points to the Electron binary, not Node.js
        let nodeExe = '';
        if (platform === 'win32') {
            // Windows: probe common Node.js installation paths
            const possibleNodePaths = [
                path.join(process.env.PROGRAMFILES || '', 'nodejs', 'node.exe'),
                path.join(process.env['PROGRAMFILES(X86)'] || '', 'nodejs', 'node.exe'),
                path.join(process.env.LOCALAPPDATA || '', 'Programs', 'nodejs', 'node.exe'),
                path.join(process.env.APPDATA || '', 'npm', 'node.exe'),
                'C:\\Program Files\\nodejs\\node.exe',
                'C:\\nodejs\\node.exe',
            ];
            for (const p of possibleNodePaths) {
                if (fs.existsSync(p)) {
                    nodeExe = p;
                    break;
                }
            }
            // Fallback to `where node`
            if (!nodeExe) {
                try {
                    const result = (0, child_process_1.execSync)('where node', { encoding: 'utf-8', windowsHide: true });
                    const lines = result.trim().split('\n');
                    if (lines.length > 0 && fs.existsSync(lines[0].trim())) {
                        nodeExe = lines[0].trim();
                    }
                }
                catch (e) {
                    // ignore
                }
            }
        }
        else {
            // Linux/macOS: locate via `which node`
            try {
                nodeExe = (0, child_process_1.execSync)('which node', { encoding: 'utf-8' }).trim();
            }
            catch (e) {
                nodeExe = '/usr/bin/node';
            }
        }
        if (!nodeExe || !fs.existsSync(nodeExe)) {
            throw new Error('Cannot find Node.js executable');
        }
        // Resolve all target database paths (updates both IDE and 2.6+ tool directories)
        const targetDbPaths = (0, constants_1.getActiveDbPaths)(targetClient, dbPathOverride);
        // Generate cross-platform standalone Node.js switch script
        const mainScriptContent = `
const fs = require('fs');
const path = require('path');
const { execSync, spawn } = require('child_process');

// === Configuration ===
const LOG_PATH = ${JSON.stringify(logPath)};
const DB_PATHS = ${JSON.stringify(targetDbPaths)};
const CLI_SESSION_PATH = ${JSON.stringify(constants_1.CLI_SESSION_PATH)};
const NODE_MODULES = ${JSON.stringify(nodeModulesPath)};
const SQL_JS_PATH = path.join(NODE_MODULES, 'sql.js');
const ACCESS_TOKEN = ${JSON.stringify(accessToken)};
const REFRESH_TOKEN = ${JSON.stringify(refreshToken)};
const EXPIRY = ${expiry};
const EMAIL = ${JSON.stringify(email)};
const ID_TOKEN = ${JSON.stringify(idToken || '')};
const SYSTEM_WRITER_ID = ${JSON.stringify(systemCredential?.writer_id || "VSnLE6XQhoSI7lnhSw6atHCetkZuAKFscXVAkNNqKqM")};
const SYSTEM_AICODE_SIGN_OUT_ATTEMPTED_AT = ${JSON.stringify(systemCredential?.aicode_scope_sign_out_attempted_at || Math.floor(Date.now() / 1000))};
const PLATFORM = ${JSON.stringify(platform)};
const EXE_PATH_OVERRIDE = ${JSON.stringify(exePathOverride || {})};
const PROCESS_WAIT_SECONDS = ${processWaitSeconds};

// === Logging ===
function log(msg) {
    const ts = new Date().toISOString();
    const line = \`[\${ts}] \${msg}\\n\`;
    fs.appendFileSync(LOG_PATH, line);
    // Console output omitted; logs are written only to file
}

// === Sleep helper ===
function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

// === Check Antigravity process ===
function isAntigravityRunning() {
    try {
        if (PLATFORM === 'win32') {
            const result = execSync('tasklist /NH 2>nul', { encoding: 'utf-8', shell: true, windowsHide: true });
            const lower = result.toLowerCase();
            const running = lower.includes('antigravity.exe') || lower.includes('antigravity ide.exe') || lower.includes('agy.exe');
            log('Process check result: ' + (running ? 'running' : 'exited'));
            return running;
        } else {
            // Linux/macOS
            const result = execSync('pgrep -i antigravity || pgrep -x agy || true', { encoding: 'utf-8' });
            return result.trim().length > 0;
        }
    } catch (e) {
        log('Process check error: ' + (e.message || e));
        return false;
    }
}

// === Force-kill all Antigravity processes ===
function killAllAntigravity() {
    log('Force-closing all Antigravity / agy processes...');
    try {
        if (PLATFORM === 'win32') {
            // Windows: kill Antigravity.exe, Antigravity IDE.exe, and agy.exe language server processes
            try {
                execSync('taskkill /F /IM Antigravity.exe /T 2>nul', { 
                    encoding: 'utf-8', 
                    shell: true, 
                    windowsHide: true,
                    timeout: 10000
                });
            } catch (e) {
                log('taskkill Antigravity.exe finished (may not be running): ' + (e.message || ''));
            }
            try {
                execSync('taskkill /F /IM "Antigravity.exe" /T 2>nul', { 
                    encoding: 'utf-8', 
                    shell: true, 
                    windowsHide: true,
                    timeout: 10000
                });
            } catch (e) {}
            try {
                execSync('taskkill /F /IM "Antigravity IDE.exe" /T 2>nul', { 
                    encoding: 'utf-8', 
                    shell: true, 
                    windowsHide: true,
                    timeout: 10000
                });
            } catch (e) {
                log('taskkill Antigravity IDE.exe finished (may not be running): ' + (e.message || ''));
            }
            try {
                execSync('taskkill /F /IM agy.exe /T 2>nul', { 
                    encoding: 'utf-8', 
                    shell: true, 
                    windowsHide: true,
                    timeout: 10000
                });
                log('taskkill agy.exe completed');
            } catch (e) {
                log('taskkill agy.exe finished (may not be running): ' + (e.message || ''));
            }
            log('taskkill commands completed');
        } else {
            // Linux/macOS: use pkill
            try {
                execSync('pkill -9 -i antigravity || true', { encoding: 'utf-8' });
                execSync('pkill -9 -x agy || true', { encoding: 'utf-8' });
                log('pkill commands completed');
            } catch (e) {
                log('pkill finished: ' + (e.message || ''));
            }
        }
    } catch (e) {
        log('Error while closing processes: ' + (e.message || e));
    }
    log('Process termination step finished');
}

// === Wait for process exit ===
async function waitForProcessExit(maxWaitSec = 30) {
    log('Waiting for Antigravity and agy processes to exit...');
    const startTime = Date.now();
    while ((Date.now() - startTime) < maxWaitSec * 1000) {
        if (!isAntigravityRunning()) {
            log('All Antigravity / agy processes exited; waiting 1.5s for file locks to release...');
            await sleep(1500);
            return true;
        }
        await sleep(500);
    }
    log('Reached max wait timeout (' + maxWaitSec + 's); proceeding with injection');
    return true;
}
// === Protobuf encoding/decoding ===
function encodeVarint(v) {
    const buf = [];
    while (v >= 128) {
        buf.push((v % 128) | 128);
        v = Math.floor(v / 128);
    }
    buf.push(v);
    return Buffer.from(buf);
}

function readVarint(data, offset) {
    let result = 0;
    let multiplier = 1;
    let pos = offset;
    while (true) {
        const byte = data[pos];
        result += (byte & 127) * multiplier;
        pos++;
        if (!(byte & 128)) break;
        multiplier *= 128;
    }
    return [result, pos];
}

function skipField(data, offset, wireType) {
    if (wireType === 0) return readVarint(data, offset)[1];
    if (wireType === 1) return offset + 8;
    if (wireType === 2) {
        const [len, off] = readVarint(data, offset);
        return off + len;
    }
    if (wireType === 5) return offset + 4;
    return offset;
}

function removeField(data, fieldNum) {
    let res = Buffer.alloc(0);
    let off = 0;
    while (off < data.length) {
        const start = off;
        if (off >= data.length) break;
        const [tag, tagOff] = readVarint(data, off);
        const wire = tag & 7;
        const currentField = Math.floor(tag / 8);
        if (currentField === fieldNum) {
            off = skipField(data, tagOff, wire);
        } else {
            off = skipField(data, tagOff, wire);
            res = Buffer.concat([res, data.subarray(start, off)]);
        }
    }
    return res;
}

function encodeLenDelim(fieldNum, data) {
    const tag = (fieldNum << 3) | 2;
    return Buffer.concat([encodeVarint(tag), encodeVarint(data.length), data]);
}

function encodeStringField(fieldNum, value) {
    return encodeLenDelim(fieldNum, Buffer.from(value, 'utf-8'));
}

function createOAuthInfo(at, rt, exp) {
    const f1 = encodeStringField(1, at);
    const f2 = encodeStringField(2, "Bearer");
    const f3 = encodeStringField(3, rt);
    const tsMsg = Buffer.concat([
        encodeVarint((1 << 3) | 0), encodeVarint(exp),
        encodeVarint((2 << 3) | 0), encodeVarint(0)
    ]);
    const f4 = encodeLenDelim(4, tsMsg);
    return Buffer.concat([f1, f2, f3, f4]);
}

function createEmailField(email) {
    return encodeStringField(2, email);
}

function createOldFormatField(at, rt, exp) {
    const info = createOAuthInfo(at, rt, exp);
    return encodeLenDelim(6, info);
}

function createMinimalUserStatusPayload(email) {
    return Buffer.concat([
        encodeStringField(3, email),
        encodeStringField(7, email)
    ]);
}

function createUnifiedStateEntry(sentinelKey, payload) {
    const payloadB64 = payload.toString('base64');
    const inner2 = encodeStringField(1, payloadB64);
    const inner1 = encodeStringField(1, sentinelKey);
    const inner = Buffer.concat([inner1, encodeLenDelim(2, inner2)]);
    const outer = encodeLenDelim(1, inner);
    return outer.toString('base64');
}

// === Backup cleanup ===
function cleanOldBackups(dbPath, maxBackups = 5) {
    try {
        const dir = path.dirname(dbPath);
        const base = path.basename(dbPath);
        const files = fs.readdirSync(dir);
        
        // Match files starting with state.vscdb.ag-backup-
        const backupPrefix = base + '.ag-backup-';
        const backups = files
            .filter(f => f.startsWith(backupPrefix))
            .map(f => {
                const fullPath = path.join(dir, f);
                let stat;
                try {
                    stat = fs.statSync(fullPath);
                } catch (e) {
                    return null;
                }
                return { name: f, path: fullPath, mtime: stat.mtimeMs };
            })
            .filter(item => item !== null)
            // Sort by mtime descending (newest first)
            .sort((a, b) => b.mtime - a.mtime);
            
        if (backups.length > maxBackups) {
            const filesToDelete = backups.slice(maxBackups);
            log('Found ' + backups.length + ' backups exceeding limit ' + maxBackups + '; cleaning old backups...');
            for (const file of filesToDelete) {
                try {
                    fs.unlinkSync(file.path);
                    log('Deleted old backup: ' + file.name);
                } catch (err) {
                    log('Failed to delete backup ' + file.name + ': ' + err.message);
                }
            }
        }
    } catch (e) {
        log('Backup cleanup error: ' + e.message);
    }
}

// === Load sql.js (pure WASM, no native deps) ===
async function loadSqlJs() {
    module.paths.push(NODE_MODULES);
    const initSqlJs = require(SQL_JS_PATH);
    const SQL = await initSqlJs();
    log('sql.js (WASM) loaded');
    return SQL;
}

// === Inject into a single database ===
async function injectTokenToSingleDb(dbPath, SQL) {
    log('Starting token injection into database: ' + dbPath);
    
    if (!fs.existsSync(dbPath)) {
        log('Skipped: database file not found: ' + dbPath);
        return { success: false, skipped: true, dbPath };
    }
    
    let backupPath = '';
    try {
        backupPath = dbPath + '.ag-backup-' + Date.now();
        fs.copyFileSync(dbPath, backupPath);
        log('Created database backup: ' + backupPath);
        cleanOldBackups(dbPath, 5);
    } catch (e) {
        log('Failed to create or clean backup (continuing injection): ' + (e.message || e));
    }

    try {
        const dbBuffer = fs.readFileSync(dbPath);
        if (dbBuffer.length > 0) {
            const magic = dbBuffer.toString('utf-8', 0, 15);
            if (!magic.startsWith('SQLite format 3')) {
                throw new Error('Corrupted or invalid SQLite 3 database file: ' + dbPath);
            }
        } else {
            throw new Error('Database file is empty (0 bytes): ' + dbPath);
        }

        const db = new SQL.Database(dbBuffer);
        const KEY_OLD = 'jetskiStateSync.agentManagerInitState';
        const KEY_NEW = 'antigravityUnifiedStateSync.oauthToken';
        const KEY_ONBOARD = 'antigravityOnboarding';
        
        // 1. Inject new unified oauthToken format (omit volatile id_token JWT)
        try {
            const oauthInfo = createOAuthInfo(ACCESS_TOKEN, REFRESH_TOKEN, EXPIRY);
            const oauthTokenB64 = createUnifiedStateEntry("oauthTokenInfoSentinelKey", oauthInfo);
            db.run("INSERT OR REPLACE INTO ItemTable (key, value) VALUES (?, ?)", [KEY_NEW, oauthTokenB64]);
            log('[' + path.basename(path.dirname(path.dirname(path.dirname(dbPath)))) + '] Unified oauthToken injected');
        } catch (e) {
            log('New format injection error: ' + e.message);
        }

        // 2. Inject userStatus (required by Antigravity 2.6+ auth chain)
        try {
            const userStatusPayload = createMinimalUserStatusPayload(EMAIL);
            const userStatusB64 = createUnifiedStateEntry("userStatusSentinelKey", userStatusPayload);
            db.run("INSERT OR REPLACE INTO ItemTable (key, value) VALUES (?, ?)", ["antigravityUnifiedStateSync.userStatus", userStatusB64]);
            log('[' + path.basename(path.dirname(path.dirname(path.dirname(dbPath)))) + '] userStatus injected');
        } catch (e) {
            log('userStatus injection error: ' + e.message);
        }

        // 3. Delete legacy agentManagerInitState to prevent stale UserID conflicts
        try {
            db.run("DELETE FROM ItemTable WHERE key = ?", [KEY_OLD]);
        } catch (e) {}

        // 4. Onboarding flag
        db.run("INSERT OR REPLACE INTO ItemTable (key, value) VALUES (?, ?)", [KEY_ONBOARD, "true"]);

        // 5. Update google.google-antigravity extension state (prevents 2.7.0 re-login prompt on restart)
        try {
            const extStmt = db.prepare("SELECT value FROM ItemTable WHERE key = 'google.google-antigravity'");
            if (extStmt.step()) {
                const row = extStmt.get();
                if (row && row[0]) {
                    const extObj = JSON.parse(row[0]);
                    extObj['agy.onboarding.lastLoginUsername'] = EMAIL;
                    extObj['agy.onboarding.lastLoginIsGcpTos'] = 'false';

                    let storage = extObj['antigravity-storage'];
                    const isStringStorage = typeof storage === 'string';
                    if (isStringStorage) {
                        try { storage = JSON.parse(storage); } catch (e) { storage = null; }
                    }
                    if (storage && typeof storage === 'object') {
                        storage['agy.onboarding.lastLoginUsername'] = EMAIL;
                        storage['agy.onboarding.lastLoginIsGcpTos'] = 'false';
                        extObj['antigravity-storage'] = isStringStorage ? JSON.stringify(storage) : storage;
                    }

                    db.run("INSERT OR REPLACE INTO ItemTable (key, value) VALUES ('google.google-antigravity', ?)", [JSON.stringify(extObj)]);
                    log('[' + path.basename(path.dirname(path.dirname(path.dirname(dbPath)))) + '] google.google-antigravity extension state synced');
                }
            }
            extStmt.free();
        } catch (e) {
            log('google.google-antigravity extension state update error: ' + e.message);
        }

        // 6. Clean avatar and transient auth status (preserve authSync keyring state)
        try {
            db.run("DELETE FROM ItemTable WHERE key = 'antigravity.profileUrl'");
            db.run("DELETE FROM ItemTable WHERE key = ?", ["antigravityAuthStatus"]);
        } catch (e) {}
        
        // Write back to disk
        const data = db.export();
        const buffer = Buffer.from(data);
        fs.writeFileSync(dbPath, buffer);
        log('[' + path.basename(path.dirname(path.dirname(path.dirname(dbPath)))) + '] Database written to disk');
        
        db.close();
        return { success: true, backupPath, dbPath };
    } catch (e) {
        log('Injection error: ' + e.message);
        return { success: false, backupPath, dbPath, error: e };
    }
}

// === Format credential timestamp into timezone microsecond format ===
function formatCredentialExpiry(expSeconds) {
    const date = new Date((expSeconds || Math.floor(Date.now() / 1000) + 3599) * 1000);
    const pad = (n, s) => String(n).padStart(s || 2, '0');
    const offsetMinutes = -date.getTimezoneOffset();
    const sign = offsetMinutes >= 0 ? '+' : '-';
    const abs = Math.abs(offsetMinutes);
    const millis = date.getMilliseconds();
    const micros = pad(millis, 3) + '0000';
    return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate()) + 'T'
        + pad(date.getHours()) + ':' + pad(date.getMinutes()) + ':' + pad(date.getSeconds()) + '.' + micros
        + sign + pad(Math.floor(abs / 60)) + ':' + pad(abs % 60);
}

// === Sync OS native credential manager (gemini:antigravity) ===
function syncSystemKeyring() {
    log('Syncing OS native credential manager (gemini:antigravity)...');
    const secretObj = {
        token: {
            access_token: ACCESS_TOKEN,
            token_type: "Bearer",
            refresh_token: REFRESH_TOKEN,
            expiry: formatCredentialExpiry(EXPIRY),
            expires_in: 3599
        },
        auth_method: "consumer",
        id_token_email: EMAIL,
        writer_id: SYSTEM_WRITER_ID,
        aicode_scope_sign_out_attempted_at: SYSTEM_AICODE_SIGN_OUT_ATTEMPTED_AT
    };
    const secretJson = JSON.stringify(secretObj);

    if (PLATFORM === 'win32') {
        const tempDir = path.dirname(LOG_PATH);
        const psFile = path.join(tempDir, 'cred_write_' + Date.now() + '.ps1');
        const dataFile = path.join(tempDir, 'cred_data_' + Date.now() + '.json');
        const safeDataPath = JSON.stringify(dataFile);
        const psLines = [
            '$Definition = @"',
            'using System;',
            'using System.Runtime.InteropServices;',
            'public class CredMgr {',
            '    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]',
            '    public struct CREDENTIAL {',
            '        public uint Flags;',
            '        public uint Type;',
            '        public string TargetName;',
            '        public string Comment;',
            '        public long LastWritten;',
            '        public uint CredentialBlobSize;',
            '        public IntPtr CredentialBlob;',
            '        public uint Persist;',
            '        public uint AttributeCount;',
            '        public IntPtr Attributes;',
            '        public string TargetAlias;',
            '        public string UserName;',
            '    }',
            '    [DllImport("advapi32.dll", EntryPoint = "CredWriteW", CharSet = CharSet.Unicode, SetLastError = true)]',
            '    public static extern bool CredWrite(ref CREDENTIAL credential, uint flags);',
            '    [DllImport("advapi32.dll", EntryPoint = "CredDeleteW", CharSet = CharSet.Unicode, SetLastError = true)]',
            '    public static extern bool CredDelete(string target, uint type, int reservedFlag);',
            '    public static bool Write(string target, string userName, string secret) {',
            '        CredDelete(target, 1, 0);',
            '        byte[] b = System.Text.Encoding.UTF8.GetBytes(secret);',
            '        IntPtr blobPtr = Marshal.AllocHGlobal(b.Length);',
            '        Marshal.Copy(b, 0, blobPtr, b.Length);',
            '        var cred = new CREDENTIAL {',
            '            Flags = 0, Type = 1, TargetName = target, Comment = null, LastWritten = 0,',
            '            CredentialBlobSize = (uint)b.Length, CredentialBlob = blobPtr, Persist = 2,',
            '            AttributeCount = 0, Attributes = IntPtr.Zero, TargetAlias = null, UserName = userName',
            '        };',
            '        bool ok = CredWrite(ref cred, 0);',
            '        Marshal.FreeHGlobal(blobPtr);',
            '        return ok;',
            '    }',
            '}',
            '"@',
            'Add-Type -TypeDefinition $Definition',
            '$secret = Get-Content -Raw -LiteralPath ' + safeDataPath,
            '[CredMgr]::Write("gemini:antigravity", "antigravity", $secret)'
        ];
        try {
            fs.writeFileSync(dataFile, secretJson, 'utf-8');
            fs.writeFileSync(psFile, psLines.join(String.fromCharCode(13, 10)), 'utf-8');
            const result = execSync('powershell -ExecutionPolicy Bypass -File "' + psFile + '"', { encoding: 'utf-8', windowsHide: true });
            log('Windows Credential Manager sync result: ' + result.trim());
        } catch (e) {
            log('Windows Credential Manager sync error: ' + (e.message || e));
        } finally {
            try { fs.unlinkSync(psFile); } catch {}
            try { fs.unlinkSync(dataFile); } catch {}
        }
    } else if (PLATFORM === 'darwin') {
        try {
            const payloadB64 = Buffer.from(secretJson).toString('base64');
            const fullKeyringValue = 'go-keyring-base64:' + payloadB64;
            execSync('security delete-generic-password -s gemini -a antigravity 2>/dev/null || true');
            execSync('security add-generic-password -s gemini -a antigravity -w "' + fullKeyringValue + '" -A');
            log('macOS Keychain credential synced');
        } catch (e) {
            log('macOS Keychain sync error: ' + (e.message || e));
        }
    }
}

// === Inject all target databases with atomic rollback on failure ===
async function injectAllDatabases() {
    log('Starting coordinated injection; target DB count: ' + DB_PATHS.length);
    const SQL = await loadSqlJs();
    const results = [];
    let hasFailure = false;
    
    for (const p of DB_PATHS) {
        const res = await injectTokenToSingleDb(p, SQL);
        results.push(res);
        if (!res.success && !res.skipped) {
            hasFailure = true;
            break;
        }
    }
    
    if (hasFailure) {
        log('Detected partial DB injection failure; rolling back atomically...');
        for (const res of results) {
            if (res.backupPath && fs.existsSync(res.backupPath)) {
                try {
                    fs.copyFileSync(res.backupPath, res.dbPath);
                    log('Restored backup: ' + res.dbPath);
                } catch (rErr) {
                    log('Failed to restore backup: ' + res.dbPath + ' (' + (rErr.message || rErr) + ')');
                }
            }
        }
        return false;
    }
    
    // 1. Sync OS native credential manager (gemini:antigravity)
    try {
        syncSystemKeyring();
    } catch (keyringErr) {
        log('OS credential sync error: ' + keyringErr.message);
    }

    // 2. Sync CLI session credentials and account index
    try {
        const homeDir = PLATFORM === 'win32' ? (process.env.USERPROFILE || '') : (process.env.HOME || '');
        const targetTokenPaths = [
            CLI_SESSION_PATH,
            path.join(homeDir, '.gemini', 'antigravity-cli', 'antigravity-oauth-token')
        ];

        const cliPayloadObj = {
            token: {
                access_token: ACCESS_TOKEN,
                token_type: "Bearer",
                refresh_token: REFRESH_TOKEN,
                expiry: formatCredentialExpiry(EXPIRY),
                expires_in: 3599
            },
            auth_method: "consumer",
            id_token_email: EMAIL
        };
        const cliPayload = JSON.stringify(cliPayloadObj, null, 2);

        for (const tokenFile of targetTokenPaths) {
            try {
                if (tokenFile && fs.existsSync(path.dirname(tokenFile))) {
                    fs.writeFileSync(tokenFile, cliPayload, 'utf-8');
                    log('Synced CLI session credential: ' + tokenFile);
                }
            } catch (err) {
                log('Failed to sync CLI credential file ' + tokenFile + ': ' + (err.message || err));
            }
        }

        const googleAccountsFile = path.join(homeDir, '.gemini', 'google_accounts.json');
        if (fs.existsSync(googleAccountsFile) || fs.existsSync(path.join(homeDir, '.gemini'))) {
            try {
                const accountsObj = { active: EMAIL, old: [] };
                fs.writeFileSync(googleAccountsFile, JSON.stringify(accountsObj, null, 2), 'utf-8');
                log('Synced google_accounts.json: ' + googleAccountsFile);
            } catch (err) {
                log('Failed to sync google_accounts.json: ' + (err.message || err));
            }
        }
    } catch (cliErr) {
        log('CLI session credential sync warning (non-fatal): ' + cliErr.message);
    }
    
    return true;
}

// === Start IDE ===
function startIDE() {
    log('Starting Antigravity IDE...');
    
    try {
        if (PLATFORM === 'win32') {
            // Prefer configured path override
            let exePath = '';
            const override = EXE_PATH_OVERRIDE.win32 && EXE_PATH_OVERRIDE.win32.trim();
            if (override) {
                exePath = override;
            } else {
                // Three-tier probe for Antigravity IDE executable
                // 1. Check registry URL Scheme (antigravity-ide protocol)
                const regKeys = [
                    'HKCU\\Software\\Classes\\antigravity-ide\\shell\\open\\command',
                    'HKLM\\Software\\Classes\\antigravity-ide\\shell\\open\\command'
                ];
                
                for (const key of regKeys) {
                    try {
                        const output = execSync('reg query "' + key + '" /ve', { 
                            encoding: 'utf-8', 
                            stdio: ['ignore', 'pipe', 'ignore'],
                            windowsHide: true 
                        });
                        const match = output.match(/REG_SZ\\s+"([^"]+)"/i) || output.match(/REG_SZ\\s+(.+)$/im);
                        if (match && match[1]) {
                            const p = match[1].trim();
                            if (fs.existsSync(p)) {
                                exePath = p;
                                break;
                            }
                        }
                    } catch (e) {}
                }

                // 2. Check Uninstall registry keys
                if (!exePath) {
                    const uninstallKeys = [
                        'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
                        'HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall'
                    ];
                    for (const ukey of uninstallKeys) {
                        try {
                            const searchOutput = execSync('reg query "' + ukey + '" /s /f "Antigravity IDE"', {
                                encoding: 'utf-8',
                                stdio: ['ignore', 'pipe', 'ignore'],
                                windowsHide: true
                            });
                            const lines = searchOutput.split('\\n');
                            let foundSubKey = '';
                            for (const line of lines) {
                                if (line.trim().startsWith('HKEY_')) {
                                    foundSubKey = line.trim();
                                    break; 
                                }
                            }
                            if (foundSubKey) {
                                const iconOutput = execSync('reg query "' + foundSubKey + '" /v "DisplayIcon"', {
                                    encoding: 'utf-8',
                                    stdio: ['ignore', 'pipe', 'ignore'],
                                    windowsHide: true
                                });
                                const iconMatch = iconOutput.match(/REG_SZ\\s+"([^"]+)"/i) || iconOutput.match(/REG_SZ\\s+(.+)$/im);
                                if (iconMatch && iconMatch[1]) {
                                    const iconPath = iconMatch[1].trim().replace(/"/g, '');
                                    if (fs.existsSync(iconPath)) {
                                        exePath = iconPath;
                                        break;
                                    }
                                }
                                
                                const locOutput = execSync('reg query "' + foundSubKey + '" /v "InstallLocation"', {
                                    encoding: 'utf-8',
                                    stdio: ['ignore', 'pipe', 'ignore'],
                                    windowsHide: true
                                });
                                const locMatch = locOutput.match(/REG_SZ\\s+"([^"]+)"/i) || locOutput.match(/REG_SZ\\s+(.+)$/im);
                                if (locMatch && locMatch[1]) {
                                    const locPath = locMatch[1].trim().replace(/"/g, '');
                                    const p = path.join(locPath, 'Antigravity IDE.exe');
                                    if (fs.existsSync(p)) {
                                        exePath = p;
                                        break;
                                    }
                                }
                            }
                        } catch (e) {}
                    }
                }

                // 3. Fallback: disk path probing
                if (!exePath) {
                    const localAppData = process.env.LOCALAPPDATA || '';
                    const programFiles = process.env.ProgramFiles || 'C:/Program Files';
                    const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:/Program Files (x86)';

                    const possibleDirs = [
                        path.join(localAppData, 'Programs', 'Antigravity IDE'),
                        path.join(localAppData, 'Programs', 'Antigravity'),
                        path.join(programFiles, 'Antigravity IDE'),
                        path.join(programFilesX86, 'Antigravity IDE'),
                        path.join(programFiles, 'Antigravity'),
                        path.join(programFilesX86, 'Antigravity')
                    ];

                    for (const dir of possibleDirs) {
                        const p = path.join(dir, 'Antigravity IDE.exe');
                        if (fs.existsSync(p)) {
                            exePath = p;
                            break;
                        }
                    }
                }

                // 4. Final fallback
                if (!exePath) {
                    exePath = path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Antigravity', 'Antigravity.exe');
                }
            }
            
            log('LOCALAPPDATA: ' + (process.env.LOCALAPPDATA || ''));
            log('Resolved IDE path: ' + exePath);
            log('Path exists: ' + fs.existsSync(exePath));

            // Method 1: direct spawn of executable path
            if (exePath && fs.existsSync(exePath)) {
                log('Spawning IDE executable directly: ' + exePath);
                
                // Strip VSCODE_/ELECTRON_ env vars to avoid polluting the child process
                const cleanEnv = { ...process.env };
                Object.keys(cleanEnv).forEach(key => {
                    if (key.startsWith('VSCODE_') || key.startsWith('ELECTRON_')) {
                        delete cleanEnv[key];
                    }
                });

                const child = require('child_process').spawn(exePath, [], {
                    detached: true,
                    stdio: 'ignore',
                    env: cleanEnv
                });
                child.unref();
                log('Spawned IDE directly, PID: ' + child.pid);
                log('IDE launch command dispatched');
                return true;
            }

            // Method 2: fallback to URI protocol launch (explorer antigravity://)
            log('Executable path not found; falling back to protocol launch (explorer antigravity://)');
            const release = require('os').release();
            let isWin11 = false;
            try {
                const build = parseInt(release.split('.')[2] || '0');
                isWin11 = build >= 22000;
                log('Windows version: ' + release + (isWin11 ? ' (Win11+)' : ' (Win10 or older)'));
            } catch (verErr) {
                log('Version check failed, defaulting to non-Win11: ' + verErr.message);
                isWin11 = false;
            }

            if (isWin11) {
                try {
                    const result1 = require('child_process').execSync(
                        'explorer antigravity://',
                        { encoding: 'utf-8', timeout: 10000 }
                    );
                    log('Protocol launch output: ' + (result1 || '(none)'));
                    return true;
                } catch (e1) {
                    log('Protocol launch threw error: ' + (e1.message || e1));
                    log('Waiting 3s to check if IDE process started...');
                    
                    try {
                        require('child_process').execSync(
                            'ping -n 4 127.0.0.1 > nul',
                            { encoding: 'utf-8', windowsHide: true, timeout: 10000 }
                        );
                    } catch (waitErr) {}
                    
                    if (isAntigravityRunning()) {
                        log('Protocol launch confirmed (process is running)');
                        return true;
                    }
                }
            }
            
            log('All Windows launch methods failed');
            return false;
            
        } else if (PLATFORM === 'darwin') {
            // macOS: prefer configured override, then Antigravity IDE.app, then Antigravity.app
            let appPath = '';
            const override = EXE_PATH_OVERRIDE.darwin && EXE_PATH_OVERRIDE.darwin.trim();
            if (override) {
                appPath = override;
            } else {
                const newApp = '/Applications/Antigravity IDE.app';
                const oldApp = '/Applications/Antigravity.app';
                appPath = fs.existsSync(newApp) ? newApp : oldApp;
            }
            
            log('Resolved macOS App path: ' + appPath);
            if (fs.existsSync(appPath)) {
                execSync(\`open "\${appPath}"\`);
                log('Launched via App path');
                return true;
            }
            log('App path missing; trying protocol launch');
            execSync('open antigravity://');
            return true;
            
        } else {
            // Linux: prefer configured override, otherwise three-tier probe
            let exePath = '';
            const override = EXE_PATH_OVERRIDE.linux && EXE_PATH_OVERRIDE.linux.trim();
            if (override) {
                exePath = override;
            } else {
                // 1. Lookup via PATH using which
                const commands = ['antigravity-ide', 'antigravity'];
                for (const cmd of commands) {
                    try {
                        const output = execSync('which ' + cmd, {
                            encoding: 'utf-8',
                            stdio: ['ignore', 'pipe', 'ignore']
                        }).trim();
                        if (output && fs.existsSync(output)) {
                            exePath = output;
                            break;
                        }
                    } catch (e) {}
                }

                // 2. Fallback: disk path probing
                if (!exePath) {
                    const home = process.env.HOME || '';
                    const possiblePaths = [
                        '/usr/bin/antigravity-ide',
                        '/usr/local/bin/antigravity-ide',
                        '/opt/antigravity-ide/antigravity-ide',
                        '/snap/bin/antigravity-ide',
                        path.join(home, '.local/bin/antigravity-ide'),
                        '/usr/bin/antigravity',
                        '/usr/local/bin/antigravity',
                        '/opt/antigravity/antigravity',
                        '/snap/bin/antigravity',
                        path.join(home, '.local/bin/antigravity')
                    ];

                    for (const p of possiblePaths) {
                        if (fs.existsSync(p)) {
                            exePath = p;
                            break;
                        }
                    }
                }

                // 3. Final fallback
                if (!exePath) {
                    exePath = '/usr/bin/antigravity-ide';
                }
            }
            
            log('Linux launch path: ' + exePath);
            if (fs.existsSync(exePath)) {
                log('Found executable: ' + exePath);
                spawn(exePath, [], { detached: true, stdio: 'ignore' }).unref();
                return true;
            }
            
            // Fallback to xdg-open
            log('Executable not found; trying protocol launch');
            try {
                execSync('xdg-open antigravity://');
                return true;
            } catch (e) {
                log('Linux launch failed: ' + e.message);
            }
        }
    } catch (e) {
        log('Failed to start IDE: ' + e.message);
    }
    
    return false;
}

// === Main workflow ===
async function main() {
    log('========================================');
    log('Antigravity Relay account switch proxy started');
    log('Platform: ' + PLATFORM);
    log('Target DBs: ' + DB_PATHS.join(' , '));
    log('========================================');
    
    // 1. Wait briefly for VS Code quit command
    const initialWait = Math.max(2, Math.floor(PROCESS_WAIT_SECONDS / 5));
    log('Waiting ' + initialWait + 's for main process quit command...');
    await sleep(initialWait * 1000);
    
    // 2. Force-close all Antigravity processes
    killAllAntigravity();
    
    // 3. Wait for IDE processes to exit
    const exitWait = Math.max(5, Math.floor(PROCESS_WAIT_SECONDS / 2));
    await waitForProcessExit(exitWait);
    
    // 4. Extra wait to ensure file locks are released
    const releaseWait = Math.max(3, Math.floor(PROCESS_WAIT_SECONDS / 3));
    log('Waiting ' + releaseWait + 's for resource locks to clear...');
    await sleep(releaseWait * 1000);
    
    // 5. Inject token
    const injected = await injectAllDatabases();
    if (!injected) {
        log('Injection failed; aborting');
        process.exit(1);
    }
    
    // 6. Wait briefly to ensure writes are flushed
    await sleep(1000);
    
    // 7. Start IDE
    const started = startIDE();
    if (started) {
        log('IDE launch command dispatched');
    } else {
        log('Failed to launch IDE; please open Antigravity manually');
    }
    
    log('========================================');
    log('Account switch workflow completed');
    log('========================================');
    
    // Self-cleanup
    await sleep(2000);
    try {
        fs.unlinkSync(${JSON.stringify(mainScriptPath)});
    } catch (e) {}
    
    process.exit(0);
}

main().catch(e => {
    log('Fatal error: ' + e.message);
    process.exit(1);
});
`;
        // Write main script
        fs.writeFileSync(mainScriptPath, mainScriptContent, 'utf-8');
        // Syntax check generated script with node -c
        try {
            (0, child_process_1.execSync)(`"${nodeExe}" -c "${mainScriptPath}"`, { encoding: 'utf-8', windowsHide: true });
        }
        catch (checkErr) {
            console.error('[Relay] Generated switch script failed syntax check:', checkErr);
            throw new Error(`Generated switch script syntax check failed: ${checkErr.message}`);
        }
        // Launch detached script per platform
        if (platform === 'win32') {
            // Windows: wrap via VBScript for full detachment
            const vbsPath = path.join(tempDir, `agy_relay_launch_${timestamp}.vbs`);
            // VBScript does not require JS-style backslash escaping
            const nodeExeVbs = nodeExe;
            const scriptPathVbs = mainScriptPath;
            // 0 = hidden window (change to 1 temporarily if debugging)
            const vbsContent = `Set WshShell = CreateObject("WScript.Shell")
WshShell.Run Chr(34) & "${nodeExeVbs}" & Chr(34) & " " & Chr(34) & "${scriptPathVbs}" & Chr(34), 0, False
`;
            fs.writeFileSync(vbsPath, vbsContent, 'utf-8');
            const child = (0, child_process_1.spawn)('wscript', [vbsPath], {
                detached: true,
                stdio: 'ignore',
                windowsHide: true
            });
            child.unref();
        }
        else {
            // Linux/macOS: run detached via nohup
            const shellCmd = `nohup "${nodeExe}" "${mainScriptPath}" > "${logPath}" 2>&1 &`;
            (0, child_process_1.spawn)('sh', ['-c', shellCmd], {
                detached: true,
                stdio: 'ignore'
            }).unref();
        }
    }
}
exports.SwitcherProxy = SwitcherProxy;