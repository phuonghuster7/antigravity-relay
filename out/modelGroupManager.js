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
exports.ModelGroupManager = exports.DEFAULT_OFFICIAL_GROUPS = exports.MODEL_GROUPS_FILE = void 0;
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const constants_1 = require("./constants");
// Model groups configuration file path
exports.MODEL_GROUPS_FILE = path.join(constants_1.DATA_DIR, "model_groups.json");
/**
 * Default built-in official groups and short name rules
 */
exports.DEFAULT_OFFICIAL_GROUPS = [
    { pattern: /claude|3p|gpt/i, shortName: 'Claude' },
    { pattern: /^gemini\s+models$|^gemini$/i, shortName: 'Gemini' }
];
/**
 * Model group manager
 */
class ModelGroupManager {
    /**
     * Generate unique group ID
     */
    static generateGroupId(officialName) {
        const id = officialName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
        return id || `group_${Date.now()}`;
    }
    /**
     * Generate friendly default short name to avoid naming collisions
     * Distinguishes Gemini vs Gemini Argon
     */
    static generateDefaultShortName(officialName) {
        for (const rule of exports.DEFAULT_OFFICIAL_GROUPS) {
            if (rule.pattern.test(officialName)) {
                return rule.shortName;
            }
        }
        // Unknown advanced group: strip trailing " Models" / " models"
        const cleaned = officialName.replace(/\s+models$/i, '').trim();
        return cleaned || officialName;
    }
    /**
     * Load group configuration, migrating legacy formats automatically
     */
    static loadGroups() {
        if (!fs.existsSync(exports.MODEL_GROUPS_FILE)) {
            return { version: 2, groups: [], lastAutoGrouped: null };
        }
        try {
            const raw = JSON.parse(fs.readFileSync(exports.MODEL_GROUPS_FILE, 'utf8'));
            // Compatibility migration check: missing version or missing officialName in groups
            if (!raw.version || (Array.isArray(raw.groups) && raw.groups.some((g) => !g.officialName))) {
                return this.migrateOldConfig(raw);
            }
            return raw;
        }
        catch (e) {
            console.error('[ModelGroupManager] Failed to load model groups', e);
            return { version: 2, groups: [], lastAutoGrouped: null };
        }
    }
    /**
     * Save group configuration
     */
    static saveGroups(config) {
        const dir = path.dirname(exports.MODEL_GROUPS_FILE);
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }
        config.version = 2;
        fs.writeFileSync(exports.MODEL_GROUPS_FILE, JSON.stringify(config, null, 2), 'utf8');
    }
    /**
     * Migrate legacy configuration to V2
     */
    static migrateOldConfig(oldConfig) {
        const now = Date.now();
        const newGroups = [];
        // Preset known default official groups
        const knownDefaults = [
            { officialName: 'Claude and GPT models', name: 'Claude', description: 'Models within this group: Claude Opus, Claude Sonnet, GPT-OSS' },
            { officialName: 'Gemini Models', name: 'Gemini', description: 'Models within this group: Gemini Flash, Gemini Pro' }
        ];
        let order = 1;
        for (const item of knownDefaults) {
            newGroups.push({
                id: this.generateGroupId(item.officialName),
                officialName: item.officialName,
                name: item.name,
                enabled: true,
                order: order++,
                description: item.description,
                createdAt: now,
                updatedAt: now
            });
        }
        const migratedConfig = {
            version: 2,
            groups: newGroups,
            lastAutoGrouped: now
        };
        try {
            this.saveGroups(migratedConfig);
            console.log('[ModelGroupManager] Migrated legacy group config to V2 official model group schema');
        }
        catch (e) {
            console.warn('[ModelGroupManager] Failed to write migrated config:', e);
        }
        return migratedConfig;
    }
    /**
     * Discover and sync official model groups.
     * Preserves user custom short names, enabled state, and ordering; appends newly discovered groups.
     * @param discovered Latest groups returned from the API
     * @param pruneMissing Whether to remove groups absent from discovered (clean stale groups)
     */
    static syncDiscoveredGroups(discovered, pruneMissing = false) {
        const config = this.loadGroups();
        let changed = false;
        if (!discovered || discovered.length === 0) {
            return config;
        }
        // Remove stale groups if pruneMissing is enabled
        if (pruneMissing) {
            const validNames = new Set(discovered.map(d => d.displayName.toLowerCase()));
            const filtered = config.groups.filter(g => validNames.has(g.officialName.toLowerCase()));
            if (filtered.length !== config.groups.length) {
                config.groups = filtered;
                changed = true;
            }
        }
        for (const item of discovered) {
            if (!item.displayName)
                continue;
            const existingIndex = config.groups.findIndex(g => g.officialName.toLowerCase() === item.displayName.toLowerCase() ||
                g.id === this.generateGroupId(item.displayName));
            if (existingIndex >= 0) {
                // Already exists; update description if changed
                if (item.description && config.groups[existingIndex].description !== item.description) {
                    config.groups[existingIndex].description = item.description;
                    changed = true;
                }
            }
            else {
                // Newly discovered group; append enabled by default
                const newGroup = {
                    id: this.generateGroupId(item.displayName),
                    officialName: item.displayName,
                    name: this.generateDefaultShortName(item.displayName),
                    enabled: true,
                    order: config.groups.length + 1,
                    description: item.description,
                    createdAt: Date.now(),
                    updatedAt: Date.now()
                };
                config.groups.push(newGroup);
                changed = true;
            }
        }
        if (changed) {
            config.lastAutoGrouped = Date.now();
            this.saveGroups(config);
        }
        return config;
    }
    /**
     * Extract actual model groups available on the account from quota data.
     * Never fabricates unavailable models.
     */
    static extractGroupsFromQuota(quotaData) {
        if (!quotaData || quotaData.is_error)
            return [];
        const discovered = [];
        if (quotaData.quota_groups && Array.isArray(quotaData.quota_groups) && quotaData.quota_groups.length > 0) {
            for (const qg of quotaData.quota_groups) {
                if (qg.displayName && !discovered.some(d => d.displayName.toLowerCase() === qg.displayName.toLowerCase())) {
                    discovered.push({ displayName: qg.displayName, description: qg.description });
                }
            }
        }
        else if (quotaData.models && Array.isArray(quotaData.models) && quotaData.models.length > 0) {
            // Conservative fallback based on base models only when official quota_groups summary is missing
            if (quotaData.models.some((m) => /claude|3p|gpt/i.test(m.name))) {
                discovered.push({ displayName: 'Claude and GPT models', description: 'Models within this group: Claude Opus, Claude Sonnet, GPT-OSS' });
            }
            if (quotaData.models.some((m) => /gemini/i.test(m.name))) {
                discovered.push({ displayName: 'Gemini Models', description: 'Models within this group: Gemini Flash, Gemini Pro' });
            }
        }
        return discovered;
    }
    /**
     * Reset to default group configuration
     */
    static resetToDefaults(discovered) {
        const now = Date.now();
        const baseList = (discovered && discovered.length > 0) ? discovered : [
            { displayName: 'Claude and GPT models', description: 'Models: Claude Opus, Claude Sonnet, GPT-OSS' },
            { displayName: 'Gemini Models', description: 'Models: Gemini Flash, Gemini Pro' }
        ];
        let order = 1;
        const groups = baseList.map(item => ({
            id: this.generateGroupId(item.displayName),
            officialName: item.displayName,
            name: this.generateDefaultShortName(item.displayName),
            enabled: true,
            order: order++,
            description: item.description,
            createdAt: now,
            updatedAt: now
        }));
        const newConfig = {
            version: 2,
            groups,
            lastAutoGrouped: now
        };
        this.saveGroups(newConfig);
        return newConfig;
    }
    /**
     * Initial setup check on first install (legacy compatibility)
     */
    static initDefaultGroupIfNeeded(models) {
        const config = this.loadGroups();
        if (config.groups.length === 0) {
            return this.resetToDefaults([]);
        }
        return null;
    }
    // --- Legacy compatibility helpers ---
    static createGroup(name, models = []) {
        const now = Date.now();
        return {
            id: this.generateGroupId(name),
            officialName: name,
            name: this.generateDefaultShortName(name),
            enabled: true,
            order: 999,
            models,
            createdAt: now,
            updatedAt: now
        };
    }
    static addGroup(config, group) {
        return {
            ...config,
            groups: [...config.groups, group]
        };
    }
    static updateGroup(config, groupId, updates) {
        return {
            ...config,
            groups: config.groups.map(g => g.id === groupId
                ? { ...g, ...updates, updatedAt: Date.now() }
                : g)
        };
    }
    static deleteGroup(config, groupId) {
        return {
            ...config,
            groups: config.groups.filter(g => g.id !== groupId)
        };
    }
}
exports.ModelGroupManager = ModelGroupManager;