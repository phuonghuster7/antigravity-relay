"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.isTlsBadDecryptError = isTlsBadDecryptError;
exports.httpRequest = httpRequest;
exports.httpGet = httpGet;
exports.httpPost = httpPost;
const axios_1 = __importDefault(require("axios"));
const DEFAULT_TIMEOUT_MS = 10000;
/**
 * Determine whether an error is a BoringSSL / OpenSSL TLS BAD_DECRYPT error.
 * Walks the cause chain to handle errors wrapped by Axios or Node TLS.
 */
function isTlsBadDecryptError(err) {
    const visited = new Set();
    let current = err;
    let depth = 0;
    while (current && typeof current === 'object' && depth < 5 && !visited.has(current)) {
        visited.add(current);
        if (current.code === 'ERR_SSL_BAD_DECRYPT') {
            return true;
        }
        if (typeof current.message === 'string' && /BAD_DECRYPT/i.test(current.message)) {
            return true;
        }
        if (typeof current.reason === 'string' && /BAD_DECRYPT/i.test(current.reason)) {
            return true;
        }
        current = current.cause;
        depth += 1;
    }
    return false;
}
/**
 * Retrieve the native fetch preserved by the VS Code extension host before proxy-agent patching.
 */
function getVscodeOriginalFetch() {
    const candidate = globalThis.__vscodeOriginalFetch;
    return typeof candidate === 'function' ? candidate : null;
}
function hasHeaderIgnoreCase(headers, name) {
    const target = name.toLowerCase();
    return Object.keys(headers).some(k => k.toLowerCase() === target);
}
function parseResponseBody(rawText) {
    if (!rawText) {
        return '';
    }
    try {
        return JSON.parse(rawText);
    }
    catch {
        return rawText;
    }
}
/**
 * Perform a fallback request using VS Code's preserved native fetch, matching Axios response/error shapes.
 */
async function requestWithOriginalFetch(originalFetch, options) {
    const timeoutMs = options.timeout ?? DEFAULT_TIMEOUT_MS;
    const headers = { ...(options.headers || {}) };
    const init = {
        method: options.method,
        headers,
    };
    if (options.method !== 'GET' && options.data !== undefined) {
        if (typeof options.data === 'string' ||
            options.data instanceof URLSearchParams ||
            Buffer.isBuffer(options.data)) {
            init.body = options.data;
        }
        else {
            init.body = JSON.stringify(options.data);
            if (!hasHeaderIgnoreCase(headers, 'Content-Type')) {
                headers['Content-Type'] = 'application/json';
            }
        }
    }
    const AbortControllerCtor = globalThis.AbortController;
    let controller = null;
    let timer = null;
    if (timeoutMs > 0 && typeof AbortControllerCtor === 'function') {
        controller = new AbortControllerCtor();
        init.signal = controller.signal;
        timer = setTimeout(() => controller.abort(), timeoutMs);
    }
    let res;
    try {
        res = await originalFetch(options.url, init);
    }
    catch (fetchErr) {
        if (fetchErr && fetchErr.name === 'AbortError') {
            const timeoutErr = new Error(`timeout of ${timeoutMs}ms exceeded`);
            timeoutErr.code = 'ECONNABORTED';
            throw timeoutErr;
        }
        throw fetchErr;
    }
    finally {
        if (timer) {
            clearTimeout(timer);
        }
    }
    const rawText = await res.text();
    const parsedData = parseResponseBody(rawText);
    if (!res.ok) {
        const httpErr = new Error(`Request failed with status code ${res.status}`);
        httpErr.response = {
            status: res.status,
            statusText: res.statusText || '',
            data: parsedData,
        };
        throw httpErr;
    }
    return {
        status: res.status,
        statusText: res.statusText || 'OK',
        data: parsedData,
    };
}
/**
 * Unified HTTP request entrypoint:
 * 1. Uses axios by default (preserving VS Code http.proxy / proxyStrictSSL settings);
 * 2. Falls back transparently to __vscodeOriginalFetch only when BoringSSL ERR_SSL_BAD_DECRYPT occurs.
 */
async function httpRequest(options) {
    const timeoutMs = options.timeout ?? DEFAULT_TIMEOUT_MS;
    try {
        const res = await axios_1.default.request({
            url: options.url,
            method: options.method,
            data: options.data,
            headers: options.headers,
            timeout: timeoutMs,
        });
        return {
            status: res.status,
            statusText: res.statusText || 'OK',
            data: res.data,
        };
    }
    catch (err) {
        if (isTlsBadDecryptError(err)) {
            const originalFetch = getVscodeOriginalFetch();
            if (originalFetch) {
                const safeUrl = options.url.split('?')[0];
                console.warn(`[Relay] TLS BAD_DECRYPT detected, falling back to __vscodeOriginalFetch for retry: ${options.method} ${safeUrl}`);
                return await requestWithOriginalFetch(originalFetch, options);
            }
        }
        throw err;
    }
}
function httpGet(url, config) {
    return httpRequest({ url, method: 'GET', ...config });
}
function httpPost(url, data, config) {
    return httpRequest({ url, method: 'POST', data, ...config });
}