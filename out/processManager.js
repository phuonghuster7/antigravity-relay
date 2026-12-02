"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ProcessManager = void 0;
const child_process_1 = require("child_process");
const util_1 = require("util");
const execAsync = (0, util_1.promisify)(child_process_1.exec);
class ProcessManager {
    static async isAntigravityRunning() {
        try {
            const { stdout } = await execAsync('tasklist /NH');
            const lower = stdout.toLowerCase();
            return lower.includes('antigravity.exe') || lower.includes('antigravity ide.exe') || lower.includes('agy.exe');
        }
        catch (e) {
            return false;
        }
    }
    static async closeAntigravity() {
        if (!(await this.isAntigravityRunning())) {
            return true;
        }
        try {
            console.log('Sending taskkill...');
            try {
                await execAsync('taskkill /F /IM antigravity.exe');
            }
            catch (e) { }
            try {
                await execAsync('taskkill /F /IM "antigravity ide.exe"');
            }
            catch (e) { }
            try {
                await execAsync('taskkill /F /IM agy.exe');
            }
            catch (e) { }
            // Wait for process to disappear
            for (let i = 0; i < 20; i++) { // Max 10 seconds
                await new Promise(resolve => setTimeout(resolve, 500));
                if (!(await this.isAntigravityRunning())) {
                    console.log('Antigravity process gone.');
                    return true;
                }
            }
            console.error('Antigravity process still exists after timeout.');
            return false;
        }
        catch (e) {
            console.error('Failed to close Antigravity', e);
            return false;
        }
    }
    static async startAntigravity() {
        try {
            console.log('Starting Antigravity via PowerShell Start-Process...');
            // Use PowerShell Start-Process for reliable detached execution
            const child = (0, child_process_1.spawn)('powershell', ['-Command', "Start-Process 'antigravity://'"], {
                detached: true,
                stdio: 'ignore',
                windowsHide: true
            });
            child.unref();
        }
        catch (e) {
            console.error('Failed to start Antigravity', e);
        }
    }
}
exports.ProcessManager = ProcessManager;