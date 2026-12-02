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
exports.AccountTreeProvider = void 0;
const vscode = __importStar(require("vscode"));
const accountManager_1 = require("./accountManager");
class AccountTreeProvider {
    constructor() {
        this._onDidChangeTreeData = new vscode.EventEmitter();
        this.onDidChangeTreeData = this._onDidChangeTreeData.event;
    }
    refresh() {
        this._onDidChangeTreeData.fire();
    }
    getTreeItem(element) {
        return element;
    }
    async getChildren(element) {
        if (!element) {
            // Root - List accounts
            const index = accountManager_1.AccountManager.loadIndex();
            return index.accounts.map(acc => {
                const isCurrent = acc.id === index.current_account_id;
                return new AccountItem(acc.email, acc.name, acc.id, isCurrent ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.Collapsed, isCurrent);
            });
        }
        else {
            // Account details - List quotas
            try {
                const account = accountManager_1.AccountManager.loadAccount(element.accountId);
                if (!account.token) {
                    return [];
                }
                // Check if token needs refresh
                let token = account.token;
                if (Date.now() / 1000 > token.expiry_timestamp - 300) {
                    const refreshed = await accountManager_1.AccountManager.refreshToken(token.refresh_token);
                    token.access_token = refreshed.accessToken;
                    token.expiry_timestamp = Math.floor(Date.now() / 1000) + refreshed.expiresIn;
                    account.token = token;
                    accountManager_1.AccountManager.saveAccount(account);
                }
                const quota = await accountManager_1.AccountManager.fetchQuotaCached(token.access_token);
                if (quota && !quota.is_error && !quota.is_forbidden) {
                    accountManager_1.AccountManager.saveAccountQuota(element.accountId, quota);
                }
                if (quota.is_forbidden) {
                    return [new QuotaItem("Forbidden", "No access", vscode.TreeItemCollapsibleState.None)];
                }
                return quota.models.map((m) => new QuotaItem(m.name, `${m.percentage}%`, vscode.TreeItemCollapsibleState.None));
            }
            catch (e) {
                return [new QuotaItem("Error", e.message, vscode.TreeItemCollapsibleState.None)];
            }
        }
    }
}
exports.AccountTreeProvider = AccountTreeProvider;
class AccountItem extends vscode.TreeItem {
    constructor(email, name, accountId, collapsibleState, isCurrent) {
        super(email, collapsibleState);
        this.email = email;
        this.name = name;
        this.accountId = accountId;
        this.collapsibleState = collapsibleState;
        this.isCurrent = isCurrent;
        this.tooltip = `${name} (${email})`;
        this.description = name;
        this.contextValue = 'account';
        if (isCurrent) {
            this.iconPath = new vscode.ThemeIcon('check', new vscode.ThemeColor('charts.green'));
        }
        else {
            this.iconPath = new vscode.ThemeIcon('account');
        }
    }
}
class QuotaItem extends vscode.TreeItem {
    constructor(label, percentage, collapsibleState) {
        super(label, collapsibleState);
        this.label = label;
        this.percentage = percentage;
        this.collapsibleState = collapsibleState;
        this.description = percentage;
        this.tooltip = `${label}: ${percentage}`;
        const num = parseInt(percentage);
        if (!isNaN(num)) {
            if (num > 50) {
                this.iconPath = new vscode.ThemeIcon('circle-filled', new vscode.ThemeColor('charts.green'));
            }
            else if (num > 20) {
                this.iconPath = new vscode.ThemeIcon('circle-filled', new vscode.ThemeColor('charts.yellow'));
            }
            else {
                this.iconPath = new vscode.ThemeIcon('circle-filled', new vscode.ThemeColor('charts.red'));
            }
        }
    }
}