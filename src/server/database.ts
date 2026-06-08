import fs from 'fs';
import path from 'path';

const DB_PATH = path.join(process.cwd(), 'pump_devices.json');
console.log('[Database] Initializing pure JS JSON database at:', DB_PATH);

// Mock DB connection for safety and interface compatibility
export const db = {
  close: () => console.log('[Database] Connection closed theoretically.')
};

// Internal model structure matching devices table
interface LocalDevice {
  id: number;
  imei: string;
  device_name: string;
  is_remembered: number; // store as 0 or 1 SQLite style
  last_seen: string;
  created_at: string;
  is_online: number; // store as 0 or 1 SQLite style
  current_state: string;
  signal_quality: number;
  motor_on: string;
  sched_timer: string;
  dry_run: string;
  stop_timer: string;
  overload: string;
  auto_on: string;
  line_fault: string;
  manual_on: string;
  current_amps: number;
}

// In-Memory state for swift processing and thread safety
let cache: LocalDevice[] = [];

function loadData() {
  try {
    if (fs.existsSync(DB_PATH)) {
      const content = fs.readFileSync(DB_PATH, 'utf-8');
      cache = JSON.parse(content);
    } else {
      cache = [];
      saveData();
    }
  } catch (error) {
    console.error('[Database] Failed to read database json file, falling back to empty. Error:', error);
    cache = [];
  }
}

function saveData() {
  try {
    fs.writeFileSync(DB_PATH, JSON.stringify(cache, null, 2), 'utf-8');
  } catch (error) {
    console.error('[Database] Failed to write to json persistent file:', error);
  }
}

export async function initializeDatabase() {
  loadData();
  console.log(`[Database] Loaded ${cache.length} stateful devices from storage file.`);
}

// Universal runner router that parses SQLite structures in pure JS
export function run(sql: string, params: any[] = []): Promise<{ lastID: number; changes: number }> {
  return new Promise((resolve) => {
    loadData();

    const normalizedSql = sql.replace(/\s+/g, ' ').trim();
    let changes = 0;
    let lastID = 0;

    // A. UPDATE devices SET device_name = ?, is_remembered = ? WHERE imei = ?
    if (normalizedSql.startsWith('UPDATE devices SET device_name = ?, is_remembered = ? WHERE imei = ?')) {
      const [name, remembered, imei] = params;
      const device = cache.find(d => d.imei === imei);
      if (device) {
        device.device_name = name || 'Motor Pump';
        device.is_remembered = remembered ? 1 : 0;
        changes = 1;
      }
    }
    // B. UPDATE devices SET current_state = ?, last_seen = datetime('now'), is_online = 1 WHERE imei = ?
    else if (normalizedSql.includes("SET current_state = ?, last_seen = datetime('now'), is_online = 1 WHERE imei = ?")) {
      const [state, imei] = params;
      const device = cache.find(d => d.imei === imei);
      if (device) {
        device.current_state = state;
        device.last_seen = new Date().toISOString();
        device.is_online = 1;
        changes = 1;
      }
    }
    // C. UPDATE devices SET is_online = 0 WHERE imei = ?
    else if (normalizedSql.startsWith('UPDATE devices SET is_online = 0 WHERE imei = ?')) {
      const [imei] = params;
      const device = cache.find(d => d.imei === imei);
      if (device) {
        device.is_online = 0;
        changes = 1;
      }
    }
    // D. INSERT INTO devices (imei, device_name, is_remembered, last_seen, created_at, is_online, current_state, signal_quality) VALUES ...
    else if (normalizedSql.startsWith('INSERT INTO devices ( imei, device_name, is_remembered, last_seen, created_at, is_online, current_state, signal_quality') || normalizedSql.startsWith('INSERT INTO devices ( imei, device_name, is_remembered, last_seen, created_at, is_online, current_state, signal_quality)')) {
      const [imei, name, remembered] = params;
      const existing = cache.find(d => d.imei === imei);
      if (!existing) {
        const nextId = cache.length > 0 ? Math.max(...cache.map(d => d.id)) + 1 : 1;
        const newDevice: LocalDevice = {
          id: nextId,
          imei,
          device_name: name || 'Motor Pump',
          is_remembered: remembered ? 1 : 0,
          last_seen: new Date().toISOString(),
          created_at: new Date().toISOString(),
          is_online: 0,
          current_state: 'OFF',
          signal_quality: 0,
          motor_on: 'NO',
          sched_timer: 'OFF',
          dry_run: 'OFF',
          stop_timer: 'OFF',
          overload: 'NORMAL',
          auto_on: 'MANUAL',
          line_fault: 'NORMAL',
          manual_on: 'YES',
          current_amps: 0.0
        };
        cache.push(newDevice);
        changes = 1;
        lastID = nextId;
      }
    }
    // E. DELETE FROM devices WHERE imei = ?
    else if (normalizedSql.startsWith('DELETE FROM devices WHERE imei = ?')) {
      const [imei] = params;
      const prevLength = cache.length;
      cache = cache.filter(d => d.imei !== imei);
      changes = prevLength - cache.length;
    }
    // F. The complex Telemetry Upsert / ON CONFLICT query fallback
    else if (normalizedSql.includes('INSERT INTO devices') && normalizedSql.includes('ON CONFLICT(imei)')) {
      const [
        imei, 
        pumpState, 
        signalQuality,
        motorOn,
        schedTimer,
        dryRun,
        stopTimer,
        overload,
        autoOn,
        lineFault,
        manualOn,
        currentAmps
      ] = params;

      const device = cache.find(d => d.imei === imei);
      if (device) {
        device.last_seen = new Date().toISOString();
        device.is_online = 1;
        device.current_state = pumpState || 'OFF';
        device.signal_quality = signalQuality;
        device.motor_on = motorOn;
        device.sched_timer = schedTimer;
        device.dry_run = dryRun;
        device.stop_timer = stopTimer;
        device.overload = overload;
        device.auto_on = autoOn;
        device.line_fault = lineFault;
        device.manual_on = manualOn;
        device.current_amps = currentAmps;
        changes = 1;
      } else {
        const nextId = cache.length > 0 ? Math.max(...cache.map(d => d.id)) + 1 : 1;
        const newDevice: LocalDevice = {
          id: nextId,
          imei,
          device_name: 'Motor Pump',
          is_remembered: 0,
          last_seen: new Date().toISOString(),
          created_at: new Date().toISOString(),
          is_online: 1,
          current_state: pumpState || 'OFF',
          signal_quality: signalQuality,
          motor_on: motorOn,
          sched_timer: schedTimer,
          dry_run: dryRun,
          stop_timer: stopTimer,
          overload: overload,
          auto_on: autoOn,
          line_fault: lineFault,
          manual_on: manualOn,
          current_amps: currentAmps
        };
        cache.push(newDevice);
        changes = 1;
        lastID = nextId;
      }
    } else {
      console.log('[Database] Ignored custom build/creation script:', normalizedSql.substring(0, 50));
    }

    if (changes > 0) {
      saveData();
    }
    resolve({ lastID, changes });
  });
}

export function query<T>(sql: string, params: any[] = []): Promise<T[]> {
  return new Promise((resolve) => {
    loadData();

    const normalizedSql = sql.replace(/\s+/g, ' ').trim();

    // A. SELECT * FROM devices ORDER BY created_at DESC
    if (normalizedSql.startsWith('SELECT * FROM devices ORDER BY created_at DESC')) {
      const sorted = [...cache].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
      resolve(sorted as unknown as T[]);
    }
    // B. SELECT imei, last_seen FROM devices WHERE is_online = 1 AND datetime(last_seen) < datetime
    else if (normalizedSql.includes('is_online = 1 AND datetime(last_seen) < datetime')) {
      const sixtySecondsAgo = Date.now() - 60000;
      const offline = cache.filter(d => {
        if (d.is_online !== 1) return false;
        if (!d.last_seen) return true;
        return new Date(d.last_seen).getTime() < sixtySecondsAgo;
      });
      resolve(offline as unknown as T[]);
    } else {
      resolve([] as T[]);
    }
  });
}

export function get<T>(sql: string, params: any[] = []): Promise<T | undefined> {
  return new Promise((resolve) => {
    loadData();

    const normalizedSql = sql.replace(/\s+/g, ' ').trim();
    const [param0] = params;

    // A. SELECT * FROM devices WHERE imei = ?
    if (normalizedSql.startsWith('SELECT * FROM devices WHERE imei = ?')) {
      const device = cache.find(d => d.imei === param0);
      resolve(device as unknown as T);
    }
    // B. SELECT imei, current_state, is_online, last_seen, signal_quality FROM devices WHERE imei = ?
    else if (normalizedSql.startsWith('SELECT imei, current_state, is_online, last_seen, signal_quality FROM devices WHERE imei = ?')) {
      const device = cache.find(d => d.imei === param0);
      if (device) {
        resolve({
          imei: device.imei,
          current_state: device.current_state,
          is_online: device.is_online,
          last_seen: device.last_seen,
          signal_quality: device.signal_quality
        } as unknown as T);
      } else {
        resolve(undefined);
      }
    } else {
      resolve(undefined);
    }
  });
}
